from __future__ import annotations

import argparse
import ctypes
import fcntl
import hashlib
import importlib
import importlib.util
import json
import os
import secrets
import shlex
import signal
import shutil
import socket
import subprocess
import sys
import sysconfig
import threading
import time
from collections.abc import Callable, Generator, Mapping, MutableMapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from ipaddress import IPv4Address, IPv6Address, ip_address, ip_network
from pathlib import Path
from types import FrameType
from typing import Any, Literal, TextIO, cast

from app.node_toolchain import merge_login_shell_path
from app.release_runtime import ReleaseRuntimeError, packaged_server_path
from app.te2_paths import ensure_runtime_home, resolve_te2_paths, source_runtime_root
from app.cli import framework_startup_progress as startup_progress
from app.cli.console_usage import CONSOLE_USAGE
from app.cli.native_runtime import NativeRuntimeContext, NativeRuntimeProvider, NativeRuntimeResult
from app.cli.native_selection import (CONTEXT_ENV, SelectionContext, RuntimeReceipt,
    SelectionSnapshot, WorkerSelection, declaration_digest, executable_digest, encode_context)

APP_ID = "te2"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = "8089"
DEFAULT_RUNTIME_BRIDGE_HOST = "127.0.0.1"
SERVER_PACKAGE = "te2-server"
STDIO_CONTROL_FD = 3
STDIO_CONTROL_PROTOCOL_VERSION = 1
STDIO_CONTROL_MAX_LINE_BYTES = 64 * 1024

SignalHandler = int | signal.Handlers | Callable[[int, FrameType | None], object]


@dataclass(frozen=True)
class BootstrapArgs:
    host: str
    port: str
    cache_dir: str | None
    server_bin: str | None
    cargo_manifest: str | None
    release: bool
    force_build: bool
    no_build_cache: bool
    build_only: bool
    print_command: bool
    no_ferrous_framework: bool
    broadcast: list[str] | None
    list_interfaces: bool
    framework_shells_base_dir: str | None
    framework_shells_secret: str | None
    framework_shells_repo_fingerprint: str | None
    framework_shells_secret_fingerprint: str | None
    framework_shells_fws_socketio_server_pid: str | None
    framework_shells_run_id: str | None
    stdio_control: bool
    memory_profile_dir: str | None
    runtime_debug: bool = False
    identity_flag: str | None = None
    debug_console: bool = False


@dataclass(frozen=True)
class ServerCommand:
    argv: list[str]
    build_already_done: bool = False


@dataclass(frozen=True)
class NativeWorkerBuild:
    app_id: str
    manifest: Path
    binary: str
    environment_key: str
    python_abi: bool
    cache_root: str = ""
    cargo_package: str | None = None
    features: tuple[str, ...] = ()
    source_inputs: tuple[str, ...] = ("Cargo.toml", "Cargo.lock", "src/**/*.rs", "build.rs")
    target_directory: str = "cargo-target"
    published_directory: str = "bin"
    target_environment: str | None = None
    shared_inputs: tuple[str, ...] = ("../asset_gzip.rs",)
    runtime_provider: Path | None = None
    declaration_path: Path | None = None


@dataclass(frozen=True)
class NativeBuildSelection:
    executable: Path
    receipt: Path
    fingerprint: str
    compatibility: Mapping[str, object]
    usable: bool


@dataclass(frozen=True)
class InterfaceAddress:
    name: str
    address: str
    prefix_length: int

    @property
    def ip(self) -> IPv4Address | IPv6Address:
        return ip_address(self.address)

    @property
    def network(self) -> str:
        return ip_network(f"{self.address}/{self.prefix_length}", strict=False).with_prefixlen


@dataclass(frozen=True)
class NetworkExposureConfig:
    bind_hosts: tuple[str, ...]
    internal_host: str
    allow_all: bool
    source_networks: tuple[str, ...]
    local_addresses: tuple[str, ...]

    def policy_json(self) -> str:
        return json.dumps(
            {
                "allowAll": self.allow_all,
                "sourceNetworks": list(self.source_networks),
                "localAddresses": list(self.local_addresses),
            },
            separators=(",", ":"),
            sort_keys=True,
        )


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse_args(argv)
    if args.identity_flag:
        # Identity queries must not prepare runtime directories, reserve ports,
        # start sidecars, or invoke a source build.
        env = dict(os.environ)
        if args.cargo_manifest or args.no_build_cache:
            manifest = Path(args.cargo_manifest) if args.cargo_manifest else _default_rust_manifest()
            target = Path(env.get("CARGO_TARGET_DIR", manifest.parent / "target"))
            command = ServerCommand([str(target / _rust_build_profile(args) / _server_binary_name())])
            if args.server_bin:
                command = ServerCommand([args.server_bin])
        else:
            command = _server_command(args, env, build=False)
        binary = Path(command.argv[0])
        if not binary.is_file() or not os.access(binary, os.X_OK):
            raise SystemExit("Selected TE2 server binary is not built; build it first or pass --server-bin. Identity queries never build.")
        if args.identity_flag == "--build-info":
            return subprocess.run([str(binary), "--build-info"], env=env, check=False).returncode
        # Older servers only recognize --build-info; unknown flags may launch
        # them. Use their established query rather than sending --version.
        result = subprocess.run([str(binary), "--build-info"], env=env, check=False, capture_output=True, text=True)
        if result.returncode:
            sys.stderr.write(result.stderr)
            return result.returncode
        try:
            info = json.loads(result.stdout)
            name, version = info["name"], info["version"]
            if not isinstance(name, str) or not isinstance(version, str):
                raise ValueError("invalid identity fields")
        except (ValueError, KeyError, TypeError) as exc:
            raise SystemExit(f"Selected server returned invalid build identity: {exc}") from exc
        print(f"{name} {version}")
        return 0
    if args.list_interfaces:
        print(json.dumps(_interface_inventory(), indent=2, sort_keys=True))
        return 0
    env = _build_env(args)
    if args.print_command:
        command = _server_command(args, env, build=False)
        _prepare_native_workers(args, env, build=False)
        print(" ".join(_memory_profile_server_command(args, command.argv)))
        return 0
    with startup_progress.reporting(_open_stdio_control(args.stdio_control)), _framework_migration_guard(env):
        command = _server_command(args, env, build=True)
        if args.build_only:
            if not command.build_already_done:
                result = subprocess.run(command.argv, env=env, check=False).returncode
                if result != 0:
                    return result
            _prepare_native_workers(args, env, build=True)
            return 0
        _prepare_native_workers(args, env, build=True)
        child_command = _memory_profile_server_command(args, command.argv)
        startup_progress.emit("starting")
        return _run_child(child_command, env, stdio_control=args.stdio_control)


