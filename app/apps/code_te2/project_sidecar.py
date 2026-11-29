from __future__ import annotations

import json
import hashlib
import os
import secrets
import tempfile
from time import perf_counter_ns
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import ClassVar, Literal, TypeAlias, cast

from .code_te2_paths import code_te2_paths
from . import sidecar_profile
from .editor_open_state import EditorOpenState, StaleEditorOpenState

JsonDict: TypeAlias = dict[str, object]
StringDict: TypeAlias = dict[str, str]
DraftEntry: TypeAlias = dict[str, object]
MAX_DOCUMENT_REVISION_ENTRIES = 256
ClientRole: TypeAlias = Literal["primary", "secondary"]


def _utc_timestamp() -> str:
    """Return current UTC timestamp in ISO 8601 format with Z suffix."""
    return datetime.now(UTC).replace(tzinfo=None).isoformat() + "Z"


def _ensure_dir(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)


def _normalize_project_path(project_path: str) -> str:
    try:
        return str(Path(project_path).expanduser().resolve(strict=False))
    except Exception:
        return project_path.strip()


def _normalize_file_path(file_path: str) -> str:
    try:
        return str(Path(file_path).expanduser().resolve(strict=False))
    except Exception:
        return file_path


def _make_file_cache_key(project_path: str, file_path: str) -> str:
    """Deterministic cache key for a (project, file) pair."""
    try:
        norm_project = _normalize_project_path(project_path)
        norm_file = _normalize_file_path(file_path)
        combined = f"{norm_project}::{norm_file}"
    except Exception:
        combined = f"{project_path}::{file_path}"
    return hashlib.sha1(combined.encode("utf-8")).hexdigest()


def _as_dict(value: object) -> JsonDict:
    if not isinstance(value, dict):
        return {}
    return {str(key): item for key, item in cast(dict[object, object], value).items() if isinstance(key, str)}


def _as_string_list(value: object) -> list[str]:
    if not isinstance(value, list):
        return []
    out: list[str] = []
    for item in cast(list[object], value):
        if item:
            out.append(str(item))
    return out


def _as_dict_list(value: object) -> list[JsonDict]:
    if not isinstance(value, list):
        return []
    out: list[JsonDict] = []
    for item in cast(list[object], value):
        if isinstance(item, dict):
            out.append(_as_dict(cast(object, item)))
    return out


def _as_string_dict(value: object) -> StringDict:
    if not isinstance(value, dict):
        return {}
    out: StringDict = {}
    for key, item in cast(dict[object, object], value).items():
        if isinstance(key, str) and isinstance(item, str):
            out[key] = item
    return out


def _as_int(value: object, default: int = 0) -> int:
    try:
        if isinstance(value, (str, int, float)) and not isinstance(value, bool):
            return int(value)
    except Exception:
        pass
    return default


def _sidecar_root() -> Path:
    """Return root directory for per-project sidecars."""
    root = code_te2_paths().project_sidecars_dir
    _ensure_dir(root)
    return root


