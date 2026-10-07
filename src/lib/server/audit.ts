import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { prisma } from './db';
import { logger } from './logger';

export const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-goog-api-key',
  'x-gemini-api-key',
  'x-telemetry-key',
  'telemetrykey',
  'proxy-authorization',
  'x-auth-token',
  'x-csrf-token',
  'stripe-signature',
]);

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const IPV4_REGEX = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

/**
 * Obfuscates email addresses into privacy-compliant format: u***r@domain.com
 */
export function maskEmail(email: string | null | undefined): string {
  if (!email || typeof email !== 'string') return '';
  const trimmed = email.trim();
  const parts = trimmed.split('@');
  if (parts.length !== 2) return '[REDACTED_EMAIL]';

  const [local, domain] = parts;
  if (local.length <= 1) {
    return `*@${domain}`;
  }
  if (local.length === 2) {
    return `${local[0]}*@${domain}`;
  }
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

/**
 * Masks IP address to truncate host identifiers (e.g. 192.168.***.***)
 * or creates a salted SHA-256 hash for irreversible pseudonymization.
 */
export function maskIp(
  ip: string | null | undefined,
  options: { useSaltedHash?: boolean; salt?: string } = {}
): string {
  if (!ip || typeof ip !== 'string') return '[IP_REDACTED]';
  const clean = ip.trim();

  // Return salted SHA-256 hash if explicitly requested
  if (options.useSaltedHash) {
    const salt = options.salt || process.env.AUDIT_IP_SALT || 'prism-pii-masking-salt';
    return crypto.createHmac('sha256', salt).update(clean).digest('hex').substring(0, 32);
  }

  // IPv4 masking: preserves first two octets, masks the remaining two: 192.168.***.***
  const ipv4Match = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    return `${ipv4Match[1]}.${ipv4Match[2]}.***.***`;
  }

  // IPv6 masking: preserves prefix and masks suffix blocks
  if (clean.includes(':')) {
    const segments = clean.split(':');
    if (segments.length >= 2) {
      return `${segments[0]}:${segments[1]}:****:****:****:****:****:****`;
    }
    return '****:****:****:****:****:****:****:****';
  }

  return '***.***.***.***';
}

/**
 * Sanitizes User-Agent strings by stripping credentials, tokens, query params,
 * and restricting length to prevent fingerprinting or injection.
 */
export function sanitizeUserAgent(ua: string | null | undefined): string {
  if (!ua || typeof ua !== 'string') return '[UNKNOWN_UA]';
  return ua
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, '[TOKEN]')
    .replace(EMAIL_REGEX, (match) => maskEmail(match))
    .replace(/([?&](?:key|apiKey|token|secret|auth)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/[\r\n\t\0\x08\x0b\x0c]/g, '')
    .trim()
    .substring(0, 255);
}

/**
 * Redacts sensitive HTTP headers from request / response header dictionaries
 * (Authorization, Cookie, x-api-key, x-telemetry-key, etc.)
 */
export function sanitizeHeaders(
  headers: Headers | Record<string, any> | null | undefined
): Record<string, string> {
  if (!headers) return {};

  const result: Record<string, string> = {};

  if (typeof (headers as any).forEach === 'function') {
    (headers as Headers).forEach((value, key) => {
      const lowerKey = key.toLowerCase();
      if (
        SENSITIVE_HEADER_KEYS.has(lowerKey) ||
        lowerKey.includes('key') ||
        lowerKey.includes('secret') ||
        lowerKey.includes('token') ||
        lowerKey.includes('cookie') ||
        lowerKey.includes('auth')
      ) {
        result[key] = '[REDACTED]';
      } else {
        result[key] = value;
      }
    });
    return result;
  }

  for (const [key, value] of Object.entries(headers)) {
    const lowerKey = key.toLowerCase();
    if (
      SENSITIVE_HEADER_KEYS.has(lowerKey) ||
      lowerKey.includes('key') ||
      lowerKey.includes('secret') ||
      lowerKey.includes('token') ||
      lowerKey.includes('cookie') ||
      lowerKey.includes('auth')
    ) {
      result[key] = '[REDACTED]';
    } else {
      result[key] = typeof value === 'string' ? value : String(value ?? '');
    }
  }

  return result;
}

/**
 * Recursively scrubs PII (emails, IPs) and sensitive keys from audit metadata objects.
 */
export function sanitizeAuditMetadata(data: any, depth = 0): any {
  if (depth > 6 || data === null || data === undefined) return data;

  if (typeof data === 'string') {
    let sanitized = data.replace(EMAIL_REGEX, (match) => maskEmail(match));
    sanitized = sanitized.replace(IPV4_REGEX, (match) => maskIp(match));
    return sanitized;
  }

  if (typeof data !== 'object') return data;

  if (Array.isArray(data)) {
    return data.map((item) => sanitizeAuditMetadata(item, depth + 1));
  }

  const sanitized: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    const lowerKey = key.toLowerCase();
    if (
      SENSITIVE_HEADER_KEYS.has(lowerKey) ||
      lowerKey.includes('password') ||
      lowerKey.includes('secret') ||
      lowerKey.includes('apikey') ||
      lowerKey.includes('token')
    ) {
      sanitized[key] = '[REDACTED]';
    } else if (lowerKey.includes('email') && typeof value === 'string') {
      sanitized[key] = maskEmail(value);
    } else if ((lowerKey.includes('ip') || lowerKey.includes('ipaddress')) && typeof value === 'string') {
      sanitized[key] = maskIp(value);
    } else {
      sanitized[key] = sanitizeAuditMetadata(value, depth + 1);
    }
  }

  return sanitized;
}

export interface CreateAuditLogParams {
  userId?: string | null;
  orgId?: string | null;
  action: string;
  resourceId?: string | null;
  metadata?: any;
  ipAddress?: string | null;
  userAgent?: string | null;
  req?: NextRequest | Request | null;
}

/**
 * Creates a compliant AuditLog record with automated PII masking
 * (masked IP: 192.168.***.***, sanitized UA, redacted headers/secrets).
 */
export async function recordAuditLog(params: CreateAuditLogParams) {
  try {
    let rawIp = params.ipAddress;
    let rawUa = params.userAgent;

    if (params.req) {
      const forwarded = params.req.headers.get('x-forwarded-for');
      const realIp = params.req.headers.get('x-real-ip');
      rawIp = rawIp || (forwarded ? forwarded.split(',')[0].trim() : realIp || null);
      rawUa = rawUa || params.req.headers.get('user-agent');
    }

    const safeIp = rawIp ? maskIp(rawIp) : null;
    const safeUa = rawUa ? sanitizeUserAgent(rawUa) : null;
    const safeMetadata = params.metadata ? sanitizeAuditMetadata(params.metadata) : undefined;

    return await prisma.auditLog.create({
      data: {
        userId: params.userId || null,
        orgId: params.orgId || null,
        action: params.action,
        resourceId: params.resourceId || null,
        ipAddress: safeIp,
        userAgent: safeUa,
        metadata: safeMetadata,
      },
    });
  } catch (error) {
    logger.warn('[AuditLog] Failed to record audit log:', { action: params.action }, error);
    return null;
  }
}
