import { isUnknownArray } from '../../src/rpc/value-types.ts';
import { bootInlineEditorHost, disposeInlineEditorHost } from '../../monaco_editor/inline_host.ts';
import { codeTe2SocketQuery, getCodeTe2SocketIdentity, type SocketClientIdentity } from '../../src/rpc/socketio-topology.ts';
import { parseSecondaryHistoryContent } from './secondary-history-content.ts';
import { bootHistoricalDiff, type HistoricalEditorView } from '../../monaco_editor/historical_monaco_boot.ts';
import { SecondaryContentLifecycle } from './secondary-content-lifecycle.ts';
import { closeSecondaryArea } from './secondary-area-close.ts';
import {
  UI_IPC_RPC_METHODS,
  UI_IPC_RPC_NOTIFICATIONS,
  type UiIpcRpcNotificationMethod,
} from '../../src/ui_ipc/rpc_contract.ts';
import type { JsonObject } from '../../src/rpc/transport.ts';
import { basename, HOME_DIR, parentDir, toAbsolute } from './core/utils.ts';
import { createUiIpcRpcConnection } from './connections/ui-ipc-rpc.ts';
import { ensureSocketIoLoaded } from './connections/vendor-loaders.ts';
import {
  mobileSecondaryModeTransition,
  secondaryEditorActivePath,
  type SecondaryEditorHostState,
  type SecondaryEditorMode,
  type SecondaryContentPresentation,
} from './secondary-editor-state.ts';
import { renderDiagnosticIssuePills } from './ui/diagnostic-issue-pills.ts';
import { createFileTabsController } from './ui/file-tabs.ts';
import { installFileTabStyles } from './ui/file-tab-styles.ts';
import { detachedEditorActions, installDetachedDropdowns, type DetachedDropdownBridge } from './ui/detached-menubar.ts';
import { createEditorMenuActions } from './ui/editor-menu-actions.ts';
import { isEditorInputOwner } from '../../monaco_editor/editor_input_owner.ts';
import {
  MOBILE_EDITOR_FOCUS_EVENT,
  MOBILE_EDITOR_MODIFIERS_CONSUMED_EVENT,
  MOBILE_EDITOR_PANEL_TOGGLE_EVENT,
  bindMobileEditorFocusCapture,
  publishMobileEditorModifierState,
  publishMobileEditorPanelState,
  publishMobileEditorModifiersConsumed,
  requestMobileEditorSpecialKey,
  setMobileEditorOwner,
  type MobileEditorModifierState,
  type MobileEditorPanelToggleDetail,
  type MobileEditorRole,
} from '../../src/mobile-input/editor-special-key-bridge.ts';
import type {
  SyntheticEditorKey,
  SyntheticKeyModifiers,
} from '../../src/mobile-input/terminal-special-key-bridge.ts';

type SecondaryMode = SecondaryEditorMode;

interface SecondaryPresentation {
  mode: SecondaryMode;
  dockSize: number;
  detachedBounds: { x: number; y: number; width: number; height: number };
  maximized: boolean;
}

export type SecondaryCommand =
  | { type: 'close' }
  | { type: 'history'; projectPath: string; ticket: string; requestId?: string }
  | { type: 'open'; projectPath: string; path: string; requestId?: string }
  | { type: 'state'; projectPath: string; presentation: SecondaryPresentation; nativeDock?: boolean }
  | {
    type: 'inputState';
    owner: MobileEditorRole;
    modifiers: MobileEditorModifierState;
    panelOpen: boolean;
  }
  | {
    type: 'specialKey';
    key: SyntheticEditorKey;
    modifiers: SyntheticKeyModifiers;
  };

import { installSecondaryPanelTabs } from './secondary-panel-tabs.ts';
import type { SecondaryPanelBridge } from './secondary-panel-contracts';
interface SecondaryElectronBridge extends SecondaryPanelBridge, DetachedDropdownBridge {
  setDockedEditorHistory?(historical: boolean): Promise<{ ok: true }>;
  controlDetachedSecondWindow?(action: "minimize" | "toggle_maximize"): Promise<{ ok: true }>;
  secondEditorReady(): Promise<{ ok: true }>;
  setSecondEditorMode(
    mode: SecondaryMode,
  ): Promise<{ ok: true; presentation: SecondaryPresentation }>;
  onSecondEditorCommand(
    listener: (command: SecondaryCommand) => void,
  ): () => void;
}

export interface SecondaryPresentationBridge {
  kind: 'electron' | 'mobile';
  ready(): Promise<void>;
  setMode(mode: SecondaryMode): Promise<SecondaryPresentation>;
  publishForeground(path: string): void;
  publishContent(content: SecondaryContentPresentation): void;
  publishOpenResult(requestId: string, ok: boolean, path: string, error?: string): void;
  publishInputFocus(): void;
  publishModifiersConsumed(): void;
  publishPanelToggle(): void;
  onCommand(listener: (command: SecondaryCommand) => void): () => void;
}

interface SecondaryRuntimeWindow extends Window {
  te2Electron?: SecondaryElectronBridge;
}

interface SecondaryHost {
  toast(message: string, kind?: unknown): void;
}

export interface SecondaryEditorRuntimeOptions {
  presentationBridge?: SecondaryPresentationBridge;
  rendererIdentity?: SocketClientIdentity;
  signal?: AbortSignal;
  /** Direct working hosts hand historical content back to an isolated frame. */
  reloadPresentation?(): void;
}

export interface SecondaryEditorRuntimeHandle { dispose(): void }

type HostState = SecondaryEditorHostState & { preferences?: unknown; openState?: unknown; recents?: unknown };

