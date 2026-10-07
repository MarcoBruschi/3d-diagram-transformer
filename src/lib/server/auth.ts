import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { redis } from './redis';

/**
 * Calculates the Shannon entropy of a string (in bits per character).
 * H(X) = -sum(P(x) * log2(P(x)))
 */
export function calculateShannonEntropy(str: string): number {
  if (!str || str.length === 0) return 0;
  const freqs = new Map<string, number>();
  for (const char of str) {
    freqs.set(char, (freqs.get(char) || 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of freqs.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

const INSECURE_KEY_PATTERNS = [
  /replace/i,
  /super-secure/i,
  /dev[-_]?key/i,
  /your[-_]?secret/i,
  /example/i,
  /change[-_]?me/i,
  /default/i,
  /dummy/i,
];

/**
 * Validates that a secret meets cryptographic entropy requirements:
 * - Must be explicitly configured in the environment (zero hardcoded fallback)
 * - Minimum length >= 64 characters (representing at least 512 bits / 64 bytes of entropy)
 * - Free of whitespace, escape characters, or predictable placeholder phrases
 * - Minimum character diversity (unique characters >= 12)
 * - No repeating sequence cycles (e.g. repeating patterns)
 * - Minimum Shannon entropy >= 3.0 bits per character
 *
 * Enforced unconditionally across all environments (production, development, test).
 */
export function validateSecretEntropy(
  name: 'JWT_SECRET' | 'JWT_REFRESH_SECRET',
  secret: string | undefined
): string {
  if (!secret || typeof secret !== 'string' || secret.trim().length === 0) {
    throw new Error(
      `[Security FATAL] ${name} is not set in environment variables. ` +
      `Hardcoded string fallbacks have been removed. ` +
      `A cryptographically secure key of at least 64 random characters (512 bits) is required even in development. ` +
      `Generate with: openssl rand -hex 64`
    );
  }

  // 1. Reject whitespace or control characters anywhere in the secret
  if (/\s/.test(secret)) {
    throw new Error(
      `[Security FATAL] ${name} contains prohibited whitespace characters. ` +
      `Generate a clean key with: openssl rand -hex 64`
    );
  }

  const trimmed = secret.trim();

  // 2. Minimum length requirement: >= 64 characters
  if (trimmed.length < 64) {
    throw new Error(
      `[Security FATAL] ${name} has insufficient length (${trimmed.length} characters). ` +
      `Minimum requirement is 64 random characters (512 bits of entropy). ` +
      `Generate with: openssl rand -hex 64`
    );
  }

  // 3. Reject known placeholder or insecure patterns
  for (const pattern of INSECURE_KEY_PATTERNS) {
    if (pattern.test(trimmed)) {
      throw new Error(
        `[Security FATAL] ${name} contains insecure placeholder or predictable text matching ${pattern}. ` +
        `Generate a cryptographically random key with: openssl rand -hex 64`
      );
    }
  }

  // 4. Character diversity check (at least 12 distinct characters)
  const uniqueChars = new Set(trimmed).size;
  if (uniqueChars < 12) {
    throw new Error(
      `[Security FATAL] ${name} has insufficient character diversity (${uniqueChars} unique characters, minimum 12 required). ` +
      `Generate a cryptographically random key with: openssl rand -hex 64`
    );
  }

  // 5. Cyclic repetition check (blocks periodic repeating patterns like 'abcd1234abcd1234...')
  if (/^(.{1,16})\1+$/.test(trimmed)) {
    throw new Error(
      `[Security FATAL] ${name} is formed by a repeating sequence pattern. ` +
      `Generate a cryptographically random key with: openssl rand -hex 64`
    );
  }

  // 6. Shannon entropy check (>= 3.0 bits per character)
  const entropy = calculateShannonEntropy(trimmed);
  if (entropy < 3.0) {
    throw new Error(
      `[Security FATAL] ${name} has insufficient Shannon entropy (${entropy.toFixed(2)} bits/char, minimum 3.0 required). ` +
      `Generate a cryptographically random key with: openssl rand -hex 64`
    );
  }

  return trimmed;
}

export function getJwtSecret(): string {
  return validateSecretEntropy('JWT_SECRET', process.env.JWT_SECRET);
}

export function getJwtRefreshSecret(): string {
  const refreshSecret = validateSecretEntropy('JWT_REFRESH_SECRET', process.env.JWT_REFRESH_SECRET);
  const accessSecret = process.env.JWT_SECRET?.trim();
  if (accessSecret && refreshSecret === accessSecret) {
    throw new Error(
      '[Security FATAL] JWT_SECRET and JWT_REFRESH_SECRET must not be identical. ' +
      'Each secret requires independent 512-bit entropy.'
    );
  }
  return refreshSecret;
}

// Access token TTL must match jwt expiresIn below (15 min = 900 s)
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

// Redis key prefix for the accessToken JTI blocklist
const ACCESS_BLOCKLIST_PREFIX = 'blocklist:access:';

export interface TokenPayload {
  userId: string;
  organizationId: string;
  email: string;
  role: 'admin' | 'editor' | 'viewer';
  jti?: string;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateAccessToken(payload: Omit<TokenPayload, 'jti'>): string {
  // Each accessToken carries a unique jti so it can be individually revoked
  const jti = crypto.randomUUID();
  return jwt.sign({ ...payload, jti }, getJwtSecret(), { expiresIn: '15m' });
}

export async function generateRefreshToken(payload: Omit<TokenPayload, 'jti'>): Promise<string> {
  const jti = crypto.randomUUID();
  const token = jwt.sign({ ...payload, jti }, getJwtRefreshSecret(), { expiresIn: '30d' });
  
  // Store session in Redis for instant revocation support (30 days TTL)
  try {
    await redis.set(`session:${payload.userId}:${jti}`, 'active', 'EX', 30 * 24 * 60 * 60);
  } catch (err) {
    console.warn('[Auth] Failed to store session jti in Redis:', err);
  }
  
  return token;
}

export async function verifyAccessToken(token: string): Promise<TokenPayload | null> {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as TokenPayload;

    // Check JTI blocklist — revoked tokens are denied even if JWT signature is valid
    if (decoded.jti) {
      try {
        const blocked = await redis.get(`${ACCESS_BLOCKLIST_PREFIX}${decoded.jti}`);
        if (blocked) return null; // Token was explicitly revoked on logout
      } catch (err) {
        // Redis unavailable: fail-open (degrade gracefully, do not hard-block)
        console.warn('[Auth] Redis blocklist check failed (fail-open):', err);
      }
    }

    return decoded;
  } catch {
    return null;
  }
}

export async function verifyRefreshToken(token: string): Promise<TokenPayload | null> {
  try {
    const decoded = jwt.verify(token, getJwtRefreshSecret()) as TokenPayload;
    if (decoded.jti) {
      const session = await redis.get(`session:${decoded.userId}:${decoded.jti}`);
      if (!session) return null; // Revoked session
    }
    return decoded;
  } catch {
    return null;
  }
}

export async function revokeSession(userId: string, jti: string): Promise<void> {
  try {
    await redis.del(`session:${userId}:${jti}`);
  } catch (err) {
    console.warn('[Auth] Failed to revoke session:', err);
  }
}

/**
 * Adds an accessToken's JTI to the Redis blocklist.
 * TTL matches the token's remaining lifetime so the key auto-expires.
 */
export async function revokeAccessToken(token: string): Promise<void> {
  try {
    // Decode without verification — we only need the jti and exp, signature was already checked upstream
    const decoded = jwt.decode(token) as (TokenPayload & { exp?: number }) | null;
    if (!decoded?.jti) return;

    // Calculate remaining TTL: use (exp - now) clamped to ACCESS_TOKEN_TTL_SECONDS
    const now = Math.floor(Date.now() / 1000);
    const ttl = decoded.exp ? Math.max(1, decoded.exp - now) : ACCESS_TOKEN_TTL_SECONDS;

    await redis.set(`${ACCESS_BLOCKLIST_PREFIX}${decoded.jti}`, '1', 'EX', ttl);
  } catch (err) {
    console.warn('[Auth] Failed to add accessToken to blocklist:', err);
  }
}

/**
 * Extracts and verifies the authenticated user from the Request
 * Reads from Authorization header: "Bearer <token>" or "auth-token" cookie
 */
export async function getAuthUser(req: NextRequest): Promise<TokenPayload | null> {
  const authHeader = req.headers.get('Authorization');
  let token: string | null = null;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7).trim();
  } else {
    token =
      req.cookies.get('token')?.value ||
      req.cookies.get('accessToken')?.value ||
      req.cookies.get('diag_access_token')?.value ||
      null;
  }

  if (!token) return null;
  return verifyAccessToken(token);
}

/**
 * BACK-01: Determines whether cookies must be marked with secure: true.
 * - Always true in production.
 * - In local dev: true when using localhost with HTTPS (detected via protocol or headers)
 *   or when COOKIE_SECURE=true. Only false when explicitly in insecure local HTTP.
 */
export function isSecureCookie(req?: NextRequest | Request): boolean {
  if (process.env.NODE_ENV === 'production') return true;
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;

  if (req) {
    const proto = req.headers.get('x-forwarded-proto');
    if (proto === 'https') return true;
    if (proto === 'http') return false;

    if ('nextUrl' in req && req.nextUrl?.protocol) {
      return req.nextUrl.protocol === 'https:';
    }
    if (typeof req.url === 'string') {
      try {
        return new URL(req.url).protocol === 'https:';
      } catch {}
    }
  }

  const appUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl?.startsWith('https://')) return true;

  return false;
}

export const REFRESH_COOKIE_NAME = 'refreshToken';
export const LEGACY_REFRESH_COOKIE_NAME = 'diag_refresh_token';

/**
 * Standardized cookie configuration for Refresh Tokens:
 * httpOnly: true, sameSite: 'strict', path: '/api/auth'
 */
export function getRefreshTokenCookieOptions(req?: NextRequest | Request): {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'strict';
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    secure: isSecureCookie(req),
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: 30 * 24 * 60 * 60, // 30 days
  };
}

