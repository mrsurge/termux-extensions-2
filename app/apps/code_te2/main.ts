import { isUnknownArray } from './src/rpc/value-types.ts';
import { localWordWrap } from './src/local-word-wrap.ts';
import { bindSuggestionMode } from './main_page/frontend/ui/suggestion-mode.ts';
// /data/data/com.termux/files/home/mrselect/app/apps/code_te2/main.ts
// app/apps/code_te2/main.ts
// Inline Monaco editor integration
import { initExplorerUI } from './src/explorer/app/bootstrap.ts';
import { dispatchExplorerNotification, refreshExplorer } from './src/explorer/app/public-api.ts';
import { createTerminalDrawer } from './main_page/frontend/host-terminal-drawer.ts';
import { initBranchMenu } from './main_page/frontend/host-git-branch-menu.ts';
// Hardcoded extension imports for now; will be dynamically loaded later.
import { initSidebarShortcuts } from './main_page/frontend/sidebar-shortcuts/runtime.ts';
import { createConsoleDrawer } from './main_page/frontend/host-console-drawer.ts';
import { createProblemsState } from './src/diagnostics/problems-panel.ts';
import { installDiagnosticsLatencyProbe } from './src/diagnostics/latency-probe.ts';
import { createExtensionActivityPanel } from './main_page/frontend/ui/extension-activity.ts';
import { installComparisonStatus } from './main_page/frontend/ui/comparison-status.ts';
import { createCodeInspectorPanel } from './main_page/frontend/ui/code-inspector.ts';
import { getConsoleBridgeStatus, initBuiltinConsoleBridge as initConsoleBridge } from './main_page/frontend/console_bridge.ts';
import { HOME_DIR, HOME_PREFIX, simplifyAbsolute, toAbsolute, parentDir, basename, formatDisplayPath, formatDisplayDirectory, detectLanguageFromFilename, setMenuChecked, FONT_SCALE_PRESETS, requireEl } from './main_page/frontend/core/utils.ts';
import { createAppContext } from './main_page/frontend/core/app-context.ts';
import { initVirtualKeyboardAdjustments } from './main_page/frontend/ui/virtual-keyboard.ts';
import { pickerAvailable as pickerUiAvailable, pickFileWithPicker, pickDirectoryWithPicker, pickSaveTargetWithPicker } from './main_page/frontend/io/picker-helpers.ts';
import { createPickerController } from './main_page/frontend/io/picker-controller.ts';
import { createJumpLineController } from './main_page/frontend/io/jump-line.ts';
import { createAdapterUiController } from './main_page/frontend/ui/adapter-ui.ts';
import { createFontScaleController } from './main_page/frontend/ui/font-scale.ts';
import { createSearchPanelController } from './main_page/frontend/ui/search-panel.ts';
import { createMenuCoreController } from './main_page/frontend/ui/menu-core.ts';
import { installBasicMenuActions } from './main_page/frontend/ui/menu-actions-basic.ts';
import { createEditorMenuActions } from './main_page/frontend/ui/editor-menu-actions.ts';
import { installDetachedMenuOwner } from './main_page/frontend/ui/detached-menubar.ts';
import { createRunProfilesModalController } from './main_page/frontend/ui/run-profiles-modal.ts';
import { installSimplePreferenceMenuActions } from './main_page/frontend/ui/menu-actions-preferences.ts';
import { installAdvancedMenuActions } from './main_page/frontend/ui/menu-actions-advanced.ts';
import { installPrefsSync } from './main_page/frontend/ui/prefs-sync.ts';
import { createFileTabsController } from './main_page/frontend/ui/file-tabs.ts';
import { installFileTabStyles } from './main_page/frontend/ui/file-tab-styles.ts';
import { isEditorInputOwner } from './monaco_editor/editor_input_owner.ts';
import { createPreferencesController } from './main_page/frontend/ui/preferences.ts';
import { createProjectSwitchController } from './main_page/frontend/ui/project-switch.ts';
import { createCacheIndicatorController } from './main_page/frontend/ui/cache-indicator.ts';
import { initDrawerAndShortcuts } from './main_page/frontend/ui/drawer-shortcuts.ts';
import { initPanelsAndDrawer } from './main_page/frontend/ui/panels-drawer.ts';
import { initSidebarShortcutsSafe } from './main_page/frontend/ui/sidebar-shortcuts-bootstrap.ts';
import { initResponsiveLayout } from './main_page/frontend/ui/layout-manager.ts';
import { createFileStatusController } from './main_page/frontend/ui/file-status.ts';
import { createSettingsBootstrap } from './main_page/frontend/ui/settings-bootstrap.ts';
import { createAutosaveModalController } from './main_page/frontend/ui/autosave-modal.ts';
import { configureProjectsModal, showProjectsDebugModal } from './main_page/frontend/ui/projects-debug-modal.ts';
import { initWatcherUI, drainPendingWatcherEvents, showWatcherLimitModal } from './main_page/frontend/ui/watcher-settings.ts';
import { createUiIpcConnections } from './main_page/frontend/connections/ui-ipc.ts';
import { createTerminalDestinationPreference, installTerminalDestinationSettings, resolveHostTerminalDestination } from './main_page/frontend/ui/terminal-destination-preference.ts';
import { EXPLORER_RPC_NOTIFICATIONS } from './src/explorer/rpc/contract.ts';
import { notifyExplorerRpc, requestExplorerRpc } from './src/explorer/rpc/client.ts';
import { ensureSocketIoLoaded, ensureVConsoleLoaded } from './main_page/frontend/connections/vendor-loaders.ts';
import { createSessionTelemetryController } from './main_page/frontend/boot/session-telemetry.ts';
import { createEditorStateController } from './main_page/frontend/boot/editor-state.ts';
import { createStateInitController } from './main_page/frontend/boot/state-init.ts';
import { createSaveSocketController } from './main_page/frontend/file-ops/save-socket.ts';
import { createSaveFlowController } from './main_page/frontend/file-ops/save-flow.ts';
import { createOpenFlowController } from './main_page/frontend/file-ops/open-flow.ts';
import { createRunFileController } from './main_page/frontend/file-ops/run-file.ts';
import { createApiClient } from './main_page/frontend/core/api-client.ts';
import { createHostChromeRuntime } from './main_page/frontend/host-chrome-runtime.ts';
import { createHostStateRuntime } from './main_page/frontend/host-state-runtime.ts';
import { createHostEditorEventsRuntime } from './main_page/frontend/host-editor-events-runtime.ts';
import { createHostSidebarRuntime } from './main_page/frontend/host-sidebar-runtime.ts';
import { installLayoutPresentation } from './main_page/frontend/layout-presentation.ts';
import { captureHostElements } from './main_page/frontend/host-elements.ts';
import { createHostUiPrefsRuntime } from './main_page/frontend/host-ui-prefs-runtime.ts';
import { createHostBootRuntime } from './main_page/frontend/host-boot-runtime.ts';
import {
  codeTe2ClientRoleFromLocation,
  resolveCodeTe2ClientIdentity,
} from './main_page/frontend/client-identity.ts';
import { bootSecondaryEditorRuntime, createPresentationBridge, type SecondaryCommand } from './main_page/frontend/secondary-editor-runtime.ts';
import { createMobileSecondaryEditorController } from './main_page/frontend/mobile-secondary-editor.ts';
import { configureCodeTe2SocketIdentity } from './src/rpc/socketio-topology.ts';
import { initResizeManager } from './main_page/frontend/host-resize-manager.ts';
import preparePage from './main_page/frontend/boot/prepare-page.ts';
import type { ProblemsPanelController } from './src/diagnostics/problems-panel.ts';
import type { OpenFileOptions } from './main_page/frontend/file-ops/open-flow.ts';
import { UI_IPC_RPC_METHODS, type UiIpcRpcMethod } from './src/ui_ipc/rpc_contract.ts';
import type { SidebarIpcRpcNotificationMethod } from './src/sidebar_ipc/rpc_contract.ts';

type UnknownRecord = Record<string, unknown>;

installDiagnosticsLatencyProbe();

interface HostApi {
  get: (path: string) => Promise<unknown>;
  post: (path: string, body: unknown) => Promise<unknown>;
  delete: (path: string) => Promise<unknown>;
  [key: string]: unknown;
}

interface HostBridge {
  toast: (message: string, kind?: unknown) => void;
  onBeforeExit: (cb: () => UnknownRecord) => void;
  setStartupInteraction?: (active: boolean) => void;
}

// The shared shell may retain its overlay until this initializer resolves.
export const managesStartupReveal = true;

export interface EditorViewState extends UnknownRecord {
  autoSave?: boolean;
  theme?: string;
  readOnly?: boolean;
  cursorStyle?: string;
}

interface EditorState extends UnknownRecord {
  activeProject?: string | null;
}

interface SessionState extends UnknownRecord {
  activeProject: string | null;
  currentPath: string | null;
  unsaved: boolean;
  lastSha256: string | null;
  updatedAt: string | null;
}

interface SaveFileOptions {
  isAutosave?: boolean;
  autosaveIdentity?: { project: string; path: string; modeRevision: number };
}

interface SidebarShortcutsLike {
  init?: () => unknown;
  hydrate?: () => unknown;
  setProjectRoot?: (projectPath: string) => unknown;
  applyUiPrefs?: (prefs: UnknownRecord) => unknown;
  getMentionTarget?: () => {
    clientId: string;
    hostId: string;
    presentationId: string;
  } | null;
  publishPresentationIdentities?: () => void;
}