def _parse_args(argv: Sequence[str] | None) -> BootstrapArgs:
    parser = argparse.ArgumentParser(
        prog="te2",
        description="Build and launch the TE2 Rust framework.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            CONSOLE_USAGE + "\nOther standalone commands:\n"
            "  te2 framework <command>\n"
            "  te2 migrate-legacy-roots [--apply] [--json]"
        ),
    )
    parser.add_argument("--host", default=os.environ.get("TE2_SERVER_HOST", DEFAULT_HOST))
    parser.add_argument("--port", default=os.environ.get("TE2_SERVER_PORT", os.environ.get("TE_PORT", DEFAULT_PORT)))
    parser.add_argument(
        "--cache-dir",
        default=os.environ.get("TE2_SERVER_CACHE_DIR"),
        help="Cache root for packaged Rust builds. Defaults to XDG cache.",
    )
    parser.add_argument(
        "--server-bin",
        default=os.environ.get("TE2_SERVER_BIN"),
        help="Path to an already-built Rust server binary. Defaults to cargo run.",
    )
    parser.add_argument(
        "--cargo-manifest",
        default=os.environ.get("TE2_SERVER_CARGO_MANIFEST"),
        help="Path to rust/Cargo.toml for development launches.",
    )
    profile_group = parser.add_mutually_exclusive_group()
    profile_group.add_argument(
        "--release",
        dest="release",
        action="store_true",
        help="Build the optimized release server (default).",
    )
    profile_group.add_argument(
        "--debug",
        dest="release",
        action="store_false",
        help="Build the unoptimized debug server.",
    )
    parser.set_defaults(release=not _env_flag("TE2_SERVER_DEBUG"))
    parser.add_argument(
        "--runtime-debug",
        action=argparse.BooleanOptionalAction,
        default=_env_flag("TE2_RUNTIME_DEBUG"),
        help="Opt in to runtime diagnostics, independently of the Rust build profile.",
    )
    parser.add_argument(
        "--debug-console",
        action=argparse.BooleanOptionalAction,
        default=_env_flag("TE2_DEBUG_CONSOLE"),
        help="Enable built-in frontend console log forwarding without other runtime diagnostics.",
    )
    parser.add_argument(
        "--force-build",
        action="store_true",
        default=_env_flag("TE2_SERVER_FORCE_BUILD"),
        help="Rebuild the cached Rust server even when the fingerprinted binary exists.",
    )
    parser.add_argument(
        "--no-build-cache",
        action="store_true",
        default=_env_flag("TE2_SERVER_NO_BUILD_CACHE"),
        help="Use cargo run/build directly instead of the fingerprinted binary cache.",
    )
    parser.add_argument("--build-only", action="store_true", help="Build the Rust server and configured native workers, then exit without launching them.")
    parser.add_argument("--print-command", action="store_true", help="Print the resolved child command and exit.")
    identity = parser.add_mutually_exclusive_group()
    identity.add_argument("--version", dest="identity_flag", action="store_const", const="--version", help="Print the selected binary's compiled version without building or starting it.")
    identity.add_argument("--build-info", dest="identity_flag", action="store_const", const="--build-info", help="Print the selected binary's structured build identity without building or starting it.")
    parser.add_argument(
        "--stdio-control",
        action="store_true",
        help=(
            "Accept versioned NDJSON lifecycle commands on stdin and emit "
            "structured responses/events on inherited file descriptor 3."
        ),
    )
    parser.add_argument(
        "--memory-profile",
        metavar="OUTPUT_DIR",
        default=os.environ.get("TE2_MEMORY_PROFILE_DIR"),
        help=(
            "Run an optimized symbolized Rust server under Heaptrack and enable "
            "explicit Python/Node heap snapshots beneath OUTPUT_DIR."
        ),
    )
    parser.add_argument(
        "--broadcast",
        nargs="+",
        metavar="IP_SUBNET_OR_IFACE",
        help='Expose TE2 through "all", exact client IPs, CIDR subnets, or interface names.',
    )
    parser.add_argument(
        "--list-interfaces",
        action="store_true",
        help="Print structured interface/address information as JSON and exit.",
    )
    parser.add_argument(
        "--no-ferrous-framework",
        action="store_true",
        default=_env_flag("TE2_SERVER_DISABLE_FERROUS_FRAMEWORK"),
        help="Do not enable the native ferrous-framework feature for cargo builds.",
    )
    parser.add_argument("--framework-shells-base-dir", default=os.environ.get("FRAMEWORK_SHELLS_BASE_DIR"))
    parser.add_argument("--framework-shells-secret", default=os.environ.get("FRAMEWORK_SHELLS_SECRET"))
    parser.add_argument(
        "--framework-shells-repo-fingerprint",
        default=os.environ.get("FRAMEWORK_SHELLS_REPO_FINGERPRINT"),
    )
    parser.add_argument(
        "--framework-shells-secret-fingerprint",
        default=os.environ.get("FRAMEWORK_SHELLS_SECRET_FINGERPRINT"),
    )
    parser.add_argument(
        "--framework-shells-fws-socketio-server-pid",
        default=os.environ.get("FRAMEWORK_SHELLS_FWS_SOCKETIO_SERVER_PID"),
    )
    parser.add_argument("--framework-shells-run-id", default=os.environ.get("FRAMEWORK_SHELLS_RUN_ID"))
    raw = parser.parse_args(argv)
    return BootstrapArgs(
        host=cast(str, raw.host),
        broadcast=_normalize_broadcast_arg(raw.broadcast),
        port=cast(str, raw.port),
        cache_dir=cast(str | None, raw.cache_dir),
        server_bin=cast(str | None, raw.server_bin),
        cargo_manifest=cast(str | None, raw.cargo_manifest),
        release=cast(bool, raw.release),
        force_build=cast(bool, raw.force_build),
        no_build_cache=cast(bool, raw.no_build_cache),
        build_only=cast(bool, raw.build_only),
        print_command=cast(bool, raw.print_command),
        no_ferrous_framework=cast(bool, raw.no_ferrous_framework),
        list_interfaces=cast(bool, raw.list_interfaces),
        framework_shells_base_dir=cast(str | None, raw.framework_shells_base_dir),
        framework_shells_secret=cast(str | None, raw.framework_shells_secret),
        framework_shells_repo_fingerprint=cast(str | None, raw.framework_shells_repo_fingerprint),
        framework_shells_secret_fingerprint=cast(str | None, raw.framework_shells_secret_fingerprint),
        framework_shells_fws_socketio_server_pid=cast(str | None, raw.framework_shells_fws_socketio_server_pid),
        framework_shells_run_id=cast(str | None, raw.framework_shells_run_id),
        stdio_control=cast(bool, raw.stdio_control),
        memory_profile_dir=cast(str | None, raw.memory_profile),
        runtime_debug=cast(bool, raw.runtime_debug),
        debug_console=cast(bool, raw.debug_console),
        identity_flag=cast(str | None, raw.identity_flag),
    )


def _build_env(args: BootstrapArgs) -> dict[str, str]:
    env = merge_login_shell_path(os.environ)
    _sanitize_runtime_env(env)
    # Explicit zero overrides inherited enablement, including --no-runtime-debug.
    env["TE2_RUNTIME_DEBUG"] = "1" if args.runtime_debug else "0"
    env["TE2_DEBUG_CONSOLE"] = "1" if args.debug_console else "0"
    paths = resolve_te2_paths(env)
    ensure_runtime_home(paths.runtime_home)
    paths.export(env)
    project_root = _project_root()
    framework_shells_root = project_root / "worktrees" / "framework-shells"
    app_roots = [
        project_root / "app" / "apps",
        paths.data_home / "apps",
    ]

    exposure = _resolve_network_exposure(args)
    env["TE2_SERVER_HOST"] = exposure.bind_hosts[0]
    env["TE2_SERVER_BIND_HOSTS"] = json.dumps(list(exposure.bind_hosts), separators=(",", ":"))
    env["TE2_SERVER_INTERNAL_HOST"] = exposure.internal_host
    env["TE2_SERVER_NETWORK_POLICY"] = exposure.policy_json()
    env["TE2_SERVER_PORT"] = str(args.port)
    env["TE2_SERVER_PROJECT_ROOT"] = str(project_root)
    env.setdefault("TE2_SERVER_APP_ROOTS", os.pathsep.join(str(root) for root in app_roots))
    env["TE_PORT"] = str(args.port)
    env["TE_FRAMEWORK_URL"] = _http_url(exposure.internal_host, args.port)
    runtime_bridge_host = env.get("TE2_RUNTIME_BRIDGE_HOST", DEFAULT_RUNTIME_BRIDGE_HOST)
    runtime_bridge_port = env.get("TE2_RUNTIME_BRIDGE_PORT") or str(_reserve_local_port(runtime_bridge_host))
    env["TE2_RUNTIME_BRIDGE_HOST"] = runtime_bridge_host
    env["TE2_RUNTIME_BRIDGE_PORT"] = runtime_bridge_port
    env["TE2_RUNTIME_BRIDGE_URL"] = f"http://{runtime_bridge_host}:{runtime_bridge_port}"
    # Private native-console owner capability, fresh for this framework/sidecar
    # pair. Never reuse a caller-provided key or expose it in public MCP input.
    env["TE2_RUNTIME_OWNER_KEY"] = secrets.token_hex(32)
    env["FRAMEWORK_SHELLS_FWS_SOCKETIO_URL"] = env["TE_FRAMEWORK_URL"]
    pythonpath_parts = [part for part in env.get("PYTHONPATH", "").split(os.pathsep) if part]
    prepend_paths = [str(project_root)]
    if framework_shells_root.exists():
        prepend_paths.insert(0, str(framework_shells_root))
    for path in reversed(prepend_paths):
        if path not in pythonpath_parts:
            pythonpath_parts.insert(0, path)
    env["PYTHONPATH"] = os.pathsep.join(pythonpath_parts)

    executable_dir = str(Path(sys.executable).parent)
    path_parts = [part for part in env.get("PATH", "").split(os.pathsep) if part]
    if executable_dir in path_parts:
        path_parts.remove(executable_dir)
    path_parts.insert(0, executable_dir)
    env["PATH"] = os.pathsep.join(path_parts)

    _configure_memory_profile_env(env, args.memory_profile_dir)

    _ensure_framework_shells_env(env, args)
    return env


