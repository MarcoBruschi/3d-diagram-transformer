import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { generateCspNonce, buildContentSecurityPolicy } from '@/lib/server/csp';

// In-memory sliding window rate limiter for Edge/Middleware
interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const rateLimitBuckets = new Map<string, RateLimitBucket>();

// Cleanup stale buckets periodically
const CLEANUP_INTERVAL = 60000;
let lastCleanup = Date.now();

function purgeStaleBuckets() {
  const now = Date.now();
  if (now - lastCleanup > CLEANUP_INTERVAL) {
    lastCleanup = now;
    for (const [key, bucket] of rateLimitBuckets.entries()) {
      if (bucket.resetAt <= now) {
        rateLimitBuckets.delete(key);
      }
    }
  }
}

/**
 * BACK-02: Safely extracts userId from JWT access token in header or cookie
 * without requiring external heavy cryptographic libraries (compatible with Edge and Node).
 */
function extractUserId(request: NextRequest): string | null {
  const authHeader = request.headers.get('Authorization');
  let token: string | null = null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7).trim();
  } else {
    token =
      request.cookies.get('token')?.value ||
      request.cookies.get('accessToken')?.value ||
      request.cookies.get('diag_access_token')?.value ||
      null;
  }

  if (!token) return null;

  try {
    const parts = token.split('.');
    if (parts.length === 3) {
      const base64Url = parts[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(
        atob(base64)
          .split('')
          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
      const parsed = JSON.parse(jsonPayload);
      if (parsed && typeof parsed.userId === 'string' && parsed.userId.length > 0) {
        return parsed.userId;
      }
    }
  } catch {
    // Malformed token or decode error: fallback to null
  }

  return null;
}

function getClientIp(request: NextRequest): string {
  const forwardedFor = request.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0].trim();
    if (firstIp) return firstIp;
  }
  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  return '127.0.0.1';
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Only apply rate limiting to /api/* routes
  if (pathname.startsWith('/api/')) {
    purgeStaleBuckets();

    // BACK-02: Determine client identifier: authenticated userId or client IP
    const userId = extractUserId(request);
    const clientIp = getClientIp(request);
    const identifier = userId ? `user:${userId}` : `ip:${clientIp}`;

    // Route category detection and tiered limits
    const isAuthRoute =
      pathname.startsWith('/api/auth/login') ||
      pathname.startsWith('/api/auth/register') ||
      pathname.startsWith('/api/auth/reset');

    const isCollaborateRoute = pathname.startsWith('/api/collaborate');
    const isTelemetryRoute = pathname.startsWith('/api/telemetry');

    let maxRequests = 600; // default for studio operations
    let category = 'api';

    if (isAuthRoute) {
      category = 'auth';
      maxRequests = 30; // 30 req/min for auth endpoints
    } else if (isCollaborateRoute) {
      category = 'collab';
      maxRequests = 1200; // 1200 req/min for real-time collaboration (cursors, camera, presence)
    } else if (isTelemetryRoute) {
      category = 'telemetry';
      maxRequests = 300; // 300 req/min for telemetry
    }

    const windowMs = 60 * 1000; // 1 minute
    const bucketKey = `${identifier}:${category}`;
    const now = Date.now();
    let bucket = rateLimitBuckets.get(bucketKey);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 1, resetAt: now + windowMs };
      rateLimitBuckets.set(bucketKey, bucket);
    } else {
      bucket.count++;
    }

    const remaining = Math.max(0, maxRequests - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    if (bucket.count > maxRequests) {
      return new NextResponse(
        JSON.stringify({
          error: 'Muitas requisições. Por favor, aguarde alguns instantes.',
          code: 'RATE_LIMIT_EXCEEDED',
          retryAfter: resetSeconds,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(resetSeconds),
            'X-RateLimit-Limit': String(maxRequests),
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(resetSeconds),
          },
        }
      );
    }

    // Continue with injected rate limit and security headers
    const response = NextResponse.next();
    response.headers.set('X-RateLimit-Limit', String(maxRequests));
    response.headers.set('X-RateLimit-Remaining', String(remaining));
    response.headers.set('X-RateLimit-Reset', String(resetSeconds));
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  }

  // SEC-02: Dynamic nonce strategy for pages and document navigation
  const nonce = generateCspNonce();
  const csp = buildContentSecurityPolicy({ nonce });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public files with common static extensions
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff|woff2|ttf)$).*)',
  ],
};
