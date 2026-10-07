// scripts/test-front-02-03.mjs
// Automated Verification Suite for Tarefas FRONT-02 and FRONT-03

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Import formatUserErrorMessage directly from Toast.tsx
import { formatUserErrorMessage } from '../src/components/ui/Toast.tsx';

test('FRONT-02: ForgotPasswordForm UI, Anti-Enumeration & Security Checks', () => {
  const formPath = path.resolve('src/components/auth/ForgotPasswordForm.tsx');
  const pagePath = path.resolve('src/app/auth/forgot-password/page.tsx');
  const authFormPath = path.resolve('src/components/auth/AuthForm.tsx');

  assert.equal(fs.existsSync(formPath), true, 'ForgotPasswordForm.tsx must exist');
  assert.equal(fs.existsSync(pagePath), true, 'forgot-password/page.tsx must exist');
  assert.equal(fs.existsSync(authFormPath), true, 'AuthForm.tsx must exist');

  const formCode = fs.readFileSync(formPath, 'utf8');
  const authFormCode = fs.readFileSync(authFormPath, 'utf8');

  // Verify generic anti-enumeration response message
  assert.ok(
    formCode.includes('Se o e-mail informado estiver registrado em nossa plataforma') ||
    formCode.includes('Se o e-mail informado estiver cadastrado em nossa plataforma'),
    'ForgotPasswordForm must return generic anti-enumeration message'
  );

  // Verify cooldown timer implementation
  assert.ok(
    formCode.includes('resendCooldown') || formCode.includes('cooldown'),
    'ForgotPasswordForm must have resend cooldown timer'
  );

  // Verify email validation regex
  assert.ok(
    formCode.includes('@') && formCode.includes('test('),
    'ForgotPasswordForm must validate email format'
  );

  // Verify AuthForm links to forgot-password instead of window.alert()
  assert.equal(
    authFormCode.includes('alert('),
    false,
    'AuthForm must not use alert() for forgot password'
  );
  assert.ok(
    authFormCode.includes('/auth/forgot-password'),
    'AuthForm must link to /auth/forgot-password'
  );
});

test('FRONT-02: ResetPassword Page & Password Strength Validation', () => {
  const resetPagePath = path.resolve('src/app/auth/reset-password/page.tsx');
  assert.equal(fs.existsSync(resetPagePath), true, 'reset-password/page.tsx must exist');

  const pageCode = fs.readFileSync(resetPagePath, 'utf8');

  // Check token parameter extraction
  assert.ok(
    pageCode.includes('searchParams.get') || pageCode.includes('useSearchParams'),
    'Reset password page must extract token from searchParams'
  );

  // Check password strength criteria
  assert.ok(pageCode.includes('minLength'), 'Must check minimum length');
  assert.ok(pageCode.includes('hasUpper'), 'Must check uppercase requirement');
  assert.ok(pageCode.includes('hasLower'), 'Must check lowercase requirement');
  assert.ok(pageCode.includes('hasNumber'), 'Must check number requirement');
  assert.ok(pageCode.includes('hasSpecial'), 'Must check special character requirement');

  // Check matching password validation
  assert.ok(
    pageCode.includes('isMatching') || pageCode.includes('confirmPassword'),
    'Must check that passwords match'
  );

  // Check token missing warning/state
  assert.ok(
    pageCode.includes('Token de Redefinição Ausente') || pageCode.includes('Token Ausente'),
    'Must inform user when token is missing'
  );
});

test('FRONT-02: Backend API Routes for Password Reset', () => {
  const forgotRoutePath = path.resolve('src/app/api/auth/forgot-password/route.ts');
  const resetRoutePath = path.resolve('src/app/api/auth/reset-password/route.ts');

  assert.equal(fs.existsSync(forgotRoutePath), true, 'forgot-password API route must exist');
  assert.equal(fs.existsSync(resetRoutePath), true, 'reset-password API route must exist');

  const forgotCode = fs.readFileSync(forgotRoutePath, 'utf8');
  const resetCode = fs.readFileSync(resetRoutePath, 'utf8');

  // Anti-enumeration: returns identical message on non-existent email
  assert.ok(
    forgotCode.includes('GENERIC_SUCCESS_MESSAGE') &&
    forgotCode.includes('Se o e-mail informado estiver cadastrado em nossa plataforma'),
    'forgot-password route must return identical message for all emails'
  );

  // Constant-time mitigation against timing enumeration attacks
  assert.ok(
    forgotCode.includes('setTimeout') || forgotCode.includes('sleep') || forgotCode.includes('delay'),
    'forgot-password route must simulate constant-time delay for non-existent emails'
  );

  // Check Rate Limiting
  assert.ok(
    forgotCode.includes('checkRateLimit') || forgotCode.includes('ratelimit'),
    'forgot-password route must enforce rate limiting'
  );
  assert.ok(
    resetCode.includes('checkRateLimit') || resetCode.includes('ratelimit'),
    'reset-password route must enforce rate limiting'
  );

  // High entropy token generation (at least 32 bytes)
  assert.ok(
    forgotCode.includes('randomBytes'),
    'forgot-password route must generate cryptographically strong token with randomBytes'
  );

  // Password hashing with bcrypt
  assert.ok(
    resetCode.includes('hashPassword') || resetCode.includes('bcrypt'),
    'reset-password route must hash password with bcrypt'
  );

  // Token consumption (single-use deletion)
  assert.ok(
    resetCode.includes('redis.del') || resetCode.includes('delete'),
    'reset-password route must delete token after consumption'
  );
});

