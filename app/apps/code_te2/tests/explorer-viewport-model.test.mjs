import assert from 'node:assert/strict';
import test from 'node:test';
import { ExplorerViewportModel, ViewportDecorations, revealScrollTop } from '../src/explorer/tree/viewport-model.ts';
import { stickyRevealInset } from '../src/explorer/chrome/sticky-scopes.ts';

test('reveal moves a row hidden by sticky headers but leaves a visible row in place', () => {
  const height = 420;
  const pitch = 42;
  const inset = stickyRevealInset(height, pitch, 10);
  assert.ok(inset > pitch);
  assert.equal(stickyRevealInset(height, pitch, 0), 0);
  assert.equal(revealScrollTop(1042, pitch, 1000, height, 0), 1000);
  const target = revealScrollTop(1042, pitch, 1000, height, inset);
  assert.ok(1042 >= target + inset);
  assert.ok(1042 + pitch <= target + height);
  assert.equal(revealScrollTop(1200, pitch, 1000, height, inset), 1000);
});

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

test('offscreen draft siblings retain ancestors until the final clear', () => {
  const view = new ViewportDecorations();
  view.selectProject('/one');
  const source = { hasDraft: false };
  for (const files of [['a/b/x', 'a/b/y'], ['a/b/y'], []]) {
    view.replace('draft', { drafts: Object.fromEntries(files.map(path => [path, { hasDraft: true }])) });
    for (const path of ['.', 'a', 'a/b']) {
      assert.equal(view.projectRow(path, source).hasDraft, files.length > 0);
    }
    assert.equal(view.projectRow('a/b/x', source).hasDraft, files.includes('a/b/x'));
    assert.equal(view.projectRow('a/bb', source).hasDraft, false);
  }
  assert.equal(view.projectRow('a', { hasDraft: true }).hasDraft, false);
  assert.deepEqual(source, { hasDraft: false });
});

test('Git snapshots override stale listings independently of drafts and reset per project', () => {
  const view = new ViewportDecorations();
  view.selectProject('/one');
  const source = { gitFlags: ['added'] };
  view.replace('git', { nodes: { a: { gitFlags: ['modified'] } }, actualNodes: { a: { gitStatus: 'deleted' } } });
  view.replace('draft', { drafts: { 'a/x': { hasDraft: true } } });
  assert.deepEqual(view.projectRow('a', source).gitFlags, ['modified']);
  assert.equal(view.projectRow('a', source).actualGitStatus, 'deleted');
  view.replace('git', { nodes: {} });
  assert.deepEqual(view.projectRow('a', source).gitFlags, []);
  assert.equal(view.projectRow('a', source).hasDraft, true);
  view.selectProject('/two');
  assert.deepEqual(view.projectRow('a', source), source);
});

test('nested open folders reserve closing gaps without changing row heights', () => {
  const model = new ExplorerViewportModel(dir('.'), 10);
  model.setListing('.', [dir('a'), file('z')]);
  model.setListing('a', [dir('a/b')]);
  model.setListing('a/b', [file('a/b/x')]);
  model.syncExpanded(new Set(['a', 'a/b']));
  const [, a, b, x, z] = model.project();
  assert.equal(model.rowTop(x, 42), 126);
  assert.equal(model.subtreeEnd(x, 42), 168);
  assert.equal(model.subtreeEnd(b, 42), 178);
  assert.equal(model.subtreeEnd(a, 42), 188);
  assert.equal(model.rowTop(z, 42), 188);
  assert.equal(model.extent(42), 230);
  assert.deepEqual(model.window(179, 25, 42, 0).rows.map(row => row.entry.path), ['a/b/x', 'z']);
  assert.deepEqual(model.sticky(179, 42).map(row => row.scope.entry.path), ['.', 'a']);
  model.setExpanded('a', false);
  assert.equal(model.extent(42), 126);
});
