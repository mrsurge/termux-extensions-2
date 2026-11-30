import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

async function load(entry) {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node' });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}#${Math.random()}`);
}
function dom() {
  const win = new Window();
  for (const name of ['document', 'Element', 'HTMLElement', 'CustomEvent', 'Event', 'KeyboardEvent', 'MouseEvent', 'MutationObserver']) globalThis[name] = win[name];
  globalThis.window = win;
  return win;
}
async function providers() {
  const source = await readFile('../../../scripts/monaco_quick_access.mjs', 'utf8');
  const registry = { goto: { prefix: ':' }, getQuickAccessProvider() { return this.goto; }, registerQuickAccessProvider(provider) { this.root = provider; } };
  class Help {
    constructor(service) { this.quickInputService = service; }
    getQuickAccessProviders() { return [{ prefix: ':', label: ':', description: 'Go to Line' }, { prefix: '>', label: '>', description: 'Commands' }]; }
  }
  Help.$di$dependencies = [{ index: 0 }];
  class Goto { parsePosition(_editor, value) { return { absolute: value }; } }
  Goto.$di$dependencies = [{ index: 0 }, { index: 1 }];
  const context = vm.createContext({ Registry: { as: () => registry }, Extensions: { Quickaccess: 'quick' }, HelpQuickAccessProvider: Help,
    StandaloneGotoLineQuickAccessProvider: Goto, DisposableStore: class { add() {} }, window, CustomEvent, Number });
  vm.runInContext(source.replace(/^import .*;$/gm, '').replace(/^export /gm, '') + '\ninstallTe2QuickAccess();', context);
  return registry;
}

test('relative jumps preserve absolute syntax, clamp logical lines/columns and reject incomplete directions', async () => {
  const win = dom();
  try {
    const registry = await providers();
    assert.equal(registry.goto.ctor.$di$dependencies.length, 2);
    assert.equal(registry.root.ctor.$di$dependencies.length, 1);
    const provider = new registry.goto.ctor();
    const editor = { getModel: () => ({ getLineCount: () => 30, getLineMaxColumn: () => 12 }), getPosition: () => ({ lineNumber: 20 }) };
    for (const [input, line, column] of [['8:k', 12, 1], ['8j:4', 28, 4], ['99:j:100', 30, 12], ['99:k:0', 1, 1]]) {
      const result = provider.parsePosition(editor, input);
      assert.equal(result.lineNumber, line); assert.equal(result.column, column);
    }
    assert.equal(provider.parsePosition(editor, '8:k:').lineNumber, undefined);
    assert.equal(provider.parsePosition(editor, '8:4').absolute, '8:4');
    assert.equal(provider.parsePosition(editor, ':25').absolute, ':25');
  } finally { win.happyDOM.abort(); }
});

