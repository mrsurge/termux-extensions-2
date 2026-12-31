import { isUnknownArray } from '../src/rpc/value-types.ts';
/*
 * Workbench-based TextMate runtime for TE2.
 * Source lineage:
 * - VS Code workbench TextMate grammar factory and tokenization support
 * - TE2 backend-owned grammar projection
 */

import { URI } from '../../../static/vendor/monaco-editor-core/esm/vs/base/common/uri.js';
import * as vscodeTextmate from '../vendor/vscode-textmate';
import * as vscodeOniguruma from '../vendor/vscode-oniguruma';
import { resolveMonacoLanguageId } from './editor_language_utils.ts';
import { semanticTokenForegrounds } from './editor_semantic_theme_utils.ts';
import { traceColdBoot } from './editor_cold_boot_trace.ts';
import type { SnippetSyntaxRequest, SnippetSyntaxToken } from './editor_textmate_snippets.ts';
import { createTextmateGrammarBodyLoader } from './editor_textmate_grammar_loader.ts';
import { createBundledGrammarCache } from './editor_textmate_bundled_cache.ts';
import { createPersistentGrammarCache } from './editor_textmate_persistent_cache.ts';
import { createHttpGrammarLoader, usesHttpGrammarResources } from './editor_textmate_http.ts';
import { TMGrammarFactory, missingTMGrammarErrorMessage, type ICreateGrammarResult } from './vscode_workbench_textmate_vendor/TMGrammarFactory.js';
import {
  IValidEmbeddedLanguagesMap,
  IValidGrammarDefinition,
  IValidTokenTypeMap,
  standardTokenTypeFromString,
} from './vscode_workbench_textmate_vendor/TMScopeRegistry.js';

interface WindowTextmateLike extends Window {
  onig?: {
    loadWASM?(buffer: ArrayBuffer): Promise<void>;
    OnigScanner?: new (sources: string[]) => unknown;
    OnigString?: new (value: string) => unknown;
  };
  vscodetextmate?: {
    INITIAL?: unknown;
  };
  monaco?: {
    editor?: {
      getModels?(): Array<{ resetTokenization?(): void }>;
    };
    languages?: {
      setColorMap?(colorMap: string[]): void;
      getLanguages?(): Array<{ id?: string; aliases?: string[] }>;
      register?(desc: Record<string, unknown>): void;
      setTokensProvider?(languageId: string, provider: Record<string, unknown>): { dispose?(): void } | void;
      getEncodedLanguageId?(languageId: string): number;
    };
  };
}

interface VscodeGrammarListItem {
  id: string;
  scopeName: string;
  language: string | null;
  extensionId?: string;
  embeddedLanguages?: Record<string, string>;
  tokenTypes?: Record<string, string>;
  injectTo?: string[];
  balancedBracketScopes?: string[];
  unbalancedBracketScopes?: string[];
}

interface VscodeGrammarByScopeEntry extends VscodeGrammarListItem {
  location: URI;
}

interface VscodeGrammarByLanguageEntry {
  preferred: string | null;
  scopes: string[];
}

interface VscodeGrammarIndexLike {
  revision: string;
  byScope: Record<string, VscodeGrammarByScopeEntry>;
  byLanguage: Record<string, VscodeGrammarByLanguageEntry>;
  byLocation: Record<string, string>;
  byFilename: Record<string, string>;
  byExtension: Record<string, string>;
}

