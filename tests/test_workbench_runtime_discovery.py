# pyright: strict
from __future__ import annotations

import asyncio
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import unittest
from unittest.mock import patch

from app.apps.code_te2 import workbench_runtime_discovery as runtime


class RuntimeDiscoveryTests(unittest.IsolatedAsyncioTestCase):
    def test_bun_preferred_after_background_probe(self) -> None:
        with patch.object(shutil, "which", return_value="/tools/bun") as which, patch.object(subprocess, "run") as probe:
            self.assertEqual(runtime.discover_runtime({"PATH": "/tools"}), "/tools/bun")
            which.assert_called_once_with("bun", path="/tools")
            self.assertEqual(probe.call_args.args[0], ["/tools/bun", "--version"])
            self.assertTrue(probe.call_args.kwargs["check"])
            self.assertEqual(probe.call_args.kwargs["timeout"], 2)

    def test_broken_bun_falls_back_to_termux_node(self) -> None:
        prefix = "/data/data/com.termux/files/usr"
        for failure in (subprocess.CalledProcessError(1, "bun"), subprocess.TimeoutExpired("bun", 2), OSError()):
            with self.subTest(failure=failure), patch.object(shutil, "which", return_value="/tools/bun"), \
                    patch.object(subprocess, "run", side_effect=failure), patch.object(Path, "is_file", return_value=True), \
                    patch.object(os, "access", return_value=True), self.assertLogs(runtime.log, level="WARNING"):
                self.assertEqual(runtime.discover_runtime({"PREFIX": prefix}), prefix + "/opt/nodejs-24/bin/node")

    def test_termux_uses_versioned_node_without_bun(self) -> None:
        with patch.object(shutil, "which", return_value=None), patch.object(Path, "is_file", return_value=True), patch.object(os, "access", return_value=True):
            prefix = "/data/data/com.termux/files/usr"
            self.assertEqual(runtime.discover_runtime({"PREFIX": prefix}), prefix + "/opt/nodejs-24/bin/node")

    def test_node_without_bun_or_npm(self) -> None:
        with patch.object(shutil, "which", side_effect=[None, "/tools/node"]), patch.object(Path, "is_file", return_value=False):
            self.assertEqual(runtime.discover_runtime({"PATH": "/tools"}), "/tools/node")

    def test_packaged_node_is_preserved(self) -> None:
        with patch.object(shutil, "which", return_value=None), patch.object(Path, "is_file", return_value=True), patch.object(os, "access", return_value=True):
            self.assertEqual(runtime.discover_runtime({}), str(Path(sys.executable).parent / "node"))

    def test_explicit_override_is_preserved(self) -> None:
        with patch.object(shutil, "which") as which:
            self.assertEqual(runtime.discover_runtime({"TE2_WORKBENCH_ADAPTER_NODE_BIN": "/custom/node"}), "/custom/node")
            which.assert_not_called()

    def test_node_discovery_uses_host_not_private_python(self) -> None:
        with patch.object(shutil, "which", return_value=None), patch.object(Path, "is_file", return_value=True), patch.object(os, "access", return_value=True):
            self.assertEqual(runtime.discover_runtime({
                "CODE_TE2_HOST_PYTHON_EXECUTABLE": "/host/venv/bin/python",
            }), "/host/venv/bin/node")

    async def test_pending_discovery_does_not_block_launch(self) -> None:
        release = threading.Event()
        entered = threading.Event()

        def slow_discovery(_env: object) -> str:
            entered.set()
            _ = release.wait(timeout=5)
            return "/tools/bun"

        discovery = runtime.WorkbenchRuntimeDiscovery()
        with patch.dict(os.environ, {"TE2_WORKBENCH_ADAPTER_NODE_BIN": ""}), patch.object(runtime, "discover_runtime", slow_discovery):
            try:
                discovery.start()
                self.assertTrue(await asyncio.to_thread(entered.wait, 2))
                self.assertEqual(discovery.selected(), "node")
                release.set()
                async with asyncio.timeout(2):
                    while discovery.selected() == "node":
                        await asyncio.sleep(0.001)
                self.assertEqual(discovery.selected(), "/tools/bun")
            finally:
                release.set()
                await discovery.stop()
            self.assertEqual(discovery.selected(), "node")

    async def test_discovery_error_retains_node(self) -> None:
        discovery = runtime.WorkbenchRuntimeDiscovery()
        with patch.dict(os.environ, {"TE2_WORKBENCH_ADAPTER_NODE_BIN": ""}), patch.object(runtime, "discover_runtime", side_effect=OSError("unavailable")), self.assertLogs(runtime.log, level="ERROR"):
            discovery.start()
            await asyncio.sleep(0.05)
            self.assertEqual(discovery.selected(), "node")
            await discovery.stop()
