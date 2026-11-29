# pyright: strict
from __future__ import annotations

import json
from pathlib import Path
from typing import cast

from ..monaco_editor.editor_backend_services.contracts import JsonMap
from ..runner_profiles import (
    DEFAULT_PAGE_PREVIEW_URL,
    load_run_profiles_config,
    run_profiles_config_path,
    save_run_profiles_config,
)
from ..stores import get_history_store


async def handle_host_run_profiles_get_request(
    data: dict[str, object],
    *,
    source_name: str,
) -> JsonMap:
    project_root = _active_project()
    if not project_root:
        return {"ok": False, "error": "No active project selected"}

    config_path = run_profiles_config_path(project_root)
    exists = config_path.exists()
    raw_json = _read_raw_json(config_path) if exists else _format_json(_empty_config())
    validation_error = ""
    config: JsonMap = _empty_config()
    try:
        config = load_run_profiles_config(project_root)
        raw_json = _format_json(config)
    except Exception as exc:
        validation_error = str(exc)

    return {
        "ok": True,
        "data": {
            "configPath": str(config_path),
            "exists": exists,
            "rawJson": raw_json,
            "profiles": _profiles(config),
            "validationError": validation_error,
            "profileContract": _run_profile_contract(),
        },
    }


async def handle_host_run_profiles_save_request(
    data: dict[str, object],
    *,
    source_name: str,
) -> JsonMap:
    project_root = _active_project()
    if not project_root:
        return {"ok": False, "error": "No active project selected"}

    raw_json = data.get("rawJson")
    if not isinstance(raw_json, str):
        return {"ok": False, "error": "Run profile save requires rawJson"}

    try:
        config = save_run_profiles_config(project_root, raw_json)
    except Exception as exc:
        return {"ok": False, "error": f"Invalid run profile config: {exc}"}

    config_path = run_profiles_config_path(project_root)
    try:
        from ..run_profile_events import refresh_run_profile_state

        _ = await refresh_run_profile_state(
            source="run_profiles_config_saved",
            force=True,
        )
    except Exception:
        pass
    return {
        "ok": True,
        "data": {
            "configPath": str(config_path),
            "exists": True,
            "rawJson": _format_json(config),
            "profiles": _profiles(config),
            "validationError": "",
            "profileContract": _run_profile_contract(),
        },
    }


def _active_project() -> str | None:
    value = get_history_store().get_active_project()
    if not isinstance(value, str) or not value.strip():
        return None
    return str(Path(value).expanduser().resolve(strict=False))


def _read_raw_json(path: Path) -> str:
    try:
        return path.read_text("utf-8")
    except OSError:
        return ""


def _format_json(data: JsonMap) -> str:
    return json.dumps(data, indent=2, sort_keys=False) + "\n"


def _empty_config() -> JsonMap:
    profiles: list[object] = []
    return {"version": 1, "profiles": profiles}


def _profiles(config: JsonMap) -> list[object]:
    profiles = config.get("profiles")
    if not isinstance(profiles, list):
        return []
    normalized: list[object] = []
    for item_obj in cast(list[object], profiles):
        if not isinstance(item_obj, dict):
            normalized.append(item_obj)
            continue
        item = {
            str(key): value
            for key, value in cast(dict[object, object], item_obj).items()
            if isinstance(key, str)
        }
        _ = item.setdefault("saveDrafts", "included")
        _ = item.setdefault("showSaveWarning", True)
        _ = item.setdefault("devRuntime", False)
        normalized.append(item)
    return normalized


def _option(value: str, label: str) -> JsonMap:
    return {"value": value, "label": label}


def _field(
    key: str,
    label: str,
    kind: str,
    *,
    description: str = "",
    placeholder: str = "",
    required: bool = False,
    rows: int | None = None,
    options: list[JsonMap] | None = None,
    secondary_placeholder: str = "",
    max_items: int | None = None,
    visible_when: JsonMap | None = None,
) -> JsonMap:
    data: JsonMap = {
        "key": key,
        "label": label,
        "kind": kind,
        "description": description,
        "placeholder": placeholder,
        "required": required,
    }
    if rows is not None:
        data["rows"] = rows
    if options is not None:
        data["options"] = options
    if secondary_placeholder:
        data["secondaryPlaceholder"] = secondary_placeholder
    if max_items is not None:
        data["maxItems"] = max_items
    if visible_when is not None:
        data["visibleWhen"] = visible_when
    return data


