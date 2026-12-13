import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CopilotIpc, checkCopilotStatus, initializeCopilot } from './copilot-ipc.ts';
import { isUnknownArray } from '../protocol/value-types.ts';

type MarkerSource = (path: string, text: string) => Record<string, unknown>[];
interface DiagnosticPoint { line: number; character: number }
interface NextEditDiagnostic {
  range: { start: DiagnosticPoint; end: DiagnosticPoint };
  message: string;
  severity: 'error' | 'warning';
  code?: number | string;
  source?: string;
}

export function nextEditDiagnostics(markers: Record<string, unknown>[], text: string, cursorLine: number) {
  if (!markers.length) return [];
  const lines = text.split(/\r\n|\r|\n/);
  function point(row: unknown, column: unknown) {
    if (typeof row !== 'number' || !Number.isInteger(row)) return null;
    const line = lines[row - 1];
    if (line === undefined || typeof column !== 'number' || !Number.isInteger(column) ||
        column < 1 || column > line.length + 1) return null;
    return { line: row - 1, character: column - 1 };
  }
  const diagnostics: NextEditDiagnostic[] = [];
  for (const marker of markers) {
    if (marker.severity !== 8 && marker.severity !== 4) continue;
    if (typeof marker.message !== 'string' || !marker.message.trim()) continue;
    const start = point(marker.startLineNumber, marker.startColumn);
    const end = point(marker.endLineNumber, marker.endColumn);
    if (!start || !end || start.line > end.line || (start.line === end.line && start.character > end.character)) continue;
    const raw = marker.code;
    const code = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
    diagnostics.push({
      range: { start, end }, severity: marker.severity === 8 ? 'error' : 'warning',
      message: marker.message.slice(0, 1024),
      ...(typeof marker.source === 'string' ? { source: marker.source.slice(0, 128) } : {}),
      ...(typeof code === 'string' ? { code: code.slice(0, 128) } :
        typeof code === 'number' && Number.isSafeInteger(code) ? { code } : {}),
    });
  }
  return diagnostics.sort((a, b) => Math.abs(a.range.start.line - cursorLine) -
    Math.abs(b.range.start.line - cursorLine)).slice(0, 16);
}

class CopilotSession {
  readonly workspace: string;
  readonly peer: CopilotIpc;
  readonly initialized: Promise<void>;
  request: { id: string; abort: AbortController } | undefined;
  document: { uri: string; language: string; version: number; text: string } | undefined;
  authLost = false;
  flow: { deadline: number; confirming: boolean } | undefined;
  idle: ReturnType<typeof setTimeout> | undefined;

  constructor(workspace: string, entrypoint: string, node: string, ripgrep?: string) {
    this.workspace = workspace;
    this.peer = new CopilotIpc(entrypoint, node, (method, params) => {
      if (method === 'didChangeStatus' && params && typeof params === 'object' &&
        'kind' in params && params.kind === 'Error') {
        this.authLost = true;
        this.request?.abort.abort();
      }
    }, ripgrep);
    this.initialized = initializeCopilot(this.peer, '0.2.357', pathToFileURL(workspace).href);
  }

  close(): void {
    clearTimeout(this.idle);
    this.request?.abort.abort();
    this.peer.close();
  }
}

const sessions = new Map<string, CopilotSession>();
const starting = new Map<string, Promise<CopilotSession>>();

export function dropCopilotSession(key: string): void {
  starting.delete(key);
  sessions.get(key)?.close();
  sessions.delete(key);
}

class MissingRuntime extends Error {}

async function copilotRuntime(): Promise<{ node: string; entrypoint: string; ripgrep?: string }> {
  const override = process.env.TE2_COPILOT_SERVER;
  if (override) return { node: await resolveNode(), entrypoint: override };
  const root = process.env.TE2_COPILOT_RUNTIME;
  if (!root || !path.isAbsolute(root)) throw new Error('Copilot runtime not configured');
  const dist = path.join(root, 'node_modules/@github/copilot-language-server/dist');
  const entrypoint = path.join(dist, 'language-server.js');
  let manifest: unknown;
  try {
    manifest = JSON.parse(await readFile(path.join(root, 'runtime-manifest.json'), 'utf8'));
  } catch { throw new MissingRuntime(); }
  if (!manifest || typeof manifest !== 'object' || !('version' in manifest) ||
      manifest.version !== path.basename(root) || !('node' in manifest) || typeof manifest.node !== 'string' ||
      !('android' in manifest) || typeof manifest.android !== 'boolean' || !existsSync(entrypoint)) throw new MissingRuntime();
  const node = process.env.TE2_COPILOT_NODE || manifest.node;
  if (!path.isAbsolute(node) || !existsSync(node)) throw new MissingRuntime();
  if (!manifest.android) return { node, entrypoint };
  if (!('rg' in manifest) || typeof manifest.rg !== 'string' || !path.isAbsolute(manifest.rg) ||
      !existsSync(manifest.rg) || !existsSync(path.join(dist, 'compiled/android/arm64/watcher.node'))) throw new MissingRuntime();
  return { node, entrypoint, ripgrep: manifest.rg };
}

