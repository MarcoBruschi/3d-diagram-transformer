import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Import utilities
import { sanitizeDiagramData, sanitizeText } from '../src/lib/security/sanitizer.js';
import { isPrivateIp, validateSafeUrl, INVITE_CODE_REGEX, extractAndValidateInviteCode } from '../src/lib/security/ssrf.js';
import { getTrustedAppOrigin } from '../src/lib/server/auth.js';

test('BACK-04: Strict Zod schemas and Mass Assignment protection', async () => {
  // Check diagrams route schemas for .strict()
  const diagramIdRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/diagrams/[id]/route.ts'), 'utf-8');
  assert.ok(diagramIdRoute.includes('UpdateDiagramSchema = z.object'), 'UpdateDiagramSchema must exist');
  assert.ok(diagramIdRoute.includes('.strict()'), 'UpdateDiagramSchema must use .strict()');

  const diagramsRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/diagrams/route.ts'), 'utf-8');
  assert.ok(diagramsRoute.includes('CreateDiagramSchema = z.object'), 'CreateDiagramSchema must exist');
  assert.ok(diagramsRoute.includes('.strict()'), 'CreateDiagramSchema must use .strict()');

  // Check workspace members schemas for .strict()
  const membersRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/workspaces/members/route.ts'), 'utf-8');
  assert.ok(membersRoute.includes('InviteMemberSchema = z.object'), 'InviteMemberSchema must exist');
  assert.ok(membersRoute.includes('UpdateMemberRoleSchema = z.object'), 'UpdateMemberRoleSchema must exist');
  assert.ok(membersRoute.includes('.strict()'), 'Members schemas must use .strict()');

  // Check workspace schemas for .strict()
  const workspacesRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/workspaces/route.ts'), 'utf-8');
  assert.ok(workspacesRoute.includes('CreateWorkspaceSchema = z.object'), 'CreateWorkspaceSchema must exist');
  assert.ok(workspacesRoute.includes('.strict()'), 'CreateWorkspaceSchema must use .strict()');

  const joinRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/workspaces/join/route.ts'), 'utf-8');
  assert.ok(joinRoute.includes('JoinWorkspaceSchema = z.object'), 'JoinWorkspaceSchema must exist');
  assert.ok(joinRoute.includes('.strict()'), 'JoinWorkspaceSchema must use .strict()');

  const switchRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/workspaces/switch/route.ts'), 'utf-8');
  assert.ok(switchRoute.includes('SwitchWorkspaceSchema = z.object'), 'SwitchWorkspaceSchema must exist');
  assert.ok(switchRoute.includes('.strict()'), 'SwitchWorkspaceSchema must use .strict()');

  // Multi-tenant scoping: check that diagram queries filter by authUser.organizationId
  assert.ok(
    diagramsRoute.includes('organizationId: targetOrgId') && diagramsRoute.includes('let targetOrgId = authUser.organizationId'),
    'Diagram listing must filter by authUser.organizationId'
  );
  assert.ok(
    diagramIdRoute.includes('currentDiagram.organizationId !== userOrgId'),
    'Diagram lookup and update must filter and verify organizationId'
  );
});

test('BACK-05: Server-side diagram data sanitization', async () => {
  // Test XSS neutralization in diagram data
  const maliciousDiagram = {
    nodes: [
      {
        id: 'node-1',
        label: '<script>alert("xss")</script>Node 1',
        description: '<img src=x onerror=alert(1)>Description',
        type: 'service',
        position: [0, 10, 0],
        properties: {
          note: '<iframe src="javascript:alert(2)"></iframe>Important Note',
          safeKey: 'Safe Value',
        },
      },
    ],
    connections: [
      {
        id: 'conn-1',
        sourceId: 'node-1',
        targetId: 'node-2',
        label: 'Connection <svg/onload=alert(3)>',
      },
    ],
  };

  const sanitized = sanitizeDiagramData(maliciousDiagram);

  // Assert malicious HTML tags stripped from nodes
  assert.ok(!sanitized.nodes[0].label.includes('<script>'), 'Script tag must be stripped from label');
  assert.strictEqual(sanitized.nodes[0].label, 'Node 1');
  assert.ok(!sanitized.nodes[0].description.includes('<img'), 'Img tag must be stripped from description');
  assert.strictEqual(sanitized.nodes[0].description, 'Description');
  assert.ok(!sanitized.nodes[0].properties.note.includes('<iframe'), 'Iframe must be stripped from properties');
  assert.strictEqual(sanitized.nodes[0].properties.safeKey, 'Safe Value');

  // Assert connections sanitized
  assert.ok(!sanitized.connections[0].label.includes('<svg'), 'Svg tag must be stripped from connection label');

  // Test prototype pollution defense
  const prototypePayload = JSON.parse('{"__proto__": {"polluted": true}, "nodes": []}');
  const sanitizedProto = sanitizeDiagramData(prototypePayload);
  assert.strictEqual(({}).polluted, undefined, 'Object prototype must not be polluted');

  // Verify server routes import and use sanitizeDiagramData
  const diagramIdRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/diagrams/[id]/route.ts'), 'utf-8');
  assert.ok(
    diagramIdRoute.includes('sanitizeDiagramData'),
    'Diagram [id] PUT handler must call sanitizeDiagramData'
  );

  const diagramsRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/diagrams/route.ts'), 'utf-8');
  assert.ok(
    diagramsRoute.includes('sanitizeDiagramData'),
    'Diagrams POST handler must call sanitizeDiagramData'
  );
});

