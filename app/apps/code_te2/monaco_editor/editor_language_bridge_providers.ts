import { isUnknownArray } from '../src/rpc/value-types.ts';
import { sharedModelProviders } from './shared_model_providers.ts';
import { provideWorkbenchCompletionItemsFromVscodeSuggest, resolveWorkbenchCompletionItem } from "./vscode_completion_vendor/suggest.js";
import { traceCompletion } from "./editor_completion_trace.ts";
import {
  provideWorkbenchInlayHintsFromVscodeMainThread,
  resolveWorkbenchInlayHintFromVscodeMainThread,
} from "./vscode_document_intelligence_vendor/inlayHints.ts";
import {
  freeWorkbenchInlineCompletionsFromVscodeMainThread,
  notifyWorkbenchInlineCompletionDidShowFromVscodeMainThread,
  provideWorkbenchInlineCompletionsFromVscodeMainThread,
} from "./vscode_document_intelligence_vendor/inlineCompletions.ts";
import {
  provideWorkbenchDocumentRangeSemanticTokensFromVscodeMainThread,
  provideWorkbenchDocumentSemanticTokensFromVscodeMainThread,
} from "./vscode_document_intelligence_vendor/semanticTokens.js";

export interface LanguageContext {
  uri: string;
  path: string;
  languageId: string;
  version: number;
}

interface SemanticTokensLegendLike {
  tokenTypes: string[];
  tokenModifiers: string[];
}

interface SemanticTokensRegistrationOptions {
  providerKey?: string;
  replay?: boolean;
}

interface LanguageBridgeState {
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
    MonacoDisposableLike | null
  >;
  semanticTokensChangeEmittersByLanguage: Record<
    string,
    SemanticTokensChangeEmitterLike
  >;
  semanticTokensLanguagesByEventHandle: Record<string, string[]>;
  completionProvidersByLanguage: Record<
    string,
    Record<string, CompletionProviderRegistrationLike>
  >;
  completionProviderDisposablesByLanguage: Record<
    string,
    MonacoDisposableLike | null
  >;
  completionProviderSignatureByLanguage: Record<string, string>;
  documentColorProvidersByLanguage: Record<
    string,
    Record<string, DocumentColorProviderRegistrationLike>
  >;
  documentColorProviderDisposablesByLanguage: Record<
    string,
    MonacoDisposableLike | null
  >;
  documentColorProviderSignatureByLanguage: Record<string, string>;
  inlayHintsProvidersByLanguage: Record<
    string,
    Record<string, InlayHintsProviderRegistrationLike>
  >;
  inlayHintsProviderDisposablesByKey: Record<
    string,
    MonacoDisposableLike | null
  >;
  inlayHintsProviderSignatureByKey: Record<string, string>;
  inlineCompletionProvidersByLanguage: Record<
    string,
    Record<string, InlineCompletionProviderRegistrationLike>
  >;
  inlineCompletionProviderDisposablesByKey: Record<
    string,
    MonacoDisposableLike | null
  >;
  inlineCompletionProviderSignatureByKey: Record<string, string>;
  semanticTokensLegendCache: Record<string, SemanticTokensLegendLike>;
  semanticTokensRangeFlag: Record<string, boolean>;
}

interface CompletionProviderRegistrationLike {
  selector?: unknown;
  handle: string;
  triggerCharacters: string[];
  supportsResolve: boolean;
}

interface DocumentColorProviderRegistrationLike {
  handle: string;
}

interface InlayHintsProviderRegistrationLike {
  handle: string;
  supportsResolve: boolean;
  displayName?: string | null;
  eventHandle?: number | null;
}

