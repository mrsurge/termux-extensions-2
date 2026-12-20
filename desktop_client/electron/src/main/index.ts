import { readFile, stat } from "node:fs/promises";
import { focusAppOwner, findAppOwner } from "./app-window-owner";
import { destinationPath } from "./host-switch";
import { extname, isAbsolute, relative, resolve } from "node:path";

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  session,
  shell,
  webFrameMain,
  WebContentsView,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";

import { FrameworkInstaller } from "./framework-installer";
import { AndroidSession, supportsAndroidSession } from "./android-session";
import { androidSettings } from "./android-settings";
import { clearFrameworkAssetCaches } from "./asset-cache";
import { DesktopAssetManager, MIME_TYPES } from "./assets";
import { installCloseOnFocusHandoff } from "./focus-handoff-close-policy";
import { installChromiumScrollbars } from "./chromium-scrollbars";
import { installTextContextMenu } from "./text-context-menu";
import { DesktopDialogHost } from "./dialog-host";
import { toggleDetachedDevTools } from "./devtools";
import {
  FRAMEWORK_REQUEST_TIMEOUT_MS,
  frameworkConnectionError,
} from "./framework-errors";
import { startFrameworkRelay, type FrameworkRelay } from "./framework-relay";
import { readPreferredRelayPort } from "./framework-relay-config";
import {
  LocalFrameworkController,
  stopOwnedFrameworkForElectronExit,
} from "./local-framework-controller";
import {
  readLocalFrameworkConfig,
  writeLocalFrameworkConfig,
} from "./local-framework-config";
import { DESKTOP_MODAL_WINDOW_POLICY } from "./modal-window-policy";
import {
  resolvePreferredAppStartupUrl,
  runDesktopStartupSequence,
} from "./preferred-app-startup";
import { RunTargetRelayManager } from "./run-target-relay";
import { ElectronRunProfileRuntime } from "./run-profile-runtime";
import { SecondaryEditorRegistry } from "./secondary-editor-registry";
import { DetachedSidebarSurfaceRegistry } from "./sidebar-surface-registry";
import {
  readDesktopSidebarPresentationState,
  writeDesktopSidebarPresentationState,
} from "./sidebar-presentation-store";
import { ElectronUiIpcClient } from "./ui-ipc-client";
import {
  readDesktopIdentities,
  desktopTerminalDestination,
  resetDesktopIdentities,
  type ElectronDesktopIdentities,
} from "./desktop-state-store";
import {
  ELECTRON_APP_VIEW_IDENTITY,
  ELECTRON_FRAMEWORK_PARTITION,
  validateElectronAppViewCommand,
  type ElectronEditorSurfaceMode,
  type ElectronAppViewInspection,
} from "../shared/app-view-contracts";
import {
  validateElectronSidebarSurfaceAction,
  validateElectronSidebarMenuRequest,
  validateElectronSidebarSurfaceDetachRequest,
  validateElectronSidebarSurfacePlaceRequest,
  validateElectronSidebarSurfaceReconcileRequest,
  validateElectronSidebarSurfaceReference,
} from "../shared/sidebar-surface-contracts";
import {
  deleteFrameworkBookmark,
  frameworkBookmarkViews,
  frameworkOrigin,
  readDesktopSettings,
  upsertFrameworkBookmark,
  validZoom,
  writeDesktopSettings,
} from "./target";
import type {
  AppNavigation,
  AssetUpdateResult,
  DesktopFrameworkBookmarkView,
  DesktopShellSettings,
  LocalFrameworkConfigView,
  LocalFrameworkState,
  NativeRequestMethod,
} from "../shared/contracts";
import { settleNativeRequest } from "../shared/native-request-contracts";
import { configureWaylandColor } from "./wayland-color";

configureWaylandColor(process.platform, process.env, app.commandLine);

const SHELL_SCHEME = "te2-desktop";
const SHELL_HOST = "shell";
let shellHeaderHeight = 46;
const APP_NATIVE_STYLE =
  "html > body > .app-shell > .app-toolbar{display:none!important}";
const FRAMEWORK_ROUTE =
  /^\/api\/apps\/(?:(?:catalog|reload)|(?:[A-Za-z0-9._-]+)\/(?:open|quit))$/;

