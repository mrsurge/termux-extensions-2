import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';

import { build } from 'esbuild';

const appRoot = path.resolve(import.meta.dirname, '..');
let moduleSequence = 0;

// Native-page fixtures exercise the current bounded metadata/chunk protocol.
function textmateChunkRpc(catalog, body, onLoad = () => {}) {
  return async (method, params) => {
    const current = catalog();
    if (method === 'editor.textmate.catalog.get') return current;
    const hash = raw => createHash('sha256').update(raw).digest('hex');
    if (method === 'editor.textmate.closure.get') {
      assert.equal(params.metadataOnly, true);
      const root = current.grammars.find(grammar => grammar.scopeName === params.scope);
      assert.ok(root);
      return { revision: current.revision, rootScope: params.scope, ids: [root.id], bodies: {},
        fingerprints: { [root.id]: hash(body(root.id)) }, complete: false };
    }
    assert.equal(method, 'editor.textmate.chunk.get');
    assert.equal(params.revision, current.revision);
    assert.equal(params.offset, 0);
    onLoad(params.id);
    const raw = body(params.id);
    return { id: params.id, revision: current.revision, sha256: hash(raw), offset: 0,
      raw, nextOffset: Array.from(raw).length, done: true };
  };
}

test('editor readiness gates WBA startup without waiting to mount an editor', async () => {
  const { createEditorRpcHostActionRuntime } = await importTypeScript(
    'monaco_editor/editor_rpc_host_action_runtime.ts',
  );
  const handlers = new Map();
  const win = {};
  const calls = [];
  const runtime = createEditorRpcHostActionRuntime({
    getWindow: () => win,
    getEditor: () => null,
    getDiffEditor: () => null,
    onAdapterReady: () => calls.push('connect'),
    replayOpenFileAfterBaton: () => calls.push('replay'),
    notifyEditorRpc: () => true,
    onEditorRpcNotification: (method, handler) => {
      handlers.set(method, handler);
      return () => handlers.delete(method);
    },
  });
  runtime.connect();
  runtime.connect();
  const notify = handlers.get('editor.adapter.state');
  for (const status of ['idle', 'starting', 'connected']) notify({ status });
  assert.deepEqual(calls, []);
  notify({ status: 'ready', project: '/project' });
  assert.deepEqual(calls, ['connect', 'replay']);
  assert.equal(win.__te2AdapterReady, true);
  // Warm/reconnected editor lanes use the identical authoritative snapshot.
  notify({ status: 'ready', project: '/project' });
  assert.deepEqual(calls, ['connect', 'replay', 'connect', 'replay']);
});

