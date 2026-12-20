from __future__ import annotations

import json
from pathlib import Path
import shlex
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from typing import Any, cast

from desktop_client import electron_runtime


IDENTITY = {
    "platform": "linux",
    "arch": "x64",
    "modules": "137",
    "node": "22.23.1",
}


class DesktopElectronRuntimeTests(unittest.TestCase):
    temporary = cast(tempfile.TemporaryDirectory[str], cast(object, None))
    home = Path()
    node = Path()
    npm = Path()
    environ: dict[str, str] = {}
    labels: list[str] = []

    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        root = Path(self.temporary.name)
        self.home = root / "home"
        self.home.mkdir()
        self.node = root / "toolchain" / "node"
        self.npm = root / "toolchain" / "npm"
        self.node.parent.mkdir()
        for executable in (self.node, self.npm):
            executable.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
            executable.chmod(0o755)
        self.environ = {
            "HOME": str(self.home),
            "PATH": str(self.node.parent),
            "TE2_DATA_HOME": str(root / "data"),
            "TE2_CACHE_HOME": str(root / "cache"),
            "XDG_DATA_HOME": str(root / "xdg-data"),
        }
        self.labels: list[str] = []
        self.arch = "x64"

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def _fake_run_checked(
        self,
        command: list[str],
        *,
        cwd: Path,
        env: dict[str, str],
        label: str,
        timeout: int = 1800,
    ) -> None:
        del command, env, timeout
        self.labels.append(label)
        if label != "Electron application packaging":
            return
        output = cwd / "build" / f"TE2Desktop-linux-{self.arch}"
        (output / "resources").mkdir(parents=True)
        (output / "resources" / "app.asar").write_bytes(b"asar")
        for name in ("TE2Desktop", "TE2Desktop-bin"):
            path = output / name
            path.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
            path.chmod(0o755)

    def _patches(self) -> tuple[Any, Any, Any, Any, Any]:
        return (
            patch.object(
                electron_runtime,
                "resolve_node_toolchain",
                return_value=(self.node, self.npm),
            ),
            patch.object(
                electron_runtime,
                "inspect_node_identity",
                return_value={**IDENTITY, "arch": self.arch},
            ),
            patch.object(electron_runtime, "_host_libc_name", return_value="glibc"),
            patch.object(
                electron_runtime,
                "_free_bytes",
                return_value=electron_runtime.MINIMUM_FREE_BYTES + 1,
            ),
            patch.object(electron_runtime, "_run_checked", side_effect=self._fake_run_checked),
        )

    def test_arm64_uses_native_output_and_distinct_cache_identity(self) -> None:
        self.arch = "arm64"
        patches = self._patches()
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            runtime = electron_runtime.ensure_desktop_runtime(
                environ=self.environ, install_integration=False,
            )
        self.assertTrue(runtime.executable.is_file())
        self.assertTrue(runtime.root.name.startswith("linux-arm64-node"))

    def test_install_is_atomic_reusable_and_writes_xdg_integration(self) -> None:
        patches = self._patches()
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            first = electron_runtime.ensure_desktop_runtime(environ=self.environ)
            self.assertTrue(first.executable.is_file())
            self.assertTrue(first.launcher.is_file())
            self.assertEqual(
                self.labels,
                [
                    "Electron dependency installation",
                    "Electron source compilation",
                    "Electron application packaging",
                ],
            )
            second = electron_runtime.ensure_desktop_runtime(environ=self.environ)

        self.assertEqual(second.root, first.root)
        self.assertEqual(len(self.labels), 3)
        current = electron_runtime.desktop_runtime_base(self.environ) / "current"
        self.assertTrue(current.is_symlink())
        self.assertEqual(current.resolve(), first.root)
        integration = electron_runtime.desktop_integration_paths(self.environ)
        self.assertEqual(integration.wrapper.stat().st_mode & 0o777, 0o755)
        self.assertIn("desktop_client.electron_cli launch", integration.wrapper.read_text())
        self.assertIn(shlex.quote(sys.executable), integration.wrapper.read_text())
        desktop_entry = integration.desktop_entry.read_text()
        self.assertIn("Terminal=false", desktop_entry)
        self.assertIn(f'Exec="{integration.wrapper}"', desktop_entry)
        self.assertNotIn("TryExec=", desktop_entry)
        self.assertTrue(integration.icon.is_file())
        receipt = json.loads(integration.receipt.read_text(encoding="utf-8"))
        self.assertEqual(receipt["runtimeFingerprint"], first.fingerprint)

    def test_force_rebuild_replaces_same_fingerprint(self) -> None:
        patches = self._patches()
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            first = electron_runtime.ensure_desktop_runtime(environ=self.environ)
            marker = first.root / electron_runtime.RUNTIME_MARKER
            marker.write_text("broken", encoding="utf-8")
            repaired = electron_runtime.ensure_desktop_runtime(
                force=True,
                environ=self.environ,
            )
        self.assertEqual(first.root, repaired.root)
        self.assertEqual(len(self.labels), 6)
        self.assertIsNotNone(electron_runtime.current_desktop_runtime(self.environ))

    def test_three_runtime_fingerprints_retain_only_current_and_previous(self) -> None:
        patches = self._patches()
        digests = ["a" * 64, "b" * 64, "c" * 64]
        with (
            patches[0],
            patches[1],
            patches[2],
            patches[3],
            patches[4],
            patch.object(electron_runtime, "_source_digest", side_effect=digests),
        ):
            first = electron_runtime.ensure_desktop_runtime(environ=self.environ)
            second = electron_runtime.ensure_desktop_runtime(environ=self.environ)
            third = electron_runtime.ensure_desktop_runtime(environ=self.environ)

        base = electron_runtime.desktop_runtime_base(self.environ)
        self.assertEqual((base / "current").resolve(), third.root)
        self.assertEqual((base / "previous").resolve(), second.root)
        self.assertFalse(first.root.exists())
        retained = {path.name for path in (base / "runtimes").iterdir() if path.is_dir()}
        self.assertEqual(retained, {second.fingerprint, third.fingerprint})

    def test_cache_hit_repairs_missing_owned_desktop_entry(self) -> None:
        patches = self._patches()
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            first = electron_runtime.ensure_desktop_runtime(environ=self.environ)
            integration = electron_runtime.desktop_integration_paths(self.environ)
            integration.desktop_entry.unlink()
            second = electron_runtime.ensure_desktop_runtime(environ=self.environ)

        self.assertEqual(first.root, second.root)
        self.assertTrue(integration.desktop_entry.is_file())
        self.assertEqual(len(self.labels), 3)

    def test_managed_launcher_override_uses_stable_te2_command(self) -> None:
        stable_te2 = self.home / ".local" / "bin" / "te2"
        stable_te2.parent.mkdir(parents=True)
        stable_te2.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        stable_te2.chmod(0o755)
        environment = {
            **self.environ,
            electron_runtime.DESKTOP_TE2_COMMAND_OVERRIDE: str(stable_te2),
        }
        patches = self._patches()
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            electron_runtime.ensure_desktop_runtime(environ=environment)

        integration = electron_runtime.desktop_integration_paths(environment)
        wrapper = integration.wrapper.read_text(encoding="utf-8")
        self.assertIn(f"exec {shlex.quote(str(stable_te2))} desktop launch", wrapper)
        self.assertNotIn(shlex.quote(sys.executable), wrapper)

    def test_launch_reconciles_runtime_with_current_source(self) -> None:
        runtime = electron_runtime.ElectronRuntime(
            root=self.home / "runtime",
            executable=self.home / "runtime" / "TE2Desktop-bin",
            launcher=self.home / "runtime" / "TE2Desktop",
            fingerprint="current-source",
            version="1.0.0",
            identity=IDENTITY.copy(),
        )
        completed = Mock(returncode=0)
        with (
            patch.object(
                electron_runtime,
                "ensure_desktop_runtime",
                return_value=runtime,
            ) as ensure,
            patch.object(
                electron_runtime.subprocess,
                "run",
                return_value=completed,
            ) as run,
        ):
            result = electron_runtime.launch_desktop_runtime(
                ["--test"],
                environ=self.environ,
                home=self.home,
            )

        self.assertEqual(result, 0)
        ensure.assert_called_once_with(
            install_integration=False,
            environ=self.environ,
            home=self.home,
        )
        self.assertEqual(run.call_args.args[0], [str(runtime.launcher), "--test"])

    def test_integration_failure_restores_prior_runtime(self) -> None:
        patches = self._patches()
        with (
            patches[0],
            patches[1],
            patches[2],
            patches[3],
            patches[4],
            patch.object(
                electron_runtime,
                "_source_digest",
                side_effect=["a" * 64, "b" * 64],
            ),
        ):
            first = electron_runtime.ensure_desktop_runtime(environ=self.environ)
            with patch.object(
                electron_runtime,
                "install_desktop_integration",
                side_effect=electron_runtime.ElectronRuntimeError("integration failed"),
            ):
                with self.assertRaisesRegex(
                    electron_runtime.ElectronRuntimeError,
                    "integration failed",
                ):
                    electron_runtime.ensure_desktop_runtime(environ=self.environ)

        base = electron_runtime.desktop_runtime_base(self.environ)
        self.assertEqual((base / "current").resolve(), first.root)
        self.assertFalse((base / "previous").exists())
        retained = [path for path in (base / "runtimes").iterdir() if path.is_dir()]
        self.assertEqual(retained, [first.root])

    def test_low_disk_blocks_build_but_not_current_status(self) -> None:
        patches = self._patches()
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            runtime = electron_runtime.ensure_desktop_runtime(environ=self.environ)
        with patch.object(electron_runtime, "_free_bytes", return_value=0):
            status = electron_runtime.desktop_runtime_status(self.environ)
        self.assertTrue(status["installed"])
        self.assertEqual(status["runtimeRoot"], str(runtime.root))

    def test_uninstall_preserves_modified_integration_file(self) -> None:
        patches = self._patches()
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            electron_runtime.ensure_desktop_runtime(environ=self.environ)
        integration = electron_runtime.desktop_integration_paths(self.environ)
        integration.wrapper.write_text("user modified\n", encoding="utf-8")

        result = electron_runtime.uninstall_desktop_runtime(self.environ)

        self.assertTrue(integration.wrapper.is_file())
        preserved = cast(list[str], result["preserved"])
        self.assertIn(str(integration.wrapper), preserved)
        self.assertFalse(integration.desktop_entry.exists())
        self.assertFalse(integration.icon.exists())
        self.assertFalse(electron_runtime.desktop_runtime_base(self.environ).exists())

    def test_install_refuses_unowned_integration_file(self) -> None:
        integration = electron_runtime.desktop_integration_paths(self.environ)
        integration.wrapper.parent.mkdir(parents=True)
        integration.wrapper.write_text("unrelated command\n", encoding="utf-8")
        patches = self._patches()
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            with self.assertRaisesRegex(
                electron_runtime.ElectronRuntimeError,
                "Refusing to overwrite an unowned",
            ):
                electron_runtime.ensure_desktop_runtime(environ=self.environ)
        self.assertEqual(
            integration.wrapper.read_text(encoding="utf-8"),
            "unrelated command\n",
        )
        self.assertFalse(integration.desktop_entry.exists())
        self.assertFalse(integration.icon.exists())

    def test_rejects_unsupported_or_old_node_identity(self) -> None:
        with patch.object(electron_runtime, "_host_libc_name", return_value="glibc"):
            with self.assertRaisesRegex(electron_runtime.ElectronRuntimeError, "Linux x86-64"):
                electron_runtime._validate_identity(
                    {**IDENTITY, "platform": "android", "arch": "arm64"}
                )
            with self.assertRaisesRegex(electron_runtime.ElectronRuntimeError, "Linux x86-64 and ARM64"):
                electron_runtime._validate_identity({**IDENTITY, "arch": "arm"})
            with self.assertRaisesRegex(electron_runtime.ElectronRuntimeError, "22.12.0"):
                electron_runtime._validate_identity({**IDENTITY, "node": "20.19.0"})

    def test_packaged_source_is_bounded(self) -> None:
        names = [name for name, _path in electron_runtime._iter_source_files()]
        self.assertIn("electron/package-lock.json", names)
        self.assertIn("android_shell/settings.html", names)
        self.assertIn("desktop_asset_inventory.json", names)
        self.assertIn(
            "app/apps/code_te2/main_page/frontend/ui/component-runtime/index.ts",
            names,
        )
        self.assertIn("app/static/js/te_dialog.mjs", names)
        self.assertIn("app/static/js/te_app_install.mjs", names)
        self.assertIn("app/static/js/te_modal_surface_portal.mjs", names)
        self.assertIn("app/apps/code_te2/src/rpc/value-types.ts", names)
        self.assertFalse(any("node_modules" in name for name in names))
        self.assertFalse(any(name.startswith("electron/build/") for name in names))
        self.assertFalse(any(name.endswith(".test.ts") for name in names))
        self.assertFalse(any("heap" in name.lower() for name in names))
        self.assertFalse(any("tracemalloc" in name for name in names))
        self.assertFalse(any("process-tree-samples" in name for name in names))
        self.assertFalse(any(name.endswith("/README.md") for name in names))

    def test_desktop_installer_and_build_inputs_are_staged(self) -> None:
        workspace = self.home / "installer-source-stage"
        electron = electron_runtime._copy_packaged_source(workspace)
        main = electron / "src" / "main"
        self.assertIn('"./framework-installer"', (main / "index.ts").read_text())
        installer = (main / "framework-installer.ts").read_text()
        for name in ("child-supervisor", "output-pump"):
            self.assertIn(f"'./vendor/electromux/{name}'", installer)
            self.assertTrue((main / "vendor" / "electromux" / f"{name}.ts").is_file())
        self.assertTrue((electron / "src/inspector/ERUDA-LICENSE").is_file())
        inspector = electron / "src/inspector"
        self.assertIn('"./vendor/eruda.js"', (inspector / "mobile.ts").read_text())
        self.assertTrue((inspector / "vendor/eruda.js").is_file())

    def test_staged_component_runtime_dependency_resolves(self) -> None:
        workspace = self.home / "source-stage"
        electron_runtime._copy_packaged_source(workspace)
        runtime = workspace / "app/apps/code_te2/main_page/frontend/ui/component-runtime"
        dependency = (runtime / "../../../../src/rpc/value-types.ts").resolve()
        self.assertTrue(dependency.is_file())
        self.assertEqual(
            dependency.read_bytes(),
            electron_runtime.SHARED_COMPONENT_DEPENDENCIES[0].read_bytes(),
        )
        self.assertIn(
            "../../../../src/rpc/value-types.ts",
            (runtime / "jsx-runtime.ts").read_text(encoding="utf-8"),
        )

    def test_shared_component_dependency_changes_source_digest(self) -> None:
        before = electron_runtime._source_digest()
        dependency = electron_runtime.SHARED_COMPONENT_DEPENDENCIES[0]
        original_read_bytes = Path.read_bytes

        def changed_read_bytes(path: Path) -> bytes:
            content = original_read_bytes(path)
            return content + b"\n// changed dependency\n" if path == dependency else content

        with patch.object(Path, "read_bytes", changed_read_bytes):
            self.assertNotEqual(before, electron_runtime._source_digest())

    def test_missing_shared_component_dependency_fails_before_build(self) -> None:
        dependency = electron_runtime.SHARED_COMPONENT_DEPENDENCIES[0]
        original_is_file = Path.is_file

        def dependency_is_file(path: Path) -> bool:
            return False if path == dependency else original_is_file(path)

        with patch.object(Path, "is_file", dependency_is_file):
            with self.assertRaisesRegex(electron_runtime.ElectronRuntimeError, "value-types"):
                electron_runtime._iter_source_files()


if __name__ == "__main__":
    unittest.main()
