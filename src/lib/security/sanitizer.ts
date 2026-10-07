/**
 * Security Sanitizer Utility
 * High-performance, zero-dependency HTML/SVG sanitizer safe for all Node.js environments (Alpine, Docker, Serverless).
 * Eliminates jsdom/webidl compatibility issues while strictly enforcing XSS & tag injection prevention.
 */

/**
 * Strips all HTML tags and invisible control characters, leaving plain text only.
 * Iteratively removes tags to prevent nested tag evasion (e.g. <<script>script>).
 */
export function stripHtml(input: string | null | undefined): string {
  if (!input || typeof input !== 'string') return '';
  let clean = input;

  // First, eliminate dangerous executable blocks along with their contents
  clean = clean
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, '')
    .replace(/<embed\b[^<]*(?:(?!<\/embed>)<[^<]*)*<\/embed>/gi, '');

  let prev: string;
  let iterations = 0;
  do {
    prev = clean;
    clean = clean.replace(/<[^>]*>/g, '');
    iterations++;
  } while (clean !== prev && iterations < 10);

  return clean
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '') // remove control chars
    .replace(/(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, '') // neutralize dangerous URI schemes
    .trim();
}

/**
 * Escapes HTML characters to prevent XSS.
 */
export function escapeHtml(input: string | null | undefined): string {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitizes plain text input (e.g. user names, YAML text):
 * Strips tags and trims whitespace.
 */
export function sanitizeText(input: string | null | undefined): string {
  if (!input || typeof input !== 'string') return '';
  return stripHtml(input);
}

/**
 * FRONT-01: Defense-in-depth text sanitizer for 2D/3D diagram rendering.
 * Strictly guarantees that any text rendered in SVG, WebGL/Three.js Html overlays,
 * SpriteText, Troika-3d-text, or DOM inspector nodes is safe plain text.
 */
export function sanitizeDiagramText(input: unknown): string {
  if (input === null || input === undefined) return '';
  if (typeof input !== 'string') {
    if (typeof input === 'number' || typeof input === 'boolean') {
      return String(input);
    }
    return '';
  }
  return stripHtml(input);
}

/**
 * Sanitizes SVG markup to prevent script execution, XXE, and event handlers.
 */
export function sanitizeSVG(svgContent: string): string {
  if (!svgContent || typeof svgContent !== 'string') return '';

  // Reject entity declarations & custom doctype (XXE defense)
  if (/<!ENTITY/i.test(svgContent) || /<!DOCTYPE[^>]*\[/i.test(svgContent)) {
    throw new Error('SVG with external entities or custom DOCTYPE is prohibited.');
  }

  // Remove dangerous executable tags
  let clean = svgContent
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<foreignObject\b[^<]*(?:(?!<\/foreignObject>)<[^<]*)*<\/foreignObject>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, '')
    .replace(/<embed\b[^<]*(?:(?!<\/embed>)<[^<]*)*<\/embed>/gi, '')
    .replace(/<applet\b[^<]*(?:(?!<\/applet>)<[^<]*)*<\/applet>/gi, '');

  // Remove inline event handlers (e.g., onload, onclick, onerror, onmouseover)
  clean = clean.replace(/\s+on\w+\s*=\s*(["'][^"']*["']|[^\s>]+)/gi, '');

  // Remove javascript:, vbscript: links
  clean = clean.replace(/(?:href|xlink:href)\s*=\s*["']\s*(?:javascript|vbscript):[^"']*["']/gi, '');

  return clean;
}

/**
 * BACK-05: Recursively sanitizes object properties, stripping tags and neutralizing prototype pollution.
 */
function sanitizeObjectProperties(obj: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    const cleanKey = sanitizeText(key);
    if (typeof value === 'string') {
      result[cleanKey] = sanitizeText(value);
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      result[cleanKey] = sanitizeObjectProperties(value);
    } else if (Array.isArray(value)) {
      result[cleanKey] = value.map((item) =>
        typeof item === 'string'
          ? sanitizeText(item)
          : item && typeof item === 'object'
          ? sanitizeObjectProperties(item)
          : item
      );
    } else {
      result[cleanKey] = value;
    }
  }
  return result;
}

/**
 * BACK-05: Sanitizes free-text fields in diagram data before persistence in PostgreSQL/Prisma.
 * Sanitizes name, label, description, and properties in nodes and connections.
 */
export function sanitizeDiagramData<T extends { nodes?: any[]; connections?: any[] }>(data: T): T {
  if (!data || typeof data !== 'object') return data;

  const sanitizedNodes = Array.isArray(data.nodes)
    ? data.nodes.map((node) => {
        if (!node || typeof node !== 'object') return node;
        const sanitizedNode = { ...node };

        if (typeof sanitizedNode.name === 'string') {
          sanitizedNode.name = sanitizeText(sanitizedNode.name);
        }
        if (typeof sanitizedNode.label === 'string') {
          sanitizedNode.label = sanitizeText(sanitizedNode.label);
        }
        if (typeof sanitizedNode.description === 'string') {
          sanitizedNode.description = sanitizeText(sanitizedNode.description);
        }
        if (sanitizedNode.properties && typeof sanitizedNode.properties === 'object') {
          sanitizedNode.properties = sanitizeObjectProperties(sanitizedNode.properties);
        }

        return sanitizedNode;
      })
    : data.nodes;

  const sanitizedConnections = Array.isArray(data.connections)
    ? data.connections.map((conn) => {
        if (!conn || typeof conn !== 'object') return conn;
        const sanitizedConn = { ...conn };

        if (typeof sanitizedConn.label === 'string') {
          sanitizedConn.label = sanitizeText(sanitizedConn.label);
        }
        if (typeof sanitizedConn.description === 'string') {
          sanitizedConn.description = sanitizeText(sanitizedConn.description);
        }
        if (typeof sanitizedConn.protocol === 'string') {
          sanitizedConn.protocol = sanitizeText(sanitizedConn.protocol);
        }

        return sanitizedConn;
      })
    : data.connections;

  return {
    ...data,
    nodes: sanitizedNodes,
    connections: sanitizedConnections,
  };
}

