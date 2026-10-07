import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/lib/server/db';
import { redis } from '@/lib/server/redis';
import { checkRateLimit } from '@/lib/server/ratelimit';
import { createSafeErrorResponse } from '@/lib/server/errors';

export const dynamic = 'force-dynamic';

const ForgotPasswordSchema = z.object({
  email: z.string().email('Endereço de e-mail inválido'),
}).strict();

// Generic success message strictly enforced to prevent user enumeration
const GENERIC_SUCCESS_MESSAGE =
  'Se o e-mail informado estiver cadastrado em nossa plataforma, as instruções para redefinição foram enviadas para sua caixa de entrada.';

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const rateCheck = await checkRateLimit(ip, 'auth-forgot', 5, 900); // 5 requests per 15 minutes

    if (!rateCheck.success) {
      if ((rateCheck as any).isFailClosed) {
        return NextResponse.json(
          { error: 'Serviço de autenticação temporariamente indisponível. Tente novamente em instantes.' },
          { status: 503 }
        );
      }
      return NextResponse.json(
        {
          error: 'Muitas tentativas de recuperação de senha. Por favor, aguarde alguns minutos.',
          retryAfter: rateCheck.reset,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateCheck.reset) },
        }
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = ForgotPasswordSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Por favor, informe um endereço de e-mail válido.' },
        { status: 400 }
      );
    }

    const normalizedEmail = parsed.data.email.toLowerCase().trim();

    // Constant-time check pattern: Query user but NEVER reveal existence
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true },
    });

    if (user) {
      // Generate cryptographically random high-entropy token
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      // Store in Redis with 15-minute TTL (900 seconds)
      const payload = JSON.stringify({ userId: user.id, email: user.email });
      await redis.set(`pwd_reset:${tokenHash}`, payload, 'EX', 900);

      // In development / testing environment, include debug token if NODE_ENV !== 'production'
      const isDev = process.env.NODE_ENV !== 'production';

      return NextResponse.json({
        success: true,
        message: GENERIC_SUCCESS_MESSAGE,
        ...(isDev ? { debugToken: rawToken } : {}),
      });
    }

    // If user does not exist, simulate constant-time delay to prevent timing-based email enumeration
    await new Promise((resolve) => setTimeout(resolve, 150));

    return NextResponse.json({
      success: true,
      message: GENERIC_SUCCESS_MESSAGE,
    });
  } catch (err: any) {
    return createSafeErrorResponse(err, {
      status: 500,
      fallbackMessage: 'Não foi possível processar a solicitação no momento. Tente novamente mais tarde.',
      endpoint: '/api/auth/forgot-password',
    });
  }
}
