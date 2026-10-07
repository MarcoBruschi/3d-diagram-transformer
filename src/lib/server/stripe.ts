import Stripe from 'stripe';
import { prisma } from './db';

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder_key_for_dev_mode';

export const stripe = new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: '2025-02-24.acacia' as any,
  typescript: true,
});

export const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

/**
 * Strictly verifies Stripe webhook signature using stripe.webhooks.constructEvent.
 * Fail-closed in production if secret or signature is missing or invalid.
 */
export function verifyStripeWebhookEvent(
  rawBody: string,
  signature: string | null
): Stripe.Event {
  if (!signature) {
    throw new Error('Missing stripe-signature header');
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('STRIPE_WEBHOOK_SECRET is not configured on the server');
    }
    try {
      return JSON.parse(rawBody) as Stripe.Event;
    } catch {
      throw new Error('Invalid JSON payload');
    }
  }

  try {
    return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err: any) {
    const errorMsg =
      process.env.NODE_ENV === 'production'
        ? 'Invalid webhook signature'
        : `Webhook signature verification failed: ${err.message}`;
    throw new Error(errorMsg);
  }
}

export const PLAN_LIMITS = {
  free: {
    maxDiagrams: 3,
    canCollaborate: false,
    canExport3D: false,
    canExportDrawio: false,
    canExportPDF: false,
    canUseVersionsDiff: false,
    canUseCopilot: false,
    canUseTelemetry: false,
    canUseSSO: false,
    aiRateLimitPerMin: 10,
    generalRateLimitPerMin: 60,
    telemetryRateLimitPerMin: 60,
  },
  pro: {
    maxDiagrams: 50,
    canCollaborate: true,
    canExport3D: true,
    canExportDrawio: true,
    canExportPDF: true,
    canUseVersionsDiff: true,
    canUseCopilot: true,
    canUseTelemetry: true,
    canUseSSO: false,
    aiRateLimitPerMin: 60,
    generalRateLimitPerMin: 300,
    telemetryRateLimitPerMin: 300,
  },
  enterprise: {
    maxDiagrams: 500,
    canCollaborate: true,
    canExport3D: true,
    canExportDrawio: true,
    canExportPDF: true,
    canUseVersionsDiff: true,
    canUseCopilot: true,
    canUseTelemetry: true,
    canUseSSO: true,
    aiRateLimitPerMin: 200,
    generalRateLimitPerMin: 1000,
    telemetryRateLimitPerMin: 1200,
  },
} as const;

import { getOrgPlanCache, setOrgPlanCache } from './cache';

export type PlanFeature = keyof typeof PLAN_LIMITS['free'];

/**
 * Returns the subscription plan of an organization ('free' | 'pro' | 'enterprise')
 * Cached in Redis to prevent N+1 database queries on every rate check.
 */
export async function getOrgPlan(orgId: string): Promise<keyof typeof PLAN_LIMITS> {
  try {
    const cachedPlan = await getOrgPlanCache(orgId);
    if (cachedPlan && (cachedPlan in PLAN_LIMITS)) {
      return cachedPlan as keyof typeof PLAN_LIMITS;
    }
  } catch {}

  const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(orgId);
  const org = isUuid
    ? await prisma.organization.findUnique({
        where: { id: orgId },
        select: { plan: true },
      })
    : await prisma.organization.findFirst({
        where: { slug: orgId },
        select: { plan: true },
      });

  const plan = (org?.plan || 'free') as keyof typeof PLAN_LIMITS;
  const resolvedPlan = PLAN_LIMITS[plan] ? plan : 'free';

  try {
    await setOrgPlanCache(orgId, resolvedPlan);
  } catch {}

  return resolvedPlan;
}

/**
 * Checks if an organization plan allows a specific feature
 */
export async function checkPlanFeature(
  orgId: string,
  feature: PlanFeature
): Promise<{ allowed: boolean; plan: keyof typeof PLAN_LIMITS }> {
  const plan = await getOrgPlan(orgId);
  const limits = PLAN_LIMITS[plan] || PLAN_LIMITS.free;

  return {
    allowed: Boolean(limits[feature]),
    plan,
  };
}

/**
 * Checks if an organization is allowed to create a new diagram based on subscription plan
 */
export async function checkDiagramQuota(orgId: string): Promise<{ allowed: boolean; currentCount: number; maxAllowed: number; plan: string }> {
  const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(orgId);
  const org = isUuid
    ? await prisma.organization.findUnique({
        where: { id: orgId },
        select: { plan: true },
      })
    : await prisma.organization.findFirst({
        where: { slug: orgId },
        select: { plan: true },
      });

  const plan = (org?.plan || 'free') as keyof typeof PLAN_LIMITS;
  const limits = PLAN_LIMITS[plan] || PLAN_LIMITS.free;

  const currentCount = isUuid
    ? await prisma.diagram.count({
        where: { organizationId: orgId },
      })
    : 0;

  const allowed = currentCount < limits.maxDiagrams;

  return {
    allowed,
    currentCount,
    maxAllowed: limits.maxDiagrams,
    plan,
  };
}
