import { isUnknownArray } from '../src/rpc/value-types.ts';
import { EDITOR_RPC_NOTIFICATIONS } from './editor_rpc_contract.ts';
import { buildInlineDiffScrollbarOptions } from './editor_diff_scrollbar_options.ts';
import { routeDiffLineNumbers } from './editor_diff_line_numbers.ts';
import { acceptDocumentProjection, isCurrentDocumentProjection } from './editor_document_revision_runtime.ts';
import { traceInlineDiffInit } from './editor_inline_diff_init_trace.ts';
import { updateComparisonBaselineFence } from './editor_git_baseline_runtime.ts';
import { createEditorSocketListenerOwner } from './editor_socket_listener_owner.ts';

interface EditorSocketLike {
  on(eventName: string, handler: (payload: unknown) => void): void;
  off?(eventName: string, handler: (payload: unknown) => void): void;
}

interface EditorRpcNotificationSource {
  onNotification(method: string, handler: (payload: Record<string, unknown>) => void): () => void;
}

interface MonacoUriLike {
  toString(): string;
}

interface MonacoModelLike {
  uri?: MonacoUriLike;
  getLanguageId?(): string;
  getValue?(): string;
  getFullModelRange?(): unknown;
  applyEdits?(edits: Array<{ range: unknown; text: string }>): void;
  dispose?(): void;
}

interface MonacoEditorLike {
  setModel?(model: MonacoModelLike | null): void;
  saveViewState?(): unknown;
  restoreViewState?(state: unknown): void;
  updateOptions?(options: Record<string, unknown>): void;
  layout?(): void;
}

interface MonacoDiffEditorLike {
  updateOptions?(options: Record<string, unknown>): void;
  setModel?(model: Record<string, unknown> | null): void;
  getOriginalEditor?(): MonacoEditorLike | null;
  getModifiedEditor?(): MonacoEditorLike | null;
  getModel?(): Record<string, unknown> | null;
  layout?(): void;
}

interface EditorSocketConnectionDeps {
  rpcNotifications?: EditorRpcNotificationSource | null;
  emitToHost(eventName: string, payload: Record<string, unknown>): void;
  getCachedPrefs(): unknown;
  setCachedPrefs(snapshot: unknown): void;
  onSsotSnapshot?(hasFile: boolean): void;
  onSsotProjectionReady?(): void;
  onSsotProjectionError?(error: unknown): void;
  getBaseSha256(): string | null;
  setBaseSha256(value: string | null): void;
  getCurrentPath(): string | null;
  setCurrentPath(value: string | null): void;
  clearActiveModel(reason: string): void;
  wbBumpGeneration(path: string | null, reason: string): number;
  wbQueueDidChange(path: string, text: string, languageId: string, generation: number): void;
  wbQueueSymbols(path: string, generation: number): void;
  wbOpenFileFlow(opts: Record<string, unknown>): Promise<unknown>;
  bcUpdatePath(path: string | null, deferSymbols?: boolean): void;
  ensureEditorWithPrefs(): Promise<unknown>;
  getEditor(): MonacoEditorLike | null;
  getDiffEditor(): MonacoDiffEditorLike | null;
  getModel(): MonacoModelLike | null;
  setModel(model: MonacoModelLike | null): void;
  releaseModel(model: MonacoModelLike): void;
  flushMirrorDebounce?(): void;
  createFileModel(content: string, lang: string, absPath: string): MonacoModelLike;
  applyLanguageToModel(model: MonacoModelLike, languageId: string, filePath: string): void;
  installMirrorPublisher(): void;
  installScrollPublisher(): void;
  languageFromPath(path: string): string;
  prepareTextmateForDocument(path: string, fallbackLanguage?: string): Promise<string>;
  monacoFileUri(path: string): MonacoUriLike | null;
  setApplyingRemote(value: boolean): void;
  ensureTouchSelection(reason: string): void;
  getLastContentSha256(): string | null;
  setLastContentSha256(value: string | null): void;
  updateDebug(extra: string): void;
  getOpenTransactionForPath(path: string): unknown;
  resolveOpenJumpPayload(tx: unknown, scrollLine: number | null, preferCursor: boolean): unknown;
  applyResolvedOpenJump(source: string, payload: unknown, tx: unknown): void;
  requestDraftDiff(reason: string): void;
  clearDraftDiffDecorations(): void;
  requestGitBaselines(opts: { immediate?: boolean; reason: string }): void;
  requestAgentEditDocumentState(payload: Record<string, unknown>): Promise<unknown>;
  shouldDropDuplicateEditorOpen(payload: unknown): boolean;
  queueOpenTransaction(task: () => Promise<void>): Promise<void>;
  runEditorOpenTransaction(payload: unknown, isCurrent?: () => boolean): Promise<void>;
  handleJumpToLine(payload: unknown): void;
  buildMonacoOptionsFromPrefs(state: unknown): Record<string, unknown>;
  applyLineNumberSizing(): void;
  applyMonacoTheme(themeKey: string): Promise<void> | void;
  getAutoSave(): boolean;
  getShowInlineDiffs(): boolean;
  getShowDraftDiffs(): boolean;
  getShowDraftInsertions(): boolean;
  disposeGitBaselines(): void;
  ensurePlainEditorWithPrefs(): MonacoEditorLike | null;
  applyGitBaselines(payload: unknown): void;
  emitModelReady(payload: { path: string; languageId: string; generation?: number; request_id?: string; source?: string }): boolean;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !isUnknownArray(value)
    ? value as Record<string, unknown>
    : null;
}

