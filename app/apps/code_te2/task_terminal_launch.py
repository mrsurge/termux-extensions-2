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
    """Interpret the task command as shell source, never the file names or args."""
    if not source.is_absolute():
        raise ValueError("Expected the resolved Play target")
    if not command.strip():
        raise ValueError("A task executable is required")
    replacements = {"%%": "%", "%f": str(source), "%d": str(source.parent)}
    def substitute(match: re.Match[str]) -> str:
        return replacements[match.group()]

    expanded = [_FIELD.sub(substitute, word) for word in args]
    if custom_shell is None:
        # This shell runs a command, not an interactive prompt.
        shell = system_shell_command()[:1]
    else:
        shell = shlex.split(custom_shell)
    if not shell or not shell[0]:
        raise ValueError("Custom shell executable is required")
    name = Path(shell[0]).name
    if name not in {"sh", "bash", "dash", "ash", "zsh", "ksh", "fish"}:
        raise ValueError(f"Unsupported task command shell: {name}")
    # -c consumes $0 on POSIX shells; fish starts directly at $argv[1].
    def parameter(index: int) -> str:
        return f"$argv[{index}]" if name == "fish" else "${" + str(index) + "}"

    parts: list[str] = []
    quote = ""
    i = 0
    while i < len(command):
        char = command[i]
        field = command[i:i + 2]
        if char == "\\" and quote != "'":
            parts.append(field)
            i += 2
            continue
        if field in replacements:
            if field == "%%":
                parts.append("%")
            else:
                ref = parameter(1 if field == "%f" else 2)
                # Temporarily leave single quotes; double quotes already expand.
                parts.append(ref if quote == '"' else quote + '"' + ref + '"' + quote)
            i += 2
            continue
        if char in {"'", '"'} and quote in {"", char}:
            quote = "" if quote else char
        parts.append(char)
        i += 1
    line = "".join(parts)
    for index in range(3, len(expanded) + 3):
        line += ' "' + parameter(index) + '"'
    operands = [str(source), str(source.parent), *expanded]
    if name != "fish":
        operands.insert(0, "te2-task")
    if any("\x00" in part for part in (*shell, line, *operands)):
        raise ValueError("Task launch contains NUL")
    return [*shell, "-c", line, *operands]
