import { isUnknownArray } from '../../rpc/value-types.ts';
// app/apps/code_te2/src/explorer/app/bootstrap.ts
// Explorer v2 – Socket.IO‑driven, backend‑owned state.
//
// Responsibilities:
// - Render the explorer tree/cards from backend snapshots (`explorer:setTree`).
// - Reflect git status and draft flags on entries.
// - Wire basic chrome (drawer open/close, project label, git summary, header actions).
// - Expose `initExplorerUI` plus typed Explorer runtime hooks for host integration.
//
// All state that matters lives on the backend; this module treats incoming
// messages as the source of truth and only keeps enough transient state to draw.

import { showNewProjectModal } from "../chrome/new-project-modal.ts";
import { showProjectsDebugModal } from "../../../main_page/frontend/ui/projects-debug-modal.ts";
import { getIcon as getFileIcon, renderIcon } from "/static/js/file_icons.js";
import type { JsonObject } from "../../rpc/transport.ts";
import { createExplorerStickyScopes } from "../chrome/sticky-scopes.ts";
import { registerExplorerPublicApi } from "./public-api.ts";
import { createExplorerDirectoryStateHelpers } from "../tree/directory-state-utils.ts";
import { createExplorerChromeController } from "../chrome/explorer-chrome-controller.ts";
import { createExplorerUiHelpers } from "../chrome/ui-helpers.ts";
import { createExplorerDiffBaseController } from "../git/diff-base-controller.ts";
import { createExplorerActiveFileUtils } from "../tree/active-file-utils.ts";
import { createExplorerTreeRenderer } from "../tree/renderer.ts";
import { createExplorerTreeMenuController } from "../tree/menu-controller.ts";
import { createExplorerTreeClickHandler } from "../tree/click-handler.ts";
import { installExplorerKeyboard } from '../tree/keyboard.ts';
import { createExplorerTreeDecorationsController } from "../tree/decorations.ts";
import type { ExplorerTreeMenuEntry } from "../tree/types.ts";
import {
  createExplorerFileOpenBridge,
  type ExplorerJumpOptions,
} from "../host/file-open-bridge.ts";
import { createExplorerSearchOverlayController } from "../search/overlay-controller.ts";
import { createExplorerNameTreeSearchController } from "../search/name-tree-controller.ts";
import { createExplorerMarketplaceController } from "../extensions/marketplace-controller.ts";
import { getErrorMessage } from "../utils/errors.ts";
import { createExplorerRefreshController } from "./refresh-controller.ts";
import {
  EXPLORER_RPC_METHODS,
  EXPLORER_RPC_NOTIFICATIONS,
  type ExplorerRpcMethod,
  isExplorerRpcNotificationMethod,
} from "../rpc/contract.ts";
import {
  isExplorerRpcAvailable,
  notifyExplorerRpc,
  requestExplorerRpc,
} from "../rpc/client.ts";
import {
  createExplorerRpcRuntime,
  type ExplorerRpcRuntime,
  type ExplorerRpcRuntimeDeps,
} from "../rpc/runtime.ts";
import { createExplorerNotificationHandler } from "../rpc/notifications.ts";
import { getParentRel as getParentRelModule } from "../tree/path-watcher-utils.ts";
import { createExplorerGitFooterUtils } from "../git/footer-utils.ts";
import {
  renderExplorerDiagnostics,
  getExplorerDiagnosticsPanel,
} from "../search/diagnostics-renderer.ts";
import { installExplorerSearchBenchmarkApi } from "../search/benchmark.ts";
import { createExplorerRuntimeState } from "../state/runtime-state.ts";
import {
  getExplorerDirectoryChain,
  getExplorerNormalTreeList,
  queryExplorerNormalTreeNode,
} from "../tree/view-utils.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !isUnknownArray(value);
}

function isCancelledError(error: unknown): boolean {
  return getErrorMessage(error, "") === "cancelled";
}

function isExplorerTreeMenuEntry(
  value: unknown,
): value is ExplorerTreeMenuEntry {
  return (
    isRecord(value) &&
    typeof value.rel === "string" &&
    typeof value.name === "string" &&
    typeof value.kind === "string"
  );
}

type ExplorerGitButtons = {
  init: HTMLButtonElement | null;
  stage: HTMLButtonElement | null;
  unstage: HTMLButtonElement | null;
  commit: HTMLButtonElement | null;
  push: HTMLButtonElement | null;
  pull: HTMLButtonElement | null;
  reset: HTMLButtonElement | null;
};

type ExplorerSearchOverlayControllerApi = ReturnType<
  typeof createExplorerSearchOverlayController
>;
type ExplorerMarketplaceControllerApi = ReturnType<
  typeof createExplorerMarketplaceController
>;
type ExplorerTimer = ReturnType<typeof setTimeout> | null;

let treeElement: HTMLElement | null = null;
let gitSummaryEl: HTMLElement | null = null;
let gitButtons: ExplorerGitButtons | null = null;
let explorerRpcRuntime: ExplorerRpcRuntime | null = null;
const explorerRuntimeState = createExplorerRuntimeState();
let draftUpdateListenerInstalled = false;
let buildSidebarMentionPayload = (payload: JsonObject): JsonObject => payload;

// Currently opened document (relative to project root), if known.
let activeFileRel: string | null = null;

function hasExplorerRpc(): boolean {
  return isExplorerRpcAvailable();
}

function notifyExplorer(
  method: string,
  payload: Record<string, unknown> = {},
): boolean {
  return notifyExplorerRpc(method as ExplorerRpcMethod, payload as JsonObject);
}