function applyModelLifecycle(deps: EditorSocketConnectionDeps, content: string, lang: string, currentPath: string): void {
  const editor = deps.getEditor();
  const diffEditor = deps.getDiffEditor();
  const model = deps.getModel();

  if (!model) {
    const nextModel = deps.createFileModel(content || '', lang, currentPath);
    deps.setModel(nextModel);
    if (editor && typeof editor.setModel === 'function') editor.setModel(nextModel);
    deps.applyLanguageToModel(nextModel, lang, currentPath);
    deps.installMirrorPublisher();
    deps.installScrollPublisher();
    return;
  }

  try {
    const want = deps.monacoFileUri(currentPath);
    if (want && model.uri && String(model.uri.toString()) !== String(want.toString())) {
      if (diffEditor && typeof diffEditor.setModel === 'function') {
        try { diffEditor.setModel(null); } catch (_) {}
      }
      const recreated = deps.createFileModel(content || '', lang, currentPath);
      let attached = false;
      try {
        if (editor && typeof editor.setModel === 'function') editor.setModel(recreated);
        deps.setModel(recreated);
        attached = true;
        deps.applyLanguageToModel(recreated, lang, currentPath);
        deps.installMirrorPublisher();
        deps.installScrollPublisher();
      } finally {
        deps.releaseModel(attached ? model : recreated);
      }
      return;
    }

    deps.setApplyingRemote(true);
    try {
      const range = model.getFullModelRange ? model.getFullModelRange() : null;
      if (range && typeof model.applyEdits === 'function') {
        model.applyEdits([{ range, text: content || '' }]);
      }
    } finally {
      deps.setApplyingRemote(false);
    }
    deps.applyLanguageToModel(model, lang, currentPath);
  } catch (error) {
    const want = deps.monacoFileUri(currentPath);
    if (want && model.uri && String(model.uri.toString()) !== String(want.toString())) throw error;
    deps.setApplyingRemote(true);
    try {
      const range = model && model.getFullModelRange ? model.getFullModelRange() : null;
      if (range && model && typeof model.applyEdits === 'function') {
        model.applyEdits([{ range, text: content || '' }]);
      }
    } finally {
      deps.setApplyingRemote(false);
    }
    const activeModel = deps.getModel();
    if (activeModel) deps.applyLanguageToModel(activeModel, lang, currentPath);
  }
}

