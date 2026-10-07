export interface CspOptions {
  nonce?: string;
  isProd?: boolean;
  extraConnectSrc?: string[];
}

/**
 * Generates a cryptographically secure 128-bit Base64 nonce for CSP script execution.
 */
export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

/**
 * Builds a Content-Security-Policy header string.
 * SEC-02 Compliance:
 * - When a nonce is provided, injects 'nonce-${nonce}' and 'strict-dynamic'
 *   so modern browsers execute nonced scripts and safely ignore 'unsafe-inline'.
 * - Excludes 'unsafe-eval' in production (Three.js shaders compile natively in GPU).
 * - Isolates background WebGL / OCR workers via worker-src 'self' blob:.
 * - Enforces upgrade-insecure-requests.
 */
export function buildContentSecurityPolicy(options: CspOptions = {}): string {
  const isProd = options.isProd ?? process.env.NODE_ENV === 'production';
  const nonce = options.nonce;

  const scriptDirectives: string[] = ["'self'"];
  if (nonce) {
    scriptDirectives.push(`'nonce-${nonce}'`, "'strict-dynamic'");
  }
  if (!isProd) {
    scriptDirectives.push("'unsafe-eval'");
  }
  // 'unsafe-inline' acts strictly as fallback for legacy browsers that lack CSP Level 3 support
  scriptDirectives.push("'unsafe-inline'");

  const connectDirectives: string[] = [
    "'self'",
    'https://generativelanguage.googleapis.com',
    'wss:',
  ];
  if (!isProd) {
    connectDirectives.push('ws:');
  }
  if (options.extraConnectSrc) {
    connectDirectives.push(...options.extraConnectSrc);
  }

  const directives: string[] = [
    "default-src 'self'",
    `script-src ${scriptDirectives.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${connectDirectives.join(' ')}`,
    "img-src 'self' data: blob: https:",
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ];

  return directives.join('; ');
}
