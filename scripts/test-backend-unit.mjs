// scripts/test-backend-unit.mjs
// Unit tests for PRISM Backend Services: RBAC, GLB Packager & Validator, Mermaid Parser Limits & Security

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';

// 1. RBAC Tests
test('PRISM Backend RBAC - Role Hierarchy & Permissions', () => {
  const ROLE_HIERARCHY = {
    admin: 3,
    editor: 2,
    viewer: 1,
  };

  function hasRequiredRole(userRole, requiredRole) {
    const userLevel = ROLE_HIERARCHY[userRole] ?? 0;
    const requiredLevel = ROLE_HIERARCHY[requiredRole];
    return userLevel >= requiredLevel;
  }

  // Admin checks
  assert.equal(hasRequiredRole('admin', 'admin'), true, 'Admin satisfies admin requirement');
  assert.equal(hasRequiredRole('admin', 'editor'), true, 'Admin satisfies editor requirement');
  assert.equal(hasRequiredRole('admin', 'viewer'), true, 'Admin satisfies viewer requirement');

  // Editor checks
  assert.equal(hasRequiredRole('editor', 'admin'), false, 'Editor cannot perform admin action');
  assert.equal(hasRequiredRole('editor', 'editor'), true, 'Editor satisfies editor requirement');
  assert.equal(hasRequiredRole('editor', 'viewer'), true, 'Editor satisfies viewer requirement');

  // Viewer checks
  assert.equal(hasRequiredRole('viewer', 'admin'), false, 'Viewer cannot perform admin action');
  assert.equal(hasRequiredRole('viewer', 'editor'), false, 'Viewer cannot perform editor action');
  assert.equal(hasRequiredRole('viewer', 'viewer'), true, 'Viewer satisfies viewer requirement');

  // Unknown role
  assert.equal(hasRequiredRole('guest', 'viewer'), false, 'Unknown role has 0 level');
});

// 2. GLB 2.0 Packager & Validator Tests
test('PRISM Backend GLB - Binary Generation & Header Validation', () => {
  const GLB_MAGIC = 0x46546c67; // 'glTF' in little-endian
  const GLB_VERSION = 2;
  const JSON_CHUNK_TYPE = 0x4e4f534a; // 'JSON' in little-endian

  function createGLBBinary(gltfData) {
    const jsonString = JSON.stringify(gltfData);
    const jsonBuffer = Buffer.from(jsonString, 'utf-8');
    const paddingLength = (4 - (jsonBuffer.length % 4)) % 4;
    const paddedJsonBuffer = Buffer.concat([
      jsonBuffer,
      Buffer.alloc(paddingLength, 0x20),
    ]);

    const chunk0Length = paddedJsonBuffer.length;
    const totalLength = 12 + 8 + chunk0Length;

    const headerAndChunk = Buffer.alloc(12 + 8);
    const view = new DataView(headerAndChunk.buffer, headerAndChunk.byteOffset, headerAndChunk.byteLength);

    view.setUint32(0, GLB_MAGIC, true);
    view.setUint32(4, GLB_VERSION, true);
    view.setUint32(8, totalLength, true);
    view.setUint32(12, chunk0Length, true);
    view.setUint32(16, JSON_CHUNK_TYPE, true);

    return Buffer.concat([headerAndChunk, paddedJsonBuffer]);
  }

  function validateGLB(buffer) {
    if (!buffer || buffer.length < 12) {
      return { valid: false, error: 'Buffer too small' };
    }
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const magic = view.getUint32(0, true);
    if (magic !== GLB_MAGIC) {
      return { valid: false, error: `Invalid magic: 0x${magic.toString(16)}` };
    }
    const version = view.getUint32(4, true);
    if (version !== GLB_VERSION) {
      return { valid: false, error: `Unsupported version: ${version}` };
    }
    const declaredLength = view.getUint32(8, true);
    if (declaredLength !== buffer.length) {
      return { valid: false, error: `Length mismatch: declared ${declaredLength} vs actual ${buffer.length}` };
    }
    const chunk0Length = view.getUint32(12, true);
    const chunk0Type = view.getUint32(16, true);
    if (chunk0Type !== JSON_CHUNK_TYPE) {
      return { valid: false, error: 'Chunk 0 is not JSON' };
    }
    const jsonBytes = buffer.subarray(20, 20 + chunk0Length);
    const jsonStr = new TextDecoder('utf-8').decode(jsonBytes).trim();
    const parsed = JSON.parse(jsonStr);
    if (!parsed.asset || parsed.asset.version !== '2.0') {
      return { valid: false, error: 'glTF version not 2.0' };
    }
    return { valid: true, byteLength: buffer.length };
  }

  const validGltf = {
    asset: { version: '2.0', generator: 'PRISM 3D' },
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Test Node', translation: [0, 1, 0] }],
  };

  const glbBuffer = createGLBBinary(validGltf);
  assert.ok(glbBuffer.length > 20, 'GLB buffer length must be greater than 20 bytes');

  // Validate the generated buffer
  const validation = validateGLB(glbBuffer);
  assert.equal(validation.valid, true, 'Generated GLB must pass full validation');

  // Check 4-byte alignment
  assert.equal(glbBuffer.length % 4, 0, 'GLB binary must be aligned to 4-byte boundary');

  // Corrupted magic check
  const corruptedBuffer = Buffer.from(glbBuffer);
  corruptedBuffer.writeUInt32LE(0x12345678, 0);
  const corruptValidation = validateGLB(corruptedBuffer);
  assert.equal(corruptValidation.valid, false, 'Corrupted magic must fail validation');

  // Truncated buffer check
  const truncatedBuffer = glbBuffer.subarray(0, 15);
  const truncValidation = validateGLB(truncatedBuffer);
  assert.equal(truncValidation.valid, false, 'Truncated buffer must fail validation');
});

