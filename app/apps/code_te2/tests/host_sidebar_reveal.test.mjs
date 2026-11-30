import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const bundled = await build({
  entryPoints: [new URL('../main_page/frontend/host-sidebar-runtime.ts', import.meta.url).pathname],
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { createHostSidebarRuntime } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

test('preview toolbar reveal opens the local sidebar without toggling it closed on repeat', () => {
  const dom = new Window();
  Object.assign(globalThis, { window: dom, document: dom.document, HTMLElement: dom.HTMLElement });
  document.body.innerHTML = '<div class="fe-root layout-mobile drawer-open"><span id="fe-extension-editor-actions"></span><aside></aside></div>';
  const drawer = document.querySelector('aside');
  createHostSidebarRuntime({drawerEl:drawer,toggleButtonEl:null,closeButtonEl:null}).install();
  for (let i=0;i<2;i++) document.querySelector('span').dispatchEvent(new dom.Event('code-te2:preview-toolbar-reveal'));
  assert.ok(drawer.classList.contains('open'));
  assert.equal(document.querySelector('.fe-root').classList.contains('drawer-open'),false);
  dom.happyDOM.abort();
});

for (const mobile of [true, false]) {
  test(`sidebar document open feedback mobile=${mobile}`, () => {
    const dom = new Window();
    Object.assign(globalThis, { window: dom, document: dom.document, HTMLElement: dom.HTMLElement });
    document.body.innerHTML = `<div class="fe-root ${mobile ? 'layout-mobile' : ''}"></div><div id="sidebar" class="open"></div>`;
    const drawer = document.getElementById('sidebar');
    const messages = [];
    createHostSidebarRuntime({ drawerEl: drawer, toggleButtonEl: null, closeButtonEl: null,
      toast: (message) => messages.push(message),
    }).install();
    window.dispatchEvent(new dom.CustomEvent('code-te2:sidebar-event', {
      detail: { type: 'sidebar.drawer.close', payload: { mobileOnly: true, message: 'Opening in code editor' } },
    }));
    assert.equal(drawer.classList.contains('open'), !mobile);
    assert.deepEqual(messages, mobile ? ['Opening in code editor'] : []);
    dom.happyDOM.abort();
  });
}

for (const mobile of [true, false]) {
  for (const reveal of [true, false]) {
    test(`explicit sidebar reveal=${reveal}, mobile=${mobile}`, () => {
      const dom = new Window();
      Object.assign(globalThis, { window: dom, document: dom.document, HTMLElement: dom.HTMLElement });
      document.body.innerHTML = `<div class="fe-root drawer-open ${mobile ? 'layout-mobile' : ''}"></div><div id="sidebar"></div>`;
      const root = document.querySelector('.fe-root');
      const drawer = document.getElementById('sidebar');
      const published = [];
      createHostSidebarRuntime({ drawerEl: drawer, toggleButtonEl: null, closeButtonEl: null,
        emitSidebarRpcNotification: (method, payload) => published.push({ method, payload }),
      }).install();
      const activate = () => window.dispatchEvent(new dom.CustomEvent('code-te2:sidebar-event', {
        detail: { type: 'sidebar.window.activated', payload: { revealSidebar: reveal } },
      }));
      activate();
      assert.equal(drawer.classList.contains('open'), reveal);
      assert.equal(root.classList.contains('drawer-open'), !(mobile && reveal));
      if (reveal) {
        activate();
        assert.equal(drawer.classList.contains('open'), true, 'reveal is not a toggle');
        assert.equal(drawer.getAttribute('aria-hidden'), 'false');
        assert.equal(published[0].payload.open, true);
      } else {
        assert.equal(published.length, 0, 'restore activation does not alter layout');
      }
      dom.happyDOM.abort();
    });
  }
}
