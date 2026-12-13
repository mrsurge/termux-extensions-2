"""Best-effort runtime discovery, never on the WBA launch critical path."""
# pyright: strict
from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
import shutil
import subprocess
import sys
from collections.abc import Mapping

log = logging.getLogger(__name__)


def _termux_node(environ: Mapping[str, str]) -> str | None:
    prefix = environ.get("PREFIX", "")
    if sys.platform != "android" and prefix.rstrip("/") != "/data/data/com.termux/files/usr":
        return None
    node = Path(prefix or "/data/data/com.termux/files/usr") / "opt/nodejs-24/bin/node"
    return str(node) if node.is_file() and os.access(node, os.X_OK) else None


def discover_runtime(environ: Mapping[str, str]) -> str:
    """Background only: an installed Bun may have broken dynamic library links."""
    override = environ.get("TE2_WORKBENCH_ADAPTER_NODE_BIN", "").strip()
    if override:
        return override
    bun = shutil.which("bun", path=environ.get("PATH", os.defpath))
    if bun:
        try:
            subprocess.run([bun, "--version"], env=environ, check=True, timeout=2,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return bun
        except (OSError, subprocess.SubprocessError) as exc:
            log.warning("Bun startup check failed; trying Node: %s", exc)
    termux = _termux_node(environ)
    if termux:
        return termux
    # Desktop installations can ship Node alongside the Python interpreter.
    host_python = environ.get("CODE_TE2_HOST_PYTHON_EXECUTABLE") or sys.executable
    bundled_node = Path(host_python).parent / "node"
    if bundled_node.is_file() and os.access(bundled_node, os.X_OK):
        return str(bundled_node)
    return shutil.which("node", path=environ.get("PATH", os.defpath)) or "node"


class WorkbenchRuntimeDiscovery:
    def __init__(self) -> None:
        self._task: asyncio.Task[str] | None = None

    def start(self) -> None:
        if self._task is not None:
            return
        environ = dict(os.environ)

        async def discover() -> str:
            try:
                return await asyncio.to_thread(discover_runtime, environ)
            except Exception:
                log.exception("WBA runtime discovery failed; retaining Node default")
                return _termux_node(environ) or "node"

        self._task = asyncio.create_task(discover(), name="code_te2_wba_runtime_discovery")

    def selected(self) -> str:
        # Launch takes a snapshot, never awaits discovery or changes a live shell.
        override = os.environ.get("TE2_WORKBENCH_ADAPTER_NODE_BIN", "").strip()
        if override:
            return override
        task = self._task
        if task is not None and task.done() and not task.cancelled():
            return task.result()
        return _termux_node(os.environ) or "node"

    async def stop(self) -> None:
        task, self._task = self._task, None
        if task is not None:
            _ = task.cancel()
            await asyncio.gather(task, return_exceptions=True)


workbench_runtime_discovery = WorkbenchRuntimeDiscovery()
