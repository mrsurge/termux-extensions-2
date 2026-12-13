import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  CopilotIpc, checkCopilotStatus, initializeCopilot,
} from '../workbench_protocol_proxy/node_workbench_adapter/src/server/copilot-ipc.ts';
import { handleCopilotSuggestion } from '../workbench_protocol_proxy/node_workbench_adapter/src/server/copilot-suggestions.ts';
import { copilotInlineItems } from '../monaco_editor/copilot-inline-items.ts';

const fixture = fileURLToPath(new URL('./fixtures/copilot-ipc-fixture.cjs', import.meta.url));

test('device confirmation is private to the initiating peer and rechecks status', async () => {
  const original = process.env.TE2_COPILOT_SERVER;
  process.env.TE2_COPILOT_SERVER = fixture;
  const call = (method, key = 'device-test') => handleCopilotSuggestion(key, '/synthetic-project', method, {});
  try {
    assert.deepEqual(await call('copilot.signIn'), { status: 'pending', userCode: 'TEST-CODE',
      verificationUri: 'https://github.com/login/device', expiresIn: 900 });
    assert.equal((await call('copilot.signInConfirm', 'other-client')).status, 'unavailable');
    assert.equal((await call('copilot.complete')).status, 'unavailable');
    assert.equal((await call('copilot.signInConfirm')).status, 'authorized');
    assert.equal((await call('copilot.signOut')).status, 'signed-out');
    await call('copilot.signIn');
    await call('copilot.disable');
    assert.equal((await call('copilot.signInConfirm')).status, 'unavailable');
  } finally {
    await call('copilot.disable');
    if (original === undefined) delete process.env.TE2_COPILOT_SERVER;
    else process.env.TE2_COPILOT_SERVER = original;
  }
});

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
    assert.deepEqual(await call('copilot.complete', { ...input, path: '/outside.ts' }), { status: 'outside-workspace' });
    const reply = await call('copilot.complete', input);
    assert.equal(reply.result.trigger, 2);
    assert.equal((await call('copilot.complete', { ...input, explicit: true })).result.trigger, 1);
    assert.deepEqual(await call('copilot.complete', { ...input, text: 'force error' }),
      { status: 'request-failed', code: -32602 });
    assert.deepEqual(copilotInlineItems(reply.result, 1, 1), [{
      insertText: 'synthetic fixture', range: { startLineNumber: 1, endLineNumber: 1, startColumn: 1, endColumn: 1 },
    }]);
    const changed = await call('copilot.complete', { ...input, requestId: '2', text: 'unsaved edit' });
    assert.equal(copilotInlineItems(changed.result, 1, 1)[0]?.insertText, 'unsaved edit');
    const next = { ...input, requestId:'3', edits:true, text:'next\nold' };
    for (const completions of [true, false]) {
      const response = await call('copilot.complete', { ...next, completions });
      assert.deepEqual(copilotInlineItems(response.result, 1, 1, next.text), [{
        insertText:'new', isInlineEdit:true, showInlineEditMenu:true,
        range:{startLineNumber:2,startColumn:1,endLineNumber:2,endColumn:4},
      }]);
      assert.deepEqual(copilotInlineItems(response.result, 1, 1, 'short'), []);
    }
    const ordinary = await call('copilot.complete', {...input, edits:true});
    assert.equal(ordinary.result.items[0].insertText, input.text);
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
