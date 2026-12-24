# pyright: reportMissingTypeStubs=false
from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Awaitable, Callable, Mapping, Sequence
from contextlib import suppress
from dataclasses import dataclass, field
import json
import logging
import os
from pathlib import Path
import re
import shlex
from app.libs.system_shell import system_shell_command
import sys
import time
from typing import Literal, Protocol, Self, TypeAlias, cast
from urllib import request as urllib_request
from urllib.parse import quote, urlencode
import uuid

from starlette.exceptions import HTTPException
from starlette.websockets import WebSocket, WebSocketDisconnect
from app.libs.pipe_protocol import PipeEnvelope

from .request_dtos import CreateShellRequest, ShellInputRequest, ShellResizeRequest, ShellActionRequest, decode_request
from .profiles import current_project_default, launch_profile

from framework_shells import get_manager as _manager
from framework_shells.orchestrator import Orchestrator

from .terminal_stream_protocol import (
    TERMINAL_STREAM_CODEC,
    PipeFrameDecoder,
    encode_pipe_message,
    pack_message,
    unpack_message,
)
from .node_runtime import NodeRuntimeError, broker_executable, ensure_terminal_node_runtime

APP_ID = str(os.environ.get("TE_APP_ID") or "terminal").strip() or "terminal"
APP_BASE_URL = "/app/terminal"
SIDEBAR_TOKEN_ID = "terminal"
SHELLSPEC_DIR = Path(__file__).resolve().parent / "shellspec"
SHELLSPEC_REF = "node_terminal_stream.yaml#terminal-stream"
BROKER_ENTRY = Path(__file__).resolve().parent / "terminal_stream_broker.mjs"
LABEL_PREFIX = "terminal-stream"
LEGACY_LABEL_PREFIXES = ("terminal-testing-stream",)
MAX_CATCHUP_FRAMES = 4096
DEFAULT_COLS = 80
DEFAULT_ROWS = 24
DEFAULT_SCROLLBACK = 5000

log = logging.getLogger("terminal_backend")


def te2_pipe_dispatch(envelope: PipeEnvelope) -> None:
    """Outbound-only app service client; no inbound methods are exported."""
    return None


class _ReadableHttpResponse(Protocol):
    def __enter__(self) -> Self: ...

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc_value: BaseException | None,
        traceback: object | None,
    ) -> None: ...

    def read(self, amount: int | None = None) -> bytes: ...


def _framework_url() -> str:
    explicit = str(os.environ.get("TE_FRAMEWORK_URL") or "").strip()
    if explicit:
        return explicit.rstrip("/")
    port = str(os.environ.get("TE_PORT") or "8089").strip() or "8089"
    return f"http://127.0.0.1:{port}"