test('WBA socket is explicitly gated while the editor socket stays immediate', () => {
  const source = fs.readFileSync(path.join(appRoot, 'monaco_editor/m_editor_app.ts'), 'utf8');
  assert.match(source, /window\.io\(SOCKET_IO_NAMESPACES\.wba, \{[\s\S]*?autoConnect: false/);
  const editorOptions = source.slice(source.indexOf('window.io(SOCKET_IO_NAMESPACES.editorRpc,'), source.indexOf('if (!_languageWorkersEnabled())', source.indexOf('window.io(SOCKET_IO_NAMESPACES.editorRpc,')));
  assert.doesNotMatch(editorOptions, /autoConnect: false/);
  assert.match(source, /if \(rendererContext\.readiness\.__te2AdapterReady\) \{\s*wbaRpcSocket\?\.connect\(\)/);
});

test('TextMate grammar projection has no WBA transport fallback', () => {
  const transportSource = fs.readFileSync(
    path.join(appRoot, 'monaco_editor/editor_wba_rpc_transport.ts'),
    'utf8',
  );
  const serverSource = fs.readFileSync(
    path.join(
      appRoot,
      'workbench_protocol_proxy/node_workbench_adapter/src/server/server.ts',
    ),
    'utf8',
  );
  for (const source of [transportSource, serverSource]) {
    assert.doesNotMatch(source, /vscode\.textmate\.grammars/);
    assert.doesNotMatch(source, /grammars_(?:list|load)/);
  }
});

async function importTypeScript(relativePath) {
  const result = await build({
    entryPoints: [path.join(appRoot, relativePath)],
    bundle: true,
    format: 'esm',
    mainFields: ['module', 'main'],
    platform: 'node',
    target: 'es2022',
    write: false,
  });
  const source = result.outputFiles[0].text;
  const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${moduleSequence++}`;
  return import(url);
}

class FakeSocket {
  connected = false;
  connectCalls = 0;
  rawEmits = [];
  volatileEmits = [];
  sendBuffer = [];
  handlers = new Map();
  ackResponse = null;

  volatile = {
    emit: (event, payload, ack) => {
      this.volatileEmits.push({ event, payload });
      if (ack && this.ackResponse) ack(this.ackResponse);
    },
  };

  emit(event, payload, ack) {
    this.rawEmits.push({ event, payload });
    if (ack && this.ackResponse) ack(this.ackResponse);
  }

  on(event, handler) {
    const handlers = this.handlers.get(event) ?? [];
    handlers.push(handler);
    this.handlers.set(event, handlers);
  }

  connect() {
    this.connectCalls += 1;
  }

  disconnect() {
    this.trigger('disconnect', 'client disconnect');
  }

  trigger(event, payload) {
    if (event === 'connect') this.connected = true;
    if (event === 'disconnect') this.connected = false;
    for (const handler of this.handlers.get(event) ?? []) handler(payload);
  }
}

async function settlePromises() {
  await Promise.resolve();
  await Promise.resolve();
}

test('UI RPC disposal fences a pending library load and cannot reconnect or publish late', async () => {
  const { createSocketIoJsonRpcClient } = await importTypeScript('src/rpc/transport.ts');
  const loading = deferred(); let factories = 0, callbacks = 0;
  const client = createSocketIoJsonRpcClient({ namespace:'/ui_ipc', path:'/socket.io',
    ensureSocketIoLoaded:()=>loading.promise, onConnectError:()=>callbacks++ });
  const connecting = client.connect();
  const rejected = assert.rejects(connecting,/disposed/);
  const pending = client.request('ui.pending',{}); const pendingRejected = assert.rejects(pending,/disposed/);
  client.dispose();client.dispose();
  loading.resolve(()=>{factories++;return new FakeSocket();});
  await rejected;await pendingRejected;await settlePromises();
  client.reconnect();client.notify('ui.late',{});
  await assert.rejects(client.request('ui.late',{}),/disposed/);
  assert.equal(factories,0);assert.equal(callbacks,0);assert.equal(client.isConnected(),false);
});

test('UI RPC disposal silences captured socket callbacks and rejects active requests', async () => {
  const { createSocketIoJsonRpcClient } = await importTypeScript('src/rpc/transport.ts');
  const socket = new FakeSocket();let notices=0,disconnects=0,connects=0;
  const client = createSocketIoJsonRpcClient({namespace:'/ui_ipc',path:'/socket.io',ensureSocketIoLoaded:async()=>()=>socket,
    onNotification:()=>notices++,onDisconnect:()=>disconnects++,onConnect:()=>connects++});
  await client.connect();socket.trigger('connect');
  const pending=client.request('ui.wait',{}),rejected=assert.rejects(pending,/disposed/);
  client.dispose();await rejected;
  socket.trigger('connect');socket.trigger('rpc.notify',{jsonrpc:'2.0',method:'ui.notice',params:{}});
  socket.trigger('disconnect');client.reconnect();
  assert.equal(notices,0);assert.equal(disconnects,0);assert.equal(connects,1);assert.equal(socket.connectCalls,0);
});

test('boot snapshot uses a sixty-second budget on the unchanged MessagePack RPC', async (t) => {
  const { createUiIpcConnections } = await importTypeScript('main_page/frontend/connections/ui-ipc.ts');
  const { messagePackRpcWireCodec: codec } = await importTypeScript('src/rpc/codec.ts');
  const socket = new FakeSocket();
  let ack, envelope;
  socket.emit = (_event, payload, callback) => { envelope = codec.decode(payload); ack = callback; };
  const connection = createUiIpcConnections({
    ensureSocketIoLoaded: async () => () => socket,
    getSocketQuery: () => ({ client_instance_id: 'client_abcdefghijkl' }),
    getClientId: () => 'client_abcdefghijkl', getConsoleWorkerId: () => 'test',
    initConsoleBridge: () => ({}),
  });
  await connection.connectUIIPC();
  socket.trigger('connect');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let settled = false;
  const pending = connection.requestBackendBootSnapshot().finally(() => { settled = true; });
  await settlePromises();
  assert.equal(envelope.method, 'ui.host.bootSnapshot.get');
  assert.deepEqual(envelope.params, {});
  t.mock.timers.tick(8001);
  await settlePromises();
  assert.equal(settled, false);
  ack(codec.encode({ jsonrpc: '2.0', id: envelope.id, result: { ok: true, snapshot: { code_server: { compatible: true } } } }));
  assert.equal((await pending).ok, true);
  const expires = connection.requestBackendBootSnapshot();
  const rejected = assert.rejects(expires, /RPC request timeout/);
  await settlePromises();
  t.mock.timers.tick(60000);
  await rejected;
  const smallRead = connection.requestBackendBootSnapshot({ scope: 'hostState' });
  const smallRejected = assert.rejects(smallRead, /RPC request timeout/);
  await settlePromises();
  t.mock.timers.tick(8000);
  await smallRejected;
});

test('host-lane sidebar close survives MessagePack and notification parsing', async () => {
  const { createUiIpcConnections } = await importTypeScript('main_page/frontend/connections/ui-ipc.ts');
  const { messagePackRpcWireCodec } = await importTypeScript('src/rpc/codec.ts');
  const previousWindow = globalThis.window;
  const previousCustomEvent = globalThis.CustomEvent;
  const events = [];
  globalThis.window = { dispatchEvent: event => { events.push(event); return true; } };
  globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options.detail; } };
  try {
    const socket = new FakeSocket();
    const connections = createUiIpcConnections({
      ensureSocketIoLoaded: async () => () => socket,
      getSocketQuery: () => ({ client_instance_id: 'client_abcdefghijkl' }),
      initConsoleBridge: () => ({}), getClientId: () => 'client_abcdefghijkl',
      getConsoleWorkerId: () => 'main_page:test',
    });
    const connecting = connections.connectUIIPC();
    await settlePromises();
    socket.trigger('connect');
    await connecting;
    const params = { mobileOnly: true, message: 'Opening in code editor' };
    socket.trigger('rpc.notify', messagePackRpcWireCodec.encode({
      jsonrpc: '2.0', method: 'ui.sidebar.drawer.close', params,
    }));
    assert.deepEqual(events.map(event => ({ type: event.type, detail: event.detail })), [{
      type: 'code-te2:sidebar-event', detail: { type: 'sidebar.drawer.close', payload: params },
    }]);
  } finally {
    globalThis.window = previousWindow;
    globalThis.CustomEvent = previousCustomEvent;
  }
});

test('editor theme connection wait is event-driven, bounded, and retryable', async () => {
  const { createEditorRpcTransport } = await importTypeScript('monaco_editor/editor_rpc_transport.ts');
  const socket = new FakeSocket();
  const timers = new Map();
  let nextTimer = 0;
  const transport = createEditorRpcTransport({
    getSocket: () => socket,
    setTimeoutFn: callback => { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearTimeoutFn: id => timers.delete(id),
  });
  transport.attachSocket(socket);
  const first = transport.waitUntilConnected();
  assert.equal(timers.size, 1);
  assert.equal(socket.rawEmits.length, 0);
  socket.trigger('connect');
  await first;
  await transport.waitUntilConnected();
  assert.equal(timers.size, 0);
  socket.trigger('disconnect');
  const error = transport.waitUntilConnected();
  socket.trigger('connect_error');
  await assert.rejects(error, /connect error/);
  assert.equal(timers.size, 0);
  const timeout = transport.waitUntilConnected();
  [...timers.values()][0]();
  await assert.rejects(timeout, /connection timed out/);
  timers.clear();
  const retry = transport.waitUntilConnected();
  socket.trigger('connect');
  await retry;
  assert.equal(timers.size, 0);
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test('all app-worker namespaces use one canonical path while WBA stays direct', async () => {
  const topology = await importTypeScript('src/rpc/socketio-topology.ts');
  const appPath = '/api/app/code_te2/socket.io';

  assert.equal(topology.SOCKET_IO_PATHS.editor, appPath);
  assert.equal(topology.SOCKET_IO_PATHS.explorer, appPath);
  assert.equal(topology.SOCKET_IO_PATHS.terminal, appPath);
  assert.equal(topology.SOCKET_IO_PATHS.uiIpc, appPath);
  assert.equal(
    topology.SOCKET_IO_PATHS.wba,
    '/api/app/code_te2/services/wba/socket.io',
  );
  assert.equal(topology.SOCKET_IO_PATHS.te2Console, '/te2_console_ws/socket.io');
});

test('app-worker RPC starts on polling without delaying requests for WebSocket upgrade', async () => {
  const topology = await importTypeScript('src/rpc/socketio-topology.ts');
  const { createSocketIoJsonRpcClient } = await importTypeScript('src/rpc/transport.ts');
  assert.deepEqual([...topology.APP_WORKER_SOCKET_IO_TRANSPORTS], ['polling', 'websocket']);
  const socket = new FakeSocket();
  socket.ackResponse = { jsonrpc: '2.0', id: 'request-1', result: { ready: true } };
  let clientOptions;
  const client = createSocketIoJsonRpcClient({
    namespace: topology.SOCKET_IO_NAMESPACES.explorerRpc,
    path: topology.SOCKET_IO_PATHS.explorer,
    ensureSocketIoLoaded: async () => (_namespace, options) => {
      clientOptions = options;
      return socket;
    },
  });
  const request = client.request('explorer.ready', {});
  await settlePromises();
  assert.deepEqual(clientOptions.transports, ['polling', 'websocket']);
  assert.equal(socket.rawEmits.length, 0);
  socket.trigger('connect'); // Engine.IO may still be polling at this point.
  assert.deepEqual(await request, { ready: true });
});

test('socket identity publishes the validated editor role on every app lane', async () => {
  const topology = await importTypeScript('src/rpc/socketio-topology.ts');
  topology.configureCodeTe2SocketIdentity({
    clientInstanceId: 'client_aaaaaaaaaaaa',
    windowId: 'window_aaaaaaaaaaaaaaaaaaaa',
    clientRole: 'secondary',
    mainPageClientInstanceId: 'client_bbbbbbbbbbbb',
  });

  assert.deepEqual(topology.fileEditorSocketQuery(), {
    app_id: 'code_te2',
    client_instance_id: 'client_aaaaaaaaaaaa',
    client_role: 'secondary',
    main_page_client_instance_id: 'client_bbbbbbbbbbbb',
    window_id: 'window_aaaaaaaaaaaaaaaaaaaa',
  });
});

test('shared RPC transport delivers connected calls reliably without replaying reconnect-era work', async () => {
  const { createSocketIoJsonRpcClient } = await importTypeScript('src/rpc/transport.ts');
  const socket = new FakeSocket();
  socket.ackResponse = { jsonrpc: '2.0', id: 'ignored-by-client', result: { ok: true } };
  const client = createSocketIoJsonRpcClient({
    namespace: '/rpc/test',
    path: '/api/app/code_te2/socket.io',
    ensureSocketIoLoaded: async () => () => socket,
  });

  const initialRequest = client.request('initial.get', {});
  await settlePromises();
  assert.equal(socket.volatileEmits.length, 0);
  socket.trigger('connect');
  assert.deepEqual(await initialRequest, { ok: true });
  assert.equal(socket.rawEmits.length, 1);
  assert.equal(socket.volatileEmits.length, 0);

  socket.ackResponse = null;
  const inFlight = client.request('active.get', {}, 5000);
  assert.equal(socket.rawEmits.length, 2);
  socket.sendBuffer.push({ stale: true });
  socket.trigger('disconnect', 'transport close');
  await assert.rejects(inFlight, /RPC socket disconnected/);
  assert.equal(socket.sendBuffer.length, 0);

  client.notify('state.changed', {});
  await assert.rejects(client.request('reconnect.get', {}), /RPC socket disconnected/);
  assert.equal(socket.rawEmits.length, 2);
  assert.equal(socket.volatileEmits.length, 0);
  assert.equal(socket.connectCalls, 2);

  socket.trigger('connect');
  assert.equal(socket.rawEmits.length, 2);
  assert.equal(socket.volatileEmits.length, 0);
  client.notify('state.changed', {});
  assert.equal(socket.volatileEmits.length, 1);
});

test('Sidebar registration and presentation RPCs are reliable across reconnects', async () => {
  const { createUiIpcConnections } = await importTypeScript(
    'main_page/frontend/connections/ui-ipc.ts',
  );
  const previousWindow = globalThis.window;
  globalThis.window = {
    dispatchEvent: () => true,
  };
  try {
    const socket = new FakeSocket();
    socket.ackResponse = {
      jsonrpc: '2.0',
      id: 'sidebar-ack',
      result: { ok: true },
    };
    let registered = 0;
    const connections = createUiIpcConnections({
      ensureSocketIoLoaded: async () => (_namespace, options) => {
        assert.equal(options.path, '/api/app/code_te2/socket.io');
        return socket;
      },
      getSocketQuery: () => ({
        client_instance_id: 'client_abcdefghijkl',
        window_id: 'window_abcdefghijklmnopqrst',
      }),
      initConsoleBridge: () => ({}),
      getClientId: () => 'client-a',
      onSidebarConnected: () => {
        registered += 1;
      },
    });

    connections.connectSidebarIPC();
    await settlePromises();
    socket.trigger('connect');
    connections.emitSidebarRpcRequest(
      'sidebar.window.presentation.update',
      { hostId: 'host-a', presentationId: 'frame-a' },
    );

    assert.equal(registered, 1);
    assert.deepEqual(
      socket.rawEmits.map((entry) => entry.payload.method),
      [
        'sidebar.register',
        'sidebar.windows.list',
        'sidebar.window.presentation.update',
      ],
    );
    assert.equal(socket.volatileEmits.length, 0);

    connections.emitSidebarRpcNotification('sidebar.cwd.set', { cwd: '/workspace' });
    assert.equal(socket.volatileEmits.length, 1);

    socket.trigger('disconnect', 'transport close');
    socket.trigger('connect');
    assert.equal(registered, 2);
    assert.deepEqual(
      socket.rawEmits.slice(-2).map((entry) => entry.payload.method),
      ['sidebar.register', 'sidebar.windows.list'],
    );
  } finally {
    globalThis.window = previousWindow;
  }
});

test('Sidebar identity waits for host registration and names its main page console', async () => {
  const { createUiIpcConnections } = await importTypeScript('main_page/frontend/connections/ui-ipc.ts');
  const previousWindow = globalThis.window;
  globalThis.window = { dispatchEvent: () => true, setTimeout, clearTimeout };
  const starts = [];
  try {
    const socket = new FakeSocket();
    socket.ackResponse = { result: { ok: true, mainPageId: 'f0f0', sidebarStateId: 'a1b2', sidebarWindowId: 'als:a1b2.f0f0' } };
    const connections = createUiIpcConnections({
      ensureSocketIoLoaded: async () => () => socket,
      getSocketQuery: () => ({ client_instance_id: 'client_abcdefghijkl', window_id: 'window_abcdefghijklmnopqrst' }),
      getClientId: () => 'client_abcdefghijkl', getConsoleWorkerId: () => 'old-long-console-id',
      initConsoleBridge: (options) => { starts.push(options); return {}; },
    });
    const identity = connections.requestSidebarRpc('sidebar.window.presentation.update', { hostId: 'shared-host', presentationId: 'inc-a' });
    await settlePromises();
    assert.equal(socket.rawEmits.length, 0);
    socket.trigger('connect');
    assert.equal((await identity).sidebarWindowId, 'als:a1b2.f0f0');
    await settlePromises();
    assert.equal(socket.rawEmits[0].payload.params.window_id, 'window_abcdefghijklmnopqrst');
    assert.equal(starts[0].workerId, 'main_page:f0f0');
    assert.equal(starts[0].qualifiedIdentity, true);
    socket.ackResponse = null;
    const pending = connections.requestSidebarRpc('sidebar.window.presentation.update', { hostId: 'shared-host', presentationId: 'inc-b' });
    socket.trigger('disconnect', 'transport close');
    await assert.rejects(pending, /disconnected/);
  } finally { globalThis.window = previousWindow; }
});

test('UI IPC requests host resync only after a genuine reconnect', async () => {
  const { createUiIpcConnections } = await importTypeScript(
    'main_page/frontend/connections/ui-ipc.ts',
  );
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = { dispatchEvent: () => true };
  globalThis.document = { dispatchEvent: () => true };
  try {
    const socket = new FakeSocket();
    let resyncs = 0;
    const connections = createUiIpcConnections({
      ensureSocketIoLoaded: async () => () => socket,
      getSocketQuery: () => ({
        client_instance_id: 'client_abcdefghijkl',
        window_id: 'window_abcdefghijklmnopqrst',
      }),
      initConsoleBridge: () => ({}),
      getClientId: () => 'client-a',
      getConsoleWorkerId: () => 'main_page:test',
      onHostStateResync: () => {
        resyncs += 1;
      },
    });

    const connecting = connections.connectUIIPC();
    await settlePromises();
    socket.trigger('connect');
    await connecting;
    await settlePromises();
    assert.equal(resyncs, 0);

    socket.trigger('disconnect', 'transport close');
    socket.trigger('connect');
    await settlePromises();
    assert.equal(resyncs, 1);
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});

test('WBA delivers connected calls reliably and never queues reconnect calls', async () => {
  const { createEditorWbaRpcTransport } = await importTypeScript(
    'monaco_editor/editor_wba_rpc_transport.ts',
  );
  const socket = new FakeSocket();
  const transport = createEditorWbaRpcTransport({
    getSocket: () => socket,
    setTimeoutFn: setTimeout,
    clearTimeoutFn: clearTimeout,
  });
  transport.attachSocket(socket);

  const initialCall = transport.call('vscode.openFile', {}, { timeoutMs: 5000 });
  await settlePromises();
  assert.equal(socket.volatileEmits.length, 0);
  socket.trigger('connect');
  await settlePromises();
  assert.equal(socket.rawEmits.length, 1);
  assert.equal(socket.volatileEmits.length, 0);

  socket.sendBuffer.push({ stale: true });
  socket.trigger('disconnect', 'transport close');
  await assert.rejects(initialCall, /wba rpc socket disconnected/);
  assert.equal(socket.sendBuffer.length, 0);
  await assert.rejects(
    transport.call('vscode.hover', {}, { timeoutMs: 5000 }),
    /wba rpc socket disconnected/,
  );
  assert.equal(socket.rawEmits.length, 1);

  socket.trigger('connect');
  assert.equal(socket.rawEmits.length, 1);
  assert.equal(socket.volatileEmits.length, 0);
  assert.equal(transport.notify('vscode.didChange', {}), true);
  assert.equal(socket.volatileEmits.length, 1);
});

test('maps the editor definition action onto the WBA definition method', async () => {
  const { editorWorkbenchMethodToWbaMethod } = await importTypeScript(
    'monaco_editor/editor_wba_rpc_transport.ts',
  );
  assert.equal(
    editorWorkbenchMethodToWbaMethod('definition'),
    'vscode.definition',
  );
  assert.equal(editorWorkbenchMethodToWbaMethod('resync'), 'te2.resync');
});

test('editor RPC calls are reliable while notifications remain volatile', async () => {
  const { createEditorRpcTransport } = await importTypeScript(
    'monaco_editor/editor_rpc_transport.ts',
  );
  const socket = new FakeSocket();
  socket.connected = true;
  const transport = createEditorRpcTransport({
    getSocket: () => socket,
    setTimeoutFn: setTimeout,
    clearTimeoutFn: clearTimeout,
  });
  transport.attachSocket(socket);

  const inFlight = transport.call('editor.agentEdits.documentState.get', {}, { timeoutMs: 5000 });
  assert.equal(socket.rawEmits.length, 1);
  assert.equal(socket.volatileEmits.length, 0);
  assert.equal(transport.notify('editor.modelReady.publish', {}), true);
  assert.equal(socket.volatileEmits.length, 1);

  socket.sendBuffer.push({ stale: true });
  socket.trigger('disconnect', 'transport close');
  await assert.rejects(inFlight, /editor rpc socket disconnected/);
  assert.equal(socket.sendBuffer.length, 0);

  socket.trigger('connect');
  assert.equal(socket.rawEmits.length, 1);
  assert.equal(socket.volatileEmits.length, 1);
});

test('shared document membership never registers an exact-client model teardown', async () => {
  const { registerEditorSocketConnectionHandlers } = await importTypeScript(
    'monaco_editor/editor_socket_connection_runtime.ts',
  );
  const notificationHandlers = new Map();
  const deps = new Proxy({
    rpcNotifications: {
      onNotification(method, handler) {
        notificationHandlers.set(method, handler);
        return () => notificationHandlers.delete(method);
      },
    },
  }, {
    get(target, property) {
      if (property in target) return target[property];
      return () => {};
    },
  });

  registerEditorSocketConnectionHandlers({ on() {} }, deps);

  assert.equal(notificationHandlers.has('editor.openState.changed'), false);
  assert.equal(notificationHandlers.has('editor.state.ssot'), true);
  assert.equal(notificationHandlers.has('editor.file.opened'), true);
});

test('an empty exact-client SSOT clears the old project model', async () => {
  const { registerEditorSocketConnectionHandlers } = await importTypeScript(
    'monaco_editor/editor_socket_connection_runtime.ts',
  );
  const notificationHandlers = new Map();
  const cleared = [];
  const debug = [];
  const deps = new Proxy({
    rpcNotifications: {
      onNotification(method, handler) {
        notificationHandlers.set(method, handler);
        return () => notificationHandlers.delete(method);
      },
    },
    setCachedPrefs() {},
    clearActiveModel(reason) {
      cleared.push(reason);
    },
    updateDebug(value) {
      debug.push(value);
    },
  }, {
    get(target, property) {
      if (property in target) return target[property];
      return () => {};
    },
  });

  registerEditorSocketConnectionHandlers({ on() {} }, deps);
  notificationHandlers.get('editor.state.ssot')({
    project: '/workspace/new-project',
    currentPath: null,
    clientForeground: {
      clientInstanceId: 'client_aaaaaaaaaaaa',
      path: null,
    },
  });

  assert.deepEqual(cleared, ['ssot_empty']);
  assert.deepEqual(debug, ['ws=ssot-empty']);
});

test('required editor publications use request-response transport without volatile replay', async () => {
  const { createEditorRpcTransport } = await importTypeScript(
    'monaco_editor/editor_rpc_transport.ts',
  );
  const socket = new FakeSocket();
  socket.connected = true;
  const publishErrors = [];
  const transport = createEditorRpcTransport({
    getSocket: () => socket,
    setTimeoutFn: setTimeout,
    clearTimeoutFn: clearTimeout,
    onReliablePublishError: (method, error) => {
      publishErrors.push({ method, error });
    },
  });
  transport.attachSocket(socket);

  assert.equal(
    transport.publishReliable(
      'editor.openComplete.publish',
      { request_id: 'open-1', path: '/workspace/main.rs' },
      { timeoutMs: 5000 },
    ),
    true,
  );
  assert.equal(socket.rawEmits.length, 1);
  assert.equal(socket.volatileEmits.length, 0);

  socket.trigger('disconnect', 'transport close');
  await settlePromises();
  assert.equal(publishErrors.length, 1);
  assert.equal(publishErrors[0].method, 'editor.openComplete.publish');
  assert.match(publishErrors[0].error.message, /editor rpc socket disconnected/);

  const editorSource = fs.readFileSync(
    path.join(appRoot, 'monaco_editor/m_editor_app.ts'),
    'utf8',
  );
  assert.match(
    editorSource,
    /publishEditorControlResponse\(editorRpcTransport, eventName, payload\)/,
  );
});

test('rapid WBA model opens run single-flight and retain only the latest document', async () => {
  const { createEditorWorkbenchRuntime } = await importTypeScript(
    'monaco_editor/editor_workbench_runtime.ts',
  );
  let currentPath = '/workspace/first.py';
  let model = {
    uri: { toString: () => `file://${currentPath}` },
    getLanguageId: () => 'python',
    getVersionId: () => 1,
    getValue: () => '',
  };
  const calls = [];
  const openAcks = [];
  const runtime = createEditorWorkbenchRuntime({
    getWindow: () => ({ __te2AdapterReady: true }),
    getMonaco: () => null,
    getEditor: () => ({ getModel: () => model }),
    getModel: () => model,
    getCurrentPath: () => currentPath,
    emitToHost: () => {},
    absPathFromVscodeUri: (uri) => String(uri).replace(/^file:\/\//, ''),
    languageFromPath: () => 'python',
    isLanguageContextCurrent: () => true,
    getLanguageBridge: () => ({ hoverSeq: 0 }),
    setDebugDiag: () => {},
    requestBreadcrumbSymbols: () => {},
    languageWorkersEnabled: () => false,
    isWbaRpcConnected: () => true,
    wbaRpcCall: (method, params) => {
      const call = deferred();
      calls.push({ method, params, call });
      return call.promise;
    },
    wbaRpcNotify: () => true,
    onActiveEditorOpenAck: (path) => openAcks.push(path),
    clearTimeoutFn: clearTimeout,
    setTimeoutFn: setTimeout,
  });

  const firstGeneration = runtime.wbBumpGeneration(currentPath, 'test-first');
  const firstOpen = runtime.wbOpenFileFlow({
    path: currentPath,
    languageId: 'python',
    uri: `file://${currentPath}`,
    requestId: 'first',
    generation: firstGeneration,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.path, '/workspace/first.py');

  currentPath = '/workspace/latest.rs';
  model = {
    uri: { toString: () => `file://${currentPath}` },
    getLanguageId: () => 'rust',
    getVersionId: () => 1,
    getValue: () => '',
  };
  const latestGeneration = runtime.wbBumpGeneration(currentPath, 'test-latest');
  let latestSettled = false;
  const latestOpen = runtime.wbOpenFileFlow({
    path: currentPath,
    languageId: 'rust',
    uri: `file://${currentPath}`,
    requestId: 'latest',
    generation: latestGeneration,
  }).then((result) => {
    latestSettled = true;
    return result;
  });
  await settlePromises();
  assert.equal(latestSettled, false);
  assert.equal(calls.length, 1);

  calls[0].call.resolve({ ok: true });
  await firstOpen;
  await settlePromises();
  assert.deepEqual(openAcks, []);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].params.path, '/workspace/latest.rs');

  calls[1].call.resolve({ ok: true });
  await latestOpen;
  await settlePromises();
  assert.equal(latestSettled, true);
  assert.deepEqual(openAcks, ["/workspace/latest.rs"]);

  const hover = runtime.editorWorkbenchCall('hover', {
    path: currentPath,
    languageId: 'rust',
    lineNumber: 1,
    column: 1,
  });
  await settlePromises();
  assert.equal(calls.length, 3);
  assert.equal(calls[2].params.generation, latestGeneration);
  calls[2].call.resolve({ ok: true, result: null });
  await hover;
});

test('diagnostic links are revived as Monaco URIs before marker projection', async () => {
  const { createEditorWorkbenchRuntime } = await importTypeScript(
    'monaco_editor/editor_workbench_runtime.ts',
  );
  const currentPath = '/workspace/package.json';
  const model = {
    uri: { toString: () => `file://${currentPath}` },
    getLanguageId: () => 'json',
    getVersionId: () => 1,
    getValue: () => '{}',
  };
  const markerBatches = [];
  const parseUri = (value) => {
    const parsed = new URL(value);
    return {
      scheme: parsed.protocol.slice(0, -1),
      authority: parsed.host,
      path: parsed.pathname,
      toString: () => value,
    };
  };
  const runtime = createEditorWorkbenchRuntime({
    getWindow: () => ({ __te2AdapterReady: true }),
    getMonaco: () => ({
      Uri: { parse: parseUri },
      MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
      editor: {
        getModelMarkers: () => [],
        setModelMarkers: (_model, owner, markers) => markerBatches.push({ owner, markers }),
      },
    }),
    getEditor: () => ({ getModel: () => model }),
    getModel: () => model,
    getCurrentPath: () => currentPath,
    emitToHost: () => {},
    absPathFromVscodeUri: (uri) => String(uri).replace(/^file:\/\//, ''),
    languageFromPath: () => 'json',
    isLanguageContextCurrent: () => true,
    getLanguageBridge: () => ({ hoverSeq: 0 }),
    setDebugDiag: () => {},
    requestBreadcrumbSymbols: () => {},
    languageWorkersEnabled: () => false,
    isWbaRpcConnected: () => true,
    wbaRpcCall: async () => ({ ok: true }),
    wbaRpcNotify: () => true,
    clearTimeoutFn: clearTimeout,
    setTimeoutFn: setTimeout,
  });

  runtime.applyDiagnosticsUpdate({
    type: 'diagnostics/changeMany',
    args: ['json', [[
      { scheme: 'file', authority: '', path: currentPath },
      [{
        message: 'Unable to load schema',
        severity: 4,
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 2,
        code: {
          value: 'schema',
          target: { scheme: 'https', authority: 'example.test', path: '/schema' },
        },
        relatedInformation: [{
          resource: { scheme: 'vscode', authority: 'schemas', path: '/vscode-extensions' },
          message: 'Schema source',
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: 1,
        }],
      }],
    ]]],
  });

  assert.equal(markerBatches.length, 1);
  const marker = markerBatches[0].markers[0];
  assert.equal(marker.relatedInformation[0].resource.path, '/vscode-extensions');
  assert.equal(marker.relatedInformation[0].resource.scheme, 'vscode');
  assert.equal(marker.code.target.path, '/schema');
  assert.equal(marker.code.target.scheme, 'https');
});

test('diagnostics survive a client-local model switch and reproject on return', async () => {
  const { createEditorWorkbenchRuntime } = await importTypeScript(
    'monaco_editor/editor_workbench_runtime.ts',
  );
  let currentPath = '/workspace/main.py';
  let model = {
    uri: { toString: () => `file://${currentPath}` },
    getLanguageId: () => 'python',
    getVersionId: () => 1,
    getValue: () => '',
  };
  const markerBatches = [];
  const runtime = createEditorWorkbenchRuntime({
    getWindow: () => ({ __te2AdapterReady: true }),
    getMonaco: () => ({
      MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
      editor: {
        getModelMarkers: () => [],
        setModelMarkers: (_model, owner, markers) => markerBatches.push({
          path: currentPath,
          owner,
          markers,
        }),
      },
    }),
    getEditor: () => ({ getModel: () => model }),
    getModel: () => model,
    getCurrentPath: () => currentPath,
    emitToHost: () => {},
    absPathFromVscodeUri: (uri) => {
      const value = String(uri);
      if (value.startsWith('file://')) return value.slice('file://'.length);
      if (value.startsWith('vscode-remote://')) {
        return new URL(value).pathname;
      }
      return value;
    },
    languageFromPath: () => 'python',
    isLanguageContextCurrent: () => true,
    getLanguageBridge: () => ({ hoverSeq: 0 }),
    setDebugDiag: () => {},
    requestBreadcrumbSymbols: () => {},
    languageWorkersEnabled: () => false,
    isWbaRpcConnected: () => true,
    wbaRpcCall: async () => ({ ok: true }),
    wbaRpcNotify: () => true,
    clearTimeoutFn: clearTimeout,
    setTimeoutFn: setTimeout,
  });

  runtime.applyDiagnosticsUpdate({
    type: 'diagnostics/changeMany',
    args: ['basedpyright', [[
      {
        scheme: 'vscode-remote',
        authority: 'localhost',
        path: '/workspace/main.py',
      },
      [{
        message: 'Import could not be resolved',
        severity: 8,
        startLineNumber: 1,
        startColumn: 8,
        endLineNumber: 1,
        endColumn: 14,
      }],
    ]]],
  });
  assert.equal(markerBatches.at(-1).markers.length, 1);

  runtime.clearDiagnosticsForLeavingModel('file_switch');
  assert.equal(markerBatches.at(-1).markers.length, 0);

  currentPath = '/workspace/other.py';
  model = {
    uri: { toString: () => `file://${currentPath}` },
    getLanguageId: () => 'python',
    getVersionId: () => 1,
    getValue: () => '',
  };
  runtime.syncDiagnosticsForCurrentModel('other_open');

  currentPath = '/workspace/main.py';
  model = {
    uri: { toString: () => `file://${currentPath}` },
    getLanguageId: () => 'python',
    getVersionId: () => 1,
    getValue: () => '',
  };
  runtime.syncDiagnosticsForCurrentModel('return_open');

  const restored = markerBatches.at(-1);
  assert.equal(restored.path, '/workspace/main.py');
  assert.equal(restored.owner, 'basedpyright');
  assert.equal(restored.markers.length, 1);
  assert.equal(restored.markers[0].message, 'Import could not be resolved');
});

test('editor scroll state publishes the top visible line separately from the cursor', async () => {
  const { buildScrollStatePayload } = await importTypeScript(
    'monaco_editor/editor_scroll_publisher_payload_utils.ts',
  );
  const payload = buildScrollStatePayload({
    getPosition: () => ({ lineNumber: 47, column: 9 }),
    getVisibleRanges: () => [{
      startLineNumber: 31,
      endLineNumber: 55,
    }],
    getScrollTop: () => 620.5,
  }, '/workspace/active.rs');

  assert.deepEqual(payload, {
    path: '/workspace/active.rs',
    line: 31,
    top: 620.5,
    column: 9,
    cursorLine: 47,
  });
});

test('editor scroll publisher flushes the outgoing viewport before a path switch', async () => {
  const { installScrollPublisherRuntime } = await importTypeScript(
    'monaco_editor/editor_scroll_publisher_runtime.ts',
  );
  let scrollListener = null;
  let currentPath = '/workspace/old.rs';
  let topLine = 18;
  const sent = [];

  const runtime = installScrollPublisherRuntime({
    getEditor: () => ({
      onDidScrollChange: (listener) => {
        scrollListener = listener;
      },
      onDidChangeCursorPosition: () => {},
    }),
    getCurrentPath: () => currentPath,
    getModel: () => ({}),
    canInstall: () => true,
    setInstalled: () => {},
    buildScrollStatePayload: () => ({
      path: currentPath,
      line: topLine,
      top: topLine * 20,
      column: 1,
      cursorLine: topLine + 4,
    }),
    updateBreadcrumbCursor: () => {},
    notifyEditorRpc: (_method, payload) => {
      sent.push(payload);
      return true;
    },
    shouldSendImmediately: () => false,
    scheduleSend: (callback) => setTimeout(callback, 20),
  });

  scrollListener();
  assert.equal(runtime.flush(), true);
  currentPath = '/workspace/new.rs';
  topLine = 1;
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, '/workspace/old.rs');
  assert.equal(sent[0].line, 18);
});

test('stored top-line restoration does not move the cursor or focus Monaco', async () => {
  const { applyJumpToLine } = await importTypeScript(
    'monaco_editor/editor_jump_utils.ts',
  );
  let scrollTop = null;
  let positionCalls = 0;
  let focusCalls = 0;

  applyJumpToLine({
    getTopForLineNumber: (line) => line * 24,
    setScrollTop: (value) => {
      scrollTop = value;
    },
    setPosition: () => {
      positionCalls += 1;
    },
    focus: () => {
      focusCalls += 1;
    },
  }, {
    getLineCount: () => 200,
    getLineMaxColumn: () => 80,
  }, {
    line: 73,
    focus: false,
    scroll_to_top: true,
  });

  assert.equal(scrollTop, 1752);
  assert.equal(positionCalls, 0);
  assert.equal(focusCalls, 0);
});

test('inspector jump moves the cursor without focusing Monaco', async () => {
  const { applyJumpToLine } = await importTypeScript(
    'monaco_editor/editor_jump_utils.ts',
  );
  let position = null;
  let focusCalls = 0;
  let centeredLine = null;
  applyJumpToLine({
    revealLineInCenter: (line) => { centeredLine = line; },
    setPosition: (next) => { position = next; },
    focus: () => { focusCalls += 1; },
  }, {
    getLineCount: () => 100,
    getLineMaxColumn: () => 80,
  }, {
    line: 17,
    column: 9,
    focus: false,
    place_cursor: true,
    scroll_y: 'center',
  });
  assert.deepEqual(position, { lineNumber: 17, column: 9 });
  assert.equal(centeredLine, 17);
  assert.equal(focusCalls, 0);
});

test('visible editor open completion does not await WBA or agent hydration', async () => {
  const { runEditorOpenTransaction } = await importTypeScript(
    'monaco_editor/editor_open_transaction_runner_main.ts',
  );
  const { createEditorOpenTransactionStore } = await importTypeScript(
    'monaco_editor/editor_open_transaction_state.ts',
  );
  let currentPath = null;
  const modelLifecycleOrder = [];
  const oldModel = {
    uri: { toString: () => 'file:///workspace/old.py' },
    getValue: () => 'old\n',
    getLanguageId: () => 'python',
    dispose: () => modelLifecycleOrder.push('dispose:old'),
  };
  let model = oldModel;
  let position = { lineNumber: 1, column: 1 };
  const editor = {
    setModel: (nextModel) => {
      modelLifecycleOrder.push('editor:setModel');
      model = nextModel;
    },
    getModel: () => model,
    getPosition: () => position,
  };
  const wbaOpen = deferred();
  const agentHydration = deferred();
  let wbaOpenCalls = 0;
  let agentHydrationCalls = 0;
  const switchOrder = [];
  const baselineRequests = [];
  const breadcrumbUpdates = [];
  const symbolHighlights = [];

  const deps = {
    getWindow: () => ({ monaco: {} }),
    getCurrentPath: () => currentPath,
    setCurrentPath: (pathValue) => {
      switchOrder.push(`path:${pathValue}`);
      currentPath = pathValue;
    },
    getBaseSha256: () => null,
    setBaseSha256: () => {},
    getLastContentSha256: () => null,
    setLastContentSha256: () => {},
    getEditor: () => editor,
    getDiffEditor: () => null,
    getModel: () => model,
    setModel: (nextModel) => {
      model = nextModel;
    },
    ensureEditorWithPrefs: async () => {},
    languageFromPath: () => 'python',
    prepareTextmateForDocument: async (_path, fallbackLanguage) => {
      modelLifecycleOrder.push('syntax');
      return fallbackLanguage;
    },
    monacoFileUri: (_monaco, pathValue) => ({ toString: () => `file://${pathValue}` }),
    applyLanguageToModel: () => {},
    createFileModel: (content, languageId, pathValue) => ({
      uri: { toString: () => `file://${pathValue}` },
      getValue: () => content,
      getLanguageId: () => languageId,
    }),
    releaseModel: previous => previous.dispose?.(),
    flushMirrorDebounce: () => switchOrder.push('mirror'),
    installMirrorPublisher: () => {},
    installScrollPublisher: () => {},
    flushScrollState: () => {
      switchOrder.push('flush');
      return true;
    },
    applyLineNumberSizing: () => {},
    ensureTouchSelection: () => {},
    syncDiagnosticsForCurrentModel: () => {},
    emitToHost: () => {},
    emitModelReady: () => true,
    requestDraftDiff: () => {},
    clearDraftDiffDecorations: () => {},
    requestGitBaselines: (payload) => baselineRequests.push(payload),
    clearDiagnosticsForLeavingModel: () => {},
    wbCurrentGeneration: () => 0,
    wbBumpGeneration: () => 1,
    bcUpdatePath: (_path, deferSymbols) => breadcrumbUpdates.push(deferSymbols),
    clearSymbolTargetHighlight: () => symbolHighlights.push(null),
    showSymbolTargetHighlight: (range) => symbolHighlights.push(range),
    queueDidChange: () => {},
    queueSymbols: () => {},
    openFileFlow: () => {
      wbaOpenCalls += 1;
      return wbaOpen.promise;
    },
    absPathFromVscodeUri: (uri) => String(uri).replace(/^file:\/\//, ''),
    applyJumpToLine: (_editor, _model, jump) => {
      position = { lineNumber: jump.line, column: jump.column ?? 1 };
    },
    coercePositiveInt: (value) => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null,
    shouldRecreateOpenModel: () => false,
    applyOpenModelTextSafely: () => {},
    emitOpenCacheState: () => {},
    queueBackendWorkbenchOpen: () => {},
    requestAgentEditDocumentState: () => {
      agentHydrationCalls += 1;
      return agentHydration.promise;
    },
    setApplyingRemote: () => {},
    openTransactionStore: createEditorOpenTransactionStore(),
  };
  const openPromise = runEditorOpenTransaction(deps, {
    path: '/workspace/fast.py',
    content: 'print("ready")\n',
    request_id: 'rapid-open',
    document_revision: 0,
  });

  const outcome = await Promise.race([
    openPromise.then(() => 'resolved'),
    new Promise((resolve) => setTimeout(() => resolve('blocked'), 100)),
  ]);
  assert.equal(outcome, 'resolved');
  assert.equal(currentPath, '/workspace/fast.py');
  assert.deepEqual(switchOrder.slice(0, 3), ['mirror', 'flush', 'path:/workspace/fast.py']);
  assert.equal(wbaOpenCalls, 1);
  assert.equal(agentHydrationCalls, 1);
  assert.deepEqual(baselineRequests, [{ immediate: true, reason: 'open' }]);
  assert.deepEqual(breadcrumbUpdates, [true]);
  assert.ok(
    modelLifecycleOrder.indexOf('syntax') <
      modelLifecycleOrder.indexOf('editor:setModel'),
    'syntax must be prepared before the replacement model is attached',
  );
  assert.ok(
    modelLifecycleOrder.indexOf('editor:setModel') <
      modelLifecycleOrder.indexOf('dispose:old'),
  );

  wbaOpen.resolve({ ok: true });
  agentHydration.resolve({ ok: true });
  await settlePromises();

  const symbolRange = {
    startLineNumber: 2, startColumn: 1, endLineNumber: 6, endColumn: 2,
  };
  await runEditorOpenTransaction(deps, {
    path: '/workspace/fast.py',
    request_id: 'symbol-jump',
    document_revision: 0,
    line: 3,
    column: 5,
    focus: false,
    place_cursor: true,
    symbol_range: symbolRange,
  });
  assert.deepEqual(breadcrumbUpdates, [true, false]);
  assert.deepEqual(position, { lineNumber: 3, column: 5 });
  assert.deepEqual(symbolHighlights.at(-1), symbolRange);
});

test('modelReady is backend notification rather than WBA open or resync', () => {
  const frontendSource = fs.readFileSync(
    path.join(appRoot, 'monaco_editor/m_editor_app.ts'),
    'utf8',
  );
  const frontendBody = frontendSource.match(
    /function emitModelReady[\s\S]*?\n  function requestGitBaselines/,
  )?.[0];
  assert.ok(frontendBody, 'frontend modelReady handler must remain present');
  assert.match(frontendBody, /EDITOR_RPC_METHODS\.modelReady/);
  assert.doesNotMatch(frontendBody, /wbFlushActiveModelOpen/);
  assert.doesNotMatch(frontendBody, /hydrateWorkbenchProviderSnapshot/);

  const openRunnerSource = fs.readFileSync(
    path.join(appRoot, 'monaco_editor/editor_open_transaction_runner_main.ts'),
    'utf8',
  );
  assert.match(
    openRunnerSource,
    /syncWbaForReadyModel\?\.\('open_model_ready'\)/,
    'the first attached model must complete a WBA sync deferred at socket connect',
  );

  const reconnectBody = frontendSource.match(
    /function handleWbaSocketReadyForEditor[\s\S]*?\n  function _clearEditorDecorationStateRuntime/,
  )?.[0];
  assert.ok(reconnectBody, 'WBA reconnect handler must remain present');
  assert.match(reconnectBody, /editorWorkbenchCall\("resync"/);
  assert.match(reconnectBody, /requestWbaActiveModelSynchronization/);

  const activeModelSyncBody = frontendSource.match(
    /function requestWbaActiveModelSynchronization[\s\S]*?\n  function handleWbaSocketReadyForEditor/,
  )?.[0];
  assert.ok(activeModelSyncBody, 'WBA active-model synchronization must remain present');
  assert.match(activeModelSyncBody, /wbFlushActiveModelOpen/);
  assert.match(activeModelSyncBody, /hydrateWorkbenchProviderSnapshot/);
  assert.match(activeModelSyncBody, /refreshActiveLanguageIntelligenceAfterWbaConnect/);

  const backendSource = fs.readFileSync(
    path.join(appRoot, 'monaco_editor/editor_ws.py'),
    'utf8',
  );
  const backendBody = backendSource.match(
    /async def editor_runtime_handle_model_ready[\s\S]*?\n\nasync def editor_runtime_handle_issues_dump_response/,
  )?.[0];
  assert.ok(backendBody, 'backend modelReady handler must remain present');
  assert.doesNotMatch(backendBody, /adapter_rpc/);
  assert.doesNotMatch(backendBody, /te2\.resync/);
});

test('TextMate catalog and factory initialization are shared across concurrent callers', async () => {
  const { createEditorTextmateRuntime } = await importTypeScript(
    'monaco_editor/editor_textmate_runtime.ts',
  );
  const wasm = fs.readFileSync(path.join(appRoot, 'monaco_editor/textmate/onig.wasm'));
  let grammarListCalls = 0;
  const grammarLoads = [];
  let wasmFetches = 0;
  const windowLike = {
    location: { search: '?gv_native=1' },
    monaco: {
      editor: { getModels: () => [] },
      languages: {
        setColorMap: () => {},
        getLanguages: () => [],
        register: () => {},
        setTokensProvider: () => {},
        getEncodedLanguageId: () => 1,
      },
    },
  };
  const runtime = createEditorTextmateRuntime({
    getWindow: () => windowLike,
    getApiBase: () => '',
    fetchFn: async (url) => {
      if (url.endsWith('markdown-cache.json')) return Response.json({ schema: 1, bodies: {} });
      assert.equal(url, 'monaco_editor/textmate/onig.wasm');
      wasmFetches += 1;
      return new Response(wasm);
    },
    fetchJsonWithBase: async () => ({}),
    buildUiUrl: (value) => value,
    normalizeLanguage: (value) => String(value || ''),
    editorRpcCall: (() => {
      const rpc = textmateChunkRpc(() => ({
        revision: 'grammar-revision-1',
        languages: [{ id: 'test', extensions: ['.test'], filenames: ['Testfile'] }],
        grammars: [{ id: 'test.ext/syntaxes/test.json', scopeName: 'source.test', language: 'test' }],
      }), () => JSON.stringify({ scopeName: 'source.test', patterns: [{ match: 'hello', name: 'keyword.test' }] }),
      id => grammarLoads.push(id));
      return async (method, params) => {
        if (method === 'editor.textmate.catalog.get') { grammarListCalls++; await settlePromises(); }
        return rpc(method, params);
      };
    })(),
  });

  const [first, second] = await Promise.all([
    runtime.ensureTextmateReady(),
    runtime.ensureTextmateReady(),
  ]);
  assert.equal(first, second);
  assert.equal(grammarListCalls, 1);
  assert.equal(wasmFetches, 1);
  // Native grammar content uses bounded backend chunks; WASM/cache are assets.
  const { grammar } = await first.createGrammar('test', 1);
  const tokens = grammar.tokenizeLine('hello', null).tokens;
  assert.ok(tokens[0].scopes.includes('keyword.test'));
  assert.deepEqual(grammarLoads, ['test.ext/syntaxes/test.json']);
  assert.equal(wasmFetches, 1);
});

test('shared TextMate dispatches through a connected editor regardless of mount order', async t => {
  const { acquireEditorTextmateRuntime } = await importTypeScript('monaco_editor/editor_textmate_runtime.ts');
  for (const firstReady of [false, true]) {
    const win = { location: { search: '' } };
    const ready = [firstReady, !firstReady], calls = [];
    const leases = ready.map((_, i) => acquireEditorTextmateRuntime({
      getWindow: () => win, buildUiUrl: value => value, normalizeLanguage: String,
      isEditorRpcConnected: () => ready[i],
      editorRpcCall: async method => {
        calls.push([i, method]);
        assert.equal(ready[i], true);
        return { revision: 'r', grammars: [], languages: [] };
      },
    }));
    try {
      const first = firstReady ? 0 : 1;
      await Promise.all(leases.map(lease => lease.refreshVscodeGrammarIndex()));
      assert.deepEqual(calls, [[first, 'editor.textmate.catalog.get']]);
      ready[first] = false;
      ready[1 - first] = true;
      await leases[first].refreshVscodeGrammarIndex();
      assert.deepEqual(calls.at(-1), [1 - first, 'editor.textmate.catalog.get']);
      leases[1 - first].dispose();
      // Node includes the entire bundled module URL in the expected error stack.
      const warning = t.mock.method(console, 'warn', () => {});
      try {
        await assert.rejects(leases[first].refreshVscodeGrammarIndex(), /socket not connected/);
      } finally {
        warning.mock.restore();
      }
      assert.equal(calls.length, 2);
      ready[first] = true;
      await leases[first].refreshVscodeGrammarIndex();
      assert.equal(calls.length, 3);
    } finally {
      for (const lease of leases) lease.dispose();
    }
  }
});

test('TextMate leases share providers, hand off transport, and release only on last owner', async () => {
  const { acquireEditorTextmateRuntime } = await importTypeScript('monaco_editor/editor_textmate_runtime.ts');
  const wasm = fs.readFileSync(path.join(appRoot, 'monaco_editor/textmate/onig.wasm'));
  const installed = [], disposed = [], catalogs = [], changes = [];
  let revision = 1;
  const win = { location: { search: '?gv_native=1' }, monaco: {
    editor: { getModels: () => [] }, languages: {
      getLanguages: () => [{ id: 'test' }], getEncodedLanguageId: () => 1, setColorMap() {},
      setTokensProvider(language) { installed.push(language); return { dispose: () => disposed.push(language) }; },
    },
  } };
  const deps = label => ({ getWindow: () => win,
    buildUiUrl: value => value, normalizeLanguage: value => String(value || ''),
    fetchFn: async url => url.endsWith('markdown-cache.json') ? Response.json({ schema: 1, bodies: {} }) : new Response(wasm),
    onSnippetSyntaxChanged: () => changes.push(label),
    editorRpcCall: (() => {
      const rpc = textmateChunkRpc(() => ({ revision: `rev-${revision}`,
        grammars: [{ id: `test/${revision}.json`, scopeName: 'source.test', language: 'test' }] }),
      () => JSON.stringify({ scopeName: 'source.test', patterns: [] }));
      return (method, params) => { if (method === 'editor.textmate.catalog.get') catalogs.push(label); return rpc(method, params); };
    })(),
  });
  const firstDeps = deps('first');
  const a = acquireEditorTextmateRuntime(firstDeps), b = acquireEditorTextmateRuntime(deps('second'));
  await Promise.all([a.ensureTextmateTokenization('test', '/file.test'), b.ensureTextmateTokenization('test', '/file.test')]);
  assert.deepEqual(installed, ['test']); assert.deepEqual(catalogs, ['first']);
  a.dispose(); a.dispose(); assert.deepEqual(disposed, []);
  assert.equal(await a.ensureTextmateTokenization('test', '/file.test'), false);
  revision++;
  assert.equal(await b.refreshTextmateProjection('rev-2'), true);
  assert.deepEqual(catalogs, ['first', 'second']); assert.deepEqual(changes, ['second']);
  assert.deepEqual(disposed, ['test']);
  await b.ensureTextmateTokenization('test', '/file.test');
  assert.deepEqual(installed, ['test', 'test']);
  b.dispose(); assert.deepEqual(disposed, ['test', 'test']);
  // Even two acquisitions of the identical dependency object are distinct leases.
  const c = acquireEditorTextmateRuntime(firstDeps), d = acquireEditorTextmateRuntime(firstDeps);
  await c.ensureTextmateTokenization('test', '/file.test'); c.dispose();
  assert.equal(await d.ensureTextmateTokenization('test', '/file.test'), true);
  assert.equal(installed.length, 3); d.dispose(); assert.equal(disposed.length, 3);
});

test('TextMate final release fences a delayed catalog before provider installation', async () => {
  const { acquireEditorTextmateRuntime } = await importTypeScript('monaco_editor/editor_textmate_runtime.ts');
  const pending = deferred(); let installed = 0;
  const win = { location: { search: '?gv_native=1' }, monaco: { languages: {
    getLanguages: () => [{ id: 'test' }], setTokensProvider: () => installed++, getEncodedLanguageId: () => 1,
  } } };
  const lease = acquireEditorTextmateRuntime({ getWindow: () => win, buildUiUrl: value => value,
    normalizeLanguage: value => String(value || ''), editorRpcCall: () => pending.promise,
    fetchFn: async () => { throw Error('disposed catalog must not start assets'); },
  });
  const boot = lease.ensureTextmateReady(); lease.dispose();
  pending.resolve({ revision: 'old', grammars: [] });
  await assert.rejects(boot); assert.equal(installed, 0);
});

test('TextMate body loader bounds fan-out, reuses successful bodies, and rotates revisions', async () => {
  const { createTextmateGrammarBodyLoader } = await importTypeScript(
    'monaco_editor/editor_textmate_grammar_loader.ts',
  );
  const calls = [];
  let rejectOnce = true;
  const loader = createTextmateGrammarBodyLoader(async (method, params) => {
    assert.equal(method, 'editor.textmate.grammars.get');
    calls.push({ revision: params.revision, ids: params.ids });
    return {
      revision: params.revision,
      bodies: Object.fromEntries(params.ids.map((id) => [id,
        id === 'retry' && rejectOnce
          ? { ok: false, error: 'temporary failure' }
          : { ok: true, raw: `grammar:${params.revision}:${id}` },
      ])),
    };
  });
  const ids = Array.from({ length: 45 }, (_, index) => `grammar-${index}`);
  assert.deepEqual(await Promise.all(ids.map((id) => loader.load(id, 'rev-1'))),
    ids.map((id) => `grammar:rev-1:${id}`));
  assert.equal(calls.length, 3);
  assert.ok(calls.every((call) => call.ids.length <= 16));
  assert.equal(await loader.load(ids[0], 'rev-1'), `grammar:rev-1:${ids[0]}`);
  assert.equal(calls.length, 3, 'successful bodies remain cached');
  await assert.rejects(loader.load('retry', 'rev-1'), /temporary failure/);
  rejectOnce = false;
  assert.equal(await loader.load('retry', 'rev-1'), 'grammar:rev-1:retry');
  assert.equal(await loader.load(ids[0], 'rev-2'), `grammar:rev-2:${ids[0]}`);
  assert.equal(calls.at(-1).revision, 'rev-2');
});

test('TextMate body loader rejects stale pending reads without poisoning a new revision', async () => {
  const { createTextmateGrammarBodyLoader } = await importTypeScript(
    'monaco_editor/editor_textmate_grammar_loader.ts',
  );
  const firstReply = deferred();
  let calls = 0;
  const loader = createTextmateGrammarBodyLoader(async (_method, params) => {
    calls += 1;
    if (params.revision === 'old') return firstReply.promise;
    return { revision: 'new', bodies: { shared: { ok: true, raw: 'new body' } } };
  });
  const old = loader.load('shared', 'old');
  await new Promise((resolve) => setTimeout(resolve, 5));
  const rejected = assert.rejects(old, /projection superseded/);
  const current = loader.load('shared', 'new');
  firstReply.resolve({ revision: 'old', bodies: { shared: { ok: true, raw: 'old body' } } });
  await rejected;
  assert.equal(await current, 'new body');
  assert.equal(await loader.load('shared', 'new'), 'new body');
  assert.equal(calls, 2);
});

test('TextMate retries a failed dependency without refetching a successful root body', async () => {
  const { createEditorTextmateRuntime } = await importTypeScript(
    'monaco_editor/editor_textmate_runtime.ts',
  );
  const wasm = fs.readFileSync(path.join(appRoot, 'monaco_editor/textmate/onig.wasm'));
  const loads = [];
  const installed = [];
  let failDependency = true;
  let wasmFetches = 0;
  const runtime = createEditorTextmateRuntime({
    getWindow: () => ({
      location: { search: '?gv_native=1' },
      monaco: {
        editor: { getModels: () => [] },
        languages: {
          setColorMap: () => {},
          getLanguages: () => [{ id: 'test' }],
          setTokensProvider: (language) => { installed.push(language); },
          getEncodedLanguageId: () => 1,
        },
      },
    }),
    fetchFn: async url => {
      if (url.endsWith('markdown-cache.json')) return Response.json({ schema: 1, bodies: {} });
      wasmFetches += 1; return new Response(wasm);
    },
    buildUiUrl: (value) => value,
    normalizeLanguage: (value) => String(value || ''),
    editorRpcCall: textmateChunkRpc(() => ({
          revision: 'revision-1',
          grammars: [
            { id: 'test.ext/root.json', scopeName: 'source.test', language: 'test' },
            { id: 'test.ext/dependency.json', scopeName: 'source.dependency', language: null },
          ],
        }), id => {
          if (id.endsWith('dependency.json') && failDependency) throw new Error('transient dependency failure');
          return id.endsWith('root.json')
            ? JSON.stringify({ scopeName: 'source.test', patterns: [{ include: 'source.dependency' }] })
            : JSON.stringify({ scopeName: 'source.dependency', patterns: [{ match: 'hello', name: 'keyword.test' }] });
        }, id => loads.push(id)),
  });

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await runtime.ensureTextmateTokenization('test', '/workspace/file.test'), false);
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(installed, []);
  failDependency = false;
  assert.equal(await runtime.ensureTextmateTokenization('test', '/workspace/file.test'), true);
  assert.deepEqual(installed, ['test']);
  assert.equal(loads.filter((id) => id.endsWith('root.json')).length, 1);
  assert.equal(loads.filter((id) => id.endsWith('dependency.json')).length, 2);
  assert.equal(wasmFetches, 1);
});

test('TextMate resolves and installs document syntax before WBA language enrichment', async () => {
  const { createEditorTextmateRuntime } = await importTypeScript(
    'monaco_editor/editor_textmate_runtime.ts',
  );
  const wasm = fs.readFileSync(path.join(appRoot, 'monaco_editor/textmate/onig.wasm'));
  const installed = [];
  const runtime = createEditorTextmateRuntime({
    getWindow: () => ({
      location: { search: '?gv_native=1' },
      monaco: {
        editor: { getModels: () => [] },
        languages: {
          setColorMap: () => {},
          getLanguages: () => [{ id: 'test' }],
          register: () => {},
          setTokensProvider: (language) => { installed.push(language); },
          getEncodedLanguageId: () => 1,
        },
      },
    }),
    fetchFn: async url => url.endsWith('markdown-cache.json') ? Response.json({ schema: 1, bodies: {} }) : new Response(wasm),
    buildUiUrl: (value) => value,
    normalizeLanguage: (value) => String(value || ''),
    editorRpcCall: textmateChunkRpc(() => ({
          revision: 'grammar-revision-1',
          languages: [{ id: 'test', extensions: ['.test'], filenames: ['Testfile'] }],
          grammars: [{ id: 'test.ext/syntaxes/test.json', scopeName: 'source.test', language: 'test' }],
        }), () => JSON.stringify({ scopeName: 'source.test', patterns: [] })),
  });

  assert.equal(await runtime.prepareTextmateForDocument('/workspace/value.test', 'plaintext'), 'test');
  assert.deepEqual(installed, ['test']);
  assert.equal(runtime.resolveLanguageForPath('/workspace/Testfile', 'plaintext'), 'test');
});

test('model TextMate installation is not serialized behind WBA catalog readiness', async () => {
  const { createEditorTextmateThemeOwnerRuntime } = await importTypeScript(
    'monaco_editor/editor_textmate_theme_owner_runtime.ts',
  );
  const events = [];
  const catalog = deferred();
  const runtime = createEditorTextmateThemeOwnerRuntime({
    getWindow: () => ({
      monaco: { editor: { setModelLanguage: (_model, language) => events.push(`language:${language}`) } },
    }),
    getDocument: () => ({}),
    ensureTe2DiffTheme: () => {},
    applyMonacoThemeRuntime: async () => {},
    getSelectedTheme: async () => ({}),
    vscodeThemeToMonacoTheme: () => ({}),
    applyThemeToTextmateRegistry: () => {},
    getLanguageWorkersEnabled: () => false,
    normalizeLanguage: (value) => String(value || ''),
    languageFromPath: () => 'test',
    ensureWorkbenchLanguageCatalogInstalled: () => catalog.promise,
    ensureTextmateTokenization: async () => { events.push('syntax'); return true; },
    installWorkbenchLanguageBridgeProviders: () => events.push('providers'),
  });

  runtime.applyLanguageToModel({}, 'test', '/workspace/value.test');
  await settlePromises();
  assert.ok(events.includes('syntax'));
  assert.ok(!events.includes('providers'));
  catalog.resolve(true);
  await settlePromises();
  assert.ok(events.includes('providers'));
});

test('TextMate projection revisions dispose stale providers and reinstall from the new catalog', async () => {
  const { createEditorTextmateRuntime } = await importTypeScript(
    'monaco_editor/editor_textmate_runtime.ts',
  );
  const wasm = fs.readFileSync(path.join(appRoot, 'monaco_editor/textmate/onig.wasm'));
  let revision = 1;
  const grammarLoads = [];
  const disposedProviders = [];
  const installedProviders = [];
  const models = [{ resetTokenizationCalls: 0, resetTokenization() { this.resetTokenizationCalls += 1; } }];
  const runtime = createEditorTextmateRuntime({
    getWindow: () => ({
      location: { search: '?gv_native=1' },
      monaco: {
        editor: { getModels: () => models },
        languages: {
          setColorMap: () => {},
          getLanguages: () => [{ id: 'test' }],
          register: () => {},
          setTokensProvider: (_language, provider) => {
            installedProviders.push(provider);
            const providerNumber = installedProviders.length;
            return { dispose: () => disposedProviders.push(providerNumber) };
          },
          getEncodedLanguageId: () => 1,
        },
      },
    }),
    fetchFn: async url => url.endsWith('markdown-cache.json') ? Response.json({ schema: 1, bodies: {} }) : new Response(wasm),
    buildUiUrl: (value) => value,
    normalizeLanguage: (value) => String(value || ''),
    editorRpcCall: textmateChunkRpc(() => ({
          revision: `grammar-revision-${revision}`,
          grammars: [{
            id: `test.ext/syntaxes/test-${revision}.json`,
            scopeName: 'source.test',
            language: 'test',
          }],
        }), () => JSON.stringify({
          scopeName: 'source.test',
          patterns: [{ match: `revision-${revision}`, name: `keyword.revision-${revision}` }],
        }), id => grammarLoads.push(id)),
  });

  assert.equal(await runtime.ensureTextmateTokenization('test', '/workspace/test.ext'), true);
  assert.equal(installedProviders.length, 1);
  assert.deepEqual(grammarLoads, ['test.ext/syntaxes/test-1.json']);

  assert.equal(await runtime.refreshTextmateProjection('grammar-revision-1'), false);
  assert.deepEqual(disposedProviders, []);

  revision = 2;
  assert.equal(await runtime.refreshTextmateProjection('grammar-revision-2'), true);
  assert.deepEqual(disposedProviders, [1]);
  assert.equal(await runtime.ensureTextmateTokenization('test', '/workspace/test.ext'), true);
  assert.equal(installedProviders.length, 2);
  assert.deepEqual(grammarLoads, [
    'test.ext/syntaxes/test-1.json',
    'test.ext/syntaxes/test-2.json',
  ]);
  assert.ok(models[0].resetTokenizationCalls >= 1);
});

test('pane IME guard follows Monaco remounts on native and viewport dismissal without focusing the toolbar', async () => {
  const { Window } = await import('happy-dom');
  const { bindAndroidImeDismissal, reopenMobileEditorKeyboard } = await importTypeScript('monaco_editor/editor_android_ime_dismissal_utils.ts');
  const win = new Window({url:'https://localhost/'});
  Object.defineProperty(win.navigator, 'userAgent', {value:'Android Mobile'});
  const doc=win.document;
  doc.body.innerHTML='<section data-te2-working-editor-host><div class="monaco-editor"><textarea class="inputarea" inputmode="text"></textarea></div></section>'.repeat(2);
  const panes=[...doc.querySelectorAll('section')], inputs=panes.map(p=>p.querySelector('textarea'));
  const vp=new win.EventTarget();
  Object.assign(vp,{width:430,height:900,scale:1});
  Object.defineProperty(win,'visualViewport',{value:vp});
  let subscriptions=0;
  const changeHeight=h=>{vp.height=h;vp.dispatchEvent(new win.Event('resize'));};
  for (const native of [false,true]){
    if(native)win.electromux={virtualKeyboard:{subscribe(){subscriptions++;return ()=>subscriptions--}}};
    const bindings=panes.map(p=>bindAndroidImeDismissal(p,win));
    const guarded=()=>doc.documentElement.hasAttribute('data-te2-ime-guarded');
    const dismiss=()=>native?win.dispatchEvent(new win.Event('te2:android-ime-dismissed')):changeHeight(900);
    const lines=doc.createElement('div'); lines.className='view-lines';inputs[0].parentElement.append(lines);
    const down=()=>lines.dispatchEvent(new win.PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerType:'touch',isPrimary:true}));
    const hold=()=>lines.dispatchEvent(new win.Event('-monaco-gesturehold'));
    down();hold();
    assert.ok(guarded(),'a hold from hidden arms the guard before focusing');
    assert.equal(doc.activeElement,inputs[0]);
    const palette=doc.createElement('div');palette.className='quick-input-widget';
    const query=doc.createElement('input');palette.append(query);doc.body.append(palette);
    query.focus();
    assert.equal(query.inputMode,'none','palette inherits the guard');
    reopenMobileEditorKeyboard(panes[0]);
    assert.equal(doc.activeElement,query,'reopen targets the focused palette');
    assert.notEqual(query.inputMode,'none');
    palette.remove();inputs[0].focus();
    if(native)win.dispatchEvent(new win.Event('te2:android-ime-opened'));else changeHeight(550);
    let blurs=0;inputs[0].addEventListener('blur',()=>blurs++,{once:true});
    down();hold();assert.equal(blurs,0);assert.ok(!guarded(),'hold preserves an open keyboard');
    dismiss();reopenMobileEditorKeyboard(panes[0]);
    for(const i of [0,1]){
      const oldRoot=panes[i].querySelector('.monaco-editor');
      const replacement=oldRoot.cloneNode(true);
      oldRoot.replaceWith(replacement);
      assert.equal(oldRoot.isConnected,false);
      inputs[i]=replacement.querySelector('textarea');
      inputs[i].focus();
      changeHeight(550);
      if(native){
        changeHeight(900);assert.ok(!guarded());
        dismiss();assert.ok(!guarded(),'a delayed dismissal is not an open/close pair for this pane');
        win.dispatchEvent(new win.Event('te2:android-ime-opened'));
      }
      dismiss();
      assert.equal(doc.activeElement,inputs[i]); assert.equal(inputs[i].inputMode,'none');
      assert.ok(guarded());
      const tab=doc.createElement('button');tab.dataset.editorArea='secondary';doc.body.append(tab);tab.focus();
      assert.ok(guarded(),'tab focus does not enable IME');
      for (const cls of ['te2-mobile-second-window-trigger','te2-secondary-editor-collapse']) {
        const control=doc.createElement('button'), glyph=doc.createElement('span');
        control.className=cls;control.append(glyph);doc.body.append(control);
        glyph.dispatchEvent(new win.PointerEvent('pointerdown',{bubbles:true}));control.focus();
        assert.ok(guarded(),cls+' must preserve dismissal, even outside the overlay');
        control.remove();
      }
      inputs[1-i].focus();
      assert.equal(inputs[1-i].inputMode,'none','other editor is already guarded');
      if(i===0) {
        reopenMobileEditorKeyboard(panes[1-i]);
        assert.equal(doc.activeElement,inputs[1-i]);
      } else {
        const outside=doc.createElement('input'); doc.body.append(outside);outside.focus();
      }
      tab.remove();
      assert.ok(!guarded()); assert.equal(inputs[i].inputMode,'text');
    }
    for(const binding of bindings)binding.dispose();
    assert.equal(subscriptions,0);assert.equal(doc.querySelector('button'),null);
  }
  await win.happyDOM.close();
});

