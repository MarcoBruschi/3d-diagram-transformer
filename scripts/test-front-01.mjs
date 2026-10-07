// scripts/test-front-01.mjs
// Automated Verification Suite for Tarefa FRONT-01: Defesa em Profundidade contra XSS na Renderização 2D/3D

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Load sanitizer from compiled TS or evaluate sanitization logic
import { stripHtml, escapeHtml, sanitizeDiagramText } from '../src/lib/security/sanitizer.ts';

test('FRONT-01: sanitizeDiagramText strips and neutralizes all XSS payloads', () => {
  // 1. Classic script tag
  const scriptPayload = "<script>alert('XSS')</script>";
  assert.equal(sanitizeDiagramText(scriptPayload), '', 'Classic script tag must be completely stripped');

  // 2. Nested tag evasion (e.g. <<script>script>)
  const nestedScript = '<<script>script>alert(1)<</script>/script>';
  assert.equal(sanitizeDiagramText(nestedScript), '', 'Nested script tags must be completely stripped');

  // 3. Event handler injections on common HTML tags
  const imgPayload = '<img src=x onerror="alert(document.domain)">';
  assert.equal(sanitizeDiagramText(imgPayload), '', 'img tag with onerror handler must be stripped');

  const svgPayload = '<svg onload="alert(1)"><circle cx="10" cy="10" r="5"/></svg>';
  assert.equal(sanitizeDiagramText(svgPayload), '', 'SVG with onload must be stripped');

  // 4. Dangerous URI schemes
  const jsUri = 'javascript:alert(1)';
  assert.equal(sanitizeDiagramText(jsUri), 'alert(1)', 'javascript: URI scheme must be neutralized');

  const vbUri = 'vbscript:msgbox(1)';
  assert.equal(sanitizeDiagramText(vbUri), 'msgbox(1)', 'vbscript: URI scheme must be neutralized');

  // 5. Control characters and invisible payload delivery
  const ctrlChars = 'Node\u0000Name\u001FWith\u0008Control';
  assert.equal(sanitizeDiagramText(ctrlChars), 'NodeNameWithControl', 'Control characters must be removed');

  // 6. Safe legitimate text and UML stereotypes
  assert.equal(sanitizeDiagramText('Auth Service'), 'Auth Service');
  assert.equal(sanitizeDiagramText('«use» (UML)'), '«use» (UML)');
  assert.equal(sanitizeDiagramText('4G / 5G / WiFi'), '4G / 5G / WiFi');
  assert.equal(sanitizeDiagramText('P95: 120ms - 450 RPS'), 'P95: 120ms - 450 RPS');

  // 7. Non-string type edge cases
  assert.equal(sanitizeDiagramText(null), '');
  assert.equal(sanitizeDiagramText(undefined), '');
  assert.equal(sanitizeDiagramText(123), '123');
  assert.equal(sanitizeDiagramText(true), 'true');
});

test('FRONT-01: Zero usage of dangerouslySetInnerHTML in 2D/3D Diagram and Inspector components', () => {
  const targetComponents = [
    'src/components/diagram-2d/Diagram2DCanvas.tsx',
    'src/components/three/Nodes/NodeLabel.tsx',
    'src/components/three/Nodes/NodeMesh.tsx',
    'src/components/three/Connections/SplineConnection.tsx',
    'src/components/three/Scene/DiagramCanvas.tsx',
    'src/components/inspector/NodeInspector.tsx',
    'src/components/editor/VisualDiagramEditor.tsx',
    'src/components/saas/NodeCommentsModal.tsx',
    'src/components/saas/ArchitectureDiffModal.tsx',
    'src/components/saas/CollaborativeCursors.tsx',
    'src/components/minimap/RadarMinimap.tsx',
  ];

  for (const relPath of targetComponents) {
    const fullPath = path.resolve(relPath);
    assert.equal(fs.existsSync(fullPath), true, `File ${relPath} must exist`);
    const content = fs.readFileSync(fullPath, 'utf8');

    assert.equal(
      content.includes('dangerouslySetInnerHTML'),
      false,
      `Component ${relPath} must NEVER use dangerouslySetInnerHTML`
    );
  }
});

test('FRONT-01: All Diagram Text Rendering components import and use sanitizeDiagramText', () => {
  const sanitizedComponents = [
    'src/components/diagram-2d/Diagram2DCanvas.tsx',
    'src/components/three/Nodes/NodeLabel.tsx',
    'src/components/three/Connections/SplineConnection.tsx',
    'src/components/three/Scene/DiagramCanvas.tsx',
    'src/components/inspector/NodeInspector.tsx',
    'src/components/editor/VisualDiagramEditor.tsx',
    'src/components/saas/NodeCommentsModal.tsx',
    'src/components/saas/ArchitectureDiffModal.tsx',
    'src/components/saas/CollaborativeCursors.tsx',
  ];

  for (const relPath of sanitizedComponents) {
    const fullPath = path.resolve(relPath);
    const content = fs.readFileSync(fullPath, 'utf8');

    assert.equal(
      content.includes('sanitizeDiagramText'),
      true,
      `Component ${relPath} must import and use sanitizeDiagramText`
    );
  }
});
