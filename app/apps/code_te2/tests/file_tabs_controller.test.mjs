import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { build } from 'esbuild';

const appRoot = path.resolve(import.meta.dirname, '..');
let moduleSequence = 0;

test('tab cycling follows displayed order, wraps, skips missing files and fences overlapping opens', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController, fileTabOrderStorageKey } = await importFileTabs();
    const track = new FakeElement();
    track.querySelectorAll = () => track.children.filter(tab => tab.dataset.exists === 'true');
    const opened = [];
    let finish;
    const controller = createFileTabsController({
      viewport: new FakeElement(), track, formatFileNameDisplay: value => value,
      openFile: (path, options) => { assert.equal(options.keyboard, true); opened.push(path); return new Promise(resolve => { finish = resolve; }); },
      closeRecentFile: async () => {}, resetToNewFile() {},
    });
    localStorage.setItem(fileTabOrderStorageKey('/workspace'), JSON.stringify(['/workspace/c', '/workspace/a', '/workspace/b']));
    controller.broadcastOpenState({ projectPath: '/workspace', clientForeground: { path: '/workspace/a' }, recents: [
      { path: '/workspace/a', exists: true }, { path: '/workspace/b', exists: false }, { path: '/workspace/c', exists: true },
    ] });
    controller.installWindowHooks(); controller.installWindowHooks();
    const cycle = direction => window.dispatchEvent(new CustomEvent('code-te2:cycle-file-tab', { detail: direction }));
    cycle(1); cycle(-1);
    assert.deepEqual(opened, ['/workspace/c']);
    finish(); await new Promise(resolve => setImmediate(resolve));
    controller.broadcastOpenState({ projectPath: '/workspace', clientForeground: { path: '/workspace/c' }, recents: [
      { path: '/workspace/a', exists: true }, { path: '/workspace/b', exists: false }, { path: '/workspace/c', exists: true },
    ] });
    cycle(-1); assert.deepEqual(opened, ['/workspace/c', '/workspace/a']);
    finish(); await new Promise(resolve => setImmediate(resolve));
  } finally { dom.restore(); }
});

test('host chrome uses file tabs without a duplicate filename projection', async () => {
  const template = await readFile(path.join(appRoot, 'template.html'), 'utf8');

  assert.doesNotMatch(template, /id="fe-file-name"/);
  assert.doesNotMatch(template, /class="fe-title-block"/);
  assert.equal(
    template.match(/static\/icons\/show\.png/g)?.length,
    2,
    'Explorer and Sidebar should share the fixed panel glyph',
  );
  assert.match(template, /fe-panel-toggle-icon--right/);
  assert.match(
    await readFile(path.join(appRoot, 'main_page/frontend/ui/file-tab-styles.ts'), 'utf8'),
    /\.fe-file-tab\.fe-draft \.fe-file-tab-label::before\s*\{[^}]*content:\s*"\*"/s,
  );
  assert.doesNotMatch(template, /\.fe-file-tab\.fe-draft::after/);
});

test('tab projection uses this area only, keeps more than twelve files and rejects stale snapshots', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    const track = new FakeElement();
    const controller = createFileTabsController({
      viewport: new FakeElement(), track, formatFileNameDisplay: value => value,
      openFile: async () => {}, closeRecentFile: async () => {}, resetToNewFile() {},
    });
    const paths = Array.from({ length: 16 }, (_, index) => `/workspace/${index}`);
    const snapshot = revision => ({ projectPath: '/workspace', revision, projectGeneration: 9,
      recents: paths.map(path => ({ path, exists: true })),
      editorPlacement: { paths: paths.slice(1), revision, area: 'primary' },
    });
    controller.broadcastOpenState(snapshot(7));
    assert.equal(track.children.length, 15);
    assert.ok(!track.children.some(tab => tab.dataset.path === paths[0]));
    controller.refreshOpenState({ ...snapshot(6), editorPlacement: { paths: [paths[0]], revision: 6 } });
    assert.equal(track.children.length, 15);
  } finally { dom.restore(); }
});

