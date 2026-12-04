import { redis } from './redis';

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  reset: number;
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
export async function checkRateLimit(
  identifier: string,
  endpoint: string,
  maxRequests: number = 30,
  windowSeconds: number = 60
): Promise<RateLimitResult> {
  const key = `ratelimit:${identifier}:${endpoint}`;

  try {
    const results = await redis.pipeline().incr(key).expire(key, windowSeconds).exec();

    // results is [[error, incrResult], [error, expireResult]]
    const incrResult = results?.[0]?.[1];
    const current = typeof incrResult === 'number' ? incrResult : parseInt(String(incrResult ?? 1), 10);

    const remaining = Math.max(0, maxRequests - current);
    const success = current <= maxRequests;

    return {
      success,
      limit: maxRequests,
      remaining,
      reset: windowSeconds,
    };
  } catch (error) {
    console.warn('[RateLimit] Redis unavailable, allowing request with fail-open policy:', error);
    return {
      success: true,
      limit: maxRequests,
      remaining: maxRequests - 1,
      reset: windowSeconds,
    };
  }
}

const DEFAULT_RATE_LIMITS = {
  general: 1000,
  ai: 200,
  telemetry: 1200,
} as const;

/**
 * Checks rate limits per organization/user for an endpoint type.
 * Endpoint types: 'general' | 'ai' | 'telemetry'
 */
export async function checkPlanRateLimit(
  identifier: string,
  _orgId: string,
  endpointType: 'general' | 'ai' | 'telemetry'
): Promise<RateLimitResult> {
  const maxRequests = DEFAULT_RATE_LIMITS[endpointType] ?? DEFAULT_RATE_LIMITS.general;
  return checkRateLimit(identifier, `${endpointType}-rate-limit`, maxRequests, 60);
}
