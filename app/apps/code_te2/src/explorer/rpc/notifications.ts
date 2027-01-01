import { isUnknownArray } from '../../rpc/value-types.ts';
import {
  EXPLORER_RPC_METHODS,
  EXPLORER_RPC_NOTIFICATIONS,
  type ExplorerRpcMethod,
  type ExplorerRpcNotificationMethod,
} from "./contract.ts";
import {
  diagnosticsPayloadStats,
  measureDiagnosticsLatency,
} from "../../diagnostics/latency-probe.ts";
import {
  getActualSearchBenchmarkObserver,
  handleSearchBenchmarkNotification,
} from "../search/benchmark.ts";
import type { JsonObject } from "../../rpc/transport.ts";
import type { ExplorerRuntimeState } from "../state/runtime-state.ts";
import type { ExplorerTreeDecorationsController } from "../tree/decorations.ts";
import type { ExplorerGitStatus } from "../git/footer-utils.ts";
import type { ProblemsPanelApi } from "../search/diagnostics-renderer.ts";
import { renderExplorerTreeLabel } from "../tree/label.ts";
import {
  getExplorerNormalTreeList,
  queryExplorerNormalTreeNode,
  reconcileExplorerNormalTreeOpenDirectories,
} from "../tree/view-utils.ts";

interface ExplorerSearchOverlayController {
  handleHistoryUpdated(payload: JsonObject): void;
  fetchChangesResults(force?: boolean): Promise<void> | void;
  handleSearchResultsUpdated(payload: JsonObject): void;
  handleSearchJobProgress(payload: JsonObject): void;
  handleSearchJobResult(payload: JsonObject): void;
  handleSearchJobDone(payload: JsonObject): void;
  handleSearchJobError(payload: JsonObject): void;
  handleSearchError(message: string): boolean;
  handleReviewEntriesUpdated(payload: JsonObject): void;
  cancelActiveSearch(reason: string): void;
  closeSearchOverlay(reason?: string): void;
  isVisible(): boolean;
  getSearchMode(): string;
}

interface ExplorerMarketplaceController {
  closeMarketplace(reason?: string): void;
}

interface ExplorerNameSearchController {
  close(reason?: string): void;
  render(): void;
  isVisible(): boolean;
  handleResultsUpdated(payload: JsonObject): boolean;
  handleJobProgress(payload: JsonObject): boolean;
  handleJobResult(payload: JsonObject): boolean;
  handleJobDone(payload: JsonObject): boolean;
  handleJobError(payload: JsonObject): boolean;
}

interface ExplorerNotificationHandlerDeps {
  runtimeState: ExplorerRuntimeState;
  getTreeElement(): HTMLElement | null;
  setTreeElement(next: HTMLElement | null): void;
  getOpenDirectories(): Set<string>;
  setOpenDirsInitialized(next: boolean): void;
  getActiveFileRel(): string | null;
  setActiveFileRel(next: string | null): void;
  hasExplorerRpc(): boolean;
  notifyExplorer(method: ExplorerRpcMethod, payload: JsonObject): void;
  renderBranchLabel(): void;
  initDiffBaseFromBackend(): Promise<void>;
  renderExplorerTree(): void;
  recordDirectoryListing?(parent: string, entries: unknown, reset?: boolean): void;
  recordDecorations?(kind: 'draft' | 'git', payload: unknown): void;
  virtualEnabled?: boolean;
  refreshVirtualTree?(): void;
  renderEntriesInto(
    containerUl: HTMLElement | null,
    entries: unknown,
    parentRel?: string | null,
  ): void;
  basename(path: string): string;
  notifyDirListComplete(rel: string): void;
  expandToFile(rel: string): Promise<void>;
  expandToPath(rel: string): Promise<void>;
  applyActiveFileMarker(): void;
  scrollToActiveFile(options?: { silent?: boolean }): Promise<void>;
  setExplorerStickyHeadersEnabled(next: boolean | null): void;
  syncExplorerPrefsUI(): void;
  applyExplorerStickyScopesPreference(): void;
  treeDecorations: ExplorerTreeDecorationsController;
  getDiagnosticsPanel(): ProblemsPanelApi | null;
  searchOverlayController: ExplorerSearchOverlayController;
  nameSearchController: ExplorerNameSearchController;
  marketplaceController: ExplorerMarketplaceController;
  renderSearchOverlay(): void;
  dispatchRemoteDraft(payload: JsonObject): void;
  dispatchAutosaveContent(payload: JsonObject): void;
  dispatchPrefsChanged(payload: JsonObject): void;
  dispatchProjectOpened(path: string, payload?: JsonObject): void;
  dispatchWatcherError(payload: JsonObject): void;
  dispatchWatcherRaiseResult(payload: JsonObject): void;
  reloadCurrentFile(): void;
  showGitProgressBar(pct: number, detail?: string): void;
  hideGitProgressBar(): void;
  toast(message: string): void;
  setGitControlsEnabled(enabled: boolean, showInit?: boolean): void;
  renderGitSummary(): void;
  setGitDiffBaseRef(ref: string): void;
  applyGitDiffBaseSnapshot?(value: unknown): void;
  updateDiffBaseButtons(): void;
  toggleDrawer(open?: boolean): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !isUnknownArray(value);
}

function getStringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function getNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function getProjectedProjectPath(
  payload: JsonObject,
  fallback: string | null = null,
): string | null {
  return (
    getNonEmptyString(payload.resolved_path) ||
    getNonEmptyString(payload.resolvedPath) ||
    getNonEmptyString(payload.projectPath) ||
    getNonEmptyString(payload.path) ||
    fallback
  );
}

function setWatcherRefreshBarVisible(visible: boolean): void {
  try {
    const bar = document.getElementById("fe-watcher-refresh-bar");
    if (bar instanceof HTMLElement) {
      bar.style.display = visible ? "" : "none";
    }
  } catch {
    // Ignore UI refresh-bar races.
  }
}

function coerceGitStatus(payload: JsonObject): ExplorerGitStatus {
  const status: ExplorerGitStatus = {};
  if (typeof payload.branch === "string") status.branch = payload.branch;
  if (payload.detached === true) status.detached = true;
  if (typeof payload.isRepository === "boolean") {
    status.isRepository = payload.isRepository;
  }
  if (typeof payload.hasHead === "boolean") status.hasHead = payload.hasHead;
  if (isRecord(payload.head) && typeof payload.head.full === "string") {
    status.head = {
      full: payload.head.full,
      short:
        typeof payload.head.short === "string"
          ? payload.head.short
          : payload.head.full.slice(0, 7),
    };
  } else if (payload.head === null) {
    status.head = null;
  }
  if (typeof payload.ahead === "number") status.ahead = payload.ahead;
  if (typeof payload.behind === "number") status.behind = payload.behind;
  if (isUnknownArray(payload.staged)) status.staged = payload.staged;
  if (isUnknownArray(payload.unstaged)) status.unstaged = payload.unstaged;
  if (isUnknownArray(payload.untracked)) status.untracked = payload.untracked;
  return status;
}

function applyProjectRootProjection(
  deps: ExplorerNotificationHandlerDeps,
  nextProjectPath: string | null,
): boolean {
  if (!nextProjectPath) return false;
  const prevProjectPath = deps.runtimeState.getProjectPath() || "";
  const projectChanged =
    (!!prevProjectPath && prevProjectPath !== nextProjectPath);
  deps.runtimeState.setProjectPath(nextProjectPath);
  if (!projectChanged) {
    deps.renderBranchLabel();
    return false;
  }

  deps.setActiveFileRel(null);
  deps.getOpenDirectories().clear();
  deps.setOpenDirsInitialized(false);
  deps.runtimeState.setGitStatus(null);
  deps.renderBranchLabel();
  deps.marketplaceController.closeMarketplace("projectChanged");
  deps.renderExplorerTree();
  deps.renderGitSummary();
  deps.setGitControlsEnabled(false, false);
  void deps.initDiffBaseFromBackend();
  return true;
}

function getJobProgressPercent(value: unknown): number {
  if (!isRecord(value)) {
    return 0;
  }
  return typeof value.completed === "number"
    ? value.completed
    : Number(value.completed || 0);
}

function getJobProgressDetail(
  value: unknown,
  fallbackMessage: string | null,
): string {
  if (isRecord(value) && typeof value.detail === "string" && value.detail) {
    return value.detail;
  }
  return fallbackMessage || "";
}