def _post_serving_readiness() -> None:
    body = {
        "app_id": APP_ID,
        "status": "ready",
        "phase": "serving",
        "source": "terminal_backend",
    }
    endpoint = f"{_framework_url()}/api/apps/{quote(APP_ID, safe='')}/readiness"
    req = urllib_request.Request(
        endpoint,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    response = cast(_ReadableHttpResponse, urllib_request.urlopen(req, timeout=5))
    with response as readable:
        _ = readable.read()


async def te2_app_backend_serving() -> None:
    from .terminal_lifecycle import start_terminal_lifecycle

    start_terminal_lifecycle()
    try:
        await asyncio.to_thread(_post_serving_readiness)
    except Exception as exc:
        print(f"[terminal] readiness post failed: {exc}", flush=True)


async def _call_sidebar_rpc(
    method: str,
    params: dict[str, object] | None = None,
    *,
    timeout: float = 5.0,
) -> dict[str, object]:
    from app.libs.sidebar_rpc import call_sidebar_rpc

    return await call_sidebar_rpc(APP_ID, method, params or {}, timeout=timeout)


JsonObject = dict[str, object]
TerminalConnectionState: TypeAlias = Literal["catching_up", "live"]


class ShellRecordProtocol(Protocol):
    id: str
    label: str | None
    pid: int | None
    status: str | None
    exit_code: int | None
    stdout_log: str
    env_overrides: dict[str, str]


class OutputSubscriptionProtocol(Protocol):
    async def get(self) -> bytes | bytearray | None: ...


class PipeStdinProtocol(Protocol):
    def is_closing(self) -> bool: ...
    def write(self, data: bytes) -> None: ...
    async def drain(self) -> None: ...


class PipeProcessProtocol(Protocol):
    stdin: PipeStdinProtocol | None


class PipeStateProtocol(Protocol):
    process: PipeProcessProtocol
    stdin_supported: bool


class ManagerProtocol(Protocol):
    async def list_shells(self) -> list[ShellRecordProtocol]: ...
    async def get_shell(self, shell_id: str) -> ShellRecordProtocol | None: ...
    async def get_shell_capabilities(self, record: ShellRecordProtocol) -> Mapping[str, object]: ...
    async def describe(
        self,
        record: ShellRecordProtocol,
        include_logs: bool = False,
        tail_lines: int = 0,
    ) -> JsonObject: ...
    async def subscribe_output_bytes(self, shell_id: str) -> OutputSubscriptionProtocol: ...
    async def unsubscribe_output_bytes(
        self,
        shell_id: str,
        queue: OutputSubscriptionProtocol,
    ) -> None: ...
    def get_pipe_state(self, shell_id: str) -> PipeStateProtocol | None: ...
    async def terminate_shell(self, shell_id: str, force: bool = False) -> ShellRecordProtocol: ...
    async def restart_shell(self, shell_id: str) -> ShellRecordProtocol: ...
    async def remove_shell(self, shell_id: str, force: bool = False) -> None: ...


class OrchestratorProtocol(Protocol):
    async def start_from_ref(
        self,
        ref: str,
        *,
        base_dir: Path | None = None,
        ctx: Mapping[str, object] | None = None,
        label: str | None = None,
        record_spec_id: str | None = None,
        ui: dict[str, object] | None = None,
        env_overrides: dict[str, str] | None = None,
        subgroups_overrides: list[str] | None = None,
        parent_shell_id: str | None = None,
        wait_ready: bool = True,
    ) -> ShellRecordProtocol: ...


ManagerFactory = Callable[[], Awaitable[ManagerProtocol]]
OrchestratorCtor = Callable[[ManagerProtocol], OrchestratorProtocol]
manager_factory = cast(ManagerFactory, _manager)
orchestrator_ctor = cast(OrchestratorCtor, Orchestrator)


@dataclass(slots=True)
class TerminalConnection:
    queue: asyncio.Queue[JsonObject | None]
    state: TerminalConnectionState = "catching_up"
    attach_request_id: str = ""
    buffered_frames: deque[JsonObject] = field(default_factory=deque)


@dataclass(slots=True)
class TerminalSession:
    shell_id: str
    output_subscription: OutputSubscriptionProtocol
    connections: dict[str, TerminalConnection] = field(default_factory=dict)
    pending_attach: dict[str, str] = field(default_factory=dict)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    write_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    stop: asyncio.Event = field(default_factory=asyncio.Event)
    reader_task: asyncio.Task[None] | None = None
    last_sequence: int = 0
    exit_payload: JsonObject | None = None
    direct_capable: bool = False


_sessions: dict[str, TerminalSession] = {}
_sessions_lock = asyncio.Lock()


async def mgr() -> ManagerProtocol:
    return await manager_factory()


def _ok(data: object) -> JsonObject:
    return {"ok": True, "data": data}


def _coerce_positive_int(raw: object, fallback: int) -> int:
    if isinstance(raw, bool):
        return fallback
    if isinstance(raw, int):
        return raw if raw > 0 else fallback
    if isinstance(raw, str) and raw.strip().isdigit():
        parsed = int(raw)
        return parsed if parsed > 0 else fallback
    return fallback


def _coerce_non_negative_int(raw: object, fallback: int = 0) -> int:
    if isinstance(raw, bool):
        return fallback
    if isinstance(raw, int):
        return raw if raw >= 0 else fallback
    if isinstance(raw, str) and raw.strip().isdigit():
        parsed = int(raw)
        return parsed if parsed >= 0 else fallback
    return fallback


def _coerce_string(raw: object) -> str:
    if isinstance(raw, str):
        return raw
    return ""


def _coerce_optional_string(raw: object) -> str | None:
    value = _coerce_string(raw).strip()
    return value or None


def _coerce_optional_int(raw: object) -> int | None:
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return raw
    if isinstance(raw, str):
        text = raw.strip()
        if text.startswith("-"):
            body = text[1:]
            if body.isdigit():
                return int(text)
        elif text.isdigit():
            return int(text)
    return None


def _coerce_optional_bool(raw: object) -> bool | None:
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, int) and raw in {0, 1}:
        return bool(raw)
    if isinstance(raw, str):
        value = raw.strip().lower()
        if value in {"1", "true", "yes", "on"}:
            return True
        if value in {"0", "false", "no", "off"}:
            return False
    return None


def _coerce_json_object(raw: object) -> JsonObject | None:
    if not isinstance(raw, Mapping):
        return None
    payload: JsonObject = {}
    for key, value in cast(Mapping[object, object], raw).items():
        if isinstance(key, str):
            payload[key] = value
    return payload


def _coerce_bytes(raw: object) -> bytes | None:
    if isinstance(raw, bytes):
        return raw
    if isinstance(raw, bytearray):
        return bytes(raw)
    if isinstance(raw, memoryview):
        return raw.tobytes()
    return None


def _error_frame(code: str, message: str, *, fatal: bool) -> JsonObject:
    return {
        "type": "error",
        "code": code,
        "message": message,
        "fatal": fatal,
    }


