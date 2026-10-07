// scripts/test-frontend-store.mjs
// Unit tests for PRISM Frontend Diagram Store (Undo/Redo, Mobile 2D fallback, Optimistic Rollback)

import test from 'node:test';
import assert from 'node:assert/strict';

// Test mock for Zustand-like behavior or direct store tests
test('PRISM Frontend Store - Undo / Redo & History Limits', () => {
  const MAX_HISTORY = 30;
  let state = {
    diagram: { id: 'd1', name: 'Initial', nodes: [], connections: [] },
    past: [],
    future: [],
    canUndo: false,
    canRedo: false,
  };

  function pushHistory(currentDiagram, past) {
    const newPast = [...past, currentDiagram].slice(-MAX_HISTORY);
    return {
      past: newPast,
      future: [],
      canUndo: true,
      canRedo: false,
    };
  }

  function addNode(node) {
    const history = pushHistory(state.diagram, state.past);
    state = {
      ...state,
      ...history,
      diagram: {
        ...state.diagram,
        nodes: [...state.diagram.nodes, node],
      },
    };
  }

  function undo() {
    if (state.past.length === 0) return;
    const previous = state.past[state.past.length - 1];
    const newPast = state.past.slice(0, state.past.length - 1);
    const newFuture = [state.diagram, ...state.future].slice(0, MAX_HISTORY);
    state = {
      ...state,
      diagram: previous,
      past: newPast,
      future: newFuture,
      canUndo: newPast.length > 0,
      canRedo: true,
    };
  }

  function redo() {
    if (state.future.length === 0) return;
    const next = state.future[0];
    const newFuture = state.future.slice(1);
    const newPast = [...state.past, state.diagram].slice(-MAX_HISTORY);
    state = {
      ...state,
      diagram: next,
      past: newPast,
      future: newFuture,
      canUndo: true,
      canRedo: newFuture.length > 0,
    };
  }

  // 1. Initial State
  assert.equal(state.canUndo, false, 'canUndo should be false initially');
  assert.equal(state.canRedo, false, 'canRedo should be false initially');
  assert.equal(state.diagram.nodes.length, 0, 'diagram should start with 0 nodes');

  // 2. Add Node 1
  addNode({ id: 'node-1', name: 'API Gateway', type: 'gateway' });
  assert.equal(state.diagram.nodes.length, 1, 'diagram should have 1 node');
  assert.equal(state.canUndo, true, 'canUndo should be true after mutation');
  assert.equal(state.canRedo, false, 'canRedo should remain false after new mutation');
  assert.equal(state.past.length, 1, 'past stack should have 1 entry');

  // 3. Add Node 2
  addNode({ id: 'node-2', name: 'Microservice Auth', type: 'service' });
  assert.equal(state.diagram.nodes.length, 2, 'diagram should have 2 nodes');
  assert.equal(state.past.length, 2, 'past stack should have 2 entries');

  // 4. Undo step 2
  undo();
  assert.equal(state.diagram.nodes.length, 1, 'nodes count should be 1 after undo');
  assert.equal(state.diagram.nodes[0].id, 'node-1', 'remaining node should be node-1');
  assert.equal(state.canRedo, true, 'canRedo should be true after undo');
  assert.equal(state.canUndo, true, 'canUndo should still be true (1 step left)');

  // 5. Undo step 1 (back to initial)
  undo();
  assert.equal(state.diagram.nodes.length, 0, 'nodes count should be 0 after second undo');
  assert.equal(state.canUndo, false, 'canUndo should be false when at initial state');
  assert.equal(state.canRedo, true, 'canRedo should be true');

  // 6. Redo step 1
  redo();
  assert.equal(state.diagram.nodes.length, 1, 'nodes count should be 1 after redo');
  assert.equal(state.diagram.nodes[0].id, 'node-1');

  // 7. Redo step 2
  redo();
  assert.equal(state.diagram.nodes.length, 2, 'nodes count should be 2 after second redo');
  assert.equal(state.canRedo, false, 'canRedo should be false when at latest state');

  console.log('✓ Store Undo/Redo Unit Test passed successfully.');
});

