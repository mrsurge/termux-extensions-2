import test from 'node:test';
import assert from 'node:assert/strict';
import {attachTerminalWebgl, loadTerminalWebgl} from '../app/libs/terminal_runtime/terminal_webgl.ts';

test('xterm renderer selection and cleanup', async t => {
  const previous = globalThis.window;
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  let attached = 0, disposed = 0, detached = 0;
  class Addon {
    dispose() { disposed++; }
    onContextLoss(fn) { fn(); return {dispose() { detached++; }}; }
  }
  globalThis.window = { WebglAddon: {WebglAddon: Addon} };
  const term = { loadAddon() { attached++; } };
  attachTerminalWebgl(term, await loadTerminalWebgl(), assert.fail).dispose();
  assert.equal(attached, 0);
  window.WebGL2RenderingContext = class {};
  let lost = 0;
  attachTerminalWebgl(term, await loadTerminalWebgl(), () => lost++).dispose();
  assert.deepEqual([attached,lost,disposed,detached], [1,1,1,1]);
  const refused = {loadAddon() { throw new Error('context refused'); }};
  attachTerminalWebgl(refused, Addon, assert.fail).dispose();
  assert.equal(disposed, 2);
});