async function acquireSession(key: string, workspace: string): Promise<CopilotSession> {
  const live = sessions.get(key);
  if (live?.peer.connected && live.workspace === workspace) return live;
  const pending = starting.get(key);
  if (pending) return pending;
  dropCopilotSession(key);
  for (const [id, existing] of sessions) {
    if (!existing.peer.connected) dropCopilotSession(id);
  }
  if (sessions.size + starting.size >= 8) throw new Error('Copilot session limit');
  const opening = copilotRuntime().then(({ node, entrypoint, ripgrep }) => {
    if (starting.get(key) !== opening) throw new Error('Cancelled');
    if (!path.isAbsolute(entrypoint) || !path.isAbsolute(node) || !existsSync(entrypoint)) {
      throw new Error('Copilot unavailable');
    }
    const session = new CopilotSession(workspace, entrypoint, node, ripgrep);
    sessions.set(key, session);
    armIdle(key, session);
    return session;
  });
  starting.set(key, opening);
  try { return await opening; }
  finally { if (starting.get(key) === opening) starting.delete(key); }
}

function resolveNode(): Promise<string> {
  if (process.env.TE2_COPILOT_NODE) return Promise.resolve(process.env.TE2_COPILOT_NODE);
  if (!process.versions.bun) return Promise.resolve(process.execPath);
  return new Promise((resolve, reject) => {
    execFile('node', ['-p', 'process.execPath'], { timeout: 2000, maxBuffer: 4096 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout.trim());
    });
  });
}

function armIdle(key: string, session: CopilotSession): void {
  clearTimeout(session.idle);
  session.idle = setTimeout(() => {
    if (sessions.get(key) !== session) return;
    sessions.delete(key);
    session.close();
  }, 30 * 60 * 1000);
  session.idle.unref();
}

