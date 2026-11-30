# pyright: strict
from __future__ import annotations

from typing import assert_never

from ..theme_catalog import get_theme_catalog
from .rpc_contract import (
    UI_IPC_RPC_METHOD_HOST_THEMES_LIST,
    UI_IPC_RPC_METHOD_HOST_PROJECTS_LIST,
    UI_IPC_RPC_METHOD_HOST_PROJECTS_RESET,
    UI_IPC_RPC_METHOD_HOST_PROJECTS_REMOVE,
    UI_IPC_RPC_METHOD_HOST_PROJECTS_OPEN,
    UI_IPC_RPC_METHOD_HOST_PROJECT_DIRECTORY,
    UI_IPC_RPC_METHOD_HOST_EDITOR_STATE_GET,
    UI_IPC_RPC_METHOD_HOST_SESSION_UPDATE,
    UI_IPC_RPC_METHOD_HOST_DIAGNOSTICS_EXPORT,
    UI_IPC_RPC_METHOD_HOST_HISTORY_OPEN,
    UI_IPC_RPC_METHOD_HOST_COMPARISON,
    UI_IPC_RPC_METHOD_HOST_BOOT_SNAPSHOT_GET,
    UI_IPC_RPC_METHOD_HOST_LANGUAGE_BACKEND_SET,
    UI_IPC_RPC_METHOD_HOST_CODE_INSPECTOR_COMMAND,
    UI_IPC_RPC_METHOD_HOST_DRAFT_DISCARD,
    UI_IPC_RPC_METHOD_HOST_EDITOR_FIND,
    UI_IPC_RPC_METHOD_HOST_EDITOR_COMMAND,
    UI_IPC_RPC_METHOD_HOST_EDITOR_GIT_BASELINES_GET,
    UI_IPC_RPC_METHOD_HOST_EDITOR_ISSUES_COMMAND,
    UI_IPC_RPC_METHOD_HOST_EDITOR_ISSUES_DUMP,
    UI_IPC_RPC_METHOD_HOST_EDITOR_JUMP_TO_LINE,
    UI_IPC_RPC_METHOD_HOST_EDITOR_PREFERENCE_UPDATE,
    UI_IPC_RPC_METHOD_HOST_DIAGNOSTICS_MENTION,
    UI_IPC_RPC_METHOD_HOST_FILE_OPEN,
    UI_IPC_RPC_METHOD_HOST_FILE_RUN,
    UI_IPC_RPC_METHOD_HOST_FILE_SAVE,
    UI_IPC_RPC_METHOD_HOST_PAGE_PREVIEW_TEMPLATE_INSTALL,
    UI_IPC_RPC_METHOD_HOST_RECENT_FILE_CLOSE,
    UI_IPC_RPC_METHOD_HOST_CLIENT_FOREGROUND_CLEAR,
    UI_IPC_RPC_METHOD_HOST_RUN_PROFILES_GET,
    UI_IPC_RPC_METHOD_HOST_RUN_PROFILES_SAVE,
    UI_IPC_RPC_METHOD_HOST_RUN_PROFILE_STATE_GET,
    UI_IPC_RPC_METHOD_HOST_RUN_PROFILE_STOP,
    UI_IPC_RPC_METHOD_HOST_EXTENSION_WEBVIEW_DISPOSE,
    UI_IPC_RPC_METHOD_HOST_EXTENSION_WEBVIEW_CLIENT_STATE_RESET,
    UI_IPC_RPC_METHOD_HOST_GIT_BRANCH_CHECKOUT,
    UI_IPC_RPC_METHOD_HOST_GIT_BRANCH_CREATE,
    UI_IPC_RPC_METHOD_HOST_GIT_BRANCHES_LIST,
    UI_IPC_RPC_METHOD_HOST_GIT_REMOTE_ADD,
    UI_IPC_RPC_METHOD_SIDEBAR_ACTIVE_SHORTCUT_SET,
    UI_IPC_RPC_METHOD_SIDEBAR_WINDOW_ACTIVATE,
    UI_IPC_RPC_METHOD_SIDEBAR_WINDOW_CLOSE,
    UI_IPC_RPC_METHOD_SIDEBAR_APP_WINDOWS_CLOSE,
    UI_IPC_RPC_METHOD_SIDEBAR_WINDOW_CREATE,
    UI_IPC_RPC_METHOD_HOST_STATE_FILE_SCROLL_UPDATE,
    UiIpcRpcMethod,
)
from ..boot_snapshot_backend import handle_boot_snapshot_request
from ..host.code_server_backend import handle_host_language_backend_set_request
from ..host.draft_backend import handle_host_draft_discard_request
from ..host.editor_actions_backend import (
    handle_host_diagnostics_mention_request,
    handle_host_editor_find_request,
    handle_host_editor_command_request,
    handle_host_editor_git_baselines_request,
    handle_host_editor_issues_command_request,
    handle_host_editor_issues_dump_request,
    handle_host_editor_jump_to_line_request,
)
from ..host.editor_preferences_backend import handle_host_editor_preference_request
from ..host.file_ops_backend import handle_host_open_request, handle_host_save_request
from ..host.extension_webview_backend import (
    handle_host_extension_webview_client_state_reset_request,
    handle_host_extension_webview_dispose_request,
)
from ..host.git_backend import (
    handle_host_git_branch_checkout_request,
    handle_host_git_branch_create_request,
    handle_host_git_branches_list_request,
    handle_host_git_remote_add_request,
)
from ..host.transport_state_backend import handle_editor_state_get, handle_session_update
from ..host.projects_backend import (
    handle_projects_list, handle_projects_reset, handle_projects_remove, handle_projects_open,
)
from ..host.project_intent_backend import handle_project_directory_intent
from ..host.diagnostics_export_backend import handle_diagnostics_export
from ..host.state_backend import handle_host_file_scroll_update_request
from ..host.terminal_actions_backend import handle_host_run_active_file_request
from ..host.page_preview_backend import handle_host_page_preview_template_install_request
from ..host.recent_files_backend import (
    handle_host_client_foreground_clear_request,
    handle_host_recent_file_close_request,
)
from ..host.run_profiles_config_backend import (
    handle_host_run_profiles_get_request,
    handle_host_run_profiles_save_request,
)
from ..host.runner_profiles_backend import (
    handle_run_profile_state_get_request,
    handle_run_profile_stop_request,
)