export type ExplorerUiInitOptions = ExplorerRpcRuntimeDeps;

function setActiveFileRel(nextRel: string | null): void {
  explorerActiveFileUtils.setActiveFileRel(nextRel);
}

function applyActiveFileMarker(): void {
  explorerActiveFileUtils.applyActiveFileMarker();
}

function relFromAbsPath(absPath: string | null | undefined): string | null {
  return explorerActiveFileUtils.relFromAbsPath(absPath);
}

function applyDraftFlag(
  rel: string | null | undefined,
  hasDraft: boolean,
): void {
  explorerActiveFileUtils.applyDraftFlag(rel, hasDraft);
}

async function scrollToActiveFile(
  options: { silent?: boolean } = {},
): Promise<void> {
  return explorerActiveFileUtils.scrollToActiveFile(options);
}

// --- Shared icon provider; directory and sticky scopes keep their geometry ---
function applySharedFileIconToSpan(
  span: HTMLElement,
  fileName: string,
  kind = "file",
): void {
  if (!span) return;
  if (kind !== "file") {
    renderIcon(span, { codicon: "folder", color: "var(--te-file-icon-color, #8293a8)" });
    return;
  }
  const name = fileName || "";
  if (!span.innerHTML && !span.textContent) {
    renderIcon(span, { codicon: "file", color: "var(--te-file-icon-color, #8293a8)" });
  }
  getFileIcon(name)
    .then((icon) => {
      if (!span.isConnected) return;
      renderIcon(span, icon);
    })
    .catch(() => {
      // Leave the default file glyph in place.
    });
}

// --- Batch Select Mode state ---
let selectModeDir: string | null = null; // rel of directory in select mode, or null
const selectedEntries = new Set<string>(); // rel paths of checked items

function isEntrySelected(rel: string): boolean {
  return selectedEntries.has(rel);
}

function setEntrySelected(rel: string, selected: boolean): void {
  if (selected) {
    selectedEntries.add(rel);
  } else {
    selectedEntries.delete(rel);
  }
}

// --- Open Directories Persistence ---
const openDirectories = new Set<string>(); // rel paths of currently open directories
let openDirsSyncTimer: ExplorerTimer = null;
const OPEN_DIRS_SYNC_DEBOUNCE = 500; // ms
let openDirsInitialized = false; // True after we've received initial open dirs from backend

const explorerDirectoryStateHelpers = createExplorerDirectoryStateHelpers({
  getTreeElement: () => treeElement,
  getSelectModeDir: () => selectModeDir,
  setSelectModeDir: (next) => {
    selectModeDir = next;
  },
  clearSelectedEntries: () => selectedEntries.clear(),
  hasExplorerBus: () => hasExplorerRpc(),
  sendExplorerBus: (method, payload) => notifyExplorer(method, payload),
  getOpenDirectories: () => openDirectories,
  getOpenDirsInitialized: () => openDirsInitialized,
  getOpenDirsSyncTimer: () => openDirsSyncTimer,
  setOpenDirsSyncTimer: (next) => {
    openDirsSyncTimer = next;
  },
  getOpenDirsSyncDebounce: () => OPEN_DIRS_SYNC_DEBOUNCE,
});
const explorerUiHelpers = createExplorerUiHelpers();
const explorerActiveFileUtils = createExplorerActiveFileUtils({
  getTreeElement: () => treeElement,
  setTreeElement: (next) => {
    treeElement = next;
  },
  getActiveFileRel: () => activeFileRel,
  setActiveFileRelValue: (next) => {
    activeFileRel = next;
  },
  getProjectPath: () => explorerRuntimeState.getProjectPath(),
  expandToFile,
  toast,
});
const explorerFileOpenBridge = createExplorerFileOpenBridge({
  getProjectPath: () => explorerRuntimeState.getProjectPath(),
  expandToFile,
  closeDrawerIfMobile,
  toast,
});
const explorerGitFooterUtils = createExplorerGitFooterUtils({
  getProjectPath: () => explorerRuntimeState.getProjectPath() || '',
  isHistoricalComparison: () => (explorerDiffBaseController.getDiffBase().ref || "HEAD") !== "HEAD",
  getGitSummaryElement: () => gitSummaryEl,
  getGitStatus: () => explorerRuntimeState.getGitStatus(),
  getGitButtons: () => gitButtons,
  hasExplorerBus: () => hasExplorerRpc(),
  sendExplorerBus: (method, payload) => notifyExplorer(method, payload),
  toast,
  reloadCurrentFile: () => window.__codeTe2ReloadCurrentFile?.(),
});
let explorerSearchOverlayController: ExplorerSearchOverlayControllerApi;
let explorerNameSearchController: ReturnType<
  typeof createExplorerNameTreeSearchController
