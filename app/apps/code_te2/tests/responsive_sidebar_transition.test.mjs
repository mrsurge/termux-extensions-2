import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { initResponsiveLayout, retainHiddenRailSizes } from '../main_page/frontend/ui/layout-manager.ts';

test('desktop retains hidden iframe and Explorer sizes until reveal or mobile', async () => {
  const browser = new Window();
  const { document } = browser;
  document.body.innerHTML = '<main class="layout-desktop"><aside id="fe-drawer"></aside><aside id="agent-drawer" class="open"><div id="sidebar-iframe-stack"><iframe class="sidebar-iframe is-active"></iframe></div></aside></main>';
  const root = document.querySelector('main');
  const drawer = root.querySelector('#agent-drawer');
  const explorer = root.querySelector('#fe-drawer');
  const frame = root.querySelector('iframe');
  const original = [globalThis.window, globalThis.HTMLElement];
  globalThis.window = browser;
  globalThis.HTMLElement = browser.HTMLElement;
  let measure;
  browser.ResizeObserver = class {
    constructor(fn) { measure = fn; }
    observe() {}
    unobserve() {}
  };
  const tick = () => new Promise(resolve => setTimeout(resolve, 10));
  const held = node => node.style.getPropertyValue('--rail-held-height');
  try {
    retainHiddenRailSizes(root);
    measure([frame, explorer].map(target => ({target, borderBoxSize: [{inlineSize: 400, blockSize: 650}]})));
    assert.equal(held(frame), '');
    frame.classList.remove('is-active');
    root.classList.add('explorer-collapsed');
    await tick();
    assert.equal(held(frame), '650px');
    assert.equal(held(explorer), '650px');
    drawer.classList.remove('open');
    frame.classList.add('is-active');
    root.classList.remove('explorer-collapsed');
    await tick();
    assert.equal(held(frame), '650px');
    assert.equal(held(explorer), '');
    drawer.classList.add('open');
    await tick();
    assert.equal(held(frame), '');
    drawer.classList.remove('open');
    await tick();
    assert.equal(held(frame), '650px');
    root.className = 'layout-mobile';
    await tick();
    assert.equal(held(frame), '');
  } finally {
    [globalThis.window, globalThis.HTMLElement] = original;
    await browser.close();
  }
});

test('sidebar transition is suppressed only while the breakpoint settles', async () => {
  const browser = new Window();
  const { document } = browser;
  document.body.innerHTML = '<main class="fe-root"><aside class="agent-drawer"></aside></main>';
  const root = document.querySelector('.fe-root');
  const sidebar = root.querySelector('.agent-drawer');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalHTMLElement = globalThis.HTMLElement;
  globalThis.window = browser;
  globalThis.document = document;
  globalThis.HTMLElement = browser.HTMLElement;
  let desktop = true;
  let frameId = 0;
  const frames = new Map();
  browser.matchMedia = () => ({ matches: desktop });
  browser.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  browser.cancelAnimationFrame = id => frames.delete(id);
  const resize = () => browser.dispatchEvent(new browser.Event('resize'));
  const paint = () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback();
  };
  const guarded = () => root.classList.contains('sidebar-breakpoint-change');
  try {
    initResponsiveLayout();
    assert.equal(guarded(), false);
    for (const isOpen of [false, true]) {
      sidebar.classList.toggle('open', isOpen);
      desktop = false;
      resize();
      assert.ok(root.classList.contains('layout-mobile'));
      assert.ok(guarded());
      assert.equal(sidebar.classList.contains('open'), isOpen);
      paint();
      assert.ok(guarded());
      paint();
      assert.equal(guarded(), false);
      resize();
      assert.equal(guarded(), false);
      desktop = true;
      resize();
      assert.ok(root.classList.contains('layout-desktop'));
      assert.ok(guarded());
      paint();
      paint();
    }
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    globalThis.HTMLElement = originalHTMLElement;
    await browser.close();
  }
});