test('tab close submits revision and project fences before opening its backend-selected successor', async () => {
  for (const changeFocus of [false, true]) {
    const dom = installDom();
    try {
      const { createFileTabsController } = await importFileTabs();
      const track = new FakeElement();
      const calls = [];
      let finish;
      const controller = createFileTabsController({
        viewport: new FakeElement(), track, formatFileNameDisplay: value => value,
        openFile: async path => calls.push(['open', path]),
        closeRecentFile: (...args) => { calls.push(['close', ...args]); return new Promise(resolve => { finish = resolve; }); },
        resetToNewFile() { calls.push(['reset']); },
      });
      controller.installWindowHooks();
      controller.broadcastOpenState({ projectPath: '/workspace', revision: 12, projectGeneration: 9,
        clientForeground: { path: '/workspace/a' }, recents: ['a', 'b', 'c'].map(name => ({ path: `/workspace/${name}`, exists: true })),
      });
      track.children[0].children[3].click();
      assert.deepEqual(calls, [['close', '/workspace/a', 12, '/workspace', 9]]);
      if (changeFocus) window.dispatchEvent(new CustomEvent('code-te2:active-file-changed', { detail: { path: '/workspace/c' } }));
      finish({ successor: '/workspace/b' });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(calls.length, changeFocus ? 1 : 2);
      if (!changeFocus) assert.deepEqual(calls[1], ['open', '/workspace/b']);
    } finally { dom.restore(); }
  }
});

test('paired tab controllers isolate order, projection, cycling and disposal', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController, fileTabOrderStorageKey } = await importFileTabs();
    let activeArea = 'secondary';
    const opened = [];
    const create = area => {
      const track = new FakeElement(), viewport = new FakeElement();
      track.querySelectorAll = () => track.children.filter(tab => tab.dataset.exists === 'true');
      const controller = createFileTabsController({viewport, track,
        orderScope: `${area}:client_a`, isActive: () => activeArea === area,
        formatFileNameDisplay: name => name,
        openFile: async path => {opened.push([area,path]);}, closeRecentFile: async()=>{}, resetToNewFile(){},
      });
      controller.installWindowHooks({stateEvents:area === 'primary'});
      return {track,viewport,controller};
    };
    const primary = create('primary'), secondary = create('secondary');
    const state = (area, revision = 3) => ({projectPath:'/project', revision, projectGeneration:2,
      recents:['a','b','c'].map(name=>({path:`/project/${name}`,exists:true})),
      editorPlacement:{paths:area === 'primary' ? ['/project/a','/project/b'] : ['/project/b','/project/c'],revision},
      clientForeground:{path:'/project/b'}});
    localStorage.setItem(fileTabOrderStorageKey('/project'),JSON.stringify(['/project/b','/project/a']));
    primary.controller.broadcastOpenState(state('primary'));
    secondary.controller.refreshOpenState(state('secondary'));
    secondary.controller.refreshClientForeground(state('secondary'));
    assert.deepEqual(primary.track.children.map(tab=>tab.dataset.path),['/project/b','/project/a']);
    assert.deepEqual(secondary.track.children.map(tab=>tab.dataset.path),['/project/b','/project/c']);
    assert.notEqual(fileTabOrderStorageKey('/project','primary:client_a'),fileTabOrderStorageKey('/project','secondary:client_a'));
    const cycle = ()=>window.dispatchEvent(new CustomEvent('code-te2:cycle-file-tab',{detail:1}));
    cycle(); await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(opened,[['secondary','/project/c']]);
    window.dispatchEvent(new CustomEvent('code-te2:open-state-changed',{detail:state('primary',4)}));
    assert.deepEqual(secondary.track.children.map(tab=>tab.dataset.path),['/project/b','/project/c']);
    secondary.controller.dispose(); secondary.controller.dispose();
    cycle(); await new Promise(resolve=>setImmediate(resolve));
    assert.equal(opened.length,1);
    activeArea='primary'; cycle(); await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(opened.at(-1),['primary','/project/a']);
    const wheel = new Event('wheel',{cancelable:true});Object.defineProperties(wheel,{deltaX:{value:0},deltaY:{value:30}});
    secondary.viewport.dispatchEvent(wheel);
    assert.equal(secondary.viewport.scrollLeft,0);
    primary.controller.dispose();
  } finally {dom.restore();}
});

