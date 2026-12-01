import { bindDraftInsertionStyle } from './draft_insertion_style.ts';
import { EditorBootOwner, EditorBootAdmissionError } from './editor_boot_owner.ts';
import { resolveWorkingEditorMount } from './editor_mount.ts';
import type { MobileEditorRole } from '../src/mobile-input/editor-special-key-bridge.ts';
import type { SocketClientIdentity } from '../src/rpc/socketio-topology.ts';
import { getCodeTe2SocketIdentity, normalizeCodeTe2SocketIdentity } from '../src/rpc/socketio-topology.ts';

const workingEditorBoot = new EditorBootOwner();
const INLINE_EDITOR_API_BASE = '/api/app/code_te2';
const INLINE_EDITOR_HOST_STYLE_ID = 'fe-inline-monaco-host-style';
const INLINE_EDITOR_STYLE_ASSETS = [
  {
    id: 'fe-inline-monaco-touch-selection-css',
    href: '/api/app/code_te2/static/vendor/monaco-touch-selection/monaco-touch-selection.css',
  },
  {
    id: 'fe-inline-monaco-bootstrap-css',
    href: '/api/app/code_te2/ui/monaco_vscode/lang/bootstrap/monaco.bootstrap.bundle.css?raw=1',
  },
  {
    id: 'fe-inline-monaco-breadcrumbs-css',
    href: '/apps/code_te2/monaco_editor/vscode_build_src/out/breadcrumbsWidget.css',
  },
  {
    id: 'fe-chat-editor-controller-css',
    href: '/apps/code_te2/monaco_editor/vscode_chat_editing_vendor/upstream/media/chatEditorController.css',
  },
  {
    id: 'fe-chat-editing-editor-overlay-css',
    href: '/apps/code_te2/monaco_editor/vscode_chat_editing_vendor/upstream/media/chatEditingEditorOverlay.css',
  },
] as const;
const INLINE_EDITOR_SCRIPT_ASSETS = [
  {
    id: 'fe-inline-monaco-touch-selection-js',
    src: '/api/app/code_te2/static/vendor/monaco-touch-selection/monaco-touch-selection.patched.umd.js',
  },
] as const;
const INLINE_EDITOR_MARKUP = `
  <div class="fh-root">
    <div class="te2-editor-breadcrumbs" data-te2-editor-part="breadcrumbs"></div>
    <div class="te2-editor-monaco" data-te2-editor-part="editor"></div>
  </div>
`;
const INLINE_EDITOR_HOST_STYLE = `
[data-te2-working-editor-host] .monaco-editor .te2-symbol-target-highlight {
  background-color: transparent;
  border: 1px solid var(--vscode-editor-symbolHighlightBorder, var(--vscode-editorCursor-foreground));
  box-sizing: border-box;
  pointer-events: none;
}
[data-te2-working-editor-host] .monaco-editor .te2-navigation-result-highlight {
  background-color: color-mix(
    in srgb,
    var(--vscode-editor-findMatchHighlightBackground, #58a6ff) 42%,
    transparent
  );
  border-bottom: 1px solid color-mix(
    in srgb,
    var(--vscode-editor-findMatchHighlightBorder, #58a6ff) 62%,
    transparent
  );
  box-sizing: border-box;
  pointer-events: none;
}
[data-te2-working-editor-host] .monaco-editor .find-widget {
  z-index: 300;
}
[data-te2-working-editor-host] .monaco-editor .monaco-resizable-hover,
[data-te2-working-editor-host] .monaco-editor .overflowingOverlayWidgets > .monaco-hover {
  z-index: 300 !important;
}
[data-te2-working-editor-host][data-te2-native-renderer='cefrium'] .monaco-editor .find-widget textarea.input,
[data-te2-working-editor-host][data-te2-native-renderer='cefrium'] .monaco-editor textarea.inputarea.android-ime-input {
  font-size: 16px !important;
}
/* Monaco positions overflow widgets in viewport coordinates. Keep the host
   out of the clipped pane and let only actual widgets accept pointer input. */
.monaco-editor.te2-secondary-widget-layer {
  position: fixed;
  inset: 0 auto auto 0;
  width: 0;
  height: 0;
  overflow: visible;
  z-index: 365;
  pointer-events: none;
}
.te2-secondary-widget-layer[hidden] { display: none; }
.te2-secondary-widget-layer > :is(.overflowingContentWidgets,.overflowingOverlayWidgets) > * {
  pointer-events: auto;
}
.fe-editor-container > .te2-mobile-editor-overlay,
.te2-secondary-editor-body > .te2-mobile-editor-overlay {
  position: absolute;
  display: flex;
  align-items: flex-end;
  gap: 8px;
  left: 14px;
  right: 14px;
  bottom: var(--editor-overlay-bottom, 14px);
  min-width: 0;
  pointer-events: none;
  z-index: 35;
}
.te2-mobile-editor-overlay-left,
.te2-mobile-editor-overlay-right {
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}
.te2-mobile-editor-overlay-left {
  flex: 0 1 auto;
  min-width: 0;
  padding-block: 2px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}
.te2-mobile-editor-overlay-left::-webkit-scrollbar {
  display: none;
}
.te2-mobile-editor-overlay-right {
  flex: 0 0 auto;
  margin-left: auto;
}
:root.vs {
  --te2-overlay-border: #b9b9b9;
  --te2-overlay-label: #595959;
}
:is(:root.hc-black,:root.hc-light) {
  --te2-overlay-border: var(--te2-code-foreground);
  --te2-overlay-label: var(--te2-code-foreground);
  --te2-overlay-fill: var(--te2-code-background);
}
.te2-mobile-editor-overlay .te2-mobile-special-key.te2-mobile-special-key-overlay-trigger,
.fe-editor-container > .te2-mobile-second-window-trigger {
  pointer-events: auto;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--te2-overlay-border, #565656);
  border-radius: 12px;
  background: var(--te2-overlay-fill, transparent);
  color: var(--te2-overlay-label, #b0b0b0);
  font: 600 0.72rem/1 'JetBrains Mono Nerd', 'JetBrains Mono', monospace;
  touch-action: manipulation;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  z-index: 35;
}
@supports ((backdrop-filter: blur(4px)) or (-webkit-backdrop-filter: blur(4px))) {
  :root:not(.hc-black):not(.hc-light) :is(.te2-mobile-editor-overlay, .fe-editor-container, [data-te2-working-editor-host]) .te2-mobile-special-key-overlay-trigger {
    -webkit-backdrop-filter: blur(4px);
    backdrop-filter: blur(4px);
  }
}
:is(.hc-black,.hc-light) .te2-mobile-special-key-overlay-trigger { outline: 1px solid currentColor; }
@media (forced-colors: active) {
  .te2-mobile-special-key-overlay-trigger { outline: 1px solid ButtonText; }
}
.te2-mobile-editor-overlay button svg {
  width: 19px; height: 19px; vertical-align: middle; pointer-events: none;
  fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linejoin: round; stroke-linecap: round;
}
.te2-mobile-special-key-panel button svg { display: inline-block; vertical-align: middle; }
.te2-secondary-editor[data-mode='detached'] .te2-secondary-editor-body > .te2-mobile-special-key-panel:not([hidden]) {
  display: flex;
  flex-direction: column;
  position: absolute;
  inset: auto 0 0;
  z-index: 55;
  background: var(--card, #111827);
}
.te2-secondary-editor[data-mode='detached'] .te2-secondary-editor-body:has(> .te2-mobile-special-key-panel:not([hidden])) > .te2-secondary-working-mount {
  bottom: 88px;
}
.te2-secondary-editor[data-mode='detached'] .te2-secondary-editor-body:has(> .te2-mobile-special-key-panel:not([hidden])) > .te2-mobile-editor-overlay {
  bottom: 102px;
}
.te2-secondary-editor[data-mode='detached'] .te2-mobile-special-key-row {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}
.te2-secondary-editor[data-mode='detached'] .te2-mobile-special-key-row > button {
  min-width: 0;
  height: 44px;
  color: var(--foreground, #e5e7eb);
  background: var(--secondary, #252a34);
  border: 0;
  touch-action: manipulation;
}
.te2-secondary-editor[data-mode='detached'] .te2-mobile-special-key-row > button:is(.toggle, .locked) {
  background: var(--accent, #2563eb);
  color: var(--primary-foreground, #fff);
}
@media (forced-colors: none) {
  :is(.vs,.vs-dark) .minimap-slider:not(:hover):not(.active) > .minimap-slider-horizontal,
  :is(.vs,.vs-dark) .editor-scrollable > .scrollbar > .slider:not(:hover):not(.active),
  :is(.vs,.vs-dark) .diffOverview .diffViewport:not(:hover):not(.active) { opacity: .82; }
}
:root:not([data-te2-ime-guarded]) .te2-android-keyboard-recovery { display:none !important; }
@media (prefers-reduced-motion: no-preference) {
  @supports (transition-behavior: allow-discrete) {
    .te2-mobile-editor-overlay {
      transition: opacity 150ms ease, display 150ms allow-discrete;
    }
    .te2-mobile-editor-overlay[hidden] { opacity: 0; }
    @starting-style { .te2-mobile-editor-overlay:not([hidden]) { opacity: 0; } }
  }
}
.fe-editor-container > .te2-mobile-second-window-trigger {
  position: absolute;
  left: 14px;
  bottom: var(--editor-overlay-bottom, 14px);
}
.te2-mobile-editor-overlay .te2-mobile-special-key[hidden],
.te2-mobile-editor-overlay[hidden],
.fe-editor-container > .te2-mobile-second-window-trigger[hidden],
.fe-root:not(.layout-mobile) .te2-mobile-editor-overlay,
.fe-root:not(.layout-mobile) .fe-editor-container > .te2-mobile-second-window-trigger {
  display: none;
}
.fe-root.layout-mobile > .te2-mobile-special-key-panel {
  display: flex;
  flex-direction: column;
  grid-column: 1;
  grid-row: 6;
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  background: var(--card, #111827);
  z-index: 55;
}
.fe-root.layout-mobile > .te2-mobile-special-key-panel .te2-mobile-special-key-row {
  display: grid;
  width: 100%;
}
.fe-root.layout-mobile > .te2-mobile-special-key-panel .te2-mobile-special-key-primary-row {
  grid-template-columns: repeat(7, minmax(0, 1fr));
}
.fe-root.layout-mobile > .te2-mobile-special-key-panel .te2-mobile-special-key-navigation-row {
  grid-template-columns: repeat(7, minmax(0, 1fr));
}
.fe-root > .te2-mobile-special-key-panel[hidden],
.fe-root:not(.layout-mobile) > .te2-mobile-special-key-panel {
  display: none;
}
.fe-root.layout-mobile > .te2-mobile-special-key-panel .te2-mobile-special-key {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 8px 2px;
  border: 0;
  border-radius: 0;
  background: var(--secondary, #252a34);
  color: var(--foreground, #e5e7eb);
  font: 500 0.85rem/1 'JetBrains Mono Nerd', 'JetBrains Mono', monospace;
  touch-action: manipulation;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}
.fe-root.layout-mobile > .te2-mobile-special-key-panel .te2-mobile-special-key-navigation-row .te2-mobile-special-key {
  padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 8px);
}
.te2-mobile-editor-overlay .te2-mobile-special-key.toggle,
.fe-root.layout-mobile > .te2-mobile-special-key-panel .te2-mobile-special-key.toggle {
  background: var(--accent, #2563eb);
  color: var(--primary-foreground, #fff);
}
.te2-mobile-editor-overlay .te2-mobile-special-key.locked,
.fe-root.layout-mobile > .te2-mobile-special-key-panel .te2-mobile-special-key.locked {
  background: #6d28d9;
  box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.46);
}
.te2-mobile-editor-overlay .te2-mobile-special-key:focus,
.fe-root.layout-mobile > .te2-mobile-special-key-panel .te2-mobile-special-key:focus {
  outline: none;
}
[data-te2-working-editor-host]:is([data-draft-insertion-style="line"],[data-draft-insertion-style="both"]) .te2-draft-add-marker::before {
  content: '';
  display: block;
  width: 3px;
  height: 100%;
  pointer-events: none;
  background: repeating-linear-gradient(135deg, #c49b3880 0 2px, transparent 2px 3px);
}
[data-te2-working-editor-host]:is([data-draft-insertion-style="highlight"],[data-draft-insertion-style="both"]) .monaco-editor .te2-draft-add-line,
[data-te2-working-editor-host]:is([data-draft-insertion-style="highlight"],[data-draft-insertion-style="both"]) .monaco-editor .te2-draft-add-line .view-line {
  background: rgba(56, 138, 253, 0.09) !important;
}
[data-te2-working-editor-host] .monaco-editor .te2-draft-del-line { background: rgba(210, 153, 34, 0.09) !important; }
[data-te2-working-editor-host] .monaco-editor .te2-draft-delete-glyph {
  margin-left: 5px;
  opacity: 0.65;
  pointer-events: none;
  z-index: 5;
}
[data-te2-working-editor-host] .monaco-editor .te2-draft-delete-glyph::after {
  content: '';
  position: absolute;
  bottom: -4px;
  width: 0;
  height: 0;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  border-left: 4px solid var(--vscode-editorGutter-deletedBackground, #f14c4c);
  pointer-events: none;
}
[data-te2-working-editor-host] .monaco-editor .te2-draft-delete-glyph-top::after {
  top: -4px;
  bottom: auto;
}
[data-te2-working-editor-host] .monaco-editor .te2-draft-del-zone {
  background: rgba(210, 153, 34, 0.06);
  color: #e6b450;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
  white-space: pre;
}
[data-te2-working-editor-host] .monaco-editor .te2-draft-stock-del-zone,
[data-te2-working-editor-host] .monaco-editor .te2-draft-stock-del-zone .view-line {
  background: rgba(210, 153, 34, 0.08) !important;
}
[data-te2-working-editor-host] .monaco-editor .te2-draft-stock-del-zone .inline-deleted-text {
  background: rgba(210, 153, 34, 0.15) !important;
}
[data-te2-working-editor-host] .monaco-editor .te2-draft-stock-del-margin {
  background: rgba(210, 153, 34, 0.08) !important;
}
[data-te2-working-editor-host] .monaco-editor .margin-view-overlays .codicon-folding-expanded,
[data-te2-working-editor-host] .monaco-editor .margin-view-overlays .codicon-folding-collapsed,
[data-te2-working-editor-host] .monaco-editor .margin-view-overlays .codicon-folding-manual-expanded,
[data-te2-working-editor-host] .monaco-editor .margin-view-overlays .codicon-folding-manual-collapsed,
[data-te2-working-editor-host] .monaco-editor .arrow-revert-change {
  opacity: 1 !important;
  visibility: visible !important;
}
`;

