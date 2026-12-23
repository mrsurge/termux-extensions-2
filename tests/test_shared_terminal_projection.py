from __future__ import annotations

import asyncio
import json
from contextlib import contextmanager
from pathlib import Path
import subprocess
import sys

import pytest

from app.libs.terminal_runtime.screen_projection import TerminalScreenProjectionRegistry


class Reader:
    def __init__(self, content: bytes) -> None:
        self.content = content
        self.identity = (1, 1)
        self.size = len(content)
        self.offset = 0
        self.closed = False

    def seek(self, offset: int) -> None:
        self.offset = offset

    def read(self, limit: int) -> bytes:
        result = self.content[self.offset:self.offset + limit]
        self.offset += len(result)
        return result

    def close(self) -> None:
        self.closed = True


def test_registries_have_independent_readers_and_state():
    readers = []
    def opener(content):
        @contextmanager
        def open_log(path):
            reader = Reader(content)
            readers.append(reader)
            try:
                yield reader
            finally:
                reader.close()
        return open_log

    async def run():
        first = TerminalScreenProjectionRegistry(log_opener=opener(b'first'))
        second = TerminalScreenProjectionRegistry(log_opener=opener(b'second'))
        a, b = await asyncio.gather(first.checkpoint('same-id', Path('opaque')),
                                    second.checkpoint('same-id', Path('opaque')))
        assert a.output_offset == 5 and b.output_offset == 6
        assert 'first' in a.ansi and 'second' in b.ansi
        await first.discard('same-id')
        assert await first.consume_growth('same-id') is None
        assert await second.consume_growth('same-id') is not None
    asyncio.run(run())
    assert readers and all(reader.closed for reader in readers)


def test_reader_failure_propagates_without_disk_fallback():
    @contextmanager
    def fail(path):
        raise OSError('owned reader failed')
        yield  # pragma: no cover

    async def run():
        registry = TerminalScreenProjectionRegistry(log_opener=fail)
        with pytest.raises(OSError, match='owned reader failed'):
            await registry.checkpoint('shell', Path('not-a-real-path'))
    asyncio.run(run())


def test_checkpoint_preserves_truecolor_foreground_and_background():
    content = b'\x1b[38;2;17;83;149;48;2;201;37;119mRGB\x1b[0m'
    @contextmanager
    def open_log(path):
        yield Reader(content)
    async def run():
        registry = TerminalScreenProjectionRegistry(log_opener=open_log)
        checkpoint = await registry.checkpoint('rgb', Path('opaque'))
        assert '38;2;17;83;149' in checkpoint.ansi
        assert '48;2;201;37;119' in checkpoint.ansi
        await registry.discard('rgb')
    asyncio.run(run())


def test_checkpoint_restores_tui_mouse_paste_and_alternate_buffer_modes():
    content = b'\x1b[?1049h\x1b[?1002h\x1b[?1006h\x1b[?2004h\x1b[?1hNVIM'
    @contextmanager
    def open_log(path):
        yield Reader(content)
    async def run():
        registry = TerminalScreenProjectionRegistry(log_opener=open_log)
        checkpoint = await registry.checkpoint('tui', Path('opaque'))
        for sequence in ('\x1b[?1049h', '\x1b[?1002h', '\x1b[?1006h', '\x1b[?2004h', '\x1b[?1h'):
            assert sequence in checkpoint.ansi
        result = subprocess.run(['node', '-e', '''
const fs = require('node:fs');
globalThis.window = globalThis;
const { Terminal } = require('./app/apps/terminal/node_modules/@xterm/headless');
const term = new Terminal({cols:80,rows:24,allowProposedApi:true});
term.write(fs.readFileSync(0), () => {
  console.log(JSON.stringify({modes:term.modes, buffer:term.buffer.active.type,
    encoding:term._core.coreMouseService.activeEncoding}));
  term.dispose();
});
'''], input=checkpoint.ansi, text=True, capture_output=True, timeout=10)
        assert result.returncode == 0, result.stderr
        replay = json.loads(result.stdout)
        assert replay['modes']['mouseTrackingMode'] == 'drag'
        assert replay['modes']['bracketedPasteMode'] is True
        assert replay['modes']['applicationCursorKeysMode'] is True
        assert replay['encoding'] == 'SGR'
        assert replay['buffer'] == 'alternate'
        await registry.discard('tui')
    asyncio.run(run())