/**
 * Standardizes setting the refresh token cookie according to security requirements:
 * httpOnly: true, sameSite: 'strict', path: '/api/auth', secure: isSecureCookie(req).
 */
export function setRefreshTokenCookie(
  response: NextResponse,
  token: string,
  req?: NextRequest | Request
): void {
  const options = getRefreshTokenCookieOptions(req);
  response.cookies.set(REFRESH_COOKIE_NAME, token, options);
  response.cookies.set(LEGACY_REFRESH_COOKIE_NAME, token, options);
}

/**
 * Standardizes clearing refresh token cookies across both /api/auth and legacy / paths.
 */
export function clearRefreshTokenCookie(
  response: NextResponse,
  req?: NextRequest | Request
): void {
  const secure = isSecureCookie(req);
  // Clear from isolated /api/auth path
  response.cookies.set(REFRESH_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: 0,
  });
  response.cookies.set(LEGACY_REFRESH_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: 0,
  });

  // Also clear legacy path: '/' to prevent stale orphaned cookies
  response.cookies.set(REFRESH_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
    maxAge: 0,
  });
  response.cookies.set(LEGACY_REFRESH_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
    maxAge: 0,
  });
}

/**
 * BACK-03: Resolves trusted app origin to prevent OAuth Host Header Injection.
 * Discards unvalidated x-forwarded-host. Uses APP_URL / NEXT_PUBLIC_APP_URL or
 * strictly validates the request host against an allowlist.
 */