interface ElectronSecondEditorBridge {
  setSecondEditorMode?(mode: ElectronSecondEditorMode): Promise<{ ok: true; presentation: ElectronSecondEditorPresentation }>;
  dockedEditorReady?: () => Promise<{ ok: true }>;
  openSecondEditor?: (
    projectPath: string,
    path: string,
    historyTicket?: string,
    directDock?: boolean,
  ) => Promise<{ ok: true; presentation: ElectronSecondEditorPresentation }>;
  syncSecondEditorProject?: (
    projectPath: string,
    directDock?: boolean,
  ) => Promise<{ ok: true; presentation: ElectronSecondEditorPresentation }>;
  placeSecondEditorSurface?: (
    bounds: { x: number; y: number; width: number; height: number },
    visible: boolean,
  ) => Promise<{ ok: true }>;
  setSecondEditorDockSize?: (
    dockSize: number,
  ) => Promise<{ ok: true; presentation: ElectronSecondEditorPresentation }>;
  onSecondEditorCommand?: (
    listener: (command: ElectronSecondEditorCommand) => void,
  ) => () => void;
}

type ElectronSecondEditorMode = 'closed' | 'docked' | 'collapsed' | 'detached';

interface ElectronSecondEditorPresentation {
  mode: ElectronSecondEditorMode;
  dockSize: number;
  detachedBounds: { x: number; y: number; width: number; height: number };
  maximized: boolean;
}

type ElectronSecondEditorCommand = {
  type: 'state';
  nativeDock?: boolean;
  projectPath: string;
  presentation: ElectronSecondEditorPresentation;
} | {
  type: 'open';
  projectPath: string;
  path: string;
};

interface ElectronSecondEditorWindow extends Window {
  te2Electron?: ElectronSecondEditorBridge;
}

type CacheIndicatorHandler = (info: unknown) => void;
type ExplorerRpcRequestMethod = Parameters<typeof requestExplorerRpc>[0];
type ExplorerRpcRequestPayload = Parameters<typeof requestExplorerRpc>[1];
type ExplorerRpcNotifyMethod = Parameters<typeof notifyExplorerRpc>[0];
type ExplorerRpcNotifyPayload = Parameters<typeof notifyExplorerRpc>[1];

function _isMobileLayout() {
  try {
    const root = document.querySelector('.fe-root');
    if (root && root.classList.contains('layout-mobile')) return true;
    if (root && root.classList.contains('layout-desktop')) return false;

    // Fallback for early boot / unexpected DOM state.
    const isDesktop = window.matchMedia('(min-width: 768px) and (orientation: landscape)').matches;
    return !isDesktop;
  } catch (_) {
    return true;
  }
}

function asUnknownRecord(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !isUnknownArray(value) ? (value as UnknownRecord) : {};
}

