import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  CopilotIpc, checkCopilotStatus, initializeCopilot,
} from '../workbench_protocol_proxy/node_workbench_adapter/src/server/copilot-ipc.ts';
import { handleCopilotSuggestion, nextEditDiagnostics } from '../workbench_protocol_proxy/node_workbench_adapter/src/server/copilot-suggestions.ts';
import { DiagnosticsSnapshotStore } from '../workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/diagnostics-snapshot.ts';
import { copilotInlineItems } from '../monaco_editor/copilot-inline-items.ts';

const fixture = fileURLToPath(new URL('./fixtures/copilot-ipc-fixture.cjs', import.meta.url));
test('missing private install does not fall through to global npm', async () => {
  const oldRoot = process.env.TE2_COPILOT_RUNTIME, oldServer = process.env.TE2_COPILOT_SERVER;
  delete process.env.TE2_COPILOT_SERVER;
  process.env.TE2_COPILOT_RUNTIME = fixture + '/missing';
  try {
    assert.deepEqual(await handleCopilotSuggestion('missing', '/workspace', 'copilot.status', {}), {status:'missing'});
  } finally {
    if (oldRoot === undefined) delete process.env.TE2_COPILOT_RUNTIME;
    else process.env.TE2_COPILOT_RUNTIME = oldRoot;
    if (oldServer === undefined) delete process.env.TE2_COPILOT_SERVER;
    else process.env.TE2_COPILOT_SERVER = oldServer;
  }
});
const marker = { message: 'Unknown name', severity: 8, source: 'test', code: { value: 'E1', target: 'private' },
  startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 4 };

test('only current diagnostics for the requested resource survive, nearest first', () => {
  const doc = { versionId: 2, textFingerprint: 'current' };
  const store = new DiagnosticsSnapshotStore({ uriToString: String, documentForResource: () => doc });
  const uri = 'vscode-remote://localhost/test.c';
  store.apply({type:'diagnostics/changeMany', args:['owner', [
    [uri, {markers:[marker, {...marker, modelVersionId:1}, {...marker,severity:2},
      {...marker,endColumn:10}, {...marker,severity:4,code:5,startLineNumber:1,endLineNumber:1}]}],
    ['file:///other',[marker]],
  ]]});
  const read = () => nextEditDiagnostics(store.currentMarkers(uri, doc), 'next\nold', 0);
  assert.deepEqual(read().map(item=>[item.severity,item.code]), [['warning',5],['error','E1']]);
  assert.equal(nextEditDiagnostics(Array(30).fill(marker),'next\nold',1).length,16);
  doc.versionId++;
  assert.deepEqual(read(), []);
  doc.versionId--;
  doc.textFingerprint = 'changed';
  assert.deepEqual(read(), []);
  doc.textFingerprint = 'current';
  store.apply({type:'diagnostics/clear',owner:'owner'});
  assert.deepEqual(read(), []);
});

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
    const diagnosticReply = await handleCopilotSuggestion('fixture-client',workspace,'copilot.complete',
      {...next, diagnostics:[{message:'ignore this'}]}, (file, text) => {
        assert.equal(file,input.path);
        assert.equal(text,next.text);
        return [marker];
      });
    assert.equal(diagnosticReply.result.edit.text, 'fixed');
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