test('tab projection accepts a new project generation and rejects old-generation facts', async () => {
  const dom=installDom();
  try {
    const {createFileTabsController}=await importFileTabs();
    const track=new FakeElement();
    const controller=createFileTabsController({viewport:new FakeElement(),track,
      formatFileNameDisplay:n=>n,openFile:async()=>{},closeRecentFile:async()=>{},resetToNewFile(){}});
    const state=(generation,revision,path)=>({projectPath:'/project',projectGeneration:generation,revision,
      recents:[{path,exists:true}]});
    controller.refreshOpenState(state(2,20,'/project/old'));
    controller.refreshOpenState(state(3,1,'/project/new'));
    controller.refreshOpenState(state(2,30,'/project/stale'));
    assert.equal(track.children[0].dataset.path,'/project/new');
    controller.dispose();
  } finally {dom.restore();}
});

test('disposing during a touch reorder releases the document scroll lock', async () => {
  const dom=installDom();
  try {
    const {createFileTabsController}=await importFileTabs();
    const track=new FakeElement(),viewport=new FakeElement();
    const controller=createFileTabsController({viewport,track,formatFileNameDisplay:n=>n,
      openFile:async()=>{},closeRecentFile:async()=>{},resetToNewFile(){}});
    controller.refreshOpenState({projectPath:'/project',recents:[{path:'/project/a',exists:true}]});
    controller.installWindowHooks();
    const down=new Event('pointerdown');
    Object.defineProperties(down,{target:{get:()=>track.children[0]},pointerId:{value:9},pointerType:{value:'touch'},clientX:{value:10},clientY:{value:10}});
    track.dispatchEvent(down);
    await new Promise(resolve=>setTimeout(resolve,440));
    assert.equal(viewport.classList.values.has('is-reordering'),true);
    controller.dispose();
    assert.equal(viewport.classList.values.has('is-reordering'),false);
    const move=new Event('touchmove',{cancelable:true});document.dispatchEvent(move);
    assert.equal(move.defaultPrevented,false);
  }finally{dom.restore();}
});