@dataclass
class ProjectSidecar:
    """Per-project state sidecar persisted under the canonical Code TE2 data root.

    This encapsulates editor state that must be scoped to a single project path:
    - session_count: detects fresh starts after project switches
    - diff_base: git diff base ref for this project
    - session_cache: per-file draft content and crash recovery metadata
    - tracked_jobs: background job IDs associated with this project
    - recent_files: optional per-project MRU list (not yet widely used)
    """

    project_path: str
    VERSION: int = 2

    _path: Path = field(init=False, repr=False)
    _data: JsonDict = field(init=False, repr=False)

    # In-memory cache of instances keyed by normalized project path.
    _instances: ClassVar[dict[str, "ProjectSidecar"]] = {}

    def __post_init__(self) -> None:
        started = perf_counter_ns() if sidecar_profile.ENABLED else 0
        try:
            normalized = _normalize_project_path(self.project_path)
            self.project_path = normalized
            self._path = self.get_sidecar_path(self.project_path)
            self._data = self._default_data()
            self._load()
        finally:
            if sidecar_profile.ENABLED:
                sidecar_profile.record("constructor.inclusive", perf_counter_ns() - started)

    # --------------------------------------------------------------------- #
    # Construction helpers
    # --------------------------------------------------------------------- #

    @staticmethod
    def get_sidecar_path(project_path: str) -> Path:
        normalized = _normalize_project_path(project_path)
        hash_key = hashlib.sha1(normalized.encode("utf-8")).hexdigest()
        return _sidecar_root() / f"{hash_key}.json"

    @staticmethod
    def sidecar_exists(project_path: str) -> bool:
        try:
            return ProjectSidecar.get_sidecar_path(project_path).exists()
        except Exception:
            return False

    @classmethod
    def load_or_create(cls, project_path: str) -> "ProjectSidecar":
        """Return a cached instance for project_path, creating if needed."""
        normalized = _normalize_project_path(project_path)
        existing = cls._instances.get(normalized)
        if existing is not None:
            sidecar_profile.record("load_or_create.cache_hit")
            return existing
        started = perf_counter_ns() if sidecar_profile.ENABLED else 0
        try:
            instance = cls(normalized)
            # First worker-owned adoption only, not standalone projection reads
            # or reload(). Recover interrupted autosave buffers in Draft Mode.
            mode = _as_dict(instance._data.get("autosave"))
            if instance._path.exists() and mode.get("enabled") is True and instance.list_project_drafts():
                instance._data["autosave"] = {"enabled": False, "revision": _as_int(mode.get("revision"), 0) + 1}
                instance.save()
        finally:
            if sidecar_profile.ENABLED:
                sidecar_profile.record("load_or_create.cache_miss_inclusive", perf_counter_ns() - started)
        cls._instances[normalized] = instance
        return instance

    def _default_data(self) -> JsonDict:
        return {
            "version": self.VERSION,
            "project_path": self.project_path,
            "session_count": 0,
            "created_at": _utc_timestamp(),
            "last_boot_at": None,
            # Git diff base state for this project. We store only the ref here;
            # commit metadata is derived on demand from git when needed.
            "diff_base": {"ref": "HEAD", "commit_sha": None},
            # Map[file_cache_key] -> cache_entry
            "session_cache": {},
            # Background job IDs associated with this project
            "tracked_jobs": [],
            # Per-project MRU list. This is now the SSOT for recent files.
            "recent_files": [],
            # S2 foundation only: separate open membership from bounded MRU.
            # None is lazy legacy migration; live RPCs do not use this yet.
            "editor_open_state": None,
            # Last opened file for this project (SSOT).
            # This field is migration input only. Client foreground authority
            # lives in client_foregrounds and clears this value on first seed.
            "last_file": None,
            # Bounded stable-client foreground reconnect projections. Document
            # membership remains shared in recent_files.
            "client_foregrounds": {},
            "client_foreground_revision": 0,
            # Per-path document-state revisions fence delayed draft/save/clean
            # projections. The global counter preserves monotonicity when an
            # old per-path entry is evicted from the bounded map.
            "document_state_revision": 0,
            "document_revisions": {},
            # Never inherit the legacy global autosave preference.
            "autosave": {"enabled": False, "revision": 0},
            # Monotonic revision for sidecar-backed open-file events.
            "open_state_revision": 0,
            # Open directories in explorer tree (persisted across reloads).
            "open_directories": [],
            # Legacy single terminal framework shell id (kept for lazy migration).
            "terminal_shell_id": None,
            # Ordered list of terminal framework shell ids for this project.
            "terminal_shell_ids": [],
            "terminal_task_tabs": {},
            # Currently active terminal framework shell id for this project.
            "active_terminal_shell_id": None,
            # Cap for number of stored terminal shells per project.
            "terminal_shell_cap": 5,
            # Optional per-shell titles (fs-id -> short label) for terminal dropdown.
            "terminal_shell_titles": {},
            # LSP configuration (project-scoped SSOT).
            "lsp": {
                "enabled": False,
                "servers": {
                    "pyright": False,
                    "typescript": False,
                    "clangd": False,
                    "kotlin": False,
                },
            },
            # Cached diagnostics summary (project-scoped SSOT) used by the explorer
            # for file-level warning/error dots. This is intentionally lightweight:
            # only counts, not full diagnostics payloads.
            "diagnostics_cache": {
                "pyright": {
                    "summaryByRel": {},
                    "updatedAt": None,
                    "effectiveRoot": None,
                    "repoFingerprint": None,
                }
            },
            # Workbench extension-host state (project-scoped SSOT).
            "workbench_extensions": {
                # List[str] of globally-installed extension ids enabled for this project.
                # Format: "publisher.name"
                "enabled_extensions": [],
            },
            # File watcher configuration (project-scoped SSOT).
            "terminal_profile_default": None,
            "watcher": {
                "exclusions": {},
                # "ipc" (VS Code IPC, default) | "watchexec" (poll fallback) | "none" (lazy/manual)
                "mode": "ipc",
                # Storage type determines poll interval: "ssd" → 1500ms, "hdd" → 4500ms
                "storage_type": "ssd",
                # Explicit poll interval in ms (derived from storage_type by default)
                "poll_interval_ms": 1500,
            },
        }

    # --------------------------------------------------------------------- #
    # Persistence
    # --------------------------------------------------------------------- #

    def _load(self) -> None:
        """Load existing sidecar data from disk, if present."""
        started = perf_counter_ns() if sidecar_profile.ENABLED else 0
        exists = self._path.exists()
        if sidecar_profile.ENABLED:
            sidecar_profile.record("load.exists", perf_counter_ns() - started)
        if not exists:
            sidecar_profile.record("load.missing")
            return
        try:
            started = perf_counter_ns() if sidecar_profile.ENABLED else 0
            raw = self._path.read_text(encoding="utf-8")
            if sidecar_profile.ENABLED:
                sidecar_profile.record("load.read_text", perf_counter_ns() - started, chars=len(raw))
            if not raw.strip():
                return
            started = perf_counter_ns() if sidecar_profile.ENABLED else 0
            decoded = cast(object, json.loads(raw))
            if sidecar_profile.ENABLED:
                sidecar_profile.record("load.json_decode", perf_counter_ns() - started)
            if not isinstance(decoded, dict):
                return
            data = _as_dict(cast(object, decoded))
        except Exception:
            # Corrupt or unreadable sidecar; treat as fresh.
            sidecar_profile.record("load.error")
            return

        # Versioned merge: on mismatch, wipe drafts (session_cache) and avoid migrations.
        loaded_version = data.get("version")
        defaults = self._default_data()
        if loaded_version != self.VERSION:
            for key, value in data.items():
                if key in defaults and key != "session_cache":
                    defaults[key] = value
            defaults["version"] = self.VERSION
            defaults["project_path"] = self.project_path
            defaults["session_cache"] = {}
            self._data = defaults
            try:
                self.save()
            except Exception:
                pass
            return

        for key, value in data.items():
            if key in defaults:
                defaults[key] = value
        # Always trust the normalized project_path we were constructed with.
        defaults["project_path"] = self.project_path
        defaults["version"] = self.VERSION
        self._data = defaults

    def reload(self) -> None:
        """Re-read sidecar data from disk (picks up cross-process writes)."""
        started = perf_counter_ns() if sidecar_profile.ENABLED else 0
        try:
            self._data = self._default_data()
            self._load()
        finally:
            if sidecar_profile.ENABLED:
                sidecar_profile.record("reload.inclusive", perf_counter_ns() - started)

    def save(self) -> None:
        """Atomically persist current sidecar state to disk."""
        save_started = perf_counter_ns() if sidecar_profile.ENABLED else 0
        _ensure_dir(self._path.parent)
        tmp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(self._path.parent),
                delete=False,
                prefix=self._path.name + ".",
                suffix=".tmp",
            ) as tmp_file:
                tmp_path = Path(tmp_file.name)
                started = perf_counter_ns() if sidecar_profile.ENABLED else 0
                json.dump(self._data, tmp_file, ensure_ascii=False, indent=2)
                if sidecar_profile.ENABLED:
                    sidecar_profile.record("save.json_dump", perf_counter_ns() - started)
                started = perf_counter_ns() if sidecar_profile.ENABLED else 0
                tmp_file.flush()
                if sidecar_profile.ENABLED:
                    sidecar_profile.record("save.flush", perf_counter_ns() - started)
                started = perf_counter_ns() if sidecar_profile.ENABLED else 0
                os.fsync(tmp_file.fileno())
                if sidecar_profile.ENABLED:
                    sidecar_profile.record("save.fsync", perf_counter_ns() - started)
            started = perf_counter_ns() if sidecar_profile.ENABLED else 0
            os.replace(tmp_path, self._path)
            if sidecar_profile.ENABLED:
                sidecar_profile.record("save.replace", perf_counter_ns() - started)
        finally:
            if tmp_path is not None and tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            if sidecar_profile.ENABLED:
                sidecar_profile.record("save.inclusive", perf_counter_ns() - save_started)

    def watcher_config(self) -> JsonDict:
        return _as_dict(self._data.get("watcher"))

    def terminal_profile_default(self) -> str | None:
        value = self._data.get("terminal_profile_default")
        return value if isinstance(value, str) else None

    def set_terminal_profile_default(self, value: str | None, expected: str | None) -> None:
        if self.terminal_profile_default() != expected:
            raise ValueError("Project terminal default changed; reopen Profiles")
        self._data["terminal_profile_default"] = value
        try:
            self.save()
        except Exception:
            self._data["terminal_profile_default"] = expected
            raise

    def save_watcher_exclusions(self, rules: dict[str, bool]) -> None:
        previous = self._data.get("watcher")
        self._data["watcher"] = {**self.watcher_config(), "exclusions": rules}
        try:
            self.save()
        except Exception:
            self._data["watcher"] = previous
            raise

    def dump_raw(self) -> JsonDict:
        """Return the raw in-memory sidecar state (debug endpoint helper)."""
        try:
            decoded = cast(object, json.loads(json.dumps(self._data, ensure_ascii=False, default=str)))
            return _as_dict(decoded)
        except Exception:
            return {"error": "failed_to_dump", "repr": repr(self._data)}

    # --------------------------------------------------------------------- #
    # Diagnostics cache API (explorer dots)
    # --------------------------------------------------------------------- #

    def get_pyright_diagnostics_summary(self) -> dict[str, dict[str, int]]:
        """Return cached {rel: {errors, warnings}} for Pyright, if available."""
        try:
            dc = _as_dict(self._data.get("diagnostics_cache"))
            py = _as_dict(dc.get("pyright"))
            summary = _as_dict(py.get("summaryByRel"))
            out: dict[str, dict[str, int]] = {}
            for rel, counts in summary.items():
                if not rel:
                    continue
                counts_dict = _as_dict(counts)
                e = _as_int(counts_dict.get("errors"))
                w = _as_int(counts_dict.get("warnings"))
                if e <= 0 and w <= 0:
                    continue
                out[rel] = {"errors": e, "warnings": w}
            return out
        except Exception:
            return {}

    def set_pyright_diagnostics_summary(
        self,
        *,
        summary_by_rel: dict[str, dict[str, int]],
        updated_at: str | None = None,
        effective_root: str | None = None,
        repo_fingerprint: str | None = None,
    ) -> None:
        dc = _as_dict(self._data.get("diagnostics_cache"))
        py = _as_dict(dc.get("pyright"))

        # Store as-is (counts only); normalize in getter.
        py["summaryByRel"] = summary_by_rel
        py["updatedAt"] = updated_at or _utc_timestamp()
        py["effectiveRoot"] = str(effective_root) if effective_root else None
        py["repoFingerprint"] = str(repo_fingerprint) if repo_fingerprint else None
        dc["pyright"] = py
        self._data["diagnostics_cache"] = dc

    def pop_pyright_diagnostics_rel(self, rel_path: str) -> None:
        """Remove a cached pyright summary entry for a rel path (best-effort)."""
        try:
            rel = str(rel_path or "").strip()
            if not rel or rel == ".":
                return
            dc = _as_dict(self._data.get("diagnostics_cache"))
            py = _as_dict(dc.get("pyright"))
            sb = _as_dict(py.get("summaryByRel"))
            sb.pop(rel, None)
            py["summaryByRel"] = sb
            dc["pyright"] = py
            self._data["diagnostics_cache"] = dc
        except Exception:
            return

    # --------------------------------------------------------------------- #
    # Session counter API
    # --------------------------------------------------------------------- #

    def increment_session(self) -> None:
        """Increment session counter and update last_boot_at."""
        self._data["session_count"] = _as_int(self._data.get("session_count")) + 1
        self._data["last_boot_at"] = _utc_timestamp()

    @property
    def session_count(self) -> int:
        return _as_int(self._data.get("session_count"))

    @session_count.setter
    def session_count(self, value: int) -> None:
        self._data["session_count"] = int(value)

    # --------------------------------------------------------------------- #
    # Diff base API
    # --------------------------------------------------------------------- #

    def get_diff_base(self) -> str:
        diff_base = _as_dict(self._data.get("diff_base"))
        raw_ref = diff_base.get("ref")
        ref = (raw_ref if isinstance(raw_ref, str) else "HEAD").strip() or "HEAD"
        return ref

    def set_diff_base(self, ref: str | None) -> str:
        value = (ref or "HEAD").strip() or "HEAD"
        diff_base = _as_dict(self._data.get("diff_base"))
        diff_base["ref"] = value
        self._data["diff_base"] = diff_base
        # commit_sha is intentionally left to git helper code; keep as-is.
        return value

    # --------------------------------------------------------------------- #
    # Session cache API
    # --------------------------------------------------------------------- #

    def get_cached_document(self, file_path: str) -> DraftEntry | None:
        """Return cached draft entry for file_path, if any."""
        cache_key = _make_file_cache_key(self.project_path, file_path)
        cache = _as_dict(self._data.get("session_cache"))
        entry = _as_dict(cache.get(cache_key))
        if not entry:
            return None
        # Return a shallow copy to prevent accidental mutation.
        return dict(entry)

    def get_autosave_state(self) -> tuple[bool, int]:
        """Project-owned mode; legacy global preferences never enable it."""
        data = self._read_review_state() if self._path.exists() else self._data
        mode = _as_dict(data.get("autosave"))
        enabled = mode.get("enabled", False)
        revision = mode.get("revision", 0)
        if type(enabled) is not bool or type(revision) is not int or revision < 0:
            raise ValueError("Invalid project autosave mode")
        return enabled, revision

    def set_autosave_mode(self, enabled: bool, expected_revision: int) -> int:
        """Synchronous final compare/commit, after explicit draft resolution."""
        current, revision = self.get_autosave_state()
        if revision != expected_revision:
            raise ValueError("Project autosave mode changed; refresh before retrying")
        data = self._read_review_state() if self._path.exists() else self._data
        if enabled and any(_as_dict(item).get("unsaved") for item in _as_dict(data.get("session_cache")).values()):
            raise ValueError("Resolve project drafts before enabling autosave")
        previous = self._data
        self._data = data
        try:
            revision += int(current != enabled)
            self._data["autosave"] = {"enabled": enabled, "revision": revision}
            self.save()
            return revision
        except Exception:
            self._data = previous
            raise

    def evict_review_draft(self, path: str, revision: int, sha256: str) -> None:
        """Remove exactly the confirmed draft, never a concurrent replacement."""
        data = self._read_review_state()
        cache = _as_dict(data["session_cache"])
        key = _make_file_cache_key(self.project_path, path)
        entry = _as_dict(cache.get(key))
        content = entry.get("content")
        if (not isinstance(content, str) or entry.get("document_revision", 0) != revision
                or hashlib.sha256(content.encode("utf-8")).hexdigest() != sha256):
            raise ValueError("Draft changed; confirmation is stale")
        previous = self._data
        self._data = data
        try:
            cache.pop(key)
            self._data["session_cache"] = cache
            self.advance_document_revision(path)
            self.save()
        except Exception:
            self._data = previous
            raise

    def _document_revision_entries(self) -> dict[str, JsonDict]:
        raw = _as_dict(self._data.get("document_revisions"))
        return {key: _as_dict(value) for key, value in raw.items()}

    def get_document_revision(self, file_path: str) -> int:
        cache_key = _make_file_cache_key(self.project_path, file_path)
        entry = self._document_revision_entries().get(cache_key)
        if entry is not None:
            return max(0, _as_int(entry.get("revision"), 0))
        # If a bounded per-path entry was evicted, advancing to the global
        # watermark is safer than reviving a lower revision for that path.
        return max(0, _as_int(self._data.get("document_state_revision"), 0))

    def advance_document_revision(self, file_path: str) -> int:
        revision = max(0, _as_int(self._data.get("document_state_revision"), 0)) + 1
        normalized = _normalize_file_path(file_path)
        cache_key = _make_file_cache_key(self.project_path, normalized)
        entries = self._document_revision_entries()
        entries[cache_key] = {
            "path": normalized,
            "revision": revision,
            "updated_at": _utc_timestamp(),
        }
        def revision_order(item: tuple[str, JsonDict]) -> int:
            return _as_int(item[1].get("revision"), 0)

        ordered = sorted(
            entries.items(),
            key=revision_order,
            reverse=True,
        )[:MAX_DOCUMENT_REVISION_ENTRIES]
        self._data["document_state_revision"] = revision
        self._data["document_revisions"] = dict(ordered)
        return revision

    def upsert_cached_document(
        self,
        file_path: str,
        content: str,
        base_sha256: str,
        run_id: str,
        shell_id: str,
        shell_run_id: str,
        launcher_pid: int,
        worker_pid: int,
    ) -> DraftEntry:
        """Insert/update draft cache entry for file_path."""
        from .project_autosave import require_draft_writable
        require_draft_writable(self.project_path)
        cache_key = _make_file_cache_key(self.project_path, file_path)
        cache = _as_dict(self._data.get("session_cache"))

        content_sha256 = hashlib.sha256(content.encode("utf-8")).hexdigest()
        unsaved = content_sha256 != base_sha256

        document_revision = self.advance_document_revision(file_path)
        entry = {
            "project_path": self.project_path,
            "file_path": _normalize_file_path(file_path),
            "content": content,
            "content_length": len(content),
            "content_sha256": content_sha256,
            "base_sha256": base_sha256,
            "unsaved": unsaved,
            "run_id": run_id,
            "shell_id": shell_id,
            "shell_run_id": shell_run_id,
            "launcher_pid": launcher_pid,
            "worker_pid": worker_pid,
            "document_revision": document_revision,
            "updated_at": _utc_timestamp(),
        }

        cache[cache_key] = entry
        self._data["session_cache"] = cache
        return dict(entry)

    def clear_cached_document(self, file_path: str) -> bool:
        """Remove cached draft (if any) for file_path."""
        from .project_autosave import require_no_transition
        require_no_transition(self.project_path)
        cache_key = _make_file_cache_key(self.project_path, file_path)
        cache = _as_dict(self._data.get("session_cache"))
        existed = cache_key in cache
        if existed:
            cache.pop(cache_key, None)
            self._data["session_cache"] = cache
            self.advance_document_revision(file_path)
        return existed

    def list_project_drafts(self) -> list[DraftEntry]:
        """Return list of unsaved draft entries for this project."""
        cache = _as_dict(self._data.get("session_cache"))
        results: list[DraftEntry] = []
        for entry in cache.values():
            entry_dict = _as_dict(entry)
            try:
                if entry_dict.get("unsaved"):
                    results.append(dict(entry_dict))
            except Exception:
                continue
        return results

    def read_review_snapshot(self) -> tuple[int, list[DraftEntry]]:
        """Read persisted membership strictly; failure is never an empty list.

        Unlike reload's recovery semantics this is a projection read, not a
        migration or repair. Do not mutate the shared sidecar cache here.
        """
        data = self._read_review_state()
        revision = cast(int, data.get('document_state_revision', 0))
        entries: list[DraftEntry] = []
        for raw in _as_dict(data['session_cache']).values():
            if not isinstance(raw, dict):
                raise ValueError('Invalid draft review entry')
            entry = _as_dict(raw)
            if entry.get('unsaved'):
                if not isinstance(entry.get('file_path'), str) or not isinstance(entry.get('content'), str):
                    raise ValueError('Invalid draft review content')
                entries.append(dict(entry))
        return revision, entries

    def _read_review_state(self) -> JsonDict:
        decoded = cast(object, json.loads(self._path.read_text(encoding='utf-8')))
        if not isinstance(decoded, dict):
            raise ValueError('Invalid draft review sidecar')
        data = _as_dict(decoded)
        revision = data.get('document_state_revision', 0)
        cache = data.get('session_cache')
        if data.get('version') != self.VERSION or type(revision) is not int or not isinstance(cache, dict):
            raise ValueError('Invalid draft review snapshot')
        return data

    def replace_review_draft(self, file_path: str, expected_revision: int,
                            expected_sha256: str, content: str, disk_sha256: str,
                            *, advance_base: bool = False) -> DraftEntry:
        """Synchronous worker-owned compare/commit; propagate persistence errors."""
        from .project_autosave import require_no_transition
        require_no_transition(self.project_path)
        data = self._read_review_state()
        key = _make_file_cache_key(self.project_path, file_path)
        cache = _as_dict(data['session_cache'])
        entry = _as_dict(cache.get(key))
        previous_content = entry.get('content')
        if (not entry.get('unsaved') or not isinstance(previous_content, str)
                or entry.get('document_revision', 0) != expected_revision
                or hashlib.sha256(previous_content.encode('utf-8')).hexdigest() != expected_sha256):
            raise ValueError('Draft changed; refresh the review before reverting')
        previous_state = self._data
        self._data = data
        try:
            digest = hashlib.sha256(content.encode('utf-8')).hexdigest()
            updated = dict(entry)
            updated.update(content=content, content_length=len(content), content_sha256=digest,
                           unsaved=digest != disk_sha256, document_revision=self.advance_document_revision(file_path),
                           updated_at=_utc_timestamp())
            if advance_base or digest == disk_sha256:
                updated['base_sha256'] = disk_sha256
            cache[key] = updated
            self._data['session_cache'] = cache
            self.save()
            return updated
        except Exception:
            self._data = previous_state
            raise

    def prune_clean_drafts(self) -> int:
        """Remove cached draft entries that are explicitly marked unsaved == False."""
        cache = _as_dict(self._data.get("session_cache"))
        if not cache:
            return 0
        to_remove: list[str] = []
        for key, entry in cache.items():
            entry_dict = _as_dict(entry)
            try:
                if entry_dict.get("unsaved") is False:
                    to_remove.append(key)
            except Exception:
                continue
        for key in to_remove:
            entry = _as_dict(cache.get(key))
            file_path = entry.get("file_path")
            if isinstance(file_path, str) and file_path:
                self.advance_document_revision(file_path)
            cache.pop(key, None)
        self._data["session_cache"] = cache
        return len(to_remove)

    def clear_session_cache(self) -> None:
        from .project_autosave import require_no_transition
        require_no_transition(self.project_path)
        cache = _as_dict(self._data.get("session_cache"))
        for value in cache.values():
            file_path = _as_dict(value).get("file_path")
            if isinstance(file_path, str) and file_path:
                self.advance_document_revision(file_path)
        self._data["session_cache"] = {}

    # --------------------------------------------------------------------- #
    # Job tracking API
    # --------------------------------------------------------------------- #

    def add_tracked_job(self, job_id: str) -> None:
        jobs = _as_string_list(self._data.get("tracked_jobs"))
        if job_id not in jobs:
            jobs.append(job_id)
        self._data["tracked_jobs"] = jobs

    def remove_tracked_job(self, job_id: str) -> None:
        jobs = _as_string_list(self._data.get("tracked_jobs"))
        if job_id in jobs:
            jobs.remove(job_id)
        self._data["tracked_jobs"] = jobs

    def clear_tracked_jobs(self) -> None:
        self._data["tracked_jobs"] = []

    def list_tracked_jobs(self) -> list[str]:
        return _as_string_list(self._data.get("tracked_jobs"))

    @property
    def last_boot_at(self) -> str | None:
        value = self._data.get("last_boot_at")
        return value if isinstance(value, str) else None

    # --------------------------------------------------------------------- #
    # Recent files / MRU API (Phase 5 migration)
    # --------------------------------------------------------------------- #

    def _file_label(self, file_path: str) -> str:
        """Extract basename as label for a file path."""
        try:
            return Path(file_path).name or file_path
        except Exception:
            return file_path

    def record_document_activity(self, file_path: str, scroll_line: float | None = None) -> DraftEntry:
        """Record shared document membership/activity in the recent-files LRU.
        
        Args:
            file_path: The file being opened/accessed.
            scroll_line: Optional top visible line to persist for this file.
        """
        normalized = _normalize_file_path(file_path)
        timestamp = _utc_timestamp()
        
        # Update recent_files (LRU, capped at 12)
        recent = _as_dict_list(self._data.get("recent_files"))
        
        # Find existing entry to preserve its scroll_line if not provided
        existing_scroll = None
        for e in recent:
            if e.get("path") == normalized:
                existing_scroll = e.get("scroll_line")
                break
        
        # Remove existing entry for this file
        recent = [e for e in recent if e.get("path") != normalized]
        
        # Build new entry, preserving scroll_line if not explicitly provided
        entry: DraftEntry = {
            "path": normalized,
            "label": self._file_label(normalized),
            "opened_at": timestamp,
        }
        # Use provided scroll_line, or preserve existing, or omit.
        # Coerce to int so stored type is stable (CM can report fractional line positions).
        effective_scroll = scroll_line if scroll_line is not None else existing_scroll
        if effective_scroll is not None:
            try:
                entry["scroll_line"] = _as_int(effective_scroll)
            except Exception:
                pass
        
        recent.insert(0, entry)
        # Cap at 12 entries
        self._data["recent_files"] = recent[:12]
        
        return entry

    def record_file_activity(self, file_path: str, scroll_line: float | None = None) -> DraftEntry:
        """Compatibility wrapper for shared document activity.

        This method deliberately does not mutate the legacy global last_file.
        """
        return self.record_document_activity(file_path, scroll_line=scroll_line)

    def update_file_scroll_line(self, file_path: str, scroll_line: float) -> bool:
        """Update the top visible line for a specific file in recent_files.
        
        Returns True if the file was found and updated.
        """
        normalized = _normalize_file_path(file_path)
        recent = _as_dict_list(self._data.get("recent_files"))
        
        for entry in recent:
            if entry.get("path") == normalized:
                try:
                    entry["scroll_line"] = int(scroll_line)
                except Exception:
                    entry["scroll_line"] = scroll_line
                self._data["recent_files"] = recent
                return True
        return False

    def get_file_scroll_line(self, file_path: str) -> float | None:
        """Get the stored top visible line for a specific file.
        
        Returns None if file not found or no scroll_line stored.
        """
        normalized = _normalize_file_path(file_path)
        recent = _as_dict_list(self._data.get("recent_files"))
        
        for entry in recent:
            if entry.get("path") == normalized:
                value = entry.get("scroll_line")
                return float(value) if isinstance(value, (int, float)) else None
        return None

    def get_last_file(self) -> str | None:
        """Return the one-time legacy foreground seed, if still present."""
        value = self._data.get("last_file")
        return value if isinstance(value, str) else None

    def get_open_state_revision(self) -> int:
        """Return the monotonic revision for sidecar-backed open-file state."""
        try:
            raw = self._data.get("open_state_revision", 0)
            return _as_int(raw)
        except Exception:
            return 0

    def bump_open_state_revision(self) -> int:
        """Increment and return the open-file state revision."""
        revision = self.get_open_state_revision() + 1
        self._data["open_state_revision"] = revision
        raw = self._data.get("editor_open_state")
        if raw is not None:
            state = EditorOpenState.from_data(raw)
            self._data["editor_open_state"] = EditorOpenState(revision, state.documents, state.clients).to_data()
        return revision

    def set_last_file(self, file_path: str | None) -> str | None:
        """Set the legacy migration seed.

        New foreground writes must use set_client_foreground().
        """
        if file_path:
            normalized = _normalize_file_path(file_path)
            self._data["last_file"] = normalized
            return normalized
        else:
            self._data["last_file"] = None
            return None

    def get_client_foreground_revision(self) -> int:
        return _as_int(self._data.get("client_foreground_revision"), 0)

    def _client_foreground_entries(self) -> dict[str, JsonDict]:
        raw = _as_dict(self._data.get("client_foregrounds"))
        return {
            key: _as_dict(value)
            for key, value in raw.items()
            if isinstance(value, dict)
        }

    def get_client_foreground(self, client_instance_id: str) -> str | None:
        entry = self.get_client_foreground_entry(client_instance_id)
        if entry is None:
            return None
        value = entry.get("path")
        return value if isinstance(value, str) and value else None

    def get_client_foreground_entry(self, client_instance_id: str) -> JsonDict | None:
        entry = self._client_foreground_entries().get(client_instance_id)
        return dict(entry) if entry is not None else None

    def list_client_foreground_entries(self) -> dict[str, JsonDict]:
        return {
            client_id: dict(entry)
            for client_id, entry in self._client_foreground_entries().items()
        }

    def set_client_foreground(
        self,
        client_instance_id: str,
        file_path: str | None,
        *,
        client_role: ClientRole | None = None,
        seeded_from_legacy: bool = False,
        max_clients: int = 32,
    ) -> int:
        entries = self._client_foreground_entries()
        existing = entries.get(client_instance_id, {})
        stored_role = existing.get("client_role")
        resolved_role: ClientRole = (
            client_role
            if client_role in {"primary", "secondary"}
            else ("secondary" if stored_role == "secondary" else "primary")
        )
        revision = self.get_client_foreground_revision() + 1
        normalized = _normalize_file_path(file_path) if file_path else None
        entries[client_instance_id] = {
            "path": normalized,
            "revision": revision,
            "updated_at": _utc_timestamp(),
            "seeded_from_legacy": seeded_from_legacy,
            "client_role": resolved_role,
        }
        def revision_order(item: tuple[str, JsonDict]) -> int:
            return _as_int(item[1].get("revision"), 0)

        ordered = sorted(
            entries.items(),
            key=revision_order,
            reverse=True,
        )[:max_clients]
        self._data["client_foregrounds"] = dict(ordered)
        self._data["client_foreground_revision"] = revision
        return revision

    def reconcile_client_foregrounds_after_close(self, file_path: str) -> list[str]:
        from .editor_renderer_bindings import editor_renderer_binding, registered_editor_renderer_binding
        normalized = _normalize_file_path(file_path)
        remaining = [
            str(entry.get("path"))
            for entry in self.list_recent_files()
            if isinstance(entry.get("path"), str) and entry.get("path") != normalized
        ]
        fallback = remaining[0] if remaining else None
        changed: list[str] = []
        for client_id, entry in self._client_foreground_entries().items():
            if entry.get("path") != normalized:
                continue
            role: ClientRole = "secondary" if entry.get("client_role") == "secondary" else "primary"
            binding = editor_renderer_binding(client_id)
            state = self.read_editor_open_state()
            group_remaining: tuple[str, ...] = ()
            for placement in state.clients:
                if placement.client_id == binding.main_page_id:
                    group_remaining = placement.paths(role)
                    break
            self.set_client_foreground(
                client_id,
                (group_remaining[0] if group_remaining else None)
                if registered_editor_renderer_binding(client_id) is not None
                else (None if role == "secondary" else fallback),
                client_role=role,
            )
            changed.append(client_id)
        return changed

    def read_editor_open_state(self) -> EditorOpenState:
        """Read S2 state, or derive legacy membership without mutating disk."""
        raw = self._data.get("editor_open_state")
        if raw is not None:
            return EditorOpenState.from_data(raw)
        documents: list[str] = []
        root = Path(self.project_path)
        for entry in self.list_recent_files():
            path = entry.get("path")
            if not isinstance(path, str) or not path.strip():
                continue
            normalized = _normalize_file_path(path)
            if Path(normalized).is_relative_to(root) and normalized not in documents:
                documents.append(normalized)
        return EditorOpenState(revision=self.get_open_state_revision(), documents=tuple(documents))

    def set_editor_open_state(self, state: EditorOpenState, *, expected_revision: int) -> None:
        """Stage S2 state; caller owns transaction lock/reload/save and consent.

        Not wired to legacy mutations: activation must migrate all read/write
        paths together, including logical primary/secondary client association.
        """
        current = self.read_editor_open_state()
        current.require_revision(expected_revision)
        if state.revision < current.revision or (state.revision == current.revision and state != current):
            raise StaleEditorOpenState("editor_open_state_revision_must_advance")
        root = Path(self.project_path)
        for path in state.documents:
            if _normalize_file_path(path) != path or not Path(path).is_relative_to(root):
                raise ValueError("editor_document_outside_project_or_noncanonical")
        self._data["editor_open_state"] = state.to_data()
        self._data["open_state_revision"] = state.revision

    def list_recent_files(self) -> list[DraftEntry]:
        """Return list of recent files for this project."""
        recent = _as_dict_list(self._data.get("recent_files"))
        return [dict(e) for e in recent]

    def list_open_documents(self) -> list[DraftEntry]:
        entries = {str(entry.get("path")): entry for entry in self.list_recent_files()}
        paths = self.read_editor_open_state().documents
        ordered = [path for path in entries if path in paths]
        ordered.extend(path for path in paths if path not in entries)
        return [dict(entries.get(path, {"path": path})) for path in ordered]

    def remove_recent_file(self, file_path: str) -> tuple[bool, list[str]]:
        """Remove one shared document and reconcile affected client foregrounds."""
        normalized = _normalize_file_path(file_path)
        state = self.read_editor_open_state()
        if normalized not in state.documents:
            return False, []
        self.set_editor_open_state(
            state.close_document(normalized, expected_revision=state.revision),
            expected_revision=state.revision,
        )
        recent = _as_dict_list(self._data.get("recent_files"))
        remaining = [
            entry for entry in recent
            if entry.get("path") != normalized
        ]
        self._data["recent_files"] = remaining
        if self.get_last_file() == normalized:
            self._data["last_file"] = None
        changed_clients = self.reconcile_client_foregrounds_after_close(normalized)
        return True, changed_clients

    def clear_recent_files(self) -> None:
        """Clear shared document membership and every client foreground."""
        from .editor_open_state import EditorPlacement
        state = self.read_editor_open_state()
        self.set_editor_open_state(EditorOpenState(
            state.revision + 1, (), tuple(EditorPlacement(client.client_id) for client in state.clients),
        ), expected_revision=state.revision)
        self._data["recent_files"] = []
        self._data["last_file"] = None
        entries = self._client_foreground_entries()
        for client_id in entries:
            self.set_client_foreground(client_id, None)

    def get_draft_count(self) -> int:
        """Return count of unsaved drafts for this project."""
        cache = _as_dict(self._data.get("session_cache"))
        return sum(1 for e in cache.values() if _as_dict(e).get("unsaved"))

    # --------------------------------------------------------------------- #
    # Open directories API (explorer tree state)
    # --------------------------------------------------------------------- #

    def get_open_directories(self) -> list[str]:
        """Return list of open directory rel paths in explorer tree."""
        return _as_string_list(self._data.get("open_directories"))

    def set_open_directories(self, dirs: list[str]) -> None:
        """Set the list of open directory rel paths in explorer tree."""
        # Normalize and deduplicate, preserving order
        seen: set[str] = set()
        normalized: list[str] = []
        for d in dirs:
            if d and d not in seen:
                seen.add(d)
                normalized.append(d)
        self._data["open_directories"] = normalized

    def add_open_directory(self, rel: str) -> None:
        """Add a directory to the open list (if not already present)."""
        if not rel:
            return
        dirs = _as_string_list(self._data.get("open_directories"))
        if rel not in dirs:
            dirs.append(rel)
        self._data["open_directories"] = dirs

    def remove_open_directory(self, rel: str) -> None:
        """Remove a directory from the open list."""
        if not rel:
            return
        dirs = _as_string_list(self._data.get("open_directories"))
        if rel in dirs:
            dirs.remove(rel)
            self._data["open_directories"] = dirs

    # --------------------------------------------------------------------- #
    # Terminal shell ID (per-project)
    # --------------------------------------------------------------------- #

    def _migrate_terminal_legacy(self) -> None:
        """Ensure multi-shell fields exist and migrate legacy single-shell slot."""
        if "terminal_shell_ids" not in self._data or not isinstance(self._data.get("terminal_shell_ids"), list):
            self._data["terminal_shell_ids"] = []
        if "active_terminal_shell_id" not in self._data:
            self._data["active_terminal_shell_id"] = None
        if "terminal_shell_cap" not in self._data or not isinstance(self._data.get("terminal_shell_cap"), int):
            self._data["terminal_shell_cap"] = 5
        if "terminal_shell_titles" not in self._data or not isinstance(self._data.get("terminal_shell_titles"), dict):
            self._data["terminal_shell_titles"] = {}

        legacy = self._data.get("terminal_shell_id")
        ids = _as_string_list(self._data.get("terminal_shell_ids"))
        if legacy and legacy not in ids:
            ids.append(str(legacy))
            self._data["terminal_shell_ids"] = ids
        if legacy and not self._data.get("active_terminal_shell_id"):
            self._data["active_terminal_shell_id"] = str(legacy)
        if legacy and ("terminal_shell_id" in self._data):
            # Clear legacy slot once migrated to avoid cross-field drift.
            self._data["terminal_shell_id"] = None

    def get_terminal_shell_ids(self) -> list[str]:
        """Return ordered terminal shell ids for this project."""
        self._migrate_terminal_legacy()
        return _as_string_list(self._data.get("terminal_shell_ids"))

    def terminal_task_tabs(self) -> dict[str, JsonDict]:
        return {sid: dict(_as_dict(value)) for sid, value in
                _as_dict(self._data.get("terminal_task_tabs")).items()}

    def remember_terminal_task(self, shell_id: str, profile: str, after_run: str) -> None:
        # Task membership must not evict a live interactive terminal or change
        # the shared active shell (including on a second client's repeat Play).
        tabs = self.terminal_task_tabs()
        if shell_id not in tabs:
            tabs[shell_id] = {"profile": profile, "after_run": after_run}
            self._data["terminal_task_tabs"] = tabs
            self.save()

    def forget_terminal_task(self, shell_id: str) -> None:
        tabs = self.terminal_task_tabs()
        if shell_id in tabs:
            del tabs[shell_id]
            self._data["terminal_task_tabs"] = tabs
            self.save()

    def add_terminal_shell_id(self, shell_id: str, *, activate: bool = True) -> str:
        """Append membership; exact-client creation does not change shared selection."""
        if not shell_id:
            return shell_id
        self._migrate_terminal_legacy()
        ids = _as_string_list(self._data.get("terminal_shell_ids"))
        titles = _as_string_dict(self._data.get("terminal_shell_titles"))
        sid = str(shell_id)
        if sid not in ids:
            ids.append(sid)
        cap = _as_int(self._data.get("terminal_shell_cap"), 5)
        protected_active = self.get_active_terminal_shell_id() if not activate else None
        if cap > 0 and len(ids) > cap:
            # Trim oldest, but never drop the active/new shell.
            while len(ids) > cap:
                removable = next((item for item in ids if item not in {sid, protected_active}), None)
                if removable is None:
                    break
                ids.remove(removable)
                removed = removable
                try:
                    titles.pop(str(removed), None)
                except Exception:
                    pass
        self._data["terminal_shell_ids"] = ids
        if activate:
            self._data["active_terminal_shell_id"] = sid
            # Mirror to legacy field for compatibility.
            self._data["terminal_shell_id"] = sid
        self._data["terminal_shell_titles"] = titles
        return sid

    def remove_terminal_shell_id(self, shell_id: str) -> str | None:
        """Remove a shell id from the list. Adjust active if needed."""
        if not shell_id:
            return self.get_active_terminal_shell_id()
        self._migrate_terminal_legacy()
        ids = _as_string_list(self._data.get("terminal_shell_ids"))
        titles = _as_string_dict(self._data.get("terminal_shell_titles"))
        sid = str(shell_id)
        if sid in ids:
            ids.remove(sid)
        try:
            titles.pop(sid, None)
        except Exception:
            pass
        self._data["terminal_shell_ids"] = ids
        active = self._data.get("active_terminal_shell_id")
        if active == sid:
            active = ids[-1] if ids else None
            self._data["active_terminal_shell_id"] = active
        self._data["terminal_shell_id"] = active
        self._data["terminal_shell_titles"] = titles
        return str(active) if active else None

    def get_active_terminal_shell_id(self) -> str | None:
        """Return active terminal shell id (fallback to newest)."""
        self._migrate_terminal_legacy()
        ids = _as_string_list(self._data.get("terminal_shell_ids"))
        active = self._data.get("active_terminal_shell_id")
        if active and active in ids:
            return str(active)
        if ids:
            newest = str(ids[-1])
            self._data["active_terminal_shell_id"] = newest
            self._data["terminal_shell_id"] = newest
            return newest
        return None

    def set_active_terminal_shell_id(self, shell_id: str | None) -> str | None:
        """Set active terminal shell id, ensuring membership in list."""
        self._migrate_terminal_legacy()
        if not shell_id:
            self._data["active_terminal_shell_id"] = None
            self._data["terminal_shell_id"] = None
            return None
        return self.add_terminal_shell_id(str(shell_id))

    def get_terminal_shell_id(self) -> str | None:
        """Compatibility wrapper: return the active terminal shell id."""
        return self.get_active_terminal_shell_id()

    def set_terminal_shell_id(self, shell_id: str | None) -> str | None:
        """Compatibility wrapper: set active terminal shell id."""
        return self.set_active_terminal_shell_id(shell_id)

    def get_terminal_shell_title(self, shell_id: str) -> str | None:
        """Return the optional terminal title for a shell id."""
        if not shell_id:
            return None
        self._migrate_terminal_legacy()
        titles = _as_string_dict(self._data.get("terminal_shell_titles"))
        try:
            val = titles.get(str(shell_id))
        except Exception:
            val = None
        text = str(val).strip() if val else ""
        return text or None

    def set_terminal_shell_title(self, shell_id: str, title: str | None) -> str | None:
        """Set (or clear) the optional terminal title for a shell id."""
        if not shell_id:
            return None
        self._migrate_terminal_legacy()
        sid = str(shell_id)
        titles = _as_string_dict(self._data.get("terminal_shell_titles"))
        text = str(title).strip() if title is not None else ""
        if not text:
            try:
                titles.pop(sid, None)
            except Exception:
                pass
            self._data["terminal_shell_titles"] = titles
            return None
        titles[sid] = text
        self._data["terminal_shell_titles"] = titles
        return text

    # --------------------------------------------------------------------- #
    # LSP configuration API (project-scoped SSOT)
    # --------------------------------------------------------------------- #

    def _ensure_lsp_schema(self) -> JsonDict:
        lsp: JsonDict = _as_dict(self._data.get("lsp"))
        if not lsp:
            lsp = {"enabled": False, "servers": {}, "roots": {}, "android": {}}
        if "enabled" not in lsp:
            lsp["enabled"] = False
        if "project_id" not in lsp:
            lsp["project_id"] = ""
        if "pyrightConfigMode" not in lsp:
            lsp["pyrightConfigMode"] = "root"
        android_cfg = _as_dict(lsp.get("android"))
        kotlin_android = _as_dict(android_cfg.get("kotlin-android"))
        kotlin_android.setdefault("module", "app")
        kotlin_android.setdefault("variant", "GeckoDebug")
        android_cfg["kotlin-android"] = kotlin_android
        lsp["android"] = android_cfg
        servers = _as_dict(lsp.get("servers"))
        for key, default in (("pyright", False), ("typescript", False), ("clangd", False), ("kotlin", False), ("kotlin-android", False)):
            servers.setdefault(key, default)
        lsp["servers"] = servers

        roots = _as_dict(lsp.get("roots"))
        for key in ("pyright", "typescript", "clangd", "kotlin", "kotlin-android"):
            val = roots.get(key)
            roots[key] = str(val).strip() if val else ""
        lsp["roots"] = roots

        self._data["lsp"] = lsp
        return lsp

    def get_lsp_pyright_config_mode(self) -> str:
        lsp = self._ensure_lsp_schema()
        mode = str(lsp.get("pyrightConfigMode") or "root").strip().lower()
        return "workers" if mode == "workers" else "root"

    def set_lsp_pyright_config_mode(self, mode: str) -> str:
        lsp = self._ensure_lsp_schema()
        text = str(mode or "").strip().lower()
        final = "workers" if text == "workers" else "root"
        lsp["pyrightConfigMode"] = final
        self._data["lsp"] = lsp
        return final

    def get_or_create_lsp_project_id(self) -> str:
        lsp = self._ensure_lsp_schema()
        val = lsp.get("project_id")
        text = str(val).strip() if val else ""
        if text:
            return text
        # 8 hex chars (32 bits) is plenty for per-user/per-device project IDs.
        pid = secrets.token_hex(4)
        lsp["project_id"] = pid
        self._data["lsp"] = lsp
        return pid

    def get_lsp_project_id(self) -> str | None:
        lsp = self._ensure_lsp_schema()
        val = lsp.get("project_id")
        text = str(val).strip() if val else ""
        return text or None

    def get_lsp_enabled(self) -> bool:
        lsp = self._ensure_lsp_schema()
        return bool(lsp.get("enabled", False))

    def set_lsp_enabled(self, enabled: bool) -> bool:
        lsp = self._ensure_lsp_schema()
        lsp["enabled"] = bool(enabled)
        self._data["lsp"] = lsp
        return bool(lsp["enabled"])

    def get_lsp_server_enabled(self, server_id: str) -> bool:
        lsp = self._ensure_lsp_schema()
        servers = _as_dict(lsp.get("servers"))
        return bool(servers.get(str(server_id), False))

    def set_lsp_server_enabled(self, server_id: str, enabled: bool) -> bool:
        lsp = self._ensure_lsp_schema()
        servers = _as_dict(lsp.get("servers"))
        servers[str(server_id)] = bool(enabled)
        lsp["servers"] = servers
        self._data["lsp"] = lsp
        return bool(servers[str(server_id)])

    def get_lsp_server_root_rel(self, server_id: str) -> str:
        lsp = self._ensure_lsp_schema()
        roots = _as_dict(lsp.get("roots"))
        val = roots.get(str(server_id))
        text = str(val).strip() if val else ""
        return text

    def set_lsp_server_root_rel(self, server_id: str, root_rel: str) -> str:
        lsp = self._ensure_lsp_schema()
        roots = _as_dict(lsp.get("roots"))
        text = str(root_rel).strip() if root_rel else ""
        roots[str(server_id)] = text
        lsp["roots"] = roots
        self._data["lsp"] = lsp
        return text

    def get_lsp_kotlin_android_config(self) -> JsonDict:
        lsp = self._ensure_lsp_schema()
        android_cfg = _as_dict(lsp.get("android"))
        cfg = _as_dict(android_cfg.get("kotlin-android"))
        return cfg if cfg else {"module": "app", "variant": "GeckoDebug"}

    def set_lsp_kotlin_android_config(self, *, module: str | None = None, variant: str | None = None) -> JsonDict:
        lsp = self._ensure_lsp_schema()
        android_cfg = _as_dict(lsp.get("android"))
        cfg = _as_dict(android_cfg.get("kotlin-android"))
        if module is not None:
            cfg["module"] = str(module).strip() or "app"
        if variant is not None:
            cfg["variant"] = str(variant).strip() or "GeckoDebug"
        android_cfg["kotlin-android"] = cfg
        lsp["android"] = android_cfg
        self._data["lsp"] = lsp
        return cfg

    def get_lsp_state_payload(self) -> JsonDict:
        lsp = self._ensure_lsp_schema()
        servers = _as_dict(lsp.get("servers"))
        roots = _as_dict(lsp.get("roots"))
        android_cfg = self.get_lsp_kotlin_android_config()
        return {
            "enableLsp": bool(lsp.get("enabled", False)),
            "enableLspPyright": bool(servers.get("pyright", False)),
            "enableLspTypescript": bool(servers.get("typescript", False)),
            "enableLspClangd": bool(servers.get("clangd", False)),
            "enableLspKotlin": bool(servers.get("kotlin", False)),
            "enableLspKotlinAndroid": bool(servers.get("kotlin-android", False)),
            "lspPyrightConfigMode": self.get_lsp_pyright_config_mode(),
            "lspRootRelPyright": str(roots.get("pyright") or ""),
            "lspRootRelTypescript": str(roots.get("typescript") or ""),
            "lspRootRelClangd": str(roots.get("clangd") or ""),
            "lspRootRelKotlin": str(roots.get("kotlin") or ""),
            "lspRootRelKotlinAndroid": str(roots.get("kotlin-android") or ""),
            "lspKotlinAndroidModule": str(android_cfg.get("module") or "app"),
            "lspKotlinAndroidVariant": str(android_cfg.get("variant") or "GeckoDebug"),
        }

    # --------------------------------------------------------------------- #
    # Workbench extension-host config (project-scoped SSOT)
    # --------------------------------------------------------------------- #

    def _ensure_workbench_extensions_schema(self) -> JsonDict:
        cfg = _as_dict(self._data.get("workbench_extensions"))
        if not cfg:
            cfg = _as_dict(self._data.get("vscode_api"))
        enabled = _as_string_list(cfg.get("enabled_extensions"))
        # Normalize + de-dupe.
        normalized: list[str] = []
        seen: set[str] = set()
        for item in enabled:
            text = str(item).strip()
            if not text or text in seen:
                continue
            seen.add(text)
            normalized.append(text)
        cfg["enabled_extensions"] = normalized
        self._data["workbench_extensions"] = cfg
        self._data.pop("vscode_api", None)
        return cfg

    def get_workbench_enabled_extensions(self) -> list[str]:
        cfg = self._ensure_workbench_extensions_schema()
        return _as_string_list(cfg.get("enabled_extensions"))

    def set_workbench_enabled_extensions(self, enabled: list[str]) -> list[str]:
        cfg = self._ensure_workbench_extensions_schema()
        normalized: list[str] = []
        try:
            for item in enabled or []:
                text = str(item).strip()
                if not text:
                    continue
                if text in normalized:
                    continue
                normalized.append(text)
        except Exception:
            pass
        cfg["enabled_extensions"] = normalized
        self._data["workbench_extensions"] = cfg
        self._data.pop("vscode_api", None)
        return self.get_workbench_enabled_extensions()

    def enable_workbench_extension(self, extension_id: str) -> list[str]:
        enabled = self.get_workbench_enabled_extensions()
        text = str(extension_id).strip()
        if text and text not in enabled:
            enabled.append(text)
        return self.set_workbench_enabled_extensions(enabled)

    def disable_workbench_extension(self, extension_id: str) -> list[str]:
        enabled = self.get_workbench_enabled_extensions()
        text = str(extension_id).strip()
        if not text:
            return enabled
        try:
            enabled = [item for item in enabled if item != text]
        except Exception:
            pass
        return self.set_workbench_enabled_extensions(enabled)


def clear_project_state(project_path: str) -> bool:
    """Delete the project sidecar entirely (manual nuclear option).

    Returns True if a sidecar file was removed.
    """
    path = ProjectSidecar.get_sidecar_path(project_path)
    if path.exists():
        path.unlink()
        return True
    return False


def cleanup_orphaned_sidecars() -> None:
    """Remove sidecars for projects that no longer exist on disk."""
    root = _sidecar_root()
    if not root.exists():
        return

    for sidecar_file in root.glob("*.json"):
        try:
            raw = sidecar_file.read_text(encoding="utf-8")
            if not raw.strip():
                continue
            decoded = cast(object, json.loads(raw))
            if not isinstance(decoded, dict):
                continue
            data = _as_dict(cast(object, decoded))
            project_path = data.get("project_path")
            if isinstance(project_path, str) and project_path and not Path(project_path).exists():
                sidecar_file.unlink()
        except Exception:
            # Corrupt sidecar; leave it for manual inspection.
            continue