interface InlineEditorBootOptions {
  rendererIdentity?: SocketClientIdentity;
  editorRole?: MobileEditorRole;
  ensureSocketIoLoaded?: (() => Promise<unknown>) | null;
  bootSnapshot?: unknown;
  buildSidebarMentionPayload?: (
    payload: Record<string, unknown>,
  ) => Record<string, unknown>;
}

declare global {
  interface Window {
    __te2InlineMonacoApiBase?: string;
    __te2InlineMonacoBoot?: Promise<void>;
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function markNativeRenderer(editorFrame: HTMLElement): void {
  const params = new URLSearchParams(window.location.search);
  const renderer = (params.get('te2_renderer') || '').trim().toLowerCase();
  if (renderer === 'cefrium') {
    editorFrame.dataset.te2NativeRenderer = renderer;
    return;
  }
  delete editorFrame.dataset.te2NativeRenderer;
}

function ensureInlineStylesheetAsset(id: string, href: string): void {
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

function ensureInlineStyleAsset(id: string, cssText: string): void {
  const existing = document.getElementById(id);
  if (existing instanceof HTMLStyleElement) {
    if (existing.textContent !== cssText) existing.textContent = cssText;
    return;
  }
  const style = document.createElement('style');
  style.id = id;
  style.textContent = cssText;
  document.head.appendChild(style);
}

function ensureInlineScriptAsset(id: string, src: string): Promise<HTMLScriptElement> {
  const existing = document.getElementById(id);
  if (existing instanceof HTMLScriptElement && existing.dataset.loaded === 'true') {
    return Promise.resolve(existing);
  }
  if (existing instanceof HTMLScriptElement && existing.dataset.loading === 'true') {
    return new Promise((resolve, reject) => {
      existing.addEventListener('load', () => resolve(existing), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
    });
  }

  return new Promise((resolve, reject) => {
    const script = existing instanceof HTMLScriptElement ? existing : document.createElement('script');
    script.id = id;
    script.async = true;
    script.dataset.loading = 'true';
    script.src = src;
    script.onload = () => {
      script.dataset.loading = 'false';
      script.dataset.loaded = 'true';
      resolve(script);
    };
    script.onerror = () => {
      script.dataset.loading = 'false';
      reject(new Error(`Failed to load ${src}`));
    };
    if (!(existing instanceof HTMLScriptElement)) document.head.appendChild(script);
  });
}

export async function ensureHistoricalTouchAssets(editorFrame: HTMLElement): Promise<void> {
  // Share presentation CSS (including Cefrium's Find input floor), not working
  // editor markup, providers, or boot state.
  markNativeRenderer(editorFrame);
  ensureInlineStyleAsset(INLINE_EDITOR_HOST_STYLE_ID, INLINE_EDITOR_HOST_STYLE);
  const style = INLINE_EDITOR_STYLE_ASSETS[0];
  ensureInlineStylesheetAsset(style.id, style.href);
  const script = INLINE_EDITOR_SCRIPT_ASSETS[0];
  await ensureInlineScriptAsset(script.id, script.src);
}

async function ensureInlineEditorAssetsLoaded(
  ensureSocketIoLoaded?: (() => Promise<unknown>) | null,
): Promise<void> {
  ensureInlineStyleAsset(INLINE_EDITOR_HOST_STYLE_ID, INLINE_EDITOR_HOST_STYLE);
  INLINE_EDITOR_STYLE_ASSETS.forEach((asset) => ensureInlineStylesheetAsset(asset.id, asset.href));
  if (typeof ensureSocketIoLoaded === 'function') {
    await ensureSocketIoLoaded();
  }
  for (const asset of INLINE_EDITOR_SCRIPT_ASSETS) {
    await ensureInlineScriptAsset(asset.id, asset.src);
  }
}

function renderInlineEditorError(editorFrame: HTMLElement, error: unknown): void {
  const pre = document.createElement('pre');
  pre.style.margin = '0';
  pre.style.padding = '16px';
  pre.style.color = '#fca5a5';
  pre.style.whiteSpace = 'pre-wrap';
  pre.textContent = `Inline Monaco boot failed: ${getErrorMessage(error)}`;
  editorFrame.replaceChildren(pre);
}

export async function mountInlineEditorHost(
  editorFrame: HTMLElement,
  options: InlineEditorBootOptions = {},
): Promise<void> {
  if (!(editorFrame instanceof HTMLElement)) {
    throw new Error('Inline Monaco host requires an HTMLElement mount point.');
  }
  const identity = normalizeCodeTe2SocketIdentity(options.rendererIdentity ?? getCodeTe2SocketIdentity());
  if (options.editorRole && options.editorRole !== identity.clientRole) {
    throw new Error('Working editor role does not match its renderer identity');
  }
  await workingEditorBoot.mount(editorFrame, async signal => {
    window.__te2InlineMonacoApiBase = INLINE_EDITOR_API_BASE;
    markNativeRenderer(editorFrame);
    editorFrame.setAttribute('data-te2-working-editor-host', '');
    bindDraftInsertionStyle(editorFrame, signal);
    editorFrame.innerHTML = INLINE_EDITOR_MARKUP;
    await ensureInlineEditorAssetsLoaded(options.ensureSocketIoLoaded);
    signal.throwIfAborted();
    const { startWorkingEditorRuntime } = await import('./m_editor_app.ts');
    signal.throwIfAborted();
    const runtime = startWorkingEditorRuntime({
      rendererIdentity: identity,
      signal,
      editorRole: identity.clientRole,
      mount: resolveWorkingEditorMount(editorFrame),
      bootSnapshot: options.bootSnapshot,
      buildSidebarMentionPayload: options.buildSidebarMentionPayload,
    });
    try { await runtime.ready; }
    catch (error) { runtime.dispose(); throw error; }
  }, identity.clientInstanceId);
}

/** Presentation teardown only; backend membership and shared assets survive. */
export function disposeInlineEditorHost(editorFrame: HTMLElement): void {
  if (!workingEditorBoot.dispose(editorFrame)) return;
  editorFrame.replaceChildren();
  editorFrame.removeAttribute('data-te2-working-editor-host');
}

export function bootInlineEditorHost(
  editorFrame: HTMLElement,
  options: InlineEditorBootOptions = {},
): Promise<void> {
  const bootPromise = mountInlineEditorHost(editorFrame, options).catch((error: unknown) => {
    if (error instanceof EditorBootAdmissionError || workingEditorBoot.isDisposed(editorFrame)) throw error;
    console.error('[inline_monaco] boot failed', error);
    renderInlineEditorError(editorFrame, error);
    throw error;
  });
  // Legacy diagnostics alias: a secondary must not replace the primary's boot.
  if (!window.__te2InlineMonacoBoot || (options.rendererIdentity?.clientRole ?? options.editorRole ?? 'primary') === 'primary') {
    window.__te2InlineMonacoBoot = bootPromise;
  }
  return bootPromise;
}
