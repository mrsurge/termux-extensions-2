import { Projection } from './terminal_projection.mjs';
import process from 'node:process';
import { createServer } from 'node:http';
import { realpathSync } from 'node:fs';
import {
  asBytes,
  encodePipeFrame,
  isRecord,
  PipeFrameDecoder,
  MAX_TERMINAL_FRAME_BYTES,
  TERMINAL_STREAM_CODEC,
} from './terminal_stream_protocol.mjs';
import { requireTerminalNodeModule } from './terminal_node_modules.mjs';

const nodePty = requireTerminalNodeModule('node-pty');
const headlessModule = requireTerminalNodeModule('@xterm/headless');
const serializeModule = requireTerminalNodeModule('@xterm/addon-serialize');
const HeadlessTerminal = headlessModule.Terminal || headlessModule.default?.Terminal;
const SerializeAddon = serializeModule.SerializeAddon || serializeModule.default?.SerializeAddon;
if (!HeadlessTerminal || !SerializeAddon) {
  throw new Error('Terminal Node runtime did not expose the expected xterm constructors');
}

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const DEFAULT_SCROLLBACK = 5000;
const DEFAULT_TERM = 'xterm-256color';

function logError(message, error) {
  if (error) {
    console.error(`[terminal_stream_broker] ${message}`, error);
  } else {
    console.error(`[terminal_stream_broker] ${message}`);
  }
}

function parsePositiveInt(raw, fallback) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function resolveInnerShellCommand() {
  const envJson = process.env.TERMINAL_STREAM_SHELL_CMD_JSON;
  if (envJson) {
    try {
      const parsed = JSON.parse(envJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((part) => String(part));
      }
    } catch (error) {
      logError('failed to parse TERMINAL_STREAM_SHELL_CMD_JSON', error);
    }
  }

  const sep = process.argv.indexOf('--');
  if (sep >= 0 && process.argv.length > sep + 1) {
    return process.argv.slice(sep + 1).map((part) => String(part));
  }
  return ['sh', '-i'];
}

function writeHeadless(terminal, data) {
  return new Promise((resolve) => {
    terminal.write(data, resolve);
  });
}

const configuredProtocol = String(process.env.TERMINAL_STREAM_PROTOCOL || TERMINAL_STREAM_CODEC);
if (configuredProtocol !== TERMINAL_STREAM_CODEC) {
  throw new Error(`unsupported terminal stream protocol: ${configuredProtocol}`);
}

const shellCmd = resolveInnerShellCommand();
const [file, ...args] = shellCmd;
const cwd = process.env.TERMINAL_STREAM_CWD || process.cwd();
let cols = parsePositiveInt(process.env.TERMINAL_STREAM_COLS, DEFAULT_COLS);
let rows = parsePositiveInt(process.env.TERMINAL_STREAM_ROWS, DEFAULT_ROWS);
const scrollback = parsePositiveInt(process.env.TERMINAL_STREAM_SCROLLBACK, DEFAULT_SCROLLBACK);
// This PTY is served by xterm.js, not the terminal (e.g. tmux) hosting TE2.
const termName = DEFAULT_TERM;
const env = { ...process.env, TERM: termName, COLORTERM: 'truecolor' };
if (env.TERMINAL_STREAM_CHILD_PATH !== undefined) env.PATH = env.TERMINAL_STREAM_CHILD_PATH;
if (env.VIRTUAL_ENV && env.TERMINAL_STREAM_WORKER_PREFIX) {
  // An independently activated user environment is not ours to deactivate.
  let ours = env.VIRTUAL_ENV === env.TERMINAL_STREAM_WORKER_PREFIX;
  if (!ours) {
    try { ours = realpathSync(env.VIRTUAL_ENV) === realpathSync(env.TERMINAL_STREAM_WORKER_PREFIX); }
    catch { /* A stale or unrelated activation marker is not proof of ownership. */ }
  }
  if (ours) {
    delete env.VIRTUAL_ENV;
    delete env.VIRTUAL_ENV_PROMPT;
    delete env._OLD_VIRTUAL_PATH;
    delete env._OLD_VIRTUAL_PS1;
    delete env._OLD_VIRTUAL_PYTHONHOME;
  }
}
for (const key of Object.keys(env)) {
  if (key.startsWith('TERMINAL_STREAM_') || key === 'TE2_TERMINAL_LAUNCH_ID') delete env[key];
}

