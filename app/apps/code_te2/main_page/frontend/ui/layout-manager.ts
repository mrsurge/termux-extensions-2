// @ts-check
import { isMobileUserAgent } from '../../../src/mobile-input/mobile-user-agent.ts';

/** Keep live hidden documents measurable without resizing them on every drag. */
export function retainHiddenRailSizes(root: HTMLElement): void {
  const explorer = root.querySelector<HTMLElement>('#fe-drawer');
  const sidebar = root.querySelector<HTMLElement>('#agent-drawer');
  const stack = sidebar?.querySelector<HTMLElement>('#sidebar-iframe-stack');
  if (!explorer || !sidebar || !stack) return;
  const sizes = new Map<HTMLElement, ResizeObserverSize | undefined>();
  function sync(node: HTMLElement): void {
    const hidden = node === explorer
      ? root.classList.contains('explorer-collapsed') || root.dataset.resizeClose === 'explorer'
      : !sidebar?.classList.contains('open') || root.dataset.resizeClose === 'agent' ||
        !node.classList.contains('is-active');
    const size = sizes.get(node);
    if (hidden && size && root.classList.contains('layout-desktop')) {
      node.style.setProperty('--rail-held-width', size.inlineSize + 'px');
      node.style.setProperty('--rail-held-height', size.blockSize + 'px');
    } else if (node.style.getPropertyValue('--rail-held-width')) {
      node.style.removeProperty('--rail-held-width');
      node.style.removeProperty('--rail-held-height');
    }
  }
  const resize = new window.ResizeObserver(entries => {
    for (const {target, borderBoxSize} of entries) {
      const size = borderBoxSize[0];
      if (!(target instanceof HTMLElement) || !sizes.has(target) || !size ||
          !size.inlineSize || !size.blockSize || !root.classList.contains('layout-desktop') ||
          target.style.getPropertyValue('--rail-held-width')) continue;
      sizes.set(target, size);
      sync(target);
    }
  });
  const reconcile = () => {
    for (const node of sizes.keys()) {
      if (node !== explorer && !stack.contains(node)) {
        resize.unobserve(node);
        sizes.delete(node);
      }
    }
    stack.querySelectorAll<HTMLIFrameElement>('iframe.sidebar-iframe').forEach(node => {
      if (sizes.has(node)) return;
      sizes.set(node, undefined);
      resize.observe(node, {box: 'border-box'});
    });
    for (const node of sizes.keys()) sync(node);
  };
  const changes = new window.MutationObserver(reconcile);
  sizes.set(explorer, undefined);
  resize.observe(explorer, {box: 'border-box'});
  changes.observe(root, {attributeFilter: ['class', 'data-resize-close']});
  changes.observe(sidebar, {attributeFilter: ['class']});
  changes.observe(stack, {childList: true, subtree: true, attributeFilter: ['class']});
  reconcile();
}

export function initResponsiveLayout() {
  const initialRoot = document.querySelector('.fe-root');
  if (!(initialRoot instanceof HTMLElement) || initialRoot.dataset.te2ResponsiveBound === '1') return;
  // Shared DOM marker also deduplicates the separately bundled preparer/host.
  initialRoot.dataset.te2ResponsiveBound = '1';
  initialRoot.classList.toggle('desktop-user-agent', !isMobileUserAgent(window.navigator));
  let desktop: boolean | undefined;
  let releaseSidebar: number | undefined;
  const update = () => {
    const isDesktop = window.matchMedia('(min-width: 768px) and (orientation: landscape)').matches;
    if (desktop === isDesktop) return;
    if (desktop !== undefined) {
      // Keep the new transform and the saved drawer state from animating during
      // the layout swap. Layout presentation restores that state in a mutation observer.
      initialRoot.classList.add('sidebar-breakpoint-change');
      if (releaseSidebar !== undefined) window.cancelAnimationFrame(releaseSidebar);
      releaseSidebar = window.requestAnimationFrame(() => {
        releaseSidebar = window.requestAnimationFrame(() => {
          initialRoot.classList.remove('sidebar-breakpoint-change');
          releaseSidebar = undefined;
        });
      });
    }
    desktop = isDesktop;
    initialRoot.classList.toggle('layout-desktop', isDesktop);
    initialRoot.classList.toggle('layout-mobile', !isDesktop);
  };

  update();
  retainHiddenRailSizes(initialRoot);
  window.addEventListener('resize', () => update());
  window.addEventListener('orientationchange', () => setTimeout(() => update(), 100));
}
