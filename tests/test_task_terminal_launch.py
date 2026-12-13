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


def test_task_command_substitution_preserves_literal_paths(tmp_path: Path) -> None:
    source = tmp_path / "a ' $(touch UNEXPECTED) file.c"
    argv = task_shell_argv(
        """printf '%s\\n' %f "%f.o" '%d' $(printf '%s' '-Ia -Ib')""",
        ("$(touch UNEXPECTED)",), source, "sh")
    result = subprocess.run(argv, cwd=tmp_path, check=True, capture_output=True, text=True)
    assert result.stdout.splitlines() == [
        str(source), f"{source}.o", str(tmp_path), "-Ia", "-Ib", "$(touch UNEXPECTED)"]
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


def test_fast_exit_before_drawer_membership_has_readonly_history(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import AsyncMock
    from app.apps.code_te2 import project_sidecar, runner_profiles, runner_profile_shell_manager as manager
    from app.apps.code_te2 import terminal_backend as drawer, terminal_shell_facts as facts
    from app.apps.code_te2.native_shells import ShellRecord

    monkeypatch.setattr(project_sidecar, "_sidecar_root", lambda: tmp_path)
    monkeypatch.setattr(drawer, "_active_terminal_project", lambda: str(tmp_path))
    profile = runner_profiles._profiles_from_config({"profiles":[{
        "profileId":"test", "runner":"terminalTask", "exec":"false", "include":["*"],
    }]})[0]
    match = runner_profiles.RunProfileMatch(profile, tmp_path, tmp_path / "x", "x")
    log = tmp_path / "finished.log"
    log.write_bytes(b"final diagnostic")
    record = ShellRecord("finished-test", manager.task_terminal_label_prefix(tmp_path)+"test",
                         123, "running", {}, [], str(log), backend="pty")
    monkeypatch.setattr(manager, "ensure_task_terminal", AsyncMock(return_value=(record, False)))
    facts.record_terminal_shell_fact({"id":record.id, "label":record.label, "status":"exited",
                                      "exit_code":19, "stdout_log":str(log)})
    try:
        result = asyncio.run(drawer.launch_task_terminal_tab(match, custom_shell=None, after_run="closeOnSuccess"))
        assert result["shell_id"] == record.id
        sidecar = project_sidecar.ProjectSidecar(str(tmp_path))
        assert not sidecar.get_terminal_shell_ids()
        assert record.id in sidecar.terminal_task_tabs()
        reply = asyncio.run(drawer.TerminalSocketIONamespace("/terminal").on_terminal_request("test", {
            "id":"history", "method":"task.history", "params":{"shell_id":record.id},
        }))
        assert reply["ok"] is True
        assert "final diagnostic" in str(reply["result"])
    finally:
        facts.remove_terminal_shell_fact(record.id)


def test_silent_task_exits_during_registration(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from app.apps.code_te2 import project_sidecar, runner_profile_shell_manager as manager
    from app.apps.code_te2 import terminal_backend as drawer, terminal_shell_facts as facts

    monkeypatch.setattr(project_sidecar, "_sidecar_root", lambda: tmp_path)
    project_sidecar.ProjectSidecar.load_or_create(str(tmp_path)).remember_terminal_task("silent", "build", "keepOutput")
    ended = SimpleNamespace(status="exited", label=manager.task_terminal_label_prefix(tmp_path)+"build",
                            pid=None, exit_code=0, stdout_log=None)
    monkeypatch.setattr(drawer, "_get_terminal_manager", AsyncMock(return_value=SimpleNamespace(
        get_shell=AsyncMock(return_value=ended))))
    monkeypatch.setattr(drawer, "get_history_store", lambda: SimpleNamespace(get_active_project=lambda: str(tmp_path)))
    monkeypatch.setattr(drawer, "_bind_terminal_sid", AsyncMock())
    emit = AsyncMock()
    monkeypatch.setattr(drawer, "_emit_terminal_to_sid", emit)
    try:
        asyncio.run(drawer.TerminalSocketIONamespace("/terminal").on_terminal_register("test", {"shellId":"silent"}))
        emit.assert_any_await("terminal:task_finished", {"shell_id":"silent","exit_code":0,"retain":True}, "test")
    finally:
        facts.remove_terminal_shell_fact("silent")


def test_silent_success_reused_across_profiles(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import AsyncMock
    from app.apps.code_te2 import project_sidecar, runner_profiles, runner_profile_shell_manager as manager
    from app.apps.code_te2 import terminal_backend as drawer, terminal_shell_facts as facts
    from app.apps.code_te2.native_shells import ShellRecord

    monkeypatch.setattr(project_sidecar, "_sidecar_root", lambda: tmp_path)
    monkeypatch.setattr(drawer, "_active_terminal_project", lambda: str(tmp_path))
    prefix = manager.task_terminal_label_prefix(tmp_path)
    log = tmp_path / "empty.log"
    log.touch()
    removed, emitted = AsyncMock(return_value=True), AsyncMock()
    monkeypatch.setattr(drawer, "_destroy_editor_shell", removed)
    monkeypatch.setattr(drawer, "_emit_terminal_to_shell", emitted)
    try:
        for name in ("build", "run"):
            profile = runner_profiles._profiles_from_config({"profiles":[{
                "profileId":name, "runner":"terminalTask", "exec":"true", "include":["*"],
            }]})[0]
            match = runner_profiles.RunProfileMatch(profile, tmp_path, tmp_path / "x", "x")
            record = ShellRecord(name, prefix + name, 123, "running", {}, [], str(log), backend="pty")
            monkeypatch.setattr(manager, "ensure_task_terminal", AsyncMock(return_value=(record, False)))
            facts.record_terminal_shell_fact({"id":name, "label":record.label, "status":"exited",
                                              "exit_code":0, "stdout_log":str(log)})
            asyncio.run(drawer.launch_task_terminal_tab(match, custom_shell=None, after_run=profile.after_run))
            snapshot = asyncio.run(drawer._build_terminal_shell_list(str(tmp_path)))
            assert [s["id"] for s in snapshot["shells"]] == [name]
            assert snapshot["shells"][0]["status"] == "exited"
        removed.assert_awaited_once_with("build")
        emitted.assert_awaited_once_with("terminal:task_replaced", {"shell_id":"build","next_shell_id":"run"}, "build")
    finally:
        for name in ("build", "run"):
            facts.remove_terminal_shell_fact(name)
