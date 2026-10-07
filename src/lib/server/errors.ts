import { NextResponse } from 'next/server';
import { logger } from './logger';

/**
 * Standardized Production-Ready Error Handler (BACK-06: Action 3)
 * - Conceals stack traces and internal file system paths in production.
 * - Sanitizes absolute file paths (Windows C:\... and Unix /Users/..., /home/...).
 * - Prevents leakage of internal database schemas, credentials, and Stripe internal details.
 */

// Regex patterns to detect and redact filesystem paths
const LOCAL_PATH_REGEX = /(?:[a-zA-Z]:\\[^"'\s\n\r<>)]+|\/(?:Users|home|usr|var|app|node_modules|root)\/[^"'\s\n\r<>)]+)/g;
const STACK_TRACE_LINE_REGEX = /^\s*at\s+.*$/gm;

/**
 * Sanitizes an error message by stripping filesystem paths, stack frames, and sensitive symbols.
 */
export function sanitizeErrorMessage(message: string): string {
  if (!message || typeof message !== 'string') return 'An unexpected error occurred.';
  
  return message
    .replace(STACK_TRACE_LINE_REGEX, '')
    .replace(LOCAL_PATH_REGEX, '[internal-path]')
    .trim();
}

export interface SafeErrorOptions {
  status?: number;
  fallbackMessage?: string;
  context?: Record<string, any>;
  endpoint?: string;
}

/**
 * Formats a secure, standardized JSON error response.
 * Completely suppresses stack traces and local file system paths when running in production.
 */
export function createSafeErrorResponse(
  error: unknown,
  options: SafeErrorOptions = {}
): NextResponse {
  const {
    status = 500,
    fallbackMessage = 'Internal server error. Please try again later.',
    context,
    endpoint,
  } = options;

  const isProduction = process.env.NODE_ENV === 'production';

  // Log error internally using structured logger (which redacts credentials)
  logger.error(
    error instanceof Error ? error.message : String(error),
    {
      endpoint,
      ...context,
    },
    error
  );

  let rawMessage = '';
  if (error instanceof Error) {
    rawMessage = error.message;
  } else if (typeof error === 'string') {
    rawMessage = error;
  } else {
    rawMessage = fallbackMessage;
  }

  const safeMessage = sanitizeErrorMessage(rawMessage);

  // In production, server errors (5xx) must NEVER expose raw exception details
  if (isProduction && status >= 500) {
    return NextResponse.json(
      {
        error: fallbackMessage,
        code: 'INTERNAL_SERVER_ERROR',
      },
      { status }
    );
  }

  // Client errors (4xx) can return safe sanitized message (without paths or stacks)
  return NextResponse.json(
    {
      error: safeMessage || fallbackMessage,
      ...(isProduction ? {} : { debugMessage: safeMessage }),
    },
    { status }
  );
}
