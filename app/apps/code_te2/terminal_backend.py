# app/apps/code_te2/terminal_backend.py

"""
Terminal drawer backend for the code editor.
Socket.IO owns control and PTY delivery; services return DTOs or typed errors.
"""

import asyncio
import shlex
import re
import shutil
import time
from collections.abc import Awaitable, Mapping
from pathlib import Path
from typing import Protocol, TypeAlias, cast
from .terminal_outcomes import TerminalServiceError
from .task_terminal_launch import AfterRun, keep_task_output
from .runner_profiles import RunProfileMatch
from .native_socketio import NativeNamespace, NativeSocketServer

JsonObject: TypeAlias = dict[str, object]


class ShellRecordLike(Protocol):
    status: str
    pid: int | None
    exit_code: int | None
    label: str | None
    stdout_log: str | Path | None


class TerminalShellManager(Protocol):
    def get_shell(self, shell_id: str) -> Awaitable[ShellRecordLike | None]: ...

    def write_to_pty(self, shell_id: str, data: str) -> Awaitable[None]: ...


class TerminalSocketLike(Protocol):
    def emit(
        self,
        event: str,
        data: object | None = None,
        *,
        to: str | None = None,
        room: str | None = None,
        namespace: str | None = None,
    ) -> Awaitable[object]: ...

    def enter_room(self, sid: str, room: str) -> Awaitable[object]: ...

    def leave_room(self, sid: str, room: str) -> Awaitable[object]: ...


class TerminalHistoryStore(Protocol):
    def get_active_project(self) -> str | None: ...

    def get_terminal_shell_id(self, project_path: str | None = None) -> str | None: ...

    def set_terminal_shell_id(self, shell_id: str | None, project_path: str | None = None) -> object: ...

    def get_last_file(self, project_path: str | None) -> str | None: ...


def _json_object(value: object) -> JsonObject:
    if not isinstance(value, dict):
        return {}
    raw = cast(dict[object, object], value)
    return {str(key): item for key, item in raw.items()}


def _socket(obj: object) -> TerminalSocketLike:
    return cast(TerminalSocketLike, obj)


def _as_int(value: object, default: int) -> int:
    if not isinstance(value, (int, float, str)):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


async def _create_editor_shell(
    *,
    cwd: str,
    project_path: str | None,
    sequence: int | None = None,
) -> JsonObject:
    return await _terminal_shell.create_editor_shell(cwd=cwd, project_path=project_path, sequence=sequence)


async def _destroy_editor_shell(shell_id: str) -> bool:
    return bool(await _terminal_shell.destroy_editor_shell(shell_id))


async def _resize_editor_shell(shell_id: str, cols: int, rows: int) -> bool:
    return bool(await _terminal_shell.resize_editor_shell(shell_id, cols, rows))


async def _get_terminal_manager() -> TerminalShellManager:
    from .native_shells import get_manager
    return cast(TerminalShellManager, await get_manager())


from app.apps.code_te2.stores import get_history_store as _get_shared_history_store
from app.apps.code_te2.project_sidecar import ProjectSidecar
from app.apps.code_te2 import terminal_shell as _terminal_shell
from app.apps.code_te2.terminal_shell_facts import (
    configure_terminal_facts_changed,
    get_terminal_shell_fact,
    record_terminal_shell_fact,
    remove_terminal_shell_fact,
)
from app.apps.code_te2.terminal_screen_projection import (
    DEFAULT_COLUMNS,
    DEFAULT_LINES,
    terminal_screen_projections,
)
from app.apps.code_te2.worker_services.run_profile_fws_bridge import (
    configure_terminal_log_stream,
    ensure_terminal_log_stream,
)

_shell_create_locks: dict[str, asyncio.Lock] = {}
_terminal_sio: NativeSocketServer | None = None
_active_terminal_sids: dict[str, str | None] = {}
_terminal_sid_shells: dict[str, str] = {}
_terminal_sid_clients: dict[str, str] = {}
_terminal_sid_lock = asyncio.Lock()
_terminal_sid_bind_generations: dict[str, int] = {}
_terminal_history_tasks: dict[str, asyncio.Task[None]] = {}
_terminal_output_locks: dict[str, asyncio.Lock] = {}


def attach_terminal_socketio_server(server: NativeSocketServer) -> None:
    global _terminal_sio
    _terminal_sio = server


def _terminal_shell_room(shell_id: str) -> str:
    return f"terminal:shell:{str(shell_id or '').strip() or 'unknown'}"


def _terminal_client_room(client_id: str) -> str:
    return f"terminal:client:{str(client_id or '').strip() or 'unknown'}"


def _record_terminal_manager_shell(shell_id: str, record: ShellRecordLike) -> None:
    _ = record_terminal_shell_fact(
        {
            "id": shell_id,
            "label": record.label,
            "status": record.status,
            "pid": record.pid,
            "exit_code": record.exit_code,
            "stdout_log": str(record.stdout_log or ""),
        }
    )


async def _emit_terminal_to_sid(event: str, payload: JsonObject, sid: str) -> None:
    if not _terminal_sio or not sid:
        return
    sio = cast(TerminalSocketLike, _terminal_sio)
    await sio.emit(event, payload, namespace="/terminal", to=sid)


async def _emit_terminal_to_shell(event: str, payload: JsonObject, shell_id: str) -> None:
    if not _terminal_sio or not shell_id:
        return
    sio = cast(TerminalSocketLike, _terminal_sio)
    await sio.emit(
        event,
        payload,
        namespace="/terminal",
        room=_terminal_shell_room(shell_id),
    )


