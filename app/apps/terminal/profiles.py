"""Standalone Terminal profile preferences. The system launch is never serialized."""
from __future__ import annotations

import os
import re
import shlex
import tempfile
from pathlib import Path
import threading

import msgspec

from app.te2_paths import resolve_te2_paths

SYSTEM = "system"
_lock = threading.Lock()


class Profile(msgspec.Struct, frozen=True, forbid_unknown_fields=True):
    id: str
    name: str
    executable: str
    args: list[str]
    cwd: str
    enabled: bool = True
    env: dict[str, str] = msgspec.field(default_factory=dict)


class CommandProfile(msgspec.Struct, forbid_unknown_fields=True):
    id: str
    name: str
    command: str
    cwd: str
    enabled: bool
    env: dict[str, str]


class CommandProfiles(msgspec.Struct, forbid_unknown_fields=True):
    revision: int
    default: str
    profiles: list[CommandProfile]


class Profiles(msgspec.Struct, frozen=True, forbid_unknown_fields=True):
    revision: int = 0
    default: str = SYSTEM
    profiles: list[Profile] = msgspec.field(default_factory=list)


def _path() -> Path:
    return resolve_te2_paths().config_home / "terminal" / "profiles.json"


def read_profiles() -> Profiles:
    try:
        return msgspec.json.decode(_path().read_bytes(), type=Profiles)
    except FileNotFoundError:
        return Profiles()


def save_profiles(params: dict[str, object]) -> Profiles:
    proposed = msgspec.convert(params, type=Profiles)
    return _save(proposed)


def command_profiles(settings: Profiles) -> CommandProfiles:
    return CommandProfiles(settings.revision, settings.default, [
        CommandProfile(p.id, p.name, shlex.join([p.executable, *p.args]), p.cwd, p.enabled, p.env)
        for p in settings.profiles
    ])


def save_command_profiles(params: dict[str, object]) -> Profiles:
    draft = msgspec.convert(params, type=CommandProfiles)
    profiles: list[Profile] = []
    for p in draft.profiles:
        try:
            argv = shlex.split(p.command)
        except ValueError as exc:
            raise ValueError(f"{p.name}: invalid command: {exc}") from exc
        if not argv:
            raise ValueError(f"{p.name}: command is required")
        profiles.append(Profile(p.id, p.name, argv[0], argv[1:], p.cwd, p.enabled, p.env))
    return _save(Profiles(draft.revision, draft.default, profiles))


def _save(proposed: Profiles) -> Profiles:
    ids = {SYSTEM}
    active = {SYSTEM}
    if len(proposed.profiles) > 100:
        raise ValueError("Too many terminal profiles")
    for p in proposed.profiles:
        if len(p.env) > 128 or any(
            not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,127}", key)
            or len(value) > 4096 or "\x00" in value
            for key, value in p.env.items()
        ):
            raise ValueError(f"{p.name}: invalid environment variable name or value")
        if (p.id in ids or not p.id or len(p.id) > 80 or not p.name.strip() or len(p.name) > 120
                or not p.executable.strip() or len(p.executable) > 4096 or len(p.args) > 128
                or any(len(s) > 4096 or "\x00" in s for s in (p.cwd, p.executable, *p.args))):
            raise ValueError("Invalid terminal profile name, executable, or arguments")
        ids.add(p.id)
        if p.enabled:
            active.add(p.id)
    if proposed.default not in active:
        raise ValueError("Default profile must be enabled")
    with _lock:
        current = read_profiles()
        if current.revision != proposed.revision:
            raise ValueError("Profiles changed elsewhere; reopen Profiles")
        updated = Profiles(current.revision + 1, proposed.default, proposed.profiles)
        path = _path()
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            try:
                tmp.write(msgspec.json.encode(updated))
                tmp.flush()
                os.replace(tmp.name, path)
            finally:
                Path(tmp.name).unlink(missing_ok=True)
        return updated


class ProjectDefault(msgspec.Struct, forbid_unknown_fields=True):
    project: str | None
    profile: str | None


async def current_project_default() -> ProjectDefault:
    from app.libs.app_rpc import call_app_rpc
    from app.libs.pipe_runtime import PipeRuntimeError
    try:
        result = await call_app_rpc("code_te2", "sidebar", "terminalDefault.get", {}, timeout=3)
    except PipeRuntimeError:
        # Standalone use, an older editor, or no confirmed live project.
        return ProjectDefault(None, None)
    return msgspec.convert(result, type=ProjectDefault)


async def change_project_default(params: dict[str, object]) -> ProjectDefault:
    from app.libs.app_rpc import call_app_rpc
    selected = params.get("profile")
    if selected is not None:
        if not isinstance(selected, str):
            raise ValueError("Invalid profile")
        launch_profile(selected)  # Explicit refs must still exist and be enabled.
    result = await call_app_rpc("code_te2", "sidebar", "terminalDefault.set", params, timeout=5)
    return msgspec.convert(result, type=ProjectDefault)


def launch_profile(profile_id: str | None, project_default: str | None = None) -> Profile | None:
    if profile_id == SYSTEM:
        return None
    settings = read_profiles()
    if profile_id is None and project_default is not None:
        if project_default == SYSTEM:
            return None
        for profile in settings.profiles:
            if profile.id == project_default and profile.enabled:
                return profile
    selected = settings.default if profile_id is None else profile_id
    if selected == SYSTEM:
        return None
    for profile in settings.profiles:
        if profile.id == selected and profile.enabled:
            return profile
    raise ValueError("Terminal profile was removed or disabled")
