"""Explicit editable mypyc build/publication; never restarts the running worker."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import shlex
import subprocess
import sys
import time

REPO = Path(__file__).resolve().parents[3]
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))

from app.te2_paths import editable_domain_selector, editable_domain_snapshots, resolve_te2_paths
from framework.bootstrap.compiler_cache_preflight import ccache_health

DEFAULT_GROUPS = "eight"


class BuildArguments(argparse.Namespace):
    jobs: int
    groups: str
    cache_dir: Path
    no_activate: bool
    no_cache: bool
    print_commands: bool
    status: bool


def build_commands(
    *, repo: Path, python: str, cache_home: Path, compiler_cache: Path,
    name: str, activate: bool, groups: str = DEFAULT_GROUPS,
) -> tuple[Path, list[list[str]]]:
    snapshot = editable_domain_snapshots(cache_home) / name
    helper = str(repo / "scripts" / "probe_code_te2_mypyc.py")
    commands = [[python, "-B", helper, "build", "--cache-dir", str(compiler_cache),
                 "--output", str(snapshot), "--fingerprinted"]]
    commands[0].extend(["--groups", groups])
    if activate:
        commands[0].extend(['--activate-link', str(editable_domain_selector(repo)), '--retain-activated'])
    return snapshot, commands


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--groups", choices=("single", "eight"), default=DEFAULT_GROUPS,
                        help="Editable compilation layout (default: %(default)s)")
    parser.add_argument("--jobs", type=int, default=int(os.environ.get("MAX_JOBS", "1")),
                        help="Maximum concurrent C compilations within an extension (default: MAX_JOBS or 1)")
    parser.add_argument("--cache-dir", type=Path,
        default=resolve_te2_paths().cache_home / "code_te2" / "build" / "mypyc-build-cache")
    parser.add_argument("--no-activate", action="store_true")
    parser.add_argument("--no-cache", action="store_true", default=os.environ.get("NO_CACHE") == "1",
        help="Explicitly allow an uncached build (also NO_CACHE=1); retain build intermediates")
    parser.add_argument("--print-commands", action="store_true", help="Print resolved paths/commands without building or changing state")
    parser.add_argument('--status', action='store_true', help='Report current/stale/missing/incompatible selected domain without building')
    args = parser.parse_args(namespace=BuildArguments())
    if args.jobs < 1:
        parser.error("--jobs must be at least 1")
    if not (REPO / "scripts" / "probe_code_te2_mypyc.py").is_file():
        parser.error("This developer build entrypoint requires a source/editable checkout")
    if args.status:
        command = [sys.executable, '-B', str(REPO / 'scripts/probe_code_te2_mypyc.py'),
                   'status', '--snapshot', str(editable_domain_selector(REPO))]
        if args.print_commands:
            print(shlex.join(command))
        else:
            subprocess.run(command, cwd=REPO, check=True)
        return
    if not args.no_cache and not args.print_commands:
        healthy, diagnostic = ccache_health()
        if not healthy:
            print(f'Compiler cache unavailable: {diagnostic}\nFalling back to --no-cache.', file=sys.stderr, flush=True)
            args.no_cache = True
    name = datetime.now(timezone.utc).strftime("check-%Y%m%d-%H%M%S") + f"-{time.time_ns()}"
    snapshot, commands = build_commands(
        repo=REPO, python=sys.executable, cache_home=resolve_te2_paths().cache_home,
        compiler_cache=args.cache_dir.expanduser().resolve(), name=name,
        activate=not args.no_activate, groups=args.groups,
    )
    env = dict(os.environ, MAX_JOBS=str(args.jobs), NO_CACHE="1" if args.no_cache else "0")
    print("Compiler cache: explicitly disabled" if args.no_cache else "Compiler cache: ccache available", flush=True)
    print(f"Fingerprinted snapshot store: {snapshot.parent}", flush=True)
    for command in commands:
        print(shlex.join(command), flush=True)
        if not args.print_commands:
            subprocess.run(command, cwd=REPO, env=env, check=True)
    if not args.print_commands:
        print("Running workers are unchanged. No Rust executable build or packaging performed.", flush=True)


if __name__ == "__main__":
    main()