def _shell_lock_key(project_path: str | None, fallback: str) -> str:
    """Compute a stable key for coordinating shell creation.

    We want to ensure that concurrent code-paths (WS auto-connect and REST actions
    like 'run active file') don't create two shells in a race.
    """

    key = (project_path or "").strip()
    if key:
        return f"project:{key}"
    return f"fallback:{fallback}"


def _get_shell_create_lock(key: str) -> asyncio.Lock:
    lock = _shell_create_locks.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _shell_create_locks[key] = lock
    return lock


async def _resolve_terminal_shell_id(
    requested_shell_id: str,
    *,
    mgr: TerminalShellManager,
    history_store: TerminalHistoryStore,
) -> tuple[str, str | None]:
    shell_id = str(requested_shell_id or "").strip() or "auto"
    shell_project_path = history_store.get_active_project()
    if shell_id != "auto":
        rec = await mgr.get_shell(shell_id)
        if rec and rec.status == "exited" and (rec.label or "").startswith("code-editor-terminal:task:"):
            _record_terminal_manager_shell(shell_id, rec)
        if not rec or rec.status != "running" or not rec.pid:
            raise RuntimeError("Shell is not running")
        # The exit notification may have overtaken the manager's response.
        observed = get_terminal_shell_fact(shell_id)
        if not observed or observed.status != "exited":
            _record_terminal_manager_shell(shell_id, rec)
        return shell_id, shell_project_path

    saved_shell_id = history_store.get_terminal_shell_id(shell_project_path)
    if saved_shell_id:
        rec = await mgr.get_shell(saved_shell_id)
        if rec and rec.status == "running" and rec.pid:
            _record_terminal_manager_shell(saved_shell_id, rec)
            return saved_shell_id, shell_project_path
        history_store.set_terminal_shell_id(None, shell_project_path)

    project_path = shell_project_path
    cwd = project_path if project_path and Path(project_path).is_dir() else str(Path.home())
    shell_id = await _ensure_terminal_shell(
        project_path=project_path,
        preferred_cwd=cwd,
        mgr=mgr,
        history_store=history_store,
    )
    return shell_id, shell_project_path


async def _detach_terminal_sid(ns: TerminalSocketLike, sid: str) -> None:
    async with _terminal_sid_lock:
        old_shell_id = _terminal_sid_shells.pop(sid, None)
        _terminal_sid_clients.pop(sid, None)
        _active_terminal_sids.pop(sid, None)
        _terminal_sid_bind_generations.pop(sid, None)
        history_task = _terminal_history_tasks.pop(sid, None)
    if history_task is not None:
        _ = history_task.cancel()
    if old_shell_id:
        try:
            await ns.leave_room(sid, _terminal_shell_room(old_shell_id))
        except Exception:
            pass


async def _bind_terminal_sid(
    ns: TerminalSocketLike,
    sid: str,
    shell_id: str,
    *,
    client_id: str | None = None,
    project_path: str | None = None,
) -> tuple[bool, str | None]:
    shell_id = str(shell_id or "").strip()
    if not shell_id:
        raise RuntimeError("Missing shell id")
    requested_client_id = str(client_id or "").strip() or sid
    requested_project_path = str(project_path or "").strip() or None

    async with _terminal_sid_lock:
        old_shell_id = _terminal_sid_shells.get(sid)
        old_client_id = _terminal_sid_clients.get(sid)
        old_project_path = _active_terminal_sids.get(sid)
    same_shell = bool(old_shell_id and old_shell_id == shell_id)
    if old_shell_id and old_shell_id != shell_id:
        try:
            await ns.leave_room(sid, _terminal_shell_room(old_shell_id))
        except Exception:
            pass

    active_client_id = old_client_id or requested_client_id
    active_project_path = requested_project_path if requested_project_path is not None else old_project_path

    await ns.enter_room(sid, _terminal_client_room(active_client_id))
    if not same_shell:
        await ns.enter_room(sid, _terminal_shell_room(shell_id))

    async with _terminal_sid_lock:
        _terminal_sid_clients[sid] = active_client_id
        _terminal_sid_shells[sid] = shell_id
        _active_terminal_sids[sid] = active_project_path

    return same_shell, active_project_path


async def _next_terminal_bind_generation(sid: str) -> int:
    async with _terminal_sid_lock:
        generation = _terminal_sid_bind_generations.get(sid, 0) + 1
        _terminal_sid_bind_generations[sid] = generation
        return generation


async def _emit_terminal_history_to_sid(
    sid: str,
    shell_id: str,
    bind_generation: int,
    columns: int,
    lines: int,
) -> None:
    payload: JsonObject = {
        "shell_id": shell_id,
        "bind_generation": bind_generation,
        "checkpoint_ansi": "",
        "pending_bytes": b"",
        "output_offset": 0,
        "ok": True,
    }
    try:
        payload.update(
            await _terminal_history_data(
                shell_id,
                columns=columns,
                lines=lines,
            )
        )
    except Exception as exc:
        payload["ok"] = False
        detail: object = getattr(exc, "detail", exc)
        payload["error"] = str(detail)
    async with _terminal_sid_lock:
        if (
            _terminal_sid_shells.get(sid) != shell_id
            or _terminal_sid_bind_generations.get(sid) != bind_generation
        ):
            return
    await _emit_terminal_to_sid("terminal:history", payload, sid)


