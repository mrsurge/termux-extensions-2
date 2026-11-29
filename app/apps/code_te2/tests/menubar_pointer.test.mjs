import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

test('detached HTML dropdown tracks the mouse and ignores superseded snapshots', async () => {
  const w = new Window();
  try {
    const bundle = await build({entryPoints:['main_page/frontend/ui/detached-menubar.ts'],bundle:true,format:'iife',globalName:'Mirror',write:false});
    const api = w.eval(bundle.outputFiles[0].text + ';Mirror');
    const nav = w.document.createElement('nav'); w.document.body.append(nav);
    let receive, token, action;
    const dispose = api.installDetachedDropdowns(nav, {
      onDetachedMenuItems(fn) {receive = fn; return () => {};},
      async requestDetachedMenu(_, t) {token = t;}, async selectDetachedMenu() {assert.fail();}
    }, id => {action = id;}, assert.fail);
    const buttons = Array.from(nav.querySelectorAll('button'));
    assert.deepEqual(buttons.map(button => button.textContent), ['File', 'Edit', 'Editor', 'View']);
    const [file, edit] = buttons;
    file.dispatchEvent(new w.PointerEvent('click',{detail:1,pointerType:'mouse',bubbles:true}));
    const old = token;
    edit.dispatchEvent(new w.PointerEvent('pointerenter',{pointerType:'mouse'}));
    assert.notEqual(old, token);
    receive(old,[{type:'label',label:'obsolete'}]);
    receive(token,[{type:'item',id:'editor:mi-copy',label:'Copy',enabled:true,shortcut:'Ctrl+C'}]);
    const panel = nav.querySelector('.fe-dropdown.show');
    assert.equal(panel.id,'detached-edit-dd');
    assert.equal(panel.querySelector('.fe-kbd').textContent,'Ctrl+C');
    panel.querySelector('.fe-dd-item').click();
    assert.equal(action,'mi-copy');
    assert.equal(nav.querySelector('.show'),null);
    dispose();
  } finally {await w.happyDOM.abort(); w.close();}
});

test('detached menus mirror live items, dispatch host actions, and designate secondary editor commands', async () => {
  const window = new Window();
  try {
    window.document.body.innerHTML = await readFile(new URL('../template.html', import.meta.url), 'utf8');
    const bundle = await build({entryPoints:['main_page/frontend/ui/detached-menubar.ts'],bundle:true,format:'iife',globalName:'Mirror',write:false});
    const owner = window.eval(bundle.outputFiles[0].text + ';Mirror');
    let open, select, snapshot, clicked = 0;
    const ran = new Promise(resolve => window.document.querySelector('#mi-run-profiles').addEventListener('click', () => { clicked++; resolve(); }));
    window.te2Electron = {
      onDetachedMenu: callback => {open = callback; return () => {};},
      onDetachedMenuAction: callback => {select = callback; return () => {};},
      showDetachedMenu: async (token, items) => {
        snapshot = items;
        const id = items.find(item => item.label === 'Run Profiles...').id;
        select('stale', id);
        assert.equal(clicked, 0);
        select(token, id);
      },
    };
    owner.installDetachedMenuOwner(assert.fail);
    open('file', 'current');
    await ran;
    assert.equal(clicked, 1);
    assert.ok(snapshot.some(item => item.id === 'editor:mi-save' && item.shortcut === 'Ctrl/Cmd+S'));
    assert.ok(snapshot.some(item => item.type === 'separator'));
  } finally { await window.happyDOM.abort(); }
});

test('only mouse activation tracks another title, until dismissal', async () => {
  const window = new Window();
  try {
    const doc = window.document;
    doc.body.innerHTML = await readFile(new URL('../template.html', import.meta.url), 'utf8');
    const bundle = await build({
      stdin: { contents: `export {createMenuCoreController} from './main_page/frontend/ui/menu-core.ts';
        export {initBranchMenu} from './main_page/frontend/host-git-branch-menu.ts';`,
        resolveDir: process.cwd() },
      bundle: true, format: 'iife', globalName: 'Menus', write: false,
    });
    const api = window.eval(bundle.outputFiles[0].text + ';Menus');
    const btn = name => doc.querySelector('#menu-' + name + '-btn');
    const panel = name => doc.querySelector('#menu-' + name + '-dd');
    let finishBranches;
    const branch = api.initBranchMenu({ requestUiIpc: () => new Promise(r => { finishBranches = r; }) });
    const deps = {
      getBranchMenuHandle: () => branch, getAgentShortcutLoadBtn: () => null,
      getAgentShortcutLoadDD: () => null, runActiveBtn: doc.querySelector('#run-active-file-btn'),
      stopRunProfilesBtn: doc.querySelector('#stop-run-profiles-btn'),
    };
    for (const name of ['file', 'edit', 'editor', 'view']) {
      const key = 'menu' + name[0].toUpperCase() + name.slice(1);
      deps[key + 'Btn'] = btn(name);
      deps[key + 'DD'] = panel(name);
    }
    api.createMenuCoreController(deps).installPrimaryMenuButtons();
    const send = (name, type, pointerType) => btn(name).dispatchEvent(
      new window.PointerEvent(type, { pointerType, detail: 1, bubbles: type === 'click' }));
    const open = () => ['file', 'edit', 'editor', 'view', 'branch'].filter(n => panel(n).classList.contains('show'));
    send('edit', 'pointerenter', 'mouse');
    assert.deepEqual(open(), []);
    send('file', 'click', 'touch');
    send('view', 'pointerenter', 'mouse');
    assert.deepEqual(open(), ['file']);
    send('file', 'click', 'touch');
    send('edit', 'click', 'mouse');
    send('file', 'pointerenter', 'touch');
    assert.deepEqual(open(), ['edit']);
    send('branch', 'pointerenter', 'mouse');
    assert.deepEqual(open(), ['branch']);
    send('editor', 'pointerenter', 'mouse');
    finishBranches({ current: 'main', branches: ['main'] });
    await Promise.resolve();
    assert.deepEqual(open(), ['editor']);
    doc.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape'}));
    send('file', 'pointerenter', 'mouse');
    assert.deepEqual(open(), []);
    btn('file').click();
    send('edit', 'pointerenter', 'mouse');
    assert.deepEqual(open(), ['file']);
    doc.body.click();
    send('view', 'pointerenter', 'mouse');
    assert.deepEqual(open(), []);
  } finally {
    await window.happyDOM.abort();
    window.close();
  }
});
