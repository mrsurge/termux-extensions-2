import json
from pathlib import Path
from zipfile import ZipFile

import pytest

from desktop_client.asset_seed import write_seed


def test_seed_uses_release_inventory_and_rejects_stale_version(tmp_path: Path) -> None:
    (tmp_path / "app/static").mkdir(parents=True)
    (tmp_path / "desktop_client").mkdir()
    (tmp_path / "app/version.txt").write_text("0.2.357\n")
    (tmp_path / "app/static/main.js").write_text("editor")
    (tmp_path / "app/static/main.js.map").write_text("excluded")
    (tmp_path / "app/android_editor_assets_bundle.json").write_text(json.dumps({
        "version_file": "app/version.txt",
        "exclude_dirs": ["node_modules"],
        "exclude_extensions": [".map"],
        "entries": [
            {"kind": "tree", "src": "app/static", "dest": "static"},
            {"kind": "version", "dest": "version.txt"},
        ],
    }))
    inventory = tmp_path / "desktop_client/desktop_asset_inventory.json"
    inventory.write_text('{"requiredFiles":["static/main.js"]}')
    output = tmp_path / "editor-assets.zip"
    assert write_seed(tmp_path, output, "0.2.357") == "0.2.357"
    with ZipFile(output) as archive:
        assert set(archive.namelist()) == {"version.txt", "static/main.js"}
        assert archive.read("version.txt") == b"0.2.357"
    original = output.read_bytes()
    with pytest.raises(ValueError, match="does not match"):
        write_seed(tmp_path, output, "0.2.358")
    inventory.write_text('{"requiredFiles":["static/missing.js"]}')
    with pytest.raises(ValueError, match="Missing required Electron seed entries"):
        write_seed(tmp_path, output)
    assert output.read_bytes() == original
