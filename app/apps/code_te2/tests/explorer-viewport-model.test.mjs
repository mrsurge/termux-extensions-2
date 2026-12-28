import assert from 'node:assert/strict';
import test from 'node:test';
import { ExplorerViewportModel } from '../src/explorer/tree/viewport-model.ts';

const dir = path => ({ path, directory: true });
const file = path => ({ path, directory: false });

test('directory replies and reveal indices are independent of mounted rows', () => {
  const model = new ExplorerViewportModel(dir('.'));
  model.setListing('.', [dir('a'), ...Array.from({ length: 4000 }, (_, i) => file(String(i)))]);
  model.setListing('a', [file('a/example')]);
  assert.equal(model.indexOf('a/example'), undefined);
  model.setExpanded('a', true);
  assert.equal(model.indexOf('a/example'), 2);
  const slice = model.window(500 * 24, 600, 24, 12);
  assert.equal(slice.rows.length, 49);
  assert.equal(slice.rows[12].start, 500);
  assert.equal(slice.before + slice.after + slice.rows.length * 24, 4003 * 24);
  model.setExpanded('a', false);
  assert.equal(model.indexOf('a/example'), undefined);
});

test('nested sticky scopes push out together before the sibling takes over', () => {
  const model = new ExplorerViewportModel(dir('.'));
  model.setListing('.', [dir('a'), dir('b')]);
  model.setListing('a', [dir('a/nested')]);
  model.setListing('a/nested', Array.from({ length: 100 }, (_, i) => file('a/nested/' + i)));
  model.setListing('b', [file('b/file')]);
  for (const path of ['a', 'a/nested', 'b']) model.setExpanded(path, true);
  assert.deepEqual(model.sticky(10 * 24, 24).map(x => x.y), [0, 24, 48]);
  assert.deepEqual(model.sticky(102 * 24, 24).map(x => x.y), [0, -24, 0]);
  assert.deepEqual(model.sticky(104 * 24, 24).map(x => x.scope.entry.path), ['.', 'b']);
});