interface TextmateRuntimeDeps {
  isEditorRpcConnected?(): boolean;
  onSnippetSyntaxChanged?(): void;
  getWindow(): WindowTextmateLike;
  fetchFn(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  buildUiUrl(path: string): string;
  grammarResourceUrl: string;
  normalizeLanguage(languageId: unknown): string;
  editorRpcCall(
    method: string,
    params: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ): Promise<unknown>;
}

interface TextmateGrammarLike {
  tokenizeLine(lineText: string, prevState: unknown, timeLimit?: number): {
    tokens: Array<{ startIndex: number; endIndex: number; scopes?: string[]; _te2_scopeStack?: string[] }>;
    ruleStack: unknown;
    stoppedEarly?: boolean;
  };
  tokenizeLine2(lineText: string, prevState: unknown, timeLimit?: number): {
    tokens: Uint32Array;
    ruleStack: unknown;
    stoppedEarly?: boolean;
  };
}

interface TextmateRegistryLike {
  setTheme(theme: Record<string, unknown>, colorMap?: string[]): void;
  getColorMap(): string[];
  loadGrammarWithConfiguration(
    scopeName: string,
    encodedLanguageId: number,
    configuration: Record<string, unknown>,
  ): Promise<TextmateGrammarLike | null>;
}

interface TextmateModuleLike {
  INITIAL: unknown;
  Registry: new (options: {
    onigLib: Promise<{
      createOnigScanner(sources: string[]): unknown;
      createOnigString(str: string): unknown;
    }>;
    loadGrammar(scopeName: string): Promise<unknown>;
    getInjections?(scopeName: string): string[];
  }) => TextmateRegistryLike;
  parseRawGrammar(content: string, filePath: string): unknown;
}

interface TextmateStateLike {
  _rs: unknown;
  clone(): TextmateStateLike;
  equals(other: unknown): boolean;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asArray<T>(value: unknown): T[] {
  return isUnknownArray(value) ? (value as T[]) : [];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !isUnknownArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function makeState(ruleStack: unknown): TextmateStateLike {
  return {
    _rs: ruleStack,
    clone() {
      return makeState(this._rs);
    },
    equals(other: unknown): boolean {
      return !!other && typeof other === 'object' && (other as { _rs?: unknown })._rs === this._rs;
    },
  };
}

function grammarLocationUri(grammarId: string): URI {
  return URI.parse(`te2-textmate://grammar/${encodeURIComponent(grammarId)}`) as unknown as URI;
}

function grammarIdFromLocation(resource: URI): string {
  const rawPath = typeof resource.path === 'string' ? resource.path.replace(/^\/+/, '') : '';
  const encoded = rawPath || '';
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

export function createEditorTextmateRuntime(deps: TextmateRuntimeDeps): {
  dispose(): void;
  ensureTextmateReady(): Promise<unknown>;
  ensureTextmateTokenization(languageId: unknown, filePath: unknown): Promise<boolean>;
  prepareTextmateForDocument(filePath: unknown, fallbackLanguage?: unknown): Promise<string>;
  resolveLanguageForPath(filePath: unknown, fallbackLanguage?: unknown): string;
  refreshVscodeGrammarIndex(): Promise<VscodeGrammarIndexLike>;
  refreshTextmateProjection(expectedRevision?: string | null): Promise<boolean>;
  scopeNameForLanguage(languageId: unknown, filePath: unknown): Promise<string>;
  applyThemeToRegistry(vscodeThemeJson: unknown, syncEditorPalette?: boolean): void;
  getGrammarByLang(): Record<string, unknown>;
  getGrammarForLanguage(languageId: unknown): unknown;
  tokenizeSnippet(request: SnippetSyntaxRequest): Promise<SnippetSyntaxToken[] | null>;
} {
  let tmGrammarFactory: TMGrammarFactory | null = null;
  let tmInstalled: Record<string, boolean> = Object.create(null);
  let tmInstallInflight: Record<string, Promise<boolean> | undefined> = Object.create(null);
  let tmGrammarByLang: Record<string, unknown> = Object.create(null);
  let tmActiveThemeJson: Record<string, unknown> | null = null;
  let tmSyncEditorPalette = true;
  let tmVscodeIndex: VscodeGrammarIndexLike | null = null;
  let tmVscodeIndexInflight: Promise<VscodeGrammarIndexLike> | null = null;
  let tmReadyInflight: Promise<unknown> | null = null;
  let tmOnigReady: Promise<void> | null = null;
  let tmProjectionEpoch = 0;
  let disposed = false;
  const tmProviderDisposables: Record<string, { dispose?(): void } | undefined> = Object.create(null);
  const bundledGrammarCache = createBundledGrammarCache(() => deps.fetchFn(
    deps.buildUiUrl('monaco_editor/textmate/markdown-cache.json'), { cache: 'force-cache' }));
  const grammarBodyLoader = createTextmateGrammarBodyLoader(deps.editorRpcCall, bundledGrammarCache,
    usesHttpGrammarResources(deps.getWindow())
      ? createHttpGrammarLoader(deps.fetchFn, deps.grammarResourceUrl) : undefined,
    createPersistentGrammarCache());

  function resetTokenizationForAllModels(): void {
    try {
      const win = deps.getWindow();
      const models = win.monaco?.editor?.getModels ? win.monaco.editor.getModels() : [];
      for (const model of models || []) {
        if (model && typeof model.resetTokenization === 'function') {
          model.resetTokenization();
        }
      }
    } catch (_) {}
  }

  function installDebugGlobals(): void {
    const win = deps.getWindow();
    try {
      win.vscodetextmate = vscodeTextmate as unknown as WindowTextmateLike['vscodetextmate'];
    } catch (_) {}
    try {
      win.onig = vscodeOniguruma as unknown as WindowTextmateLike['onig'];
    } catch (_) {}
  }

  function buildThemeSettings(themeJson: Record<string, unknown>): { name: string; settings: Array<Record<string, unknown>> } {
    const colors = asRecord(themeJson.colors) || {};
    const editorFg = asString(colors['editor.foreground']) || asString(colors.foreground) || '#e6edf3';
    const editorBg = asString(colors['editor.background']) || asString(colors['editorPane.background']) || '#0d1117';
    const settings: Array<Record<string, unknown>> = [{ settings: { foreground: editorFg, background: editorBg } }];
    const tokenColors = asArray<Record<string, unknown>>(themeJson.tokenColors);
    for (const tokenColor of tokenColors) {
      settings.push(tokenColor);
    }
    return {
      name: asString(themeJson.name) || 'te2-theme',
      settings,
    };
  }

  function applyThemeToRegistry(vscodeThemeJson: unknown, syncEditorPalette = tmSyncEditorPalette): void {
    if (disposed) return;
    const theme = asRecord(vscodeThemeJson);
    if (!theme) return;
    const changed = tmActiveThemeJson !== theme;
    tmSyncEditorPalette = syncEditorPalette;
    tmActiveThemeJson = theme;
    if (changed) deps.onSnippetSyntaxChanged?.();
    traceColdBoot('theme.textmate_selected', {
      name: asString(theme.name),
      factoryReady: tmGrammarFactory !== null,
      tokenRules: asArray(theme.tokenColors).length,
    });
    try {
      if (!tmGrammarFactory) return;
      const tmTheme = buildThemeSettings(theme);
      tmGrammarFactory.setTheme(tmTheme);
      const colorMap = tmGrammarFactory.getColorMap().slice();
      // Semantic foregrounds must exist in the same palette as TextMate tokens.
      for (const color of semanticTokenForegrounds(theme.semanticTokenColors)) {
        if (!colorMap.some((entry) => typeof entry === 'string' && entry.toUpperCase() === color.toUpperCase())) {
          colorMap.push(color);
        }
      }
      const win = deps.getWindow();
      if (syncEditorPalette && colorMap.length > 0 && win.monaco?.languages?.setColorMap) {
        win.monaco.languages.setColorMap(colorMap);
      }
      traceColdBoot('theme.textmate_applied', { name: asString(theme.name), colors: colorMap.length });
      if (syncEditorPalette) resetTokenizationForAllModels();
    } catch (error) {
      console.warn('[TextMate] applyThemeToRegistry failed', error);
    }
  }

  async function loadVscodeGrammarIndex(epoch = tmProjectionEpoch, publish = true): Promise<VscodeGrammarIndexLike> {
    const idx: VscodeGrammarIndexLike = {
      revision: '',
      byScope: Object.create(null),
      byLanguage: Object.create(null),
      byLocation: Object.create(null),
      byFilename: Object.create(null),
      byExtension: Object.create(null),
    };
    let loaded = false;

    try {
      const result = asRecord(await deps.editorRpcCall('editor.textmate.catalog.get', {}, { timeoutMs: 8000 }));
      idx.revision = asString(result?.revision);
      const grammars = asArray<Record<string, unknown>>(result?.grammars);
      const languages = asArray<Record<string, unknown>>(result?.languages);
      loaded = true;
      const byLangScopes: Record<string, Set<string>> = Object.create(null);

      for (const rawLanguage of languages) {
        const language = deps.normalizeLanguage(rawLanguage.id);
        if (!language) continue;
        for (const filename of asArray<string>(rawLanguage.filenames)) {
          if (typeof filename === 'string' && filename) idx.byFilename[filename] = language;
        }
        for (const extension of asArray<string>(rawLanguage.extensions)) {
          if (typeof extension === 'string' && extension) {
            idx.byExtension[extension.toLowerCase()] = language;
          }
        }
      }

      for (const rawGrammar of grammars) {
        const scopeName = asString(rawGrammar.scopeName).trim();
        const id = asString(rawGrammar.id).trim();
        if (!scopeName || !id) continue;
        const location = grammarLocationUri(id);
        const entry: VscodeGrammarByScopeEntry = {
          id,
          scopeName,
          language: asString(rawGrammar.language).trim() || null,
          extensionId: asString(rawGrammar.extensionId).trim() || undefined,
          embeddedLanguages: asRecord(rawGrammar.embeddedLanguages)
            ? Object.fromEntries(Object.entries(asRecord(rawGrammar.embeddedLanguages)!).filter(([, value]) => typeof value === 'string')) as Record<string, string>
            : undefined,
          tokenTypes: asRecord(rawGrammar.tokenTypes)
            ? Object.fromEntries(Object.entries(asRecord(rawGrammar.tokenTypes)!).filter(([, value]) => typeof value === 'string')) as Record<string, string>
            : undefined,
          injectTo: asArray<string>(rawGrammar.injectTo).filter((value) => typeof value === 'string'),
          balancedBracketScopes: asArray<string>(rawGrammar.balancedBracketScopes).filter((value) => typeof value === 'string'),
          unbalancedBracketScopes: asArray<string>(rawGrammar.unbalancedBracketScopes).filter((value) => typeof value === 'string'),
          location,
        };
        idx.byScope[scopeName] = entry;
        idx.byLocation[location.toString()] = id;

        const lang = deps.normalizeLanguage(entry.language);
        if (!lang) continue;
        const scopes = byLangScopes[lang] || (byLangScopes[lang] = new Set());
        scopes.add(scopeName);
      }

      for (const lang of Object.keys(byLangScopes)) {
        const scopes = Array.from(byLangScopes[lang]);
        idx.byLanguage[lang] = {
          preferred: scopes[0] || null,
          scopes,
        };
      }
    } catch (error) {
      console.warn('[TextMate] refreshVscodeGrammarIndex failed', error);
      throw error;
    }

    if (loaded) {
      if (publish && epoch === tmProjectionEpoch) tmVscodeIndex = idx;
      traceColdBoot('grammar.catalog', {
        revision: idx.revision.slice(0, 16),
        grammars: Object.keys(idx.byScope).length,
        rustScope: idx.byLanguage.rust?.preferred || '',
        plaintextScope: idx.byLanguage.plaintext?.preferred || '',
      });
      return idx;
    }
    return tmVscodeIndex || idx;
  }

  async function refreshVscodeGrammarIndex(): Promise<VscodeGrammarIndexLike> {
    if (disposed) throw new Error('TextMate runtime disposed');
    if (tmVscodeIndexInflight) return tmVscodeIndexInflight;
    const inflight = loadVscodeGrammarIndex();
    tmVscodeIndexInflight = inflight;
    try {
      return await inflight;
    } finally {
      if (tmVscodeIndexInflight === inflight) tmVscodeIndexInflight = null;
    }
  }

  let tmProjectionRefreshInflight: Promise<boolean> | null = null;
  let tmProjectionRefreshQueued = false;
  function refreshTextmateProjection(expectedRevision?: string | null): Promise<boolean> {
    if (disposed) return Promise.resolve(false);
    const normalizedExpected = asString(expectedRevision);
    if (!tmProjectionRefreshInflight && normalizedExpected && normalizedExpected === tmVscodeIndex?.revision) return Promise.resolve(false);
    tmProjectionRefreshQueued = true;
    if (tmProjectionRefreshInflight) return tmProjectionRefreshInflight;
    tmProjectionRefreshInflight = (async () => {
      let changed = false;
      try {
        while (tmProjectionRefreshQueued) {
          tmProjectionRefreshQueued = false;
          const next = await loadVscodeGrammarIndex(tmProjectionEpoch, false);
          if (disposed) return changed;
          if (next.revision && next.revision === tmVscodeIndex?.revision) continue;
          changed = true;
          invalidateTextmateProjection(next);
        }
        return changed;
      } finally { tmProjectionRefreshInflight = null; }
    })();
    return tmProjectionRefreshInflight;
  }

  function invalidateTextmateProjection(next: VscodeGrammarIndexLike): void {
    tmProjectionEpoch += 1;
    grammarBodyLoader.reset();
    for (const language of Object.keys(tmProviderDisposables)) {
      try {
        tmProviderDisposables[language]?.dispose?.();
      } catch (_) {}
      delete tmProviderDisposables[language];
    }
    tmInstalled = Object.create(null);
    tmInstallInflight = Object.create(null);
    tmGrammarByLang = Object.create(null);
    tmGrammarFactory = null;
    tmReadyInflight = null;
    tmVscodeIndex = next;
    tmVscodeIndexInflight = null;
    resetTokenizationForAllModels();
    deps.onSnippetSyntaxChanged?.();
  }

  function resolveLanguageForPath(filePath: unknown, fallbackLanguage?: unknown): string {
    const fallback = deps.normalizeLanguage(fallbackLanguage);
    const path = asString(filePath);
    const index = tmVscodeIndex;
    if (!path || !index) return fallback || 'plaintext';

    const filename = path.split('/').pop() || path;
    const exact = index.byFilename[filename];
    if (exact) return exact;

    const lowered = path.toLowerCase();
    let bestLanguage = '';
    let bestLength = 0;
    for (const extension of Object.keys(index.byExtension)) {
      if (extension.length > bestLength && lowered.endsWith(extension)) {
        bestLanguage = index.byExtension[extension];
        bestLength = extension.length;
      }
    }
    return bestLanguage || fallback || 'plaintext';
  }

  async function prepareTextmateForDocument(
    filePath: unknown,
    fallbackLanguage?: unknown,
  ): Promise<string> {
    if (tmProjectionRefreshInflight) await tmProjectionRefreshInflight;
    if (!tmVscodeIndex) await refreshVscodeGrammarIndex();
    const language = resolveLanguageForPath(filePath, fallbackLanguage);
    await ensureTextmateReady();
    await ensureTextmateTokenization(language, filePath);
    return language;
  }

  async function scopeNameForLanguage(languageId: unknown, filePath: unknown): Promise<string> {
    const lang = deps.normalizeLanguage(languageId);
    const path = asString(filePath);

    try {
      if (!tmVscodeIndex) {
        await refreshVscodeGrammarIndex();
      }
      const index = tmVscodeIndex;
      if (!index) return '';
      const entry = index.byLanguage[lang];
      if (entry) {
        if (entry.preferred) return entry.preferred;
      }
    } catch (_) {}

    return '';
  }

  function buildGrammarDefinitions(index: VscodeGrammarIndexLike): IValidGrammarDefinition[] {
    const win = deps.getWindow();
    const getEncodedLanguageId = win.monaco?.languages?.getEncodedLanguageId;
    const definitions: IValidGrammarDefinition[] = [];

    for (const scopeName of Object.keys(index.byScope)) {
      const entry = index.byScope[scopeName];
      const embeddedLanguages: IValidEmbeddedLanguagesMap = Object.create(null);
      const rawEmbedded = entry.embeddedLanguages || {};
      if (typeof getEncodedLanguageId === 'function') {
        for (const embeddedScope of Object.keys(rawEmbedded)) {
          const embeddedLanguage = deps.normalizeLanguage(rawEmbedded[embeddedScope]);
          if (!embeddedLanguage) continue;
          const encoded = Number(getEncodedLanguageId.call(win.monaco?.languages, embeddedLanguage));
          if (Number.isFinite(encoded) && encoded > 0) {
            embeddedLanguages[embeddedScope] = encoded;
          }
        }
      }

      const tokenTypes: IValidTokenTypeMap = Object.create(null);
      const rawTokenTypes = entry.tokenTypes || {};
      for (const tokenScope of Object.keys(rawTokenTypes)) {
        const mapped = standardTokenTypeFromString(rawTokenTypes[tokenScope]);
        if (mapped != null) tokenTypes[tokenScope] = mapped;
      }

      definitions.push({
        location: entry.location,
        language: deps.normalizeLanguage(entry.language) || undefined,
        scopeName: entry.scopeName,
        embeddedLanguages,
        tokenTypes,
        injectTo: entry.injectTo && entry.injectTo.length ? entry.injectTo.slice() : undefined,
        balancedBracketSelectors: entry.balancedBracketScopes && entry.balancedBracketScopes.length ? entry.balancedBracketScopes.slice() : ['*'],
        unbalancedBracketSelectors: entry.unbalancedBracketScopes && entry.unbalancedBracketScopes.length ? entry.unbalancedBracketScopes.slice() : [],
        sourceExtensionId: entry.extensionId,
      });
    }

    return definitions;
  }

  async function loadTextmateReady(): Promise<unknown> {
    const epoch = tmProjectionEpoch;
    installDebugGlobals();
    if (!tmVscodeIndex) {
      await refreshVscodeGrammarIndex();
    }
    if (disposed || epoch !== tmProjectionEpoch) throw new Error('TextMate projection superseded');
    if (!tmVscodeIndex) {
      throw new Error('TextMate grammar index unavailable');
    }

    if (!tmOnigReady) {
      tmOnigReady = (async () => {
        const wasmResp = await deps.fetchFn(deps.buildUiUrl('monaco_editor/textmate/onig.wasm'), { cache: 'force-cache' });
        if (!wasmResp.ok) throw new Error(`onig.wasm HTTP ${wasmResp.status}`);
        await vscodeOniguruma.loadWASM(await wasmResp.arrayBuffer());
      })().catch((error: unknown) => {
        tmOnigReady = null;
        throw error;
      });
    }
    await tmOnigReady;
    if (disposed || epoch !== tmProjectionEpoch) throw new Error('TextMate projection superseded');

    const onigLib = Promise.resolve({
      createOnigScanner(sources: string[]) {
        return vscodeOniguruma.createOnigScanner(sources);
      },
      createOnigString(str: string) {
        return vscodeOniguruma.createOnigString(str);
      },
    });

    const grammarIndex = tmVscodeIndex;
    const grammarDefinitions = buildGrammarDefinitions(grammarIndex);
    const grammarFactory = new TMGrammarFactory(
      {
        logTrace(msg: string) {
          console.log('[TextMate]', msg);
        },
        logError(msg: string, err: unknown) {
          console.warn('[TextMate]', msg, err);
        },
        async readFile(resource: URI): Promise<string> {
          if (epoch !== tmProjectionEpoch) throw new Error('TextMate projection superseded');
          const grammarId = grammarIdFromLocation(resource) || grammarIndex.byLocation[resource.toString()] || '';
          if (!grammarId) {
            throw new Error(`Unknown grammar resource: ${resource.toString()}`);
          }
          return grammarBodyLoader.load(grammarId, grammarIndex.revision);
        },
      },
      grammarDefinitions,
      vscodeTextmate as unknown as TextmateModuleLike,
      onigLib,
    );

    if (epoch !== tmProjectionEpoch) throw new Error('TextMate projection superseded');
    tmGrammarFactory = grammarFactory;

    if (tmActiveThemeJson) {
      applyThemeToRegistry(tmActiveThemeJson);
    }

    console.log('[TextMate] workbench runtime ready');
    return grammarFactory;
  }

  async function ensureTextmateReady(): Promise<unknown> {
    if (disposed) throw new Error('TextMate runtime disposed');
    if (tmGrammarFactory) return tmGrammarFactory;
    if (tmReadyInflight) return tmReadyInflight;
    const inflight = loadTextmateReady();
    tmReadyInflight = inflight;
    try {
      return await inflight;
    } finally {
      if (tmReadyInflight === inflight) tmReadyInflight = null;
    }
  }

  async function ensureTextmateTokenization(languageId: unknown, filePath: unknown, registerProvider = true): Promise<boolean> {
    if (disposed) return false;
    try {
      const win = deps.getWindow();
      const monacoLanguages = win.monaco?.languages;
      if (!monacoLanguages || typeof monacoLanguages.setTokensProvider !== 'function') return false;

      const knownLangs = typeof monacoLanguages.getLanguages === 'function'
        ? monacoLanguages.getLanguages()
        : [];
      const lang = resolveMonacoLanguageId(languageId, knownLangs);
      if (!lang) return false;
      if (tmInstalled[lang]) return true;
      if (!registerProvider && tmGrammarByLang[lang]) return true;
      const inflight = tmInstallInflight[lang];
      if (inflight) {
        const prepared = await inflight;
        if (prepared && registerProvider && !tmInstalled[lang]) {
          if (tmInstallInflight[lang] === inflight) delete tmInstallInflight[lang];
          return ensureTextmateTokenization(lang, filePath, true);
        }
        return prepared;
      }

      tmInstallInflight[lang] = (async () => {
        const epoch = tmProjectionEpoch;
        const scopeName = await scopeNameForLanguage(lang, filePath);
        if (epoch !== tmProjectionEpoch) return false;
        traceColdBoot('grammar.chosen', { language: lang, scope: scopeName, epoch, revision: tmVscodeIndex?.revision.slice(0, 16) || '' });
        if (!scopeName) {
          console.warn('[TextMate] missing scope for', lang, filePath);
          return false;
        }

        if (!knownLangs.some((entry) => entry && entry.id === lang) && typeof monacoLanguages.register === 'function') {
          monacoLanguages.register({ id: lang });
        }

        const grammarFactory = await ensureTextmateReady() as TMGrammarFactory;
        if (epoch !== tmProjectionEpoch) return false;
        const rootScope = grammarFactory.getScope(lang);
        if (!rootScope) throw new Error(missingTMGrammarErrorMessage);
        await grammarBodyLoader.prepare(rootScope, tmVscodeIndex?.revision || '');
        if (epoch !== tmProjectionEpoch) return false;
        const encodedLanguageId = typeof monacoLanguages.getEncodedLanguageId === 'function'
          ? Number(monacoLanguages.getEncodedLanguageId(lang))
          : 0;
        if (!Number.isFinite(encodedLanguageId) || encodedLanguageId <= 0) {
          console.warn('[TextMate] invalid encoded language id for', lang);
          return false;
        }

        let created: ICreateGrammarResult;
        try {
          created = await grammarFactory.createGrammar(lang, encodedLanguageId);
        } catch (error) {
          // A failed dependency read must not poison the factory's raw-grammar
          // repository. Keep successful bodies but retry unresolved ones next time.
          if (epoch === tmProjectionEpoch && tmGrammarFactory === grammarFactory) {
            tmGrammarFactory = null;
          }
          throw error;
        }
        if (epoch !== tmProjectionEpoch) return false;
        const grammar = created.grammar as TextmateGrammarLike | null;
        if (!grammar) {
          console.warn('[TextMate] missing grammar for', lang, scopeName);
          return false;
        }

        tmGrammarByLang[lang] = grammar;
        if (tmActiveThemeJson) {
          applyThemeToRegistry(tmActiveThemeJson);
        }

        // Snippets use the same grammar/factory/cache without replacing a
        // Monaco provider (especially when browser language workers are selected).
        if (!registerProvider) return true;

        const setTokensProvider = monacoLanguages.setTokensProvider;
        if (typeof setTokensProvider !== 'function') return false;

        const registration = setTokensProvider.call(monacoLanguages, lang, {
          getInitialState() {
            return makeState(created.initialState);
          },
          tokenizeEncoded(line: unknown, state: TextmateStateLike) {
            const currentState = state && Object.prototype.hasOwnProperty.call(state, '_rs') ? state._rs : created.initialState;
            const result = grammar.tokenizeLine2(String(line || ''), currentState, 500);
            const nextState = currentState === result.ruleStack ? currentState : result.ruleStack;
            if (result.stoppedEarly) {
              return {
                tokens: result.tokens,
                endState: makeState(currentState),
              };
            }
            return {
              tokens: result.tokens,
              endState: makeState(nextState),
            };
          },
          tokenize(line: unknown, state: TextmateStateLike) {
            const currentState = state && Object.prototype.hasOwnProperty.call(state, '_rs') ? state._rs : created.initialState;
            const result = grammar.tokenizeLine(String(line || ''), currentState, 500);
            const nextState = currentState === result.ruleStack ? currentState : result.ruleStack;
            const tokens: Array<{ startIndex: number; scopes: string }> = [];
            for (const token of result.tokens) {
              const scopes = isUnknownArray(token.scopes) ? token.scopes : [];
              const last = scopes.length ? scopes[scopes.length - 1] : '';
              try {
                if ((win as WindowTextmateLike & { __debugTextmateScopes?: boolean }).__debugTextmateScopes) {
                  token._te2_scopeStack = scopes.slice();
                }
              } catch (_) {}
              tokens.push({ startIndex: token.startIndex, scopes: last });
            }
            return {
              tokens,
              endState: result.stoppedEarly ? makeState(currentState) : makeState(nextState),
            };
          },
        });

        if (epoch !== tmProjectionEpoch) {
          try {
            registration?.dispose?.();
          } catch (_) {}
          return false;
        }
        tmProviderDisposables[lang] = registration || undefined;

        tmInstalled[lang] = true;
        traceColdBoot('grammar.installed', { language: lang, scope: scopeName, epoch });
        console.log('[TextMate] installed workbench tokenizer', lang, '->', scopeName);
        return true;
      })();

      const installation = tmInstallInflight[lang];
      let installed: boolean;
      try {
        installed = await installation;
      } finally {
        if (tmInstallInflight[lang] === installation) delete tmInstallInflight[lang];
      }
      // A concurrent editor consumer may have joined snippet-only preparation.
      return installed && registerProvider && !tmInstalled[lang]
        ? ensureTextmateTokenization(lang, filePath, true) : installed;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message === missingTMGrammarErrorMessage) {
        return false;
      }
      console.warn('[TextMate] install failed', languageId, error);
      return false;
    }
  }

  function getGrammarByLang(): Record<string, unknown> {
    return tmGrammarByLang;
  }

  function getGrammarForLanguage(languageId: unknown): unknown {
    return tmGrammarByLang[deps.normalizeLanguage(languageId)] || null;
  }

  async function tokenizeSnippet(request: SnippetSyntaxRequest): Promise<SnippetSyntaxToken[] | null> {
    if (!tmActiveThemeJson || new TextEncoder().encode(request.text).length > 64 * 1024) return null;
    const epoch = tmProjectionEpoch;
    if (tmProjectionRefreshInflight) await tmProjectionRefreshInflight;
    if (!tmVscodeIndex) await refreshVscodeGrammarIndex();
    const language = resolveLanguageForPath(request.filePath || '', request.language);
    if (!await ensureTextmateTokenization(language, request.filePath || '', false)) return null;
    if (epoch !== tmProjectionEpoch) return null;
    const grammar = getGrammarForLanguage(language) as TextmateGrammarLike | null;
    const factory = tmGrammarFactory;
    if (!grammar || !factory) return null;
    const colors = factory.getColorMap();
    const snippetThemeColors = asRecord(tmActiveThemeJson.colors) || {};
    const snippetBackground = asString(snippetThemeColors['editor.background']) || '#0d1117';
    const tokens: SnippetSyntaxToken[] = [];
    let state: unknown = vscodeTextmate.INITIAL;
    let offset = 0;
    let sliceStart = performance.now();
    for (const line of request.text.split('\n')) {
      if (epoch !== tmProjectionEpoch || factory !== tmGrammarFactory) return null;
      const result = grammar.tokenizeLine2(line, state, 10);
      if (result.stoppedEarly) return null;
      state = result.ruleStack;
      for (let i = 0; i < result.tokens.length; i += 2) {
        const start = result.tokens[i];
        const end = i + 2 < result.tokens.length ? result.tokens[i + 2] : line.length;
        const metadata = result.tokens[i + 1];
        if (end > start) tokens.push({ start: offset + start, end: offset + end,
          color: colors[(metadata >>> 15) & 0x1ff], background: snippetBackground, fontStyle: (metadata >>> 11) & 0xf });
        if (tokens.length > 10_000) return null;
      }
      offset += line.length + 1;
      if (performance.now() - sliceStart > 8) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        sliceStart = performance.now();
      }
    }
    return epoch === tmProjectionEpoch && factory === tmGrammarFactory ? tokens : null;
  }

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      tmProjectionRefreshQueued = false;
      invalidateTextmateProjection({ revision: '', byScope: {}, byLanguage: {}, byLocation: {}, byFilename: {}, byExtension: {} });
    },
    ensureTextmateReady,
    ensureTextmateTokenization,
    prepareTextmateForDocument,
    resolveLanguageForPath,
    refreshVscodeGrammarIndex,
    refreshTextmateProjection,
    scopeNameForLanguage,
    applyThemeToRegistry,
    getGrammarByLang,
    getGrammarForLanguage,
    tokenizeSnippet,
  };
}