test('WBA startup tracing is bounded and does not initiate connections or expose RPC params', async () => {
  const { createEditorWbaRpcTransport } = await importTypeScript('monaco_editor/editor_wba_rpc_transport.ts');
  const socket = new FakeSocket();
  socket.io = new FakeSocket();
  const records = [];
  const transport = createEditorWbaRpcTransport({
    getSocket: () => socket, setTimeoutFn: setTimeout, clearTimeoutFn: clearTimeout,
    onStartupTrace: (phase, detail) => records.push({ phase, ...detail }),
  });
  transport.attachSocket(socket);
  const pending = transport.call('te2.language_catalog', { secret: 'must-not-log' }, { timeoutMs: 5000 });
  socket.io.trigger('open');
  socket.trigger('connect');
  await settlePromises();
  socket.trigger('disconnect', 'transport close');
  await assert.rejects(pending, /disconnected/);
  assert.ok(records.some(x => x.phase === 'manager.open'));
  assert.ok(records.some(x => x.phase === 'rpc.send'));
  for (let i = 0; i < 100; i++) socket.io.trigger('reconnect_attempt', i);
  assert.equal(records.length, 80);
  assert.equal(socket.connectCalls, 0);
  assert.equal(JSON.stringify(records).includes('must-not-log'), false);
});