def _sanitize_runtime_env(env: dict[str, str]) -> None:
    cargo_target_dir = env.pop("CARGO_TARGET_DIR", None)
    if cargo_target_dir:
        env.setdefault("TE2_SERVER_CARGO_TARGET_DIR", cargo_target_dir)


def _configure_memory_profile_env(env: dict[str, str], raw_output_dir: str | None) -> None:
    if not raw_output_dir:
        return
    output_dir = Path(raw_output_dir).expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    env["TE2_MEMORY_PROFILE_DIR"] = str(output_dir)
    env.setdefault("PYTHONTRACEMALLOC", "25")

    existing = shlex.split(env.get("NODE_OPTIONS", ""))
    desired = [
        "--heapsnapshot-signal=SIGUSR2",
        f"--diagnostic-dir={output_dir}",
    ]
    for option in desired:
        name = option.split("=", 1)[0]
        if not any(item == name or item.startswith(f"{name}=") for item in existing):
            existing.append(option)
    env["NODE_OPTIONS"] = shlex.join(existing)


def _normalize_broadcast_arg(raw_broadcast: Sequence[str] | None) -> list[str] | None:
    if raw_broadcast is None:
        return None

    broadcast = [str(item).strip() for item in raw_broadcast]
    if not broadcast or any(not item for item in broadcast):
        raise SystemExit("--broadcast requires non-empty selectors")
    if "all" in broadcast:
        return ["all"]

    return list(dict.fromkeys(broadcast))


def _server_command(
    args: BootstrapArgs,
    env: MutableMapping[str, str],
    *,
    build: bool = True,
) -> ServerCommand:
    if args.server_bin:
        if args.build_only:
            raise SystemExit("--build-only cannot be used with --server-bin")
        return ServerCommand([str(Path(args.server_bin))])

    if not args.cargo_manifest:
        try:
            packaged_server = packaged_server_path()
        except ReleaseRuntimeError as exc:
            raise SystemExit(str(exc)) from exc
        if packaged_server is not None:
            _validate_packaged_server_options(args)
            return ServerCommand([str(packaged_server)], build_already_done=True)

    manifest = Path(args.cargo_manifest) if args.cargo_manifest else _default_rust_manifest()
    if not args.cargo_manifest and not args.no_build_cache:
        return _cached_server_command(args, env, manifest, build=build)

    subcommand = "build" if args.build_only else "run"
    profile = _rust_build_profile(args)
    command = [
        "cargo",
        subcommand,
        "--manifest-path",
        str(manifest),
        "-p",
        SERVER_PACKAGE,
    ]
    if profile == "release":
        command.append("--release")
    elif profile != "debug":
        command.extend(["--profile", profile])
    if _ferrous_framework_enabled(args):
        command.extend(["--features", "ferrous-framework-native"])
    if not args.build_only:
        command.append("--")
    return ServerCommand(command)


def _validate_packaged_server_options(args: BootstrapArgs) -> None:
    incompatible: list[str] = []
    if args.build_only:
        incompatible.append("--build-only")
    if not args.release:
        incompatible.append("--debug")
    if args.force_build:
        incompatible.append("--force-build")
    if args.no_build_cache:
        incompatible.append("--no-build-cache")
    if args.no_ferrous_framework:
        incompatible.append("--no-ferrous-framework")
    if args.memory_profile_dir:
        incompatible.append("--memory-profile")
    if incompatible:
        joined = ", ".join(incompatible)
        raise SystemExit(
            f"TE2 binary-release wheel cannot use source-build option(s): {joined}. "
            "Install from source or pass an explicit --cargo-manifest to request a source build."
        )


def _cached_server_command(
    args: BootstrapArgs,
    env: MutableMapping[str, str],
    manifest: Path,
    *,
    build: bool,
) -> ServerCommand:
    spec = _load_native_build(_source_root() / 'bootstrap/native_build.json')
    if args.cargo_manifest:
        from dataclasses import replace
        spec = replace(spec, manifest=manifest)
    elif spec.manifest != manifest.resolve():
        raise SystemExit('Framework build manifest disagrees with selected Cargo manifest')
    cache_dir = Path(args.cache_dir) if args.cache_dir else resolve_te2_paths(env).cache_home / spec.cache_root
    profile = _rust_build_profile(args)
    features = tuple(feature for feature in spec.features
                     if feature != 'ferrous-framework-native' or _ferrous_framework_enabled(args))
    selected, usable = _prepare_native_build(spec, args, env, profile=profile,
                                            features=features, root=cache_dir, build=build)
    return ServerCommand([str(selected)], build_already_done=usable)


def _native_app_roots(env: Mapping[str, str]) -> tuple[Path, ...]:
    raw = env.get('TE2_SERVER_APP_ROOTS')
    roots = ([Path(value) for value in raw.split(os.pathsep) if value] if raw is not None
             else [_project_root() / 'app/apps', resolve_te2_paths(env).data_home / 'apps'])
    return tuple(dict.fromkeys(root.resolve() for root in roots))


def _native_worker_registry(env: Mapping[str, str] | None = None) -> list[NativeWorkerBuild]:
    roots = _native_app_roots(os.environ if env is None else env)
    builds: list[NativeWorkerBuild] = []
    seen: set[str] = set()
    for root in roots:
        for directory in sorted(root.glob('*')):
            if not directory.is_dir() or directory.name.startswith('_'):
                continue
            path = directory / 'native_build.json'
            app_manifest = directory / 'manifest.json'
            owner = directory.name
            if app_manifest.exists():
                try:
                    declaration = cast(object, json.loads(app_manifest.read_text()))
                    if not isinstance(declaration, dict):
                        raise ValueError('expected app object')
                    fields = cast(dict[str, object], declaration)
                    identity = fields.get('id')
                    if not isinstance(identity, str) or not identity:
                        raise ValueError('expected app id')
                    owner = identity
                except (OSError, ValueError) as exc:
                    if not path.exists():
                        continue  # Unrelated invalid apps remain the registry's concern.
                    raise SystemExit(f'Invalid owning app manifest: {app_manifest}: {exc}') from exc
            else:
                continue
            # Match registry first-root-wins semantics, even if the first app
            # has no native worker. Never import/build a shadowed declaration.
            if owner in seen:
                continue
            seen.add(owner)
            if not path.exists():
                continue
            if path.resolve().parent.parent not in roots:
                raise SystemExit('Native build declaration must remain inside its configured app root')
            worker = _load_native_build(path, app_roots=roots)
            if worker.app_id != owner:
                raise SystemExit('Native build appId must match its owning app directory')
            builds.append(worker)
    keys = [worker.environment_key for worker in builds]
    if len(keys) != len(set(keys)):
        raise SystemExit('Duplicate native build environmentKey')
    return builds


