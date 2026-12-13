# pyright: strict
from __future__ import annotations

from typing import Final, Literal, TypeAlias, TypedDict, cast

from ..socketio_jsonrpc import (
    JsonRpcEnvelopeError,
    coerce_jsonrpc_envelope,
    is_jsonrpc_id,
    normalize_jsonrpc_params,
)

JSONRPC_VERSION: Final = "2.0"
EDITOR_RPC_EVENT: Final = "rpc"

JSONRPC_PARSE_ERROR: Final = -32700
JSONRPC_INVALID_REQUEST: Final = -32600
JSONRPC_METHOD_NOT_FOUND: Final = -32601
JSONRPC_INVALID_PARAMS: Final = -32602
JSONRPC_INTERNAL_ERROR: Final = -32603
JSONRPC_APPLICATION_ERROR: Final = -32000

JsonRpcId = str | int
OpaqueValue: TypeAlias = object

EDITOR_RPC_METHOD_PREFERENCE_UPDATE: Final = "editor.preference.update"
EDITOR_RPC_METHOD_COPILOT_INSTALL: Final = "editor.copilot.install"
EDITOR_RPC_METHOD_THEMES_LIST: Final = "editor.themes.list"
EDITOR_RPC_METHOD_THEME_SELECTED: Final = "editor.theme.selected"
EDITOR_RPC_METHOD_TEXTMATE_CATALOG_GET: Final = "editor.textmate.catalog.get"
EDITOR_RPC_METHOD_TEXTMATE_GRAMMAR_GET: Final = "editor.textmate.grammar.get"
EDITOR_RPC_METHOD_TEXTMATE_GRAMMARS_GET: Final = "editor.textmate.grammars.get"
EDITOR_RPC_METHOD_TEXTMATE_CLOSURE_GET: Final = "editor.textmate.closure.get"
EDITOR_RPC_METHOD_TEXTMATE_CHUNK_GET: Final = "editor.textmate.chunk.get"
EDITOR_RPC_METHOD_PREFERENCES_GET: Final = "editor.preferences.get"
EDITOR_RPC_METHOD_OPEN: Final = "editor.open"
EDITOR_RPC_METHOD_JUMP_TO_LINE: Final = "editor.jumpToLine"
EDITOR_RPC_METHOD_GIT_BASELINES_GET: Final = "editor.gitBaselines.get"
EDITOR_RPC_METHOD_DRAFT_DIFF_GET: Final = "editor.draftDiff.get"
EDITOR_RPC_METHOD_MIRROR_PUBLISH: Final = "editor.mirror.publish"
EDITOR_RPC_METHOD_SAVE: Final = "editor.save"
EDITOR_RPC_METHOD_MENTION_REQUEST: Final = "editor.mention.request"
EDITOR_RPC_METHOD_AGENT_EDITS_DOCUMENT_STATE_GET: Final = "editor.agentEdits.documentState.get"
EDITOR_RPC_METHOD_AGENT_EDITS_DECIDE: Final = "editor.agentEdits.decide"
EDITOR_RPC_METHOD_HOST_SAVE: Final = "editor.host.save"
EDITOR_RPC_METHOD_FOCUS: Final = "editor.focus"
EDITOR_RPC_METHOD_BLUR: Final = "editor.blur"
EDITOR_RPC_METHOD_READY_PUBLISH: Final = "editor.ready.publish"
EDITOR_RPC_METHOD_CACHE_STATE_PUBLISH: Final = "editor.cacheState.publish"
EDITOR_RPC_METHOD_DRAFT_STATE_PUBLISH: Final = "editor.draftState.publish"
EDITOR_RPC_METHOD_NOTIFY_PUBLISH: Final = "editor.notify.publish"
EDITOR_RPC_METHOD_OPEN_COMPLETE_PUBLISH: Final = "editor.openComplete.publish"
EDITOR_RPC_METHOD_DIAGNOSTICS_COUNTS_PUBLISH: Final = "editor.diagnosticsCounts.publish"
EDITOR_RPC_METHOD_SCROLL_STATE_PUBLISH: Final = "editor.scrollState.publish"
EDITOR_RPC_METHOD_MODEL_READY: Final = "editor.modelReady"
EDITOR_RPC_METHOD_SAVE_SNAPSHOT_RESPONSE: Final = "editor.save.snapshot.response"
EDITOR_RPC_METHOD_ISSUES_DUMP_RESPONSE: Final = "editor.issues.dump.response"
EDITOR_RPC_METHOD_BREADCRUMB_NAVIGATE: Final = "editor.breadcrumb.navigate"
EDITOR_RPC_METHOD_CODE_INSPECTOR_PUBLISH: Final = "editor.codeInspector.publish"

