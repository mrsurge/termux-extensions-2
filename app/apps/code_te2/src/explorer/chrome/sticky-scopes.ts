// app/apps/code_te2/src/explorer/chrome/sticky-scopes.ts
//
// "Sticky scopes" for the explorer tree (Monaco-ish).
// - Shows the directory ancestry of the first visible node.
// - Uses each scope's rendered bottom edge for push-up/pull-down animation.
// - Sticky rows are non-interactive except for the ⋮ menu button.

import type { ExplorerTreeMenuEntry } from '../tree/types.ts';
import {
  getCanonicalTreeNodeName,
  renderExplorerTreeLabel,
} from '../tree/label.ts';

const PADDING_TOP = 8;
const BOTTOM_SHADOW_PAD_PX = 8;
const STICKY_MAX_VIEW_RATIO = 0.4;
const MIN_VISIBLE_TREE_ROWS = 4;
// Match the tree card's 8px lower-left radius so the outgoing sticky row
// clears before the rounded source edge becomes visible.
export const STICKY_SCOPE_END_LEAD_PX = 8;

export function computeStickyScopeSlotLimit(
  viewportHeight: number,
  rowHeight: number,
  chainLength: number,
): number {
  if (viewportHeight <= 0 || rowHeight <= 0 || chainLength <= 0) {
    return 0;
  }

  const chromeHeight = PADDING_TOP + BOTTOM_SHADOW_PAD_PX;
  const ratioBudget = viewportHeight * STICKY_MAX_VIEW_RATIO - chromeHeight;
  const reservedRowsBudget =
    viewportHeight - MIN_VISIBLE_TREE_ROWS * rowHeight - chromeHeight;
  const rowBudget = Math.max(
    rowHeight,
    Math.min(ratioBudget, reservedRowsBudget),
  );
  return Math.min(chainLength, Math.max(1, Math.floor(rowBudget / rowHeight)));
}

export function constrainStickyScopeChain<T>(
  chain: readonly T[],
  slotLimit: number,
): T[][] {
  if (!chain.length || slotLimit <= 0) {
    return [];
  }
  if (chain.length <= slotLimit) {
    return chain.map((item) => [item]);
  }

  const individualCount = Math.max(0, slotLimit - 1);
  return [
    ...chain.slice(0, individualCount).map((item) => [item]),
    chain.slice(individualCount),
  ];
}

export function stickyRevealInset(viewportHeight: number, rowHeight: number, depth: number): number {
  const slots = computeStickyScopeSlotLimit(viewportHeight, rowHeight, depth);
  return slots ? Math.min(Math.max(0, viewportHeight - rowHeight),
    PADDING_TOP + slots * rowHeight + BOTTOM_SHADOW_PAD_PX) : 0;
}

export interface ExplorerStickyScopesDeps {
  treeElement: HTMLElement;
  drawerBodyEl: HTMLElement;
  openCardMenuForEntry(
    entry: ExplorerTreeMenuEntry,
    anchorEl: HTMLElement,
  ): void;
}

export interface ExplorerStickyScopesApi {
  update(): void;
  destroy(): void;
}

function isElementVisibleRect(rect: DOMRect | null | undefined): boolean {
  return Boolean(rect && rect.width > 0 && rect.height > 0);
}

function closestTreeNodeBySelector(
  start: Element | null,
  selector: string,
): HTMLLIElement | null {
  if (!(start instanceof Element)) return null;
  const match = start.closest(selector);
  return match instanceof HTMLLIElement ? match : null;
}

function findClosestTreeNode(
  treeElement: HTMLElement,
  el: Element | null,
): HTMLLIElement | null {
  const li = closestTreeNodeBySelector(el, 'li.fe-tree-node');
  if (!li) return null;
  return treeElement.contains(li) ? li : null;
}

function getDirectoryChainFromNode(li: HTMLLIElement | null): HTMLLIElement[] {
  if (!li) return [];
  let cursor: HTMLLIElement | null = li;
  if (cursor.dataset.kind !== 'dir') {
    cursor = closestTreeNodeBySelector(
      cursor.parentElement,
      'li.fe-tree-node[data-kind="dir"]',
    );
  } else if (cursor.dataset.open !== 'true') {
    // Closed directories shouldn't become scopes just because they're visible.
    cursor = closestTreeNodeBySelector(
      cursor.parentElement,
      'li.fe-tree-node[data-kind="dir"]',
    );
  }
  const chain: HTMLLIElement[] = [];
  while (cursor) {
    const rel = cursor.dataset.rel || '';
    const isRoot = rel === '.';
    const isOpen = cursor.dataset.open === 'true';
    if (isRoot || isOpen) {
      chain.push(cursor);
    }
    cursor = closestTreeNodeBySelector(
      cursor.parentElement,
      'li.fe-tree-node[data-kind="dir"]',
    );
  }
  chain.reverse();
  return chain;
}