// ---- host/api contract (injected by framework) ----
/* global host, api */
export default async function initFileEditor(rootEl: HTMLElement, api: HostApi, host: HostBridge) {
  // Establish geometry before the first async identity/native bridge wait.
  // The shell keeps this measurable DOM inert behind its startup overlay.
  const identityReady = preparePage(rootEl);
  const appContext = createAppContext({ rootEl, api, host });
  window.__feAppContext = appContext;
  window.host = host;
  window.api = api;
  const clientRole = codeTe2ClientRoleFromLocation();
  const clientIdentity = await identityReady;
  configureCodeTe2SocketIdentity({ ...clientIdentity, clientRole });
  if (clientRole === 'secondary') {
    await bootSecondaryEditorRuntime(rootEl, host);
    return;
  }
  const clientId = clientIdentity.clientInstanceId;
  const wrap = localWordWrap(clientId);
  const terminalDestinationPreference = createTerminalDestinationPreference(clientId);
  let problemsPanel: ProblemsPanelController = createProblemsState();
  let editorViewState: EditorViewState | null = null; // Projected from the host RPC state snapshot
  let cachedProjectRoot: string | null = null;
  let currentPath = '';
  let currentPathExists = false;
  let unsaved = false;
  let restoredSessionActive = false;
  let lastPickerPath = HOME_DIR;
  let lastSha256: string | null = null;
  let renderRunProfileState = (): void => {};
  // `explorer:event` may arrive before helper functions are defined; keep a stable symbol.
  // This is NOT a suppression: we queue the latest indicator payload and replay it once
  // the real implementation is installed.
  let applyCacheIndicator: CacheIndicatorHandler = function (info: unknown) {
    try {
      window.__fePendingCacheIndicator = info;
    } catch (_) {}
  };
  function dispatchHostOpenStateProjection(state: UnknownRecord, source: string): void {
    const openState = asUnknownRecord(state.openState);
    const clientForeground = asUnknownRecord(state.clientForeground);
    const foregroundPath = typeof clientForeground.path === 'string' && clientForeground.path
      ? clientForeground.path
      : typeof state.currentPath === 'string' && state.currentPath
        ? state.currentPath
        : null;
    const projectPath = typeof openState.projectPath === 'string' && openState.projectPath ? openState.projectPath : typeof state.activeProject === 'string' && state.activeProject ? state.activeProject : null;
    const openStatePayload: UnknownRecord = {
      ...openState,
      source,
    };
    if (isUnknownArray(clientForeground.editorPlacement)) {
      throw new Error('Invalid editor placement projection');
    }
    if (clientForeground.editorPlacement && typeof clientForeground.editorPlacement === 'object') {
      openStatePayload.editorPlacement = clientForeground.editorPlacement;
    }
    if (projectPath) openStatePayload.projectPath = projectPath;
    window.dispatchEvent(
      new CustomEvent('code-te2:open-state-changed', {
        detail: openStatePayload,
      }),
    );
    window.dispatchEvent(
      new CustomEvent('code-te2:active-file-changed', {
        detail: {
          path: foregroundPath,
          clientForeground: {
            ...clientForeground,
            path: foregroundPath,
          },
          openState: openStatePayload,
          source,
        },
      }),
    );
  }

  let sidebarShortcuts: SidebarShortcutsLike | null = null;
  const uiIpcConnections = createUiIpcConnections({
    ensureSocketIoLoaded,
    initConsoleBridge,
    getClientId: () => clientId,
    onTerminalDestination: async (params) => {
      let destination: 'drawer' | 'sidebar' | null = null;
      try { destination = await resolveHostTerminalDestination(terminalDestinationPreference, message => host.toast(message)); }
      catch (error) { host.toast(String(error)); }
      try {
        await uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostTerminalDestination, {
          requestId: params.requestId, destination,
        }, 45_000);
      } catch (error) { host.toast(String(error)); }
    },
    getConsoleWorkerId: () => clientIdentity.consoleWorkerId,
    onHostStateResync: async () => {
      const state = await editorStateController.syncEditorState(true);
      if (state) dispatchHostOpenStateProjection(state, 'ui_ipc_host_state_resync');
      fileTabsController.broadcastOpenState(state);
    },
    onSidebarConnected: () => {
      sidebarShortcuts?.publishPresentationIdentities?.();
    },
  });
  function _requestSidebarUiControl(method: UiIpcRpcMethod, payload?: unknown) {
    uiIpcConnections.requestSidebarUiControl(method, asUnknownRecord(payload));
  }
  function _emitSidebarRpcNotification(method: SidebarIpcRpcNotificationMethod, payload?: unknown) {
    uiIpcConnections.emitSidebarRpcNotification(method, asUnknownRecord(payload));
  }
  function connectSidebarIPC() {
    uiIpcConnections.connectSidebarIPC();
  }

  function connectUIIPC() {
    return uiIpcConnections.connectUIIPC();
  }

  const hostElements = captureHostElements(requireEl);
  const {
    cacheStateBadge,
    container,
    editorFrameEl,
    secondaryEditorHost,
    root,
    sidebarDrawerEl,
    issuesBadgesEl,
    statusEl,
    menuFileBtn,
    menuFileDD,
    menuEditBtn,
    menuEditDD,
    menuEditorBtn,
    menuEditorDD,
    menuViewBtn,
    menuViewDD,
    fileTabsViewport,
    fileTabsTrack,
    runActiveBtn,
    stopRunProfilesBtn,
    miNew,
    miOpen,
    miSave,
    miSaveAs,
    miClose,
    miOpenSecondWindow,
    miQuit,
    miRunProfiles,
    miInstallPagePreview,
    miDebugProjects,
    miUndo,
    miRedo,
    miCut,
    miCopy,
    miPaste,
    miSelectAll,
    miToggleLines,
    miToggleSyntax,
    miToggleCloseBrackets,
    miToggleAutocomplete,
    miToggleInlayHints,
    miToggleShading,
    miToggleIndentGuides,
    miToggleWrap,
    miToggleAutosave,
    miToggleDiffs,
    miToggleDraftDiffs,
    miToggleColorPicker,
    miToggleReadonly,
    miToggleStickyScroll,
    miTrackAgentSidebarEdits,
    miFind,
    miGoto,
    miExportDiagnostics,
    miEditorSettings,
    miToggleMinimap,
    editorSettingsModal,
    editorSettingsClose,
    editorSettingsConsoleWorkerId,
    editorSettingsExtStrip,
    editorSettingsExtSummary,
    editorSettingsThemeStrip,
    editorSettingsThemeSummary,
    editorThemesModal,
    editorThemesClose,
    editorThemesList,
    editorExtManagerModal,
    editorExtManagerClose,
    editorExtManagerInstallBtn,
    editorExtManagerList,
    extCustomSettingsInput,
    extCustomSettingsSave,
    extConfigModal,
    extConfigTitle,
    extConfigClose,
    extConfigForm,
    extConfigCancel,
    extConfigSave,
  } = hostElements;
  Object.assign(appContext.elements, {
    cacheStateBadge,
    container,
    editorFrame: editorFrameEl,
    root,
    sidebarDrawerEl,
  });
  const electronSecondEditor = (window as ElectronSecondEditorWindow).te2Electron;
  const secondContainer = requireEl('#second-editor-container');
  const mobileSecondEditor = createMobileSecondaryEditorController({
    root,
    desktopHost: secondaryEditorHost,
    container: secondContainer,
    electronMode: electronSecondEditor?.dockedEditorReady ? electronSecondEditor.setSecondEditorMode : undefined,
    tab: document.querySelector<HTMLButtonElement>('#drawer-tab-second-window'),
    toast: (message) => host.toast(message),
  });
  window.addEventListener('pagehide', () => mobileSecondEditor.destroy(), { once: true });

  const hostChromeRuntime = createHostChromeRuntime({
    issuesBadgesEl,
    basename,
    toAbsolute,
    homeDir: HOME_DIR,
    getCurrentPath: () => currentPath,
    getCachedProjectRoot: () => cachedProjectRoot,
    getProblemsDetail: () => problemsPanel.getDetail(),
    pickerAvailable: () => pickerController.pickerAvailable(),
    saveFileWithPicker: async (options) => window.teFilePicker?.saveFile(options) ?? null,
    requestDiagnosticsExport: (payload) => uiIpcConnections.requestBackendDiagnosticsExport(payload),
    getClientId: () => clientId,
    requestBackendEditorIssuesCommand: (payload) => uiIpcConnections.requestBackendEditorIssuesCommand(payload),
    toast: (message, kind) => host.toast(message, kind),
    confirm: (message) => window.teUI.dialog.confirm(message),
  });
  const { formatFileNameDisplay, setIssuesButtonsEnabled, exportDiagnosticsToFile } = hostChromeRuntime;
  function _applyHostActivePath(filePath: unknown) {
    const normalizedPath = typeof filePath === 'string' && filePath ? filePath : '';
    if (!normalizedPath) return;

    try {
      currentPath = normalizedPath;
    } catch (_) {}
    try {
      currentPathExists = true;
    } catch (_) {}
    try {
      const trimmed = normalizedPath.replace(/\/+$/, '');
      const idx = trimmed.lastIndexOf('/');
      lastPickerPath = idx > 0 ? trimmed.slice(0, idx) : '/';
    } catch (_) {}
    try {
      if (problemsPanel.setActiveFile) problemsPanel.setActiveFile(normalizedPath);
    } catch (_) {}

    updatePathDisplay();
    renderRunProfileState();
  }

  function _setHostCurrentPathOnly(path: unknown) {
    if (typeof path === 'string' && path) {
      _applyHostActivePath(path);
      return;
    }
    try {
      currentPath = '';
    } catch (_) {}
  }
  hostChromeRuntime.install();
  const hostStateRuntime = createHostStateRuntime({
    updateLspSpinner: () => {
      const ui = window.__feAdapterUi;
      if (ui && typeof ui.updateLspSpinner === 'function') {
        ui.updateLspSpinner();
      }
    },
    applyActiveFilePath: (filePath) => _applyHostActivePath(filePath),
    clearActiveFilePath: () => {
      currentPath = '';
      currentPathExists = false;
      lastSha256 = null;
      setIssuesButtonsEnabled(false);
      if (runActiveBtn) {
        runActiveBtn.disabled = true;
        runActiveBtn.title = 'Open a file to enable play';
      }
      renderRunProfileState();
    },
    log: (...args) => console.log(...args),
  });
  hostStateRuntime.install();
  const hostEditorEventsRuntime = createHostEditorEventsRuntime({
    applyCacheIndicator: (info) => applyCacheIndicator(info),
    triggerExternalRefresh: (path) => triggerExternalRefresh(path),
    applyAutosavePreference: (autoSave) => {
      if (!editorViewState || typeof editorViewState !== 'object') editorViewState = {};
      editorViewState.autoSave = autoSave;
      preferencesController.applyStateToMenus(editorViewState);
    },
    setLastSha256: (sha) => {
      lastSha256 = sha;
    },
    getCurrentPath: () => currentPath || null,
    getRestoredSessionActive: () => !!restoredSessionActive,
    setRestoredSessionActive: (flag) => {
      restoredSessionActive = !!flag;
    },
    setRestoredSessionPath: () => {},
    issuesBadgesEl,
    setIssuesButtonsEnabled: (enabled) => setIssuesButtonsEnabled(enabled),
    toast: (message, timeoutMs) => host.toast(message, timeoutMs),
    log: (...args) => console.log(...args),
    warn: (...args) => console.warn(...args),
  });
  hostEditorEventsRuntime.install();
  function ensureEditorFrameReady() {
    return hostEditorEventsRuntime.ensureEditorFrameReady();
  }
  function _awaitEditorOpen(requestId: string, path: string, timeoutMs?: number) {
    return hostEditorEventsRuntime.awaitEditorOpen(requestId, path, timeoutMs);
  }

  const refreshTerminalDestinationSettings = installTerminalDestinationSettings(
    hostElements.editorSettingsTerminalDestination, terminalDestinationPreference,
    message => host.toast(message),
  );
  createSettingsBootstrap({
    refreshTerminalDestinationSettings,
    els: {
      settingsModal: editorSettingsModal,
      settingsClose: editorSettingsClose,
      settingsConsoleWorkerId: editorSettingsConsoleWorkerId,
      settingsClientIdentity: hostElements.editorSettingsClientIdentity,
      settingsClientCopy: hostElements.editorSettingsClientCopy,
      settingsClientReset: hostElements.editorSettingsClientReset,
      menuEditorSettings: miEditorSettings,
      extManagerModal: editorExtManagerModal,
      extManagerClose: editorExtManagerClose,
      settingsExtStrip: editorSettingsExtStrip,
      themesModal: editorThemesModal,
      themesClose: editorThemesClose,
      themesList: editorThemesList,
      settingsThemeStrip: editorSettingsThemeStrip,
      settingsThemeSummary: editorSettingsThemeSummary,
      settingsCursorStyle: hostElements.editorSettingsCursorStyle,
      extConfigModal,
      extConfigTitle,
      extConfigForm,
      extConfigClose,
      extConfigCancel,
      extConfigSave,
      extManagerInstallBtn: editorExtManagerInstallBtn,
      extCustomSettingsInput,
      extCustomSettingsSave,
      extSummary: editorSettingsExtSummary,
      extManagerList: editorExtManagerList,
    },
    closeAllMenus,
    getEditorViewState: () => editorViewState,
    getUiPrefs: () => hostUiPrefsRuntime.latestSnapshot(),
    setEditorTheme: (themeId: string) => {
      editorViewState = editorViewState || {};
      editorViewState.theme = themeId;
    },
    updatePreference: (key: string, value: unknown) => preferencesController.updatePreference(key, value),
    pickerAvailable: () => pickerController.pickerAvailable(),
    pickFile: (startPath?: string) => pickFile(startPath),
    getStartPath: () => lastPickerPath || HOME_DIR,
    busRequest: (method: ExplorerRpcRequestMethod, payload: ExplorerRpcRequestPayload, timeoutMs?: number) => requestExplorerRpc(method, payload, timeoutMs),
    busNotify: (method: ExplorerRpcNotifyMethod, payload: ExplorerRpcNotifyPayload) => notifyExplorerRpc(method, payload),
    reloadEditorFrame: _reloadEditorFrame,
    getConsoleWorkerId: () => {
      const status = getConsoleBridgeStatus();
      return typeof status.workerId === 'string' ? status.workerId : null;
    },
    getClientIdentity: () => clientIdentity,
    resetClientIdentity: async () => {
      await uiIpcConnections.requestUiIpc(
        UI_IPC_RPC_METHODS.hostExtensionWebviewClientStateReset,
        { clientInstanceId: clientIdentity.clientInstanceId },
        10_000,
      );
      await resolveCodeTe2ClientIdentity({ reset: true, role: 'primary' });
      window.location.reload();
    },
    toast: (msg: string, ms?: number) => host.toast(msg, ms),
    requestThemeCatalog: () => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostThemesList),
    requestLanguageBackendSet: (mode: 'code-server' | 'web-workers') =>
      uiIpcConnections.requestBackendLanguageBackendSet({ mode }),
  });

  function shouldUseLocalKeyboardViewportAdjustments() {
    try {
      return document.documentElement?.dataset?.shellMode !== 'mobile-tab';
    } catch (_) {
      return true;
    }
  }

  if (shouldUseLocalKeyboardViewportAdjustments()) {
    initVirtualKeyboardAdjustments({
      root,
    });
  }

  // ---------- Session telemetry ----------
  async function fetchPersistedSessionState(): Promise<UnknownRecord | null> {
    return sessionTelemetry.fetchPersistedSessionState();
  }

  function seedPersistedSessionState(snapshot: UnknownRecord | null): UnknownRecord | null {
    return sessionTelemetry.seedPersistedSessionState(snapshot);
  }

  function initSessionStateContext(serverState: UnknownRecord | null): void {
    sessionTelemetry.initSessionStateContext(serverState);
  }

  function queueSessionStateUpdate(partial: UnknownRecord | null = null): void {
    sessionTelemetry.queueSessionStateUpdate(partial);
  }

  async function flushSessionState(force = false): Promise<unknown> {
    return sessionTelemetry.flushSessionState(force);
  }

  function syncSessionPath(extra: UnknownRecord = {}): void {
    sessionTelemetry.syncSessionPath(extra);
  }

  const fontScaleController = createFontScaleController({
    presets: FONT_SCALE_PRESETS,
    updatePreference: (key: string, value: unknown) => preferencesController.updatePreference(key, value),
    toast: (msg: string, kind?: unknown) => host.toast(msg, kind),
  });
  function applyFontScale(scale: number): void {
    fontScaleController.applyFontScale(scale);
  }

  // ---------- Editor state ----------
  // Preferences are managed by backend; frontend displays state only (no caching)

  let editorState: EditorState | null = null;
  let branchMenuHandle: ReturnType<typeof initBranchMenu> | null = null;
  function buildSidebarMentionPayload(payload: UnknownRecord): UnknownRecord {
    const target = sidebarShortcuts?.getMentionTarget?.();
    if (!target) {
      throw new Error('Select an agent conversation before mentioning content');
    }
    return { ...payload, target };
  }
  const hostUiPrefsRuntime = createHostUiPrefsRuntime({
    getSidebarShortcuts: () => sidebarShortcuts,
    warn: (...args) => console.warn(...args),
  });
  const hostSidebarRuntime = createHostSidebarRuntime({
    toast: (message) => host.toast(message),
    drawerEl: sidebarDrawerEl,
    toggleButtonEl: document.getElementById('fe-agent-toggle'),
    closeButtonEl: document.getElementById('agent-close'),
    emitSidebarRpcNotification: _emitSidebarRpcNotification,
  });
  hostSidebarRuntime.install();
  let sessionState: SessionState = {
    activeProject: null,
    currentPath: null,
    unsaved: false,
    lastSha256: null,
    updatedAt: null,
  };
  const sessionTelemetry = createSessionTelemetryController({
    requestState: () => uiIpcConnections.requestBackendEditorStateGet(),
    updateSession: (payload) => uiIpcConnections.requestBackendSessionUpdate(payload),
    getActiveProjectFallback: () => cachedProjectRoot || (editorState && editorState.activeProject) || null,
    getCurrentPath: () => currentPath || null,
    getLastSha256: () => lastSha256,
    getUnsaved: () => !!unsaved,
  });
  sessionState = sessionTelemetry.sessionState;
  let externalRefreshInProgress = false;

  function resetActiveFileState({ resetPicker = false }: { resetPicker?: boolean } = {}) {
    currentPath = '';
    currentPathExists = false;
    if (resetPicker) lastPickerPath = HOME_DIR;
    lastSha256 = null;
    markUnsaved(false);
    updatePathDisplay();
    syncSessionPath();
  }

  hostUiPrefsRuntime.installWindowHook();
  hostUiPrefsRuntime.drainPendingUiPrefs();

  const saveSocketController = createSaveSocketController({
    requestBackendFileSave: (payload) => uiIpcConnections.requestBackendFileSave(payload),
  });

  // ── Adapter dropdown (context menu on status indicator) ──────────────
  window.addEventListener('code-te2:project-switching', () => {
    if (editorViewState) editorViewState.autoSave = false;
  });
  const adapterUi = createAdapterUiController({
    closeAllMenus: () => menuCoreController.closeAllMenus(),
    spinnerSetStep: (msg: string) => hostStateRuntime.spinnerSetStep(msg),
    setWorkbenchAdapterState: ({ readyOk, connecting }: { readyOk?: boolean; connecting?: Promise<boolean> | null }) => {
      hostStateRuntime.setWorkbenchAdapterState({
        readyOk: !!readyOk,
        connecting: connecting instanceof Promise ? connecting : null,
      });
    },
    toast: (msg: string, ms?: number) => host.toast(msg, ms),
  });
  window.__feAdapterUi = adapterUi;

  async function _requestAdapterRestart() {
    return adapterUi.requestAdapterRestart();
  }

  function _reloadEditorFrame() {
    adapterUi.reloadEditorFrame();
  }

  window.__codeTe2HandleLspStatusUpdate = adapterUi.handleLspStatusUpdate;

  async function triggerExternalRefresh(path: string) {
    if (externalRefreshInProgress) return;
    externalRefreshInProgress = true;
    try {
      console.log('[WATCHER] External edit detected; reloading', path);
      await openFile(path, { forceRefresh: true });
    } catch (err) {
      console.error('Failed to refresh after external edit:', err);
    } finally {
      externalRefreshInProgress = false;
    }
  }

  function markUnsaved(flag: boolean) {
    const next = !!flag;
    cacheStateBadge.dataset.state = next ? cacheStateBadge.dataset.state || '' : '';
    unsaved = next;
    syncSessionPath();
  }

  // ---------- API helpers ----------
  const apiClient = createApiClient(api);
  async function apiGet(path: string): Promise<unknown> {
    return apiClient.apiGet(path);
  }
  async function apiPost(path: string, body: UnknownRecord = {}): Promise<unknown> {
    return apiClient.apiPost(path, body);
  }

  // Live draft/autosave propagation is handled by the dedicated editor Socket.IO channel.
  const searchPanelController = createSearchPanelController({
    getCurrentPath: () => currentPath || null,
    getProjectRoot: () => cachedProjectRoot || null,
    requestBackendEditorFind: (payload: UnknownRecord) => uiIpcConnections.requestBackendEditorFind(payload),
    toast: (msg: string) => host.toast(msg),
  });

  // ---------- Unified Preference Management (Backend as Single Source of Truth) ----------
  const preferencesController = createPreferencesController({
    getWrapDefault: seed => wrap.value(null, seed),
    getProject: () => cachedProjectRoot,
    requestBackendEditorStateGet: () => uiIpcConnections.requestBackendEditorStateGet(),
    requestBackendEditorPreferenceUpdate: (payload: UnknownRecord) => uiIpcConnections.requestBackendEditorPreferenceUpdate(payload),
    getClientId: () => null,
    setEditorViewState: (state: EditorViewState | null) => {
      editorViewState = state;
    },
    setMenuChecked,
    applyFontScale: (scale: number) => applyFontScale(scale),
    getMenuItems: () => ({
      miToggleLines,
      miToggleSyntax,
      miToggleCloseBrackets,
      miToggleAutocomplete,
      miToggleInlayHints,
      miToggleShading,
      miToggleIndentGuides,
      miToggleWrap,
      miToggleAutosave,
      miToggleDiffs,
      miToggleDraftDiffs,
      miToggleColorPicker,
      miToggleReadonly,
      miToggleMinimap,
      miToggleStickyScroll,
      miTrackAgentSidebarEdits,
    }),
  });

  installPrefsSync({
    apply: (payload: unknown) => preferencesController.applyPreferencesChangedPayload(payload),
  });

  document.documentElement.dataset.te2SecondEditor = (
    typeof electronSecondEditor?.openSecondEditor === 'function'
    || mobileSecondEditor.supported
  ) ? 'true' : 'false';
  let lastSecondaryProjectSync = '';
  let pendingSecondaryProjectSync = '';
  let secondaryProjectSyncing = '';
  let secondaryAdapterReady = false;
  let secondaryEditorPresentation: ElectronSecondEditorPresentation = {
    mode: 'closed',
    dockSize: 480,
    detachedBounds: { x: 0, y: 0, width: 0, height: 0 },
    maximized: false,
  };
  let secondaryPlacementFrame = 0;
  let dockController: AbortController | null = null;
  let dockProject = '';
  let dispatchDockCommand: ((command: SecondaryCommand) => void) | null = null;
  let dockState: Extract<SecondaryCommand, { type: 'state' }> | null = null;
  function syncDockMode(): void {
    if (!dockState) return;
    const collapsedDrawer = dockState.presentation.mode === 'collapsed' && root.classList.contains('layout-mobile');
    dispatchDockCommand?.(collapsedDrawer
      ? { ...dockState, presentation: { ...dockState.presentation, mode: 'docked' } } : dockState);
  }

  function stopDock(): void {
    dockController?.abort();
    dockController = null;
    dispatchDockCommand = null;
    if (electronSecondEditor?.dockedEditorReady) secondContainer.replaceChildren();
  }

  function reconcileDock(command: Extract<SecondaryCommand, { type: 'state' }>): void {
    const ready = electronSecondEditor?.dockedEditorReady;
    if (!ready) return;
    dockState = command;
    if (!secondaryEditorEmbedded() || command.nativeDock) { stopDock(); return; }
    if (dockController && dockProject === command.projectPath) {
      syncDockMode();
      return;
    }
    stopDock();
    dockProject = command.projectPath;
    const controller = new AbortController();
    dockController = controller;
    void resolveCodeTe2ClientIdentity({ role: 'secondary' }).then(identity => {
      controller.signal.throwIfAborted();
      return bootSecondaryEditorRuntime(secondContainer, host, {
        signal: controller.signal,
        rendererIdentity: { ...identity, clientRole: 'secondary' },
        presentationBridge: {
          ...createPresentationBridge(),
          async setMode(mode) {
            if (mode === 'collapsed' && root.classList.contains('layout-mobile')) {
              mobileSecondEditor.collapseDrawer();
              return { ...secondaryEditorPresentation, mode: 'docked' };
            }
            return (await electronSecondEditor.setSecondEditorMode!(mode)).presentation;
          },
          ready: async () => { controller.signal.throwIfAborted(); await ready(); },
          onCommand(listener) {
            dispatchDockCommand = listener;
            syncDockMode();
            return () => { if (dispatchDockCommand === listener) dispatchDockCommand = null; };
          },
        },
        reloadPresentation() {
          if (controller.signal.aborted || !dockState) return;
          stopDock();
          reconcileDock(dockState);
        },
      });
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      stopDock();
      host.toast(`Second editor failed: ${String(error)}`);
    });
  }

  function secondaryEditorEmbedded(): boolean {
    return secondaryEditorPresentation.mode === 'docked'
      || secondaryEditorPresentation.mode === 'collapsed';
  }

  function publishSecondaryEditorPlacement(
    visibleOverride?: boolean,
    immediate = false,
  ): void {
    if ((electronSecondEditor?.dockedEditorReady && !dockState?.nativeDock)
        || typeof electronSecondEditor?.placeSecondEditorSurface !== 'function') return;
    if (secondaryPlacementFrame) window.cancelAnimationFrame(secondaryPlacementFrame);
    const publish = () => {
      secondaryPlacementFrame = 0;
      const rect = (electronSecondEditor.dockedEditorReady ? secondContainer : secondaryEditorHost).getBoundingClientRect();
      const sidebarResizeHandle = root.querySelector<HTMLElement>('.resize-handle--agent');
      const sidebarResizeRect = sidebarResizeHandle?.getBoundingClientRect();
      const sidebarResizeOverlap = sidebarResizeRect && sidebarResizeRect.width > 0
        ? Math.max(
          0,
          Math.min(rect.right, sidebarResizeRect.right)
            - Math.max(rect.left, sidebarResizeRect.left),
        )
        : 0;
      const visible = visibleOverride ?? (
        secondaryEditorEmbedded()
        && !(root.querySelector('.terminal-drawer.open.fullscreen') && !secondContainer.closest('.terminal-drawer.open.fullscreen'))
        && (root.classList.contains('layout-desktop') || (!!electronSecondEditor.dockedEditorReady &&
            !!secondContainer.closest('.terminal-drawer.open') && !secondContainer.hidden))
        && document.visibilityState !== 'hidden'
        && rect.width > 0
        && rect.height > 0
      );
      void electronSecondEditor.placeSecondEditorSurface?.({
        x: rect.left,
        y: rect.top,
        // A sibling native WebContentsView always paints above page CSS. Keep
        // the Sidebar resize handle's translated overlap outside this view so
        // its existing DOM z-index can receive the initial pointer event.
        width: Math.max(0, rect.width - sidebarResizeOverlap),
        height: rect.height,
      }, visible).catch((error: unknown) => {
        console.warn('[second_editor] native placement failed', error);
      });
    };
    if (immediate) {
      publish();
    } else {
      secondaryPlacementFrame = window.requestAnimationFrame(publish);
    }
  }

  function applySecondaryEditorPresentation(
    presentation: ElectronSecondEditorPresentation,
  ): void {
    secondaryEditorPresentation = presentation;
    mobileSecondEditor.nativePresentation(presentation.mode);
    if (!electronSecondEditor?.dockedEditorReady) {
      root.classList.toggle('te2-secondary-editor-docked', presentation.mode === 'docked');
      root.classList.toggle('te2-secondary-editor-collapsed', presentation.mode === 'collapsed');
    }
    root.style.setProperty(
      '--secondary-editor-dock-size',
      `${Math.max(200, Math.min(1200, Number(presentation.dockSize) || 480))}px`,
    );
    publishSecondaryEditorPlacement();
  }

  const secondaryPlacementResizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => publishSecondaryEditorPlacement())
    : null;
  secondaryPlacementResizeObserver?.observe(root);
  secondaryPlacementResizeObserver?.observe(secondaryEditorHost);
  secondaryPlacementResizeObserver?.observe(secondContainer);
  const secondaryPlacementMutationObserver = typeof MutationObserver === 'function'
    ? new MutationObserver(() => { syncDockMode(); publishSecondaryEditorPlacement(); })
    : null;
  secondaryPlacementMutationObserver?.observe(root, {
    attributes: true,
    attributeFilter: ['class', 'style'],
  });
  secondaryPlacementMutationObserver?.observe(secondContainer, { attributes: true, attributeFilter: ['hidden'] });
  const bottomDrawer = root.querySelector('#terminal-drawer');
  if (bottomDrawer) secondaryPlacementMutationObserver?.observe(bottomDrawer, { attributes: true, attributeFilter: ['class'] });
  const secondarySidebarDrawer = root.querySelector('#agent-drawer');
  if (secondarySidebarDrawer) {
    secondaryPlacementMutationObserver?.observe(secondarySidebarDrawer, {
      attributes: true,
      attributeFilter: ['class'],
    });
  }
  const handleSecondaryPlacementChange = () => publishSecondaryEditorPlacement();
  const handleSecondaryResizeEnd = (event: Event) => {
    const detail = event instanceof CustomEvent && event.detail && typeof event.detail === 'object'
      ? event.detail as { dockSize?: unknown }
      : {};
    const dockSize = Number(detail.dockSize);
    void (async () => {
      try {
        if (
          Number.isFinite(dockSize)
          && typeof electronSecondEditor?.setSecondEditorDockSize === 'function'
        ) {
          const result = await electronSecondEditor.setSecondEditorDockSize(dockSize);
          applySecondaryEditorPresentation(result.presentation);
        }
      } catch (error) {
        host.toast(`Second window resize failed: ${(error as Error)?.message || String(error)}`);
      } finally {
        publishSecondaryEditorPlacement();
      }
    })();
  };
  window.addEventListener('resize', handleSecondaryPlacementChange);
  window.addEventListener('code-te2:pane-bounds-changed', handleSecondaryPlacementChange);
  window.addEventListener('code-te2:secondary-editor-resize-end', handleSecondaryResizeEnd);
  document.addEventListener('visibilitychange', handleSecondaryPlacementChange);
  const unsubscribeSecondEditorCommands = electronSecondEditor?.onSecondEditorCommand?.(
    (command) => {
      if (command.type === 'state') {
        dockState = command;
        applySecondaryEditorPresentation(command.presentation);
        reconcileDock(command);
      } else {
        dispatchDockCommand?.(command);
      }
    },
  );
  const handleSecondaryAdapterState = (event: Event) => {
    const detail = event instanceof CustomEvent && event.detail && typeof event.detail === 'object'
      ? event.detail as { status?: unknown }
      : {};
    secondaryAdapterReady = detail.status === 'ready';
    if (secondaryAdapterReady && pendingSecondaryProjectSync) {
      void syncSecondEditorProject(pendingSecondaryProjectSync);
    }
  };
  const revealSecondaryDrawer = () => mobileSecondEditor.nativePresentation(secondaryEditorPresentation.mode, true);
  window.addEventListener('code-te2:reveal-secondary-drawer', revealSecondaryDrawer);
  window.addEventListener('code-te2:adapter-state', handleSecondaryAdapterState);
  window.addEventListener('pagehide', () => {
    if (secondaryPlacementFrame) window.cancelAnimationFrame(secondaryPlacementFrame);
    secondaryPlacementResizeObserver?.disconnect();
    secondaryPlacementMutationObserver?.disconnect();
    unsubscribeSecondEditorCommands?.();
    window.removeEventListener('code-te2:reveal-secondary-drawer', revealSecondaryDrawer);
    stopDock();
    window.removeEventListener('resize', handleSecondaryPlacementChange);
    window.removeEventListener('code-te2:pane-bounds-changed', handleSecondaryPlacementChange);
    window.removeEventListener('code-te2:secondary-editor-resize-end', handleSecondaryResizeEnd);
    window.removeEventListener('code-te2:adapter-state', handleSecondaryAdapterState);
    document.removeEventListener('visibilitychange', handleSecondaryPlacementChange);
    publishSecondaryEditorPlacement(false, true);
  }, { once: true });

  async function syncSecondEditorProject(path: string | null): Promise<void> {
    const projectPath = String(path || '').trim();
    if (projectPath) pendingSecondaryProjectSync = projectPath;
    const webWorkersEnabled = hostUiPrefsRuntime.latestSnapshot()?.webWorkersEnabled === true;
    if (
      !projectPath
      || typeof electronSecondEditor?.syncSecondEditorProject !== 'function'
    ) return;
    if (!webWorkersEnabled && !secondaryAdapterReady) return;
    if (
      projectPath === lastSecondaryProjectSync
      || projectPath === secondaryProjectSyncing
    ) return;
    secondaryProjectSyncing = projectPath;
    try {
      const result = await electronSecondEditor.syncSecondEditorProject(projectPath, !!electronSecondEditor.dockedEditorReady);
      lastSecondaryProjectSync = projectPath;
      if (pendingSecondaryProjectSync === projectPath) {
        pendingSecondaryProjectSync = '';
      }
      applySecondaryEditorPresentation(result.presentation);
    } catch (error) {
      console.warn('[second_editor] project synchronization failed', error);
    } finally {
      secondaryProjectSyncing = '';
      if (
        pendingSecondaryProjectSync
        && pendingSecondaryProjectSync !== projectPath
      ) {
        void syncSecondEditorProject(pendingSecondaryProjectSync);
      }
    }
  }

  async function openInSecondWindow(targetPath = currentPath, historyTicket?: string, onOpened?: () => Promise<void>): Promise<void> {
    const electronAvailable = typeof electronSecondEditor?.openSecondEditor === 'function';
    if (!electronAvailable && !mobileSecondEditor.supported) {
      host.toast('A second editor window is unavailable in this client');
      return;
    }
    if (!cachedProjectRoot || (!targetPath && !historyTicket)) {
      host.toast('Open a project file before opening a second window');
      return;
    }
    try {
      if (!historyTicket && hostUiPrefsRuntime.latestSnapshot()?.webWorkersEnabled !== true) {
        const ready = secondaryAdapterReady
          || await hostStateRuntime.ensureWorkbenchAdapterReady();
        if (!ready) {
          host.toast('The extension host is not ready for a second editor window');
          return;
        }
        secondaryAdapterReady = true;
      }
      if (typeof electronSecondEditor?.openSecondEditor === 'function') {
        const result = await electronSecondEditor.openSecondEditor(
          cachedProjectRoot,
          targetPath,
          historyTicket,
          !!electronSecondEditor.dockedEditorReady,
        );
        applySecondaryEditorPresentation(result.presentation);
        mobileSecondEditor.nativePresentation(result.presentation.mode, true);
      } else {
        await mobileSecondEditor.open(cachedProjectRoot, targetPath, historyTicket);
      }
      await onOpened?.();
    } catch (error) {
      host.toast(`Second window failed: ${(error as Error)?.message || String(error)}`);
    }
  }

  function handleSecondEditorOpenRequest(event: Event): void {
    const detail = event instanceof CustomEvent && event.detail
      && typeof event.detail === 'object'
      ? event.detail as Record<string, unknown>
      : {};
    const projectPath = typeof detail.projectPath === 'string'
      ? detail.projectPath.trim().replace(/\/+$/, '')
      : '';
    const activeProject = (cachedProjectRoot || '').trim().replace(/\/+$/, '');
    const targetPath = typeof detail.path === 'string' ? detail.path.trim() : '';
    const ticket = typeof detail.historyTicket === 'string' && /^[0-9a-f]{48}$/.test(detail.historyTicket)
      ? detail.historyTicket : undefined;
    if (!projectPath || projectPath !== activeProject || (!targetPath && !ticket)) {
      host.toast('Second window request no longer matches the active project');
      return;
    }
    void openInSecondWindow(targetPath, ticket);
  }

  window.addEventListener(
    'code-te2:second-editor-open',
    handleSecondEditorOpenRequest,
  );
  window.addEventListener('pagehide', () => {
    window.removeEventListener(
      'code-te2:second-editor-open',
      handleSecondEditorOpenRequest,
    );
  }, { once: true });

  installFileTabStyles();
  const fileTabsController = createFileTabsController({
    showInExplorer: (path, projectPath, projectGeneration) => uiIpcConnections.requestUiIpc(
      UI_IPC_RPC_METHODS.hostFileOpen, {path, projectPath, projectGeneration, tabAction:'showInExplorer'}, 8000),
    preview: (path, destination, projectPath, projectGeneration) => uiIpcConnections.requestUiIpc(
      UI_IPC_RPC_METHODS.hostFileOpen, {path, destination, projectPath, projectGeneration, tabAction:'markdownPreview'}, 40_000),
    viewport: fileTabsViewport,
    track: fileTabsTrack,
    isActive: () => isEditorInputOwner(editorFrameEl),
    orderScope: `primary:${clientId}`,
    formatFileNameDisplay: (name: string) => formatFileNameDisplay(name),
    openFile: (path: string, options?: { keyboard: boolean }) => openFile(path, {
      source: 'editor_tab', ...(options ? { focus: options.keyboard, placeCursor: options.keyboard } : {}),
    }),
    openInOtherWindow: (
      typeof electronSecondEditor?.openSecondEditor === 'function'
      || mobileSecondEditor.supported
    )
      ? (path, move, projectPath, projectGeneration, revision) => openInSecondWindow(path, undefined, move ? async () => {
        await uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostFileOpen,
          { path, projectPath, projectGeneration, revision, tabAction: 'moveToSecond' }, 12_000);
      } : undefined)
      : undefined,
    closeRecentFile: (path: string, revision: number, projectPath: string, projectGeneration: number) => uiIpcConnections.requestUiIpc(
      UI_IPC_RPC_METHODS.hostRecentFileClose,
      { path, revision, projectPath, projectGeneration },
    ),
    onError: message => host.toast(message),
    resetToNewFile: () => resetActiveFileState({ resetPicker: false }),
    onActiveDraftChanged: (_path, hasDraft) => {
      restoredSessionActive = hasDraft;
      applyCacheIndicator({
        state: hasDraft ? 'mid_session' : 'clean',
        unsaved: hasDraft,
        reason: 'file_tabs_projection',
        restoredActive: hasDraft,
      });
    },
  });
  fileTabsController.installWindowHooks();
  miOpenSecondWindow.hidden =
    typeof electronSecondEditor?.openSecondEditor !== 'function'
    && !mobileSecondEditor.supported;

  // Synchronize host + inline editor when a project is opened over project RPC.
  // Called from Explorer runtime via window.__codeTe2HandleProjectOpened(path, payload).
  const projectSwitchController = createProjectSwitchController({
    getTerminal: () => terminal,
    resetHostState: () => {
      currentPath = '';
      currentPathExists = false;
      lastSha256 = null;
    },
    markUnsaved: (flag: boolean) => markUnsaved(flag),
    updatePathDisplay: () => updatePathDisplay(),
    syncSessionPath: () => syncSessionPath(),
    syncEditorState: (forceRefresh?: boolean) => editorStateController.syncEditorState(forceRefresh),
    hydrateEditorState: (state: UnknownRecord | null) => editorStateController.hydrateEditorState(state),
    applyStateProjection: (state: UnknownRecord, source: string) => dispatchHostOpenStateProjection(state, source),
    broadcastRecentsUpdate: (state: EditorState | null) => fileTabsController.broadcastOpenState(state),
    getBranchMenuHandle: () => branchMenuHandle,
  });

  // Expose for Explorer runtime (project:opened handler)
  projectSwitchController.installWindowHook();
  window.addEventListener('code-te2:sidebar-project-opened', (event) => {
    const payload = event instanceof CustomEvent ? asUnknownRecord(event.detail) : {};
    void projectSwitchController.handleProjectOpenedPayload(payload);
  });

  const editorStateController = createEditorStateController({
    getEditorState: () => editorState,
    setEditorState: (state: EditorState | null) => {
      editorState = state;
    },
    getCachedProjectRoot: () => cachedProjectRoot,
    setCachedProjectRoot: (path: string | null) => {
      cachedProjectRoot = path;
      if (editorViewState) editorViewState.autoSave = false;
      void preferencesController.refreshMenuState();
      void sidebarShortcuts?.setProjectRoot?.(path || '');
      void syncSecondEditorProject(path);
    },
    getCurrentPath: () => currentPath,
    setCurrentPath: (path: string) => {
      _setHostCurrentPathOnly(path);
    },
    reconcileCurrentPath: (path: string) => {
      _applyHostActivePath(path);
    },
    requestBackendBootSnapshot: (payload?: UnknownRecord) => uiIpcConnections.requestBackendBootSnapshot(payload),
    requestBackendEditorGitBaselines: (payload: UnknownRecord) => uiIpcConnections.requestBackendEditorGitBaselines(payload),
    getEditorViewState: () => editorViewState,
    updatePreference: (key: string, value: unknown) => preferencesController.updatePreference(key, value),
    openFile: (path: string, opts?: OpenFileOptions) => openFile(path, opts),
  });

  editorStateController.installWindowHooks();
  installComparisonStatus({
    getState: () => editorState,
    getPath: () => currentPath || '',
    request: payload => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostComparison, payload),
  });

  // Host file state comes from save RPC replies and revision-checked editor
  // cache-state notifications. Do not open a parallel raw file-read socket.
  // ---------- File ops ----------
  const fileStatusController = createFileStatusController({
    runActiveBtn,
    getCurrentPath: () => currentPath,
    setIndicatorInactive: (badge: HTMLElement) => cacheIndicatorController.setIndicatorInactive(badge),
    setIssuesButtonsEnabled: (enabled: boolean) => setIssuesButtonsEnabled(enabled),
  });
  function updatePathDisplay() {
    fileStatusController.updatePathDisplay();
  }

  const cacheIndicatorController = createCacheIndicatorController({
    getCurrentPath: () => currentPath,
    getCachedProjectRoot: () => cachedProjectRoot,
    getCurrentProjectRoot: () => stateInitController.getCurrentProjectRoot(),
    confirmDiscard: (path: string) => window.teUI.dialog.confirm(
      `Discard the unsaved draft for “${basename(path)}”? The editor will restore the last saved file contents.`,
      {
        title: 'Discard Draft?',
        severity: 'danger',
        confirmLabel: 'Discard Draft',
        cancelLabel: 'Keep Draft',
        surface: { id: 'code-te2.draft-discard' },
      },
    ),
    discardDraft: (payload: UnknownRecord) => uiIpcConnections.requestBackendDraftDiscard(payload),
    toast: (msg: string) => host.toast(msg),
    markUnsaved: (flag: boolean) => markUnsaved(flag),
    getRestoredSessionActive: () => restoredSessionActive,
  });

  function _applyCacheIndicatorImpl(info: unknown): void {
    cacheIndicatorController.applyCacheIndicator(info);
  }

  applyCacheIndicator = _applyCacheIndicatorImpl;
  cacheIndicatorController.installWindowHook();

  const openFlowController = createOpenFlowController({
    setStatus: (text: string) => {
      statusEl.textContent = text;
    },
    toAbsolute,
    homeDir: HOME_DIR,
    getRestoredSessionActive: () => !!restoredSessionActive,
    getCurrentPath: () => currentPath,
    setRestoredSessionActive: (flag: boolean) => {
      restoredSessionActive = flag;
    },
    setIndicatorInactive: () => cacheIndicatorController.setIndicatorInactive(cacheStateBadge),
    setCurrentPath: (path: string) => {
      _setHostCurrentPathOnly(path);
    },
    setCurrentPathExists: (exists: boolean) => {
      currentPathExists = exists;
    },
    setLastPickerPath: (path: string) => {
      lastPickerPath = path;
    },
    parentDir,
    setCurrentModeLanguage: () => {},
    detectLanguageFromFilename,
    setLastSha256: (sha: string | null) => {
      lastSha256 = sha;
    },
    requestBackendOpen: (payload: UnknownRecord & { path: string; request_id: string }) => uiIpcConnections.requestBackendFileOpen(payload),
    setLastSavedContent: () => {},
    awaitEditorOpen: (requestId: string, path: string, timeoutMs?: number) => _awaitEditorOpen(requestId, path, timeoutMs),
    markUnsaved: (flag: boolean) => markUnsaved(flag),
    updatePathDisplay: () => updatePathDisplay(),
    syncSessionPath: () => syncSessionPath(),
    getCachedProjectRoot: () => cachedProjectRoot,
    dispatchExplorerActiveFile: (rel: string | null) => {
      dispatchExplorerNotification(EXPLORER_RPC_NOTIFICATIONS.activeFileUpdated, { rel });
    },
    jumpToCurrentFileLine: (line: number, opts?: UnknownRecord) => jumpToCurrentFileLine(line, opts),
    toast: (msg: string) => host.toast(msg),
  });

  async function openFile(path: string, options: OpenFileOptions = {}): Promise<unknown> {
    return openFlowController.openFile(path, options);
  }

  const saveFlowController = createSaveFlowController({
    getCurrentPath: () => currentPath,
    clientId,
    getLastSha256: () => lastSha256,
    setLastSha256: (sha: string | null) => {
      lastSha256 = sha;
    },
    setLastSavedContent: () => {},
    markUnsaved: (flag: boolean) => markUnsaved(flag),
    syncSessionPath: () => syncSessionPath(),
    saveFileViaEditorSocket: (payload: UnknownRecord, timeoutMs?: number) => saveSocketController.saveFileViaEditorSocket(payload, timeoutMs),
    setStatus: (text: string) => {
      statusEl.textContent = text;
    },
    getUnsaved: () => !!unsaved,
    toast: (msg) => host.toast(msg),
    pickSaveTarget: () => pickerController.pickSaveTarget(),
    toAbsolute,
    homeDir: HOME_DIR,
    setCurrentPath: (path: string) => {
      _setHostCurrentPathOnly(path);
    },
    setCurrentPathExists: (exists: boolean) => {
      currentPathExists = exists;
    },
    setLastPickerPath: (path: string) => {
      lastPickerPath = path;
    },
    setCurrentModeLanguage: () => {},
    parentDir,
    detectLanguageFromFilename,
    updatePathDisplay: () => updatePathDisplay(),
    openFile: (path: string, options?: OpenFileOptions) => openFile(path, options),
    getCachedProjectRoot: () => cachedProjectRoot,
    getEditorState: () => editorState,
    setEditorState: (state: unknown) => {
      editorState = state && typeof state === 'object' ? (state as EditorState) : null;
    },
    setCachedProjectRoot: (path: string | null) => {
      cachedProjectRoot = path;
      void sidebarShortcuts?.setProjectRoot?.(path || '');
      void syncSecondEditorProject(path);
    },
  });

  async function saveFile(opts: SaveFileOptions = {}): Promise<unknown> {
    return saveFlowController.saveFile({
      currentPath,
      currentPathExists,
      isAutosave: !!(opts && opts.isAutosave),
      autosaveIdentity: opts.autosaveIdentity,
      onMissingPath: () => saveFlowController.saveAsDialog(),
    });
  }

  const runFileController = createRunFileController({
    getActiveProjectPath: () => sessionTelemetry.activeProjectPath() || null,
    getCurrentPath: () => currentPath,
    requestBackendRunActiveFile: (payload: UnknownRecord) => uiIpcConnections.requestBackendRunActiveFile(payload),
    requestBackendRunProfileState: (payload: UnknownRecord) => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostRunProfileStateGet, payload),
    requestBackendRunProfileStop: (payload: UnknownRecord) => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostRunProfileStop, payload),
    setRunButtonState: ({ disabled, busy, runningProfiles }) => {
      runActiveBtn.disabled = disabled;
      runActiveBtn.textContent = '▶';
      runActiveBtn.dataset.running = 'false';
      runActiveBtn.title = busy
        ? 'Run profile action in progress'
        : currentPath
          ? 'Run active file'
          : 'Open a file to enable play';
      runActiveBtn.setAttribute('aria-label', runActiveBtn.title);
      stopRunProfilesBtn.hidden = runningProfiles.length === 0;
      stopRunProfilesBtn.disabled = busy || runningProfiles.length === 0;
      stopRunProfilesBtn.title = busy
        ? 'Run profile action in progress'
        : runningProfiles.length === 1
          ? `Stop run profile ${runningProfiles[0].profileId}`
          : `Choose among ${runningProfiles.length} running profiles to stop`;
      stopRunProfilesBtn.setAttribute('aria-label', stopRunProfilesBtn.title);
    },
    toast: (msg: string) => host.toast(msg),
  });
  renderRunProfileState = () => {
    runFileController.render();
  };
  renderRunProfileState();
  window.addEventListener('code-te2:run-profile-state-changed', (event) => {
    runFileController.applyProjection(
      (event as CustomEvent<unknown>).detail,
    );
  });

  // Autosave confirmation modal (constructed lazily)
  const autosaveModalController = createAutosaveModalController({
    getProject: () => cachedProjectRoot,
    request: (payload) => uiIpcConnections.requestBackendEditorPreferenceUpdate(payload),
    refresh: () => preferencesController.refreshMenuState(),
    toast: (message) => host.toast(message),
  });

  // Watcher UI
  initWatcherUI({ host });

  sidebarShortcuts = initSidebarShortcutsSafe({
    initSidebarShortcuts,
    host,
    homeDir: HOME_DIR,
    pickFile,
    openDrawer: () => hostSidebarRuntime.openDrawer(),
    closeAllMenus,
    setMenuChecked,
    emitSidebarUiRequest: _requestSidebarUiControl,
    requestSidebarUi: (method, payload) => uiIpcConnections.requestUiIpc(method, asUnknownRecord(payload)),
    requestSidebarRpc: (method, payload) => uiIpcConnections.requestSidebarRpc(method, asUnknownRecord(payload)),
    emitSidebarRpcRequest: (method, payload) => {
      uiIpcConnections.emitSidebarRpcRequest(method, asUnknownRecord(payload));
    },
    getClientId: () => clientId,
    getWindowId: () => clientIdentity.windowId,
    getProjectRoot: () => cachedProjectRoot || "",
  });

  drainPendingWatcherEvents();

  // ---------- Picker helpers (shared modal provided by framework) ----------
  const pickerController = createPickerController({
    pickFileWithPicker,
    pickDirectoryWithPicker,
    pickSaveTargetWithPicker,
    pickerAvailable: () => pickerUiAvailable(),
    getCurrentPath: () => currentPath,
    getLastPickerPath: () => lastPickerPath,
    setLastPickerPath: (path: string) => {
      lastPickerPath = path;
    },
    homeDir: HOME_DIR,
    toAbsolute,
    parentDir,
    basename,
    toast: (m: string) => host.toast(m),
  });
  async function pickFile(startPath?: string): Promise<string | null> {
    return pickerController.pickFile(startPath);
  }

  const jumpLineController = createJumpLineController({
    getCurrentPath: () => currentPath,
    requestBackendEditorJumpToLine: (payload: UnknownRecord) => uiIpcConnections.requestBackendEditorJumpToLine(payload),
    toast: (msg: string) => host.toast(msg),
  });

  // Helper: Jump to line in current file
  async function jumpToCurrentFileLine(line: number | string, options: UnknownRecord = {}): Promise<void> {
    await jumpLineController.jumpToCurrentFileLine(line, options);
  }

  // Expose for search overlay
  window.jumpToCurrentFileLine = jumpToCurrentFileLine;

  // ---------- Menu & keyboard wiring ----------
  const menuCoreController = createMenuCoreController({
    menuFileDD,
    menuEditDD,
    menuEditorDD,
    menuViewDD,
    getAgentShortcutLoadDD: () => hostSidebarRuntime.getShortcutLoadDropdown(),
    getAgentShortcutLoadBtn: () => hostSidebarRuntime.getShortcutLoadButton(),
    getBranchMenuHandle: () => branchMenuHandle,
    menuFileBtn,
    menuEditBtn,
    menuEditorBtn,
    menuViewBtn,
    runActiveBtn,
    stopRunProfilesBtn,
    runCurrentFile: () => runFileController.runCurrentFile(),
    stopRunningProfiles: () => runFileController.stopRunningProfiles(),
    showRunProfileSelector: () => runFileController.showProfileSelector(),
  });
  menuCoreController.installPrimaryMenuButtons();

  function closeAllMenus() {
    return menuCoreController.closeAllMenus();
  }
  function bindMenuToggle(el: HTMLElement, action: () => unknown) {
    return menuCoreController.bindMenuToggle(el, action);
  }

  async function quitThisFrameworkApp(): Promise<void> {
    try {
      const resp = await fetch('/api/apps/code_te2/quit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      let body: UnknownRecord = {};
      try {
        body = asUnknownRecord(await resp.json());
      } catch (_) {}
      if (!resp.ok || body.ok === false) {
        const detail = body.detail || body.error || 'Failed to stop Code TE2';
        if (resp.status === 404) {
          host.toast('Code TE2 is not running');
          return;
        }
        throw new Error(String(detail));
      }
      host.toast('Stopping Code TE2');
    } catch (error) {
      host.toast((error as { message?: string })?.message || 'Failed to stop Code TE2');
    }
  }

  const runProfilesModalController = createRunProfilesModalController({
    requestRunProfilesGet: () => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostRunProfilesGet, {}),
    requestRunProfilesSave: (payload: UnknownRecord) => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostRunProfilesSave, payload),
    toast: (msg: string) => host.toast(msg),
  });

  configureProjectsModal({
    list: () => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostProjectsList),
    reset: (path: string) => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostProjectsReset, { path }),
    remove: (path: string) => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostProjectsRemove, { path }),
    open: (path: string) => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostProjectsOpen, { path }, 90_000),
  });

  installBasicMenuActions({
    performEditorAction: createEditorMenuActions({
      request: (method, params) => uiIpcConnections.requestUiIpc(method, params),
      pickFile: () => pickFile(),
      pickSavePath: async path => {
        const choice = await window.teFilePicker?.saveFile({ title: 'Save As',
          startPath: toAbsolute(parentDir(path), null, HOME_DIR), filename: basename(path), selectLabel: 'Save' });
        if (!choice?.path) return null;
        if (choice.existed && !(await window.teUI.dialog.confirm('File exists. Overwrite?'))) return null;
        return toAbsolute(choice.path, null, HOME_DIR);
      },
      promptLine: () => window.teUI.dialog.prompt('Go to line:'),
      toast: message => host.toast(message),
      saveUntitled: () => saveFlowController.saveAsDialog(),
    }),
    bindMenuToggle,
    els: {
      miNew,
      miOpen,
      miSave,
      miSaveAs,
      miClose,
      miOpenSecondWindow,
      miQuit,
      miRunProfiles,
      miInstallPagePreview,
      miDebugProjects,
      miExportDiagnostics,
      miUndo,
      miRedo,
      miCut,
      miCopy,
      miPaste,
      miSelectAll,
      miFind,
      miGoto,
    },
    resetToNewFile: () => resetActiveFileState({ resetPicker: true }),
    pickFile: () => pickFile(),
    openFile: (path: string) => openFile(path),
    saveFile: () => saveFile(),
    saveAsDialog: () => saveFlowController.saveAsDialog(),
    quitApp: () => quitThisFrameworkApp(),
    openInSecondWindow,
    getCurrentPath: () => currentPath,
    openRunProfilesModal: () => runProfilesModalController.open(),
    requestBackendPagePreviewTemplateInstall: (payload: UnknownRecord) => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostPagePreviewTemplateInstall, payload),
    showProjectsDebugModal,
    exportDiagnosticsToFile: () => exportDiagnosticsToFile(),
    requestBackendEditorCommand: (payload: UnknownRecord) => uiIpcConnections.requestBackendEditorCommand(payload),
    triggerEditorSearchPanel: (reason: string, opts?: UnknownRecord) => searchPanelController.triggerEditorSearchPanel(reason, opts),
    jumpToCurrentFileLine: (line: number | string) => jumpToCurrentFileLine(line),
    toast: (msg: string) => host.toast(msg),
  });

  const stopWrapMenu = wrap.listen(() => setMenuChecked(miToggleWrap, wrap.value(null)));
  bindMenuToggle(requireEl('#mi-copilot-account'), async () => {
    try {
      await uiIpcConnections.requestBackendEditorCommand({ command: 'editor.copilotAccount' });
    } catch { host.toast('Could not check the Copilot account.'); }
  });
  const copilotMenu = requireEl('#mi-toggle-copilot');
  const suggestionButton = requireEl('#suggestion-mode');
  const stopSuggestionMode = bindSuggestionMode(clientId, copilotMenu, suggestionButton, toggleSuggestionMode);
  window.addEventListener('pagehide', stopSuggestionMode, { once: true });
  async function toggleSuggestionMode() {
    try {
      await uiIpcConnections.requestBackendEditorCommand({ command: 'editor.toggleSuggestionMode' });
    } catch {
      host.toast('Could not switch suggestion mode.');
    }
  }
  bindMenuToggle(copilotMenu, toggleSuggestionMode);
  window.addEventListener('pagehide', stopWrapMenu, { once: true });
  installSimplePreferenceMenuActions({
    toggleWrapDefault: () => wrap.toggle(null, editorViewState?.wordWrap === true),
    bindMenuToggle,
    els: {
      miToggleLines,
      miToggleShading,
      miToggleIndentGuides,
      miToggleSyntax,
      miToggleCloseBrackets,
      miToggleAutocomplete,
      miToggleInlayHints,
      miToggleWrap,
      miToggleColorPicker,
      miToggleMinimap,
      miToggleStickyScroll,
    },
    getEditorViewState: () => editorViewState,
    updatePreference: (key: string, value: unknown) => preferencesController.updatePreference(key, value),
    toast: (msg: string) => host.toast(msg),
  });

  installAdvancedMenuActions({
    requestBackendDraftDiscard: (payload: UnknownRecord) => uiIpcConnections.requestBackendDraftDiscard(payload),
    bindMenuToggle,
    els: {
      miToggleAutosave,
      miToggleDiffs,
      miToggleDraftDiffs,
      miToggleReadonly,
      miTrackAgentSidebarEdits,
    },
    getEditorViewState: () => editorViewState,
    updatePreference: (key: string, value: unknown) => preferencesController.updatePreference(key, value),
    setMenuChecked,
    getCurrentPath: () => currentPath,
    getCurrentPathExists: () => currentPathExists,
    showAutosaveModal: () => autosaveModalController.showAutosaveModal(),
    basename,
    getUnsaved: () => !!unsaved,
    saveFile: () => saveFile(),
    markUnsaved: (flag: boolean) => markUnsaved(flag),
    toast: (msg: string, kind?: unknown) => host.toast(msg, kind),
  });

  const {
    terminal,
    consoleDrawer,
    restoreTab,
  } = initPanelsAndDrawer({
    createTerminalDrawer,
    createConsoleDrawer,
    mobileSecondEditor,
    createExtensionActivityPanel,
    createCodeInspectorPanel,
    initDrawerAndShortcuts,
    bindMenuToggle,
    requireEl,
    hostToast: (msg: string) => host.toast(msg),
    setFontScale: (preset: string) => fontScaleController.setFontScale(preset),
    triggerEditorSearchPanel: (reason: string, opts?: UnknownRecord) => searchPanelController.triggerEditorSearchPanel(reason, opts),
    jumpToCurrentFileLine: (line: number | string) => jumpToCurrentFileLine(line),
    requestCodeInspectorCommand: (payload: UnknownRecord) => uiIpcConnections.requestUiIpc(UI_IPC_RPC_METHODS.hostCodeInspectorCommand, payload),
    emitImeIntent: (active: boolean, params: UnknownRecord = {}) => {
      uiIpcConnections.emitUiIpcNotification(active ? 'imeFocus' : 'imeBlur', params);
    },
    saveFile: () => saveFile(),
    resetToNewFile: () => resetActiveFileState({ resetPicker: true }),
    openPickedFile: () => {
      void pickFile().then((p) => {
        if (p) void openFile(p);
      });
    },
  });
  window.addEventListener('code-te2:terminal-open', (event) => {
    const detail: unknown = (event as CustomEvent<unknown>).detail;
    if (detail && typeof detail === 'object' && 'taskPreview' in detail && detail.taskPreview === true && 'project_path' in detail
        && typeof detail.project_path === 'string' && detail.project_path !== sessionTelemetry.activeProjectPath()) return;
    const requestedShell = detail && typeof detail === 'object' && 'shell_id' in detail
      && typeof detail.shell_id === 'string' ? detail.shell_id : undefined;
    void Promise.resolve(terminal.open(requestedShell)).catch((error: unknown) => {
      console.warn('[Terminal] failed to open from backend notification', error);
    });
  });
  window.addEventListener('code-te2:preferences-changed', (event) => {
    try {
      preferencesController.applyPreferencesChangedPayload((event as CustomEvent<unknown>).detail);
    } catch (error) {
      console.warn('[Preferences] failed to apply preferences-changed event', error);
    }
  });
  // ---------- State load/init ----------
  // host.setTitle('Code CM6');
  const stateInitController = createStateInitController({
    openFile: (path: string) => openFile(path),
    toast: (msg: string) => host.toast(msg),
    toAbsolute,
    getBaseDir: (projectRoot?: string | null) => projectRoot || cachedProjectRoot || HOME_DIR,
    homeDir: HOME_DIR,
    syncEditorState: (force?: boolean) => editorStateController.syncEditorState(force),
  });
  stateInitController.installOpenHooks();

  await createHostBootRuntime({
    initResponsiveLayout,
    initResizeManager,
    initExplorerUI,
    ensureSocketIoLoaded,
    homeDir: HOME_DIR,
    toAbsolute,
    getActiveProjectPath: () => sessionTelemetry.activeProjectPath() || null,
    getSessionActiveProject: () => sessionState.activeProject || null,
    applyHostActivePath: (path: string) => _applyHostActivePath(path),
    problemsPanel,
    reloadEditorFrame: () => _reloadEditorFrame(),
    requestAdapterRestart: () => _requestAdapterRestart(),
    connectUIIPC: () => connectUIIPC(),
    requestUiIpc: (method: UiIpcRpcMethod, params?: UnknownRecord, timeoutMs?: number) => uiIpcConnections.requestUiIpc(method, params || {}, timeoutMs),
    connectSidebarIPC: () => connectSidebarIPC(),
    ensureWorkbenchAdapterReady: () => hostStateRuntime.ensureWorkbenchAdapterReady(),
    requestBackendLanguageBackendSet: (payload?: UnknownRecord) => uiIpcConnections.requestBackendLanguageBackendSet(payload),
    spinnerSetStep: (title: string, failed?: boolean) => hostStateRuntime.spinnerSetStep(title, failed),
    initBranchMenu,
    setBranchMenuHandle: (handle) => {
      branchMenuHandle = handle;
    },
    waitForInitialUiPrefs: (ms?: number) => hostUiPrefsRuntime.waitForInitialUiPrefs(ms),
    seedUiPrefsSnapshot: (prefs: UnknownRecord) => hostUiPrefsRuntime.seedUiPrefsSnapshot(prefs || {}),
    setStartupInteraction: (active: boolean) => host.setStartupInteraction?.(active),
    syncEditorState: (force?: boolean) => editorStateController.syncEditorState(force),
    hydrateEditorState: (state: UnknownRecord | null) => editorStateController.hydrateEditorState(state),
    broadcastRecentsUpdate: (state: UnknownRecord | null) => fileTabsController.broadcastOpenState(state),
    refreshMenuState: () => preferencesController.refreshMenuState(),
    apiPost: (path: string, body: UnknownRecord) => apiPost(path, body),
    fetchPersistedSessionState: () => fetchPersistedSessionState(),
    seedPersistedSessionState: (snapshot: UnknownRecord | null) => seedPersistedSessionState(snapshot),
    initSessionStateContext: (serverState: UnknownRecord | null) => initSessionStateContext(serverState),
    queueSessionStateUpdate: (partial?: UnknownRecord) => queueSessionStateUpdate(partial ?? null),
    syncSessionPath: () => syncSessionPath(),
    resetSavedState: () => {},
    markUnsaved: (flag: boolean) => markUnsaved(flag),
    statusEl,
    setIssuesButtonsEnabled,
    getUrlSearch: () => window.location.search,
    parentDir,
    detectLanguageFromFilename,
    setCurrentPath: (path: string) => {
      _setHostCurrentPathOnly(path);
    },
    setCurrentPathExists: (exists: boolean) => {
      currentPathExists = exists;
    },
    setLastPickerPath: (path: string) => {
      lastPickerPath = path;
    },
    setLastSha256: (sha: string | null) => {
      lastSha256 = sha;
    },
    setCurrentModeLanguage: () => {},
    openFile: (path: string) => openFile(path),
    setOpenFilePickerDir: (path: string) => {
      lastPickerPath = path;
    },
    resetActiveFileState: () => resetActiveFileState(),
    toast: (message: string, kind?: unknown) => host.toast(message, kind),
    requestBackendBootSnapshot: (payload?: UnknownRecord) => uiIpcConnections.requestBackendBootSnapshot(payload),
    buildSidebarMentionPayload,
    editorFrameEl,
    sidebarShortcuts,
    ensureEditorFrameReady: () => ensureEditorFrameReady(),
  }).start();
  installDetachedMenuOwner(message => host.toast(message));
  installLayoutPresentation({
    root, sidebar: sidebarDrawerEl, clientId, selectTab: restoreTab,
    setSidebar: open => open ? hostSidebarRuntime.openDrawer() : hostSidebarRuntime.closeDrawer(),
    setPanel: open => open ? terminal.openDrawer() : terminal.close(),
    maximize: terminal.setFullscreen, collapseSecondary: mobileSecondEditor.restoreCollapsed,
    shell: terminal.currentShell, project: () => cachedProjectRoot,
    reconnect: id => { void terminal.restore(id).catch((error: unknown) => console.warn('Terminal restore failed', error)); },
  });
}