test('relative gutters withhold incomplete absolute previews but retain Enter and j/k previews', async () => {
  const win = dom();
  try {
    const { preserveRelativeGotoGutter, gateGotoPositionPreview } = await import('../../../../scripts/monaco_preserve_relative_gutter.mjs');
    const source = gateGotoPositionPreview(preserveRelativeGotoGutter(await readFile('../../static/vendor/monaco-editor-core/esm/vs/editor/contrib/quickAccess/browser/gotoLineQuickAccess.js', 'utf8')));
    const method = source.slice(source.indexOf('    provideWithTextEditor('), source.indexOf('    toRange('));
    const provide = vm.runInNewContext(`(class { ${method} }).prototype.provideWithTextEditor`, {
      DisposableStore: class { add() {} }, Toggle: class { onChange() {} }, Codicon: { indexZero: {} },
      localize: () => '', asCssVariable: x => x,
      inputActiveOptionBorder: '', inputActiveOptionForeground: '', inputActiveOptionBackground: '',
      AbstractGotoLineQuickAccessProvider: { PREFIX: ':' },
    });
    const registry = await providers(), provider = new registry.goto.ctor();
    let renderType = 2;
    const revealed = [], accepted = [];
    const editor = { getOptions: () => ({ get: () => ({ renderType }) }),
      getModel: () => ({ getLineCount: () => 100, getLineMaxColumn: () => 80 }),
      getPosition: () => ({ lineNumber: 50 }), revealRangeInCenter: range => revealed.push(range.startLineNumber) };
    const parse = provider.parsePosition.bind(provider);
    provider.parsePosition = (editor, value) => /^\d+$/.test(value) ? { lineNumber: Number(value), column: 1, label: value } : parse(editor, value);
    provider.toRange = (lineNumber, column) => ({ startLineNumber: lineNumber, startColumn: column });
    provider.gotoLocation = (_context, options) => accepted.push(options.range.startLineNumber);
    provider.clearDecorations = () => {}; provider.addDecorations = () => {};
    let change, accept;
    const picker = { value: ':2', hide() {}, onDidAccept(fn) { accept = fn; }, onDidChangeValue(fn) { change = fn; } };
    provide.call(provider, { editor }, picker);
    assert.deepEqual(revealed, []);
    picker.value = ':20'; change(); assert.deepEqual(revealed, []);
    picker.selectedItems = picker.items; accept({ inBackground: false }); assert.deepEqual(accepted, [20]);
    picker.value = ':20j'; change(); assert.deepEqual(revealed, [70]);
    picker.value = ':20k'; change(); assert.deepEqual(revealed, [70, 30]);
    picker.value = ':20'; change(); assert.deepEqual(revealed, [70, 30]);
    renderType = 1; picker.value = ':21'; change(); assert.deepEqual(revealed, [70, 30, 21]);
    assert.throws(() => gateGotoPositionPreview('changed provider'), /review before building/);
  } finally { win.happyDOM.abort(); }
});

test('root rn/e entries filter, show toggle state and activate only on accept', async () => {
  const win = dom();
  try {
    window.addEventListener('code-te2:relative-numbers-query', event => { event.detail.enabled = true; });
    const events = [];
    window.addEventListener('code-te2:palette-action', event => events.push(event.detail));
    const registry = await providers();
    const shown = [];
    const provider = new registry.root.ctor({ quickAccess: { show: prefix => shown.push(prefix) } });
    let accept, change;
    const picker = { value: '', selectedItems: [], hide() {}, onDidChangeValue(fn) { change = fn; }, onDidAccept(fn) { accept = fn; } };
    provider.provide(picker);
    assert.deepEqual(Array.from(picker.items, item => item.label), [':', '>', 'rn', 'e']);
    assert.match(picker.items.find(item => item.label === 'rn').description, /On/);
    picker.value = 'rn'; change();
    assert.equal(picker.items.length, 1); assert.equal(events.length, 0);
    picker.selectedItems = picker.items; accept();
    assert.deepEqual(events, ['relative-numbers']);
    picker.value = 'e'; change();
    assert.equal(picker.items.length, 1);
    picker.selectedItems = [picker.items.find(item => item.label === 'e')]; accept();
    assert.deepEqual(events, ['relative-numbers', 'explorer']);
    picker.value = ''; change(); picker.selectedItems = [picker.items.find(item => item.prefix === ':')]; accept();
    assert.deepEqual(shown, [':']);
  } finally { win.happyDOM.abort(); }
});