export function registerEditorSocketConnectionHandlers(
  socket: EditorSocketLike,
  input: EditorSocketConnectionDeps,
): { dispose(): void } {
  const listeners = createEditorSocketListenerOwner();
  const subscriptions: Array<() => void> = [];
  let disposed = false;
  const notifications = input.rpcNotifications;
  const deps = input;
  const subscribe = (method: string, handler: (payload: Record<string, unknown>) => void): void => {
    const unsubscribe = notifications?.onNotification(method, payload => { if (!disposed) return handler(payload); });
    if (unsubscribe) subscriptions.push(unsubscribe);
  };
  // One presentation fence for both replay snapshots and explicit opens.
  // Per-path document revisions cannot supersede a different selected file.
  let snapshotSequence = 0;
  const handleSsotSnapshot = (snapshot: unknown): void => {
    const sequence = ++snapshotSequence;
    let stage = 'snapshot';
    const trace = (nextStage: string): void => {
      stage = nextStage;
      traceInlineDiffInit(stage, {
        sequence,
        stage,
        path: deps.getCurrentPath(),
        commit: deps.getShowInlineDiffs(),
        draft: deps.getShowDraftDiffs(),
        hasDiffEditor: !!deps.getDiffEditor(),
      });
    };
    try {
      const snapshotRecord = asRecord(snapshot);
      const snapshotFile = asRecord(snapshotRecord && snapshotRecord.file);
      deps.onSsotSnapshot?.(!!snapshotFile);
      try {
        const t = (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
          ? (Math.round(performance.now() * 10) / 10)
          : null;
        console.log((t != null ? ('t=' + t + 'ms ') : '') + 'now=' + Date.now(), '[editor:ssot] rx', { hasFile: !!snapshotFile, currentPath: snapshotRecord && snapshotRecord.currentPath });
      } catch (_) {}
      deps.setCachedPrefs(snapshot);
      // A disconnected client may have missed the comparison-change fact.
      // Restore its fence before any asynchronous model/baseline work begins.
      const comparison = asRecord(snapshotRecord && snapshotRecord.comparison);
      if (comparison && typeof comparison.ref === 'string' && typeof comparison.revision === 'number') {
        updateComparisonBaselineFence(comparison.ref, comparison.revision);
      }
      trace('preferences-applied');
      if (snapshotFile) {
        const file = snapshotFile;
        trace('ensure-editor');
        void deps.ensureEditorWithPrefs().then(async () => {
          // Theme loading may span a newer replay, including an empty project.
          if (sequence !== snapshotSequence) return;
          trace('editor-ready');
          const snapshotPath = asString(file.path);
          if (!acceptDocumentProjection(snapshotPath, file.document_revision)) {
            traceInlineDiffInit('revision-rejected', { sequence, path: snapshotPath, revision: file.document_revision });
            console.warn('[editor:ssot] rejected stale or unfenced document projection', {
              path: snapshotPath,
              document_revision: file.document_revision,
            });
            return;
          }
          const activePath = snapshotPath || deps.getCurrentPath();
          if (!activePath) return;
          // A live SSOT can supersede the boot snapshot before syntax is ready.
          // Resolve its language and grammar before the first model is mounted.
          const lang = await deps.prepareTextmateForDocument(activePath, deps.languageFromPath(activePath));
          if (sequence !== snapshotSequence || !isCurrentDocumentProjection(snapshotPath, file.document_revision)) return;
          if (activePath !== deps.getCurrentPath()) deps.flushMirrorDebounce?.();
          deps.setBaseSha256(asString(file.base_sha256) || deps.getBaseSha256());
          deps.setCurrentPath(activePath);
          const ssotGeneration = deps.wbBumpGeneration(activePath, 'ssot');
          trace('generation-ready');
          try { deps.bcUpdatePath(activePath, true); } catch (_) {}
          const activeModel = deps.getModel();
          const snapshotContent = asString(file.content);
          const shouldReuseBootModel = !!(
            activeModel
            && activePath === asString(file.path)
            && typeof activeModel.getValue === 'function'
            && activeModel.getValue() === snapshotContent
          );
          if (!shouldReuseBootModel) {
            applyModelLifecycle(deps, snapshotContent, lang, activePath);
          }
          // Reconnect carries preferences even when no prefsChanged event was
          // received. Reconcile the mounted editor, not just the cached flags.
          // Use current preferences: a live update may have arrived during the
          // grammar await. SSOT owns the single baseline/draft refresh below.
          handlePrefsChangedPayload({ preferences: asRecord(deps.getCachedPrefs())?.preferences }, false);
          deps.ensureTouchSelection('ssot');
          trace('model-and-touch-ready');
          deps.setLastContentSha256(asString(file.content_sha256) || deps.getLastContentSha256());
          deps.emitToHost('editor_cache_state', {
            path: activePath,
            state: file.state,
            unsaved: !!file.unsaved,
            reason: file.reason,
            content_sha256: file.content_sha256,
            base_sha256: file.base_sha256 || (file.unsaved ? null : file.content_sha256),
            auto_save: file.auto_save,
            document_revision: file.document_revision,
          });
          try {
            const ssotTx = deps.getOpenTransactionForPath(activePath);
            const ssotJumpPayload = deps.resolveOpenJumpPayload(ssotTx, (file && !file.has_draft) ? (typeof file.scroll_line === 'number' ? file.scroll_line : null) : null, false);
            if (ssotJumpPayload) deps.applyResolvedOpenJump('ssot', ssotJumpPayload, ssotTx);
          } catch (_) {}
          if (file.has_draft) {
            deps.emitToHost('editor_draft_state', {
              has_draft: true,
              path: activePath,
              document_revision: file.document_revision,
            });
            deps.requestDraftDiff('ssot');
          } else {
            deps.clearDraftDiffDecorations();
          }
          trace('draft-state-ready');
          try {
            const readyModel = deps.getModel();
            deps.emitModelReady({
              path: activePath,
              languageId: readyModel && readyModel.getLanguageId ? readyModel.getLanguageId() : lang,
              generation: ssotGeneration,
              request_id: file && file.request_id ? String(file.request_id) : '',
              source: 'ssot',
            });
          } catch (_) {}
          deps.updateDebug('ws=ssot');
          // Visible document completion precedes language/extension work below.
          deps.onSsotProjectionReady?.();
          deps.requestGitBaselines({ reason: 'ssot' });
          trace('baseline-request-scheduled');
          let languageOpenPromise: Promise<unknown> | null = null;
          try {
            const requestId = file && file.request_id ? String(file.request_id) : ('diag_' + Date.now() + '_ssot');
            const nextActiveModel = deps.getModel();
            deps.wbQueueSymbols(activePath, ssotGeneration);
            languageOpenPromise = deps.wbOpenFileFlow({
              path: activePath,
              languageId: lang,
              uri: nextActiveModel && nextActiveModel.uri ? String(nextActiveModel.uri.toString()) : '',
              requestId,
              forceRefresh: true,
              generation: ssotGeneration,
              source: 'ssot',
              timeoutMs: 8000,
            }).catch(() => {});
          } catch (_) {}
          if (languageOpenPromise) {
            try {
              await languageOpenPromise;
            } catch (_) {}
          }
          if (sequence !== snapshotSequence) return;
          try {
            await deps.requestAgentEditDocumentState({
              path: activePath,
              request_id: file && file.request_id ? String(file.request_id) : '',
              reason: 'ssot',
            });
          } catch (error) {
            console.warn('[AgentEditReview] document state request failed after ssot open', error);
          }
        }).catch((error: unknown) => {
          if (sequence === snapshotSequence) deps.onSsotProjectionError?.(error);
          traceInlineDiffInit('snapshot-failed', { sequence, stage, error: String(error), stack: error instanceof Error ? error.stack : undefined });
          console.error('[InlineDiffInit] snapshot initialization failed', {
            sequence,
            stage,
            path: deps.getCurrentPath(),
          }, error);
        });
      } else {
        deps.clearActiveModel('ssot_empty');
        deps.updateDebug('ws=ssot-empty');
      }
    } catch (error) {
      if (sequence === snapshotSequence) deps.onSsotProjectionError?.(error);
      console.warn('[Monaco] ssot apply failed', error);
    }
  };

  const handleOpenPayload = (payload: unknown): void => {
    try {
      const payloadRecord = asRecord(payload);
      if (!payloadRecord || !payloadRecord.path) return;
      if (deps.shouldDropDuplicateEditorOpen(payload)) {
        try {
          console.log('[editor:open] drop duplicate', { path: payloadRecord.path, request_id: payloadRecord.request_id || '' });
        } catch (_) {}
        return;
      }

      const model = deps.getModel();
      if (payloadRecord.reason === 'external_change' && model && model.uri) {
        try {
          const incomingUri = deps.monacoFileUri(asString(payloadRecord.path));
          if (incomingUri && String(model.uri.toString()) !== String(incomingUri.toString())) {
            console.log('[editor:open] skip external_change: URI mismatch', payloadRecord.path);
            return;
          }
        } catch (_) {}
      }

      try {
        const t = (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
          ? (Math.round(performance.now() * 10) / 10)
          : null;
        console.log((t != null ? ('t=' + t + 'ms ') : '') + 'now=' + Date.now(), '[editor:open] rx', { path: payloadRecord.path, request_id: payloadRecord.request_id || '' });
      } catch (_) {}
      const sequence = ++snapshotSequence;
      const isCurrent = () => sequence === snapshotSequence;
      deps.queueOpenTransaction(() => isCurrent()
        ? deps.runEditorOpenTransaction(payload, isCurrent)
        : Promise.resolve()).catch((error: unknown) => {
        console.warn('[Monaco] open apply failed', error);
      });
    } catch (error) {
      console.warn('[Monaco] open apply failed', error);
    }
  };

  const handlePrefsChangedPayload = (payload: unknown, refreshBaselines = true): void => {
    try {
      const payloadRecord = asRecord(payload);
      const nextPrefs = payloadRecord && payloadRecord.preferences ? asRecord(payloadRecord.preferences) : null;
      if (!nextPrefs) return;
      const currentPrefs = asRecord(asRecord(deps.getCachedPrefs())?.preferences);
      const currentEditorPrefs = asRecord(currentPrefs?.editor);
      const nextEditorPrefs = asRecord(nextPrefs.editor);
      if (currentEditorPrefs?.autosaveProject !== undefined && nextEditorPrefs?.autosaveProject !== currentEditorPrefs.autosaveProject) return;
      if (typeof currentEditorPrefs?.autosaveRevision === 'number' && typeof nextEditorPrefs?.autosaveRevision === 'number'
        && nextEditorPrefs.autosaveRevision < currentEditorPrefs.autosaveRevision) return;
      const nextCachedPrefs = Object.assign({}, asRecord(deps.getCachedPrefs()) || {});
      nextCachedPrefs.preferences = nextPrefs;
      deps.setCachedPrefs(nextCachedPrefs);

      const editor = deps.getEditor();
      const diffEditor = deps.getDiffEditor();
      const model = deps.getModel();
      if (!editor) return;
      const projectedOptions = deps.buildMonacoOptionsFromPrefs({ preferences: nextPrefs });
      const opts = diffEditor ? routeDiffLineNumbers(diffEditor, projectedOptions) : projectedOptions;
      const nextPrefsEditor = asRecord(nextPrefs.editor);
      let theme: unknown = null;
      try { theme = nextPrefsEditor && nextPrefsEditor.theme ? nextPrefsEditor.theme : null; } catch (_) { theme = null; }
      try { if (opts) delete opts.theme; } catch (_) {}

      try { if (editor.updateOptions) editor.updateOptions(opts || {}); } catch (error) { console.warn('[Monaco] updateOptions failed', error); }
      deps.applyLineNumberSizing();
      if (diffEditor && diffEditor.getOriginalEditor) {
        try {
          const origOpts = Object.assign({}, opts || {}, { readOnly: true, contextmenu: false, minimap: { enabled: false } });
          const originalEditor = diffEditor.getOriginalEditor ? diffEditor.getOriginalEditor() : null;
          if (originalEditor && typeof originalEditor.updateOptions === 'function') {
            originalEditor.updateOptions(origOpts);
          }
          try {
            const diffOpts = Object.assign({}, opts || {}, { minimap: { enabled: false } });
            const modifiedEditor = diffEditor.getModifiedEditor ? diffEditor.getModifiedEditor() : null;
            if (modifiedEditor && typeof modifiedEditor.updateOptions === 'function') {
              modifiedEditor.updateOptions(diffOpts);
            }
          } catch (_) {}
          try {
            const scrollOpts = buildInlineDiffScrollbarOptions();
            const modifiedEditor = diffEditor.getModifiedEditor ? diffEditor.getModifiedEditor() : null;
            const originalEditor = diffEditor.getOriginalEditor ? diffEditor.getOriginalEditor() : null;
            if (modifiedEditor && typeof modifiedEditor.updateOptions === 'function') {
              modifiedEditor.updateOptions(scrollOpts);
            }
            if (originalEditor && typeof originalEditor.updateOptions === 'function') {
              originalEditor.updateOptions(scrollOpts);
            }
          } catch (_) {}
        } catch (_) {}
      }
      if (typeof theme === 'string' && theme) void Promise.resolve(deps.applyMonacoTheme(theme)).catch((error: unknown) => {
        console.warn('[MonacoTheme] Preference theme update failed', error);
      });
      deps.ensureTouchSelection('prefs');
      try { if (diffEditor && typeof diffEditor.layout === 'function') diffEditor.layout(); } catch (_) {}
      try { if (editor && typeof editor.layout === 'function') editor.layout(); } catch (_) {}
      deps.updateDebug('prefs=ok');

      if (deps.getShowInlineDiffs() || deps.getShowDraftDiffs()) {
        if (refreshBaselines) deps.requestGitBaselines({ immediate: true, reason: 'prefs' });
      } else {
        deps.disposeGitBaselines();
        if (diffEditor) deps.ensurePlainEditorWithPrefs();
      }
      if (deps.getShowDraftInsertions()) {
        if (refreshBaselines) deps.requestDraftDiff('prefs');
      }
      else deps.clearDraftDiffDecorations();
      deps.ensureTouchSelection('prefs');
    } catch (error) {
      console.warn('[Monaco] prefs_changed apply failed', error);
    }
  };

  listeners.listen(socket, 'connect', () => {
    deps.emitToHost('editor_ready', {});
    deps.emitToHost('editor:iframe_ready', {});
  });
  listeners.listen(socket, 'disconnect', () => {
    // Retain the visible model, but invalidate unfinished work from this session.
    snapshotSequence += 1;
  });

  if (deps.rpcNotifications) {
    subscribe(EDITOR_RPC_NOTIFICATIONS.stateSsot, handleSsotSnapshot);
    subscribe(EDITOR_RPC_NOTIFICATIONS.comparisonChanged, (payload) => {
      const project = typeof payload.projectPath === 'string' ? payload.projectPath : '';
      if (!project || !deps.getCurrentPath()?.startsWith(project + '/')) return;
      if (typeof payload.ref === 'string' && typeof payload.revision === 'number') {
        updateComparisonBaselineFence(payload.ref, payload.revision);
      }
    });
    subscribe(EDITOR_RPC_NOTIFICATIONS.fileOpened, handleOpenPayload);
    subscribe(EDITOR_RPC_NOTIFICATIONS.fileJumpToLine, (payload) => deps.handleJumpToLine(payload));
    subscribe(EDITOR_RPC_NOTIFICATIONS.prefsChanged, handlePrefsChangedPayload);
  }

  const handleGitBaselinesPayload = (payload: unknown): void => {
    try {
      deps.applyGitBaselines(payload);
    } catch (error) {
      console.warn('[Monaco] git baselines apply failed', error);
    }
  };

  if (deps.rpcNotifications) {
    subscribe(EDITOR_RPC_NOTIFICATIONS.gitBaselines, handleGitBaselinesPayload);
  }
  return { dispose() {
    if (disposed) return;
    disposed = true;
    snapshotSequence++;
    listeners.dispose();
    for (const unsubscribe of subscriptions) unsubscribe();
    subscriptions.length = 0;
  } };
}