async def _start_terminal_history_task(
    sid: str,
    shell_id: str,
    bind_generation: int,
    columns: int,
    lines: int,
) -> None:
    async def run() -> None:
        try:
            try:
                await ensure_terminal_log_stream(shell_id)
            except Exception as exc:
                await _emit_terminal_to_sid(
                    "terminal:error",
                    {
                        "message": str(exc),
                        "shell_id": shell_id,
                        "source": "fws_terminal_log_stream",
                    },
                    sid,
                )
            await _emit_terminal_history_to_sid(
                sid,
                shell_id,
                bind_generation,
                columns,
                lines,
            )
        finally:
            async with _terminal_sid_lock:
                current = _terminal_history_tasks.get(sid)
                running: asyncio.Task[object] | None = asyncio.current_task()
                if current is running:
                    _terminal_history_tasks.pop(sid, None)

    task = asyncio.create_task(
        run(),
        name=f"terminal-history-{sid}-{bind_generation}",
    )
    async with _terminal_sid_lock:
        old_task = _terminal_history_tasks.get(sid)
        _terminal_history_tasks[sid] = task
    if old_task is not None and old_task is not task:
        _ = old_task.cancel()


async def _emit_terminal_shell_list_to_sid(sid: str, project_path: str | None) -> None:
    if not project_path:
        return
    try:
        snapshot = await _build_terminal_shell_list(project_path)
        await _emit_terminal_to_sid("terminal:shell_list", snapshot, sid)
    except Exception:
        pass


async def _forward_terminal_fws_chunk(shell_id: str, _chunk: str) -> None:
    lock = _terminal_output_locks.setdefault(shell_id, asyncio.Lock())
    reset_required = False
    async with lock:
        growth = await terminal_screen_projections.consume_growth(shell_id)
        if growth is None:
            return
        reset_required = growth.reset
        if not reset_required:
            if growth.cursor_reports:
                manager = await _get_terminal_manager()
                await manager.write_to_pty(shell_id, "".join(growth.cursor_reports))
            for delta in growth.deltas:
                await _emit_terminal_to_shell(
                    "terminal:output",
                    {
                        "shell_id": shell_id,
                        "data": delta.data,
                        "start_offset": delta.start_offset,
                        "end_offset": delta.end_offset,
                    },
                    shell_id,
                )
    if reset_required:
        await _rebind_terminal_fws_stream(shell_id)


async def _reset_terminal_fws_projection(shell_id: str) -> None:
    await terminal_screen_projections.discard(shell_id)
    _terminal_output_locks.pop(shell_id, None)
    await _rebind_terminal_fws_stream(shell_id)


async def _remove_terminal_fws_projection(shell_id: str) -> None:
    await terminal_screen_projections.discard(shell_id)
    _terminal_output_locks.pop(shell_id, None)


async def _rebind_terminal_fws_stream(shell_id: str) -> None:
    async with _terminal_sid_lock:
        sids = [
            sid
            for sid, bound_shell_id in _terminal_sid_shells.items()
            if bound_shell_id == shell_id
        ]
    payload: JsonObject = {
        "reason": "terminal output transport reconnected",
        "shell_id": shell_id,
        "ts": int(time.time() * 1000),
    }
    for sid in sids:
        await _emit_terminal_to_sid("terminal:rebind_required", payload, sid)


configure_terminal_log_stream(
    on_chunk=_forward_terminal_fws_chunk,
    on_reconnect=_rebind_terminal_fws_stream,
    on_reset=_reset_terminal_fws_projection,
    on_remove=_remove_terminal_fws_projection,
)


async def _resolve_terminal_event_shell(
    ns: TerminalSocketLike,
    sid: str,
    payload: JsonObject,
) -> tuple[str | None, str | None]:
    requested_shell_id = str(payload.get("shell_id") or payload.get("shellId") or "").strip()
    requested_client_id = str(payload.get("client_id") or "").strip() or None
    requested_project_path = str(payload.get("project_path") or "").strip() or None
    async with _terminal_sid_lock:
        bound_shell_id = _terminal_sid_shells.get(sid)
        bound_project_path = _active_terminal_sids.get(sid)
    candidate = requested_shell_id or bound_shell_id
    completed = get_terminal_shell_fact(candidate) if candidate else None
    if completed and completed.label.startswith("code-editor-terminal:task:") and completed.status == "exited":
        return None, bound_project_path
    if requested_shell_id and bound_shell_id and requested_shell_id == bound_shell_id and not requested_client_id and requested_project_path is None:
        return bound_shell_id, bound_project_path
    if not requested_shell_id:
        return bound_shell_id, bound_project_path
    if requested_shell_id:
        mgr = await _get_terminal_manager()
        rec = await mgr.get_shell(requested_shell_id)
        if not rec or rec.status != "running" or not rec.pid:
            raise RuntimeError("Shell is not running")
        _, active_project_path = await _bind_terminal_sid(
            ns,
            sid,
            requested_shell_id,
            client_id=requested_client_id,
            project_path=requested_project_path,
        )
        return requested_shell_id, active_project_path
    return None, None


