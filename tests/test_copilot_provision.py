from pathlib import Path
import subprocess
import json

import pytest

from app.apps.code_te2 import copilot_provision as cp


def test_android_private_watcher_and_verified_reuse(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    node = tmp_path / "node"
    node.touch()
    rg = tmp_path / "rg"
    rg.touch(mode=0o755)
    root = tmp_path / cp.VERSION
    monkeypatch.setattr(cp, "resolve_node_toolchain", lambda **kw: (node, tmp_path / "npm"))
    monkeypatch.setattr(cp, "inspect_node_identity", lambda n: {"platform":"android", "arch":"arm64"})
    monkeypatch.setattr(cp, "node_toolchain_env", lambda n: {"PATH":str(tmp_path)})
    installs = []
    def run(argv: list[str], cwd: Path, env: dict[str, str], timeout: int = 20) -> str:
        if argv[1] == "-p":
            return str(node)
        if argv[1] == "ci":
            assert "--ignore-scripts" in argv
            assert (cwd / "package-lock.json").is_file()
            installs.append(cwd.name)
            target = (cwd / "node_modules/@parcel/watcher-android-arm64/watcher.node"
                      if cwd.name == "watcher" else cwd / cp.DIST / "language-server.js")
            target.parent.mkdir(parents=True)
            target.write_bytes(b"fixture")
            return ""
        assert env["GITHUB_COPILOT_RIPGREP_PATH_OVERRIDE"] == str(rg)
        if argv[1] == "-e":
            assert Path(argv[-1]) == cwd / cp.DIST / cp.WATCHER
            assert Path(argv[-1]).read_bytes() == b"fixture"
            return ""
        assert argv[-1] == "--version"
        return cp.VERSION
    monkeypatch.setattr(cp, "_run", run)
    monkeypatch.setattr(cp, "copilot_root", lambda: root)
    rg.unlink()
    assert cp.install_copilot() == {"status": "failed", "message": "Install ripgrep in Termux and try again."}
    assert not installs
    rg.touch(mode=0o755)
    cp._provision(root)
    cp._provision(root)
    assert installs == ["runtime", "watcher"]
    assert json.loads((root / "runtime-manifest.json").read_text())["rg"] == str(rg)
    def fail(*args: object) -> None:
        raise subprocess.CalledProcessError(1, "node")
    monkeypatch.setattr(cp, "_verify", fail)
    with pytest.raises(subprocess.CalledProcessError):
        cp._provision(root)
    assert (root / cp.DIST / cp.WATCHER).read_bytes() == b"fixture"
    assert not list(tmp_path.glob(".provision-*"))