>;
let explorerMarketplaceController: ExplorerMarketplaceControllerApi;
const explorerDiffBaseController = createExplorerDiffBaseController({
  hasExplorerRpc: () => hasExplorerRpc(),
  notifyExplorer: (method, payload) => notifyExplorer(method, payload),
  toast,
  setGitControlsEnabled,
  reloadCurrentFile,
  getEditorState: () => window.__codeTe2EditorState || null,
});
const explorerChromeController = createExplorerChromeController({
  getGitStatus: () => explorerRuntimeState.getGitStatus(),
  toast,
  hasExplorerRpc: () => hasExplorerRpc(),
  notifyExplorer: (method, payload) => notifyExplorer(method, payload),
  closeDiffBaseMenus: () => explorerDiffBaseController.closeMenus(),
  openSearchOverlay: () => openSearchOverlay(),
  openMarketplaceOverlay: () =>
    explorerMarketplaceController.openMarketplace(),
  scrollToActiveFile,
  collapseAllDirectories,
  showNewProjectModal,
  showProjectsDebugModal,
  isCancelledError,
  getErrorMessage,
  initStickyScopes: (deps) => createExplorerStickyScopes(deps),
});
explorerSearchOverlayController = createExplorerSearchOverlayController({
  hasStagedChanges: () => Boolean(explorerRuntimeState.getGitStatus()?.staged?.length),
  getFileStaging: (rel) => {
    const status = explorerRuntimeState.getGitStatus();
    return { staged: status?.staged?.includes(rel) === true, unstaged: status?.unstaged?.includes(rel) === true };
  },
  commitStagedChanges: () => explorerGitFooterUtils.commitStagedChanges(true),
  toast,
  hasExplorerRpc: () => hasExplorerRpc(),
  notifyExplorer: (method, payload) => notifyExplorer(method, payload),
  requestExplorer: (method, payload, timeoutMs) =>
    requestExplorerRpc(method, payload, timeoutMs),
  getProjectPath: () => explorerRuntimeState.getProjectPath() || "",
  openFileAndMaybeJump: (rel, lineNumber, jumpOptions) =>
    explorerFileOpenBridge.openFileAndMaybeJump(rel, lineNumber, jumpOptions),
  ensureDraftDiffs: async () => {
    if (typeof window.__codeTe2EnsureDraftDiffs === "function") {
      const result: unknown = await window.__codeTe2EnsureDraftDiffs(true);
      if (result !== false) return;
    }
    toast('Unable to enable draft-versus-disk comparison');
    throw new Error('Draft comparison mode was not applied');
  },
  ensureInlineDiffs: async () => {
    if (typeof window.__codeTe2EnsureInlineDiffs === "function") {
      try {
        await window.__codeTe2EnsureInlineDiffs(true);
      } catch (err) {
        console.warn("Failed to auto-enable inline diffs:", err);
      }
    }
  },
  renderDiagnosticsResults: (container) => {
    const proj = explorerRuntimeState.getProjectPath() || "";
    const activeAbs = activeFileRel && proj ? `${proj}/${activeFileRel}` : null;
    renderExplorerDiagnostics(
      container,
      explorerTreeDecorationsController.getDiagnosticsDetail(),
      {
        openFileAndMaybeJump,
        toast,
        mentionAgent: (payload) => {
          if (!hasExplorerRpc()) {
            throw new Error("Explorer RPC unavailable");
          }
          notifyExplorer(
            EXPLORER_RPC_METHODS.mentionAgent,
            buildSidebarMentionPayload({ ...payload }),
          );
        },
        getProjectPath: () => explorerRuntimeState.getProjectPath(),
        activeFileAbs: activeAbs,
      },
    );
  },
  getGitDiffBase: () => explorerDiffBaseController.getDiffBase(),
  setGitDiffBase: (next) => {
    explorerDiffBaseController.setDiffBase(next);
  },
  onGitDiffBaseChanged: () => explorerDiffBaseController.updateButtons(),
  toggleDiffBaseMenu: (button, dropdown) =>
    explorerDiffBaseController.toggleMenu(button, dropdown),
});
explorerMarketplaceController = createExplorerMarketplaceController({
  requestExplorer: (method, payload, timeoutMs) =>
    requestExplorerRpc(method, payload, timeoutMs),
  closeSearchOverlay: (reason) => {
    explorerNameSearchController?.close(reason);
    explorerSearchOverlayController.closeSearchOverlay(reason);
  },
  confirm: (message) => window.teUI.dialog.confirm(message),
  onInstalled: (extension, schema) => {
    window.dispatchEvent(new CustomEvent('code-te2:extension-installed', { detail: { extension, schema } }));
  },
  onConfigure: (extId, displayName) => {
    window.dispatchEvent(new CustomEvent('code-te2:extension-configure', { detail: { extId, displayName } }));
  },
});
window.addEventListener('code-te2:extension-contributions-changed', () => {
  explorerMarketplaceController?.refreshInstalled();
});
const explorerTreeDecorationsController =
  createExplorerTreeDecorationsController({
    getTreeElement: () => treeElement,
    setTreeElement: (next) => {
      treeElement = next;
    },
  });
