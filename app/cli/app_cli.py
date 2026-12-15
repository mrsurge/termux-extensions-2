"""Install a local app archive via the running framework's validated installer."""
from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path

import httpx
import msgspec

from app.cli.console_cli import _framework_url


class Options(argparse.Namespace):
    archive: Path
    framework_url: str
    yes: bool


class Package(msgspec.Struct):
    id: str
    name: str
    version: str | None = None
    sha256: str | None = None
    refresh_error: str | None = None


class Reply(msgspec.Struct):
    ok: bool
    data: Package | None = None
    error: str | None = None


def _post(client: httpx.Client, archive: bytes, digest: str | None = None) -> Package:
    headers = {"Content-Type": "application/zip"}
    if digest:
        headers["X-TE2-Package-SHA256"] = digest
    path = "/api/apps/install" if digest else "/api/apps/install/preview"
    response = client.post(path, headers=headers, content=archive)
    reply = msgspec.json.decode(response.content, type=Reply)
    if not response.is_success or not reply.ok or reply.data is None:
        raise ValueError(reply.error or f"Framework returned HTTP {response.status_code}")
    return reply.data


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="te2 app")
    install = parser.add_subparsers(required=True).add_parser("install", help="Install an app ZIP")
    install.add_argument("archive", type=Path)
    install.add_argument("--framework-url", default=_framework_url())
    install.add_argument("-y", "--yes", action="store_true", help="Skip the install confirmation")
    options = Options()
    parser.parse_args(argv, namespace=options)
    try:
        path = options.archive.expanduser()
        limit = 32 * 1024 * 1024
        if not path.is_file():
            raise ValueError(f"Not a file: {path}")
        with path.open("rb") as stream:
            archive = stream.read(limit + 1)
        if len(archive) > limit:
            raise ValueError("ZIP exceeds 32 MiB")
        url = httpx.URL(options.framework_url)
        if url.scheme not in ("http", "https") or not url.host or url.userinfo or url.query or url.fragment or url.path != "/":
            raise ValueError("Expected an HTTP(S) framework origin")
        print(f"Checking {path.name} on {url}")
        with httpx.Client(base_url=url, timeout=60, trust_env=False) as client:
            info = _post(client, archive)
            digest = hashlib.sha256(archive).hexdigest()
            if info.sha256 != digest:
                raise ValueError("Preview does not match the local ZIP")
            print(f"{info.name} ({info.id}) version {info.version or 'not declared'}")
            if not options.yes and input("Install this app? [y/N] ").strip().lower() not in ("y", "yes"):
                print("Cancelled")
                return 0
            result = _post(client, archive, digest)
            print(f"Installed {result.name} ({result.id})")
            if result.refresh_error:
                print(f"Refresh the launcher: {result.refresh_error}", file=sys.stderr)
                return 1
        return 0
    except (OSError, ValueError, EOFError, httpx.HTTPError, httpx.InvalidURL, msgspec.DecodeError) as exc:
        print(f"te2 app install: {exc}", file=sys.stderr)
        return 1