protocol.registerSchemesAsPrivileged([
  {
    scheme: SHELL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

type FrameworkRequestParams = {
  path: string;
  method?: string;
  body?: unknown;
};

type ApiEnvelope = {
  ok?: unknown;
  data?: unknown;
  error?: unknown;
};

let mainWindow: BrowserWindow | null = null;
let appView: WebContentsView | null = null;
let settings: DesktopShellSettings;
let configuredFrameworkOrigin: string;
let relay: FrameworkRelay;
let runTargetRelays: RunTargetRelayManager | null = null;
let uiIpcClient: ElectronUiIpcClient | null = null;
let runProfileRuntime: ElectronRunProfileRuntime | null = null;
let detachedSurfaceRegistry: DetachedSidebarSurfaceRegistry | null = null;
let secondaryEditorRegistry: SecondaryEditorRegistry | null = null;
let dialogHost: DesktopDialogHost | null = null;
let localFrameworkController: LocalFrameworkController | null = null;
let configuredStartupPromise: Promise<void> | null = null;
let desktopExitRequested = false;
let localFrameworkConfig: LocalFrameworkConfigView;
let electronClientIdentities: ElectronDesktopIdentities;
const surfaceWindows = new Map<BrowserWindow, BrowserWindow | null>();
type AppShell = {
  window: BrowserWindow;
  view: WebContentsView;
  id: string;
  height: number;
  registries: ReturnType<typeof createRegistries>;
};
const appWindows = new Map<WebContents, AppShell>();
let primaryAppId = "";

function childFor(contents: WebContents): AppShell | undefined {
  return findAppOwner(appWindows.values(), contents);
}

function focusExistingApp(id: string): boolean {
  return focusAppOwner(id, appView && mainWindow ? {id:primaryAppId, window:mainWindow} : null, appWindows.values());
}

function createRegistries(owner: BrowserWindow, getView: () => WebContentsView | null,
                          bounds: () => Electron.Rectangle, layout: () => void) {
  let sidebar: DetachedSidebarSurfaceRegistry | undefined;
  const secondary = new SecondaryEditorRegistry({
    releasePanelOwners: () => sidebar?.releasePanelOwners(),
    getAppPath: () => app.getAppPath(),
    getMainWindow: () => owner.isDestroyed() ? null : owner,
    getAppViewBounds: bounds,
    getAppZoomFactor: () => getView()?.webContents.getZoomFactor() || 1,
    getConfiguredFrameworkOrigin: () => configuredFrameworkOrigin,
    getRelayOrigin: () => relay.browserOrigin,
    getZoomFactor: () => getView()?.webContents.getZoomFactor() ?? settings.zoomLevel,
    frameworkPartition: ELECTRON_FRAMEWORK_PARTITION,
    registerContents: (contents) => trustedFrameworkContents.add(contents),
    unregisterContents: (contents) => trustedFrameworkContents.delete(contents),
    installContextMenu: (contents, owner) => installContextMenu(contents, owner),
    installScrollbars: (contents) => installChromiumScrollbars(contents, "secondary-editor"),
    installAppChrome: async (contents) => {
      await contents.insertCSS(APP_NATIVE_STYLE, { cssOrigin: "user" });
    },
    closeDialogs: (contents) => dialogHost?.closeForOwner(contents),
    publishPresentation: (command) => {
      const contents = getView()?.webContents;
      if (contents && !contents.isDestroyed()) {
        contents.send("te2-desktop:second-editor-command", command);
      }
    },
    layoutPrimary: layout,
  });
  sidebar = new DetachedSidebarSurfaceRegistry({
    toggleInspector: async target => toggleDetachedDevTools(true, target),
    panelsChanged: state => {
      getView()?.webContents.send("te2-desktop:secondary-panels", state);
      secondary.publishPanels(state);
    },
    getAppPath: () => app.getAppPath(),
    getAppContents: () => getView()?.webContents || null,
    getMainWindow: () => owner.isDestroyed() ? null : owner,
    getAppViewBounds: bounds,
    getAppZoomFactor: () => getView()?.webContents.getZoomFactor() || 1,
    getRelayOrigin: () => relay.browserOrigin,
    shellUrl: `${SHELL_SCHEME}://${SHELL_HOST}/surface/index.html`,
    frameworkPartition: ELECTRON_FRAMEWORK_PARTITION,
    registerTrustedContents: (contents) => trustedFrameworkContents.add(contents),
    unregisterTrustedContents: (contents) => trustedFrameworkContents.delete(contents),
    installContextMenu: (contents, owner) => installContextMenu(contents, owner),
    installScrollbars: (contents) => installChromiumScrollbars(contents, "surface"),
    injectRunProfileFrame: async (frame) => {
      await runProfileRuntime?.injectFrame(frame);
    },
  });
  return {secondary, sidebar};
}

function closeAppWindows(): void {
  for (const {window} of appWindows.values()) if (!window.isDestroyed()) window.destroy();
}
const trustedFrameworkContents = new Set<WebContents>();
const assets = new DesktopAssetManager();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function apiError(envelope: unknown, fallback: string): Error {
  if (envelope && typeof envelope === "object" && "error" in envelope) {
    const message = String((envelope as ApiEnvelope).error || "").trim();
    if (message) return new Error(message);
  }
  return new Error(fallback);
}

function shellRendererRoot(): string {
  return resolve(app.getAppPath(), "dist", "renderer");
}

async function localShellResponse(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== SHELL_HOST) return new Response("Not found", { status: 404 });

  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return new Response("Invalid path", { status: 400 });
  }
  const root = shellRendererRoot();
  const target = resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
  const targetRelative = relative(root, target);
  if (!targetRelative || targetRelative.startsWith("..")) {
    return new Response("Not found", { status: 404 });
  }
  try {
    if (!(await stat(target)).isFile()) throw new Error("Not a file");
    const body = new Uint8Array(await readFile(target));
    return new Response(body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": MIME_TYPES[extname(target).toLowerCase()] || "application/octet-stream",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

async function frameworkRequest(params: FrameworkRequestParams, zip?: {path: string; sha256?: string}, uninstall = false, origin = configuredFrameworkOrigin): Promise<unknown> {
  const method = String(params.method || "GET").toUpperCase();
  const path = String(params.path || "");
  if (method !== "GET" && method !== "POST") {
    throw new Error("Unsupported framework request method");
  }
  const allowed = uninstall ? /^\/api\/apps\/[A-Za-z0-9._-]+\/uninstall$/.test(path) : FRAMEWORK_ROUTE.test(path);
  if (zip ? path !== (zip.sha256 ? "/api/apps/install" : "/api/apps/install/preview") : !allowed) {
    throw new Error("Unsupported framework request path");
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  const init: RequestInit = {
    method,
    headers,
    signal: AbortSignal.timeout(FRAMEWORK_REQUEST_TIMEOUT_MS),
    redirect: "error",
  };
  if (zip) {
    headers["Content-Type"] = "application/vnd.te2.zip-path";
    if (zip.sha256) headers["X-TE2-Package-SHA256"] = zip.sha256;
    init.body = zip.path;
    init.redirect = "error";
  } else if (method === "POST") {
    headers["Content-Type"] = "application/json";
    init.body = params.body === undefined || params.body === null
      ? ""
      : JSON.stringify(params.body);
  }
  let response: Response;
  try {
    response = await fetch(`${origin}${path}`, init);
  } catch (error) {
    throw frameworkConnectionError(error);
  }
  let envelope: unknown;
  try {
    envelope = await response.json();
  } catch {
    throw new Error("Framework returned invalid JSON");
  }
  if (!response.ok) throw apiError(envelope, `Framework returned HTTP ${response.status}`);
  if (!envelope || typeof envelope !== "object") {
    throw new Error("Framework returned an invalid response");
  }
  const body = envelope as ApiEnvelope;
  if (body.ok === false) throw apiError(envelope, "Framework request failed");
  return body.data;
}

async function frameworkStatus(): Promise<{
  online: boolean;
  frameworkBaseUrl: string;
  error?: string;
}> {
  try {
    await frameworkRequest({ path: "/api/apps/catalog" });
    return { online: true, frameworkBaseUrl: configuredFrameworkOrigin };
  } catch (error) {
    return {
      online: false,
      frameworkBaseUrl: configuredFrameworkOrigin,
      error: errorMessage(error),
    };
  }
}

async function fwsStatus(): Promise<{ available: boolean; url: string; error?: string }> {
  const url = `${relay.browserOrigin}/fws`;
  try {
    const response = await fetch(`${configuredFrameworkOrigin}/fws`, {
      signal: AbortSignal.timeout(FRAMEWORK_REQUEST_TIMEOUT_MS),
    });
    return { available: response.status >= 200 && response.status < 400, url };
  } catch (error) {
    return { available: false, url, error: frameworkConnectionError(error).message };
  }
}

function sendToShell(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

function sendNavigation(contents: WebContents, owner = mainWindow): void {
  if (contents.isDestroyed()) return;
  const navigation: AppNavigation = {
    url: contents.getURL(),
    title: contents.getTitle(),
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward(),
  };
  if (owner && !owner.isDestroyed()) owner.webContents.send("te2-desktop:app-navigation", navigation);
}

function appViewBounds(): Electron.Rectangle {
  const [width, height] = mainWindow?.getContentSize() || [0, 0];
  return { x: 0, y: shellHeaderHeight, width, height: Math.max(0, height - shellHeaderHeight) };
}

function onShellHeaderHeight(event: IpcMainEvent, cssHeight: unknown): void {
  if (event.senderFrame !== event.sender.mainFrame) return;
  if (typeof cssHeight !== "number" || !Number.isFinite(cssHeight) || cssHeight <= 0 || cssHeight > 200) return;
  const height = Math.ceil(cssHeight * event.sender.getZoomFactor());
  const child = appWindows.get(event.sender);
  if (child) {
    child.height = height;
    layoutAppShell(child);
    return;
  }
  if (event.sender !== mainWindow?.webContents) return;
  if (height === shellHeaderHeight) return;
  shellHeaderHeight = height;
  resizeAppView();
}

function syncAppViewCorners(): void {
  if (process.platform !== "linux" || !mainWindow || !appView) return;
  appView.setBorderRadius(mainWindow.isMaximized() || mainWindow.isFullScreen() ? 0 : 8);
}

function resizeAppView(): void {
  appView?.setBounds(appViewBounds());
  secondaryEditorRegistry?.layout();
  detachedSurfaceRegistry?.layoutEmbedded();
}

function closeSurfaceWindows(owner = mainWindow): void {
  for (const [window, parent] of surfaceWindows) {
    if (parent !== owner) continue;
    surfaceWindows.delete(window);
    if (!window.isDestroyed()) window.close();
  }
}

function closeAppView(): void {
  detachedSurfaceRegistry?.closeAll(false);
  secondaryEditorRegistry?.closeAll();
  if (primaryAppId === "code_te2") runProfileRuntime?.clear();
  primaryAppId = "";
  if (!appView) return;
  const closing = appView;
  closeSurfaceWindows();
  dialogHost?.closeForOwner(closing.webContents);
  appView = null;
  void androidSession?.appOpened(false).catch(sessionError);
  trustedFrameworkContents.delete(closing.webContents);
  mainWindow?.contentView.removeChildView(closing);
  if (!closing.webContents.isDestroyed()) closing.webContents.close();
}

type AppViewRole = "primary" | "secondary";

function assertTrustedAppViewSender(contents: WebContents, child?: AppShell): AppViewRole {
  const current = (child?.view ?? appView)?.webContents;
  const role = current && !current.isDestroyed() && contents === current
    ? "primary"
    : (child?.registries.secondary ?? secondaryEditorRegistry)?.ownsContents(contents)
      ? "secondary"
      : null;
  if (!role) {
    throw new Error("Rejected Electron app-view command from a stale renderer");
  }
  let origin = "";
  try {
    origin = new URL(contents.getURL()).origin;
  } catch {
    // The empty origin is rejected below.
  }
  if (origin !== relay.browserOrigin) {
    throw new Error("Rejected Electron app-view command from an untrusted origin");
  }
  return role;
}

async function updateDesktopAssets(
  force: boolean,
  reloadActiveView: boolean,
): Promise<AssetUpdateResult> {
  const result = await assets.updateFromServer(
    configuredFrameworkOrigin,
    relay.browserOrigin,
    force,
  );
  await relay.refreshAssets();
  if (!result.updated) return result;

  await clearFrameworkAssetCaches(session.fromPartition(ELECTRON_FRAMEWORK_PARTITION));
  sendToShell("te2-desktop:asset-updated", result.localVersion);
  for (const child of appWindows.values()) {
    child.window.webContents.send("te2-desktop:asset-updated", result.localVersion);
    if (reloadActiveView && !child.view.webContents.isDestroyed()) {
      child.view.webContents.reloadIgnoringCache();
      child.registries.secondary.reload();
      child.registries.sidebar.reloadAssets();
    }
  }
  const contents = appView?.webContents;
  if (reloadActiveView && contents && !contents.isDestroyed()) {
    contents.reloadIgnoringCache();
    secondaryEditorRegistry?.reload();
    detachedSurfaceRegistry?.reloadAssets();
  }
  return result;
}

async function handleAppViewControl(
  event: IpcMainInvokeEvent,
  rawCommand: unknown,
  payload?: unknown,
): Promise<unknown> {
  const child = childFor(event.sender);
  const role = assertTrustedAppViewSender(event.sender, child);
  const primaryView = child?.view ?? appView;
  const ownerWindowForApp = child?.window ?? mainWindow;
  const editors = child?.registries.secondary ?? secondaryEditorRegistry;
  const sidebar = child?.registries.sidebar ?? detachedSurfaceRegistry;
  const boundsForOwner = () => child ? child.view.getBounds() : appViewBounds();
  const command = validateElectronAppViewCommand(rawCommand);
  if (
    role === "secondary" &&
    ![
      "read_client_identity",
      "wait_for_app_prerequisites",
      "set_second_editor_mode",
      "minimize_second_window", "toggle_maximize_second_window",
      "second_editor_ready",
      "open_sidebar_menu",
      "request_detached_menu", "select_detached_menu",
      "secondary_panel_snapshot", "secondary_panel_placement", "secondary_panel_action",
      "set_docked_editor_history",
    ].includes(command)
  ) {
    throw new Error(`Secondary editor may not invoke ${command}`);
  }
  if (command === "inspect") {
    const frameworkSession = session.fromPartition(ELECTRON_FRAMEWORK_PARTITION);
    const [assetStatus, cacheSizeBytes] = await Promise.all([
      assets.status(relay.browserOrigin),
      frameworkSession.getCacheSize(),
    ]);
    const inspection: ElectronAppViewInspection = {
      identity: ELECTRON_APP_VIEW_IDENTITY,
      currentUrl: event.sender.getURL(),
      relayOrigin: relay.browserOrigin,
      configuredFrameworkOrigin,
      sessionPartition: ELECTRON_FRAMEWORK_PARTITION,
      cacheSizeBytes,
      electronVersion: process.versions.electron,
      chromiumVersion: process.versions.chrome,
      assets: assetStatus,
      runTargets: runTargetRelays?.debugSnapshot() || {},
    };
    return inspection;
  }
  if (command === "force_asset_update") {
    // Return the install result before activating it so console callers receive
    // their reply instead of losing the worker during the update request.
    const result = await updateDesktopAssets(true, false);
    if (result.updated) {
      setTimeout(() => {
        if (!contents.isDestroyed()) contents.reloadIgnoringCache();
        editors?.reload();
        sidebar?.reloadAssets();
      }, 750);
    }
    return result;
  }
  if (command === "read_client_identity") {
    return {
      mainPageClientInstanceId: electronClientIdentities.primaryClientInstanceId,
      clientInstanceId: role === "secondary" || (payload && typeof payload === "object" && "role" in payload && payload.role === "secondary")
        ? electronClientIdentities.secondaryClientInstanceId
        : electronClientIdentities.primaryClientInstanceId,
    };
  }
  if (command === "reset_client_identity") {
    if (role !== "primary") {
      throw new Error("Only the primary editor may reset desktop client identities");
    }
    editors?.closeAll();
    electronClientIdentities = await resetDesktopIdentities();
    connectElectronUiIpc();
    return { clientInstanceId: electronClientIdentities.primaryClientInstanceId };
  }
  if (command === "open_second_editor") {
    if (role !== "primary") {
      throw new Error("Only the primary editor may open the second editor");
    }
    if (!editors || !payload || typeof payload !== "object") {
      throw new Error("Secondary editor host is unavailable");
    }
    const request = payload as Record<string, unknown>;
    const presentation = await editors.open(
      request.projectPath,
      request.path,
      request.historyTicket,
      request.directDock === true,
    );
    return { ok: true, presentation };
  }
  if (command === "sync_second_editor_project") {
    if (role !== "primary") {
      throw new Error("Only the primary editor may synchronize the second editor project");
    }
    if (!editors || !payload || typeof payload !== "object") {
      throw new Error("Secondary editor host is unavailable");
    }
    const presentation = await editors.syncProject(
      (payload as Record<string, unknown>).projectPath,
      (payload as Record<string, unknown>).directDock === true,
    );
    return { ok: true, presentation };
  }
  if (command === "place_second_editor_surface") {
    if (role !== "primary") {
      throw new Error("Only the primary editor may place the second editor");
    }
    if (!editors || !payload || typeof payload !== "object") {
      throw new Error("Secondary editor host is unavailable");
    }
    const request = payload as Record<string, unknown>;
    editors.place(request.bounds, request.visible);
    return { ok: true };
  }
  if (command === "set_second_editor_dock_size") {
    if (role !== "primary") {
      throw new Error("Only the primary editor may resize the second editor");
    }
    if (!editors || !payload || typeof payload !== "object") {
      throw new Error("Secondary editor host is unavailable");
    }
    const presentation = await editors.setDockSize(
      (payload as Record<string, unknown>).dockSize,
    );
    return { ok: true, presentation };
  }
  if (command === "set_second_editor_mode") {
    if (!editors || !payload || typeof payload !== "object") {
      throw new Error("Secondary editor host is unavailable");
    }
    const mode = String((payload as Record<string, unknown>).mode || "") as ElectronEditorSurfaceMode;
    if (!["closed", "docked", "collapsed", "detached"].includes(mode)) {
      throw new Error("Secondary editor mode is invalid");
    }
    sidebar?.releasePanelOwners();
    if (mode === "closed" && sidebar) {
      for (const p of sidebar.panelSnapshot().panels) sidebar.panelAction("return", p.surfaceId, p.presentationId);
    }
    const presentation = await editors.setMode(mode);
    return { ok: true, presentation };
  }
  if (command === "minimize_second_window" || command === "toggle_maximize_second_window") {
    if (role !== "secondary" || !editors?.controlDetached(event.sender, command)) {
      throw new Error("Second window is not detached");
    }
    return { ok: true };
  }
  if (command === "second_editor_ready") {
    if (role !== "secondary" || !editors?.handleReady(event.sender)) {
      throw new Error("Rejected secondary editor ready signal");
    }
    return { ok: true };
  }
  if (command === "docked_editor_ready") {
    if (role !== "primary" || !editors?.dockedReady()) {
      throw new Error("Rejected docked editor ready signal");
    }
    return { ok: true };
  }
  if (command === "set_docked_editor_history") {
    if (!editors || !payload || typeof payload !== "object" || !("historical" in payload)
        || typeof payload.historical !== "boolean" || payload.historical !== (role === "primary")) {
      throw new Error("Invalid historical presentation handoff");
    }
    await editors.setHistoricalDock(payload.historical);
    return { ok: true };
  }
  if (command === "set_projection_probe_enabled") {
    if (role !== "primary") {
      throw new Error("Only the primary editor may configure the projection probe");
    }
    const request = payload && typeof payload === "object"
      ? payload as Record<string, unknown>
      : {};
    const secondary = editors
      ? await editors.setProjectionProbeEnabled(
          request.enabled === true,
          request.clear !== false,
        )
      : { available: false, role: "secondary", reason: "registry_unavailable" };
    return { ok: true, secondary };
  }
  if (command === "inspect_projection_probe") {
    if (role !== "primary") {
      throw new Error("Only the primary editor may inspect the projection probe");
    }
    const secondary = editors
      ? await editors.inspectProjectionProbe()
      : { available: false, role: "secondary", reason: "registry_unavailable" };
    return { ok: true, secondary };
  }
  if (command === "wait_for_app_prerequisites") {
    const appId = payload && typeof payload === "object"
      ? String((payload as Record<string, unknown>).appId || "").trim()
      : "";
    if (appId === "code_te2") {
      if (!runTargetRelays) throw new Error("Run target relay is not initialized");
      ensureElectronUiIpcConnected();
      await runTargetRelays.waitUntilProjectionReady();
    }
    return { ok: true };
  }
  if (command === "release_run_target_surface") {
    runProfileRuntime?.release(String(payload || ""));
    return { ok: true };
  }
  if (command === "register_run_target_surface") {
    if (!payload || typeof payload !== "object") {
      throw new Error("Run Profile runtime registration payload is invalid");
    }
    const registration = payload as {
      runtime: Parameters<ElectronRunProfileRuntime["registerDirect"]>[0];
      url: string;
      route?: Parameters<ElectronRunProfileRuntime["registerDirect"]>[2];
    };
    runProfileRuntime?.registerDirect(
      registration.runtime,
      registration.url,
      registration.route,
    );
    return { ok: true };
  }
  if (command === "read_sidebar_presentation_state") {
    const request = payload as { projectPath?: unknown } | null;
    return readDesktopSidebarPresentationState(
      configuredFrameworkOrigin,
      String(request?.projectPath || ""),
    );
  }
  if (command === "read_terminal_destination") {
    return desktopTerminalDestination(configuredFrameworkOrigin);
  }
  if (command === "write_terminal_destination") {
    const request = payload as { value?: unknown } | null;
    if (request?.value === undefined) throw new Error("Terminal destination is missing");
    return desktopTerminalDestination(configuredFrameworkOrigin, request.value);
  }
  if (command === "write_sidebar_presentation_state") {
    const request = payload as {
      projectPath?: unknown;
      state?: unknown;
    } | null;
    await writeDesktopSidebarPresentationState(
      configuredFrameworkOrigin,
      String(request?.projectPath || ""),
      request?.state,
    );
    return { ok: true };
  }
  if (command === "request_detached_menu" || command === "show_detached_menu" || command === "select_detached_menu") {
    const secondary = editors?.detachedContents;
    if (!secondary || !primaryView || !payload || typeof payload !== "object" || !("token" in payload)
      || typeof payload.token !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(payload.token))
      throw new Error("Invalid detached menu request");
    if (command === "show_detached_menu") {
      if (role !== "primary" || !("items" in payload)) throw new Error("Invalid detached menu owner");
      const {items} = validateElectronSidebarMenuRequest({x:0,y:0,items:payload.items});
      secondary.send("te2-desktop:detached-menu-items", payload.token, items);
    } else {
      if (secondary !== event.sender) throw new Error("Not the detached editor");
      if (command === "request_detached_menu") {
        if (!("menu" in payload) || typeof payload.menu !== "string" || !["file","edit","editor","view"].includes(payload.menu))
          throw new Error("Unknown detached menu");
        primaryView.webContents.send("te2-desktop:detached-menu", payload.menu, payload.token);
      } else {
        if (!("id" in payload) || typeof payload.id !== "string" || !/^item:[0-9]+$/.test(payload.id))
          throw new Error("Unknown detached menu selection");
        primaryView.webContents.send("te2-desktop:detached-menu-action", payload.token, payload.id);
      }
    }
    return;
  }
  if (command === "open_sidebar_menu") {
    const request = validateElectronSidebarMenuRequest(payload);
    const contents = event.sender;
    const secondary = role === "secondary";
    const window = secondary ? editors?.ownerWindow(contents) : ownerWindowForApp;
    if (!window || window.isDestroyed()) {
      throw new Error("Sidebar menu host is unavailable");
    }
    const bounds = secondary ? editors?.panelHostBounds() : boundsForOwner();
    if (!bounds) throw new Error("Editor menu host is unavailable");
    const zoom = Math.max(0.25, contents.getZoomFactor());
    const x = Math.max(
      bounds.x,
      Math.min(bounds.x + bounds.width, bounds.x + Math.round(request.x * zoom)),
    );
    const y = Math.max(
      bounds.y,
      Math.min(bounds.y + bounds.height, bounds.y + Math.round(request.y * zoom)),
    );
    return await new Promise<{ selectedId: string | null }>((resolveMenu) => {
      let settled = false;
      const settle = (selectedId: string | null) => {
        if (settled) return;
        settled = true;
        resolveMenu({ selectedId });
      };
      const template: MenuItemConstructorOptions[] = request.items.map((item) => {
        if (item.type === "separator") return { type: "separator" };
        if (item.type === "label") {
          return { label: item.label, enabled: false };
        }
        return {
          label: item.label,
          enabled: item.enabled,
          click: () => settle(item.id),
        };
      });
      Menu.buildFromTemplate(template).popup({
        window,
        x,
        y,
        callback: () => settle(null),
      });
    });
  }
  if (command === "place_sidebar_surface") {
    const request = validateElectronSidebarSurfacePlaceRequest(payload);
    if (!sidebar) {
      throw new Error("Sidebar surface host is unavailable");
    }
    return await sidebar.place(
      request.descriptor,
      request.bounds,
      request.visible,
    );
  }
  if (command === "secondary_panel_snapshot") return sidebar?.panelSnapshot() ?? { panels: [], active: "" };
  if (command === "secondary_panel_action") {
    if (!sidebar || !editors || !payload || typeof payload !== "object" || !("action" in payload))
      throw new Error("Secondary panel host unavailable");
    const action = payload.action;
    if (action === "files") { sidebar.selectFiles(); return; }
    if (action === "menu") {
      const ref = validateElectronSidebarSurfaceReference(payload);
      const registry = sidebar;
      const matches = () => registry.panelSnapshot().panels.some(p => p.surfaceId === ref.surfaceId && p.presentationId === ref.presentationId);
      if (!matches()) return;
      Menu.buildFromTemplate([
        {label: "Return to sidebar", click: () => { if (matches()) registry.panelAction("return", ref.surfaceId, ref.presentationId || "", true); }},
        {label: "Close panel", click: () => registry.requestPanelClose(ref.surfaceId, ref.presentationId || "")},
      ]).popup({window: BrowserWindow.fromWebContents(event.sender) ?? ownerWindowForApp ?? undefined});
      return;
    }
    if (action !== "select" && action !== "return" && !(action === "transfer" && role === "primary"))
      throw new Error("Invalid secondary panel action");
    const ref = validateElectronSidebarSurfaceReference(payload);
    if (action === "transfer") await editors.revealPanelHost();
    sidebar.panelAction(action, ref.surfaceId, ref.presentationId || "", true);
    return;
  }
  if (command === "secondary_panel_placement") {
    if (!editors || !sidebar || !payload || typeof payload !== "object" ||
        !("bounds" in payload) || !payload.bounds || typeof payload.bounds !== "object") throw new Error("Invalid panel bounds");
    if (editors.nativePanelHost !== (role === "secondary")) return;
    const ref = validateElectronSidebarSurfaceReference(payload);
    const b = payload.bounds;
    if (!("x" in b && "y" in b && "width" in b && "height" in b) ||
        typeof b.x !== "number" || typeof b.y !== "number" || typeof b.width !== "number" || typeof b.height !== "number" ||
        ![b.x,b.y,b.width,b.height].every(Number.isFinite)) throw new Error("Invalid panel coordinates");
    const owner = role === "secondary" ? editors.ownerWindow(event.sender) : ownerWindowForApp;
    if (!owner) return;
    const base = role === "secondary" ? editors.panelHostBounds() : boundsForOwner();
    const zoom = event.sender.getZoomFactor();
    const x = Math.max(0, Math.min(base.width, Math.round(b.x * zoom)));
    const y = Math.max(0, Math.min(base.height, Math.round(b.y * zoom)));
    sidebar.placePanel(ref.surfaceId, ref.presentationId || "", {
      x: base.x+x, y: base.y+y, width: Math.max(0, Math.min(base.width-x, Math.round(b.width*zoom))),
      height: Math.max(0, Math.min(base.height-y, Math.round(b.height*zoom))),
    }, owner);
    return;
  }
  if (command === "detach_sidebar_surface") {
    const request = validateElectronSidebarSurfaceDetachRequest(payload);
    if (!sidebar) {
      throw new Error("Detached Sidebar surface host is unavailable");
    }
    return sidebar.detach(request.descriptor, request.focus);
  }
  if (command === "focus_sidebar_surface") {
    const reference = validateElectronSidebarSurfaceReference(payload);
    return {
      ok: sidebar?.focus(
        reference.surfaceId,
        reference.presentationId,
      ) || false,
    };
  }
  if (command === "refresh_sidebar_surface") {
    const reference = validateElectronSidebarSurfaceReference(payload);
    return {
      ok: sidebar?.refresh(
        reference.surfaceId,
        reference.presentationId,
      ) || false,
    };
  }
  if (command === "close_sidebar_surface") {
    const reference = validateElectronSidebarSurfaceReference(payload);
    sidebar?.close(
      reference.surfaceId,
      reference.presentationId,
      true,
    );
    return { ok: true };
  }
  if (command === "reconcile_sidebar_surfaces") {
    const request = validateElectronSidebarSurfaceReconcileRequest(payload);
    sidebar?.reconcile(request.surfaceIds);
    return { ok: true };
  }
  if (command === "reload") {
    const contents = event.sender;
    setImmediate(() => {
      if (!contents.isDestroyed()) {
        contents.reloadIgnoringCache();
      }
    });
    return { ok: true };
  }
  const contents = event.sender;
  setImmediate(() => {
    if (primaryView?.webContents === contents && !contents.isDestroyed()) {
      if (child) child.window.close();
      else if (appView === primaryView) sendToShell("te2-desktop:steer", "home");
    }
  });
  return { ok: true };
}

function installContextMenu(
  contents: WebContents,
  explicitOwnerWindow?: BrowserWindow | (() => BrowserWindow | null),
): void {
  // Use Chromium’s native text-selection toolbar on Electromux Android.
  if (process.platform === "android" && "checkAndroidPermissions" in app) return;
  installTextContextMenu(contents, () => {
    const configuredOwner = typeof explicitOwnerWindow === "function"
      ? explicitOwnerWindow()
      : explicitOwnerWindow;
    return configuredOwner || BrowserWindow.fromWebContents(contents) || mainWindow;
  });
}

function createAppView(child?: BrowserWindow): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      preload: resolve(app.getAppPath(), "dist", "app-view-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: ELECTRON_FRAMEWORK_PARTITION,
    },
  });
  view.setBackgroundColor("#111315");
  trustedFrameworkContents.add(view.webContents);
  view.webContents.once("destroyed", () => {
    trustedFrameworkContents.delete(view.webContents);
  });
  view.webContents.setZoomFactor(settings.zoomLevel);
  installContextMenu(view.webContents, child);
  view.webContents.on("dom-ready", () => {
    void view.webContents.insertCSS(APP_NATIVE_STYLE, { cssOrigin: "user" }).catch((error) => {
      console.error(`[te2-desktop] Failed to install app chrome CSS: ${errorMessage(error)}`);
    });
    void installChromiumScrollbars(view.webContents, "app-view");
  });

  const notify = () => sendNavigation(view.webContents, child ?? mainWindow);
  const sidebar = () => child ? appWindows.get(child.webContents)?.registries.sidebar : detachedSurfaceRegistry;
  view.webContents.on("will-navigate", (event, url) => {
    if (child && new URL(url).origin !== relay.browserOrigin) {
      event.preventDefault();
      return;
    }
    sidebar()?.suspendEmbedded();
    closeSurfaceWindows(child ?? mainWindow);
    dialogHost?.closeForOwner(view.webContents);
  });
  view.webContents.on("did-navigate", notify);
  view.webContents.on("did-navigate-in-page", () => {
    closeSurfaceWindows(child ?? mainWindow);
    dialogHost?.closeForOwner(view.webContents);
    notify();
  });
  view.webContents.on("did-finish-load", notify);
  view.webContents.on(
    "did-frame-finish-load",
    (_event, isMainFrame, frameProcessId, frameRoutingId) => {
      if (isMainFrame) return;
      const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
      if (!frame || frame.isDestroyed()) return;
      void runProfileRuntime?.injectFrame(frame).catch((error) => {
        console.error(
          `[te2-desktop] Run Profile console injection failed: ${errorMessage(error)}`,
        );
      });
    },
  );
  view.webContents.on("page-title-updated", (event) => {
    event.preventDefault();
    notify();
  });
  view.webContents.on("did-fail-load", (_event, code, description, url) => {
    if (code !== -3) {
      console.error(`[te2-desktop] App load failed ${code} ${description}: ${url}`);
    }
  });
  view.webContents.on("render-process-gone", (_event, details) => {
    sidebar()?.suspendEmbedded();
    closeSurfaceWindows(child ?? mainWindow);
    dialogHost?.closeForOwner(view.webContents);
    console.error(`[te2-desktop] App renderer exited: ${details.reason}`);
  });
  view.webContents.on("did-create-window", (window, details) => {
    if (details.frameName !== "te2-modal-surface") {
      if (!window.isDestroyed()) window.close();
      return;
    }
    registerModalSurface(window, child ?? mainWindow);
  });
  view.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url === "about:blank" && frameName === "te2-modal-surface") {
      return {
        action: "allow",
        outlivesOpener: false,
        overrideBrowserWindowOptions: modalSurfaceOptions(child ?? mainWindow),
      };
    }
    try {
      const target = new URL(url);
      if (target.origin === relay.browserOrigin) {
        void view.webContents.loadURL(target.href);
      }
    } catch {
      // Reject malformed popup URLs.
    }
    return { action: "deny" };
  });

  return view;
}

