import { isUnknownArray } from '../../../src/rpc/value-types.ts';
import { publishMobileEditorFocus } from '../../../src/mobile-input/editor-special-key-bridge.ts';
import { isMobileUserAgent } from '../../../src/mobile-input/mobile-user-agent.ts';
import { hasElectronSidebarMenu, openElectronMenuAt } from '../sidebar-shortcuts/electron-sidebar-menu.ts';
import { getIcon as getFileIcon, renderIcon } from '/static/js/file_icons.js';

interface RecentFileEntry {
  path: string;
  label: string;
  opened_at: unknown;
  exists: boolean;
  scroll_line: unknown;
}

interface FileTabDecoration {
  path: string;
  gitStatus: string;
  hasDraft: boolean;
  errors: number;
  warnings: number;
}

interface FileTabsControllerDeps {
  showInExplorer?: (path: string, project: string, generation: number) => Promise<unknown>;
  preview?: (path: string, destination: import('./preview-toolbar-intent.ts').PreviewDestination, project: string, generation: number) => Promise<unknown>;
  afterRender?(): void;
  viewport: HTMLElement;
  track: HTMLElement;
  formatFileNameDisplay: (name: string) => string;
  openFile: (path: string, options?: { keyboard: boolean }) => Promise<unknown>;
  otherWindow?: 'Main' | 'Second';
  openInOtherWindow?: (path: string, move: boolean, projectPath: string, projectGeneration: number, revision: number) => Promise<unknown>;
  closeRecentFile: (path: string, revision: number, projectPath: string, projectGeneration: number) => Promise<unknown>;
  onError?: (message: string) => void;
  resetToNewFile: () => void;
  onActiveDraftChanged?: (path: string, hasDraft: boolean) => void;
  orderScope?: string;
  isActive?: () => boolean;
}

interface FileTabsOpenState {
  projectPath: string;
  recents: RecentFileEntry[];
  revision: number;
  projectGeneration: number;
}

const ORDER_STORAGE_PREFIX = 'code-te2:file-tabs:v1:';
const GIT_STATUS_CLASSES = new Set([
  'modified',
  'staged',
  'staged_modified',
  'added',
  'deleted',
  'renamed',
  'untracked',
  'ignored',
  'conflict',
]);
const TOUCH_REORDER_LONG_PRESS_MS = 420;
const TOUCH_REORDER_MOVE_CANCEL_PX = 8;
const REORDER_EDGE_SCROLL_ZONE_PX = 52;
const REORDER_EDGE_SCROLL_MAX_PX = 18;

interface UiFrameHandle {
  kind: 'animation-frame' | 'timeout';
  id: number | ReturnType<typeof setTimeout>;
}

function requestUiFrame(callback: FrameRequestCallback): UiFrameHandle {
  if (typeof window.requestAnimationFrame === 'function') {
    return {
      kind: 'animation-frame',
      id: window.requestAnimationFrame(callback),
    };
  }
  return {
    kind: 'timeout',
    id: setTimeout(() => callback(Date.now()), 16),
  };
}

