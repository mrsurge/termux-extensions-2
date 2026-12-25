import assert from 'node:assert/strict';
import test from 'node:test';
import headless from '@xterm/headless';
const { Terminal } = headless;
import { Projection } from './terminal_projection.mjs';

test('projects changed cells, wide characters and broker-owned history', async () => {
  const terminal = new Terminal({ cols: 10, rows: 3, allowProposedApi: true });
  const write = data => new Promise(resolve => terminal.write(data, resolve));
  const view = new Projection();
  await write('first');
  assert.equal(view.project(terminal).full, true);
  assert.equal(view.project(terminal), undefined);
  await write('\x1b[1;2HX界');
  const delta = view.project(terminal);
  assert.equal(delta.base, 1);
  assert.equal(delta.full, false);
  assert.deepEqual(delta.runs.map(run => run.slice(0, 2)), [[0, 1], [0, 2], [0, 3]]);
  await write('\r\nsecond\r\nthird\r\nfourth');
  view.project(terminal);
  view.offset = 1;
  const history = view.project(terminal, true);
  assert.equal(history.offset, 1);
  assert.equal(history.hidden, true);
  assert.ok(history.runs.some(run => run[6].includes('third')));
  terminal.dispose();
});