function installFrameworkPermissionPolicy(): void {
  session.fromPartition(ELECTRON_FRAMEWORK_PARTITION).setPermissionRequestHandler(
    (requestingContents, permission, callback) => {
      let allowed = false;
      try {
        const url = new URL(requestingContents.getURL());
        const loopback =
          url.hostname === "127.0.0.1" ||
          url.hostname === "localhost" ||
          url.hostname === "::1" ||
          url.hostname === "[::1]";
        allowed = trustedFrameworkContents.has(requestingContents) &&
          loopback &&
          ["clipboard-read", "clipboard-sanitized-write"].includes(
            String(permission),
          );
      } catch {
        allowed = false;
      }
      callback(allowed);
    },
  );
}

function handleDetachedSurfaceReady(event: IpcMainEvent): void {
  if (!detachedSurfaceRegistry?.handleShellReady(event.sender) &&
      ![...appWindows.values()].some(child => child.registries.sidebar.handleShellReady(event.sender))) {
    console.warn("[te2-desktop] Rejected detached surface ready event");
  }
}

function handleDetachedSurfaceAction(
  event: IpcMainEvent,
  rawAction: unknown,
): void {
  let action;
  try {
    action = validateElectronSidebarSurfaceAction(rawAction);
  } catch (error) {
    console.warn(`[te2-desktop] Rejected detached surface action: ${errorMessage(error)}`);
    return;
  }
  if (!detachedSurfaceRegistry?.handleShellAction(event.sender, action) &&
      ![...appWindows.values()].some(child => child.registries.sidebar.handleShellAction(event.sender, action))) {
    console.warn("[te2-desktop] Rejected detached surface action sender");
  }
}