class TerminalSocketIONamespace(NativeNamespace):
    async def trigger_event(self, event: str, *args: object) -> object | None:
        normalized = event.replace(":", "_") if event else event
        handler = self._event_handler(normalized or "")
        if handler is not None:
            return await handler(*args)
        return await super().trigger_event(event, *args)

    async def on_connect(self, sid: str, environ: object) -> None:
        print(f"[terminal_ws] connect sid={sid}", flush=True)

    async def on_disconnect(self, sid: str, reason: object = None) -> None:
        print(f"[terminal_ws] disconnect sid={sid} reason={reason}", flush=True)
        await _detach_terminal_sid(self, sid)

    async def on_terminal_register(self, sid: str, data: object) -> None:
        payload = _json_object(data)
        client_id = str(payload.get("client_id") or sid).strip() or sid
        requested_shell_id = str(payload.get("shellId") or payload.get("shell_id") or "auto").strip() or "auto"
        columns = _as_int(payload.get("cols"), DEFAULT_COLUMNS)
        lines = _as_int(payload.get("rows"), DEFAULT_LINES)
        history_store = get_history_store()
        mgr = await _get_terminal_manager()
        async def bind_finished() -> bool:
            fact = get_terminal_shell_fact(requested_shell_id)
            project = history_store.get_active_project()
            if not fact or fact.status != "exited" or not project:
                return False
            from .runner_profile_shell_manager import task_terminal_label_prefix
            if fact.label.startswith(task_terminal_label_prefix(Path(project))):
                tab = ProjectSidecar.load_or_create(project).terminal_task_tabs().get(requested_shell_id)
                await _bind_terminal_sid(self, sid, requested_shell_id, client_id=client_id, project_path=project)
                await _emit_terminal_to_sid("terminal:task_finished", {
                    "shell_id": requested_shell_id, "exit_code": fact.exit_code,
                    "retain": tab is not None and _keep_finished_task(tab, fact.exit_code),
                }, sid)
                await _emit_terminal_shell_list_to_sid(sid, project)
                return True
            return False

        if await bind_finished():
            return
        try:
            shell_id, shell_project_path = await _resolve_terminal_shell_id(
                requested_shell_id,
                mgr=mgr,
                history_store=history_store,
            )
        except Exception as exc:
            if await bind_finished():
                return
            await _socket(self).emit(
                "terminal:error",
                {"message": str(exc), "shell_id": requested_shell_id, "ts": int(time.time() * 1000)},
                to=sid,
            )
            return

        await _bind_terminal_sid(
            self,
            sid,
            shell_id,
            client_id=client_id,
            project_path=shell_project_path,
        )
        if await bind_finished():
            return
        bind_generation = await _next_terminal_bind_generation(sid)

        await _socket(self).emit(
            "terminal:shell_id",
            {
                "shell_id": shell_id,
                "project_path": shell_project_path,
                "requested_shell_id": requested_shell_id,
                "bind_generation": bind_generation,
                "ts": int(time.time() * 1000),
            },
            to=sid,
        )

        await _start_terminal_history_task(
            sid,
            shell_id,
            bind_generation,
            columns,
            lines,
        )
        _shell_list_task: asyncio.Task[None] = asyncio.create_task(
            _emit_terminal_shell_list_to_sid(sid, shell_project_path),
            name=f"terminal-shell-list-{sid}-{bind_generation}",
        )

    async def on_terminal_request(self, _sid: str, data: object) -> JsonObject:
        payload = _json_object(data)
        request_id = str(payload.get("id") or "").strip()
        method = str(payload.get("method") or "").strip()
        params = _json_object(payload.get("params"))
        if not request_id or not method:
            return {
                "id": request_id,
                "ok": False,
                "error": "Terminal request requires id and method",
            }
        try:
            if method == "shells.get":
                result = await _terminal_shell_list_data()
            elif method == "shell.create":
                result = await _create_terminal_shell_data()
            elif method == "shell.activate":
                result = await _activate_terminal_shell_data(str(params.get("shell_id") or ""))
            elif method == "shell.title":
                result = await _set_terminal_shell_title_data(
                    str(params.get("shell_id") or ""),
                    params.get("title"),
                )
            elif method in {"shell.remove", "shell.destroy"}:
                result = await _destroy_terminal_shell_data(str(params.get("shell_id") or ""))
            elif method == "task.history":
                shell = str(params.get("shell_id") or "")
                tab = ProjectSidecar.load_or_create(_active_terminal_project()).terminal_task_tabs().get(shell)
                fact = get_terminal_shell_fact(shell)
                if tab is None or fact is None or fact.status != "exited" or not _keep_finished_task(tab, fact.exit_code):
                    raise ValueError("No retained task output in this project")
                result = await _terminal_history_data(shell, columns=_as_int(params.get("cols"), DEFAULT_COLUMNS),
                                                      lines=_as_int(params.get("rows"), DEFAULT_LINES))
            elif method == "shell.history":
                result = await _terminal_history_data(
                    str(params.get("shell_id") or ""),
                    columns=_as_int(params.get("cols"), DEFAULT_COLUMNS),
                    lines=_as_int(params.get("rows"), DEFAULT_LINES),
                )
            else:
                raise ValueError(f"Unsupported terminal request '{method}'")
            return {"id": request_id, "ok": True, "result": result}
        except Exception as exc:
            detail: object = getattr(exc, "detail", exc)
            return {
                "id": request_id,
                "ok": False,
                "error": str(detail),
            }

    async def on_terminal_input(self, sid: str, data: object) -> None:
        payload = _json_object(data)
        text = payload.get("data")
        if text is None:
            return
        try:
            shell_id, _project_path = await _resolve_terminal_event_shell(self, sid, payload)
        except Exception as exc:
            await _socket(self).emit("terminal:error", {"message": str(exc)}, to=sid)
            return
        if not shell_id:
            await _socket(self).emit("terminal:error", {"message": "No shell bound to this client or payload"}, to=sid)
            return
        try:
            mgr = await _get_terminal_manager()
            await mgr.write_to_pty(shell_id, str(text))
        except Exception as exc:
            await _socket(self).emit("terminal:error", {"message": str(exc), "shell_id": shell_id}, to=sid)

    async def on_terminal_resize(self, sid: str, data: object) -> None:
        payload = _json_object(data)
        cols = _as_int(payload.get("cols"), 80)
        rows = _as_int(payload.get("rows"), 24)
        try:
            shell_id, _project_path = await _resolve_terminal_event_shell(self, sid, payload)
        except Exception as exc:
            await _socket(self).emit("terminal:error", {"message": str(exc)}, to=sid)
            return
        if not shell_id:
            return
        try:
            async with _terminal_output_locks.setdefault(shell_id, asyncio.Lock()):
                resized = await _resize_editor_shell(shell_id, cols, rows)
                projection_reset = resized and await terminal_screen_projections.resize(shell_id, cols, rows)
            if projection_reset:
                await _rebind_terminal_fws_stream(shell_id)
        except Exception as exc:
            await _socket(self).emit("terminal:error", {"message": str(exc), "shell_id": shell_id}, to=sid)

    async def on_terminal_action(self, sid: str, data: object) -> None:
        payload = _json_object(data)
        action = str(payload.get("action") or "").strip().lower()
        async with _terminal_sid_lock:
            shell_id = _terminal_sid_shells.get(sid)
            project_path = _active_terminal_sids.get(sid)
        if not shell_id:
            return
        if action not in {"destroy"}:
            await _socket(self).emit(
                "terminal:error",
                {"message": f"Unsupported action '{action}'", "shell_id": shell_id},
                to=sid,
            )
            return
        try:
            if not await _destroy_editor_shell(shell_id):
                raise TerminalServiceError("internal", "Failed to destroy shell")
            if project_path:
                sidecar = ProjectSidecar.load_or_create(project_path)
                sidecar.remove_terminal_shell_id(shell_id)
                sidecar.save()
            await _socket(self).emit(
                "terminal:closed",
                {"shell_id": shell_id, "status": "destroyed", "ts": int(time.time() * 1000)},
                to=sid,
            )
            await close_active_terminal_sockets("terminal destroyed")
        except Exception as exc:
            await _socket(self).emit("terminal:error", {"message": str(exc), "shell_id": shell_id}, to=sid)