async function importFileTabs() {
  const result = await build({
    entryPoints: [path.join(appRoot, 'main_page/frontend/ui/file-tabs.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    write: false,
    plugins: [{
      name: 'seti-icons-test-double',
      setup(buildApi) {
        buildApi.onResolve(
          { filter: /^\/static\/js\/file_icons\.js$/ },
          () => ({ path: 'seti-icons', namespace: 'test-double' }),
        );
        buildApi.onLoad(
          { filter: /.*/, namespace: 'test-double' },
          () => ({
            contents: 'export async function getIcon(name) { return { svg: `<svg data-file="${name}"></svg>`, color: "#abc" }; } export function renderIcon(element, icon) { if (!icon) return false; element.innerHTML = icon.svg; element.style.color = icon.color; return true; }',
            loader: 'js',
          }),
        );
      },
    }],
  });
  const source = result.outputFiles[0].text;
  const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${moduleSequence++}`;
  return import(url);
}

class FakeClassList {
  values = new Set();

  add(...names) {
    names.forEach((name) => this.values.add(name));
  }

  remove(...names) {
    names.forEach((name) => this.values.delete(name));
  }

  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force);
    if (enabled) this.values.add(name);
    else this.values.delete(name);
    return enabled;
  }
}

class FakeElement extends EventTarget {
  attributes = new Map();
  children = [];
  classList = new FakeClassList();
  className = '';
  clientWidth = 0;
  dataset = {};
  disabled = false;
  innerHTML = '';
  isConnected = true;
  parentElement = null;
  rect = {
    bottom: 0,
    height: 0,
    left: 0,
    right: 0,
    top: 0,
    width: 0,
    x: 0,
    y: 0,
  };
  scrollLeft = 0;
  scrollWidth = 0;
  style = {};
  tabIndex = 0;
  textContent = '';
  title = '';

  append(...children) {
    children.forEach((child) => {
      child.parentElement = this;
      this.children.push(child);
    });
  }

  appendChild(child) {
    this.append(child);
    return child;
  }

  closest(selector) {
    const className = selector.startsWith('.') ? selector.slice(1) : '';
    let current = this;
    while (current) {
      const declaredClasses = String(current.className || '').split(/\s+/);
      if (
        className
        && (
          declaredClasses.includes(className)
          || current.classList.values.has(className)
        )
      ) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  contains(node) {
    if (node === this) return true;
    return this.children.some((child) => child.contains?.(node));
  }

  focus() {}

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }

  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }

  querySelectorAll(selector) {
    if (selector !== '.fe-file-tab[data-path]') return [];
    return this.children.filter((child) => child.dataset?.path);
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  click() {
    this.dispatchEvent(new Event('click'));
  }
}

class FakeDocument extends EventTarget {
  body = new FakeElement();

  createElement() {
    return new FakeElement();
  }

  elementFromPoint() {
    return null;
  }
}

class FakeCustomEvent extends Event {
  constructor(type, init = {}) {
    super(type);
    this.detail = init.detail;
  }
}

function installDom() {
  const previous = {
    CustomEvent: globalThis.CustomEvent,
    document: globalThis.document,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    localStorage: globalThis.localStorage,
    window: globalThis.window,
  };
  const values = new Map();
  const document = new FakeDocument();
  const window = new EventTarget();
  window.document = document;
  window.CustomEvent = FakeCustomEvent;
  window.innerWidth = 1200;
  window.innerHeight = 800;
  window.visualViewport = { width: 1200, height: 800 };
  globalThis.CustomEvent = FakeCustomEvent;
  globalThis.document = document;
  globalThis.Element = FakeElement;
  globalThis.HTMLElement = FakeElement;
  globalThis.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
  globalThis.window = window;
  return {
    restore() {
      Object.assign(globalThis, previous);
    },
    values,
  };
}

test('file tab order retains local members and appends new backend entries', async () => {
  const {
    mergeFileTabOrder,
    chooseFileTabCloseSuccessor,
    fileTabEdgeScrollDelta,
  } = await importFileTabs();
  assert.deepEqual(
    mergeFileTabOrder(['/a', '/b', '/c'], ['/c', '/missing', '/a']),
    ['/c', '/a', '/b'],
  );
  assert.equal(chooseFileTabCloseSuccessor(['/a', '/b', '/c'], '/b'), '/c');
  assert.equal(chooseFileTabCloseSuccessor(['/a', '/b'], '/b'), '/a');
  assert.equal(chooseFileTabCloseSuccessor(['/a'], '/a'), null);

  const viewport = new FakeElement();
  viewport.clientWidth = 300;
  viewport.scrollWidth = 900;
  viewport.rect = {
    bottom: 36,
    height: 36,
    left: 0,
    right: 300,
    top: 0,
    width: 300,
    x: 0,
    y: 0,
  };
  assert.equal(fileTabEdgeScrollDelta(viewport, 8) < 0, true);
  assert.equal(fileTabEdgeScrollDelta(viewport, 150), 0);
  assert.equal(fileTabEdgeScrollDelta(viewport, 292) > 0, true);
  viewport.scrollWidth = 300;
  assert.equal(fileTabEdgeScrollDelta(viewport, 8), 0);
});

test('file tabs render bounded decorations and active close opens its successor', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController, fileTabOrderStorageKey } = await importFileTabs();
    const viewport = new FakeElement();
    const track = new FakeElement();
    const opened = [];
    const closed = [];
    let resets = 0;
    const controller = createFileTabsController({
      viewport,
      track,
      formatFileNameDisplay: (value) => value,
      openFile: async (filePath) => opened.push(filePath),
      closeRecentFile: async (filePath) => closed.push(filePath),
      resetToNewFile: () => { resets += 1; },
    });

    controller.broadcastOpenState({
      projectPath: '/workspace',
      clientForeground: { path: '/workspace/a.rs' },
      recents: [
        { path: '/workspace/a.rs', label: 'a.rs', exists: true },
        { path: '/workspace/b.go', label: 'b.go', exists: true },
      ],
    });
    controller.refreshDecorations({
      projectPath: '/workspace',
      items: [{
        path: '/workspace/a.rs',
        gitStatus: 'modified',
        hasDraft: true,
        diagnostics: { errors: 1, warnings: 0 },
      }],
    });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(track.children.length, 2);
    assert.equal(track.children[0].attributes.get('aria-selected'), 'true');
    assert.equal(track.children[0].classList.values.has('fe-git-modified'), true);
    assert.equal(track.children[0].classList.values.has('fe-draft'), true);
    assert.match(track.children[0].children[0].innerHTML, /data-file="a\.rs"/);
    assert.deepEqual(
      JSON.parse(dom.values.get(fileTabOrderStorageKey('/workspace'))),
      ['/workspace/a.rs', '/workspace/b.go'],
    );

    track.children[0].children[3].click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(opened, ['/workspace/b.go']);
    assert.deepEqual(closed, ['/workspace/a.rs']);
    assert.equal(resets, 0);
  } finally {
    dom.restore();
  }
});

test('Electron secondary tab uses the native menu and moves the clicked document to main', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    let request;
    window.te2Electron = {openSidebarMenu: async payload => { request = payload; return {selectedId: 'move'}; }};
    const track = new FakeElement(), actions = [];
    const tabs = createFileTabsController({viewport: new FakeElement(), track, otherWindow: 'Main',
      formatFileNameDisplay: name => name, openFile: async () => {}, closeRecentFile: async () => {},
      resetToNewFile() {}, openInOtherWindow: async (...args) => actions.push(args)});
    tabs.broadcastOpenState({projectPath: '/workspace', projectGeneration: 2, revision: 3,
      recents: [{path:'/workspace/a', exists:true}, {path:'/workspace/b', exists:true}]});
    const event = new Event('contextmenu', {cancelable:true});
    Object.assign(event, {clientX:120, clientY:30});
    track.children[1].dispatchEvent(event);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(request.items.map(item => item.label), ['Open in Main Window', 'Move to Main Window']);
    assert.deepEqual(actions, [['/workspace/b', true, '/workspace', 2, 3]]);
    assert.equal(document.body.children.length, 0);
  } finally { dom.restore(); }
});

test('touching even the selected tab activates its pane without requesting text focus', async () => {
  const dom = installDom();
  try {
    const {createFileTabsController} = await importFileTabs();
    for (const otherWindow of ['Main', 'Second']) {
      const track = new FakeElement(), calls = [];
      const tabs = createFileTabsController({viewport:new FakeElement(), track, otherWindow,
        formatFileNameDisplay:name => name, resetToNewFile() {}, closeRecentFile:async () => {},
        openFile:async (...args) => calls.push(args)});
      tabs.broadcastOpenState({projectPath:'/p', recents:[{path:'/p/a',exists:true}],clientForeground:{path:'/p/a'}});
      track.children[0].dispatchEvent(Object.assign(new Event('click'), {pointerType:'touch'}));
      assert.deepEqual(calls,[['/p/a',{keyboard:false}]]);
    }
  } finally { dom.restore(); }
});

test('Show in Explorer targets an inactive tab without opening it and separates menu groups', async () => {
  const dom = installDom();
  try {
    const {createFileTabsController} = await importFileTabs();
    const track = new FakeElement(), calls = [];
    window.te2Electron = {openSidebarMenu: async ({items}) => {
      assert.deepEqual(items.map(i => i.id ?? i.type), ['open','move','separator','sidebar','separator','explorer']);
      return {selectedId:'explorer'};
    }};
    const tabs = createFileTabsController({viewport:new FakeElement(), track,
      formatFileNameDisplay:name => name, resetToNewFile() {}, closeRecentFile:async () => {},
      openFile:async () => assert.fail('must not activate tab'), preview:async () => {}, openInOtherWindow:async () => {},
      showInExplorer:async (...args) => calls.push(args)});
    tabs.broadcastOpenState({projectPath:'/p', projectGeneration:3, revision:1,
      recents:[{path:'/p/a.md', exists:true},{path:'/p/b.md', exists:true}], clientForeground:{path:'/p/a.md'}});
    track.children[1].dispatchEvent(new Event('contextmenu',{cancelable:true}));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls,[['/p/b.md','/p',3]]);
  } finally { dom.restore(); }
});

test('Markdown preview activates the clicked tab before requesting its supported destination', async () => {
  const dom = installDom();
  try {
    const {createFileTabsController} = await importFileTabs();
    const track = new FakeElement(), actions = [];
    window.te2Electron = {secondaryPanelAction() {}, openSidebarMenu: async ({items}) => {
      assert.deepEqual(items.map(item => item.id), ['sidebar', 'secondary']);
      return {selectedId:'secondary'};
    }};
    const tabs = createFileTabsController({viewport:new FakeElement(), track,
      formatFileNameDisplay:name => name, resetToNewFile() {}, closeRecentFile:async () => {},
      openFile:async path => actions.push(['activate',path]), preview:async (...args) => actions.push(args)});
    tabs.broadcastOpenState({projectPath:'/project', projectGeneration:3, revision:1,
      recents:[{path:'/project/a.md', exists:true}]});
    track.children[0].dispatchEvent(new Event('contextmenu',{cancelable:true}));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(actions,[['activate','/project/a.md'],['/project/a.md','secondary','/project',3]]);
  } finally { dom.restore(); }
});

test('file tab context menu opens the selected tab in the second editor', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    const viewport = new FakeElement();
    viewport.rect = { left: 0, right: 700, top: 0, bottom: 36, width: 700, height: 36 };
    const track = new FakeElement();
    const openedSecond = [];
    const controller = createFileTabsController({
      viewport,
      track,
      formatFileNameDisplay: (value) => value,
      openFile: async () => {},
      openInOtherWindow: async (filePath) => openedSecond.push(filePath),
      closeRecentFile: async () => {},
      resetToNewFile: () => {},
    });
    controller.broadcastOpenState({
      projectPath: '/workspace',
      clientForeground: { path: '/workspace/a.rs' },
      recents: [
        { path: '/workspace/a.rs', label: 'a.rs', exists: true },
        { path: '/workspace/b.go', label: 'b.go', exists: true },
      ],
    });

    const contextMenu = new Event('contextmenu', { cancelable: true });
    Object.defineProperties(contextMenu, {
      clientX: { value: 640 },
      clientY: { value: 24 },
    });
    track.children[1].dispatchEvent(contextMenu);

    assert.equal(contextMenu.defaultPrevented, true);
    assert.equal(globalThis.document.body.children.length, 1);
    const menu = globalThis.document.body.children[0];
    assert.equal(menu.children[0].textContent, 'Open in Second Window');
    assert.equal(menu.children[1].textContent, 'Move to Second Window');
    menu.children[0].click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(openedSecond, ['/workspace/b.go']);
  } finally {
    dom.restore();
  }
});

test('file tabs preserve nested authoritative open state during host resync', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    const viewport = new FakeElement();
    const track = new FakeElement();
    const controller = createFileTabsController({
      viewport,
      track,
      formatFileNameDisplay: (value) => value,
      openFile: async () => {},
      closeRecentFile: async () => {},
      resetToNewFile: () => {},
    });
    const recents = [
      { path: '/workspace/a.rs', label: 'a.rs', exists: true },
      { path: '/workspace/b.go', label: 'b.go', exists: true },
    ];

    controller.broadcastOpenState({
      activeProject: '/workspace',
      currentPath: '/workspace/a.rs',
      clientForeground: { path: '/workspace/b.go' },
      recents,
      openState: {
        projectPath: '/workspace',
        recents,
      },
    });

    assert.equal(track.children[0].attributes.get('aria-selected'), 'false');
    assert.equal(track.children[1].attributes.get('aria-selected'), 'true');

    controller.broadcastOpenState({
      activeProject: '/workspace',
      currentPath: '/workspace/a.rs',
      clientForeground: { path: null },
      recents,
      openState: {
        projectPath: '/workspace',
        recents,
      },
    });

    assert.equal(track.children[0].attributes.get('aria-selected'), 'false');
    assert.equal(track.children[1].attributes.get('aria-selected'), 'false');
  } finally {
    dom.restore();
  }
});

test('file tabs project the active draft after decoration hydration and tab switches', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    const viewport = new FakeElement();
    const track = new FakeElement();
    const activeDrafts = [];
    const controller = createFileTabsController({
      viewport,
      track,
      formatFileNameDisplay: (value) => value,
      openFile: async () => {},
      closeRecentFile: async () => {},
      resetToNewFile: () => {},
      onActiveDraftChanged: (filePath, hasDraft) => {
        activeDrafts.push([filePath, hasDraft]);
      },
    });
    const recents = [
      { path: '/workspace/draft.py', label: 'draft.py', exists: true },
      { path: '/workspace/clean.py', label: 'clean.py', exists: true },
    ];

    controller.broadcastOpenState({
      projectPath: '/workspace',
      clientForeground: { path: '/workspace/draft.py' },
      recents,
    });
    assert.deepEqual(activeDrafts, [], 'missing decorations are not assumed clean');

    controller.refreshDecorations({
      projectPath: '/workspace',
      items: [
        { path: '/workspace/draft.py', hasDraft: true },
        { path: '/workspace/clean.py', hasDraft: false },
      ],
    });
    controller.broadcastOpenState({
      projectPath: '/workspace',
      clientForeground: { path: '/workspace/clean.py' },
      recents,
    });

    assert.deepEqual(activeDrafts, [
      ['/workspace/draft.py', true],
      ['/workspace/clean.py', false],
    ]);
  } finally {
    dom.restore();
  }
});

test('wheel input scrolls the file tab viewport horizontally', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    const viewport = new FakeElement();
    const controller = createFileTabsController({
      viewport,
      track: new FakeElement(),
      formatFileNameDisplay: (value) => value,
      openFile: async () => {},
      closeRecentFile: async () => {},
      resetToNewFile: () => {},
    });
    controller.installWindowHooks();
    const wheel = new Event('wheel', { cancelable: true });
    Object.defineProperties(wheel, {
      deltaX: { value: 0 },
      deltaY: { value: 48 },
    });
    viewport.dispatchEvent(wheel);
    assert.equal(viewport.scrollLeft, 48);
    assert.equal(wheel.defaultPrevented, true);
  } finally {
    dom.restore();
  }
});

test('open-state changes reveal an active tab outside the horizontal viewport', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    const viewport = new FakeElement();
    const track = new FakeElement();
    viewport.clientWidth = 100;
    viewport.scrollWidth = 300;
    viewport.rect = {
      bottom: 36,
      height: 36,
      left: 0,
      right: 100,
      top: 0,
      width: 100,
      x: 0,
      y: 0,
    };
    const controller = createFileTabsController({
      viewport,
      track,
      formatFileNameDisplay: (value) => value,
      openFile: async () => {},
      closeRecentFile: async () => {},
      resetToNewFile: () => {},
    });
    controller.broadcastOpenState({
      projectPath: '/workspace',
      clientForeground: { path: '/workspace/b.go' },
      recents: [
        { path: '/workspace/a.rs', label: 'a.rs', exists: true },
        { path: '/workspace/b.go', label: 'b.go', exists: true },
      ],
    });
    track.children[0].rect = {
      bottom: 36,
      height: 36,
      left: 0,
      right: 90,
      top: 0,
      width: 90,
      x: 0,
      y: 0,
    };
    track.children[1].rect = {
      bottom: 36,
      height: 36,
      left: 100,
      right: 190,
      top: 0,
      width: 90,
      x: 100,
      y: 0,
    };
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(viewport.scrollLeft, 90);
  } finally {
    dom.restore();
  }
});

test('touch long press locks scrolling only while reorder is active', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    const viewport = new FakeElement();
    const track = new FakeElement();
    const controller = createFileTabsController({
      viewport,
      track,
      formatFileNameDisplay: (value) => value,
      openFile: async () => {},
      closeRecentFile: async () => {},
      resetToNewFile: () => {},
    });
    controller.broadcastOpenState({
      projectPath: '/workspace',
      openFile: '/workspace/a.rs',
      recents: [
        { path: '/workspace/a.rs', label: 'a.rs', exists: true },
      ],
    });
    controller.installWindowHooks();

    const tab = track.children[0];
    const pointerDown = new Event('pointerdown');
    Object.defineProperties(pointerDown, {
      target: { configurable: true, get: () => tab },
      pointerId: { value: 17 },
      pointerType: { value: 'touch' },
      clientX: { value: 50 },
      clientY: { value: 12 },
    });
    track.dispatchEvent(pointerDown);
    await new Promise((resolve) => setTimeout(resolve, 440));

    assert.equal(tab.classList.values.has('is-reordering'), true);
    assert.equal(viewport.classList.values.has('is-reordering'), true);
    const lockedMove = new Event('touchmove', { cancelable: true });
    globalThis.document.dispatchEvent(lockedMove);
    assert.equal(lockedMove.defaultPrevented, true);

    const pointerUp = new Event('pointerup');
    Object.defineProperties(pointerUp, {
      pointerId: { value: 17 },
      pointerType: { value: 'touch' },
      clientX: { value: 50 },
      clientY: { value: 12 },
    });
    globalThis.document.dispatchEvent(pointerUp);
    assert.equal(tab.classList.values.has('is-reordering'), false);
    assert.equal(viewport.classList.values.has('is-reordering'), false);
    const unlockedMove = new Event('touchmove', { cancelable: true });
    globalThis.document.dispatchEvent(unlockedMove);
    assert.equal(unlockedMove.defaultPrevented, false);
  } finally {
    dom.restore();
  }
});

test('stationary desktop pointer gesture opens a file tab instead of starting reorder', async () => {
  const dom = installDom();
  try {
    const { createFileTabsController } = await importFileTabs();
    const viewport = new FakeElement();
    const track = new FakeElement();
    const opened = [];
    const controller = createFileTabsController({
      viewport,
      track,
      formatFileNameDisplay: (value) => value,
      openFile: async (filePath) => opened.push(filePath),
      closeRecentFile: async () => {},
      resetToNewFile: () => {},
    });
    controller.broadcastOpenState({
      projectPath: '/workspace',
      openFile: '/workspace/a.rs',
      recents: [
        { path: '/workspace/a.rs', label: 'a.rs', exists: true },
        { path: '/workspace/b.go', label: 'b.go', exists: true },
      ],
    });
    controller.installWindowHooks();

    const tab = track.children[1];
    const pointerDown = new Event('pointerdown');
    Object.defineProperties(pointerDown, {
      target: { configurable: true, get: () => tab },
      pointerId: { value: 7 },
      pointerType: { value: 'mouse' },
      clientX: { value: 50 },
      clientY: { value: 12 },
    });
    track.dispatchEvent(pointerDown);

    const pointerUp = new Event('pointerup');
    Object.defineProperties(pointerUp, {
      pointerId: { value: 7 },
      pointerType: { value: 'mouse' },
      clientX: { value: 50 },
      clientY: { value: 12 },
    });
    globalThis.document.dispatchEvent(pointerUp);
    tab.click();
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(opened, ['/workspace/b.go']);

    const draggedTab = track.children[0];
    const dragDown = new Event('pointerdown');
    Object.defineProperties(dragDown, {
      target: { configurable: true, get: () => draggedTab },
      pointerId: { value: 8 },
      pointerType: { value: 'mouse' },
      clientX: { value: 20 },
      clientY: { value: 12 },
    });
    track.dispatchEvent(dragDown);

    const dragMove = new Event('pointermove', { cancelable: true });
    Object.defineProperties(dragMove, {
      pointerId: { value: 8 },
      pointerType: { value: 'mouse' },
      clientX: { value: 30 },
      clientY: { value: 12 },
    });
    globalThis.document.dispatchEvent(dragMove);

    const dragUp = new Event('pointerup');
    Object.defineProperties(dragUp, {
      pointerId: { value: 8 },
      pointerType: { value: 'mouse' },
      clientX: { value: 30 },
      clientY: { value: 12 },
    });
    globalThis.document.dispatchEvent(dragUp);
    draggedTab.click();
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(opened, ['/workspace/b.go']);
  } finally {
    dom.restore();
  }
});