async function navigateApp(rawUrl: string): Promise<{ url: string; focused?: boolean }> {
  const target = new URL(rawUrl, `${relay.browserOrigin}/`);
  if (target.origin !== relay.browserOrigin || !/^https?:$/.test(target.protocol)) {
    throw new Error("Framework app navigation must use the desktop relay origin");
  }
  const id = target.pathname.match(/^\/app\/([\w.-]+)(?:\/|$)/)?.[1] ||
    (target.pathname === "/app" ? target.searchParams.get("app_id") : "") || "";
  if (focusExistingApp(id)) return { url: target.href, focused: true };
  target.searchParams.set("gv_native", "1");
  target.searchParams.set("te2_framework_origin", configuredFrameworkOrigin);
  closeAppView();
  appView = createAppView();
  primaryAppId = id;
  mainWindow?.contentView.addChildView(appView);
  resizeAppView();
  syncAppViewCorners();
  const opened = appView;
  await opened.webContents.loadURL(target.href);
  if (opened === appView) void androidSession?.appOpened(true).catch(sessionError);
  return { url: target.href };
}

function connectElectronUiIpc(): void {
  uiIpcClient?.disconnect();
  uiIpcClient = new ElectronUiIpcClient(
    `electron:${electronClientIdentities.primaryClientInstanceId}`,
    (projection) => {
      void runTargetRelays?.updateRouteProjection(projection).catch((error) => {
        console.warn(`[te2-run-target] route projection rejected: ${errorMessage(error)}`);
      });
    },
    () => runTargetRelays?.suspendRouteProjection(),
  );
  uiIpcClient.connect(configuredFrameworkOrigin);
}