EditorRpcMethod = Literal[
    "editor.themes.list",
    "editor.theme.selected",
    "editor.textmate.catalog.get",
    "editor.textmate.grammar.get",
    "editor.textmate.grammars.get",
    "editor.textmate.closure.get",
    "editor.textmate.chunk.get",
    "editor.preferences.get",
    "editor.preference.update",
    "editor.copilot.install",
    "editor.open",
    "editor.jumpToLine",
    "editor.gitBaselines.get",
    "editor.draftDiff.get",
    "editor.mirror.publish",
    "editor.save",
    "editor.mention.request",
    "editor.agentEdits.documentState.get",
    "editor.agentEdits.decide",
    "editor.host.save",
    "editor.focus",
    "editor.blur",
    "editor.ready.publish",
    "editor.cacheState.publish",
    "editor.draftState.publish",
    "editor.notify.publish",
    "editor.openComplete.publish",
    "editor.diagnosticsCounts.publish",
    "editor.scrollState.publish",
    "editor.modelReady",
    "editor.save.snapshot.response",
    "editor.issues.dump.response",
    "editor.breadcrumb.navigate",
    "editor.codeInspector.publish",
]

EDITOR_RPC_NOTIFICATION_STATE_SSOT: Final = "editor.state.ssot"
EDITOR_RPC_NOTIFICATION_FILE_OPENED: Final = "editor.file.opened"
EDITOR_RPC_NOTIFICATION_FILE_JUMP_TO_LINE: Final = "editor.file.jumpToLine"
EDITOR_RPC_NOTIFICATION_MIRROR_UPDATED: Final = "editor.mirror.updated"
EDITOR_RPC_NOTIFICATION_GIT_BASELINES: Final = "editor.gitBaselines.updated"
EDITOR_RPC_NOTIFICATION_COMPARISON_CHANGED: Final = "editor.comparison.changed"
EDITOR_RPC_NOTIFICATION_DRAFT_DIFF: Final = "editor.draftDiff.updated"
EDITOR_RPC_NOTIFICATION_PREFS_CHANGED: Final = "editor.prefs.changed"
EDITOR_RPC_NOTIFICATION_CACHE_STATE: Final = "editor.cache.state"
EDITOR_RPC_NOTIFICATION_DRAFT_STATE: Final = "editor.draft.state"
EDITOR_RPC_NOTIFICATION_READY: Final = "editor.ready"
EDITOR_RPC_NOTIFICATION_NOTIFY: Final = "editor.notify"
EDITOR_RPC_NOTIFICATION_OPEN_COMPLETE: Final = "editor.open.complete"
EDITOR_RPC_NOTIFICATION_DIAGNOSTICS: Final = "editor.diagnostics.updated"
EDITOR_RPC_NOTIFICATION_DIAGNOSTICS_COUNTS: Final = "editor.diagnostics.counts"
EDITOR_RPC_NOTIFICATION_ADAPTER_STATE: Final = "editor.adapter.state"
EDITOR_RPC_NOTIFICATION_SEMANTIC_TOKENS_PROVIDER_REGISTERED: Final = "editor.semanticTokens.providerRegistered"
EDITOR_RPC_NOTIFICATION_ISSUES_DUMP_REQUEST: Final = "editor.issues.dump.request"
EDITOR_RPC_NOTIFICATION_ISSUES_DUMP_RESPONSE: Final = "editor.issues.dump.response"
EDITOR_RPC_NOTIFICATION_SAVE_SNAPSHOT_REQUEST: Final = "editor.save.snapshot.request"
EDITOR_RPC_NOTIFICATION_ISSUES_COMMAND: Final = "editor.issues.command"
EDITOR_RPC_NOTIFICATION_FIND_COMMAND: Final = "editor.find.command"
EDITOR_RPC_NOTIFICATION_EDIT_COMMAND: Final = "editor.edit.command"
EDITOR_RPC_NOTIFICATION_SEARCH_HIGHLIGHT: Final = "editor.search.highlight"
EDITOR_RPC_NOTIFICATION_OPEN_STATE_CHANGED: Final = "editor.openState.changed"
EDITOR_RPC_NOTIFICATION_PROJECT_SWITCHING: Final = "editor.project.switching"
EDITOR_RPC_NOTIFICATION_PROJECT_SWITCHED: Final = "editor.project.switched"
EDITOR_RPC_NOTIFICATION_AGENT_EDITS_CHANGED: Final = "editor.agentEdits.changed"
EDITOR_RPC_NOTIFICATION_CODE_INSPECTOR_COMMAND: Final = "editor.codeInspector.command"
EDITOR_RPC_NOTIFICATION_TEXTMATE_PROJECTION_CHANGED: Final = "editor.textmate.projectionChanged"
EDITOR_RPC_NOTIFICATION_EXTENSION_CONTRIBUTIONS_CHANGED: Final = "editor.extensions.contributionsChanged"