def _worker_message(raw: object) -> JsonObject | None:
    message = _coerce_json_object(raw)
    if message is None:
        return None
    message_type = _coerce_string(message.get("type"))
    if message_type == "output":
        sequence = _coerce_non_negative_int(message.get("sequence"), -1)
        data = _coerce_bytes(message.get("data"))
        if sequence < 0 or data is None:
            return None
        return {"type": "output", "sequence": sequence, "data": data}
    if message_type == "checkpoint":
        request_id = _coerce_optional_string(message.get("request_id"))
        state = _coerce_bytes(message.get("state"))
        sequence = _coerce_non_negative_int(message.get("sequence"), -1)
        if request_id is None or state is None or sequence < 0:
            return None
        return {
            "type": "checkpoint",
            "broker_cpr": message.get("broker_cpr") is True,
            "request_id": request_id,
            "sequence": sequence,
            "cols": _coerce_positive_int(message.get("cols"), DEFAULT_COLS),
            "rows": _coerce_positive_int(message.get("rows"), DEFAULT_ROWS),
            "scrollback": _coerce_positive_int(message.get("scrollback"), DEFAULT_SCROLLBACK),
            "state": state,
        }
    if message_type == "exit":
        sequence = _coerce_non_negative_int(message.get("sequence"), -1)
        if sequence < 0:
            return None
        return {
            "type": "exit",
            "sequence": sequence,
            "exit_code": _coerce_optional_int(message.get("exit_code")),
            "reason": _coerce_optional_string(message.get("reason")) or "exited",
        }
    if message_type == "pong":
        return {"type": "pong", "request_id": _coerce_string(message.get("request_id"))}
    if message_type == "error":
        return {
            "type": "error",
            "code": _coerce_optional_string(message.get("code")) or "worker_error",
            "message": _coerce_optional_string(message.get("message")) or "Terminal worker error",
            "fatal": bool(message.get("fatal")),
        }
    if message_type == "ready":
        protocol = _coerce_optional_string(message.get("protocol"))
        if protocol != TERMINAL_STREAM_CODEC:
            return None
        return {"type": "ready", "protocol": protocol}
    return None


def _child_shell_path() -> str:
    # Start before node_toolchain_env prepends the broker's private Node.
    path = os.environ.get("PATH", os.defpath)
    if sys.prefix == sys.base_prefix:
        return path
    runtime_bin = os.path.realpath(os.path.join(sys.prefix, "bin"))
    return os.pathsep.join(part for part in path.split(os.pathsep)
                           if not part or os.path.realpath(part) != runtime_bin)


def _default_shell_command() -> list[str]:
    return system_shell_command(_child_shell_path())


def _coerce_shell_command(raw: str | Sequence[str] | None) -> list[str]:
    if isinstance(raw, str):
        parts = shlex.split(raw)
        return parts or _default_shell_command()
    if isinstance(raw, Sequence):
        parts = [str(part) for part in raw if str(part).strip()]
        return parts or _default_shell_command()
    return _default_shell_command()


def _normalize_cwd(raw: str | None) -> str:
    value = (raw or "~").strip() or "~"
    expanded = os.path.expandvars(os.path.expanduser(value))
    return os.path.abspath(expanded)


def _is_supported_terminal_record(record: ShellRecordProtocol) -> bool:
    label = record.label or ""
    has_terminal_label = any(
        label.startswith(prefix)
        for prefix in (LABEL_PREFIX, *LEGACY_LABEL_PREFIXES)
    )
    return has_terminal_label and (
        record.env_overrides.get("TERMINAL_STREAM_PROTOCOL") == TERMINAL_STREAM_CODEC
    )


def _canonical_sidebar_url(
    host_id: str,
    token_id: str,
    *,
    shell_id: str = "",
    cwd: str = "",
    console_worker_id: str = "",
) -> str:
    query: dict[str, str] = {
        "embed": "1",
        "te2_host_id": host_id,
    }
    if token_id:
        query["te2_token_id"] = token_id
    if console_worker_id:
        query["te2_console_worker_id"] = console_worker_id
    if shell_id:
        query["shell_id"] = shell_id
    if cwd:
        query["cwd"] = cwd
    return f"{APP_BASE_URL}?{urlencode(query)}"


async def _shell_record_cwd(record: ShellRecordProtocol) -> str:
    manager = await mgr()
    try:
        payload = await manager.describe(record)
    except Exception:
        payload = {}
    cwd = _coerce_optional_string(payload.get("cwd"))
    return _normalize_cwd(cwd) if cwd else ""


async def _next_terminal_sequence(manager: ManagerProtocol) -> int:
    max_seq = 0
    try:
        records = await manager.list_shells()
    except Exception:
        records = []
    for rec in records:
        label = rec.label or ""
        for prefix in (LABEL_PREFIX, *LEGACY_LABEL_PREFIXES):
            if label == prefix:
                max_seq = max(max_seq, 1)
                break
            match = re.match(rf"^{re.escape(prefix)}:(\d+)$", label)
            if match:
                max_seq = max(max_seq, int(match.group(1)))
                break
    return max_seq + 1


async def _get_alive(shell_id: str) -> ShellRecordProtocol | None:
    manager = await mgr()
    record = await manager.get_shell(shell_id)
    if record and _is_supported_terminal_record(record) and record.pid and record.status == "running":
        return record
    return None


async def _ensure_live_broker_io(shell_id: str) -> bool:
    record = await _get_alive(shell_id)
    if record is None:
        return False

    manager = await mgr()
    try:
        caps = await manager.get_shell_capabilities(record)
    except Exception as exc:
        log.warning("[terminal] capability check failed shell=%s: %s", shell_id, exc)
        return False

    backend = _coerce_string(caps.get("backend"))
    stdin_write = bool(caps.get("stdin_write"))
    stdout_subscribe = bool(caps.get("stdout_subscribe_bytes"))
    if backend != "pipe" or not stdin_write or not stdout_subscribe:
        log.warning("[terminal] shell=%s lacks live pipe capabilities: %s", shell_id, caps)
        return False

    return True