function ensureElectronUiIpcConnected(): void {
  if (!uiIpcClient) {
    connectElectronUiIpc();
    return;
  }
  uiIpcClient.ensureConnected(configuredFrameworkOrigin);
}

async function saveConnection(params: Record<string, unknown>): Promise<{
  settings: DesktopShellSettings;
  browserFrameworkOrigin: string;
  connectionChanged: boolean;
}> {
  const candidate: DesktopShellSettings = {
    ...settings,
    ...(settings.androidInspector && params.androidInspector !== undefined
      ? { androidInspector: params.androidInspector === "chromium" ? "chromium" as const : "eruda" as const } : {}),
    showDevToolsButton: params.showDevToolsButton === undefined
      ? settings.showDevToolsButton
      : params.showDevToolsButton === true,
    frameworkHost: String(params.frameworkHost || "").trim(),
    frameworkPort: Number(params.frameworkPort),
    startLocalFrameworkOnLaunch: params.startLocalFrameworkOnLaunch === undefined
      ? settings.startLocalFrameworkOnLaunch
      : params.startLocalFrameworkOnLaunch === true,
    autostart: params.autostart === undefined
      ? settings.autostart
      : params.autostart === true,
    preferredAppId: params.preferredAppId === undefined
      ? settings.preferredAppId
      : String(params.preferredAppId || "").trim(),
  };
  const previousOrigin = configuredFrameworkOrigin;
  const nextOrigin = frameworkOrigin(candidate);
  settings = await writeDesktopSettings(candidate);
  configuredFrameworkOrigin = nextOrigin;
  if (nextOrigin !== previousOrigin) {
    closeAppWindows();
    await runTargetRelays?.stopAll();
    uiIpcClient?.connect(nextOrigin);
    runProfileRuntime?.clear();
    relay.retarget(nextOrigin);
    closeAppView();
  }
  localFrameworkController?.publishCurrent();
  return {
    settings,
    browserFrameworkOrigin: relay.browserOrigin,
    connectionChanged: nextOrigin !== previousOrigin,
  };
}

function frameworkBookmarksResult(): {
  bookmarks: DesktopFrameworkBookmarkView[];
} {
  return { bookmarks: frameworkBookmarkViews(settings.frameworkBookmarks) };
}

async function saveFrameworkBookmark(
  params: Record<string, unknown>,
): Promise<{ bookmarks: DesktopFrameworkBookmarkView[] }> {
  settings = await writeDesktopSettings({
    ...settings,
    frameworkBookmarks: upsertFrameworkBookmark(
      settings.frameworkBookmarks,
      params,
    ),
  });
  return frameworkBookmarksResult();
}

async function removeFrameworkBookmark(
  params: Record<string, unknown>,
): Promise<{ bookmarks: DesktopFrameworkBookmarkView[] }> {
  settings = await writeDesktopSettings({
    ...settings,
    frameworkBookmarks: deleteFrameworkBookmark(
      settings.frameworkBookmarks,
      params.name,
    ),
  });
  return frameworkBookmarksResult();
}

let installer: FrameworkInstaller | undefined;
let installation: Promise<void> | undefined;

function launcherState(state: LocalFrameworkState) {
  if (!installer) return state;
  const canInstall = !installation && !installer.active() && !state.commandDetected &&
    state.commandSource === "none" && !state.venvPath && !localFrameworkConfig.error &&
    !["running", "starting", "stopping", "probing"].includes(state.phase);
  return {...state, installation: installer.snapshot(), canInstall};
}

async function installLocalFramework(params: Record<string, unknown>) {
  if (!installer || !localFrameworkController || desktopExitRequested) throw new Error("Termux installer unavailable");
  if (params?.confirmed !== true || Object.keys(params).length !== 1) throw new Error("Explicit installation confirmation required");
  await refreshLocalFrameworkConfiguration();
  const controller = localFrameworkController;
  const state = launcherState(await controller.refresh());
  if (!("canInstall" in state) || !state.canInstall || installation || desktopExitRequested) throw new Error("Installation unavailable");
  const current = installer;
  installation = current.start().then(async () => {
    await refreshLocalFrameworkConfiguration();
    current.discovered(localFrameworkConfig.commandDetected);
    await controller.refresh();
  }).catch(error => sendToShell("te2-desktop:status", errorMessage(error))).finally(() => {
    installation = undefined;
    controller.publishCurrent();
  });
  return launcherState(controller.snapshot());
}

