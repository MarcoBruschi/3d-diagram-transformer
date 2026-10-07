import { NextRequest, NextResponse } from 'next/server';
import {
  verifyRefreshToken,
  generateAccessToken,
  generateRefreshToken,
  revokeSession,
  setRefreshTokenCookie,
  isSecureCookie,
} from '@/lib/server/auth';
import { checkRateLimit } from '@/lib/server/ratelimit';
import { prisma } from '@/lib/server/db';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for') || '127.0.0.1';
    const rateCheck = await checkRateLimit(ip, 'auth-refresh', 60, 60);
    if (!rateCheck.success) {
      if ((rateCheck as any).isFailClosed) {
        return NextResponse.json(
          { error: 'Serviço de autenticação temporariamente indisponível. Tente novamente em instantes.' },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: 'Too many refresh attempts' }, { status: 429 });
    }

    const refreshToken =
      req.cookies.get('refreshToken')?.value ||
      req.cookies.get('diag_refresh_token')?.value;
    if (!refreshToken) {
      return NextResponse.json({ error: 'Missing refresh token cookie' }, { status: 401 });
    }

    const decoded = await verifyRefreshToken(refreshToken);
    if (!decoded) {
      return NextResponse.json({ error: 'Invalid or expired refresh token' }, { status: 401 });
    }

    // Verify user is still active in database
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      include: { organization: true },
    });

    if (!user) {
      return NextResponse.json({ error: 'User no longer exists' }, { status: 401 });
    }

    // Revoke old refresh token session
    if (decoded.jti) {
      await revokeSession(decoded.userId, decoded.jti);
    }

    const tokenPayload = {
      userId: user.id,
      organizationId: user.organizationId,
      email: user.email,
      role: user.role as 'admin' | 'editor' | 'viewer',
    };

    const newAccessToken = generateAccessToken(tokenPayload);
    const newRefreshToken = await generateRefreshToken(tokenPayload);

    const response = NextResponse.json({
      success: true,
      accessToken: newAccessToken,
    });

    setRefreshTokenCookie(response, newRefreshToken, req);

    response.cookies.set('accessToken', newAccessToken, {
      httpOnly: true,
      secure: isSecureCookie(req),
      sameSite: 'lax',
      path: '/',
      maxAge: 15 * 60,
    });

    return response;
  } catch (error) {
    console.error('[Auth Refresh Error]:', error);
    return NextResponse.json({ error: 'Failed to refresh token' }, { status: 500 });
  }
}
