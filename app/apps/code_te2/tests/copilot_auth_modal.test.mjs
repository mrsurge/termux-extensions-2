import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { showCopilotAuthModal } from '../monaco_editor/copilot-auth-modal.ts';

test('private installation needs consent, permits retry and resumes the toggle only on success', async () => {
  const win = new Window();
  const doc = win.document;
  let attempts = 0;
  const results = [];
  const open = () => showCopilotAuthModal(doc, 'install', async () => assert.fail('unexpected auth RPC'),
    result => results.push(result), async () => ++attempts === 1
      ? {status:'failed', message:'Missing ripgrep'} : {status:'installed'});
  try {
    open();
    doc.querySelector('[data-te-dialog-close]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, 0);
    open();
    const button = doc.querySelector('[data-confirm]');
    assert.equal(button.textContent, 'Install');
    button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(button.textContent, 'Retry');
    assert.equal(doc.querySelector('[role=status]').textContent, 'Missing ripgrep');
    button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(results, ['cancelled','installed']);
    assert.equal(doc.querySelector('.fe-modal'), null);
  } finally { await win.close(); }
});

test('device modal starts only on consent and ignores late authorization after cancel', async () => {
  const win = new Window();
  const doc = win.document;
  const calls = [], results = [];
  const confirmation = Promise.withResolvers();
  const dismiss = showCopilotAuthModal(doc, 'sign-in', async method => {
    calls.push(method);
    if (method === 'copilot.signIn') return { status: 'pending', userCode: 'TEST-CODE',
      verificationUri: 'https://github.com/login/device', expiresIn: 900 };
    return confirmation.promise;
  }, result => results.push(result));
  try {
    assert.deepEqual(calls, []);
    doc.querySelector('[data-confirm]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['copilot.signIn', 'copilot.signInConfirm']);
    assert.equal(doc.querySelector('code').textContent, 'TEST-CODE');
    doc.querySelector('[data-te-dialog-close]').click();
    confirmation.resolve({ status: 'authorized' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(results, ['cancelled']);
    assert.equal(doc.querySelector('.fe-modal'), null);
  } finally {
    dismiss();
    await win.close();
  }
});