const STYLE = `
.te2-secondary-editor {
  --secondary-border: #30363d;
  --secondary-bg: var(--te2-workspace-surface, #0b0f1a);
  --secondary-header: var(--te2-chrome-surface, #111827);
  display: grid;
  grid-template-rows: 38px minmax(0, 1fr);
  width: 100%;
  height: 100%;
  overflow: hidden;
  color: #e6edf3;
  background: var(--secondary-bg);
  border-left: 1px solid var(--secondary-border);
  box-sizing: border-box;
}
.te2-secondary-editor-header {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 3px 5px;
  border-bottom: 1px solid var(--secondary-border);
  background: var(--secondary-header);
  user-select: none;
}
.te2-secondary-editor[data-mode='detached'] { grid-template-rows: auto minmax(0, 1fr); }
.te2-secondary-editor[data-mode='detached'] .te2-secondary-editor-header {
  flex-wrap: wrap;
  -webkit-app-region: drag;
}
.te2-secondary-editor-detach svg { width: 16px; height: 16px; pointer-events: none; }
.te2-secondary-editor[data-mode='detached'] .te2-secondary-editor-detach .arrow { transform: rotate(180deg); transform-origin: 11px 5px; }
.te2-secondary-editor-collapse .panel-chevron { display: none; }
.layout-mobile #terminal-drawer .te2-secondary-editor-collapse .panel-chevron { display: inline; }
.layout-mobile #terminal-drawer .te2-secondary-editor-collapse .pane-collapse { display: none; }
.te2-secondary-editor[data-presentation='mobile'] {
  border-left: 0;
}
.te2-secondary-editor[data-presentation='mobile'] .te2-secondary-editor-expand,
.te2-secondary-editor[data-presentation='mobile'] .te2-secondary-editor-detach {
  display: none !important;
}
.te2-secondary-editor button,
.te2-secondary-editor-menu {
  -webkit-app-region: no-drag;
}
.te2-secondary-editor button:not(.fe-menu-btn, .fe-file-tab-close, .te2-mobile-special-key),
.te2-secondary-pane-restore {
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  min-width: 30px;
  height: 30px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 3px;
  color: inherit;
  background: transparent;
  font: inherit;
}
.te2-secondary-editor button:not(.fe-menu-btn, .fe-file-tab-close, .te2-mobile-special-key):hover,
.te2-secondary-editor button:not(.fe-menu-btn, .fe-file-tab-close, .te2-mobile-special-key):focus-visible,
.te2-secondary-pane-restore:hover,
.te2-secondary-pane-restore:focus-visible {
  border-color: #3d444d;
  background: #21262d;
  outline: none;
}
.te2-secondary-editor-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: #c9d1d9;
  font: 500 12px/1.2 'JetBrains Mono Nerd', 'JetBrains Mono', monospace;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.te2-secondary-file-tabs .te2-panel-tab { color: var(--explorer-active-file-accent, #8cc8ff); grid-template-columns: minmax(0,1fr); }
.te2-secondary-file-tabs .te2-panel-tab[aria-selected='true'] { border-bottom-color: #58a6ff; }
.te2-secondary-file-tabs:has(.te2-panel-tab) .fe-file-tabs-empty { display: none; }
.te2-secondary-file-tabs {
  flex: 1 1 auto;
  min-width: 0;
  border-bottom: 0;
}
.te2-secondary-editor[data-mode='detached'] .te2-secondary-file-tabs {
  order: 99;
  flex: 0 0 100%;
  -webkit-app-region: no-drag;
}
.te2-secondary-editor[data-mode='detached'] .te2-secondary-editor-menu-button { margin-inline-end: auto; }
.te2-secondary-menubar { display: none; gap: 6px; align-items: center; color: var(--fg); -webkit-app-region: no-drag; }
.te2-secondary-menubar .fe-dropdown { max-height: calc(100vh - 42px); overflow-y: auto; }
.te2-secondary-menubar [aria-disabled='true'] { opacity: .5; cursor: default; }
.te2-secondary-editor[data-mode='detached'] .te2-secondary-menubar:not(:empty) { display: flex; margin-right: auto; }
.te2-secondary-editor[data-mode='detached']:has(.te2-secondary-menubar:not(:empty)) .te2-secondary-editor-menu-button { display: none; }
.te2-secondary-editor[data-mode='detached'] .fe-file-tab {
  -webkit-app-region: no-drag;
}
.te2-secondary-editor [hidden] { display: none !important; }
.te2-secondary-editor-issues {
  display: inline-flex !important;
  align-items: center;
  gap: 4px;
  min-width: 0 !important;
  padding: 0 2px !important;
  border: 0 !important;
  background: transparent !important;
  cursor: pointer;
}
.te2-secondary-editor-issues:disabled { cursor: default; }
.te2-secondary-editor-issues .fe-issues-dot {
  display: inline-flex;
  min-width: 16px;
  padding: 2px 6px;
  border: 1px solid rgba(255, 255, 255, .12);
  border-radius: 999px;
  background: rgba(255, 255, 255, .06);
  font-weight: 700;
  font-size: 11px;
  line-height: 1;
}
.te2-secondary-editor-issues .fe-issues-dot.error {
  color: #ef4444;
  border-color: rgba(239, 68, 68, .45);
}
.te2-secondary-editor-issues .fe-issues-dot.warning {
  color: #eab308;
  border-color: rgba(234, 179, 8, .40);
}
.te2-secondary-editor-menu {
  position: absolute;
  top: 35px;
  left: 5px;
  z-index: 500;
  display: grid;
  min-width: 170px;
  padding: 4px;
  border: 1px solid #3d444d;
  border-radius: 4px;
  background: var(--secondary-header);
  box-shadow: 0 10px 28px rgba(0, 0, 0, .45);
}
.te2-secondary-editor-menu[hidden] { display: none; }
.te2-secondary-editor button[hidden] { display: none !important; }
.te2-secondary-editor-menu button {
  justify-content: start;
  width: 100%;
  text-align: left;
}
.te2-secondary-editor-body {
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.te2-secondary-editor .te2-secondary-working-mount {
  position: absolute;
  inset: 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.te2-secondary-editor-status {
  position: absolute;
  right: 8px;
  bottom: 8px;
  z-index: 450;
  max-width: calc(100% - 16px);
  padding: 4px 7px;
  border: 1px solid #30363d;
  border-radius: 3px;
  color: #8c959f;
  background: rgba(22, 27, 34, .92);
  font-size: 11px;
}
.te2-secondary-editor-status:empty { display: none; }
.te2-secondary-editor-expand { display: none !important; }
.te2-secondary-editor[data-mode='collapsed'] {
  grid-template-rows: 1fr;
}
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-editor-header {
  flex-direction: column;
  justify-content: flex-start;
  padding-top: 7px;
  border-bottom: 0;
}
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-editor-body,
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-editor-menu-button,
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-editor-title,
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-file-tabs,
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-editor-issues,
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-editor-collapse,
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-editor-detach {
  display: none;
}
.te2-secondary-editor[data-mode='collapsed'] .te2-secondary-editor-expand {
  display: inline-grid !important;
}
`;