type TextmateRuntime = ReturnType<typeof createEditorTextmateRuntime>;
interface SharedTextmateService {
  owners: Map<object, TextmateRuntimeDeps>;
  runtime: TextmateRuntime;
}
const sharedTextmateServices = new WeakMap<WindowTextmateLike, SharedTextmateService>();

/** One language-wide tokenizer/catalog per realm, leased by live editors. */
export function acquireEditorTextmateRuntime(deps: TextmateRuntimeDeps): TextmateRuntime {
  const win = deps.getWindow();
  const lease = {};
  let service = sharedTextmateServices.get(win);
  if (!service) {
    const owners = new Map([[lease, deps]]);
    const current = (): TextmateRuntimeDeps => {
      const owner = owners.values().next().value;
      if (!owner) throw new Error('TextMate service has no live owner');
      return owner;
    };
    service = { owners, runtime: createEditorTextmateRuntime({
      getWindow: () => win,
      fetchFn: (input, init) => current().fetchFn(input, init),
      buildUiUrl: path => current().buildUiUrl(path),
      grammarResourceUrl: deps.grammarResourceUrl,
      normalizeLanguage: language => current().normalizeLanguage(language),
      // Editors share a catalog but finish their socket handshakes independently.
      // Pick a live transport at dispatch time, including after reconnect or disposal.
      // Never replay a request that has already been sent.
      editorRpcCall: (method, params, options) => {
        for (const owner of owners.values()) {
          if (owner.isEditorRpcConnected?.() !== false) {
            return owner.editorRpcCall(method, params, options);
          }
        }
        return Promise.reject(new Error('editor rpc socket not connected'));
      },
      onSnippetSyntaxChanged: () => { for (const owner of owners.values()) owner.onSnippetSyntaxChanged?.(); },
    }) };
    sharedTextmateServices.set(win, service);
  } else {
    service.owners.set(lease, deps);
  }
  const shared = service, runtime = service.runtime;
  let released = false;
  const assertLive = (): void => { if (released) throw new Error('TextMate lease disposed'); };
  return {
    dispose() {
      if (released) return;
      released = true;
      shared.owners.delete(lease);
      if (!shared.owners.size) {
        sharedTextmateServices.delete(win);
        runtime.dispose();
      }
    },
    ensureTextmateReady: () => { assertLive(); return runtime.ensureTextmateReady(); },
    ensureTextmateTokenization: (language, path) => released ? Promise.resolve(false) : runtime.ensureTextmateTokenization(language, path),
    prepareTextmateForDocument: (path, language) => { assertLive(); return runtime.prepareTextmateForDocument(path, language); },
    resolveLanguageForPath: (path, language) => { assertLive(); return runtime.resolveLanguageForPath(path, language); },
    refreshVscodeGrammarIndex: () => { assertLive(); return runtime.refreshVscodeGrammarIndex(); },
    refreshTextmateProjection: revision => released ? Promise.resolve(false) : runtime.refreshTextmateProjection(revision),
    scopeNameForLanguage: (language, path) => { assertLive(); return runtime.scopeNameForLanguage(language, path); },
    applyThemeToRegistry: (theme, sync) => { if (!released) runtime.applyThemeToRegistry(theme, sync); },
    getGrammarByLang: () => released ? {} : runtime.getGrammarByLang(),
    getGrammarForLanguage: language => released ? undefined : runtime.getGrammarForLanguage(language),
    tokenizeSnippet: request => released ? Promise.resolve(null) : runtime.tokenizeSnippet(request),
  };
}
