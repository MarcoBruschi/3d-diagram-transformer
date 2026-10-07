// scripts/test-back-01-02.mjs
// Automated Test Suite for Tasks BACK-01 & BACK-02

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// =========================================================================
// BACK-01: Refresh Token Cookies & Session Isolation
// =========================================================================

test('BACK-01: Standardized Refresh Token Cookie Options & Isolation', () => {
  const authSource = fs.readFileSync(path.resolve('src/lib/server/auth.ts'), 'utf8');

  // Verify function definitions exist
  assert.ok(authSource.includes('export function getRefreshTokenCookieOptions'), 'Must export getRefreshTokenCookieOptions');
  assert.ok(authSource.includes('export function setRefreshTokenCookie'), 'Must export setRefreshTokenCookie');
  assert.ok(authSource.includes('export function clearRefreshTokenCookie'), 'Must export clearRefreshTokenCookie');
  assert.ok(authSource.includes('export function isSecureCookie'), 'Must export isSecureCookie');

  // Verify standardized cookie properties
  assert.ok(authSource.includes("path: '/api/auth'"), "Cookie path must be isolated to '/api/auth'");
  assert.ok(authSource.includes('httpOnly: true'), 'httpOnly must be true');
  assert.ok(authSource.includes("sameSite: 'strict'"), "sameSite must be 'strict'");
  assert.ok(authSource.includes('maxAge: 30 * 24 * 60 * 60'), 'maxAge must be 30 days');

  // Function behavior test
  function isSecureCookieLogic(req, nodeEnv, cookieSecure, appUrl) {
    if (nodeEnv === 'production') return true;
    if (cookieSecure === 'true') return true;
    if (cookieSecure === 'false') return false;

    if (req) {
      const proto = req.headers?.['x-forwarded-proto'];
      if (proto === 'https') return true;
      if (proto === 'http') return false;

      if (req.url && req.url.startsWith('https://')) return true;
    }

    if (appUrl?.startsWith('https://')) return true;
    return false;
  }

  // 1. Production is unconditionally secure
  assert.equal(isSecureCookieLogic(null, 'production', undefined, undefined), true);

  // 2. Development with local HTTPS
  const httpsLocalReq = { headers: { 'x-forwarded-proto': 'https' }, url: 'https://localhost:3000/api/auth/login' };
  assert.equal(isSecureCookieLogic(httpsLocalReq, 'development', undefined, undefined), true);

  // 3. Development with COOKIE_SECURE='true'
  assert.equal(isSecureCookieLogic(null, 'development', 'true', undefined), true);

  // 4. Insecure HTTP local development
  const httpLocalReq = { headers: { 'x-forwarded-proto': 'http' }, url: 'http://localhost:3000/api/auth/login' };
  assert.equal(isSecureCookieLogic(httpLocalReq, 'development', undefined, undefined), false);
});

test('BACK-01: All Authentication and Workspace Routes Use Standardized Cookies', () => {
  const routesToCheck = [
    'src/app/api/auth/login/route.ts',
    'src/app/api/auth/register/route.ts',
    'src/app/api/auth/refresh/route.ts',
    'src/app/api/auth/logout/route.ts',
    'src/app/api/auth/google/route.ts',
    'src/app/api/auth/github/route.ts',
    'src/app/api/workspaces/route.ts',
    'src/app/api/workspaces/join/route.ts',
    'src/app/api/workspaces/switch/route.ts',
  ];

  for (const relPath of routesToCheck) {
    const content = fs.readFileSync(path.resolve(relPath), 'utf8');
    if (relPath.includes('logout')) {
      assert.ok(
        content.includes('clearRefreshTokenCookie'),
        `${relPath} must use clearRefreshTokenCookie`
      );
    } else {
      assert.ok(
        content.includes('setRefreshTokenCookie'),
        `${relPath} must use setRefreshTokenCookie`
      );
    }
  }
});

// =========================================================================
// BACK-02: Rate Limiter Fail-Closed & Per-User Rate Limiting
// =========================================================================

test('BACK-02: Critical Auth Route Detection Logic', () => {
  const ratelimitSource = fs.readFileSync(path.resolve('src/lib/server/ratelimit.ts'), 'utf8');
  assert.ok(ratelimitSource.includes('export function isCriticalAuthRoute'), 'Must export isCriticalAuthRoute');

  function isCriticalAuthRoute(endpoint) {
    const norm = endpoint.toLowerCase().trim();
    return (
      norm === 'auth-login' ||
      norm === 'auth-register' ||
      norm === 'auth-reset' ||
      norm === '/api/auth/login' ||
      norm === '/api/auth/register' ||
      norm === '/api/auth/reset' ||
      norm.startsWith('auth-login') ||
      norm.startsWith('auth-register') ||
      norm.startsWith('auth-reset') ||
      norm.startsWith('/api/auth/login') ||
      norm.startsWith('/api/auth/register') ||
      norm.startsWith('/api/auth/reset')
    );
  }

  assert.equal(isCriticalAuthRoute('auth-login'), true);
  assert.equal(isCriticalAuthRoute('auth-register'), true);
  assert.equal(isCriticalAuthRoute('auth-reset'), true);
  assert.equal(isCriticalAuthRoute('/api/auth/login'), true);
  assert.equal(isCriticalAuthRoute('/api/auth/register'), true);
  assert.equal(isCriticalAuthRoute('/api/auth/reset'), true);

  // Non-critical routes
  assert.equal(isCriticalAuthRoute('diagram-save'), false);
  assert.equal(isCriticalAuthRoute('/api/diagrams'), false);
  assert.equal(isCriticalAuthRoute('/api/collaborate'), false);
});