test('BACK-03: SSRF protection on thumbnailUrl', async () => {
  // 1. Private / Loopback IPs must be blocked
  assert.strictEqual(isPrivateIp('127.0.0.1'), true, '127.0.0.1 must be private');
  assert.strictEqual(isPrivateIp('10.0.0.1'), true, '10.0.0.1 must be private');
  assert.strictEqual(isPrivateIp('192.168.1.100'), true, '192.168.1.100 must be private');
  assert.strictEqual(isPrivateIp('172.20.0.1'), true, '172.20.0.1 must be private');
  assert.strictEqual(isPrivateIp('169.254.169.254'), true, '169.254.169.254 AWS metadata must be private');
  assert.strictEqual(isPrivateIp('localhost'), true, 'localhost must be private');
  assert.strictEqual(isPrivateIp('::1'), true, 'IPv6 loopback must be private');
  assert.strictEqual(isPrivateIp('fc00::1'), true, 'IPv6 unique local must be private');
  assert.strictEqual(isPrivateIp('8.8.8.8'), false, '8.8.8.8 is a public IP');

  // 2. validateSafeUrl checks
  // Disallowed protocol
  assert.strictEqual(validateSafeUrl('ftp://example.com/thumb.jpg').valid, false);
  assert.strictEqual(validateSafeUrl('gopher://example.com/').valid, false);
  assert.strictEqual(validateSafeUrl('javascript:alert(1)').valid, false);

  // Cloud metadata endpoint
  assert.strictEqual(validateSafeUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.strictEqual(validateSafeUrl('http://127.0.0.1:8080/internal').valid, false);
  assert.strictEqual(validateSafeUrl('http://localhost:3000/api/keys').valid, false);

  // Untrusted external domain
  assert.strictEqual(validateSafeUrl('https://evil-attacker.com/exploit.png').valid, false);

  // Allowed storage domains
  assert.strictEqual(validateSafeUrl('https://s3.amazonaws.com/my-bucket/thumb.png').valid, true);
  assert.strictEqual(validateSafeUrl('https://res.cloudinary.com/demo/image/upload/sample.jpg').valid, true);
  assert.strictEqual(validateSafeUrl('https://storage.googleapis.com/diagram-thumbs/view.png').valid, true);
  assert.strictEqual(validateSafeUrl('https://api.dicebear.com/7.x/identicon/svg').valid, true);
});

test('BACK-03: OAuth Host Injection prevention', async () => {
  // Simulate request with spoofed x-forwarded-host
  const headersMap = new Map([
    ['x-forwarded-host', 'evil-attacker.com'],
    ['x-forwarded-proto', 'https'],
    ['host', 'evil-attacker.com'],
  ]);
  const mockReqSpoofed = {
    headers: {
      get: (key) => headersMap.get(key.toLowerCase()) || null,
    },
  };

  const resolvedOrigin = getTrustedAppOrigin(mockReqSpoofed);
  // Must NOT blindly trust evil-attacker.com
  assert.ok(
    !resolvedOrigin.includes('evil-attacker.com'),
    `Resolved origin "${resolvedOrigin}" must not be attacker's host`
  );

  // Check that OAuth routes (google, github) use getTrustedAppOrigin
  const googleRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/auth/google/route.ts'), 'utf-8');
  assert.ok(googleRoute.includes('getTrustedAppOrigin(req)'), 'Google OAuth route must call getTrustedAppOrigin');
  assert.ok(!googleRoute.includes("req.headers.get('x-forwarded-host')"), 'Google OAuth route must not read x-forwarded-host directly');

  const githubRoute = fs.readFileSync(path.join(rootDir, 'src/app/api/auth/github/route.ts'), 'utf-8');
  assert.ok(githubRoute.includes('getTrustedAppOrigin(req)'), 'GitHub OAuth route must call getTrustedAppOrigin');
  assert.ok(!githubRoute.includes("req.headers.get('x-forwarded-host')"), 'GitHub OAuth route must not read x-forwarded-host directly');
});

test('BACK-03: Restrictive Invite Code Validation (^[a-zA-Z0-9_-]{8,32}$)', async () => {
  // Valid codes
  assert.strictEqual(INVITE_CODE_REGEX.test('inv_editor_1234567890'), true);
  assert.strictEqual(INVITE_CODE_REGEX.test('valid-invite_code-12'), true);
  assert.strictEqual(INVITE_CODE_REGEX.test('12345678'), true); // exactly 8 chars
  assert.strictEqual(INVITE_CODE_REGEX.test('12345678901234567890123456789012'), true); // exactly 32 chars

  // Invalid codes: too short, too long, special characters, injections
  assert.strictEqual(INVITE_CODE_REGEX.test('short'), false); // 5 chars
  assert.strictEqual(INVITE_CODE_REGEX.test('toolongtoolongtoolongtoolongtoolongtoolongtoolong'), false); // >32 chars
  assert.strictEqual(INVITE_CODE_REGEX.test('code with spaces'), false);
  assert.strictEqual(INVITE_CODE_REGEX.test('code<script>alert(1)</script>'), false);
  assert.strictEqual(INVITE_CODE_REGEX.test('../../etc/passwd'), false);
  assert.strictEqual(INVITE_CODE_REGEX.test("code'; DROP TABLE users;--"), false);

  // Extraction from URLs and params
  assert.strictEqual(
    extractAndValidateInviteCode('https://prism.app/register?invite=valid_token_12345'),
    'valid_token_12345'
  );
  assert.strictEqual(
    extractAndValidateInviteCode('http://localhost:3000/workspaces/join/team-workspace-01'),
    'team-workspace-01'
  );
  assert.strictEqual(
    extractAndValidateInviteCode('https://prism.app/register?invite=<script>evil()</script>'),
    null
  );
  assert.strictEqual(
    extractAndValidateInviteCode('https://prism.app/register?invite=short'),
    null
  );
});