const virtualExplorer = new URLSearchParams(location.search).get('explorerVirtual') === '1';
const explorerTreeRenderer = createExplorerTreeRenderer({
  virtualEnabled: virtualExplorer,
  applyActiveFileMarker,
  getOpenDirectories: () => openDirectories,
  stickyEnabled: () => explorerChromeController.isStickyHeadersEnabled(),
  getTreeElement: () => treeElement,
  setTreeElement: (next) => {
    treeElement = next;
  },
  getProjectPath: () => explorerRuntimeState.getProjectPath(),
  clearElement,
  basename,
  isInSelectMode: (parentRel) => isInSelectMode(parentRel),
  isEntrySelected,
  setEntrySelected,
  applySetiIconToSpan: applySharedFileIconToSpan,
  applyAggregatedGitStatusFlags,
  applyAggregatedDiagnosticFlags,
});
explorerNameSearchController = createExplorerNameTreeSearchController({
  getTreeElement: () => treeElement,
  getProjectPath: () => explorerRuntimeState.getProjectPath(),
  isStickyHeadersEnabled: () =>
    explorerChromeController.isStickyHeadersEnabled(),
  requestExplorer: (method, payload, timeoutMs) =>
    requestExplorerRpc(method, payload, timeoutMs),
  renderEntriesInto: (container, entries, parentRel, options) =>
    explorerTreeRenderer.renderEntriesInto(
      container,
      entries,
      parentRel,
      options,
    ),
  finalizeTreeDecorations: () =>
    explorerTreeRenderer.applyAggregatedDecorations(),
  closeAdvancedSearch: (reason) =>
    explorerSearchOverlayController.closeSearchOverlay(reason),
  focusDirectory: (rel) => focusDirectoryFromSearch(rel),
  toast,
});
const explorerTreeMenuController = createExplorerTreeMenuController({
  isHistoricalComparison: () => (explorerDiffBaseController.getDiffBase().ref || "HEAD") !== "HEAD",
  getTreeElement: () => treeElement,
  getSelectedEntries: () => selectedEntries,
  getProjectPath: () => explorerRuntimeState.getProjectPath(),
  supportsSecondEditor: () =>
    document.documentElement.dataset.te2SecondEditor === 'true',
  hasExplorerRpc: () => hasExplorerRpc(),
  notifyExplorer: (method, payload) => notifyExplorer(method, payload),
  requestExplorer: (method, payload, timeoutMs) =>
    requestExplorerRpc(method, payload, timeoutMs),
  buildSidebarMentionPayload: (payload) => buildSidebarMentionPayload(payload),
  toast,
  isInSelectMode: (rel) => rel !== null && isInSelectMode(rel),
  enableSelectMode: (rel) => enableSelectMode(rel),
  disableSelectMode: () => disableSelectMode(),
  openFileAndMaybeJump: (rel, lineNumber, jumpOptions) =>
    explorerFileOpenBridge.openFileAndMaybeJump(rel, lineNumber, jumpOptions),
  isCancelledError,
  getErrorMessage,
});
const explorerTreeClickHandler = createExplorerTreeClickHandler({
  getTreeElement: () => treeElement,
  getProjectPath: () => explorerRuntimeState.getProjectPath(),
  getSelectModeDir: () => selectModeDir,
  hasExplorerRpc: () => hasExplorerRpc(),
  notifyExplorer: (method, payload) => notifyExplorer(method, payload),
  checkAutoDisableSelectMode: (rel) => checkAutoDisableSelectMode(rel),
  markDirectoryOpen: (rel, isOpen) => markDirectoryOpen(rel, isOpen),
  setEntrySelected,
  handleSearchDirectoryClick: (rel) =>
    explorerNameSearchController.handleSearchDirectoryClick(rel),
  openCardMenuForEntry: (entry, anchorEl) =>
    explorerTreeMenuController.openCardMenuForEntry(entry, anchorEl),
  openFile: async (rel, keyboard) => {
    await explorerFileOpenBridge.openFileAndMaybeJump(rel, null, { source: "explorer_tree", focus: keyboard === true || !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) });
  },
});

function updateDiffBaseButtons() {
  explorerDiffBaseController.updateButtons();
}

async function initDiffBaseFromBackend() {
  await explorerDiffBaseController.initFromBackend();
}

function clearElement(el: HTMLElement | null): void {
  explorerUiHelpers.clearElement(el);
}

function basename(path: string): string {
  return explorerUiHelpers.basename(path);
}

function toast(message: string): void {
  explorerUiHelpers.toast(message);
}

function isMobileLayout(): boolean {
  return explorerUiHelpers.isMobileLayout();
}

function closeDrawerIfMobile(): void {
  explorerUiHelpers.closeDrawerIfMobile();
}

// --- Batch Select Mode helpers ---

function isInSelectMode(parentRel: string): boolean {
  return explorerDirectoryStateHelpers.isInSelectMode(parentRel);
}

function enableSelectMode(dirRel: string): void {
  explorerDirectoryStateHelpers.enableSelectMode(dirRel);
}

function disableSelectMode(): void {
  explorerDirectoryStateHelpers.disableSelectMode();
}

function collapseSubdirsOf(parentRel: string): void {
  explorerDirectoryStateHelpers.collapseSubdirsOf(parentRel);
}

function checkAutoDisableSelectMode(collapsedRel: string): void {
  explorerDirectoryStateHelpers.checkAutoDisableSelectMode(collapsedRel);
}

// --- Open Directories Persistence ---

function markDirectoryOpen(rel: string, isOpen: boolean): void {
  explorerDirectoryStateHelpers.markDirectoryOpen(rel, isOpen);
  explorerTreeRenderer.refreshVirtualTree();
}

function scheduleOpenDirsSync(): void {
  explorerDirectoryStateHelpers.scheduleOpenDirsSync();
}

function syncOpenDirsToBackend(): void {
  explorerDirectoryStateHelpers.syncOpenDirsToBackend();
}

// --- Expand to file/directory ---

// Pending directory list requests - maps rel -> { resolve, reject, timeout }
const _pendingDirListRequests = new Map<
  string,
  {
    resolve: () => void;
    reject: (reason?: unknown) => void;
    timeout: ReturnType<typeof setTimeout>;
  }
>();

function _notifyDirListComplete(rel: string): void {
  /**
   * Called when explorer:setList is received for a directory.
   * Resolves any pending expand request waiting for this directory.
   */
  const pending = _pendingDirListRequests.get(rel);
  if (pending) {
    clearTimeout(pending.timeout);
    _pendingDirListRequests.delete(rel);
    pending.resolve();
  }
}