async def dispatch_ui_ipc_rpc_request(
    method: UiIpcRpcMethod,
    params: dict[str, object],
    *,
    source_name: str,
) -> object:
    if "menuRendererId" in params:
        if method not in {
            UI_IPC_RPC_METHOD_HOST_FILE_OPEN, UI_IPC_RPC_METHOD_HOST_FILE_SAVE,
            UI_IPC_RPC_METHOD_HOST_RECENT_FILE_CLOSE, UI_IPC_RPC_METHOD_HOST_EDITOR_COMMAND,
            UI_IPC_RPC_METHOD_HOST_EDITOR_FIND, UI_IPC_RPC_METHOD_HOST_EDITOR_JUMP_TO_LINE,
        }:
            raise ValueError("unsupported targeted editor menu action")
        from ..host.editor_menu_target import validate_editor_menu_target
        source_name = validate_editor_menu_target(source_name, params)
        params = dict(params)
        params["client_id"] = source_name
    if method == "ui.host.terminal.destination":
        from ..host.terminal_intent_backend import resolve_terminal_destination
        return await resolve_terminal_destination(params, client_id=source_name)
    if method == UI_IPC_RPC_METHOD_HOST_THEMES_LIST:
        return await get_theme_catalog()
    if method == UI_IPC_RPC_METHOD_HOST_PROJECTS_LIST:
        return await handle_projects_list()
    if method == UI_IPC_RPC_METHOD_HOST_PROJECTS_RESET:
        return await handle_projects_reset(params, source_name=source_name)
    if method == UI_IPC_RPC_METHOD_HOST_PROJECTS_REMOVE:
        return await handle_projects_remove(params, source_name=source_name)
    if method == UI_IPC_RPC_METHOD_HOST_PROJECTS_OPEN:
        return await handle_projects_open(params, source_name=source_name)
    if method == UI_IPC_RPC_METHOD_HOST_PROJECT_DIRECTORY:
        return await handle_project_directory_intent(params, client_id=source_name)

    if method == UI_IPC_RPC_METHOD_HOST_EDITOR_STATE_GET:
        if params.get("captureEditorTarget") is True:
            from ..host.editor_menu_target import capture_editor_menu_target
            return {"editorTarget": capture_editor_menu_target(source_name)}
        return handle_editor_state_get()
    if method == UI_IPC_RPC_METHOD_HOST_SESSION_UPDATE:
        return handle_session_update(params)
    if method == UI_IPC_RPC_METHOD_HOST_DIAGNOSTICS_EXPORT:
        return await handle_diagnostics_export(params, source_name=source_name)

    if method == UI_IPC_RPC_METHOD_HOST_FILE_OPEN:
        if "tabAction" in params:
            from ..editor_renderer_bindings import registered_editor_renderer_binding
            from ..open_state_backend import read_client_open_state
            from ..stores import get_history_store
            from ..worker_services.event_bus import current_project_generation
            binding = registered_editor_renderer_binding(source_name)
            project = get_history_store().get_active_project()
            if (not binding or not project or params.get("projectPath") != project
                    or params.get("projectGeneration") != (current_project_generation(project) or 0)):
                raise ValueError("Tab no longer belongs to this project")
            action = params["tabAction"]
            if action == "showInExplorer":
                from .notifications import emit_ui_ipc_rpc_notification
                path = params.get("path")
                placement = read_client_open_state(project, source_name, reason="tab_menu").get("editorPlacement")
                if not isinstance(path, str) or not placement or path not in placement["paths"]:
                    raise ValueError("Source tab is no longer open")
                await emit_ui_ipc_rpc_notification("ui.host.explorer.revealFile",
                    {"projectPath": project, "path": path}, client_instance_id=binding.main_page_id)
                return {"ok": True}
            if action == "markdownPreview":
                from ..workbench_adapter_shell_manager import adapter_rpc
                from .notifications import emit_ui_ipc_rpc_notification
                destination, path = params.get("destination"), params.get("path")
                placement = read_client_open_state(project, source_name, reason="tab_menu").get("editorPlacement")
                if (destination not in ("sidebar", "secondary", "detached") or not isinstance(path, str)
                        or not placement or path not in placement["paths"]):
                    raise ValueError("Markdown preview tab is unavailable")
                response = await adapter_rpc("vscode.extensionCommands.execute", {
                    "clientInstanceId": source_name, "path": path, "languageId": "markdown",
                    "command": "markdown.showPreviewToSide", "surface": "editor",
                }, timeout=35)
                if response.get("error"):
                    raise RuntimeError(f"Markdown preview failed: {response['error']}")
                if project != get_history_store().get_active_project() or params.get("projectGeneration") != (current_project_generation(project) or 0):
                    raise ValueError("Project changed while opening preview")
                await emit_ui_ipc_rpc_notification("ui.host.markdownPreview.reveal",
                    {"projectPath": project, "destination": destination}, client_instance_id=binding.main_page_id)
                return {"ok": True}
            if binding.area == "secondary" and action in ("openInMain", "moveToMain"):
                placement = read_client_open_state(project, source_name, reason="tab_menu").get("editorPlacement")
                if not placement or params.get("path") not in placement["paths"]:
                    raise ValueError("Source tab is no longer open")
                opened = await handle_host_open_request(params, source_name=binding.main_page_id,
                                                        request_prefix="tab_open_main")
                if action == "openInMain" or opened.get("surface") == "sidebar":
                    return opened
            elif binding.area != "primary" or action != "moveToSecond":
                raise ValueError("Invalid tab destination")
            return await handle_host_recent_file_close_request(params, source_name=source_name, move_only=True)
        if params.get("source") == "editor_tab":
            from ..host.editor_menu_target import activate_editor_area
            await activate_editor_area(source_name, reassert=True)
        return await handle_host_open_request(
            params,
            source_name=source_name,
            request_prefix="ui_open",
        )

    if method == UI_IPC_RPC_METHOD_HOST_FILE_SAVE:
        return await handle_host_save_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_DRAFT_DISCARD:
        return await handle_host_draft_discard_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_EDITOR_PREFERENCE_UPDATE:
        return await handle_host_editor_preference_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_EDITOR_COMMAND:
        return await handle_host_editor_command_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_FILE_RUN:
        return await handle_host_run_active_file_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_PAGE_PREVIEW_TEMPLATE_INSTALL:
        return await handle_host_page_preview_template_install_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_RUN_PROFILES_GET:
        return await handle_host_run_profiles_get_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_RUN_PROFILES_SAVE:
        return await handle_host_run_profiles_save_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_RUN_PROFILE_STATE_GET:
        return await handle_run_profile_state_get_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_RUN_PROFILE_STOP:
        return await handle_run_profile_stop_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_EXTENSION_WEBVIEW_DISPOSE:
        return await handle_host_extension_webview_dispose_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_EXTENSION_WEBVIEW_CLIENT_STATE_RESET:
        return await handle_host_extension_webview_client_state_reset_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_BOOT_SNAPSHOT_GET:
        return await handle_boot_snapshot_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_LANGUAGE_BACKEND_SET:
        return await handle_host_language_backend_set_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_CODE_INSPECTOR_COMMAND:
        from ..code_inspector_backend import handle_code_inspector_command

        return await handle_code_inspector_command(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_EDITOR_JUMP_TO_LINE:
        return await handle_host_editor_jump_to_line_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_COMPARISON:
        from ..host.comparison_actions_backend import handle_comparison_request
        return await handle_comparison_request(params, source_name)

    if method == UI_IPC_RPC_METHOD_HOST_EDITOR_GIT_BASELINES_GET:
        return await handle_host_editor_git_baselines_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_EDITOR_FIND:
        return await handle_host_editor_find_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_EDITOR_ISSUES_COMMAND:
        return await handle_host_editor_issues_command_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_EDITOR_ISSUES_DUMP:
        return await handle_host_editor_issues_dump_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_DIAGNOSTICS_MENTION:
        return await handle_host_diagnostics_mention_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_GIT_BRANCHES_LIST:
        return await handle_host_git_branches_list_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_GIT_BRANCH_CHECKOUT:
        return await handle_host_git_branch_checkout_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_GIT_BRANCH_CREATE:
        return await handle_host_git_branch_create_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_GIT_REMOTE_ADD:
        return await handle_host_git_remote_add_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_STATE_FILE_SCROLL_UPDATE:
        return await handle_host_file_scroll_update_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_RECENT_FILE_CLOSE:
        return await handle_host_recent_file_close_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_CLIENT_FOREGROUND_CLEAR:
        return await handle_host_client_foreground_clear_request(
            params,
            source_name=source_name,
        )

    if method == UI_IPC_RPC_METHOD_HOST_HISTORY_OPEN:
        from ..host.history_activation import activate_history_ticket
        client, role, ticket = params.get("clientInstanceId"), params.get("clientRole"), params.get("ticket")
        if not isinstance(client, str) or role != "secondary" or not isinstance(ticket, str):
            raise ValueError("Secondary identity and History ticket are required")
        await activate_history_ticket(client, "secondary", ticket)
        return {"ok": True}

    if method == UI_IPC_RPC_METHOD_SIDEBAR_WINDOW_CREATE:
        from .sidebar_ws import handle_ui_sidebar_window_create_request

        return await handle_ui_sidebar_window_create_request(params)

    if method == UI_IPC_RPC_METHOD_SIDEBAR_WINDOW_ACTIVATE:
        from .sidebar_ws import handle_ui_sidebar_window_activate_request

        return await handle_ui_sidebar_window_activate_request(params)

    if method == UI_IPC_RPC_METHOD_SIDEBAR_WINDOW_CLOSE:
        from .sidebar_ws import handle_ui_sidebar_window_close_request

        return await handle_ui_sidebar_window_close_request(params)

    if method == UI_IPC_RPC_METHOD_SIDEBAR_APP_WINDOWS_CLOSE:
        from .sidebar_ws import handle_ui_sidebar_app_windows_close_request

        return await handle_ui_sidebar_app_windows_close_request(params)

    if method == UI_IPC_RPC_METHOD_SIDEBAR_ACTIVE_SHORTCUT_SET:
        from .sidebar_ws import handle_ui_sidebar_active_shortcut_set_request

        return await handle_ui_sidebar_active_shortcut_set_request(params)

    assert_never(method)