def _broker_endpoint() -> str:
    # Keep the listener private to this user. Long paths and non-Unix hosts
    # retain the framed pipe protocol.
    if os.name != "posix":
        return ""
    directory = Path.home() / ".cache" / "te2" / "terminal-sockets"
    try:
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        info = directory.stat()
    except OSError:
        return ""
    if info.st_uid != os.getuid() or info.st_mode & 0o077:
        return ""
    path = str(directory / (uuid.uuid4().hex + ".sock"))
    return path if len(os.fsencode(path)) < 104 else ""


async def broker_endpoint(shell_id: str) -> JsonObject:
    record = await _get_alive(shell_id)
    if not record:
        raise HTTPException(404, "No active terminal")
    endpoint = record.env_overrides.get("TERMINAL_STREAM_SOCKET", "")
    if not endpoint or not Path(endpoint).is_socket():
        raise HTTPException(404, "No direct terminal broker")
    return {"endpoint": endpoint, "pid": record.pid}


async def _create_shell_record(payload: CreateShellRequest | None = None) -> JsonObject:
    request = payload or CreateShellRequest()
    # Explicit legacy commands bypass the configured default.
    project_default = (await current_project_default()).profile if request.shell is None and request.profile_id is None else None
    profile = launch_profile(request.profile_id, project_default) if request.shell is None else None
    shell_cmd = [profile.executable, *profile.args] if profile else _coerce_shell_command(request.shell)
    cwd = _normalize_cwd((profile.cwd if profile else "") or request.cwd)
    cols = max(1, request.cols)
    rows = max(1, request.rows)

    try:
        node_runtime = await asyncio.to_thread(ensure_terminal_node_runtime)
        executable = await asyncio.to_thread(broker_executable, node_runtime.node_binary)
    except NodeRuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    manager = await mgr()
    orch = orchestrator_ctor(manager)
    label = f"{LABEL_PREFIX}:{await _next_terminal_sequence(manager)}"
    try:
        record = await orch.start_from_ref(
            SHELLSPEC_REF,
            base_dir=SHELLSPEC_DIR,
            ctx={
                "APP_ID": APP_ID,
                "BROKER_ENTRY": str(BROKER_ENTRY),
                "BROKER_SOCKET": _broker_endpoint(),
                "NODE_BIN": str(executable),
                "NODE_PATH": node_runtime.executable_path,
                "CHILD_PATH": _child_shell_path(),
                "WORKER_PREFIX": sys.prefix if sys.prefix != sys.base_prefix else "",
                "NODE_RUNTIME_ROOT": str(node_runtime.root),
                "CWD": cwd,
                "COLS": str(cols),
                "ROWS": str(rows),
                "SCROLLBACK": str(DEFAULT_SCROLLBACK),
                "SHELL_CMD_JSON": json.dumps(shell_cmd),
                "SHELL_ENV_JSON": json.dumps(profile.env) if profile else "{}",
                "LAUNCH_ID": request.launch_id,
            },
            label=label,
            wait_ready=False,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to start shell: {exc}") from exc

    return await manager.describe(record)


async def _drop_connection(session: TerminalSession, conn_id: str) -> None:
    connection: TerminalConnection | None = None
    async with session.lock:
        connection = session.connections.pop(conn_id, None)
        if connection is not None and connection.attach_request_id:
            _ = session.pending_attach.pop(connection.attach_request_id, None)
        # Serialize the last detach with new attaches so a late detach
        # cannot turn off the pipe underneath a replacement client.
        if connection and session.direct_capable and not session.connections:
            with suppress(RuntimeError, OSError):
                await _write_pipe_message(session, {"type": "detach_pipe"})
    if connection is not None:
        with suppress(asyncio.QueueFull):
            connection.queue.put_nowait(None)


async def _sender_loop(
    websocket: WebSocket,
    queue: asyncio.Queue[JsonObject | None],
) -> None:
    while True:
        payload = await queue.get()
        if payload is None:
            break
        await websocket.send_bytes(pack_message(payload))


async def _broadcast_live(session: TerminalSession, payload: JsonObject) -> None:
    async with session.lock:
        stale: list[str] = []
        for conn_id, connection in session.connections.items():
            if connection.state == "live" or payload.get("type") == "exit" or payload.get("code") == "broker_disconnected":
                connection.queue.put_nowait(dict(payload))
                continue
            connection.buffered_frames.append(dict(payload))
            if len(connection.buffered_frames) > MAX_CATCHUP_FRAMES:
                connection.queue.put_nowait(
                    _error_frame(
                        "catchup_overflow",
                        "Terminal output exceeded the reconnect catch-up limit",
                        fatal=True,
                    )
                )
                connection.queue.put_nowait(None)
                stale.append(conn_id)
        for conn_id in stale:
            removed = session.connections.pop(conn_id, None)
            if removed is not None and removed.attach_request_id:
                _ = session.pending_attach.pop(removed.attach_request_id, None)


async def _route_checkpoint(session: TerminalSession, payload: JsonObject) -> None:
    request_id = _coerce_string(payload.get("request_id"))
    checkpoint_sequence = _coerce_non_negative_int(payload.get("sequence"), 0)
    async with session.lock:
        conn_id = session.pending_attach.pop(request_id, None)
        connection = session.connections.get(conn_id) if conn_id else None
        if connection is None:
            return
        checkpoint = dict(payload)
        checkpoint["shell_id"] = session.shell_id
        connection.queue.put_nowait(checkpoint)
        while connection.buffered_frames:
            buffered = connection.buffered_frames.popleft()
            if _coerce_string(buffered.get("type")) == "output":
                sequence = _coerce_non_negative_int(buffered.get("sequence"), 0)
                if sequence <= checkpoint_sequence:
                    continue
            connection.queue.put_nowait(buffered)
        connection.state = "live"


async def _handle_worker_message(session: TerminalSession, payload: JsonObject) -> None:
    message_type = _coerce_string(payload.get("type"))
    if message_type == "ready":
        return
    if message_type == "checkpoint":
        await _route_checkpoint(session, payload)
        return
    if message_type in {"output", "exit"}:
        sequence = _coerce_non_negative_int(payload.get("sequence"), 0)
        async with session.lock:
            session.last_sequence = max(session.last_sequence, sequence)
            if message_type == "exit":
                session.exit_payload = dict(payload)
        await _broadcast_live(session, payload)
        return
    if message_type in {"pong", "error"}:
        await _broadcast_live(session, payload)


async def _session_output_loop(
    session: TerminalSession,
    manager: ManagerProtocol,
) -> None:
    decoder = PipeFrameDecoder()
    last_status_check = 0.0
    try:
        while not session.stop.is_set():
            try:
                chunk = await asyncio.wait_for(session.output_subscription.get(), timeout=0.5)
            except asyncio.TimeoutError:
                now = asyncio.get_running_loop().time()
                if now - last_status_check < 2.0:
                    continue
                last_status_check = now
                rec = await manager.get_shell(session.shell_id)
                live = bool(rec and rec.status == "running" and rec.pid)
                if live:
                    continue
                break

            if chunk is None:
                break
            if not chunk:
                continue
            for decoded in decoder.push(chunk):
                message = _worker_message(decoded)
                if message is None:
                    log.warning("[terminal] ignored malformed worker message shell=%s", session.shell_id)
                    continue
                await _handle_worker_message(session, message)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        log.exception("[terminal] broker stdout reader crashed shell=%s", session.shell_id)
        await _broadcast_live(
            session,
            _error_frame("broker_stream_failed", str(exc), fatal=False),
        )
    finally:
        if not session.stop.is_set() and session.exit_payload is None:
            with suppress(Exception):
                record = await manager.get_shell(session.shell_id)
                if record and record.status == "running" and record.pid:
                    await _broadcast_live(session, _error_frame(
                        "broker_disconnected", "Terminal stream disconnected", fatal=False,
                    ))
                else:
                    async with session.lock:
                        session.last_sequence += 1
                        exit_payload: JsonObject = {
                            "type": "exit",
                            "sequence": session.last_sequence,
                            "exit_code": record.exit_code if record else None,
                            "reason": (record.status if record and record.status else "missing"),
                        }
                        session.exit_payload = dict(exit_payload)
                    await _broadcast_live(session, exit_payload)
        with suppress(Exception):
            await manager.unsubscribe_output_bytes(session.shell_id, session.output_subscription)


async def _get_or_create_session(shell_id: str) -> TerminalSession:
    if not await _ensure_live_broker_io(shell_id):
        raise RuntimeError("Shell is not running with live terminal pipe support")

    async with _sessions_lock:
        existing = _sessions.get(shell_id)
        if existing is not None and existing.exit_payload is None and existing.reader_task and not existing.reader_task.done():
            return existing

        manager = await mgr()
        output_subscription = await manager.subscribe_output_bytes(shell_id)
        session = TerminalSession(
            shell_id=shell_id,
            output_subscription=output_subscription,
        )
        record = await manager.get_shell(shell_id)
        session.direct_capable = bool(record and record.env_overrides.get("TERMINAL_STREAM_SOCKET"))
        session.reader_task = asyncio.create_task(
            _session_output_loop(session, manager),
            name=f"terminal-reader-{shell_id}",
        )
        _sessions[shell_id] = session
        return session


async def _write_pipe_message(
    session: TerminalSession,
    payload: Mapping[str, object],
) -> None:
    manager = await mgr()
    state = manager.get_pipe_state(session.shell_id)
    if state is None or not state.stdin_supported:
        raise RuntimeError(f"Pipe stdin unavailable for shell {session.shell_id}")
    stdin = state.process.stdin
    if stdin is None or stdin.is_closing():
        raise RuntimeError(f"Pipe stdin is closed for shell {session.shell_id}")
    frame = encode_pipe_message(payload)
    async with session.write_lock:
        try:
            stdin.write(frame)
            await stdin.drain()
        except Exception as exc:
            raise RuntimeError(f"Pipe stdin write failed for shell {session.shell_id}: {exc}") from exc


async def _attach_connection(
    session: TerminalSession,
    conn_id: str,
    connection: TerminalConnection,
    *,
    request_id: str,
    cols: int,
    rows: int,
) -> None:
    async with session.lock:
        if request_id in session.pending_attach:
            raise RuntimeError("Duplicate terminal attach request id")
        connection.attach_request_id = request_id
        session.connections[conn_id] = connection
        session.pending_attach[request_id] = conn_id
    try:
        await _write_pipe_message(
            session,
            {
                "type": "attach",
                "request_id": request_id,
                "cols": cols,
                "rows": rows,
            },
        )
    except Exception:
        await _drop_connection(session, conn_id)
        raise


async def _send_worker_message(shell_id: str, payload: Mapping[str, object]) -> None:
    session = await _get_or_create_session(shell_id)
    await _write_pipe_message(session, payload)


async def _drop_session(shell_id: str) -> None:
    session: TerminalSession | None = None
    async with _sessions_lock:
        session = _sessions.pop(shell_id, None)
    if session is None:
        return
    session.stop.set()
    async with session.lock:
        connections = list(session.connections.values())
        session.connections.clear()
        session.pending_attach.clear()
    for connection in connections:
        with suppress(asyncio.QueueFull):
            connection.queue.put_nowait(None)
    if session.reader_task is not None:
        _ = session.reader_task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await session.reader_task


async def _get_sidebar_cwd_payload() -> JsonObject:
    try:
        result = await _call_sidebar_rpc("sidebar.cwd.get", {}, timeout=5)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"sidebar cwd lookup failed: {exc}") from exc
    cwd = _coerce_optional_string(result.get("cwd"))
    if not cwd:
        raise HTTPException(status_code=502, detail="sidebar cwd lookup returned no cwd")
    payload: JsonObject = {
        "cwd": _normalize_cwd(cwd),
        "reason": _coerce_optional_string(result.get("reason")) or "request",
        "ts": result.get("ts") if isinstance(result.get("ts"), int) else int(time.time() * 1000),
    }
    return payload


