"""Launch policy for a task-owned PTY. Never write task text into a live PTY."""
from __future__ import annotations

from pathlib import Path
import re
import shlex
from typing import Literal

from app.libs.system_shell import system_shell_command


AfterRun = Literal["closeOnSuccess", "keepOutput", "alwaysClose"]
_FIELD = re.compile(r"%[%fd]")


def keep_task_output(policy: AfterRun, exit_code: int | None) -> bool:
    # An unknown exit code is not a successful run.
    return policy == "keepOutput" or (policy == "closeOnSuccess" and exit_code != 0)


def task_shell_argv(command: str, args: tuple[str, ...], source: Path,
                    custom_shell: str | None = None) -> list[str]:
    """Custom-style exec/argv; expand field codes after tokenization, once."""
    if not source.is_absolute():
        raise ValueError("Expected the resolved Play target")
    words = shlex.split(command)
    if not words or not words[0]:
        raise ValueError("A task executable is required")
    replacements = {"%%": "%", "%f": str(source), "%d": str(source.parent)}
    def substitute(match: re.Match[str]) -> str:
        return replacements[match.group()]

    expanded = [_FIELD.sub(substitute, word) for word in (*words, *args)]
    if custom_shell is None:
        # This shell runs a command, not an interactive prompt.
        shell = system_shell_command()[:1]
    else:
        shell = shlex.split(custom_shell)
    if not shell or not shell[0]:
        raise ValueError("Custom shell executable is required")
    name = Path(shell[0]).name
    if name == "fish":
        # Fish single quotes process both escaped quotes and escaped backslashes.
        line = " ".join("'" + w.replace("\\", "\\\\").replace("'", "\\'") + "'" for w in expanded)
    elif name in {"sh", "bash", "dash", "ash", "zsh", "ksh"}:
        line = shlex.join(expanded)
    else:
        raise ValueError(f"Unsupported task command shell: {name}")
    if any("\x00" in part for part in (*shell, line)):
        raise ValueError("Task launch contains NUL")
    return [*shell, "-c", line]
