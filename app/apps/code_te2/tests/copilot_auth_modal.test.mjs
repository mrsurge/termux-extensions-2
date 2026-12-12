import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { showCopilotAuthModal } from '../monaco_editor/copilot-auth-modal.ts';

test('device modal starts only on consent and ignores late authorization after cancel', async () => {
  const win = new Window();
  const doc = win.document;
  const calls = [], results = [];
  const confirmation = Promise.withResolvers();
  const dismiss = showCopilotAuthModal(doc, false, async method => {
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
