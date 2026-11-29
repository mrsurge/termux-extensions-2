import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const source = readFileSync('monaco_editor/inline_host.ts', 'utf8');
const draftCss = source.slice(source.indexOf('[data-te2-working-editor-host]:is([data-draft-insertion-style'), source.indexOf('[data-te2-working-editor-host] .monaco-editor .margin-view-overlays'));

test('both panes follow the local choice and new panes restore it', async () => {
  const compiled = await build({entryPoints:['monaco_editor/draft_insertion_style.ts'],format:'esm',write:false});
  const pref = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
  const win = new Window({url:'http://localhost/'});
  const old = globalThis.window;
  const oldEvent = globalThis.Event;
  globalThis.window = win;
  globalThis.Event = win.Event;
  try {
    const bind = () => {
      const host = win.document.createElement('div');
      pref.bindDraftInsertionStyle(host, new win.AbortController().signal);
      return host;
    };
    const panes = [bind(),bind()];
    assert.equal(panes[0].dataset.draftInsertionStyle,'line');
    for(const choice of ['both','highlight','neither','line']){
      pref.setDraftInsertionStyle(choice);
      assert.ok([...panes,bind()].every(p=>p.dataset.draftInsertionStyle === choice));
    }
  } finally {
    globalThis.Event = oldEvent;
    if(old === undefined) delete globalThis.window; else globalThis.window = old;
    await win.happyDOM.close();
  }
});

test('insertion styles preserve the client tint and deletion colors', () => {
  const backgrounds = [...draftCss.matchAll(/background: rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/g)];
  assert.deepEqual(backgrounds.map(match => Number(match[4])), [0.09, 0.09, 0.06, 0.08, 0.15, 0.08]);
  assert.deepEqual(backgrounds.map(match => match.slice(1, 4).map(Number)), [[56, 138, 253], ...Array(5).fill([210, 153, 34])]);
  assert.match(draftCss, /"line"\],\[data-draft-insertion-style="both"\]\) \.te2-draft-add-marker/);
  assert.match(draftCss, /"highlight"\],\[data-draft-insertion-style="both"\]\) \.monaco-editor \.te2-draft-add-line/);
  assert.match(draftCss, /color: #e6b450/);
  assert.match(draftCss, /\.inline-deleted-text\s*\{\s*background: rgba\(210, 153, 34, 0\.15\) !important/);
  assert.doesNotMatch(draftCss, /display: none|visibility: hidden/);
});

test('draft tints stay closer to light and dark theme backgrounds', () => {
  for (const match of draftCss.matchAll(/background: rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/g)) {
    const tint = match.slice(1, 4).map(Number);
    const alpha = Number(match[4]);
    for (const base of [[255, 255, 255], [13, 17, 23]]) {
      const distance = opacity => Math.hypot(...tint.map((channel, i) => (channel - base[i]) * opacity));
      assert.ok(distance(alpha) > 0, 'retain a visible tint');
      assert.equal(distance(alpha), distance(alpha * 2) / 2);
    }
  }
});

test('normal Git/history diff theme remains unchanged', () => {
  const theme = readFileSync('monaco_editor/editor_diff_theme_utils.ts', 'utf8');
  assert.match(theme, /'diffEditor.insertedLineBackground': 'rgba\(46, 160, 67, 0\.18\)'/);
  assert.match(theme, /'diffEditor.removedTextBackground': 'rgba\(248, 81, 73, 0\.24\)'/);
});
