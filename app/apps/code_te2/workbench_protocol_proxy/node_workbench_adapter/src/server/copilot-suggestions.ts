import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CopilotIpc, checkCopilotStatus, initializeCopilot } from './copilot-ipc.ts';

class CopilotSession {
  readonly workspace: string;
  readonly peer: CopilotIpc;
  readonly initialized: Promise<void>;
  request: { id: string; abort: AbortController } | undefined;
  document: { uri: string; language: string; version: number } | undefined;
  authLost = false;
  idle: ReturnType<typeof setTimeout> | undefined;

  constructor(workspace: string, entrypoint: string, node: string) {
    this.workspace = workspace;
    this.peer = new CopilotIpc(entrypoint, node, (method, params) => {
      if (method === 'didChangeStatus' && params && typeof params === 'object' &&
        'kind' in params && params.kind === 'Error') {
        this.authLost = true;
        this.request?.abort.abort();
      }
    });
    this.initialized = initializeCopilot(this.peer, '0.2.357', pathToFileURL(workspace).href);
  }

  close(): void {
    clearTimeout(this.idle);
    this.request?.abort.abort();
    this.peer.close();
  }
}

const sessions = new Map<string, CopilotSession>();

export function dropCopilotSession(key: string): void {
  sessions.get(key)?.close();
  sessions.delete(key);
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
): Promise<Record<string, unknown>> {
  let session = sessions.get(key);
  if (method === 'copilot.disable' || (session && session.workspace !== workspace)) {
    session?.close();
    sessions.delete(key);
    session = undefined;
  }
  if (method === 'copilot.disable') return { status: 'disabled' };
  if (method === 'copilot.cancel') {
    if (session?.request && session.request.id === params.requestId) session.request.abort.abort();
    return {};
  }
  if (!workspace || !path.isAbsolute(workspace)) return { status: 'unavailable' };
  try {
    if (method === 'copilot.status') {
      if (!session?.peer.connected) {
        session?.close();
        sessions.delete(key);
        for (const [id, existing] of sessions) {
          if (!existing.peer.connected) sessions.delete(id);
        }
        if (sessions.size >= 8) return { status: 'unavailable' };
        const node = await resolveNode();
        const entrypoint = process.env.TE2_COPILOT_SERVER ||
          path.resolve(path.dirname(node), '../lib/node_modules/@github/copilot-language-server/dist/language-server.js');
        if (!path.isAbsolute(entrypoint) || !path.isAbsolute(node) || !existsSync(entrypoint)) {
          return { status: 'unavailable' };
        }
        session = new CopilotSession(workspace, entrypoint, node);
        sessions.set(key, session);
      }
      await session.initialized;
      const status = await checkCopilotStatus(session.peer);
      if (status !== 'authorized') {
        session.close();
        if (sessions.get(key) === session) sessions.delete(key);
      } else { session.authLost = false; armIdle(key, session); }
      return { status };
    }
    if (method !== 'copilot.complete' || !session?.peer.connected) return { status: 'unavailable' };
    armIdle(key, session);
    const { requestId, path: file, language, text, line, character } = params;
    if (typeof requestId !== 'string' || typeof file !== 'string' || !path.isAbsolute(file) ||
      typeof language !== 'string' || typeof text !== 'string' || text.length > 512_000 ||
      typeof line !== 'number' || !Number.isSafeInteger(line) || line < 0 ||
      typeof character !== 'number' || !Number.isSafeInteger(character) || character < 0) return { items: [] };
    const relative = path.relative(workspace, file);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return { items: [] };
    session.request?.abort.abort();
    const abort = new AbortController();
    session.request = { id: requestId, abort };
    try {
      await session.initialized;
      if (abort.signal.aborted && !session.authLost) return { items: [] };
      const status = session.authLost ? 'unavailable' :
        await checkCopilotStatus(session.peer).catch(() => 'unavailable');
      if (status !== 'authorized') {
        session.close();
        if (sessions.get(key) === session) sessions.delete(key);
        return { status: 'unavailable' };
      }
      if (abort.signal.aborted) return { items: [] };
      const uri = pathToFileURL(file).href;
      const previous = session.document;
      const version = (previous?.version ?? 0) + 1;
      if (previous?.uri !== uri || previous.language !== language) {
        if (previous) session.peer.notify('textDocument/didClose', { textDocument: { uri: previous.uri } });
        session.peer.notify('textDocument/didOpen', { textDocument: { uri, languageId: language, version, text } });
        session.peer.notify('textDocument/didFocus', { textDocument: { uri } });
      } else {
        session.peer.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] });
      }
      session.document = { uri, language, version };
      const result = await session.peer.request('textDocument/inlineCompletion', {
        textDocument: { uri, version }, position: { line, character },
        context: { triggerKind: params.explicit === true ? 1 : 2 },
        formattingOptions: { tabSize: 4, insertSpaces: true },
      }, abort.signal, 4000);
      return { result };
    } catch {
      return session.peer.connected && !session.authLost ? { items: [] } : { status: 'unavailable' };
    } finally {
      if (session.request?.abort === abort) session.request = undefined;
    }
  } catch {
    session?.close();
    if (sessions.get(key) === session) sessions.delete(key);
    return { status: 'unavailable' };
  }
}