test('reconnect applies missed preferences to an existing editor with one baseline refresh', async () => {
  const { registerEditorSocketConnectionHandlers } = await importTypeScript(
    'monaco_editor/editor_socket_connection_runtime.ts',
  );
  const handlers = new Map();
  let cached = null;
  let diff = null;
  let plainTransitions = 0;
  const options = [], requests = [];
  const editor = { updateOptions: value => options.push(value), layout() {} };
  const model = { getValue: () => 'same', getLanguageId: () => 'python' };
  const deps = new Proxy({
    rpcNotifications: { onNotification(method, handler) { handlers.set(method, handler); } },
    getCachedPrefs: () => cached, setCachedPrefs: value => { cached = value; },
    ensureEditorWithPrefs: async () => editor,
    getEditor: () => editor, getDiffEditor: () => diff, getModel: () => model,
    getCurrentPath: () => '/workspace/reconnect.py',
    prepareTextmateForDocument: async () => 'python',
    buildMonacoOptionsFromPrefs: value => ({ wordWrap: value.preferences.editor.wordWrap ? 'on' : 'off' }),
    getShowInlineDiffs: () => cached.preferences.editor.showInlineDiffs,
    getShowDraftDiffs: () => false, getShowDraftInsertions: () => false,
    ensurePlainEditorWithPrefs: () => { plainTransitions++; diff = null; },
    requestGitBaselines: value => {
      requests.push(value.reason);
      if (cached.preferences.editor.showInlineDiffs) diff = {};
    },
    wbOpenFileFlow: async () => {}, requestAgentEditDocumentState: async () => {},
  }, { get(target, property) { return property in target ? target[property] : () => {}; } });
  registerEditorSocketConnectionHandlers({ on() {} }, deps);
  const replay = handlers.get('editor.state.ssot');
  for (const enabled of [true, false]) {
    replay({ preferences: { editor: { showInlineDiffs: enabled, wordWrap: enabled } },
      file: { path: '/workspace/reconnect.py', content: 'same', document_revision: 1 } });
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(options, [{ wordWrap: 'on' }, { wordWrap: 'off' }]);
  assert.deepEqual(requests, ['ssot', 'ssot']);
  assert.equal(plainTransitions, 1);
  assert.equal(diff, null);
});

test('a newer empty replay invalidates a document still waiting for its theme', async () => {
  const { registerEditorSocketConnectionHandlers } = await importTypeScript(
    'monaco_editor/editor_socket_connection_runtime.ts',
  );
  const handlers = new Map();
  let releaseTheme;
  const themeReady = new Promise(resolve => { releaseTheme = resolve; });
  const paths = [];
  const cleared = [];
  let snapshots = 0;
  const deps = new Proxy({
    rpcNotifications: { onNotification(method, handler) { handlers.set(method, handler); } },
    onSsotSnapshot() { snapshots++; },
    ensureEditorWithPrefs: () => themeReady,
    setCurrentPath: path => paths.push(path),
    clearActiveModel: reason => cleared.push(reason),
  }, { get(target, property) { return property in target ? target[property] : () => {}; } });
  registerEditorSocketConnectionHandlers({ on() {} }, deps);
  handlers.get('editor.state.ssot')({ file: {
    path: '/old/project/file.py', content: 'old project', document_revision: 10,
  } });
  handlers.get('editor.state.ssot')({ currentPath: null, file: null });
  releaseTheme();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(snapshots, 2);
  assert.deepEqual(paths, []);
  assert.deepEqual(cleared, ['ssot_empty']);
});

test('live SSOT waits for projected grammar before mounting its first Rust model', async () => {
  const { registerEditorSocketConnectionHandlers } = await importTypeScript(
    'monaco_editor/editor_socket_connection_runtime.ts',
  );
  const handlers = new Map();
  const syntax = deferred();
  const order = [];
  let currentPath = null;
  let model = null;
  const deps = new Proxy({
    rpcNotifications: { onNotification(method, handler) { handlers.set(method, handler); } },
    ensureEditorWithPrefs: async () => {},
    getCurrentPath: () => currentPath,
    setCurrentPath: pathValue => { currentPath = pathValue; },
    getModel: () => model,
    setModel: nextModel => { model = nextModel; },
    languageFromPath: () => 'plaintext',
    prepareTextmateForDocument: async pathValue => {
      order.push(`syntax:${pathValue}`);
      return syntax.promise;
    },
    createFileModel: (content, languageId, pathValue) => {
      order.push(`model:${languageId}`);
      return { uri: { toString: () => `file://${pathValue}` }, getValue: () => content, getLanguageId: () => languageId };
    },
    getEditor: () => ({ setModel() {} }),
    getDiffEditor: () => null,
    wbOpenFileFlow: async () => {},
    requestAgentEditDocumentState: async () => {},
  }, { get(target, property) { return property in target ? target[property] : () => {}; } });
  registerEditorSocketConnectionHandlers({ on() {} }, deps);
  handlers.get('editor.state.ssot')({ file: {
    path: '/workspace/lib.rs', content: 'fn main() {}', document_revision: 1,
  } });
  await settlePromises();
  assert.deepEqual(order, ['syntax:/workspace/lib.rs']);
  assert.equal(model, null);
  syntax.resolve('rust');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['syntax:/workspace/lib.rs', 'model:rust']);
  assert.equal(model.getLanguageId(), 'rust');
});

