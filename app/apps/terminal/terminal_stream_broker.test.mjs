import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

import { encodePipeFrame, PipeFrameDecoder } from './terminal_stream_protocol.mjs';
import { requireTerminalNodeModule } from './terminal_node_modules.mjs';

const { Terminal: ReplayTerminal } = requireTerminalNodeModule('@xterm/headless');


test('broker restores parsed PTY state at a reconnect sequence boundary', { timeout: 12_000 }, async () => {
  const brokerEntry = process.env.TERMINAL_STREAM_BROKER_ENTRY || './terminal_stream_broker.mjs';
  const child = spawn(process.execPath, [brokerEntry], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      TERM: 'tmux-256color',
      TERMINAL_STREAM_PROTOCOL: 'msgpack-v1',
      TERMINAL_STREAM_COLS: '90',
      TERMINAL_STREAM_ROWS: '30',
      TERMINAL_STREAM_SCROLLBACK: '5000',
      TERMINAL_STREAM_CWD: process.cwd(),
      TERMINAL_STREAM_SHELL_CMD_JSON: JSON.stringify(['sh', '-i']),
      TERMINAL_STREAM_SHELL_ENV_JSON: JSON.stringify({ PROFILE_TEST: '$HOME literal' }),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const decoder = new PipeFrameDecoder();
  let markerSequence = 0;
  let requestedReconnect = false;
  let passed = false;
  let output = '';
  let stderr = '';

  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  child.stdout.on('data', (chunk) => {
    for (const message of decoder.push(chunk)) {
      if (message.type === 'ready') {
        child.stdin.write(encodePipeFrame({
          type: 'attach',
          request_id: 'first',
          cols: 90,
          rows: 30,
        }));
      } else if (message.type === 'checkpoint' && message.request_id === 'first') {
        child.stdin.write(encodePipeFrame({
          type: 'input',
          data: Buffer.from("printf '\\033[?1002h\\033[?1006h__TE2_SMOKE__:%s:%s\\n' \"$TERM\" \"$PROFILE_TEST\"\n"),
        }));
      } else if (message.type === 'output') {
        output += Buffer.from(message.data).toString('utf8');
        if (!requestedReconnect && output.includes('__TE2_SMOKE__:xterm-256color:$HOME literal')) {
          markerSequence = message.sequence;
          requestedReconnect = true;
          child.stdin.write(encodePipeFrame({
            type: 'attach',
            request_id: 'second',
            cols: 90,
            rows: 30,
          }));
        }
      } else if (message.type === 'checkpoint' && message.request_id === 'second') {
        const state = Buffer.from(message.state).toString('utf8');
        assert.match(state, /__TE2_SMOKE__/);
        assert.match(state, /__TE2_SMOKE__:xterm-256color/);
        assert.ok(state.includes('\x1b[?1002h'));
        assert.ok(state.includes('\x1b[?1006h'));
        assert.ok(message.sequence >= markerSequence);
        const replay = new ReplayTerminal({ cols: message.cols, rows: message.rows, allowProposedApi: true });
        replay.write(state, () => {
          assert.equal(replay.modes.mouseTrackingMode, 'drag');
          assert.equal(replay._core.coreMouseService.activeEncoding, 'SGR');
          replay.dispose();
          child.stdin.write(encodePipeFrame({ type: 'input', data: Buffer.from('exit 7\n') }));
        });
      } else if (message.type === 'exit') {
        assert.equal(message.exit_code, 7);
        assert.ok(message.sequence > markerSequence);
        passed = true;
      }
    }
  });

  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        if (!passed) {
          reject(new Error(`broker exited early code=${code} signal=${signal}: ${stderr}`));
          return;
        }
        resolve();
      });
    });
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }
});

