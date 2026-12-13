import { isUnknownArray } from '../protocol/value-types.ts';
import crypto from "node:crypto";
import { editorProperties } from "../extensions/editor-state.ts";
import { QuickFixService } from '../extensions/intelligence/code-actions.ts';
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { completionTrace } from "../server/runtime-debug.ts";
import { CompletionWarmup, warmCompletionProvider, type CompletionWarmupDocument } from "../extensions/intelligence/completion-warmup.ts";

// ╔═══════════════════════════════════════════════════════════════════════╗
// ║  DO NOT HARDCODE CONFIGURATION VALUES IN THIS FILE.                   ║
// ║  All extension / editor settings belong in User/settings.json         ║
// ║  (managed by the extension registry gate or the Custom Settings       ║
// ║  UI).  The adapter reads that file and relays it to the extension     ║
// ║  host.  No agent may add hardcoded config overrides here without      ║
// ║  the user's explicit, expressed permission.                           ║
// ╚═══════════════════════════════════════════════════════════════════════╝

import { VSBuffer } from "../../vscode_oss_runtime/base/common/buffer.mjs";
import { NodeSocketFactory } from "../../vscode_oss_runtime/platform/remote/browser/browserSocketFactory.mjs";
import {
  ConnectionType,
  connectToRemoteAgent,
  createNoopSignService,
} from "../../vscode_oss_runtime/platform/remote/common/remoteAgentConnection.mjs";
import { IpcPromiseClient } from "../../vscode_oss_runtime/base/parts/ipc/common/ipc.mjs";
import {
  decodeExtHostRpc,
  encodeExtRequestJsonArgs,
  encodeExtRequestMixedArgs,
  isTerminalExtReply,
} from "../protocol/wire-encoding.ts";
import type { DecodedExtHostRpc } from "../protocol/wire-encoding";
import { loadRpcIds } from "../protocol/rpc-ids.ts";
import { PendingExtRequestOwner } from "../protocol/pending-requests.ts";
import {
  handleExtHostReply,
  handleExtHostRequest,
} from "../protocol/ext-host-dispatch.ts";
import {
  buildConfigurationInitData,
  resolveWatcherExcludes,
  buildSettingsSchema,
  extractExtensionConfigDefaults,
  getVirtualVscodeContent,
  readVirtualVscodeUriBuffer,
  statVirtualVscodeUri,
} from "./configuration.ts";
import {
  connectManagementSession,
  discoverServerRootPath as discoverWorkbenchServerRootPath,
  commitFromServerRootPath as commitFromWorkbenchServerRootPath,
  loadProductVersionFromAppRoot as loadWorkbenchProductVersion,
} from "./management.ts";
import { connectExtensionHostSession } from "./extension-host.ts";
import {
  fsPathFromUri as fsPathFromLocalUri,
  provideTextDocumentContent as provideLocalTextDocumentContent,
  readLocalUriBuffer as readLocalDocumentBuffer,
  statLocalUri as statLocalDocumentUri,
  statPayloadFromFsStats as buildFsStatPayload,
  tryOpenDocument as openLocalDocument,
  uriForPath as buildUriForPath,
  uriObjToStringSafe as stringifyUriSafe,
} from "./document-content.ts";
import {
  createCompletionRuntime,
  createCodeNavigationRuntime,
  createConfigurationRuntime,
  createDocumentColorRuntime,
  createDocumentContentRuntime,
  createDocumentFeatureRuntime,
  createExtensionCatalogRuntime,
  createExtensionHostRuntime,
  createExtHostDispatchRuntime,
  createInlayHintsRuntime,
  createInlineCompletionRuntime,
  createManagementRuntime,
  createSemanticTokensRuntime,
  createTransportRuntime,
  createWorkspaceLifecycleRuntime,
} from "./runtime-adapters.ts";
import type { RuntimeBuilderState } from "./runtime-adapters";
import {
  allocExtReqId,
  createExtPending,
  disconnectSession,
  sendExt,
  sendExtAwaitTerminalReply,
  sendExtMixed,
  sendExtPending,
  trackExtSent,
} from "./transport-session.ts";
import type {
  TransportPendingOptions,
  TransportRuntime,
} from "./transport-session";
import type {
  ConfigurationRuntime,
  RawExtensionConfigDefaults,
} from "./configuration";
import type {
  DocumentContentRuntime,
  LocalFsStatsLike,
} from "./document-content";
import type { ExtensionHostRuntime } from "./extension-host";
import type { ManagementRuntime } from "./management";
import type {
  DidChangeOptions,
  LifecycleRuntime,
} from "../workspace/lifecycle";
import type { ExtHostInitOptions } from "../extensions/catalog";
import type { ProviderKind } from "../extensions/provider-registry";
import { DiagnosticsSnapshotStore } from "../extensions/intelligence/diagnostics-snapshot.ts";
import { semanticTextFingerprint } from "../extensions/intelligence/semantic-token-projections.ts";
import {
  buildExtensionsSnapshot,
  buildExtHostInitData,
  buildLanguageCatalog,
  extensionIdentifierFrom,
  sanitizeExtensionForInit,
  scanExtensionsFromDisk,
  workspaceFromFolder,
} from "../extensions/catalog.ts";
import { ProviderRegistry } from "../extensions/provider-registry.ts";
import { ExtensionActivityRuntime } from "../extensions/activity-runtime.ts";
import { ExtensionActivationRuntime } from "../extensions/activation-runtime.ts";
import { ExtensionCommandRuntime } from "../extensions/command-runtime.ts";
import { ExtensionEditorNavigationRuntime } from "../extensions/editor-navigation-runtime.ts";
import { ExtensionMementoStore } from "../extensions/extension-storage.ts";
import { ExtensionLanguageResolver } from "../extensions/language-resolver.ts";
import { WebviewRuntime } from "../extensions/webview-runtime.ts";
import {
  CallHierarchySessionStore,
  prepareCallHierarchy,
  provideDocumentHighlights,
  provideDefinitions,
  provideImplementations,
  provideIncomingCalls,
  provideOutgoingCalls,
  provideReferences,
  releaseCallHierarchy,
} from "../extensions/intelligence/code-navigation.ts";
import {
  provideCompletions,
  synchronizeCompletionText,
} from "../extensions/intelligence/completions.ts";
import {
  provideColorPresentations,
  provideDocumentColors,
} from "../extensions/intelligence/document-colors.ts";
import {
  provideInlayHints,
  releaseInlayHints,
  resolveInlayHint,
} from "../extensions/intelligence/inlay-hints.ts";
import {
  freeInlineCompletions,
  handleInlineCompletionDidShow,
  provideInlineCompletions,
} from "../extensions/intelligence/inline-completions.ts";
import {
  provideHover,
  provideHoverSingle,
} from "../extensions/intelligence/hover.ts";
import {
  getSemanticTokensLegend as loadSemanticTokensLegend,
  parseSemanticTokensDto,
  parseSemanticTokensReply,
  provideSemanticTokens,
  provideSemanticTokensRange,
  provideSemanticTokensSingle,
} from "../extensions/intelligence/semantic-tokens.ts";
import {
  SemanticTokenProjectionManager,
  type SemanticProjectionDocument,
} from "../extensions/intelligence/semantic-token-projections.ts";
import {
  provideDocumentSymbols,
  provideDocumentSymbolsSingle,
  provideFoldingRanges,
  provideFoldingRangesSingle,
} from "../extensions/intelligence/structure.ts";
import {
  didChange as applyDidChange,
  openFile as openWorkbenchFile,
  resubscribeWatcher as resubscribeWorkbenchWatcher,
  setupFileWatcher as setupWorkbenchWatcher,
  switchWorkspace as switchWorkbenchWorkspace,
} from "../workspace/lifecycle.ts";
import { WorkbenchDocumentRegistry } from "../workspace/document-registry.ts";
import { checkWorkspaceContains } from "../workspace/workspace-contains.ts";
import { searchWorkspaceFiles } from "../workspace/file-search.ts";
import { ClientOperationGate } from "./client-operation-gate.ts";

type WorkbenchEventSink = (payload: Record<string, unknown>) => void;
type MgmtIpcLike = NonNullable<ManagementRuntime["refs"]["mgmtIpc"]>;
type MgmtSessionLike = ManagementRuntime["refs"]["mgmt"];
type ExtSessionLike = ExtensionHostRuntime["refs"]["ext"];
type WatchSubscriptionLike = LifecycleRuntime["watcher"]["fsWatcherSub"];
type ExtHandshakeState = ExtensionHostRuntime["refs"]["extHandshake"];
type ExtTraceState = ExtensionHostRuntime["refs"]["extMsgTrace"];

