/**
 * SSRF Protection Utility for Remote URLs (e.g., thumbnailUrl).
 * - Enforces strictly http / https protocols.
 * - Blocks private network IP ranges (RFC 1918).
 * - Blocks link-local addresses (RFC 3927 / 169.254.x.x cloud metadata).
 * - Blocks loopback addresses (127.0.0.0/8, ::1, localhost).
 * - Blocks broadcast, multicast, 0.0.0.0.
 * - Enforces trusted domain allowlist (e.g. S3, Cloudinary, GCS, Dicebear).
 */

// Default trusted storage domains for diagram thumbnails
const DEFAULT_ALLOWED_DOMAINS = [
  's3.amazonaws.com',
  'res.cloudinary.com',
  'storage.googleapis.com',
  'blob.core.windows.net',
  'images.unsplash.com',
  'api.dicebear.com',
];

export function isPrivateIp(ip: string): boolean {
  let cleanIp = ip.toLowerCase();
  if (cleanIp.startsWith('::ffff:')) {
    cleanIp = cleanIp.substring(7);
  }

  // Loopback
  if (cleanIp === '127.0.0.1' || cleanIp === '::1' || cleanIp === 'localhost' || cleanIp.startsWith('127.')) {
    return true;
  }

  // 0.0.0.0 / unspecified
  if (cleanIp === '0.0.0.0' || cleanIp === '::') {
    return true;
  }

  const parts = cleanIp.split('.').map((p) => parseInt(p, 10));
  if (parts.length === 4 && parts.every((p) => !isNaN(p) && p >= 0 && p <= 255)) {
    const [b0, b1] = parts;
    // RFC 1918: 10.0.0.0/8
    if (b0 === 10) return true;
    // RFC 1918: 172.16.0.0/12 (172.16.0.0 - 172.31.255.255)
    if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;
    // RFC 1918: 192.168.0.0/16
    if (b0 === 192 && b1 === 168) return true;
    // RFC 3927: Link-local 169.254.0.0/16 (AWS/GCP/Azure Instance Metadata)
    if (b0 === 169 && b1 === 254) return true;
    // 100.64.0.0/10: Shared Address Space (Carrier-grade NAT)
    if (b0 === 100 && b1 >= 64 && b1 <= 127) return true;
    // 198.18.0.0/15: Benchmark testing
    if (b0 === 198 && (b1 === 18 || b1 === 19)) return true;
    // 224.0.0.0/4: Multicast & 240.0.0.0/4: Reserved
    if (b0 >= 224) return true;
  }

  // IPv6 private/multicast checks
  if (
    cleanIp.startsWith('fc00:') ||
    cleanIp.startsWith('fd00:') ||
    cleanIp.startsWith('fe80:') ||
    cleanIp.startsWith('ff')
  ) {
    return true;
  }

  return false;
}

export function validateSafeUrl(urlStr: string): { valid: boolean; reason?: string } {
  if (!urlStr || typeof urlStr !== 'string') {
    return { valid: false, reason: 'URL é obrigatória' };
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return { valid: false, reason: 'Formato de URL inválido' };
  }

  // 1. Strict protocol check: only http and https
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Protocolo inseguro. Apenas HTTP/HTTPS são aceitos.' };
  }

  // Reject embedded credentials
  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'URLs com credenciais embutidas são proibidas.' };
  }

  const hostname = parsed.hostname.toLowerCase();

  // 2. Reject internal/reserved hostnames
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.corp') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.home')
  ) {
    return { valid: false, reason: 'Endereços de rede interna ou loopback são estritamente proibidos.' };
  }

  // 3. Block private IP addresses
  if (isPrivateIp(hostname)) {
    return { valid: false, reason: 'Endereços IP privados ou link-local são estritamente proibidos.' };
  }

  // 4. Domain allowlist check
  const envAllowed = process.env.ALLOWED_THUMBNAIL_DOMAINS
    ? process.env.ALLOWED_THUMBNAIL_DOMAINS.split(',').map((d) => d.trim().toLowerCase())
    : [];
  const allowedList = [...DEFAULT_ALLOWED_DOMAINS, ...envAllowed];

  // Also allow the app's own origin/domain if configured
  const appOrigin = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (appOrigin) {
    try {
      allowedList.push(new URL(appOrigin).hostname.toLowerCase());
    } catch {}
  }

  const isAllowed = allowedList.some((domain) => {
    return hostname === domain || hostname.endsWith(`.${domain}`);
  });

  if (!isAllowed) {
    return {
      valid: false,
      reason: `Domínio "${hostname}" não autorizado para thumbnails. Domínios permitidos: S3, Cloudinary, GCS, Unsplash, Dicebear.`,
    };
  }

  return { valid: true };
}

/**
 * Invite Code Validation (BACK-03: Action 3)
 * Enforces strictly alphanumeric, underscore, hyphen characters with length between 8 and 32 chars: ^[a-zA-Z0-9_-]{8,32}$
 */
export const INVITE_CODE_REGEX = /^[a-zA-Z0-9_-]{8,32}$/;

export function isValidInviteCode(code: string): boolean {
  if (!code || typeof code !== 'string') return false;
  return INVITE_CODE_REGEX.test(code.trim());
}

/**
 * Extracts and strictly validates an invite code from either a raw string or a full invite URL.
 * Returns the sanitized, valid invite code or null if invalid.
 */
export function extractAndValidateInviteCode(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  let raw = input.trim();

  // If input looks like a URL or query string, extract the code parameter safely
  if (raw.includes('http://') || raw.includes('https://') || raw.includes('?') || raw.includes('/')) {
    try {
      const urlToParse = raw.startsWith('http://') || raw.startsWith('https://')
        ? raw
        : `http://localhost/${raw.replace(/^\/+/, '')}`;
      const parsedUrl = new URL(urlToParse);
      const paramCode =
        parsedUrl.searchParams.get('invite') ||
        parsedUrl.searchParams.get('join') ||
        parsedUrl.searchParams.get('code') ||
        parsedUrl.searchParams.get('workspace') ||
        parsedUrl.searchParams.get('token');

      if (paramCode) {
        raw = paramCode.trim();
      } else {
        const segments = parsedUrl.pathname.split('/').filter(Boolean);
        const lastSeg = segments[segments.length - 1];
        if (lastSeg && !['join', 'workspaces', 'api', 'register', 'login'].includes(lastSeg.toLowerCase())) {
          raw = decodeURIComponent(lastSeg).trim();
        }
      }
    } catch {
      return null;
    }
  } else if (raw.includes('=')) {
    const match = raw.match(/(?:invite|join|code|workspace|token)=([^&]+)/);
    if (match) {
      raw = decodeURIComponent(match[1]).trim();
    }
  }

  if (!INVITE_CODE_REGEX.test(raw)) {
    return null;
  }
  return raw;
}