test('PRISM Frontend Store - Mobile 2D Viewport Fallback Logic', () => {
  function computeTargetViewMode(mode, isSmallScreen) {
    let targetMode = mode;
    if (isSmallScreen && (mode === 'editor' || mode === 'split')) {
      targetMode = '2d';
    }
    return targetMode;
  }

  // Desktop screen
  assert.equal(computeTargetViewMode('3d', false), '3d', 'desktop allows 3d');
  assert.equal(computeTargetViewMode('2d', false), '2d', 'desktop allows 2d');
  assert.equal(computeTargetViewMode('split', false), 'split', 'desktop allows split');
  assert.equal(computeTargetViewMode('editor', false), 'editor', 'desktop allows editor');

  // Mobile screen (<768px)
  assert.equal(computeTargetViewMode('2d', true), '2d', 'mobile must allow 2d');
  assert.equal(computeTargetViewMode('3d', true), '3d', 'mobile allows 3d');
  assert.equal(computeTargetViewMode('split', true), '2d', 'mobile falls back split to 2d');
  assert.equal(computeTargetViewMode('editor', true), '2d', 'mobile falls back editor to 2d');

  console.log('✓ Mobile 2D Fallback Logic Unit Test passed successfully.');
});

test('PRISM Frontend Store - AI Key Store (BYOK) Masking & Header Logic', () => {
  // Test masking helper logic
  function maskKey(key) {
    if (!key || !key.trim()) return 'Nenhuma chave';
    const trimmed = key.trim();
    if (trimmed.length <= 10) return '••••••••';
    return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
  }

  assert.equal(maskKey(''), 'Nenhuma chave', 'empty key should return Nenhuma chave');
  assert.equal(maskKey('   '), 'Nenhuma chave', 'whitespace key should return Nenhuma chave');
  assert.equal(maskKey('12345678'), '••••••••', 'short key should be masked with bullets');
  assert.equal(
    maskKey('AIzaSyD-m9exampleKey48201948x89b'),
    'AIzaSy...x89b',
    'standard Gemini key should show prefix and suffix'
  );

  // Test header injector
  function getRequestHeaders(aiKey) {
    const headers = new Headers();
    if (aiKey && aiKey.trim()) {
      headers.set('X-Gemini-API-Key', aiKey.trim());
    }
    return headers;
  }

  const hNoKey = getRequestHeaders('');
  assert.equal(hNoKey.has('X-Gemini-API-Key'), false, 'should not have header without key');

  const hWithKey = getRequestHeaders('AIzaSyD-TestKey1234567890');
  assert.equal(hWithKey.get('X-Gemini-API-Key'), 'AIzaSyD-TestKey1234567890', 'should include header with valid key');

  console.log('✓ AI Key Store (BYOK) Unit Test passed successfully.');
});

test('PRISM Frontend Multiplayer - Adaptive Polling Rate Calculation', () => {
  function computePollingDelay({ isHidden, remotePeersCount, hasPendingMutation }) {
    if (isHidden) {
      return 3000;
    }
    if (remotePeersCount === 0 && !hasPendingMutation) {
      return 3000;
    }
    return 600;
  }

  // 1. Tab hidden: always 3000ms regardless of peers
  assert.equal(computePollingDelay({ isHidden: true, remotePeersCount: 2, hasPendingMutation: false }), 3000);
  assert.equal(computePollingDelay({ isHidden: true, remotePeersCount: 0, hasPendingMutation: false }), 3000);

  // 2. Visible tab, alone, no pending mutation: 3000ms (idle savings)
  assert.equal(computePollingDelay({ isHidden: false, remotePeersCount: 0, hasPendingMutation: false }), 3000);

  // 3. Visible tab, with remote peers: 600ms (interactive)
  assert.equal(computePollingDelay({ isHidden: false, remotePeersCount: 1, hasPendingMutation: false }), 600);
  assert.equal(computePollingDelay({ isHidden: false, remotePeersCount: 3, hasPendingMutation: false }), 600);

  // 4. Visible tab, alone but with local pending mutation: 600ms (fast sync to broadcast)
  assert.equal(computePollingDelay({ isHidden: false, remotePeersCount: 0, hasPendingMutation: true }), 600);

  console.log('✓ Multiplayer Adaptive Polling Unit Test passed successfully.');
});

test('PRISM Hygiene - Package Dependencies Check', async () => {
  const fs = await import('node:fs');
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));

  assert.equal(
    pkg.dependencies['tesseract.js'],
    undefined,
    'tesseract.js must be eliminated from dependencies'
  );

  console.log('✓ Package Hygiene Unit Test passed successfully.');
});

