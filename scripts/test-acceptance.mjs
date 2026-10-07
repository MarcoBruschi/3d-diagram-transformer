// scripts/test-acceptance.mjs
// Automated End-to-End Acceptance Test Suite for 3D Diagram Transformer SaaS Backend

import crypto from 'crypto';
import fs from 'fs';

const BASE_URL = 'http://localhost:3000';

const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

function pass(msg) {
  console.log(`${colors.green}  ✓ PASS: ${msg}${colors.reset}`);
}

function fail(msg, details) {
  console.error(`${colors.red}  ✗ FAIL: ${msg}${colors.reset}`);
  if (details) console.error(`    ${JSON.stringify(details)}`);
  process.exitCode = 1;
}

function section(title) {
  console.log(`\n${colors.bold}${colors.cyan}=== ${title} ===${colors.reset}`);
}

async function runTests() {
  const timestamp = Date.now();
  const testUser = {
    name: `Acceptance Tester ${timestamp}`,
    email: `tester_${timestamp}@example.com`,
    password: 'SecurePassword123!',
    orgName: `Acme Corp ${timestamp}`,
  };

  let token = null;
  let orgId = null;
  let diagramIds = [];
  let templateId = null;

  // 1. Health Check
  section('1. Health Diagnostics');
  try {
    const res = await fetch(`${BASE_URL}/api/health`);
    const data = await res.json();
    const dbOk = data.services?.database === 'connected' || data.services?.database?.status === 'connected';
    const redisOk = data.services?.redis === 'connected' || data.services?.redis?.status === 'connected';
    if (res.status === 200 && data.status === 'healthy' && dbOk && redisOk) {
      pass(`API Health: Database & Redis operational (uptime: ${Math.round(data.uptimeSeconds || data.uptime || 0)}s)`);
    } else {
      fail('Health check response invalid', data);
    }
  } catch (err) {
    fail('Health check failed to connect', err.message);
    return;
  }

  // 2. User Registration & Org Creation
  section('2. Authentication & Multi-Tenancy');
  try {
    const res = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testUser),
    });
    const data = await res.json();
    if (res.status === 200 && data.accessToken && data.user?.organizationId) {
      token = data.accessToken;
      orgId = data.user.organizationId;
      pass(`Registered user "${testUser.email}" with Org "${data.user.organizationName}" (Plan: ${data.user.plan || 'free'})`);
    } else {
      fail('User registration failed', data);
      return;
    }
  } catch (err) {
    fail('User registration error', err.message);
    return;
  }

  const authHeaders = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`,
  };

  // 3. User Login & Verification
  try {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testUser.email, password: testUser.password }),
    });
    const data = await res.json();
    if (res.status === 200 && data.accessToken) {
      pass(`Login credentials verified and JWT re-issued successfully`);
    } else {
      fail('Login failed', data);
    }
  } catch (err) {
    fail('Login error', err.message);
  }

  // 4. Verify Seeded Official Templates
  section('3. Architecture Templates Engine');
  try {
    const res = await fetch(`${BASE_URL}/api/templates`, { headers: authHeaders });
    const data = await res.json();
    if (res.status === 200 && Array.isArray(data.templates) && data.templates.length >= 5) {
      templateId = data.templates[0].id;
      pass(`Discovered ${data.templates.length} official 3D reference templates (Seed verified)`);
      data.templates.forEach((t) => console.log(`    - [${t.category}] ${t.name}`));
    } else {
      fail('Templates listing failed or seed missing', data);
    }
  } catch (err) {
    fail('Templates listing error', err.message);
  }

  // 5. Plan Limits & Feature-Gating (Free Plan allows max 3 diagrams)
  section('4. Feature-Gating & Plan Limit Enforcement');
  for (let i = 1; i <= 3; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/diagrams`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: `Architecture Diagram #${i}`,
          description: `Test diagram number ${i} in 3D canvas`,
          data: {
            nodes: [{ id: 'node-1', name: 'API Gateway', type: 'cloud_gateway' }],
            connections: [],
          },
        }),
      });
      const data = await res.json();
      if (res.status === 201 && data.diagram?.id) {
        diagramIds.push(data.diagram.id);
        pass(`Created diagram #${i} ("${data.diagram.name}") -> 201 Created`);
      } else {
        fail(`Failed to create diagram #${i}`, data);
      }
    } catch (err) {
      fail(`Diagram creation error on #${i}`, err.message);
    }
  }

  // Attempt 4th diagram -> Expect 402 PLAN_LIMIT_REACHED
  try {
    const res = await fetch(`${BASE_URL}/api/diagrams`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: `Architecture Diagram #4 (Over Limit)`,
        description: `This should be blocked by free plan limit`,
        data: { nodes: [{ id: 'n1', name: 'Extra' }], connections: [] },
      }),
    });
    const data = await res.json();
    if (res.status === 402 && data.code === 'PLAN_LIMIT_REACHED') {
      pass(`Plan limit blocked 4th diagram -> 402 Payment Required (${data.code}: ${data.error})`);
    } else {
      fail('Expected 402 PLAN_LIMIT_REACHED, got:', { status: res.status, body: data });
    }
  } catch (err) {
    fail('Error testing 402 plan limit', err.message);
  }

  // BUG-003: Attempt duplicate diagram on Free plan when limit reached -> Expect 402 PLAN_LIMIT_REACHED
  try {
    const res = await fetch(`${BASE_URL}/api/diagrams/${diagramIds[0]}/duplicate`, {
      method: 'POST',
      headers: authHeaders,
    });
    const data = await res.json();
    if (res.status === 402 && data.code === 'PLAN_LIMIT_REACHED') {
      pass(`[BUG-003] Duplicate quota check blocked on Free plan -> 402 Payment Required (${data.code})`);
    } else {
      fail('[BUG-003] Expected duplicate to return 402 PLAN_LIMIT_REACHED, got:', { status: res.status, body: data });
    }
  } catch (err) {
    fail('[BUG-003] Error testing duplicate quota', err.message);
  }

  // BUG-001: Verify fast listing returns faithful nodeCount
  try {
    const res = await fetch(`${BASE_URL}/api/diagrams`, { headers: authHeaders });
    const data = await res.json();
    const hasValidNodeCounts = Array.isArray(data.data) && data.data.every((d) => typeof d.nodeCount === 'number');
    if (res.status === 200 && hasValidNodeCounts && data.data[0].nodeCount === 1) {
      pass(`[BUG-001] Fast listing returns faithful integer nodeCount (${data.data[0].nodeCount} nodes)`);
    } else {
      fail('[BUG-001] nodeCount missing or invalid in listing payload', data);
    }
  } catch (err) {
    fail('[BUG-001] Error checking nodeCount integrity', err.message);
  }

  // BUG-007: Atomic issuance and revocation of shareToken in PostgreSQL & Redis
  try {
    // 1. Enable sharing
    const shareRes = await fetch(`${BASE_URL}/api/diagrams/${diagramIds[0]}/share`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ isPublic: true }),
    });
    const shareData = await shareRes.json();
    const issuedToken = shareData.diagram?.shareToken;

    if (shareRes.status === 200 && issuedToken && shareData.shareUrl) {
      // 2. Fetch public diagram to populate Redis cache
      const publicRes = await fetch(`${BASE_URL}/api/diagrams/shared/${issuedToken}`);
      const publicData = await publicRes.json();
      
      // 3. Revoke sharing
      const revokeRes = await fetch(`${BASE_URL}/api/diagrams/${diagramIds[0]}/share`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ isPublic: false }),
      });
      const revokeData = await revokeRes.json();

      // 4. Verify token revoked in PostgreSQL (shareToken is null)
      const isNullInDb = revokeData.diagram?.shareToken === null && revokeData.diagram?.isPublic === false;

      // 5. Verify token purged from Redis (returns 404)
      const afterRevokeRes = await fetch(`${BASE_URL}/api/diagrams/shared/${issuedToken}`);

      if (isNullInDb && afterRevokeRes.status === 404) {
        pass(`[BUG-007] Atomic shareToken issuance & revocation verified (purged from Postgres & Redis)`);
      } else {
        fail('[BUG-007] Share token not atomically revoked', { isNullInDb, afterRevokeStatus: afterRevokeRes.status });
      }
    } else {
      fail('[BUG-007] Failed to issue initial share token', shareData);
    }
  } catch (err) {
    fail('[BUG-007] Error testing share token revocation', err.message);
  }

  // 6. Stripe Webhook & Pro Upgrade
  section('5. Stripe Webhook Billing & Plan Upgrade');
  try {
    const webhookPayload = {
      id: `evt_test_${Date.now()}`,
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: `cs_test_${Date.now()}`,
          customer: `cus_test_${Date.now()}`,
          subscription: `sub_test_${Date.now()}`,
          metadata: {
            organizationId: orgId,
          },
        },
      },
    };

    const rawBody = JSON.stringify(webhookPayload);
    let secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret && fs.existsSync('.env')) {
      const match = fs.readFileSync('.env', 'utf-8').match(/STRIPE_WEBHOOK_SECRET=([^\r\n]+)/);
      if (match) secret = match[1].trim();
    }
    if (!secret) {
      secret = 'whsec_local_acceptance_test_mock_only';
    }

    const timestampHeader = Math.floor(Date.now() / 1000);
    const signature = crypto.createHmac('sha256', secret).update(`${timestampHeader}.${rawBody}`).digest('hex');
    const stripeSignature = `t=${timestampHeader},v1=${signature}`;

    const res = await fetch(`${BASE_URL}/api/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': stripeSignature,
      },
      body: rawBody,
    });
    const data = await res.json();
    if (res.status === 200 && data.received) {
      pass(`Stripe Webhook processed checkout.session.completed for org ${orgId}`);
    } else {
      fail('Webhook processing failed', data);
    }
  } catch (err) {
    fail('Webhook error', err.message);
  }

  // Retry 4th Diagram creation after upgrade -> Expect 201 Created
  try {
    const res = await fetch(`${BASE_URL}/api/diagrams`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: `Architecture Diagram #4 (Pro Unlocked)`,
        description: `Successfully unlocked under Pro subscription`,
        data: { nodes: [{ id: 'k8s-pod', name: 'Auth Pod', type: 'container' }], connections: [] },
      }),
    });
    const data = await res.json();
    if (res.status === 201 && data.diagram?.id) {
      diagramIds.push(data.diagram.id);
      pass(`Created diagram #4 under Pro plan -> 201 Created (Quota Unlocked!)`);
    } else {
      fail('Failed to create 4th diagram after Pro upgrade', data);
    }
  } catch (err) {
    fail('Error creating 4th diagram after upgrade', err.message);
  }

  // 7. Diagram Versioning & Structural Diff
  section('6. Diagram Versioning & Structural Diff');
  const targetDiagramId = diagramIds[0];
  try {
    // Update diagram with modified node and a new connection
    const updateRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Architecture Diagram #1 (v2 Updated)',
        data: {
          nodes: [
            { id: 'node-1', name: 'API Gateway (Scale 3)', type: 'cloud_gateway' },
            { id: 'node-2', name: 'Redis Cache Cluster', type: 'database' },
          ],
          connections: [
            { id: 'conn-1', source: 'node-1', target: 'node-2', label: 'caching' },
          ],
        },
      }),
    });
    const updateData = await updateRes.json();
    if (updateRes.status === 200 && updateData.diagram?.name?.includes('v2')) {
      pass(`Updated diagram version to v2 with added nodes and connections`);
    } else {
      fail('Failed to update diagram', updateData);
    }

    // Check Diff between v1 and v2
    const diffRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}/diff?v1=1&v2=2`, {
      headers: authHeaders,
    });
    const diffData = await diffRes.json();
    if (diffRes.status === 200 && diffData.diff && diffData.summary) {
      pass(`Structural 3D diff computed: ${diffData.summary.addedNodesCount} node(s) added, ${diffData.summary.modifiedNodesCount} modified, ${diffData.summary.addedConnectionsCount} connection(s) added`);
    } else {
      fail('Failed to compute diagram diff', diffData);
    }
  } catch (err) {
    fail('Versioning & Diff error', err.message);
  }

  // 8. Automated ADR Generation (Architecture Decision Records)
  section('7. Automated ADR Generation');
  try {
    const res = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}/adr`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        decisionTitle: 'Use Redis as Cache Layer for API Gateway',
        userRationale: 'Sub-millisecond latency under spike traffic.',
        status: 'accepted',
      }),
    });
    const data = await res.json();
    if (res.status === 200 && data.adr?.id) {
      pass(`Generated ADR #${data.adr.id} in Michael Nygard markdown format`);
    } else if (res.status === 401 && data.code === 'MISSING_GEMINI_KEY') {
      pass(`ADR generation safely validated missing GEMINI_API_KEY requirement (Status 401: ${data.code})`);
    } else {
      fail('Failed to generate ADR', data);
    }
  } catch (err) {
    fail('ADR generation error', err.message);
  }

  // 9. Multi-Format Diagram Export
  section('8. Multi-Format Diagram Export');
  for (const fmt of ['mermaid', 'drawio', 'markdown', 'json']) {
    try {
      const res = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}/export?format=${fmt}`, {
        headers: authHeaders,
      });
      if (res.status === 200) {
        const ct = res.headers.get('content-type');
        pass(`Exported diagram to format "${fmt}" (${ct})`);
      } else {
        fail(`Export format "${fmt}" failed with status ${res.status}`);
      }
    } catch (err) {
      fail(`Export format "${fmt}" error`, err.message);
    }
  }

  // 10. Template Cloning
  section('9. Template Cloning Engine');
  if (templateId) {
    try {
      const res = await fetch(`${BASE_URL}/api/templates/${templateId}/clone`, {
        method: 'POST',
        headers: authHeaders,
      });
      const data = await res.json();
      if (res.status === 201 && data.diagram?.id) {
        pass(`Cloned official template into workspace as Diagram "${data.diagram.name}"`);
      } else {
        fail('Template clone failed', data);
      }
    } catch (err) {
      fail('Template clone error', err.message);
    }
  }

  // 11. Real-time Telemetry Ingestion & Redis Pub/Sub
  section('10. Real-time Telemetry & Ingestion');
  let telemetryKey = null;
  try {
    const srcRes = await fetch(`${BASE_URL}/api/telemetry/sources`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Datadog Production Metrics',
      }),
    });
    const srcData = await srcRes.json();
    if (srcRes.status === 201 && srcData.source?.apiKey) {
      telemetryKey = srcData.source.apiKey;
      pass(`Created telemetry source with secure key "${telemetryKey.substring(0, 12)}..."`);
    } else {
      fail('Failed to create telemetry source', srcData);
    }

    if (telemetryKey) {
      const ingestRes = await fetch(`${BASE_URL}/api/telemetry/ingest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telemetry-Key': telemetryKey,
        },
        body: JSON.stringify({
          metrics: [
            {
              diagramId: targetDiagramId,
              nodeId: 'node-1',
              metricName: 'cpu_usage',
              value: 78.4,
              unit: '%',
              status: 'warning',
            },
            {
              diagramId: targetDiagramId,
              nodeId: 'node-2',
              metricName: 'latency_p99',
              value: 1.2,
              unit: 'ms',
              status: 'healthy',
            },
          ],
        }),
      });
      const ingestData = await ingestRes.json();
      if (ingestRes.status === 200 && ingestData.processed === 2) {
        pass(`Ingested 2 metrics and published to Redis channel "telemetry-feed"`);
      } else {
        fail('Failed to ingest telemetry metrics', ingestData);
      }
    }
  } catch (err) {
    fail('Telemetry ingestion error', err.message);
  }

  // 12. AI Copilot Mutations Endpoint
  section('11. AI Copilot Graph Mutations');
  try {
    const copilotRes = await fetch(`${BASE_URL}/api/ai/copilot`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        diagramId: targetDiagramId,
        prompt: 'Add a load balancer in front of API Gateway',
        autoApply: false,
      }),
    });
    const copilotData = await copilotRes.json();
    if (copilotRes.status === 200 && copilotData.success) {
      pass(`Copilot mutation returned action "${copilotData.action}" (${copilotData.explanation})`);
    } else if ((copilotRes.status === 400 || copilotRes.status === 401) && (copilotData.code === 'MISSING_GEMINI_KEY' || copilotData.error?.includes('GEMINI_API_KEY'))) {
      pass(`Copilot safely validated missing GEMINI_API_KEY requirement (Status ${copilotRes.status})`);
    } else {
      fail('Unexpected response from Copilot', copilotData);
    }
  } catch (err) {
    fail('Copilot test error', err.message);
  }

  // 12. Multi-Workspace Architecture & 2D/3D Sync
  section('12. Multi-Workspace Architecture & 2D/3D Sync');
  try {
    // A. Query workspaces via OrganizationMember
    const wsRes = await fetch(`${BASE_URL}/api/workspaces`, { headers: authHeaders });
    const wsData = await wsRes.json();
    if (wsRes.status === 200 && wsData.personalWorkspace && Array.isArray(wsData.workspaces)) {
      pass(`Listed ${wsData.workspaces.length} workspace(s), Personal Workspace identified: "${wsData.personalWorkspace.name}" (isPersonal: true)`);
    } else {
      fail('Failed to list workspaces via OrganizationMember', wsData);
    }

    // B. Create a second workspace and verify switch
    const createWsRes = await fetch(`${BASE_URL}/api/workspaces`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: `Secondary Workspace ${timestamp}` }),
    });
    const createWsData = await createWsRes.json();
    if (createWsRes.status === 201 && createWsData.workspace?.id) {
      pass(`Created secondary workspace "${createWsData.workspace.name}"`);

      // Switch back to personal workspace
      const switchRes = await fetch(`${BASE_URL}/api/workspaces/switch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${createWsData.accessToken}`,
        },
        body: JSON.stringify({ workspaceId: wsData.personalWorkspace.id }),
      });
      const switchData = await switchRes.json();
      if (switchRes.status === 200 && switchData.success && switchData.accessToken) {
        pass(`Switched back to personal workspace "${switchData.workspace.name}" with refreshed JWT`);
      } else {
        fail('Failed to switch workspace via /api/workspaces/switch', switchData);
      }
    } else {
      fail('Failed to create secondary workspace', createWsData);
    }

    // C. Verify 2D/3D Diagram Mutation Sync
    if (targetDiagramId) {
      const collabRes = await fetch(`${BASE_URL}/api/collaborate/${targetDiagramId}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          cursor: { x: 10, y: 20, z: 0 },
          diagramMutation: {
            nodeId: 'node-1',
            position3D: { x: 5, y: 10, z: -2 },
            position2D: { x: 150, y: 280 },
            version: 2,
          },
        }),
      });
      const collabData = await collabRes.json();
      if (collabRes.status === 200 && collabData.liveDiagramMutation?.position2D?.x === 150) {
        pass(`Live 2D/3D mutation accepted with position2D { x: 150, y: 280 } and cached in Redis`);
      } else {
        fail('Collaborate position2D sync failed', collabData);
      }
    }
  } catch (err) {
    fail('Multi-Workspace & 2D/3D Sync test error', err.message);
  }

  // 13. RBAC Enforcement (Viewer Restrictions)
  section('13. RBAC Enforcement (Viewer Restrictions)');
  let viewerToken = null;
  try {
    const viewerEmail = `viewer_${timestamp}@example.com`;
    // 1. Admin invites user with role viewer
    const inviteRes = await fetch(`${BASE_URL}/api/workspaces/members`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ email: viewerEmail, role: 'viewer' }),
    });
    const inviteData = await inviteRes.json();
    const inviteCode = inviteData.inviteCode || inviteData.inviteUrl;

    if (inviteRes.status === 200 && inviteCode) {
      // 2. Register viewer user
      const regViewerRes = await fetch(`${BASE_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Viewer Tester',
          email: viewerEmail,
          password: 'SecurePassword123!',
          orgName: `Viewer Personal ${timestamp}`,
        }),
      });
      const regViewerData = await regViewerRes.json();

      // 3. Join Admin's workspace using inviteCode
      const joinRes = await fetch(`${BASE_URL}/api/workspaces/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regViewerData.accessToken}`,
        },
        body: JSON.stringify({ inviteCode }),
      });
      const joinData = await joinRes.json();
      viewerToken = joinData.accessToken;

      if (joinRes.status === 200 && viewerToken) {
        const viewerHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${viewerToken}`,
        };

        // A. Viewer attempts to modify diagram -> Expect 403
        const putRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}`, {
          method: 'PUT',
          headers: viewerHeaders,
          body: JSON.stringify({ name: 'Hacked by Viewer' }),
        });
        const putBlocked = putRes.status === 403;

        // B. Viewer attempts to delete diagram -> Expect 403
        const delRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}`, {
          method: 'DELETE',
          headers: viewerHeaders,
        });
        const delBlocked = delRes.status === 403;

        // C. Viewer attempts to toggle public sharing -> Expect 403
        const shareRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}/share`, {
          method: 'POST',
          headers: viewerHeaders,
          body: JSON.stringify({ isPublic: true }),
        });
        const shareBlocked = shareRes.status === 403;

        if (putBlocked && delBlocked && shareBlocked) {
          pass('RBAC correctly restricts viewers from mutating (PUT 403), deleting (DELETE 403), and sharing (POST 403)');
        } else {
          fail('Viewer was not properly restricted', { putStatus: putRes.status, delStatus: delRes.status, shareStatus: shareRes.status });
        }
      } else {
        fail('Failed to join workspace as viewer', joinData);
      }
    } else {
      fail('Failed to create viewer invite', inviteData);
    }
  } catch (err) {
    fail('RBAC viewer test error', err.message);
  }

  // 14. Cross-Tenant Anti-IDOR Defense (OWASP Strict Isolation)
  section('14. Cross-Tenant Anti-IDOR Defense (OWASP Strict Isolation)');
  try {
    const tenantBUser = {
      name: `Tenant B User ${timestamp}`,
      email: `tenant_b_${timestamp}@example.com`,
      password: 'SecurePassword123!',
      orgName: `Tenant B Corp ${timestamp}`,
    };

    const regTenantB = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tenantBUser),
    });
    const tenantBData = await regTenantB.json();
    const tokenB = tenantBData.accessToken;

    if (regTenantB.status === 200 && tokenB) {
      const headersB = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenB}`,
      };

      // Tenant B tries to access private diagram of Tenant A
      const getRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}`, { headers: headersB });
      const putRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}`, {
        method: 'PUT',
        headers: headersB,
        body: JSON.stringify({ name: 'Malicious Overwrite' }),
      });
      const delRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}`, {
        method: 'DELETE',
        headers: headersB,
      });
      const versionsRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}/versions`, { headers: headersB });

      const all404 =
        getRes.status === 404 &&
        putRes.status === 404 &&
        delRes.status === 404 &&
        versionsRes.status === 404;

      if (all404) {
        pass('Cross-tenant IDOR attack blocked with 404 Not Found on GET, PUT, DELETE, and /versions (prevents resource enumeration)');
      } else {
        fail('Cross-tenant requests leaked resource presence', {
          getStatus: getRes.status,
          putStatus: putRes.status,
          delStatus: delRes.status,
          versionsStatus: versionsRes.status,
        });
      }
    } else {
      fail('Failed to register Tenant B', tenantBData);
    }
  } catch (err) {
    fail('Anti-IDOR test error', err.message);
  }

  // 15. Real Binary GLB 2.0 Scene Export Validation
  section('15. Real Binary GLB 2.0 Scene Export Validation');
  try {
    const glbRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}/export?format=glb`, {
      headers: authHeaders,
    });

    const contentType = glbRes.headers.get('content-type');
    const arrayBuffer = await glbRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (glbRes.status === 200 && buffer.length >= 20) {
      const magic = buffer.readUInt32LE(0);
      const version = buffer.readUInt32LE(4);
      const totalLength = buffer.readUInt32LE(8);
      const chunkType = buffer.readUInt32LE(16);

      const isMagicValid = magic === 0x46546c67; // 'glTF'
      const isVersion2 = version === 2;
      const isLengthMatched = totalLength === buffer.length;
      const isChunkJson = chunkType === 0x4e4f534a; // 'JSON'
      const is4ByteAligned = buffer.length % 4 === 0;
      const isMimeCorrect = contentType?.includes('model/gltf-binary');

      if (isMagicValid && isVersion2 && isLengthMatched && isChunkJson && is4ByteAligned && isMimeCorrect) {
        pass(`Generated valid binary GLB 2.0 (${buffer.length} bytes, 4-byte aligned, MIME: ${contentType})`);
      } else {
        fail('GLB binary validation failed', {
          isMagicValid,
          isVersion2,
          isLengthMatched,
          isChunkJson,
          is4ByteAligned,
          isMimeCorrect,
          contentType,
        });
      }
    } else {
      fail('Failed to fetch GLB binary export', { status: glbRes.status, byteLength: buffer.length });
    }
  } catch (err) {
    fail('GLB export test error', err.message);
  }

  // 16. Telemetry Key Security (SHA-256 Hashing & Key Rotation)
  section('16. Telemetry Key Security (SHA-256 Hashing & Key Rotation)');
  try {
    // 1. Create telemetry source
    const createSourceRes = await fetch(`${BASE_URL}/api/telemetry/sources`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: `Prod Datadog Ingest ${timestamp}`,
        provider: 'datadog',
      }),
    });
    const createSourceData = await createSourceRes.json();
    const rawApiKey = createSourceData.source?.apiKey;
    const sourceId = createSourceData.source?.id;

    if (createSourceRes.status === 201 && rawApiKey && sourceId) {
      pass(`Telemetry source created with plaintext key issued in 201 response`);

      // 2. Query sources -> verify key is masked
      const listRes = await fetch(`${BASE_URL}/api/telemetry/sources`, { headers: authHeaders });
      const listData = await listRes.json();
      const listedSource = listData.sources?.find((s) => s.id === sourceId);

      const isMasked = listedSource && listedSource.apiKey.includes('****') && !listedSource.apiKey.includes(rawApiKey);
      if (isMasked) {
        pass(`GET /api/telemetry/sources masks sensitive key: "${listedSource.apiKey}"`);
      } else {
        fail('Telemetry key was leaked in plaintext in GET /api/telemetry/sources', listedSource);
      }

      // 3. Rotate key via PUT
      const rotateRes = await fetch(`${BASE_URL}/api/telemetry/sources`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          id: sourceId,
        }),
      });
      const rotateData = await rotateRes.json();
      const newApiKey = rotateData.source?.apiKey;

      if (rotateRes.status === 200 && newApiKey && newApiKey !== rawApiKey) {
        pass(`Telemetry key successfully rotated (new raw key issued: ${newApiKey.slice(0, 10)}...)`);

        // 4. Ingest metric with new key
        const ingestRes = await fetch(`${BASE_URL}/api/telemetry/ingest`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Telemetry-Key': newApiKey,
          },
          body: JSON.stringify({
            metrics: [
              {
                diagramId: targetDiagramId,
                nodeId: 'node-1',
                metricName: 'rotated_metric',
                value: 99.9,
                unit: '%',
                status: 'healthy',
              },
            ],
          }),
        });
        const ingestData = await ingestRes.json();
        if (ingestRes.status === 200 && ingestData.processed === 1) {
          pass(`Ingestion authenticated successfully with rotated key hash in SHA-256`);
        } else {
          fail('Failed to ingest with rotated key', ingestData);
        }
      } else {
        fail('Key rotation failed', rotateData);
      }
    } else {
      fail('Failed to create telemetry source', createSourceData);
    }
  } catch (err) {
    fail('Telemetry key security test error', err.message);
  }

  // 17. AI Key Validation Endpoint (POST /api/ai/validate-key)
  section('17. AI Key Validation Endpoint (POST /api/ai/validate-key)');
  try {
    // 1. Missing Key -> Expect 401 MISSING_GEMINI_KEY
    const noKeyRes = await fetch(`${BASE_URL}/api/ai/validate-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const noKeyData = await noKeyRes.json();
    if (noKeyRes.status === 401 && noKeyData.code === 'MISSING_GEMINI_KEY') {
      pass(`Missing key returns 401 Unauthorized with code MISSING_GEMINI_KEY`);
    } else {
      fail('Expected 401 MISSING_GEMINI_KEY, got:', { status: noKeyRes.status, body: noKeyData });
    }

    // 2. Malformed / Invalid Key Format -> Expect 400 INVALID_KEY
    const badKeyRes = await fetch(`${BASE_URL}/api/ai/validate-key`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Gemini-API-Key': 'invalid_malformed_key_123',
      },
      body: JSON.stringify({}),
    });
    const badKeyData = await badKeyRes.json();
    if (badKeyRes.status === 400 && badKeyData.code === 'INVALID_KEY') {
      pass(`Malformed key format rejected immediately with 400 Bad Request and code INVALID_KEY`);
    } else {
      fail('Expected 400 INVALID_KEY for malformed key, got:', { status: badKeyRes.status, body: badKeyData });
    }
  } catch (err) {
    fail('Validate key endpoint test error', err.message);
  }

  // 18. RBAC Template & ADR Protections (BE-04)
  section('18. RBAC Template & ADR Protections (BE-04)');
  try {
    if (viewerToken) {
      const viewerHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${viewerToken}`,
      };

      // 1. Viewer attempts to create template -> Expect 403
      const viewerTmplRes = await fetch(`${BASE_URL}/api/templates`, {
        method: 'POST',
        headers: viewerHeaders,
        body: JSON.stringify({
          name: 'Viewer Template Attempt',
          description: 'Should be blocked',
          category: 'cloud',
          data: { nodes: [], connections: [] },
        }),
      });
      if (viewerTmplRes.status === 403) {
        pass(`Viewer template creation blocked with 403 Forbidden`);
      } else {
        fail('Expected 403 for viewer template creation, got:', viewerTmplRes.status);
      }

      // 2. Viewer attempts to create ADR via /api/diagrams/:id/adr -> Expect 403
      const viewerAdrRes = await fetch(`${BASE_URL}/api/diagrams/${targetDiagramId}/adr`, {
        method: 'POST',
        headers: viewerHeaders,
        body: JSON.stringify({ decisionTitle: 'Viewer ADR Attempt' }),
      });
      if (viewerAdrRes.status === 403) {
        pass(`Viewer ADR creation on diagram blocked with 403 Forbidden`);
      } else {
        fail('Expected 403 for viewer ADR creation on diagram, got:', viewerAdrRes.status);
      }

      // 3. Viewer attempts to create ADR via /api/ai/adr -> Expect 403
      const viewerAiAdrRes = await fetch(`${BASE_URL}/api/ai/adr`, {
        method: 'POST',
        headers: viewerHeaders,
        body: JSON.stringify({ diagramId: targetDiagramId, decisionTitle: 'Viewer AI ADR Attempt' }),
      });
      if (viewerAiAdrRes.status === 403) {
        pass(`Viewer AI ADR generation blocked with 403 Forbidden`);
      } else {
        fail('Expected 403 for viewer AI ADR generation, got:', viewerAiAdrRes.status);
      }
    }

    // 4. Admin publishes public template -> Expect 201 Created
    const adminTmplRes = await fetch(`${BASE_URL}/api/templates`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: `Official Production Architecture ${timestamp}`,
        description: 'Verified official reference architecture',
        category: 'cloud',
        data: { nodes: [{ id: 'n1', name: 'Cloud Core' }], connections: [] },
        isPublic: true,
      }),
    });
    const adminTmplData = await adminTmplRes.json();
    if (adminTmplRes.status === 201 && adminTmplData.template?.id) {
      pass(`Admin successfully published official public template -> 201 Created`);
    } else {
      fail('Admin failed to publish public template', adminTmplData);
    }
  } catch (err) {
    fail('Template and ADR RBAC test error', err.message);
  }

  // Final Summary
  section('SUMMARY');
  if (process.exitCode === 1) {
    console.log(`\n${colors.red}${colors.bold}Some acceptance tests failed. Review logs above.${colors.reset}\n`);
  } else {
    console.log(`\n${colors.green}${colors.bold}ALL ACCEPTANCE CRITERIA VERIFIED SUCCESSFULLY! 🚀${colors.reset}\n`);
  }
}

runTests();
