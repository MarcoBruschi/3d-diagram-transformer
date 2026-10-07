/**
 * Structured Enterprise JSON Logger
 * Formats events into NDJSON with automated PII and credential sanitization.
 * Enforces Zero-Leakage of API keys, tokens, and credentials in logs and database metadata.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'refreshtoken',
  'apikey',
  'userapikey',
  'gemini_api_key',
  'geminiapikey',
  'geminikey',
  'x-gemini-api-key',
  'x-goog-api-key',
  'x-telemetry-key',
  'telemetrykey',
  'key',
  'secret',
  'authorization',
  'cookie',
  'creditcard',
  'cvv',
  'stripe_signature',
  'stripesecretkey',
]);

/**
 * Regex to detect Google AI Studio / Gemini API keys: AIzaSy followed by 33 URL-safe characters
 */
const GEMINI_KEY_PATTERN = /AIzaSy[A-Za-z0-9_-]{33}/g;

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const IPV4_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

/**
 * Redacts any embedded secrets in a string (URL query params, headers, or raw API keys)
 */
export function redactSensitiveString(input: string | null | undefined): string {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(GEMINI_KEY_PATTERN, '[REDACTED]')
    .replace(/([?&](?:key|apiKey|token|secret)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(x-goog-api-key\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(x-gemini-api-key\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(x-telemetry-key\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(cookie\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/(authorization\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]');
}

function maskEmailInline(email: string): string {
  const parts = email.split('@');
  if (parts.length !== 2) return '[REDACTED_EMAIL]';
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

function maskIpInline(ip: string): string {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) return `${m[1]}.${m[2]}.***.***`;
  return '***.***.***.***';
}

/**
 * Recursively redacts sensitive keys and secret values in objects or arrays,
 * and masks PII (emails: u***r@domain.com, IPs: 192.168.***.***).
 */
export function redactSensitiveData(data: any, depth: number = 0): any {
  if (depth > 6 || data === null || data === undefined) {
    return data;
  }

  if (typeof data === 'string') {
    let sanitized = redactSensitiveString(data);
    return sanitized;
  }

  if (typeof data !== 'object') {
    return data;
  }

  if (Array.isArray(data)) {
    return data.map((item) => redactSensitiveData(item, depth + 1));
  }

  const sanitized: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    const lowerKey = key.toLowerCase();
    if (SENSITIVE_KEYS.has(lowerKey)) {
      sanitized[key] = '[REDACTED]';
    } else if (lowerKey.includes('email') && typeof value === 'string') {
      sanitized[key] = maskEmailInline(value);
    } else if ((lowerKey.includes('ip') || lowerKey.includes('ipaddress')) && typeof value === 'string') {
      sanitized[key] = maskIpInline(value);
    } else if (typeof value === 'string') {
      sanitized[key] = redactSensitiveString(value);
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = redactSensitiveData(value, depth + 1);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export interface LogContext {
  service?: string;
  requestId?: string;
  orgId?: string;
  userId?: string;
  endpoint?: string;
  [key: string]: any;
}

class Logger {
  private formatLog(level: LogLevel, message: string, context?: LogContext, error?: Error | unknown) {
    const safeMessage = redactSensitiveString(message);
    const entry: Record<string, any> = {
      timestamp: new Date().toISOString(),
      level,
      message: safeMessage,
      service: context?.service || 'diagram3d-api',
      env: process.env.NODE_ENV || 'development',
    };

    if (context?.requestId) entry.requestId = context.requestId;
    if (context?.orgId) entry.orgId = context.orgId;
    if (context?.userId) entry.userId = context.userId;
    if (context?.endpoint) entry.endpoint = context.endpoint;

    if (context) {
      const { service, requestId, orgId, userId, endpoint, ...restContext } = context;
      if (Object.keys(restContext).length > 0) {
        entry.metadata = redactSensitiveData(restContext);
      }
    }

    if (error) {
      if (error instanceof Error) {
        entry.error = {
          name: error.name,
          message: redactSensitiveString(error.message),
          stack: process.env.NODE_ENV === 'production' ? undefined : redactSensitiveString(error.stack || ''),
        };
      } else {
        entry.error = { message: redactSensitiveString(String(error)) };
      }
    }

    return entry;
  }

  public info(message: string, context?: LogContext) {
    const entry = this.formatLog('info', message, context);
    console.log(JSON.stringify(entry));
  }

  public warn(message: string, context?: LogContext, error?: unknown) {
    const entry = this.formatLog('warn', message, context, error);
    console.warn(JSON.stringify(entry));
  }

  public error(message: string, context?: LogContext, error?: unknown) {
    const entry = this.formatLog('error', message, context, error);
    console.error(JSON.stringify(entry));
  }

  public debug(message: string, context?: LogContext) {
    if (process.env.NODE_ENV !== 'production') {
      const entry = this.formatLog('debug', message, context);
      console.debug(JSON.stringify(entry));
    }
  }
}

export const logger = new Logger();
