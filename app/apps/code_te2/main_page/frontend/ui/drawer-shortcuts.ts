
import { recordValue } from '../../../src/rpc/value-types.ts';

interface Dependencies {  bindMenuToggle: (el: HTMLElement, handler: () => void) => void,
  requireEl: (selector: string) => HTMLElement,
  consoleDrawer: { show: () => void, hide: () => void },
  mobileSecondEditor?: { show: () => void, hide: () => void },
  extensionActivityPanel: { show: () => void, hide: () => void },
  codeInspectorPanel: { show: () => void, hide: () => void },
  toggleTerminal: () => void,
  openDrawer: () => void,
  closeDrawer: () => void,
  isDrawerOpen: () => boolean,
  activateTerminal: () => Promise<void>,
  setFontScale: (preset: 'small'|'medium'|'large') => void,
  triggerEditorSearchPanel: (reason?: string, opts?: { replace?: boolean }) => Promise<unknown>,
  hostToast: (msg: string) => void,
  jumpToCurrentFileLine: (line: number) => Promise<unknown>,
  saveFile: () => void,
  resetToNewFile: () => void,
  openPickedFile: () => void
}

export function initDrawerAndShortcuts(deps: Dependencies) {
  let restoreTab: (name: string) => boolean = () => false;
  {
    const tabBar = document.querySelector<HTMLElement>('.drawer-tab-bar');
    const terminalHeader = document.querySelector<HTMLElement>('.terminal-header');
    const terminalContainer = document.getElementById('terminal-container');
    const consoleContainer = document.getElementById('console-container');
    const extensionLogContainer = document.getElementById('extension-log-container');
    const extensionLogHeader = document.getElementById('extension-log-header');
    const codeInspectorContainer = document.getElementById('code-inspector-container');
    const codeInspectorHeader = document.getElementById('code-inspector-header');

    const statusToggle = document.getElementById('drawer-status-toggle');
    const isAvailableTab = (tab: HTMLElement | null): tab is HTMLElement =>
      !!tab && !tab.hidden && tab.getAttribute('aria-hidden') !== 'true';
    const availableTerminalTab = () =>
      tabBar?.querySelector<HTMLElement>('.drawer-tab[data-tab="terminal"]') ?? null;
    const selectedTab = () => {
      const active = tabBar?.querySelector<HTMLElement>('.drawer-tab.active') ?? null;
      return isAvailableTab(active) ? active : availableTerminalTab();
    };
    const syncStatusToggle = (open = deps.isDrawerOpen()) => {
      statusToggle?.setAttribute('aria-expanded', open ? 'true' : 'false');
      statusToggle?.classList.toggle('active', open);
    };
    const activateTab = (tab: HTMLElement, openDrawer: boolean, passive = false) => {
      if (!isAvailableTab(tab)) return;
      const target = tab.dataset.tab;
      tabBar?.querySelectorAll<HTMLElement>('.drawer-tab').forEach(t => t.classList.toggle('active', t === tab));
      if (terminalHeader) terminalHeader.style.display = 'none';
      if (terminalContainer) terminalContainer.style.display = 'none';
      if (consoleContainer) consoleContainer.style.display = 'none';
      if (extensionLogContainer) extensionLogContainer.style.display = 'none';
      if (extensionLogHeader) extensionLogHeader.style.display = 'none';
      if (codeInspectorContainer) codeInspectorContainer.style.display = 'none';
      if (codeInspectorHeader) codeInspectorHeader.style.display = 'none';
      deps.consoleDrawer.hide();
      deps.mobileSecondEditor?.hide();
      deps.extensionActivityPanel.hide();
      deps.codeInspectorPanel.hide();

      if (target === 'terminal') {
        if (terminalHeader) terminalHeader.style.display = '';
        if (terminalContainer) terminalContainer.style.display = '';
        if (!passive) void deps.activateTerminal();
      } else if (target === 'console') {
        if (openDrawer) deps.openDrawer();
        deps.consoleDrawer.show();
      } else if (target === 'second-window') {
        if (openDrawer) deps.openDrawer();
        deps.mobileSecondEditor?.show();
      } else if (target === 'extensions') {
        if (openDrawer) deps.openDrawer();
        deps.extensionActivityPanel.show();
      } else if (target === 'code-inspector') {
        if (openDrawer) deps.openDrawer();
        deps.codeInspectorPanel.show();
      }
    };

    restoreTab = name => {
      const tab = Array.from(tabBar?.querySelectorAll<HTMLElement>('.drawer-tab') ?? [])
        .find(item => item.dataset.tab === name);
      if (!tab || !isAvailableTab(tab)) return false;
      activateTab(tab, false, true);
      return true;
    };
    if (tabBar) {
      tabBar.addEventListener('click', (e) => {
        const tab = (e.target instanceof Element)
          ? e.target.closest<HTMLElement>('.drawer-tab')
          : null;
        if (!tab) return;
        activateTab(tab, false);
      });
    }

    statusToggle?.addEventListener('click', () => {
      if (deps.isDrawerOpen()) {
        deps.closeDrawer();
        return;
      }
      const tab = selectedTab();
      if (tab) activateTab(tab, true);
    });
    document.addEventListener('te2:drawer-visibility-changed', (event) => {
      const detail = event instanceof CustomEvent ? recordValue(event.detail) : {};
      syncStatusToggle(detail?.open === true);
    });
    syncStatusToggle();
  }

  const miToggleTerminal = deps.requireEl('#mi-toggle-terminal');
  deps.bindMenuToggle(miToggleTerminal, () => deps.toggleTerminal());

  const miToggleConsole = document.getElementById('mi-toggle-console');
  if (miToggleConsole) {
    deps.bindMenuToggle(miToggleConsole, () => {
      const drawer = document.getElementById('terminal-drawer');
      const isOpen = drawer && drawer.classList.contains('open');
      const consoleTab = document.querySelector<HTMLElement>('.drawer-tab[data-tab="console"]');
      if (consoleTab) consoleTab.click();
      if (!isOpen) deps.openDrawer();
    });
  }

  const miFontSmall = document.getElementById('mi-font-small');
  const miFontMedium = document.getElementById('mi-font-medium');
  const miFontLarge = document.getElementById('mi-font-large');
  if (miFontSmall) miFontSmall.addEventListener('click', () => deps.setFontScale('small'));
  if (miFontMedium) miFontMedium.addEventListener('click', () => deps.setFontScale('medium'));
  if (miFontLarge) miFontLarge.addEventListener('click', () => deps.setFontScale('large'));

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
    const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;

    if (cmdOrCtrl && e.key === '`') { e.preventDefault(); deps.toggleTerminal(); }
    if (cmdOrCtrl && e.key === 's') { e.preventDefault(); deps.saveFile(); }
    if (cmdOrCtrl && e.key === 'f') { e.preventDefault(); deps.triggerEditorSearchPanel('shortcut', { replace: false }); }
    if (cmdOrCtrl && e.key === 'n') { e.preventDefault(); deps.resetToNewFile(); }
    if (cmdOrCtrl && e.key === 'o') { e.preventDefault(); deps.openPickedFile(); }

    if ((e.ctrlKey || e.metaKey) && e.key === '=' && !e.shiftKey) {
      e.preventDefault();
      const currentScale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--chrome-font-scale') || '0.85');
      if (currentScale < 0.75) deps.setFontScale('medium');
      else if (currentScale < 1.0) deps.setFontScale('large');
    }

    if ((e.ctrlKey || e.metaKey) && e.key === '-') {
      e.preventDefault();
      const currentScale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--chrome-font-scale') || '0.85');
      if (currentScale > 1.0) deps.setFontScale('medium');
      else if (currentScale > 0.75) deps.setFontScale('small');
    }
  });
  return restoreTab;
}
