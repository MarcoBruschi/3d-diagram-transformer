import { redis } from './redis';
import { getOrgPlan, PLAN_LIMITS } from './stripe';

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  reset: number;
  fallbackUsed?: boolean;
  isFailClosed?: boolean;
}

/**
 * In-memory strict rate limiter fallback when Redis is unavailable.
 * Guarantees brute-force protection fail-closed behavior for sensitive routes.
 */
class StrictMemoryRateLimiter {
  private store = new Map<string, { count: number; resetAt: number }>();
  private lastCleanup = Date.now();
  private readonly maxEntries = 50000;

  check(
    key: string,
    maxRequests: number,
    windowSeconds: number
  ): { success: boolean; remaining: number; reset: number } {
    const now = Date.now();

    // Periodic cleanup of expired entries
    if (now - this.lastCleanup > 30000) {
      this.lastCleanup = now;
      for (const [k, v] of this.store.entries()) {
        if (v.resetAt <= now) {
          this.store.delete(k);
        }
      }
    }

    if (this.store.size > this.maxEntries) {
      const keysToDelete = Array.from(this.store.keys()).slice(0, 5000);
      for (const k of keysToDelete) {
        this.store.delete(k);
      }
    }

    let entry = this.store.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 1, resetAt: now + windowSeconds * 1000 };
      this.store.set(key, entry);
      return {
        success: true,
        remaining: Math.max(0, maxRequests - 1),
        reset: windowSeconds,
      };
    }

    entry.count++;
    const remaining = Math.max(0, maxRequests - entry.count);
    const reset = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    const success = entry.count <= maxRequests;

    return {
      success,
      remaining,
      reset,
    };
  }

  clear() {
    this.store.clear();
  }
}

export const strictMemoryRateLimiter = new StrictMemoryRateLimiter();

/**
 * Checks if an endpoint is a critical authentication endpoint requiring
 * strict fail-closed or memory-backed brute force protection.
 */
export function isCriticalAuthRoute(endpoint: string): boolean {
  const norm = endpoint.toLowerCase().trim();
  return (
    norm === 'auth-login' ||
    norm === 'auth-register' ||
    norm === 'auth-reset' ||
    norm === 'auth-forgot' ||
    norm === '/api/auth/login' ||
    norm === '/api/auth/register' ||
    norm === '/api/auth/reset' ||
    norm === '/api/auth/forgot-password' ||
    norm === '/api/auth/reset-password' ||
    norm.startsWith('auth-login') ||
    norm.startsWith('auth-register') ||
    norm.startsWith('auth-reset') ||
    norm.startsWith('auth-forgot') ||
    norm.startsWith('/api/auth/login') ||
    norm.startsWith('/api/auth/register') ||
    norm.startsWith('/api/auth/reset') ||
    norm.startsWith('/api/auth/forgot-password') ||
    norm.startsWith('/api/auth/reset-password')
  );
}

/**
 * Implements sliding/fixed window rate limiting backed by Redis pipeline.
 * Key: ratelimit:{userId}:{endpoint}
 * 
 * @param identifier User ID or IP address
 * @param endpoint Endpoint name (e.g. 'ai-analyze', 'auth-login')
 * @param maxRequests Maximum allowed requests in the window
 * @param windowSeconds Window duration in seconds
 */
const LUA_RATE_LIMIT = `
local current = redis.call('INCR', KEYS[1])
if tonumber(current) == 1 then
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return current
`;

export async function checkRateLimit(
  identifier: string,
  endpoint: string,
  maxRequests: number = 30,
  windowSeconds: number = 60
): Promise<RateLimitResult> {
  const key = `ratelimit:${identifier}:${endpoint}`;

  try {
    let current: number;

    if (typeof (redis as any).eval === 'function') {
      const res = await (redis as any).eval(LUA_RATE_LIMIT, 1, key, windowSeconds);
      current = typeof res === 'number' ? res : parseInt(String(res ?? 1), 10);
    } else {
      // Memory fallback: only expire when key was first incremented
      current = await redis.incr(key);
      if (current === 1) {
        await redis.expire(key, windowSeconds);
      }
    }

    const remaining = Math.max(0, maxRequests - current);
    const success = current <= maxRequests;

    return {
      success,
      limit: maxRequests,
      remaining,
      reset: windowSeconds,
    };
  } catch (error) {
    const isCritical = isCriticalAuthRoute(endpoint);

    if (isCritical) {
      console.warn(
        `[RateLimit FAIL-CLOSED] Redis failure detected for critical auth endpoint "${endpoint}". Activating strict in-memory rate limiter fallback.`
      );

      // Block with 503 if strict fail-closed 503 mode is configured in environment
      if (process.env.AUTH_RATELIMIT_FAIL_CLOSED_503 === 'true') {
        return {
          success: false,
          limit: maxRequests,
          remaining: 0,
          reset: windowSeconds,
          isFailClosed: true,
        };
      }

      // Activate strict in-memory fallback rate limiting
      const memResult = strictMemoryRateLimiter.check(key, maxRequests, windowSeconds);
      return {
        success: memResult.success,
        limit: maxRequests,
        remaining: memResult.remaining,
        reset: memResult.reset,
        fallbackUsed: true,
      };
    }

    console.warn('[RateLimit] Redis unavailable, allowing request with fail-open policy for non-critical route:', error);
    return {
      success: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - 1),
      reset: windowSeconds,
    };
  }
}

/**
 * Checks rate limits scaled by organization plan (free, pro, enterprise)
 * Endpoint types: 'general' | 'ai' | 'telemetry'
 */
export async function checkPlanRateLimit(
  identifier: string,
  orgId: string,
  endpointType: 'general' | 'ai' | 'telemetry'
): Promise<RateLimitResult> {
  const plan = await getOrgPlan(orgId);
  const limits = PLAN_LIMITS[plan] || PLAN_LIMITS.free;

  let maxRequests: number = limits.generalRateLimitPerMin;
  if (endpointType === 'ai') {
    maxRequests = limits.aiRateLimitPerMin;
  } else if (endpointType === 'telemetry') {
    maxRequests = limits.telemetryRateLimitPerMin;
  }

  return checkRateLimit(identifier, `${endpointType}-plan-limit`, maxRequests, 60);
}

/**
 * Safely extracts client IP address from NextRequest or Request headers.
 * Takes the leftmost IP from x-forwarded-for to avoid proxy header injection.
 */
export function getClientIp(req: Request | { headers: Headers }): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const firstIp = forwarded.split(',')[0].trim();
    if (firstIp) return firstIp;
  }
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  const cfIp = req.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  return '127.0.0.1';
}

/**
 * SEC-04: Atomic rate limit per IP for BYOK (Bring Your Own Key) requests.
 * Prevents DoS/flooding attacks against the proxy infrastructure even when
 * the caller supplies their own key.
 */
export async function checkByokRateLimit(
  clientIp: string,
  maxRequests: number = 30,
  windowSeconds: number = 60
): Promise<RateLimitResult> {
  return checkRateLimit(clientIp, 'ai-byok-ip', maxRequests, windowSeconds);
}

/**
 * BACK-02: Resolves a rate-limit identifier prioritizing authenticated userId,
 * falling back to client IP address.
 */
export function getRateLimitIdentifier(
  req: Request | { headers: Headers },
  userId?: string | null
): string {
  if (userId) {
    return `user:${userId}`;
  }
  const clientIp = getClientIp(req);
  return `ip:${clientIp}`;
}