def _run_profile_contract() -> JsonMap:
    managed: JsonMap = {"field": "runner", "in": ["custom", "node", "python"]}
    task_url: JsonMap = {"field":"runner", "equals":"terminalTask", "and":{"field":"sidebarUrl","nonempty":True}}
    preview_options: JsonMap = {**managed, "or":task_url}
    fields: list[object] = [
        _field("profileId", "Profile ID", "text", required=True, placeholder="page-preview"),
        _field(
            "runner",
            "Runner",
            "select",
            required=True,
            options=[
                _option("pagePreview", "Page Preview"),
                _option("node", "Node"),
                _option("python", "Python"),
                _option("custom", "Custom"),
                _option("terminalTask", "Run in editor terminal"),
            ],
        ),
        _field(
            "include",
            "Included Files",
            "stringList",
            required=True,
            rows=7,
            description="One project-relative path or glob per line. Clicking Play on any included file uses this profile.",
            placeholder="index.html\nsrc/**",
        ),
        _field(
            "saveDrafts",
            "Draft Save Policy",
            "select",
            description="Select which unsaved drafts are written before this profile runs.",
            options=[
                _option("included", "Save included drafts"),
                _option("opened", "Save opened drafts"),
                _option("all", "Save all drafts"),
                _option("none", "Do not save drafts"),
            ],
        ),
        _field(
            "showSaveWarning",
            "Show save warning before Run",
            "checkbox",
            description="Uncheck to run this profile without the confirmation dialog.",
        ),
        _field(
            "devTools",
            "Enable native developer tools for Sidebar URL",
            "checkbox",
            description=(
                "Expose this profile's Sidebar URL as a selectable GeckoView "
                "Inspector target."
            ),
            visible_when={"field":"runner","notEquals":"terminalTask","or":task_url},
        ),
        _field(
            "exec",
            "Exec",
            "text",
            description="Executable and arguments. In terminal tasks, %f is the invoking file and %d its directory.",
            placeholder="server.js",
            visible_when={"field": "runner", "notEquals": "pagePreview"},
        ),
        _field(
            "entry",
            "Entry",
            "text",
            description="Used by Page Preview. Ignored for node/python/custom.",
            placeholder="index.html",
            visible_when={"field": "runner", "equals": "pagePreview"},
        ),
        _field(
            "args",
            "Args",
            "stringList",
            rows=4,
            description="One process argument per line.",
            placeholder="--port\n3000",
            visible_when={"field": "runner", "notEquals": "pagePreview"},
        ),
        _field(
            "cwd",
            "Working Directory",
            "text",
            description="Optional project-relative working directory for node/python/custom profiles.",
            placeholder=".",
            visible_when={"field": "runner", "notEquals": "pagePreview"},
        ),
        _field(
            "env",
            "Environment",
            "jsonTextmate",
            rows=5,
            description="JSON object of environment variables. Keys must be valid shell environment names.",
            placeholder='{ "PORT": "3000" }',
            visible_when={"field": "runner", "notEquals": "pagePreview"},
        ),
        _field(
            "sidebarUrl",
            "Sidebar URL",
            "text",
            description="Optional URL opened in a sidebar slot. Page Preview defaults to port 3000.",
            placeholder=DEFAULT_PAGE_PREVIEW_URL,
            visible_when={"field":"runner","notEquals":"pagePreview"},
        ),
        _field(
            "port",
            "Preferred Client Port",
            "number",
            description=(
                "Optional for node/python/custom profiles with a loopback HTTP Sidebar URL. "
                "Native remote clients bind this port locally and tunnel it to the runner. "
                "Not used by Page Preview."
            ),
            placeholder="3000",
            visible_when=preview_options,
        ),
        _field(
            "additionalPorts",
            "Additional Service Ports",
            "labeledPortList",
            description=(
                "Optional auxiliary services such as Vite/HMR. Native remote clients "
                "relay each declared port alongside the primary Sidebar URL port. Vite "
                "commonly uses port 5173; middleware-based setups may additionally use port "
                "24678 for HMR. Declare every port reported by the development runtime."
            ),
            placeholder="5173",
            secondary_placeholder="Vite / HMR",
            max_items=8,
            visible_when=preview_options,
        ),
        _field(
            "devRuntime",
            "Enable development runtime for Sidebar URL",
            "checkbox",
            description=(
                "Refresh after included files are saved and, in native clients, "
                "enable console inspection plus no-cache HTTP handling. Page Preview "
                "provides this behavior automatically."
            ),
            visible_when=preview_options,
        ),
        _field(
            "runningBehavior",
            "When Already Running",
            "select",
            options=[
                _option("just save", "Just save"),
                _option("relaunch", "Relaunch"),
            ],
            visible_when=managed,
        ),
    ]
    task: JsonMap = {"field": "runner", "equals": "terminalTask"}
    fields.extend([
        _field("afterRun", "After run", "select", options=[
            _option("closeOnSuccess", "Close on success"), _option("keepOutput", "Keep output open"),
            _option("alwaysClose", "Always close"),
        ], visible_when=task) | {"defaultValue":"closeOnSuccess"},
        _field("useCustomShell", "Use custom shell", "checkbox", visible_when=task),
        _field("customShell", "Custom shell command", "text", placeholder="bash --rcfile .venv/bin/activate -i",
               visible_when={**task, "and": {"field":"useCustomShell","equals":True}}),
    ])
    return {"fields": fields}