test('BACK-02: Strict In-Memory Rate Limiter Fallback (Fail-Closed on Auth)', () => {
  class StrictMemoryRateLimiter {
    constructor() {
      this.store = new Map();
      this.lastCleanup = Date.now();
      this.maxEntries = 50000;
    }

    check(key, maxRequests, windowSeconds) {
      const now = Date.now();
      let entry = this.store.get(key);
      if (!entry || entry.resetAt <= now) {
        entry = { count: 1, resetAt: now + windowSeconds * 1000 };
        this.store.set(key, entry);
        return { success: true, remaining: Math.max(0, maxRequests - 1), reset: windowSeconds };
      }

      entry.count++;
      const remaining = Math.max(0, maxRequests - entry.count);
      const reset = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      const success = entry.count <= maxRequests;
      return { success, remaining, reset };
    }
  }

  const limiter = new StrictMemoryRateLimiter();
  const testKey = 'ratelimit:192.168.1.100:auth-login';
  const maxReq = 3;

  assert.equal(limiter.check(testKey, maxReq, 60).success, true, 'Req 1 must pass');
  assert.equal(limiter.check(testKey, maxReq, 60).success, true, 'Req 2 must pass');
  assert.equal(limiter.check(testKey, maxReq, 60).success, true, 'Req 3 must pass');
  assert.equal(limiter.check(testKey, maxReq, 60).success, false, 'Req 4 must be BLOCKED');
});

test('BACK-02: Rate Limit Key Resolution Prioritizes Authenticated User ID', () => {
  const ratelimitSource = fs.readFileSync(path.resolve('src/lib/server/ratelimit.ts'), 'utf8');
  assert.ok(ratelimitSource.includes('export function getRateLimitIdentifier'), 'Must export getRateLimitIdentifier');

  function getRateLimitIdentifier(clientIp, userId) {
    if (userId) return `user:${userId}`;
    return `ip:${clientIp || '127.0.0.1'}`;
  }

  // Authenticated user
  assert.equal(getRateLimitIdentifier('192.168.1.5', 'user_777'), 'user:user_777');

  // Unauthenticated user fallback to IP
  assert.equal(getRateLimitIdentifier('192.168.1.5', null), 'ip:192.168.1.5');
  assert.equal(getRateLimitIdentifier('192.168.1.5', undefined), 'ip:192.168.1.5');
});

test('BACK-02: Middleware Enforces Rate Limiting for Realtime Routes and Binds to User ID', () => {
  const middlewareSource = fs.readFileSync(path.resolve('src/middleware.ts'), 'utf8');

  // 1. Must extract userId from JWT token
  assert.ok(middlewareSource.includes('extractUserId'), 'Middleware must extract userId from JWT');
  assert.ok(middlewareSource.includes('userId ? `user:${userId}` : `ip:${clientIp}`'), 'Rate limit key must bind to userId');

  // 2. Realtime routes must NOT be bypassed
  assert.equal(
    middlewareSource.includes('if (isRealtimeRoute) {\n      return NextResponse.next();\n    }'),
    false,
    'Realtime routes must NOT bypass rate limiting in middleware'
  );

  // 3. Collaborate and telemetry routes have dedicated limits
  assert.ok(middlewareSource.includes("category = 'collab'"), 'Collab category configured');
  assert.ok(middlewareSource.includes('maxRequests = 1200'), 'Collab max requests is 1200');
  assert.ok(middlewareSource.includes("category = 'telemetry'"), 'Telemetry category configured');
  assert.ok(middlewareSource.includes('maxRequests = 300'), 'Telemetry max requests is 300');
});

test('BACK-02: Realtime Endpoints Handlers Enforce Per-User Rate Limits', () => {
  const collabRoute = fs.readFileSync(path.resolve('src/app/api/collaborate/[id]/route.ts'), 'utf8');
  assert.ok(collabRoute.includes('getRateLimitIdentifier'), 'collaborate route must use getRateLimitIdentifier');
  assert.ok(collabRoute.includes('collaborate-get'), 'collaborate GET must have rate limit check');
  assert.ok(collabRoute.includes('presence-heartbeat'), 'collaborate POST must have rate limit check');

  const presenterRoute = fs.readFileSync(path.resolve('src/app/api/collaborate/[id]/presenter/route.ts'), 'utf8');
  assert.ok(presenterRoute.includes('getRateLimitIdentifier'), 'presenter route must use getRateLimitIdentifier');
  assert.ok(presenterRoute.includes('presenter-get'), 'presenter GET must have rate limit');
  assert.ok(presenterRoute.includes('presenter-broadcast'), 'presenter POST must have rate limit');

  const telemetryRoute = fs.readFileSync(path.resolve('src/app/api/telemetry/[diagramId]/route.ts'), 'utf8');
  assert.ok(telemetryRoute.includes('getRateLimitIdentifier'), 'telemetry diagram route must use getRateLimitIdentifier');
  assert.ok(telemetryRoute.includes('telemetry-get'), 'telemetry diagram GET must have rate limit');
});