async function _requestDirListAndWait(
  rel: string,
  timeoutMs = 2000,
): Promise<void> {
  /**
   * Requests a directory listing and waits for the response.
   * Returns a promise that resolves when the listing is received.
   */
  return new Promise<void>((resolve, reject) => {
    // Set up timeout
    const timeout = setTimeout(() => {
      _pendingDirListRequests.delete(rel);
      resolve(); // Resolve anyway to continue, don't block forever
    }, timeoutMs);

    _pendingDirListRequests.set(rel, { resolve, reject, timeout });

    // Send request
    if (hasExplorerRpc()) {
      notifyExplorer(EXPLORER_RPC_METHODS.list, { rel });
    } else {
      clearTimeout(timeout);
      _pendingDirListRequests.delete(rel);
      resolve();
    }
  });
}

async function expandToPath(rel: string): Promise<void> {
  /**
   * Expands the tree to reveal a file or directory at the given relative path.
   * Walks through each path segment, expanding directories as needed.
   */
  if (!rel || rel === ".") return;
  if (virtualExplorer) {
    const chain = getExplorerDirectoryChain(rel);
    let parent = '.';
    for (const child of chain) {
      if (parent !== '.') markDirectoryOpen(parent, true);
      if (!explorerTreeRenderer.hasExpandedPath(child, openDirectories)) {
        await _requestDirListAndWait(parent);
      }
      parent = child;
    }
    explorerTreeRenderer.revealVirtualPath(rel);
    return;
  }
  if (!treeElement) {
    treeElement = document.getElementById("fe-file-tree");
  }
  if (!treeElement) return;
  const normalTree = getExplorerNormalTreeList(treeElement);
  if (!normalTree) return;

  const segments = rel.split("/").filter(Boolean);
  if (!segments.length) return;

  let currentRel = ".";

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const nextRel = currentRel === "." ? segment : `${currentRel}/${segment}`;
    const isLastSegment = i === segments.length - 1;

    // Find the node at nextRel
    let targetLi = normalTree.querySelector<HTMLLIElement>(
      `li.fe-tree-node[data-rel="${nextRel}"]`,
    );

    if (!targetLi) {
      // Node not in DOM - need to expand parent first
      const parentLi =
        currentRel === "."
          ? treeElement.querySelector<HTMLLIElement>(
              ":scope > li.fe-tree-node.fe-tree-root",
            )
          : queryExplorerNormalTreeNode(
              treeElement,
              `li.fe-tree-node[data-kind="dir"][data-rel="${currentRel}"]`,
            );

      if (parentLi && parentLi.dataset.open !== "true") {
        parentLi.dataset.open = "true";
        await _requestDirListAndWait(currentRel);
      } else if (!parentLi && currentRel === ".") {
        // Root should already be open, just wait a bit
        await _requestDirListAndWait(".");
      } else if (parentLi && explorerTreeRenderer.hasExpandedPath(nextRel, openDirectories)) {
        // The listing knows this path even if the current DOM projection is stale.
        await _requestDirListAndWait(currentRel);
      }

      // Try again after parent expanded
      targetLi = normalTree.querySelector<HTMLLIElement>(
        `li.fe-tree-node[data-rel="${nextRel}"]`,
      );

      if (!targetLi) {
        // Still not found - if this is the last segment, it might be a file
        // that just doesn't exist yet in DOM
        if (isLastSegment) return;
        // Otherwise can't proceed
        return;
      }
    }

    // If target is a directory and not the last segment, expand it
    if (targetLi.dataset.kind === "dir" && targetLi.dataset.open !== "true") {
      targetLi.dataset.open = "true";
      await _requestDirListAndWait(nextRel);
    }

    currentRel = nextRel;
  }
}

async function collapseAllDirectories(): Promise<void> {
  const projectPath = explorerRuntimeState.getProjectPath();
  if (!projectPath) return;
  // Search has its own expanded projection. Explicit collapse exits that mode.
  explorerNameSearchController.close("collapseAll");
  if (openDirsSyncTimer !== null) {
    clearTimeout(openDirsSyncTimer);
    openDirsSyncTimer = null;
  }
  const projection = await requestExplorerRpc(
    EXPLORER_RPC_METHODS.openDirsSet,
    { dirs: [] },
    10000,
  );
  if (explorerRuntimeState.getProjectPath() !== projectPath) return;
  explorerNotificationHandler.handleExplorerNotification(
    EXPLORER_RPC_NOTIFICATIONS.openDirsUpdated,
    projection,
  );
}

async function focusDirectoryFromSearch(rel: string): Promise<void> {
  const normalized = rel.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  if (!normalized || normalized === ".") return;

  const requestedDirectories = getExplorerDirectoryChain(normalized);
  const projection = await requestExplorerRpc(
    EXPLORER_RPC_METHODS.openDirsSet,
    { dirs: requestedDirectories },
    10000,
  );
  explorerNotificationHandler.handleExplorerNotification(
    EXPLORER_RPC_NOTIFICATIONS.openDirsUpdated,
    projection,
  );
  const listings = isUnknownArray(projection.listings)
    ? projection.listings.filter(isRecord)
    : [];
  listings.forEach((listing) => {
    explorerNotificationHandler.handleExplorerNotification(
      EXPLORER_RPC_NOTIFICATIONS.listUpdated,
      listing,
    );
  });
  applyActiveFileMarker();
}