async def close_active_terminal_sockets(reason: str = "project switch") -> None:
    """Ask Socket.IO clients to rebind to the backend-owned project/shell.

    Keep the existing service hook name for project-switch callers. There is no
    parallel raw-WebSocket transport or HTTP reconnect fallback.
    """
    if _terminal_sio:
        async with _terminal_sid_lock:
            sids = list(_active_terminal_sids.keys())
        payload: JsonObject = {"reason": str(reason or "project switch"), "ts": int(time.time() * 1000)}
        for sid in sids:
            try:
                await _emit_terminal_to_sid("terminal:rebind_required", payload, sid)
            except Exception:
                pass


def _terminal_sequence(label: str) -> int:
    # Project sequence belongs to the app label, never Ferrous's opaque ID.
    match = re.fullmatch(r"code-editor-terminal:.+:[0-9a-f]{8}:([1-9][0-9]*)", label)
    return int(match.group(1)) if match else 1


def _terminal_display_label(title: str | None, shell_label: str) -> str:
    return (title or "").strip() or f"Terminal {_terminal_sequence(shell_label)}"


def _terminal_status_tag(status: str, pid: int | None) -> str:
    # Keep labels short and UI-friendly.
    if status == "running" and pid:
        return "live"
    if status in ("exited", "missing"):
        return status
    if status == "running" and not pid:
        return "exited"
    return status or "unknown"


async def _build_terminal_shell_list(project_path: str) -> JsonObject:
    sidecar = ProjectSidecar.load_or_create(project_path)
    shell_ids = sidecar.get_terminal_shell_ids()
    active_id = sidecar.get_active_terminal_shell_id()

    shells: list[JsonObject] = []
    for sid in shell_ids:
        fact = get_terminal_shell_fact(sid)
        raw_status = fact.status if fact else "missing"
        pid = fact.pid if fact else None
        title = sidecar.get_terminal_shell_title(sid)
        tag = _terminal_status_tag(raw_status, pid)
        # Unknown/missing observer facts are hidden, not destructively pruned.
        if tag != "live":
            continue
        shells.append({
            "id": sid,
            "title": title,
            "display_label": _terminal_display_label(title, fact.label if fact else ""),
            "status": tag,
            "pid": pid,
        })

    for sid, tab in sidecar.terminal_task_tabs().items():
        fact = get_terminal_shell_fact(sid)
        if fact is None or not fact.label.startswith("code-editor-terminal:task:"):
            continue
        tag = _terminal_status_tag(fact.status, fact.pid)
        if tag == "exited" and not _keep_finished_task(tab, fact.exit_code):
            continue
        if tag not in ("live", "exited"):
            continue
        shells.append({"id": sid, "display_label": tab.get("profile"), "task": True,
                       "status": tag, "pid": fact.pid, "exit_code": fact.exit_code})
    visible_ids = {shell["id"] for shell in shells}
    return {"active_shell_id": active_id if active_id in visible_ids else None, "shells": shells}


def _keep_finished_task(tab: JsonObject, exit_code: int | None) -> bool:
    policy = tab.get("after_run")
    if policy == "closeOnSuccess":
        return keep_task_output("closeOnSuccess", exit_code)
    return policy != "alwaysClose"


