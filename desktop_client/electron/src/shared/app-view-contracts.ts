import type { AssetStatus, AssetUpdateResult } from "./contracts";

export const ELECTRON_FRAMEWORK_PARTITION = "persist:te2-framework";
export const ELECTRON_CONSOLE_WORKER_LABEL = "electron:main_page";

export const ELECTRON_APP_VIEW_IDENTITY = Object.freeze({
  client: "electron",
  surface: "framework-app-view",
  consoleWorkerLabel: ELECTRON_CONSOLE_WORKER_LABEL,
} as const);

export const ELECTRON_APP_VIEW_COMMANDS = [
  "inspect",
  "reload",
  "home",
  "read_client_identity",
  "reset_client_identity",
  "wait_for_app_prerequisites",
  "force_asset_update",
  "register_run_target_surface",
  "release_run_target_surface",
  "read_sidebar_presentation_state",
  "read_terminal_destination",
  "write_terminal_destination",
  "write_sidebar_presentation_state",
  "open_sidebar_menu",
"request_detached_menu", "show_detached_menu", "select_detached_menu",
  "place_sidebar_surface",
  "secondary_panel_action",
  "secondary_panel_placement",
  "secondary_panel_snapshot",
  "detach_sidebar_surface",
  "focus_sidebar_surface",
  "refresh_sidebar_surface",
  "close_sidebar_surface",
  "reconcile_sidebar_surfaces",
  "open_second_editor",
  "sync_second_editor_project",
  "place_second_editor_surface",
  "set_second_editor_dock_size",
  "set_second_editor_mode",
  "minimize_second_window",
  "toggle_maximize_second_window",
  "second_editor_ready",
  "docked_editor_ready",
  "set_docked_editor_history",
  "set_projection_probe_enabled",
  "inspect_projection_probe",
] as const;

export type ElectronAppViewCommand = typeof ELECTRON_APP_VIEW_COMMANDS[number];

export type ElectronAppViewInspection = {
  identity: typeof ELECTRON_APP_VIEW_IDENTITY;
  currentUrl: string;
  relayOrigin: string;
  configuredFrameworkOrigin: string;
  sessionPartition: typeof ELECTRON_FRAMEWORK_PARTITION;
  cacheSizeBytes: number;
  electronVersion: string;
  chromiumVersion: string;
  assets: AssetStatus;
  runTargets: Record<string, unknown>;
};

export type ElectronRunTargetRoute = {
  dto?: "RunTargetRoute";
  version?: 1;
  ticket: string;
  tunnelPath: string;
  preferredPort: number;
  originalUrl: string;
  expiresAt?: number;
  te2Runtime?: ElectronRunProfileRuntimeMetadata;
};

export type ElectronRunProfileRuntimeMetadata = {
  surfaceId: string;
  profileId: string;
  devRuntime: boolean;
  devTools: boolean;
  workerIdBase: string;
  workerLabel: string;
  frameworkOrigin: string;
};

export type ElectronRunTargetAuxiliaryRoute = ElectronRunTargetRoute & {
  label: string;
};

export type ElectronRunTargetRouteSet = {
  dto: "RunTargetRouteSet";
  version: 1;
  ownerId: string;
  shellId: string;
  relayGroupId: string;
  primary: ElectronRunTargetRoute;
  additional: ElectronRunTargetAuxiliaryRoute[];
  te2Runtime?: ElectronRunProfileRuntimeMetadata;
};

export type ElectronRunTargetDescriptor =
  | ElectronRunTargetRoute
  | ElectronRunTargetRouteSet;

export type ElectronSidebarPresentationMode =
  | "embedded"
  | "hidden"
  | "detached";

export type ElectronSidebarPresentationState = {
  version: 1;
  order: string[];
  foregroundHostId: string;
  lastAgentHostId: string;
  lastAgentPresentationId: string;
  presentations: Record<string, ElectronSidebarPresentationMode>;
};

export type ElectronEditorSurfaceMode =
  | "closed"
  | "docked"
  | "collapsed"
  | "detached";

export type ElectronEditorSurfaceBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ElectronEditorSurfacePresentation = {
  mode: ElectronEditorSurfaceMode;
  dockSize: number;
  detachedBounds: ElectronEditorSurfaceBounds;
  maximized: boolean;
};

export type ElectronSecondEditorOpenRequest = {
  projectPath: string;
  path: string;
  historyTicket?: string;
};

export type ElectronSecondEditorProjectRequest = {
  projectPath: string;
};

export type ElectronSecondEditorPlaceRequest = {
  bounds: ElectronEditorSurfaceBounds;
  visible: boolean;
};

export type ElectronSecondEditorCommand =
  | { type: "close" }
  | { type: "history"; projectPath: string; ticket: string }
  | {
      type: "open";
      projectPath: string;
      path: string;
    }
  | {
      type: "state";
      nativeDock?: boolean;
      projectPath: string;
      presentation: ElectronEditorSurfacePresentation;
    };

export const ELECTRON_SIDEBAR_SURFACE_DESCRIPTOR_VERSION = 2 as const;

import type { SecondaryPanelBridge } from "../../../../app/apps/code_te2/main_page/frontend/secondary-panel-contracts";
export type { SecondaryPanelBridge, SecondaryPanelSnapshot } from "../../../../app/apps/code_te2/main_page/frontend/secondary-panel-contracts";

export type ElectronSidebarSurfaceRenderer =
  | "url"
  | "persistent-extension";

export type ElectronSidebarSurfaceBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ElectronSidebarSurfaceDescriptor = {
  version: typeof ELECTRON_SIDEBAR_SURFACE_DESCRIPTOR_VERSION;
  renderer: ElectronSidebarSurfaceRenderer;
  hostId: string;
  surfaceId: string;
  presentationId: string;
  label: string;
  url: string;
  windowName: string;
  appId: string;
  projectPath: string;
  profileId: string;
  shellId: string;
  devRuntime: boolean;
  devTools: boolean;
  consoleWorkerId: string;
};

export type ElectronSidebarSurfacePlaceRequest = {
  descriptor: ElectronSidebarSurfaceDescriptor;
  bounds: ElectronSidebarSurfaceBounds;
  visible: boolean;
};

export type ElectronSidebarMenuItem =
  | { type: "label"; label: string }
  | { type: "separator" }
  | { type: "item"; id: string; label: string; enabled: boolean; checked?: boolean; shortcut?: string };

export type ElectronSidebarMenuRequest = {
  x: number;
  y: number;
  items: ElectronSidebarMenuItem[];
};

export type ElectronSidebarSurfaceAction =
  | "attach"
  | "minimize"
  | "toggle_maximize"
  | "console"
  | "devtools"
  | "refresh"
  | "stop";

export type ElectronSidebarSurfaceEvent = {
  type: "closed" | "action" | "focused";
  hostId: string;
  surfaceId: string;
  presentationId: string;
  action?: ElectronSidebarSurfaceAction;
};

export type ElectronSidebarSurfaceDetachRequest = {
  descriptor: ElectronSidebarSurfaceDescriptor;
  focus: boolean;
};

export type ElectronSidebarSurfaceReference = {
  surfaceId: string;
  presentationId?: string;
};

export type ElectronSidebarSurfaceReconcileRequest = {
  surfaceIds: string[];
};

export type ElectronDetachedSurfaceBridge = {
  ready(): void;
  action(action: ElectronSidebarSurfaceAction): void;
  onState(
    listener: (descriptor: ElectronSidebarSurfaceDescriptor) => void,
  ): () => void;
};