function getParentRel(rel: string): string {
  return getParentRelModule(rel);
}

async function expandToFile(fileRel: string): Promise<void> {
  /**
   * Expands the tree to reveal a file, expanding its parent directories.
   */
  if (!fileRel || fileRel === ".") return;
  // A mounted folder does not imply its virtual children are mounted.
  if (virtualExplorer) return expandToPath(fileRel);
  const parentRel = getParentRel(fileRel);
  await expandToPath(parentRel);
}

function renderGitSummary() {
  explorerGitFooterUtils.renderGitSummary();
}

function setGitControlsEnabled(enabled: boolean, showInit = false): void {
  explorerGitFooterUtils.setGitControlsEnabled(enabled, showInit);
}

// --- Git Progress Bar ---
// Ephemeral progress bar at top of git footer + progress text in status row

function showGitProgressBar(pct: number, detail?: string): void {
  explorerGitFooterUtils.showGitProgressBar(pct, detail);
}

function hideGitProgressBar() {
  explorerGitFooterUtils.hideGitProgressBar();
}

function renderExplorerTree() {
  explorerRuntimeState.setRenderedProjectPath(
    explorerRuntimeState.getProjectPath() || null,
  );
  explorerTreeRenderer.renderExplorerTree();
}

function renderEntriesInto(
  containerUl: HTMLElement | null,
  entries: unknown,
  parentRel: string | null = null,
): void {
  explorerTreeRenderer.renderEntriesInto(containerUl, entries, parentRel);
}

function applyAggregatedGitStatusFlags() {
  explorerTreeDecorationsController.applyAggregatedGitStatusFlags();
}

function _setDiagnosticsSummary(next: unknown): void {
  explorerTreeDecorationsController.setDiagnosticsSummary(next);
}

function applyAggregatedDiagnosticFlags() {
  explorerTreeDecorationsController.applyAggregatedDiagnosticFlags();
}

function dispatchRemoteDraft(payload: JsonObject): void {
  try {
    if (payload && typeof window.__codeTe2ApplyRemoteDraft === "function") {
      window.__codeTe2ApplyRemoteDraft(payload);
    }
  } catch (err) {
    console.warn("[Explorer] draft:content handler failed", err);
  }
}

function dispatchAutosaveContent(payload: JsonObject): void {
  try {
    if (payload && typeof window.__codeTe2ApplyAutosaveContent === "function") {
      window.__codeTe2ApplyAutosaveContent(payload);
    }
  } catch (err) {
    console.warn("[Explorer] autosave:content handler failed", err);
  }
}

function dispatchPrefsChanged(payload: JsonObject): void {
  try {
    if (payload && typeof window.__codeTe2HandlePrefsChanged === "function") {
      window.__codeTe2HandlePrefsChanged(payload);
    } else {
      window.__codeTe2PendingPrefsChanged = payload;
    }
  } catch (err) {
    console.warn("[Explorer] prefs_changed handler failed", err);
  }
}

function dispatchProjectOpened(path: string, payload?: JsonObject): void {
  if (typeof window.__codeTe2HandleProjectOpened !== "function") {
    return;
  }
  try {
    window.__codeTe2HandleProjectOpened(path, payload);
  } catch (err) {
    console.warn(
      "[Explorer] Failed to synchronize editor on project:opened:",
      err,
    );
  }
}

function dispatchWatcherError(payload: JsonObject): void {
  try {
    if (typeof window.__codeTe2HandleWatcherError === "function") {
      window.__codeTe2HandleWatcherError(payload || {});
    } else {
      window.__codeTe2PendingWatcherError = payload || {};
    }
  } catch (err) {
    console.warn("[Explorer] watcher:error handler failed", err);
  }
}

function dispatchWatcherRaiseResult(payload: JsonObject): void {
  try {
    if (typeof window.__codeTe2HandleWatcherRaiseResult === "function") {
      window.__codeTe2HandleWatcherRaiseResult(payload || {});
    } else {
      window.__codeTe2PendingWatcherRaiseResult = payload || {};
    }
  } catch (err) {
    console.warn("[Explorer] watcher:raiseResult handler failed", err);
  }
}

function reloadCurrentFile() {
  if (typeof window.__codeTe2ReloadCurrentFile !== "function") {
    return;
  }
  try {
    window.__codeTe2ReloadCurrentFile();
  } catch (err) {
    console.warn("Failed to reload current file after restore:", err);
  }
}

function getButtonById(id: string): HTMLButtonElement | null {
  const element = document.getElementById(id);
  return element instanceof HTMLButtonElement ? element : null;
}

