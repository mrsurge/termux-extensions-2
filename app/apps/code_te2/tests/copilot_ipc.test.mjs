import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  CopilotIpc, checkCopilotStatus, initializeCopilot,
} from '../workbench_protocol_proxy/node_workbench_adapter/src/server/copilot-ipc.ts';
import { handleCopilotSuggestion } from '../workbench_protocol_proxy/node_workbench_adapter/src/server/copilot-suggestions.ts';
import { copilotInlineItems } from '../monaco_editor/copilot-inline-items.ts';

const fixture = fileURLToPath(new URL('./fixtures/copilot-ipc-fixture.cjs', import.meta.url));

test('the emitted WBA Copilot module and its runtime imports load', async () => {
  const built = await import('../workbench_protocol_proxy/node_workbench_adapter/dist/server/copilot-suggestions.mjs');
  assert.equal(typeof built.handleCopilotSuggestion, 'function');
  assert.equal(typeof built.dropCopilotSession, 'function');
});

test('Copilot initializes over Node IPC and reports signed out without signing in', async () => {
  const peer = new CopilotIpc(fixture, process.execPath, () => {});
  try {
    await initializeCopilot(peer, 'test');
    assert.deepEqual(await peer.request('checkStatus', {}), { status: 'NotSignedIn' });
    assert.equal(await checkCopilotStatus(peer), 'signed-out');
  } finally {
    await peer.shutdown();
  }
  assert.equal(peer.connected, false);
});

test('Copilot cancellation reaches the subprocess and drops the pending request', async () => {
  const peer = new CopilotIpc(fixture, process.execPath, () => {});
  try {
    const cancel = new AbortController();
    const pending = peer.request('test.slow', {}, cancel.signal);
    cancel.abort();
    await assert.rejects(pending, /cancelled/);
    assert.equal(await peer.request('test.cancelled'), true);
  } finally {
    await peer.shutdown();
  }
});

test('WBA only opens documents after opt-in and authorization; converts ghost text without commands', async () => {
  const workspace = '/synthetic-project';
  const input = { requestId: '1', path: workspace + '/sample.ts', language: 'typescript',
    text: 'synthetic fixture', line: 0, character: 0 };
  const originalServer = process.env.TE2_COPILOT_SERVER;
  const originalAuth = process.env.TE2_TEST_COPILOT_AUTH;
  process.env.TE2_COPILOT_SERVER = fixture;
  delete process.env.TE2_TEST_COPILOT_AUTH;
  const call = (method, params = {}) => handleCopilotSuggestion('fixture-client', workspace, method, params);
  try {
    assert.deepEqual(await call('copilot.complete', input), { status: 'unavailable' });
    assert.deepEqual(await call('copilot.status'), { status: 'signed-out' });
    assert.deepEqual(await call('copilot.complete', input), { status: 'unavailable' });
    process.env.TE2_TEST_COPILOT_AUTH = '1';
    assert.deepEqual(await call('copilot.status'), { status: 'authorized' });
    assert.deepEqual(await call('copilot.complete', { ...input, path: '/outside.ts' }), { items: [] });
    const reply = await call('copilot.complete', input);
    assert.deepEqual(copilotInlineItems(reply.result, 1, 1), [{
      insertText: 'synthetic fixture', range: { startLineNumber: 1, endLineNumber: 1, startColumn: 1, endColumn: 1 },
    }]);
    const changed = await call('copilot.complete', { ...input, requestId: '2', text: 'unsaved edit' });
    assert.equal(copilotInlineItems(changed.result, 1, 1)[0]?.insertText, 'unsaved edit');
    await call('copilot.disable');
    assert.deepEqual(await call('copilot.complete', input), { status: 'unavailable' });
  } finally {
    await call('copilot.disable');
    if (originalServer === undefined) delete process.env.TE2_COPILOT_SERVER;
    else process.env.TE2_COPILOT_SERVER = originalServer;
    if (originalAuth === undefined) delete process.env.TE2_TEST_COPILOT_AUTH;
    else process.env.TE2_TEST_COPILOT_AUTH = originalAuth;
  }
});
