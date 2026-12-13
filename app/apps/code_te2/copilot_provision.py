"""Consent-only, server-local Copilot installation. Never use a project npmrc."""
from __future__ import annotations

import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from app.node_toolchain import (
    NodeToolchainError, inspect_node_identity, node_toolchain_env, resolve_node_toolchain,
)
from app.te2_paths import te2_data_home

VERSION = "1.580.1"
PACKAGES = Path(__file__).parent / "copilot_runtime"
DIST = Path("node_modules/@github/copilot-language-server/dist")
WATCHER = Path("compiled/android/arm64/watcher.node")


def copilot_root() -> Path:
    return (te2_data_home() / "copilot" / VERSION).resolve()


def _run(argv: list[str], cwd: Path, env: dict[str, str], timeout: int = 20) -> str:
    return subprocess.run(argv, cwd=cwd, env=env, capture_output=True, text=True,
                          check=True, timeout=timeout).stdout.strip()


def _install(packages: Path, target: Path, npm: Path, env: dict[str, str]) -> None:
    target.mkdir(parents=True, exist_ok=True)
    for name in ("package.json", "package-lock.json"):
        shutil.copyfile(packages / name, target / name)
    _run([str(npm), "ci", "--ignore-scripts", "--omit=optional", "--no-audit",
          "--no-fund", "--no-global", "--fetch-retries=1"], target, env, 180)


def _verify(root: Path, node: Path, env: dict[str, str], android: bool) -> None:
    dist = root / DIST
    if android:
        _run([str(node), "-e", "require(process.argv[1])", str(dist / WATCHER)], root, env)
    version = _run([str(node), str(dist / "language-server.js"), "--version"], root, env)
    if VERSION not in version:
        raise ValueError("Unexpected Copilot version")


def _provision(root: Path) -> str | None:
    """Return a prerequisite hint, or None after successful verification."""
    node, npm = resolve_node_toolchain(node_override_key="TE2_COPILOT_NODE",
                                       npm_override_key="TE2_COPILOT_NPM")
    env = node_toolchain_env(node)
    identity = inspect_node_identity(node)
    android = identity["platform"] == "android"
    if android and identity["arch"] != "arm64":
        raise RuntimeError("Unsupported Android architecture")
    root.parent.mkdir(parents=True, exist_ok=True)
    # nodejs-wheel exposes Python launchers. fork() needs the actual Node executable.
    binary = Path(_run([str(node), "-p", "process.execPath"], root.parent, env))
    if not binary.is_absolute() or not binary.is_file():
        raise NodeToolchainError("Invalid Node executable")
    rg = ""
    if android:
        rg = shutil.which("rg", path=env.get("PATH")) or ""
        if not rg:
            return "Install ripgrep in Termux and try again."
        env["GITHUB_COPILOT_RIPGREP_PATH_OVERRIDE"] = rg
    metadata: dict[str, object] = {"version": VERSION, "node": str(binary), "rg": rg,
                                   "android": android, "identity": identity}
    manifest = json.dumps(metadata, sort_keys=True)
    with (root.parent / ".install.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        current = root / "runtime-manifest.json"
        if current.is_file() and current.read_text(encoding="utf8") == manifest:
            try:
                _verify(root, binary, env, android)
                return None
            except (OSError, subprocess.SubprocessError, ValueError):
                pass
        with tempfile.TemporaryDirectory(dir=root.parent, prefix=".provision-") as temp:
            stage = Path(temp) / "runtime"
            _install(PACKAGES, stage, npm, env)
            if android:
                watcher = Path(temp) / "watcher"
                _install(PACKAGES / "android", watcher, npm, env)
                binding = stage / DIST / WATCHER
                binding.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(watcher / "node_modules/@parcel/watcher-android-arm64/watcher.node", binding)
                binding.chmod(0o644)
            _verify(stage, binary, env, android)
            (stage / current.name).write_text(manifest, encoding="utf8")
            old = Path(temp) / "previous"
            if root.exists():
                root.rename(old)
            try:
                stage.rename(root)
            except OSError:
                if old.exists():
                    old.rename(root)
                raise
    return None


def install_copilot() -> dict[str, str]:
    try:
        hint = _provision(copilot_root())
        if hint:
            return {"status": "failed", "message": hint}
    except NodeToolchainError:
        return {"status": "failed", "message": "Node.js and npm are required on the server."}
    except FileNotFoundError:
        return {"status": "failed", "message": "A required runtime file is missing."}
    except subprocess.TimeoutExpired:
        return {"status": "failed", "message": "Installation timed out. Check the server connection."}
    except (OSError, subprocess.SubprocessError, ValueError, RuntimeError):
        return {"status": "failed", "message": "Could not install or verify Copilot on this server."}
    return {"status": "installed"}