const explorerNotificationHandler = createExplorerNotificationHandler({
  runtimeState: explorerRuntimeState,
  getTreeElement: () => treeElement,
  setTreeElement: (next) => {
    treeElement = next;
  },
  getOpenDirectories: () => openDirectories,
  setOpenDirsInitialized: (next) => {
    openDirsInitialized = next;
  },
  getActiveFileRel: () => activeFileRel,
  setActiveFileRel,
  hasExplorerRpc: () => hasExplorerRpc(),
  notifyExplorer: (method, payload) => notifyExplorer(method, payload),
  renderBranchLabel: () => explorerChromeController.renderBranchLabel(),
  initDiffBaseFromBackend,
  renderExplorerTree,
  renderEntriesInto,
  recordDecorations: explorerTreeRenderer.recordDecorations,
  recordDirectoryListing: explorerTreeRenderer.recordDirectoryListing,
  virtualEnabled: virtualExplorer,
  refreshVirtualTree: explorerTreeRenderer.refreshVirtualTree,
  basename,
  notifyDirListComplete: _notifyDirListComplete,
  expandToFile,
  expandToPath,
  applyActiveFileMarker,
  scrollToActiveFile,
  setExplorerStickyHeadersEnabled: (next) =>
    explorerChromeController.setStickyHeadersEnabled(next),
  syncExplorerPrefsUI: () => explorerChromeController.syncExplorerPrefsUI(),
  applyExplorerStickyScopesPreference: () =>
    explorerChromeController.applyExplorerStickyScopesPreference(),
  treeDecorations: explorerTreeDecorationsController,
  getDiagnosticsPanel: () => getExplorerDiagnosticsPanel(),
  searchOverlayController: explorerSearchOverlayController,
  nameSearchController: explorerNameSearchController,
  marketplaceController: explorerMarketplaceController,
  renderSearchOverlay,
  dispatchRemoteDraft,
  dispatchAutosaveContent,
  dispatchPrefsChanged,
  dispatchProjectOpened,
  dispatchWatcherError,
  dispatchWatcherRaiseResult,
  reloadCurrentFile,
  showGitProgressBar,
  hideGitProgressBar,
  toast,
  setGitControlsEnabled,
  renderGitSummary,
  setGitDiffBaseRef: (ref) => explorerDiffBaseController.setDiffBaseRef(ref),
  applyGitDiffBaseSnapshot: (value) => explorerDiffBaseController.applySnapshot(value),
  updateDiffBaseButtons,
  toggleDrawer: (open) => explorerChromeController.toggleDrawer(open),
});

const explorerRefreshController = createExplorerRefreshController({
  hasExplorerRpc: () => hasExplorerRpc(),
  notifyExplorer: (method, payload) => notifyExplorer(method, payload),
  setReconnectResyncPending: (next) => {
    explorerRuntimeState.setReconnectResyncPending(next);
  },
});

