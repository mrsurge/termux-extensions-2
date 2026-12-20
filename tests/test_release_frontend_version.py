from pathlib import Path
import tomllib

import pytest

from app.release_runtime.package_policy import validate_frontend_version


def test_checkout_frontend_matches_release_package() -> None:
    root = Path(__file__).resolve().parents[1]
    with (root / "pyproject.toml").open("rb") as metadata:
        version = tomllib.load(metadata)["project"]["version"]
    assert isinstance(version, str)
    validate_frontend_version(root / "app/apps/code_te2/static/version.txt", version)


def test_stale_asset_seed_rejected(tmp_path: Path) -> None:
    version_file = tmp_path / "version.txt"
    version_file.write_text("0.2.356\n", encoding="utf-8")
    with pytest.raises(RuntimeError, match="Frontend asset version mismatch"):
        validate_frontend_version(version_file, "0.2.357")
