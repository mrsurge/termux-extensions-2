import { recordValue } from '../../src/rpc/value-types.ts';

export function layoutKey(client: string, mobile: boolean): string {
  return 'code-te2:layout:v1:' + client + (mobile ? ':mobile' : ':desktop');
}

export function prepareRails(root: HTMLElement, key: string): void {
  try {
    const s = recordValue(JSON.parse(localStorage.getItem(key) ?? 'null') as unknown);
    if (typeof s.explorer !== 'boolean' || typeof s.sidebar !== 'boolean') return;
    const mobile = root.classList.contains('layout-mobile');
    root.classList.toggle('explorer-collapsed', !mobile && !s.explorer);
    root.classList.toggle('drawer-open', mobile && s.explorer);
    const button = root.querySelector('#fe-drawer-open');
    button?.setAttribute('aria-expanded', String(s.explorer));
    for (const attr of ['title', 'aria-label']) button?.setAttribute(attr, s.explorer ? 'Close Explorer' : 'Open Explorer');
    const sidebar = root.querySelector('#agent-drawer');
    sidebar?.classList.toggle('open', s.sidebar);
    sidebar?.setAttribute('aria-hidden', String(!s.sidebar));
  } catch { /* Default markup is correct without usable storage. */ }
}

interface Options {
  root: HTMLElement;
  sidebar: HTMLElement;
  clientId: string;
  selectTab(name: string): boolean;
  setSidebar(open: boolean): void;
  setPanel(open: boolean): void;
  maximize(value: boolean): void;
  collapseSecondary(value: boolean): void;
  shell(): string | null;
  project(): string | null;
  reconnect(id: string): void;
}

/** Remember chrome only. File membership and native window lifetimes remain external. */
export function installLayoutPresentation(o: Options): void {
  const panel = o.root.querySelector<HTMLElement>('#terminal-drawer');
  const tabs = panel?.querySelector<HTMLElement>('.drawer-tab-bar');
  if (!panel || !tabs) return;
  const mobile = () => o.root.classList.contains('layout-mobile');
  const key = () => layoutKey(o.clientId, mobile());
  let currentKey = key();
  let pendingTab: string | null = null;
  const activeTab = () => tabs.querySelector<HTMLElement>('.drawer-tab.active')?.dataset.tab ?? 'terminal';
  const snapshot = () => ({
    explorer: mobile() ? o.root.classList.contains('drawer-open') : !o.root.classList.contains('explorer-collapsed'),
    sidebar: o.sidebar.classList.contains('open'), panel: panel.classList.contains('open'),
    maximized: panel.classList.contains('fullscreen'), tab: pendingTab ?? activeTab(),
    collapsed: o.root.classList.contains('te2-secondary-editor-collapsed'),
    shell: o.shell(), project: o.project(),
  });
  function restore(): void {
    pendingTab = null;
    try {
      const raw = localStorage.getItem(currentKey);
      if (!raw) return;
      const s = recordValue(JSON.parse(raw) as unknown);
      if (!s || typeof s.explorer !== 'boolean' || typeof s.panel !== 'boolean'
        || typeof s.sidebar !== 'boolean') return;
      if (o.root.dataset?.te2RailsKey !== currentKey) {
        prepareRails(o.root, currentKey);
        o.setSidebar(s.sidebar);
        if (o.root.dataset) o.root.dataset.te2RailsKey = currentKey;
      }
      if (!mobile()) o.collapseSecondary(s.collapsed === true);
      if (typeof s.tab === 'string' && !o.selectTab(s.tab) && s.tab === 'second-window') pendingTab = s.tab;
      o.setPanel(s.panel);
      if (s.panel && s.maximized === true) o.maximize(true);
      if (s.panel && s.tab === 'terminal' && typeof s.shell === 'string' && s.shell !== 'auto'
        && typeof s.project === 'string' && s.project === o.project()) o.reconnect(s.shell);
    } catch { /* Unavailable storage or an invalid saved record leaves startup defaults. */ }
  }
  restore();
  let last = snapshot();
  const save = () => {
    try { localStorage.setItem(currentKey, JSON.stringify(last)); } catch { /* optional storage */ }
  };
  const changed = () => {
    if (key() !== currentKey) {
      save();
      currentKey = key();
      restore();
    } else if (pendingTab && o.selectTab(pendingTab)) pendingTab = null;
    last = snapshot();
  };
  const observer = new MutationObserver(changed);
  for (const el of [o.root, panel, o.sidebar]) observer.observe(el, { attributes: true, attributeFilter: ['class'] });
  observer.observe(tabs, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  tabs.addEventListener('pointerdown', () => { pendingTab = null; });
  const flush = () => { changed(); save(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  window.addEventListener('pagehide', flush, { capture: true });
}