async def launch_task_terminal_tab(match: RunProfileMatch, *, custom_shell: str | None,
                                   after_run: AfterRun) -> JsonObject:
    from .runner_profile_shell_manager import ensure_task_terminal, task_terminal_label_prefix
    record, reused = await ensure_task_terminal(
        project_root=match.project_root, profile=match.profile, matched_path=match.active_file,
        custom_shell=custom_shell, after_run=after_run,
    )
    project = str(match.project_root)
    sidecar = ProjectSidecar.load_or_create(project)
    # Claim only a finished, retained task slot. Live jobs and interactive
    # shells keep their own PTYs, even if Play is pressed concurrently.
    replaced = None
    if not reused:
        for old_id, tab in reversed(sidecar.terminal_task_tabs().items()):
            old = get_terminal_shell_fact(old_id)
            if (old_id != record.id and old and old.status == "exited"
                    and old.label.startswith(task_terminal_label_prefix(match.project_root))
                    and _keep_finished_task(tab, old.exit_code)):
                replaced = old_id
                sidecar.forget_terminal_task(old_id)
                break
    sidecar.remember_terminal_task(record.id, match.profile.profile_id, after_run)
    # A fast exit can be reported before spawn's initial record arrives.
    current = get_terminal_shell_fact(record.id)
    if current is None or current.status != "exited":
        _ = record_terminal_shell_fact({"id": record.id, "label": record.label, "status": record.status,
                                       "pid": record.pid, "exit_code": record.exit_code, "stdout_log": record.stdout_log})
    if replaced:
        await _emit_terminal_to_shell("terminal:task_replaced", {
            "shell_id": replaced, "next_shell_id": record.id,
        }, replaced)
        if await _destroy_editor_shell(replaced):
            _ = remove_terminal_shell_fact(replaced)
        await _remove_terminal_fws_projection(replaced)
    await _broadcast_terminal_shell_list(project)
    return {"shell_id": record.id, "reused": reused, "project_path": project}


async def _broadcast_terminal_shell_list(project_path: str) -> None:
    payload: JsonObject = {"type": "shell_list"}
    try:
        payload.update(await _build_terminal_shell_list(project_path))
    except Exception:
        return

    if _terminal_sio:
        async with _terminal_sid_lock:
            sid_targets = [(sid, proj) for sid, proj in _active_terminal_sids.items()]
        for sid, proj in sid_targets:
            if proj != project_path:
                continue
            try:
                await _emit_terminal_to_sid("terminal:shell_list", dict(payload), sid)
            except Exception:
                pass


async def _broadcast_active_project_terminal_shell_list() -> None:
    project_path = get_history_store().get_active_project()
    if not project_path:
        return
    await _broadcast_terminal_shell_list(project_path)
    task_tabs = ProjectSidecar.load_or_create(project_path).terminal_task_tabs()
    for task_id, tab in task_tabs.items():
        ended = get_terminal_shell_fact(task_id)
        if ended and ended.status == "exited" and not _keep_finished_task(tab, ended.exit_code):
            ProjectSidecar.load_or_create(project_path).forget_terminal_task(task_id)
    async with _terminal_sid_lock:
        bound_shells = list(_terminal_sid_shells.items())
    for sid, shell_id in bound_shells:
        fact = get_terminal_shell_fact(shell_id)
        status = _terminal_status_tag(
            fact.status if fact is not None else "missing",
            fact.pid if fact is not None else None,
        )
        if status == "live":
            continue
        exit_code = fact.exit_code if fact is not None else None
        if fact and fact.label.startswith("code-editor-terminal:task:"):
            if status == "exited" and shell_id in task_tabs:
                await _emit_terminal_to_sid("terminal:task_finished", {
                    "shell_id": shell_id, "exit_code": exit_code,
                    "retain": _keep_finished_task(task_tabs[shell_id], exit_code),
                }, sid)
            continue
        marker = f"\r\n\r\n[{status}]\r\n"
        if exit_code is not None:
            marker = f"\r\n\r\n[{status}: {exit_code}]\r\n"
        await _emit_terminal_to_sid(
            "terminal:output",
            {"shell_id": shell_id, "data": marker},
            sid,
        )
        await _emit_terminal_to_sid(
            "terminal:closed",
            {
                "shell_id": shell_id,
                "status": status,
                "exit_code": exit_code,
                "marker": marker,
                "ts": int(time.time() * 1000),
            },
            sid,
        )


configure_terminal_facts_changed(_broadcast_active_project_terminal_shell_list)

def get_history_store() -> TerminalHistoryStore:
    """Return the shared HistoryStore instance used across the app."""
    return cast(TerminalHistoryStore, _get_shared_history_store())

# Commands allowed for "run current file" action.
RUNNABLE_COMMANDS = {
    ".py": ["python3"],
    ".pyw": ["python3"],
    ".sh": ["bash"],
    ".bash": ["bash"],
    ".zsh": ["zsh"],
    ".js": ["node"],
    ".mjs": ["node"],
    ".cjs": ["node"],
    ".ts": ["node"],
    ".mts": ["node"],
    ".cts": ["node"],
}

_C_EXTS = {".c"}
_CPP_EXTS = {".cc", ".cpp", ".cxx"}


def _is_c_family_source(ext: str) -> bool:
    return ext in _C_EXTS or ext in _CPP_EXTS


def _compiler_for_ext(ext: str) -> str:
    if ext in _C_EXTS:
        return "gcc"
    return "g++"


