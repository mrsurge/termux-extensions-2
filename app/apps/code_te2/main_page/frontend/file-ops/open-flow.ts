import { isUnknownArray } from '../../../src/rpc/value-types.ts';
import {
  beginDiagnosticsOpenTrace,
  diagnosticsLatencyProbeEnabled,
  finishDiagnosticsOpenTrace,
  recordDiagnosticsOpenStage,
} from '../../../src/diagnostics/latency-probe.ts';

export interface OpenFileOptions {
  source?: 'editor_tab';
  allowOverwrite?: boolean;
  forceRefresh?: boolean;
  line?: number | string | null;
  lineNo?: number | string | null;
  column?: number | string | null;
  col?: number | string | null;
  focus?: boolean;
  scrollY?: string;
  scrollToTop?: boolean;
  placeCursor?: boolean;
  symbolRange?: Record<string, unknown>;
}

interface OpenRequestPayload extends Record<string, unknown> {
  path: string;
  request_id: string;
  line?: number;
  column?: number;
  focus?: boolean;
  scroll_y?: string;
  scroll_to_top?: boolean;
  place_cursor?: boolean;
  symbol_range?: Record<string, unknown>;
}

interface OpenFlowControllerDeps {
  setStatus: (text: string) => void;
  toAbsolute: (path: string, base?: string | null, home?: string) => string;
  homeDir: string;
  getRestoredSessionActive: () => boolean;
  getCurrentPath: () => string | null;
  setRestoredSessionActive: (flag: boolean) => void;
  setIndicatorInactive: () => void;
  setCurrentPath: (path: string) => void;
  setCurrentPathExists: (exists: boolean) => void;
  setLastPickerPath: (path: string) => void;
  parentDir: (path: string | null | undefined) => string;
  setCurrentModeLanguage: (lang: string | null) => void;
  detectLanguageFromFilename: (path: string) => string | null;
  setLastSha256: (sha: string | null) => void;
  requestBackendOpen: (payload: OpenRequestPayload) => Promise<unknown>;
  awaitEditorOpen: (requestId: string, path: string, timeoutMs?: number) => Promise<unknown>;
  setLastSavedContent: (content: string) => void;
  markUnsaved: (flag: boolean) => void;
  updatePathDisplay: () => void;
  syncSessionPath: () => void;
  getCachedProjectRoot: () => string | null;
  dispatchExplorerActiveFile: (rel: string | null) => void;
  jumpToCurrentFileLine: (line: number, opts?: Record<string, unknown>) => void | Promise<void>;
  toast: (msg: string) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !isUnknownArray(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (isRecord(error) && typeof error.message === 'string') return error.message;
  return String(error ?? 'unknown error');
}

function numericOption(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function createOpenFlowController(deps: OpenFlowControllerDeps) {
  async function openFile(path: string, options: OpenFileOptions = {}): Promise<void> {
    const { allowOverwrite = true, forceRefresh = false } = options;
    const line = numericOption(options.line ?? options.lineNo);
    const column = numericOption(options.column ?? options.col);
    const openRequestId = `editor_open_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const openRequestOptions: OpenRequestPayload = {
      path: '',
      request_id: openRequestId,
    };
    if (line != null && line >= 1) openRequestOptions.line = line;
    if (column != null && column >= 1) openRequestOptions.column = column;
    if (Object.prototype.hasOwnProperty.call(options, 'focus')) {
      openRequestOptions.focus = Boolean(options.focus);
    }
    if (options.source) openRequestOptions.source = options.source;
    if (Object.prototype.hasOwnProperty.call(options, 'scrollY') && typeof options.scrollY === 'string') {
      openRequestOptions.scroll_y = options.scrollY;
    }
    if (Object.prototype.hasOwnProperty.call(options, 'scrollToTop')) {
      openRequestOptions.scroll_to_top = Boolean(options.scrollToTop);
    }
    if (options.placeCursor === true) openRequestOptions.place_cursor = true;
    if (options.symbolRange) openRequestOptions.symbol_range = options.symbolRange;
    if (!path) throw new Error('Path is empty');
    beginDiagnosticsOpenTrace(openRequestId, path);
    deps.setStatus('Opening...');

    try {
      const projectRoot = deps.getCachedProjectRoot();
      const tentativeTarget = projectRoot
        ? deps.toAbsolute(path, projectRoot, deps.homeDir)
        : path;
      if (!forceRefresh && !allowOverwrite && deps.getRestoredSessionActive() && deps.getCurrentPath() && tentativeTarget === deps.getCurrentPath()) {
        finishDiagnosticsOpenTrace(openRequestId, 'host_restored_open_skipped');
        console.log('[Editor] Skipping host-side open; restored session buffer already loaded');
        deps.setStatus('');
        return;
      }

      deps.setRestoredSessionActive(false);
      deps.setIndicatorInactive();

      const backendStartedAt = diagnosticsLatencyProbeEnabled() ? performance.now() : null;
      const response = await deps.requestBackendOpen({
        ...openRequestOptions,
        path: tentativeTarget,
      });
      const responseRecord = isRecord(response) ? response : null;
      const resolvedTarget = typeof responseRecord?.path === 'string' && responseRecord.path
        ? responseRecord.path
        : tentativeTarget;
      recordDiagnosticsOpenStage(openRequestId, 'host_backend_open_resolved', {
        durationMs: backendStartedAt !== null ? performance.now() - backendStartedAt : undefined,
      });
      const completionStartedAt = diagnosticsLatencyProbeEnabled() ? performance.now() : null;
      await deps.awaitEditorOpen(openRequestId, resolvedTarget, 10000);
      recordDiagnosticsOpenStage(openRequestId, 'host_open_complete_resolved', {
        durationMs: completionStartedAt !== null ? performance.now() - completionStartedAt : undefined,
      });

      deps.setLastSavedContent('');
      deps.markUnsaved(false);
      deps.syncSessionPath();
      deps.setStatus('');

      finishDiagnosticsOpenTrace(openRequestId, 'host_open_finished');
    } catch (error) {
      finishDiagnosticsOpenTrace(openRequestId, 'host_open_failed', {
        error: error instanceof Error ? error.name : typeof error,
      });
      deps.setStatus('');
      deps.toast(`Failed to open: ${errorMessage(error)}`);
      throw error;
    }
  }

  return { openFile };
}
