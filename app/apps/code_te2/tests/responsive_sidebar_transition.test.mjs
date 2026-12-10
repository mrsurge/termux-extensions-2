import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { initResponsiveLayout } from '../main_page/frontend/ui/layout-manager.ts';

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