async def get_sidebar_cwd() -> JsonObject:
    return _ok(await _get_sidebar_cwd_payload())


async def _publish_sidebar_window_state_payload(
    payload: JsonObject | None,
) -> JsonObject:
    """
    Backend bridge for Terminal stateful sidebar app windows.

    The frontend declares the current shell state here; this backend validates
    the shell against framework-shells and asks /sidebar_ipc to persist the
    per-slot restore state. Dead or missing shells reset to the base Terminal
    state instead of failing app/backend readiness.
    """
    body = payload if isinstance(payload, dict) else {}
    host_id = _coerce_optional_string(body.get("host_id") or body.get("hostId")) or ""
    if not host_id:
        raise HTTPException(status_code=400, detail="host_id is required")
    token_id = _coerce_optional_string(body.get("token_id") or body.get("tokenId")) or SIDEBAR_TOKEN_ID
    console_worker_id = _coerce_optional_string(body.get("console_worker_id") or body.get("consoleWorkerId")) or ""
    requested_shell_id = _coerce_optional_string(body.get("shell_id") or body.get("shellId")) or ""
    raw_query_state = _coerce_json_object(body.get("query_state") or body.get("queryState")) or {}
    requested_cwd = (
        _coerce_optional_string(body.get("cwd"))
        or _coerce_optional_string(raw_query_state.get("cwd"))
        or ""
    )
    force_reset = bool(_coerce_optional_bool(body.get("reset") or body.get("clear")) or False)

    live_record = await _get_alive(requested_shell_id) if requested_shell_id and not force_reset else None
    live_shell_id = live_record.id if live_record is not None else ""
    cwd_value = ""
    if live_record is not None:
        cwd_value = _normalize_cwd(requested_cwd) if requested_cwd else await _shell_record_cwd(live_record)

    query_state: JsonObject = {}
    if live_shell_id:
        query_state["shell_id"] = live_shell_id
        if cwd_value:
            query_state["cwd"] = cwd_value

    url_value = _canonical_sidebar_url(
        host_id,
        token_id,
        shell_id=live_shell_id,
        cwd=cwd_value if live_shell_id else "",
        console_worker_id=console_worker_id,
    )
    label = f"Terminal {live_shell_id[-8:]}" if live_shell_id else "Terminal"
    params: JsonObject = {
        "lane": {
            "app_id": APP_ID,
            "base_url": APP_BASE_URL,
        },
        "app_id": APP_ID,
        "appId": APP_ID,
        "base_url": APP_BASE_URL,
        "baseUrl": APP_BASE_URL,
        "host_id": host_id,
        "hostId": host_id,
        "token_id": token_id,
        "tokenId": token_id,
        "console_worker_id": console_worker_id,
        "consoleWorkerId": console_worker_id,
        "state_kind": "shell",
        "stateKind": "shell",
        "query_state": query_state,
        "queryState": query_state,
        "url": url_value,
        "label": label,
        "title": label,
        "load": "eager",
        "activate": bool(body.get("activate", False)),
        "source": "terminal_backend",
    }
    try:
        rpc_result = await _call_sidebar_rpc(
            "sidebar.window.state.update",
            params,
            timeout=5,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"sidebar IPC update failed: {exc}") from exc

    return {
        "sidebar": rpc_result,
        "state": {
            "shell_id": live_shell_id,
            "cwd": cwd_value,
            "reset": not bool(live_shell_id),
            "requested_shell_id": requested_shell_id,
            "url": url_value,
            "query_state": query_state,
        },
    }


