import { contextBridge, ipcRenderer } from "electron";

import {
  ELECTRON_APP_VIEW_IDENTITY,
  type ElectronAppViewBridge,
  type ElectronAppViewCommand,
  type ElectronAppViewInspection,
  type ElectronRunTargetDescriptor,
  type ElectronRunProfileRuntimeMetadata,
  type ElectronSidebarSurfaceBounds,
  type ElectronSidebarSurfaceDescriptor,
  type ElectronSidebarSurfaceEvent,
  type ElectronSidebarMenuRequest,
  type ElectronSidebarPresentationState,
  type ElectronEditorSurfaceBounds,
  type ElectronEditorSurfaceMode,
  type ElectronEditorSurfacePresentation,
  type ElectronSecondEditorCommand,
  type SecondaryPanelSnapshot,
  type SecondaryPanelBridge,
} from "../shared/app-view-contracts";
import type { AssetUpdateResult } from "../shared/contracts";

import type {
  DesktopDialogPresenter,
  DialogOpenResponse,
  DialogRequest,
  DialogResult,
  DialogResultStatus,
} from "../shared/dialog-contracts";

const presenter: DesktopDialogPresenter = {
  async open(request: DialogRequest): Promise<DialogResult> {
    const response = await ipcRenderer.invoke(
      "te2-desktop:dialog-open",
      request,
    ) as DialogOpenResponse;
    if (!response || response.ok !== true) {
      throw new Error(
        response && typeof response.error === "string"
          ? response.error
          : "Desktop dialog host returned an invalid response",
      );
    }
    return response.result;
  },
  closeAll(status: DialogResultStatus = "closed"): void {
    ipcRenderer.send("te2-desktop:dialog-close-all", status);
  },
};

function invokeElectron<T>(command: ElectronAppViewCommand, payload?: unknown): Promise<T> {
  return ipcRenderer.invoke(
    "te2-desktop:app-view-control",
    command,
    payload,
  ) as Promise<T>;
}