export function computeStickyScopePush(
  scopeBottom: number,
  stickyBottom: number,
  rowHeight: number,
  endLeadPx = STICKY_SCOPE_END_LEAD_PX,
): number {
  if (
    !Number.isFinite(scopeBottom) ||
    !Number.isFinite(stickyBottom) ||
    !Number.isFinite(rowHeight) ||
    rowHeight <= 0
  ) {
    return 0;
  }
  const lead = Number.isFinite(endLeadPx) ? Math.max(0, endLeadPx) : 0;
  const overlap = scopeBottom - lead - stickyBottom;
  return overlap < 0 ? Math.max(overlap, -rowHeight) : 0;
}

function buildEntryFromLi(li: HTMLLIElement): ExplorerTreeMenuEntry {
  return {
    rel: li.dataset.rel || '',
    name: getCanonicalTreeNodeName(li),
    kind: li.dataset.kind || 'dir',
    gitStatus: li.dataset.actualGitStatus || '',
  };
}

function copyExplorerVisualClasses(
  srcLi: HTMLLIElement,
  destLi: HTMLLIElement,
): void {
  // Keep only the classes that affect visuals (git/draft + root).
  destLi.className = 'fe-tree-node fe-sticky-scope';
  srcLi.classList.forEach((cls) => {
    if (cls === 'fe-tree-root') destLi.classList.add(cls);
    if (cls === 'fe-actual-git-warning') destLi.classList.add(cls);
    if (cls === 'fe-draft') destLi.classList.add(cls);
    if (cls.startsWith('fe-git-')) destLi.classList.add(cls);
    if (cls.startsWith('fe-dir-has-')) destLi.classList.add(cls);
  });
}