function runtimeWindow(): SecondaryRuntimeWindow {
  return window as SecondaryRuntimeWindow;
}

export function createPresentationBridge(): SecondaryPresentationBridge {
  const electron = runtimeWindow().te2Electron;
  if (electron) {
    return {
      kind: 'electron',
      async ready() {
        await electron.secondEditorReady();
      },
      async setMode(mode) {
        return (await electron.setSecondEditorMode(mode)).presentation;
      },
      publishForeground() {},
      publishContent() {},
      publishOpenResult() {},
      publishInputFocus() {},
      publishModifiersConsumed() {},
      publishPanelToggle() {},
      onCommand(listener) {
        return electron.onSecondEditorCommand(listener);
      },
    };
  }
  if (window.parent === window) {
    throw new Error('Second editor requires a presentation host');
  }
  const origin = window.location.origin;
  return {
    kind: 'mobile',
    async ready() {
      window.parent.postMessage({
        channel: 'te2.secondaryEditor.presentation',
        type: 'ready',
      }, origin);
    },
    async setMode(mode) {
      const transition = mobileSecondaryModeTransition(mode);
      window.parent.postMessage({
        channel: 'te2.secondaryEditor.presentation',
        type: 'mode',
        mode: transition.hostMode,
      }, origin);
      return {
        mode: transition.rendererMode,
        dockSize: 0,
        detachedBounds: { x: 0, y: 0, width: 0, height: 0 },
        maximized: false,
      };
    },
    publishForeground(path) {
      window.parent.postMessage({
        channel: 'te2.secondaryEditor.presentation',
        type: 'foreground',
        path,
      }, origin);
    },
    publishContent(content) {
      window.parent.postMessage({
        channel: 'te2.secondaryEditor.presentation', type: 'content', content,
      }, origin);
    },
    publishOpenResult(requestId, ok, path, error) {
      window.parent.postMessage({
        channel: 'te2.secondaryEditor.presentation',
        type: 'openResult',
        requestId,
        ok,
        path,
        error: error || '',
      }, origin);
    },
    publishInputFocus() {
      window.parent.postMessage({
        channel: 'te2.secondaryEditor.presentation',
        type: 'inputFocus',
      }, origin);
    },
    publishModifiersConsumed() {
      window.parent.postMessage({
        channel: 'te2.secondaryEditor.presentation',
        type: 'modifiersConsumed',
      }, origin);
    },
    publishPanelToggle() {
      window.parent.postMessage({
        channel: 'te2.secondaryEditor.presentation',
        type: 'panelToggle',
      }, origin);
    },
    onCommand(listener) {
      const onMessage = (event: MessageEvent<unknown>): void => {
        if (event.source !== window.parent || event.origin !== origin) return;
        const data = asRecord(event.data);
        if (data.channel !== 'te2.secondaryEditor.command') return;
        const command = data.command;
        if (!command || typeof command !== 'object' || isUnknownArray(command)) return;
        listener(command as SecondaryCommand);
      };
      window.addEventListener('message', onMessage);
      return () => window.removeEventListener('message', onMessage);
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !isUnknownArray(value)
    ? value as Record<string, unknown>
    : {};
}

function nestedRecord(value: unknown, key: string): Record<string, unknown> {
  return asRecord(asRecord(value)[key]);
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hostStateFromReply(reply: unknown): HostState {
  return nestedRecord(nestedRecord(reply, 'snapshot'), 'host_state') as HostState;
}

function installStyle(): void {
  if (document.getElementById('te2-secondary-editor-style')) return;
  const style = document.createElement('style');
  style.id = 'te2-secondary-editor-style';
  style.textContent = STYLE;
  document.head.appendChild(style);
}

function clearPrimaryTemplateSurfaces(rootEl: HTMLElement): void {
  for (const node of Array.from(rootEl.childNodes)) {
    if (
      node instanceof HTMLElement
      && ['LINK', 'META', 'STYLE', 'TITLE'].includes(node.tagName)
    ) {
      continue;
    }
    node.remove();
  }
}

export async function bootSecondaryEditorRuntime(
  rootEl: HTMLElement,
  host: SecondaryHost,
  options: SecondaryEditorRuntimeOptions = {},
): Promise<SecondaryEditorRuntimeHandle> {
  options.signal?.throwIfAborted();
  let disposed = false;
  const inline = options.presentationBridge !== undefined;
  const presentationBridge = options.presentationBridge ?? createPresentationBridge();
  const inputBridgeCleanups: Array<() => void> = [];
  if (presentationBridge.kind === 'mobile' && !inline) {
    const onInputFocus = (event: Event): void => {
      const detail = (
        event as CustomEvent<{ role?: MobileEditorRole }>
      ).detail;
      if (detail?.role === 'secondary') presentationBridge.publishInputFocus();
    };
    const onModifiersConsumed = (event: Event): void => {
      const detail = (
        event as CustomEvent<{ role?: MobileEditorRole }>
      ).detail;
      if (detail?.role === 'secondary') {
        presentationBridge.publishModifiersConsumed();
      }
    };
    const onPanelToggle = (event: Event): void => {
      const detail = (
        event as CustomEvent<MobileEditorPanelToggleDetail>
      ).detail;
      if (detail?.role === 'secondary') presentationBridge.publishPanelToggle();
    };
    window.addEventListener(MOBILE_EDITOR_FOCUS_EVENT, onInputFocus);
    window.addEventListener(
      MOBILE_EDITOR_MODIFIERS_CONSUMED_EVENT,
      onModifiersConsumed,
    );
    window.addEventListener(MOBILE_EDITOR_PANEL_TOGGLE_EVENT, onPanelToggle);
    inputBridgeCleanups.push(
      () => window.removeEventListener(MOBILE_EDITOR_FOCUS_EVENT, onInputFocus),
      () => window.removeEventListener(
        MOBILE_EDITOR_MODIFIERS_CONSUMED_EVENT,
        onModifiersConsumed,
      ),
      () => window.removeEventListener(MOBILE_EDITOR_PANEL_TOGGLE_EVENT, onPanelToggle),
    );
  }

  installStyle();
  installFileTabStyles();
  // The framework injects the app template's stylesheet links and inline CSS
  // into this same container. Remove the primary visual surfaces without
  // detaching those assets: the reduced Monaco host still depends on their
  // breadcrumb, font, Codicon, and flex sizing rules.
  clearPrimaryTemplateSurfaces(rootEl);
  const root = document.createElement('section');
  root.className = 'te2-secondary-editor';
  root.dataset.mode = 'docked';
  root.dataset.presentation = presentationBridge.kind;
  root.innerHTML = `
    <header class="te2-secondary-editor-header">
      <nav class="te2-secondary-menubar" aria-label="Editor menus"></nav>
      <button class="te2-secondary-editor-menu-button" type="button" title="File actions" aria-label="File actions">☰</button>
      <span class="te2-secondary-editor-title" title="No file open">No file open</span>
      <div class="fe-file-tabs te2-secondary-file-tabs"><div class="fe-file-tabs-track" role="tablist" aria-label="Second window files"></div></div>
      <button class="te2-secondary-editor-issues" type="button" title="Next issue" aria-label="Next issue" disabled></button>
      <button class="te2-secondary-editor-expand" type="button" title="Expand second window" aria-label="Expand second window">◧</button>
      <button class="te2-secondary-editor-collapse" type="button" title="Collapse second window" aria-label="Collapse second window"><span class="pane-collapse" aria-hidden="true">▯</span><span class="panel-chevron" aria-hidden="true">▼</span></button>
      <button class="te2-secondary-editor-detach" type="button" title="Detach second window" aria-label="Detach second window"><svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3H2v11h11V9"/><path class="arrow" d="M8 8l6-6m-5 0h5v5"/></svg></button>
      <button data-native-window="minimize" hidden type="button" title="Minimize second window" aria-label="Minimize second window">−</button>
      <button data-native-window="toggle_maximize" hidden type="button" title="Maximize or restore second window" aria-label="Maximize or restore second window">□</button>
      <button class="te2-secondary-editor-close" type="button" title="Close second window" aria-label="Close second window">×</button>
      <div class="te2-secondary-editor-menu" hidden>
        <button type="button" data-action="save">Save</button>
        <button type="button" data-action="save-as">Save As…</button>
        <button type="button" data-action="discard">Discard Draft…</button>
        <button type="button" data-action="history-find" hidden>Find</button>
        <button type="button" data-action="history-copy" hidden>Copy Selection</button>
      </div>
    </header>
    <div class="te2-secondary-editor-body">
      <div class="te2-secondary-working-mount"></div>
      <div class="te2-secondary-editor-status" aria-live="polite"></div>
    </div>
  `;
  rootEl.appendChild(root);

  const editorFrame = root.querySelector<HTMLElement>('.te2-secondary-working-mount');
  const title = root.querySelector<HTMLElement>('.te2-secondary-editor-title');
  const tabViewport = root.querySelector<HTMLElement>('.te2-secondary-file-tabs');
  const tabTrack = root.querySelector<HTMLElement>('.fe-file-tabs-track');
  const status = root.querySelector<HTMLElement>('.te2-secondary-editor-status');
  const menu = root.querySelector<HTMLElement>('.te2-secondary-editor-menu');
  const menuButton = root.querySelector<HTMLButtonElement>('.te2-secondary-editor-menu-button');
  const issuesButton = root.querySelector<HTMLButtonElement>('.te2-secondary-editor-issues');
  if (!editorFrame || !title || !tabViewport || !tabTrack || !status || !menu || !menuButton || !issuesButton) {
    throw new Error('Second editor shell did not initialize');
  }
  if (inline) menuButton.hidden = true;
  if (inline || presentationBridge.kind === 'mobile') {
    inputBridgeCleanups.push(
      bindMobileEditorFocusCapture(editorFrame, window, 'secondary'),
    );
  }
  const titleEl = title;
  const nativeBridge = runtimeWindow().te2Electron;
  const nav = root.querySelector('nav');
  if (!inline && nav && nativeBridge && typeof nativeBridge.onDetachedMenuItems === 'function') {
    const perform = createEditorMenuActions({
      request: (method, params) => connection.request(method, params, 8000),
      pickFile: async () => (await window.teFilePicker?.open({title:'Open file', mode:'file', startPath:projectPath}))?.path ?? null,
      pickSavePath: chooseSaveDestination,
      promptLine: () => window.teUI.dialog.prompt('Go to line:'),
      saveUntitled: () => {}, toast: message => host.toast(message),
    });
    inputBridgeCleanups.push(installDetachedDropdowns(nav, nativeBridge, id => {
      const action = detachedEditorActions.get(id);
      if (!action || currentMode !== 'detached') return;
      if (historicalView && action === 'find') void historicalView.find();
      else if (historicalView && action === 'copy') void historicalView.copy();
      else if (!historicalView || action === 'open') void perform(action);
    }, e => host.toast(String(e))));
  }
  const panels = presentationBridge.kind === 'electron' && nativeBridge?.onSecondaryPanels
    ? installSecondaryPanelTabs(root, nativeBridge, message => host.toast(message)) : null;
  if (panels) inputBridgeCleanups.push(() => panels.dispose());
  const tabViewportEl = tabViewport;
  const statusEl = status;
  const issuesButtonEl = issuesButton;

  let projectPath = '';
  let currentPath = '';
  let currentMode: SecondaryMode = 'docked';
  let editorReady = false;
  let nativeReadySent = false;
  let busy = false;
  let closeInFlight = false;
  let bootComplete = false;
  let pendingStateRefresh = false;
  let stateReadEpoch = 0;
  let historicalView: HistoricalEditorView | null = null;
  // Snapshots seed appearance; live preference facts supersede reads in flight
  // and are retained while a historical view is still mounting.
  let historicalPreferences: unknown = {};
  let preferenceEpoch = 0;
  let commandsInFlight = 0;
  let reloadPending = false;
  let replacementPending = false;
  const tabIdentity = options.rendererIdentity ?? getCodeTe2SocketIdentity();
  const tabs = createFileTabsController({
    showInExplorer: (path, projectPath, projectGeneration) => connection.request(
      UI_IPC_RPC_METHODS.hostFileOpen, {path, projectPath, projectGeneration, tabAction:'showInExplorer'}, 8000),
    preview: (path, destination, projectPath, projectGeneration) => connection.request(
      UI_IPC_RPC_METHODS.hostFileOpen, {path, destination, projectPath, projectGeneration, tabAction:'markdownPreview'}, 40_000),
    afterRender: () => panels?.syncTabs(),
    viewport: tabViewport,
    track: tabTrack,
    orderScope: `secondary:${tabIdentity.mainPageClientInstanceId}`,
    isActive: () => !contentLifecycle.historical && isEditorInputOwner(editorFrame),
    formatFileNameDisplay: name => name,
    otherWindow: 'Main',
    openInOtherWindow: async (path, move, projectPath, projectGeneration, revision) => {
      if (disposed || contentLifecycle.historical) return;
      await connection.request(UI_IPC_RPC_METHODS.hostFileOpen,
        { path, projectPath, projectGeneration, revision, focus: true, tabAction: move ? 'moveToMain' : 'openInMain' }, 12_000);
      if (!disposed) await requestHostState();
    },
    openFile: async (path, options) => {
      panels?.files();
      if (disposed || contentLifecycle.historical) return;
      await connection.request(UI_IPC_RPC_METHODS.hostFileOpen,
        { path, source: 'editor_tab', ...(options ? { focus: options.keyboard } : {}) }, 8_000);
      if (!disposed) await requestHostState();
    },
    closeRecentFile: async (path, revision, requestedProject, projectGeneration) => {
      if (disposed || contentLifecycle.historical) throw new Error('Working tab is no longer available');
      const result = await connection.request(UI_IPC_RPC_METHODS.hostRecentFileClose,
        { path, revision, projectPath: requestedProject, projectGeneration }, 12_000);
      if (!disposed) await requestHostState();
      return result;
    },
    resetToNewFile: () => {
      if (disposed) return;
      setCurrentPath('');
      if (!panels?.populated()) void setMode('closed').catch((error: unknown) => host.toast(errorMessage(error)));
    },
    onError: message => host.toast(message),
  });
  tabs.installWindowHooks({ stateEvents: false });
  const reloadWhenSettled = (): void => {
    if (reloadPending && commandsInFlight === 0) {
      reloadPending = false;
      window.setTimeout(() => {
        if (disposed) return;
        if (options.reloadPresentation) options.reloadPresentation();
        else window.location.reload();
      }, 0);
    }
  };
  const contentLifecycle = new SecondaryContentLifecycle({
    // Reload only this secondary realm, after the authoritative content changed.
    reload: () => { reloadPending = true; reloadWhenSettled(); },
    mount: async (content, signal) => {
      historicalView = null;
      currentPath = '';
      tabViewport.hidden = true;
      titleEl.hidden = false;
      menu.hidden = true;
      for (const button of menu.querySelectorAll<HTMLButtonElement>('[data-action]')) {
        button.hidden = !button.dataset.action?.startsWith('history-');
      }
      issuesButtonEl.hidden = true;
      const path = content.modified.path || content.original.path || '';
      titleEl.textContent = `${basename(path)} @ ${content.commitId.slice(0, 8)}`;
      titleEl.title = path;
      presentationBridge.publishContent({
        kind: 'historicalDiff', label: basename(path), commitId: content.commitId,
      });
      setStatus('Loading historical comparison...');
      // Historical mode uses the reduced host shell's own lane, never a WBA/editor session.
      const view = await bootHistoricalDiff(editorFrame, content, signal, () => historicalPreferences,
        () => connection.request(UI_IPC_RPC_METHODS.hostThemesList, {}, 8_000));
      if (!signal.aborted) {
        historicalView = view;
        view.updatePreferences(historicalPreferences);
        setStatus('Read-only historical comparison');
        editorReady = true;
        void publishPresentationReady();
      }
      return view;
    },
  });

  function setStatus(message: string): void {
    statusEl.textContent = message;
  }

  function setCurrentPath(path: string): void {
    if (currentPath !== path) {
      renderDiagnosticIssuePills(issuesButtonEl, {});
      issuesButtonEl.disabled = true;
    }
    currentPath = path;
    tabViewportEl.hidden = false;
    titleEl.hidden = true;
    tabs.refreshClientForeground({ clientForeground: { path } });
    const label = path ? basename(path) : 'No file open';
    titleEl.textContent = label;
    titleEl.title = path || label;
    presentationBridge.publishForeground(path);
    presentationBridge.publishContent(path ? { kind: 'workingFile', label } : { kind: 'empty' });
  }

  function applyMenuFontScale(preferences: unknown): void {
    if (inline || !nav) return;
    const scale = asRecord(asRecord(preferences).editor).fontScale;
    if (typeof scale === 'number') document.documentElement.style.setProperty('--chrome-font-scale', String(scale));
  }

  async function applyHostState(state: HostState): Promise<void> {
    if (disposed) return;
    if (state.openState !== undefined || state.recents !== undefined) tabs.refreshOpenState(state);
    if (state.preferences !== undefined) {
      historicalPreferences = state.preferences;
      applyMenuFontScale(state.preferences);
      historicalView?.updatePreferences(historicalPreferences);
    }
    projectPath = stringValue(state.activeProject);
    if (inline && state.secondaryContent != null) {
      const historical = parseSecondaryHistoryContent(state.secondaryContent);
      if (!historical) throw new Error('Invalid historical secondary content');
      presentationBridge.publishContent({ kind: 'historicalDiff',
        label: basename(historical.modified.path || historical.original.path || ''), commitId: historical.commitId });
      replacementPending = true;
      if (presentationBridge.kind === 'electron') {
        await runtimeWindow().te2Electron?.setDockedEditorHistory?.(true);
        return;
      }
      reloadPending = true;
      reloadWhenSettled();
      return;
    }
    if (!inline && presentationBridge.kind === 'electron' && state.secondaryContent == null
        && contentLifecycle.historical) {
      await runtimeWindow().te2Electron?.setDockedEditorHistory?.(false);
      if (disposed) return;
    }
    const result = await contentLifecycle.apply(state.secondaryContent);
    if (result === 'working') setCurrentPath(secondaryEditorActivePath(state));
  }

  async function requestHostState(): Promise<HostState> {
    if (disposed) throw new Error('Second editor presentation disposed');
    const epoch = ++stateReadEpoch;
    const prefsEpoch = preferenceEpoch;
    const reply = await connection.request(
      UI_IPC_RPC_METHODS.hostBootSnapshotGet,
      { scope: 'hostState' },
      8_000,
    );
    const state = hostStateFromReply(reply);
    if (prefsEpoch !== preferenceEpoch) delete state.preferences;
    // A newer fact or snapshot request supersedes this asynchronous read.
    if (!disposed && epoch === stateReadEpoch) await applyHostState(state);
    return state;
  }

  async function publishPresentationReady(): Promise<void> {
    if (!editorReady || nativeReadySent) return;
    nativeReadySent = true;
    try {
      await presentationBridge.ready();
    } catch (error) {
      nativeReadySent = false;
      console.warn('[second_editor] presentation readiness failed', error);
    }
  }

  async function save(targetPath = ''): Promise<void> {
    if (contentLifecycle.historical || busy || !currentPath) return;
    busy = true;
    setStatus('Saving…');
    try {
      const params: JsonObject = targetPath
        ? { target_path: targetPath, force: true }
        : { path: currentPath, expected_path: currentPath };
      const reply = asRecord(await connection.request(
        UI_IPC_RPC_METHODS.hostFileSave,
        params,
        12_000,
      ));
      if (reply.ok === false) throw new Error(stringValue(reply.error) || 'Save failed');
      if (targetPath) {
        await connection.request(
          UI_IPC_RPC_METHODS.hostFileOpen,
          { path: targetPath, source: 'secondary_editor_save_as' },
          8_000,
        );
      }
      setStatus('Saved');
      window.setTimeout(() => {
        if (!busy) setStatus('');
      }, 1_200);
    } catch (error) {
      setStatus('');
      host.toast(`Save failed: ${errorMessage(error)}`);
    } finally {
      busy = false;
    }
  }

  async function chooseSaveDestination(path: string): Promise<string | null> {
    const choice = await window.teFilePicker?.saveFile({
      title: 'Save As',
      startPath: toAbsolute(parentDir(path), null, HOME_DIR),
      filename: basename(path),
      selectLabel: 'Save',
    });
    if (!choice?.path) return null;
    if (choice.existed && !(await window.teUI.dialog.confirm('File exists. Overwrite?'))) {
      return null;
    }
    return toAbsolute(choice.path, null, HOME_DIR);
  }
  async function saveAs(): Promise<void> {
    if (contentLifecycle.historical || !currentPath || busy) return;
    const target = await chooseSaveDestination(currentPath);
    if (target) await save(target);
  }

  async function discardDraft(): Promise<void> {
    if (contentLifecycle.historical || !currentPath || busy) return;
    if (!(await window.teUI.dialog.confirm(`Discard the draft for ${basename(currentPath)}?`))) {
      return;
    }
    busy = true;
    setStatus('Discarding draft…');
    try {
      await connection.request(
        UI_IPC_RPC_METHODS.hostDraftDiscard,
        { path: currentPath, source: 'secondary_editor' },
        8_000,
      );
      setStatus('Draft discarded');
    } catch (error) {
      host.toast(`Discard failed: ${errorMessage(error)}`);
      setStatus('');
    } finally {
      busy = false;
    }
  }

  async function setMode(mode: SecondaryMode): Promise<void> {
    if (presentationBridge.kind === 'electron' && !contentLifecycle.historical &&
        (mode === 'detached' || (mode === 'docked' && currentMode === 'detached'))) {
      editorFrame?.dispatchEvent(new Event('code-te2:secondary-view-handoff'));
    }
    const result = await presentationBridge.setMode(mode);
    currentMode = result.mode;
    root.dataset.mode = currentMode;
  }

  async function closeSecondaryEditor(): Promise<void> {
    if (busy) return;
    busy = true;
    closeInFlight = true;
    setStatus('Closing…');
    try {
      await closeSecondaryArea({
        readState: requestHostState,
        closeMembership: fence => connection.request(UI_IPC_RPC_METHODS.hostClientForegroundClear, fence, 8_000),
        closePresentation: async () => { setCurrentPath(''); await setMode('closed'); },
      });
    } catch (error) {
      setStatus('');
      host.toast(`Close failed: ${errorMessage(error)}`);
    } finally {
      closeInFlight = false;
      busy = false;
    }
  }

  async function handleNativeCommand(command: SecondaryCommand): Promise<void> {
    if (disposed) throw new Error('Second editor presentation disposed');
    if (command.type === 'close') {
      await closeSecondaryEditor();
      return;
    }
    if (command.type === 'inputState') {
      setMobileEditorOwner(window, command.owner);
      publishMobileEditorModifierState(window, command.modifiers);
      publishMobileEditorPanelState(window, command.panelOpen);
      return;
    }
    if (command.type === 'specialKey') {
      if (contentLifecycle.historical) {
        // Read-only command allowlist; never reuse working-model key dispatch.
        if (await historicalView?.specialKey(command.key, command.modifiers)) {
          publishMobileEditorModifiersConsumed(window, 'secondary');
        }
        return;
      }
      requestMobileEditorSpecialKey(
        window,
        'secondary',
        command.key,
        command.modifiers,
      );
      return;
    }
    if (command.type === 'state') {
      projectPath = command.projectPath;
      currentMode = command.presentation.mode;
      root.dataset.mode = currentMode;
      for (const button of root.querySelectorAll<HTMLButtonElement>('[data-native-window]')) {
        button.hidden = currentMode !== 'detached' || !runtimeWindow().te2Electron?.controlDetachedSecondWindow;
      }
      const detach = root.querySelector<HTMLButtonElement>('.te2-secondary-editor-detach');
      if (detach) {
        detach.title = currentMode === 'detached' ? 'Attach second window' : 'Detach second window';
        detach.setAttribute('aria-label', detach.title);
      }
      return;
    }
    if (command.projectPath !== projectPath) {
      await requestHostState();
    }
    if (command.projectPath !== projectPath) {
      throw new Error('Second editor project changed before the file could open');
    }
    panels?.files();
    if (command.type === 'history') {
      await connection.request(UI_IPC_RPC_METHODS.hostHistoryOpen, { ticket: command.ticket }, 8_000);
      // Acknowledge before snapshot application schedules this realm's reload.
      if (command.requestId) presentationBridge.publishOpenResult(command.requestId, true, 'historical');
      await requestHostState();
      return;
    }
    await connection.request(
      UI_IPC_RPC_METHODS.hostFileOpen,
      { path: command.path, source: 'secondary_editor' },
      8_000,
    );
    await requestHostState();
  }

  function handleNotification(
    method: UiIpcRpcNotificationMethod,
    params: JsonObject,
  ): void {
    if (disposed) return;
    if (method === UI_IPC_RPC_NOTIFICATIONS.editorAreaChanged) {
      root.ownerDocument.documentElement.dataset.te2ActiveArea = params.area === 'secondary' ? 'secondary' : 'primary';
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.extensionContributionsChanged) {
      historicalView?.updatePreferences(historicalPreferences, true);
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.openStateChanged) {
      if (bootComplete && params.projectPath !== projectPath) return;
      ++stateReadEpoch;
      if (!bootComplete) pendingStateRefresh = true;
      else tabs.refreshOpenState(params);
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.fileTabsDecorationsChanged) {
      tabs.refreshDecorations(params);
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.preferencesChanged) {
      if (params.preferences !== undefined) {
        ++preferenceEpoch;
        historicalPreferences = params.preferences;
        applyMenuFontScale(params.preferences);
        historicalView?.updatePreferences(historicalPreferences);
      }
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.editorReady) {
      if (contentLifecycle.historical) return;
      editorReady = true;
      void publishPresentationReady();
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.editorSave) {
      void save();
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.hostActiveFileChanged) {
      ++stateReadEpoch;
      if (!bootComplete) {
        pendingStateRefresh = true;
        return;
      }
      const nextPath = secondaryEditorActivePath({
        clientForeground: asRecord(params.clientForeground),
        currentPath: stringValue(params.path),
      });
      const shouldClosePresentation = !!currentPath && !nextPath && params.secondaryContent == null;
      void applyHostState({
        activeProject: projectPath,
        clientForeground: { path: nextPath },
        secondaryContent: params.secondaryContent,
      }).then(() => {
        if (shouldClosePresentation && !closeInFlight && !panels?.populated()) void setMode('closed');
      }).catch((error: unknown) => setStatus(`Content unavailable: ${errorMessage(error)}`));
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.projectSwitching) {
      setStatus('Switching project…');
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.projectSwitched) {
      void requestHostState().then(() => {
        if (!contentLifecycle.historical) setStatus('');
      }).catch((error: unknown) => {
        console.warn('[second_editor] project state refresh failed', error);
      });
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.editorNotify) {
      const message = stringValue(params.message) || stringValue(params.text);
      if (message) host.toast(message);
    } else if (method === UI_IPC_RPC_NOTIFICATIONS.editorDiagnosticsCounts) {
      if (contentLifecycle.historical) return;
      const counts = renderDiagnosticIssuePills(issuesButtonEl, params);
      issuesButtonEl.disabled = counts.total === 0;
    }
  }

  const connection = createUiIpcRpcConnection({
    ...(options.rendererIdentity ? { query: codeTe2SocketQuery(options.rendererIdentity) } : {}),
    ensureSocketIoLoaded,
    onConnect: () => {
      if (disposed) return;
      if (bootComplete) historicalView?.updatePreferences(historicalPreferences, true);
      if (bootComplete) void requestHostState().catch((error: unknown) => {
        setStatus(`State unavailable: ${errorMessage(error)}`);
      });
    },
    onDisconnect: (reason) => setStatus(`Reconnecting${reason ? `: ${reason}` : '…'}`),
    onConnectError: (error) => {
      setStatus('Connection unavailable');
      console.warn('[second_editor] UI IPC connection failed', error);
    },
    onNotification: handleNotification,
  });

  const unsubscribePresentation = presentationBridge.onCommand((command) => {
    ++commandsInFlight;
    void handleNativeCommand(command).then(() => {
      if (disposed) return;
      if (command.type === 'open' && command.requestId) {
        presentationBridge.publishOpenResult(command.requestId, true, command.path);
      }
    }).catch((error: unknown) => {
      if (disposed) return;
      const message = errorMessage(error);
      if ((command.type === 'open' || command.type === 'history') && command.requestId) {
        presentationBridge.publishOpenResult(command.requestId, false, currentPath, message);
      }
      host.toast(message);
    }).finally(() => {
      --commandsInFlight;
      reloadWhenSettled();
    });
  });
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    tabs.dispose();
    ++stateReadEpoch;
    contentLifecycle.dispose();
    historicalView = null;
    unsubscribePresentation();
    inputBridgeCleanups.forEach((cleanup) => cleanup());
    disposeInlineEditorHost(editorFrame);
    connection.dispose();
    document.removeEventListener('click', onDocumentClick);
    window.removeEventListener('pagehide', dispose);
    options.signal?.removeEventListener('abort', dispose);
    root.remove();
  };
  window.addEventListener('pagehide', dispose, { once: true });
  options.signal?.addEventListener('abort', dispose, { once: true });

  menuButton.addEventListener('click', (event) => {
    event.stopPropagation();
    menu.hidden = !menu.hidden;
  });
  issuesButtonEl.addEventListener('click', () => {
    if (issuesButtonEl.disabled) return;
    void connection.request(
      UI_IPC_RPC_METHODS.hostEditorIssuesCommand,
      { action: 'next' },
      8_000,
    ).catch((error: unknown) => {
      console.warn('[second_editor] issue navigation failed', error);
    });
  });
  const onDocumentClick = (event: MouseEvent): void => {
    if (!menu.hidden && event.target instanceof Node && !menu.contains(event.target)) {
      menu.hidden = true;
    }
  };
  document.addEventListener('click', onDocumentClick);
  menu.addEventListener('click', (event) => {
    const action = event.target instanceof HTMLElement
      ? event.target.closest<HTMLElement>('[data-action]')?.dataset.action
      : '';
    if (!action) return;
    menu.hidden = true;
    if (action === 'save') void save();
    else if (action === 'save-as') void saveAs();
    else if (action === 'discard') void discardDraft();
    else if (action === 'history-find') void historicalView?.find().catch((error: unknown) => host.toast(errorMessage(error)));
    else if (action === 'history-copy') void historicalView?.copy().catch((error: unknown) => host.toast(errorMessage(error)));
  });
  root.querySelector('.te2-secondary-editor-close')?.addEventListener('click', () => {
    void closeSecondaryEditor();
  });
  root.querySelector('.te2-secondary-editor-collapse')?.addEventListener('click', () => {
    void setMode('collapsed');
  });
  root.querySelector('.te2-secondary-editor-expand')?.addEventListener('click', () => {
    void setMode('docked');
  });
  for (const action of ['minimize', 'toggle_maximize'] as const) {
    root.querySelector(`[data-native-window="${action}"]`)?.addEventListener('click', () => {
      void runtimeWindow().te2Electron?.controlDetachedSecondWindow?.(action).catch((error: unknown) => host.toast(errorMessage(error)));
    });
  }
  root.querySelector('.te2-secondary-editor-detach')?.addEventListener('click', () => {
    void setMode(currentMode === 'detached' ? 'docked' : 'detached');
  });

  try {
    await connection.connect();
    options.signal?.throwIfAborted();
    if (disposed) throw new Error('Second editor presentation disposed');
    const bootPreferenceEpoch = preferenceEpoch;
    const fullSnapshotReply = await connection.request(
      UI_IPC_RPC_METHODS.hostBootSnapshotGet,
      {},
      20_000,
    );
    const fullSnapshot = nestedRecord(fullSnapshotReply, 'snapshot');
    options.signal?.throwIfAborted();
    if (disposed) throw new Error('Second editor presentation disposed');
    const initialHostState = asRecord(fullSnapshot.host_state) as HostState;
    if (bootPreferenceEpoch !== preferenceEpoch) delete initialHostState.preferences;
    await applyHostState(initialHostState);
    if (replacementPending || disposed) return { dispose };
    // Historical-only frames hand working content back to their direct host.
    if (!inline && !contentLifecycle.historical
        && new URLSearchParams(window.location.search).get('te2_secondary_isolated') === '1') return { dispose };
    if (!contentLifecycle.historical) {
      await bootInlineEditorHost(editorFrame, {
        rendererIdentity: options.rendererIdentity,
        editorRole: 'secondary',
        ensureSocketIoLoaded,
        bootSnapshot: fullSnapshot,
      });
      // Presentation readiness is local renderer readiness. Waiting for the
      // backend editor-ready echo creates a cycle: the native/mobile host keeps
      // the requested file queued until this realm is ready, while this realm
      // cannot establish its model until that file command is delivered.
      editorReady = true;
      await publishPresentationReady();
    }
    bootComplete = true;
    // Facts during asynchronous cold boot are reconciled from a fresh snapshot.
    if (pendingStateRefresh) await requestHostState();
    return { dispose };
  } catch (error) { dispose(); throw error; }
}