interface InlineCompletionProviderRegistrationLike {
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

interface GuardedCallResult {
  ok?: boolean;
  stale?: boolean;
  notReady?: boolean;
  canceled?: boolean;
  error?: string;
  result?: unknown;
}

interface MonacoUriLike {
  toString(): string;
}

export interface MonacoModelLike {
  uri?: MonacoUriLike;
  isDisposed?(): boolean;
  getLanguageId?(): string;
  getValue?(): string;
  getVersionId?(): number;
}

interface MonacoPositionLike {
  lineNumber?: number;
  column?: number;
}

interface MonacoRangeLike {
  startLineNumber?: number;
  startColumn?: number;
  endLineNumber?: number;
  endColumn?: number;
}

export interface MonacoCancellationTokenLike {
  isCancellationRequested?: boolean;
  onCancellationRequested?(callback: () => void): { dispose(): void };
}

// Basedpyright can register before its first semantic result is ready. VS Code
// leaves that provider request alive under Monaco cancellation rather than
// imposing the generic short RPC timeout, so keep the outer envelope beyond
// the WBA/ext-host budget without introducing retries or synthetic edits.
const SEMANTIC_TOKENS_ADAPTER_TIMEOUT_MS = 30000;
const SEMANTIC_TOKENS_CALL_TIMEOUT_MS = 36000;

interface MonacoCompletionContextLike {
  triggerKind?: number;
  triggerCharacter?: string;
}

interface MonacoColorLike {
  red?: number;
  green?: number;
  blue?: number;
  alpha?: number;
}

interface MonacoColorInformationLike {
  color?: MonacoColorLike;
  range?: MonacoRangeLike;
}

interface MonacoInlineCompletionContextLike extends Record<string, unknown> {
  triggerKind?: number;
}

interface MonacoDisposableLike {
  dispose(): void;
}

function isMonacoDisposable(value: unknown): value is MonacoDisposableLike {
  return value !== null && typeof value === 'object' &&
    'dispose' in value && typeof value.dispose === 'function';
}

interface SemanticTokensChangeEmitterLike {
  event(listener: () => void): MonacoDisposableLike;
  fire(): void;
}

export interface MonacoLanguagesLike {
  SymbolKind?: { Function?: number };
  FoldingRangeKind?: {
    fromValue?: (value: string) => unknown;
    Comment?: unknown;
    Imports?: unknown;
    Region?: unknown;
  };
  CompletionTriggerKind?: {
    TriggerCharacter?: number;
    TriggerForIncompleteCompletions?: number;
  };
  CompletionItemKind?: {
    Property?: number;
  };
  registerHoverProvider?: (
    selector: unknown,
    provider: {
      provideHover(
        model: MonacoModelLike,
        pos: MonacoPositionLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => unknown;
  registerDocumentSymbolProvider?: (
    selector: unknown,
    provider: {
      provideDocumentSymbols(
        model: MonacoModelLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => unknown;
  registerFoldingRangeProvider?: (
    selector: unknown,
    provider: {
      provideFoldingRanges(
        model: MonacoModelLike,
        context: unknown,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => unknown;
  registerDocumentHighlightProvider?: (
    selector: unknown,
    provider: {
      provideDocumentHighlights(
        model: MonacoModelLike,
        pos: MonacoPositionLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => unknown;
  registerDefinitionProvider?: (
    selector: unknown,
    provider: {
      provideDefinition(
        model: MonacoModelLike,
        pos: MonacoPositionLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => unknown;
  registerReferenceProvider?: (
    selector: unknown,
    provider: {
      provideReferences(
        model: MonacoModelLike,
        pos: MonacoPositionLike,
        context: Record<string, unknown>,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => unknown;
  registerImplementationProvider?: (
    selector: unknown,
    provider: {
      provideImplementation(
        model: MonacoModelLike,
        pos: MonacoPositionLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => unknown;
  registerCompletionItemProvider?: (
    selector: unknown,
    provider: {
      __te2WorkbenchProvider?: true;
      __te2ProviderKey?: string;
      triggerCharacters?: string[];
      resolveCompletionItem?(suggestion: Record<string, unknown>, token: MonacoCancellationTokenLike): unknown;
      provideCompletionItems(
        model: MonacoModelLike,
        pos: MonacoPositionLike,
        context: MonacoCompletionContextLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => MonacoDisposableLike | unknown;
  registerInlayHintsProvider?: (
    selector: unknown,
    provider: {
      __te2ProviderKey?: string;
      displayName?: string;
      provideInlayHints(
        model: MonacoModelLike,
        range: MonacoRangeLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
      resolveInlayHint?(
        hint: Record<string, unknown>,
        token: MonacoCancellationTokenLike,
      ): unknown;
      onDidChangeInlayHints?: unknown;
    },
  ) => MonacoDisposableLike | unknown;
  registerColorProvider?: (
    selector: unknown,
    provider: {
      __te2WorkbenchColorProvider?: true;
      __te2ProviderKey?: string;
      provideDocumentColors(
        model: MonacoModelLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
      provideColorPresentations(
        model: MonacoModelLike,
        colorInfo: MonacoColorInformationLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => MonacoDisposableLike | unknown;
  registerInlineCompletionsProvider?: (
    selector: unknown,
    provider: {
      __te2ProviderKey?: string;
      provideInlineCompletions(
        model: MonacoModelLike,
        position: MonacoPositionLike,
        context: MonacoInlineCompletionContextLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
      handleItemDidShow?(
        completions: Record<string, unknown>,
        item: Record<string, unknown>,
        updatedInsertText: string,
        editDeltaInfo: unknown,
      ): unknown;
      disposeInlineCompletions(
        completions: Record<string, unknown>,
        reason: Record<string, unknown>,
      ): void;
      groupId?: string;
      yieldsToGroupIds?: string[];
      excludesGroupIds?: string[];
      displayName?: string;
      debounceDelayMs?: number;
      toString?(): string;
    },
  ) => MonacoDisposableLike | unknown;
  registerDocumentRangeSemanticTokensProvider?: (
    selector: unknown,
    provider: {
      onDidChange?: (listener: () => void) => MonacoDisposableLike;
      getLegend(): SemanticTokensLegendLike;
      provideDocumentRangeSemanticTokens(
        model: MonacoModelLike,
        range: MonacoRangeLike,
        token: MonacoCancellationTokenLike,
      ): unknown;
    },
  ) => unknown;
  registerDocumentSemanticTokensProvider?: (
    selector: unknown,
    provider: {
      onDidChange?: (listener: () => void) => MonacoDisposableLike;
      getLegend(): SemanticTokensLegendLike;
      provideDocumentSemanticTokens(
        model: MonacoModelLike,
        lastResultId: string | null | undefined,
        token: MonacoCancellationTokenLike,
      ): unknown;
      releaseDocumentSemanticTokens(resultId: string): void;
    },
  ) => unknown;
}

interface MonacoLike {
  Range: new (
    startLineNumber: number,
    startColumn: number,
    endLineNumber: number,
    endColumn: number,
  ) => unknown;
  Uri?: {
    parse?(value: string): unknown;
    file?(value: string): unknown;
  };
  languages: MonacoLanguagesLike;
}

export interface CopilotRequestOptions {
  explicit: boolean;
  completions: boolean;
  edits: boolean;
}

interface CreateEditorLanguageBridgeProvidersDeps {
  copilotActive?(): boolean;
  provideCopilot?(model: MonacoModelLike, line: number, column: number,
    request: CopilotRequestOptions, token: MonacoCancellationTokenLike): Promise<unknown>;
  getMonaco(): MonacoLike | null;
  getLanguageWorkersEnabled(): boolean;
  getDisableSemanticTokens(): boolean;
  getCurrentPath(): string | null;
  getHasModel(): boolean;
  getCurrentLanguageContext(): LanguageContext | null;
  isEditorFocused?(): boolean;
  callWorkbenchProviderGuarded(
    kind: "hover" | "symbols" | "folding_ranges",
    method: string,
    params: Record<string, unknown>,
    ctx: LanguageContext | null,
    opts?: {
      timeoutMs?: number;
      cancelToken?: MonacoCancellationTokenLike | null;
    },
  ): Promise<GuardedCallResult>;
  editorWorkbenchCall(
    method: string,
    params: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ): Promise<unknown>;
  absPathFromVscodeUri(raw: string): string | null;
  monacoRangeFromProtoRange(range: unknown): unknown;
  projectMonacoHoverContents(raw: unknown): {
    contents: unknown[];
    codeLanguages: string[];
  };
  prepareHoverContents?(contents: unknown[], context: LanguageContext): unknown[];
  ensureTextmateTokenization(languageId: unknown, filePath: unknown): Promise<boolean>;
  flushMirrorDebounce(): void;
  ensureWorkbenchLanguageCatalogInstalled(): Promise<void>;
  getWorkbenchLanguageIds(): Iterable<string, unknown, unknown>;
  languageBridge: LanguageBridgeState;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !isUnknownArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] | null {
  return isUnknownArray(value) ? value : null;
}

function documentSymbolProviderSelector(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  langId: string,
): unknown {
  if (deps.getLanguageWorkersEnabled()) return langId;
  return { language: langId, scheme: "file", exclusive: true };
}

function foldingRangeProviderSelector(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  langId: string,
): unknown {
  if (deps.getLanguageWorkersEnabled()) return langId;
  return { language: langId, scheme: "file", exclusive: true };
}

function normalizeDocumentSymbols(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  raw: unknown,
): unknown[] {
  const input = asArray(raw);
  const monacoRef = deps.getMonaco();
  if (!input || !monacoRef || !monacoRef.languages) return [];

  const defaultKind =
    monacoRef.languages.SymbolKind &&
    typeof monacoRef.languages.SymbolKind.Function === "number"
      ? monacoRef.languages.SymbolKind.Function
      : 11;

  const mapOne = (item: unknown): unknown => {
    const symbol = asRecord(item);
    const location = asRecord(symbol && symbol.location);
    const protoRange =
      symbol && symbol.range !== undefined
        ? symbol.range
        : location
          ? location.range
          : null;
    const range = deps.monacoRangeFromProtoRange(protoRange);
    const selectionRange = deps.monacoRangeFromProtoRange(
      symbol && symbol.selectionRange !== undefined
        ? symbol.selectionRange
        : protoRange,
    );
    const children = asArray(symbol && symbol.children)
      ? (symbol!.children as unknown[]).map(mapOne)
      : [];

    let detail = symbol && symbol.detail != null ? String(symbol.detail) : "";
    if (!detail && symbol && symbol.containerName != null)
      detail = String(symbol.containerName);

    return {
      name: String((symbol && symbol.name) || ""),
      detail,
      kind: Number(symbol && symbol.kind != null ? symbol.kind : defaultKind),
      tags: asArray(symbol && symbol.tags) || [],
      range: range || new monacoRef.Range(1, 1, 1, 1),
      selectionRange:
        selectionRange || range || new monacoRef.Range(1, 1, 1, 1),
      children,
    };
  };

  return input.map(mapOne);
}

function monacoFoldingRangeKindFromProto(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  kind: unknown,
): unknown {
  const monacoRef = deps.getMonaco();
  const foldingKinds =
    monacoRef && monacoRef.languages
      ? monacoRef.languages.FoldingRangeKind
      : null;
  if (!kind || !foldingKinds) return undefined;

  let value = "";
  if (typeof kind === "string") value = kind;
  else {
    const kindRecord = asRecord(kind);
    if (kindRecord && typeof kindRecord.value === "string")
      value = kindRecord.value;
  }
  if (!value) return undefined;
  if (typeof foldingKinds.fromValue === "function")
    return foldingKinds.fromValue(value);
  if (value === "comment" && foldingKinds.Comment) return foldingKinds.Comment;
  if (value === "imports" && foldingKinds.Imports) return foldingKinds.Imports;
  if (value === "region" && foldingKinds.Region) return foldingKinds.Region;
  return undefined;
}

function normalizeFoldingRanges(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  raw: unknown,
): Array<Record<string, unknown>> | null {
  const input = asArray(raw);
  if (!input) return null;

  const out: Array<Record<string, unknown>> = [];
  for (const item of input) {
    const range = asRecord(item);
    const start = Number(range && range.start);
    const end = Number(range && range.end);
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 1 ||
      end <= start
    )
      continue;
    const normalized: Record<string, unknown> = { start, end };
    const kind = monacoFoldingRangeKindFromProto(deps, range && range.kind);
    if (kind) normalized.kind = kind;
    out.push(normalized);
  }
  return out;
}

function extractGuardedPayload(
  result: GuardedCallResult,
): Record<string, unknown> | null {
  const direct = asRecord(result.result);
  return direct;
}

function extractWorkbenchPayload(
  result: unknown,
): Record<string, unknown> | null {
  const record = asRecord(result);
  if (!record) return null;
  const inner = asRecord(record.result);
  return inner || record;
}

type LanguagePositionProviderKind =
  | "documentHighlights"
  | "definitions"
  | "references"
  | "implementations";

function languagePositionProviderSet(
  state: LanguageBridgeState,
  kind: LanguagePositionProviderKind,
): Set<string> {
  if (kind === "documentHighlights") return state.registeredDocumentHighlights;
  if (kind === "definitions") return state.registeredDefinitions;
  if (kind === "references") return state.registeredReferences;
  return state.registeredImplementations;
}

function modelMatchesContext(
  model: MonacoModelLike,
  context: LanguageContext | null,
): context is LanguageContext {
  return !!(
    context &&
    model &&
    model.uri &&
    String(model.uri.toString()) === String(context.uri)
  );
}

function workbenchResultArray(result: unknown): unknown[] {
  const payload = extractWorkbenchPayload(result);
  if (!payload || payload.ok === false) return [];
  return asArray(payload.result) || [];
}

function monacoUriFromLocation(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  location: Record<string, unknown>,
): unknown | null {
  const monacoRef = deps.getMonaco();
  const rawUri = typeof location.uri === "string" ? location.uri : "";
  if (rawUri && monacoRef?.Uri?.parse) {
    try {
      return monacoRef.Uri.parse(rawUri);
    } catch (_) {}
  }
  const path = typeof location.path === "string" ? location.path : "";
  if (path && monacoRef?.Uri?.file) {
    try {
      return monacoRef.Uri.file(path);
    } catch (_) {}
  }
  return null;
}

function normalizeMonacoLocations(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  result: unknown,
): Record<string, unknown>[] {
  const locations: Record<string, unknown>[] = [];
  for (const rawLocation of workbenchResultArray(result)) {
    const location = asRecord(rawLocation);
    if (!location) continue;
    const uri = monacoUriFromLocation(deps, location);
    const range = deps.monacoRangeFromProtoRange(
      location.selectionRange ?? location.range,
    );
    if (!uri || !range) continue;
    locations.push({ uri, range });
  }
  return locations;
}

function registerLanguagePositionProvider(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  kind: LanguagePositionProviderKind,
  langId: string,
  retain: (registration: unknown) => void,
): void {
  if (!langId || deps.getLanguageWorkersEnabled()) return;
  const registered = languagePositionProviderSet(deps.languageBridge, kind);
  if (registered.has(langId)) return;
  const monacoRef = deps.getMonaco();
  if (!monacoRef?.languages) return;

  const call = (
    method: string,
    model: MonacoModelLike,
    position: MonacoPositionLike,
    token: MonacoCancellationTokenLike,
    extra: Record<string, unknown> = {},
  ): Promise<unknown> => {
    if (token?.isCancellationRequested) return Promise.resolve([]);
    const context = deps.getCurrentLanguageContext();
    if (!modelMatchesContext(model, context)) return Promise.resolve([]);
    deps.flushMirrorDebounce();
    return deps.editorWorkbenchCall(
      method,
      {
        uri: context.uri,
        path: context.path,
        languageId: context.languageId,
        lineNumber: Number(position?.lineNumber || 1),
        column: Number(position?.column || 1),
        timeoutMs: 8000,
        ...extra,
      },
      { timeoutMs: 10000 },
    );
  };

  let registration: unknown;
  if (
    kind === "documentHighlights" &&
    monacoRef.languages.registerDocumentHighlightProvider
  ) {
    registration = monacoRef.languages.registerDocumentHighlightProvider(langId, {
      provideDocumentHighlights(model, position, token) {
        return call("document_highlights", model, position, token)
          .then((result) =>
            workbenchResultArray(result)
              .map((rawHighlight) => {
                const highlight = asRecord(rawHighlight);
                const range = deps.monacoRangeFromProtoRange(highlight?.range);
                if (!highlight || !range) return null;
                return {
                  range,
                  kind: Number.isFinite(Number(highlight.kind))
                    ? Number(highlight.kind)
                    : 0,
                };
              })
              .filter((item) => item !== null),
          )
          .catch(() => []);
      },
    });
  } else if (
    kind === "definitions" &&
    monacoRef.languages.registerDefinitionProvider
  ) {
    registration = monacoRef.languages.registerDefinitionProvider(langId, {
      provideDefinition(model, position, token) {
        return call("definition", model, position, token)
          .then((result) => normalizeMonacoLocations(deps, result))
          .catch(() => []);
      },
    });
  } else if (
    kind === "references" &&
    monacoRef.languages.registerReferenceProvider
  ) {
    registration = monacoRef.languages.registerReferenceProvider(langId, {
      provideReferences(model, position, context, token) {
        return call("references", model, position, token, {
          includeDeclaration: context?.includeDeclaration !== false,
        })
          .then((result) => normalizeMonacoLocations(deps, result))
          .catch(() => []);
      },
    });
  } else if (
    kind === "implementations" &&
    monacoRef.languages.registerImplementationProvider
  ) {
    registration = monacoRef.languages.registerImplementationProvider(langId, {
      provideImplementation(model, position, token) {
        return call("implementations", model, position, token)
          .then((result) => normalizeMonacoLocations(deps, result))
          .catch(() => []);
      },
    });
  } else {
    return;
  }

  retain(registration);
  registered.add(langId);
  console.log(`[providers] registered WBA ${kind} bridge for lang=${langId}`);
}

function completionPropertyKind(
  deps: CreateEditorLanguageBridgeProvidersDeps,
): number {
  const monacoRef = deps.getMonaco();
  return monacoRef &&
    monacoRef.languages &&
    monacoRef.languages.CompletionItemKind &&
    typeof monacoRef.languages.CompletionItemKind.Property === "number"
    ? monacoRef.languages.CompletionItemKind.Property
    : 9;
}

function documentColorProviderSelector(
  deps: CreateEditorLanguageBridgeProvidersDeps,
  langId: string,
): unknown {
  if (deps.getLanguageWorkersEnabled()) return langId;
  return { language: langId, scheme: "file", exclusive: true };
}

export function createEditorLanguageBridgeProviders(
  input: CreateEditorLanguageBridgeProvidersDeps,
): {
  dispose(): void;
  cacheCompletionProviderRegistration(
    langId: string,
    registration: CompletionProviderRegistrationLike,
  ): void;
  cacheDocumentColorProviderRegistration(
    langId: string,
    registration: DocumentColorProviderRegistrationLike,
  ): void;
  cacheInlayHintsProviderRegistration(
    langId: string,
    registration: InlayHintsProviderRegistrationLike,
  ): void;
  cacheInlineCompletionProviderRegistration(
    langId: string,
    registration: InlineCompletionProviderRegistrationLike,
  ): void;
  cacheLanguageProviderRegistration(
    kind:
      | "documentHighlights"
      | "definitions"
      | "references"
      | "implementations",
    langId: string,
  ): void;
  registerSemanticTokensWithLegend(
    langId: string,
    legend: SemanticTokensLegendLike,
    isRange?: boolean,
    options?: SemanticTokensRegistrationOptions,
  ): void;
  fireSemanticTokensChanged(langId?: string | null): void;
  resetDynamicProviderCaches(reason?: string): void;
  installWorkbenchLanguageBridgeProviders(): void;
  hydrateProviderSnapshot(snapshot: unknown): {
    completions: number;
    documentColors: number;
    documentHighlights: number;
    definitions: number;
    references: number;
    implementations: number;
    inlayHints: number;
    inlineCompletions: number;
    semanticTokens: number;
  };
} {
  let disposed = false;
  let copilotRegistered = false;
  const staticProviderDisposables = new Set<MonacoDisposableLike>();
  const emitterCleanups = new Set<() => void>();
  const providerFacades = new WeakMap<MonacoLanguagesLike, MonacoLanguagesLike>();
  const deps: CreateEditorLanguageBridgeProvidersDeps = {
    ...input,
    getMonaco() {
      if (disposed) return null;
      const monaco = input.getMonaco();
      if (!monaco) return null;
      let languages = providerFacades.get(monaco.languages);
      if (!languages) {
        languages = sharedModelProviders(monaco.languages, {
          context: () => disposed ? null : input.getCurrentLanguageContext(),
          focused: () => !disposed && (input.isEditorFocused?.() ?? false),
        });
        providerFacades.set(monaco.languages, languages);
      }
      return { ...monaco, languages };
    },
    getCurrentPath: () => disposed ? null : input.getCurrentPath(),
    getCurrentLanguageContext: () => disposed ? null : input.getCurrentLanguageContext(),
    async editorWorkbenchCall(method, params, options) {
      const cleanup = method === 'completions_release' || method === 'inlay_hints_release' ||
        method === 'inline_completions_free';
      if (disposed && !cleanup) return null;
      const result = await input.editorWorkbenchCall(method, params, options);
      // Retained-result DTOs must reach their disposer even if the owner stopped
      // in flight; dropping them here would leak extension-host cache entries.
      const retained = method === 'completions' || method === 'inlay_hints' ||
        method === 'inline_completions';
      return disposed && !retained && !cleanup ? null : result;
    },
    async callWorkbenchProviderGuarded(kind, method, params, context, options) {
      if (disposed) return { ok: false, stale: true };
      const result = await input.callWorkbenchProviderGuarded(kind, method, params, context, options);
      return disposed ? { ok: false, stale: true } : result;
    },
  };

  function retainStaticProvider(registration: unknown): void {
    if (isMonacoDisposable(registration)) staticProviderDisposables.add(registration);
  }

  let semanticTokensDisableLogged = false;
  const pendingSemanticTokenInvalidations = new Set<string>();
  let semanticTokenInvalidationScheduled = false;

  function logSemanticTokensDisabledOnce(): void {
    if (semanticTokensDisableLogged) return;
    semanticTokensDisableLogged = true;
    try {
      console.log("[semanticTokens] disabled by __debugDisableSemanticTokens");
    } catch (_) {}
  }

  function createSemanticTokensChangeEmitter(): SemanticTokensChangeEmitterLike {
    const listeners = new Set<() => void>();
    emitterCleanups.add(() => listeners.clear());
    return {
      event(listener: () => void): MonacoDisposableLike {
        if (!disposed) listeners.add(listener);
        return {
          dispose(): void {
            listeners.delete(listener);
          },
        };
      },
      fire(): void {
        if (disposed) return;
        for (const listener of Array.from(listeners)) {
          try {
            listener();
          } catch (_) {}
        }
      },
    };
  }

  function semanticTokensChangeEmitterForLanguage(
    langId: string,
  ): SemanticTokensChangeEmitterLike {
    const key = String(langId || "");
    let emitter =
      deps.languageBridge.semanticTokensChangeEmittersByLanguage[key];
    if (!emitter) {
      emitter = createSemanticTokensChangeEmitter();
      deps.languageBridge.semanticTokensChangeEmittersByLanguage[key] = emitter;
    }
    return emitter;
  }

  function fireSemanticTokensChanged(langId?: string | null): void {
    if (disposed) return;
    if (langId) {
      pendingSemanticTokenInvalidations.add(String(langId));
    } else {
      for (const key of Object.keys(
        deps.languageBridge.semanticTokensChangeEmittersByLanguage,
      )) {
        pendingSemanticTokenInvalidations.add(key);
      }
    }
    if (semanticTokenInvalidationScheduled) return;
    semanticTokenInvalidationScheduled = true;
    void Promise.resolve().then(() => {
      semanticTokenInvalidationScheduled = false;
      if (disposed) return;
      const languages = Array.from(pendingSemanticTokenInvalidations);
      pendingSemanticTokenInvalidations.clear();
      for (const language of languages) {
        const emitter =
          deps.languageBridge.semanticTokensChangeEmittersByLanguage[language];
        if (!emitter) continue;
        try {
          console.log(
            "[semanticTokens] invalidating provider for " + language,
          );
        } catch (_) {}
        emitter.fire();
      }
    });
  }

  function semanticTokensRegistrationSignature(
    legend: SemanticTokensLegendLike,
    mode: "full" | "range",
  ): string {
    return JSON.stringify([
      mode,
      legend.tokenTypes.map(String),
      legend.tokenModifiers.map(String),
    ]);
  }

  function semanticTokensProviderKeys(langId: string): Set<string> {
    let keys =
      deps.languageBridge.semanticTokensProviderKeysByLanguage[langId];
    if (!keys) {
      keys = new Set<string>();
      deps.languageBridge.semanticTokensProviderKeysByLanguage[langId] = keys;
    }
    return keys;
  }

  function disposeSemanticTokensProvider(langId: string): void {
    const disposable =
      deps.languageBridge.semanticTokensProviderDisposablesByLanguage[langId];
    if (disposable && typeof disposable.dispose === "function") {
      try {
        disposable.dispose();
      } catch (_) {}
    }
    deps.languageBridge.semanticTokensProviderDisposablesByLanguage[langId] =
      null;
  }

  function selectorLanguagesFromSnapshot(selectorRaw: unknown): string[] {
    const selectorList = asArray(selectorRaw) || [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const rawSelector of selectorList) {
      const directLanguage =
        typeof rawSelector === "string" ? rawSelector.trim() : "";
      const selector = asRecord(rawSelector);
      const langId =
        directLanguage ||
        (selector && typeof selector.language === "string"
          ? selector.language
          : "");
      if (!langId || seen.has(langId)) continue;
      seen.add(langId);
      out.push(langId);
    }
    return out;
  }

  function disposeProviderRecord(
    record: Record<string, MonacoDisposableLike | null>,
  ): void {
    for (const disposable of Object.values(record)) {
      if (disposable && typeof disposable.dispose === "function") {
        try {
          disposable.dispose();
        } catch (_) {}
      }
    }
  }

  function getCompletionRegistrations(
    langId: string,
  ): CompletionProviderRegistrationLike[] {
    const languageCache =
      deps.languageBridge.completionProvidersByLanguage[langId];
    if (!languageCache) return [];
    return Object.values(languageCache);
  }

  function getCompletionRegistrationSignature(
    entry: CompletionProviderRegistrationLike,
  ): string {
    const triggerCharacters = isUnknownArray(entry.triggerCharacters)
      ? entry.triggerCharacters.map(String).sort().join(",")
      : "";
    return (
      String(entry.handle) +
      "::" +
      triggerCharacters +
      "::" +
      (entry.supportsResolve ? "1" : "0") + "::" + JSON.stringify(entry.selector)
    );
  }

  function getCompletionProviderSignature(
    entries: CompletionProviderRegistrationLike[],
  ): string {
    return entries.map(getCompletionRegistrationSignature).sort().join("|");
  }

  function ensureCompletionProviderRegistered(langId: string): void {
    const monacoRef = deps.getMonaco();
    if (
      !monacoRef ||
      !monacoRef.languages ||
      !monacoRef.languages.registerCompletionItemProvider
    )
      return;
    if (deps.getLanguageWorkersEnabled()) return;
    const entries = getCompletionRegistrations(langId);
    if (!entries.length) return;
    const handles = entries.map(entry => entry.handle);
    if (!handles.length) return;
    const nextSignature = getCompletionProviderSignature(entries);
    if (
      nextSignature &&
      deps.languageBridge.completionProviderSignatureByLanguage[langId] ===
        nextSignature &&
      deps.languageBridge.completionProviderDisposablesByLanguage[langId]
    ) {
      return;
    }

    const existingDisposable =
      deps.languageBridge.completionProviderDisposablesByLanguage[langId];
    if (
      existingDisposable &&
      typeof existingDisposable.dispose === "function"
    ) {
      try {
        existingDisposable.dispose();
      } catch (_) {}
    }

    // Preserve provider identity, selectors, trigger characters and incomplete
    // state. Monaco's own suggest model can now reuse/requery each list separately.
    const registrations = entries.map(entry => monacoRef.languages!.registerCompletionItemProvider!(
      completionSelector(entry.selector, langId), {
        __te2WorkbenchProvider: true,
        __te2ProviderKey: JSON.stringify([langId, getCompletionRegistrationSignature(entry)]),
        triggerCharacters: entry.triggerCharacters,
        async provideCompletionItems(model, pos, context, token) {
          if (disposed || token.isCancellationRequested) return { suggestions: [] };
          deps.flushMirrorDebounce();
          return provideWorkbenchCompletionItemsFromVscodeSuggest({
            providerHandle: Number(entry.handle), languageId: langId, model, position: pos, context,
            monacoTriggerKinds: monacoRef.languages!.CompletionTriggerKind || null,
            propertyKind: completionPropertyKind(deps),
            getCurrentPath: deps.getCurrentPath, absPathFromVscodeUri: deps.absPathFromVscodeUri,
            isCancelled: () => disposed || !!token.isCancellationRequested,
            releaseCompletionItems: params => deps.editorWorkbenchCall("completions_release", params),
            async callWorkbenchCompletions(params, opts) {
              const request = traceCompletion("completion.sent", { language: langId, handle: entry.handle });
              try {
                const result = await deps.editorWorkbenchCall("completions", {
                  ...params, ...(request ? { debugRequestId: request } : {}),
                }, opts);
                traceCompletion("completion.reply", { language: langId, request });
                return result;
              } catch (error) {
                traceCompletion("completion.failed", { language: langId, request });
                throw error;
              }
            },
          });
        },
        ...(entry.supportsResolve ? {
          resolveCompletionItem: (suggestion: Record<string, unknown>, token: MonacoCancellationTokenLike) =>
            resolveWorkbenchCompletionItem(suggestion, completionPropertyKind(deps),
              (params, options) => deps.editorWorkbenchCall("completions_resolve", params, options),
              () => disposed || !!token.isCancellationRequested),
        } : {}),
      },
    ));
    deps.languageBridge.completionProviderDisposablesByLanguage[langId] = {
      dispose() {
        for (const registration of registrations) {
          const disposable = registration as MonacoDisposableLike | null;
          disposable?.dispose?.();
        }
      },
    };
    deps.languageBridge.completionProviderSignatureByLanguage[langId] = nextSignature;
    traceCompletion("provider.monacoRegistered", { language: langId, handles: handles.join(",") });
  }

  function completionSelector(selector: unknown, language: string): unknown {
    if (!isUnknownArray(selector)) return language;
    // WBA uses vscode-remote URIs, while Monaco uses local file URIs for the
    // same documents. Keep language/glob scoring in Monaco; WBA rechecks matches.
    return selector.map(raw => {
      const filter = asRecord(raw);
      if (!filter) return raw;
      return { ...filter, scheme: filter.scheme === "vscode-remote" ? "file" : filter.scheme };
    });
  }

  function ensureCompletionProvidersRegistered(_langId: string): void {
    ensureCompletionProviderRegistered("*");
  }

  function cacheCompletionProviderRegistration(
    langId: string,
    registration: CompletionProviderRegistrationLike,
  ): void {
    if (disposed) return;
    if (!langId) return;
    // One registry slot across languages prevents duplicate registrations for
    // providers whose selector contains both a language and a path-only filter.
    const selector = registration.selector ?? [{ language: langId }];
    langId = "*";
    const handleKey =
      registration.handle != null ? String(registration.handle).trim() : "";
    if (!handleKey) return;
    if (!deps.languageBridge.completionProvidersByLanguage[langId]) {
      deps.languageBridge.completionProvidersByLanguage[langId] =
        Object.create(null);
    }
    deps.languageBridge.completionProvidersByLanguage[langId][handleKey] = {
      handle: handleKey,
      selector,
      triggerCharacters: isUnknownArray(registration.triggerCharacters)
        ? registration.triggerCharacters.map(String).filter(Boolean)
        : [],
      supportsResolve: !!registration.supportsResolve,
    };
    ensureCompletionProvidersRegistered(langId);
  }

  function getDocumentColorRegistrations(
    langId: string,
  ): DocumentColorProviderRegistrationLike[] {
    const languageCache =
      deps.languageBridge.documentColorProvidersByLanguage[langId];
    if (!languageCache) return [];
    return Object.values(languageCache);
  }

  function getDocumentColorProviderHandles(
    entries: DocumentColorProviderRegistrationLike[],
  ): string[] {
    return entries
      .map((entry) => String(entry.handle || "").trim())
      .filter(Boolean)
      .sort((left, right) => Number(left) - Number(right));
  }

  function getDocumentColorProviderSignature(
    entries: DocumentColorProviderRegistrationLike[],
  ): string {
    return getDocumentColorProviderHandles(entries).join("|");
  }

  function numberFrom(value: unknown, fallback = 0): number {
    const next = Number(value);
    return Number.isFinite(next) ? next : fallback;
  }

  function normalizeMonacoColor(raw: unknown): Record<string, number> | null {
    if (isUnknownArray(raw) && raw.length >= 4) {
      return {
        red: numberFrom(raw[0]),
        green: numberFrom(raw[1]),
        blue: numberFrom(raw[2]),
        alpha: numberFrom(raw[3], 1),
      };
    }
    const record = asRecord(raw);
    if (!record) return null;
    return {
      red: numberFrom(record.red),
      green: numberFrom(record.green),
      blue: numberFrom(record.blue),
      alpha: numberFrom(record.alpha, 1),
    };
  }

  function normalizeMonacoColorInfo(raw: unknown): Record<string, unknown> | null {
    const record = asRecord(raw);
    const monacoRef = deps.getMonaco();
    if (!record || !monacoRef) return null;
    const color = normalizeMonacoColor(record.color);
    const range =
      deps.monacoRangeFromProtoRange(record.range) ||
      new monacoRef.Range(1, 1, 1, 1);
    if (!color || !range) return null;
    return { color, range };
  }

  function colorInfoToRaw(
    colorInfo: MonacoColorInformationLike,
  ): Record<string, unknown> {
    const color = asRecord(colorInfo.color);
    const range = asRecord(colorInfo.range);
    return {
      color: [
        numberFrom(color && color.red),
        numberFrom(color && color.green),
        numberFrom(color && color.blue),
        numberFrom(color && color.alpha, 1),
      ],
      range: {
        startLineNumber: numberFrom(range && range.startLineNumber, 1),
        startColumn: numberFrom(range && range.startColumn, 1),
        endLineNumber: numberFrom(range && range.endLineNumber, 1),
        endColumn: numberFrom(range && range.endColumn, 1),
      },
    };
  }

  function normalizeMonacoTextEdit(raw: unknown): Record<string, unknown> | null {
    const record = asRecord(raw);
    if (!record) return null;
    const range = deps.monacoRangeFromProtoRange(record.range);
    const text =
      record.text == null
        ? record.newText == null
          ? null
          : String(record.newText)
        : String(record.text);
    if (!range || text == null) return null;
    return { ...record, range, text };
  }

  function normalizeMonacoColorPresentation(
    raw: unknown,
  ): Record<string, unknown> | null {
    const record = asRecord(raw);
    if (!record || typeof record.label !== "string" || !record.label) {
      return null;
    }
    const out: Record<string, unknown> = { label: record.label };
    const textEdit = normalizeMonacoTextEdit(record.textEdit);
    if (textEdit) out.textEdit = textEdit;
    if (isUnknownArray(record.additionalTextEdits)) {
      const edits = record.additionalTextEdits
        .map(normalizeMonacoTextEdit)
        .filter((item): item is Record<string, unknown> => !!item);
      if (edits.length) out.additionalTextEdits = edits;
    }
    return out;
  }

  function ensureDocumentColorProviderRegistered(langId: string): void {
    const monacoRef = deps.getMonaco();
    if (
      !monacoRef ||
      !monacoRef.languages ||
      !monacoRef.languages.registerColorProvider
    )
      return;
    if (deps.getLanguageWorkersEnabled()) return;
    const entries = getDocumentColorRegistrations(langId);
    if (!entries.length) return;
    const handles = getDocumentColorProviderHandles(entries);
    if (!handles.length) return;
    const nextSignature = getDocumentColorProviderSignature(entries);
    if (
      nextSignature &&
      deps.languageBridge.documentColorProviderSignatureByLanguage[langId] ===
        nextSignature &&
      deps.languageBridge.documentColorProviderDisposablesByLanguage[langId]
    ) {
      return;
    }

    const existingDisposable =
      deps.languageBridge.documentColorProviderDisposablesByLanguage[langId];
    if (
      existingDisposable &&
      typeof existingDisposable.dispose === "function"
    ) {
      try {
        existingDisposable.dispose();
      } catch (_) {}
    }

    const registrationDisposable = monacoRef.languages.registerColorProvider(
      documentColorProviderSelector(deps, langId),
      {
        __te2WorkbenchColorProvider: true,
        __te2ProviderKey: JSON.stringify([langId, nextSignature]),
        provideDocumentColors(model, token) {
          try {
            if (token && token.isCancellationRequested) return [];
            const ctx = deps.getCurrentLanguageContext();
            if (
              !ctx ||
              !model ||
              !model.uri ||
              String(model.uri.toString()) !== String(ctx.uri)
            ) {
              return [];
            }
            deps.flushMirrorDebounce();
            return deps
              .editorWorkbenchCall(
                "document_colors",
                {
                  uri: ctx.uri,
                  path: ctx.path,
                  languageId: ctx.languageId,
                  text:
                    model && typeof model.getValue === "function"
                      ? model.getValue()
                      : undefined,
                  modelVersionId:
                    model && typeof model.getVersionId === "function"
                      ? model.getVersionId()
                      : undefined,
                  timeoutMs: 8000,
                },
                { timeoutMs: 10000 },
              )
              .then((result) => {
                const payload = extractWorkbenchPayload(result);
                const rawColors =
                  asArray(payload && payload.colors) ||
                  asArray(asRecord(payload && payload.result)?.colors) ||
                  [];
                return rawColors
                  .map(normalizeMonacoColorInfo)
                  .filter((item): item is Record<string, unknown> => !!item);
              })
              .catch(() => []);
          } catch (_) {
            return [];
          }
        },
        provideColorPresentations(model, colorInfo, token) {
          try {
            if (token && token.isCancellationRequested) return [];
            const ctx = deps.getCurrentLanguageContext();
            if (
              !ctx ||
              !model ||
              !model.uri ||
              String(model.uri.toString()) !== String(ctx.uri)
            ) {
              return [];
            }
            return deps
              .editorWorkbenchCall(
                "color_presentations",
                {
                  uri: ctx.uri,
                  path: ctx.path,
                  languageId: ctx.languageId,
                  colorInfo: colorInfoToRaw(colorInfo || {}),
                  timeoutMs: 8000,
                },
                { timeoutMs: 10000 },
              )
              .then((result) => {
                const payload = extractWorkbenchPayload(result);
                const rawPresentations =
                  asArray(payload && payload.presentations) ||
                  asArray(asRecord(payload && payload.result)?.presentations) ||
                  [];
                return rawPresentations
                  .map(normalizeMonacoColorPresentation)
                  .filter((item): item is Record<string, unknown> => !!item);
              })
              .catch(() => []);
          } catch (_) {
            return [];
          }
        },
      },
    );
    deps.languageBridge.documentColorProviderDisposablesByLanguage[langId] =
      registrationDisposable &&
      typeof (registrationDisposable as MonacoDisposableLike).dispose ===
        "function"
        ? (registrationDisposable as MonacoDisposableLike)
        : null;
    deps.languageBridge.documentColorProviderSignatureByLanguage[langId] =
      nextSignature;
    console.log(
      "[documentColors] registered aggregated provider bridge for lang=" +
        langId +
        " handles=" +
        handles.join(","),
    );
  }

  function ensureDocumentColorProvidersRegistered(langId: string): void {
    ensureDocumentColorProviderRegistered(langId);
  }

  function cacheDocumentColorProviderRegistration(
    langId: string,
    registration: DocumentColorProviderRegistrationLike,
  ): void {
    if (disposed) return;
    if (!langId) return;
    const handleKey =
      registration.handle != null ? String(registration.handle).trim() : "";
    if (!handleKey) return;
    if (!deps.languageBridge.documentColorProvidersByLanguage[langId]) {
      deps.languageBridge.documentColorProvidersByLanguage[langId] =
        Object.create(null);
    }
    deps.languageBridge.documentColorProvidersByLanguage[langId][handleKey] = {
      handle: handleKey,
    };
    ensureDocumentColorProvidersRegistered(langId);
  }

  function getInlayHintsRegistrations(
    langId: string,
  ): InlayHintsProviderRegistrationLike[] {
    const languageCache =
      deps.languageBridge.inlayHintsProvidersByLanguage[langId];
    if (!languageCache) return [];
    return Object.values(languageCache);
  }

  function inlayHintsRegistrationKey(langId: string, handle: string): string {
    return langId + "::" + handle;
  }

  function getInlayHintsRegistrationSignature(
    entry: InlayHintsProviderRegistrationLike,
  ): string {
    return [
      String(entry.handle || "").trim(),
      entry.supportsResolve ? "1" : "0",
      String(entry.displayName || ""),
      entry.eventHandle == null ? "" : String(entry.eventHandle),
    ].join("::");
  }

  function ensureInlayHintsProviderRegistered(
    langId: string,
    handleKey: string,
  ): void {
    const monacoRef = deps.getMonaco();
    if (
      !monacoRef ||
      !monacoRef.languages ||
      !monacoRef.languages.registerInlayHintsProvider
    )
      return;
    const languageCache =
      deps.languageBridge.inlayHintsProvidersByLanguage[langId];
    const registration = languageCache ? languageCache[handleKey] : null;
    if (!registration) return;

    const registrationKey = inlayHintsRegistrationKey(langId, handleKey);
    const nextSignature = getInlayHintsRegistrationSignature(registration);
    if (
      nextSignature &&
      deps.languageBridge.inlayHintsProviderSignatureByKey[registrationKey] ===
        nextSignature &&
      deps.languageBridge.inlayHintsProviderDisposablesByKey[registrationKey]
    ) {
      return;
    }

    const existingDisposable =
      deps.languageBridge.inlayHintsProviderDisposablesByKey[registrationKey];
    if (
      existingDisposable &&
      typeof existingDisposable.dispose === "function"
    ) {
      try {
        existingDisposable.dispose();
      } catch (_) {}
    }

    const registrationDisposable =
      monacoRef.languages.registerInlayHintsProvider(langId, {
        __te2ProviderKey: JSON.stringify([langId, nextSignature]),
        displayName: registration.displayName || undefined,
        provideInlayHints(model, range) {
          if (disposed) return undefined;
          try {
            deps.flushMirrorDebounce();
            return provideWorkbenchInlayHintsFromVscodeMainThread({
              model,
              range,
              languageId: langId,
              providerHandle: handleKey,
              adapterTimeoutMs: 10000,
              callTimeoutMs: 12000,
              getCurrentPath: deps.getCurrentPath,
              absPathFromVscodeUri: deps.absPathFromVscodeUri,
              callWorkbenchInlayHints(params, opts) {
                return deps.editorWorkbenchCall("inlay_hints", params, opts);
              },
              callWorkbenchInlayHintsRelease(params, opts) {
                return deps.editorWorkbenchCall(
                  "inlay_hints_release",
                  params,
                  opts,
                );
              },
            }).then(result => {
              if (!disposed) return result;
              result?.dispose?.();
              return undefined;
            }).catch(() => undefined);
          } catch (_) {
            return undefined;
          }
        },
        resolveInlayHint(hint) {
          if (!registration.supportsResolve) return hint;
          try {
            return resolveWorkbenchInlayHintFromVscodeMainThread({
              providerHandle: handleKey,
              hint,
              callWorkbenchInlayHintsResolve(params, opts) {
                return deps.editorWorkbenchCall(
                  "inlay_hints_resolve",
                  params,
                  opts,
                );
              },
            }).catch(() => hint);
          } catch (_) {
            return hint;
          }
        },
      });
    deps.languageBridge.inlayHintsProviderDisposablesByKey[registrationKey] =
      registrationDisposable &&
      typeof (registrationDisposable as MonacoDisposableLike).dispose ===
        "function"
        ? (registrationDisposable as MonacoDisposableLike)
        : null;
    deps.languageBridge.inlayHintsProviderSignatureByKey[registrationKey] =
      nextSignature;
  }

  function ensureInlayHintsProvidersRegistered(langId: string): void {
    const registrations = getInlayHintsRegistrations(langId);
    for (const registration of registrations) {
      const handleKey = String(registration.handle || "").trim();
      if (!handleKey) continue;
      ensureInlayHintsProviderRegistered(langId, handleKey);
    }
  }

  function cacheInlayHintsProviderRegistration(
    langId: string,
    registration: InlayHintsProviderRegistrationLike,
  ): void {
    if (disposed) return;
    if (!langId) return;
    const handleKey =
      registration.handle != null ? String(registration.handle).trim() : "";
    if (!handleKey) return;
    if (!deps.languageBridge.inlayHintsProvidersByLanguage[langId]) {
      deps.languageBridge.inlayHintsProvidersByLanguage[langId] =
        Object.create(null);
    }
    deps.languageBridge.inlayHintsProvidersByLanguage[langId][handleKey] = {
      handle: handleKey,
      supportsResolve: !!registration.supportsResolve,
      displayName: registration.displayName || null,
      eventHandle:
        registration.eventHandle == null
          ? null
          : Number(registration.eventHandle),
    };
    ensureInlayHintsProvidersRegistered(langId);
  }

  function getInlineCompletionRegistrations(
    langId: string,
  ): InlineCompletionProviderRegistrationLike[] {
    const languageCache =
      deps.languageBridge.inlineCompletionProvidersByLanguage[langId];
    if (!languageCache) return [];
    return Object.values(languageCache);
  }

  function inlineCompletionRegistrationKey(
    langId: string,
    handle: string,
  ): string {
    return langId + "::" + handle;
  }

  function getInlineCompletionRegistrationSignature(
    entry: InlineCompletionProviderRegistrationLike,
  ): string {
    return [
      String(entry.handle || "").trim(),
      entry.supportsHandleEvents ? "1" : "0",
      String(entry.extensionId || ""),
      String(entry.extensionVersion || ""),
      String(entry.groupId || ""),
      entry.yieldsToGroupIds.join(","),
      entry.excludesGroupIds.join(","),
      String(entry.displayName || ""),
      entry.debounceDelayMs == null ? "" : String(entry.debounceDelayMs),
      entry.eventHandle == null ? "" : String(entry.eventHandle),
    ].join("::");
  }

  function ensureInlineCompletionProviderRegistered(
    langId: string,
    handleKey: string,
  ): void {
    const monacoRef = deps.getMonaco();
    if (
      !monacoRef ||
      !monacoRef.languages ||
      !monacoRef.languages.registerInlineCompletionsProvider
    )
      return;
    const languageCache =
      deps.languageBridge.inlineCompletionProvidersByLanguage[langId];
    const registration = languageCache ? languageCache[handleKey] : null;
    if (!registration) return;

    const registrationKey = inlineCompletionRegistrationKey(langId, handleKey);
    const nextSignature =
      getInlineCompletionRegistrationSignature(registration);
    if (
      nextSignature &&
      deps.languageBridge.inlineCompletionProviderSignatureByKey[
        registrationKey
      ] === nextSignature &&
      deps.languageBridge.inlineCompletionProviderDisposablesByKey[
        registrationKey
      ]
    ) {
      return;
    }

    const existingDisposable =
      deps.languageBridge.inlineCompletionProviderDisposablesByKey[
        registrationKey
      ];
    if (
      existingDisposable &&
      typeof existingDisposable.dispose === "function"
    ) {
      try {
        existingDisposable.dispose();
      } catch (_) {}
    }

    const registrationDisposable =
      monacoRef.languages.registerInlineCompletionsProvider(langId, {
        __te2ProviderKey: JSON.stringify([langId, nextSignature]),
        provideInlineCompletions(model, position, context) {
          if (disposed || deps.copilotActive?.()) return undefined;
          try {
            deps.flushMirrorDebounce();
            return provideWorkbenchInlineCompletionsFromVscodeMainThread({
              model,
              position,
              languageId: langId,
              providerHandle: handleKey,
              context,
              adapterTimeoutMs: 10000,
              callTimeoutMs: 12000,
              getCurrentPath: deps.getCurrentPath,
              absPathFromVscodeUri: deps.absPathFromVscodeUri,
              callWorkbenchInlineCompletions(params, opts) {
                return deps.editorWorkbenchCall(
                  "inline_completions",
                  params,
                  opts,
                );
              },
            }).then(result => {
              if (!disposed) return result;
              const pid = asRecord(result)?.pid;
              if (typeof pid === 'number' && Number.isFinite(pid)) {
                void deps.editorWorkbenchCall('inline_completions_free', {
                  providerHandle: handleKey, pid, reason: { kind: 'other' },
                }).catch(() => {});
              }
              return undefined;
            }).catch(() => undefined);
          } catch (_) {
            return undefined;
          }
        },
        handleItemDidShow(completions, item, updatedInsertText) {
          if (!registration.supportsHandleEvents) return;
          try {
            const pid = Number(asRecord(completions)?.pid);
            const idx = Number(asRecord(item)?.idx);
            if (!Number.isFinite(pid) || !Number.isFinite(idx)) return;
            void notifyWorkbenchInlineCompletionDidShowFromVscodeMainThread({
              providerHandle: handleKey,
              pid,
              idx,
              updatedInsertText: String(updatedInsertText || ""),
              callWorkbenchInlineCompletionsDidShow(params, opts) {
                return deps.editorWorkbenchCall(
                  "inline_completions_did_show",
                  params,
                  opts,
                );
              },
            });
          } catch (_) {}
        },
        disposeInlineCompletions(completions, reason) {
          try {
            const pid = Number(asRecord(completions)?.pid);
            if (!Number.isFinite(pid)) return;
            void freeWorkbenchInlineCompletionsFromVscodeMainThread({
              providerHandle: handleKey,
              pid,
              reason: asRecord(reason) || { kind: "other" },
              callWorkbenchInlineCompletionsFree(params, opts) {
                return deps.editorWorkbenchCall(
                  "inline_completions_free",
                  params,
                  opts,
                );
              },
            });
          } catch (_) {}
        },
        groupId: registration.groupId || registration.extensionId || undefined,
        yieldsToGroupIds: isUnknownArray(registration.yieldsToGroupIds)
          ? registration.yieldsToGroupIds
          : [],
        excludesGroupIds: isUnknownArray(registration.excludesGroupIds)
          ? registration.excludesGroupIds
          : [],
        displayName: registration.displayName || undefined,
        debounceDelayMs:
          registration.debounceDelayMs == null
            ? undefined
            : Number(registration.debounceDelayMs),
        toString() {
          return (
            "InlineCompletionsProvider(" +
            (registration.extensionId || handleKey) +
            ")"
          );
        },
      });
    deps.languageBridge.inlineCompletionProviderDisposablesByKey[
      registrationKey
    ] =
      registrationDisposable &&
      typeof (registrationDisposable as MonacoDisposableLike).dispose ===
        "function"
        ? (registrationDisposable as MonacoDisposableLike)
        : null;
    deps.languageBridge.inlineCompletionProviderSignatureByKey[
      registrationKey
    ] = nextSignature;
  }

  function ensureInlineCompletionProvidersRegistered(langId: string): void {
    const registrations = getInlineCompletionRegistrations(langId);
    for (const registration of registrations) {
      const handleKey = String(registration.handle || "").trim();
      if (!handleKey) continue;
      ensureInlineCompletionProviderRegistered(langId, handleKey);
    }
  }

  function cacheInlineCompletionProviderRegistration(
    langId: string,
    registration: InlineCompletionProviderRegistrationLike,
  ): void {
    if (disposed) return;
    if (!langId) return;
    const handleKey =
      registration.handle != null ? String(registration.handle).trim() : "";
    if (!handleKey) return;
    if (!deps.languageBridge.inlineCompletionProvidersByLanguage[langId]) {
      deps.languageBridge.inlineCompletionProvidersByLanguage[langId] =
        Object.create(null);
    }
    deps.languageBridge.inlineCompletionProvidersByLanguage[langId][handleKey] =
      {
        handle: handleKey,
        supportsHandleEvents: !!registration.supportsHandleEvents,
        extensionId: registration.extensionId || null,
        extensionVersion: registration.extensionVersion || null,
        groupId: registration.groupId || null,
        yieldsToGroupIds: isUnknownArray(registration.yieldsToGroupIds)
          ? registration.yieldsToGroupIds.map(String).filter(Boolean)
          : [],
        excludesGroupIds: isUnknownArray(registration.excludesGroupIds)
          ? registration.excludesGroupIds.map(String).filter(Boolean)
          : [],
        displayName: registration.displayName || null,
        debounceDelayMs:
          registration.debounceDelayMs == null
            ? null
            : Number(registration.debounceDelayMs),
        eventHandle:
          registration.eventHandle == null
            ? null
            : Number(registration.eventHandle),
      };
    ensureInlineCompletionProvidersRegistered(langId);
  }

  function cacheLanguageProviderRegistration(
    kind: LanguagePositionProviderKind,
    langId: string,
  ): void {
    if (disposed) return;
    registerLanguagePositionProvider(deps, kind, String(langId || ""), retainStaticProvider);
  }

  function hydrateProviderSnapshot(snapshot: unknown): {
    completions: number;
    documentColors: number;
    documentHighlights: number;
    definitions: number;
    references: number;
    implementations: number;
    inlayHints: number;
    inlineCompletions: number;
    semanticTokens: number;
  } {
    const snapshotRecord = disposed ? null : asRecord(snapshot);
    const disableSemanticTokens = deps.getDisableSemanticTokens();
    let completionCount = 0;
    let documentColorCount = 0;
    let documentHighlightCount = 0;
    let definitionCount = 0;
    let referenceCount = 0;
    let implementationCount = 0;
    let inlayHintsCount = 0;
    let inlineCompletionCount = 0;
    let semanticTokensCount = 0;
    const completionEntries =
      asArray(snapshotRecord ? snapshotRecord.completions : null) || [];
    const documentColorEntries =
      asArray(snapshotRecord ? snapshotRecord.documentColors : null) || [];
    const languagePositionEntries: Array<{
      kind: LanguagePositionProviderKind;
      entries: unknown[];
    }> = [
      {
        kind: "documentHighlights",
        entries:
          asArray(snapshotRecord ? snapshotRecord.documentHighlights : null) ||
          [],
      },
      {
        kind: "definitions",
        entries: asArray(snapshotRecord ? snapshotRecord.definitions : null) || [],
      },
      {
        kind: "references",
        entries: asArray(snapshotRecord ? snapshotRecord.references : null) || [],
      },
      {
        kind: "implementations",
        entries:
          asArray(snapshotRecord ? snapshotRecord.implementations : null) || [],
      },
    ];
    const inlayHintsEntries =
      asArray(snapshotRecord ? snapshotRecord.inlayHints : null) || [];
    const inlineCompletionEntries =
      asArray(snapshotRecord ? snapshotRecord.inlineCompletions : null) || [];
    const semanticTokenEntries =
      asArray(snapshotRecord ? snapshotRecord.semanticTokens : null) || [];

    for (const rawEntry of completionEntries) {
      const entry = asRecord(rawEntry);
      const handle =
        entry && entry.handle != null ? String(entry.handle).trim() : "";
      if (!handle) continue;
      const triggerCharacters = (
        asArray(entry ? entry.triggerCharacters : null) || []
      )
        .map(String)
        .filter(Boolean);
      const supportsResolve = !!(entry && entry.supportsResolve);
      cacheCompletionProviderRegistration("*", {
        handle, selector: entry?.selector, triggerCharacters, supportsResolve,
      });
      completionCount += 1;
    }

    for (const rawEntry of documentColorEntries) {
      const entry = asRecord(rawEntry);
      const handle =
        entry && entry.handle != null ? String(entry.handle).trim() : "";
      if (!handle) continue;
      for (const langId of selectorLanguagesFromSnapshot(
        entry && entry.selector,
      )) {
        cacheDocumentColorProviderRegistration(langId, { handle });
        documentColorCount += 1;
      }
    }

    for (const group of languagePositionEntries) {
      for (const rawEntry of group.entries) {
        const entry = asRecord(rawEntry);
        for (const langId of selectorLanguagesFromSnapshot(entry?.selector)) {
          cacheLanguageProviderRegistration(group.kind, langId);
          if (group.kind === "documentHighlights") documentHighlightCount += 1;
          else if (group.kind === "definitions") definitionCount += 1;
          else if (group.kind === "references") referenceCount += 1;
          else implementationCount += 1;
        }
      }
    }

    for (const rawEntry of inlineCompletionEntries) {
      const entry = asRecord(rawEntry);
      const handle =
        entry && entry.handle != null ? String(entry.handle).trim() : "";
      if (!handle) continue;
      for (const langId of selectorLanguagesFromSnapshot(
        entry && entry.selector,
      )) {
        cacheInlineCompletionProviderRegistration(langId, {
          handle,
          supportsHandleEvents: entry?.supportsHandleEvents === true,
          extensionId:
            typeof entry?.extensionId === "string" ? entry.extensionId : null,
          extensionVersion:
            typeof entry?.extensionVersion === "string"
              ? entry.extensionVersion
              : null,
          groupId: typeof entry?.groupId === "string" ? entry.groupId : null,
          yieldsToGroupIds: (
            asArray(entry ? entry.yieldsToGroupIds : null) || []
          )
            .map(String)
            .filter(Boolean),
          excludesGroupIds: (
            asArray(entry ? entry.excludesGroupIds : null) || []
          )
            .map(String)
            .filter(Boolean),
          displayName:
            typeof entry?.displayName === "string" ? entry.displayName : null,
          debounceDelayMs:
            typeof entry?.debounceDelayMs === "number" &&
            Number.isFinite(entry.debounceDelayMs)
              ? entry.debounceDelayMs
              : null,
          eventHandle:
            typeof entry?.eventHandle === "number" &&
            Number.isFinite(entry.eventHandle)
              ? entry.eventHandle
              : null,
        });
        inlineCompletionCount += 1;
      }
    }

    if (!disableSemanticTokens) {
      for (const rawEntry of semanticTokenEntries) {
        const entry = asRecord(rawEntry);
        const handle =
          entry && entry.handle != null ? String(entry.handle).trim() : "";
        const legend = asRecord(entry && entry.legend);
        if (!legend) continue;
        const tokenTypes = (asArray(legend.tokenTypes) || [])
          .map(String)
          .filter(Boolean);
        const tokenModifiers = (asArray(legend.tokenModifiers) || [])
          .map(String)
          .filter(Boolean);
        if (!tokenTypes.length && !tokenModifiers.length) continue;
        for (const langId of selectorLanguagesFromSnapshot(
          entry && entry.selector,
        )) {
          registerSemanticTokensWithLegend(
            langId,
            { tokenTypes, tokenModifiers },
            !!(entry && entry.range),
            {
              providerKey: handle
                ? `${handle}:${entry && entry.range ? "range" : "full"}`
                : undefined,
              replay: true,
            },
          );
          semanticTokensCount += 1;
        }
      }
    } else if (semanticTokenEntries.length) {
      logSemanticTokensDisabledOnce();
    }

    return {
      completions: completionCount,
      documentColors: documentColorCount,
      documentHighlights: documentHighlightCount,
      definitions: definitionCount,
      references: referenceCount,
      implementations: implementationCount,
      inlayHints: inlayHintsCount,
      inlineCompletions: inlineCompletionCount,
      semanticTokens: semanticTokensCount,
    };
  }

  function registerSemanticTokensWithLegend(
    langId: string,
    legend: SemanticTokensLegendLike,
    isRange?: boolean,
    options: SemanticTokensRegistrationOptions = {},
  ): void {
    if (disposed) return;
    if (deps.getDisableSemanticTokens()) {
      logSemanticTokensDisabledOnce();
      return;
    }
    const monacoRef = deps.getMonaco();
    if (!monacoRef || !monacoRef.languages) return;
    const registerRange =
      monacoRef.languages.registerDocumentRangeSemanticTokensProvider;
    const registerFull =
      monacoRef.languages.registerDocumentSemanticTokensProvider;
    const canRegisterRange =
      !!isRange && typeof registerRange === "function";
    const mode: "full" | "range" = canRegisterRange ? "range" : "full";
    const providerKey = String(options.providerKey || "").trim();
    const providerKeys = semanticTokensProviderKeys(langId);
    const providerAdded = !!providerKey && !providerKeys.has(providerKey);
    if (providerKey) providerKeys.add(providerKey);
    const previousMode =
      deps.languageBridge.semanticTokensProviderModeByLanguage[langId];
    const nextSignature = semanticTokensRegistrationSignature(legend, mode);
    const previousSignature =
      deps.languageBridge.semanticTokensRegistrationSignatureByLanguage[
        langId
      ];

    // Full-document providers are projection-capable and remain authoritative
    // when the extension host also advertises a range provider.
    if (previousMode === "full" && mode === "range") return;

    deps.languageBridge.semanticTokensLegendCache[langId] = legend;
    deps.languageBridge.semanticTokensRangeFlag[langId] = mode === "range";
    const changeEmitter = semanticTokensChangeEmitterForLanguage(langId);
    if (previousMode === mode && previousSignature === nextSignature) {
      deps.languageBridge.semanticTokensRegistrationSignatureByLanguage[
        langId
      ] = nextSignature;
      if (
        options.replay !== true &&
        (providerAdded || previousSignature !== nextSignature)
      ) {
        fireSemanticTokensChanged(langId);
      }
      return;
    }
    if (previousMode) disposeSemanticTokensProvider(langId);

    deps.languageBridge.registeredSemanticTokens.add(langId);
    deps.languageBridge.semanticTokensProviderModeByLanguage[langId] = mode;
    deps.languageBridge.semanticTokensRegistrationSignatureByLanguage[langId] =
      nextSignature;

    if (mode === "range") {
      const registrationDisposable = registerRange!(langId, {
        onDidChange: changeEmitter.event,
        getLegend() {
          return (
            deps.languageBridge.semanticTokensLegendCache[langId] || legend
          );
        },
        provideDocumentRangeSemanticTokens(model, range, token) {
          try {
            return provideWorkbenchDocumentRangeSemanticTokensFromVscodeMainThread(
              {
                model,
                languageId: langId,
                range,
                adapterTimeoutMs: SEMANTIC_TOKENS_ADAPTER_TIMEOUT_MS,
                callTimeoutMs: SEMANTIC_TOKENS_CALL_TIMEOUT_MS,
                cancelToken: token,
                getCurrentPath: deps.getCurrentPath,
                absPathFromVscodeUri: deps.absPathFromVscodeUri,
                callWorkbenchSemanticTokensRange(params, opts) {
                  return deps.editorWorkbenchCall(
                    "semantic_tokens_range",
                    params,
                    opts,
                  );
                },
              },
            ).catch(() => null);
          } catch (_) {
            return null;
          }
        },
      });
      deps.languageBridge.semanticTokensProviderDisposablesByLanguage[langId] =
        registrationDisposable &&
        typeof (registrationDisposable as MonacoDisposableLike).dispose ===
          "function"
          ? (registrationDisposable as MonacoDisposableLike)
          : null;
      if (previousMode && options.replay !== true) {
        fireSemanticTokensChanged(langId);
      }
      return;
    }

    console.log(
      "[semanticTokens] registering FULL provider for " +
        langId +
        " types=" +
        legend.tokenTypes.length +
        " mods=" +
        legend.tokenModifiers.length,
    );
    if (!registerFull) return;
    const registrationDisposable = registerFull(langId, {
      onDidChange: changeEmitter.event,
      getLegend() {
        return deps.languageBridge.semanticTokensLegendCache[langId] || legend;
      },
      provideDocumentSemanticTokens(model, lastResultId, token) {
        try {
          const languageId = String(
            model && model.getLanguageId ? model.getLanguageId() : langId,
          );
          console.log(
            "[semanticTokens] FULL REQUEST " +
              languageId +
              " prevResultId=" +
              (lastResultId || "0"),
          );
          return provideWorkbenchDocumentSemanticTokensFromVscodeMainThread({
            model,
            languageId: langId,
            lastResultId,
            adapterTimeoutMs: SEMANTIC_TOKENS_ADAPTER_TIMEOUT_MS,
            callTimeoutMs: SEMANTIC_TOKENS_CALL_TIMEOUT_MS,
            cancelToken: token,
            getCurrentPath: deps.getCurrentPath,
            absPathFromVscodeUri: deps.absPathFromVscodeUri,
            callWorkbenchSemanticTokens(params, opts) {
              return deps.editorWorkbenchCall("semantic_tokens", params, opts);
            },
          }).catch((error: unknown) => {
            console.warn("[semanticTokens] request failed", error);
            return null;
          });
        } catch (_) {
          return null;
        }
      },
      releaseDocumentSemanticTokens() {},
    });
    deps.languageBridge.semanticTokensProviderDisposablesByLanguage[langId] =
      registrationDisposable &&
      typeof (registrationDisposable as MonacoDisposableLike).dispose ===
        "function"
        ? (registrationDisposable as MonacoDisposableLike)
        : null;
    if (previousMode && options.replay !== true) {
      fireSemanticTokensChanged(langId);
    }
  }

  function registerSemanticTokensForLanguage(langId: string): void {
    if (deps.getDisableSemanticTokens()) {
      logSemanticTokensDisabledOnce();
      return;
    }
    if (deps.languageBridge.registeredSemanticTokens.has(langId)) return;
    deps
      .editorWorkbenchCall(
        "semantic_tokens_legend",
        { languageId: langId },
        { timeoutMs: 8000 },
      )
      .then((result) => {
        const payload = extractWorkbenchPayload(result);
        const legendRecord = payload && asRecord(payload.legend);
        const tokenTypes = legendRecord && asArray(legendRecord.tokenTypes);
        const tokenModifiers =
          legendRecord && asArray(legendRecord.tokenModifiers);
        if (!legendRecord || !tokenTypes || !tokenModifiers) {
          console.warn("[semanticTokens] no legend for " + langId, result);
          return;
        }
        const legend: SemanticTokensLegendLike = {
          tokenTypes: tokenTypes.map(String),
          tokenModifiers: tokenModifiers.map(String),
        };
        deps.languageBridge.semanticTokensLegendCache[langId] = legend;
        registerSemanticTokensWithLegend(langId, legend);
      })
      .catch((error: unknown) => {
        console.warn(
          "[semanticTokens] legend fetch failed for " + langId,
          error,
        );
      });
  }

  function installWorkbenchLanguageBridgeProviders(): void {
    try {
      const monacoRef = deps.getMonaco();
      if (!monacoRef || !monacoRef.languages) return;
      if (!copilotRegistered && deps.provideCopilot && monacoRef.languages.registerInlineCompletionsProvider) {
        retainStaticProvider(monacoRef.languages.registerInlineCompletionsProvider('*', {
          __te2ProviderKey: 'te2-copilot',
          displayName: 'GitHub Copilot',
          debounceDelayMs: 225,
          provideInlineCompletions(model, position, context, token) {
            if (!deps.copilotActive?.() || !position.lineNumber || !position.column) return undefined;
            // Monaco: Automatic = 0, Explicit = 1. WBA translates to LSP values.
            return deps.provideCopilot?.(model, position.lineNumber, position.column, {
              explicit: context.triggerKind === 1,
              completions: context.includeInlineCompletions !== false,
              edits: context.includeInlineEdits === true,
            }, token);
          },
          disposeInlineCompletions() {},
        }));
        copilotRegistered = true;
      }

      const doRegister = (targets: Set<string>) => {
        if (disposed) return;
        try {
          targets.forEach((langId) => {
            if (!langId) return;

            if (
              !deps.languageBridge.registeredHover.has(langId) &&
              monacoRef.languages.registerHoverProvider
            ) {
              console.log(
                "[hover:bridge] registering hover provider for lang=" + langId,
              );
              const registration = monacoRef.languages.registerHoverProvider(langId, {
                provideHover(model, pos, token) {
                  try {
                    const ctx = deps.getCurrentLanguageContext();
                    if (
                      !ctx ||
                      !model ||
                      !model.uri ||
                      String(model.uri.toString()) !== String(ctx.uri)
                    ) {
                      console.warn(
                        "[hover:bridge] BAIL provideHover: ctx=" +
                          (ctx ? "ok" : "NULL") +
                          " m.uri=" +
                          (model && model.uri
                            ? String(model.uri.toString()).slice(-60)
                            : "NULL") +
                          " ctx.uri=" +
                          (ctx ? String(ctx.uri).slice(-60) : "N/A"),
                      );
                      return null;
                    }
                    return deps
                      .callWorkbenchProviderGuarded(
                        "hover",
                        "vscode.hover",
                        {
                          uri: ctx.uri,
                          path: ctx.path,
                          languageId: ctx.languageId,
                          lineNumber: Number(
                            pos && pos.lineNumber ? pos.lineNumber : 1,
                          ),
                          column: Number(pos && pos.column ? pos.column : 1),
                          timeoutMs: 4500,
                        },
                        ctx,
                        { timeoutMs: 5000, cancelToken: token },
                      )
                      .then(async (out) => {
                        const payload = out.ok
                          ? extractGuardedPayload(out)
                          : null;
                        if (!payload) return null;
                        const hoverPayload =
                          asRecord(payload.result) ||
                          asRecord(payload.hover) ||
                          payload;
                        if (!hoverPayload) return null;
                        const range = deps.monacoRangeFromProtoRange(
                          hoverPayload.range,
                        );
                        const projection = deps.projectMonacoHoverContents(
                          hoverPayload.contents,
                        );
                        const contents = projection.contents;
                        if (!contents.length) return null;
                        if (projection.codeLanguages.length) {
                          await Promise.all(
                            projection.codeLanguages.map((languageId) =>
                              deps.ensureTextmateTokenization(
                                languageId,
                                ctx.path,
                              ),
                            ),
                          );
                        }
                        const currentCtx = deps.getCurrentLanguageContext();
                        if (
                          token?.isCancellationRequested ||
                          !currentCtx ||
                          String(currentCtx.uri) !== String(ctx.uri) ||
                          Number(currentCtx.version) !== Number(ctx.version)
                        ) {
                          return null;
                        }
                        return { range: range || undefined, contents: deps.prepareHoverContents?.(contents, ctx) ?? contents };
                      });
                  } catch (_) {
                    return null;
                  }
                },
              });
              retainStaticProvider(registration);
              deps.languageBridge.registeredHover.add(langId);
            }

            if (
              !deps.languageBridge.registeredSymbols.has(langId) &&
              monacoRef.languages.registerDocumentSymbolProvider
            ) {
              const registration = monacoRef.languages.registerDocumentSymbolProvider(
                documentSymbolProviderSelector(deps, langId),
                {
                  provideDocumentSymbols(model, token) {
                    try {
                      const ctx = deps.getCurrentLanguageContext();
                      if (
                        !ctx ||
                        !model ||
                        !model.uri ||
                        String(model.uri.toString()) !== String(ctx.uri)
                      )
                        return [];
                      return deps
                        .callWorkbenchProviderGuarded(
                          "symbols",
                          "vscode.documentSymbols",
                          {
                            uri: ctx.uri,
                            path: ctx.path,
                            languageId: ctx.languageId,
                            timeoutMs: 6000,
                          },
                          ctx,
                          { timeoutMs: 6500, cancelToken: token },
                        )
                        .then((out) => {
                          if (!out || !out.ok) return [];
                          const payload = extractGuardedPayload(out);
                          const items =
                            payload &&
                            asArray(payload.result ? payload.result : payload);
                          return normalizeDocumentSymbols(deps, items || []);
                        });
                    } catch (_) {
                      return [];
                    }
                  },
                },
              );
              retainStaticProvider(registration);
              deps.languageBridge.registeredSymbols.add(langId);
            }

            if (
              !deps.languageBridge.registeredFolding.has(langId) &&
              monacoRef.languages.registerFoldingRangeProvider
            ) {
              const registration = monacoRef.languages.registerFoldingRangeProvider(
                foldingRangeProviderSelector(deps, langId),
                {
                  provideFoldingRanges(model, context, token) {
                    try {
                      const ctx = deps.getCurrentLanguageContext();
                      if (
                        !ctx ||
                        !model ||
                        !model.uri ||
                        String(model.uri.toString()) !== String(ctx.uri)
                      )
                        return null;
                      return deps
                        .callWorkbenchProviderGuarded(
                          "folding_ranges",
                          "vscode.foldingRanges",
                          {
                            uri: ctx.uri,
                            path: ctx.path,
                            languageId: ctx.languageId,
                            context:
                              context && typeof context === "object"
                                ? context
                                : {},
                            timeoutMs: 6000,
                          },
                          ctx,
                          { timeoutMs: 6500, cancelToken: token },
                        )
                        .then((out) => {
                          if (!out || !out.ok) return null;
                          const payload = extractGuardedPayload(out);
                          const raw = payload
                            ? payload.result !== undefined
                              ? payload.result
                              : payload
                            : null;
                          return normalizeFoldingRanges(deps, raw);
                        });
                    } catch (_) {
                      return null;
                    }
                  },
                },
              );
              retainStaticProvider(registration);
              deps.languageBridge.registeredFolding.add(langId);
            }
            ensureCompletionProvidersRegistered(langId);
            ensureDocumentColorProvidersRegistered(langId);
          });
        } catch (_) {}
      };

      const immediate = new Set<string>();
      try {
        const ctx = deps.getCurrentLanguageContext();
        if (ctx && ctx.languageId) immediate.add(String(ctx.languageId));
      } catch (_) {}
      console.log(
        "[hover:bridge] installWorkbenchLanguageBridgeProviders immediate=" +
          Array.from(immediate).join(",") +
          " model=" +
          (deps.getHasModel() ? "yes" : "no") +
          " registeredHover=" +
          Array.from(deps.languageBridge.registeredHover).join(","),
      );
      if (immediate.size) {
        doRegister(immediate);
        immediate.forEach((langId) => {
          try {
            ensureCompletionProvidersRegistered(langId);
          } catch (_) {}
          try {
            ensureDocumentColorProvidersRegistered(langId);
          } catch (_) {}
          try {
            ensureInlayHintsProvidersRegistered(langId);
          } catch (_) {}
          try {
            registerSemanticTokensForLanguage(langId);
          } catch (_) {}
        });
      }

      deps
        .ensureWorkbenchLanguageCatalogInstalled()
        .then(() => {
          try {
            const all = new Set<string>();
            for (const id of deps.getWorkbenchLanguageIds()) {
              if (id) all.add(id);
            }
            try {
              const ctx = deps.getCurrentLanguageContext();
              if (ctx && ctx.languageId) all.add(String(ctx.languageId));
            } catch (_) {}
            doRegister(all);
            all.forEach((langId) => {
              try {
                ensureCompletionProvidersRegistered(langId);
              } catch (_) {}
              try {
                ensureDocumentColorProvidersRegistered(langId);
              } catch (_) {}
              try {
                ensureInlayHintsProvidersRegistered(langId);
              } catch (_) {}
              try {
                ensureInlineCompletionProvidersRegistered(langId);
              } catch (_) {}
            });
          } catch (_) {}
        })
        .catch(() => {});
    } catch (_) {}
  }

  function resetDynamicProviderCaches(reason?: string): void {
    try {
      disposeProviderRecord(
        deps.languageBridge.completionProviderDisposablesByLanguage,
      );
      disposeProviderRecord(
        deps.languageBridge.documentColorProviderDisposablesByLanguage,
      );
      disposeProviderRecord(
        deps.languageBridge.inlayHintsProviderDisposablesByKey,
      );
      disposeProviderRecord(
        deps.languageBridge.inlineCompletionProviderDisposablesByKey,
      );

      deps.languageBridge.completionProvidersByLanguage = {};
      deps.languageBridge.completionProviderDisposablesByLanguage = {};
      deps.languageBridge.completionProviderSignatureByLanguage = {};
      deps.languageBridge.documentColorProvidersByLanguage = {};
      deps.languageBridge.documentColorProviderDisposablesByLanguage = {};
      deps.languageBridge.documentColorProviderSignatureByLanguage = {};
      deps.languageBridge.inlayHintsProvidersByLanguage = {};
      deps.languageBridge.inlayHintsProviderDisposablesByKey = {};
      deps.languageBridge.inlayHintsProviderSignatureByKey = {};
      deps.languageBridge.inlineCompletionProvidersByLanguage = {};
      deps.languageBridge.inlineCompletionProviderDisposablesByKey = {};
      deps.languageBridge.inlineCompletionProviderSignatureByKey = {};
      deps.languageBridge.semanticTokensLanguagesByEventHandle = {};
      deps.languageBridge.semanticTokensProviderKeysByLanguage = {};
      console.log(
        "[providers] reset dynamic WBA provider caches reason=" +
          String(reason || "session_reset"),
      );
    } catch (error) {
      console.warn("[providers] dynamic provider cache reset failed", error);
    }
  }

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      pendingSemanticTokenInvalidations.clear();
      for (const cleanup of emitterCleanups) cleanup();
      emitterCleanups.clear();
      for (const registration of staticProviderDisposables) {
        try { registration.dispose(); } catch (error) {
          console.warn('[providers] static provider disposal failed', error);
        }
      }
      staticProviderDisposables.clear();
      resetDynamicProviderCaches('editor_dispose');
      disposeProviderRecord(deps.languageBridge.semanticTokensProviderDisposablesByLanguage);
      deps.languageBridge.semanticTokensProviderDisposablesByLanguage = {};
      deps.languageBridge.semanticTokensChangeEmittersByLanguage = {};
      deps.languageBridge.semanticTokensLegendCache = {};
      deps.languageBridge.semanticTokensRangeFlag = {};
      deps.languageBridge.semanticTokensProviderModeByLanguage = {};
      deps.languageBridge.semanticTokensRegistrationSignatureByLanguage = {};
      for (const registrations of [
        deps.languageBridge.registeredHover, deps.languageBridge.registeredSymbols,
        deps.languageBridge.registeredFolding, deps.languageBridge.registeredDocumentHighlights,
        deps.languageBridge.registeredDefinitions, deps.languageBridge.registeredReferences,
        deps.languageBridge.registeredImplementations, deps.languageBridge.registeredSemanticTokens,
      ]) registrations.clear();
    },
    cacheCompletionProviderRegistration,
    cacheDocumentColorProviderRegistration,
    cacheInlayHintsProviderRegistration,
    cacheInlineCompletionProviderRegistration,
    cacheLanguageProviderRegistration,
    registerSemanticTokensWithLegend,
    fireSemanticTokensChanged,
    resetDynamicProviderCaches,
    installWorkbenchLanguageBridgeProviders,
    hydrateProviderSnapshot,
  };
}