export function createExplorerStickyScopes({
  treeElement,
  drawerBodyEl,
  openCardMenuForEntry,
}: ExplorerStickyScopesDeps): ExplorerStickyScopesApi | null {
  if (!treeElement || !drawerBodyEl) return null;

  let container =
    drawerBodyEl.querySelector<HTMLDivElement>('#fe-sticky-scopes');
  if (!container) {
    container = document.createElement('div');
    container.id = 'fe-sticky-scopes';
    container.className = 'fe-sticky-scopes';
    drawerBodyEl.appendChild(container);
  }

  // Cleanup from earlier iterations that used a single UL list container.
  container.querySelector('ul.fe-sticky-scopes-list')?.remove();

  let rafId: number | null = null;
  let disposed = false;
  let lastKey = '';
  let stickySlots: HTMLUListElement[] = [];
  let stickyUnderlays: HTMLDivElement[] = [];
  let stickyRows: HTMLLIElement[] = [];
  let stickySourceGroups: HTMLLIElement[][] = [];
  let rowStepPx = 0;
  let lastBottomTranslateY = 0;
  let lastScrollTop = 0;
  let scrollDirection: 'down' | 'up' = 'down';
  let pendingKey = '';
  let pendingKeyFrames = 0;
  let stabilityResampleBudget = 0;
  const stickySearchSources = new WeakMap<
    HTMLInputElement,
    HTMLInputElement
  >();
  const stickyMenuSources = new WeakMap<
    HTMLButtonElement,
    HTMLLIElement
  >();

  // Extra early capture rows. For the explorer we want the scope to "dock"
  // exactly as it reaches the sticky stack, so keep this at 0.
  const EARLY_ROWS = 0;
  // When scrolling up, release scopes slightly earlier to avoid "sticking"
  // for too long. (-1 row == release one row sooner).
  const UP_RELEASE_ROWS = 1;
  // Fine-tune (px) to make capture/push align visually.
  // Negative values move the capture trigger *later* (requires more scrolling).
  const CAPTURE_Y_ADJUST_PX = -12;
  // Small hysteresis to prevent rapid "scope-flapping" during push transitions.
  const KEY_STABILITY_FRAMES = 2;
  // Only a pure resize may reuse a settled stack. Scroll, projection,
  // mutations and stability resamples take precedence even in the same RAF.
  let settled: { width: number; top: number; left: number; scroll: number;
    chainLength: number; measurements: ReturnType<typeof measureScopes> } | null = null;
  function scheduleUpdate(): void {
    settled = null;
    scheduleResize();
  }
  function scheduleResize(): void {
    if (disposed) return;
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      updateNow();
    });
  }

  let sampleRow: HTMLLIElement | null = null;
  function computeRowStep(): number {
    sampleRow = null;
    // Prefer a visible "leaf" row (no child <ul>) so a hidden normal tree
    // cannot collapse sticky scopes while the search projection is active.
    const candidates = treeElement.querySelectorAll<HTMLLIElement>(
      'li.fe-tree-node:not(.fe-tree-root)',
    );
    for (const li of candidates) {
      const childUl = li.querySelector<HTMLUListElement>(':scope > ul.fe-tree');
      if (childUl) continue;
      const rect = li.getBoundingClientRect();
      if (isElementVisibleRect(rect)) {
        sampleRow = li;
        return rect.height;
      }
    }

    for (const file of treeElement.querySelectorAll<HTMLLIElement>(
      'li.fe-tree-node[data-kind="file"]',
    )) {
      const rect = file.getBoundingClientRect();
      if (isElementVisibleRect(rect)) {
        sampleRow = file;
        return rect.height;
      }
    }

    // Search has a short loading/empty phase with no visible result row. Keep
    // the established geometry instead of tearing down an enabled sticky UI.
    return rowStepPx;
  }

  function computeFocusNode(offsetTopPx = 12): HTMLLIElement | null {
    const rect = treeElement.getBoundingClientRect();
    if (!isElementVisibleRect(rect)) return null;

    // Use a point closer to the center so we don't hit a left gutter,
    // especially when deeply-indented directories are visible.
    const x = Math.min(
      rect.right - 12,
      rect.left + Math.min(160, rect.width * 0.5),
    );
    const y = Math.min(rect.bottom - 12, rect.top + Math.max(12, offsetTopPx));
    const els = document.elementsFromPoint
      ? document.elementsFromPoint(x, y)
      : [];
    for (const el of els) {
      const li = findClosestTreeNode(treeElement, el);
      if (li) return li;
    }
    return findClosestTreeNode(treeElement, document.elementFromPoint(x, y));
  }

  function computeStickyChainWithOffset(): HTMLLIElement[] {
    const rootLi = treeElement.querySelector<HTMLLIElement>(
      'li.fe-tree-node.fe-tree-root',
    );
    if (!rootLi) return [];

    // Start from previous chain length so we converge quickly.
    let assumedCount = Math.max(1, stickySourceGroups.length || 1);
    let chain: HTMLLIElement[] = [];
    let lastIterKey = '';
    const viewportHeight = treeElement.getBoundingClientRect().height;

    for (let i = 0; i < 5; i++) {
      const dirAdj = scrollDirection === 'up' ? -UP_RELEASE_ROWS : 0;
      const offsetRows = Math.max(0, assumedCount + EARLY_ROWS + dirAdj);
      const offsetPx =
        PADDING_TOP +
        12 +
        offsetRows * rowStepPx +
        CAPTURE_Y_ADJUST_PX +
        lastBottomTranslateY;
      const focusLi = computeFocusNode(offsetPx);
      chain = getDirectoryChainFromNode(focusLi);
      if (!chain.length) chain = [rootLi];
      const key = chain.map((li) => li.dataset.rel || '').join('|');
      if (key && key === lastIterKey) break;
      lastIterKey = key;
      assumedCount = Math.max(
        1,
        computeStickyScopeSlotLimit(viewportHeight, rowStepPx, chain.length),
      );
    }

    // Root is always slot 0.
    if (chain[0] !== rootLi) {
      // Ensure we don't duplicate root if already present.
      chain = [rootLi, ...chain.filter((li) => li !== rootLi)];
    }
    return chain;
  }

  function ensureSlotCount(count: number): void {
    while (stickySlots.length < count) {
      const underlay = document.createElement('div');
      underlay.className = 'fe-sticky-scope-underlay';
      container!.appendChild(underlay);
      stickyUnderlays.push(underlay);

      const slot = document.createElement('ul');
      slot.className = 'fe-tree fe-sticky-scope-slot';
      const li = document.createElement('li');
      li.className = 'fe-tree-node fe-sticky-scope';
      slot.appendChild(li);
      container!.appendChild(slot);
      stickySlots.push(slot);
      stickyRows.push(li);
    }
    while (stickySlots.length > count) {
      const slot = stickySlots.pop();
      slot?.remove();
      stickyRows.pop();

      const underlay = stickyUnderlays.pop();
      underlay?.remove();
    }
  }

  function scrollScopeToHead(srcLi: HTMLLIElement): void {
    const treeRect = treeElement.getBoundingClientRect();
    const srcRect = srcLi.getBoundingClientRect();
    if (!isElementVisibleRect(treeRect) || !isElementVisibleRect(srcRect)) {
      return;
    }

    const stickyHeight = PADDING_TOP + stickySourceGroups.length * rowStepPx;
    const delta = srcRect.top - (treeRect.top + stickyHeight);
    const maxScroll = Math.max(
      0,
      treeElement.scrollHeight - treeElement.clientHeight,
    );
    treeElement.scrollTop = Math.min(
      maxScroll,
      Math.max(0, treeElement.scrollTop + delta),
    );
    scheduleUpdate();
  }

  function appendDiagnosticMarker(containerEl: HTMLElement): void {
    const diagnostic = document.createElement('span');
    diagnostic.className = 'fe-diag-mark';
    diagnostic.setAttribute('aria-hidden', 'true');
    containerEl.appendChild(diagnostic);
    const warning = document.createElement('span');
    warning.className = 'fe-actual-git-mark';
    warning.setAttribute('aria-label', 'Uncommitted changes against HEAD');
    warning.title = 'Uncommitted descendant changes against HEAD';
    containerEl.appendChild(warning);
  }

  function sourceRootActions(
    source: HTMLLIElement,
  ): HTMLElement | null {
    if (!source.classList.contains('fe-tree-root')) return null;
    return source.querySelector<HTMLElement>(
      ':scope > .fe-tree-root-actions',
    );
  }

  function sourceRootSearchInput(
    source: HTMLLIElement,
  ): HTMLInputElement | null {
    return source.querySelector<HTMLInputElement>(
      ':scope > .fe-tree-text .fe-tree-search-input',
    );
  }

  function focusStickySearchInput(rowEl: HTMLLIElement): void {
    setTimeout(() => {
      rowEl
        .querySelector<HTMLInputElement>('.fe-tree-search-input')
        ?.focus();
    }, 0);
  }

  function createStickySearchButton(
    source: HTMLLIElement,
    rowEl: HTMLLIElement,
  ): HTMLButtonElement | null {
    const sourceButton = sourceRootActions(source)?.querySelector<HTMLButtonElement>(
      '.fe-tree-search-btn',
    );
    if (!sourceButton) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = sourceButton.className;
    button.title = sourceButton.title;
    button.setAttribute(
      'aria-label',
      sourceButton.getAttribute('aria-label') || sourceButton.title,
    );
    button.textContent = sourceButton.textContent;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      sourceButton.click();
      scheduleUpdate();
      requestAnimationFrame(() => focusStickySearchInput(rowEl));
    });
    return button;
  }

  function createStickySearchInput(
    sourceInput: HTMLInputElement,
    rowEl: HTMLLIElement,
  ): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'search';
    input.className = sourceInput.className;
    input.placeholder = sourceInput.placeholder;
    input.autocomplete = 'off';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    input.value = sourceInput.value;
    stickySearchSources.set(input, sourceInput);
    input.addEventListener('input', () => {
      sourceInput.value = input.value;
      sourceInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    input.addEventListener('blur', () => {
      // The authoritative search controller is bound to the real tree. Mirror
      // the sticky input's eventual blur so its empty-blur close rule still
      // runs after focus genuinely leaves both search presentations.
      sourceInput.dispatchEvent(new Event('focusout', { bubbles: true }));
    });
    input.addEventListener('keydown', (event) => {
      let selector = '';
      if (event.key === 'Escape') {
        selector = '.fe-tree-search-clear';
      } else if (event.altKey && event.key === 'ArrowDown') {
        selector = '.fe-tree-search-next';
      } else if (event.altKey && event.key === 'ArrowUp') {
        selector = '.fe-tree-search-prev';
      }
      if (!selector) return;
      event.preventDefault();
      sourceRootActions(
        sourceInput.closest<HTMLLIElement>('.fe-tree-root')!,
      )
        ?.querySelector<HTMLButtonElement>(selector)
        ?.click();
      focusStickySearchInput(rowEl);
    });
    return input;
  }

  function createStickySearchControl(
    source: HTMLLIElement,
    selector: string,
    rowEl: HTMLLIElement,
  ): HTMLElement | null {
    const sourceControl = sourceRootActions(source)?.querySelector<HTMLElement>(
      selector,
    );
    if (!sourceControl) return null;
    if (!(sourceControl instanceof HTMLButtonElement)) {
      const control = document.createElement('span');
      control.className = sourceControl.className;
      control.textContent = sourceControl.textContent;
      return control;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = sourceControl.className;
    button.title = sourceControl.title;
    button.setAttribute(
      'aria-label',
      sourceControl.getAttribute('aria-label') || sourceControl.title,
    );
    button.textContent = sourceControl.textContent;
    button.disabled = sourceControl.disabled;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      sourceControl.click();
      if (selector === '.fe-tree-search-clear') {
        focusStickySearchInput(rowEl);
      }
    });
    return button;
  }

  function syncStickyRootSearchChrome(
    source: HTMLLIElement,
    rowEl: HTMLLIElement,
  ): void {
    const sourceInput = sourceRootSearchInput(source);
    const stickyInput = rowEl.querySelector<HTMLInputElement>(
      '.fe-tree-search-input',
    );
    if (sourceInput && stickyInput && stickyInput.value !== sourceInput.value) {
      stickyInput.value = sourceInput.value;
    }
    for (const selector of [
      '.fe-tree-search-count',
      '.fe-tree-search-prev',
      '.fe-tree-search-next',
      '.fe-tree-search-clear',
    ]) {
      const sourceControl = sourceRootActions(source)?.querySelector<HTMLElement>(
        selector,
      );
      const stickyControl = rowEl.querySelector<HTMLElement>(selector);
      if (!sourceControl || !stickyControl) continue;
      stickyControl.textContent = sourceControl.textContent;
      if (
        sourceControl instanceof HTMLButtonElement &&
        stickyControl instanceof HTMLButtonElement
      ) {
        stickyControl.disabled = sourceControl.disabled;
      }
    }
  }

  function createStickyMenuButton(
    menuSource: HTMLLIElement,
  ): HTMLButtonElement {
    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'fe-card-menu-btn';
    menuBtn.textContent = '⋮';
    stickyMenuSources.set(menuBtn, menuSource);
    menuBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const currentMenuSource = stickyMenuSources.get(menuBtn);
      if (typeof openCardMenuForEntry === 'function') {
        if (currentMenuSource) {
          openCardMenuForEntry(buildEntryFromLi(currentMenuSource), menuBtn);
        }
      }
    });
    return menuBtn;
  }

  function preservesCurrentStickySearch(
    rootSource: HTMLLIElement | null,
    rowEl: HTMLLIElement,
  ): boolean {
    const sourceInput = rootSource ? sourceRootSearchInput(rootSource) : null;
    const stickyInput = rowEl.querySelector<HTMLInputElement>(
      '.fe-tree-search-input',
    );
    return Boolean(
      sourceInput &&
        stickyInput &&
        stickySearchSources.get(stickyInput) === sourceInput,
    );
  }

  function renderStickyRowContent(
    group: HTMLLIElement[],
    rowEl: HTMLLIElement,
  ): void {
    const menuSource = group[group.length - 1];
    const rootSource =
      group.find((source) => source.classList.contains('fe-tree-root')) || null;
    if (!menuSource) return;

    rowEl.replaceChildren();

    const icon = document.createElement('span');
    icon.className = 'fe-entry-icon fe-entry-icon-dir codicon codicon-folder';

    const sourceInput = rootSource ? sourceRootSearchInput(rootSource) : null;
    const text = document.createElement('span');
    text.className = 'fe-tree-text';
    if (sourceInput) {
      text.classList.add('fe-tree-search-label');
      text.appendChild(createStickySearchInput(sourceInput, rowEl));
    } else if (group.length === 1) {
      renderExplorerTreeLabel(text, getCanonicalTreeNodeName(menuSource));
    } else {
      text.classList.add('fe-sticky-scope-path');
      group.forEach((source, index) => {
        if (index > 0) {
          const separator = document.createElement('span');
          separator.className = 'fe-sticky-scope-separator';
          separator.textContent = '/';
          text.appendChild(separator);
        }

        const segment = document.createElement('button');
        segment.type = 'button';
        segment.className = 'fe-sticky-scope-segment';
        segment.dataset.rel = source.dataset.rel || '';
        segment.textContent = getCanonicalTreeNodeName(source);
        segment.setAttribute(
          'aria-label',
          `Navigate to ${getCanonicalTreeNodeName(source)}`,
        );
        segment.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          scrollScopeToHead(source);
        });
        text.appendChild(segment);
      });
      appendDiagnosticMarker(text);
    }

    const menuBtn = createStickyMenuButton(menuSource);
    const rootActions = rootSource ? sourceRootActions(rootSource) : null;
    if (!rootActions) {
      rowEl.append(icon, text, menuBtn);
      return;
    }

    const actions = document.createElement('div');
    actions.className = 'fe-tree-root-actions';
    if (sourceInput) {
      for (const selector of [
        '.fe-tree-search-count',
        '.fe-tree-search-prev',
        '.fe-tree-search-next',
        '.fe-tree-search-clear',
      ]) {
        const control = createStickySearchControl(rootSource!, selector, rowEl);
        if (control) actions.appendChild(control);
      }
    } else {
      const searchButton = createStickySearchButton(rootSource!, rowEl);
      if (searchButton) actions.appendChild(searchButton);
    }
    actions.appendChild(menuBtn);
    rowEl.append(icon, text, actions);
  }

  // Read the whole stack before writing any slots. Computed styles are live,
  // so copy the values now to avoid forcing layout again for every ancestor.
  function measureScopes(groups: HTMLLIElement[][]) {
    const bodyRect = container!.getBoundingClientRect();
    return groups.map(([source], depth) => {
      const srcRect = source.getBoundingClientRect();
      const parent = groups[depth - 1]?.[0];
      if (parent) {
        try {
          const cs = window.getComputedStyle(parent);
          return { bodyRect, srcRect, color: cs.backgroundColor, image: cs.backgroundImage };
        } catch {
          // Keep the transparent fallback if the parent style is unavailable.
        }
      }
      return { bodyRect, srcRect, color: '', image: '' };
    });
  }

  function fillRowFromSources(
    group: HTMLLIElement[],
    depth: number,
    measurement: ReturnType<typeof measureScopes>[number],
    rebuild: boolean,
  ): void {
    const srcLi = group[0];
    const menuSource = group[group.length - 1];
    const rootSource =
      group.find((source) => source.classList.contains('fe-tree-root')) || null;
    const rel = menuSource?.dataset.rel || '';
    if (!srcLi || !menuSource) return;
    if (!rel) return;
    const underlayEl = stickyUnderlays[depth];
    const slotEl = stickySlots[depth];
    const rowEl = stickyRows[depth];
    if (!slotEl || !rowEl || !underlayEl) return;

    // Match the source node's horizontal geometry (indent + width) so
    // sticky rows line up with their real DOM counterparts.
    const { bodyRect, srcRect } = measurement;
    if (isElementVisibleRect(bodyRect) && isElementVisibleRect(srcRect)) {
      const left = srcRect.left - bodyRect.left;
      const right = bodyRect.right - srcRect.right;
      const leftPx = Math.max(0, left);
      const rightPx = Math.max(0, right);
      slotEl.style.left = `${leftPx}px`;
      slotEl.style.right = `${rightPx}px`;
      underlayEl.style.left = `${leftPx}px`;
      underlayEl.style.right = `${rightPx}px`;
    } else {
      slotEl.style.left = '0px';
      slotEl.style.right = '0px';
      underlayEl.style.left = '0px';
      underlayEl.style.right = '0px';
    }

    slotEl.style.top = `${PADDING_TOP + depth * rowStepPx}px`;
    slotEl.style.height = `${rowStepPx}px`;
    const slotZ = 1000 - depth;
    slotEl.style.zIndex = `${slotZ}`;

    // Solid underlay behind the row area (per-scope width).
    underlayEl.style.top = '0px';
    underlayEl.style.zIndex = `${slotZ - 1}`;

    // Ensure slots stay transparent; the underlay provides the "container"
    // background behind rounded corners.
    slotEl.style.backgroundColor = '';
    slotEl.style.backgroundImage = '';

    // Underlay background should match the *parent* scope's background so
    // nested sticky cards reveal the same color as the real nested tree.
    underlayEl.style.backgroundColor = measurement.color || '';
    underlayEl.style.backgroundImage = measurement.image || '';

    copyExplorerVisualClasses(menuSource, rowEl);
    rowEl.dataset.actualGitStatus = menuSource.dataset.actualGitStatus || '';
    rowEl.dataset.actualGitFlags = menuSource.dataset.actualGitFlags || '';
    rowEl.dataset.kind = 'dir';
    rowEl.dataset.rel = rel;
    rowEl.dataset.name = getCanonicalTreeNodeName(menuSource);
    rowEl.dataset.open = menuSource.dataset.open || 'true';
    if (menuSource.dataset.treeDepth) {
      rowEl.dataset.treeDepth = menuSource.dataset.treeDepth;
    } else {
      delete rowEl.dataset.treeDepth;
    }
    if (menuSource.dataset.depthParity) {
      rowEl.dataset.depthParity = menuSource.dataset.depthParity;
    } else {
      delete rowEl.dataset.depthParity;
    }
    if (menuSource.dataset.gitStatus) {
      rowEl.dataset.gitStatus = menuSource.dataset.gitStatus;
    } else {
      delete rowEl.dataset.gitStatus;
    }
    if (menuSource.dataset.gitFlags) {
      rowEl.dataset.gitFlags = menuSource.dataset.gitFlags;
    } else {
      delete rowEl.dataset.gitFlags;
    }
    if (menuSource.dataset.hasDraft) {
      rowEl.dataset.hasDraft = menuSource.dataset.hasDraft;
    } else {
      delete rowEl.dataset.hasDraft;
    }

    // Let CSS control padding; indentation comes from the slot geometry above.
    rowEl.style.paddingLeft = '';

    const contentKey = group
      .map(
        (source) =>
          `${source.dataset.rel || ''}\u0000${getCanonicalTreeNodeName(source)}`,
      )
      .join('\u0001') +
      `\u0000rootSearch:${
        group.some(
          (source) =>
            source.classList.contains('fe-tree-root') &&
            Boolean(sourceRootSearchInput(source)),
        )
          ? 'active'
          : 'idle'
      }`;
    const preserveSearch = preservesCurrentStickySearch(rootSource, rowEl);
    if (
      !preserveSearch &&
      (rebuild || rowEl.dataset.stickyContentKey !== contentKey)
    ) {
      rowEl.dataset.stickyContentKey = contentKey;
      renderStickyRowContent(group, rowEl);
    } else if (preserveSearch) {
      rowEl.dataset.stickyContentKey = contentKey;
      const menuButton = rowEl.querySelector<HTMLButtonElement>(
        ':scope > .fe-tree-root-actions > .fe-card-menu-btn',
      );
      if (menuButton) stickyMenuSources.set(menuButton, menuSource);
    }
    if (rootSource) syncStickyRootSearchChrome(rootSource, rowEl);
  }

  function applyPushTransforms(measurements: ReturnType<typeof measureScopes>): void {
    if (!measurements.length) return;
    const containerRect = measurements[0].bodyRect;
    if (!isElementVisibleRect(containerRect)) return;
    const listTop = containerRect.top + PADDING_TOP;

    let cumulativePush = 0;
    let bottomTranslateY = 0;
    let shadowDepth = 0;
    for (let depth = 0; depth < stickySourceGroups.length; depth++) {
      const underlayEl = stickyUnderlays[depth];
      const slotEl = stickySlots[depth];
      const srcLi = stickySourceGroups[depth]?.[0];
      if (!slotEl || !srcLi || !underlayEl) continue;

      let push = 0;
      const scopeRect = measurements[depth].srcRect;
      if (isElementVisibleRect(scopeRect)) {
        // The directory <li> encloses its complete rendered subtree. Its
        // border-box bottom is therefore the exact scope boundary, including
        // every nested card margin, border, and padding. Measuring a later row
        // after climbing ancestors accumulates unrelated gaps and makes deep
        // cross-parent transitions push progressively late.
        const stickyBottom =
          listTop + (depth + 1) * rowStepPx + cumulativePush;
        push = computeStickyScopePush(
          scopeRect.bottom,
          stickyBottom,
          rowStepPx,
        );
      }

      const translateY = cumulativePush + push;
      if (translateY === 0) shadowDepth = depth;
      slotEl.style.transform = `translateY(${translateY}px)`;
      if (depth === stickySourceGroups.length - 1) {
        bottomTranslateY = translateY;
      }

      // Per-scope background underlay: anchored at the top of the sticky region,
      // with its "bottom edge" landing around halfway down this scope row.
      // This hides noisy content behind the indented sides while preserving
      // the stepped/nested geometry.
      const underlayHeight = Math.max(
        0,
        PADDING_TOP + depth * rowStepPx + translateY + rowStepPx * 0.5,
      );
      underlayEl.style.height = `${underlayHeight}px`;
      underlayEl.style.transform = 'none';

      cumulativePush += push;
    }
    stickySlots.forEach((slot, depth) =>
      slot.classList.toggle('fe-sticky-scope-slot-bottom', depth === shadowDepth),
    );

    // Keep the focus probe aligned with the *visual* bottom of the sticky stack,
    // otherwise the chain can oscillate during push-up transitions (flicker).
    lastBottomTranslateY = bottomTranslateY;
  }

  function updateNow(): void {
    if (disposed) return;

    // Hide when drawer is closed / not measurable.
    const treeRect = treeElement.getBoundingClientRect();
    if (!isElementVisibleRect(treeRect)) {
      settled = null;
      container!.style.display = 'none';
      return;
    }

    const scroll = treeElement.scrollTop;
    const prev = settled;
    settled = null;
    if (prev && prev.width === treeRect.width && prev.top === treeRect.top &&
        prev.left === treeRect.left && prev.scroll === scroll &&
        sampleRow?.getBoundingClientRect().height === rowStepPx &&
        computeStickyScopeSlotLimit(treeRect.height, rowStepPx, prev.chainLength) === stickySourceGroups.length) {
      // Height can clamp scrollTop or change a scope's push-up boundary.
      // Check the live rectangles before skipping the hit tests and slot writes.
      const current = measureScopes(stickySourceGroups);
      if (current.every(({ bodyRect, srcRect, color, image }, i) => {
        const old = prev.measurements[i];
        return old.bodyRect.top === bodyRect.top && old.bodyRect.left === bodyRect.left &&
          old.srcRect.left === srcRect.left && old.srcRect.width === srcRect.width &&
          old.srcRect.top === srcRect.top && old.srcRect.bottom === srcRect.bottom &&
          old.color === color && old.image === image;
      })) {
        settled = prev;
        return;
      }
    }

    container!.style.display = 'block';

    const step = computeRowStep();
    if (!step) {
      container!.style.height = '0px';
      ensureSlotCount(0);
      stickySourceGroups = [];
      return;
    }
    rowStepPx = step;

    const rawChain = computeStickyChainWithOffset();
    const rawKey = rawChain.map((li) => li.dataset.rel || '').join('|');

    // Avoid rapid key oscillation when we are exactly on a geometric threshold
    // (common during push-up/pull-down transitions).
    let chain = rawChain;
    let key = rawKey;
    let needsStabilityResample = false;
    if (rawKey && lastKey && rawKey !== lastKey && stickySourceGroups.length) {
      if (rawKey === pendingKey) {
        pendingKeyFrames += 1;
      } else {
        pendingKey = rawKey;
        pendingKeyFrames = 1;
      }

      if (pendingKeyFrames < KEY_STABILITY_FRAMES) {
        chain = stickySourceGroups.flat();
        key = lastKey;
        needsStabilityResample = true;
        stabilityResampleBudget = Math.max(
          stabilityResampleBudget,
          KEY_STABILITY_FRAMES - pendingKeyFrames,
        );
      } else {
        pendingKey = '';
        pendingKeyFrames = 0;
        stabilityResampleBudget = 0;
      }
    } else {
      pendingKey = '';
      pendingKeyFrames = 0;
      stabilityResampleBudget = 0;
    }

    if (!key || chain.length === 0) {
      lastKey = '';
      container!.style.height = '0px';
      ensureSlotCount(0);
      stickySourceGroups = [];
      lastBottomTranslateY = 0;
      return;
    }

    const slotLimit = computeStickyScopeSlotLimit(
      treeRect.height,
      rowStepPx,
      chain.length,
    );
    const groups = constrainStickyScopeChain(chain, slotLimit);
    if (!groups.length) {
      container!.style.height = '0px';
      ensureSlotCount(0);
      stickySourceGroups = [];
      lastBottomTranslateY = 0;
      return;
    }

    // Set fixed geometry first; render can rely on rowStepPx.
    const contentHeight = groups.length * rowStepPx;
    container!.style.height = `${PADDING_TOP + contentHeight + BOTTOM_SHADOW_PAD_PX}px`;

    const sameIdentityChain =
      key === lastKey &&
      groups.length === stickySourceGroups.length &&
      groups.every(
        (group, groupIndex) =>
          group.length === stickySourceGroups[groupIndex]?.length &&
          group.every(
            (source, sourceIndex) =>
              source === stickySourceGroups[groupIndex]?.[sourceIndex],
          ),
      );

    if (!sameIdentityChain) {
      lastKey = key;
      stickySourceGroups = groups.map((group) => group.slice());
    }
    const measurements = measureScopes(groups);
    if (!sameIdentityChain) ensureSlotCount(groups.length);
    groups.forEach((group, depth) => {
      fillRowFromSources(group, depth, measurements[depth], !sameIdentityChain);
    });

    applyPushTransforms(measurements);
    if (!needsStabilityResample) {
      settled = { width: treeRect.width, top: treeRect.top, left: treeRect.left,
        scroll, chainLength: chain.length, measurements };
    }

    // If we held the old chain for stability, ensure we sample again on the next
    // animation frame so the overlay can converge without requiring user scroll.
    if (needsStabilityResample && stabilityResampleBudget > 0) {
      stabilityResampleBudget -= 1;
      scheduleUpdate();
    }
  }

  const observer = new MutationObserver(scheduleUpdate);
  observer.observe(treeElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'class',
      'data-open',
      'data-kind',
      'data-rel',
      'data-name',
      'data-tree-depth',
      'data-depth-parity',
      'data-git-status',
      'data-git-flags',
      'data-has-draft',
    ],
  });
  const resizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(scheduleResize)
      : null;
  resizeObserver?.observe(treeElement);

  // A translated mobile drawer keeps its size while offscreen. Tree renders
  // there can sample the root-only fallback, with no subsequent resize/scroll
  // to repair it. Resample on reveal and once the slide has actually settled.
  const visibilityObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) scheduleUpdate();
        })
      : null;
  visibilityObserver?.observe(treeElement);
  const drawer = drawerBodyEl.closest('.fe-drawer');
  function onDrawerTransitionEnd(event: Event): void {
    if (event.target !== drawer) return;
    if ((event as TransitionEvent).propertyName !== 'transform') return;
    scheduleUpdate();
  }
  drawer?.addEventListener('transitionend', onDrawerTransitionEnd);

  lastScrollTop = treeElement.scrollTop || 0;
  function onScroll(): void {
    const nextTop = treeElement.scrollTop || 0;
    if (nextTop < lastScrollTop) {
      scrollDirection = 'up';
    } else if (nextTop > lastScrollTop) {
      scrollDirection = 'down';
    }
    lastScrollTop = nextTop;
    scheduleUpdate();
  }

  treeElement.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', scheduleResize);
  scheduleUpdate();

  return {
    update: scheduleUpdate,
    destroy(): void {
      disposed = true;
      observer.disconnect();
      resizeObserver?.disconnect();
      visibilityObserver?.disconnect();
      drawer?.removeEventListener('transitionend', onDrawerTransitionEnd);
      treeElement.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', scheduleResize);
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      container.remove();
    },
  };
}
