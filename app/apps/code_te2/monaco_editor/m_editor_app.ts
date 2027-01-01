import { observeFontLigatures } from './font_ligatures.ts';
import { isUnknownArray, recordValue } from '../src/rpc/value-types.ts';
import { copilotInlineItems } from './copilot-inline-items.ts';
import { isMobileUserAgent } from '../src/mobile-input/mobile-user-agent.ts';
import { showCopilotAuthModal } from './copilot-auth-modal.ts';
import { localWordWrap } from '../src/local-word-wrap.ts';
import { suggestionIndicator, suggestionPreferences } from '../src/suggestion-mode.ts';
import type { WorkingEditorMount } from './editor_mount.ts';
import { buildUiUrl, fetchJsonWithBase } from "./editor_common_utils.ts";
import {
  normalizeLanguageId,
  languageIdFromPath,
  monacoFileUri,
} from "./editor_language_utils.ts";
import { parseJsonc } from "./editor_parse_utils.ts";
import { refreshSnippetSyntax, acquireSnippetSyntaxProvider } from './editor_textmate_snippets.ts';
import { createFileModel as createMonacoFileModel, releaseFileModel, releaseFileModelOwner } from "./editor_model_utils.ts";
import {
  runIssuesCommand,
  runFindCommand,
  runEditCommand,
} from "./editor_command_utils.ts";
import { deriveApiBase } from "./editor_api_base_utils.ts";
import { gzipRpcWireCodec, RPC_CODEC_MSGPACK_GZIP_V1 } from "../src/rpc/gzip-codec.ts";
import { absPathFromVscodeUri } from "./editor_vscode_uri_utils.ts";
import {
  monacoRangeFromProtoRange,
  projectMonacoHoverContents,
  isLanguageContextCurrent,
} from "./editor_bridge_utils.ts";
import {
  te2DumpTextmateScopesForLine,
  te2GetActiveEditorAndModel,
  te2AdvanceRuleStackToLine,
} from "./editor_textmate_debug_utils.ts";
import { applyJumpToLine as applyJumpToLineAt } from "./editor_jump_utils.ts";
import { resolveMonacoThemeId } from "./editor_theme_resolver_utils.ts";
import { buildMonacoOptionsFromPrefsState } from "./editor_monaco_options_utils.ts";
import { ensureTe2DiffThemeApplied } from "./editor_diff_theme_utils.ts";
import { vscodeThemeToMonacoTheme } from "./editor_theme_convert_utils.ts";
import { createDocumentThemeGate } from "./editor_theme_registry_state_utils.ts";
import { createContributionRefresher } from "./editor_contribution_refresh.ts";
import { applyMonacoThemeRuntime } from "./editor_theme_apply_runtime_utils.ts";
import { clearDraftDiffZonesState } from "./editor_draft_zone_clear_utils.ts";
import { clearDraftDiffDecorationsState } from "./editor_draft_decorations_clear_utils.ts";
import { resetVscodeLanguageMatchers } from "./editor_vscode_language_matchers_reset_utils.ts";
import { registerVscodeLanguageId } from "./editor_vscode_language_register_utils.ts";
import { mapVscodeLanguageExtensions } from "./editor_vscode_language_extensions_utils.ts";
import { mapVscodeLanguageFilenames } from "./editor_vscode_language_filenames_utils.ts";
import { applyVscodeLanguageConfiguration } from "./editor_vscode_language_config_utils.ts";
import { installVscodeLanguagesLoop } from "./editor_vscode_languages_install_loop_utils.ts";
import { finalizeVscodeLanguagesInstall } from "./editor_vscode_languages_finalize_utils.ts";
import { resolveAutoSaveFromPrefs } from "./editor_open_autosave_pref_utils.js";
import { resolveOpenLanguage } from "./editor_open_lang_resolve_utils.js";
import { initOpenModel } from "./editor_open_model_init_utils.js";
import {
  shouldRecreateOpenModel,
  applyOpenModelTextSafely,
} from "./editor_open_model_update_utils.js";
import { emitOpenCacheState } from "./editor_open_emit_cache_state_utils.js";
import { queueBackendWorkbenchOpen } from "./editor_open_workbench_open_utils.js";
// editor_socket_readiness_step_handler_utils.js removed — readiness is now push-based via editor RPC adapter_state
import { handleJumpToLineEvent } from "./editor_socket_jump_handler_utils.ts";
import { coercePositiveInt } from "./editor_open_contract.ts";
import {
  createEditorOpenTransactionStore,
  getOpenTransactionForPath,
  beginOpenTransaction,
  resolveOpenJumpPayload,
  settleOpenTransaction,
  queueOpenTransaction,
} from "./editor_open_transaction_state.ts";
import {
  applyResolvedOpenJump,
  awaitOpenCompletion,
} from "./editor_open_transaction_runner.ts";
import { runEditorOpenTransaction } from "./editor_open_transaction_runner_main.ts";
import { handleGitBaselinesSocketEvent } from "./editor_git_baselines_socket_handler_utils.ts";
import { canInstallScrollPublisher } from "./editor_scroll_publisher_guard_utils.ts";
import { buildScrollStatePayload } from "./editor_scroll_publisher_payload_utils.ts";
import { shouldSendScrollImmediately } from "./editor_scroll_publisher_throttle_utils.ts";
import { scheduleScrollSend } from "./editor_scroll_publisher_schedule_utils.ts";
import {
  installScrollPublisherRuntime,
  type EditorScrollPublisherRuntime,
} from "./editor_scroll_publisher_runtime.ts";
import { shouldApplyMirrorPath } from "./editor_apply_mirror_path_utils.ts";
import { applyMirrorContent } from "./editor_apply_mirror_content_utils.ts";
import { collectBootLanguageIds } from "./editor_boot_language_ids_utils.ts";
import { warnIfPlaintextOnlyLanguages } from "./editor_boot_plaintext_warn_utils.ts";
import { applyActiveModelLanguage } from "./editor_boot_apply_active_model_language_utils.ts";
import { applyBootSnapshotToEditor } from "./editor_boot_snapshot_runtime.ts";
import {
  applyDraftDiffDecorations as applyDraftDiffDecorationsRuntime,
  applyDraftZones as applyDraftZonesRuntime,
  ensureDraftDecoCollection as ensureDraftDecoCollectionRuntime,
  installDraftZoneOrderingHook as installDraftZoneOrderingHookRuntime,
  reapplyDraftZones as reapplyDraftZonesRuntime,
} from "./editor_draft_diff_runtime.ts";
import { acquireEditorTextmateRuntime } from "./editor_textmate_runtime.ts";
import { createEditorTextmateThemeOwnerRuntime } from "./editor_textmate_theme_owner_runtime.ts";
import {
  disposeDiffEditorOnly as disposeDiffEditorRuntime,
  disposeGitBaselines as disposeGitBaselinesRuntime,
  disposePlainEditorOnly as disposePlainEditorRuntime,
  ensureDiffEditorWithPrefs as ensureDiffEditorWithPrefsRuntime,
  ensureEditorWithPrefs as ensureEditorWithPrefsRuntime,
  themeFromPrefs,
  ensurePlainEditorWithPrefs as ensurePlainEditorWithPrefsRuntime,
} from "./editor_editor_lifecycle.ts";
import { applyGitBaselines as applyGitBaselinesRuntime } from "./editor_git_baseline_runtime.ts";
import { createEditorLanguageBridgeProviders, type CopilotRequestOptions, type MonacoModelLike, type MonacoCancellationTokenLike } from "./editor_language_bridge_providers.ts";
import { registerEditorSaveMirrorSocketHandlers } from "./editor_save_mirror_socket_handlers.ts";
import { getBooleanPref } from "./editor_pref_read_utils.ts";
import { registerEditorRuntimeSocketHandlers } from "./editor_socket_runtime_handlers.ts";
import { createEditorBreadcrumbRuntime } from "./editor_breadcrumb_runtime.ts";
import { createEditorRpcHostActionRuntime } from "./editor_rpc_host_action_runtime.ts";
import { bootMonacoRuntime } from "./editor_monaco_boot_runtime.ts";
import { registerEditorSocketConnectionHandlers } from "./editor_socket_connection_runtime.ts";
import { createEditorWorkbenchLanguageCatalogRuntime } from "./editor_workbench_language_catalog_runtime.ts";
import { createEditorWorkbenchRuntime } from "./editor_workbench_runtime.ts";
import { createEditorRendererContext } from './editor_renderer_context.ts';
import type { SocketClientIdentity } from '../src/rpc/socketio-topology.ts';
import { createEditorRpcTransport, publishEditorControlResponse } from "./editor_rpc_transport.ts";
import {
  EDITOR_RPC_METHODS,
  EDITOR_RPC_NOTIFICATIONS,
} from "./editor_rpc_contract.ts";
import { createEditorWbaRpcTransport } from "./editor_wba_rpc_transport.ts";
import {
  bindExtensionActivityTransport,
  notifyExtensionActivityBridgeReady,
} from "../main_page/frontend/connections/extension-activity-bridge.ts";
import { RPC_CODEC_MSGPACK_V1 } from "../src/rpc/codec.ts";
import {
  APP_WORKER_SOCKET_IO_TRANSPORTS,
  RENDERER_SOCKET_IO_OPTIONS,
  SOCKET_IO_NAMESPACES,
  SOCKET_IO_PATHS,
} from "../src/rpc/socketio-topology.ts";
import { registerEditorWbaRuntimeHandlers } from "./editor_wba_runtime_handlers.ts";
import { createEditorExtensionNavigationRuntime } from "./editor_extension_navigation_runtime.ts";
import { createEditorDebugRuntime } from "./editor_debug_runtime.ts";
import { createEditorUiEditorRuntime } from "./editor_ui_editor_runtime.ts";
import { createEditorMentionSender } from "./editor_mention_request_runtime.ts";
import { installEditorKeyboardRuntime } from './editor_keyboard_runtime.ts';
import { createEditorRuntimeLifetime } from './editor_runtime_lifetime.ts';
import { createEditorSocketListenerOwner, createEditorSocketConnectionOwner } from './editor_socket_listener_owner.ts';
import type { MobileEditorRole } from '../src/mobile-input/editor-special-key-bridge.ts';
import { createEditorExtensionMenuRuntime } from "./editor_extension_menu_runtime.ts";
import { createEditorExtensionStateRuntime, buildExtensionEditorSelection } from "./editor_extension_state_runtime.ts";
import { createEditorHoverCommandRuntime } from './editor_hover_command_runtime.ts';
import { createEditorQuickFixRuntime } from './editor_quick_fix_runtime.ts';
import {
  createEditorCodeInspectorRuntime,
  type CodeInspectorRuntime,
} from "./editor_code_inspector_runtime.ts";
import {
  replaceCodeInspectorHighlights,
  clearSymbolTargetHighlight,
  showSymbolTargetHighlight,
} from "./editor_search_highlight_runtime.ts";
import { installTextmateDebugHooks } from "./editor_textmate_debug_runtime.ts";
import { createEditorPrefRuntime } from "./editor_pref_runtime.ts";
import { createEditorMirrorRuntime } from "./editor_mirror_runtime.ts";
import { createEditorDraftDiffRequestRuntime } from "./editor_draft_diff_request_runtime.ts";
import {
  buildEditorLifecycleDeps,
  buildGitBaselineRuntimeDeps,
  buildDraftDiffRuntimeDeps,
  buildOpenTransactionDeps,
  buildSocketConnectionDeps,
  buildSaveMirrorSocketDeps,
  buildRuntimeSocketDeps,
  buildBootMonacoRuntimeDeps,
} from "./editor_app_bindings.ts";
/* eslint-disable no-undef */

interface MonacoRuntimeUriLike {
  toString(): string;
}

interface MonacoRuntimePositionLike {
  lineNumber: number;
  column: number;
  [key: string]: unknown;
}

interface MonacoRuntimeModelLike {
  getOptions?(): unknown;
  uri?: MonacoRuntimeUriLike;
  getLanguageId?(): string;
  getValue(): string;
  onDidChangeContent?(listener: () => void): { dispose(): void };
  getVersionId?(): number;
  getFullModelRange?(): unknown;
  applyEdits?(edits: Array<{ range: unknown; text: string }>): void;
  dispose?(): void;
  getLineCount?(): number;
  getLineContent?(lineNumber: number): string;
  getLineLength?(lineNumber: number): number;
}

interface MonacoRuntimeEditorLike {
  dispose?(): void;
  hasTextFocus?(): boolean;
  layout?(): void;
  addCommand?(keybinding: number, handler: () => void): void;
  addAction?(action: { id: string; label: string; keybindings: number[];
    contextMenuGroupId: string; run(): Promise<void> }): { dispose(): void };
  setModel?(model: MonacoRuntimeModelLike | null): void;
  getPosition?(): MonacoRuntimePositionLike | null;
  setPosition?(position: { lineNumber: number; column: number }): void;
  getOption?(option: unknown): string | number | null;
  updateOptions?(options: Record<string, unknown>): void;
  saveViewState?(): unknown;
  restoreViewState?(state: unknown): void;
  getDomNode?(): HTMLElement | null;
  onDidChangeConfiguration?(listener: () => void): { dispose(): void };
  onDidChangeModelOptions?(listener: () => void): { dispose(): void };
  onDidScrollChange?(listener: () => void): { dispose(): void };
  onDidLayoutChange?(listener: () => void): { dispose(): void };
  getVisibleRanges?(): Record<string, number>[];
  getSelections?(): Record<string, number>[] | null;
  onDidChangeModelContent(listener: () => void): { dispose(): void };
  onDidChangeCursorSelection?(
    listener: (event: { source?: string }) => void,
  ): { dispose(): void };
  onDidChangeModel?(listener: () => void): { dispose(): void };
  getSelection?(): Record<string, unknown> | null;
  setSelections?(selections: Record<string, number>[]): void;
  focus?(): void;
  revealRange?(range: Record<string, number>): void;
  revealRangeInCenter?(range: Record<string, number>): void;
  revealRangeInCenterIfOutsideViewport?(range: Record<string, number>): void;
  revealRangeAtTop?(range: Record<string, number>): void;
  getScrollTop?(): number;
  setScrollTop?(value: number): void;
  getModel?(): MonacoRuntimeModelLike | null;
  getContribution?(id: string): unknown;
  createDecorationsCollection?(): unknown;
  deltaDecorations?(
    oldDecorations: unknown[],
    newDecorations: unknown[],
  ): unknown[];
  changeViewZones?(
    callback: (accessor: {
      addZone(zone: Record<string, unknown>): unknown;
    }) => void,
  ): void;
}

interface MonacoRuntimeDiffEditorLike {
  updateOptions?(options: { fontLigatures: boolean }): void;
  dispose?(): void;
  layout?(): void;
  setModel?(model: Record<string, unknown> | null): void;
  getOriginalEditor?(): MonacoRuntimeEditorLike | null;
  getModifiedEditor?(): MonacoRuntimeEditorLike | null;
  getModel?(): Record<string, unknown> | null;
  onDidUpdateDiff?(listener: () => void): void;
  __te2DraftZoneOrderBound?: boolean;
}

interface EditorSocketLike {
  connect(): unknown;
  disconnect?(): unknown;
  connected?: boolean;
  id?: string | null;
  sendBuffer?: unknown[];
  emit(eventName: string, payload: unknown): void;
  readonly volatile: {
    emit(eventName: string, payload: unknown): void;
  };
  on?(eventName: string, handler: (payload: unknown) => void): void;
}

