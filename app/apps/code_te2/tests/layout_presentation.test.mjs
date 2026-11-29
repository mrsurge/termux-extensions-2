import test from 'node:test';
import assert from 'node:assert/strict';
import { installLayoutPresentation } from '../main_page/frontend/layout-presentation.ts';

test('reload restores this client and breakpoint without opening an automatic shell', () => {
  const data = new Map();
  globalThis.localStorage = {getItem: k => data.get(k), setItem: (k,v) => data.set(k,v)};
  globalThis.MutationObserver = class { observe() {} };
  function boot(clientId, portrait = false, project = '/project') {
    globalThis.window = new EventTarget();
    globalThis.document = new EventTarget();
    function element() {
      const classes = new Set();
      return { classList: { contains: x => classes.has(x), toggle: (x,on) => on ? classes.add(x) : classes.delete(x) } };
    }
    const root = element(), sidebar = element(), panel = element(), tabs = new EventTarget();
    let tab = 'terminal', shell = null;
    const resumed = [];
    root.classList.toggle('layout-mobile', portrait);
    root.querySelector = name => name === '#terminal-drawer' ? panel : null;
    panel.querySelector = () => tabs;
    tabs.querySelector = () => ({dataset:{tab}});
    installLayoutPresentation({clientId, root, sidebar, selectTab: name => {tab=name; return true;},
      setSidebar: v => sidebar.classList.toggle('open',v), setPanel: v => panel.classList.toggle('open',v),
      maximize: v => panel.classList.toggle('fullscreen',v), collapseSecondary: v => root.classList.toggle('te2-secondary-editor-collapsed',v),
      project: () => project, shell: () => shell, reconnect: id => resumed.push(id)});
    return {root, sidebar, panel, resumed, setShell: id => {shell=id;}};
  }
  let a = boot('a');
  a.root.classList.toggle('explorer-collapsed', true);
  a.root.classList.toggle('te2-secondary-editor-collapsed', true);
  a.sidebar.classList.toggle('open', true);
  a.panel.classList.toggle('open', true);
  a.panel.classList.toggle('fullscreen', true);
  a.setShell('shell-1');
  window.dispatchEvent(new Event('pagehide'));
  a = boot('a');
  for (const cls of ['explorer-collapsed','te2-secondary-editor-collapsed']) assert.ok(a.root.classList.contains(cls));
  assert.ok(a.sidebar.classList.contains('open'));
  assert.ok(a.panel.classList.contains('fullscreen'));
  assert.deepEqual(a.resumed, ['shell-1']);
  assert.deepEqual(boot('a', false, '/other').resumed, []);
  assert.equal(boot('b').panel.classList.contains('open'), false);
  assert.equal(boot('a', true).panel.classList.contains('open'), false);
});
