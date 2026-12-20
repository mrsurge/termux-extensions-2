"""Build the Electron seed from the same inventory as the framework OTA bundle."""

import argparse
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile

import msgspec


class SeedEntry(msgspec.Struct):
    kind: str
    dest: str
    src: str = ""
    required: bool = True
    replacements: dict[str, str] = msgspec.field(default_factory=dict)


class SeedManifest(msgspec.Struct):
    version_file: str
    exclude_dirs: list[str]
    exclude_extensions: list[str]
    entries: list[SeedEntry]


class DesktopInventory(msgspec.Struct, rename="camel"):
    required_files: list[str]


def relative_path(value: object) -> Path:
    if not isinstance(value, str) or not value or "\\" in value:
        raise ValueError(f"Invalid asset path: {value!r}")
    path = Path(value)
    if path.is_absolute() or ".." in path.parts or not path.parts:
        raise ValueError(f"Invalid asset path: {value!r}")
    return path


def write_seed(root: Path, output: Path, expected_version: str | None = None) -> str:
    manifest = msgspec.json.decode((root / "app/android_editor_assets_bundle.json").read_bytes(), type=SeedManifest)
    version = (root / relative_path(manifest.version_file)).read_text().strip()
    if not version or (expected_version is not None and version != expected_version):
        raise ValueError(f"Asset seed version {version!r} does not match {expected_version!r}")
    excluded_dirs = set(manifest.exclude_dirs)
    excluded_extensions = tuple(manifest.exclude_extensions)
    required = set(msgspec.json.decode(
        (root / "desktop_client/desktop_asset_inventory.json").read_bytes(), type=DesktopInventory,
    ).required_files)

    def included(path: Path) -> bool:
        return not excluded_dirs.intersection(path.parts) and not path.name.endswith(excluded_extensions)

    names: set[str] = set()
    with NamedTemporaryFile(dir=output.parent, prefix=".editor-seed-", delete=False) as temp:
        stage = Path(temp.name)
    try:
        with ZipFile(stage, "w", compression=ZIP_DEFLATED) as archive:
            def add(target: Path, *, source: Path | None = None, content: str = "") -> None:
                name = target.as_posix()
                if target.parts[0] == "android-shell":
                    return
                if name in names:
                    raise ValueError(f"Duplicate seed entry: {name}")
                names.add(name)
                if source is None:
                    archive.writestr(name, content)
                else:
                    archive.write(source, name)

            for entry in manifest.entries:
                kind = entry.kind
                dest = relative_path(entry.dest)
                if kind == "version":
                    add(dest, content=version)
                    continue
                rel = relative_path(entry.src)
                source = root / rel
                found = False
                if kind == "file" and source.is_file():
                    add(dest, source=source)
                    found = True
                elif kind == "template" and source.is_file():
                    content = source.read_text(encoding="utf-8")
                    for needle, replacement in entry.replacements.items():
                        content = content.replace(needle, replacement)
                    add(dest, content=content)
                    found = True
                elif kind == "tree" and source.is_dir():
                    for file in sorted(source.rglob("*")):
                        relative = file.relative_to(source)
                        if file.is_file() and included(relative):
                            add(dest / relative, source=file)
                    found = True
                elif kind == "glob":
                    for file in sorted(root.glob(rel.as_posix())):
                        if file.is_file() and included(file.relative_to(root)):
                            add(dest / file.name, source=file)
                            found = True
                elif kind not in {"file", "template", "tree"}:
                    raise ValueError(f"Unsupported seed entry kind: {kind}")
                if not found and entry.required:
                    raise ValueError(f"Missing required seed input: {source}")
            if missing := (required | {"version.txt"}) - names:
                raise ValueError(f"Missing required Electron seed entries: {sorted(missing)}")
        stage.replace(output)
    finally:
        stage.unlink(missing_ok=True)
    return version


class SeedArguments(argparse.Namespace):
    root: Path
    output: Path
    version: str | None


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--version")
    args = SeedArguments()
    parser.parse_args(namespace=args)
    version = write_seed(args.root, args.output, args.version)
    args.output.with_suffix(".version").write_text(version, encoding="utf-8")
    print(f"Wrote Electron asset seed {version}: {args.output}")