export async function initExplorerUI(options: ExplorerUiInitOptions) {
  buildSidebarMentionPayload = options.buildSidebarMentionPayload;
  const drawer = document.getElementById("fe-drawer");
  const drawerBody =
    drawer?.querySelector<HTMLElement>(".fe-drawer-body") || null;
  const drawerClose = document.getElementById("fe-drawer-close");
  const drawerOpenBtn = document.getElementById("fe-drawer-open");
  const drawerBackdrop = document.getElementById("fe-drawer-backdrop");
  const projectMenuBtn = document.getElementById("fe-project-menu-btn");
  const projectMenuDropdown = document.getElementById("fe-project-menu-dd");
  const projectMenuNewItem = document.getElementById("fe-mi-project-new");
  const projectMenuOpenItem = document.getElementById("fe-mi-project-open");
  const projectMenuOpenRecentItem = document.getElementById(
    "fe-mi-project-open-recent",
  );
  const explorerMenuBtn = document.getElementById("fe-explorer-menu-btn");
  const explorerMenuDropdown = document.getElementById("fe-explorer-menu-dd");
  const explorerSearchViewsBtn = document.getElementById(
    "fe-explorer-search-views-btn",
  );
  const explorerMenuStickyHeadersItem = document.getElementById(
    "fe-mi-explorer-sticky-headers",
  );
  const explorerMenuScrollActiveItem = document.getElementById(
    "fe-mi-explorer-scroll-active",
  );
  treeElement = document.getElementById("fe-file-tree");
  const branchLabel = document.getElementById("fe-branch-label");
  gitSummaryEl = document.getElementById("fe-git-summary");
  const marketplaceBtn = document.getElementById(
    "fe-extension-marketplace-btn",
  );
  const marketplaceOverlay = document.getElementById(
    "fe-extension-marketplace-overlay",
  );
  const gitBaseBtn = document.getElementById("fe-git-base-btn");
  const gitBaseDropdown = document.getElementById("fe-git-base-dd");

  if (!draftUpdateListenerInstalled) {
    window.addEventListener("code-te2:draft-updated", (event) => {
      const detail =
        event instanceof CustomEvent && isRecord(event.detail)
          ? event.detail
          : {};
      const rel = relFromAbsPath(
        typeof detail.path === "string" ? detail.path : null,
      );
      if (!rel || rel === ".") return;
      applyDraftFlag(rel, !!detail.unsaved);
    });
    draftUpdateListenerInstalled = true;
  }

  gitButtons = {
    init: getButtonById("fe-git-init"),
    stage: getButtonById("fe-git-stage"),
    unstage: getButtonById("fe-git-unstage"),
    commit: getButtonById("fe-git-commit"),
    push: getButtonById("fe-git-push"),
    pull: getButtonById("fe-git-pull"),
    reset: getButtonById("fe-git-reset"),
  };

  explorerChromeController.bindUi({
    drawerBody,
    drawerClose,
    drawerBackdrop,
    drawerOpenBtn,
    marketplaceBtn,
    branchLabel,
    projectMenuBtn,
    projectMenuDropdown,
    projectMenuNewItem,
    projectMenuOpenItem,
    projectMenuOpenRecentItem,
    explorerMenuBtn,
    explorerMenuDropdown,
    explorerSearchViewsBtn,
    explorerMenuStickyHeadersItem,
    explorerMenuScrollActiveItem,
    explorerMenuCollapseAllItem: document.getElementById("fe-mi-explorer-collapse-all"),
  });
  explorerMarketplaceController.bindUi({
    button:
      marketplaceBtn instanceof HTMLButtonElement ? marketplaceBtn : null,
    overlay:
      marketplaceOverlay instanceof HTMLElement ? marketplaceOverlay : null,
  });

  explorerDiffBaseController.bindGitBaseButton(
    gitBaseBtn instanceof HTMLButtonElement ? gitBaseBtn : null,
    gitBaseDropdown,
  );
  explorerDiffBaseController.bindGlobalCloseListener();
  explorerDiffBaseController.hydrateFromEditorState();
  updateDiffBaseButtons();

  explorerGitFooterUtils.bindGitFooterActions();
  document.addEventListener(
    "click",
    (ev) => {
      const target = ev.target;
      if (target instanceof Element && target.closest(".fe-card-menu")) return;
      if (target instanceof Element && target.closest(".fe-card-menu-btn")) {
        return;
      }
      explorerTreeMenuController.closeCardMenu();
    },
    false,
  );

  // Initialize explorer dropdown UI with any already-known prefs snapshot.
  explorerChromeController.syncExplorerPrefsUI();

  // Sticky scopes (Monaco-ish "docked folders") overlay for the explorer tree.
  // Uses geometry; does not change backend/SSOT behavior.
  explorerChromeController.setStickyScopesContext({
    treeElement,
    drawerBodyEl: drawerBody instanceof HTMLElement ? drawerBody : null,
    openCardMenuForEntry: (entry, anchorEl) => {
      if (!isExplorerTreeMenuEntry(entry)) {
        console.warn(
          "[Explorer] Invalid sticky-scope menu entry payload:",
          entry,
        );
        return;
      }
      explorerTreeMenuController.openCardMenuForEntry(entry, anchorEl);
    },
  });
  explorerChromeController.applyExplorerStickyScopesPreference();

  // Basic click handling: expand/collapse dirs, open files, open context menu
  if (treeElement) {
    const revealFile = (event: Event) => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : null;
      if (!isRecord(detail) || detail.projectPath !== explorerRuntimeState.getProjectPath() || typeof detail.path !== 'string') return;
      const rel = relFromAbsPath(detail.path);
      if (!rel) return;
      explorerChromeController.toggleDrawer(true);
      void explorerActiveFileUtils.scrollToActiveFile({}, rel);
    };
    window.addEventListener('code-te2:explorer-reveal-file', revealFile);
    window.addEventListener('pagehide', () => window.removeEventListener('code-te2:explorer-reveal-file', revealFile), {once:true});
    explorerNameSearchController.bind(treeElement);
    const drawer = document.getElementById('fe-drawer');
    if (drawer) {
      const disposeKeyboard = installExplorerKeyboard(treeElement, drawer, {
        openExplorer: () => explorerChromeController.toggleDrawer(true),
        openSearch: () => explorerNameSearchController.open(),
        closeSearch: () => explorerNameSearchController.close('keyboard'),
        isSearchVisible: () => explorerNameSearchController.isVisible(),
      });
      window.addEventListener('pagehide', disposeKeyboard, { once: true });
    }
    treeElement.addEventListener("click", (ev) => {
      void explorerTreeClickHandler.handleTreeClick(ev);
    });
  }

  registerExplorerPublicApi({
    scrollToActiveFile,
    handleNotification: (method, payload) => {
      if (!isExplorerRpcNotificationMethod(method)) return;
      explorerNotificationHandler.handleExplorerNotification(method, payload);
    },
    handleReconnect: () => {
      explorerRefreshController.handleReconnect();
      explorerSearchOverlayController.reconnectHistory();
    },
    refreshExplorer: () => explorerRefreshController.refreshExplorer(),
  });

  // Manual refresh button for "none" watcher mode
  const refreshBtn = document.getElementById("fe-watcher-refresh-btn");
  explorerRefreshController.bindManualRefreshButton(refreshBtn);

  // Initial render placeholders until first snapshot arrives
  explorerChromeController.renderBranchLabel();
  if (treeElement) {
    const empty = document.createElement("li");
    empty.className = "fe-tree-empty";
    empty.textContent = "Waiting for project snapshot…";
    treeElement.appendChild(empty);
  }

  explorerRpcRuntime = createExplorerRpcRuntime(options);
  await explorerRpcRuntime.connect();
  // connect installs the RPC client used by backend hydration.
  void initDiffBaseFromBackend();
  installExplorerSearchBenchmarkApi({
    requestExplorer: (method, payload, timeoutMs) =>
      requestExplorerRpc(method, payload, timeoutMs),
    getProjectPath: () => explorerRuntimeState.getProjectPath(),
    runActualSearchCase: (case_) =>
      explorerSearchOverlayController.runActualSearchBenchmarkCase(case_),
  });
}

// --- Unified file open + jump helper ---
async function openFileAndMaybeJump(
  rel: string,
  lineNumber: number | null | undefined = null,
  jumpOptions: ExplorerJumpOptions = {},
): Promise<void> {
  return explorerFileOpenBridge.openFileAndMaybeJump(
    rel,
    lineNumber,
    jumpOptions,
  );
}

// --- Search / Review overlay wiring ---

function openSearchOverlay(): void {
  explorerNameSearchController.close("advancedSearchOpened");
  explorerMarketplaceController.closeMarketplace("searchOpened");
  explorerSearchOverlayController.openSearchOverlay();
}

async function fetchChangesResults(force = false): Promise<void> {
  return explorerSearchOverlayController.fetchChangesResults(force);
}

function renderSearchOverlay(): void {
  explorerSearchOverlayController.renderSearchOverlay();
}
