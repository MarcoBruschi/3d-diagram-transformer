import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/server/db';
import { verifyPassword, generateAccessToken, generateRefreshToken, setRefreshTokenCookie } from '@/lib/server/auth';
import { checkRateLimit } from '@/lib/server/ratelimit';
import { extractAndValidateInviteCode, INVITE_CODE_REGEX } from '@/lib/security/ssrf';
import { maskIp, sanitizeUserAgent } from '@/lib/server/audit';

export const dynamic = 'force-dynamic';

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1, 'Password is required'),
  inviteCode: z.string().refine(
    (val) => !val || INVITE_CODE_REGEX.test(val) || extractAndValidateInviteCode(val) !== null,
    { message: 'Código de convite inválido. Deve ter entre 8 e 32 caracteres alfanuméricos.' }
  ).optional(),
}).strict();

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for') || '127.0.0.1';
    const rateCheck = await checkRateLimit(ip, 'auth-login', 15, 60);
    if (!rateCheck.success) {
      if ((rateCheck as any).isFailClosed) {
        return NextResponse.json(
          { error: 'Serviço de autenticação temporariamente indisponível. Tente novamente em instantes.' },
          { status: 503 }
        );
      }
      return NextResponse.json(
        { error: 'Too many login attempts. Please wait before retrying.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const validated = LoginSchema.parse(body);

    const user = await prisma.user.findUnique({
      where: { email: validated.email },
      include: { organization: true },
    });

    if (!user || !user.passwordHash) {
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    const isMatch = await verifyPassword(validated.password, user.passwordHash);
    if (!isMatch) {
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    let activeOrgId = user.organizationId;
    let activeRole = user.role;
    let targetOrg = user.organization;

    // If an inviteCode was provided, switch existing user to that workspace
    if (validated.inviteCode) {
      const rawCode = extractAndValidateInviteCode(validated.inviteCode);
      if (rawCode) {
        const invitedOrg = await prisma.organization.findFirst({
          where: { inviteToken: rawCode },
        });

        if (invitedOrg && invitedOrg.id !== user.organizationId) {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              organizationId: invitedOrg.id,
              role: 'editor',
            },
          });
          activeOrgId = invitedOrg.id;
          activeRole = 'editor';
          targetOrg = invitedOrg;
        }
      }
    }

    const tokenPayload = {
      userId: user.id,
      organizationId: activeOrgId,
      email: user.email,
      role: activeRole as 'admin' | 'editor' | 'viewer',
    };

    const accessToken = generateAccessToken(tokenPayload);
    const refreshToken = await generateRefreshToken(tokenPayload);

    // Record login audit log asynchronously (PII-masked)
    prisma.auditLog.create({
      data: {
        userId: user.id,
        orgId: user.organizationId,
        action: 'auth.login',
        ipAddress: maskIp(ip),
        userAgent: sanitizeUserAgent(req.headers.get('user-agent')),
      },
    }).catch(() => {});

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatarUrl,
        role: user.role,
        organizationId: user.organization.id,
        organizationName: user.organization.name,
        plan: user.organization.plan,
      },
      accessToken,
    });

    setRefreshTokenCookie(response, refreshToken, req);

    return response;
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: (error as any).issues?.[0]?.message || 'Invalid input data' }, { status: 400 });
    }
    console.error('[Auth Login Error]:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