interface SemanticTokensLegendLike {
  tokenTypes: string[];
  tokenModifiers: string[];
}

interface SemanticTokensRegistrationOptionsLike {
  providerKey?: string;
  replay?: boolean;
}

interface LanguageBridgeStateLike {
  hoverSeq: number;
  symbolsSeq: number;
  semanticTokensSeq: number;
  registeredHover: Set<string>;
  registeredSymbols: Set<string>;
  registeredFolding: Set<string>;
  registeredDocumentHighlights: Set<string>;
  registeredDefinitions: Set<string>;
  registeredReferences: Set<string>;
  registeredImplementations: Set<string>;
  registeredSemanticTokens: Set<string>;
  semanticTokensProviderKeysByLanguage: Record<string, Set<string>>;
  semanticTokensProviderModeByLanguage: Record<string, "full" | "range">;
  semanticTokensRegistrationSignatureByLanguage: Record<string, string>;
  semanticTokensProviderDisposablesByLanguage: Record<
    string,
    { dispose(): void } | null
  >;
  semanticTokensChangeEmittersByLanguage: Record<
    string,
    { event(listener: () => void): { dispose(): void }; fire(): void }
  >;
  semanticTokensLanguagesByEventHandle: Record<string, string[]>;
  completionProvidersByLanguage: Record<
    string,
    Record<
      string,
      { handle: string; selector?: unknown; triggerCharacters: string[]; supportsResolve: boolean }
    >
  >;
  completionProviderDisposablesByLanguage: Record<
    string,
    { dispose(): void } | null
  >;
  completionProviderSignatureByLanguage: Record<string, string>;
  documentColorProvidersByLanguage: Record<
    string,
    Record<string, { handle: string }>
  >;
  documentColorProviderDisposablesByLanguage: Record<
    string,
    { dispose(): void } | null
  >;
  documentColorProviderSignatureByLanguage: Record<string, string>;
  inlayHintsProvidersByLanguage: Record<
    string,
    Record<
      string,
      {
        handle: string;
        supportsResolve: boolean;
        displayName?: string | null;
        eventHandle?: number | null;
      }
    >
  >;
  inlayHintsProviderDisposablesByKey: Record<
    string,
    { dispose(): void } | null
  >;
  inlayHintsProviderSignatureByKey: Record<string, string>;
  inlineCompletionProvidersByLanguage: Record<
    string,
    Record<
      string,
      {
        handle: string;
        supportsHandleEvents: boolean;
        extensionId?: string | null;
        extensionVersion?: string | null;
        groupId?: string | null;
        yieldsToGroupIds: string[];
        excludesGroupIds: string[];
        displayName?: string | null;
        debounceDelayMs?: number | null;
        eventHandle?: number | null;
      }
    >
  >;
  inlineCompletionProviderDisposablesByKey: Record<
    string,
    { dispose(): void } | null
  >;
  inlineCompletionProviderSignatureByKey: Record<string, string>;
  semanticTokensLegendCache: Record<string, SemanticTokensLegendLike>;
  semanticTokensRangeFlag: Record<string, boolean>;
  semanticTokensResultId: Record<string, string | undefined>;
  semanticTokensDiagGated: Set<string>;
}

interface EditorModelReadyPayloadLike {
  path: string;
  languageId: string;
  generation?: number;
  request_id?: string;
  source?: string;
}

interface CachedPrefsLike extends Record<string, unknown> {
  preferences?: {
    ui?: {
      webWorkersEnabled?: boolean;
    };
    editor?: {
      theme?: string;
    };
  };
}

interface WorkingEditorBootOptions {
  rendererIdentity?: SocketClientIdentity;
  signal?: AbortSignal;
  mount: WorkingEditorMount;
  editorRole?: MobileEditorRole;
  bootSnapshot?: unknown;
  buildSidebarMentionPayload?: (
    payload: Record<string, unknown>,
  ) => Record<string, unknown>;
}

export interface WorkingEditorRuntime {
  readonly ready: Promise<void>;
  dispose(): void;
}