const electronBridge: ElectronAppViewBridge = Object.freeze({
  identity: ELECTRON_APP_VIEW_IDENTITY,
  inspect(): Promise<ElectronAppViewInspection> {
    return invokeElectron("inspect");
  },
  reload(): Promise<{ ok: true }> {
    return invokeElectron("reload");
  },
  home(): Promise<{ ok: true }> {
    return invokeElectron("home");
  },
  readClientIdentity(role?: "primary" | "secondary"): Promise<{ clientInstanceId: string; mainPageClientInstanceId: string }> {
    return invokeElectron("read_client_identity", { role });
  },
  resetClientIdentity(): Promise<{ clientInstanceId: string }> {
    return invokeElectron("reset_client_identity");
  },
  waitForAppPrerequisites(appId: string): Promise<{ ok: true }> {
    return invokeElectron("wait_for_app_prerequisites", { appId });
  },
  forceAssetUpdate(): Promise<AssetUpdateResult> {
    return invokeElectron("force_asset_update");
  },
  registerRunTargetSurface(
    runtime: ElectronRunProfileRuntimeMetadata,
    url: string,
    route?: ElectronRunTargetDescriptor,
  ): Promise<{ ok: true }> {
    return invokeElectron("register_run_target_surface", { runtime, url, route });
  },
  releaseRunTargetSurface(surfaceId: string): Promise<{ ok: true }> {
    return invokeElectron("release_run_target_surface", surfaceId);
  },
  readSidebarPresentationState(
    projectPath: string,
  ): Promise<ElectronSidebarPresentationState> {
    return invokeElectron("read_sidebar_presentation_state", { projectPath });
  },
  readTerminalDestination(): Promise<string> {
    return invokeElectron("read_terminal_destination");
  },
  writeTerminalDestination(value: string): Promise<string> {
    return invokeElectron("write_terminal_destination", { value });
  },
  writeSidebarPresentationState(
    projectPath: string,
    state: ElectronSidebarPresentationState,
  ): Promise<{ ok: true }> {
    return invokeElectron("write_sidebar_presentation_state", {
      projectPath,
      state,
    });
  },
  openSidebarMenu(
    request: ElectronSidebarMenuRequest,
  ): Promise<{ selectedId: string | null }> {
    return invokeElectron("open_sidebar_menu", request);
  },
  placeSidebarSurface(
    descriptor: ElectronSidebarSurfaceDescriptor,
    bounds: ElectronSidebarSurfaceBounds,
    visible: boolean,
  ): Promise<{ ok: true; presentationId: string }> {
    return invokeElectron("place_sidebar_surface", {
      descriptor,
      bounds,
      visible,
    });
  },
  detachSidebarSurface(
    descriptor: ElectronSidebarSurfaceDescriptor,
    options: { focus?: boolean } = {},
  ): Promise<{ ok: true; presentationId: string }> {
    return invokeElectron("detach_sidebar_surface", {
      descriptor,
      focus: options.focus !== false,
    });
  },
  focusSidebarSurface(
    surfaceId: string,
    presentationId?: string,
  ): Promise<{ ok: boolean }> {
    return invokeElectron("focus_sidebar_surface", {
      surfaceId,
      presentationId,
    });
  },
  refreshSidebarSurface(
    surfaceId: string,
    presentationId?: string,
  ): Promise<{ ok: boolean }> {
    return invokeElectron("refresh_sidebar_surface", {
      surfaceId,
      presentationId,
    });
  },
  closeSidebarSurface(
    surfaceId: string,
    presentationId?: string,
  ): Promise<{ ok: true }> {
    return invokeElectron("close_sidebar_surface", {
      surfaceId,
      presentationId,
    });
  },
  reconcileSidebarSurfaces(surfaceIds: string[]): Promise<{ ok: true }> {
    return invokeElectron("reconcile_sidebar_surfaces", { surfaceIds });
  },
  openSecondEditor(
    projectPath: string,
    path: string,
    historyTicket?: string,
    directDock = false,
  ): Promise<{ ok: true; presentation: ElectronEditorSurfacePresentation }> {
    return invokeElectron("open_second_editor", { projectPath, path, historyTicket, directDock });
  },
  syncSecondEditorProject(
    projectPath: string,
    directDock = false,
  ): Promise<{ ok: true; presentation: ElectronEditorSurfacePresentation }> {
    return invokeElectron("sync_second_editor_project", { projectPath, directDock });
  },
  placeSecondEditorSurface(
    bounds: ElectronEditorSurfaceBounds,
    visible: boolean,
  ): Promise<{ ok: true }> {
    return invokeElectron("place_second_editor_surface", { bounds, visible });
  },
  setSecondEditorDockSize(
    dockSize: number,
  ): Promise<{ ok: true; presentation: ElectronEditorSurfacePresentation }> {
    return invokeElectron("set_second_editor_dock_size", { dockSize });
  },
  setSecondEditorMode(
    mode: ElectronEditorSurfaceMode,
  ): Promise<{ ok: true; presentation: ElectronEditorSurfacePresentation }> {
    return invokeElectron("set_second_editor_mode", { mode });
  },
  controlDetachedSecondWindow(action: "minimize" | "toggle_maximize"): Promise<{ ok: true }> {
    return invokeElectron(action === "minimize" ? "minimize_second_window" : "toggle_maximize_second_window");
  },
  secondEditorReady(): Promise<{ ok: true }> {
    return invokeElectron("second_editor_ready");
  },
  requestDetachedMenu(menu: string, token: string): Promise<void> {
    return invokeElectron("request_detached_menu", { menu, token });
  },
  showDetachedMenu(token: string, items: ElectronSidebarMenuRequest["items"]): Promise<void> {
    return invokeElectron("show_detached_menu", { token, items });
  },
  selectDetachedMenu(token: string, id: string): Promise<void> {
    return invokeElectron("select_detached_menu", { token, id });
  },
  onDetachedMenu(listener: (menu: string, token: string) => void) {
    const handler = (_: Electron.IpcRendererEvent, menu: string, token: string) => listener(menu, token);
    ipcRenderer.on("te2-desktop:detached-menu", handler);
    return () => { ipcRenderer.off("te2-desktop:detached-menu", handler); };
  },
  onDetachedMenuItems(listener: (token: string, items: ElectronSidebarMenuRequest["items"]) => void) {
    const handler = (_: Electron.IpcRendererEvent, token: string, items: ElectronSidebarMenuRequest["items"]) => listener(token, items);
    ipcRenderer.on("te2-desktop:detached-menu-items", handler);
    return () => { ipcRenderer.off("te2-desktop:detached-menu-items", handler); };
  },
  onDetachedMenuAction(listener: (token: string, id: string) => void) {
    const handler = (_: Electron.IpcRendererEvent, token: string, id: string) => listener(token, id);
    ipcRenderer.on("te2-desktop:detached-menu-action", handler);
    return () => { ipcRenderer.off("te2-desktop:detached-menu-action", handler); };
  },
  dockedEditorReady(): Promise<{ ok: true }> {
    return invokeElectron("docked_editor_ready");
  },
  secondaryPanelSnapshot(): Promise<SecondaryPanelSnapshot> { return invokeElectron("secondary_panel_snapshot"); },
  secondaryPanelAction(...[action, surfaceId, presentationId]: Parameters<SecondaryPanelBridge["secondaryPanelAction"]>): Promise<void> {
    return invokeElectron("secondary_panel_action", { action, surfaceId, presentationId });
  },
  placeSecondaryPanel(surfaceId: string, presentationId: string, bounds: ElectronSidebarSurfaceBounds): Promise<void> {
    return invokeElectron("secondary_panel_placement", { surfaceId, presentationId, bounds });
  },
  onSecondaryPanels(listener: (state: SecondaryPanelSnapshot) => void) {
    const handler = (_event: Electron.IpcRendererEvent, state: SecondaryPanelSnapshot) => listener(state);
    ipcRenderer.on("te2-desktop:secondary-panels", handler);
    return () => ipcRenderer.off("te2-desktop:secondary-panels", handler);
  },
  setDockedEditorHistory(historical: boolean): Promise<{ ok: true }> {
    return invokeElectron("set_docked_editor_history", { historical });
  },
  setProjectionProbeEnabled(
    enabled: boolean,
    clear: boolean = true,
  ): Promise<unknown> {
    return invokeElectron("set_projection_probe_enabled", { enabled, clear });
  },
  inspectProjectionProbe(): Promise<unknown> {
    return invokeElectron("inspect_projection_probe");
  },
  onSecondEditorCommand(
    listener: (command: ElectronSecondEditorCommand) => void,
  ): () => void {
    const channel = "te2-desktop:second-editor-command";
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (value && typeof value === "object") {
        listener(value as ElectronSecondEditorCommand);
      }
    };
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  },
  onSidebarSurfaceEvent(
    listener: (event: ElectronSidebarSurfaceEvent) => void,
  ): () => void {
    const channel = "te2-desktop:sidebar-surface-event";
    const handler = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (value && typeof value === "object") {
        listener(value as ElectronSidebarSurfaceEvent);
      }
    };
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  },
});

contextBridge.exposeInMainWorld("te2DesktopDialogs", presenter);
contextBridge.exposeInMainWorld("te2DesktopSurfaceWindows", Object.freeze({
  enabled: true,
}));
contextBridge.exposeInMainWorld("te2Electron", electronBridge);