export type ElectronAppViewBridge = SecondaryPanelBridge & {
  readonly identity: typeof ELECTRON_APP_VIEW_IDENTITY;
  inspect(): Promise<ElectronAppViewInspection>;
  reload(): Promise<{ ok: true }>;
  home(): Promise<{ ok: true }>;
  readClientIdentity(): Promise<{ clientInstanceId: string; mainPageClientInstanceId: string }>;
  resetClientIdentity(): Promise<{ clientInstanceId: string }>;
  waitForAppPrerequisites(appId: string): Promise<{ ok: true }>;
  forceAssetUpdate(): Promise<AssetUpdateResult>;
  registerRunTargetSurface(
    runtime: ElectronRunProfileRuntimeMetadata,
    url: string,
    route?: ElectronRunTargetDescriptor,
  ): Promise<{ ok: true }>;
  releaseRunTargetSurface(surfaceId: string): Promise<{ ok: true }>;
  readSidebarPresentationState(
    projectPath: string,
  ): Promise<ElectronSidebarPresentationState>;
  readTerminalDestination(): Promise<string>;
  writeTerminalDestination(value: string): Promise<string>;
  writeSidebarPresentationState(
    projectPath: string,
    state: ElectronSidebarPresentationState,
  ): Promise<{ ok: true }>;
  openSidebarMenu(
    request: ElectronSidebarMenuRequest,
  ): Promise<{ selectedId: string | null }>;
  requestDetachedMenu(menu: string, token: string): Promise<void>;
  showDetachedMenu(token: string, items: ElectronSidebarMenuItem[]): Promise<void>;
  selectDetachedMenu(token: string, id: string): Promise<void>;
  onDetachedMenu(listener: (menu: string, token: string) => void): () => void;
  onDetachedMenuItems(listener: (token: string, items: ElectronSidebarMenuItem[]) => void): () => void;
  onDetachedMenuAction(listener: (token: string, id: string) => void): () => void;
  placeSidebarSurface(
    descriptor: ElectronSidebarSurfaceDescriptor,
    bounds: ElectronSidebarSurfaceBounds,
    visible: boolean,
  ): Promise<{ ok: true; presentationId: string }>;
  detachSidebarSurface(
    descriptor: ElectronSidebarSurfaceDescriptor,
    options?: { focus?: boolean },
  ): Promise<{ ok: true; presentationId: string }>;
  focusSidebarSurface(
    surfaceId: string,
    presentationId?: string,
  ): Promise<{ ok: boolean }>;
  refreshSidebarSurface(
    surfaceId: string,
    presentationId?: string,
  ): Promise<{ ok: boolean }>;
  closeSidebarSurface(
    surfaceId: string,
    presentationId?: string,
  ): Promise<{ ok: true }>;
  reconcileSidebarSurfaces(surfaceIds: string[]): Promise<{ ok: true }>;
  openSecondEditor(
    projectPath: string,
    path: string,
    historyTicket?: string,
    directDock?: boolean,
  ): Promise<{ ok: true; presentation: ElectronEditorSurfacePresentation }>;
  syncSecondEditorProject(
    projectPath: string,
    directDock?: boolean,
  ): Promise<{ ok: true; presentation: ElectronEditorSurfacePresentation }>;
  placeSecondEditorSurface(
    bounds: ElectronEditorSurfaceBounds,
    visible: boolean,
  ): Promise<{ ok: true }>;
  setSecondEditorDockSize(
    dockSize: number,
  ): Promise<{ ok: true; presentation: ElectronEditorSurfacePresentation }>;
  setSecondEditorMode(
    mode: ElectronEditorSurfaceMode,
  ): Promise<{ ok: true; presentation: ElectronEditorSurfacePresentation }>;
  controlDetachedSecondWindow(action: "minimize" | "toggle_maximize"): Promise<{ ok: true }>;
  secondEditorReady(): Promise<{ ok: true }>;
  dockedEditorReady(): Promise<{ ok: true }>;
  setDockedEditorHistory(historical: boolean): Promise<{ ok: true }>;
  setProjectionProbeEnabled(
    enabled: boolean,
    clear?: boolean,
  ): Promise<unknown>;
  inspectProjectionProbe(): Promise<unknown>;
  onSecondEditorCommand(
    listener: (command: ElectronSecondEditorCommand) => void,
  ): () => void;
  onSidebarSurfaceEvent(
    listener: (event: ElectronSidebarSurfaceEvent) => void,
  ): () => void;
};

export function validateElectronAppViewCommand(value: unknown): ElectronAppViewCommand {
  if (
    typeof value === "string" &&
    (ELECTRON_APP_VIEW_COMMANDS as readonly string[]).includes(value)
  ) {
    return value as ElectronAppViewCommand;
  }
  throw new Error("Unsupported Electron app-view command");
}