test('a newer SSOT invalidates an older document during grammar preparation', async () => {
  const { registerEditorSocketConnectionHandlers } = await importTypeScript(
    'monaco_editor/editor_socket_connection_runtime.ts',
  );
  const handlers = new Map();
  const oldSyntax = deferred();
  const mounted = [];
  let currentPath = null;
  let model = null;
  const deps = new Proxy({
    rpcNotifications: { onNotification(method, handler) { handlers.set(method, handler); } },
    ensureEditorWithPrefs: async () => {},
    getCurrentPath: () => currentPath,
    setCurrentPath: pathValue => { currentPath = pathValue; },
    getModel: () => model,
    setModel: nextModel => { model = nextModel; },
    languageFromPath: pathValue => pathValue.endsWith('.rs') ? 'plaintext' : 'python',
    prepareTextmateForDocument: pathValue => pathValue.endsWith('.rs') ? oldSyntax.promise : Promise.resolve('python'),
    createFileModel: (content, languageId, pathValue) => {
      mounted.push(pathValue);
      return { uri: { toString: () => `file://${pathValue}` }, getValue: () => content, getLanguageId: () => languageId };
    },
    getEditor: () => ({ setModel() {} }),
    getDiffEditor: () => null,
    wbOpenFileFlow: async () => {},
    requestAgentEditDocumentState: async () => {},
  }, { get(target, property) { return property in target ? target[property] : () => {}; } });
  registerEditorSocketConnectionHandlers({ on() {} }, deps);
  const notify = handlers.get('editor.state.ssot');
  notify({ file: { path: '/workspace/old.rs', content: 'old', document_revision: 1 } });
  await settlePromises();
  notify({ file: { path: '/workspace/new.py', content: 'new', document_revision: 1 } });
  await new Promise(resolve => setImmediate(resolve));
  oldSyntax.resolve('rust');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(mounted, ['/workspace/new.py']);
  assert.equal(currentPath, '/workspace/new.py');
});