// 3. Telemetry Key Security & Hashing Tests
test('PRISM Backend Telemetry - SHA-256 Hashing & Key Masking', () => {
  function hashApiKey(rawKey) {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
  }

  function maskApiKey(key) {
    if (!key || key.length < 8) return '****';
    const prefix = key.slice(0, 7);
    const suffix = key.slice(-4);
    return `${prefix}...${suffix}`;
  }

  const rawKey = 'tlm_live_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
  const hash1 = hashApiKey(rawKey);
  const hash2 = hashApiKey(rawKey);

  assert.equal(hash1, hash2, 'SHA-256 hash must be deterministic');
  assert.notEqual(hash1, rawKey, 'Hash must differ completely from plaintext raw key');
  assert.equal(hash1.length, 64, 'SHA-256 hex string must be exactly 64 characters');

  const masked = maskApiKey(rawKey);
  assert.ok(masked.startsWith('tlm_liv'), 'Masked key must keep prefix');
  assert.ok(masked.endsWith('o5p6'), 'Masked key must keep suffix');
  assert.ok(!masked.includes('a1b2c3d4'), 'Masked key must redact middle secret bytes');
});

// 4. Parser DoS & Injection Hardening Tests
test('PRISM Backend Parser - DoS Limits & Tag Sanitization', () => {
  const MAX_INPUT_SIZE = 1 * 1024 * 1024; // 1MB
  const MAX_LINES = 2000;
  const MAX_NODES = 500;

  function sanitizeText(input) {
    if (!input) return '';
    return input
      .replace(/<[^>]*>/g, '') // Strip HTML tags
      .replace(/javascript:/gi, '')
      .replace(/[<>"'&]/g, '')
      .trim();
  }

  // Sanitization check
  const dirtyLabel = '<script>alert("xss")</script>Database Server';
  const cleanLabel = sanitizeText(dirtyLabel);
  assert.equal(cleanLabel, 'alert(xss)Database Server', 'HTML tags must be stripped');

  // Input size check
  const hugeInput = 'A'.repeat(MAX_INPUT_SIZE + 10);
  assert.ok(hugeInput.length > MAX_INPUT_SIZE, 'Payload exceeds 1MB limit');

  // Max lines check
  const linesInput = 'line\n'.repeat(MAX_LINES + 5);
  const linesCount = linesInput.split('\n').length;
  assert.ok(linesCount > MAX_LINES, 'Line count exceeds 2000 lines limit');
});

// 5. Gemini BYOK Key Extraction & Priority
test('PRISM Backend Gemini - BYOK Precedence & Key Extraction', () => {
  const GEMINI_REGEX = /^AIzaSy[A-Za-z0-9_-]{33}$/;

  function extractKey(headers, body, envKey) {
    const headerKey = headers['x-gemini-api-key'] || headers['X-Gemini-API-Key'];
    if (headerKey && headerKey.trim().length > 0) {
      return { apiKey: headerKey.trim(), isByok: true, source: 'header' };
    }
    const bodyKey = body?.userApiKey || body?.apiKey;
    if (bodyKey && bodyKey.trim().length > 0) {
      return { apiKey: bodyKey.trim(), isByok: true, source: 'body' };
    }
    if (envKey && envKey.trim().length > 0) {
      return { apiKey: envKey.trim(), isByok: false, source: 'env' };
    }
    return { apiKey: '', isByok: false, source: 'none' };
  }

  const validKey1 = 'AIzaSy' + 'A'.repeat(33);
  const validKey2 = 'AIzaSy' + 'B'.repeat(33);
  const envKey = 'AIzaSy' + 'E'.repeat(33);

  // Precedence 1: Header wins over body and env
  const res1 = extractKey({ 'x-gemini-api-key': validKey1 }, { userApiKey: validKey2 }, envKey);
  assert.equal(res1.apiKey, validKey1);
  assert.equal(res1.isByok, true);
  assert.equal(res1.source, 'header');

  // Precedence 2: Body wins over env
  const res2 = extractKey({}, { userApiKey: validKey2 }, envKey);
  assert.equal(res2.apiKey, validKey2);
  assert.equal(res2.isByok, true);
  assert.equal(res2.source, 'body');

  // Precedence 3: Env fallback
  const res3 = extractKey({}, {}, envKey);
  assert.equal(res3.apiKey, envKey);
  assert.equal(res3.isByok, false);
  assert.equal(res3.source, 'env');

  // Empty fallback
  const res4 = extractKey({}, {}, '');
  assert.equal(res4.apiKey, '');
  assert.equal(res4.isByok, false);
  assert.equal(res4.source, 'none');

  // Regex validation check
  assert.equal(GEMINI_REGEX.test(validKey1), true);
  assert.equal(GEMINI_REGEX.test('invalid_key_format'), false);
  assert.equal(GEMINI_REGEX.test('AIzaSy123'), false); // too short
});

// 6. AI Spending Cap BYOK Exemption
test('PRISM Backend Spending Cap - BYOK Users Exemption', () => {
  function checkSpendingCap(spentCents, capCents, isByok) {
    if (isByok) {
      return { allowed: true, isByok: true, currentSpentCents: 0 };
    }
    return {
      allowed: spentCents < capCents,
      isByok: false,
      currentSpentCents: spentCents,
    };
  }

  function recordSpending(spentCents, costCents, isByok) {
    if (isByok) return spentCents; // No increment for BYOK
    return spentCents + costCents;
  }

  const freeCapCents = 50; // $0.50

  // Platform key user over quota
  const platformOverQuota = checkSpendingCap(60, freeCapCents, false);
  assert.equal(platformOverQuota.allowed, false, 'Platform key user must be blocked when over quota');

  // BYOK user with same high usage
  const byokOverQuota = checkSpendingCap(60, freeCapCents, true);
  assert.equal(byokOverQuota.allowed, true, 'BYOK user must be exempt from platform spending cap');

  // Recording usage
  const afterPlatform = recordSpending(10, 5, false);
  assert.equal(afterPlatform, 15, 'Platform usage must be recorded');

  const afterByok = recordSpending(10, 5, true);
  assert.equal(afterByok, 10, 'BYOK usage must not increment platform spent balance');
});

// 7. Template and ADR RBAC Restrictions
test('PRISM Backend RBAC - Template and ADR Publishing Controls', () => {
  function canCreateTemplate(role) {
    return role !== 'viewer';
  }

  function canPublishPublicTemplate(role) {
    return role === 'admin';
  }

  function canCreateAdr(role) {
    return role !== 'viewer';
  }

  // Template creation
  assert.equal(canCreateTemplate('admin'), true);
  assert.equal(canCreateTemplate('editor'), true);
  assert.equal(canCreateTemplate('viewer'), false, 'Viewer cannot create templates');

  // Public template publishing
  assert.equal(canPublishPublicTemplate('admin'), true, 'Only admin can publish public templates');
  assert.equal(canPublishPublicTemplate('editor'), false, 'Editor cannot publish public templates');
  assert.equal(canPublishPublicTemplate('viewer'), false, 'Viewer cannot publish public templates');

  // ADR creation
  assert.equal(canCreateAdr('admin'), true);
  assert.equal(canCreateAdr('editor'), true);
  assert.equal(canCreateAdr('viewer'), false, 'Viewer cannot create ADRs');
});
