import { fork, type ChildProcess } from 'node:child_process';
import { isUnknownArray } from '../protocol/value-types.ts';

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return !!value && typeof value === 'object' && !isUnknownArray(value);
}

function record(value: unknown): RecordValue | undefined {
  return isRecord(value) ? value : undefined;
}

interface PendingRequest {
  settle(error: Error | null, result?: unknown): void;
}

/** Owns one LSP peer. No project data or credentials are logged here. */
export class CopilotIpc {
  private readonly pending = new Map<number, PendingRequest>();
  private readonly child: ChildProcess;
  private readonly onNotification: (method: string, params: unknown) => void;
  private nextId = 0;
  private closed = false;

  constructor(entrypoint: string, nodeExecutable: string, onNotification: (method: string, params: unknown) => void,
    ripgrep?: string) {
    this.onNotification = onNotification;
    this.child = fork(entrypoint, ['--node-ipc'], {
      execPath: nodeExecutable,
      ...(ripgrep ? { env: { ...process.env, GITHUB_COPILOT_RIPGREP_PATH_OVERRIDE: ripgrep } } : {}),
      execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    this.child.on('message', (message: unknown) => this.receive(message));
    this.child.on('error', () => this.close());
    this.child.on('disconnect', () => this.close());
    this.child.on('exit', () => this.close());
  }

  get connected(): boolean { return !this.closed && this.child.connected; }

  private receive(message: unknown): void {
    const value = record(message);
    if (!value || value.jsonrpc !== '2.0') return;
    if (typeof value.method === 'string') {
      if (typeof value.id === 'number' || typeof value.id === 'string') {
        // Do not honor server requests to open URLs, modify files or execute commands.
        const items = record(value.params)?.items;
        if (value.method === 'workspace/configuration' && isUnknownArray(items)) {
          this.send({ id: value.id, result: items.map(() => null) });
        } else if (value.method === 'window/showMessageRequest') {
          this.send({ id: value.id, result: null });
        } else {
          this.send({ id: value.id, error: { code: -32601, message: 'Method not supported' } });
        }
      } else {
        this.onNotification(value.method, value.params);
      }
      return;
    }
    if (typeof value.id !== 'number') return;
    const error = record(value.error);
    this.pending.get(value.id)?.settle(
      error ? new Error(`Copilot LSP request failed (${typeof error.code === 'number' && Number.isSafeInteger(error.code) ? error.code : 'unknown'})`) : null,
      value.result,
    );
  }

  private send(message: RecordValue): void {
    if (!this.connected) return;
    this.child.send({ jsonrpc: '2.0', ...message }, error => {
      if (error) this.close();
    });
  }

  notify(method: string, params?: RecordValue): void { this.send({ method, params }); }

  request(method: string, params?: RecordValue, signal?: AbortSignal, timeoutMs = 5000): Promise<unknown> {
    if (!this.connected) return Promise.reject(new Error('Copilot process disconnected'));
    if (signal?.aborted) return Promise.reject(new Error('Copilot request cancelled'));
    if (this.pending.size >= 32) return Promise.reject(new Error('Copilot request queue is full'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const cancel = (message: string) => {
        this.notify('$/cancelRequest', { id });
        settle(new Error(message));
      };
      const aborted = () => cancel('Copilot request cancelled');
      const settle = (error: Error | null, result?: unknown) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', aborted);
        if (error) reject(error);
        else resolve(result);
      };
      const timer = setTimeout(() => cancel('Copilot request timed out'), timeoutMs);
      this.pending.set(id, { settle });
      signal?.addEventListener('abort', aborted, { once: true });
      this.send({ id, method, params });
    });
  }

  async shutdown(): Promise<void> {
    try {
      await this.request('shutdown', undefined, undefined, 1000);
      this.notify('exit');
    } catch {
      // A broken or unresponsive process must not hold up WBA shutdown.
    } finally {
      this.close();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) pending.settle(new Error('Copilot process disconnected'));
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill();
  }
}

/** Auth detection performs no sign-in or document sync. */
export async function initializeCopilot(peer: CopilotIpc, editorVersion: string, workspaceUri: string | null = null): Promise<void> {
  await peer.request('initialize', {
    processId: process.pid,
    rootUri: workspaceUri,
    workspaceFolders: workspaceUri ? [{ uri: workspaceUri, name: 'workspace' }] : [],
    capabilities: {},
    initializationOptions: {
      editorInfo: { name: 'Code TE2', version: editorVersion },
      editorPluginInfo: { name: 'Code TE2 Workbench Adapter', version: editorVersion },
    },
  });
  peer.notify('initialized', {});
}

export async function checkCopilotStatus(peer: CopilotIpc): Promise<'authorized' | 'signed-out' | 'unavailable'> {
  const result = record(await peer.request('checkStatus', {}));
  if (result?.status === 'OK') return 'authorized';
  return result?.status === 'NotSignedIn' ? 'signed-out' : 'unavailable';
}