async function refreshLocalFrameworkConfiguration(): Promise<LocalFrameworkConfigView> {
  if (!localFrameworkController?.ownsRunningProcess()) {
    localFrameworkConfig = await readLocalFrameworkConfig();
  }
  return localFrameworkConfig;
}

async function saveLocalFrameworkConfiguration(
  params: Record<string, unknown>,
): Promise<{
  config: LocalFrameworkConfigView;
  state: LocalFrameworkState;
  appliesAfterRestart: boolean;
}> {
  const appliesAfterRestart =
    localFrameworkController?.ownsRunningProcess() === true;
  localFrameworkConfig = await writeLocalFrameworkConfig(params);
  if (!localFrameworkController) {
    throw new Error("Local framework controller is unavailable");
  }
  const state = appliesAfterRestart
    ? localFrameworkController.publishCurrent()
    : await localFrameworkController.refresh();
  return { config: localFrameworkConfig, state, appliesAfterRestart };
}

let switchingHost = false;
async function switchHost(bookmark: DesktopFrameworkBookmarkView, child?: AppShell): Promise<void> {
  const previous = configuredFrameworkOrigin;
  if (switchingHost || previous === bookmark.frameworkBaseUrl) return;
  switchingHost = true;
  const source = child?.view ?? appView;
  try {
    const catalog = await frameworkRequest({path: "/api/apps/catalog"}, undefined, false, bookmark.frameworkBaseUrl);
    if (previous !== configuredFrameworkOrigin || source !== (child?.view ?? appView) ||
        source?.webContents.isDestroyed() || child?.window.isDestroyed()) return;
    const path = destinationPath(catalog, child?.id ?? primaryAppId, source?.webContents.getURL() ?? "", relay.browserOrigin);
    await saveConnection({...bookmark});
    mainWindow?.show();
    mainWindow?.focus();
    sendToShell("te2-desktop:steer", "host-changed");
    if (path) await navigateApp(path);
    else sendToShell("te2-desktop:steer", "home");
  } catch (error) {
    if (configuredFrameworkOrigin !== previous) sendToShell("te2-desktop:steer", "home");
    dialog.showErrorBox("Cannot switch to " + bookmark.name, errorMessage(error));
  } finally {
    switchingHost = false;
  }
}

async function viewAction(params: Record<string, unknown>, child?: AppShell): Promise<Record<string, unknown>> {
  const target = child?.view ?? appView;
  const action = String(params.action || "");
  if (action === "hosts") {
    const { bookmarks } = frameworkBookmarksResult();
    const items: MenuItemConstructorOptions[] = [];
    for (const bookmark of bookmarks) {
      items.push({
        label: bookmark.name + " — " + bookmark.frameworkBaseUrl,
        type: "checkbox", checked: bookmark.frameworkBaseUrl === configuredFrameworkOrigin,
        click: () => void switchHost(bookmark, child),
      });
    }
    if (!bookmarks.length) items.push({label: "No framework bookmarks", enabled: false});
    Menu.buildFromTemplate(items).popup({window: child?.window ?? mainWindow ?? undefined,
      x: Math.round(Number(params.x)), y: Math.round(Number(params.y))});
    return {};
  }
  if (action === "home" && child) {
    child.window.close();
    mainWindow?.show();
    mainWindow?.focus();
  }
  else if (action === "home") closeAppView();
  else if (action === "devtools") {
    toggleDetachedDevTools(settings.showDevToolsButton, target?.webContents ?? mainWindow?.webContents);
  }
  else if (action === "back" && target?.webContents.navigationHistory.canGoBack()) {
    target.webContents.navigationHistory.goBack();
  } else if (action === "forward" && target?.webContents.navigationHistory.canGoForward()) {
    target.webContents.navigationHistory.goForward();
  } else if (action === "reload") target?.webContents.reloadIgnoringCache();
  else if (action === "recents") {
    await target?.webContents.executeJavaScript(
      'document.getElementById("btn-recents")?.click()',
      true,
    );
  } else if (action === "set_zoom") {
    if (child) {
      const zoomLevel = validZoom(params.zoomLevel);
      child.view.webContents.setZoomFactor(zoomLevel);
      child.registries.secondary.setZoomFactor(zoomLevel);
      return { zoomLevel };
    }
    settings = await writeDesktopSettings({
      ...settings,
      zoomLevel: validZoom(params.zoomLevel),
    });
    appView?.webContents.setZoomFactor(settings.zoomLevel);
    secondaryEditorRegistry?.setZoomFactor(settings.zoomLevel);
    return { zoomLevel: settings.zoomLevel };
  } else if (!action) throw new Error("Missing view action");
  return {};
}

let androidSession: AndroidSession | undefined;
function sessionError(error: unknown) {
  sendToShell("te2-desktop:status", errorMessage(error));
}

const androidSystemSettings = androidSettings(process.platform, app as Electron.App & Parameters<typeof androidSettings>[1], url => shell.openExternal(url));

