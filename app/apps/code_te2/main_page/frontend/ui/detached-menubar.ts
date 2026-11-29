import type { ElectronSidebarMenuItem } from '../sidebar-shortcuts/electron-sidebar-menu.ts';
import type { EditorMenuAction } from './editor-menu-actions.ts';
import { installMenubarTracking } from './menu-core.ts';
import { generateUuid } from '../uuid.ts';

export const detachedMenus = ['file', 'edit', 'editor', 'view'] as const;
export const detachedEditorActions = new Map<string, EditorMenuAction>([
  ['mi-open','open'], ['mi-save','save'], ['mi-saveas','saveAs'], ['mi-close','close'],
  ['mi-find','find'], ['mi-goto','goto'], ['mi-undo','undo'], ['mi-redo','redo'],
  ['mi-cut','cut'], ['mi-copy','copy'], ['mi-paste','paste'], ['mi-selectall','selectAll'],
]);

export interface DetachedDropdownBridge {
  requestDetachedMenu(menu: string, token: string): Promise<void>;
  selectDetachedMenu(token: string, id: string): Promise<void>;
  onDetachedMenuItems(callback: (token: string, items: ElectronSidebarMenuItem[]) => void): () => void;
}

export function installDetachedDropdowns(nav: HTMLElement, bridge: DetachedDropdownBridge,
  editorAction: (id: string) => void, report: (e: unknown) => void): () => void {
  const controller = new AbortController();
  const menus = detachedMenus.map(name => {
    const wrapper = document.createElement('div');
    wrapper.className = 'fe-menu';
    const button = document.createElement('button'), panel = document.createElement('div');
    button.type = 'button'; button.className = 'fe-menu-btn';
    button.textContent = name.charAt(0).toUpperCase() + name.slice(1);
    panel.className = 'fe-dropdown'; panel.id = 'detached-' + name + '-dd';
    button.setAttribute('aria-haspopup','menu');
    wrapper.append(button, panel); nav.append(wrapper);
    return {name, button, panel};
  });
  let current: {token: string; panel: HTMLElement} | null = null;
  function notifyPlacement() { window.dispatchEvent(new Event('code-te2:pane-bounds-changed')); }
  function close() {
    current = null;
    for (const m of menus) { m.panel.classList.remove('show'); m.button.setAttribute('aria-expanded','false'); }
    notifyPlacement();
  }
  const off = bridge.onDetachedMenuItems((token, items) => {
    if (token !== current?.token) return;
    const panel = current.panel;
    panel.replaceChildren();
    for (const item of items) {
      const el = document.createElement('div');
      el.className = item.type === 'item' ? 'fe-dd-item' : item.type === 'label' ? 'fe-dd-label' : 'fe-dd-separator';
      if (item.type !== 'separator') el.textContent = item.label;
      if (item.type === 'item') {
        if (item.shortcut) {
          const key = document.createElement('span'); key.className = 'fe-kbd'; key.textContent = item.shortcut; el.append(key);
        }
        if (item.checked !== undefined) {
          el.dataset.checkable = 'true'; el.classList.toggle('fe-menu-item-checked', item.checked);
          el.setAttribute('aria-checked', String(item.checked));
        }
        el.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
        el.setAttribute('aria-disabled', String(!item.enabled));
        el.tabIndex = item.enabled ? 0 : -1;
        const select = () => {
          if (!item.enabled || current?.token !== token) return;
          close();
          if (item.id.startsWith('editor:')) editorAction(item.id.slice(7));
          else void bridge.selectDetachedMenu(token, item.id).catch(report);
        };
        el.addEventListener('click', select);
        el.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); }
        });
      }
      panel.append(el);
    }
    panel.style.left = '';
    const overflow = panel.getBoundingClientRect().right - window.innerWidth;
    if (overflow > 0) panel.style.left = -overflow + 'px';
  });
  installMenubarTracking(menus, panel => {
    const m = menus.find(entry => entry.panel === panel);
    if (!m) return false;
    const token = generateUuid();
    current = {token, panel};
    panel.textContent = 'Loading…';
    panel.classList.add('show');
    notifyPlacement();
    void bridge.requestDetachedMenu(m.name, token).catch((e: unknown) => {
      if (current?.token === token) { close(); report(e); }
    });
    return true;
  }, close, controller.signal);
  return () => { controller.abort(); off(); close(); nav.replaceChildren(); };
}

interface OwnerBridge {
  onDetachedMenu(callback: (menu: string, token: string) => void): () => void;
  onDetachedMenuAction(callback: (token: string, id: string) => void): () => void;
  showDetachedMenu(token: string, items: ElectronSidebarMenuItem[]): Promise<void>;
}

export function installDetachedMenuOwner(report: (message: string) => void): void {
  const bridge = (window as Window & {te2Electron?: OwnerBridge}).te2Electron;
  if (!bridge?.onDetachedMenu) return;
  let latest = '';
  let choose: ((id: string) => void) | undefined;
  const offAction = bridge.onDetachedMenuAction((token, id) => {
    if (token !== latest) return;
    const dispatch = choose;
    choose = undefined;
    dispatch?.(id);
  });
  const off = bridge.onDetachedMenu((menu, token) => {
    latest = token;
    choose = undefined;
    void (async () => {
      if (!detachedMenus.some(name => name === menu)) return;
      const dropdown = document.getElementById('menu-' + menu + '-dd');
      if (!dropdown) return;
      const items: ElectronSidebarMenuItem[] = [];
      const commands = new Map<string, HTMLElement>();
      for (const el of dropdown.children) {
        if (!(el instanceof HTMLElement) || el.hidden || getComputedStyle(el).display === 'none') continue;
        const label = (el.querySelector('span:not(.fe-kbd)')?.textContent ?? el.textContent ?? '').trim();
        if (el.matches('.fe-dd-separator,.fe-dd-divider')) items.push({type:'separator'});
        else if (label && el.matches('.fe-dd-label')) items.push({type:'label', label});
        else if (label && el.matches('.fe-dd-item')) {
          const id = detachedEditorActions.has(el.id) ? 'editor:' + el.id : 'item:' + items.length;
          const checked = el.getAttribute('aria-checked') === 'true' || el.classList.contains('fe-menu-item-checked');
          const enabled = !el.matches('[disabled],[aria-disabled=true],.disabled');
          const shortcut = el.querySelector('.fe-kbd')?.textContent?.trim();
          items.push({type:'item', id, label, enabled, ...(shortcut ? {shortcut} : {}),
            ...(checked || el.dataset.checkable === 'true' ? {checked} : {})});
          if (enabled) commands.set(id, el);
        }
      }
      if (!items.length) return;
      choose = id => {
        const command = commands.get(id);
        if (command && dropdown.contains(command) && !command.matches('[disabled],[aria-disabled=true],.disabled')) command.click();
      };
      await bridge.showDetachedMenu(token, items);
    })().catch((error: unknown) => report(String(error)));
  });
  window.addEventListener('pagehide', () => { off(); offAction(); }, {once:true});
}
