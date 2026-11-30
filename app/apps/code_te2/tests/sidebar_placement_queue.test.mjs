import assert from 'node:assert/strict';
import test from 'node:test';
import {createPlacementQueue} from '../main_page/frontend/sidebar-shortcuts/placement-queue.ts';

for (const fail of [false, true]) test('reopen wins over in-flight hide, including failed IPC: ' + fail, async () => {
  const q = createPlacementQueue(), calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const first = q.submit(async () => {
    calls.push('hide'); await gate;
    if (fail) throw Error('obsolete placement');
    return true;
  });
  await Promise.resolve();
  q.submit(async () => { calls.push('partial'); return true; });
  const final = q.submit(async () => { calls.push('settled'); return true; });
  assert.equal(first, final);
  release();
  assert.ok(await final);
  assert.deepEqual(calls, ['hide','settled']);
  assert.equal(q.pending, false);
});
