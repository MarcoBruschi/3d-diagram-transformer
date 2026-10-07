import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { z } from 'zod';
import { prisma } from '@/lib/server/db';
import { getAuthUser } from '@/lib/server/auth';
import { checkPlanFeature } from '@/lib/server/stripe';
import { checkRateLimit } from '@/lib/server/ratelimit';
import { logger } from '@/lib/server/logger';

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const CreateSourceSchema = z.object({
  name: z.string().min(2).max(100),
});

const RotateSourceSchema = z.object({
  id: z.string().uuid(),
});

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function maskApiKey(apiKey: string): string {
  if (apiKey.startsWith('diag_tel_')) {
    return `${apiKey.substring(0, 12)}...****`;
  }
  return `diag_tel_${apiKey.substring(0, 6)}...****`;
}

// GET /api/telemetry/sources - List telemetry ingestion keys (masked, never exposes plain secret or raw hash)
export async function GET(req: NextRequest) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rateCheck = await checkRateLimit(`user:${authUser.userId}`, 'telemetry-sources', 60, 60);
    if (!rateCheck.success) {
      return NextResponse.json({ error: 'Muitas requisições.' }, { status: 429 });
    }

    let targetOrgId = authUser.organizationId;
    if (!UUID_REGEX.test(targetOrgId)) {
      const dbUser = await prisma.user.findFirst({
        where: UUID_REGEX.test(authUser.userId) ? { id: authUser.userId } : { email: authUser.email },
        select: { organizationId: true },
      });
      if (dbUser?.organizationId) targetOrgId = dbUser.organizationId;
    }

    const check = await checkPlanFeature(targetOrgId, 'canUseTelemetry');
    if (!check.allowed) {
      return NextResponse.json(
        { sources: [], isPro: check.allowed, plan: check.plan },
        { status: 200 }
      );
    }

    const sources = await prisma.telemetrySource.findMany({
      where: { organizationId: targetOrgId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        organizationId: true,
        createdAt: true,
        apiKey: true,
      },
    });

    // Never return the raw secret or full hash to protect sensitive ingestion credentials
    const sanitizedSources = sources.map((s) => ({
      id: s.id,
      name: s.name,
      organizationId: s.organizationId,
      createdAt: s.createdAt,
      apiKey: maskApiKey(s.apiKey),
    }));

    return NextResponse.json({ sources: sanitizedSources, isPro: check.allowed, plan: check.plan });
  } catch (error) {
    logger.error('[Telemetry Sources GET Error]', { service: 'telemetry' }, error);
    return NextResponse.json({ error: 'Failed to fetch telemetry sources' }, { status: 500 });
  }
}

// POST /api/telemetry/sources - Create a new telemetry API key with SHA-256 hash storage
export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser || authUser.role === 'viewer') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const rateCheck = await checkRateLimit(`user:${authUser.userId}`, 'telemetry-sources-create', 30, 60);
    if (!rateCheck.success) {
      return NextResponse.json({ error: 'Muitas requisições.' }, { status: 429 });
    }

    let targetOrgId = authUser.organizationId;
    if (!UUID_REGEX.test(targetOrgId)) {
      const dbUser = await prisma.user.findFirst({
        where: UUID_REGEX.test(authUser.userId) ? { id: authUser.userId } : { email: authUser.email },
        select: { organizationId: true },
      });
      if (dbUser?.organizationId) targetOrgId = dbUser.organizationId;
    }

    const check = await checkPlanFeature(targetOrgId, 'canUseTelemetry');
    if (!check.allowed) {
      return NextResponse.json(
        {
          error: 'Fontes de telemetria e Live Ops requerem plano Pro ou superior.',
          code: 'FEATURE_GATED_PLAN',
          currentPlan: check.plan,
          requiredPlan: 'pro',
        },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { name } = CreateSourceSchema.parse(body);

    // Generate high-entropy raw secret key (displayed only once upon creation)
    const rawApiKey = `diag_tel_${crypto.randomBytes(24).toString('hex')}`;
    const hashedApiKey = hashApiKey(rawApiKey);

    const source = await prisma.telemetrySource.create({
      data: {
        organizationId: targetOrgId,
        name,
        apiKey: hashedApiKey,
      },
      select: {
        id: true,
        name: true,
        organizationId: true,
        createdAt: true,
      },
    });

    // Return the raw plaintext key ONLY ONCE in the response for client storage
    return NextResponse.json(
      {
        success: true,
        source: {
          ...source,
          apiKey: rawApiKey,
          maskedKey: maskApiKey(rawApiKey),
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: (error as any).issues?.[0]?.message || 'Invalid input' }, { status: 400 });
    }
    logger.error('[Telemetry Sources POST Error]', { service: 'telemetry' }, error);
    return NextResponse.json({ error: 'Failed to create telemetry source' }, { status: 500 });
  }
}

// PUT /api/telemetry/sources - Rotate telemetry API key
export async function PUT(req: NextRequest) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser || authUser.role === 'viewer') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    let targetOrgId = authUser.organizationId;
    if (!UUID_REGEX.test(targetOrgId)) {
      const dbUser = await prisma.user.findFirst({
        where: UUID_REGEX.test(authUser.userId) ? { id: authUser.userId } : { email: authUser.email },
        select: { organizationId: true },
      });
      if (dbUser?.organizationId) targetOrgId = dbUser.organizationId;
    }

    const body = await req.json();
    const { id } = RotateSourceSchema.parse(body);

    const existingSource = await prisma.telemetrySource.findUnique({
      where: { id },
    });

    if (!existingSource || existingSource.organizationId !== targetOrgId) {
      return NextResponse.json({ error: 'Telemetry source not found' }, { status: 404 });
    }

    const newRawApiKey = `diag_tel_${crypto.randomBytes(24).toString('hex')}`;
    const newHashedKey = hashApiKey(newRawApiKey);

    const updated = await prisma.telemetrySource.update({
      where: { id },
      data: { apiKey: newHashedKey },
      select: {
        id: true,
        name: true,
        organizationId: true,
        createdAt: true,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Telemetry API key successfully rotated.',
      source: {
        ...updated,
        apiKey: newRawApiKey,
        maskedKey: maskApiKey(newRawApiKey),
      },
    });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: (error as any).issues?.[0]?.message || 'Invalid input' }, { status: 400 });
    }
    logger.error('[Telemetry Sources PUT Error]', { service: 'telemetry' }, error);
    return NextResponse.json({ error: 'Failed to rotate telemetry source' }, { status: 500 });
  }
}

// DELETE /api/telemetry/sources?id=... - Revoke/Delete telemetry API key
export async function DELETE(req: NextRequest) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser || authUser.role === 'viewer') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    let targetOrgId = authUser.organizationId;
    if (!UUID_REGEX.test(targetOrgId)) {
      const dbUser = await prisma.user.findFirst({
        where: UUID_REGEX.test(authUser.userId) ? { id: authUser.userId } : { email: authUser.email },
        select: { organizationId: true },
      });
      if (dbUser?.organizationId) targetOrgId = dbUser.organizationId;
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'Valid UUID ID is required' }, { status: 400 });
    }

    await prisma.telemetrySource.deleteMany({
      where: {
        id,
        organizationId: targetOrgId,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('[Telemetry Sources DELETE Error]', { service: 'telemetry' }, error);
    return NextResponse.json({ error: 'Failed to delete telemetry source' }, { status: 500 });
  }
}