export function createExplorerNotificationHandler(
  deps: ExplorerNotificationHandlerDeps,
) {
  let selectionRefresh: { project: string; revision: string } | null = null;
  function handleExplorerNotification(
    method: ExplorerRpcNotificationMethod,
    payload: JsonObject,
  ): void {
    if (method === EXPLORER_RPC_NOTIFICATIONS.watcherError) {
      deps.dispatchWatcherError(payload || {});
      return;
    }

    if (method === EXPLORER_RPC_NOTIFICATIONS.watcherLimitRaiseResult) {
      deps.dispatchWatcherRaiseResult(payload || {});
      return;
    }

    if (method === EXPLORER_RPC_NOTIFICATIONS.watcherModeChanged) {
      setWatcherRefreshBarVisible(payload.mode === "none");
      return;
    }

    if (method === EXPLORER_RPC_NOTIFICATIONS.watcherConfigUpdated) {
      setWatcherRefreshBarVisible(payload.mode === "none");
    }

    switch (method) {
      case EXPLORER_RPC_NOTIFICATIONS.historyUpdated:
        deps.searchOverlayController.handleHistoryUpdated(payload);
        break;
      case EXPLORER_RPC_NOTIFICATIONS.prefsUiUpdated: {
        const ui = isRecord(payload.ui) ? payload.ui : null;
        const next = ui?.explorerStickyHeaders;
        if (typeof next === "boolean") {
          deps.setExplorerStickyHeadersEnabled(next);
        }
        deps.syncExplorerPrefsUI();
        deps.applyExplorerStickyScopesPreference();
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.projectActiveUpdated: {
        const prevProjectPath = deps.runtimeState.getProjectPath() || "";
        const nextProjectPath = getProjectedProjectPath(
          payload,
          prevProjectPath,
        );
        const projectChanged = applyProjectRootProjection(
          deps,
          nextProjectPath,
        );
        if (projectChanged) {
          deps.nameSearchController.close("projectChanged");
          deps.searchOverlayController.closeSearchOverlay("projectChanged");
        }
        void deps.initDiffBaseFromBackend();

        if (
          !projectChanged &&
          prevProjectPath &&
          nextProjectPath &&
          prevProjectPath !== nextProjectPath
        ) {
          deps.setActiveFileRel(null);
          deps.getOpenDirectories().clear();
          deps.setOpenDirsInitialized(false);
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.activeFileUpdated: {
        const nextRel = getStringValue(payload.rel);
        const previousRel = deps.getActiveFileRel();
        deps.setActiveFileRel(nextRel);
        if (nextRel && nextRel !== previousRel) {
          void deps.scrollToActiveFile({ silent: true });
        } else {
          try {
            deps.applyActiveFileMarker();
          } catch {
            // Ignore marker races during clear.
          }
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.openStateChanged: {
        const nextProjectPath = getProjectedProjectPath(payload);
        if (applyProjectRootProjection(deps, nextProjectPath)) {
          deps.nameSearchController.close("projectChanged");
          deps.searchOverlayController.closeSearchOverlay("projectChanged");
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.openDirsUpdated: {
        const dirs = isUnknownArray(payload.dirs)
          ? payload.dirs.filter(
              (value): value is string => typeof value === "string",
            )
          : [];
        const openDirectories = deps.getOpenDirectories();
        openDirectories.clear();
        dirs.forEach((dir) => {
          if (dir) openDirectories.add(dir);
        });
        if (deps.virtualEnabled) deps.refreshVirtualTree?.();
        else reconcileExplorerNormalTreeOpenDirectories(
          getExplorerNormalTreeList(deps.getTreeElement()),
          dirs,
        );
        deps.setOpenDirsInitialized(true);
        deps.applyActiveFileMarker();
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.listUpdated: {
        const cwd = getNonEmptyString(payload.cwd) || ".";
        deps.recordDirectoryListing?.(cwd, payload.entries);
        let treeElement = deps.getTreeElement();
        if (!treeElement) {
          treeElement = document.getElementById("fe-file-tree");
          deps.setTreeElement(treeElement);
        }
        if (!treeElement) break;

        if (cwd === "." || cwd === "") {
          const currentProjectPath = deps.runtimeState.getProjectPath();
          const sameProject =
            !!deps.runtimeState.getRenderedProjectPath() &&
            !!currentProjectPath &&
            deps.runtimeState.getRenderedProjectPath() === currentProjectPath;
          let rootLi = treeElement.querySelector<HTMLLIElement>(
            "li.fe-tree-node.fe-tree-root",
          );
          if (!rootLi || !sameProject) {
            deps.renderExplorerTree();
            treeElement = deps.getTreeElement();
            rootLi =
              treeElement?.querySelector<HTMLLIElement>(
                "li.fe-tree-node.fe-tree-root",
              ) || null;
          } else {
            const label = rootLi.querySelector<HTMLElement>(
              ":scope > .fe-tree-text",
            );
            if (label) {
              const name = deps.basename(currentProjectPath || "") || "Project";
              rootLi.dataset.name = name;
              renderExplorerTreeLabel(label, name);
            }
          }
          if (!rootLi) break;
          let childList = getExplorerNormalTreeList(treeElement);
          if (!childList) {
            childList = document.createElement("ul");
            childList.className = "fe-tree fe-tree-normal";
            childList.dataset.treeView = "normal";
            rootLi.appendChild(childList);
          }
          if (!deps.virtualEnabled) deps.renderEntriesInto(childList, payload.entries);

          if (deps.runtimeState.getReconnectResyncPending()) {
            deps.runtimeState.setReconnectResyncPending(false);
          }
        } else if (!deps.virtualEnabled) {
          const dirLi = queryExplorerNormalTreeNode(
            treeElement,
            `li.fe-tree-node[data-kind="dir"][data-rel="${cwd}"]`,
          );
          if (!dirLi) {
            deps.notifyDirListComplete(cwd);
            break;
          }

          const wasOpen = dirLi.dataset.open === "true";
          let childList = dirLi.querySelector<HTMLUListElement>(
            ":scope > ul.fe-tree",
          );
          const trackedAsOpen = deps.getOpenDirectories().has(cwd);

          if (wasOpen || childList || trackedAsOpen) {
            if (!childList) {
              childList = document.createElement("ul");
              childList.className = "fe-tree";
              dirLi.appendChild(childList);
            }
            dirLi.dataset.open = "true";
            deps.renderEntriesInto(childList, payload.entries);
            if (cwd !== "." && cwd !== "") {
              deps.getOpenDirectories().add(cwd);
            }
          }
        }

        deps.notifyDirListComplete(cwd);
        deps.applyActiveFileMarker();
        deps.nameSearchController.render();
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.treeUpdated: {
        const nextProjectPath = getProjectedProjectPath(payload);
        if (nextProjectPath) {
          deps.runtimeState.setProjectPath(nextProjectPath);
        }
        deps.recordDirectoryListing?.(".", payload.entries ?? payload.nodes ?? [], true);
        deps.renderBranchLabel();
        deps.renderExplorerTree();
        const treeElement = deps.getTreeElement();
        if (treeElement && !deps.virtualEnabled) {
          const rootLi = treeElement.querySelector<HTMLLIElement>(
            "li.fe-tree-node.fe-tree-root",
          );
          if (rootLi) {
            let childList = getExplorerNormalTreeList(treeElement);
            if (!childList) {
              childList = document.createElement("ul");
              childList.className = "fe-tree fe-tree-normal";
              childList.dataset.treeView = "normal";
              rootLi.appendChild(childList);
            }
            deps.renderEntriesInto(
              childList,
              payload.entries ?? payload.nodes ?? [],
            );
          }
        }
        deps.nameSearchController.render();
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.decorationsUpdated: {
        const project = getNonEmptyString(payload.projectPath);
        if (project && project !== deps.runtimeState.getProjectPath()) break;
        deps.recordDecorations?.('draft', payload);
        deps.treeDecorations.applyDraftDecorations(payload);
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.gitDecorationsUpdated: {
        const project = getNonEmptyString(payload.projectPath);
        if (project && project !== deps.runtimeState.getProjectPath()) break;
        deps.recordDecorations?.('git', payload);
        deps.treeDecorations.applyGitDecorations(payload);
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.diagnosticsDetail: {
        const stats = diagnosticsPayloadStats(payload);
        measureDiagnosticsLatency(
          "diagnostics_tree_detail_store",
          stats,
          () => deps.treeDecorations.setDiagnosticsDetail(payload),
        );
        const livePanel = deps.getDiagnosticsPanel();
        const projectPath = (deps.runtimeState.getProjectPath() || "").replace(
          /\/+$/,
          "",
        );
        const activeFileRel = deps.getActiveFileRel();
        const activeAbs =
          activeFileRel && projectPath
            ? `${projectPath}/${activeFileRel}`
            : null;
        if (livePanel) {
          if (activeAbs) {
            livePanel.setActiveFile(activeAbs);
          }
          measureDiagnosticsLatency(
            "diagnostics_explorer_overlay_update",
            stats,
            () => livePanel.update(deps.treeDecorations.getDiagnosticsDetail()),
          );
          measureDiagnosticsLatency(
            "diagnostics_explorer_summary",
            stats,
            () => deps.treeDecorations.setDiagnosticsSummary(
              livePanel.getSummary(projectPath),
            ),
          );
        } else {
          measureDiagnosticsLatency(
            "diagnostics_explorer_summary",
            stats,
            () => deps.treeDecorations.setDiagnosticsSummary(
              deps.treeDecorations.deriveSummaryFromDetail(projectPath),
            ),
          );
        }
        measureDiagnosticsLatency(
          "diagnostics_tree_flags",
          stats,
          () => deps.treeDecorations.applyAggregatedDiagnosticFlags(),
        );

        if (
          deps.searchOverlayController.isVisible() &&
          deps.searchOverlayController.getSearchMode() === "diagnostics"
        ) {
          measureDiagnosticsLatency(
            "diagnostics_search_overlay_render",
            stats,
            () => deps.renderSearchOverlay(),
          );
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.draftContent: {
        deps.dispatchRemoteDraft(payload);
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.autosaveContent: {
        deps.dispatchAutosaveContent(payload);
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.editorPrefsChanged: {
        deps.dispatchPrefsChanged(payload);
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.projectOpened: {
        const path = getProjectedProjectPath(payload);
        if (path) {
          // Direct completion and the queued switch fact can both arrive here.
          // Reset only on a real project transition: a late completion must not
          // erase listings or Git title state already projected for this project.
          if (applyProjectRootProjection(deps, path)) {
            deps.nameSearchController.close("projectChanged");
            deps.searchOverlayController.closeSearchOverlay("projectChanged");
          }
          deps.dispatchProjectOpened(path, payload);
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.gitStatusUpdated: {
        const project = getNonEmptyString(payload.projectPath);
        if (project && project !== deps.runtimeState.getProjectPath()) break;
        console.log("[GIT_STATUS_DEBUG] Received:", payload);
        const oldStatus = deps.runtimeState.getGitStatus();
        const status = coerceGitStatus(payload);
        const headChanged = oldStatus?.head?.full !== status.head?.full || oldStatus?.isRepository !== status.isRepository;
        deps.runtimeState.setGitStatus(status);
        if (payload.diffBase) deps.applyGitDiffBaseSnapshot?.(payload.diffBase);
        const selectedRefresh = payload.selectionOnly === true &&
          selectionRefresh?.project === deps.runtimeState.getProjectPath() &&
          selectionRefresh.revision === payload.selectionRevision;
        // File facts update the retained search projection. Status decoration
        // refreshes must not restart it; a moved HEAD invalidates its baseline.
        if (!selectedRefresh && headChanged && deps.searchOverlayController.isVisible() && deps.searchOverlayController.getSearchMode() === 'changes') {
          void deps.searchOverlayController.fetchChangesResults(true);
        }
        deps.renderBranchLabel();
        deps.renderGitSummary();
        // Project the backend repository fact, not notification arrival order:
        // this runs after diff-base hydration, which may have just shown Init.
        deps.setGitControlsEnabled(true, status.isRepository === false);
        if (!headChanged && deps.searchOverlayController.isVisible() && deps.searchOverlayController.getSearchMode() === 'changes') deps.renderSearchOverlay();
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.gitDiffBaseUpdated: {
        const project = getNonEmptyString(payload.projectPath);
        if (project && project !== deps.runtimeState.getProjectPath()) break;
        const ref = getNonEmptyString(payload.ref);
        if (ref) {
          deps.setGitDiffBaseRef(ref);
          if (payload.refresh === true) {
            void deps.initDiffBaseFromBackend().catch(() => {});
          } else {
            deps.updateDiffBaseButtons();
          }
          if (deps.searchOverlayController.isVisible()) {
            if (deps.searchOverlayController.getSearchMode() === 'changes') {
              const revision = getNonEmptyString(payload.selectionRevision);
              const currentProject = deps.runtimeState.getProjectPath() || '';
              if (!revision || selectionRefresh?.project !== currentProject || selectionRefresh.revision !== revision) {
                selectionRefresh = revision ? { project: currentProject, revision } : null;
                void deps.searchOverlayController.fetchChangesResults(true);
              }
            } else deps.renderSearchOverlay();
          }
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.gitRestored: {
        if (payload.editorProjected !== true) deps.reloadCurrentFile();
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.jobProgress: {
        const type = getNonEmptyString(payload.type);
        const status = getNonEmptyString(payload.status);
        const message = getNonEmptyString(payload.message);
        const error = getNonEmptyString(payload.error);
        if (!type || !type.startsWith("git_") || !status) {
          break;
        }

        if (status === "running") {
          deps.showGitProgressBar(
            getJobProgressPercent(payload.progress),
            getJobProgressDetail(payload.progress, message),
          );
        } else if (status === "succeeded") {
          deps.hideGitProgressBar();
          deps.toast(message || `${type.replace("_", " ")} completed`);
          if (
            (type === "git_pull" ||
              type === "git_clone") &&
            deps.hasExplorerRpc()
          ) {
            deps.notifyExplorer(EXPLORER_RPC_METHODS.refresh, {});
          }
        } else if (status === "failed") {
          deps.hideGitProgressBar();
          deps.toast(error || message || `${type.replace("_", " ")} failed`);
        } else if (status === "cancelled") {
          deps.hideGitProgressBar();
          deps.toast(`${type.replace("_", " ")} cancelled`);
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.gitPushStarted:
      case EXPLORER_RPC_NOTIFICATIONS.gitPullStarted:
      case EXPLORER_RPC_NOTIFICATIONS.gitCloneStarted: {
        deps.showGitProgressBar(0, "Starting...");
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.searchReset: {
        deps.nameSearchController.close("projectChanged");
        deps.searchOverlayController.closeSearchOverlay("projectChanged");
        deps.marketplaceController.closeMarketplace("projectChanged");
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.searchResultsUpdated: {
        if (!deps.nameSearchController.handleResultsUpdated(payload)) {
          deps.searchOverlayController.handleSearchResultsUpdated(payload);
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.searchJobProgress: {
        const benchmarkObserver = getActualSearchBenchmarkObserver();
        const startedAt = benchmarkObserver ? performance.now() : 0;
        if (!deps.nameSearchController.handleJobProgress(payload)) {
          deps.searchOverlayController.handleSearchJobProgress(payload);
        }
        if (benchmarkObserver) {
          benchmarkObserver.observe(
            "search.job.progress",
            payload,
            performance.now() - startedAt,
          );
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.searchJobResult: {
        const benchmarkObserver = getActualSearchBenchmarkObserver();
        const startedAt = benchmarkObserver ? performance.now() : 0;
        if (!deps.nameSearchController.handleJobResult(payload)) {
          deps.searchOverlayController.handleSearchJobResult(payload);
        }
        if (benchmarkObserver) {
          benchmarkObserver.observe(
            "search.job.result",
            payload,
            performance.now() - startedAt,
          );
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.searchJobDone: {
        const benchmarkObserver = getActualSearchBenchmarkObserver();
        const startedAt = benchmarkObserver ? performance.now() : 0;
        if (!deps.nameSearchController.handleJobDone(payload)) {
          deps.searchOverlayController.handleSearchJobDone(payload);
        }
        if (benchmarkObserver) {
          benchmarkObserver.observe(
            "search.job.done",
            payload,
            performance.now() - startedAt,
          );
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.searchJobError: {
        const benchmarkObserver = getActualSearchBenchmarkObserver();
        const startedAt = benchmarkObserver ? performance.now() : 0;
        if (!deps.nameSearchController.handleJobError(payload)) {
          deps.searchOverlayController.handleSearchJobError(payload);
        }
        if (benchmarkObserver) {
          benchmarkObserver.observe(
            "search.job.error",
            payload,
            performance.now() - startedAt,
          );
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.searchBenchmarkProgress:
      case EXPLORER_RPC_NOTIFICATIONS.searchBenchmarkResult:
      case EXPLORER_RPC_NOTIFICATIONS.searchBenchmarkDone:
      case EXPLORER_RPC_NOTIFICATIONS.searchBenchmarkError:
      case EXPLORER_RPC_NOTIFICATIONS.searchBenchmarkFrontendRecorded: {
        handleSearchBenchmarkNotification(method, payload);
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.error: {
        const message = getNonEmptyString(payload.error) || "Unknown error";
        if (!deps.searchOverlayController.handleSearchError(message)) {
          deps.toast(message);
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.reviewEntriesUpdated: {
        deps.searchOverlayController.handleReviewEntriesUpdated(payload);
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.pulse: {
        if (deps.hasExplorerRpc()) {
          deps.notifyExplorer(EXPLORER_RPC_METHODS.pulseAlive, {});
        }
        break;
      }
      case EXPLORER_RPC_NOTIFICATIONS.navigate: {
        const rel = getStringValue(payload.rel) || "";
        if (payload.open_drawer === true) {
          deps.toggleDrawer(true);
        }
        if (rel) {
          void deps.expandToPath(rel);
        }
        break;
      }
      default:
        break;
    }
  }

  return {
    handleExplorerNotification,
  };
}