export function startWorkingEditorRuntime(options: WorkingEditorBootOptions): WorkingEditorRuntime {
  options.signal?.throwIfAborted();
  const rendererContext = createEditorRendererContext(options.rendererIdentity);
  if (options.editorRole && options.editorRole !== rendererContext.identity.clientRole) {
    throw new Error('Working editor role does not match its renderer identity');
  }
  const runtimeSocketListeners = createEditorSocketListenerOwner();
  const runtimeSocketConnections = createEditorSocketConnectionOwner();
  const lifetime = createEditorRuntimeLifetime({
    setTimeoutFn: (callback, delay) => window.setTimeout(callback, delay),
    clearTimeoutFn: timer => window.clearTimeout(timer),
    onCleanupError: error => console.warn('[editor] instance cleanup failed', error),
  });
  const documentLeaseOwner = {};
  let widgetLayer: HTMLElement | null = null;
  function getOverflowWidgetHost(): HTMLElement | null {
    if (rendererContext.identity.clientRole !== 'secondary') return null;
    if (widgetLayer) return widgetLayer;
    const mount = options.mount.root;
    const doc = mount.ownerDocument;
    const layer = doc.createElement('div');
    layer.className = 'monaco-editor te2-secondary-widget-layer';
    doc.body.append(layer);
    const visibility = new IntersectionObserver(entries => {
      for (const entry of entries) layer.hidden = !entry.isIntersecting;
    });
    visibility.observe(mount);
    lifetime.addCleanup(() => { visibility.disconnect(); layer.remove(); widgetLayer = null; });
    return widgetLayer = layer;
  }
  let initialBootSnapshot = options.bootSnapshot || null;
  let resolveInlineRuntimeBoot: (() => void) | null = null;
  let rejectInlineRuntimeBoot: ((error: unknown) => void) | null = null;
  let inlineRuntimeReady = false;
  let initialProjectionPending = false;
  function resolveUsableInlineBoot(): void {
    if (!lifetime.isDisposed() && inlineRuntimeReady && !initialProjectionPending) resolveInlineRuntimeBoot?.();
  }
  const ready = new Promise<void>((resolve, reject) => {
    resolveInlineRuntimeBoot = resolve;
    rejectInlineRuntimeBoot = reject;
  });

  // Debug (draft diff hunks): default ON for now to diagnose incorrect ranges.
  // You can disable at runtime in the inline editor console with:
  //   window.__debugDraftDiffs = false
  try {
    if (typeof window.__debugDraftDiffs === "undefined") {
      window.__debugDraftDiffs = true;
    }
    if (typeof window.__debugDisableTextmate === "undefined") {
      window.__debugDisableTextmate = false;
    }
    window.__debugDisableSemanticTokens = false;
  } catch (_) {}
  try {
    if (window.__debugDisableTextmate)
      console.log("[TextMate] disabled by __debugDisableTextmate");
    if (window.__debugDisableSemanticTokens)
      console.log("[semanticTokens] disabled by __debugDisableSemanticTokens");
  } catch (_) {}

  let editor: MonacoRuntimeEditorLike | null = null;
  let diffEditor: MonacoRuntimeDiffEditorLike | null = null;
  lifetime.addCleanup(observeFontLigatures(fontLigatures => {
    (diffEditor ?? editor)?.updateOptions?.({ fontLigatures });
  }));
  let model: MonacoRuntimeModelLike | null = null;
  let gitHeadModel: MonacoRuntimeModelLike | null = null;
  let gitDiskModel: MonacoRuntimeModelLike | null = null;
  let lastGitBaselines: Record<string, unknown> | null = null;
  const _workerLogOnce: Record<string, boolean> = Object.create(null);
  let currentPath: string | null = null;
  const handoffKey = 'te2:secondary-view-handoff:' + rendererContext.identity.clientInstanceId;
  const secondaryElectron = rendererContext.identity.clientRole === 'secondary' && 'te2Electron' in window;
  if (secondaryElectron) {
    const capture = () => {
      const control = diffEditor?.getModifiedEditor?.() ?? editor;
      const position = control?.getPosition?.();
      if (!currentPath || !position) return;
      localStorage.setItem(handoffKey, JSON.stringify({ path: currentPath, ...position,
        top: control?.getScrollTop?.() ?? 0 }));
    };
    options.mount.root.addEventListener('code-te2:secondary-view-handoff', capture);
    lifetime.addCleanup(() => options.mount.root.removeEventListener('code-te2:secondary-view-handoff', capture));
  }
  let cachedPrefs: CachedPrefsLike | null = null;
  let copilotActive = false;
  const indicator = suggestionIndicator(rendererContext.identity.mainPageClientInstanceId ??
    rendererContext.identity.clientInstanceId, rendererContext.identity.clientRole);
  lifetime.addCleanup(indicator.dispose);
  const suggestionPrefs = suggestionPreferences(rendererContext.identity.mainPageClientInstanceId ??
    rendererContext.identity.clientInstanceId, rendererContext.identity.clientRole);
  let checkingCopilot = false;
  let copilotToggleRevision = 0;
  let copilotRequestSequence = 0;
  let closeCopilotModal: (() => void) | undefined;
  function cancelCopilotFlow(): void {
    if (checkingCopilot || closeCopilotModal) indicator.account('unknown');
    checkingCopilot = false;
    ++copilotToggleRevision;
    closeCopilotModal?.();
    closeCopilotModal = undefined;
  }
  lifetime.addCleanup(cancelCopilotFlow);

  function promptCopilot(mode: 'sign-in' | 'sign-out' | 'install'): void {
    if (closeCopilotModal) return;
    checkingCopilot = false;
    const revision = ++copilotToggleRevision;
    closeCopilotModal = showCopilotAuthModal(options.mount.root.ownerDocument, mode, editorWbaRpcCall, result => {
      if (revision !== copilotToggleRevision || lifetime.isDisposed()) return;
      closeCopilotModal = undefined;
      if (result === 'installed') void enableCopilot(false);
      else if (result === 'authorized') {
        indicator.account('authorized');
        applySuggestionMode(true);
      }
      else if (mode !== 'sign-out' || result === 'signed-out') {
        if (result === 'signed-out') indicator.account('signed-out');
        suggestionPrefs.save(false);
        disableCopilot();
      } else indicator.account('unknown');
    }, () => editorRpcCall(EDITOR_RPC_METHODS.copilotInstall, {}, { timeoutMs: 480000 }));
  }

  function inlineOptions(active: boolean) {
    return { enabled: active, showToolbar: active && isMobileUserAgent(window.navigator) ? 'always' : 'onHover',
      edits: { enabled: active } } as const;
  }

  function applySuggestionMode(active: boolean): void {
    copilotActive = active;
    if (active) suggestionPrefs.save(true);
    indicator.update(active);
    const normal = buildMonacoOptionsFromPrefsState(cachedPrefs, null);
    (diffEditor?.getModifiedEditor?.() ?? editor)?.updateOptions?.({
      quickSuggestions: active ? false : normal.quickSuggestions,
      suggestOnTriggerCharacters: active ? false : normal.suggestOnTriggerCharacters,
      inlineSuggest: inlineOptions(active),
    });
  }

  function disableCopilot(): void {
    cancelCopilotFlow();
    applySuggestionMode(false);
    void editorWbaRpcCall('copilot.disable', {}, { timeoutMs: 2000 }).catch(() => {});
  }

  async function toggleCopilot(): Promise<void> {
    if (copilotActive || closeCopilotModal || checkingCopilot) {
      editorRpcNotify(EDITOR_RPC_METHODS.notifyPublish, { message: 'Switching to regular suggestions…' });
      suggestionPrefs.save(false);
      disableCopilot();
      return;
    }
    editorRpcNotify(EDITOR_RPC_METHODS.notifyPublish, { message: 'Enabling Copilot suggestions…' });
    await enableCopilot(false);
  }

  function restoreCopilot(): void {
    if (copilotActive || checkingCopilot || closeCopilotModal || !wbaRpcSocket?.connected ||
        !suggestionPrefs.wantsCopilot() || lifetime.isDisposed()) return;
    void enableCopilot(true);
  }

  async function checkCopilotAccount(): Promise<void> {
    if (checkingCopilot || closeCopilotModal) return;
    await enableCopilot(false, true);
  }

  async function enableCopilot(silent: boolean, accountOnly = false): Promise<void> {
    checkingCopilot = true;
    indicator.account('checking');
    const revision = ++copilotToggleRevision;
    const status = wbaRpcSocket?.connected
      ? await editorWbaRpcCall('copilot.status', {}, { timeoutMs: 11000 }).catch(() => null) : null;
    if (revision !== copilotToggleRevision || lifetime.isDisposed()) return;
    checkingCopilot = false;
    const authStatus = recordValue(status).status;
    indicator.account(authStatus === 'authorized' || authStatus === 'signed-out' || authStatus === 'missing'
      ? authStatus : 'unavailable');
    if (silent && !suggestionPrefs.wantsCopilot()) { disableCopilot(); return; }
    const authorized = authStatus === 'authorized';
    if (accountOnly && authorized) { promptCopilot('sign-out'); return; }
    applySuggestionMode(authorized);
    if (silent) return;
    if (authStatus === 'missing') { promptCopilot('install'); return; }
    if (authStatus === 'signed-out') { promptCopilot('sign-in'); return; }
    if (!authorized) editorRpcNotify(EDITOR_RPC_METHODS.notifyPublish, {
      message: 'Copilot is unavailable. Keeping regular suggestions.',
    });
  }

  const copilotActions = new WeakSet<MonacoRuntimeEditorLike>();
  function bindSuggestionCommand(control: MonacoRuntimeEditorLike | null | undefined): void {
    if (!control?.addAction || copilotActions.has(control)) return;
    copilotActions.add(control);
    const { KeyMod, KeyCode } = window.monaco ?? {};
    const keybinding = KeyMod?.CtrlCmd && KeyMod.Alt && KeyCode?.KeyG
      ? [KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyG] : [];
    control.addAction({ id: 'editor.toggleSuggestionMode', label: 'Toggle Copilot Suggestions',
      keybindings: keybinding, contextMenuGroupId: 'navigation', run: toggleCopilot });
    control.addAction({ id: 'editor.copilotAccount', label: 'GitHub Copilot Account…',
      keybindings: [], contextMenuGroupId: 'navigation', run: checkCopilotAccount });
  }
  const wrap = localWordWrap(rendererContext.identity.mainPageClientInstanceId ?? rendererContext.identity.clientInstanceId);
  function refreshWrap(touch = false): void {
    const wordWrap = wrap.value(currentPath, cachedPrefs ? getBooleanPref(cachedPrefs, 'wordWrap') : undefined, touch) ? 'on' : 'off';
    for (const control of new Set([editor, diffEditor?.getModifiedEditor?.(), diffEditor?.getOriginalEditor?.()])) control?.updateOptions?.({ wordWrap });
  }
  lifetime.addCleanup(wrap.listen(() => refreshWrap()));
  const keyboardRuntime = installEditorKeyboardRuntime({
    toggleWrap: global => {
      if (global || currentPath) wrap.toggle(global ? null : currentPath, cachedPrefs ? getBooleanPref(cachedPrefs, 'wordWrap') : undefined);
    },
    root: options.mount.root,
    getEditor: () => diffEditor?.getModifiedEditor?.() ?? editor,
    getPrefs: () => cachedPrefs,
    updatePreference: (key, value) => editorRpcCall('editor.preference.update', { key, value }),
  });
  let editorRpcSocket: EditorSocketLike | null = null;
  let wbaRpcSocket: EditorSocketLike | null = null;
  let lastModelReadySyncKey: string | null = null;
  var openTransactionStore = createEditorOpenTransactionStore();
  let baseSha256: string | null = null;
  let lastContentSha256: string | null = null;
  let lastLocalEditAt = 0;
  let isApplyingRemote = false;
  let draftDecoCollection: unknown = null;
  let draftDecoIds: unknown[] = [];
  let draftZoneIds: unknown[] = [];
  let lastDraftZones: Array<{
    after: number;
    text: string;
    lines: number;
  }> | null = null;
  let isApplyingDraftZones = false;
  let _ignoreNextModifiedViewZonesEvent = false;
  let _reapplyDraftZonesScheduled = false;
  let scrollPublisherInstalled = false;
  let scrollPublisherRuntime: EditorScrollPublisherRuntime | null = null;
  let diffThemeInstalled = false;
  let codeInspectorRuntime: CodeInspectorRuntime | null = null;
  let extensionEditorMenuRuntime: ReturnType<
    typeof createEditorExtensionMenuRuntime
  > | null = null;
  let extensionEditorStateRuntime: ReturnType<
    typeof createEditorExtensionStateRuntime
  > | null = null;
  var debugRuntime = createEditorDebugRuntime({
    getDebugElement: () => options.mount.debug,
    getEditor: function () {
      return editor;
    },
  });
  var uiEditorRuntime = createEditorUiEditorRuntime({
    getEditorContainer: () => options.mount.editor,
    updatePreference: (payload) => editorRpcCall("editor.preference.update", payload),
    getDocument: function () {
      return options.mount.root.ownerDocument;
    },
    getMonaco: function () {
      return monaco || window.monaco || null;
    },
    getEditor: function () {
      return editor as never;
    },
    getDiffEditor: function () {
      return diffEditor as never;
    },
    getModel: function () {
      return model;
    },
    getGitHeadModel: function () {
      return gitHeadModel;
    },
    getGitDiskModel: function () {
      return gitDiskModel;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    sendEditorMentionRequest: createEditorMentionSender({
      isConnected: () => isEditorRpcConnected(),
      buildTargetedPayload(payload) {
        const build = options.buildSidebarMentionPayload;
        if (typeof build !== 'function') throw new Error('No active agent presentation');
        return build(payload);
      },
      request: payload => editorRpcCall(EDITOR_RPC_METHODS.mentionRequest, payload),
      toast: message => window.dispatchEvent(new CustomEvent('code-te2:editor-notify', {
        detail: { message },
      })),
    }),
    goToDefinition: function () {
      codeInspectorRuntime?.goToDefinition();
    },
    inspectCode: function (mode) {
      codeInspectorRuntime?.start(mode);
    },
    getExtensionNavigationTools: function (controls) {
      return extensionEditorMenuRuntime?.navigationTools(controls) ?? [];
    },
    updateDebug: function (extra) {
      return debugRuntime.updateDebug(extra);
    },
  });
  var prefRuntime = createEditorPrefRuntime({
    getCachedPrefs: function () {
      return cachedPrefs;
    },
    getLastLocalEditAt: function () {
      return lastLocalEditAt;
    },
    isRpcConnected: isEditorRpcConnected,
    rpcCall: editorRpcCall,
    getCurrentPath: function () {
      return currentPath;
    },
    getDiffEditor: function () {
      return diffEditor;
    },
    disposeGitBaselines: function () {
      return disposeGitBaselines();
    },
    ensurePlainEditorWithPrefs: function () {
      return ensurePlainEditorWithPrefs();
    },
    applyGitBaselines: function (payload) {
      return applyGitBaselines(payload);
    },
    noteGitBaselineRequest: function (source, immediate) {
      return debugRuntime.noteGitBaselineRequest(source, immediate);
    },
  });
  var draftDiffRequestRuntime = createEditorDraftDiffRequestRuntime({
    isRpcConnected: isEditorRpcConnected,
    rpcCall: editorRpcCall,
    getCurrentPath: function () {
      return currentPath;
    },
    getShowDraftInsertions: function () {
      return prefRuntime.getShowDraftInsertions();
    },
  });
  var mirrorRuntime = createEditorMirrorRuntime({
    getEditor: function () {
      return editor;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    getModel: function () {
      return model;
    },
    getBaseSha256: function () {
      return baseSha256;
    },
    getIsApplyingRemote: function () {
      return isApplyingRemote;
    },
    setLastLocalEditAt: function (value) {
      lastLocalEditAt = value;
    },
    publishDidChange: function (path, text, languageId, generation) {
      return _wbPublishDidChange(path, text, languageId, generation);
    },
    getCurrentGeneration: function () {
      return _wbCurrentGeneration();
    },
    requestDraftDiff: function (reason) {
      return draftDiffRequestRuntime.requestDraftDiff(reason);
    },
    getLocalMirrorDebounceMs: function () {
      return prefRuntime.getLocalMirrorDebounceMs();
    },
    setMirrorActive: function (value) {
      return debugRuntime.setMirrorActive(value);
    },
    incrementMirrorBindTotal: function () {
      return debugRuntime.incrementMirrorBindTotal();
    },
    syncTraceDebug: function () {
      return debugRuntime.syncTraceDebug();
    },
    isRpcConnected: isEditorRpcConnected,
    rpcCall: editorRpcCall,
  });

  var breadcrumbRuntime = createEditorBreadcrumbRuntime({
    getBreadcrumbElement: () => options.mount.breadcrumbs,
    getDocument: function () {
      return options.mount.root.ownerDocument;
    },
    getEditor: function () {
      return editor;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    getModel: function () {
      return model;
    },
    notifyEditorRpc: function (method, payload) {
      return editorRpcNotify(method, payload);
    },
    wbCurrentGeneration: _wbCurrentGeneration,
    wbIsBarrierOpen: _wbIsBarrierOpen,
    wbQueueSymbols: _wbQueueSymbols,
    languageFromPath: languageFromPath,
    editorWorkbenchCall: editorWorkbenchCall,
    applyJumpToLine: function (line, col) {
      applyJumpToLineAt(editor, model, {
        line: line,
        column: col,
        focus: true,
        scroll_y: "center",
      });
    },
  } as Parameters<typeof createEditorBreadcrumbRuntime>[0]);

  var editorHostActionRuntime = createEditorRpcHostActionRuntime({
    getReadinessState: () => rendererContext.readiness,
    getMobileInputBinding: () => ({ host: options.mount.root, role: rendererContext.identity.clientRole }),
    getWindow: function () {
      return window;
    },
    getEditor: function () {
      return editor;
    },
    getDiffEditor: function () {
      return diffEditor;
    },
    replayOpenFileAfterBaton: _replayOpenFileAfterBaton,
    onAdapterReady: function () {
      wbaRpcSocket?.connect();
    },
    onProjectSwitching: function (params) {
      try {
        editorWbaRpcTransport.rejectPending("project switching");
      } catch (_) {}
      try {
        workbenchRuntime.wbBeginProjectSwitch(params || {});
      } catch (_) {}
    },
    onProjectSwitched: function (params) {
      try {
        workbenchRuntime.wbEndProjectSwitch(params || {});
      } catch (_) {}
      try {
        _replayOpenFileAfterBaton();
      } catch (_) {}
    },
    notifyEditorRpc: function (method, params) {
      return editorRpcNotify(method, params);
    },
    onEditorRpcNotification: function (method, handler) {
      return editorRpcTransport.onNotification(method, handler);
    },
  } as Parameters<typeof createEditorRpcHostActionRuntime>[0]);

  var updateDebug = debugRuntime.updateDebug;
  var setDebugGit = debugRuntime.setDebugGit;
  var setDebugDraft = debugRuntime.setDebugDraft;
  var setDebugDiag = debugRuntime.setDebugDiag;
  var setDebugFlags = debugRuntime.setDebugFlags;
  var setDebugMirror = debugRuntime.setDebugMirror;
  var setDebugTrace = debugRuntime.setDebugTrace;
  var _syncTraceDebug = debugRuntime.syncTraceDebug;
  var _syncMirrorDebug = debugRuntime.syncMirrorDebug;
  var _setUnsavedTrace = debugRuntime.setUnsavedTrace;
  var _noteGitBaselineRequest = debugRuntime.noteGitBaselineRequest;
  var getShowInlineDiffs = prefRuntime.getShowInlineDiffs;
  var getShowDraftDiffs = prefRuntime.getShowDraftDiffs;
  var getUseTrueInlineView = prefRuntime.getUseTrueInlineView;
  var getAutoSave = prefRuntime.getAutoSave;
  var shouldDropDuplicateEditorOpen = prefRuntime.shouldDropDuplicateEditorOpen;
  var getEditorContainer = uiEditorRuntime.getEditorContainer;
  var _layoutEditors = uiEditorRuntime.layoutEditors;
  var _forceSemanticHighlighting = uiEditorRuntime.forceSemanticHighlighting;
  var _installMarkerNavBindingsRuntime =
    uiEditorRuntime.installMarkerNavBindings;
  var ensureTouchSelection = uiEditorRuntime.ensureTouchSelection;
  var _syncReadOnlyInputMode = uiEditorRuntime.syncReadOnlyInputMode;
  var _onEditorConfigChanged = uiEditorRuntime.onEditorConfigChanged;
  var applyEditorTypography = uiEditorRuntime.applyEditorTypography;
  var applyLineNumberSizing = uiEditorRuntime.applyLineNumberSizing;

  function _fetch(url: string | URL, init?: RequestInit): Promise<Response> {
    return window.fetch(url, init);
  }

  function _setTimeoutBound(
    callback: () => void,
    delayMs: number,
  ): ReturnType<typeof setTimeout> {
    return lifetime.setTimeout(callback, delayMs);
  }

  function _clearTimeoutBound(timer: ReturnType<typeof setTimeout>): void {
    lifetime.clearTimeout(timer);
  }
  var apiBase = deriveApiBase(window.location);
  var editorRpcTransport = createEditorRpcTransport({
    codec: gzipRpcWireCodec,
    getSocket: function () {
      return editorRpcSocket;
    },
    setTimeoutFn: _setTimeoutBound,
    clearTimeoutFn: _clearTimeoutBound,
    onReconnect: () => refreshExtensionContributions(),
    onProtocolError: function (error: unknown) {
      console.error("[editor-rpc] MessagePack protocol error", error);
    },
    onReliablePublishError: function (method: string, error: Error) {
      console.error("[editor-rpc] reliable publish failed", method, error);
    },
  });
  var editorWbaRpcTransport = createEditorWbaRpcTransport({
    onStartupTrace: function (phase, detail) {
      console.log("[wba_startup_transport]", { phase, ...detail });
    },
    getSocket: function () {
      return wbaRpcSocket;
    },
    setTimeoutFn: _setTimeoutBound,
    clearTimeoutFn: _clearTimeoutBound,
    onProtocolError: function (error: unknown) {
      console.error("[editor-wba-rpc] MessagePack protocol error", error);
    },
  });
  bindExtensionActivityTransport(editorWbaRpcTransport);
  extensionEditorMenuRuntime = createEditorExtensionMenuRuntime({
    getDocument: function () {
      return document;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    rpcCall: editorWbaRpcCall,
    notify: function (message) {
      if (!editorRpcNotify(EDITOR_RPC_METHODS.notifyPublish, { message })) {
        console.warn("[extension-menus]", message);
      }
    },
    setTimeoutFn: _setTimeoutBound,
    clearTimeoutFn: _clearTimeoutBound,
  });
  extensionEditorStateRuntime = createEditorExtensionStateRuntime({
    getCurrentPath: function () {
      return currentPath;
    },
    notify: editorWbaRpcNotify,
    getGeneration: _wbCurrentGeneration,
    canPublish: () => _wbIsBarrierOpen(currentPath, _wbCurrentGeneration()),
    getEditorOptionIds: () => {
      const ids = window.monaco?.editor?.EditorOption;
      return typeof ids?.cursorStyle === "number" && typeof ids.lineNumbers === "number"
        ? { cursorStyle: ids.cursorStyle, lineNumbers: ids.lineNumbers } : null;
    },
    setTimeoutFn: _setTimeoutBound,
    clearTimeoutFn: _clearTimeoutBound,
  });

  var textmateRuntime = acquireEditorTextmateRuntime({
    isEditorRpcConnected: () => editorRpcTransport.isConnected(),
    onSnippetSyntaxChanged: function () {
      refreshSnippetSyntax();
    },
    getWindow: function () {
      return window;
    },
    fetchFn: _fetch,
    grammarResourceUrl: `${apiBase}/textmate/grammar`,
    buildUiUrl: function (path) {
      return buildUiUrl(apiBase, path);
    },
    normalizeLanguage: normalizeLanguage,
    editorRpcCall: editorRpcCall,
  } as Parameters<typeof acquireEditorTextmateRuntime>[0]);
  var ensureTextmateTokenization = textmateRuntime.ensureTextmateTokenization;
  const contributionRefresher = createContributionRefresher(
    () => editorRpcTransport.isConnected(),
    () => Promise.all([
      documentThemeGate.refresh(),
      textmateRuntime.refreshTextmateProjection().then(async () => {
        const activeModel = te2GetActiveEditorAndModel(diffEditor, editor).model;
        const language = normalizeLanguage((activeModel as { getLanguageId?(): string } | null)?.getLanguageId?.());
        if (language) await ensureTextmateTokenization(language, currentPath);
      }),
    ]),
    (error) => console.warn('[extensions] contribution refresh failed', error),
  );
  function refreshExtensionContributions(): void {
    if (!editor && !diffEditor) return; // Initial barriers read current backend state.
    void contributionRefresher.request();
  }
  editorRpcTransport.onNotification(
    EDITOR_RPC_NOTIFICATIONS.extensionContributionsChanged,
    refreshExtensionContributions,
  );

  editorRpcTransport.onNotification(
    EDITOR_RPC_NOTIFICATIONS.textmateProjectionChanged,
    function (params) {
      const revision = typeof params.revision === 'string' ? params.revision : null;
      void textmateRuntime.refreshTextmateProjection(revision).then(function (changed) {
        if (!changed) return;
        const active = te2GetActiveEditorAndModel(diffEditor, editor);
        const activeModel = active.model;
        if (!activeModel) return;
        const language = normalizeLanguage((activeModel as MonacoRuntimeModelLike).getLanguageId?.());
        if (!language) return;
        return ensureTextmateTokenization(language, currentPath);
      }).catch(function (error: unknown) {
        console.warn('[TextMate] projection refresh failed', error);
      });
    },
  );

  function _applyThemeToTextmateRegistry(vscodeThemeJson: unknown): void {
    textmateRuntime.applyThemeToRegistry(vscodeThemeJson, true);
  }

  let textmateThemeOwnerRuntime: ReturnType<
    typeof createEditorTextmateThemeOwnerRuntime
  > | null = null;
  installTextmateDebugHooks({
    getWindow: function () {
      return window;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    getActiveEditorAndModel: function () {
      return te2GetActiveEditorAndModel(diffEditor, editor);
    },
    normalizeLanguage: normalizeLanguage,
    languageFromPath: languageFromPath,
    getGrammarForLanguage: function (languageId) {
      return textmateRuntime.getGrammarForLanguage(languageId);
    },
    advanceRuleStackToLine: function (grammar, activeModel, targetLine) {
      if (!activeModel) return (window.vscodetextmate || {}).INITIAL;
      return te2AdvanceRuleStackToLine(
        window.vscodetextmate || {},
        grammar as MonacoTextmateGrammarLike,
        activeModel as MonacoRuntimeModelLike,
        targetLine,
      );
    },
    dumpTextmateScopesForLine: function (lang, text, ruleStack) {
      return te2DumpTextmateScopesForLine(
        textmateRuntime.getGrammarByLang() as Record<
          string,
          MonacoTextmateGrammarLike | undefined
        >,
        window.vscodetextmate || {},
        lang,
        text,
        ruleStack,
      );
    },
  } as Parameters<typeof installTextmateDebugHooks>[0]);

  function applyLanguageToModel(
    nextModel: MonacoRuntimeModelLike,
    languageId: string,
    filePath: string,
  ): void {
    if (textmateThemeOwnerRuntime) {
      textmateThemeOwnerRuntime.applyLanguageToModel(
        nextModel,
        languageId,
        filePath,
      );
      return;
    }
    try {
      let lang = normalizeLanguage(languageId);
      if ((!lang || lang === "plaintext") && filePath)
        lang = languageFromPath(filePath);
      if (
        nextModel &&
        window.monaco &&
        window.monaco.editor &&
        typeof window.monaco.editor.setModelLanguage === "function"
      ) {
        window.monaco.editor.setModelLanguage(nextModel, lang || "plaintext");
      }
    } catch (_) {}
  }

  function normalizeLanguage(lang: unknown): string {
    return normalizeLanguageId(lang);
  }

  function languageFromPath(path: string | null): string {
    const fallback = languageIdFromPath(
      path,
      workbenchLanguageCatalogRuntime
        ? workbenchLanguageCatalogRuntime.getLanguageByFilename()
        : new Map<string, string>(),
      workbenchLanguageCatalogRuntime
        ? workbenchLanguageCatalogRuntime.getLanguageByExtension()
        : new Map<string, string>(),
    );
    return textmateRuntime
      ? textmateRuntime.resolveLanguageForPath(path, fallback)
      : fallback;
  }

  async function prepareTextmateForDocument(
    path: string,
    fallbackLanguage = languageFromPath(path),
  ): Promise<string> {
    if (_languageWorkersEnabled() || !path || window.__debugDisableTextmate) {
      return fallbackLanguage;
    }
    return textmateRuntime.prepareTextmateForDocument(path, fallbackLanguage);
  }

  function createFileModel(
    content: string,
    lang: string,
    absPath: string,
  ): MonacoRuntimeModelLike {
    return createMonacoFileModel(
      monaco,
      documentLeaseOwner,
      function (p: string | null | undefined) {
        return monacoFileUri(window.monaco, p) as MonacoRuntimeUriLike | null;
      },
      content,
      lang,
      absPath,
      function () {},
    );
  }

  function releaseWorkingModel(previous: object): void {
    releaseFileModel(monaco, documentLeaseOwner, previous);
  }

  function applyBootSnapshot(includeDocument = true): void {
    applyBootSnapshotToEditor({
      getBootSnapshot: function () {
        return initialBootSnapshot;
      },
      getCachedPrefs: function () {
        return cachedPrefs;
      },
      setCachedPrefs: function (value: CachedPrefsLike | null) {
        cachedPrefs = value;
      },
      getCurrentPath: function () {
        return currentPath;
      },
      setCurrentPath: function (value: string | null) {
        currentPath = value;
        refreshWrap(true);
      },
      getBaseSha256: function () {
        return baseSha256;
      },
      setBaseSha256: function (value: string | null) {
        baseSha256 = value;
      },
      getLastContentSha256: function () {
        return lastContentSha256;
      },
      setLastContentSha256: function (value: string | null) {
        lastContentSha256 = value;
      },
      getModel: function () {
        return model;
      },
      setModel: function (value: MonacoRuntimeModelLike | null) {
        model = value;
        // A socket replay may have created the empty control while boot waited.
        if (editor && value) {
          editor.setModel?.(value);
          installMirrorPublisher();
          installScrollPublisher();
        }
      },
      createFileModel: createFileModel,
      applyLanguageToModel: applyLanguageToModel,
      languageFromPath: function (path: string) {
        return languageFromPath(path);
      },
    }, includeDocument);
  }

  function editorRpcCall(
    method: string,
    params?: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ): Promise<unknown> {
    return editorRpcTransport.call(
      method as Parameters<typeof editorRpcTransport.call>[0],
      params || {},
      opts,
    );
  }

  function editorRpcNotify(
    method: string,
    params?: Record<string, unknown>,
  ): boolean {
    return editorRpcTransport.notify(
      method as Parameters<typeof editorRpcTransport.notify>[0],
      params || {},
    );
  }

  function isEditorRpcConnected(): boolean {
    return editorRpcTransport.isConnected();
  }

  function editorWbaRpcCall(
    method: string,
    params?: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ): Promise<unknown> {
    return editorWbaRpcTransport.call(method, params || {}, opts);
  }

  function editorWbaRpcNotify(
    method: string,
    params?: Record<string, unknown>,
  ): boolean {
    return editorWbaRpcTransport.notify(method, params || {});
  }

  const extensionNavigationRuntime = createEditorExtensionNavigationRuntime({
    getCurrentPath: function () {
      return currentPath;
    },
    getEditor: function () {
      return editor;
    },
    rpcCall: editorWbaRpcCall,
    showLocations: (payload) => {
      if (!codeInspectorRuntime) throw new Error('Code Inspector is unavailable');
      codeInspectorRuntime.showLocations(payload);
    },
  });

  let hoverCommands: ReturnType<typeof createEditorHoverCommandRuntime> | null = null;
  let quickFixes: ReturnType<typeof createEditorQuickFixRuntime> | null = null;

  function isEditorWbaRpcConnected(): boolean {
    return editorWbaRpcTransport.isConnected();
  }

  function _applyDiagnosticsUpdate(params: unknown): void {
    workbenchRuntime.applyDiagnosticsUpdate(params);
  }

  function _emitAggregatedDiagCounts(path?: string | null): void {
    workbenchRuntime.emitAggregatedDiagCounts(path);
  }

  function _clearDiagnosticsForSwitch() {
    workbenchRuntime.clearDiagnosticsForSwitch();
  }

  function _clearDiagnosticsForLeavingModel(reason?: string): void {
    workbenchRuntime.clearDiagnosticsForLeavingModel(reason || "leaving_model");
  }

  function _syncDiagnosticsForCurrentModel(reason?: string): void {
    workbenchRuntime.syncDiagnosticsForCurrentModel(reason);
  }

  function _absPathFromVscodeUri(raw: string): string | null {
    return absPathFromVscodeUri(raw);
  }

  function _currentLanguageContext() {
    return workbenchRuntime.currentLanguageContext();
  }

  const languageBridge: LanguageBridgeStateLike = {
    hoverSeq: 0,
    symbolsSeq: 0,
    semanticTokensSeq: 0,
    registeredHover: new Set<string>(),
    registeredSymbols: new Set<string>(),
    registeredFolding: new Set<string>(),
    registeredDocumentHighlights: new Set<string>(),
    registeredDefinitions: new Set<string>(),
    registeredReferences: new Set<string>(),
    registeredImplementations: new Set<string>(),
    registeredSemanticTokens: new Set<string>(),
    semanticTokensProviderKeysByLanguage: {},
    semanticTokensProviderModeByLanguage: {},
    semanticTokensRegistrationSignatureByLanguage: {},
    semanticTokensProviderDisposablesByLanguage: {},
    semanticTokensChangeEmittersByLanguage: {},
    semanticTokensLanguagesByEventHandle: {},
    completionProvidersByLanguage: {},
    completionProviderDisposablesByLanguage: {},
    completionProviderSignatureByLanguage: {},
    documentColorProvidersByLanguage: {},
    documentColorProviderDisposablesByLanguage: {},
    documentColorProviderSignatureByLanguage: {},
    inlayHintsProvidersByLanguage: {},
    inlayHintsProviderDisposablesByKey: {},
    inlayHintsProviderSignatureByKey: {},
    inlineCompletionProvidersByLanguage: {},
    inlineCompletionProviderDisposablesByKey: {},
    inlineCompletionProviderSignatureByKey: {},
    semanticTokensLegendCache: {},
    semanticTokensRangeFlag: {},
    semanticTokensResultId: {},
    semanticTokensDiagGated: new Set<string>(),
  };
  var workbenchRuntime = createEditorWorkbenchRuntime({
    getReadinessState: () => rendererContext.readiness,
    getRendererIdentity: () => rendererContext.identity,
    getWindow: function () {
      return window;
    },
    getMonaco: function () {
      return monaco || window.monaco || null;
    },
    getEditor: function () {
      return editor;
    },
    getModel: function () {
      return model;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    emitToHost: emitToHost,
    absPathFromVscodeUri: _absPathFromVscodeUri,
    languageFromPath: languageFromPath,
    isLanguageContextCurrent: isLanguageContextCurrent,
    getLanguageBridge: function () {
      return languageBridge;
    },
    setDebugDiag: setDebugDiag,
    requestBreadcrumbSymbols: function (path, opts) {
      breadcrumbRuntime.requestSymbols(path, opts);
    },
    languageWorkersEnabled: _languageWorkersEnabled,
    isWbaRpcConnected: isEditorWbaRpcConnected,
    wbaRpcCall: editorWbaRpcCall,
    wbaRpcNotify: editorWbaRpcNotify,
    onActiveEditorOpenAck: function (path) {
      if (path === currentPath) {
        extensionEditorStateRuntime?.resync("open_ack");
      }
    },
    clearTimeoutFn: _clearTimeoutBound,
    setTimeoutFn: _setTimeoutBound,
  } as Parameters<typeof createEditorWorkbenchRuntime>[0]);
  codeInspectorRuntime = createEditorCodeInspectorRuntime({
    getEditor: function () {
      return (
        diffEditor?.getModifiedEditor?.() ??
        editor
      ) as never;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    editorWorkbenchCall: function (method, params, opts) {
      return editorWorkbenchCall(method, params, opts);
    },
    publishProjection: function (projection) {
      return editorRpcTransport.publishReliable(
        EDITOR_RPC_METHODS.codeInspectorPublish,
        { projection },
        { timeoutMs: 12000 },
      );
    },
    replaceHighlights: function (ranges) {
      replaceCodeInspectorHighlights(
        diffEditor?.getModifiedEditor?.() ?? editor,
        ranges,
      );
    },
    clearSymbolTargetHighlight,
    openLocation: function (location) {
      return editorRpcCall(
        EDITOR_RPC_METHODS.open,
        location,
        { timeoutMs: 20000 },
      );
    },
    notify: function (message) {
      return editorRpcNotify(EDITOR_RPC_METHODS.notifyPublish, { message });
    },
    logError: function (message, error) {
      console.error("[code-inspector]", message, error);
    },
  });
  editorRpcTransport.onNotification(
    EDITOR_RPC_NOTIFICATIONS.codeInspectorCommand,
    function (params) {
      codeInspectorRuntime?.handleCommand(params);
    },
  );
  lifetime.addCleanup(() => rejectInlineRuntimeBoot?.(new Error('Working editor disposed')));
  lifetime.addCleanup(() => codeInspectorRuntime?.dispose());
  lifetime.addCleanup(() => extensionEditorMenuRuntime?.dispose());
  lifetime.addCleanup(() => extensionEditorStateRuntime?.dispose());
  lifetime.addCleanup(() => hoverCommands?.dispose());
  lifetime.addCleanup(() => quickFixes?.dispose());
  lifetime.addCleanup(() => editorHostActionRuntime.dispose());
  lifetime.addCleanup(() => runtimeSocketListeners.dispose());
  lifetime.addCleanup(() => keyboardRuntime.dispose());
  lifetime.addCleanup(() => breadcrumbRuntime.dispose());
  lifetime.addCleanup(() => uiEditorRuntime.dispose());
  lifetime.addCleanup(() => languageBridgeProviders?.dispose());
  lifetime.addCleanup(() => textmateRuntime.dispose());
  lifetime.addCleanup(() => mirrorRuntime.flushMirrorDebounce());
  lifetime.addCleanup(() => mirrorRuntime.disposeMirrorPublisher());
  lifetime.addCleanup(() => _setScrollPublisherInstalled(false));
  lifetime.addCleanup(() => diffEditor?.setModel?.(null));
  lifetime.addCleanup(() => editor?.setModel?.(null));
  lifetime.addCleanup(() => diffEditor?.dispose?.());
  lifetime.addCleanup(() => editor?.dispose?.());
  lifetime.addCleanup(() => _clearGitBaselineModelsRuntime());
  lifetime.addCleanup(() => releaseFileModelOwner(monaco, documentLeaseOwner));
  lifetime.addCleanup(() => editorRpcTransport.dispose());
  lifetime.addCleanup(() => editorWbaRpcTransport.dispose());
  lifetime.addCleanup(() => runtimeSocketConnections.dispose());
  const onPageHide = (): void => lifetime.dispose();
  window.addEventListener('pagehide', onPageHide, { once: true });
  lifetime.addCleanup(() => window.removeEventListener('pagehide', onPageHide));
  const onAbort = (): void => lifetime.dispose();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  lifetime.addCleanup(() => options.signal?.removeEventListener('abort', onAbort));
  let workbenchLanguageCatalogRuntime: ReturnType<
    typeof createEditorWorkbenchLanguageCatalogRuntime
  > | null = null;
  var languageBridgeProviders = createEditorLanguageBridgeProviders({
    copilotActive: () => copilotActive,
    async provideCopilot(candidate: MonacoModelLike, line: number, column: number,
      request: CopilotRequestOptions, token: MonacoCancellationTokenLike) {
      const file = currentPath;
      if (!copilotActive || !file || candidate !== model || token.isCancellationRequested) return;
      const text = candidate.getValue?.(), language = candidate.getLanguageId?.();
      if (typeof text !== 'string' || text.length > 512000 || !language) return;
      const revision = copilotToggleRevision, version = candidate.getVersionId?.();
      const requestId = String(++copilotRequestSequence);
      const cancel = token.onCancellationRequested?.(() => {
        void editorWbaRpcCall('copilot.cancel', { requestId }, { timeoutMs: 2000 }).catch(() => {});
      });
      try {
        const reply = recordValue(await editorWbaRpcCall('copilot.complete', {
          requestId, path: file, language, text, line: line - 1, character: column - 1, ...request,
        }, { timeoutMs: 15000 }));
        if (revision !== copilotToggleRevision) return;
        if (reply.status === 'signed-out') { disableCopilot(); indicator.account('signed-out'); promptCopilot('sign-in'); return; }
        if (reply.status === 'unavailable') { disableCopilot(); indicator.account('unavailable'); return; }
        if (token.isCancellationRequested || candidate !== model || currentPath !== file ||
          candidate.getVersionId?.() !== version) return;
        if (reply.status === 'invalid-document' || reply.status === 'outside-workspace' ||
            reply.status === 'request-failed' || reply.status === 'timeout') {
          console.warn('[copilot] completion', reply.status, typeof reply.code === 'number' ? reply.code : '');
          return;
        }
        const items = copilotInlineItems(reply.result, line, column, text);
        return { items };
      } catch {
        if (!token.isCancellationRequested && revision === copilotToggleRevision) {
          disableCopilot();
          indicator.account('unavailable');
        }
      } finally {
        cancel?.dispose();
      }
    },
    getMonaco: function () {
      return window.monaco || null;
    },
    getLanguageWorkersEnabled: _languageWorkersEnabled,
    getDisableSemanticTokens: function () {
      return !!window.__debugDisableSemanticTokens;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    getHasModel: function () {
      return !!model;
    },
    getCurrentLanguageContext: _currentLanguageContext,
    isEditorFocused: () => (diffEditor?.getModifiedEditor?.() ?? editor)?.hasTextFocus?.() === true,
    callWorkbenchProviderGuarded: _callWorkbenchProviderGuarded,
    editorWorkbenchCall: editorWorkbenchCall,
    absPathFromVscodeUri: _absPathFromVscodeUri,
    monacoRangeFromProtoRange: function (range: unknown) {
      return monacoRangeFromProtoRange(window.monaco, range);
    },
    projectMonacoHoverContents: projectMonacoHoverContents,
    prepareHoverContents: (contents: unknown[], context: NonNullable<ReturnType<typeof _currentLanguageContext>>) => {
      if (!hoverCommands) {
        const api = window.monaco as unknown as {
          editor: { registerCommand: Parameters<typeof createEditorHoverCommandRuntime>[0]['registerCommand'] };
        };
        hoverCommands = createEditorHoverCommandRuntime({
          registerCommand: (id, handler) => api.editor.registerCommand(id, handler),
          getContext: _currentLanguageContext,
          getGeneration: () => wbaConnectionRevision,
          execute: (params) => editorWbaRpcCall('vscode.extensionCommands.execute', {
            ...params, selection: buildExtensionEditorSelection(diffEditor?.getModifiedEditor?.() ?? editor),
          }, { timeoutMs: 35000 }).catch((error: unknown) => {
            editorRpcNotify(EDITOR_RPC_METHODS.notifyPublish, {
              message: `Hover command failed: ${error instanceof Error ? error.message : String(error)}`,
            });
            throw error;
          }),
        });
      }
      return hoverCommands.prepare(contents, context);
    },
    ensureTextmateTokenization: ensureTextmateTokenization,
    flushMirrorDebounce: _flushMirrorDebounce,
    ensureWorkbenchLanguageCatalogInstalled: function () {
      return ensureWorkbenchLanguageCatalogInstalled().then(function () {});
    },
    getWorkbenchLanguageIds: function () {
      return workbenchLanguageCatalogRuntime
        ? workbenchLanguageCatalogRuntime.getLanguageIds()
        : new Set<string>();
    },
    languageBridge: languageBridge,
  } as unknown as Parameters<typeof createEditorLanguageBridgeProviders>[0]);

  // ── Workbench RPC over editor Socket.IO ──────────────────────────
  // Routes hover/symbols/openFile through editor_ws.py → adapter stdio pipe.
  // Replaces the old deprecated websocket harness path.
  function _isAdapterReady(): boolean {
    return rendererContext.readiness.__te2AdapterReady === true;
  }

  function _wbCurrentGeneration() {
    return workbenchRuntime.wbCurrentGeneration();
  }

  function _wbBumpGeneration(path: string | null, reason: string): number {
    return workbenchRuntime.wbBumpGeneration(path, reason);
  }

  function _wbIsFrameworkReady() {
    return workbenchRuntime.wbIsFrameworkReady();
  }

  function _wbIsBarrierOpen(path: string | null, generation?: number): boolean {
    return workbenchRuntime.wbIsBarrierOpen(path, generation);
  }

  function _wbSetOpenAck(path: string, generation: number): void {
    return workbenchRuntime.wbSetOpenAck(path, generation);
  }

  function _wbQueueDidChange(
    path: string,
    text: string,
    languageId: string,
    generation: number,
  ): void {
    return workbenchRuntime.wbQueueDidChange(
      path,
      text,
      languageId,
      generation,
    );
  }

  function _wbQueueSymbols(path: string, generation: number): void {
    return workbenchRuntime.wbQueueSymbols(path, generation);
  }

  function _wbFlushDidChangeIfReady() {
    return workbenchRuntime.wbFlushDidChangeIfReady();
  }

  function _wbFlushSymbolsIfReady() {
    return workbenchRuntime.wbFlushSymbolsIfReady();
  }

  function _wbFlushPendingAfterOpen() {
    return workbenchRuntime.wbFlushPendingAfterOpen();
  }

  function _wbSchedulePostReadyStructureRefresh(
    path: string,
    generation: number,
    reason?: string,
  ): void {
    return workbenchRuntime.wbSchedulePostReadyStructureRefresh(
      path,
      generation,
      reason,
    );
  }

  function _wbPublishDidChange(
    path: string,
    text: string,
    languageId: string,
    generation: number,
  ): boolean {
    return workbenchRuntime.wbPublishDidChange(
      path,
      text,
      languageId,
      generation,
    );
  }

  function _wbOpenFileFlow(opts: Record<string, unknown>): Promise<unknown> {
    return workbenchRuntime.wbOpenFileFlow(opts || {});
  }

  function _replayOpenFileAfterBaton() {
    return workbenchRuntime
      .replayOpenFileAfterBaton()
      .then(() => {
        requestWbaActiveModelSynchronization("baton");
      })
      .catch((error: unknown) => {
        console.warn("[readiness] baton active model flush failed", error);
      });
  }

  function editorWorkbenchCall(
    method: string,
    params?: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ): Promise<unknown> {
    return workbenchRuntime.editorWorkbenchCall(method, params || {}, opts);
  }

  function _callWorkbenchProviderGuarded(
    kind: string,
    method: string,
    params: Record<string, unknown>,
    ctx: unknown,
    opts?: {
      timeoutMs?: number;
      cancelToken?: { isCancellationRequested?: boolean } | null;
    },
  ): Promise<Record<string, unknown>> {
    return workbenchRuntime.callWorkbenchProviderGuarded(
      kind,
      method,
      params || {},
      ctx,
      opts,
    );
  }

  function _languageWorkersEnabled() {
    return !!(
      cachedPrefs &&
      cachedPrefs.preferences &&
      cachedPrefs.preferences.ui &&
      cachedPrefs.preferences.ui.webWorkersEnabled === true
    );
  }

  function _registerSemanticTokensWithLegend(
    langId: string,
    legend: unknown,
    isRange: boolean,
    options?: SemanticTokensRegistrationOptionsLike,
  ): void {
    languageBridgeProviders.registerSemanticTokensWithLegend(
      langId,
      legend as SemanticTokensLegendLike,
      !!isRange,
      options,
    );
  }

  function installWorkbenchLanguageBridgeProviders() {
    if (_languageWorkersEnabled()) return;
    if (!quickFixes && window.monaco) quickFixes = createEditorQuickFixRuntime({
      monaco: window.monaco as unknown as Parameters<typeof createEditorQuickFixRuntime>[0]['monaco'],
      getContext: _currentLanguageContext,
      getGeneration: () => wbaConnectionRevision,
      getClient: () => rendererContext.identity.clientInstanceId,
      isEnabled: () => !_languageWorkersEnabled(),
      getEditor: () => (diffEditor?.getModifiedEditor?.() ?? editor) as unknown as ReturnType<Parameters<typeof createEditorQuickFixRuntime>[0]['getEditor']>,
      call: (method, params) => {
        if (method === 'vscode.codeActions.provide') _flushMirrorDebounce();
        return editorWbaRpcCall(method, {
          ...params, selection: buildExtensionEditorSelection(diffEditor?.getModifiedEditor?.() ?? editor),
        });
      },
      notify: message => { editorRpcNotify(EDITOR_RPC_METHODS.notifyPublish, {message}); },
    });
    languageBridgeProviders.installWorkbenchLanguageBridgeProviders();
  }

  let providerSnapshotHydratePromise: Promise<void> | null = null;
  let wbaConnectionRevision = 0;
  let wbaResyncPromise: Promise<unknown> | null = null;
  let wbaActiveModelSyncPromise: Promise<void> | null = null;
  let wbaActiveModelSyncQueued = false;

  function hydrateWorkbenchProviderSnapshot(reason: string): Promise<void> {
    if (_languageWorkersEnabled()) return Promise.resolve();
    if (providerSnapshotHydratePromise) return providerSnapshotHydratePromise;
    providerSnapshotHydratePromise = editorWorkbenchCall(
      "providers",
      {},
      { timeoutMs: 5000 },
    )
      .then((snapshot) => {
        const counts =
          languageBridgeProviders.hydrateProviderSnapshot(snapshot);
        console.log(
          "[providers] hydrated snapshot reason=" +
            String(reason || "unknown") +
            " completions=" +
            counts.completions +
            " colors=" +
            counts.documentColors +
            " highlights=" +
            counts.documentHighlights +
            " definitions=" +
            counts.definitions +
            " references=" +
            counts.references +
            " implementations=" +
            counts.implementations +
            " inlay=" +
            counts.inlayHints +
            " inline=" +
            counts.inlineCompletions +
            " semTok=" +
            counts.semanticTokens,
        );
      })
      .catch((error: unknown) => {
        console.warn(
          "[providers] snapshot hydrate failed (" +
            String(reason || "unknown") +
            ")",
          error,
        );
      })
      .finally(() => {
        providerSnapshotHydratePromise = null;
      });
    return providerSnapshotHydratePromise;
  }

  function replayActiveModelLanguageAfterWbaConnect(reason: string): void {
    try {
      console.log(
        "[wba] replay active model language reason=" +
          String(reason || "unknown") +
          " path=" +
          String(currentPath || ""),
      );
      applyActiveModelLanguage(
        window,
        model,
        currentPath,
        applyLanguageToModel,
        languageFromPath,
      );
    } catch (error) {
      console.warn("[wba] replay active model language failed", error);
    }
  }

  function refreshActiveLanguageIntelligenceAfterWbaConnect(
    reason: string,
  ): void {
    const activePath = String(currentPath || "");
    if (!activePath) return;
    try {
      workbenchRuntime.wbFlushDidChangeIfReady();
    } catch (error) {
      console.warn("[wba] didChange flush failed after connect", error);
    }
    try {
      workbenchRuntime.wbFlushSymbolsIfReady();
    } catch (error) {
      console.warn("[wba] symbols flush failed after connect", error);
    }
    try {
      _syncDiagnosticsForCurrentModel(
        "wba_model_sync:" + String(reason || "unknown"),
      );
    } catch (error) {
      console.warn("[wba] diagnostic replay failed after model sync", error);
    }
    try {
      const languageId =
        model && typeof model.getLanguageId === "function"
          ? String(model.getLanguageId() || "")
          : "";
      languageBridgeProviders.fireSemanticTokensChanged(languageId || null);
    } catch (error) {
      console.warn(
        "[wba] semantic-token invalidation failed after connect",
        error,
      );
    }
    try {
      const generation = workbenchRuntime.wbCurrentGeneration();
      _bcRequestSymbols(activePath, { generation });
      workbenchRuntime.wbSchedulePostReadyStructureRefresh(
        activePath,
        generation,
        "wba_ready:" + String(reason || "unknown"),
      );
    } catch (error) {
      console.warn(
        "[wba] active language-intelligence refresh failed after connect",
        error,
      );
    }
  }

  function requestWbaActiveModelSynchronization(reason: string): void {
    wbaActiveModelSyncQueued = true;
    if (wbaActiveModelSyncPromise) return;
    if (!wbaRpcSocket?.connected || !currentPath || !model) return;

    const revision = wbaConnectionRevision;
    const syncReason = String(reason || "model_ready");
    const replay = wbaResyncPromise || Promise.resolve(null);
    wbaActiveModelSyncQueued = false;
    let deferred = false;
    let syncPromise: Promise<void>;
    syncPromise = replay
      .then(() => {
        if (revision !== wbaConnectionRevision || !wbaRpcSocket?.connected) {
          return null;
        }
        return workbenchRuntime
          .wbFlushActiveModelOpen("wba_ready:" + syncReason)
          .catch((error: unknown) => {
            console.warn(
              "[wba] active model open flush failed after connect",
              error,
            );
            return null;
          });
      })
      .then((result) => {
        if (revision !== wbaConnectionRevision || !wbaRpcSocket?.connected) {
          return;
        }
        const record =
          result && typeof result === "object"
            ? (result as Record<string, unknown>)
            : {};
        if (record.deferred === true) {
          deferred = true;
          wbaActiveModelSyncQueued = true;
          return;
        }
        return hydrateWorkbenchProviderSnapshot(syncReason).then(() => {
          if (
            revision !== wbaConnectionRevision ||
            !wbaRpcSocket?.connected
          ) {
            return;
          }
          replayActiveModelLanguageAfterWbaConnect(syncReason);
          refreshActiveLanguageIntelligenceAfterWbaConnect(syncReason);
        });
      })
      .finally(() => {
        if (wbaActiveModelSyncPromise === syncPromise) {
          wbaActiveModelSyncPromise = null;
        }
        // A model switch queued during a successful synchronization needs its
        // own pass. A deferred pass waits for the next real readiness edge.
        if (wbaActiveModelSyncQueued && !deferred) {
          requestWbaActiveModelSynchronization("queued_after_" + syncReason);
        }
      });
    wbaActiveModelSyncPromise = syncPromise;
  }

  function handleWbaSocketReadyForEditor(reason: string): void {
    const revision = ++wbaConnectionRevision;
    const replay = editorWorkbenchCall("resync", {}, { timeoutMs: 5000 })
      .catch((error: unknown) => {
        console.warn("[wba] reconnect resync failed", error);
        return null;
      });
    wbaResyncPromise = replay;
    void replay.then(() => {
      if (revision === wbaConnectionRevision) {
        requestWbaActiveModelSynchronization(reason);
        restoreCopilot();
      }
    });
  }

  function _clearEditorDecorationStateRuntime() {
    draftDecoCollection = null;
    draftDecoIds = [];
    draftZoneIds = [];
  }

  function _clearGitBaselineModelsRuntime(): void {
    try {
      if (gitHeadModel && gitHeadModel.dispose) gitHeadModel.dispose();
    } catch (_) {}
    try {
      if (gitDiskModel && gitDiskModel.dispose) gitDiskModel.dispose();
    } catch (_) {}
    gitHeadModel = null;
    gitDiskModel = null;
    lastGitBaselines = null;
  }

  function _setScrollPublisherInstalled(value: boolean): void {
    scrollPublisherInstalled = !!value;
    if (!value) {
      scrollPublisherRuntime?.dispose();
      scrollPublisherRuntime = null;
    }
  }

  function disposeDiffEditorOnly() {
    disposeDiffEditorRuntime(editorLifecycleDeps);
  }

  function disposePlainEditorOnly() {
    disposePlainEditorRuntime(editorLifecycleDeps);
  }

  function disposeGitBaselines() {
    disposeGitBaselinesRuntime(editorLifecycleDeps);
  }

  function buildMonacoOptionsFromPrefs(
    state: unknown,
  ): Record<string, unknown> {
    const result = buildMonacoOptionsFromPrefsState(
      state,
      textmateThemeOwnerRuntime
        ? textmateThemeOwnerRuntime.getThemeJsonCache()
        : {},
    );
    return { ...result, ...(copilotActive ? {
      quickSuggestions: false, suggestOnTriggerCharacters: false, inlineSuggest: inlineOptions(true),
    } : {}), wordWrap: wrap.value(currentPath, state ? result.wordWrap === 'on' : undefined) ? 'on' : 'off' };
  }

  function ensureTe2DiffTheme(): void {
    diffThemeInstalled = ensureTe2DiffThemeApplied(window, diffThemeInstalled);
  }

  var editorLifecycleDeps = buildEditorLifecycleDeps({
    overflowWidgetHost: getOverflowWidgetHost,
    isDisposed: lifetime.isDisposed,
    getMonaco: function () {
      return window.monaco || null;
    },
    getEditorContainer: getEditorContainer,
    fetchSSOTState: fetchSSOTState,
    getCachedPrefs: function () {
      return cachedPrefs;
    },
    setCachedPrefs: function (value: CachedPrefsLike | null) {
      cachedPrefs = value;
    },
    getEditor: function () {
      return editor;
    },
    setEditor: function (value: MonacoRuntimeEditorLike | null) {
      editor = value;
      bindSuggestionCommand(value);
      extensionEditorMenuRuntime?.attach(value);
      extensionEditorStateRuntime?.attach(value);
    },
    getDiffEditor: function () {
      return diffEditor;
    },
    setDiffEditor: function (value: MonacoRuntimeDiffEditorLike | null) {
      diffEditor = value;
      bindSuggestionCommand(value?.getModifiedEditor?.());
    },
    getModel: function () {
      return model;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    disposeMirrorPublisher: function () {
      return mirrorRuntime.disposeMirrorPublisher();
    },
    flushMirrorDebounce: _flushMirrorDebounce,
    setScrollPublisherInstalled: _setScrollPublisherInstalled,
    clearEditorDecorationState: _clearEditorDecorationStateRuntime,
    clearGitBaselineModels: _clearGitBaselineModelsRuntime,
    buildMonacoOptionsFromPrefs: buildMonacoOptionsFromPrefs,
    forceSemanticHighlighting: _forceSemanticHighlighting,
    installMarkerNavBindings: _installMarkerNavBindingsRuntime,
    applyMonacoTheme: applyMonacoTheme,
    ensureTouchSelection: ensureTouchSelection,
    syncReadOnlyInputMode: _syncReadOnlyInputMode,
    onEditorConfigChanged: _onEditorConfigChanged,
    updateDebug: updateDebug,
    bindEditorHostActionHooks: bindEditorHostActionHooks,
    installMirrorPublisher: installMirrorPublisher,
    installScrollPublisher: installScrollPublisher,
    requestBreadcrumbSymbols: _bcRequestSymbols,
    layoutEditors: _layoutEditors,
  }) as Parameters<typeof ensureEditorWithPrefsRuntime>[0];

  // Python projects the selected theme; the picker requests catalog metadata separately.
  const documentThemeGate = createDocumentThemeGate(
    () => editorRpcTransport.waitUntilConnected(),
    async (theme) => {
      if (!textmateThemeOwnerRuntime) throw new Error('Theme runtime is not initialized');
      await textmateThemeOwnerRuntime.applyTheme(theme);
    },
  );

  // ---------------------------------------------------------------------------
  // Semantic-token-type → TextMate-scope mapping (mirrors VS Code's
  // tokenClassificationRegistry in tokenClassificationRegistry.ts).
  // Monaco standalone's getTokenStyleMetadata() matches semantic token types
  // directly against theme rules, but themes only define TextMate scopes.
  // This bridge resolves each semantic type to the correct TextMate colour.
  // ---------------------------------------------------------------------------
  function _vscodeThemeToMonacoTheme(
    themeId: string,
    vscodeJson: unknown,
  ): unknown {
    return vscodeThemeToMonacoTheme(themeId, vscodeJson);
  }

  // ------------------------------------------------------------------
  // Workbench-owned language catalog install. This replaces the old
  // deprecated websocket language/bootstrap lane.
  // ------------------------------------------------------------------

  workbenchLanguageCatalogRuntime = createEditorWorkbenchLanguageCatalogRuntime(
    {
      getWindow: function () {
        return window;
      },
      fetchLanguageCatalog: function () {
        return editorWorkbenchCall("language_catalog", {}, { timeoutMs: 8000 });
      },
      normalizeLanguage: normalizeLanguage,
      registerVscodeLanguageId: registerVscodeLanguageId,
      mapVscodeLanguageExtensions: mapVscodeLanguageExtensions,
      mapVscodeLanguageFilenames: mapVscodeLanguageFilenames,
      applyVscodeLanguageConfiguration: applyVscodeLanguageConfiguration,
      installVscodeLanguagesLoop: installVscodeLanguagesLoop,
      finalizeVscodeLanguagesInstall: finalizeVscodeLanguagesInstall,
      installWorkbenchLanguageBridgeProviders:
        installWorkbenchLanguageBridgeProviders,
      parseJsonc: parseJsonc,
    },
  );

  textmateThemeOwnerRuntime = createEditorTextmateThemeOwnerRuntime({
    onThemeJsonLoaded: function (theme) {
      if (_languageWorkersEnabled()) textmateRuntime.applyThemeToRegistry(theme, false);
    },
    getWindow: function () {
      return window;
    },
    getDocument: function () {
      return document;
    },
    ensureTe2DiffTheme: ensureTe2DiffTheme,
    applyMonacoThemeRuntime: applyMonacoThemeRuntime,
    getSelectedTheme: () => editorRpcCall(EDITOR_RPC_METHODS.themeSelected, {}),
    vscodeThemeToMonacoTheme: _vscodeThemeToMonacoTheme,
    applyThemeToTextmateRegistry: _applyThemeToTextmateRegistry,
    getLanguageWorkersEnabled: _languageWorkersEnabled,
    normalizeLanguage: normalizeLanguage,
    languageFromPath: languageFromPath,
    ensureWorkbenchLanguageCatalogInstalled: function () {
      return ensureWorkbenchLanguageCatalogInstalled();
    },
    ensureTextmateTokenization: function (languageId, filePath) {
      return ensureTextmateTokenization(languageId, filePath);
    },
    installWorkbenchLanguageBridgeProviders:
      installWorkbenchLanguageBridgeProviders,
  });

  async function ensureWorkbenchLanguageCatalogInstalled(): Promise<boolean> {
    if (_languageWorkersEnabled()) return false;
    return workbenchLanguageCatalogRuntime
      ? workbenchLanguageCatalogRuntime.ensureWorkbenchLanguageCatalogInstalled()
      : false;
  }

  async function applyMonacoTheme(themeKey: string): Promise<void> {
    try {
      await documentThemeGate.apply(themeKey);
    } catch (error) {
      emitToHost('editor_notify', { message: 'Theme could not be loaded: ' + String(error) });
      throw error;
    }
  }

  function emitToHost(
    eventName: string,
    payload: Record<string, unknown>,
  ): boolean {
    const controlResponse = publishEditorControlResponse(editorRpcTransport, eventName, payload);
    if (controlResponse !== null) return controlResponse;
    const eventMethodMap: Record<string, string> = {
      editor_cache_state: EDITOR_RPC_METHODS.cacheStatePublish,
      editor_draft_state: EDITOR_RPC_METHODS.draftStatePublish,
      editor_notify: EDITOR_RPC_METHODS.notifyPublish,
      editor_ready: EDITOR_RPC_METHODS.readyPublish,
      "editor:iframe_ready": EDITOR_RPC_METHODS.readyPublish,
      editor_diagnostics_counts: EDITOR_RPC_METHODS.diagnosticsCountsPublish,
      editor_issues_dump_response: EDITOR_RPC_METHODS.issuesDumpResponse,
    };
    const method = eventMethodMap[eventName];
    if (!method) return false;
    return editorRpcNotify(method, payload);
  }

  function emitModelReady(
    payload: EditorModelReadyPayloadLike | null | undefined,
  ): boolean {
    if (!payload || !payload.path || !isEditorRpcConnected()) return false;
    const generation =
      typeof payload.generation === "number" &&
      Number.isFinite(payload.generation)
        ? String(payload.generation)
        : "-";
    const syncKey = String(payload.path) + "::" + generation;
    if (lastModelReadySyncKey === syncKey) return false;
    lastModelReadySyncKey = syncKey;
    try {
      editorRpcNotify(EDITOR_RPC_METHODS.modelReady, {
        path: String(payload.path),
        languageId: String(payload.languageId || ""),
        generation: payload.generation,
        request_id: payload.request_id ? String(payload.request_id) : "",
        source: payload.source ? String(payload.source) : "",
      });
      console.log("[model_ready] emit", {
        path: String(payload.path),
        generation,
        source: payload.source ? String(payload.source) : "",
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  function requestGitBaselines(opts?: {
    immediate?: boolean;
    reason?: string;
  }): boolean {
    return prefRuntime.requestGitBaselines(opts);
  }

  var gitBaselineRuntimeDeps = buildGitBaselineRuntimeDeps({
    getMonaco: function () {
      return window.monaco || null;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    getEditor: function () {
      return editor;
    },
    getDiffEditor: function () {
      return diffEditor;
    },
    getModel: function () {
      return model;
    },
    getGitHeadModel: function () {
      return gitHeadModel;
    },
    setGitHeadModel: function (value: MonacoRuntimeModelLike | null) {
      gitHeadModel = value;
    },
    getGitDiskModel: function () {
      return gitDiskModel;
    },
    setGitDiskModel: function (value: MonacoRuntimeModelLike | null) {
      gitDiskModel = value;
    },
    getLastLocalEditAt: function () {
      return lastLocalEditAt;
    },
    getBaselineApplyIdleMs: function () {
      return prefRuntime.getGitBaselineApplyIdleMs();
    },
    setPendingGitBaselinePayload: function (payload: unknown) {
      prefRuntime.setPendingGitBaselinePayload(payload);
    },
    schedulePendingGitBaselineApply: function () {
      return prefRuntime.schedulePendingGitBaselineApply();
    },
    setLastGitBaselines: function (payload: Record<string, unknown> | null) {
      lastGitBaselines = payload;
    },
    getShowInlineDiffs: getShowInlineDiffs,
    getShowDraftDiffs: getShowDraftDiffs,
    getShowDraftInsertions: function () {
      return prefRuntime.getShowDraftInsertions();
    },
    disposeGitBaselines: disposeGitBaselines,
    ensurePlainEditorWithPrefs: ensurePlainEditorWithPrefs,
    ensureDiffEditorWithPrefs: ensureDiffEditorWithPrefs,
    languageFromPath: languageFromPath,
    applyLineNumberSizing: applyLineNumberSizing,
    layoutEditors: _layoutEditors,
    installDraftZoneOrderingHook: _installDraftZoneOrderingHook,
    reapplyDraftZones: reapplyDraftZones,
    requestDraftDiff: requestDraftDiff,
    ensureTouchSelection: ensureTouchSelection,
    setDebugGit: setDebugGit,
    setDebugFlags: setDebugFlags,
  }) as Parameters<typeof applyGitBaselinesRuntime>[0];

  function applyGitBaselines(payload: unknown): void {
    applyGitBaselinesRuntime(
      gitBaselineRuntimeDeps,
      payload as Parameters<typeof applyGitBaselinesRuntime>[1],
    );
  }

  async function fetchSSOTState() {
    return await editorRpcCall("editor.preferences.get", {});
  }

  async function ensureDocumentTheme(): Promise<void> {
    await editorRpcTransport.waitUntilConnected();
    if (!cachedPrefs) {
      const snapshot = await fetchSSOTState();
      if (!cachedPrefs) cachedPrefs = snapshot as CachedPrefsLike;
    }
    // Preferences may advance while resources load. Recheck before releasing
    // boot, replay or open transactions to create/attach a model.
    while (true) {
      const theme = themeFromPrefs(cachedPrefs) || 'github-dark-default';
      await applyMonacoTheme(theme);
      if ((themeFromPrefs(cachedPrefs) || 'github-dark-default') === theme) return;
    }
  }

  async function ensureEditorWithPrefs() {
    await ensureDocumentTheme();
    const result = await ensureEditorWithPrefsRuntime(editorLifecycleDeps);
    keyboardRuntime.bindEditor();
    return result;
  }

  function ensurePlainEditorWithPrefs() {
    const result = ensurePlainEditorWithPrefsRuntime(editorLifecycleDeps);
    keyboardRuntime.bindEditor();
    return result;
  }

  function ensureDiffEditorWithPrefs() {
    const result = ensureDiffEditorWithPrefsRuntime(editorLifecycleDeps);
    keyboardRuntime.bindEditor();
    return result;
  }

  // Force-flush the mirror/didChange debounce so the ext host has the latest
  // document content before we make an RPC call (e.g., completions).
  function _flushMirrorDebounce() {
    mirrorRuntime.flushMirrorDebounce();
  }

  function installMirrorPublisher() {
    mirrorRuntime.installMirrorPublisher();
  }

  var draftDiffRuntimeDeps = buildDraftDiffRuntimeDeps({
    getCurrentPath: function () {
      return currentPath;
    },
    getEditor: function () {
      return editor;
    },
    getDiffEditor: function () {
      return diffEditor;
    },
    getModel: function () {
      return model;
    },
    getMonaco: function () {
      return monaco;
    },
    getDocument: function () {
      return document;
    },
    getShowDraftDiffs: getShowDraftDiffs,
    getShowDraftInsertions: function () {
      return prefRuntime.getShowDraftInsertions();
    },
    getShowInlineDiffs: getShowInlineDiffs,
    clearDraftDiffDecorations: clearDraftDiffDecorations,
    clearDraftDiffZones: clearDraftDiffZones,
    setDebugDraft: setDebugDraft,
    applyEditorTypography: applyEditorTypography,
    getDraftDecoCollection: function () {
      return draftDecoCollection;
    },
    setDraftDecoCollection: function (value: unknown) {
      draftDecoCollection = value;
    },
    getDraftDecoIds: function () {
      return draftDecoIds;
    },
    setDraftDecoIds: function (value: unknown[]) {
      draftDecoIds = isUnknownArray(value) ? value : [];
    },
    setDraftZoneIds: function (value: unknown[]) {
      draftZoneIds = isUnknownArray(value) ? value : [];
    },
    getLastDraftZones: function () {
      return lastDraftZones;
    },
    setLastDraftZones: function (
      value: Array<{ after: number; text: string; lines: number }> | null,
    ) {
      lastDraftZones = value;
    },
    getIsApplyingDraftZones: function () {
      return isApplyingDraftZones;
    },
    setIsApplyingDraftZones: function (value: boolean) {
      isApplyingDraftZones = !!value;
    },
    getIgnoreNextModifiedViewZonesEvent: function () {
      return _ignoreNextModifiedViewZonesEvent;
    },
    setIgnoreNextModifiedViewZonesEvent: function (value: boolean) {
      _ignoreNextModifiedViewZonesEvent = !!value;
    },
    getReapplyDraftZonesScheduled: function () {
      return _reapplyDraftZonesScheduled;
    },
    setReapplyDraftZonesScheduled: function (value: boolean) {
      _reapplyDraftZonesScheduled = !!value;
    },
    schedule: function (callback: () => void, delayMs: number) {
      return _setTimeoutBound(callback, delayMs);
    },
  }) as Parameters<typeof applyDraftZonesRuntime>[0];

  function clearDraftDiffDecorations(): void {
    var next = clearDraftDiffDecorationsState({
      clearZonesFn: clearDraftDiffZones,
      draftDecoCollection: draftDecoCollection as { clear?(): void } | null,
      editor: editor,
      draftDecoIds: draftDecoIds,
      setDebugDraftFn: function (value: string | null) {
        setDebugDraft(value || "");
      },
    });
    draftDecoIds = next.draftDecoIds;
    lastDraftZones = next.lastDraftZones;
  }

  function clearActiveModel(reason: string): void {
    clearSymbolTargetHighlight();
    const previousModel = model;
    model = null;
    currentPath = null;
    baseSha256 = null;
    lastContentSha256 = null;
    openTransactionStore.activeOpenTransaction = null;
    try {
      mirrorRuntime.disposeMirrorPublisher();
    } catch (_) {}
    _setScrollPublisherInstalled(false);
    try {
      _clearDiagnosticsForLeavingModel(reason || "ssot_empty");
    } catch (_) {}
    try {
      clearDraftDiffDecorations();
    } catch (_) {}
    try {
      disposeGitBaselines();
    } catch (_) {}
    try {
      if (diffEditor) ensurePlainEditorWithPrefs();
    } catch (_) {}
    try {
      if (editor && typeof editor.setModel === "function") editor.setModel(null);
    } catch (_) {}
    try {
      if (previousModel && typeof previousModel.dispose === "function") {
        releaseWorkingModel(previousModel);
      }
    } catch (_) {}
    try {
      _wbBumpGeneration(null, reason || "ssot_empty");
    } catch (_) {}
    try {
      bcUpdatePath(null, true);
    } catch (_) {}
  }

  function clearDraftDiffZones(): void {
    draftZoneIds = clearDraftDiffZonesState(editor, draftZoneIds);
  }

  function applyDraftZones(
    zones:
      | Array<{ after: number; text: string; lines: number }>
      | null
      | undefined,
  ): void {
    applyDraftZonesRuntime(draftDiffRuntimeDeps, zones);
  }

  function reapplyDraftZones(): void {
    reapplyDraftZonesRuntime(draftDiffRuntimeDeps);
  }

  function _installDraftZoneOrderingHook(): void {
    installDraftZoneOrderingHookRuntime(draftDiffRuntimeDeps);
  }

  function _ensureDraftDecoCollection(): unknown {
    return ensureDraftDecoCollectionRuntime(draftDiffRuntimeDeps);
  }

  function applyDraftDiffDecorations(payload: unknown): void {
    applyDraftDiffDecorationsRuntime(
      draftDiffRuntimeDeps,
      payload as Parameters<typeof applyDraftDiffDecorationsRuntime>[1],
    );
  }

  function requestDraftDiff(reason: string): boolean {
    return draftDiffRequestRuntime.requestDraftDiff(reason);
  }

  var openTransactionDeps = buildOpenTransactionDeps({
    getWindow: function () {
      return window;
    },
    getCurrentPath: function () {
      return currentPath;
    },
    setCurrentPath: function (path: string | null) {
      currentPath = path;
      refreshWrap(true);
    },
    getBaseSha256: function () {
      return baseSha256;
    },
    setBaseSha256: function (value: string | null) {
      baseSha256 = value;
    },
    getLastContentSha256: function () {
      return lastContentSha256;
    },
    setLastContentSha256: function (value: string | null) {
      lastContentSha256 = value;
    },
    getEditor: function () {
      return editor;
    },
    getDiffEditor: function () {
      return diffEditor;
    },
    getModel: function () {
      return model;
    },
    setModel: function (nextModel: MonacoRuntimeModelLike | null) {
      model = nextModel;
    },
    ensureEditorWithPrefs: ensureEditorWithPrefs,
    languageFromPath: languageFromPath,
    prepareTextmateForDocument: prepareTextmateForDocument,
    monacoFileUri: function (monacoRef: unknown, path: string) {
      return monacoFileUri(
        monacoRef as MonacoRuntimeGlobal | null | undefined,
        path,
      ) as MonacoRuntimeUriLike | null;
    },
    applyLanguageToModel: applyLanguageToModel,
    createFileModel: createFileModel,
    releaseModel: releaseWorkingModel,
    flushMirrorDebounce: _flushMirrorDebounce,
    installMirrorPublisher: installMirrorPublisher,
    installScrollPublisher: installScrollPublisher,
    flushScrollState: function () {
      return scrollPublisherRuntime?.flush() || false;
    },
    applyLineNumberSizing: applyLineNumberSizing,
    ensureTouchSelection: ensureTouchSelection,
    syncDiagnosticsForCurrentModel: function (reason: string) {
      _syncDiagnosticsForCurrentModel(reason);
    },
    syncWbaForReadyModel: requestWbaActiveModelSynchronization,
    emitToHost: emitToHost,
    emitModelReady: emitModelReady,
    requestDraftDiff: requestDraftDiff,
    clearDraftDiffDecorations: clearDraftDiffDecorations,
    requestGitBaselines: requestGitBaselines,
    clearDiagnosticsForLeavingModel: _clearDiagnosticsForLeavingModel,
    wbCurrentGeneration: _wbCurrentGeneration,
    wbBumpGeneration: _wbBumpGeneration,
    bcUpdatePath: bcUpdatePath,
    clearSymbolTargetHighlight: clearSymbolTargetHighlight,
    showSymbolTargetHighlight: function (range: Record<string, unknown>) {
      showSymbolTargetHighlight(diffEditor?.getModifiedEditor?.() ?? editor, range);
    },
    queueDidChange: _wbQueueDidChange,
    queueSymbols: _wbQueueSymbols,
    openFileFlow: _wbOpenFileFlow,
    absPathFromVscodeUri: _absPathFromVscodeUri,
    applyJumpToLine: applyJumpToLineAt,
    coercePositiveInt: coercePositiveInt,
    shouldRecreateOpenModel: function (
      monacoRef,
      monacoFileUriFn,
      targetModel,
      absPath,
    ) {
      return shouldRecreateOpenModel(
        monacoRef,
        monacoFileUriFn as never,
        targetModel as never,
        absPath,
      );
    },
    applyOpenModelTextSafely: function (
      targetModel,
      targetEditor,
      content,
      setApplyingRemote,
    ) {
      return applyOpenModelTextSafely(
        targetModel as never,
        targetEditor as never,
        content,
        setApplyingRemote,
      );
    },
    emitOpenCacheState: emitOpenCacheState,
    queueBackendWorkbenchOpen: function (payload: Record<string, unknown>) {
      return queueBackendWorkbenchOpen(payload as never);
    },
    requestAgentEditDocumentState: function (payload: Record<string, unknown>) {
      return editorRpcCall(
        EDITOR_RPC_METHODS.agentEditsDocumentStateGet,
        payload,
        { timeoutMs: 8000 },
      );
    },
    setApplyingRemote: function (value: boolean) {
      isApplyingRemote = !!value;
    },
    openTransactionStore: openTransactionStore,
  }) as Parameters<typeof runEditorOpenTransaction>[0];

  function _runEditorOpenTransaction(payload: unknown, isCurrent?: () => boolean): Promise<void> {
    return runEditorOpenTransaction(
      openTransactionDeps,
      payload as Parameters<typeof runEditorOpenTransaction>[1],
      isCurrent,
    ).then(() => {
      if (!secondaryElectron || lifetime.isDisposed() || isCurrent?.() === false) return;
      const raw = localStorage.getItem(handoffKey);
      if (!raw) return;
      const saved: unknown = JSON.parse(raw);
      if (!saved || typeof saved !== 'object' || !('path' in saved) || saved.path !== currentPath
          || !('lineNumber' in saved) || typeof saved.lineNumber !== 'number'
          || !('column' in saved) || typeof saved.column !== 'number'
          || !('top' in saved) || typeof saved.top !== 'number') return;
      const control = diffEditor?.getModifiedEditor?.() ?? editor;
      if (!control?.getModel?.()) return;
      localStorage.removeItem(handoffKey);
      control.setPosition?.({ lineNumber: saved.lineNumber, column: saved.column });
      control.setScrollTop?.(saved.top);
    });
  }

  async function waitForStartupEditorSocket(): Promise<void> {
    try {
      await editorRpcTransport.waitUntilConnected();
      return;
    } catch (error) {
      if (lifetime.isDisposed() || !(error instanceof Error) ||
          !['editor rpc socket connect error', 'editor rpc socket disconnected',
            'editor rpc connection timed out'].includes(error.message)) throw error;
      // Socket.IO already owns reconnection. Give the same socket a short
      // startup grace period without replaying any app or RPC operation.
      for (let attempt = 0; attempt < 5; attempt++) {
        await new Promise<void>((resolve, reject) => {
          const timer = lifetime.setTimeout(() => {
            removeCleanup();
            resolve();
          }, 1000);
          const removeCleanup = lifetime.addCleanup(() => {
            lifetime.clearTimeout(timer);
            reject(error);
          });
        });
        if (lifetime.isDisposed()) throw error;
        if (editorRpcTransport.isConnected()) return;
      }
      throw error;
    }
  }

  async function connectEditorSocket(): Promise<void> {
    try {
      if (editorRpcSocket) {
        if (editorRpcSocket) editorRpcTransport.attachSocket(editorRpcSocket);
        if (wbaRpcSocket) editorWbaRpcTransport.attachSocket(wbaRpcSocket);
        await waitForStartupEditorSocket();
        return;
      }
      if (!window.io) throw new Error("Socket.IO runtime is unavailable");
      editorRpcSocket = runtimeSocketConnections.own(window.io(SOCKET_IO_NAMESPACES.editorRpc, {
        ...RENDERER_SOCKET_IO_OPTIONS,
        path: SOCKET_IO_PATHS.editor,
        transports: [...APP_WORKER_SOCKET_IO_TRANSPORTS],
        query: rendererContext.socketQuery(),
        auth: { rpcCodec: RPC_CODEC_MSGPACK_GZIP_V1 },
      }) as EditorSocketLike);
      if (!_languageWorkersEnabled()) {
        wbaRpcSocket = runtimeSocketConnections.own(window.io(SOCKET_IO_NAMESPACES.wba, {
          ...RENDERER_SOCKET_IO_OPTIONS,
          // Opening before the backend baton can strand the first handshake
          // until Socket.IO's timeout. Keep document rendering independent.
          autoConnect: false,
          path: SOCKET_IO_PATHS.wba,
          transports: ["websocket"],
          query: rendererContext.socketQuery(),
          auth: { rpcCodec: RPC_CODEC_MSGPACK_V1 },
        }) as EditorSocketLike);
      }
      editorRpcTransport.attachSocket(editorRpcSocket);
      if (wbaRpcSocket) editorWbaRpcTransport.attachSocket(wbaRpcSocket);
      const connectionHandlers = registerEditorSocketConnectionHandlers(
        editorRpcSocket as Parameters<
          typeof registerEditorSocketConnectionHandlers
        >[0],
        buildSocketConnectionDeps({
          rpcNotifications: editorRpcTransport,
          onSsotSnapshot: function (hasFile: boolean) {
            // Live state supersedes the bootstrap cache before awaiting themes.
            initialBootSnapshot = null;
            initialProjectionPending = hasFile;
            resolveUsableInlineBoot();
          },
          onSsotProjectionReady: function () {
            initialProjectionPending = false;
            resolveUsableInlineBoot();
          },
          onSsotProjectionError: function (error: unknown) {
            if (initialProjectionPending) rejectInlineRuntimeBoot?.(error);
          },
          emitToHost: emitToHost,
          getCachedPrefs: function () {
            return cachedPrefs;
          },
          setCachedPrefs: function (snapshot: Record<string, unknown> | null) {
            cachedPrefs = snapshot;
          },
          getBaseSha256: function () {
            return baseSha256;
          },
          setBaseSha256: function (value: string | null) {
            baseSha256 = value;
          },
          getCurrentPath: function () {
            return currentPath;
          },
          setCurrentPath: function (value: string | null) {
            currentPath = value;
            refreshWrap(true);
          },
          clearActiveModel: clearActiveModel,
          wbBumpGeneration: _wbBumpGeneration,
          wbQueueDidChange: _wbQueueDidChange,
          wbQueueSymbols: _wbQueueSymbols,
          wbOpenFileFlow: _wbOpenFileFlow,
          bcUpdatePath: bcUpdatePath,
          ensureEditorWithPrefs: ensureEditorWithPrefs,
          getEditor: function () {
            return editor;
          },
          getDiffEditor: function () {
            return diffEditor;
          },
          getModel: function () {
            return model;
          },
          setModel: function (value: MonacoRuntimeModelLike | null) {
            model = value;
          },
          createFileModel: createFileModel,
          releaseModel: releaseWorkingModel,
          flushMirrorDebounce: _flushMirrorDebounce,
          applyLanguageToModel: applyLanguageToModel,
          installMirrorPublisher: installMirrorPublisher,
          installScrollPublisher: installScrollPublisher,
          languageFromPath: languageFromPath,
          prepareTextmateForDocument: prepareTextmateForDocument,
          monacoFileUri: function (path: string) {
            return monacoFileUri(
              window.monaco,
              path,
            ) as MonacoRuntimeUriLike | null;
          },
          setApplyingRemote: function (value: boolean) {
            isApplyingRemote = !!value;
          },
          ensureTouchSelection: ensureTouchSelection,
          getLastContentSha256: function () {
            return lastContentSha256;
          },
          setLastContentSha256: function (value: string | null) {
            lastContentSha256 = value;
          },
          updateDebug: updateDebug,
          emitModelReady: emitModelReady,
          getOpenTransactionForPath: function (path: string) {
            return getOpenTransactionForPath(openTransactionStore, path);
          },
          resolveOpenJumpPayload: function (
            tx: unknown,
            scrollLine: number | null,
            preferCursor: boolean,
          ) {
            return resolveOpenJumpPayload(
              openTransactionStore,
              currentPath,
              tx as never,
              scrollLine,
              preferCursor,
              coercePositiveInt,
            );
          },
          applyResolvedOpenJump: function (
            source: string,
            payload: unknown,
            tx: unknown,
          ) {
            applyResolvedOpenJump(
              {
                getCurrentPath: function () {
                  return currentPath;
                },
                getEditor: function () {
                  return editor as never;
                },
                getModel: function () {
                  return model as never;
                },
                absPathFromVscodeUri: _absPathFromVscodeUri,
                applyJumpToLine: function (
                  targetEditor,
                  targetModel,
                  jumpPayload,
                ) {
                  applyJumpToLineAt(targetEditor, targetModel, jumpPayload);
                },
                coercePositiveInt: coercePositiveInt,
              },
              openTransactionStore,
              source,
              payload as never,
              tx as never,
            );
          },
          requestDraftDiff: requestDraftDiff,
          clearDraftDiffDecorations: clearDraftDiffDecorations,
          requestGitBaselines: requestGitBaselines,
          requestAgentEditDocumentState: function (
            payload: Record<string, unknown>,
          ) {
            return editorRpcCall(
              EDITOR_RPC_METHODS.agentEditsDocumentStateGet,
              payload,
              { timeoutMs: 8000 },
            );
          },
          shouldDropDuplicateEditorOpen: shouldDropDuplicateEditorOpen,
          queueOpenTransaction: function (task: () => Promise<void>) {
            return queueOpenTransaction(openTransactionStore, task).then(
              function () {},
            );
          },
          runEditorOpenTransaction: function (payload: unknown, isCurrent?: () => boolean) {
            return _runEditorOpenTransaction(payload, isCurrent).then(function () {});
          },
          handleJumpToLine: function (payload: unknown) {
            handleJumpToLineEvent(editor, model, payload, applyJumpToLineAt);
          },
          buildMonacoOptionsFromPrefs: buildMonacoOptionsFromPrefs,
          applyLineNumberSizing: applyLineNumberSizing,
          applyMonacoTheme: applyMonacoTheme,
          getAutoSave: getAutoSave,
          getShowInlineDiffs: getShowInlineDiffs,
          getShowDraftDiffs: getShowDraftDiffs,
          getShowDraftInsertions: function () {
            return prefRuntime.getShowDraftInsertions();
          },
          disposeGitBaselines: disposeGitBaselines,
          ensurePlainEditorWithPrefs: ensurePlainEditorWithPrefs,
          getGitHeadModel: function () {
            return gitHeadModel;
          },
          getMonaco: function () {
            return monaco || window.monaco || {};
          },
          applyGitBaselines: applyGitBaselines,
        }) as Parameters<typeof registerEditorSocketConnectionHandlers>[1],
      );
      lifetime.addCleanup(connectionHandlers.dispose);

      registerEditorSaveMirrorSocketHandlers(
        editorRpcSocket as Parameters<
          typeof registerEditorSaveMirrorSocketHandlers
        >[0],
        buildSaveMirrorSocketDeps({
          onGuardedDraftApplied: function (path: string, content: string) {
            _wbPublishDidChange(path, content, model?.getLanguageId?.() || '', _wbCurrentGeneration());
          },
          rpcNotifications: editorRpcTransport,
          getCurrentPath: function () {
            return currentPath;
          },
          getModel: function () {
            return model;
          },
          getBaseSha256: function () {
            return baseSha256;
          },
          setBaseSha256: function (value: string | null) {
            baseSha256 = value;
          },
          getLastContentSha256: function () {
            return lastContentSha256;
          },
          setLastContentSha256: function (value: string | null) {
            lastContentSha256 = value;
          },
          getLastLocalEditAt: function () {
            return lastLocalEditAt;
          },
          getMirrorHotWindowMs: function () {
            return prefRuntime.getMirrorHotWindowMs();
          },
          setAutosaveTransitionReadOnly: function (paused: boolean) {
            uiEditorRuntime.withTransientReadOnlyChange(() => {
              editor?.updateOptions?.({ readOnly: paused || getBooleanPref(cachedPrefs, 'readOnly') });
            });
          },
          getClientInstanceId: function () {
            return rendererContext.identity.clientInstanceId;
          },
          setApplyingRemote: function (value: boolean) {
            isApplyingRemote = !!value;
          },
          applyLineNumberSizing: applyLineNumberSizing,
          emitToHost: emitToHost,
          setUnsavedTrace: _setUnsavedTrace,
          requestDraftDiff: requestDraftDiff,
          clearDraftDiffDecorations: clearDraftDiffDecorations,
          getAutoSave: getAutoSave,
          requestGitBaselines: requestGitBaselines,
          incrementMirrorState: function (metric: string) {
            debugRuntime.incrementMirrorState(metric);
          },
          syncMirrorDebug: _syncMirrorDebug,
        }) as Parameters<typeof registerEditorSaveMirrorSocketHandlers>[1],
      );

      registerEditorRuntimeSocketHandlers(
        editorRpcSocket as Parameters<
          typeof registerEditorRuntimeSocketHandlers
        >[0],
        buildRuntimeSocketDeps({
          rpcNotifications: editorRpcTransport,
          getCurrentPath: function () {
            return currentPath;
          },
          getDraftDiffRequestId: function () {
            return draftDiffRequestRuntime.getDraftDiffRequestId();
          },
          applyDraftDiffDecorations: applyDraftDiffDecorations,
          getMonaco: function () {
            return monaco;
          },
          getModel: function () {
            return model;
          },
          emitToHost: emitToHost,
          getEditor: function () {
            return editor;
          },
          getDocument: function () {
            return document;
          },
          rpcCall: editorRpcCall,
          schedule: function (callback, delayMs) {
            return _setTimeoutBound(callback, delayMs);
          },
          reapplyCodeInspectorHighlights: function () {
            codeInspectorRuntime?.reapplyHighlights();
          },
          clearCodeInspectorHighlights: function () {
            codeInspectorRuntime?.clearHighlights();
          },
          runIssuesCommand: runIssuesCommand,
          runFindCommand: runFindCommand,
          runEditCommand(_target, command) {
            if (command === 'editor.copilotAccount') { void checkCopilotAccount(); return true; }
            if (command === 'editor.toggleSuggestionMode') {
              void toggleCopilot();
              return true;
            }
            return runEditCommand(diffEditor?.getModifiedEditor?.() ?? editor, command);
          },
        }) as Parameters<typeof registerEditorRuntimeSocketHandlers>[1],
      );

      registerEditorWbaRuntimeHandlers(editorWbaRpcTransport, {
        onQuickFixProvidersChanged: () => quickFixes?.changed(),
        onDocumentSymbolsProviderRegistered(language) {
          if (currentPath && model?.getLanguageId?.() === language) {
            breadcrumbRuntime.requestSymbols(currentPath, { reason: "provider_registered" });
          }
        },
        getCurrentPath: function () {
          return currentPath;
        },
        getModel: function () {
          return model;
        },
        absPathFromVscodeUri: _absPathFromVscodeUri,
        applyDiagnosticsUpdate: _applyDiagnosticsUpdate,
        languageBridge: languageBridge,
        registerSemanticTokensWithLegend: _registerSemanticTokensWithLegend,
        fireSemanticTokensChanged:
          languageBridgeProviders.fireSemanticTokensChanged,
        cacheCompletionProviderRegistration:
          languageBridgeProviders.cacheCompletionProviderRegistration,
        cacheDocumentColorProviderRegistration:
          languageBridgeProviders.cacheDocumentColorProviderRegistration,
        cacheInlayHintsProviderRegistration:
          languageBridgeProviders.cacheInlayHintsProviderRegistration,
        cacheInlineCompletionProviderRegistration:
          languageBridgeProviders.cacheInlineCompletionProviderRegistration,
        cacheLanguageProviderRegistration:
          languageBridgeProviders.cacheLanguageProviderRegistration,
        resetDynamicProviderCaches: (reason?: string) => {
          hoverCommands?.reset();
          quickFixes?.reset();
          languageBridgeProviders.resetDynamicProviderCaches(reason);
        },
        onWorkspaceSwitchedAck: function (event) {
          const win = rendererContext.readiness;
          const project =
            typeof event.workspaceFolder === "string"
              ? event.workspaceFolder
              : typeof event.to === "string"
                ? event.to
                : null;
          if (project && project !== win.__te2AdapterProject) {
            disableCopilot();
            indicator.account('unknown');
          }
          win.__te2AdapterReady = event.readyForDocumentOpen === true;
          if (project) win.__te2AdapterProject = project;
          if (event.readyForDocumentOpen === true) {
            win.__te2ProjectSwitchInProgress = false;
            restoreCopilot();
            try {
              workbenchRuntime.wbEndProjectSwitch(event);
            } catch (_) {}
          }
        },
        notifyExtensionMessage: function (event) {
          const message =
            typeof event.message === "string"
              ? event.message
              : "Extension message";
          if (!editorRpcNotify(EDITOR_RPC_METHODS.notifyPublish, { message })) {
            console.warn("[extension-message]", message);
          }
        },
        handleEditorOperation: function (event) {
          void extensionNavigationRuntime.handle(event);
        },
      });

      if (wbaRpcSocket && typeof wbaRpcSocket.on === "function") {
        runtimeSocketListeners.listen(wbaRpcSocket, "connect", () => {
          refreshExtensionContributions();
          console.log("[wba] socket connected");
          indicator.account('unknown');
          notifyExtensionActivityBridgeReady();
          void extensionEditorMenuRuntime?.refresh("wba_connect");
          handleWbaSocketReadyForEditor("wba_socket_connect");
        });
        runtimeSocketListeners.listen(wbaRpcSocket, "disconnect", () => {
          console.warn("[wba] socket disconnected");
          cancelCopilotFlow();
          indicator.account('unavailable');
          if (copilotActive) applySuggestionMode(false);
          wbaConnectionRevision += 1;
          hoverCommands?.reset();
          quickFixes?.reset();
          wbaResyncPromise = null;
          wbaActiveModelSyncQueued = true;
        });
      }

      // Cover a readiness snapshot received before socket construction too;
      // later snapshots/events use onAdapterReady above. No polling is needed.
      if (rendererContext.readiness.__te2AdapterReady) {
        wbaRpcSocket?.connect();
      }

      // Socket construction is not connection readiness. Cold native clients
      // must finish their own authenticated editor handshake before any RPC-backed
      // theme, grammar, or document operation can run.
      await waitForStartupEditorSocket();
    } catch (e) {
      console.warn("[Monaco] socket connect failed", e);
      throw e instanceof Error ? e : new Error(String(e));
    }
  }

  function installScrollPublisher(): void {
    breadcrumbRuntime.bindEditor();
    if (scrollPublisherRuntime) return;
    scrollPublisherRuntime = installScrollPublisherRuntime({
      getEditor: function () {
        return editor;
      },
      getCurrentPath: function () {
        return currentPath;
      },
      getModel: function () {
        return model;
      },
      canInstall: function () {
        return canInstallScrollPublisher(editor, scrollPublisherInstalled);
      },
      setInstalled: function (value: boolean) {
        scrollPublisherInstalled = !!value;
      },
      buildScrollStatePayload: function () {
        let activePath: string | null = null;
        try {
          const activeModel = editor?.getModel?.() || model;
          const uri = activeModel?.uri?.toString?.();
          activePath = uri ? _absPathFromVscodeUri(String(uri)) : null;
        } catch (_) {}
        return buildScrollStatePayload(editor, activePath);
      },
      updateBreadcrumbCursor: bcUpdateCursor,
      notifyEditorRpc: function (method, payload) {
        return editorRpcNotify(method, payload);
      },
      shouldSendImmediately: shouldSendScrollImmediately,
      clearScheduledSend: _clearTimeoutBound,
      scheduleSend: function (callback: () => void, delayMs: number) {
        return scheduleScrollSend(_setTimeoutBound, callback, delayMs);
      },
    } as Parameters<typeof installScrollPublisherRuntime>[0]);
  }

  // No host↔frame postMessage bridge: editor runtime communication uses /rpc/editor.

  function bcInit() {
    breadcrumbRuntime.init();
  }

  function bcUpdatePath(
    absPath: string | null | undefined,
    deferSymbols?: boolean,
  ): void {
    breadcrumbRuntime.updatePath(absPath, deferSymbols);
  }

  function _bcRequestSymbols(
    absPath: string,
    opts?: { generation?: number; fromQueue?: boolean },
  ): void {
    breadcrumbRuntime.requestSymbols(absPath, opts);
  }

  function bcUpdateCursor(line?: number): void {
    breadcrumbRuntime.updateCursor(line);
  }

  function connectEditorHostActions() {
    editorHostActionRuntime.connect();
  }

  /** Call after editor/diffEditor is created to bind Ctrl+S and focus relay. */
  function bindEditorHostActionHooks() {
    editorHostActionRuntime.bindEditorHooks();
  }

  function initialBootDocumentPath(): string {
    const snapshot = initialBootSnapshot && typeof initialBootSnapshot === 'object'
      ? initialBootSnapshot as Record<string, unknown>
      : null;
    const editorSsot = snapshot?.editor_ssot && typeof snapshot.editor_ssot === 'object'
      ? snapshot.editor_ssot as Record<string, unknown>
      : null;
    const hostState = snapshot?.host_state && typeof snapshot.host_state === 'object'
      ? snapshot.host_state as Record<string, unknown>
      : null;
    const file = editorSsot?.file && typeof editorSsot.file === 'object'
      ? editorSsot.file as Record<string, unknown>
      : null;
    for (const value of [file?.path, editorSsot?.currentPath, hostState?.currentPath, hostState?.lastFile]) {
      if (typeof value === 'string' && value.trim()) return value;
    }
    return '';
  }

  async function bootMonaco() {
    await bootMonacoRuntime(
      buildBootMonacoRuntimeDeps({
        isDisposed: lifetime.isDisposed,
        getWindow: function () {
          return window;
        },
        getApiBase: function () {
          return apiBase;
        },
        getBootSnapshot: function () {
          return initialBootSnapshot;
        },
        getCachedPrefs: function () {
          return cachedPrefs;
        },
        languageWorkersEnabled: _languageWorkersEnabled,
        getWorkerLogOnce: function () {
          return _workerLogOnce;
        },
        ensureTe2DiffTheme: ensureTe2DiffTheme,
        ensureDocumentTheme: ensureDocumentTheme,
        ensureDocumentSyntax: async function () {
          if (_languageWorkersEnabled() || window.__debugDisableTextmate) return;
          const path = initialBootDocumentPath();
          if (path) {
            await prepareTextmateForDocument(path);
          } else {
            // A live SSOT may have displaced the boot snapshot; keep its
            // extension/filename mappings ready before any model can mount.
            await textmateRuntime.refreshVscodeGrammarIndex();
          }
        },
        ensureEditorWithPrefs: ensureEditorWithPrefs,
        getActiveModelTrace: function () {
          if (!model) return null;
          return {
            uri: String(model.uri || '').slice(-160),
            language: model.getLanguageId?.() || '',
            version: model.getVersionId?.() || 0,
            lines: model.getLineCount?.() || 0,
          };
        },
        applyBootSnapshot: applyBootSnapshot,
        ensureWorkbenchLanguageCatalogInstalled:
          ensureWorkbenchLanguageCatalogInstalled,
        installWorkbenchLanguageBridgeProviders:
          installWorkbenchLanguageBridgeProviders,
        applyActiveModelLanguage: function () {
          applyActiveModelLanguage(
            window,
            model,
            currentPath,
            applyLanguageToModel,
            languageFromPath,
          );
        },
        collectBootLanguageIds: function (monacoRef) {
          return collectBootLanguageIds(monacoRef);
        },
        warnIfPlaintextOnlyLanguages: warnIfPlaintextOnlyLanguages,
        connectEditorSocket: connectEditorSocket,
        connectEditorHostActions: connectEditorHostActions,
        emitToHost: emitToHost,
        updateDebug: updateDebug,
        onReady: function () {
          lifetime.addCleanup(acquireSnippetSyntaxProvider(textmateRuntime.tokenizeSnippet));
          inlineRuntimeReady = true;
          resolveUsableInlineBoot();
        },
        onError: function (error) {
          rejectInlineRuntimeBoot?.(error);
        },
      }) as Parameters<typeof bootMonacoRuntime>[0],
    );
  }

  updateDebug("boot=init");
  bcInit();
  void bootMonaco().catch((error: unknown) => rejectInlineRuntimeBoot?.(error));
  return { ready, dispose: () => lifetime.dispose() };
}
