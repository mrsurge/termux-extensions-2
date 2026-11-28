from pathlib import Path
import subprocess
import asyncio
import base64
import json
import os
import pty
import sys

import pytest

from app.apps.code_te2.task_terminal_launch import keep_task_output, task_shell_argv


def test_literal_task_fields(tmp_path: Path) -> None:
    source = tmp_path / "space ' $(touch UNEXPECTED) %d.py"
    argv = task_shell_argv("printf '%s\\n'", ("%f", "%d", "%%f", ""), source, "sh")
    result = subprocess.run(argv, cwd=tmp_path, check=True, capture_output=True, text=True)
    assert result.stdout == f"{source}\n{source.parent}\n%f\n\n"
    assert not (tmp_path / "UNEXPECTED").exists()


def test_task_shell_exit_status(tmp_path: Path) -> None:
    rc = tmp_path / "custom rc"
    rc.write_text("export TE2_TASK_TEST=91\n")
    argv = task_shell_argv("sh", ("-c", 'exit "$TE2_TASK_TEST"'), tmp_path / "x",
                           f"bash --rcfile '{rc}' -i")
    assert subprocess.run(argv, capture_output=True).returncode == 91
    with pytest.raises(ValueError, match="Unsupported"):
        task_shell_argv("true", (), tmp_path / "x", "unknown")


def test_retention() -> None:
    for code in (0, 1, None):
        assert keep_task_output("keepOutput", code)
        assert not keep_task_output("alwaysClose", code)
        assert keep_task_output("closeOnSuccess", code) == (code != 0)


def test_short_task_final_output_survives_process_exit(tmp_path: Path) -> None:
    from app.apps.code_te2.runner_profile_shell_manager import LAUNCHER_ENTRYPOINT
    from app.apps.code_te2.terminal_screen_projection import TerminalScreenProjectionRegistry

    argv = task_shell_argv("sh", ("-c", 'printf "%s" "$FINAL_TEXT"; exit 19'), tmp_path / "src", "sh")
    payload = base64.b64encode(json.dumps({"argv": argv, "env": {"FINAL_TEXT": "last bytes"}}).encode()).decode()
    master, slave = pty.openpty()
    try:
        result = subprocess.run([sys.executable, str(LAUNCHER_ENTRYPOINT), "--terminal-task"],
                                env={**os.environ, "TE2_RUN_PROFILE_COMMAND_B64": payload},
                                stdin=slave, stdout=slave, stderr=slave, timeout=5)
        assert result.returncode == 19
        os.set_blocking(master, False)
        raw = os.read(master, 4096)
        assert raw == b"last bytes"
    finally:
        os.close(slave)
        os.close(master)
    log = tmp_path / "task.stdout.log"
    log.write_bytes(raw)
    snapshot = asyncio.run(TerminalScreenProjectionRegistry().checkpoint(
        "short-task", log, columns=80, lines=24))
    assert "last bytes" in snapshot.ansi