async def _ensure_terminal_shell(
    *,
    project_path: str | None,
    preferred_cwd: str,
    mgr: TerminalShellManager,
    history_store: TerminalHistoryStore,
) -> str:
    """Return a running terminal shell id, creating one if needed.

    A per-project lock prevents terminal registration and the host Run RPC
    from creating competing shells.
    """

    lock_key = _shell_lock_key(project_path, preferred_cwd)
    lock = _get_shell_create_lock(lock_key)

    async with lock:
        shell_id = history_store.get_terminal_shell_id(project_path)
        if shell_id:
            try:
                rec = await mgr.get_shell(shell_id)
            except Exception:
                rec = None
            if rec and rec.status == "running" and rec.pid:
                return shell_id
            history_store.set_terminal_shell_id(None, project_path)
            shell_id = None

        cwd = preferred_cwd if preferred_cwd and Path(preferred_cwd).is_dir() else str(Path.home())
        try:
            sidecar = ProjectSidecar.load_or_create(project_path) if project_path else None
        except Exception:
            sidecar = None

        if sidecar and project_path:
            seq = await _next_sequence_for_project(project_path, sidecar, mgr)
        else:
            seq = 1

        shell_info = await _create_editor_shell(cwd=cwd, project_path=project_path, sequence=seq)
        shell_id = str(shell_info.get("id") or "")
        if not shell_id:
            raise RuntimeError("Terminal shell creation returned no id")
        history_store.set_terminal_shell_id(shell_id, project_path)
        return shell_id


async def _next_sequence_for_project(
    project_path: str,
    sidecar: ProjectSidecar,
    mgr: TerminalShellManager,
) -> int:
    """Compute the next terminal sequence number for a project.

    We cannot rely on list length because dead shells may be pruned, and labels
    use the sequence suffix for uniqueness. Instead, scan tracked shells for
    the highest numeric suffix and increment.
    """
    max_seq = 0
    for sid in sidecar.get_terminal_shell_ids():
        try:
            rec = await mgr.get_shell(sid)
        except Exception:
            rec = None
        if rec and rec.label and rec.status == "running" and rec.pid:
            max_seq = max(max_seq, _terminal_sequence(rec.label))
    return max_seq + 1

def _active_terminal_project() -> str:
    project_path = get_history_store().get_active_project()
    if not project_path:
        raise TerminalServiceError("invalid", "No active project selected")
    return project_path


async def _terminal_shell_list_data() -> JsonObject:
    project_path = get_history_store().get_active_project()
    if not project_path:
        return {"active_shell_id": None, "shells": []}
    return await _build_terminal_shell_list(project_path)


async def _create_terminal_shell_data(*, cwd: str | None = None, client_id: str | None = None) -> JsonObject:
    project_path = _active_terminal_project()
    async with _get_shell_create_lock(project_path):
        return await _create_terminal_shell_for_project(project_path, cwd=cwd, client_id=client_id)


async def _create_terminal_shell_for_project(project_path: str, *, cwd: str | None, client_id: str | None) -> JsonObject:
    sidecar = ProjectSidecar.load_or_create(project_path)
    mgr = await _get_terminal_manager()
    sequence = await _next_sequence_for_project(project_path, sidecar, mgr)
    cwd = cwd or (project_path if Path(project_path).is_dir() else str(Path.home()))
    if not Path(cwd).is_dir():
        raise TerminalServiceError("invalid", "Terminal CWD must be a directory")
    shell_rec = await _create_editor_shell(
        cwd=cwd,
        project_path=project_path,
        sequence=sequence,
    )
    shell_id = str(shell_rec.get("id") or "")
    if not shell_id:
        raise TerminalServiceError("internal", "Terminal shell creation returned no id")
    _ = record_terminal_shell_fact(shell_rec)
    sidecar.add_terminal_shell_id(shell_id, activate=client_id is None)
    sidecar.save()
    if client_id is None:
        await close_active_terminal_sockets("new terminal")
    await _broadcast_terminal_shell_list(project_path)
    title = sidecar.get_terminal_shell_title(shell_id)
    return {
        "shell_id": shell_id,
        "label": _terminal_display_label(title, str(shell_rec.get("label") or "")),
        "shell_list": await _build_terminal_shell_list(project_path),
    }


async def _set_terminal_shell_title_data(shell_id: str, title: object) -> JsonObject:
    project_path = _active_terminal_project()
    text = str(title).strip() if title is not None else ""
    if text and len(text) > 16:
        raise TerminalServiceError("invalid", "title must be <= 16 characters")
    sidecar = ProjectSidecar.load_or_create(project_path)
    if shell_id not in sidecar.get_terminal_shell_ids():
        raise TerminalServiceError("missing", "Shell not tracked for this project")
    new_title = sidecar.set_terminal_shell_title(shell_id, text or None)
    sidecar.save()
    await _broadcast_terminal_shell_list(project_path)
    return {
        "shell_id": shell_id,
        "title": new_title,
        "shell_list": await _build_terminal_shell_list(project_path),
    }


async def _activate_terminal_shell_data(shell_id: str) -> JsonObject:
    project_path = _active_terminal_project()
    sidecar = ProjectSidecar.load_or_create(project_path)
    if shell_id not in sidecar.get_terminal_shell_ids():
        raise TerminalServiceError("missing", "Shell not tracked for this project")
    mgr = await _get_terminal_manager()
    rec = await mgr.get_shell(shell_id)
    if not rec or rec.status != "running" or not rec.pid:
        sidecar.remove_terminal_shell_id(shell_id)
        sidecar.save()
        raise TerminalServiceError("conflict", "Shell is not running")
    _record_terminal_manager_shell(shell_id, rec)
    sidecar.set_active_terminal_shell_id(shell_id)
    sidecar.save()
    await close_active_terminal_sockets("terminal activate")
    return {
        "shell_id": shell_id,
        "shell_list": await _build_terminal_shell_list(project_path),
    }