def _load_native_build(registry: Path, *, app_roots: Sequence[Path] | None = None) -> NativeWorkerBuild:
    try:
        document = cast(object, json.loads(registry.read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError) as exc:
        raise SystemExit(f"Native build manifest is unreadable: {registry}: {exc}") from exc
    if not isinstance(document, dict) or document.get("schemaVersion") != 1:
        raise SystemExit("Unsupported native build manifest")
    entry = cast(dict[str, object], document)
    manifest_base = entry.get('manifestBase', 'framework')
    if manifest_base == 'framework':
        source_root = _source_root().resolve()
    elif manifest_base == 'app' and registry.parent.resolve().parent in (
        app_roots if app_roots is not None else _native_app_roots(os.environ)
    ):
        source_root = registry.parent.resolve()
    else:
        raise SystemExit('Native build manifestBase must be framework or its owning app')
    values: dict[str, str] = {}
    for field in ("appId", "manifest", "binary", "environmentKey"):
        value = entry.get(field)
        if not isinstance(value, str) or not value:
            raise SystemExit(f"Native build requires {field}")
        values[field] = value
    app_id, binary, key = values["appId"], values["binary"], values["environmentKey"]
    if any(not (part.isascii() and (part.isalnum() or part in "_-")) for part in app_id + binary + key):
        raise SystemExit("Native build identifiers must be safe path/env components")
    if not (key[0].isalpha() or key[0] == '_') or '-' in key:
        raise SystemExit("Native build environmentKey is invalid")
    relative = Path(values["manifest"])
    manifest = (source_root / relative).resolve()
    if relative.is_absolute() or not manifest.is_relative_to(source_root) or manifest.name != 'Cargo.toml':
        raise SystemExit("Native Cargo manifest must remain within the framework source root or declared owning app")
    python_abi = entry.get("pythonAbi", False)
    if not isinstance(python_abi, bool):
        raise SystemExit("Native build pythonAbi must be boolean")
    cache = entry.get('cache')
    fingerprint = entry.get('fingerprint')
    if not isinstance(cache, dict) or not isinstance(fingerprint, dict):
        raise SystemExit('Native build requires cache and fingerprint configuration')
    if fingerprint.get('policy') != 'framework-source-v2':
        raise SystemExit('Unsupported native build fingerprint policy')
    inputs = fingerprint.get('inputs')
    if not isinstance(inputs, list) or not inputs or any(
        not isinstance(value, str) or not value or Path(value).is_absolute() or '..' in Path(value).parts
        for value in inputs
    ):
        raise SystemExit('Native build fingerprint inputs must stay inside its workspace')
    cache_values: dict[str, str] = {}
    shared_inputs = fingerprint.get('sharedInputs', [])
    if not isinstance(shared_inputs, list) or any(
        not isinstance(value, str) or not value or Path(value).is_absolute() or
        not (manifest.parent / value).resolve().is_relative_to(source_root)
        for value in shared_inputs
    ):
        raise SystemExit('Native build shared inputs must stay inside declared source root')
    for field in ('root', 'targetDirectory', 'publishedDirectory'):
        value = cache.get(field)
        if not isinstance(value, str) or not value or Path(value).is_absolute() or '..' in Path(value).parts:
            raise SystemExit('Native build cache paths must be relative safe paths')
        cache_values[field] = value
    package = entry.get('package')
    if package is not None and (not isinstance(package, str) or not package or
                                any(not (c.isascii() and (c.isalnum() or c in '_-')) for c in package)):
        raise SystemExit('Invalid native build Cargo package')
    features = entry.get('features', [])
    if not isinstance(features, list) or any(not isinstance(v, str) or not v or
        any(not (c.isascii() and (c.isalnum() or c in '_-')) for c in v) for v in features):
        raise SystemExit('Invalid native build features')
    target_env = cache.get('targetDirectoryEnvironment')
    if target_env is not None and (not isinstance(target_env, str) or not target_env.isidentifier() or not target_env.isascii()):
        raise SystemExit('Invalid native build target environment key')
    provider = entry.get('runtimeProvider')
    provider_path: Path | None = None
    if provider is not None:
        if not isinstance(provider, str) or not provider or Path(provider).is_absolute():
            raise SystemExit('Invalid native runtimeProvider')
        provider_path = (registry.parent / provider).resolve()
        if provider_path.parent != registry.parent.resolve() or provider_path.suffix != '.py':
            raise SystemExit('Native runtimeProvider must remain inside its owning app')
    return NativeWorkerBuild(app_id, manifest, binary, key, python_abi,
        cache_values['root'], cast(str | None, package), tuple(cast(list[str], features)),
        tuple(cast(list[str], inputs)), cache_values['targetDirectory'],
        cache_values['publishedDirectory'], target_env,
        tuple(cast(list[str], shared_inputs)), provider_path, registry.resolve())


def _native_worker_fingerprint(worker: NativeWorkerBuild, profile: str, env: Mapping[str, str]) -> str:
    return _rust_source_fingerprint(worker.manifest, profile=profile,
                                   features=worker.features, inputs=worker.source_inputs,
                                   shared_inputs=worker.shared_inputs)


def _native_build_compatibility(spec: NativeWorkerBuild) -> dict[str, object]:
    identity: dict[str, object] = {
        'binary': spec.binary, 'package': spec.cargo_package,
        'inputs': list(spec.source_inputs),
        'sharedInputs': list(spec.shared_inputs),
    }
    if spec.python_abi:
        identity['python'] = {
            'basePrefix': str(Path(sys.base_prefix).resolve()), 'version': sys.version,
            'soabi': sysconfig.get_config_var('SOABI'),
            'libdir': sysconfig.get_config_var('LIBDIR'),
            'library': sysconfig.get_config_var('LDLIBRARY'),
        }
    return identity


def _native_selection_usable(selected: Path, receipt: Path,
    compatibility: Mapping[str, object], *, python_abi: bool, force_build: bool,
) -> bool:
    if not _cached_binary_is_usable(selected) or force_build:
        return False
    # Pre-receipt framework cache keys remain valid; Python ABI never does.
    if not python_abi and not receipt.exists():
        return True
    try:
        return bool(json.loads(receipt.read_text()) == compatibility)
    except (OSError, ValueError):
        return False


def select_native_build(
    spec: NativeWorkerBuild, env: Mapping[str, str], *, profile: str,
    features: Sequence[str], root: Path, force_build: bool = False,
) -> NativeBuildSelection:
    """Read-only selector; identical policy is used by actual preparation."""
    if not spec.manifest.is_file():
        raise SystemExit(f'Native Cargo manifest is missing: {spec.manifest}')
    fingerprint = _rust_source_fingerprint(spec.manifest, profile=profile,
        features=features, inputs=spec.source_inputs, shared_inputs=spec.shared_inputs)
    name = spec.binary + ('.exe' if sys.platform == 'win32' else '')
    runtime_root = source_runtime_root()
    # Scope each publication lane by its existing build declaration. Cargo
    # targets and the lock around build+copy keep their original shared root.
    publication = runtime_root / spec.cache_root if runtime_root is not None else root
    selected = publication / spec.published_directory / fingerprint / profile / name
    receipt = selected.with_name(selected.name + '.build.json')
    compatibility = _native_build_compatibility(spec)
    usable = _native_selection_usable(selected, receipt, compatibility,
        python_abi=spec.python_abi, force_build=force_build)
    return NativeBuildSelection(selected, receipt, fingerprint, compatibility, usable)


def _prepare_native_build(
    spec: NativeWorkerBuild, args: BootstrapArgs, env: Mapping[str, str], *,
    profile: str, features: Sequence[str], root: Path, build: bool,
) -> tuple[Path, bool]:
    # Both framework and app workers use the established framework fingerprint,
    # target/cache layout, lock and atomic binary publisher. Shell environment
    # differences do not change the source build identity.
    selection = select_native_build(spec, env, profile=profile, features=features,
                                    root=root, force_build=args.force_build)
    selected, fingerprint, receipt = selection.executable, selection.fingerprint, selection.receipt
    name = selected.name
    target = Path(env.get(spec.target_environment, '')) if spec.target_environment and env.get(spec.target_environment) else root / spec.target_directory
    compatibility = selection.compatibility

    def usable() -> bool:
        return _native_selection_usable(selected, receipt, compatibility,
            python_abi=spec.python_abi, force_build=args.force_build)

    if not build:
        return selected, selection.usable
    startup_progress.emit("preparing", unit=spec.app_id)
    with _exclusive_build_cache_lock(root):
        if not usable():
            command = ['cargo', 'build', '--manifest-path', str(spec.manifest)]
            command.extend(['-p', spec.cargo_package] if spec.cargo_package else ['--bin', spec.binary])
            if profile == 'release':
                command.append('--release')
            elif profile != 'debug':
                command.extend(['--profile', profile])
            if features:
                command.extend(['--features', ','.join(features)])
            build_env = dict(env, CARGO_TARGET_DIR=str(target))
            if spec.python_abi:
                build_env['PYO3_PYTHON'] = sys.executable
            print(f'[te2] Building native {spec.app_id}: {selected}', flush=True)
            return_code = startup_progress.run_build(command, build_env, unit=spec.app_id)
            if return_code:
                raise SystemExit(return_code)
            source = target / profile / name
            if not _cached_binary_is_usable(source):
                raise SystemExit(f'Native Cargo build produced no usable executable: {source}')
            if _rust_source_fingerprint(spec.manifest, profile=profile, features=features,
                                        inputs=spec.source_inputs, shared_inputs=spec.shared_inputs) != fingerprint or _native_build_compatibility(spec) != compatibility:
                raise SystemExit('Native source/runtime changed during build; refusing stale publication. Run the build again.')
            _publish_cached_binary(source, selected)
            # Same lock protects readers/publication. A missing/interrupted
            # Python receipt forces rebuild, never reuse of an unknown ABI.
            temporary = receipt.with_name(receipt.name + '.new')
            try:
                with temporary.open('w') as output:
                    output.write(json.dumps(compatibility, sort_keys=True) + '\n')
                    output.flush()
                    os.fsync(output.fileno())
                temporary.replace(receipt)
            finally:
                temporary.unlink(missing_ok=True)
            _fsync_directory(selected.parent)
    return selected, True


def _app_runtime(worker: NativeWorkerBuild, env: Mapping[str, str], *, packaged: bool) -> NativeRuntimeResult:
    path = worker.runtime_provider
    if path is None:
        if packaged:
            raise SystemExit(f'Packaged native worker {worker.app_id} has no runtimeProvider; refusing a Cargo fallback.')
        return NativeRuntimeResult({})
    module_name = '_te2_native_runtime_' + hashlib.sha256(str(path).encode()).hexdigest()
    module_spec = importlib.util.spec_from_file_location(module_name, path)
    if module_spec is None or module_spec.loader is None:
        raise SystemExit(f'Cannot load native runtimeProvider: {path}')
    module = importlib.util.module_from_spec(module_spec)
    previous = sys.modules.get(module_name)
    sys.modules[module_name] = module
    try:
        module_spec.loader.exec_module(module)
    except BaseException:
        if previous is None:
            sys.modules.pop(module_name, None)
        else:
            sys.modules[module_name] = previous
        raise
    callback = cast(object, getattr(module, 'prepare_runtime', None))
    if not callable(callback):
        raise SystemExit(f'Native runtimeProvider lacks prepare_runtime: {path}')
    result = cast(NativeRuntimeProvider, callback)(NativeRuntimeContext(
        _project_root(), path.parent, packaged, dict(env)))
    if not isinstance(result, NativeRuntimeResult):
        raise SystemExit(f'Invalid native runtimeProvider result: {path}')
    if any(not isinstance(key, str) or not isinstance(value, str)
           for key, value in result.environment.items()) or any(
               not isinstance(key, str) for key in result.remove_environment):
        raise SystemExit(f'Invalid native runtimeProvider environment: {path}')
    if result.executable is not None and not isinstance(result.executable, Path):
        raise SystemExit(f'Invalid native runtimeProvider executable: {path}')
    return result


def _prepare_native_workers(args: BootstrapArgs, env: MutableMapping[str, str], *, build: bool) -> None:
    workers = _native_worker_registry(env)
    packaged = not args.cargo_manifest and packaged_server_path() is not None
    profile = _rust_build_profile(args)
    paths = resolve_te2_paths(env)
    # Publish environment only after every declared worker prepares successfully.
    prepared = dict(env)
    receipts: dict[str, RuntimeReceipt] = {}
    for worker in workers:
        declaration = (declaration_digest(worker.declaration_path, worker.runtime_provider)
                       if worker.declaration_path is not None else None)
        runtime = _app_runtime(worker, prepared, packaged=packaged)
        if packaged:
            if runtime.executable is None:
                raise SystemExit(f'Packaged native worker {worker.app_id} supplied no executable; refusing a Cargo fallback.')
            selected = runtime.executable
            if not selected.is_absolute() or not _cached_binary_is_usable(selected):
                raise SystemExit(f'Packaged native worker {worker.app_id} supplied an unusable executable; refusing a Cargo fallback.')
        else:
            if runtime.executable is not None:
                raise SystemExit('Editable runtimeProvider cannot override native build selection')
            selected, _ = _prepare_native_build(worker, args, prepared, profile=profile,
                features=worker.features, root=paths.cache_home / worker.cache_root, build=build)
        for key in runtime.remove_environment:
            prepared.pop(key, None)
        prepared.update(runtime.environment)
        prepared[worker.environment_key] = str(selected)
        if worker.declaration_path is not None:
            if declaration_digest(worker.declaration_path, worker.runtime_provider) != declaration:
                raise SystemExit('Native runtime declaration changed during preparation; refusing stale context.')
            assert declaration is not None
            receipts[worker.app_id] = RuntimeReceipt(
                declaration,
                str(selected), dict(runtime.environment), list(runtime.remove_environment),
                executable_digest(selected) if packaged else None)
        print(f'[te2] Native worker {worker.app_id}: {selected}', flush=True)
    if profile not in ('release', 'debug', 'memory'):
        raise SystemExit('Unsupported native selection profile')
    prepared[CONTEXT_ENV] = encode_context(SelectionContext(1, profile, packaged, receipts))
    env.clear()
    env.update(prepared)


def native_selection_snapshot(env: Mapping[str, str], context: SelectionContext) -> SelectionSnapshot:
    """Private owner adapter: read-only, no provider imports or preparation."""
    workers: list[WorkerSelection] = []
    paths = resolve_te2_paths(env)
    for spec in _native_worker_registry(env):
        if spec.declaration_path is None:
            raise ValueError('Native selection lacks declaration provenance')
        declaration = declaration_digest(spec.declaration_path, spec.runtime_provider)
        receipt = context.workers.get(spec.app_id)
        prepared = receipt is not None and receipt.declaration == declaration
        status: Literal['ready', 'build_required', 'preparation_required']
        if context.packaged:
            executable = receipt.executable if prepared and receipt is not None else None
            ready = (executable is not None and receipt is not None and Path(executable).is_absolute()
                and _cached_binary_is_usable(Path(executable))
                and executable_digest(Path(executable)) == receipt.executable_digest)
            status = 'ready' if ready else 'preparation_required'
            fingerprint = None
        else:
            selection = select_native_build(spec, env, profile=context.profile,
                features=spec.features, root=paths.cache_home / spec.cache_root)
            executable, fingerprint = str(selection.executable), selection.fingerprint
            status = ('preparation_required' if spec.runtime_provider is not None and not prepared
                      else 'ready' if selection.usable else 'build_required')
        if (declaration_digest(spec.declaration_path, spec.runtime_provider) != declaration
            or _load_native_build(spec.declaration_path, app_roots=_native_app_roots(env)) != spec):
            raise ValueError('Native declaration changed during selection')
        workers.append(WorkerSelection(spec.app_id, spec.environment_key, declaration,
            status, executable, fingerprint,
            dict(receipt.environment) if prepared and receipt is not None else {},
            list(receipt.remove_environment) if prepared and receipt is not None else []))
    import msgspec
    generation = hashlib.sha256(msgspec.json.encode(workers)).hexdigest()
    return SelectionSnapshot(1, context.profile, context.packaged, generation, workers)


def _rust_build_profile(args: BootstrapArgs) -> Literal['release', 'debug', 'memory']:
    if args.memory_profile_dir:
        return "memory"
    return "release" if args.release else "debug"


def _memory_profile_server_command(
    args: BootstrapArgs,
    command: Sequence[str],
) -> list[str]:
    if not args.memory_profile_dir or args.build_only:
        return list(command)
    heaptrack = shutil.which("heaptrack")
    if not heaptrack:
        raise SystemExit(
            "--memory-profile requires heaptrack; install it before the controlled profiling run"
        )
    output_dir = Path(args.memory_profile_dir).expanduser().resolve()
    return [
        heaptrack,
        "--output",
        str(output_dir / "te2-server.heaptrack"),
        *command,
    ]


@contextmanager
def _exclusive_build_cache_lock(cache_dir: Path) -> Generator[None, None, None]:
    cache_dir.mkdir(parents=True, exist_ok=True)
    lock_path = cache_dir / ".build.lock"
    with lock_path.open("a+b") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


@contextmanager
def _framework_migration_guard(env: Mapping[str, str]) -> Generator[None, None, None]:
    """Hold a shared writer guard for the complete framework lifetime."""
    paths = resolve_te2_paths(env)
    guard_dir = ensure_runtime_home(paths.runtime_home / "framework")
    guard_path = guard_dir / "migration.guard"
    with guard_path.open("a+b") as guard_file:
        fcntl.flock(guard_file.fileno(), fcntl.LOCK_SH)
        try:
            yield
        finally:
            fcntl.flock(guard_file.fileno(), fcntl.LOCK_UN)


def _cached_binary_is_usable(path: Path) -> bool:
    try:
        return path.is_file() and path.stat().st_size > 0 and os.access(path, os.X_OK)
    except OSError:
        return False


def _publish_cached_binary(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(f".{destination.name}.tmp-{os.getpid()}")
    try:
        shutil.copy2(source, temporary)
        temporary.chmod(temporary.stat().st_mode | 0o755)
        with temporary.open("rb") as file_handle:
            os.fsync(file_handle.fileno())
        if not _cached_binary_is_usable(temporary):
            raise RuntimeError(f"published Rust server binary is unusable: {temporary}")
        os.replace(temporary, destination)
        _fsync_directory(destination.parent)
    finally:
        temporary.unlink(missing_ok=True)


def _prune_final_binary_cache(bin_root: Path, selected_binary: Path) -> None:
    if not _cached_binary_is_usable(selected_binary):
        raise RuntimeError(f"refusing to prune before the selected binary validates: {selected_binary}")

    selected_profile_dir = selected_binary.parent
    selected_fingerprint_dir = selected_profile_dir.parent
    if selected_fingerprint_dir.parent != bin_root:
        raise RuntimeError(f"selected binary is outside the final binary cache: {selected_binary}")

    for fingerprint_entry in tuple(bin_root.iterdir()):
        if fingerprint_entry != selected_fingerprint_dir:
            _remove_cache_entry(fingerprint_entry)
    for profile_entry in tuple(selected_fingerprint_dir.iterdir()):
        if profile_entry != selected_profile_dir:
            _remove_cache_entry(profile_entry)
    for binary_entry in tuple(selected_profile_dir.iterdir()):
        if binary_entry != selected_binary:
            _remove_cache_entry(binary_entry)
    _fsync_directory(bin_root)


def _remove_cache_entry(path: Path) -> None:
    if path.is_symlink() or path.is_file():
        path.unlink(missing_ok=True)
    elif path.exists():
        shutil.rmtree(path)


def _fsync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _resolve_network_exposure(
    args: BootstrapArgs,
    interface_addresses: Sequence[InterfaceAddress] | None = None,
) -> NetworkExposureConfig:
    try:
        requested_host = ip_address(str(args.host).strip())
    except ValueError as exc:
        raise SystemExit(f"--host must be an exact IPv4 or IPv6 address: {args.host!r}") from exc

    if args.broadcast is None:
        host = str(requested_host)
        if requested_host.is_loopback:
            return NetworkExposureConfig((host,), host, False, (), ())
        if requested_host.is_unspecified:
            return NetworkExposureConfig((host,), _loopback_for(requested_host), True, (), ())
        loopback = _loopback_for(requested_host)
        return NetworkExposureConfig((host, loopback), loopback, True, (), ())

    if args.broadcast == ["all"]:
        return NetworkExposureConfig(("0.0.0.0", "::"), "127.0.0.1", True, (), ())

    addresses_by_name: dict[str, list[InterfaceAddress]] | None = None
    source_networks: set[str] = set()
    local_addresses: set[str] = set()
    families: set[int] = set()

    for selector in args.broadcast:
        if "/" in selector:
            try:
                network = ip_network(selector, strict=False)
            except ValueError as exc:
                raise SystemExit(f"invalid --broadcast CIDR selector {selector!r}: {exc}") from exc
            source_networks.add(network.with_prefixlen)
            families.add(network.version)
            continue

        try:
            address = ip_address(selector)
        except ValueError:
            if addresses_by_name is None:
                discovered = list(interface_addresses) if interface_addresses is not None else _interface_addresses()
                addresses_by_name = {}
                for item in discovered:
                    addresses_by_name.setdefault(item.name, []).append(item)
            selected = addresses_by_name.get(selector)
            if not selected:
                raise SystemExit(
                    f"--broadcast interface {selector!r} does not exist or has no usable IP addresses"
                )
            for item in selected:
                local_addresses.add(str(item.ip))
                families.add(item.ip.version)
            continue

        prefix = 32 if address.version == 4 else 128
        source_networks.add(ip_network(f"{address}/{prefix}", strict=False).with_prefixlen)
        families.add(address.version)

    if not families:
        raise SystemExit("--broadcast selectors resolved to no usable IPv4 or IPv6 exposure")

    bind_hosts: list[str] = []
    if 4 in families:
        bind_hosts.append("0.0.0.0")
    if 6 in families:
        bind_hosts.append("::")
    if 4 not in families:
        bind_hosts.append("127.0.0.1")

    return NetworkExposureConfig(
        tuple(bind_hosts),
        "127.0.0.1",
        False,
        tuple(sorted(source_networks)),
        tuple(sorted(local_addresses, key=lambda value: (ip_address(value).version, ip_address(value).packed))),
    )


def _loopback_for(address: IPv4Address | IPv6Address) -> str:
    return "127.0.0.1" if address.version == 4 else "::1"


def _http_url(host: str, port: str | int) -> str:
    parsed = ip_address(host)
    formatted = f"[{parsed}]" if parsed.version == 6 else str(parsed)
    return f"http://{formatted}:{port}"


def _interface_inventory(
    interface_addresses: Sequence[InterfaceAddress] | None = None,
) -> dict[str, list[dict[str, object]]]:
    discovered = list(interface_addresses) if interface_addresses is not None else _interface_addresses()
    grouped: dict[str, list[InterfaceAddress]] = {}
    for item in discovered:
        grouped.setdefault(item.name, []).append(item)
    interfaces: list[dict[str, object]] = []
    for name in sorted(set(grouped) | {item[1] for item in socket.if_nameindex()}):
        addresses = sorted(grouped.get(name, []), key=lambda item: (item.ip.version, item.ip.packed))
        interfaces.append(
            {
                "name": name,
                "index": socket.if_nametoindex(name),
                "addresses": [
                    {
                        "family": "ipv4" if item.ip.version == 4 else "ipv6",
                        "address": str(item.ip),
                        "prefixLength": item.prefix_length,
                        "network": item.network,
                    }
                    for item in addresses
                ],
            }
        )
    return {"interfaces": interfaces}


class _SockAddr(ctypes.Structure):
    _fields_ = [("sa_family", ctypes.c_ushort), ("sa_data", ctypes.c_ubyte * 14)]


class _SockAddrIn(ctypes.Structure):
    _fields_ = [
        ("sin_family", ctypes.c_ushort),
        ("sin_port", ctypes.c_ushort),
        ("sin_addr", ctypes.c_ubyte * 4),
        ("sin_zero", ctypes.c_ubyte * 8),
    ]


class _SockAddrIn6(ctypes.Structure):
    _fields_ = [
        ("sin6_family", ctypes.c_ushort),
        ("sin6_port", ctypes.c_ushort),
        ("sin6_flowinfo", ctypes.c_uint32),
        ("sin6_addr", ctypes.c_ubyte * 16),
        ("sin6_scope_id", ctypes.c_uint32),
    ]


class _IfAddrs(ctypes.Structure):
    pass


_IfAddrsPointer = ctypes.POINTER(_IfAddrs)
_IfAddrs._fields_ = [
    ("ifa_next", _IfAddrsPointer),
    ("ifa_name", ctypes.c_char_p),
    ("ifa_flags", ctypes.c_uint),
    ("ifa_addr", ctypes.POINTER(_SockAddr)),
    ("ifa_netmask", ctypes.POINTER(_SockAddr)),
    ("ifa_ifu", ctypes.POINTER(_SockAddr)),
    ("ifa_data", ctypes.c_void_p),
]


def _interface_addresses() -> list[InterfaceAddress]:
    libc = ctypes.CDLL(None, use_errno=True)
    getifaddrs = libc.getifaddrs
    freeifaddrs = libc.freeifaddrs
    getifaddrs.argtypes = [ctypes.POINTER(_IfAddrsPointer)]
    getifaddrs.restype = ctypes.c_int
    freeifaddrs.argtypes = [_IfAddrsPointer]
    freeifaddrs.restype = None

    head = _IfAddrsPointer()
    if getifaddrs(ctypes.byref(head)) != 0:
        errno_value = ctypes.get_errno()
        raise SystemExit(f"failed to enumerate network interfaces: {os.strerror(errno_value)}")

    discovered: dict[tuple[str, str, int], InterfaceAddress] = {}
    try:
        current = head
        while current:
            entry = current.contents
            if entry.ifa_name and entry.ifa_addr:
                family = int(entry.ifa_addr.contents.sa_family)
                if family in (socket.AF_INET, socket.AF_INET6):
                    raw_address = _sockaddr_bytes(entry.ifa_addr, family)
                    address = ip_address(socket.inet_ntop(family, raw_address))
                    if not address.is_unspecified and not address.is_multicast:
                        prefix_length = _netmask_prefix_length(entry.ifa_netmask, family)
                        if prefix_length is not None:
                            name = entry.ifa_name.decode("utf-8", "surrogateescape")
                            item = InterfaceAddress(name, str(address), prefix_length)
                            discovered[(item.name, item.address, item.prefix_length)] = item
            current = entry.ifa_next
    finally:
        freeifaddrs(head)

    return sorted(
        discovered.values(),
        key=lambda item: (item.name, item.ip.version, item.ip.packed, item.prefix_length),
    )


def _sockaddr_bytes(pointer: Any, family: int) -> bytes:
    if family == socket.AF_INET:
        value = ctypes.cast(pointer, ctypes.POINTER(_SockAddrIn)).contents.sin_addr
    else:
        value = ctypes.cast(pointer, ctypes.POINTER(_SockAddrIn6)).contents.sin6_addr
    return bytes(value)


def _netmask_prefix_length(pointer: Any | None, family: int) -> int | None:
    if not pointer:
        return None
    bits = "".join(f"{byte:08b}" for byte in _sockaddr_bytes(pointer, family))
    if "01" in bits:
        return None
    return bits.count("1")


def _ferrous_framework_enabled(args: BootstrapArgs) -> bool:
    return not args.no_ferrous_framework


def _ensure_framework_shells_env(env: dict[str, str], args: BootstrapArgs) -> None:
    _set_if_present(env, "FRAMEWORK_SHELLS_BASE_DIR", args.framework_shells_base_dir)
    _set_if_present(env, "FRAMEWORK_SHELLS_SECRET", args.framework_shells_secret)
    _set_if_present(env, "FRAMEWORK_SHELLS_REPO_FINGERPRINT", args.framework_shells_repo_fingerprint)
    _set_if_present(
        env,
        "FRAMEWORK_SHELLS_SECRET_FINGERPRINT",
        args.framework_shells_secret_fingerprint or args.framework_shells_repo_fingerprint,
    )
    _set_if_present(env, "FRAMEWORK_SHELLS_FWS_SOCKETIO_SERVER_PID", args.framework_shells_fws_socketio_server_pid)
    _set_if_present(env, "FRAMEWORK_SHELLS_RUN_ID", args.framework_shells_run_id)
    env.setdefault("FRAMEWORK_SHELLS_RUN_ID", APP_ID)
    env.setdefault("FRAMEWORK_SHELLS_SIGWINCH_ON_RESIZE", "1")

    if env.get("FRAMEWORK_SHELLS_SECRET"):
        _prime_framework_shells_import(env)
        return

    fingerprint = env.get("FRAMEWORK_SHELLS_REPO_FINGERPRINT") or _framework_shells_fingerprint()
    env["FRAMEWORK_SHELLS_REPO_FINGERPRINT"] = fingerprint
    env.setdefault("FRAMEWORK_SHELLS_SECRET_FINGERPRINT", fingerprint)

    base_dir = Path(env.get("FRAMEWORK_SHELLS_BASE_DIR") or _default_framework_shells_base_dir(env))
    secret_dir = base_dir / "runtimes" / fingerprint
    secret_file = secret_dir / "secret"
    if secret_file.is_file():
        secret = secret_file.read_text(encoding="utf-8").strip()
    else:
        secret_dir.mkdir(parents=True, exist_ok=True)
        secret = secrets.token_hex(32)
        secret_file.write_text(secret, encoding="utf-8")
        try:
            os.chmod(secret_file, 0o600)
        except OSError:
            pass

    env["FRAMEWORK_SHELLS_BASE_DIR"] = str(base_dir)
    env["FRAMEWORK_SHELLS_SECRET"] = secret
    _prime_framework_shells_import(env)


def _set_if_present(env: dict[str, str], key: str, value: str | None) -> None:
    if value:
        env[key] = value


def _framework_shells_fingerprint() -> str:
    root = os.environ.get("PWD") or str(_project_root())
    return hashlib.sha256(root.encode("utf-8")).hexdigest()[:16]


def _default_framework_shells_base_dir(environ: MutableMapping[str, str] | None = None) -> Path:
    source = environ if environ is not None else os.environ
    paths = resolve_te2_paths(source)
    return paths.cache_home / "framework_shells"


def _prime_framework_shells_import(env: dict[str, str]) -> None:
    try:
        framework_shells = importlib.import_module("framework_shells")
    except ImportError:
        return
    get_secret = getattr(framework_shells, "get_secret", None)
    if not callable(get_secret):
        return

    framework_env = {key: value for key, value in env.items() if key.startswith("FRAMEWORK_SHELLS_")}
    previous = {key: os.environ.get(key) for key in framework_env}
    try:
        os.environ.update(framework_env)
        get_secret()
    finally:
        for key, old_value in previous.items():
            if old_value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = old_value


def _open_stdio_control(enabled: bool) -> TextIO | None:
    if not enabled:
        return None
    try:
        descriptor = os.dup(STDIO_CONTROL_FD)
    except OSError as exc:
        raise SystemExit(
            f"--stdio-control requires a writable inherited file descriptor {STDIO_CONTROL_FD}"
        ) from exc
    return os.fdopen(descriptor, "w", encoding="utf-8", buffering=1)


def _stdio_control_response(raw_line: str) -> tuple[dict[str, object], bool]:
    try:
        decoded = cast(object, json.loads(raw_line))
    except json.JSONDecodeError:
        return _stdio_control_error(None, "invalid_json", "Control request must be valid JSON"), False
    if not isinstance(decoded, dict):
        return _stdio_control_error(None, "invalid_request", "Control request must be an object"), False
    request = cast(dict[str, object], decoded)

    request_id = request.get("id")
    if not isinstance(request_id, (str, int)) or isinstance(request_id, bool):
        return _stdio_control_error(None, "invalid_id", "Control request id must be a string or integer"), False
    if isinstance(request_id, str) and (not request_id or len(request_id) > 128):
        return _stdio_control_error(None, "invalid_id", "Control request id is empty or too long"), False
    if request.get("version") != STDIO_CONTROL_PROTOCOL_VERSION:
        return _stdio_control_error(
            request_id,
            "unsupported_version",
            f"Control protocol version must be {STDIO_CONTROL_PROTOCOL_VERSION}",
        ), False
    method = request.get("method")
    if method != "shutdown":
        return _stdio_control_error(
            request_id,
            "unsupported_method",
            f"Unsupported control method: {method!r}",
        ), False
    return {
        "version": STDIO_CONTROL_PROTOCOL_VERSION,
        "type": "response",
        "id": request_id,
        "ok": True,
        "result": {"state": "stopping"},
    }, True


def _stdio_control_error(
    request_id: object,
    code: str,
    message: str,
) -> dict[str, object]:
    return {
        "version": STDIO_CONTROL_PROTOCOL_VERSION,
        "type": "response",
        "id": request_id,
        "ok": False,
        "error": {"code": code, "message": message},
    }


def _run_stdio_control_reader(
    input_stream: TextIO,
    emit: Callable[[Mapping[str, object]], None],
    request_shutdown: Callable[[str], None],
    finished: threading.Event,
) -> None:
    while not finished.is_set():
        raw_line = input_stream.readline(STDIO_CONTROL_MAX_LINE_BYTES + 1)
        if raw_line == "":
            if not finished.is_set():
                request_shutdown("owner_eof")
            return
        if len(raw_line.encode("utf-8", "replace")) > STDIO_CONTROL_MAX_LINE_BYTES:
            emit(_stdio_control_error(None, "frame_too_large", "Control request is too large"))
            remainder = raw_line
            while remainder and not remainder.endswith("\n"):
                remainder = input_stream.readline(STDIO_CONTROL_MAX_LINE_BYTES + 1)
            continue
        if not raw_line.strip():
            continue
        response, shutdown = _stdio_control_response(raw_line)
        emit(response)
        if shutdown:
            request_shutdown("command")
            return


def _run_child(
    command: Sequence[str],
    env: dict[str, str],
    *,
    stdio_control: bool = False,
) -> int:
    control_stream = _open_stdio_control(stdio_control)
    try:
        runtime_bridge = _start_runtime_bridge(env)
    except BaseException:
        if control_stream is not None:
            control_stream.close()
        raise
    try:
        child = subprocess.Popen(command, env=env)
    except BaseException:
        _stop_process(runtime_bridge, "runtime bridge")
        if control_stream is not None:
            control_stream.close()
        raise
    previous_handlers: dict[signal.Signals, SignalHandler] = {}
    control_write_lock = threading.Lock()
    finished = threading.Event()
    shutdown_started = threading.Event()

    def emit_control(payload: Mapping[str, object]) -> None:
        if control_stream is None or finished.is_set():
            return
        encoded = json.dumps(payload, separators=(",", ":"), sort_keys=True)
        with control_write_lock:
            try:
                control_stream.write(f"{encoded}\n")
                control_stream.flush()
            except (BrokenPipeError, OSError, ValueError):
                pass

    def request_shutdown(reason: str, signum: int = signal.SIGTERM) -> None:
        if shutdown_started.is_set():
            return
        shutdown_started.set()
        emit_control(
            {
                "version": STDIO_CONTROL_PROTOCOL_VERSION,
                "type": "event",
                "event": "stopping",
                "reason": reason,
            }
        )
        if child.poll() is None:
            _ = child.send_signal(signum)

    def forward_signal(signum: int, _frame: FrameType | None) -> object:
        # Let the Rust server run its FWS shutdown-tree sequence first. The
        # runtime bridge stays available for console/MCP traffic until cleanup.
        request_shutdown("signal", signum)

    for signum in (signal.SIGINT, signal.SIGTERM):
        previous_handlers[signum] = cast(SignalHandler, signal.getsignal(signum))
        _ = signal.signal(signum, forward_signal)

    if control_stream is not None:
        emit_control(
            {
                "version": STDIO_CONTROL_PROTOCOL_VERSION,
                "type": "hello",
                "capabilities": ["shutdown"],
                "bootstrapPid": os.getpid(),
                "runtimeBridgePid": runtime_bridge.pid,
                "serverPid": child.pid,
            }
        )
        threading.Thread(
            target=_run_stdio_control_reader,
            args=(sys.stdin, emit_control, request_shutdown, finished),
            name="te2-stdio-control",
            daemon=True,
        ).start()

    try:
        return_code = child.wait()
        emit_control(
            {
                "version": STDIO_CONTROL_PROTOCOL_VERSION,
                "type": "event",
                "event": "exited",
                "exitCode": return_code,
            }
        )
        return return_code
    finally:
        finished.set()
        _stop_process(runtime_bridge, "runtime bridge")
        _stop_process(child, "Rust framework")
        for signum, handler in previous_handlers.items():
            _ = signal.signal(signum, handler)
        if control_stream is not None:
            control_stream.close()


def _env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


def _source_root() -> Path:
    return Path(__file__).resolve().parents[1]


def _project_root() -> Path:
    source_project_root = _source_root().parent
    if (source_project_root / "app" / "apps").is_dir():
        return source_project_root
    try:
        import app as app_pkg
    except ImportError:
        return source_project_root
    package_project_root = Path(app_pkg.__file__).resolve().parents[1]
    if (package_project_root / "app" / "apps").is_dir():
        return package_project_root
    return source_project_root


def _default_rust_manifest() -> Path:
    source_manifest = _source_root() / "rust" / "Cargo.toml"
    if source_manifest.is_file():
        return source_manifest
    return _project_root() / "framework" / "rust" / "Cargo.toml"


def _default_cache_dir(environ: MutableMapping[str, str] | None = None) -> Path:
    source = environ if environ is not None else os.environ
    paths = resolve_te2_paths(source)
    return paths.cache_home / "framework" / "build"


def _server_binary_name() -> str:
    suffix = ".exe" if sys.platform == "win32" else ""
    return f"{SERVER_PACKAGE}{suffix}"


def _rust_source_fingerprint(manifest: Path, *, profile: str, features: Sequence[str],
                             inputs: Sequence[str] | None = None,
                             shared_inputs: Sequence[str] = ("../asset_gzip.rs",)) -> str:
    workspace = manifest.parent
    hasher = hashlib.sha256()
    hasher.update(b"te2-server-build-cache-v2\0")
    hasher.update(str(workspace.resolve()).encode("utf-8", "surrogateescape"))
    hasher.update(b"\0")
    hasher.update(profile.encode("utf-8"))
    hasher.update(b"\0")
    hasher.update(",".join(sorted(features)).encode("utf-8"))
    hasher.update(b"\0")
    hasher.update(sys.platform.encode("utf-8"))
    hasher.update(b"\0")
    uname_result = os.uname() if hasattr(os, "uname") else None
    hasher.update(uname_result.machine.encode("utf-8") if uname_result is not None else b"")
    paths = _rust_fingerprint_paths(workspace) if inputs is None else sorted({
        path for pattern in inputs for path in workspace.glob(pattern) if path.is_file()
    })
    for path in paths:
        if not path.resolve().is_relative_to(workspace.resolve()):
            raise SystemExit('Native build fingerprint source escapes its workspace')
        rel = path.relative_to(workspace).as_posix()
        hasher.update(b"\0path:")
        hasher.update(rel.encode("utf-8", "surrogateescape"))
        hasher.update(b"\0")
        hasher.update(path.read_bytes())
    for relative in sorted(shared_inputs):
        shared = workspace / relative
        if shared.is_file():
            hasher.update(b'\0' + relative.encode('utf-8') + b'\0' + shared.read_bytes())
    return hasher.hexdigest()[:24]


def _rust_fingerprint_paths(workspace: Path) -> list[Path]:
    candidates: list[Path] = []
    for relative in ("Cargo.toml", "Cargo.lock"):
        path = workspace / relative
        if path.is_file():
            candidates.append(path)
    crates_root = workspace / "crates"
    if crates_root.is_dir():
        candidates.extend(path for path in crates_root.rglob("Cargo.toml") if path.is_file())
        candidates.extend(path for path in crates_root.rglob("*.rs") if path.is_file())
    return sorted(candidates)


def _reserve_local_port(host: str) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def _start_runtime_bridge(env: dict[str, str]) -> subprocess.Popen[bytes]:
    command = [
        sys.executable,
        str(_source_root() / "bootstrap" / "runtime_bridge.py"),
        "--host",
        env["TE2_RUNTIME_BRIDGE_HOST"],
        "--port",
        env["TE2_RUNTIME_BRIDGE_PORT"],
    ]
    child = subprocess.Popen(command, env=env)
    time.sleep(0.2)
    if child.poll() is not None:
        raise SystemExit(child.returncode or 1)
    return child


def _stop_process(child: subprocess.Popen[bytes], label: str) -> None:
    if child.poll() is not None:
        return
    child.terminate()
    try:
        child.wait(timeout=5)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
