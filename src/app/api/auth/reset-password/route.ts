import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/lib/server/db';
import { redis } from '@/lib/server/redis';
import { hashPassword } from '@/lib/server/auth';
import { checkRateLimit } from '@/lib/server/ratelimit';
import { createSafeErrorResponse } from '@/lib/server/errors';

export const dynamic = 'force-dynamic';

const ResetPasswordSchema = z.object({
  token: z.string().min(16, 'Token de redefinição inválido'),
  newPassword: z
    .string()
    .min(8, 'A senha deve conter no mínimo 8 caracteres')
    .refine((val) => /[A-Z]/.test(val), { message: 'A senha deve conter ao menos uma letra maiúscula' })
    .refine((val) => /[a-z]/.test(val), { message: 'A senha deve conter ao menos uma letra minúscula' })
    .refine((val) => /[0-9]/.test(val), { message: 'A senha deve conter ao menos um número' })
    .refine((val) => /[^A-Za-z0-9]/.test(val), { message: 'A senha deve conter ao menos um caractere especial (!@#$%...)' }),
}).strict();

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
    const rateCheck = await checkRateLimit(ip, 'auth-reset', 5, 900); // 5 attempts per 15 minutes

    if (!rateCheck.success) {
      if ((rateCheck as any).isFailClosed) {
        return NextResponse.json(
          { error: 'Serviço de autenticação temporariamente indisponível. Tente novamente em instantes.' },
          { status: 503 }
        );
      }
      return NextResponse.json(
        {
          error: 'Muitas tentativas de redefinição de senha. Por favor, aguarde alguns minutos.',
          retryAfter: rateCheck.reset,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(rateCheck.reset) },
        }
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = ResetPasswordSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message || 'Dados inválidos no formulário.';
      return NextResponse.json({ error: firstError }, { status: 400 });
    }

    const { token, newPassword } = parsed.data;

    // Hash token to query Redis
    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
    const storedData = await redis.get(`pwd_reset:${tokenHash}`);

    if (!storedData) {
      return NextResponse.json(
        { error: 'Token de redefinição inválido, expirado ou já utilizado. Por favor, solicite um novo link.' },
        { status: 400 }
      );
    }

    let payload: { userId: string; email: string };
    try {
      payload = JSON.parse(storedData);
    } catch {
      return NextResponse.json(
        { error: 'Falha ao processar token de redefinição. Solicite um novo link.' },
        { status: 400 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true },
    });

    if (!user) {
      await redis.del(`pwd_reset:${tokenHash}`);
      return NextResponse.json(
        { error: 'Usuário associado a este token não foi encontrado.' },
        { status: 400 }
      );
    }

    // Hash the new password with bcrypt (cost factor 10)
    const newHash = await hashPassword(newPassword);

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: newHash },
    });

    // Invalidate the reset token immediately (single-use guarantee)
    await redis.del(`pwd_reset:${tokenHash}`);

    // Invalidate all active sessions / refresh tokens for the user
    try {
      await redis.del(`auth:refresh_token:${user.id}`);
      await redis.del(`auth:session:${user.id}`);
    } catch {}

    return NextResponse.json({
      success: true,
      message: 'Sua senha foi redefinida com sucesso. Você já pode fazer login com sua nova credencial.',
    });
  } catch (err: any) {
    return createSafeErrorResponse(err, {
      status: 500,
      fallbackMessage: 'Não foi possível redefinir sua senha no momento. Tente novamente mais tarde.',
      endpoint: '/api/auth/reset-password',
    });
  }
}
