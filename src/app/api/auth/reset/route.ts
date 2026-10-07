import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { redis } from '@/lib/server/redis';
import { checkRateLimit } from '@/lib/server/ratelimit';
import { createSafeErrorResponse } from '@/lib/server/errors';
import { POST as handleForgotPassword } from '../forgot-password/route';
import { POST as handleResetPassword } from '../reset-password/route';

export const dynamic = 'force-dynamic';

const TokenQuerySchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/, 'Formato de token inválido'),
});

/**
 * GET /api/auth/reset?token=...
 * Validates whether a password reset token is active without consuming it.
 */
export async function GET(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for') || '127.0.0.1';
    const rateCheck = await checkRateLimit(ip, 'auth-reset-check', 30, 60);
    if (!rateCheck.success) {
      return NextResponse.json({ error: 'Muitas verificações. Aguarde um momento.' }, { status: 429 });
    }

    const { searchParams } = new URL(req.url);
    const token = searchParams.get('token');

    const validated = TokenQuerySchema.safeParse({ token });
    if (!validated.success) {
      return NextResponse.json({ valid: false, error: 'Token inválido ou expirado.' }, { status: 400 });
    }

    const tokenHash = crypto.createHash('sha256').update(validated.data.token.trim()).digest('hex');
    const tokenData =
      (await redis.get(`pwd_reset:${tokenHash}`)) ||
      (await redis.get(`auth:reset_token:${validated.data.token}`));
    if (!tokenData) {
      return NextResponse.json({ valid: false, error: 'Token inválido, já utilizado ou expirado.' }, { status: 400 });
    }

    return NextResponse.json({ valid: true });
  } catch (error) {
    return createSafeErrorResponse(error, {
      status: 500,
      fallbackMessage: 'Erro ao verificar token de recuperação',
      endpoint: '/api/auth/reset',
    });
  }
}

/**
 * POST /api/auth/reset
 * Unified handler: delegates to forgot-password (if email provided) or reset-password (if token provided).
 */
export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.clone().json().catch(() => ({}));
    if (rawBody && typeof rawBody === 'object') {
      if ('token' in rawBody || 'password' in rawBody) {
        return handleResetPassword(req);
      }
      if ('email' in rawBody) {
        return handleForgotPassword(req);
      }
    }

    return NextResponse.json(
      { error: 'Parâmetros inválidos. Forneça email para recuperação ou token/senha para redefinição.' },
      { status: 400 }
    );
  } catch (error) {
    return createSafeErrorResponse(error, {
      status: 500,
      fallbackMessage: 'Erro ao processar solicitação de redefinição',
      endpoint: '/api/auth/reset',
    });
  }
}