async def publish_sidebar_window_state(
    payload: JsonObject | None = None,
) -> JsonObject:
    return _ok(await _publish_sidebar_window_state_payload(payload))


async def list_shells() -> JsonObject:
    manager = await mgr()
    prefixes = (LABEL_PREFIX, *LEGACY_LABEL_PREFIXES)
    records = [
        await manager.describe(record)
        for record in await manager.list_shells()
        if any((record.label or "").startswith(prefix) for prefix in prefixes)
        and _is_supported_terminal_record(record)
    ]
    return _ok(records)


async def create_shell(payload: CreateShellRequest) -> JsonObject:
    return _ok(await _create_shell_record(payload))


async def get_shell(
    shell_id: str,
    tail: int = 0,
    logs: bool = False,
) -> JsonObject:
    manager = await mgr()
    rec = await manager.get_shell(shell_id)
    if rec is None or not _is_supported_terminal_record(rec):
        raise HTTPException(status_code=404, detail="Shell not found")
    data = await manager.describe(rec, include_logs=logs, tail_lines=tail)
    return _ok(data)


async def send_input(shell_id: str, payload: ShellInputRequest) -> JsonObject:
    text = payload.data
    if payload.newline:
        text += "\n"
    try:
        await _send_worker_message(
            shell_id,
            {"type": "input", "data": text.encode("utf-8")},
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to write shell input: {exc}") from exc
    return _ok({"id": shell_id})


async def resize_shell(shell_id: str, payload: ShellResizeRequest) -> JsonObject:
    cols = max(1, payload.cols)
    rows = max(1, payload.rows)
    try:
        await _send_worker_message(
            shell_id,
            {"type": "resize", "cols": cols, "rows": rows},
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Resize failed: {exc}") from exc
    return _ok({"id": shell_id, "cols": cols, "rows": rows})


async def _perform_shell_action(shell_id: str, action: str) -> JsonObject:
    safe_action = action.lower().strip()
    if not shell_id:
        raise HTTPException(status_code=400, detail="shell_id is required")
    manager = await mgr()
    try:
        current = await manager.get_shell(shell_id)
        if current is None or not _is_supported_terminal_record(current):
            raise KeyError(shell_id)
        if safe_action == "end":
            pid = current.pid
            if current.status == "running" and pid:
                await manager.terminate_shell(shell_id, force=False)
                for attempt in range(21):
                    record = await manager.get_shell(shell_id)
                    if record is None:
                        raise KeyError(shell_id)
                    details = await manager.describe(record)
                    stats = _coerce_json_object(details.get("stats")) or {}
                    if record.status != "running" or not record.pid or stats.get("alive") is False:
                        return details
                    if record.pid != pid or not _is_supported_terminal_record(record):
                        raise RuntimeError("Shell instance changed while ending it")
                    if attempt == 10 and stats.get("alive") is True:
                        await manager.terminate_shell(shell_id, force=True)
                    if attempt < 20:
                        await asyncio.sleep(0.1)
                raise RuntimeError("Shell termination was not confirmed")
            return await manager.describe(current)
        elif safe_action in {"stop", "terminate"}:
            record = await manager.terminate_shell(shell_id, force=False)
        elif safe_action in {"kill", "force"}:
            record = await manager.terminate_shell(shell_id, force=True)
        elif safe_action == "restart":
            await _drop_session(shell_id)
            record = await manager.restart_shell(shell_id)
        else:
            raise HTTPException(status_code=400, detail=f"Unsupported action '{safe_action}'")
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Shell not found") from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Shell action failed: {exc}") from exc
    return await manager.describe(record)


async def shell_action(shell_id: str, payload: ShellActionRequest) -> JsonObject:
    return _ok(await _perform_shell_action(shell_id, payload.action))


async def _remove_shell_record(shell_id: str) -> None:
    if not shell_id:
        raise HTTPException(status_code=400, detail="shell_id is required")
    manager = await mgr()
    try:
        current = await manager.get_shell(shell_id)
        if current is None or not _is_supported_terminal_record(current):
            raise KeyError(shell_id)
        await manager.remove_shell(shell_id, force=True)
        await _drop_session(shell_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Shell not found") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to remove shell: {exc}") from exc


async def delete_shell(shell_id: str) -> JsonObject:
    await _remove_shell_record(shell_id)
    return _ok({"id": shell_id})


async def _receive_ws_message(websocket: WebSocket) -> JsonObject:
    event = await websocket.receive()
    event_type = _coerce_string(event.get("type"))
    if event_type == "websocket.disconnect":
        raise WebSocketDisconnect(_coerce_non_negative_int(event.get("code"), 1000))
    payload = _coerce_bytes(event.get("bytes"))
    if payload is None:
        raise ValueError("Terminal WebSocket accepts binary MessagePack messages only")
    return unpack_message(payload)


async def terminal_ws(websocket: WebSocket) -> None:
    await websocket.accept()
    if websocket.query_params.get("codec") != TERMINAL_STREAM_CODEC:
        await websocket.send_bytes(
            pack_message(
                _error_frame(
                    "codec_required",
                    f"Terminal WebSocket requires codec={TERMINAL_STREAM_CODEC}",
                    fatal=True,
                )
            )
        )
        await websocket.close(code=1008)
        return

    conn_id = uuid.uuid4().hex
    send_queue: asyncio.Queue[JsonObject | None] = asyncio.Queue()
    sender_task = asyncio.create_task(
        _sender_loop(websocket, send_queue),
        name=f"terminal-sender-{conn_id}",
    )
    session: TerminalSession | None = None

    try:
        try:
            attach = await _receive_ws_message(websocket)
        except ValueError as exc:
            await websocket.send_bytes(pack_message(_error_frame("invalid_attach", str(exc), fatal=True)))
            return

        if _coerce_string(attach.get("type")) != "attach":
            await websocket.send_bytes(
                pack_message(
                    _error_frame("expected_attach", "First message must be an attach request", fatal=True)
                )
            )
            return

        shell_id = _coerce_optional_string(attach.get("shell_id"))
        request_id = _coerce_optional_string(attach.get("request_id"))
        if shell_id is None or request_id is None:
            await websocket.send_bytes(
                pack_message(
                    _error_frame(
                        "invalid_attach",
                        "Attach requires shell_id and request_id",
                        fatal=True,
                    )
                )
            )
            return

        try:
            session = await _get_or_create_session(shell_id)
            connection = TerminalConnection(queue=send_queue)
            await _attach_connection(
                session,
                conn_id,
                connection,
                request_id=request_id,
                cols=_coerce_positive_int(attach.get("cols"), DEFAULT_COLS),
                rows=_coerce_positive_int(attach.get("rows"), DEFAULT_ROWS),
            )
        except (RuntimeError, ValueError) as exc:
            record = await (await mgr()).get_shell(shell_id)
            ended = record is None or (_is_supported_terminal_record(record) and record.status == "exited")
            await websocket.send_bytes(
                pack_message(_error_frame("shell_exited" if ended else "session_init_failed", str(exc), fatal=True))
            )
            return

        active_session = session
        while True:
            try:
                message = await _receive_ws_message(websocket)
            except ValueError as exc:
                send_queue.put_nowait(_error_frame("invalid_message", str(exc), fatal=False))
                continue

            message_type = _coerce_string(message.get("type"))
            try:
                if message_type == "input":
                    data = _coerce_bytes(message.get("data"))
                    if data is None:
                        raise ValueError("Input message requires binary data")
                    await _write_pipe_message(active_session, {"type": "input", "data": data})
                    continue
                if message_type == "resize":
                    await _write_pipe_message(
                        active_session,
                        {
                            "type": "resize",
                            "cols": _coerce_positive_int(message.get("cols"), DEFAULT_COLS),
                            "rows": _coerce_positive_int(message.get("rows"), DEFAULT_ROWS),
                        },
                    )
                    continue
                if message_type == "destroy":
                    await _write_pipe_message(active_session, {"type": "destroy"})
                    continue
                if message_type == "ping":
                    await _write_pipe_message(
                        active_session,
                        {"type": "ping", "request_id": _coerce_string(message.get("request_id"))},
                    )
                    continue
                raise ValueError(f"Unsupported terminal message '{message_type or '<missing>'}'")
            except (RuntimeError, ValueError) as exc:
                send_queue.put_nowait(_error_frame("message_failed", str(exc), fatal=False))
    except WebSocketDisconnect:
        pass
    finally:
        if session is not None:
            await _drop_connection(session, conn_id)
        with suppress(Exception):
            send_queue.put_nowait(None)
        _ = sender_task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await sender_task


from .terminal_lifecycle import (
    TERMINAL_LIFECYCLE_ASGI_APP as TERMINAL_LIFECYCLE_ASGI_APP,
    TerminalLifecycleHandlers,
    configure_terminal_lifecycle,
)


_launch_creation_lock = asyncio.Lock()


async def _lifecycle_create_shell(params: JsonObject) -> JsonObject:
    request = decode_request(params, CreateShellRequest)
    if not request.launch_id:
        return await _create_shell_record(request)
    if not re.fullmatch(r"[0-9a-f]{32}", request.launch_id):
        raise ValueError("invalid terminal launch identity")
    # Claims live in FWS shell metadata, not a browser origin/localStorage key.
    # Serial admission prevents two presentations claiming the same launch.
    async with _launch_creation_lock:
        manager = await mgr()
        for record in await manager.list_shells():
            if not _is_supported_terminal_record(record):
                continue
            if record.env_overrides.get("TE2_TERMINAL_LAUNCH_ID") != request.launch_id:
                continue
            if record.env_overrides.get("TERMINAL_STREAM_CWD") != _normalize_cwd(request.cwd):
                raise ValueError("terminal launch identity already belongs to another directory")
            if record.status != "running" or not record.pid:
                raise ValueError("terminal launch was already consumed by an exited session")
            return await manager.describe(record)
        return await _create_shell_record(request)


configure_terminal_lifecycle(
    TerminalLifecycleHandlers(
        create_shell=_lifecycle_create_shell,
        shell_action=_perform_shell_action,
        remove_shell=_remove_shell_record,
        get_sidebar_cwd=_get_sidebar_cwd_payload,
        publish_sidebar_state=_publish_sidebar_window_state_payload,
    )
)

from .http_app import TerminalASGI

# App-owned composition selects the explicit ASGI worker path. No legacy router
# or SUBAPPS export: the lifecycle mount and stream belong to this application.
TE2_ASGI_APP = TerminalASGI()