export async function handleCopilotSuggestion(
  key: string, workspace: string | null, method: string, params: Record<string, unknown>,
  markers?: MarkerSource,
): Promise<Record<string, unknown>> {
  let session = sessions.get(key);
  if (method === 'copilot.disable' || (session && session.workspace !== workspace)) {
    dropCopilotSession(key);
    session = undefined;
  }
  if (method === 'copilot.disable') return { status: 'disabled' };
  if (method === 'copilot.cancel') {
    if (session?.request && session.request.id === params.requestId) session.request.abort.abort();
    return {};
  }
  if (!workspace || !path.isAbsolute(workspace)) return { status: 'unavailable' };
  try {
    if (method === 'copilot.status' || method === 'copilot.signIn' || method === 'copilot.signOut' ||
        method === 'copilot.signInConfirm') {
      if (method !== 'copilot.signInConfirm') session = await acquireSession(key, workspace);
      if (!session || session.workspace !== workspace) return { status: 'unavailable' };
      await session.initialized;
      if (sessions.get(key) !== session) return { status: 'unavailable' };
      if (method === 'copilot.signOut') {
        session.request?.abort.abort();
        await session.peer.request('signOut', {});
      } else if (method === 'copilot.signIn') {
        if (session.flow) return { status: 'busy' };
        const flow = await session.peer.request('signIn', {}, undefined, 15000);
        if (!flow || typeof flow !== 'object' || !('status' in flow)) throw new Error('Invalid sign-in response');
        if (flow.status === 'PromptUserDeviceFlow') {
          if (!('userCode' in flow) || typeof flow.userCode !== 'string' ||
              !/^[A-Z0-9-]{6,20}$/i.test(flow.userCode) ||
              !('verificationUri' in flow) || flow.verificationUri !== 'https://github.com/login/device' ||
              !('expiresIn' in flow) || typeof flow.expiresIn !== 'number' ||
              !Number.isSafeInteger(flow.expiresIn) || flow.expiresIn < 1 || flow.expiresIn > 1800) {
            throw new Error('Invalid device challenge');
          }
          session.flow = { deadline: Date.now() + flow.expiresIn * 1000, confirming: false };
          return { status: 'pending', userCode: flow.userCode, verificationUri: flow.verificationUri, expiresIn: flow.expiresIn };
        }
        if (flow.status !== 'AlreadySignedIn') throw new Error('Sign-in failed');
      } else if (method === 'copilot.signInConfirm') {
        if (!session.flow || session.flow.confirming) return { status: 'unavailable' };
        const remaining = session.flow.deadline - Date.now();
        if (remaining <= 0) { dropCopilotSession(key); return { status: 'expired' }; }
        session.flow.confirming = true;
        await session.peer.request('signInConfirm', {}, undefined, remaining + 15000);
        session.flow = undefined;
      } else if (session.flow) return { status: 'pending' };
      const status = await checkCopilotStatus(session.peer);
      if (sessions.get(key) !== session) return { status: 'unavailable' };
      if (status !== 'authorized' || method === 'copilot.signOut') {
        session.close();
        if (sessions.get(key) === session) sessions.delete(key);
      } else { session.authLost = false; armIdle(key, session); }
      return { status };
    }
    if (method !== 'copilot.complete' || !session?.peer.connected || session.flow) return { status: 'unavailable' };
    armIdle(key, session);
    const { requestId, path: file, language, text, line, character } = params;
    if (typeof requestId !== 'string' || typeof file !== 'string' || !path.isAbsolute(file) ||
      typeof language !== 'string' || typeof text !== 'string' || text.length > 512_000 ||
      typeof line !== 'number' || !Number.isSafeInteger(line) || line < 0 ||
      typeof character !== 'number' || !Number.isSafeInteger(character) || character < 0) return { status: 'invalid-document' };
    const relative = path.relative(workspace, file);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return { status: 'outside-workspace' };
    session.request?.abort.abort();
    const abort = new AbortController();
    session.request = { id: requestId, abort };
    try {
      await session.initialized;
      if (abort.signal.aborted && !session.authLost) return { items: [] };
      const status = await checkCopilotStatus(session.peer).catch(() => 'unavailable');
      if (status !== 'authorized') {
        session.close();
        if (sessions.get(key) === session) sessions.delete(key);
        return { status };
      }
      if (abort.signal.aborted) return { items: [] };
      const uri = pathToFileURL(file).href;
      const previous = session.document;
      const unchanged = previous?.uri === uri && previous.language === language && previous.text === text;
      const version = unchanged ? previous.version : (previous?.version ?? 0) + 1;
      if (previous?.uri !== uri || previous.language !== language) {
        if (previous) session.peer.notify('textDocument/didClose', { textDocument: { uri: previous.uri } });
        session.peer.notify('textDocument/didOpen', { textDocument: { uri, languageId: language, version, text } });
        session.peer.notify('textDocument/didFocus', { textDocument: { uri } });
      } else if (!unchanged) {
        session.peer.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] });
      }
      session.document = { uri, language, version, text };
      const position = { textDocument: { uri, version }, position: { line, character } };
      const result = params.completions === false ? null : await session.peer.request('textDocument/inlineCompletion', {
        ...position,
        context: { triggerKind: params.explicit === true ? 1 : 2 },
        formattingOptions: { tabSize: 4, insertSpaces: true },
      }, abort.signal, 4000);
      if (params.edits !== true || abort.signal.aborted ||
          (result && typeof result === 'object' && 'items' in result && isUnknownArray(result.items) && result.items.length)) {
        return { result };
      }
      const diagnostics = markers ? nextEditDiagnostics(markers(file, text), text, line) : [];
      const next = await session.peer.request('textDocument/copilotInlineEdit', { ...position, diagnostics }, abort.signal, 4000);
      if (next && typeof next === 'object' && 'edits' in next && isUnknownArray(next.edits)) {
        for (const edit of next.edits) {
          if (!edit || typeof edit !== 'object' || !('textDocument' in edit) ||
              !('text' in edit) || typeof edit.text !== 'string' || !('range' in edit)) continue;
          const target = edit.textDocument;
          if (target && typeof target === 'object' && 'uri' in target && target.uri === uri &&
              'version' in target && target.version === version) {
            return { result: { edit: { text: edit.text, range: edit.range } } };
          }
        }
      }
      return { result };
    } catch (error) {
      if (!session.peer.connected || session.authLost) return { status: 'unavailable' };
      if (abort.signal.aborted) return { items: [] };
      const message = error instanceof Error ? error.message : '';
      const code = /^Copilot LSP request failed \((-?\d+)\)$/.exec(message)?.[1];
      return { status: message === 'Copilot request timed out' ? 'timeout' : 'request-failed',
        ...(code ? { code: Number(code) } : {}) };
    } finally {
      if (session.request?.abort === abort) session.request = undefined;
    }
  } catch (error) {
    session?.close();
    if (sessions.get(key) === session) sessions.delete(key);
    return { status: error instanceof MissingRuntime ? 'missing' : 'unavailable' };
  }
}