function _hts() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}.${String(d.getMilliseconds()).padStart(3, "0")}`;
}
const DEFAULT_CODE_SERVER_SOCKET_PATH =
  String(process.env.TE2_CODE_SERVER_SOCKET ?? "").trim() || null;
const DEFAULT_CODE_SERVER_HTTP =
  process.env.TE2_CODE_SERVER_HTTP ?? "http://localhost";
const DEFAULT_REMOTE_AUTHORITY =
  process.env.TE2_REMOTE_AUTHORITY ?? "localhost";
const DEBUG_METRICS = String(process.env.TE2_DEBUG_METRICS || "") === "1";
const INIT_SIZE_PROFILE =
  String(process.env.TE2_INIT_SIZE_PROFILE || "") === "1";
const INIT_SIZE_MAX_ITEMS = Number(
  process.env.TE2_INIT_SIZE_MAX_ITEMS ?? "500",
);
const EXT_EXCLUDE_IDS = String(process.env.TE2_EXT_EXCLUDE_IDS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const REPLY_DROP_METHODS = new Set(
  String(process.env.TE2_REPLY_DROP_METHODS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
const REPLY_EMPTY_METHODS = new Set(
  String(process.env.TE2_REPLY_EMPTY_METHODS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
const REPLY_NULL_METHODS = new Set(
  String(process.env.TE2_REPLY_NULL_METHODS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
const PARSE_ALL_ARGS = String(process.env.TE2_PARSE_ALL_ARGS || "") === "1";
const PARSE_ARGS_ONLY_METHODS = new Set<string>([
  "$unregister",
  // Provider registration + minimal main-thread contract methods.
  "$registerHoverProvider",
  "$registerDocumentSymbolProvider",
  "$registerCompletionsProvider",
  "$registerInlayHintsProvider",
  "$registerInlineCompletionsSupport",
  "$registerDocumentSemanticTokensProvider",
  "$registerDocumentRangeSemanticTokensProvider",
  "$registerDocumentColorProvider",
  "$registerDocumentHighlightProvider",
  "$emitDocumentSemanticTokensEvent",
  "$emitDocumentRangeSemanticTokensEvent",
  "$registerDocumentLinkProvider",
  "$registerCodeActionSupport",
  "$registerCodeLensesProvider",
  "$registerFoldingRangeProvider",
  "$registerSignatureHelpProvider",
  "$registerDefinitionSupport",
  "$registerTypeDefinitionProvider",
  "$registerImplementationSupport",
  "$registerReferenceSupport",
  "$registerCallHierarchyProvider",
  "$registerWorkspaceSymbolProvider",
  "$registerRenameProvider",
  "$registerDocumentFormattingSupport",
  "$registerDocumentRangeFormattingSupport",
  "$registerOnTypeFormattingSupport",

  // Webview view registration, content, and presentation contract.
  "$registerWebviewViewProvider",
  "$unregisterWebviewViewProvider",
  "$setWebviewViewTitle",
  "$setWebviewViewDescription",
  "$setWebviewViewBadge",
  "$show",
  "$setHtml",
  "$setOptions",
  "$postMessage",

  // Extension commands, messages, and webview panels.
  "$registerCommand",
  "$unregisterCommand",
  "$fireCommandActivationEvent",
  "$getCommands",
  "$executeCommand",
  "$showMessage",
  "$createWebviewPanel",
  "$disposeWebview",
  "$setTitle",
  "$setIconPath",
  "$registerSerializer",
  "$unregisterSerializer",

  // Supported MainThreadTextEditors navigation and cursor contract.
  "$tryShowTextDocument",
  "$tryShowEditor",
  "$tryRevealRange",
  "$trySetSelections",

  "$getInitialState",
  "$checkExists",
  "$startFileSearch",
  "$requestWorkspaceTrust",
  "$initializeExtensionStorage",
  "$setValue",
  "$registerExtensionStorageKeysToSync",
  "$registerLogger",
  "$deregisterLogger",
  "$setVisibility",
  "$log",
  "$flush",
  "$ensureActivation",
  "$onWillActivateExtension",
  "$onDidActivateExtension",
  "$onExtensionActivationError",
  "$onUnexpectedError",
  "$logExtensionHostMessage",
  "$onExtensionRuntimeError",
  "$register",
  "$update",
  "$reveal",
  "$close",
  "$dispose",
  "$setEntry",
  "$disposeEntry",

  // Keep diagnostics/hover requests parseable when we need them later.
  "$changeMany",
  "$clear",
  "$provideHover",
  "$provideDocumentSymbols",

  // File system + content provider methods (need parsed URIs).
  "$readFile",
  "$stat",
  "$tryOpenDocument",
  "$registerTextDocumentContentProvider",
]);
for (const s of String(process.env.TE2_PARSE_ARGS_ONLY_METHODS || "").split(
  ",",
)) {
  const v = s.trim();
  if (v) PARSE_ARGS_ONLY_METHODS.add(v);
}

const SKIP_ARGS_PARSE_METHODS = new Set<string>();
for (const s of String(process.env.TE2_SKIP_ARGS_PARSE_METHODS || "").split(
  ",",
)) {
  const v = s.trim();
  if (v) SKIP_ARGS_PARSE_METHODS.add(v);
}

function _shouldParseArgsForMethod(method: string): boolean {
  if (PARSE_ALL_ARGS) return true;
  if (SKIP_ARGS_PARSE_METHODS.has(method)) return false;
  return PARSE_ARGS_ONLY_METHODS.has(method);
}
const MAX_JSON_BYTES = Number(
  process.env.TE2_MAX_JSON_BYTES ?? String(8 * 1024 * 1024),
);
const SPAN_TRACE_ENABLE = String(process.env.TE2_SPAN_TRACE || "") === "1";
const STARTUP_TRACE_ENABLE = /^(1|true|yes|on)$/i.test(String(process.env.TE2_RUNTIME_DEBUG ?? "").trim());
let startupTraceCount = 0;
const SPAN_TRACE_MAX = Number(process.env.TE2_SPAN_TRACE_MAX ?? "200");
const SPAN_TRACE_MIN_MS = Number(process.env.TE2_SPAN_TRACE_MIN_MS ?? "5");
let _spanTraceRemaining = SPAN_TRACE_MAX;

const EXT_MSG_TRACE = String(process.env.TE2_EXT_MSG_TRACE || "") === "1";
const EXT_MSG_TRACE_EVERY = Number(
  process.env.TE2_EXT_MSG_TRACE_EVERY ?? "100",
);
const EXT_MSG_TRACE_MAX = Number(process.env.TE2_EXT_MSG_TRACE_MAX ?? "2000");

const _loadedRpcIds = loadRpcIds();
const _rpcIds = _loadedRpcIds.ids;
const _rpcConfigSource = _loadedRpcIds.source;

// Derived from a real code-server workbench session trace. This is used to bootstrap the
// remote extension host with a language id universe so onLanguage:* activation works.
const BOOTSTRAP_LANGUAGE_IDS = [
  "plaintext",
  "code-text-binary",
  "scminput",
  "Log",
  "log",
  "bat",
  "clojure",
  "coffeescript",
  "jsonc",
  "json",
  "c",
  "cpp",
  "cuda-cpp",
  "csharp",
  "css",
  "dart",
  "diff",
  "dockerfile",
  "dotenv",
  "ignore",
  "fsharp",
  "git-commit",
  "git-rebase",
  "go",
  "groovy",
  "handlebars",
  "hlsl",
  "html",
  "ini",
  "properties",
  "java",
  "javascriptreact",
  "javascript",
  "jsx-tags",
  "jsonl",
  "snippets",
  "julia",
  "juliamarkdown",
  "tex",
  "latex",
  "bibtex",
  "cpp_embedded_latex",
  "markdown_latex_combined",
  "less",
  "lua",
  "makefile",
  "markdown",
  "markdown-math",
  "wat",
  "objective-c",
  "objective-cpp",
  "perl",
  "raku",
  "php",
  "powershell",
  "prompt",
  "instructions",
  "chatagent",
  "jade",
  "python",
  "r",
  "razor",
  "restructuredtext",
  "ruby",
  "rust",
  "scss",
  "search-result",
  "shaderlab",
  "shellscript",
  "sql",
  "swift",
  "typescript",
  "typescriptreact",
  "vb",
  "xml",
  "xsl",
  "dockercompose",
  "yaml",
  "jinja",
  "pip-requirements",
  "toml",
];

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(
  pred: () => boolean,
  {
    timeoutMs = 8000,
    intervalMs = 50,
  }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (pred()) return true;
    } catch {}
    // eslint-disable-next-line no-await-in-loop
    await sleep(intervalMs);
  }
  return false;
}

function _coerceOptionalGeneration(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function memSnapshot(): Record<string, number> {
  const m = process.memoryUsage();
  return {
    rss: m.rss,
    heap_total: m.heapTotal,
    heap_used: m.heapUsed,
    external: m.external,
    array_buffers: m.arrayBuffers ?? 0,
  };
}

function logMetrics(type: string, data: Record<string, unknown>): void {
  if (!DEBUG_METRICS) return;
  try {
    console.log(JSON.stringify({ type, ts_ms: Date.now(), ...data }));
  } catch {}
}

function spanTrace<T>(name: string, fn: () => T): T {
  if (!SPAN_TRACE_ENABLE || _spanTraceRemaining <= 0) return fn();
  const start = Date.now();
  let ok = false;
  try {
    const out = fn();
    ok = true;
    return out;
  } finally {
    const dur = Date.now() - start;
    if (dur >= SPAN_TRACE_MIN_MS) {
      _spanTraceRemaining -= 1;
      try {
        console.log(
          JSON.stringify({
            type: "span",
            ts_ms: Date.now(),
            name,
            dur_ms: dur,
            ok,
            mem: memSnapshot(),
          }),
        );
      } catch {}
    }
  }
}

async function spanTraceAsync<T>(
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  // Bounded startup-only spans: no source text, request payloads or credentials.
  // Log begins too, so a stalled handshake leaves a useful last known boundary.
  if (STARTUP_TRACE_ENABLE && name.startsWith("connect.") && startupTraceCount < 100) {
    const spanId = ++startupTraceCount;
    const start = performance.now();
    let outcome = "error";
    const mark = (phase: string) => console.error("[startup_timing]", JSON.stringify({
      appId: "code_te2.wba", pid: process.pid, spanId, phase, unixMs: Date.now(),
      elapsedMs: Math.round((performance.now() - start) * 1000) / 1000, outcome,
    }));
    mark(`${name}.begin`);
    try {
      const result = await fn();
      outcome = "ok";
      return result;
    } finally {
      mark(`${name}.end`);
    }
  }
  if (!SPAN_TRACE_ENABLE || _spanTraceRemaining <= 0) return await fn();
  const start = Date.now();
  try {
    const out = await fn();
    const dur = Date.now() - start;
    if (dur >= SPAN_TRACE_MIN_MS) {
      _spanTraceRemaining -= 1;
      try {
        console.log(
          JSON.stringify({
            type: "span",
            ts_ms: Date.now(),
            name,
            dur_ms: dur,
            ok: true,
            mem: memSnapshot(),
          }),
        );
      } catch {}
    }
    return out;
  } catch (e) {
    const dur = Date.now() - start;
    if (dur >= SPAN_TRACE_MIN_MS) {
      _spanTraceRemaining -= 1;
      try {
        console.log(
          JSON.stringify({
            type: "span",
            ts_ms: Date.now(),
            name,
            dur_ms: dur,
            ok: false,
            err: e instanceof Error ? e.message : String(e),
            mem: memSnapshot(),
          }),
        );
      } catch {}
    }
    throw e;
  }
}

function _shouldSkipSize(obj: unknown, maxItems: number): boolean {
  if (!obj || typeof obj !== "object") return false;
  if (isUnknownArray(obj)) return obj.length > maxItems;
  return Object.keys(obj).length > maxItems;
}

function _jsonSizeOrSkip(
  obj: unknown,
  maxItems: number,
): Record<string, unknown> {
  if (!INIT_SIZE_PROFILE) return { skipped: true };
  if (_shouldSkipSize(obj, maxItems))
    return { skipped: true, reason: "too_many_items" };
  try {
    const s = JSON.stringify(obj);
    return { size: s.length };
  } catch (e) {
    return { skipped: true, reason: "stringify_error" };
  }
}

const _EXT_TO_LANG: Record<string, string> = {
  ".py": "python",
  ".pyi": "python",
  ".pyw": "python",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascriptreact",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescriptreact",
  ".json": "json",
  ".jsonc": "jsonc",
  ".json5": "json5",
  ".html": "html",
  ".htm": "html",
  ".css": "css",
  ".scss": "scss",
  ".less": "less",
  ".md": "markdown",
  ".markdown": "markdown",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".xml": "xml",
  ".svg": "xml",
  ".sh": "shellscript",
  ".bash": "shellscript",
  ".zsh": "shellscript",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".cxx": "cpp",
  ".cc": "cpp",
  ".hpp": "cpp",
  ".java": "java",
  ".go": "go",
  ".rs": "rust",
  ".rb": "ruby",
  ".php": "php",
  ".lua": "lua",
  ".r": "r",
  ".R": "r",
  ".sql": "sql",
  ".swift": "swift",
  ".kt": "kotlin",
  ".kts": "kotlin",
  ".toml": "toml",
  ".ini": "ini",
  ".cfg": "ini",
  ".dockerfile": "dockerfile",
  ".bat": "bat",
  ".cmd": "bat",
  ".ps1": "powershell",
  ".vue": "vue",
};
function _languageIdFromPath(filePath: string | null | undefined): string {
  if (!filePath) return "";
  const base = String(filePath).split("/").pop() || "";
  if (base.toLowerCase() === "dockerfile") return "dockerfile";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "";
  return _EXT_TO_LANG[base.slice(dot).toLowerCase()] || "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !isUnknownArray(value);
}

function externalUriString(uriObj: unknown): string | null {
  if (!isRecord(uriObj)) return null;
  return typeof uriObj.external === "string" ? uriObj.external : null;
}

function isTransportMgmtProtocol(
  value: unknown,
): value is NonNullable<TransportRuntime["refs"]["mgmtProtocol"]> {
  return !!value && (typeof value === "object" || typeof value === "function");
}

function isWatchSubscription(
  value: unknown,
): value is NonNullable<WatchSubscriptionLike> {
  if (!isRecord(value)) return false;
  return typeof value["event"] === "function";
}

interface ClientEditorFacade {
  clientInstanceId: string;
  path: string;
  editorId: string;
  uriObj: unknown;
  uri: string | null;
  languageId: string | null;
  tab: unknown;
  generation: number | string | null;
  lastOpenTs: number | null;
}

interface ClientProjectionTraceEvent {
  sequence: number;
  ts: number;
  phase: string;
  label: string;
  requestClientInstanceId: string | null;
  requestPath: string | null;
  requestGeneration: number | string | null;
  projectedClientInstanceId: string | null;
  activePath: string | null;
  activeEditorId: string | null;
  activeGeneration: number | string | null;
  facade: {
    path: string;
    editorId: string;
    generation: number | string | null;
  } | null;
  document: {
    path: string;
    versionId: number;
    languageId: string;
    textFingerprint: string;
    activeEpoch: number;
  } | null;
  error: string | null;
}

const CLIENT_INSTANCE_PATTERN = /^client_[a-z0-9]{12,64}$/;

function clientInstanceIdFrom(params: unknown): string | null {
  if (!isRecord(params) || typeof params.clientInstanceId !== "string") return null;
  const clientInstanceId = params.clientInstanceId.trim().toLowerCase();
  return CLIENT_INSTANCE_PATTERN.test(clientInstanceId)
    ? clientInstanceId
    : null;
}

export class WorkbenchClient {
  // Process-local, bounded milestones distinguish connection from usable intelligence.
  private readonly _startupMilestones = new Set<string>();
  private _startupMark(phase: string): void {
    if (!STARTUP_TRACE_ENABLE || this._startupMilestones.has(phase) || this._startupMilestones.size >= 32) return;
    this._startupMilestones.add(phase);
    console.error("[startup_timing]", JSON.stringify({
      appId: "code_te2.wba", pid: process.pid, phase, unixMs: Date.now(),
    }));
  }
  onEvent: WorkbenchEventSink;
  mgmt: MgmtSessionLike;
  ext: ExtSessionLike;
  _mgmtIpc: MgmtIpcLike | null;
  _fsWatcherSub: WatchSubscriptionLike;
  _connecting: boolean;
  private _documentInitialization: Promise<Record<string, unknown>> | undefined;
  private _documentInitializationEpoch = 0;
  _openFilePending: number;
  _openingPaths: Map<string, number>;
  _extRequests: PendingExtRequestOwner;
  _signService: unknown;
  _debugExtReqSeen: number;
  _debugExtReplySeen: number;
  _debugMainThreadReplySeen: number;
  _extHandshake: ExtHandshakeState;
  _nextModelNumber: number;
  _activeEditorId: string | null;
  _activeUriObj: unknown;
  _activeTab: unknown;
  _activeGeneration: number | string | null;
  _clientEditorFacades: Map<string, ClientEditorFacade>;
  _projectedClientInstanceId: string | null;
  _clientOperationGate: ClientOperationGate;
  _clientProjectionTraceEnabled: boolean;
  _clientProjectionTraceSequence: number;
  _clientProjectionTraceEvents: ClientProjectionTraceEvent[];
  _documentRegistry: WorkbenchDocumentRegistry;
  _extensions: unknown[];
  _extensionActivity: ExtensionActivityRuntime;
  _extensionActivation: ExtensionActivationRuntime;
  _extensionCommands: ExtensionCommandRuntime;
  _extensionEditorNavigation: ExtensionEditorNavigationRuntime;
  _extensionStorage: ExtensionMementoStore;
  _webviews: WebviewRuntime;
  _languageResolver: ExtensionLanguageResolver;
  _providerRegistry: ProviderRegistry;
  _quickFixes: QuickFixService;
  _diagnosticSnapshots: DiagnosticsSnapshotStore;
  _semanticTokenProjections: SemanticTokenProjectionManager;
  _semanticTokenProviderSignatures: Map<string, string>;
  private readonly _completionWarmup: CompletionWarmup;
  private _completionSessionId = crypto.randomUUID();
  private readonly _completionReadyPaths = new Set<string>();
  _callHierarchySessions: CallHierarchySessionStore;
  _useRemote: boolean;
  _authority: string;
  _productVersion: string | null;
  _rawExtensionConfigs: RawExtensionConfigDefaults | null;
  _metricsTimer: NodeJS.Timeout | null;
  _extMsgTrace: ExtTraceState;
  _extMsgCount: number;
  _languageCatalogCache: Record<string, unknown> | null;
  state: RuntimeBuilderState;

  onNotification: (method: string, params: unknown) => void;

  constructor({
    onEvent,
    onNotification,
    extensionStoragePath,
    webviewReconstructionStoragePath,
  }: {
    onEvent?: WorkbenchEventSink;
    onNotification?: (method: string, params: unknown) => void;
    extensionStoragePath: string;
    webviewReconstructionStoragePath: string;
  }) {
    this.onEvent = (payload) => {
      // Capture lifecycle metadata at the common event boundary, including
      // extension-host activation notifications and provider replay on reconnect.
      if (payload.type === "extension/activityChanged") {
        const activity = isRecord(payload.activity) ? payload.activity : {};
        if (activity.kind === "activation") completionTrace.record("extension.activation", {
          extensionId: activity.extensionId, message: activity.message,
        });
      } else if (payload.type === "extension/activationResolved" || payload.type === "extension/activationFailed") {
        completionTrace.record(String(payload.type), { target: payload.target, req: payload.req });
      }
      if (typeof onEvent === "function") onEvent(payload);
    };
    this.onNotification = typeof onNotification === "function"
      ? onNotification
      : () => {};
    this.mgmt = null; // { protocol }
    this.ext = null; // { protocol }
    this._mgmtIpc = null;
    this._fsWatcherSub = null; // IPC event subscription for remoteFilesystem fileChange
    this._connecting = false;
    this._openFilePending = 0;
    this._openingPaths = new Map<string, number>();
    this._semanticTokenProviderSignatures = new Map<string, string>();
    this._extRequests = new PendingExtRequestOwner();
    this._signService = createNoopSignService();
    this._debugExtReqSeen = 0;
    this._debugExtReplySeen = 0;
    this._debugMainThreadReplySeen = 0;
    this._extHandshake = {
      readySeen: false,
      initSent: false,
      initialized: false,
    };
    this._nextModelNumber = 1;
    this._activeEditorId = null; // track current editor for close-before-open
    this._activeUriObj = null; // track current URI object for close-before-open
    this._activeTab = null;
    this._activeGeneration = null;
    this._clientEditorFacades = new Map<string, ClientEditorFacade>();
    this._projectedClientInstanceId = null;
    this._clientProjectionTraceEnabled = false;
    this._clientProjectionTraceSequence = 0;
    this._clientProjectionTraceEvents = [];
    this._clientOperationGate = new ClientOperationGate({
      onTimeout: (snapshot) => {
        console.error(
          `[client_operation_gate] lease expired ${JSON.stringify(snapshot)}`,
        );
      },
    });
    this._documentRegistry = new WorkbenchDocumentRegistry({
      extRpcIds: {
        ExtHostDocumentsAndEditors: _rpcIds.ExtHostDocumentsAndEditors,
        ExtHostDocuments: _rpcIds.ExtHostDocuments,
        ExtHostEditorTabs: _rpcIds.ExtHostEditorTabs,
      },
      uriToString: (uri) => this._uriObjToStringSafe(uri),
      sendExt: (rpcId, method, args, cancellable = false) =>
        this._sendExt(rpcId, method, args, cancellable),
      sendExtAwaitTerminalReply: (
        rpcId,
        method,
        args,
        cancellable = false,
        timeoutMs = 3000,
      ) =>
        this._sendExtAwaitTerminalReply(
          rpcId,
          method,
          args,
          cancellable,
          timeoutMs,
        ),
      uriForPath: (path) => this._uriForPath(path),
      workspacePath: () => this.state.workspaceFolder,
      isPathClientForeground: (documentPath) =>
        this._isPathClientForeground(documentPath),
      isPathProjectedForeground: (documentPath) =>
        this._projectedClientPath() === documentPath,
      resolveLanguageId: (path, text, requestedLanguageId) =>
        this.resolveLanguageId(path, text, requestedLanguageId),
      activateLanguage: (languageId) => this.activateLanguage(languageId),
      log: (...args) => console.log(...args),
    });
    this._extensions = []; // sanitized extensions (populated after connect)
    this._languageResolver = new ExtensionLanguageResolver();
    this._extensionActivity = new ExtensionActivityRuntime({
      rpcIds: {
        MainThreadConsole: _rpcIds.MainThreadConsole,
        MainThreadExtensionService: _rpcIds.MainThreadExtensionService,
        MainThreadLogger: _rpcIds.MainThreadLogger,
        MainThreadOutputService: _rpcIds.MainThreadOutputService,
        MainThreadStatusBar: _rpcIds.MainThreadStatusBar,
      },
      onEvent: (payload) => this.onEvent(payload),
      resolveFsPath: (uri) => this._fsPathFromUri(uri),
    });
    this._extensionActivation = new ExtensionActivationRuntime({
      extensionServiceRpcId: _rpcIds.ExtHostExtensionService,
      sendAwaitingReply: (
        rpcId,
        method,
        args,
        cancellable,
        timeoutMs,
      ) =>
        this._sendExtAwaitTerminalReply(
          rpcId,
          method,
          args,
          cancellable,
          timeoutMs,
        ),
      hasExtension: (extensionId) =>
        this._extensions.some(
          (extension) =>
            String(extensionIdentifierFrom(extension) ?? "").toLowerCase() ===
            extensionId,
        ),
      onEvent: (payload) => this.onEvent(payload),
      log: (...args) => console.log(...args),
    });
    this._extensionEditorNavigation = new ExtensionEditorNavigationRuntime({
      rpcIds: {
        MainThreadTextEditors: _rpcIds.MainThreadTextEditors,
      },
      fsPathFromUri: (uri) => this._fsPathFromUri(uri),
      activePath: () => this.state.activePath,
      activeEditorId: () => this._activeEditorId,
      activeClientInstanceId: () => this._projectedClientInstanceId,
      registerOperationReentry: (requestId, clientInstanceId) =>
        this._clientOperationGate.registerReentryKey(
          requestId,
          clientInstanceId,
        ),
      emitBackendEvent: (payload) => this.onEvent(payload),
      notifyEditor: (method, params) => this.onNotification(method, params),
      createId: () => crypto.randomUUID(),
      log: (...args) => console.log(...args),
    });
    this._extensionCommands = new ExtensionCommandRuntime({
      rpcIds: {
        MainThreadCommands: _rpcIds.MainThreadCommands,
        MainThreadMessageService: _rpcIds.MainThreadMessageService,
        ExtHostCommands: _rpcIds.ExtHostCommands,
      },
      activateByEvent: (event) => this.activateByEvent(event),
      sendExtAwaitTerminalReply: (rpcId, method, args, cancellable, timeoutMs) =>
        this._sendExtAwaitTerminalReply(rpcId, method, args, cancellable, timeoutMs),
      uriForPath: (filePath) => this._uriForPath(filePath),
      openWorkbenchResource: (uri, options) =>
        this._extensionEditorNavigation.openFromWorkbenchCommand(uri, options),
      showLocations: (uri: unknown, position: unknown, locations: unknown) =>
        this._extensionEditorNavigation.showLocationsFromWorkbench(uri, position, locations),
      syncSelection: (params) => this._syncExtensionCommandSelection(params),
      onEvent: (payload) => this.onEvent(payload),
      log: (...args) => console.log(...args),
    });
    this._providerRegistry = new ProviderRegistry();
    this._quickFixes = new QuickFixService({
      commandSupported: command => this._extensionCommands.canExecuteQuickFix(command),
      registry: this._providerRegistry,
      document: params => ({languageId:String(params.languageId || this.state.activeLanguageId || 'plaintext'),
        scheme:this._useRemote ? 'vscode-remote' : 'file', authority:this._authority || DEFAULT_REMOTE_AUTHORITY, path:String(params.path || '')}),
      uri: filePath => this._uriForPath(filePath, this._authority || DEFAULT_REMOTE_AUTHORITY),
      request: async (method, args) => {
        this._inlayHintsRuntime().ensureConnected();
        const {promise} = this._sendExtPending(_rpcIds.ExtHostLanguageFeatures, method, args,
          method !== '$releaseCodeActions', {timeoutMs:15000, timeoutMessage:'Quick Fix provider timed out'});
        const reply = await promise;
        if (isRecord(reply) && reply.type === 9) return reply.result;
        if (isRecord(reply) && reply.type === 7) return undefined;
        throw Error('Quick Fix provider request failed');
      },
    });
    this._diagnosticSnapshots = new DiagnosticsSnapshotStore({
      documentForResource: resource => this._documentRegistry.getByUri(resource),
      uriToString: (resource) => stringifyUriSafe(resource),
    });
    this._callHierarchySessions = new CallHierarchySessionStore();
    this._useRemote = true;
    this._authority = DEFAULT_REMOTE_AUTHORITY;
    this._productVersion = null;
    this._rawExtensionConfigs = null;
    this._metricsTimer = null;
    this._extMsgTrace = {
      enabled: EXT_MSG_TRACE,
      seen: 0,
      bytes: 0,
      maxBytes: 0,
      lastTs: 0,
    };
    this._extMsgCount = 0;
    this._languageCatalogCache = null;
    this.state = {
      connected: false,
      ready: false,
      mgmtConnected: false,
      extConnected: false,
      useRemote: null,
      authority: null,
      serverRootPath: null,
      commit: null,
      workspaceFolder: null,
      activePath: null,
      activeUri: null,
      activeLanguageId: null,
      lastOpenTs: null,
      docSymbolsProviderHandle: null,
      hoverProviderHandle: null,
    };
    this._extensionStorage = new ExtensionMementoStore({
      rootPath: extensionStoragePath,
      workspacePath: () => this.state.workspaceFolder,
    });
    this._webviews = new WebviewRuntime({
      reconstructionStoragePath: webviewReconstructionStoragePath,
      getActiveDocument: () => this.state.activePath,
      rpcIds: {
        MainThreadWebviews: _rpcIds.MainThreadWebviews,
        MainThreadWebviewPanels: _rpcIds.MainThreadWebviewPanels,
        MainThreadWebviewViews: _rpcIds.MainThreadWebviewViews,
        ExtHostWebviews: _rpcIds.ExtHostWebviews,
        ExtHostWebviewPanels: _rpcIds.ExtHostWebviewPanels,
        ExtHostWebviewViews: _rpcIds.ExtHostWebviewViews,
      },
      getExtensions: () => this._extensions,
      getWorkspaceFolder: () => this.state.workspaceFolder,
      activateByEvent: (event) => this.activateByEvent(event),
      sendExtAwaitTerminalReply: (rpcId, method, args, cancellable, timeoutMs) =>
        this._sendExtAwaitTerminalReply(
          rpcId,
          method,
          args,
          cancellable,
          timeoutMs,
        ),
      sendExt: (rpcId, method, args, cancellable = false) =>
        this._sendExt(rpcId, method, args, cancellable),
      sendExtMixed: (rpcId, method, args, cancellable = false) =>
        this._sendExtMixed(rpcId, method, args, cancellable),
      onLifecycleEvent: (payload) => this.onEvent(payload),
      onClientNotification: (method, params) =>
        this.onNotification(method, params),
      log: (...args) => console.log(...args),
    });
    this._semanticTokenProjections = new SemanticTokenProjectionManager({
      getDocument: (documentPath) =>
        this._semanticProjectionDocument(documentPath),
      listBackgroundPaths: () =>
        this._documentRegistry
          .values()
          .filter((entry) => !this._isPathClientForeground(entry.path))
          .map((entry) => entry.path),
      compute: async (documentPath) => {
        await this._prewarmSemanticTokens(documentPath);
      },
      releaseResult: (providerHandle, resultId) =>
        this._releaseSemanticTokenResult(providerHandle, resultId),
      canRun: () => this._openFilePending === 0 && !!this.ext?.protocol,
      log: (message) => console.log(message),
    });

    this._completionWarmup = new CompletionWarmup({
      documents: () => {
        const documents: CompletionWarmupDocument[] = this._documentRegistry.values();
        return documents.filter(entry => this._completionReadyPaths.has(entry.path))
          .sort((a, b) => Number(this._isPathClientForeground(b.path)) - Number(this._isPathClientForeground(a.path)));
      },
      handles: document => this._providerRegistry.findAllProviderHandlesForDocument("completions", {
        path: document.path, languageId: document.languageId,
        scheme: this._useRemote ? "vscode-remote" : "file", authority: this._authority,
      }),
      canRun: () => this._openFilePending === 0 && !!this.ext?.protocol,
      request: async (document, handle) => {
        const protocol = this.ext?.protocol;
        const started = performance.now();
        completionTrace.record("completion.warmup.begin", { handle, language: document.languageId });
        const outcome = await warmCompletionProvider({
          request: (provider, uri, timeoutMs) => this._sendExtPending(
            _rpcIds.ExtHostLanguageFeatures, "$provideCompletionItems",
            [provider, uri, { lineNumber: 1, column: 1 }, { triggerKind: 0 }],
            true, { timeoutMs, timeoutMessage: "Completion warm-up timed out" },
          ).promise,
          release: (provider, cacheId) => {
            // Never release an old host's cache ID into its replacement host.
            if (protocol && this.ext?.protocol === protocol) this._sendExt(
              _rpcIds.ExtHostLanguageFeatures, "$releaseCompletionItems", [provider, cacheId], false,
            );
          },
        }, document, handle);
        completionTrace.record("completion.warmup.end", {
          handle, language: document.languageId, elapsedMs: performance.now() - started, ...outcome,
        });
      },
      onError: () => { completionTrace.record("completion.warmup.failed"); },
    });

    if (DEBUG_METRICS) {
      try {
        this._metricsTimer = setInterval(() => {
          logMetrics("metrics/heartbeat", {
            mem: memSnapshot(),
            state: { ...this.state },
            ext_req_seen: this._debugExtReqSeen,
            ext_reply_seen: this._debugExtReplySeen,
            pending_ext: this._extRequests?.pendingSize ?? 0,
            sent_ext_meta: this._extRequests?.sentMetaSize ?? 0,
          });
        }, 1000);
        this._metricsTimer.unref?.();
      } catch {}
    }
  }

  async _loadProductVersionFromAppRoot(
    envData: unknown,
  ): Promise<string | null> {
    const thisOwner = this;
    return loadWorkbenchProductVersion(
      {
        refs: {
          get productVersion() {
            return thisOwner._productVersion;
          },
          set productVersion(value) {
            thisOwner._productVersion = value;
          },
        },
        readTextFile: (filePath: string) => fs.readFile(filePath, "utf8"),
        joinPath: (...parts: string[]) => path.join(...parts),
        log: (...args: unknown[]) => console.log(...args),
      },
      envData,
    );
  }

  _allocExtReqId(): number {
    return allocExtReqId(this._transportRuntime());
  }

  _trackExtSent(req: number, rpcId: number, method: string): void {
    return trackExtSent(this._transportRuntime(), req, rpcId, method);
  }

  _createExtPending(
    req: number,
    options: {
      timeoutMs: number;
      timeoutMessage: string;
      timeoutResult?: unknown;
      accept?: (message: Record<string, unknown>) => boolean;
    },
  ): Promise<unknown> {
    return createExtPending(this._transportRuntime(), req, options);
  }

  _sendExt(
    rpcId: number,
    method: string,
    args: unknown[],
    cancellable = false,
  ): number {
    return sendExt(this._transportRuntime(), rpcId, method, args, cancellable);
  }

  _sendExtPending(
    rpcId: number,
    method: string,
    args: unknown[],
    cancellable = false,
    pendingOptions: TransportPendingOptions = {},
    eventExtra: Record<string, unknown> = {},
  ): { req: number; promise: Promise<unknown> } {
    return sendExtPending(
      this._transportRuntime(),
      rpcId,
      method,
      args,
      cancellable,
      pendingOptions,
      eventExtra,
    );
  }

  _isTerminalExtReply(msg: unknown): boolean {
    return isTerminalExtReply(msg) && msg.type !== 12;
  }

  _sendExtAwaitTerminalReply(
    rpcId: number,
    method: string,
    args: unknown[],
    cancellable = false,
    timeoutMs = 3000,
  ): { req: number; promise: Promise<unknown> } {
    return sendExtAwaitTerminalReply(
      this._transportRuntime(),
      rpcId,
      method,
      args,
      cancellable,
      timeoutMs,
    );
  }

  _completionRuntime() {
    return createCompletionRuntime({
      extProtocol: this.ext?.protocol ?? null,
      languageFeaturesRpcId: _rpcIds.ExtHostLanguageFeatures,
      authority: this._authority,
      defaultRemoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      useRemote: this._useRemote,
      languageIdFromPath: (filePath) => _languageIdFromPath(filePath),
      didChange: (params, opts) => this._applyProjectedDidChange(params, opts),
      findAllProviderHandles: (kind, document) =>
        this._providerRegistry.findAllProviderHandlesForDocument(
          kind,
          document,
        ),
      waitFor: (condition, options) => waitFor(condition, options),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      sendExtPending: (rpcId, method, args, cancellable, pendingOptions) =>
        this._sendExtPending(rpcId, method, args, cancellable, pendingOptions),
      log: (message) => console.log(message),
      warn: (message, detail) => console.warn(message, detail),
    });
  }

  _documentColorRuntime() {
    return createDocumentColorRuntime({
      extProtocol: this.ext?.protocol ?? null,
      languageFeaturesRpcId: _rpcIds.ExtHostLanguageFeatures,
      authority: this._authority,
      defaultRemoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      useRemote: this._useRemote,
      languageIdFromPath: (filePath) => _languageIdFromPath(filePath),
      didChange: (params, opts) => this._applyProjectedDidChange(params, opts),
      findAllProviderHandles: (kind, document) =>
        this._providerRegistry.findAllProviderHandlesForDocument(
          kind,
          document,
        ),
      waitFor: (condition, options) => waitFor(condition, options),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      sendExtPending: (rpcId, method, args, cancellable, pendingOptions) =>
        this._sendExtPending(rpcId, method, args, cancellable, pendingOptions),
      log: (message) => console.log(message),
      warn: (message, detail) => console.warn(message, detail),
    });
  }

  _inlineCompletionRuntime() {
    return createInlineCompletionRuntime({
      extProtocol: this.ext?.protocol ?? null,
      languageFeaturesRpcId: _rpcIds.ExtHostLanguageFeatures,
      authority: this._authority,
      defaultRemoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      languageIdFromPath: (filePath) => _languageIdFromPath(filePath),
      didChange: (params, opts) => this._applyProjectedDidChange(params, opts),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      sendExtPending: (rpcId, method, args, cancellable, pendingOptions) =>
        this._sendExtPending(rpcId, method, args, cancellable, pendingOptions),
      sendExtAwaitTerminalReply: (
        rpcId,
        method,
        args,
        cancellable,
        timeoutMs,
      ) =>
        this._sendExtAwaitTerminalReply(
          rpcId,
          method,
          args,
          cancellable,
          timeoutMs,
        ),
      log: (message) => console.log(message),
      warn: (message, detail) => console.warn(message, detail),
    });
  }

  _inlayHintsRuntime() {
    return createInlayHintsRuntime({
      extProtocol: this.ext?.protocol ?? null,
      languageFeaturesRpcId: _rpcIds.ExtHostLanguageFeatures,
      authority: this._authority,
      defaultRemoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      languageIdFromPath: (filePath) => _languageIdFromPath(filePath),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      sendExtPending: (rpcId, method, args, cancellable, pendingOptions) =>
        this._sendExtPending(rpcId, method, args, cancellable, pendingOptions),
      sendExtAwaitTerminalReply: (
        rpcId,
        method,
        args,
        cancellable,
        timeoutMs,
      ) =>
        this._sendExtAwaitTerminalReply(
          rpcId,
          method,
          args,
          cancellable,
          timeoutMs,
        ),
      log: (message) => console.log(message),
      warn: (message, detail) => console.warn(message, detail),
    });
  }

  _semanticTokensRuntime() {
    return createSemanticTokensRuntime({
      extProtocol: this.ext?.protocol ?? null,
      languageFeaturesRpcId: _rpcIds.ExtHostLanguageFeatures,
      authority: this._authority,
      defaultRemoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      useRemote: this._useRemote,
      languageIdFromPath: (filePath) => _languageIdFromPath(filePath),
      didChange: (params, opts) => this._applyProjectedDidChange(params, opts),
      findAllProviderHandles: (kind, languageId) =>
        this._findAllProviderHandles(kind, languageId),
      findSemanticFullHandles: (document) =>
        this._providerRegistry.findSemanticFullHandlesForDocument(document),
      findSemanticRangeHandles: (document) =>
        this._providerRegistry.findSemanticRangeHandlesForDocument(document),
      getProjectionDocument: (documentPath) =>
        this._semanticProjectionDocument(documentPath),
      getProjection: (documentPath, languageId, textFingerprint) =>
        this._semanticTokenProjections.get(
          documentPath,
          languageId,
          textFingerprint,
        ),
      getProjectionGeneration: () =>
        this._semanticTokenProjections.generation,
      storeProjection: (document, result, expectedProviderGeneration) =>
        this._semanticTokenProjections.store(
          document,
          result,
          expectedProviderGeneration,
        ),
      releaseResult: (providerHandle, resultId) =>
        this._releaseSemanticTokenResult(providerHandle, resultId),
      waitFor: (condition, options) => waitFor(condition, options),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      sendExtPending: (rpcId, method, args, cancellable, pendingOptions) =>
        this._sendExtPending(rpcId, method, args, cancellable, pendingOptions),
      getProvider: (kind, handle) =>
        this._providerRegistry.getProvider(kind, handle),
      log: (message) => console.log(message),
      warn: (message) => console.warn(message),
      timeLabel: () => _hts(),
    });
  }

  currentDocumentMarkers(path: string, text: string): Record<string, unknown>[] {
    const entry = this._documentRegistry.getByPath(path);
    if (entry && entry.textFingerprint === semanticTextFingerprint(text)) {
      return this._diagnosticSnapshots.currentMarkers(entry.uri, entry);
    }
    return [];
  }

  _semanticProjectionDocument(
    documentPath: string,
  ): SemanticProjectionDocument | null {
    const entry = this._documentRegistry.getByPath(documentPath);
    if (!entry) return null;
    return {
      path: entry.path,
      versionId: entry.versionId,
      contentIdentity: entry.contentIdentity,
      languageId: entry.languageId,
      textFingerprint: entry.textFingerprint,
      projectGeneration: entry.projectGeneration,
      clientForeground: this._isPathClientForeground(entry.path),
    };
  }

  async _prewarmSemanticTokens(documentPath: string): Promise<void> {
    const entry = this._documentRegistry.getByPath(documentPath);
    const document = entry
      ? {
          languageId: entry.languageId,
          scheme: this._useRemote ? "vscode-remote" : "file",
          authority: this._authority,
          path: entry.path,
        }
      : null;
    if (
      !entry ||
      !document ||
      this._isPathClientForeground(entry.path) ||
      this._providerRegistry.findSemanticFullHandlesForDocument(document)
        .length === 0
    ) {
      return;
    }
    await provideSemanticTokens(this._semanticTokensRuntime(), {
      path: entry.path,
      authority: this._authority,
      languageId: entry.languageId,
      previousResultId: "0",
      timeoutMs: 10000,
      prewarm: true,
    });
  }

  _releaseSemanticTokenResult(
    providerHandle: number,
    resultId: string,
  ): void {
    const numericResultId = Number(resultId);
    if (!this.ext?.protocol || !Number.isFinite(numericResultId)) return;
    this._sendExt(
      _rpcIds.ExtHostLanguageFeatures,
      "$releaseDocumentSemanticTokens",
      [providerHandle, numericResultId],
      false,
    );
  }

  _documentFeatureRuntime() {
    return createDocumentFeatureRuntime({
      extProtocol: this.ext?.protocol ?? null,
      languageFeaturesRpcId: _rpcIds.ExtHostLanguageFeatures,
      authority: this._authority,
      defaultRemoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      useRemote: this._useRemote,
      languageIdFromPath: (filePath) => _languageIdFromPath(filePath),
      getDocumentVersion: (path) =>
        this._documentRegistry.getVersion(path),
      getActiveGeneration: () => this._activeGeneration,
      // Provider calls are consumers of the active-document lifecycle, not owners.
      // Let openFile()/didChange() remain the only state writers for activePath/Uri.
      updateActiveDocument: () => {},
      selectorGroupsSummary: (kind) =>
        this._providerRegistry.selectorGroupsSummary(kind),
      findAllProviderHandles: (kind, document) =>
        this._providerRegistry.findAllProviderHandlesForDocument(
          kind,
          document,
        ),
      waitFor: (condition, options) => waitFor(condition, options),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      sendExtPending: (rpcId, method, args, cancellable, pendingOptions) =>
        this._sendExtPending(rpcId, method, args, cancellable, pendingOptions),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      log: (...args) => console.log(...args),
    });
  }

  _codeNavigationRuntime() {
    return createCodeNavigationRuntime({
      extProtocol: this.ext?.protocol ?? null,
      languageFeaturesRpcId: _rpcIds.ExtHostLanguageFeatures,
      authority: this._authority,
      defaultRemoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      useRemote: this._useRemote,
      languageIdFromPath: (filePath) => _languageIdFromPath(filePath),
      findAllProviderHandles: (kind, document) =>
        this._providerRegistry.findAllProviderHandlesForDocument(
          kind,
          document,
        ),
      waitFor: (condition, options) => waitFor(condition, options),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      sendExtPending: (rpcId, method, args, cancellable, pendingOptions) =>
        this._sendExtPending(
          rpcId,
          method,
          args,
          cancellable,
          pendingOptions,
        ),
      sendExt: (rpcId, method, args, cancellable = false) =>
        this._sendExt(rpcId, method, args, cancellable),
      readTextFile: (filePath) => fs.readFile(filePath, "utf8"),
      sessions: this._callHierarchySessions,
      log: (...args) => console.log(...args),
    });
  }

  _workspaceLifecycleRuntime() {
    return createWorkspaceLifecycleRuntime({
      getWatcherExcludes: (root) => resolveWatcherExcludes(this._configurationRuntime(), root),
      extProtocol: this.ext?.protocol ?? null,
      state: this.state,
      activeEditorId: this._activeEditorId,
      setActiveEditorId: (value) => {
        this._activeEditorId = value;
      },
      activeUriObj: this._activeUriObj,
      setActiveUriObj: (value) => {
        this._activeUriObj = value;
      },
      activeTab: this._activeTab,
      setActiveTab: (value) => {
        this._activeTab = value;
      },
      activeGeneration: this._activeGeneration,
      setActiveGeneration: (value) => {
        this._activeGeneration = value;
      },
      nextModelNumber: this._nextModelNumber,
      setNextModelNumber: (value) => {
        this._nextModelNumber = value;
      },
      documentRegistry: this._documentRegistry,
      mgmtIpc: this._mgmtIpc,
      setMgmtIpc: (value) => {
        this._mgmtIpc = value === null ? null : this._mgmtIpc;
      },
      fsWatcherSub: this._fsWatcherSub,
      setFsWatcherSub: (value) => {
        this._fsWatcherSub = value;
      },
      useRemote: this._useRemote,
      authority: String(this._authority ?? DEFAULT_REMOTE_AUTHORITY),
      extRpcIds: {
        ExtHostDocumentsAndEditors: _rpcIds.ExtHostDocumentsAndEditors,
        ExtHostDocuments: _rpcIds.ExtHostDocuments,
        ExtHostEditors: _rpcIds.ExtHostEditors,
        ExtHostEditorTabs: _rpcIds.ExtHostEditorTabs,
        ExtHostExtensionService: _rpcIds.ExtHostExtensionService,
        ExtHostWorkspace: _rpcIds.ExtHostWorkspace,
      },
      readTextFile: (path) => fs.readFile(path, "utf8"),
      uriForPath: (path, authority) => this._uriForPath(path, authority),
      uriToString: (uri) => this._uriObjToStringSafe(uri),
      resolveLanguageId: (path, text, requestedLanguageId) =>
        this.resolveLanguageId(path, text, requestedLanguageId),
      activateLanguage: (languageId) =>
        this.activateLanguage(languageId),
      sendExt: (rpcId, method, args, cancellable = false) =>
        this._sendExt(rpcId, method, args, cancellable),
      spanTrace: (name, fn) => spanTrace(name, fn),
      spanTraceAsync: (name, fn) => spanTraceAsync(name, fn),
      logMetrics: (type, data) => logMetrics(type, data),
      onEvent: (payload) => {
        this._handleWorkbenchEvent(payload);
        this.onEvent(payload);
      },
      clearProjectScopedSwitchState: (reason) =>
        this._clearProjectScopedSwitchState(reason),
      sha1Short: (text) =>
        crypto.createHash("sha1").update(text).digest("hex").slice(0, 7),
      randomUuid: () => crypto.randomUUID(),
      log: (...args) => console.log(...args),
      warn: (...args) => console.warn(...args),
    });
  }

  _transportRuntime() {
    return createTransportRuntime({
      requestOwner: this._extRequests,
      isHandshakeInitialized: () => this._extHandshake.initialized,
      extProtocol: this.ext?.protocol ?? null,
      mgmtProtocol: isTransportMgmtProtocol(this.mgmt?.protocol)
        ? this.mgmt.protocol
        : null,
      mgmtIpc: this._mgmtIpc,
      fsWatcherSub: this._fsWatcherSub,
      state: this.state,
      encodeJsonRequest: (input) => encodeExtRequestJsonArgs(input),
      encodeMixedRequest: (input) => encodeExtRequestMixedArgs(input),
      wrapPayload: (payload) => VSBuffer.wrap(payload),
      onEvent: (payload) => this.onEvent(payload),
      nowMs: () => Date.now(),
      setFsWatcherSub: (value) => {
        this._fsWatcherSub = isWatchSubscription(value) ? value : null;
      },
      setMgmtIpc: (value) => {
        this._mgmtIpc = value === null ? null : this._mgmtIpc;
      },
      setMgmtProtocol: (value) => {
        this.mgmt = value ? { protocol: value } : null;
      },
      setExtProtocol: (value) => {
        this.ext = value
          ? { protocol: value as NonNullable<ExtSessionLike>["protocol"] }
          : null;
      },
      resetHandshake: () => {
        this._extHandshake = {
          readySeen: false,
          initSent: false,
          initialized: false,
        };
      },
      resetConnecting: () => {
        this._connecting = false;
      },
      clearLanguageCatalogCache: () => {
        this._languageCatalogCache = null;
      },
    });
  }

  _documentContentRuntime() {
    return createDocumentContentRuntime({
      extProtocol: this.ext?.protocol ?? null,
      useRemote: this._useRemote,
      authority: this._authority,
      defaultRemoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      extHostDocumentContentProvidersRpcId:
        _rpcIds.ExtHostDocumentContentProviders,
      documentRegistry: this._documentRegistry,
      readTextFile: (path) => fs.readFile(path, "utf8"),
      readBinaryFile: (path) => fs.readFile(path),
      statPath: (path) => fs.lstat(path),
      languageIdFromPath: (path) => _languageIdFromPath(path),
      sendExt: (rpcId, method, args, cancellable = false) =>
        this._sendExt(rpcId, method, args, cancellable),
      sendExtPending: (rpcId, method, args, cancellable, pendingOptions) =>
        this._sendExtPending(rpcId, method, args, cancellable, pendingOptions),
      log: (...args) => console.log(...args),
    });
  }

  _sendExtMixed(
    rpcId: number,
    method: string,
    args: unknown[],
    cancellable = false,
  ): number {
    return sendExtMixed(
      this._transportRuntime(),
      rpcId,
      method,
      args,
      cancellable,
    );
  }

  status() {
    return {
      ...this.state,
      clientOperations: this._clientOperationGate.snapshot(),
      clientEditorFacades: Array.from(
        this._clientEditorFacades.values(),
        (facade) => ({
          clientInstanceId: facade.clientInstanceId,
          path: facade.path,
          editorId: facade.editorId,
          generation: facade.generation,
        }),
      ),
    };
  }

  private _recordClientProjectionTrace(
    phase: string,
    label: string,
    params: unknown,
    error: unknown = null,
  ): void {
    if (!this._clientProjectionTraceEnabled) return;
    const request = isRecord(params) ? params : {};
    const requestClientInstanceId = clientInstanceIdFrom(request);
    const facade = requestClientInstanceId
      ? this._clientEditorFacades.get(requestClientInstanceId) ?? null
      : null;
    const requestPath = typeof request.path === "string" && request.path
      ? request.path
      : facade?.path ?? null;
    const document = requestPath
      ? this._documentRegistry.getByPath(requestPath)
      : null;
    const requestGeneration = (
      typeof request.generation === "number" ||
      typeof request.generation === "string"
    ) ? request.generation : null;
    const event: ClientProjectionTraceEvent = {
      sequence: ++this._clientProjectionTraceSequence,
      ts: Date.now(),
      phase,
      label,
      requestClientInstanceId,
      requestPath,
      requestGeneration,
      projectedClientInstanceId: this._projectedClientInstanceId,
      activePath: this.state.activePath,
      activeEditorId: this._activeEditorId,
      activeGeneration: this._activeGeneration,
      facade: facade
        ? {
            path: facade.path,
            editorId: facade.editorId,
            generation: facade.generation,
          }
        : null,
      document: document
        ? {
            path: document.path,
            versionId: document.versionId,
            languageId: document.languageId,
            textFingerprint: document.textFingerprint,
            activeEpoch: document.activeEpoch,
          }
        : null,
      error: error == null
        ? null
        : error instanceof Error
          ? error.message
          : String(error),
    };
    this._clientProjectionTraceEvents.push(event);
    console.log(`[client_projection_trace] ${JSON.stringify(event)}`);
    if (this._clientProjectionTraceEvents.length > 256) {
      this._clientProjectionTraceEvents.splice(
        0,
        this._clientProjectionTraceEvents.length - 256,
      );
    }
  }

  projectionTraceConfigure(
    params: Record<string, unknown>,
  ): Record<string, unknown> {
    if (params.clear === true) this._clientProjectionTraceEvents.length = 0;
    if (typeof params.enabled === "boolean") {
      this._clientProjectionTraceEnabled = params.enabled;
    }
    return this.projectionTraceSnapshot(params);
  }

  projectionTraceSnapshot(
    params: Record<string, unknown> = {},
  ): Record<string, unknown> {
    const limit = Number.isFinite(Number(params.limit))
      ? Math.max(0, Math.min(256, Math.trunc(Number(params.limit))))
      : 256;
    const events = limit
      ? this._clientProjectionTraceEvents.slice(-limit)
      : [];
    return {
      ok: true,
      enabled: this._clientProjectionTraceEnabled,
      sequence: this._clientProjectionTraceSequence,
      events,
      status: this.status(),
    };
  }

  resolveLanguageId(
    filePath: string,
    text = "",
    requestedLanguageId?: unknown,
  ): string {
    const requested =
      typeof requestedLanguageId === "string"
        ? requestedLanguageId.trim().toLowerCase()
        : "";
    if (requested && requested !== "plaintext" && requested !== "text") {
      return requested;
    }
    return (
      this._languageResolver.resolve(filePath, text) ||
      _languageIdFromPath(filePath) ||
      (requested === "text" ? "plaintext" : requested) ||
      "plaintext"
    );
  }

  async activateLanguage(languageId: string): Promise<Record<string, unknown>> {
    const normalized = String(languageId || "plaintext").trim() || "plaintext";
    completionTrace.record("language.activate.begin", { language: normalized });
    this._startupMark(`language.${normalized}.begin`);
    try {
      const [specific, generic] = await Promise.all([
        this._extensionActivation.activateByEvent(`onLanguage:${normalized}`),
        this._extensionActivation.activateByEvent("onLanguage"),
      ]);
      this._startupMark(`language.${normalized}.succeeded`);
      completionTrace.record("language.activate.end", { language: normalized });
      return { ok: true, languageId: normalized, specific, generic };
    } catch (error) {
      this._startupMark(`language.${normalized}.failed`);
      completionTrace.record("language.activate.failed", { language: normalized });
      throw error;
    }
  }

  activateByEvent(
    event: unknown,
    activationKind = 0,
    timeoutMs = 30000,
  ) {
    return this._extensionActivation.activateByEvent(
      event,
      activationKind,
      timeoutMs,
    );
  }

  activateExtension(
    extensionId: unknown,
    activationEvent?: unknown,
    timeoutMs = 30000,
  ) {
    return this._extensionActivation.activateExtension(
      extensionId,
      activationEvent,
      timeoutMs,
    );
  }

  getExtensions() {
    return this._extensions;
  }

  _extensionCatalogRuntime() {
    return createExtensionCatalogRuntime({
      env: process.env,
      extensions: this._extensions,
      productVersion: this._productVersion,
      rawExtensionConfigs: this._rawExtensionConfigs,
      readTextFile: (filePath) => fs.readFile(filePath, "utf8"),
      joinPath: (...parts) => path.join(...parts),
      readTextFileSync: (filePath) => readFileSync(filePath, "utf8"),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      randomUuid: () => crypto.randomUUID(),
      sha1Short: (text) =>
        crypto.createHash("sha1").update(text).digest("hex").slice(0, 7),
      logMetrics: (type, data) =>
        logMetrics(type, { ...data, mem: memSnapshot() }),
      log: (...args) => console.log(...args),
    });
  }

  _configurationRuntime() {
    return createConfigurationRuntime({
      env: process.env,
      extensions: this._extensions,
      productVersion: this._productVersion,
      rawExtensionConfigs: this._rawExtensionConfigs ?? null,
      readTextFile: (filePath) => fs.readFile(filePath, "utf8"),
      joinPath: (...parts) => path.join(...parts),
      readTextFileSync: (filePath) => readFileSync(filePath, "utf8"),
      uriForPath: (filePath, authority) =>
        this._uriForPath(filePath, authority),
      randomUuid: () => crypto.randomUUID(),
      sha1Short: (text) =>
        crypto.createHash("sha1").update(text).digest("hex").slice(0, 7),
      logMetrics: (type, data) =>
        logMetrics(type, { ...data, mem: memSnapshot() }),
      log: (...args) => console.log(...args),
    });
  }

  _managementRuntime() {
    return createManagementRuntime({
      env: process.env,
      mgmt: this.mgmt,
      setMgmt: (value) => {
        this.mgmt = value;
      },
      mgmtIpc: this._mgmtIpc,
      setMgmtIpc: (value) => {
        this._mgmtIpc = value;
      },
      useRemote: this._useRemote,
      setUseRemote: (value) => {
        this._useRemote = value;
      },
      authority: this._authority,
      setAuthority: (value) => {
        this._authority = value;
      },
      productVersion: this._productVersion,
      setProductVersion: (value) => {
        this._productVersion = value;
      },
      rawExtensionConfigs: this._rawExtensionConfigs,
      setRawExtensionConfigs: (value) => {
        this._rawExtensionConfigs = value;
      },
      extensions: this._extensions,
      setExtensions: (value) => {
        this._extensions = value;
        this._languageResolver.setExtensions(value);
        this._languageCatalogCache = null;
        this._extensionActivity.setExtensions(value);
        this._extensionCommands.setExtensions(value);
      },
      state: this.state,
      defaults: {
        codeServerHttp: DEFAULT_CODE_SERVER_HTTP,
        codeServerSocketPath: DEFAULT_CODE_SERVER_SOCKET_PATH,
        remoteAuthority: DEFAULT_REMOTE_AUTHORITY,
      },
      signService: this._signService,
      connectionTypes: {
        Management: ConnectionType.Management,
      },
      createSocketFactory: (options) => new NodeSocketFactory(options),
      connectRemoteAgent: (options) => connectToRemoteAgent(options),
      createMgmtIpc: (protocol, authority) =>
        new IpcPromiseClient(protocol, {
          remoteAuthority: authority,
          clientId: "renderer",
        }),
      randomUuid: () => crypto.randomUUID(),
      spanTraceAsync: (name, fn) => spanTraceAsync(name, fn),
      discoverServerRootPath: (httpBase, folder, socketPath) =>
        this._discoverServerRootPath(httpBase, folder, socketPath),
      commitFromServerRootPath: (serverRootPath) =>
        this._commitFromServerRootPath(serverRootPath),
      scanExtensionsFromDisk: (authority) =>
        this._scanExtensionsFromDisk(authority),
      extractExtensionConfigDefaults: (scannedExtensions) =>
        this._extractExtensionConfigDefaults(scannedExtensions),
      sanitizeExtensionForInit: (ext, authority) =>
        this._sanitizeExtensionForInit(ext, authority),
      extensionIdentifierFrom: (ext) => this._extensionIdentifierFrom(ext),
      loadProductVersionFromAppRoot: (envData) =>
        this._loadProductVersionFromAppRoot(envData),
      buildExtHostInitData: (options) => this._buildExtHostInitData(options),
      setupFileWatcher: (workspaceRoot) =>
        this._setupFileWatcher(workspaceRoot),
      onEvent: (payload) => this.onEvent(payload),
      log: (...args) => console.log(...args),
    });
  }

  _extensionHostRuntime() {
    return createExtensionHostRuntime({
      state: this.state,
      ext: this.ext,
      setExt: (value) => {
        this.ext = value;
      },
      signService: this._signService,
      connectionTypes: {
        ExtensionHost: ConnectionType.ExtensionHost,
        ExtHostConfiguration: _rpcIds.ExtHostConfiguration,
        ExtHostCommands: _rpcIds.ExtHostCommands,
        ExtHostFileSystemInfo: _rpcIds.ExtHostFileSystemInfo,
        ExtHostLanguageFeatures: _rpcIds.ExtHostLanguageFeatures,
        ExtHostLanguages: _rpcIds.ExtHostLanguages,
        ExtHostOutputService: _rpcIds.ExtHostOutputService,
        ExtHostStatusBar: _rpcIds.ExtHostStatusBar,
        ExtHostDocumentsAndEditors: _rpcIds.ExtHostDocumentsAndEditors,
        ExtHostEditorTabs: _rpcIds.ExtHostEditorTabs,
        ExtHostExtensionService: _rpcIds.ExtHostExtensionService,
        ExtHostWorkspace: _rpcIds.ExtHostWorkspace,
      },
      bootstrapLanguageIds: BOOTSTRAP_LANGUAGE_IDS,
      rpcConfigSource: _rpcConfigSource,
      extMsgTraceEvery: EXT_MSG_TRACE_EVERY,
      extMsgTraceMax: EXT_MSG_TRACE_MAX,
      initSizeProfile: INIT_SIZE_PROFILE,
      initSizeMaxItems: INIT_SIZE_MAX_ITEMS,
      extHandshake: this._extHandshake,
      setExtHandshake: (value) => {
        this._extHandshake = value;
      },
      extMsgTrace: this._extMsgTrace,
      setExtMsgTrace: (value) => {
        this._extMsgTrace = value;
      },
      extMsgCount: this._extMsgCount ?? 0,
      setExtMsgCount: (value) => {
        this._extMsgCount = value;
      },
      debugExtReqSeen: this._debugExtReqSeen,
      setDebugExtReqSeen: (value) => {
        this._debugExtReqSeen = value;
      },
      connectRemoteAgent: (options) => connectToRemoteAgent(options),
      randomUuid: () => crypto.randomUUID(),
      spanTrace: (name, fn) => spanTrace(name, fn),
      spanTraceAsync: (name, fn) => spanTraceAsync(name, fn),
      logMetrics: (type, data) => logMetrics(type, data),
      memSnapshot: () => memSnapshot(),
      jsonSizeOrSkip: (value, maxItems) => _jsonSizeOrSkip(value, maxItems),
      onEvent: (payload) => this.onEvent(payload),
      sendExtInitText: (text) => {
        this.ext?.protocol.send(VSBuffer.fromString(text));
      },
      decodeExtMessage: (payload) =>
        decodeExtHostRpc(payload, {
          shouldParseArgsForMethod: _shouldParseArgsForMethod,
          maxJsonBytes: MAX_JSON_BYTES,
          log: (message) => console.log(message),
        }),
      handleDecodedExtMessage: (message) => {
        if (
          message.type === 1 ||
          message.type === 2 ||
          message.type === 3 ||
          message.type === 4
        ) {
          handleExtHostRequest(this._extHostDispatchRuntime(), message);
          return;
        }
        if (
          message.type === 7 ||
          message.type === 8 ||
          message.type === 9 ||
          message.type === 10 ||
          message.type === 11 ||
          message.type === 12
        ) {
          handleExtHostReply(this._extHostDispatchRuntime(), message);
        }
      },
      buildConfigurationInitData: (folder, authority) =>
        this._buildConfigurationInitData(folder, authority),
      sendExt: (rpcId, method, args, cancellable = false) =>
        this._sendExt(rpcId, method, args, cancellable),
      uriForPath: (path, authority) => this._uriForPath(path, authority),
      sha1Short: (text) =>
        crypto.createHash("sha1").update(text).digest("hex").slice(0, 7),
      resetExtRequestIds: () => this._extRequests.resetReqIds(),
      log: (...args) => console.log(...args),
    });
  }

  _extHostDispatchRuntime() {
    return createExtHostDispatchRuntime({
      state: this.state,
      providerRegistry: this._providerRegistry,
      requestOwner: this._extRequests,
      replyDropMethods: REPLY_DROP_METHODS,
      replyEmptyMethods: REPLY_EMPTY_METHODS,
      replyNullMethods: REPLY_NULL_METHODS,
      mainThreadConsoleRpcId: _rpcIds.MainThreadConsole,
      mainThreadLanguageFeaturesRpcId: _rpcIds.MainThreadLanguageFeatures,
      mainThreadExtensionServiceRpcId: _rpcIds.MainThreadExtensionService,
      mainThreadLoggerRpcId: _rpcIds.MainThreadLogger,
      mainThreadOutputServiceRpcId: _rpcIds.MainThreadOutputService,
      mainThreadStatusBarRpcId: _rpcIds.MainThreadStatusBar,
      mainThreadStorageRpcId: _rpcIds.MainThreadStorage,
      mainThreadDiagnosticsRpcId: _rpcIds.MainThreadDiagnostics,
      extHostWorkspaceRpcId: _rpcIds.ExtHostWorkspace,
      extensionActivity: this._extensionActivity,
      initializeExtensionStorage: (shared, extensionId) =>
        this._extensionStorage.initialize(shared, extensionId),
      setExtensionStorageValue: (shared, extensionId, value) =>
        this._extensionStorage.setValue(shared, extensionId, value),
      handleWebviewRequest: (message) =>
        this._webviews.handleMainThreadRequest(message),
      handleCommandRequest: (message) => {
        const navigation = this._extensionEditorNavigation.handleMainThreadRequest(message);
        return navigation.handled
          ? navigation
          : this._extensionCommands.handleMainThreadRequest(message);
      },
      debugExtReqSeen: this._debugExtReqSeen,
      setDebugExtReqSeen: (value) => {
        this._debugExtReqSeen = value;
      },
      debugExtReplySeen: this._debugExtReplySeen,
      setDebugExtReplySeen: (value) => {
        this._debugExtReplySeen = value;
      },
      debugMainThreadReplySeen: this._debugMainThreadReplySeen,
      setDebugMainThreadReplySeen: (value) => {
        this._debugMainThreadReplySeen = value;
      },
      onEvent: (payload) => {
        this._handleWorkbenchEvent(payload);
        this.onEvent(payload);
      },
      sendPayload: (payload) => {
        try {
          this.ext?.protocol.send(VSBuffer.wrap(payload));
        } catch {}
      },
      sendExt: (rpcId, method, args, cancellable = false) =>
        this._sendExt(rpcId, method, args, cancellable),
      checkWorkspaceExists: (folders, includes) =>
        checkWorkspaceContains(folders, includes, {
          log: (...args) => console.log(...args),
        }),
      startFileSearch: (includeFolder, options) =>
        searchWorkspaceFiles(
          {
            workspaceRoot: () => this.state.workspaceFolder,
            fsPathFromUri: (uri) => this._fsPathFromUri(uri),
            uriForPath: (filePath) => this._uriForPath(filePath),
            log: (...args) => console.log(...args),
          },
          includeFolder,
          options,
        ),
      tryOpenDocument: (uri, options) =>
        this._tryOpenDocument(uri, isRecord(options) ? options : {}),
      provideTextDocumentContent: (handle, uri) =>
        this._provideTextDocumentContent(handle, uri),
      readVirtualVscodeUriBuffer: (uri) =>
        this._readVirtualVscodeUriBuffer(uri),
      statVirtualVscodeUri: (uri) => this._statVirtualVscodeUri(uri),
      fsPathFromUri: (uri) => this._fsPathFromUri(uri),
      readLocalUriBuffer: (uri) => this._readLocalUriBuffer(uri),
      statLocalUri: (uri) => this._statLocalUri(uri),
      uriObjToStringSafe: (uri) => this._uriObjToStringSafe(uri),
      log: (...args) => console.log(...args),
    });
  }

  _handleWorkbenchEvent(payload: Record<string, unknown>): void {
    if (payload.type === "provider/completions" || payload.type === "provider/completions/registered") {
      this._completionWarmup.notify();
    }
    if (typeof payload.type === "string" && (
      payload.type.startsWith("provider/") || payload.type === "diagnostics/changeMany"
    )) this._startupMark(`intelligence.first.${payload.type}`);
    if (payload.type === "diagnostics/changeMany" || payload.type === "diagnostics/clear") {
      this._diagnosticSnapshots.apply(payload);
    }
    if (payload.type === "document/activeChanged" && typeof payload.path === "string") {
      this._extensionEditorNavigation.activeEditorChanged(
        payload.path,
        typeof payload.clientInstanceId === "string"
          ? payload.clientInstanceId
          : null,
      );
    }
    if (payload.type === "provider/semanticTokens") {
      const handle = Number(payload.handle);
      const mode = payload.range === true ? "range" : "full";
      if (Number.isFinite(handle)) {
        const key = `${handle}:${mode}`;
        const signature = JSON.stringify(payload.legend ?? null);
        if (this._semanticTokenProviderSignatures.get(key) === signature) {
          return;
        }
        this._semanticTokenProviderSignatures.set(key, signature);
      }
      this._semanticTokenProjections.providerChanged(payload.range === true);
      return;
    }
    if (payload.type === "provider/semanticTokens/didChange") {
      this._semanticTokenProjections.providerChanged(payload.range === true);
    }
  }

  /**
   * Ask the ext host to provide content for a virtual document URI.
   * @param {number} handle - The content provider handle (from $registerTextDocumentContentProvider).
   * @param {object} uri - The URI object to resolve.
   * @returns {Promise<string|null>} The document content or null.
   */
  async _provideTextDocumentContent(
    handle: number,
    uri: unknown,
  ): Promise<string | null> {
    return provideLocalTextDocumentContent(
      this._documentContentRuntime(),
      handle,
      uri,
    );
  }

  async _discoverServerRootPath(
    httpBase: string,
    folder: string | null,
    socketPath: string | null,
  ): Promise<string> {
    return discoverWorkbenchServerRootPath(httpBase, folder, socketPath);
  }

  _commitFromServerRootPath(serverRootPath: string): string | null {
    return commitFromWorkbenchServerRootPath(serverRootPath);
  }

  _buildExtensionsSnapshot(
    scannedExtensions: unknown[],
  ): Record<string, unknown> {
    return buildExtensionsSnapshot(scannedExtensions, {
      env: process.env,
      excludeIds: EXT_EXCLUDE_IDS,
      log: (...args) => console.log(...args),
    });
  }

  _sanitizeExtensionForInit(
    ext: unknown,
    authority: string | null,
  ): Record<string, unknown> | null {
    return sanitizeExtensionForInit(ext, authority, process.env);
  }

  async _scanExtensionsFromDisk(
    authority: string | null,
  ): Promise<Record<string, unknown>[]> {
    return scanExtensionsFromDisk(this._extensionCatalogRuntime(), authority);
  }

  _extensionIdentifierFrom(ext: unknown): string | null {
    return extensionIdentifierFrom(ext);
  }

  _resetSessionCaches(reason: string): void {
    this._completionSessionId = crypto.randomUUID();
    this._completionWarmup.reset();
    this._completionReadyPaths.clear();
    this._callHierarchySessions.releaseAll((providerHandle, sessionId) => {
      if (!this.ext?.protocol) return;
      this._sendExt(
        _rpcIds.ExtHostLanguageFeatures,
        "$releaseCallHierarchy",
        [providerHandle, sessionId],
        false,
      );
    });
    try {
      this._extRequests.rejectAll(new Error(reason || "session_reset"));
    } catch {}
    try {
      this._extRequests.clear();
      this._extRequests.resetReqIds();
    } catch {}
    this._activeEditorId = null;
    this._activeUriObj = null;
    this._activeTab = null;
    this._activeGeneration = null;
    this._clientEditorFacades.clear();
    this._projectedClientInstanceId = null;
    this._clientOperationGate.clear(reason || "session_reset");
    this._openingPaths.clear();
    this._openFilePending = 0;
    this._semanticTokenProviderSignatures.clear();
    this._semanticTokenProjections.clear(reason || "session_reset");
    this._documentRegistry.clearLocal();
    this._providerRegistry.clear();
    this._quickFixes.reset();
    this._diagnosticSnapshots.clear();
    this._webviews.clear(reason || "session_reset");
    this._extensionEditorNavigation.reset(reason || "session_reset");
    this._extensionActivation.reset(reason);
    this._extensionCommands.reset();
    this._extensionActivity.reset(reason);
    this._extensions = [];
    this._languageResolver.clear();
    this._rawExtensionConfigs = null;
    this._languageCatalogCache = null;
    this._extHandshake = {
      readySeen: false,
      initSent: false,
      initialized: false,
    };
    this._debugExtReqSeen = 0;
    this._debugExtReplySeen = 0;
    this._debugMainThreadReplySeen = 0;
    this._extMsgTrace = {
      enabled: EXT_MSG_TRACE,
      seen: 0,
      bytes: 0,
      maxBytes: 0,
      lastTs: 0,
    };
    this._extMsgCount = 0;
    this.state.ready = false;
    this.state.activePath = null;
    this.state.activeUri = null;
    this.state.activeLanguageId = null;
    this.state.lastOpenTs = null;
    this.state.docSymbolsProviderHandle = null;
    this.state.hoverProviderHandle = null;
  }

  _workspaceFromFolder(
    folder: string | null,
    authority: string | null,
  ): Record<string, unknown> | null {
    void authority;
    return workspaceFromFolder(this._extensionCatalogRuntime(), folder);
  }

  _uriForPath(
    pathStr: string,
    authority: string | null = this._authority,
  ): Record<string, unknown> {
    return buildUriForPath(
      this._useRemote,
      pathStr,
      authority ?? DEFAULT_REMOTE_AUTHORITY,
    );
  }

  _uriObjToStringSafe(uri: unknown): string {
    return stringifyUriSafe(uri);
  }

  _fsPathFromUri(uri: unknown): string | null {
    return fsPathFromLocalUri(uri);
  }

  _statPayloadFromFsStats(st: LocalFsStatsLike): Record<string, unknown> {
    return buildFsStatPayload(st);
  }

  async _readLocalUriBuffer(uri: unknown): Promise<Uint8Array> {
    return readLocalDocumentBuffer(this._documentContentRuntime(), uri);
  }

  async _statLocalUri(uri: unknown): Promise<Record<string, unknown>> {
    return statLocalDocumentUri(this._documentContentRuntime(), uri);
  }

  async _tryOpenDocument(
    uri: unknown,
    options: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    await this._documentInitialization;
    return openLocalDocument(this._documentContentRuntime(), uri, options);
  }

  _buildSettingsSchema(kind: string): Record<string, unknown> | null {
    return buildSettingsSchema(this._configurationRuntime(), kind);
  }

  _getVirtualVscodeContent(uri: unknown): string | null {
    return getVirtualVscodeContent(this._configurationRuntime(), uri);
  }

  _readVirtualVscodeUriBuffer(uri: unknown): Uint8Array | null {
    return readVirtualVscodeUriBuffer(this._configurationRuntime(), uri);
  }

  _statVirtualVscodeUri(uri: unknown): Record<string, unknown> | null {
    return statVirtualVscodeUri(this._configurationRuntime(), uri);
  }

  _extractExtensionConfigDefaults(
    scannedExtensions: unknown[],
  ): RawExtensionConfigDefaults {
    return extractExtensionConfigDefaults(scannedExtensions, (...args) =>
      console.log(...args),
    );
  }

  _buildConfigurationInitData(
    folder: string | null,
    authority: string | null,
  ): Record<string, unknown> {
    return buildConfigurationInitData(
      this._configurationRuntime(),
      folder,
      authority,
    );
  }

  _buildExtHostInitData({
    authority,
    commit,
    envData,
    scannedExtensions,
    folder,
    useRemote,
    productVersion,
  }: ExtHostInitOptions): Record<string, unknown> {
    return buildExtHostInitData(this._extensionCatalogRuntime(), {
      authority,
      commit,
      envData,
      scannedExtensions,
      folder,
      useRemote,
      productVersion,
    });
  }

  connect(params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (this._connecting) return Promise.reject(new Error("already connecting"));
    const pending = this._connectPreparedDocuments(params);
    this._documentInitialization = pending;
    void pending.catch(() => {});
    return pending;
  }

  private async _connectPreparedDocuments(
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    if (this._connecting) throw new Error("already connecting");
    if (!isRecord(params.initialDocuments)) throw new Error("initial_documents_required");
    this._resetSessionCaches("connect");
    this._connecting = true;
    const initializationEpoch = ++this._documentInitializationEpoch;
    try {
      const management = await spanTraceAsync("connect.management.total", () => connectManagementSession(
        this._managementRuntime(),
        params,
      ));
      const result = await spanTraceAsync("connect.extensionHost.total", () => connectExtensionHostSession(
        this._extensionHostRuntime(),
        management,
      ));
      if (initializationEpoch !== this._documentInitializationEpoch) throw new Error("document_initialization_superseded");
      if (!isRecord(params.initialDocuments)) throw new Error("initial_documents_required");
      this._documentRegistry.initializeDocuments(params.initialDocuments);
      this._activateInitializedDocuments();
      // Documents are present before primary-view activation or connect ACK.
      // Sidebar providers are independent of editor readiness. WebviewRuntime
      // fences their asynchronous continuation on session/workspace teardown.
      void spanTraceAsync("connect.primaryViews.activate", () => this._webviews.activatePrimaryViews())
        .catch(() => this._startupMark("connect.primaryViews.failed"));
      this._startupMark("connect.ready");
      return result;
    } finally {
      if (initializationEpoch === this._documentInitializationEpoch) this._connecting = false;
    }
  }

  private _captureClientEditorFacade(clientInstanceId: string): void {
    const path = this.state.activePath;
    const editorId = this._activeEditorId;
    if (!path || !editorId) {
      this._clientEditorFacades.delete(clientInstanceId);
      return;
    }
    this._clientEditorFacades.set(clientInstanceId, {
      clientInstanceId,
      path,
      editorId,
      uriObj: this._activeUriObj,
      uri: this.state.activeUri,
      languageId: this.state.activeLanguageId,
      tab: this._activeTab,
      generation: this._activeGeneration,
      lastOpenTs: this.state.lastOpenTs,
    });
  }

  private _projectClientEditorFacade(clientInstanceId: string): void {
    if (this._projectedClientInstanceId === clientInstanceId) return;
    const facade = this._clientEditorFacades.get(clientInstanceId) ?? null;
    this._projectedClientInstanceId = clientInstanceId;
    this._activeEditorId = facade?.editorId ?? null;
    this._activeUriObj = facade?.uriObj ?? null;
    this._activeTab = facade?.tab ?? null;
    this._activeGeneration = facade?.generation ?? null;
    this.state.activePath = facade?.path ?? null;
    this.state.activeUri = facade?.uri ?? null;
    this.state.activeLanguageId = facade?.languageId ?? null;
    this.state.lastOpenTs = facade?.lastOpenTs ?? null;
    this._sendExt(
      _rpcIds.ExtHostDocumentsAndEditors,
      "$acceptDocumentsAndEditorsDelta",
      [{ newActiveEditor: facade?.editorId ?? null }],
      false,
    );
    this._documentRegistry.syncPresentation();
  }

  private _projectedClientPath(): string | null {
    const clientInstanceId = this._projectedClientInstanceId;
    return clientInstanceId
      ? this._clientEditorFacades.get(clientInstanceId)?.path ?? null
      : null;
  }

  private _isPathClientForeground(documentPath: string): boolean {
    for (const facade of this._clientEditorFacades.values()) {
      if (facade.path === documentPath) return true;
    }
    return this._openingPaths.has(documentPath);
  }

  private _protectedDocumentPaths(): string[] {
    return Array.from(new Set([
      ...this._openingPaths.keys(),
      ...Array.from(
        this._clientEditorFacades.values(),
        (facade) => facade.path,
      ),
    ]));
  }

  private _trackOpeningPath(documentPath: string, delta: 1 | -1): void {
    if (!documentPath) return;
    const next = (this._openingPaths.get(documentPath) ?? 0) + delta;
    if (next > 0) this._openingPaths.set(documentPath, next);
    else this._openingPaths.delete(documentPath);
  }

  private async _runWithClientEditorFacade<T>(
    params: unknown,
    operation: () => Promise<T> | T,
    options: {
      label: string;
      timeoutMs: number;
      reentryKey?: string | null;
    },
  ): Promise<T> {
    const clientInstanceId = clientInstanceIdFrom(params);
    if (!clientInstanceId) {
      throw new Error("Missing required clientInstanceId");
    }
    this._recordClientProjectionTrace("queued", options.label, params);
    return this._clientOperationGate.run(
      clientInstanceId,
      async () => {
        this._recordClientProjectionTrace("entered", options.label, params);
        this._projectClientEditorFacade(clientInstanceId);
        this._recordClientProjectionTrace("projected", options.label, params);
        try {
          const result = await operation();
          this._recordClientProjectionTrace("completed", options.label, params);
          return result;
        } catch (error) {
          this._recordClientProjectionTrace("failed", options.label, params, error);
          throw error;
        }
      },
      options,
    );
  }

  clientActivePath(params: unknown): string | null {
    const clientInstanceId = clientInstanceIdFrom(params);
    return clientInstanceId
      ? this._clientEditorFacades.get(clientInstanceId)?.path ?? null
      : null;
  }

  async openFile(params: unknown = {}): Promise<Record<string, unknown>> {
    await this._documentInitialization;
    this._startupMark("document.firstOpen.begin");
    const requestedPath = isRecord(params) ? String(params.path ?? "") : "";
    const previousVersion = requestedPath
      ? this._documentRegistry.getVersion(requestedPath)
      : null;
    this._openFilePending += 1;
    this._trackOpeningPath(requestedPath, 1);
    try {
      const result = await this._runWithClientEditorFacade(params, async () => {
        const opened = await openWorkbenchFile(
          this._workspaceLifecycleRuntime(),
          params,
        );
        const clientInstanceId = clientInstanceIdFrom(params);
        if (clientInstanceId) this._captureClientEditorFacade(clientInstanceId);
        return opened;
      }, {
        label: `openFile:${requestedPath || "unknown"}`,
        timeoutMs: 30000,
        reentryKey: isRecord(params)
          ? String(params.requestId ?? params.request_id ?? "")
          : null,
      });
      const nextVersion = requestedPath
        ? this._documentRegistry.getVersion(requestedPath)
        : null;
      if (
        previousVersion !== null &&
        nextVersion !== null &&
        previousVersion !== nextVersion
      ) {
        this._semanticTokenProjections.invalidatePath(requestedPath);
      }
      this._startupMark("document.firstOpen.succeeded");
      if (result.ok !== false && requestedPath) this._completionReadyPaths.add(requestedPath);
      return result;
    } catch (error) {
      this._startupMark("document.firstOpen.failed");
      throw error;
    } finally {
      this._openFilePending = Math.max(0, this._openFilePending - 1);
      this._trackOpeningPath(requestedPath, -1);
      this._completionWarmup.notify();
    }
  }

  async initializeDocuments(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this._documentInitialization;
    const result = this._documentRegistry.initializeDocuments(params);
    this._activateInitializedDocuments();
    return result;
  }

  private _activateInitializedDocuments(): void {
    for (const language of new Set(this._documentRegistry.values().map(entry => entry.languageId))) {
      void this.activateLanguage(language).catch((error: unknown) => console.warn("[document_initialization] activation failed", language, error));
    }
  }

  reconcileLogicalDocuments(
    params: Record<string, unknown>,
  ): Record<string, unknown> {
    const result = this._documentRegistry.reconcileLogicalDocuments({
      ...params,
      clientForegroundPaths: this._protectedDocumentPaths(),
    });
    if (isUnknownArray(result.released)) {
      const releasedPaths = new Set(result.released.map((path) => String(path)));
      const removedEditors: string[] = [];
      for (const releasedPath of result.released) {
        this._completionReadyPaths.delete(String(releasedPath));
        this._semanticTokenProjections.invalidatePath(String(releasedPath));
      }
      for (const [clientInstanceId, facade] of this._clientEditorFacades) {
        if (!releasedPaths.has(facade.path)) continue;
        removedEditors.push(facade.editorId);
        this._clientEditorFacades.delete(clientInstanceId);
        if (this._projectedClientInstanceId === clientInstanceId) {
          this._projectedClientInstanceId = null;
          this._activeEditorId = null;
          this._activeUriObj = null;
          this._activeTab = null;
          this._activeGeneration = null;
          this.state.activePath = null;
          this.state.activeUri = null;
          this.state.activeLanguageId = null;
          this.state.lastOpenTs = null;
        }
      }
      if (removedEditors.length) {
        this._sendExt(
          _rpcIds.ExtHostDocumentsAndEditors,
          "$acceptDocumentsAndEditorsDelta",
          [{ removedEditors, newActiveEditor: this._activeEditorId }],
          false,
        );
      }
    }
    return result;
  }

  async hydrateLogicalDocument(
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const result = await this._documentRegistry.hydrateLogicalDocument(params);
    if (result.ok === true && typeof result.path === "string") {
      this._completionReadyPaths.add(result.path);
      this._completionWarmup.notify();
      this._semanticTokenProjections.invalidatePath(result.path);
      this._semanticTokenProjections.schedule(result.path);
    }
    return result;
  }

  /**
   * Push a full-text buffer update to the extension host for live diagnostics.
   * Uses $acceptModelChanged on ExtHostDocuments with isFlush:true.
   */
  private async _applyProjectedDidChange(
    params: unknown = {},
    opts: DidChangeOptions = {},
  ): Promise<Record<string, unknown>> {
    const documentPath = isRecord(params) ? String(params.path ?? "") : "";
    const result = await applyDidChange(
      this._workspaceLifecycleRuntime(),
      params,
      opts,
    );
    if (
      result.ok === true &&
      result.contentChanged === true &&
      documentPath
    ) {
      this._semanticTokenProjections.invalidatePath(documentPath);
    }
    return result;
  }

  async didChange(
    params: unknown = {},
    opts: DidChangeOptions = {},
  ): Promise<Record<string, unknown>> {
    const documentPath = isRecord(params) ? String(params.path ?? "") : "";
    return await this._runWithClientEditorFacade(
      params,
      async () => {
        const result = await this._applyProjectedDidChange(params, opts);
        const clientInstanceId = clientInstanceIdFrom(params);
        if (clientInstanceId) this._captureClientEditorFacade(clientInstanceId);
        return result;
      },
      {
        label: `didChange:${documentPath || "unknown"}`,
        timeoutMs: Math.max(5000, Number(opts.timeoutMs ?? 3000) + 5000),
      },
    );
  }

  runClientDocumentOperation<T>(
    params: unknown,
    label: string,
    operation: () => Promise<T> | T,
    timeoutMs = 30000,
  ): Promise<T> {
    return this._runWithClientEditorFacade(params, operation, {
      label,
      timeoutMs: Math.max(5000, Math.min(120000, timeoutMs)),
    });
  }

  async documentSymbols(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideDocumentSymbols(this._documentFeatureRuntime(), params);
  }

  async foldingRanges(params: unknown = {}): Promise<Record<string, unknown>> {
    return provideFoldingRanges(this._documentFeatureRuntime(), params);
  }

  /** Single-provider symbols path (for pinned handle callers). */
  async _symbolsSingle(
    providerHandle: number,
    path: string,
    authority: string,
    languageId: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return provideDocumentSymbolsSingle(this._documentFeatureRuntime(), {
      providerHandle,
      path,
      authority,
      languageId,
      timeoutMs: 15000,
      _retried: !!params?._retried,
    });
  }

  async _foldingRangesSingle(
    providerHandle: number,
    path: string,
    authority: string,
    languageId: string,
    context: Record<string, unknown>,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return provideFoldingRangesSingle(this._documentFeatureRuntime(), {
      providerHandle,
      path,
      authority,
      languageId,
      context,
      timeoutMs: 15000,
      _retried: !!params?._retried,
    });
  }

  async hover(params: unknown = {}): Promise<Record<string, unknown>> {
    return provideHover(this._documentFeatureRuntime(), params);
  }

  async documentHighlights(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideDocumentHighlights(this._codeNavigationRuntime(), params);
  }

  async references(params: unknown = {}): Promise<Record<string, unknown>> {
    return provideReferences(this._codeNavigationRuntime(), params);
  }

  async definitions(params: unknown = {}): Promise<Record<string, unknown>> {
    return provideDefinitions(this._codeNavigationRuntime(), params);
  }

  async implementations(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideImplementations(this._codeNavigationRuntime(), params);
  }

  async prepareCallHierarchy(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return prepareCallHierarchy(this._codeNavigationRuntime(), params);
  }

  async incomingCalls(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideIncomingCalls(this._codeNavigationRuntime(), params);
  }

  async outgoingCalls(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideOutgoingCalls(this._codeNavigationRuntime(), params);
  }

  releaseCallHierarchy(params: unknown = {}): Record<string, unknown> {
    return releaseCallHierarchy(this._codeNavigationRuntime(), params);
  }

  async _hoverSingle(
    providerHandle: number,
    path: string,
    lineNumber: number,
    column: number,
    authority: string,
    languageId: string,
  ): Promise<Record<string, unknown>> {
    void languageId;
    return provideHoverSingle(this._documentFeatureRuntime(), {
      providerHandle,
      path,
      lineNumber,
      column,
      authority,
    });
  }

  // ─── Completions ────────────────────────────────────────────────────
  async prepareCompletions(params: Record<string, unknown>): Promise<() => Promise<Record<string, unknown>>> {
    const sessionId = this._completionSessionId;
    const synced = await synchronizeCompletionText(this._completionRuntime(), params);
    return async () => {
      if (sessionId !== this._completionSessionId) return { ok: false, error: "stale_completion_session" };
      if (synced.ok !== true) return synced;
      return this.completions({ ...params, text: undefined });
    };
  }

  async completions(params: unknown = {}): Promise<Record<string, unknown>> {
    // A user request already warms these providers; do not schedule redundant
    // synthetic work if it wins the race against the readiness microtask.
    const input = isRecord(params) ? params : {};
    const documentPath = String(input.path ?? "");
    const languageId = this.resolveLanguageId(documentPath, "", input.languageId);
    const handles = this._providerRegistry.findAllProviderHandlesForDocument("completions", {
      path: documentPath, languageId, scheme: this._useRemote ? "vscode-remote" : "file",
      authority: String(input.authority ?? this._authority),
    });
    for (const handle of handles) {
      if (input.providerHandle == null || Number(input.providerHandle) === handle) {
        this._completionWarmup.markRequested(handle, languageId);
      }
    }
    const sessionId = this._completionSessionId;
    const reply = await provideCompletions(this._completionRuntime(), params);
    if (sessionId !== this._completionSessionId) return { ok: false, error: "stale_completion_session" };
    return reply.ok === true && isRecord(reply.result)
      ? { ok: true, result: { sessionId, ...reply.result } }
      : reply;
  }

  async documentColors(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideDocumentColors(this._documentColorRuntime(), params);
  }

  async colorPresentations(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideColorPresentations(this._documentColorRuntime(), params);
  }

  async inlayHints(params: unknown = {}): Promise<Record<string, unknown>> {
    return provideInlayHints(this._inlayHintsRuntime(), params);
  }

  codeActions(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this._quickFixes.call(method, params);
  }

  async resolveInlayHint(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return resolveInlayHint(this._inlayHintsRuntime(), params);
  }

  async releaseInlayHints(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return releaseInlayHints(this._inlayHintsRuntime(), params);
  }

  async inlineCompletions(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideInlineCompletions(this._inlineCompletionRuntime(), params);
  }

  async freeInlineCompletions(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return freeInlineCompletions(this._inlineCompletionRuntime(), params);
  }

  async handleInlineCompletionDidShow(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return handleInlineCompletionDidShow(
      this._inlineCompletionRuntime(),
      params,
    );
  }

  // Completion cache IDs belong to an extension-host/project session, not the
  // active editor. Resolve/dispose must not switch documents or sync their text.
  async resolveCompletionItem(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (params.sessionId !== this._completionSessionId) return { ok: false, error: "stale_completion_session" };
    const handle = params.providerHandle;
    const id = params.id;
    if (typeof handle !== "number" || !Number.isInteger(handle) || !isUnknownArray(id)
      || id.length !== 2 || !id.every(value => typeof value === "number" && Number.isInteger(value))) {
      return { ok: false, error: "invalid_completion_identity" };
    }
    const reply = await this._sendExtPending(
      _rpcIds.ExtHostLanguageFeatures, "$resolveCompletionItem", [handle, id], true,
      { timeoutMs: 30000, timeoutMessage: "Completion resolve timed out" },
    ).promise;
    if (params.sessionId !== this._completionSessionId) return { ok: false, error: "stale_completion_session" };
    if (isRecord(reply) && reply.type === 9) return { ok: true, result: reply.result };
    return { ok: false, error: "completion_resolve_failed" };
  }

  releaseCompletionItems(params: Record<string, unknown>): Record<string, unknown> {
    if (params.sessionId !== this._completionSessionId) return { ok: false, error: "stale_completion_session" };
    const handle = params.providerHandle;
    const cacheId = params.cacheId;
    if (typeof handle !== "number" || !Number.isInteger(handle)
      || typeof cacheId !== "number" || !Number.isInteger(cacheId)) return { ok: false, error: "invalid_completion_identity" };
    if (!this.ext?.protocol) return { ok: false, error: "extension_host_disconnected" };
    this._sendExt(_rpcIds.ExtHostLanguageFeatures, "$releaseCompletionItems", [handle, cacheId], false);
    return { ok: true };
  }

  // ─── Semantic Tokens ────────────────────────────────────────────────
  async semanticTokens(params: unknown = {}): Promise<Record<string, unknown>> {
    return provideSemanticTokens(this._semanticTokensRuntime(), params);
  }

  /** Single-provider semantic tokens path (for pinned handle callers). */
  async _semanticTokensSingle(
    providerHandle: number,
    path: string,
    authority: string,
    languageId: string,
    previousResultId: string,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    void languageId;
    return provideSemanticTokensSingle(this._semanticTokensRuntime(), {
      providerHandle,
      path,
      authority,
      previousResultId,
      timeoutMs,
    });
  }

  /** Parse a semantic tokens reply (type 7/8/9) into a structured result. Returns null on unrecognized. */
  _parseSemanticTokensReply(rep: unknown, legend: unknown): unknown {
    return parseSemanticTokensReply(
      rep,
      legend,
      (message) => console.log(message),
      (message) => console.warn(message),
    );
  }

  // ─── Semantic Tokens Range ──────────────────────────────────────────
  async semanticTokensRange(
    params: unknown = {},
  ): Promise<Record<string, unknown>> {
    return provideSemanticTokensRange(this._semanticTokensRuntime(), params);
  }

  _parseSemanticTokensDto(dto: unknown): unknown {
    return parseSemanticTokensDto(dto);
  }

  /** Get the semantic tokens legend for a language (tries all providers). */
  async getSemanticTokensLegend(languageId: string): Promise<unknown> {
    return loadSemanticTokensLegend(this._semanticTokensRuntime(), languageId);
  }

  // ─── Workspace Root Detection & Switching ────────────────────────────

  /**
   * Switch the ExtHost workspace to a new folder root.
   * Sends $acceptWorkspaceData so extensions (basedpyright, etc.) re-scope
   * their analysis to the new project.  Also re-subscribes the file watcher.
   */
  async _switchWorkspace(newFolder: string): Promise<Record<string, unknown>> {
    this._quickFixes.reset(true);
    this._webviews.clear("workspace_switch", false);
    const result = {
      ...(await switchWorkbenchWorkspace(
        this._workspaceLifecycleRuntime(),
        newFolder,
      )),
    } as Record<string, unknown>;
    await this._webviews.activatePrimaryViews();
    return result;
  }

  _clearProjectScopedSwitchState(reason: string): {
    rejectedPendingRequests: number;
    clearedBackgroundDocuments: number;
  } {
    this._completionSessionId = crypto.randomUUID();
    this._completionWarmup.reset();
    this._completionReadyPaths.clear();
    const removedEditors = Array.from(
      new Set(
        [...this._clientEditorFacades.values()].map((facade) => facade.editorId),
      ),
    );
    if (removedEditors.length) {
      this._sendExt(
        _rpcIds.ExtHostDocumentsAndEditors,
        "$acceptDocumentsAndEditorsDelta",
        [{ removedEditors, newActiveEditor: null }],
        false,
      );
    }
    this._clientEditorFacades.clear();
    this._projectedClientInstanceId = null;
    this._activeEditorId = null;
    this._activeUriObj = null;
    this._activeTab = null;
    this._activeGeneration = null;
    this.state.activePath = null;
    this.state.activeUri = null;
    this.state.activeLanguageId = null;
    this.state.lastOpenTs = null;
    const clearedBackgroundDocuments =
      this._documentRegistry.countBackground();
    this._semanticTokenProjections.clear(reason || "workspace_switch");
    this._extensionEditorNavigation.reset(reason || "workspace_switch");
    this._extensionCommands.resetContext();
    const rejectedPendingRequests = this._extRequests.rejectAll(
      new Error(reason || "workspace_switch"),
    );
    return { rejectedPendingRequests, clearedBackgroundDocuments };
  }

  // ─── File Watcher IPC ────────────────────────────────────────────────
  async _setupFileWatcher(workspaceRoot: string | null): Promise<void> {
    return setupWorkbenchWatcher(
      this._workspaceLifecycleRuntime(),
      workspaceRoot,
    );
  }

  async resubscribeWatcher(): Promise<void> {
    return resubscribeWorkbenchWatcher(this._workspaceLifecycleRuntime());
  }

  disconnect(): void {
    this._documentInitializationEpoch += 1;
    this._documentInitialization = undefined;
    disconnectSession(this._transportRuntime());
    this._resetSessionCaches("disconnect");
  }

  async languageCatalog(): Promise<Record<string, unknown>> {
    if (this._languageCatalogCache) return this._languageCatalogCache;
    if (!isUnknownArray(this._extensions) || this._extensions.length === 0) {
      try {
        await waitFor(
          () => isUnknownArray(this._extensions) && this._extensions.length > 0,
          { timeoutMs: 5000, intervalMs: 50 },
        );
      } catch {}
    }
    this._languageCatalogCache = await buildLanguageCatalog(
      this._extensionCatalogRuntime(),
      this._extensions,
    );
    return this._languageCatalogCache;
  }

  providers(): Record<string, unknown> {
    return this._providerRegistry.snapshot();
  }

  extensionActivitySnapshot(): Record<string, unknown> {
    return this._extensionActivity.snapshot();
  }

  async selectExtensionLog(
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const channelId =
      typeof params.channelId === "string" ? params.channelId.trim() : "";
    if (!channelId) throw new Error("Missing required param: channelId");
    return this._extensionActivity.selectLog(channelId);
  }

  _syncActiveEditorSelection(params: Record<string, unknown>): boolean {
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath || filePath !== this.state.activePath || !this._activeEditorId) {
      return false;
    }
    const raw = isRecord(params.selection) ? params.selection : {};
    const line = (value: unknown, fallback: number): number => {
      const numeric = Number(value);
      return Number.isFinite(numeric) ? Math.max(1, Math.trunc(numeric)) : fallback;
    };
    const startLineNumber = line(raw.startLineNumber, 1);
    const startColumn = line(raw.startColumn, 1);
    const endLineNumber = line(raw.endLineNumber, startLineNumber);
    const endColumn = line(raw.endColumn, startColumn);
    const selectionStartLineNumber = line(raw.selectionStartLineNumber, startLineNumber);
    const selectionStartColumn = line(raw.selectionStartColumn, startColumn);
    const positionLineNumber = line(raw.positionLineNumber, endLineNumber);
    const positionColumn = line(raw.positionColumn, endColumn);
    const requestedSource = typeof params.source === "string"
      ? params.source
      : "";
    const source = requestedSource === "mouse" || requestedSource === "keyboard"
        || requestedSource === "code.navigation" || requestedSource === "code.jump"
      ? requestedSource
      : "api";
    this._sendExt(
      _rpcIds.ExtHostEditors,
      "$acceptEditorPropertiesChanged",
      [
        this._activeEditorId,
        {
          options: null,
          selections: {
            selections: [{
              startLineNumber,
              startColumn,
              endLineNumber,
              endColumn,
              selectionStartLineNumber,
              selectionStartColumn,
              positionLineNumber,
              positionColumn,
            }],
            source,
          },
          visibleRanges: null,
        },
      ],
      false,
    );
    return true;
  }

  _syncExtensionCommandSelection(params: Record<string, unknown>): void {
    if (!this._syncActiveEditorSelection(params)) {
      throw new Error("Extension command target is not the active editor");
    }
  }

  async extensionEditorStateUpdate(
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return await this._runWithClientEditorFacade(params, () => {
      const path = typeof params.path === "string" ? params.path.trim() : "";
      if (!path || path !== this.state.activePath || !this._activeEditorId ||
          params.generation !== undefined && params.generation !== this._activeGeneration) {
        return { ok: false, activePath: this.state.activePath };
      }
      // Validate the entire delta before sending anything into the extension host.
      const properties = editorProperties(params);
      this._sendExt(_rpcIds.ExtHostEditors, "$acceptEditorPropertiesChanged",
        [this._activeEditorId, properties], false);
      return { ok: true, activePath: this.state.activePath };
    }, {
      label: "editorState.update",
      timeoutMs: 5000,
    });
  }

  extensionMenuResolve(
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this._runWithClientEditorFacade(
      params,
      () => this._extensionCommands.resolveMenu(params),
      {
        label: "extensionMenus.resolve",
        timeoutMs: 15000,
      },
    );
  }

  extensionCommandExecute(
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this._runWithClientEditorFacade(
      params,
      async () => {
        if (params.command !== "markdown.showPreviewToSide") return this._extensionCommands.execute(params);
        const existing = this._webviews.markdownPreview();
        if (existing) {
          this._syncExtensionCommandSelection(params);
          return { ok: true, hostId: existing.hostId };
        }
        const result = await this._extensionCommands.execute(params);
        return { ...result, hostId: this._webviews.markdownPreview()?.hostId };
      },
      {
        label: "extensionCommands.execute",
        timeoutMs: 35000,
      },
    );
  }

  async extensionNavigationComplete(
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return await this._runWithClientEditorFacade(
      params,
      () => this._extensionEditorNavigation.completeBackendOpen(params),
      {
        label: "extensionNavigation.complete",
        timeoutMs: 10000,
        reentryKey: String(params.requestId ?? params.request_id ?? ""),
      },
    );
  }

  async extensionEditorOperationComplete(
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return await this._runWithClientEditorFacade(
      params,
      () => this._extensionEditorNavigation.completeEditorOperation(params),
      {
        label: "editorOperation.complete",
        timeoutMs: 10000,
        reentryKey: String(params.operationId ?? params.operation_id ?? ""),
      },
    );
  }

  /** Find provider handle matching a languageId by scanning selector arrays. */
  _findProviderHandle(type: ProviderKind, languageId: string): number | null {
    try {
      return this._providerRegistry.findProviderHandle(type, languageId);
    } catch {
      return null;
    }
  }

  _findAllProviderHandles(type: ProviderKind, languageId: string): number[] {
    try {
      return this._providerRegistry.findAllProviderHandles(type, languageId);
    } catch {
      return [];
    }
  }

  /**
   * Replay cached provider registrations and session state via onEvent.
   * Called when a new frontend connects to an already-running adapter so it
   * receives the same events it would have seen during initial ext host boot.
   */
  resync(): Record<string, unknown> {
    const { replayed, events } = this._providerRegistry.buildResyncEvents();
    const diagnosticEvents = this._diagnosticSnapshots.buildResyncEvents();
    const diagnosticStats = this._diagnosticSnapshots.stats();
    const workspaceFolder =
      typeof this.state.workspaceFolder === "string" &&
      this.state.workspaceFolder
        ? this.state.workspaceFolder
        : null;

    // Provider replay alone is not enough for a late editor client: the editor
    // gates document-backed WBA calls on the workspace-ready baton.
    if (this.state.ready && workspaceFolder) {
      this.onEvent({
        type: "workspace/switched",
        ts_ms: Date.now(),
        to: workspaceFolder,
        workspaceFolder,
        readyForDocumentOpen: true,
        resync: true,
      });
    }

    for (const event of events) {
      this.onEvent({ ...event, ts_ms: Date.now() });
    }
    for (const event of diagnosticEvents) {
      this.onEvent(event);
    }
    this.onEvent(this._webviews.snapshot());
    console.error(
      `[resync] replayed providers: cmp=${replayed.completions} inlay=${replayed.inlayHints} inline=${replayed.inlineCompletions} semTok=${replayed.semanticTokens} folding=${replayed.foldingRanges} colors=${replayed.documentColors} diagnostics=${diagnosticStats.resources}`,
    );
    return {
      ok: true,
      ts_ms: Date.now(),
      replayed,
      diagnostics: diagnosticStats,
    };
  }

  async webviewAttach(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...(await this._webviews.attach(params)),
      webviewContextMenuContributed: this._extensionCommands.hasMenu(
        "webview/context",
      ),
    };
  }

  webviewMessage(params: Record<string, unknown>): Record<string, unknown> {
    return this._webviews.receiveBrowserMessage(params);
  }

  webviewOpenLink(params: Record<string, unknown>): Promise<unknown> {
    return this._runWithClientEditorFacade(params, async () => {
      const target = this._webviews.linkTarget(params);
      if (target.kind === "command") {
        return this._extensionCommands.execute({ ...params, surface: "webview", command: target.command, arguments: target.arguments });
      }
      return this._extensionEditorNavigation.openFromWorkbenchCommand(target.uri, target.options);
    }, { label: "webview.openLink", timeoutMs: 35000 });
  }

  webviewState(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this._webviews.setBrowserState(params);
  }

  webviewClientStateReset(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this._webviews.resetClientState(params);
  }

  webviewVisibility(params: Record<string, unknown>): Record<string, unknown> {
    return this._webviews.setVisibility(params);
  }

  webviewDispose(params: Record<string, unknown>): Record<string, unknown> {
    return this._webviews.dispose(params);
  }

  webviewWrapperHtml(surfaceId: string): string {
    return this._webviews.wrapper(surfaceId);
  }

  webviewDocumentHtml(
    surfaceId: string,
    resourceOrigin: string,
    bootstrapToken: string,
  ): string {
    return this._webviews.document(surfaceId, resourceOrigin, bootstrapToken);
  }

  webviewResource(
    surfaceId: string,
    resourceToken: string,
    scheme: string,
    authority: string,
    resourcePath: string,
  ) {
    return this._webviews.resource(
      surfaceId,
      resourceToken,
      scheme,
      authority,
      resourcePath,
    );
  }
}