const stateTerminal = new HeadlessTerminal({
  cols,
  rows,
  scrollback,
  convertEol: true,
  allowProposedApi: true,
});
const serializeAddon = new SerializeAddon();
stateTerminal.loadAddon(serializeAddon);

const pty = nodePty.spawn(file, args, {
  name: termName,
  cols,
  rows,
  cwd,
  env: { ...env, ...JSON.parse(process.env.TERMINAL_STREAM_SHELL_ENV_JSON || '{}') },
});

let closed = false;

// Answer CPR at the parser's position in the output stream, before a slow
// display can report a cursor from a superseded grid. Other terminal replies
// remain client-owned. Never filter PTY input by its byte pattern.
stateTerminal.onData(data => {
  if (!closed && /^\x1b\[\??\d+;\d+R$/.test(data)) pty.write(data);
});

const inputDecoder = new PipeFrameDecoder();
let sequence = 0;
let operationQueue = Promise.resolve();
let outputQueue = Promise.resolve();

const endpoint = process.env.TERMINAL_STREAM_SOCKET;
const clients = new Set();
const projections = new Map();
let pending;
function publish(socket, view, force = false) {
  const frame = view.project(stateTerminal, force);
  if (frame) deliver(socket, encode(frame));
}
function invalidate() {
  if (!projections.size || pending) return;
  // Fold adjacent PTY chunks into a single projection after parsing.
  pending = setTimeout(() => {
    pending = undefined;
    enqueueOperation('projection', () => {
      if (closed || stateTerminal._core.coreService.decPrivateModes.synchronizedOutput) return;
      for (const [socket, view] of projections) publish(socket, view);
    });
  }, 16);
}
const { encode, decode } = requireTerminalNodeModule('@msgpack/msgpack');
let pipeAttached = !endpoint;
let listener;

function deliver(socket, bytes) {
  if (socket.readyState !== socket.OPEN) return;
  // Never stall the PTY or other viewers on a slow client. Reconnects
  // restore state from the headless parser at a new sequence boundary.
  if (bytes.length > MAX_TERMINAL_FRAME_BYTES ||
      socket.bufferedAmount + bytes.length > MAX_TERMINAL_FRAME_BYTES) {
    socket.terminate();
    return;
  }
  socket.send(bytes, { binary: true }, error => {
    if (error) socket.terminate();
  });
}

function acceptClient(socket, request) {
  const shellId = /^\/terminal\/([a-zA-Z0-9_-]+)$/.exec(request.url)?.[1];
  if (!shellId || closed) return socket.terminate();
  const timer = setTimeout(() => socket.terminate(), 10000);
  socket.on('close', () => {
    clearTimeout(timer);
    clients.delete(socket);
    projections.delete(socket);
  });
  socket.on('error', () => socket.terminate());
  socket.on('message', (bytes, binary) => {
    // One inbound command per connection in the shared ordered queue.
    socket.pause();
    enqueueOperation('websocket command', async () => {
      if (closed || socket.readyState !== socket.OPEN) return;
      try {
        if (!binary) throw Error('Expected binary MessagePack');
        const message = decode(bytes);
        if (!isRecord(message)) throw Error('Invalid terminal message');
        const attaching = !clients.has(socket);
        if (attaching) {
          if (message.type !== 'attach' || message.shell_id !== shellId ||
              typeof message.request_id !== 'string' || !message.request_id.trim()) {
            throw Error('Expected matching shell attach');
          }
        } else if (!['input', 'resize', 'ping', 'destroy', 'viewport'].includes(message.type)) {
          throw Error('Unsupported terminal command');
        }
        if (message.type === 'input' && !asBytes(message.data)) throw Error('Expected binary input');
        if (attaching || message.type === 'resize') {
          for (const size of [message.cols, message.rows]) {
            if (size !== undefined && (!Number.isSafeInteger(size) || size < 1 || size > 4096))
              throw Error('Invalid terminal dimensions');
          }
        }
        // PTY output and attaches share operationQueue. Nothing can advance
        // sequence between serialization, enqueueing the checkpoint and join.
        if (attaching && message.projection === 1) {
          resizeTerminal(message.cols, message.rows);
          const view = new Projection();
          publish(socket, view, true);
          projections.set(socket, view);
        } else if (message.type === 'viewport') {
          const view = projections.get(socket);
          if (!view || !Number.isSafeInteger(message.delta)) throw Error('Invalid viewport');
          view.offset = message.delta ? view.offset + message.delta : 0;
          publish(socket, view);
        } else await handleControlMessage(message, reply => {
          if (attaching) reply.shell_id = shellId;
          deliver(socket, encode(reply));
        });
        if (attaching && socket.readyState === socket.OPEN) {
          clearTimeout(timer);
          clients.add(socket);
        }
      } catch (error) {
        const fatal = !clients.has(socket);
        deliver(socket, encode({ type: 'error', code: fatal ? 'invalid_attach' : 'invalid_message',
          message: error.message, fatal }));
        if (fatal) socket.close(1008);
      }
    }).finally(() => socket.resume());
  });
}

if (endpoint) {
  const { WebSocketServer } = requireTerminalNodeModule('ws');
  listener = createServer((_req, res) => res.writeHead(404).end());
  const server = new WebSocketServer({ server: listener, maxPayload: MAX_TERMINAL_FRAME_BYTES,
    perMessageDeflate: false });
  server.on('connection', acceptClient);
  server.on('error', error => logError('terminal listener failed', error));
  listener.on('error', error => {
    pipeAttached = true;
    logError('using pipe transport', error);
  });
  listener.listen(endpoint);
}

function sendFrame(message) {
  if (clients.size && ['output', 'exit', 'error'].includes(message.type)) {
    let bytes;
    for (const socket of clients) {
      if (message.type === 'output' && projections.has(socket)) continue;
      deliver(socket, bytes ??= encode(message));
    }
  }
  if (!pipeAttached && message.type === 'output') return;

  const frame = encodePipeFrame(message);
  outputQueue = outputQueue.then(() => new Promise((resolve, reject) => {
    process.stdout.write(frame, (error) => {
      if (error) reject(error);
      else resolve();
    });
  }));
  return outputQueue;
}

function enqueueOperation(label, operation) {
  operationQueue = operationQueue
    .then(operation)
    .catch(async (error) => {
      logError(`${label} failed`, error);
      try {
        await sendFrame({
          type: 'error',
          code: 'worker_operation_failed',
          message: error instanceof Error ? error.message : String(error),
          fatal: false,
        });
      } catch (sendError) {
        logError('failed to send worker error', sendError);
      }
    });
  return operationQueue;
}

function resizeTerminal(nextCols, nextRows) {
  const width = parsePositiveInt(nextCols, cols);
  const height = parsePositiveInt(nextRows, rows);
  if (width === cols && height === rows) return;
  pty.resize(width, height);
  stateTerminal.resize(width, height);
  cols = width;
  rows = height;
  invalidate();
}

async function handleControlMessage(message, respond = sendFrame) {
  if (!isRecord(message)) {
    return;
  }
  const type = String(message.type || '');

  if (type === 'attach') {
    const requestId = String(message.request_id || '');
    if (!requestId) {
      throw new Error('attach requires request_id');
    }
    if (message.cols !== undefined || message.rows !== undefined) {
      resizeTerminal(message.cols, message.rows);
    }
    // SerializeAddon restores tracking protocol but omits its encoding. Keep
    // this adapter beside the pinned headless runtime rather than guessing in
    // the browser from a TUI's name or mouse tracking mode.
    const mouseEncoding = stateTerminal._core.coreMouseService.activeEncoding;
    if (!['DEFAULT', 'SGR', 'SGR_PIXELS'].includes(mouseEncoding)) {
      throw new Error(`Unsupported terminal mouse encoding: ${mouseEncoding}`);
    }
    const encodingState = '\x1b[?1006l\x1b[?1016l'
      + (mouseEncoding === 'SGR' ? '\x1b[?1006h' : mouseEncoding === 'SGR_PIXELS' ? '\x1b[?1016h' : '');
    const checkpointState = serializeAddon.serialize({ scrollback }) + encodingState;
    await respond({
      type: 'checkpoint',
      broker_cpr: true,
      request_id: requestId,
      sequence,
      cols,
      rows,
      scrollback,
      state: Buffer.from(checkpointState, 'utf8'),
    });
    return;
  }

  if (type === 'input') {
    const data = asBytes(message.data);
    if (!data || data.byteLength === 0) {
      return;
    }
    pty.write(Buffer.from(data));
    return;
  }

  if (type === 'resize') {
    resizeTerminal(message.cols, message.rows);
    return;
  }

  if (type === 'ping') {
    await respond({ type: 'pong', request_id: String(message.request_id || '') });
    return;
  }

  if (type === 'destroy') {
    pty.kill();
    return;
  }

  throw new Error(`unsupported terminal message type: ${type || '<empty>'}`);
}

pty.onData((data) => {
  enqueueOperation('pty output', async () => {
    if (closed) return;
    sequence += 1;
    const base = stateTerminal.buffer.active.baseY;
    await writeHeadless(stateTerminal, data);
    for (const view of projections.values()) {
      if (view.offset) view.offset += Math.max(0, stateTerminal.buffer.active.baseY - base);
    }
    invalidate();
    await sendFrame({
      type: 'output',
      sequence,
      data: Buffer.from(data, 'utf8'),
    });
  });
});

pty.onExit(({ exitCode, signal }) => {
  enqueueOperation('pty exit', async () => {
    if (closed) return;
    for (const [socket, view] of projections) publish(socket, view);
    closed = true;
    sequence += 1;
    listener?.close();
    await sendFrame({
      type: 'exit',
      sequence,
      exit_code: typeof exitCode === 'number' ? exitCode : null,
      reason: signal ? `signal:${signal}` : 'exited',
    }).catch(error => logError('exit pipe unavailable', error));
    for (const socket of clients) socket.close(1000);
    if (clients.size) {
      await Promise.race([
        Promise.all([...clients].map(socket => new Promise(resolve => socket.once('close', resolve)))),
        new Promise(resolve => setTimeout(resolve, 500)),
      ]);
    }
    stateTerminal.dispose();
    await outputQueue.catch(() => {});
    process.exit(typeof exitCode === 'number' ? exitCode : 0);
  });
});

process.stdin.on('data', (chunk) => {
  let messages;
  try {
    messages = inputDecoder.push(chunk);
  } catch (error) {
    logError('invalid framed MessagePack input', error);
    pty.kill();
    return;
  }
  for (const message of messages) {
    enqueueOperation('control message', () => {
      if (message.type === 'attach') pipeAttached = true;
      if (message.type === 'detach_pipe') {
        pipeAttached = false;
        return;
      }
      return handleControlMessage(message);
    });
  }
});

process.stdin.on('end', () => {
  if (!closed) {
    pty.kill();
  }
});

process.stdout.on('error', (error) => {
  logError('stdout pipe failed', error);
  if (!closed) {
    pty.kill();
  }
});

for (const signalName of ['SIGINT', 'SIGTERM']) {
  process.on(signalName, () => {
    if (!closed) {
      pty.kill();
    }
  });
}

enqueueOperation('ready frame', () => sendFrame({
  type: 'ready',
  protocol: TERMINAL_STREAM_CODEC,
  pid: pty.pid,
  cols,
  rows,
  scrollback,
  shell: shellCmd,
  cwd,
}));