def test_shared_import_has_no_app_or_parser_dependency():
    result = subprocess.run([sys.executable, '-B', '-c', '''
import sys
from app.libs.terminal_runtime.screen_projection import TerminalScreenProjectionRegistry
assert not any(name.startswith('app.apps.code_te2') for name in sys.modules)
assert 'app.libs.terminal_runtime.pyte_parser' not in sys.modules
assert 'pyte' not in sys.modules
'''], capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stderr


def test_resize_leaves_unread_terminal_bytes_for_next_delivery():
    content = bytearray(b"abc")

    @contextmanager
    def open_log(path):
        yield Reader(bytes(content))

    async def run():
        registry = TerminalScreenProjectionRegistry(log_opener=open_log)
        checkpoint = await registry.checkpoint("shell", Path("opaque"))
        assert checkpoint.output_offset == 3
        content.extend(b"x" * 17)
        for width in (90, 100, 80):
            assert not await registry.resize("shell", width, 24)
        content.extend(b"end")
        growth = await registry.consume_growth("shell")
        assert growth is not None and not growth.reset
        assert [(d.start_offset, d.end_offset, d.data) for d in growth.deltas] == [
            (3, 23, b"x" * 17 + b"end")
        ]
        repeated = await registry.consume_growth("shell")
        assert repeated is not None and not repeated.deltas

    asyncio.run(run())


@pytest.mark.parametrize("change", ["truncation", "replacement", "removal"])
def test_resize_detects_log_reset(change):
    current = Reader(b"original")

    @contextmanager
    def open_log(path):
        yield current

    async def run():
        nonlocal current
        registry = TerminalScreenProjectionRegistry(log_opener=open_log)
        await registry.checkpoint("shell", Path("opaque"))
        if change == "replacement":
            current = Reader(b"replacement")
            current.identity = (1, 2)
        elif change == "removal":
            current = None
        else:
            current = Reader(b"new")
        assert await registry.resize("shell", 90, 30)
        growth = await registry.consume_growth("shell")
        assert growth is not None and not growth.deltas
        checkpoint = await registry.checkpoint("shell", Path("opaque"), columns=90, lines=30)
        assert checkpoint.output_offset == (current.size if current else 0)

    asyncio.run(run())


def test_live_cursor_reports_follow_resize_and_never_replay(tmp_path):
    from app.apps.file_explorer.terminal_projection import CheckpointProjection
    from app.apps.file_explorer.terminal_log_io import open_log

    async def run():
        path = tmp_path / 'output.raw'
        path.write_bytes(b'\x1b[6n\x1b[4;8H')
        drawer = TerminalScreenProjectionRegistry(log_opener=open_log)
        explorer = CheckpointProjection()
        for registry in (drawer, explorer.registry):
            if registry is drawer:
                await registry.checkpoint('a', path)
            else:
                await explorer.checkpoint('a', path, path.stat().st_size, 80, 24)

        async def append(data, expected):
            with path.open('ab') as out:
                out.write(data)
            end = path.stat().st_size
            for reply in (expected, ''):
                growth = await drawer.consume_growth('a')
                assert growth is not None and ''.join(growth.cursor_reports) == reply
                assert await explorer.live_reports('a', end) == reply

        await append(b'\x1b[6', '')
        await append(b'n\x1b[?6n\x1b[5n', '\x1b[4;8R\x1b[?4;8R')
        for registry in (drawer, explorer.registry):
            assert not await registry.resize('a', 100, 40)
        await append(b'\x1b[39;96H\x1b[6n', '\x1b[39;96R')
        await drawer.checkpoint('a', path, columns=100, lines=40)
        await explorer.checkpoint('a', path, path.stat().st_size, 100, 40)
        await append(b'\x1b[6n', '\x1b[39;96R')
        await append(b'\x1b[3;30r\x1b[?6h\x1b[5;7H\x1b[6n', '\x1b[5;7R')
    asyncio.run(run())


@pytest.mark.parametrize("clients", [1, 2])
def test_drawer_cursor_replies_precede_fanout_once_per_shell(tmp_path, clients):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, Mock, patch
    from app.apps.code_te2 import terminal_backend as editor
    from app.apps.file_explorer.tab_service import TabService
    from app.apps.file_explorer.terminal_log_io import open_log
    from app.apps.file_explorer.terminal_projection import CheckpointProjection
    from app.apps.file_explorer.terminal_service import TerminalService

    async def run():
        path = tmp_path / 'output.raw'
        path.write_bytes(b'\x1b[6n')
        registry = TerminalScreenProjectionRegistry(log_opener=open_log)
        projection = CheckpointProjection()
        for _ in range(clients):
            await registry.checkpoint('shell', path)
            await projection.checkpoint('shell', path, path.stat().st_size, 80, 24)
        manager = SimpleNamespace(write_to_pty=AsyncMock())
        session = SimpleNamespace(projection=projection, send=AsyncMock())
        terminals = object.__new__(TerminalService)
        terminals.brokers = SimpleNamespace(sessions={'shell': session})
        streams = [SimpleNamespace(shell_id='shell', tab_id='tab', put=Mock()) for _ in range(clients)]
        service = SimpleNamespace(lock=asyncio.Lock(), terminals=terminals, streams=streams,
                                  store=SimpleNamespace(snapshot=lambda: [{'shellId':'shell','id':'tab'}]))
        with path.open('ab') as out:
            out.write(b'\x1b[9;11H\x1b[6n')
        with patch.object(editor, 'terminal_screen_projections', registry), \
             patch.object(editor, '_terminal_output_locks', {}), \
             patch.object(editor, '_get_terminal_manager', AsyncMock(return_value=manager)), \
             patch.object(editor, '_emit_terminal_to_shell', AsyncMock()) as emit:
            await editor._forward_terminal_fws_chunk('shell', '')
            await editor._forward_terminal_fws_chunk('shell', '')
            manager.write_to_pty.assert_awaited_once_with('shell', '\x1b[9;11R')
            emit.assert_awaited_once()
        await TabService.broker_event(service, 'shell', {'type':'output','endOffset':path.stat().st_size})
        session.send.assert_awaited_once_with({'type':'input','cursorReply':True,'data':b'\x1b[9;11R'})
        for stream in streams:
            stream.put.assert_called_once()
    asyncio.run(run())