EditorRpcNotification = Literal[
    "editor.state.ssot",
    "editor.file.opened",
    "editor.file.jumpToLine",
    "editor.mirror.updated",
    "editor.gitBaselines.updated",
    "editor.comparison.changed",
    "editor.draftDiff.updated",
    "editor.prefs.changed",
    "editor.cache.state",
    "editor.draft.state",
    "editor.ready",
    "editor.notify",
    "editor.open.complete",
    "editor.diagnostics.updated",
    "editor.diagnostics.counts",
    "editor.adapter.state",
    "editor.semanticTokens.providerRegistered",
    "editor.issues.dump.request",
    "editor.issues.dump.response",
    "editor.save.snapshot.request",
    "editor.issues.command",
    "editor.find.command",
    "editor.edit.command",
    "editor.search.highlight",
    "editor.openState.changed",
    "editor.project.switching",
    "editor.project.switched",
    "editor.agentEdits.changed",
    "editor.codeInspector.command",
    "editor.textmate.projectionChanged",
    "editor.extensions.contributionsChanged",
]


class JsonRpcErrorObject(TypedDict, total=False):
    code: int
    message: str
    data: dict[str, object]


class JsonRpcRequestEnvelope(TypedDict):
    jsonrpc: Literal["2.0"]
    id: JsonRpcId
    method: EditorRpcMethod
    params: dict[str, object]


class JsonRpcNotificationEnvelope(TypedDict):
    jsonrpc: Literal["2.0"]
    method: str
    params: dict[str, object]


class JsonRpcSuccessEnvelope(TypedDict):
    jsonrpc: Literal["2.0"]
    id: JsonRpcId
    result: OpaqueValue


class JsonRpcErrorEnvelope(TypedDict):
    jsonrpc: Literal["2.0"]
    id: JsonRpcId | None
    error: JsonRpcErrorObject


class EditorRpcProtocolError(Exception):
    def __init__(self, code: int, message: str, *, data: dict[str, object] | None = None) -> None:
        super().__init__(message)
        self.code: int = code
        self.message: str = message
        self.data: dict[str, object] = data or {}


class EditorRpcDispatchError(Exception):
    def __init__(self, code: int, message: str, *, data: dict[str, object] | None = None) -> None:
        super().__init__(message)
        self.code: int = code
        self.message: str = message
        self.data: dict[str, object] = data or {}


def coerce_jsonrpc_request_envelope(payload: object) -> JsonRpcRequestEnvelope | None:
    try:
        envelope = coerce_jsonrpc_envelope(payload)
    except JsonRpcEnvelopeError as exc:
        raise EditorRpcProtocolError(exc.code, exc.message) from exc
    if not envelope.has_id or not is_jsonrpc_id(envelope.request_id):
        return None
    params_obj: object = envelope.params
    if params_obj is not None and not isinstance(params_obj, dict):
        raise EditorRpcProtocolError(JSONRPC_INVALID_PARAMS, "params_must_be_object")
    return {
        "jsonrpc": JSONRPC_VERSION,
        "id": cast(JsonRpcId, envelope.request_id),
        "method": cast(EditorRpcMethod, envelope.method),
        "params": normalize_jsonrpc_params(cast(object, params_obj)),
    }


def coerce_jsonrpc_notification_envelope(payload: object) -> JsonRpcNotificationEnvelope:
    try:
        envelope = coerce_jsonrpc_envelope(payload)
    except JsonRpcEnvelopeError as exc:
        raise EditorRpcProtocolError(exc.code, exc.message) from exc
    params_obj: object = envelope.params
    if params_obj is not None and not isinstance(params_obj, dict):
        raise EditorRpcProtocolError(JSONRPC_INVALID_PARAMS, "params_must_be_object")
    return {
        "jsonrpc": JSONRPC_VERSION,
        "method": envelope.method,
        "params": normalize_jsonrpc_params(cast(object, params_obj)),
    }