test('initial SSOT reveal waits for grammar/model but not WBA completion', async () => {
  const { registerEditorSocketConnectionHandlers } = await importTypeScript('monaco_editor/editor_socket_connection_runtime.ts');
  const handlers = new Map();
  const syntax = deferred();
  const language = deferred();
  const calls = [];
  let model = null;
  const deps = new Proxy({
    rpcNotifications: { onNotification(method, handler) { handlers.set(method, handler); } },
    onSsotSnapshot: hasFile => calls.push(hasFile ? 'pending' : 'empty'),
    onSsotProjectionReady: () => calls.push('visible'),
    ensureEditorWithPrefs: async () => {},
    getCurrentPath: () => '/workspace/reveal.py', getModel: () => model,
    setModel: value => { model = value; },
    prepareTextmateForDocument: () => syntax.promise,
    createFileModel: () => ({ getValue: () => 'text', getLanguageId: () => 'python' }),
    getEditor: () => ({ setModel() { calls.push('attached'); } }), getDiffEditor: () => null,
    wbOpenFileFlow: () => { calls.push('wba'); return language.promise; },
    requestAgentEditDocumentState: async () => {},
  }, { get(target, property) { return property in target ? target[property] : () => {}; } });
  registerEditorSocketConnectionHandlers({ on() {} }, deps);
  handlers.get('editor.state.ssot')({ file: { path: '/workspace/reveal.py', content: 'text', document_revision: 1 } });
  await settlePromises();
  assert.deepEqual(calls, ['pending']);
  syntax.resolve('python');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['pending', 'attached', 'visible', 'wba']);
  language.resolve();
});

test('boot loads grammar catalog even when a live SSOT displaced its boot document', () => {
  const source = fs.readFileSync(path.join(appRoot, 'monaco_editor/m_editor_app.ts'), 'utf8');
  assert.match(source, /ensureDocumentSyntax: async function \(\) \{[\s\S]*?if \(path\) \{[\s\S]*?await prepareTextmateForDocument\(path\);[\s\S]*?\} else \{[\s\S]*?await textmateRuntime\.refreshVscodeGrammarIndex\(\);/);
});
