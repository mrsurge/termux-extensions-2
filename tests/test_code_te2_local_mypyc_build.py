from pathlib import Path
import subprocess
import sys

import pytest

from app.apps.code_te2.build_mypyc import build_commands
from app.apps.code_te2 import build_mypyc


def test_probe_does_not_preload_compiled_runtime_provider() -> None:
    subprocess.run([
        sys.executable, '-B', '-c',
        'import runpy, sys; runpy.run_path("scripts/probe_code_te2_mypyc.py"); '
        'assert "app.apps.code_te2.native_runtime" not in sys.modules',
    ], cwd=build_mypyc.REPO, check=True)


@pytest.fixture(autouse=True)
def cached_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sys, 'prefix', sys.base_prefix)
    monkeypatch.delenv('NO_CACHE', raising=False)
    monkeypatch.setattr(build_mypyc, 'ccache_health', lambda: (True, ''))


def test_publishes_to_resolved_root_and_reuses_existing_cache() -> None:
    repo = Path('/checkout')
    snapshot, commands = build_commands(repo=repo, python='/venv/bin/python',
        cache_home=Path('/custom/cache'), compiler_cache=repo / '.codex-scratch/mypyc-build-cache',
        name='unique', activate=True)
    assert snapshot == Path('/custom/cache/code_te2/build/mypyc-snapshots/unique')
    assert commands[0][commands[0].index('--output') + 1] == str(snapshot)
    assert '--fingerprinted' in commands[0]
    assert commands[0][commands[0].index('--cache-dir') + 1] == '/checkout/.codex-scratch/mypyc-build-cache'
    assert commands[0][commands[0].index('--activate-link') + 1] == '/checkout/.codex-scratch/mypyc-active'
    assert '--retain-activated' in commands[0]


def test_venvs_publish_separate_snapshots_and_selectors(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from app.apps.code_te2.native_runtime import select_editable_domain

    repo = tmp_path / 'checkout'
    compiler = tmp_path / 'shared-compiler'
    for name in ('env-one', 'env-two'):
        prefix = tmp_path / name
        monkeypatch.setattr(sys, 'prefix', str(prefix))
        runtime = prefix / 'libexec' / 'te2' / 'code_te2'
        snapshot, commands = build_commands(repo=repo, python=str(prefix / 'bin/python'),
            cache_home=tmp_path / 'shared', compiler_cache=compiler, name='test', activate=True)
        assert snapshot.is_relative_to(runtime)
        command = commands[0]
        assert command[command.index('--cache-dir') + 1] == str(compiler)
        selector = Path(command[command.index('--activate-link') + 1])
        assert selector == runtime / 'mypyc-active'
        snapshot.mkdir(parents=True)
        selector.symlink_to(snapshot, target_is_directory=True)
        env: dict[str, str] = {}
        select_editable_domain(repo, env)
        assert env['CODE_TE2_MYPYC_DIR'] == str(selector)


def test_jobs_flag_overrides_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv('MAX_JOBS', '1')
    monkeypatch.setattr(sys, 'argv', ['build_mypyc.py', '--jobs', '4', '--no-cache', '--no-activate'])
    calls = []
    monkeypatch.setattr(build_mypyc.subprocess, 'run', lambda command, **kw: calls.append(kw['env']['MAX_JOBS']))
    build_mypyc.main()
    assert calls == ['4']


def test_no_activate_has_no_activation_command() -> None:
    _, commands = build_commands(repo=Path('/checkout'), python='/python', cache_home=Path('/cache'),
        compiler_cache=Path('/compiler'), name='unique', activate=False)
    assert len(commands) == 1
    assert commands[0][commands[0].index('--groups') + 1] == 'eight'
    assert '--activate-link' not in commands[0]


def test_single_group_override() -> None:
    _, commands = build_commands(repo=Path('/checkout'), python='/python', cache_home=Path('/cache'),
        compiler_cache=Path('/compiler'), name='unique', activate=False, groups='single')
    assert commands[0][commands[0].index('--groups') + 1] == 'single'
    assert '--activate-link' not in commands[0]


def test_failed_build_never_activates(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[list[str]] = []

    def fail(command: list[str], **kwargs: object) -> None:
        calls.append(command)
        assert kwargs['cwd'] == build_mypyc.REPO
        raise subprocess.CalledProcessError(1, command)

    monkeypatch.setattr(sys, 'argv', ['build_mypyc.py'])
    monkeypatch.setattr(build_mypyc.subprocess, 'run', fail)
    with pytest.raises(subprocess.CalledProcessError):
        build_mypyc.main()
    assert len(calls) == 1
    assert 'build' in calls[0]
    assert calls[0][calls[0].index('--groups') + 1] == 'eight'


def test_print_commands_never_runs_build(monkeypatch: pytest.MonkeyPatch) -> None:
    def forbidden(*args: object, **kwargs: object) -> None:
        raise AssertionError('dry run must not execute commands')

    monkeypatch.setattr(sys, 'argv', ['build_mypyc.py', '--print-commands'])
    monkeypatch.setattr(build_mypyc.subprocess, 'run', forbidden)
    build_mypyc.main()


@pytest.mark.parametrize('diagnostic', ['ccache is not installed', 'cannot locate libc++ symbol'])
def test_unusable_ccache_falls_back_before_build(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], diagnostic: str) -> None:
    monkeypatch.setattr(build_mypyc, 'ccache_health', lambda: (False, diagnostic))
    monkeypatch.setattr(sys, 'argv', ['build_mypyc.py'])
    calls = []
    def run(command, **kwargs):
        assert kwargs['env']['NO_CACHE'] == '1'
        calls.append(command)
    monkeypatch.setattr(build_mypyc.subprocess, 'run', run)
    build_mypyc.main()
    assert len(calls) == 1
    message = capsys.readouterr().err
    assert '--no-cache' in message and diagnostic in message


@pytest.mark.parametrize('mode', ['flag', 'env', 'cached'])
def test_cache_opt_out_reaches_compiler(monkeypatch: pytest.MonkeyPatch, mode: str) -> None:
    if mode != 'cached':
        monkeypatch.setattr(build_mypyc, 'ccache_health', lambda: pytest.fail('explicit no-cache must not probe'))
    if mode == 'env':
        monkeypatch.setenv('NO_CACHE', '1')
    monkeypatch.setattr(sys, 'argv', ['build_mypyc.py', '--no-activate'] + (['--no-cache'] if mode == 'flag' else []))
    calls: list[object] = []
    def run(command: list[str], **kwargs: object) -> None:
        env = kwargs['env']
        assert isinstance(env, dict)
        assert env['NO_CACHE'] == ('0' if mode == 'cached' else '1')
        calls.append(command)
    monkeypatch.setattr(build_mypyc.subprocess, 'run', run)
    build_mypyc.main()
    assert len(calls) == 1


def test_status_runs_no_build_or_ccache_probe(monkeypatch):
    monkeypatch.setattr(build_mypyc, 'ccache_health', lambda: pytest.fail('status does not probe ccache'))
    monkeypatch.setattr(sys, 'argv', ['build_mypyc.py', '--status'])
    calls = []
    monkeypatch.setattr(build_mypyc.subprocess, 'run', lambda command, **kw: calls.append(command))
    build_mypyc.main()
    assert len(calls) == 1 and 'status' in calls[0] and 'build' not in calls[0]