test('bundle transform preserves relative gutters without replacing go-to-line lifecycle', async () => {
  const { preserveRelativeGotoGutter } = await import('../../../../scripts/monaco_preserve_relative_gutter.mjs');
  const source = await readFile('../../static/vendor/monaco-editor-core/esm/vs/editor/contrib/quickAccess/browser/gotoLineQuickAccess.js', 'utf8');
  const transformed = preserveRelativeGotoGutter(source);
  const marker = '        // Adjust line number visibility as needed\n';
  const start = source.indexOf(marker), end = source.indexOf('        return disposables;', start);
  assert.equal(transformed, source.slice(0, start) + source.slice(end));
  assert.doesNotMatch(transformed, /updateOptions\(\{ lineNumbers:/);
  for (const preserved of ['picker.onDidAccept', 'picker.onDidChangeValue', 'this.gotoLocation', 'this.clearDecorations', 'return disposables;']) {
    assert.ok(transformed.includes(preserved), preserved);
  }
  assert.throws(() => preserveRelativeGotoGutter('changed upstream source'), /review before building/);
  assert.throws(() => preserveRelativeGotoGutter(source.replace("lineNumbers: 'on'", "lineNumbers: 'off'")), /refusing broad replacement/);
});

test('relative number preference uses common Monaco options including hidden gutters', async () => {
  const { buildMonacoOptionsFromPrefsState: options } = await load('monaco_editor/editor_monaco_options_utils.ts');
  assert.equal(options({ preferences: { editor: { relativeLineNumbers: true } } }, {}).lineNumbers, 'relative');
  assert.equal(options({ editor: { relativeLineNumbers: true, showLineNumbers: false } }, {}).lineNumbers, 'off');
  assert.equal(options({ editor: {} }, {}).lineNumbers, 'on');
});

test('diff gutter presentation uses absolute numbers without mutating relative preference or hidden gutters', async () => {
  const { withDiffLineNumbers, routeDiffLineNumbers } = await load('monaco_editor/editor_diff_line_numbers.ts');
  const { buildMonacoOptionsFromPrefsState: options } = await load('monaco_editor/editor_monaco_options_utils.ts');
  const preferences = { editor: { relativeLineNumbers: true } };
  const plain = options(preferences, {});
  assert.equal(withDiffLineNumbers(plain).lineNumbers, 'on');
  assert.equal(plain.lineNumbers, 'relative');
  assert.equal(preferences.editor.relativeLineNumbers, true);
  assert.equal(options(preferences, {}).lineNumbers, 'relative');
  assert.equal(withDiffLineNumbers({ lineNumbers: 'off' }).lineNumbers, 'off');
  const lifecycle = await readFile('monaco_editor/editor_editor_lifecycle.ts', 'utf8');
  const live = await readFile('monaco_editor/editor_socket_connection_runtime.ts', 'utf8');
  const calls = [];
  for (const lineNumbers of ['off', 'relative', 'relative']) {
    assert.deepEqual(routeDiffLineNumbers({ updateOptions: v => calls.push(v) }, { lineNumbers, fontSize: 12 }), { fontSize: 12 });
  }
  assert.deepEqual(calls, [{ lineNumbers: 'off' }, { lineNumbers: 'on' }, { lineNumbers: 'on' }]);
  assert.match(lifecycle, /routeDiffLineNumbers\(diffEditor, deps\.buildMonacoOptionsFromPrefs/);
  assert.match(live, /routeDiffLineNumbers\(diffEditor, projectedOptions\)/);
});

test('editor tab chords are physical-key and focus scoped; preference requests are serialized', async () => {
  const win = dom();
  try {
    const { installEditorKeyboardRuntime } = await load('monaco_editor/editor_keyboard_runtime.ts');
    let focused = true, focusCalls = 0, actions = 0;
    const updates = [], cycles = [];
    const editor = { focus() { focusCalls++; }, hasTextFocus: () => focused, addAction() { actions++; } };
    const root = document.createElement('div'); root.setAttribute('data-te2-working-editor-host', ''); document.body.append(root);
    const wrap = [];
    const runtime = installEditorKeyboardRuntime({ root, getEditor: () => editor, toggleWrap: global => wrap.push(global), getPrefs: () => ({ editor: { relativeLineNumbers: false } }), updatePreference: async (...args) => updates.push(args) });
    runtime.bindEditor(); runtime.bindEditor(); assert.equal(actions, 1);
    window.addEventListener('code-te2:cycle-file-tab', event => cycles.push(event.detail));
    const key = (code, extras = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { code, key: code === 'Comma' ? '<' : '>', ctrlKey: true, shiftKey: true, cancelable: true, ...extras }));
    key('Comma'); key('Period'); key('Period', { isComposing: true }); key('Comma', { repeat: true });
    key('KeyZ', { altKey: true, ctrlKey: false, shiftKey: false });
    key('KeyZ', { altKey: true, ctrlKey: false });
    assert.deepEqual(wrap, [false, true]);
    focused = false; key('Comma'); assert.deepEqual(cycles, [-1, 1]);
    window.dispatchEvent(new CustomEvent('code-te2:palette-action', { detail: 'relative-numbers' }));
    window.dispatchEvent(new CustomEvent('code-te2:palette-action', { detail: 'relative-numbers' }));
    await Promise.resolve(); assert.deepEqual(updates, [['relativeLineNumbers', true]]);
    window.dispatchEvent(new Event('code-te2:focus-editor')); assert.equal(focusCalls, 1);
    window.dispatchEvent(new Event('pagehide')); focused = true; key('Comma'); assert.equal(cycles.length, 2);
  } finally { win.happyDOM.abort(); }
});

test('two working mounts route window actions once, retain toolbar focus ownership and release actions', async () => {
  const win = dom();
  try {
    const { installEditorKeyboardRuntime } = await load('monaco_editor/editor_keyboard_runtime.ts');
    document.body.innerHTML = '<div data-te2-working-editor-host id="a"><input></div><div data-te2-working-editor-host id="b"><input></div><input id="toolbar">';
    const updates = [], focusCalls = [], actionHandles = [];
    const create = (id, preference) => {
      const root = document.getElementById(id), input = root.querySelector('input');
      const editor = { focus() { focusCalls.push(id); input.focus(); }, hasTextFocus: () => document.activeElement === input,
        addAction(action) { const handle = { action, disposals: 0, dispose() { this.disposals++; } }; actionHandles.push(handle); return handle; } };
      const runtime = installEditorKeyboardRuntime({ root, getEditor: () => editor,
        getPrefs: () => ({ editor: { relativeLineNumbers: preference } }),
        updatePreference: async (...args) => { updates.push([id, ...args]); } });
      runtime.bindEditor(); return { runtime, root, input };
    };
    const a = create('a', false), b = create('b', true);
    a.input.focus(); b.input.focus();
    document.getElementById('toolbar').focus();
    const detail = {};
    window.dispatchEvent(new CustomEvent('code-te2:relative-numbers-query', { detail }));
    assert.equal(detail.enabled, true);
    window.dispatchEvent(new CustomEvent('code-te2:palette-action', { detail: 'relative-numbers' }));
    await Promise.resolve(); assert.deepEqual(updates, [['b', 'relativeLineNumbers', false]]);
    window.dispatchEvent(new Event('code-te2:focus-editor'));
    assert.deepEqual(focusCalls, ['b']);
    const cycles = [];
    window.addEventListener('code-te2:cycle-file-tab', event => cycles.push(event.detail));
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Period', ctrlKey: true, shiftKey: true, cancelable: true }));
    assert.deepEqual(cycles, [1]);
    b.root.hidden = true;
    window.dispatchEvent(new Event('code-te2:focus-editor')); assert.deepEqual(focusCalls, ['b', 'a']);
    b.root.hidden = false;
    b.root.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.getElementById('toolbar').focus();
    b.runtime.dispose(); b.runtime.dispose();
    window.dispatchEvent(new Event('code-te2:focus-editor')); assert.deepEqual(focusCalls, ['b', 'a', 'a']);
    a.runtime.dispose();
    assert.ok(actionHandles.every(handle => handle.disposals === 1));
    await actionHandles[1].action.run(); assert.equal(updates.length, 1);
  } finally { win.happyDOM.abort(); }
});

test('nested mounts and separate windows keep their own input ownership', async () => {
  const win = dom(), other = new Window();
  try {
    const { installEditorKeyboardRuntime } = await load('monaco_editor/editor_keyboard_runtime.ts');
    document.body.innerHTML = '<div data-te2-working-editor-host id="outer"><input><div data-te2-working-editor-host id="inner"><input></div></div>';
    const calls = [], runtimes = [];
    for (const id of ['outer', 'inner']) {
      const root = document.getElementById(id);
      runtimes.push(installEditorKeyboardRuntime({ root,
        getEditor: () => ({ focus() { calls.push(id); }, hasTextFocus: () => false }),
        getPrefs: () => ({}), updatePreference: async () => {} }));
    }
    document.getElementById('inner').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    window.dispatchEvent(new Event('code-te2:focus-editor'));
    assert.deepEqual(calls, ['inner']);
    other.document.body.innerHTML = '<div data-te2-working-editor-host></div>';
    runtimes.push(installEditorKeyboardRuntime({ root: other.document.querySelector('div'),
      getEditor: () => ({ focus() { calls.push('other'); }, hasTextFocus: () => false }),
      getPrefs: () => ({}), updatePreference: async () => {} }));
    other.dispatchEvent(new other.Event('code-te2:focus-editor'));
    assert.deepEqual(calls, ['inner', 'other']);
    window.dispatchEvent(new Event('code-te2:focus-editor')); assert.deepEqual(calls, ['inner', 'other', 'inner']);
    for (const runtime of runtimes) runtime.dispose();
  } finally { win.happyDOM.abort(); other.happyDOM.abort(); }
});

test('keyboard binding follows the current modified editor and disposes every action once', async () => {
  const win = dom();
  try {
    const { installEditorKeyboardRuntime } = await load('monaco_editor/editor_keyboard_runtime.ts');
    const root = document.createElement('div'); root.setAttribute('data-te2-working-editor-host', ''); document.body.append(root);
    const calls = [], handles = [];
    const make = name => ({ focus() { calls.push(name); }, hasTextFocus: () => true,
      addAction() { const handle = { count: 0, dispose() { this.count++; } }; handles.push(handle); return handle; } });
    let current = make('plain');
    const runtime = installEditorKeyboardRuntime({ root, getEditor: () => current, getPrefs: () => ({}), updatePreference: async () => {} });
    runtime.bindEditor(); current = make('modified'); runtime.bindEditor(); runtime.bindEditor();
    window.dispatchEvent(new Event('code-te2:focus-editor')); assert.deepEqual(calls, ['modified']);
    assert.equal(handles.length, 2);
    runtime.dispose(); runtime.dispose(); assert.ok(handles.every(handle => handle.count === 1));
    const source = await readFile('monaco_editor/m_editor_app.ts', 'utf8');
    assert.match(source, /root: options\.mount\.root,\s*getEditor: \(\) => diffEditor\?\.getModifiedEditor\?\.\(\) \?\? editor/);
  } finally { win.happyDOM.abort(); }
});

test('Explorer arrows/Space reuse clicks; search owns Ctrl+F and two-stage Escape', async () => {
  const win = dom();
  try {
    const { installExplorerKeyboard } = await load('src/explorer/tree/keyboard.ts');
    document.body.innerHTML = '<div id="drawer"><input class="fe-tree-search-input"><ul id="tree"><li class="fe-tree-node" data-kind="dir" data-rel="." data-open="true"><span class="fe-tree-text">root</span><ul><li class="fe-tree-node" data-kind="dir" data-rel="dir" data-open="false"><span class="fe-tree-text">dir</span></li><li class="fe-tree-node" data-kind="file" data-rel="file"><span class="fe-tree-text">file</span></li></ul></li></ul></div>';
    const drawer = document.getElementById('drawer'), tree = document.getElementById('tree');
    const rows = [...tree.querySelectorAll('.fe-tree-text')];
    for (const row of rows) { row.getClientRects = () => [{}]; row.scrollIntoView = () => {}; }
    let search = false, opened = 0, editorFocused = 0;
    const clicked = [];
    tree.addEventListener('click', event => clicked.push(event.target.textContent));
    window.addEventListener('code-te2:focus-editor', () => editorFocused++);
    const dispose = installExplorerKeyboard(tree, drawer, {
      openExplorer() { opened++; }, openSearch() { search = true; drawer.querySelector('input').focus(); }, closeSearch() { search = false; }, isSearchVisible: () => search,
    });
    const key = (key, extras = {}) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extras }));
    window.dispatchEvent(new CustomEvent('code-te2:palette-action', { detail: 'explorer' }));
    assert.equal(opened, 1); assert.equal(document.activeElement, rows[0]);
    key('ArrowDown'); assert.equal(document.activeElement, rows[1]);
    key(' '); key('ArrowRight'); assert.deepEqual(clicked, ['dir', 'dir']);
    key('ArrowDown'); key('Enter'); assert.equal(clicked.at(-1), 'file');
    key('f', { ctrlKey: true }); assert.equal(search, true); assert.equal(document.activeElement.tagName, 'INPUT');
    key('Tab'); assert.equal(document.activeElement, rows[0]);
    key('Escape'); assert.equal(search, false); assert.equal(editorFocused, 0);
    key('Escape'); assert.equal(editorFocused, 1);
    key('Tab', { shiftKey: true }); assert.equal(document.activeElement.tagName, 'INPUT');
    dispose();
  } finally { win.happyDOM.abort(); }
});
