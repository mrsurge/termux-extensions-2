import {
  SIDEBAR_IPC_RPC_NOTIFICATIONS,
  type SidebarIpcRpcNotificationMethod,
} from '../../src/sidebar_ipc/rpc_contract.ts';
import { createExplorerUiHelpers } from '../../src/explorer/chrome/ui-helpers.ts';
import { PREVIEW_TOOLBAR_REVEAL } from './ui/preview-toolbar-intent.ts';

export interface HostSidebarRuntimeDeps {
  drawerEl: HTMLElement;
  toggleButtonEl: HTMLElement | null;
  closeButtonEl: HTMLElement | null;
  toast?: (message: string) => void;
  emitSidebarRpcNotification?: (
    method: SidebarIpcRpcNotificationMethod,
    payload: Record<string, unknown>,
  ) => void;
}

export interface HostSidebarRuntime {
  install: () => void;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  getShortcutLoadDropdown: () => HTMLElement | null;
  getShortcutLoadButton: () => HTMLElement | null;
}

const DRAWER_STATE_EVENT = SIDEBAR_IPC_RPC_NOTIFICATIONS.drawerState;
const DRAWER_OPEN_EVENTS: ReadonlySet<string> = new Set([SIDEBAR_IPC_RPC_NOTIFICATIONS.drawerOpen]);
const DRAWER_CLOSE_EVENTS: ReadonlySet<string> = new Set([SIDEBAR_IPC_RPC_NOTIFICATIONS.drawerClose]);
const DRAWER_TOGGLE_EVENTS: ReadonlySet<string> = new Set([SIDEBAR_IPC_RPC_NOTIFICATIONS.drawerToggle]);

function getElementById(id: string): HTMLElement | null {
  return document.getElementById(id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeEventType(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isOpen(drawerEl: HTMLElement): boolean {
  return drawerEl.classList.contains('open');
}

export function createHostSidebarRuntime(deps: HostSidebarRuntimeDeps): HostSidebarRuntime {
  let installed = false;
  const explorerUi = createExplorerUiHelpers();

  function publishState(open: boolean): void {
    try {
      deps.emitSidebarRpcNotification?.(DRAWER_STATE_EVENT, {
        open,
        source: 'main_page',
        ts: Date.now(),
      });
    } catch {}
  }

  function setDrawerOpen(open: boolean, options: { publish?: boolean } = {}): void {
    deps.drawerEl.classList.toggle('open', open);
    deps.drawerEl.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (options.publish !== false) publishState(open);
  }

  function openDrawer(): void {
    setDrawerOpen(true);
  }

  function closeDrawer(): void {
    setDrawerOpen(false);
  }

  function toggleDrawer(): void {
    setDrawerOpen(!isOpen(deps.drawerEl));
  }

  function handleSidebarEvent(event: Event): void {
    const customEvent = event as CustomEvent<unknown>;
    const detail = isRecord(customEvent.detail) ? customEvent.detail : {};
    const type = normalizeEventType(detail.type);
    if (!type || type === DRAWER_STATE_EVENT) return;
    if (type === SIDEBAR_IPC_RPC_NOTIFICATIONS.windowActivated) {
      const payload = isRecord(detail.payload) ? detail.payload : {};
      // Only explicit successful launches reveal the layout. Reconnect/restore
      // activation must not override the user's collapsed presentation.
      if (payload.revealSidebar === true) {
        explorerUi.closeDrawerIfMobile();
        setDrawerOpen(true);
      }
      return;
    }
    if (DRAWER_OPEN_EVENTS.has(type)) {
      setDrawerOpen(true, { publish: false });
      return;
    }
    if (DRAWER_CLOSE_EVENTS.has(type)) {
      const payload = isRecord(detail.payload) ? detail.payload : {};
      if (payload.mobileOnly === true
        && document.querySelector('.fe-root')?.classList.contains('layout-mobile') !== true) return;
      setDrawerOpen(false, { publish: false });
      if (typeof payload.message === 'string' && payload.message) deps.toast?.(payload.message);
      return;
    }
    if (DRAWER_TOGGLE_EVENTS.has(type)) {
      setDrawerOpen(!isOpen(deps.drawerEl), { publish: false });
    }
  }

  function install(): void {
    if (installed) return;
    installed = true;
    deps.toggleButtonEl?.addEventListener('click', (event) => {
      event.preventDefault();
      toggleDrawer();
    });
    deps.closeButtonEl?.addEventListener('click', (event) => {
      event.preventDefault();
      closeDrawer();
    });
    window.addEventListener('code-te2:sidebar-event', handleSidebarEvent);
    document.getElementById('fe-extension-editor-actions')?.addEventListener(PREVIEW_TOOLBAR_REVEAL, () => {
      explorerUi.closeDrawerIfMobile();
      if (!isOpen(deps.drawerEl)) openDrawer();
    });
  }

  return {
    install,
    openDrawer,
    closeDrawer,
    toggleDrawer,
    getShortcutLoadDropdown: () => getElementById('agent-shortcut-load-dd'),
    getShortcutLoadButton: () => getElementById('agent-shortcut-load-btn'),
  };
}