async def _destroy_terminal_shell_data(shell_id: str) -> JsonObject:
    success = await _destroy_editor_shell(shell_id)
    if not success:
        raise TerminalServiceError("internal", "Failed to destroy shell")
    history_store = get_history_store()
    project_path = history_store.get_active_project()
    was_active = False
    if project_path:
        sidecar = ProjectSidecar.load_or_create(project_path)
        was_active = sidecar.get_active_terminal_shell_id() == shell_id
        sidecar.forget_terminal_task(shell_id)
        sidecar.remove_terminal_shell_id(shell_id)
        sidecar.save()
    _ = remove_terminal_shell_fact(shell_id)
    await terminal_screen_projections.discard(shell_id)
    _terminal_output_locks.pop(shell_id, None)
    if was_active:
        await close_active_terminal_sockets("terminal closed")
    if project_path:
        await _broadcast_terminal_shell_list(project_path)
    return {
        "id": shell_id,
        "shell_list": (
            await _build_terminal_shell_list(project_path)
            if project_path
            else {"active_shell_id": None, "shells": []}
        ),
    }


async def _terminal_stdout_log_path(shell_id: str) -> Path:
    stdout_log = ""
    fact = get_terminal_shell_fact(shell_id)
    if fact is not None:
        stdout_log = fact.stdout_log
    if not stdout_log:
        mgr = await _get_terminal_manager()
        rec = await mgr.get_shell(shell_id)
        if not rec:
            raise TerminalServiceError("missing", "Shell not found")
        _record_terminal_manager_shell(shell_id, rec)
        stdout_log = str(rec.stdout_log or "")
    if not stdout_log:
        raise TerminalServiceError("missing", "Terminal stdout log not found")
    return Path(stdout_log)


async def _terminal_history_data(
    shell_id: str,
    *,
    columns: int = DEFAULT_COLUMNS,
    lines: int = DEFAULT_LINES,
) -> JsonObject:
    log_path = await _terminal_stdout_log_path(shell_id)
    checkpoint = await terminal_screen_projections.checkpoint(
        shell_id,
        log_path,
        columns=columns,
        lines=lines,
    )
    return {
        "checkpoint_ansi": checkpoint.ansi,
        "broker_cpr": True,
        "pending_bytes": checkpoint.pending_bytes,
        "output_offset": checkpoint.output_offset,
        "cols": checkpoint.columns,
        "rows": checkpoint.lines,
    }


async def handle_run_active_file_request(
    data: Mapping[str, object] | None = None,
) -> dict[str, object]:
    """Dispatch a runnable file into the active terminal shell.

    The caller may provide an explicit `path`; otherwise backend SSOT `last_file`
    is used as fallback for compatibility.
    """
    history_store = get_history_store()

    project_path = history_store.get_active_project()
    current_file_obj = data.get("path") if isinstance(data, Mapping) else None
    current_file: str | None
    if isinstance(current_file_obj, str) and current_file_obj.strip():
        current_file = current_file_obj
    else:
        current_file = history_store.get_last_file(project_path) if project_path else None
    if not current_file:
        raise TerminalServiceError("invalid", "No file is currently open")

    path_obj = Path(current_file).expanduser().resolve(strict=False)
    if not path_obj.exists():
        raise TerminalServiceError("missing", "Active file does not exist")
    if path_obj.is_dir():
        raise TerminalServiceError("invalid", "Active path is a directory")
    if project_path:
        try:
            path_obj.relative_to(Path(project_path).expanduser().resolve(strict=False))
        except ValueError:
            raise TerminalServiceError("invalid", "Active file is outside the project")
    ext = path_obj.suffix.lower()

    workdir = str(path_obj.parent)

    # Python + shell scripts (direct execution)
    runner = RUNNABLE_COMMANDS.get(ext)
    if runner:
        cmd_tokens = runner + [str(path_obj)]
        command_preview = " ".join(shlex.quote(part) for part in cmd_tokens)
    # C/C++: compile then execute produced binary
    elif _is_c_family_source(ext):
        compiler = _compiler_for_ext(ext)
        compiler_path = shutil.which(compiler)
        if not compiler_path:
            raise TerminalServiceError(
                "invalid", f"Missing compiler '{compiler}' on PATH (install a Termux compiler toolchain)",
            )

        # Build output next to the file (repo-local, predictable), but keep it out of the source tree proper.
        # Future: allow configurable build dir and/or makefile support.
        out_dir = path_obj.parent / ".te2_build"
        try:
            out_dir.mkdir(parents=True, exist_ok=True)
        except Exception as e:
            raise TerminalServiceError("internal", f"Failed to create build dir: {e}")

        out_path = out_dir / f"{path_obj.stem}.out"

        # Use relative source path (basename) after cd, so clangd/gcc can resolve local includes naturally.
        src_name = path_obj.name
        compile_tokens = [
            compiler,
            "-O0",
            "-g",
            src_name,
            "-o",
            str(out_path),
        ]
        compile_cmd = " ".join(shlex.quote(part) for part in compile_tokens)
        run_cmd = shlex.quote(str(out_path))
        command_preview = f"cd {shlex.quote(workdir)} && {compile_cmd} && {run_cmd}"
    else:
        raise TerminalServiceError(
            "invalid", "Only Python, shell, JS/TS, and C/C++ source files can be executed",
        )

    mgr = await _get_terminal_manager()
    preferred_cwd = project_path if project_path and Path(project_path).is_dir() else workdir
    shell_id = await _ensure_terminal_shell(
        project_path=project_path,
        preferred_cwd=preferred_cwd,
        mgr=mgr,
        history_store=history_store,
    )

    try:
        await mgr.write_to_pty(shell_id, command_preview + "\n")
    except Exception as e:
        raise TerminalServiceError("internal", f"Failed to dispatch command: {e}")

    return {
        "ok": True,
        "data": {
            "shell_id": shell_id,
            "command_preview": command_preview,
            "working_dir": workdir,
        },
    }