test('headless parser answers split CPR once with two attachments and preserves user input', { timeout: 10000 }, async () => {
  const probe = String.raw`
import os, select, tty
tty.setraw(0)
os.write(1, b'READY')
assert os.read(0, 1) == b'g'
os.write(1, b'\x1b[4;9H\x1b[6')
import time
time.sleep(.05)
os.write(1, b'n\x1b[?6n\x1b[5n')
data = b''
while select.select([0], [], [], .6)[0]:
    data += os.read(0, 1024)
assert data == b'\x1b[4;9R\x1b[?4;9R', repr(data)
os.write(1, b'PASTE')
assert os.read(0, 128) == b'\x1b[8;2R'
os.write(1, b'PASSED')
`;
  const child = spawn(process.execPath, ['./terminal_stream_broker.mjs'], {
    env: { ...process.env, TERMINAL_STREAM_SHELL_CMD_JSON: JSON.stringify(['python3', '-c', probe]) },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const decoder = new PipeFrameDecoder();
  const send = frame => child.stdin.write(encodePipeFrame(frame));
  let output = '';
  let attached = 0;
  let started = false;
  let pasted = false;
  try {
    for await (const chunk of child.stdout) {
      for (const frame of decoder.push(chunk)) {
        if (frame.type === 'ready') {
          for (const request_id of ['a', 'b']) send({type:'attach', request_id});
        } else if (frame.type === 'checkpoint') {
          assert.equal(frame.broker_cpr, true);
          attached++;
        } else if (frame.type === 'output') {
          output += Buffer.from(frame.data).toString();
        }
        if (!started && attached === 2 && output.includes('READY')) {
          started = true;
          send({type:'input', data:Buffer.from('g')});
        }
        if (!pasted && output.includes('PASTE')) {
          pasted = true;
          send({type:'input', data:Buffer.from('\x1b[8;2R')});
        }
      }
    }
    assert.match(output, /PASSED/);
  } finally {
    child.kill();
  }
});

test('direct clients get ordered checkpoints and shared output without pipe copies',
  { timeout: 12000, skip: process.platform === 'win32' }, async t => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { once, on } = await import('node:events');
    const { encode, decode } = requireTerminalNodeModule('@msgpack/msgpack');
    const WebSocket = requireTerminalNodeModule('ws');
    const dir = mkdtempSync(join(tmpdir(), 'terminal-test-'));
    const path = join(dir, 'broker.sock');
    const child = spawn(process.execPath, ['./terminal_stream_broker.mjs'], {
      env: { ...process.env, TERMINAL_STREAM_SOCKET: path,
        TERMINAL_STREAM_SHELL_CMD_JSON: JSON.stringify(['sh', '-i']) }
    });
    const sockets = [];
    t.after(() => {
      for (const ws of sockets) ws.terminate();
      child.kill();
      rmSync(dir, { recursive: true, force: true });
    });
    const frames = [];
    const decoder = new PipeFrameDecoder();
    child.stdout.on('data', chunk => frames.push(...decoder.push(chunk)));
    while (!frames.some(frame => frame.type === 'ready')) await once(child.stdout, 'data');
    async function attach(id) {
      const ws = new WebSocket('ws+unix:' + path + ':/terminal/test');
      sockets.push(ws);
      const messages = on(ws, 'message');
      const next = async () => decode((await messages.next()).value[0]);
      await once(ws, 'open');
      ws.send(encode({ type: 'attach', shell_id: id, request_id: 'same', cols: 90, rows: 25 }));
      return { ws, next, checkpoint: await next() };
    }
    assert.equal((await attach('other')).checkpoint.fatal, true);
    const a = await attach('test');
    const b = await attach('test');
    for (const client of [a,b]) {
      assert.equal(client.checkpoint.type, 'checkpoint');
      assert.equal(client.checkpoint.broker_cpr, true);
      assert.equal(client.checkpoint.shell_id, 'test');
    }
    a.ws.send(encode({ type: 'input', data: Buffer.from("printf 'CHECK%s\\n' POINT\n") }));
    for (const client of [a,b]) {
      let text = '';
      let seq = client.checkpoint.sequence;
      while (!text.includes('CHECKPOINT')) {
        const frame = await client.next();
        assert.equal(frame.type, 'output');
        assert.equal(frame.sequence, ++seq);
        text += Buffer.from(frame.data).toString();
      }
    }
    a.ws.close();
    const reconnect = await attach('test');
    assert.match(Buffer.from(reconnect.checkpoint.state).toString(), /CHECKPOINT/);
    assert.ok(!frames.some(frame => frame.type === 'output'));
  });