test('FRONT-03: formatUserErrorMessage Sanitizes Leaks and Stacks', () => {
  // 1. Stack trace leakage
  const stackError = new Error('Database connection failed\n    at Query.run (/app/node_modules/pg/lib/query.js:12:4)\n    at Connection.query');
  const sanitizedStack = formatUserErrorMessage(stackError);
  assert.equal(sanitizedStack.includes('at Query.run'), false, 'Stack traces must be completely stripped');
  assert.equal(sanitizedStack.includes('node_modules'), false, 'Internal file modules must not be leaked');

  // 2. Prisma database errors
  const prismaError = 'Invalid `prisma.user.findUnique()` invocation: Error P2002: Unique constraint failed on the fields: (`email`)';
  const sanitizedPrisma = formatUserErrorMessage(prismaError);
  assert.equal(sanitizedPrisma.includes('P2002'), false, 'Prisma error code must not be exposed');
  assert.equal(sanitizedPrisma.includes('prisma.user'), false, 'Prisma query details must not be exposed');
  assert.ok(sanitizedPrisma.includes('instabilidade na consulta de dados'), 'Should show generic database instability notice');

  // 3. PostgreSQL syntax or schema leaks
  const sqlError = 'syntax error at or near "SELECT" relation "users" does not exist';
  const sanitizedSql = formatUserErrorMessage(sqlError);
  assert.equal(sanitizedSql.includes('relation "users"'), false, 'Database table schema must not be exposed');

  // 4. Local file paths (Windows & Unix)
  const winPathError = 'Cannot read file C:\\Users\\mabru\\Documents\\3d-diagram-transformer\\secret.env';
  assert.equal(formatUserErrorMessage(winPathError).includes('C:\\Users'), false, 'Windows paths must be masked');

  const unixPathError = 'Failed opening /var/app/current/config.json: permission denied';
  assert.equal(formatUserErrorMessage(unixPathError).includes('/var/app'), false, 'Unix server paths must be masked');

  // 5. Network / Fetch failures
  const netError = 'TypeError: fetch failed (ECONNREFUSED 127.0.0.1:5432)';
  const sanitizedNet = formatUserErrorMessage(netError);
  assert.equal(sanitizedNet.includes('127.0.0.1'), false, 'Internal IP must not be exposed');
  assert.ok(sanitizedNet.includes('conexão com a internet') || sanitizedNet.includes('conectar'), 'Friendly network error');

  // 6. HTTP 503 Service Unavailable
  const err503 = 'HTTP 503: Service Temporarily Unavailable';
  const sanitized503 = formatUserErrorMessage(err503);
  assert.ok(sanitized503.includes('manutenção') || sanitized503.includes('indisponível'), 'Friendly 503 maintenance message');

  // 7. HTTP 429 Too Many Requests
  const err429 = 'HTTP 429: Too Many Requests';
  const sanitized429 = formatUserErrorMessage(err429);
  assert.ok(sanitized429.includes('Muitas tentativas'), 'Friendly 429 rate limit message');
});

test('FRONT-03: HTTP 429 Rate Limiting Interception & Countdown in API Clients', () => {
  const clientPath = path.resolve('src/lib/api/client.ts');
  const apiClientPath = path.resolve('src/lib/api/apiClient.ts');
  const toastPath = path.resolve('src/components/ui/Toast.tsx');

  assert.equal(fs.existsSync(clientPath), true, 'src/lib/api/client.ts must exist');
  assert.equal(fs.existsSync(apiClientPath), true, 'src/lib/api/apiClient.ts must exist');
  assert.equal(fs.existsSync(toastPath), true, 'src/components/ui/Toast.tsx must exist');

  const clientCode = fs.readFileSync(clientPath, 'utf8');
  const apiClientCode = fs.readFileSync(apiClientPath, 'utf8');
  const toastCode = fs.readFileSync(toastPath, 'utf8');

  // 429 handling in client.ts
  assert.ok(clientCode.includes('429'), 'client.ts must check status 429');
  assert.ok(clientCode.includes('retry-after') || clientCode.includes('Retry-After'), 'client.ts must inspect Retry-After header');
  assert.ok(clientCode.includes('toast.rateLimit') || clientCode.includes('RateLimit'), 'client.ts must trigger rate limit toast');

  // 429 handling in apiClient.ts
  assert.ok(apiClientCode.includes('429'), 'apiClient.ts must check status 429');
  assert.ok(apiClientCode.includes('toast.rateLimit'), 'apiClient.ts must trigger rate limit toast');

  // Countdown timer in Toast.tsx
  assert.ok(toastCode.includes('setInterval'), 'Toast.tsx must run countdown interval');
  assert.ok(toastCode.includes('remainingSeconds'), 'Toast.tsx must track remainingSeconds');
  assert.ok(toastCode.includes('Muitas tentativas. Aguarde'), 'Toast.tsx must render countdown text');
});

test('FRONT-03: ErrorBoundaries sanitize error display', () => {
  const errorPath = path.resolve('src/app/error.tsx');
  const globalErrorPath = path.resolve('src/app/global-error.tsx');

  const errorCode = fs.readFileSync(errorPath, 'utf8');
  const globalErrorCode = fs.readFileSync(globalErrorPath, 'utf8');

  assert.ok(
    errorCode.includes('formatUserErrorMessage'),
    'src/app/error.tsx must import and use formatUserErrorMessage'
  );
  assert.ok(
    globalErrorCode.includes('formatUserErrorMessage'),
    'src/app/global-error.tsx must import and use formatUserErrorMessage'
  );
});