function cancelUiFrame(handle: UiFrameHandle | null): void {
  if (!handle) return;
  if (
    handle.kind === 'animation-frame'
    && typeof window.cancelAnimationFrame === 'function'
  ) {
    window.cancelAnimationFrame(handle.id as number);
    return;
  }
  clearTimeout(handle.id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !isUnknownArray(value);
}

function recentFileEntry(value: unknown): RecentFileEntry | null {
  if (!isRecord(value) || typeof value.path !== 'string' || !value.path) {
    return null;
  }
  return {
    path: value.path,
    label: typeof value.label === 'string' && value.label ? value.label : value.path,
    opened_at: value.opened_at,
    exists: value.exists === true,
    scroll_line: value.scroll_line,
  };
}

function normalizedOpenState(state: unknown): FileTabsOpenState {
  const record = isRecord(state) ? state : {};
  const nestedOpenState = isRecord(record.openState) ? record.openState : null;
  const projection = nestedOpenState || record;
  let recents = isUnknownArray(projection.recents)
    ? projection.recents
      .map((entry) => recentFileEntry(entry))
      .filter((entry): entry is RecentFileEntry => entry !== null)
    : [];
  const foreground = isRecord(record.clientForeground) ? record.clientForeground : {};
  const placement = isRecord(projection.editorPlacement) ? projection.editorPlacement
    : isRecord(foreground.editorPlacement) ? foreground.editorPlacement : null;
  if (placement && isUnknownArray(placement.paths)) {
    const byPath = new Map(recents.map(entry => [entry.path, entry]));
    recents = placement.paths.filter((path): path is string => typeof path === 'string')
      .map(path => byPath.get(path)).filter((entry): entry is RecentFileEntry => entry !== undefined);
  }
  return {
    revision: placement && typeof placement.revision === 'number' ? placement.revision
      : typeof projection.revision === 'number' ? projection.revision : 0,
    projectGeneration: typeof projection.projectGeneration === 'number' ? projection.projectGeneration : 0,
    projectPath: typeof projection.projectPath === 'string'
      ? projection.projectPath
      : !nestedOpenState && typeof record.activeProject === 'string'
        ? record.activeProject
        : '',
    recents,
  };
}

function clientForegroundPath(state: unknown): string {
  const record = isRecord(state) ? state : {};
  if (isRecord(record.clientForeground)) {
    return typeof record.clientForeground.path === 'string'
      ? record.clientForeground.path
      : '';
  }
  if (typeof record.path === 'string') return record.path;
  if (typeof record.currentPath === 'string') return record.currentPath;
  if (typeof record.lastFile === 'string') return record.lastFile;
  return '';
}

function nonnegativeInteger(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function normalizedDecorations(payload: unknown): Map<string, FileTabDecoration> {
  const record = isRecord(payload) ? payload : {};
  const items = isUnknownArray(record.items) ? record.items : [];
  const result = new Map<string, FileTabDecoration>();
  items.forEach((item) => {
    if (!isRecord(item) || typeof item.path !== 'string' || !item.path) return;
    const diagnostics = isRecord(item.diagnostics) ? item.diagnostics : {};
    result.set(item.path, {
      path: item.path,
      gitStatus: typeof item.gitStatus === 'string' ? item.gitStatus : '',
      hasDraft: item.hasDraft === true,
      errors: nonnegativeInteger(diagnostics.errors),
      warnings: nonnegativeInteger(diagnostics.warnings),
    });
  });
  return result;
}

export function fileTabOrderStorageKey(projectPath: string, scope = ''): string {
  return scope ? `${ORDER_STORAGE_PREFIX}${scope}:${projectPath}` : `${ORDER_STORAGE_PREFIX}${projectPath}`;
}

export function mergeFileTabOrder(
  backendPaths: string[],
  storedPaths: string[],
): string[] {
  const backend = new Set(backendPaths);
  const seen = new Set<string>();
  const merged: string[] = [];
  storedPaths.forEach((path) => {
    if (!backend.has(path) || seen.has(path)) return;
    seen.add(path);
    merged.push(path);
  });
  backendPaths.forEach((path) => {
    if (seen.has(path)) return;
    seen.add(path);
    merged.push(path);
  });
  return merged;
}

export function chooseFileTabCloseSuccessor(
  visualPaths: string[],
  closingPath: string,
): string | null {
  const index = visualPaths.indexOf(closingPath);
  if (index < 0) return null;
  return visualPaths[index + 1] || visualPaths[index - 1] || null;
}

export function fileTabEdgeScrollDelta(
  viewport: HTMLElement,
  pointerX: number,
): number {
  const rect = viewport.getBoundingClientRect();
  if (!rect.width || viewport.scrollWidth <= viewport.clientWidth) return 0;
  const leftDistance = pointerX - rect.left;
  const rightDistance = rect.right - pointerX;
  if (leftDistance >= 0 && leftDistance < REORDER_EDGE_SCROLL_ZONE_PX) {
    const ratio = 1 - (leftDistance / REORDER_EDGE_SCROLL_ZONE_PX);
    return -Math.ceil(ratio * REORDER_EDGE_SCROLL_MAX_PX);
  }
  if (rightDistance >= 0 && rightDistance < REORDER_EDGE_SCROLL_ZONE_PX) {
    const ratio = 1 - (rightDistance / REORDER_EDGE_SCROLL_ZONE_PX);
    return Math.ceil(ratio * REORDER_EDGE_SCROLL_MAX_PX);
  }
  return 0;
}

export function revealFileTabInViewport(
  viewport: HTMLElement,
  tab: HTMLElement,
): void {
  const viewportRect = viewport.getBoundingClientRect();
  const tabRect = tab.getBoundingClientRect();
  const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
  if (tabRect.left < viewportRect.left) {
    viewport.scrollLeft = Math.max(
      0,
      viewport.scrollLeft - (viewportRect.left - tabRect.left),
    );
  } else if (tabRect.right > viewportRect.right) {
    viewport.scrollLeft = Math.min(
      maxScrollLeft,
      viewport.scrollLeft + (tabRect.right - viewportRect.right),
    );
  }
}

function storedOrder(projectPath: string, scope = ''): string[] {
  if (!projectPath) return [];
  try {
    const stored = localStorage.getItem(fileTabOrderStorageKey(projectPath, scope))
      ?? (scope.startsWith('primary:') ? localStorage.getItem(fileTabOrderStorageKey(projectPath)) : null);
    const value: unknown = JSON.parse(stored || '[]');
    return isUnknownArray(value)
      ? value.filter((path): path is string => typeof path === 'string' && Boolean(path))
      : [];
  } catch {
    return [];
  }
}

function persistOrder(projectPath: string, paths: string[], scope = ''): void {
  if (!projectPath) return;
  try {
    localStorage.setItem(fileTabOrderStorageKey(projectPath, scope), JSON.stringify(paths));
  } catch {
    // Ordering persistence is optional presentation state.
  }
}

async function applyFileIcon(icon: HTMLElement, fileName: string): Promise<void> {
  icon.className = 'fe-file-tab-icon codicon codicon-file';
  try {
    const resolved = await getFileIcon(fileName);
    if (!icon.isConnected) return;
    renderIcon(icon, resolved);
  } catch {
    // Keep the generic Codicon fallback.
  }
}

export function createFileTabsController(deps: FileTabsControllerDeps) {
  let disposed = false;
  const cleanups: Array<() => void> = [];
  let projectPath = '';
  let openRevision = 0;
  let projectGeneration = 0;
  let activePath = '';
  let indicatorCleanup: ReturnType<typeof setTimeout> | undefined;
  let indicatorTransition: { from: string; started: number } | null = null;
  deps.track.dataset.editorArea = deps.otherWindow === 'Main' ? 'secondary' : 'primary';
  let recents: RecentFileEntry[] = [];
  let decorations = new Map<string, FileTabDecoration>();
  let installed = false;
  let pendingClosePath = '';
  let suppressClickPath = '';
  let activeTabRevealFrame: UiFrameHandle | null = null;
  let projectedDraftKey = '';
  let activeContextMenu: HTMLElement | null = null;
  let activeContextMenuCleanup: (() => void) | null = null;

  function closeContextMenu(): void {
    activeContextMenu?.remove();
    activeContextMenu = null;
    const cleanup = activeContextMenuCleanup;
    activeContextMenuCleanup = null;
    cleanup?.();
  }

  function openContextMenu(entry: RecentFileEntry, clientX: number, clientY: number): void {
    const send = deps.openInOtherWindow;
    if (disposed || !entry.exists) return;
    closeContextMenu();
    const project = projectPath, generation = projectGeneration;
    const destination = deps.otherWindow ?? 'Second';
    const items = send ? [
      {type: 'item' as const, id: 'open', label: `Open in ${destination} Window`, enabled: true},
      {type: 'item' as const, id: 'move', label: `Move to ${destination} Window`, enabled: true},
    ] : [];
    const bridge: unknown = Reflect.get(window, 'te2Electron');
    const native = typeof bridge === 'object' && bridge !== null;
    if (deps.preview && /\.(?:md|markdown|mdown|mkdn|mkd|mdwn|mdtxt|mdtext|workbook)$/i.test(entry.path)) {
      items.push({type:'item', id:'sidebar', label:'Open Preview in Sidebar', enabled:true});
      if (native && 'secondaryPanelAction' in bridge) items.push({type:'item', id:'secondary', label:'Open Preview in Second Window', enabled:true});
      if (native && 'detachSidebarSurface' in bridge) items.push({type:'item', id:'detached', label:'Open Preview in Detached Window', enabled:true});
    }
    if (deps.showInExplorer) items.push({type:'item', id:'explorer', label:'Show in Explorer', enabled:true});
    if (!items.length) return;
    const group = (id: string) => id === 'explorer' ? 'explorer' : id === 'open' || id === 'move' ? 'placement' : 'preview';
    const grouped = items.flatMap((item, i): Array<typeof item | {type:'separator'}> =>
      i && group(items[i - 1].id) !== group(item.id) ? [{type:'separator'}, item] : [item]);
    const report = (error: unknown) => deps.onError?.(error instanceof Error ? error.message : String(error));
    const select = async (id: string | null) => {
      if (disposed || project !== projectPath || generation !== projectGeneration
        || !recents.some(candidate => candidate.exists && candidate.path === entry.path)) return;
      if (id === 'explorer') await deps.showInExplorer?.(entry.path, project, generation);
      else if (id === 'open' || id === 'move') await send?.(entry.path, id === 'move', project, generation, openRevision);
      else if (id === 'sidebar' || id === 'secondary' || id === 'detached') {
        await deps.openFile(entry.path, {keyboard:true});
        if (!disposed && project === projectPath && generation === projectGeneration)
          await deps.preview?.(entry.path, id, project, generation);
      }
    };
    if (hasElectronSidebarMenu()) {
      void openElectronMenuAt(clientX, clientY, grouped).then(select).catch(report);
      return;
    }
    const menu = document.createElement('div');
    menu.className = 'fe-file-tab-context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `Actions for ${entry.label}`);
    for (const item of grouped) {
      if (item.type === 'separator') {
        menu.appendChild(document.createElement('hr'));
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.textContent = item.label;
      button.addEventListener('click', () => { closeContextMenu(); void select(item.id).catch(report); });
      menu.appendChild(button);
    }
    document.body.appendChild(menu);
    activeContextMenu = menu;

    const menuRect = menu.getBoundingClientRect();
    const tabsRect = deps.viewport.getBoundingClientRect();
    const viewportWidth = window.visualViewport?.width || window.innerWidth;
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    const rightEdge = Math.min(viewportWidth - 8, tabsRect.right || viewportWidth - 8);
    menu.style.left = `${Math.max(8, Math.min(clientX, rightEdge - menuRect.width))}px`;
    menu.style.top = `${Math.max(8, Math.min(clientY, viewportHeight - menuRect.height - 8))}px`;
    (menu.firstElementChild as HTMLButtonElement | null)?.focus();

    const dismissPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && menu.contains(event.target)) return;
      closeContextMenu();
    };
    const dismissKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeContextMenu();
    };
    activeContextMenuCleanup = () => {
      document.removeEventListener('pointerdown', dismissPointer, true);
      document.removeEventListener('keydown', dismissKey, true);
    };
    document.addEventListener('pointerdown', dismissPointer, true);
    document.addEventListener('keydown', dismissKey, true);
  }

  function visualEntries(): RecentFileEntry[] {
    const byPath = new Map(recents.map((entry) => [entry.path, entry]));
    const paths = mergeFileTabOrder(
      recents.map((entry) => entry.path),
      storedOrder(projectPath, deps.orderScope),
    );
    return paths
      .map((path) => byPath.get(path))
      .filter((entry): entry is RecentFileEntry => entry !== undefined);
  }

  function persistTrackOrder(): void {
    const paths = Array.from(
      deps.track.querySelectorAll<HTMLElement>('.fe-file-tab[data-path]'),
      (tab) => tab.dataset.path || '',
    ).filter(Boolean);
    persistOrder(projectPath, paths, deps.orderScope);
  }

  function scheduleActiveTabReveal(): void {
    cancelUiFrame(activeTabRevealFrame);
    activeTabRevealFrame = null;
    const expectedPath = activePath;
    if (!expectedPath) return;
    activeTabRevealFrame = requestUiFrame(() => {
      activeTabRevealFrame = null;
      if (activePath !== expectedPath) return;
      const activeTab = Array.from(
        deps.track.querySelectorAll<HTMLElement>('.fe-file-tab[data-path]'),
      ).find((tab) => tab.dataset.path === expectedPath);
      if (activeTab) revealFileTabInViewport(deps.viewport, activeTab);
    });
  }

  function projectActiveDraftState(): void {
    if (!activePath) {
      if (projectedDraftKey) {
        projectedDraftKey = '';
        deps.onActiveDraftChanged?.('', false);
      }
      return;
    }
    const decoration = decorations.get(activePath);
    if (!decoration) return;
    const nextKey = `${activePath}\0${decoration.hasDraft ? '1' : '0'}`;
    if (nextKey === projectedDraftKey) return;
    projectedDraftKey = nextKey;
    deps.onActiveDraftChanged?.(activePath, decoration.hasDraft);
  }

  async function openEntry(entry: RecentFileEntry, options?: { keyboard: boolean }): Promise<void> {
    if (disposed) return;
    if (!entry.exists) {
      console.warn('[FileTabs] File does not exist:', entry.path);
      return;
    }
    try {
      const win = deps.track.ownerDocument?.defaultView;
      if (win && isMobileUserAgent(win.navigator)) publishMobileEditorFocus(win, deps.otherWindow==='Main'?'secondary':'primary');
      await deps.openFile(entry.path, options);
    } catch (error) {
      if (disposed) return;
      console.error('[FileTabs] Failed to open file:', error);
    }
  }

  async function closeEntry(entry: RecentFileEntry): Promise<void> {
    if (disposed || pendingClosePath) return;
    pendingClosePath = entry.path;
    let activeSuccessor: string | null = null;
    const wasActive = entry.path === activePath;
    const requestedProject = projectPath;
    const requestedGeneration = projectGeneration;
    try {
      if (wasActive) {
        const availablePaths = visualEntries()
          .filter((candidate) => candidate.exists)
          .map((candidate) => candidate.path);
        activeSuccessor = chooseFileTabCloseSuccessor(availablePaths, entry.path);
      }
      const result = await deps.closeRecentFile(entry.path, openRevision, requestedProject, projectGeneration);
      if (disposed || projectPath !== requestedProject || projectGeneration !== requestedGeneration) return;
      if (isRecord(result) && Object.hasOwn(result, 'successor')) {
        activeSuccessor = typeof result.successor === 'string' ? result.successor : null;
      }
      if (wasActive && (activePath === entry.path || activePath === activeSuccessor || !activePath)) {
        if (activeSuccessor) await deps.openFile(activeSuccessor);
        else deps.resetToNewFile();
      }
    } catch (error) {
      if (disposed) return;
      console.error('[FileTabs] Failed to close recent file:', error);
      deps.onError?.(error instanceof Error ? error.message : String(error));
    } finally {
      pendingClosePath = '';
    }
  }

  function render(): void {
    if (disposed) return;
    const elapsed = indicatorTransition ? performance.now() - indicatorTransition.started : 200;
    if (elapsed >= 200) indicatorTransition = null;
    const entries = visualEntries();
    closeContextMenu();
    deps.track.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'fe-file-tabs-empty';
      empty.textContent = 'No recent files';
      deps.track.appendChild(empty);
      deps.afterRender?.();
      return;
    }

    entries.forEach((entry) => {
      const decoration = decorations.get(entry.path);
      const tab = document.createElement('div');
      tab.className = 'fe-file-tab';
      tab.dataset.path = entry.path;
      tab.dataset.exists = entry.exists ? 'true' : 'false';
      tab.title = entry.path;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', entry.path === activePath ? 'true' : 'false');
      tab.tabIndex = entry.path === activePath ? 0 : -1;
      tab.classList.toggle('active', entry.path === activePath);
      if (indicatorTransition) {
        tab.classList.toggle('indicator-enter', entry.path === activePath);
        tab.classList.toggle('indicator-exit', elapsed < 100 && entry.path === indicatorTransition.from);
        tab.style.animationDelay = `-${elapsed}ms`;
      }
      tab.classList.toggle('fe-file-tab--missing', !entry.exists);
      tab.classList.toggle('fe-draft', decoration?.hasDraft === true);
      const gitStatus = decoration?.gitStatus || '';
      if (GIT_STATUS_CLASSES.has(gitStatus)) {
        tab.classList.add(`fe-git-${gitStatus}`);
        tab.dataset.gitStatus = gitStatus;
      }

      const icon = document.createElement('span');
      void applyFileIcon(icon, entry.label);

      const label = document.createElement('span');
      label.className = 'fe-file-tab-label';
      label.textContent = deps.formatFileNameDisplay(entry.label);

      const diagnostic = document.createElement('span');
      diagnostic.className = 'fe-file-tab-diagnostic';
      diagnostic.setAttribute('aria-hidden', 'true');
      if ((decoration?.errors || 0) > 0) {
        diagnostic.textContent = '🔴';
        diagnostic.title = `${decoration?.errors} error(s)`;
      } else if ((decoration?.warnings || 0) > 0) {
        diagnostic.textContent = '🟡';
        diagnostic.title = `${decoration?.warnings} warning(s)`;
      }

      const close = document.createElement('button');
      close.className = 'fe-file-tab-close codicon codicon-close';
      close.type = 'button';
      close.title = `Close ${entry.label}`;
      close.setAttribute('aria-label', `Close ${entry.label}`);
      close.addEventListener('pointerdown', (event) => event.stopPropagation());
      close.addEventListener('click', (event) => {
        event.stopPropagation();
        void closeEntry(entry);
      });

      tab.append(icon, label, diagnostic, close);
      tab.addEventListener('click', (event) => {
        if (suppressClickPath === entry.path) {
          suppressClickPath = '';
          return;
        }
        void openEntry(entry, 'pointerType' in event && event.pointerType === 'touch' ? { keyboard: false } : undefined);
      });
      tab.addEventListener('contextmenu', (event) => {
        if (!entry.exists || (!deps.openInOtherWindow && !deps.preview)) return;
        event.preventDefault();
        event.stopPropagation();
        openContextMenu(entry, event.clientX, event.clientY);
      });
      tab.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          void openEntry(entry);
        } else if (event.key === 'Delete') {
          event.preventDefault();
          void closeEntry(entry);
        } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          const rect = tab.getBoundingClientRect();
          openContextMenu(entry, rect.left + 8, rect.bottom);
        }
      });
      deps.track.appendChild(tab);
    });
    deps.afterRender?.();
  }

  function refreshOpenState(state: unknown): void {
    if (disposed) return;
    const next = normalizedOpenState(state);
    if (next.projectPath === projectPath && (next.projectGeneration < projectGeneration
      || (next.projectGeneration === projectGeneration && next.revision < openRevision))) return;
    openRevision = next.revision;
    if (projectGeneration !== next.projectGeneration || projectPath !== next.projectPath) {
      indicatorTransition = null;
    }
    projectGeneration = next.projectGeneration;
    projectPath = next.projectPath;
    recents = next.recents;
    const order = mergeFileTabOrder(
      recents.map((entry) => entry.path),
      storedOrder(projectPath, deps.orderScope),
    );
    persistOrder(projectPath, order, deps.orderScope);
    render();
    projectActiveDraftState();
    scheduleActiveTabReveal();
  }

  function refreshClientForeground(state: unknown): void {
    if (disposed) return;
    const previous = activePath;
    activePath = clientForegroundPath(state);
    if (previous && previous !== activePath) {
      clearTimeout(indicatorCleanup);
      indicatorTransition = {from: previous, started: performance.now()};
      indicatorCleanup = setTimeout(() => {
        indicatorCleanup = undefined;
        indicatorTransition = null;
        for (const tab of deps.track.querySelectorAll<HTMLElement>('.indicator-enter, .indicator-exit')) {
          tab.classList.remove('indicator-enter', 'indicator-exit');
          tab.style.animationDelay = '';
        }
      }, 200);
    }
    render();
    projectActiveDraftState();
    scheduleActiveTabReveal();
  }

  function refreshDecorations(payload: unknown): void {
    if (disposed) return;
    const record = isRecord(payload) ? payload : {};
    if (
      typeof record.projectPath === 'string'
      && projectPath
      && record.projectPath !== projectPath
    ) {
      return;
    }
    decorations = normalizedDecorations(payload);
    render();
    projectActiveDraftState();
  }

  function installReorderAndScroll(): void {
    const wheel = (event: WheelEvent): void => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
      if (!delta) return;
      deps.viewport.scrollLeft += delta;
      event.preventDefault();
    };
    deps.viewport.addEventListener('wheel', wheel, { passive: false });
    cleanups.push(() => deps.viewport.removeEventListener('wheel', wheel));

    let candidate: HTMLElement | null = null;
    let pointerId = -1;
    let pointerType = '';
    let startX = 0;
    let startY = 0;
    let reordering = false;
    let longPressTimer: ReturnType<typeof setTimeout> | null = null;
    let scrollLockCleanup: (() => void) | null = null;
    let edgeScrollFrame: UiFrameHandle | null = null;
    let edgePointerX = 0;
    let edgePointerY = 0;

    const clearLongPress = () => {
      if (longPressTimer !== null) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    const stopEdgeScroll = () => {
      cancelUiFrame(edgeScrollFrame);
      edgeScrollFrame = null;
    };

    const reorderCandidateAtPoint = (clientX: number, clientY: number) => {
      if (!candidate || !reordering) return;
      const hit = document.elementFromPoint(clientX, clientY);
      const target = hit instanceof Element
        ? hit.closest<HTMLElement>('.fe-file-tab')
        : null;
      if (!target || target === candidate || target.parentElement !== deps.track) return;
      const rect = target.getBoundingClientRect();
      deps.track.insertBefore(
        candidate,
        clientX < rect.left + rect.width / 2
          ? target
          : target.nextSibling,
      );
    };

    const scheduleEdgeScroll = () => {
      if (!reordering || edgeScrollFrame) return;
      edgeScrollFrame = requestUiFrame(() => {
        edgeScrollFrame = null;
        if (!reordering) return;
        const delta = fileTabEdgeScrollDelta(deps.viewport, edgePointerX);
        if (!delta) return;
        const previousScrollLeft = deps.viewport.scrollLeft;
        const maxScrollLeft = Math.max(
          0,
          deps.viewport.scrollWidth - deps.viewport.clientWidth,
        );
        deps.viewport.scrollLeft = Math.min(
          maxScrollLeft,
          Math.max(0, previousScrollLeft + delta),
        );
        if (deps.viewport.scrollLeft === previousScrollLeft) return;
        reorderCandidateAtPoint(edgePointerX, edgePointerY);
        scheduleEdgeScroll();
      });
    };

    const updateEdgeScroll = (clientX: number, clientY: number) => {
      edgePointerX = clientX;
      edgePointerY = clientY;
      scheduleEdgeScroll();
    };

    const installTouchScrollLock = (): (() => void) => {
      const preventTouchScroll = (event: TouchEvent) => {
        if (reordering) event.preventDefault();
      };
      document.addEventListener('touchmove', preventTouchScroll, {
        capture: true,
        passive: false,
      });
      return () => {
        document.removeEventListener('touchmove', preventTouchScroll, {
          capture: true,
        });
      };
    };

    const beginReorder = () => {
      if (!candidate || pointerId < 0 || reordering) return;
      clearLongPress();
      reordering = true;
      candidate.classList.add('is-reordering');
      deps.viewport.classList.add('is-reordering');
      if (pointerType === 'touch') {
        scrollLockCleanup = installTouchScrollLock();
      }
      try {
        candidate.setPointerCapture(pointerId);
      } catch {}
      updateEdgeScroll(startX, startY);
    };

    const finishReorder = () => {
      clearLongPress();
      stopEdgeScroll();
      if (candidate && reordering) {
        suppressClickPath = candidate.dataset.path || '';
        persistTrackOrder();
      }
      candidate?.classList.remove('is-reordering');
      deps.viewport.classList.remove('is-reordering');
      scrollLockCleanup?.();
      scrollLockCleanup = null;
      candidate = null;
      pointerId = -1;
      pointerType = '';
      reordering = false;
    };

    const pointerDown = (event: PointerEvent): void => {
      if (typeof event.button === 'number' && event.button !== 0) return;
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('.fe-file-tab-close')) return;
      candidate = event.target.closest<HTMLElement>('.fe-file-tab');
      if (!candidate) return;
      pointerId = event.pointerId;
      pointerType = event.pointerType;
      startX = event.clientX;
      startY = event.clientY;
      if (pointerType === 'touch') {
        longPressTimer = setTimeout(beginReorder, TOUCH_REORDER_LONG_PRESS_MS);
      }
    };
    deps.track.addEventListener('pointerdown', pointerDown);
    cleanups.push(() => deps.track.removeEventListener('pointerdown', pointerDown));

    const pointerMove = (event: PointerEvent): void => {
      if (!candidate || event.pointerId !== pointerId) return;
      if (!reordering) {
        const distance = Math.hypot(event.clientX - startX, event.clientY - startY);
        if (pointerType === 'touch') {
          if (distance > TOUCH_REORDER_MOVE_CANCEL_PX) clearLongPress();
          return;
        }
        if (distance <= 4) return;
        beginReorder();
      }
      event.preventDefault();
      updateEdgeScroll(event.clientX, event.clientY);
      reorderCandidateAtPoint(event.clientX, event.clientY);
    };
    document.addEventListener('pointermove', pointerMove, { passive: false });
    cleanups.push(() => document.removeEventListener('pointermove', pointerMove));

    const pointerEnd = (event: PointerEvent): void => {
      if (event.pointerId === pointerId) finishReorder();
    };
    document.addEventListener('pointerup', pointerEnd);
    document.addEventListener('pointercancel', pointerEnd);
    cleanups.push(() => {
      finishReorder();
      document.removeEventListener('pointerup', pointerEnd);
      document.removeEventListener('pointercancel', pointerEnd);
    });
  }

  function installWindowHooks(options: { stateEvents?: boolean } = {}): void {
    if (disposed || installed) return;
    installed = true;
    installReorderAndScroll();
    let cycling = false;
    const cycle = (event: Event): void => {
      if (disposed || deps.isActive?.() === false || !(event instanceof CustomEvent) || (event.detail !== -1 && event.detail !== 1) || cycling || pendingClosePath) return;
      const tabs = Array.from(deps.track.querySelectorAll<HTMLElement>('.fe-file-tab[data-exists="true"]'));
      if (tabs.length < 2) return;
      const index = tabs.findIndex(tab => tab.dataset.path === activePath);
      if (index < 0) return;
      const path = tabs[(index + event.detail + tabs.length) % tabs.length]?.dataset.path;
      if (!path) return;
      cycling = true;
      void deps.openFile(path, { keyboard: true }).catch((error: unknown) => console.warn('[file_tabs] cycle failed', error)).finally(() => { cycling = false; });
    };
    const openState = (event: Event): void => {
      if (event instanceof CustomEvent) refreshOpenState(event.detail);
    };
    const foreground = (event: Event): void => {
      if (event instanceof CustomEvent) refreshClientForeground(event.detail);
    };
    const decorate = (event: Event): void => {
      if (event instanceof CustomEvent) refreshDecorations(event.detail);
    };
    window.addEventListener('code-te2:cycle-file-tab', cycle);
    if (options.stateEvents !== false) {
      window.addEventListener('code-te2:open-state-changed', openState);
      window.addEventListener('code-te2:active-file-changed', foreground);
      window.addEventListener('code-te2:file-tabs-decorations-changed', decorate);
    }
    window.addEventListener('pagehide', dispose, { once: true });
    cleanups.push(() => {
      window.removeEventListener('code-te2:cycle-file-tab', cycle);
      window.removeEventListener('code-te2:open-state-changed', openState);
      window.removeEventListener('code-te2:active-file-changed', foreground);
      window.removeEventListener('code-te2:file-tabs-decorations-changed', decorate);
      window.removeEventListener('pagehide', dispose);
    });
  }

  function broadcastOpenState(state: unknown): void {
    if (disposed || !state) return;
    const next = normalizedOpenState(state);
    if (next.projectPath === projectPath && (next.projectGeneration < projectGeneration
      || (next.projectGeneration === projectGeneration && next.revision < openRevision))) return;
    window.__codeTe2EditorState = state;
    refreshOpenState(state);
    refreshClientForeground(state);
    window.dispatchEvent(new CustomEvent('code-te2:recents-updated', { detail: state }));
  }

  return {
    refreshOpenState,
    refreshDecorations,
    refreshClientForeground,
    installWindowHooks,
    broadcastOpenState,
    dispose,
  };

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearTimeout(indicatorCleanup);
    cancelUiFrame(activeTabRevealFrame);
    activeTabRevealFrame = null;
    closeContextMenu();
    cleanups.splice(0).forEach(cleanup => cleanup());
  }
}