function registerModalSurface(window: BrowserWindow, owner = mainWindow): void {
  surfaceWindows.set(window, owner);
  window.setMenu(null);
  void installChromiumScrollbars(window.webContents, "modal");
  installContextMenu(window.webContents);
  installCloseOnFocusHandoff(window, app, () => {
    if (surfaceWindows.has(window) && !window.isDestroyed()) window.close();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.on("closed", () => surfaceWindows.delete(window));
}

function modalSurfaceOptions(owner = mainWindow): Electron.BrowserWindowConstructorOptions {
  const [mainWidth, mainHeight] = owner?.getContentSize() || [1000, 760];
  return {
    parent: owner || undefined,
    ...DESKTOP_MODAL_WINDOW_POLICY,
    frame: false,
    show: true,
    width: Math.max(420, Math.min(1000, mainWidth - 48)),
    height: Math.max(320, Math.min(760, mainHeight - 48)),
    minWidth: 360,
    minHeight: 240,
    backgroundColor: "#111315",
    autoHideMenuBar: true,
    skipTaskbar: true,
    useContentSize: true,
  };
}

async function pickAppZip(): Promise<unknown> {
  const origin = configuredFrameworkOrigin;
  if (!(await frameworkStatus()).online || origin !== configuredFrameworkOrigin || !mainWindow) {
    throw new Error("Selected TE2 host is unavailable. Connect before installing an app.");
  }
  const picker = new BrowserWindow({
    ...modalSurfaceOptions(), show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  registerModalSurface(picker);
  const closed = new Promise<null>(resolve => picker.once("closed", () => resolve(null)));
  try {
    const url = relay.browserOrigin + "/static/app-install-picker.html";
    await picker.loadURL(url);
    if (picker.isDestroyed()) return null;
    if (picker.webContents.getURL() !== url) throw new Error("Unexpected installer destination");
    if (!await picker.webContents.executeJavaScript("typeof window.packageSelection?.then === 'function'")) {
      throw new Error("Selected host is missing the TE2 app picker. Update its framework assets.");
    }
    picker.show();
    const path: unknown = await Promise.race([closed, picker.webContents.executeJavaScript("window.packageSelection")]);
    if (path === null) return null;
    if (typeof path !== "string" || !/\.zip$/i.test(path)) throw new Error("Choose a ZIP on a matching TE2 server.");
    picker.hide();
    if (origin !== configuredFrameworkOrigin) throw new Error("Host changed. Choose the ZIP again.");
    const info = await frameworkRequest({path: "/api/apps/install/preview", method: "POST"}, {path});
    return {origin, path, info};
  } finally {
    if (!picker.isDestroyed()) picker.destroy();
  }
}

async function nativeRequest(
  method: NativeRequestMethod,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === "get_android_system_settings") {
    const result = await androidSystemSettings.read();
    return result && {...result, session: androidSession?.state()};
  }
  if (method === "save_android_session_settings") {
    if (!androidSession) throw new Error("Android session service unavailable");
    await androidSession.configure(params.enabled, params.keepCpuAwake);
    return androidSession.state();
  }
  if (method === "open_android_system_settings") return androidSystemSettings.open(params.destination);
  if (method === "get_settings") return settings;
  if (method === "get_browser_framework_origin") return { origin: relay.browserOrigin };
  if (method === "save_settings") return saveConnection(params);
  if (method === "get_framework_bookmarks") return frameworkBookmarksResult();
  if (method === "upsert_framework_bookmark") return saveFrameworkBookmark(params);
  if (method === "delete_framework_bookmark") return removeFrameworkBookmark(params);
  if (method === "pick_local_framework_path") {
    const { field, currentPath } = params;
    if (field !== "command" && field !== "venvPath") throw new Error("Unknown framework path field");
    if (!mainWindow) throw new Error("Settings window is unavailable");
    const directory = field === "venvPath";
    const result = await dialog.showOpenDialog(mainWindow, {
      title: directory ? "Choose virtual environment directory" : "Choose TE2 executable",
      properties: [directory ? "openDirectory" : "openFile"],
      defaultPath: typeof currentPath === "string" && isAbsolute(currentPath) ? currentPath : undefined,
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  }
  if (method === "get_local_framework_config") {
    return refreshLocalFrameworkConfiguration();
  }
  if (method === "save_local_framework_config") {
    if (installation) throw new Error("Installation is active");
    return saveLocalFrameworkConfiguration(params);
  }
  if (method === "install_local_framework") return installLocalFramework(params);
  if (method === "cancel_local_framework_install") {
    if (!installer || !localFrameworkController) throw new Error("Termux installer unavailable");
    await installer.cancel();
    await installation;
    return launcherState(localFrameworkController.snapshot());
  }
  if (method === "get_local_framework_state") {
    if (!localFrameworkController) throw new Error("Local framework controller is unavailable");
    await refreshLocalFrameworkConfiguration();
    return launcherState(await localFrameworkController.refresh());
  }
  if (method === "start_local_framework") {
    if (!localFrameworkController) throw new Error("Local framework controller is unavailable");
    await refreshLocalFrameworkConfiguration();
    if (installation) throw new Error("Installation is active");
    return launcherState(await localFrameworkController.start());
  }
  if (method === "stop_local_framework") {
    if (!localFrameworkController) throw new Error("Local framework controller is unavailable");
    return localFrameworkController.stop();
  }
  if (method === "use_local_framework") {
    if (!localFrameworkController) throw new Error("Local framework controller is unavailable");
    return localFrameworkController.useLocal();
  }
  if (method === "pick_app_zip") return pickAppZip();
  if (method === "focus_app_window") {
    if (params.origin !== configuredFrameworkOrigin) throw new Error("Host changed. Refresh the launcher.");
    return typeof params.id === "string" && focusExistingApp(params.id);
  }
  if (method === "uninstall_app" || method === "open_app_window") {
    const { id, origin } = params;
    if (origin !== configuredFrameworkOrigin || typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) {
      throw new Error("Host or app changed. Refresh the launcher.");
    }
    if (method === "uninstall_app") {
      return frameworkRequest({path: `/api/apps/${id}/uninstall`, method:"POST", body:{confirm:id}}, undefined, true);
    }
    if (focusExistingApp(id)) return {ok:true};
    await frameworkRequest({path: `/api/apps/${id}/open`, method:"POST", body:{params:{}}});
    if (origin !== configuredFrameworkOrigin) throw new Error("Host changed. Refresh the launcher.");
    if (!focusExistingApp(id)) await openAppShell(id);
    return {ok:true};
  }
  if (method === "install_app_zip") {
    const {origin, path, sha256} = params;
    if (origin !== configuredFrameworkOrigin || typeof path !== "string" ||
        typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error("Host or package changed. Choose the ZIP again.");
    }
    return frameworkRequest({path: "/api/apps/install", method: "POST"}, {path, sha256});
  }
  if (method === "framework_request") {
    return frameworkRequest({
      path: String(params.path || ""),
      method: String(params.method || "GET"),
      body: params.body,
    });
  }
  if (method === "get_framework_status") return frameworkStatus();
  if (method === "get_fws_status") return fwsStatus();
  if (method === "get_asset_status") return assets.status(relay.browserOrigin);
  if (method === "update_assets") {
    return updateDesktopAssets(true, true);
  }
  if (method === "navigate_app") return navigateApp(String(params.url || ""));
  if (method === "view_action") return viewAction(params);
  if (method === "window_control") return controlWindow(mainWindow, params);
  if (method === "set_window_title") {
    mainWindow?.setTitle(String(params.title || "TE2 Desktop"));
    return {};
  }
  throw new Error(`Unknown native method: ${method}`);
}

function controlWindow(owner: BrowserWindow | null, params: Record<string, unknown>) {
  const action = String(params.action || "");
  if (action === "minimize") owner?.minimize();
  else if (action === "toggle_maximize") {
    if (owner?.isMaximized()) owner.unmaximize();
    else owner?.maximize();
    return { maximized: Boolean(owner?.isMaximized()) };
  } else if (action === "close") owner?.close();
  else throw new Error("Unsupported window control");
  return {};
}

function layoutAppShell({window, view, height, registries}: AppShell): void {
  if (window.isDestroyed() || view.webContents.isDestroyed()) return;
  const [width, total] = window.getContentSize();
  view.setBounds({x: 0, y: height, width, height: Math.max(0, total - height)});
  registries.secondary.layout();
  registries.sidebar.layoutEmbedded();
  if (process.platform === "linux") view.setBorderRadius(window.isMaximized() || window.isFullScreen() ? 0 : 8);
}

async function openAppShell(id: string): Promise<void> {
  const window = createShellWindow();
  const shell = window.webContents;
  const view = createAppView(window);
  const registries = createRegistries(window, () => view.webContents.isDestroyed() ? null : view,
    () => view.getBounds(), () => layoutAppShell(child));
  const child: AppShell = { window, view, id, height: shellHeaderHeight, registries };
  appWindows.set(shell, child);
  window.once("closed", () => {
    appWindows.delete(shell);
    closeSurfaceWindows(window);
    dialogHost?.closeForOwner(view.webContents);
    registries.sidebar.closeAll(false);
    registries.secondary.closeAll();
    if (id === "code_te2") runProfileRuntime?.clear();
    if (!view.webContents.isDestroyed()) view.webContents.close();
  });
  const layout = () => layoutAppShell(child);
  window.on("resize", layout);
  window.on("maximize", layout);
  window.on("unmaximize", layout);
  window.on("enter-full-screen", layout);
  window.on("leave-full-screen", layout);
  shell.on("will-navigate", event => event.preventDefault());
  try {
    await window.loadURL(`${SHELL_SCHEME}://${SHELL_HOST}/index.html?appWindow=1`);
    window.contentView.addChildView(view);
    layout();
    window.show();
    const url = new URL(`/app/${id}`, relay.browserOrigin);
    url.searchParams.set("gv_native", "1");
    url.searchParams.set("te2_framework_origin", configuredFrameworkOrigin);
    await view.webContents.loadURL(url.href);
  } catch (error) {
    if (window.isDestroyed()) return;
    window.destroy();
    throw error;
  }
}

async function childRequest(child: AppShell, method: NativeRequestMethod, params: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case "window_control": return controlWindow(child.window, params);
    case "view_action": return viewAction(params, child);
    case "framework_request":
      if (params.method === "POST" && params.path === `/api/apps/${child.id}/quit`) {
        return frameworkRequest({path: params.path, method: "POST"});
      }
      break;
    case "get_settings":
    case "get_browser_framework_origin":
    case "get_framework_status":
    case "get_asset_status":
    case "update_assets":
      return nativeRequest(method, params);
  }
  throw new Error("Unsupported app window action");
}

function createShellWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: "TE2 Desktop",
    width: 1360,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    frame: false,
    roundedCorners: true,
    backgroundColor: "#111315",
    show: false,
    webPreferences: {
      preload: resolve(app.getAppPath(), "dist", "shell-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  installContextMenu(window.webContents);
  return window;
}

function createMainWindow(): BrowserWindow {
  const window = createShellWindow();
  if (process.platform === "linux") {
    window.on("maximize", syncAppViewCorners);
    window.on("unmaximize", syncAppViewCorners);
    window.on("enter-full-screen", syncAppViewCorners);
    window.on("leave-full-screen", syncAppViewCorners);
  }
  window.on("resize", resizeAppView);
  window.on("close", () => {
    closeAppWindows();
    closeSurfaceWindows();
    dialogHost?.closeAll();
    closeAppView();
  });
  window.on("closed", () => { mainWindow = null; });
  window.webContents.on("did-finish-load", () => window.show());
  return window;
}

async function automaticAssetUpdate(): Promise<void> {
  try {
    const result = await updateDesktopAssets(false, true);
    if (!result.ok) {
      console.warn(`[te2-desktop-assets] ${result.error || "Asset update failed"}`);
    }
  } catch (error) {
    console.warn(`[te2-desktop-assets] Activation failed: ${errorMessage(error)}`);
  }
}

async function prepareConfiguredApp(shellReady: Promise<void>): Promise<string | null> {
  try {
    return await resolvePreferredAppStartupUrl({
      settings,
      configuredFrameworkOrigin,
      browserFrameworkOrigin: relay.browserOrigin,
      request: frameworkRequest,
    });
  } catch (error) {
    const message = `Preferred app was not opened: ${errorMessage(error)}`;
    console.warn(`[te2-desktop-auto-open] ${message}`);
    void shellReady.then(() => {
      if (desktopExitRequested) return;
      sendToShell("te2-desktop:status", message);
      sendToShell("te2-desktop:steer", "home");
    });
    return null;
  }
}

async function runConfiguredStartup(shellReady: Promise<void>): Promise<void> {
  await runDesktopStartupSequence({
    startLocalFrameworkOnLaunch: settings.startLocalFrameworkOnLaunch,
    startLocalFramework: async () => {
      if (desktopExitRequested) return;
      if (!localFrameworkController) {
        throw new Error("Local framework controller is unavailable");
      }
      await localFrameworkController.start();
    },
    preparePreferredApp: async () => {
      if (desktopExitRequested) return null;
      return prepareConfiguredApp(shellReady);
    },
    navigatePreferredApp: async (target) => {
      if (!desktopExitRequested) await navigateApp(target);
    },
    onLocalFrameworkError: (error) => {
      const message = `Local framework was not started: ${errorMessage(error)}`;
      console.warn(`[te2-desktop-auto-start] ${message}`);
      void shellReady.then(() => {
        if (desktopExitRequested) return;
        sendToShell("te2-desktop:status", message);
        sendToShell("te2-desktop:steer", "home");
      });
    },
  });
}

async function main(): Promise<void> {
  await app.whenReady();
  if (supportsAndroidSession(process.platform, app)) {
    androidSession = new AndroidSession(app, app.getPath("userData"), message => sendToShell("te2-desktop:status", message));
    await androidSession.load().catch(error => console.warn("[te2-desktop] Android session preferences:", errorMessage(error)));
  }
  Menu.setApplicationMenu(null);
  await protocol.handle(SHELL_SCHEME, localShellResponse);

  [settings, localFrameworkConfig, electronClientIdentities] = await Promise.all([
    readDesktopSettings(),
    readLocalFrameworkConfig(),
    readDesktopIdentities(),
  ]);
  configuredFrameworkOrigin = frameworkOrigin(settings);
  const assetSeed = resolve(app.getAppPath(), "editor-assets.zip");
  try {
    if ((await stat(assetSeed).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }))?.isFile()) await assets.seedFromArchive(assetSeed);
  } catch (error) {
    console.warn(`[te2-desktop-assets] Bundled seed failed: ${errorMessage(error)}`);
  }
  relay = await startFrameworkRelay(configuredFrameworkOrigin, assets, await readPreferredRelayPort());
  if (localFrameworkConfig.error) {
    console.warn(`[te2-local] ${localFrameworkConfig.error}`);
  }
  const prefix = "/data/data/com.termux/files/usr";
  // Android Node omits process.getuid(). The private profile belongs to this APK's UID.
  const termuxPrefix = process.platform === "android" ? await stat(prefix).catch(() => null) : null;
  if (termuxPrefix?.isDirectory() && termuxPrefix.uid === (await stat(app.getPath("userData"))).uid) {
    installer = new FrameworkInstaller({
      environment: {...process.env, PREFIX: prefix, TMPDIR: prefix + "/tmp",
        PATH: prefix + "/bin:" + prefix + "/bin/applets:/system/bin",
        HOME: "/data/data/com.termux/files/home", LD_PRELOAD: prefix + "/lib/libtermux-exec.so"},
      changed: () => localFrameworkController?.publishCurrent(),
    });
  }
  localFrameworkController = new LocalFrameworkController({
    waitIndefinitelyForStartup: true,
    getLaunchConfig: () => localFrameworkConfig,
    getSelectedOrigin: () => configuredFrameworkOrigin,
    selectLocal: async (port) => {
      const localOrigin = `http://127.0.0.1:${port}`;
      if (configuredFrameworkOrigin === localOrigin) return;
      await saveConnection({
        frameworkHost: "127.0.0.1",
        frameworkPort: port,
      });
    },
    publish: (state: LocalFrameworkState) => {
      sendToShell("te2-desktop:local-framework-state", launcherState(state));
    },
  });
  runTargetRelays = new RunTargetRelayManager(() => configuredFrameworkOrigin);
  connectElectronUiIpc();
  runProfileRuntime = new ElectronRunProfileRuntime(
    session.fromPartition(ELECTRON_FRAMEWORK_PARTITION),
    () => relay.browserOrigin,
  );
  installFrameworkPermissionPolicy();

  mainWindow = createMainWindow();
  const primary = createRegistries(mainWindow, () => appView, appViewBounds, resizeAppView);
  secondaryEditorRegistry = primary.secondary;
  detachedSurfaceRegistry = primary.sidebar;
  dialogHost = new DesktopDialogHost({
    getMainWindow: () => mainWindow,
    getAppContents: () => appView?.webContents || null,
    isTrustedAppContents: (contents) =>
      !!childFor(contents) || secondaryEditorRegistry?.ownsContents(contents) === true,
    getOwnerWindow: (contents) => {
      const child = childFor(contents);
      return child ? child.registries.secondary.ownerWindow(contents) || child.window :
        secondaryEditorRegistry?.ownerWindow(contents) || mainWindow;
    },
    getRelayOrigin: () => relay.browserOrigin,
    getAppPath: () => app.getAppPath(),
    shellUrl: `${SHELL_SCHEME}://${SHELL_HOST}/dialog/index.html`,
    installContextMenu,
  });
  dialogHost.registerIpc();
  ipcMain.on("te2-desktop:shell-header-height", onShellHeaderHeight);
  ipcMain.on("te2-desktop:sidebar-surface-ready", handleDetachedSurfaceReady);
  ipcMain.on("te2-desktop:sidebar-surface-action", handleDetachedSurfaceAction);
  ipcMain.handle(
    "te2-desktop:native-request",
    (event, method: NativeRequestMethod, params: Record<string, unknown> = {}) => {
      const child = appWindows.get(event.sender);
      if (child && event.senderFrame === event.sender.mainFrame) {
        return settleNativeRequest(() => childRequest(child, method, params));
      }
      if (!mainWindow || event.sender !== mainWindow.webContents) {
        throw new Error("Rejected desktop request from an untrusted renderer");
      }
      return settleNativeRequest(() => nativeRequest(method, params));
    },
  );
  ipcMain.handle("te2-desktop:app-view-control", handleAppViewControl);
  const shellReady = new Promise<void>((resolve) => {
    const onShellReady = (event: IpcMainEvent) => {
      if (!mainWindow || event.sender !== mainWindow.webContents) return;
      ipcMain.off("te2-desktop:shell-ready", onShellReady);
      const contents = appView?.webContents;
      if (contents && !contents.isDestroyed() && contents.getURL()) {
        sendNavigation(contents);
      }
      resolve();
    };
    ipcMain.on("te2-desktop:shell-ready", onShellReady);
  });
  const startup = runConfiguredStartup(shellReady).catch((error) => {
    const message = `Desktop startup failed: ${errorMessage(error)}`;
    console.warn(`[te2-desktop-startup] ${message}`);
    void shellReady.then(() => {
      if (desktopExitRequested) return;
      sendToShell("te2-desktop:status", message);
      sendToShell("te2-desktop:steer", "home");
    });
  });
  configuredStartupPromise = startup;
  void startup.finally(() => {
    if (configuredStartupPromise === startup) configuredStartupPromise = null;
  });
  await mainWindow.loadURL(`${SHELL_SCHEME}://${SHELL_HOST}/index.html`);

  console.log(
    `[te2-desktop] Electron ${process.versions.electron}; Chromium ${process.versions.chrome}; ` +
    `ozone=${app.commandLine.getSwitchValue("ozone-platform") || "default"}; ` +
    `desktop-session=${process.env.XDG_SESSION_TYPE || "unknown"}; relay=${relay.browserOrigin}`,
  );
  void automaticAssetUpdate();

  const exitAfterSeconds = Number(process.env.TE2_DESKTOP_EXIT_AFTER_SECONDS || 0);
  if (Number.isFinite(exitAfterSeconds) && exitAfterSeconds > 0) {
    setTimeout(() => mainWindow?.close(), exitAfterSeconds * 1_000);
  }
}

let ownedFrameworkShutdownStarted = false;
let ownedFrameworkShutdownComplete = false;

app.on("window-all-closed", () => app.quit());
app.on("before-quit", (event) => {
  desktopExitRequested = true;
  if (
    !ownedFrameworkShutdownComplete
    && (
      installation !== undefined
      || configuredStartupPromise !== null
      || localFrameworkController?.ownsRunningProcess()
    )
  ) {
    event.preventDefault();
    if (!ownedFrameworkShutdownStarted) {
      ownedFrameworkShutdownStarted = true;
      void Promise.all([configuredStartupPromise, installer?.dispose(), installation])
        .catch((error) => {
          console.warn(
            `[te2-desktop] Startup interrupted during exit: ${errorMessage(error)}`,
          );
        })
        .then(() => stopOwnedFrameworkForElectronExit(localFrameworkController))
        .catch((error) => {
          console.warn(
            `[te2-desktop] Owned framework shutdown failed: ${errorMessage(error)}`,
          );
        })
        .finally(() => {
          ownedFrameworkShutdownComplete = true;
          app.quit();
        });
    }
    return;
  }
  localFrameworkController = null;
  ipcMain.removeHandler("te2-desktop:app-view-control");
  ipcMain.off("te2-desktop:shell-header-height", onShellHeaderHeight);
  ipcMain.removeListener(
    "te2-desktop:sidebar-surface-ready",
    handleDetachedSurfaceReady,
  );
  ipcMain.removeListener(
    "te2-desktop:sidebar-surface-action",
    handleDetachedSurfaceAction,
  );
  detachedSurfaceRegistry?.closeAll(false);
  detachedSurfaceRegistry = null;
  secondaryEditorRegistry?.closeAll();
  secondaryEditorRegistry = null;
  closeAppView();
  dialogHost?.dispose();
  dialogHost = null;
  void runTargetRelays?.stopAll();
  runTargetRelays = null;
  uiIpcClient?.disconnect();
  uiIpcClient = null;
  runProfileRuntime?.clear();
  runProfileRuntime = null;
  void relay?.stop();
});

void main().catch((error) => {
  console.error(`[te2-desktop] ${errorMessage(error)}`);
  app.exit(1);
});
