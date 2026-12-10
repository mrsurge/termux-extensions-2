// @ts-check
import { isMobileUserAgent } from '../../../src/mobile-input/mobile-user-agent.ts';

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
  window.addEventListener('resize', () => update());
  window.addEventListener('orientationchange', () => setTimeout(() => update(), 100));
}