export function getTrustedAppOrigin(req?: NextRequest | Request): string {
  const envUrl = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (envUrl) {
    try {
      const parsed = new URL(envUrl);
      return parsed.origin;
    } catch {}
  }

  if (req) {
    let reqUrl: URL | null = null;
    try {
      reqUrl = 'nextUrl' in req && (req as any).nextUrl ? (req as any).nextUrl : new URL(req.url);
    } catch {}

    const host = req.headers.get('host') || reqUrl?.host || 'localhost:3000';
    const allowedHostPatterns = [
      /^localhost(:\d+)?$/,
      /^127\.0\.0\.1(:\d+)?$/,
      /^[a-zA-Z0-9-]+\.vercel\.app$/,
      /^[a-zA-Z0-9-]+\.prism3d\.app$/,
    ];

    const isHostAllowed = allowedHostPatterns.some((pattern) => pattern.test(host));
    const safeHost = isHostAllowed ? host : 'localhost:3000';
    const proto =
      process.env.NODE_ENV === 'production'
        ? 'https'
        : req.headers.get('x-forwarded-proto') === 'https'
        ? 'https'
        : reqUrl?.protocol?.replace(':', '') || 'http';

    return `${proto}://${safeHost}`;
  }

  return 'http://localhost:3000';
}


