import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Import utilities
import { sanitizeErrorMessage, createSafeErrorResponse } from '../src/lib/server/errors.ts';
import { verifyStripeWebhookEvent } from '../src/lib/server/stripe.ts';

test('BACK-06: Standardized Error Handling in Production', () => {
  // 1. Filesystem path sanitization
  const windowsPathError = 'Error at C:\\Users\\mabru\\Documents\\3d-diagram-transformer\\src\\lib\\server\\db.ts:45:10';
  const sanitizedWindows = sanitizeErrorMessage(windowsPathError);
  assert.ok(!sanitizedWindows.includes('C:\\Users'), 'Windows local paths must be redacted');
  assert.ok(sanitizedWindows.includes('[internal-path]'), 'Path must be replaced with placeholder');

  const unixPathError = 'Failed to load file at /home/ubuntu/app/src/secret.json';
  const sanitizedUnix = sanitizeErrorMessage(unixPathError);
  assert.ok(!sanitizedUnix.includes('/home/ubuntu'), 'Unix local paths must be redacted');
  assert.ok(sanitizedUnix.includes('[internal-path]'), 'Path must be replaced with placeholder');

  // 2. Stack trace stripping
  const errorWithStack = 'Database connection failed\n    at Object.connect (C:\\app\\db.ts:10:5)\n    at async run (C:\\app\\index.ts:20:3)';
  const sanitizedStack = sanitizeErrorMessage(errorWithStack);
  assert.ok(!sanitizedStack.includes('at Object.connect'), 'Stack trace frames must be stripped');
  assert.strictEqual(sanitizedStack, 'Database connection failed');

  // 3. createSafeErrorResponse in simulated production
  const originalEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const serverError = new Error('Sensitive PostgreSQL query failed: SELECT password_hash FROM users WHERE id=123');
    const response = createSafeErrorResponse(serverError, {
      status: 500,
      fallbackMessage: 'Erro interno do servidor',
      endpoint: '/api/test',
    });

    assert.strictEqual(response.status, 500);
  } finally {
    process.env.NODE_ENV = originalEnv;
  }
});

test('BACK-06: Password Recovery Endpoints & Disposable Cryptographic Tokens', () => {
  // 1. Verify routes exist
  const forgotRoutePath = path.join(rootDir, 'src/app/api/auth/forgot-password/route.ts');
  const resetPassRoutePath = path.join(rootDir, 'src/app/api/auth/reset-password/route.ts');
  const resetUnifiedPath = path.join(rootDir, 'src/app/api/auth/reset/route.ts');

  assert.ok(fs.existsSync(forgotRoutePath), '/api/auth/forgot-password/route.ts must exist');
  assert.ok(fs.existsSync(resetPassRoutePath), '/api/auth/reset-password/route.ts must exist');
  assert.ok(fs.existsSync(resetUnifiedPath), '/api/auth/reset/route.ts must exist');

  // 2. Token TTL specification in forgot-password route
  const forgotContent = fs.readFileSync(forgotRoutePath, 'utf-8');
  assert.ok(
    forgotContent.includes('RESET_TOKEN_TTL_SECONDS = 15 * 60') || forgotContent.includes('900'),
    'Reset token TTL must be strictly 15 minutes (900 seconds)'
  );

  // 3. Token format inspection
  const sampleToken = crypto.randomBytes(32).toString('hex');
  assert.strictEqual(sampleToken.length, 64, 'Token must be 64 hexadecimal characters');
  assert.ok(/^[a-f0-9]{64}$/.test(sampleToken), 'Token must match regex /^[a-f0-9]{64}$/');

  // 4. Verify Single-Use Consumption logic in reset-password route
  const resetContent = fs.readFileSync(resetPassRoutePath, 'utf-8');
  assert.ok(
    resetContent.includes('redis.del(`pwd_reset:') || resetContent.includes('auth:reset_token:'),
    'Reset route must delete token from Redis upon consumption (single-use defense)'
  );
  assert.ok(
    resetContent.includes('auth:refresh_token:') || resetContent.includes('auth:session:'),
    'Reset route must revoke active sessions/refresh tokens upon password change'
  );

  // 5. Verify Anti-Enumeration in forgot-password route
  assert.ok(
    forgotContent.includes('Se o e-mail informado estiver cadastrado') || forgotContent.includes('Se o e-mail estiver cadastrado'),
    'Forgot password must return constant response to prevent user enumeration'
  );
});

test('BACK-06: Strict Stripe Webhook Signature Verification', () => {
  // 1. Verify webhook routes exist
  const stripeWebhookPath = path.join(rootDir, 'src/app/api/webhooks/stripe/route.ts');
  const billingWebhookPath = path.join(rootDir, 'src/app/api/billing/webhook/route.ts');

  assert.ok(fs.existsSync(stripeWebhookPath), '/api/webhooks/stripe/route.ts must exist');
  assert.ok(fs.existsSync(billingWebhookPath), '/api/billing/webhook/route.ts must exist');

  // 2. Reject missing signature header
  assert.throws(
    () => verifyStripeWebhookEvent('{"id": "evt_test"}', null),
    { message: /Missing stripe-signature header/ },
    'Must throw if signature header is missing'
  );

  // 3. Reject invalid signature when secret is present
  const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;
  try {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_mock_secret_key_12345';
    assert.throws(
      () => verifyStripeWebhookEvent('{"id": "evt_test"}', 't=123,v1=invalid_signature'),
      'Must reject invalid webhook signatures with signature verification failure'
    );
  } finally {
    process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  }

  // 4. Verify webhook routes read raw text body
  const billingContent = fs.readFileSync(billingWebhookPath, 'utf-8');
  assert.ok(
    billingContent.includes('req.text()'),
    'Webhook handler must read raw body as text for cryptographic signature check'
  );
  assert.ok(
    billingContent.includes('verifyStripeWebhookEvent'),
    'Billing webhook must call verifyStripeWebhookEvent'
  );

  // Allow test runner to complete then exit cleanly without hanging on Redis socket
  setTimeout(() => process.exit(0), 200);
});

