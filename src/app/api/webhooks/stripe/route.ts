import { NextRequest } from 'next/server';
import { POST as handleStripeWebhook } from '../../billing/webhook/route';

export const dynamic = 'force-dynamic';

/**
 * POST /api/webhooks/stripe
 * Stripe Webhook entry point with strict signature validation and production error hardening.
 */
export async function POST(req: NextRequest) {
  return handleStripeWebhook(req);
}
