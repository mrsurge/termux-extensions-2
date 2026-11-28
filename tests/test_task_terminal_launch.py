from pathlib import Path
import subprocess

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
