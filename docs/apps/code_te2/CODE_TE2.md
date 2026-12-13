# CODE_TE2 (Monaco Editor) — End‑to‑End Reference

This is the current wiring and ownership reference for the Monaco-based
`code_te2` application. It covers the deployed app-worker, WBA, framework, and
native-client stack; planning documents record migration history rather than
runtime authority.

## How To Read This Doc

- Current source wins over this document. In particular, generated bundles and
  planning documents do not establish runtime behavior.
- Read §§0–6 for architecture and app contracts, then use the focused later
  sections for a subsystem. `docs/planning/FILE_EDITOR_CM6_REFACTOR_NORTH_STAR.md`
  is direction/history, despite its legacy name.

### Stable section map

This pass keeps existing section numbers stable so links do not change alongside
the pending source work. Deliberately absent numbers are removed historical
material: §§16–18 were replaced by the current §§14–15 reference, and §§27–29
were folded into §§22 and 26. A future navigation-only pass may renumber after
link consumers are updated.

---

## Current Architecture

The live division is deliberately narrow:

- TE2 worker SSOT owns edits, saves, drafts, preferences, client foregrounds,
  and cross-surface orchestration.
- `code-server` owns extension execution; the Node workbench adapter (WBA)
  owns the VS Code protocol and editor-facing language RPC.
- The inline editor calls `/wba` directly for language features and `/rpc/editor`
  for state/control. Host and Explorer remain WBA-blind and use backend lanes.
- Framework routes proxy bytes and lifecycle; they do not become document or
  namespace authority.

Code-server is a pipe-backend framework shell at the resolved
`$TE2_RUNTIME_HOME/code_te2/code_server.sock`; readiness gates WBA startup.
The WBA retains stdio JSON-RPC only for backend control work. Its browser hot
path is `/wba`. `te2.resync` is an editor-frontend `/wba` request, while project
switching, watcher resubscription, extension menus/navigation, webview backend,
and logical-document reconcile remain backend control-plane work.

TextMate uses the vendored workbench runtime in
`monaco_editor/editor_textmate_runtime.ts` and the persisted Python extension-
registry grammar projection. This syntax path is available before WBA; a WBA
provider is still required for semantic language features.

### Extension validation matrix (next milestone)
We will validate at least 2 deterministic features (hover + symbols + diagnostics) per language:
- Python: `ms-pyright` (baseline) — **validated**: open file, document symbols, hover, diagnostics.
- TypeScript/JavaScript: built-in TS language service — **validated**: diagnostics working for `.ts`, `.js`, `.mjs`, `.tsx`, `.jsx` files. JS files get JavaScript-level strictness (lenient), TS files get full type checking.
- C++: `llvm-vs-code-extensions.vscode-clangd` — **validated**: diagnostics on open + live diagnostics on edit (after endColumn fix). Clangd is strict about UTF-16 range validity — sentinel endColumn values like INT32_MAX cause `"utf-16 offset ... is invalid for line N"` rejection and break subsequent analysis.
- Rust: `rust-lang.rust-analyzer` — **validated** on desktop and Termux when a
  host-native `rust-analyzer` is installed and selected in the extension's
  normal server-path configuration.

---

## 0) High-level map

```text
Browser host shell (code_te2/template.html + main.ts -> static/dist/host.js)
  ├─ Explorer frontend: src/explorer/ rendered inside the host shell
  │     └─ Socket.IO path /api/app/code_te2/socket.io, namespace /rpc/explorer
  ├─ Sidebar/terminal drawers: host-owned shell surfaces
  └─ Inline editor host mount
        ├─ Host container: #editor-frame in template.html
        ├─ Inline host loader: monaco_editor/inline_host.ts
        ├─ Monaco runtime source: monaco_editor/m_editor_app.ts
        ├─ Monaco assets: /api/app/code_te2/ui/monaco_vscode/esm/...
        ├─ Editor state/control RPC: /api/app/code_te2/socket.io namespace /rpc/editor
        ├─ WBA language RPC/events: /api/app/code_te2/services/wba/socket.io namespace /wba
        └─ Touch selection: /api/app/code_te2/static/vendor/monaco-touch-selection/...

Rust/Axum framework process
  ├─ Proxies /app/code_te2 -> worker port
  ├─ Loads the app registry and shellspec metadata
  ├─ Owns app lifecycle/readiness and native Ferrous framework services
  ├─ Owns Rust pipe services for filesystem, Git, search, settings/state, and shell orchestration
  ├─ Proxies app Socket.IO public path /api/app/code_te2/socket.io -> worker /socket.io/
  ├─ Proxies WBA Socket.IO public path /api/app/code_te2/services/wba/socket.io -> Node /wba_ws/socket.io
  ├─ Owns native Streamable HTTP MCP at /te2_mcp_http (default native-mcp build)
  └─ Proxies TE2 console to the Python runtime sidecar; old MCP SSE returns 410

App worker process (app/apps/code_te2/main.py)
  ├─ HTTP routes: /api/app/code_te2/*
  ├─ Monaco/VS Code asset routes under /ui/*
  ├─ Shared Socket.IO server mounted at /socket.io/
  │     ├─ /rpc/editor: editor state/control JSON-RPC
  │     ├─ /rpc/explorer: Explorer JSON-RPC
  │     ├─ /ui_ipc: host/main-page JSON-RPC and typed app UI facts
  │     ├─ /sidebar_ipc: sidebar backend lane
  │     └─ /terminal: Code TE2 terminal lane
  ├─ Backend boot/runtime priming for code-server + WBA
  └─ SSOT stores: _history_store (project sidecar), _preferences_store

Framework shells (service processes owned by the framework_shells orchestrator)
  ├─ code-server (pipe backend): real VS Code-compatible backend + remote extension host
  │     listens on the resolved UDS path, stdout piped to Python for readiness detection
  └─ workbench adapter (pipe backend, Node)
        ├─ backend control plane: stdin/stdout JSON-RPC (<<<RPC>>> / <<<PUSH>>>)
        ├─ editor-facing RPC/event plane: Socket.IO namespace /wba
        └─ remote agent/client side: connects to code-server over UDS

Editor language feature pipeline (current hot path):
  browser inline editor runtime
    -> /wba Socket.IO JSON-RPC
    -> workbench adapter
    -> code-server remote agent / extension host
    -> /wba notifications / replies
    -> browser inline editor runtime

Editor state/control pipeline:
  browser inline editor runtime
    -> /rpc/editor JSON-RPC
    -> app worker editor backend / project sidecar / save / draft / open flows
    -> /rpc/editor notifications

Host boot / readiness pipeline:
  host page
    -> /ui_ipc JSON-RPC boot snapshot
    -> worker boot_snapshot_backend primes code-server/WBA
    -> /ui_ipc adapter_state facts back to host

Explorer/backend WBA control-plane residue:
  explorer/backend
    -> adapter_rpc(...) over stdio
    -> switch/workspace, watcher, extension, webview, and reconcile control work

File watcher pipeline:
  code-server parcel watcher detects disk change
    -> remoteFilesystem IPC channel fires EventFire (ResponseType 204)
    -> src/client/workbench-client.ts onEvent({type: "watcher/fileChanges", changes: [...]})
    -> wba_event_bridge.py / workspace_events.py normalize and fan out
    -> Explorer watcher handlers update backend-owned tree state and emit typed Explorer notifications
  Fallbacks: raise inotify limit -> watchexec --poll -- cat -> none (manual refresh)

UI IPC pipeline:
  host/main page
    -> /ui_ipc msgpack-v1 JSON-RPC
    -> ui_ipc_ws.py parses typed RPC/facts and dispatches backend hooks
    -> target backend hook/service
    -> target surface notification
```

---

## 0.5) Framework Shells (Transport vs Execution)

Terminology used in TE2:
- A **framework shell** is a long-lived subprocess managed by `framework_shells` (start/adopt/terminate + readiness).
- **Transport level** is "how bytes move" (Socket.IO/WS/HTTP proxies). It must stay proxy-only.
- **Execution level** is "who runs logic/state" (worker SSOT, extension host, adapter decode/encode).

For `code_te2`, we intentionally separate responsibilities:
- **App worker Socket.IO transport**: canonical public path `/api/app/code_te2/socket.io`, worker mount `/socket.io/`, namespaces `/rpc/editor`, `/rpc/explorer`, `/ui_ipc`, `/sidebar_ipc`, and `/terminal`.
- **Legacy app Socket.IO aliases**: `/editor_ws/socket.io`, `/explorer_ws/socket.io`, `/ui_ipc_ws/socket.io`, and `/terminal_ws/socket.io` route to the same worker service declared by `sio_service.json`.
- **Editor WBA transport**: canonical public path `/api/app/code_te2/services/wba/socket.io`, WBA namespace `/wba`, legacy alias `/wba_ws/socket.io`.
  Under Bun (including native AOT), the optional bundled `@socket.io/bun-engine`
  owns the native HTTP/WebSocket listener. Node, a missing optional module, or
  `TE2_WBA_BUN_ENGINE=0` retain standard Engine.IO. Both paths share HTTP/RPC
  handlers, namespace/identity checks and MessagePack; there is no additional
  loopback proxy. Startup and `/health` expose `socketEngine`. An installed but
  broken engine fails startup rather than being silently ignored. The code-server
  UDS factory must leave the runtime's native global `WebSocket` intact.
- **Execution**:
  - Worker owns drafts/saves/versioning and host/explorer state.
  - Rust pipe services own filesystem, Git, and search DTO production.
  - Explorer delivery passes completed message mappings through
    `ExplorerConnection.send_message` in `explorer/transport/connection_manager.py`.
    The manager selects project/client/personal recipients; the concrete
    `rpc_socketio.py` adapter encodes MessagePack notifications or completes a
    pending acknowledgement. There is no internal JSON text round trip. Existing
    project-miss all-client fallback and single-project authority are unchanged;
    this boundary is independent of the native-ASGI assembly described below.
  - `monaco_editor/editor_session_service.py` owns editor bootstrap ordering and
    result-derived notification policy, using injected readers and delivery
    callbacks. It emits logical connection/client targets, not socket rooms.
    `editor_rpc_socketio.py` retains authentication, registration, room lookup,
    request validation/error mapping and wire encoding. State snapshot precedes best-effort adapter
    state/open-state publication; jump/baseline notifications reach the client,
    draft comparison reaches only the requester, and pushes precede the RPC reply.
  - `editor_rpc_messages.py` builds complete editor result/error/notification
    envelopes and preserves existing normalization before transport encoding.
    `editor_rpc_emit.py` retains the publisher API as a builder/encoding/delivery
    facade. `editor_runtime_dispatch.py` binds runtime dependencies once for both
    requests and notifications, retaining source-client forwarding. Runtime
    service internals are not yet wholly separated from transport.
  - `ui_ipc/sidebar_projection_service.py` builds ordered window/client-state
    projections from existing state and facts without Socket.IO/store access.
    Adapters resolve logical recipients and encode deliveries. Ledger updates
    remain activation -> readiness -> state, UI before Sidebar at each step;
    readiness is global and sender exclusions apply only to Sidebar deliveries.
    `sidebar_projection_transport.py` retains best-effort fact delivery using
    the configured socket server; direct registration/snapshot sends still
    propagate failures. Command/mention/agent-edit routing remains unchanged.
  - `code-server` owns extension execution and remote-agent services.
  - Node workbench adapter owns protocol translation, provider state, editor-facing WBA RPC/events, and backend stdio control hooks.

Current deterministic runtime endpoints:
- `code-server`
  - resolved only from TE2's pinned private runtime at `$TE2_DATA_HOME/code_server/4.130.0` after canonical root resolution
  - launched with `--socket` and `--socket-mode 0600`
  - stdout piped to Python for readiness detection
- workbench adapter
  - backend-owned HTTP/Socket.IO listen: `127.0.0.1:18181`
  - stdio JSON-RPC remains the backend control plane
  - `/wba` is the browser-facing editor RPC/event namespace

Discovery / control endpoints (worker, proxied via main process):
- `GET /api/app/code_te2/workbench_adapter/{discover,start,attach,status}`
- `POST /api/app/code_te2/workbench_adapter/cmd`

The `workbench_adapter/*` HTTP routes are still backend-owned control/discovery surfaces. They are not the editor hot path once the inline editor runtime is connected to `/wba`.

Spinner / Status indicator (host UI):
- The host UI uses a **3-state status indicator** (`#fe-lsp-spinner`) that is always visible:
  - **busy** (CSS `fe-lsp-status--busy`): animated spinner — adapter starting, readiness chain running, or diagnostics in progress.
  - **ok** (CSS `fe-lsp-status--ok`): green check — adapter connected and operational.
  - **error** (CSS `fe-lsp-status--error`): warning/error state.

## 0.6) Current cross-cutting contracts

- Explorer, direct editor/WBA, and UI IPC use strict `msgpack-v1` application payloads on their Socket.IO namespaces. Editor/Python additionally negotiates `msgpack-gzip-v1`: raw framed outbound browser requests and selectively gzip-compressed native replies/notifications. Legacy editor clients retain `msgpack-v1`. Browser codecs are owned by `src/rpc/codec.ts` and `gzip-codec.ts`; native encoding/decoding is owned by `framework/native_editor_worker/src/rpc_codec.rs`; WBA server/pipe encoding is owned by `workbench_protocol_proxy/node_workbench_adapter/src/protocol/server-messagepack-codec.ts` (msgpackr, optional native extraction with JS fallback), while its browser-served webview codec remains `messagepack-codec.ts` (@msgpack/msgpack). Both use interoperable standard MessagePack maps. Python frontend handlers exchange DTOs, not encoded bytes. See the native-worker README's **Frontend RPC codec boundary** for envelope limits, ordered async decoding and matched publication requirements.
- Sidebar IPC retains its current codec. Migrating `/ui_ipc` must not implicitly change the sibling `/sidebar_ipc` namespace.
- Shared document membership is the bounded `ProjectSidecar` recent/logical-document set. Each stable `clientInstanceId` owns one backend-projected foreground path through `open_state_backend.py`; `ProjectSidecar.last_file` is only a one-time migration seed. Frontend `currentPath` values are exact-client projections.
- Shared content projections carry a durable per-path `document_revision` drawn from one monotonic project stream. Matched frontends reject missing or lower revisions before changing Monaco or active-path chrome; equal revisions are valid for the correlated mirror/cache pair emitted by one backend transition.
- App-lane outbound traffic uses connected-state guards and `volatile.emit` for notifications. Editor, Explorer, host and Sidebar connect via Engine.IO polling first and upgrade to WebSocket; the terminal and WBA stay WebSocket-only. Disconnected RPC requests fail, notifications and terminal input drop, and connect handlers rebuild authoritative state.
- Code Server launch, VSIX/Open VSX commands, and builtin-extension access use the same preference-owned pinned TE2-managed installation. System, `PATH`, NVM, and executable environment overrides are not runtime authorities.
- Every WBA protocol actor, including language intelligence, commands, messages, and webviews, receives its resolved nid through named runtime-adapter fields. The imported `src/protocol/pinned-rpc-ids.ts` map is sole production authority for code-server 4.130.0; no runtime JSON override or extraction exists.
- The installed WBA MessagePack codec is one self-contained bundled ESM file at `workbench_protocol_proxy/node_workbench_adapter/dist/protocol/messagepack-codec.mjs`.

Disconnect cleanup explicitly clears Socket.IO `sendBuffer`; WBA recovery remains disabled. Code TE2 console records use `$TE2_CACHE_HOME/code_te2`, while project diagnostics are under `.code_te2/diagnostics`. Startup does not probe or import `.code_cm6` or other retired CM6 roots.

## 0.7) Relay Boundaries

Several relays participate in a native client session, but they have separate
owners and must not be treated as interchangeable.

- **Framework app and Socket.IO proxies** are Rust-server routes. They expose
  public per-app mounts and forward to an already-running loopback app worker or
  declared service endpoint. They are non-launching transport/policy boundaries;
  Socket.IO routes forward physical Engine.IO traffic without interpreting
  namespaces or RPC payloads.
- **`AndroidFrameworkRelay`** is a process-local Android client relay owned by
  `PersistentNetworkService`. It gives the GeckoView or Cefrium browser a local
  loopback framework origin, serves native Android routes and declared installed
  assets locally, and streams all remaining framework HTTP, SSE, Socket.IO, and
  WebSocket traffic to the configured upstream framework origin. Gecko and
  Cefrium activities bind this service; it is not a Rust app-worker proxy.
- **Run Target relays** are native client port-forwarders for remote Run Profile
  listeners. They reconcile the framework's route projection and do not serve
  framework pages or establish the browser framework origin.

The Cefrium module configures Cefrium-specific local routes, but it does not
create a competing framework-route authority: its process-local client runtime
owns browser-relay lifecycle and upstream retargeting. Gecko uses the same
client-runtime pattern in its own process.

---

## 1) Key files (where to look)

Shared UI source lives in `main_page/frontend/ui/component-runtime/` (synchronous document-aware JSX, refs, ownership/disposal, small projections; no VDOM or durable state authority) and `main_page/frontend/ui/modal-kit/`. `ui/modal-kit/jsx-runtime.ts` is the compatibility re-export. Async `teUI.dialog` stays inline on browser/Android; Electron uses portable child-window IPC and same-origin portal adoption. Listbox popups belong to the active dialog layer. Retain CM6 JSON fields in Run Profiles/Settings. Android per-app settings use `SharedPreferences`, not framework Settings APIs; relay retargeting stays in `PersistentNetworkService.configure`. Shared `teUI.toast` messages in `app/static/js/te_ui.js` are click/tap/keyboard copy targets. They copy original plain text without the close glyph or feedback, preserve dismissal/expiry and report copy status in place. A user-initiated copy-event fallback supports HTTP contexts without focusing a helper textarea; concurrent copies are suppressed. `tests/toast_copy.test.mjs` validates shared behavior.

### Shared UI And Input Policy

First-party CM6 File Editor preferences (line numbers, line shading, syntax,
wrap and theme) persist immediately in `te2:file-editor:preferences:v1`
localStorage, separately from document/query/draft state. Supported app-shell
navigation awaits its async before-exit handler, retaining the original action
through Save/Discard/Cancel. CM6 supplies a separate synchronous before-unload
dirty check; a native browser unload is not resumable. Failed/cancelled Save
does not release the guard; Discard restores saved text before continuing.
See `docs/apps/sidebar_app_intents/PLAN.md`, Combined File Explorer / CM6
Completion Slice, for shared canonical external-file routing and launch contracts.

Authored Code TE2 controls use app-owned popup/listboxes; native browser `<select>`
dropdowns are prohibited by the source regression gate. Use asynchronous `teUI`
dialogs rather than browser prompts. Electron dialogs retain same-origin portal
ownership, and popup listboxes belong to the dialog layer rather than clipped
modal bodies. The dependency-free component runtime owns synchronous JSX, refs
and disposal, not durable state or a VDOM; modal-kit re-exports its JSX runtime.
Keep the CodeMirror JSON editor fields in Settings and Run Profiles.

Shared teUI dialog controls and layers disable autocapitalization. Code TE2 and
both native launcher UI roots inherit `autocapitalize="off"` for authored
settings/URL/name fields. Preserve it on separately hosted dialog controls and
new input surfaces, including both source and sticky Explorer search inputs.

Fresh preference seeds use draft mode, diff overlays off and vendored
`github-dark-default`; explicit persisted choices override seeds. Product
preferences are not agent policy. Draft discard remains confirmation-gated.
Menus/tabs/Monaco use the stacking policy in **Z-index policy**. Focused secondary
key rails, hold-repeat modifier snapshots, Android composition/selection and
historical read-only touch controls retain their separate owners; see **Android /
GeckoView IME and Browser Text Input** and **Touch selection**.

### Monaco editor runtime (worker)
- `app/apps/code_te2/monaco_editor/inline_host.ts`
  - Mounts the inline editor into `#editor-frame`
  - Injects `.te2-editor-breadcrumbs` / `.te2-editor-monaco` with
    `data-te2-editor-part`, not fixed inner IDs. `editor_mount.ts` resolves typed
    root/editor/breadcrumb/optional-debug references per marked host. A nested
    host cannot supply missing parent parts. Layout, breadcrumbs and debug helpers
    receive their own references, never document-wide ID lookups. Breadcrumb
    creation uses the mount's ownerDocument; these styles use the host marker.
  - Loads required CSS/vendor assets, imports `m_editor_app.ts`, and explicitly
    calls `startWorkingEditorRuntime` with the snapshot and mention callback.
    Importing that module alone no longer boots an editor.
  - `editor_boot_owner.ts` retains one boot promise per page's working mount;
    repeated requests do not replace live DOM or overwrite boot inputs. A failed
    partial boot remains failed until reload. A second mount in the same realm
    is deliberately rejected while retained-result/command ownership, outer host identity and
    window-level action ownership remain page-scoped. Inner mount references
    alone do not enable same-DOM multi-editor support.
- `app/apps/code_te2/monaco_editor/m_editor_app.ts`
  - Monaco editor bootstrap source of truth
  - Model management (plain editor vs diff editor)
  - Draft overlay decorations (blue inserts / yellow deletes)
  - Editor RPC client wiring for `/rpc/editor`
  - Direct WBA Socket.IO client wiring for `/wba`
  - Page teardown releases host-action RPC subscriptions/input bindings,
    keyboard listeners, and the UI layout observer/resize handler. Those owners
    have idempotent disposal and reject rebinding/late callbacks after disposal.
    The WBA language-provider owner also releases hover, symbols, folding,
    navigation, completion, color, hint and semantic registrations/listeners.
    Late catalog/legend replies cannot reinstall disposed providers; in-flight
    retained completion/hint results still run their existing release RPCs.
    Teardown releases that runtime's leases on shared model-addressed providers,
    not another live runtime's SDK registration. Retained-result/command ownership,
    iframe removal, and shared active-area
    menu/extra-key routing remain subsequent lifecycle work.
- `monaco_editor/shared_model_providers.ts`
  - Hover, document symbols/folding/highlights, definitions, references and
    implementations share one reference-counted SDK registration per exact
    selector and Monaco language namespace. Original selectors, callback arguments
    and cancellation tokens are preserved. Requests select a live matching URI/
    version context, preferring its focused working/modified editor; unmatched or
    disposed models have no route. Releasing one owner leaves other owners live.
  - Async replies retain producer affinity across focus changes, but are dropped
    on lease disposal, context/path/language/version changes or model disposal.
    Current failures propagate; obsolete failures are discarded. No RPC lane or
    backend protocol changes. Retained-result and hover-command ownership is
    described below; it uses the same live model/context routing primitive.
    Same-realm multi-editor boot is not enabled yet; two-owner behavior is covered
    by focused routing and real WBA-bridge-factory tests, not live iframe removal.
- `monaco_editor/shared_model_providers.ts` / `editor_hover_command_runtime.ts`
  - Completion registrations additionally share by explicit extension-provider
    signature, preserving selectors, triggers and resolve capability. Suggestions
    retain the exact producer for resolution across focus changes; list disposal
    releases through its original callback, including obsolete pending replies.
    `editor_hover_command_runtime.ts` registers a unique private gateway per
    runtime and fences commands after disposal. These changes do not enable
    same-realm mounting or change the WBA protocol.
  - Inlay-hint and inline-completion registrations share by their explicit
    language/provider signature. Hint resolution stays with the hint's producer;
    inline show/free callbacks receive the producing runtime's original list.
    Disposal fences further resolve/show calls but keeps release available.
    Stale pending results release exactly once. Provider display/group/debounce
    metadata is preserved. Unkeyed completion/inlay/inline/color providers retain
    their original registration path.
  - Aggregated color providers share by explicit producer signature and selector;
    colors and presentations route through matching live model contexts.
    Full/range semantic registrations remain separate and share only identical
    immutable legends. Owner change events are multiplexed; teardown detaches
    only that owner's subscription and invalidates surviving consumers.
    A changed legend replaces the registration. Full-token result IDs are local
    ownership aliases: same-producer/URI delta requests recover the original ID,
    while another producer receives no prior cache ID. Release and obsolete-reply
    cleanup call the original producer exactly once (the existing WBA full-token
    release callback remains a no-op; no new backend release protocol is added).
    Remaining work is window/global lifecycle and active-area input/menu ownership,
    followed by working-editor iframe removal and secondary tabs.
- `monaco_editor/editor_input_owner.ts` / `editor_keyboard_runtime.ts`
  - Window-level relative-number query/toggle, editor-focus requests and tab-cycle
    chords select one live working mount. DOM/text focus wins; the last interacted
    mount remains selected while toolbar/palette controls own DOM focus. Hidden,
    disconnected and disposed mounts are excluded. Nested mounts cannot activate
    an enclosing owner; separate windows have separate registries. No backend
    opened-document state is changed by this presentation-only selection.
  - Keyboard listeners and retained Monaco action handles are disposed per owner.
    Current editor lookup includes the modified diff editor. This does not yet
    route File menus, remove the boot guard/working iframe,
    or implement complete runtime teardown.
- `monaco_editor/editor_runtime_lifetime.ts`
  - One lifetime owns ordered working-page cleanup and instance timers. Each
    disposer is failure-isolated; cleanup can finish synchronous RPC send paths
    before transports close, then all remaining timers are cancelled. Cancelled
    or disposed timer callbacks cannot execute. Pagehide rejects unfinished boot,
    tears down providers/input/layout/mirroring/scroll, detaches and disposes
    editor widgets, releases baseline/canonical-model leases and closes local
    transports. Shared Monaco services and backend documents are not destroyed.
  - Boot checks disposal after Monaco/socket/theme/syntax/editor awaits and before
    late catalog callbacks. Lifecycle helpers cannot create a widget or update
    its preferences after a delayed fetch outlives teardown. Connection-handler
    disposal removes raw hooks/subscriptions and invalidates pending replay
    sequences; WBA raw hooks use the existing owned-listener helper. The current
    boot guard remains: no public multi-mount/remount capability is introduced.
- `monaco_editor/editor_mobile_special_keys_utils.ts`
  - Working boot supplies explicit role/mount input binding through the existing
    host-action runtime. The secondary shell declares its role rather than
    requiring a query-string identity; URL inference remains for legacy callers.
    Each editor owns its sticky modifier state and cleanup. One binding per role
    per window is allowed, and the mount must contain the editor DOM.
  - The primary retains the shared panel and global Ctrl helper. A same-page
    secondary applies projected modifiers without republishing into that helper;
    disposing it preserves primary state/panel styling and relinquishes focus.
    Forwarded requests use the current role, repeated keys stay bound to the
    captured target and terminal routing is preserved. Cross-frame secondary
    modifier synchronization remains supported. Shared-document tests exercise
    these mechanics, but the working-editor iframe/boot guard is still present.
- `monaco_editor/working_document_resources.ts` / `editor_model_utils.ts`
  - Per-Monaco-namespace canonical-URI model leases retain a working model until
    its last presentation owner releases it. Repeated acquisition by one owner
    is idempotent; another owner reuses its text rather than replacing pending
    edits with a boot snapshot. Creation failures are not hidden by anonymous
    models. Backend opened-document membership remains authoritative; releasing
    a local model does not close a document or discard a persisted draft.
  - Working open/replay replacement and clear/page teardown use release hooks;
    historical and Git baseline models keep their existing separate ownership.
- `monaco_editor/shared_model_mirror.ts` / `editor_mirror_runtime.ts`
  - One model-content listener and debounce timer serve all presentations of
    that model in one realm. A connected current participant publishes once
    through the existing mirror/WBA methods; another view can take over without
    duplicating the content stream. Remote changes from either participant
    suppress echoes and cancel obsolete pending work. Final detach cancels the
    timer/listener. File switches and plain/diff transitions flush before changing
    ownership; pending text cannot be relabeled with another file's path.
  - No shared transport, backend state protocol or same-DOM editor activation is
    introduced here. Remaining provider/command ownership, outer identity and active-area routing must
    be resolved before removing working-editor iframe isolation.
- `host/editor_menu_target.py`
  - A per-main-page ephemeral focus selection uses trusted renderer associations
    and live editor-client identities. Focus notifications update it; blur does
    not erase it when a toolbar/dialog takes focus. Secondary-origin menus stay
    local. Unavailable/unrelated renderers cannot redirect another main page;
    unregistering an old socket cannot evict a still-connected identity.
  - `ui.host.editorState.get` accepts optional `captureEditorTarget: true` to
    return `editorTarget` (renderer/main-page/area, current path, project and
    open-state revision/generation). Ordinary state reads are unchanged. This
    snapshot is a future menu intent target, not authority to execute arbitrary
    actions. Frontend capture/use and backend execution-time validation remain
    pending; existing File-menu actions are not redirected by this foundation.
- `app/apps/code_te2/monaco_editor/editor_rpc_transport.ts`
  - Editor-facing JSON-RPC transport over `/rpc/editor`
  - This and `editor_wba_rpc_transport.ts` expose terminal idempotent `dispose()`.
    It rejects pending requests and startup connection waiters, clears timers and
    notification callbacks, detaches only owned socket/manager listeners, and
    prevents sends, reattachment and queued/late delivery. Ordered editor decode
    is aborted/reset. WBA calls recheck disposal after awaiting connection.
    `editor_socket_listener_owner.ts` keeps exact listener identities and fences
    callbacks already captured by an event emitter; no shared socket is disconnected.
    Working page teardown runs this after provider/mirror/model cleanup. Other
    runtime lifecycle owners still need explicit unmount wiring.
- `app/apps/code_te2/monaco_editor/editor_wba_rpc_transport.ts`
  - Editor-facing JSON-RPC transport over `/wba`
- `app/apps/code_te2/monaco_editor/editor_workbench_runtime.ts`
  - Maps editor workbench calls to direct WBA RPC methods

### Editor RPC (worker)
- `app/apps/code_te2/socketio_gateway.py`
  - Registers shared app Socket.IO namespaces on the worker server.
- `app/apps/code_te2/monaco_editor/editor_rpc_socketio.py`
  - Owns `EditorRpcSocketIONamespace("/rpc/editor")`.
  - Decodes strict msgpack-v1 JSON-RPC requests and emits typed editor notifications.
- `app/apps/code_te2/monaco_editor/editor_rpc_contract.py`
- `app/apps/code_te2/monaco_editor/editor_rpc_contract.ts`
  - Python and TypeScript method/notification constants.
- `app/apps/code_te2/monaco_editor/editor_ws.py`
  - Backend hook/service layer for open, mirror, git baselines, draft diff, save, cache state, and target-surface notifications.

### Explorer RPC (worker)
- `app/apps/code_te2/socketio_gateway.py`
  - Registers `/rpc/explorer` on the shared app Socket.IO server.
- `app/apps/code_te2/explorer/transport/rpc_socketio.py`
  - `ExplorerRpcSocketIONamespace("/rpc/explorer")`
  - Parses strict msgpack-v1 JSON-RPC explorer requests and adapts them onto the backend dispatcher.
- `app/apps/code_te2/explorer/transport/rpc_contract.py`
  - Explorer RPC method aliases and notification constants.
- `app/apps/code_te2/explorer_runtime.py`
  - Runtime/composition shell for `ExplorerDispatcher`.
  - Owns explorer session lifecycle, transport-edge delegation, and handler assembly.
- `app/apps/code_te2/explorer/handlers/*` and `app/apps/code_te2/explorer/services/*`
  - Own the extracted file-tree, Rust-pipe FS/Git/search integration, project, watcher, review, prefs, and editor-integration behavior.

### Socket.IO route proxy (main process, proxy-only)
- `framework/rust/crates/te2-server/src/sio_proxy.rs` and `app_proxy.rs`
  - Rust-owned public app and raw Engine.IO route proxies.
  - They forward traffic only; they do not parse namespaces or JSON-RPC payloads.
- `app/apps/code_te2/sio_service.json`
  - Declares `/api/app/code_te2/socket.io` -> app worker `/socket.io/`.
  - Declares `/api/app/code_te2/services/wba/socket.io` -> Node WBA `/wba_ws/socket.io`.
  - Keeps legacy aliases explicit: `/editor_ws/socket.io`, `/explorer_ws/socket.io`, `/ui_ipc_ws/socket.io`, `/terminal_ws/socket.io`, and `/wba_ws/socket.io`.
- The app worker owns `/rpc/editor`, `/rpc/explorer`, `/ui_ipc`, `/sidebar_ipc`, and `/terminal`.
- The Node WBA service owns `/wba`.
- All Socket.IO route proxies: bidirectional WS frame forwarding, no SSOT access, no namespace dispatch, no payload parsing.

### Host shell (browser, worker-served)
- `app/apps/code_te2/template.html`
  - Layout + inline editor placement.
- `app/apps/code_te2/main.ts`
  - Host frontend bundle entrypoint.
  - Boots `main_page/frontend/` modules and imports the Explorer frontend source.
- `app/apps/code_te2/main_page/frontend/`
  - Toolbar/menu logic, explorer integration, session state UI, UI IPC, readiness, settings, sidebar/terminal drawer shells, and host panels.
- `app/apps/code_te2/src/explorer/`
  - Explorer frontend source tree bundled into `static/dist/host.js`.
  - Tree rendering, search overlays, review panel, project navigation, git/status presentation, and Explorer RPC client.

#### Host decomposition status (current)
The old `src/host/` path has migrated to `main_page/frontend/`, and `main_page/frontend/**/*.ts` is included in the strict TypeScript lane. Representative modules:

| Module | Responsibility |
|---|---|
| `main_page/frontend/connections/ui-ipc-rpc.ts` | Strict msgpack-v1 UI IPC JSON-RPC connection |
| `main_page/frontend/connections/ui-ipc.ts` | UI IPC fact handling and host integration |
| `main_page/frontend/ui/watcher-settings.ts` | Watcher mode/raise-limit UI and handlers |
| `main_page/frontend/ui/preferences.ts` | Preferences fetch/update/menu apply orchestration |
| `main_page/frontend/ui/layout-manager.ts` | Desktop/mobile layout mode management |
| `main_page/frontend/ui/cache-indicator.ts` | Draft/crash cache badge behavior |
| `main_page/frontend/ui/settings-manager.ts` | Extension card rendering and Settings modal logic |

Remaining high-value decomposition targets:
- Remaining file-ops/open-save flow partitioning.
- Final wiring reduction so `main.ts` remains mostly boot + module assembly.
- Continued conversion of any remaining loose JS adjacent to the host lane.

### SSOT and persistence
- `app/apps/code_te2/stores.py`
  - Singleton store instances: `_history_store`, `_preferences_store`
- `app/apps/code_te2/project_sidecar.py`
  - Disk-backed "session_cache" (draft cache entries) at `$TE2_DATA_HOME/code_te2/projects/{hash}.json`
  - `_instances`: per-process ClassVar cache (not shared across processes)
  - `reload()`: re-reads from disk to pick up cross-process writes
- `app/apps/code_te2/draft_index_sidecar.py`
  - Lightweight per-project draft index at `{hash}.draft_index.json`
  - `snapshot()` returns `(draft_files, draft_dirs)` sets for O(1) hasDraft checks
  - `_rebuild_from_project_sidecar()`: reads ProjectSidecar file directly from disk
- `app/apps/code_te2/history_store.py`
  - `upsert_cached_document()`: writes to ProjectSidecar + updates DraftIndexSidecar
  - `list_project_drafts()`: calls `sidecar.reload()` before reading (cross-process safe)
  - `get_cached_document()`: calls `sidecar.reload()` before reading
- `app/apps/code_te2/explorer/review.py`
  - `list_reviews(project, lightweight)`: queries drafts, optionally computes diff hunks
  - `discard_reviews(project, files)`: clears drafts, reverts active editor if file is open
- `app/apps/code_te2/preferences_store.py`
  - Disk-backed preferences at `$TE2_CONFIG_HOME/code_te2/preferences.json`

The companion global history ledger is stored at
`$TE2_DATA_HOME/code_te2/history.json`. Code TE2 startup does not probe or
import the former `cm6_editor`, `cm6_sessions`, or `termux-extensions-2`
roots. Recovery from those roots is reserved for the explicit opt-in migration
command.

---

## 1.5) Frontend build process (host + inline editor bundles)

TE2 host/inline-editor frontend bundling for `code_te2` uses `esbuild` (with TypeScript type-check support via `tsc --noEmit`):

- Config: `app/apps/code_te2/build.mjs`
- Scripts: `app/apps/code_te2/package.json`
  - `npm run build` -> production bundle (minified, sourcemaps)
  - `npm run build:watch` -> watch mode (non-minified)
  - `npm run typecheck` -> both frontend and WBA compiler checks plus compiler-backed
    explicit/inferred Any rejection in owned source (nested members, generics,
    returns and callback/parameter types included). Copied upstream/library
    internals are outside the ownership gate; their values consumed by owned
    declarations remain checked. `typecheck:frontend` and `typecheck:wba` run
    the individual ordinary compiler checks for diagnosis.

Owned WBA source imports its actual `.ts` implementation contracts. The
`scripts/wba-runtime-imports.mjs` build plugin rewrites only real static/dynamic
relative module specifiers to `.mjs` for unbundled runtime output; HTML/JS strings
inside webview documents are not rewritten. Legacy adjacent `.d.mts` re-export
shims are no longer the source-import typing authority. Host console bridge source
is `main_page/frontend/console_bridge.ts`; the generic shared app bridge stays JS.

Current build output:
- Host bundle: `static/dist/host.js` (entry: `main.ts`, format: ESM)

Notes:
- There is no separate `static/dist/editor.js` output in the current app build. The inline Monaco runtime is statically included through the `main.ts` -> `inline_host.ts` -> `m_editor_app.ts` import chain.
- Vendor assets remain external (`/static/vendor/*`) and are still loaded separately.
- This host/inline-editor bundle process is separate from the Monaco pinned-VSCode asset publication described later in this document.

### Current host TS migration state (important)
- The live host runtime served to the browser is `static/dist/host.js`, bundled from `main.ts` by `build.mjs`.
- `main_page/frontend/**/*.ts` and `src/explorer/**/*.ts` are included in `tsconfig.json`.
- The old `src/host/` decomposition path no longer exists; host frontend modules live under `main_page/frontend/`.
- The remaining host-focused target is to keep shrinking raw template-owned behavior and keep durable UI contracts in typed frontend modules where possible.

---

## 2) URL & mount conventions (the "prefix math")

### User-facing routes
- App HTML: `/app/code_te2`
- App API prefix: `/api/app/code_te2/...`

### Monaco editor runtime routes (served by the worker, under the app API prefix)
- Monaco ESM: `/api/app/code_te2/ui/monaco_vscode/esm/vs/...`
- Monaco "lang bundles": `/api/app/code_te2/ui/monaco_vscode/lang/...`
- Inline asset CSS/JS loaded by `inline_host.ts`:
  - `/api/app/code_te2/static/vendor/monaco-touch-selection/monaco-touch-selection.css`
  - `/api/app/code_te2/static/vendor/monaco-touch-selection/monaco-touch-selection.patched.umd.js`
- TextMate runtime is bundled into `static/dist/host.js`.
- Oniguruma WASM is served from `/api/app/code_te2/ui/monaco_editor/textmate/onig.wasm`.
- Editor-facing WBA RPC/event socket: `/api/app/code_te2/services/wba/socket.io` namespace `/wba`.

### App Socket.IO transport
- Canonical public path: `/api/app/code_te2/socket.io`
- Worker mount: `/socket.io/`
- Namespaces: `/rpc/editor`, `/rpc/explorer`, `/ui_ipc`, `/sidebar_ipc`, `/terminal`
- Legacy aliases declared by `sio_service.json`: `/editor_ws/socket.io`, `/explorer_ws/socket.io`, `/ui_ipc_ws/socket.io`, `/terminal_ws/socket.io`

### Editor RPC transport
- Canonical path: `/api/app/code_te2/socket.io`
- Legacy path alias: `/editor_ws/socket.io`
- Namespace: `/rpc/editor`
- Payload codec: strict `msgpack-v1` JSON-RPC

Important:
- The **framework** registers public app Socket.IO paths and proxies them to the worker.
- The **worker** mounts one shared Socket.IO ASGI app at `/socket.io/` plus legacy alias mounts in `SUBAPPS`.
- Editor, Explorer, host and Sidebar use Engine.IO polling first, with WebSocket upgrade. This is a latency experiment, not an established startup improvement: compare first usable RPC and cold/warm boot against the previous WebSocket-only client. The Rust route forwards polling GET/POST and WebSocket upgrades to the same upstream worker; it is not a namespace dispatcher and does not inspect payloads. WBA and terminal client transports remain WebSocket-only.

---

## 3) Manifest services and physical routes

`sio_service.json` is the active Code TE2 physical Socket.IO-route declaration.
Rust reads the manifest and proxies those routes; it does not import or execute
Python `services` modules. The current Sidebar lane is worker-owned
`/sidebar_ipc`, not a main-process service-loader feature. Treat
`services/sidebar_backchannel_uds.py` and its README as historical/orphaned
until source either wires or retires them. The removed `vscode_rpc` side channel
is not part of the current architecture.

### App-owned integration declarations and catalog refresh

The framework has no built-in app-ID permission/recipient table. Each owning
manifest declares its integration surface:

- `ipc.services`: versioned app RPC exports, exact callers/methods and optional
  per-method request/reply/timeout limits. The framework brokers `app.rpc.call`
  to `app.rpc.deliver` with framework-derived source app/shell identity; the
  receiver owns payload, project and presentation validation.
- `framework_integration.intents`: intent-name to explicit allowed caller IDs
  for the retained `app.intent.dispatch` / `app.intent.deliver` envelope.
- `framework_integration.capabilities`: capability to worker operation, including
  `sidebarShortcut.add` and `workbench.debug`. Shortcut discovery requires exactly
  one enabled provider; absence/ambiguity rejects rather than choosing a running
  app or global foreground. Debug callers supply an exact target and credential.
- `framework_integration.proxyCors`: bounded path-prefix/exact-origin/method/
  header rules. Missing/invalid policy grants no CORS exception.
- `framework_integration.stateMigrationFrom`: explicit owned legacy alias for
  existing state-key migration. Current alias resolution must still identify the
  same app; registering an alias alone never authorizes migration.

These policies live with the apps, not in a framework file listing built-ins.
`sio_service` already accepts an app-relative JSON path; integration policy is
currently inline, not a newly implemented generic manifest-include mechanism.

`POST /api/apps/reload` and native MCP share one reload owner. It constructs and
validates an immutable `AppCatalog` containing registry/entrypoints, IPC policy,
referenced Socket.IO JSON/shellspec YAML and native future-launch selections.
Publication swaps one generation only after declaration/source rechecks. Invalid
or conflicting candidates preserve the prior catalog. Dynamic socket dispatch
can add/change/remove declared mounts without remounting Axum; protected framework
paths, foreign-owner mounts, encoded escapes and collisions reject.

Refresh does not restart workers, terminate removed apps, replace their running
owner records or close upgraded connections. Established connections retain
their captured owner; new requests use the new catalog and launches pin one
generation through spawn. The response reports `generation`, `added`, `changed`,
`removed`, `restart_required` and `native_status` alongside compatible count data.
Catalog refresh is not live code replacement, native build or asset publication.
The source guard in `tests/test_framework_app_agnostic.py` derives built-in IDs/
aliases/directories from manifests and checks every Rust crate source, including
test fixtures, while distinguishing generic service words from app addressing.
Detailed schemas, bounds and evidence: `docs/apps/sidebar_app_intents/APP_RPC.md`
and `docs/apps/release_0_2_356/FRAMEWORK_AGNOSTIC_AUDIT.md`.

---

## 4) SSOT (HistoryStore / PreferencesStore) model

### Active project
SSOT tracks a single “active project root”. The worker derives most behavior from:
- `_history_store.get_active_project()`

### Active file (one foreground per stable client)

The active path is backend-projected per stable `clientInstanceId` through
`open_state_backend.py` and bounded `ProjectSidecar.client_foregrounds` state.
Shared recents remain the admitted/open document membership. Browser, Electron,
GeckoView, and Cefrium use the same frontend identity contract; `windowId` is
presentation/console metadata rather than another foreground authority.
`ProjectSidecar.last_file` is consumed only as a one-time migration seed.
Frontend `currentPath` values project their exact client's foreground and never
act as cross-client authority.

Every foreground retains an authenticated `primary` or `secondary` role. New
secondary identities start empty rather than inheriting shared MRU. Removing a
shared document commits membership and each affected foreground together, emits
one `DocumentClosed` fact, falls affected primary clients back to shared MRU,
clears affected secondary clients, and projects exact-client editor SSOT so
Monaco replaces or disposes the visible model.

Complete boot snapshots share only their disk-heavy cross-client core. Before
returning, Python materializes and overlays the requesting client's exact
foreground editor SSOT, including the file payload. Shared open-state
notifications remain document-membership facts and never clear or dispose a
client's Monaco model; exact-client SSOT and file-open notifications exclusively
own visible model lifetime.

A project-root switch remains shared and atomic across every connected client
even though visible foreground ownership is client-scoped. After the new
sidecar is installed, the backend publishes shared membership once and sends
one exact `editor.state.ssot` snapshot to each connected stable client. A
client whose new-project foreground is explicitly empty receives
`{ path: null }`, which clears its stale Monaco model. The successful
`ProjectSwitchFinished` event is the sole global `explorer.project.opened`
projection; failures before that event publish no completion.

All project-open entry points (Projects modal, directory picker, Sidebar, and
create/clone paths) use `switch_project_connection` for dispatcher rebinding and
Explorer hydration as well as the underlying project switch. The shared service
updates every connected dispatcher's root through `set_project_root`, cancelling
old bootstrap work and invalidating History/search sessions. After enqueueing
`ProjectSwitchFinished`, it invokes the existing Explorer refresh once, not once
per client. That refresh publishes shared expanded-directory state and root plus
shallow-to-deep listings, schedules Git status, and republishes review state.
Callers do not run their own post-switch refresh or reassign roots afterward.
With no Explorer connected, normal connection bootstrap supplies the tree later.
Generation checks reject superseded switches, late directory loads and queued
old completion events. The transport lanes remain separate; no frontend borrows
another surface's socket.

### Drafts (project sidecar / session_cache)
Drafts are stored in project sidecar "session_cache" entries:
- key = absolute file path
- content = entire draft text (current buffer)
- metadata includes:
  - `base_sha256` (disk baseline hash when draft started)
  - `content_sha256` (draft content hash)
  - `unsaved` (True/False, computed as `content_sha256 != base_sha256`)
  - `document_revision` (durable monotonic ordering fence for that path)
  - runtime identifiers (run_id, etc.)

The editor Socket.IO server (`editor_ws.py`) is the worker-side entry point for persisting drafts from the inline editor runtime.

Draft mutations trigger the following pipeline:
1. `on_editor_mirror` persists to `ProjectSidecar.session_cache` via `upsert_cached_document`
2. `DraftIndexSidecar` is updated with the file's unsaved status (fast O(1) hasDraft)
3. `editor:mirror` and `editor:cache_state` carry the same newly assigned
   document revision; clients showing another path ignore them, and clients on
   the same path reject an older revision before changing content or chrome
4. `notify_draft_state_changed()` broadcasts `explorer:updateDecorations` + `review:setEntries` to explorer clients

The active-file draft badge is a destructive affordance. Its click path must
show the shared `teUI` danger confirmation before issuing
`ui.host.draft.discard`, and the confirmation/request sequence is single-flight
so rapid taps cannot submit duplicate draft clears. Cancelling is silent and
does not contact the backend.

### DraftIndexSidecar (fast hasDraft lookups)
- Lightweight per-project index separate from ProjectSidecar
- Stores only relative paths of unsaved files (no content)
- `snapshot()` returns `(files, dirs)` sets for hasDraft icons on files and folders
- Reads directly from the ProjectSidecar **disk file** (not `_instances` cache), so it works cross-process

### Cross-process sync (important architectural note)
- `ProjectSidecar._instances` is a per-process in-memory cache
- Worker process writes drafts; explorer (also in worker after refactor) reads them
- `sidecar.reload()` re-reads from disk before any read operation that might see stale data
- `DraftIndexSidecar._rebuild_from_project_sidecar()` reads disk directly, bypassing `_instances`


### Preferences (PreferencesStore)
Editor preferences are stored per active project and used to initialize the inline editor options.

Preferences changes use Monaco backend hooks and typed editor/UI IPC
notifications. `/editor/*` routes are owned by `monaco_editor/editor_backend.py`.

### Framework pipe transport seam

Structural DTOs/response builders live in `app/libs/pipe_dto.py`, retaining
msgspec Structs. `pipe_protocol.py` preserves public names as class aliases and
lazy codec entrypoints; `pipe_codec.py` owns strict conversion and encoding.
Structural/runtime imports do not initialize `messagepack_stream` or `msgpack`;
the Python wire path still uses both. This is not removal of msgspec or a wire
format change.

Framework pipe transport has a separate outbound seam in
`app/libs/pipe_transport.py`: `EnvelopeTransport` accepts envelopes, and the stdio
adapter owns MessagePack encoding/write/flush. `pipe_runtime` retains shared writer
serialization, pending replies, notification listeners and dispatch identity.
Existing worker stdio setup/close APIs remain; alternate configuration is a
setup-time seam, not live migration. Closing releases pending calls but cannot
undo an already captured/in-flight write. The borrowed process stdout is not
closed. `pipe_inbound.InboundEnvelopeRouter` routes validated envelopes using
injected runtime/debug callbacks; ordinary dispatch remains synchronous. Inbound
decoding and EOF/corruption cleanup stay in `app_worker`, and `RuntimeDebugPipe`
retains its own bounded opt-in admission and event-loop handoff. See
`docs/apps/client_runtime_polish/PIPE_BOUNDARY_INVENTORY.md` for ownership and
future native-worker gates.

### Portable persistence I/O boundary

`persistence_io.py` separates byte reads/atomic replacement from UTF-8/JSON
conversion for preferences, the persisted extension registry, and intelligence
state. It returns ordinary values to the existing store validators/DTO builders;
it does not own schema, defaults, migrations, locking, recovery, or a cache.
The codec remains stdlib JSON, preserving each store's Unicode escaping,
indentation, trailing newline, and error behavior. Hash-sensitive registry
serialization remains untouched.

Preferences retain their instance lock, fixed `.tmp` sibling and fail-hard read
policy. The registry retains unique private temporary files and empty-registry
fallback, while migration-write failures still propagate. Intelligence state
retains its stable-sibling `flock`, unique temporary file, canonical-file
authority and missing-only legacy migration. The shared writer uses same-directory
replacement with cleanup; it does not add fsync, cross-process transactions,
new parent directories or a new durability guarantee.

The native worker installs its PyO3 byte-read/atomic-write implementation before
domain initialization. Rust filesystem calls release interpreter attachment but
retain synchronous completion; existing off-loop callers stay off-loop. Python
JSON conversion remains unchanged. Interpreted tools/tests use the reference
implementation, never a retry fallback after native failure. Native errors retain
OS exception categories and errno. This is not a native JSON codec or
full disk-I/O migration. Extension manifests, grammar bodies, file existence
checks, lock acquisition and other stores remain outside this slice. No startup
speedup is established by this extraction.

---

## 5) HTTP endpoints the Monaco editor runtime uses (worker API)

The inline editor runtime gets `apiBase` from the inline-host bootstrap override:
- `inline_host.ts` sets `window.__te2InlineMonacoApiBase = '/api/app/code_te2'`
- `editor_api_base_utils.ts` uses that override first and only falls back to URL-prefix math if needed

It then fetches:

### SSOT snapshot
- `GET /api/app/code_te2/state`
  - returns project, recents, preferences, git diff base info, runtime metadata

### Read from disk
- `GET /api/app/code_te2/read?path=<abs_or_rel>`
  - returns `{path, content, sha256}`
  - the endpoint enforces that `path` must remain under `$HOME`

### Draft Cache Projection
- The authoritative socket open/bootstrap payload includes materialized draft
  content and cache state through the typed editor RPC lane (see below).
- The obsolete HTTP check-cache route and unused HTTP open helpers are removed.
  There is no HTTP fallback for document persistence or draft state.

---

## 6) Editor RPC transport (events + payloads)

### Transport
- canonical path: `/api/app/code_te2/socket.io`
- legacy path alias: `/editor_ws/socket.io`
- namespace: `/rpc/editor`
- wire event: `rpc`
- payload codec: strict `msgpack-v1` JSON-RPC
- connection identity: validated `client_instance_id`, optional `window_id`, and
  authenticated `client_role` (`primary` or `secondary`)

Important:
- This section describes the **worker-owned editor state/control lane**.
- It is no longer the primary transport for WBA-owned language intelligence.
- The inline editor runtime uses `/wba` for workbench/language RPC and `/rpc/editor` for state/control requests and notifications.

### Request methods
Representative methods from the Python/TypeScript editor RPC contracts:

| Method | Purpose |
|---|---|
| `editor.open` | Open a file through the backend-owned open service. |
| `editor.jumpToLine` | Open/jump without requiring direct frontend-to-frontend focus coupling. |
| `editor.gitBaselines.get` | Fetch HEAD/disk baselines for Git diff rendering. |
| `editor.draftDiff.get` | Fetch draft diff hunks for editor decorations. |
| `editor.mirror.publish` | Publish current editor buffer state to the backend. |
| `editor.save` | Save the active draft through backend write guards. |
| `editor.mention.request` | Request mention data. |
| `editor.agentEdits.documentState.get` | Fetch editor document state for agent-edit surfaces. |
| `editor.agentEdits.decide` | Accept/reject agent edit decisions. |
| `editor.host.save` | Host-originated save bridge. |
| `editor.focus` / `editor.blur` | Focus state publication. |
| `editor.ready.publish` | Editor readiness publication. |
| `editor.cacheState.publish` | Cache/draft state publication. |
| `editor.draftState.publish` | Draft state publication. |
| `editor.notify.publish` | Typed editor notification publication. |
| `editor.openComplete.publish` | Open-complete publication. |
| `editor.diagnosticsCounts.publish` | Diagnostics count publication. |
| `editor.scrollState.publish` | Scroll state publication. |
| `editor.modelReady` | Active Monaco model-ready hook. |
| `editor.save.snapshot.response` | Save snapshot response. |
| `editor.issues.dump.response` | Issues dump response. |
| `editor.breadcrumb.navigate` | Breadcrumb navigation request. |
| `editor.codeInspector.publish` | Publish a retained Code Inspector projection. |

### Notifications
Representative notifications:

| Notification | Purpose |
|---|---|
| `editor.state.ssot` | Editor/project/session snapshot. |
| `editor.file.opened` | Authoritative file-open payload. |
| `editor.file.jumpToLine` | Open or line-jump notification. |
| `editor.mirror.updated` | Mirrored document content/state update. |
| `editor.gitBaselines.updated` | Git baseline payload. |
| `editor.draftDiff.updated` | Draft diff payload. |
| `editor.prefs.changed` | Preference update. |
| `editor.cache.state` | Draft/cache badge state. |
| `editor.draft.state` | Draft state update. |
| `editor.ready` | Editor readiness update. |
| `editor.notify` | General editor notification. |
| `editor.open.complete` | Open-complete update. |
| `editor.diagnostics.updated` / `editor.diagnostics.counts` | Diagnostics updates/counts. |
| `editor.adapter.state` | Adapter readiness/state update. |
| `editor.semanticTokens.providerRegistered` | Provider-registration update. |
| `editor.issues.dump.request` / `editor.issues.dump.response` | Issues dump request/response. |
| `editor.save.snapshot.request` | Save snapshot request. |
| `editor.issues.command` | Marker navigation command. |
| `editor.find.command` | Find/replace command. |
| `editor.edit.command` | Editor edit command. |
| `editor.search.highlight` | Search-term highlight update. |
| `editor.openState.changed` | Open-state update. |
| `editor.project.switching` / `editor.project.switched` | Project switch lifecycle. |
| `editor.agentEdits.changed` | Agent edit state update. |
| `editor.codeInspector.command` | Code Inspector command projection. |

### Open/draft/save flow
- Open requests atomically admit the path into shared document membership, update only the source `clientInstanceId` foreground, and send the materialized file-open notification to that exact client room.
- Mirror updates persist draft state into `ProjectSidecar.session_cache` and refresh draft/decorations state.
- Save requests write through backend guards, clear draft cache entries, invalidate dependent state, and notify Explorer/editor consumers.
- Open, mirror, cache, save/clean, discard, and external-change projections are fenced by `document_revision`. The backend owns revision assignment; frontend state is bounded and memory-only. This prevents delayed arrival from overwriting newer state but does not provide CRDT/OT same-file collaboration.

### Diagnostics and language features

Diagnostic Quick Fixes use the direct WBA lane through
`vscode.codeActions.provide/resolve/release`, distinct from trusted Markdown command
links. WBA retains exact-client/path/version provider-cache receipts; only quickfix
kinds are projected. Monaco's registered provider uses its existing marker-hover
and action UI without awaiting actions in ordinary hover text. The single-use
`te2.quickFix.apply.<runtime-id>` gateway validates model instance/version/generation and the
whole resolved action before current-file executeEdits (normal undo/draft path)
or admitted command-only execution. Multi-file/resource/notebook, snippet/EOL,
overlapping and mixed edit+command actions are rejected, not partially applied.
Web Worker mode stays exclusive. Provider/result/disconnect/model lifecycle
releases retained caches; stale replies never apply. Technical and acceptance
scope: `docs/apps/monaco_core/PLAN.md` and `TRACKER.md`.
Primary editor diagnostics, hovers, completions, symbols, semantic tokens, folding, inlay hints, and similar language-intelligence calls use the direct `/wba` path. The `/rpc/editor` lane carries state/control and typed editor notifications.

---

## 6.5) Explorer Socket.IO transport (events + payloads)

### Transport
- canonical path: `/api/app/code_te2/socket.io`
- legacy path alias: `/explorer_ws/socket.io`
- namespace: `/rpc/explorer`
- worker-side namespace: `ExplorerRpcSocketIONamespace("/rpc/explorer")`
- Rust route proxy: `framework/rust/crates/te2-server/src/sio_proxy.rs`, using
  `app/apps/code_te2/sio_service.json`
- payload codec: strict `msgpack-v1` JSON-RPC

### Connection
Client connects with app-scoped auth/codec metadata. On connect, the server creates an `ExplorerDispatcher` per client SID and sends the authoritative bootstrap state for the active project.

### Client -> Server RPC methods
Explorer keeps legacy method aliases for frontend compatibility, but the contract is JSON-RPC on the `/rpc/explorer` namespace.

| Method | Alias | Purpose |
|---|---|---|
| `explorer.list` | `tree:list` | Request directory listing. |
| `explorer.openDirs.set` | `tree:expand` | Set expanded directory state. |
| `explorer.search.run` | `search:run` | Start a file-name or content search. |
| `explorer.search.more` | `search:more` | Request more cached search results from the session. |
| `explorer.search.moreInFile` | `search:moreInFile` | Request more cached matches for one file. |
| `explorer.search.cancel` | `search:cancel` | Cancel an active search. |
| `explorer.review.list` | `review:list` | Request review entries. |
| `explorer.review.save` | `review:save` | Save selected drafts to disk. |
| `explorer.review.discard` | `review:discard` | Discard selected drafts. |
| `explorer.prefs.ui.update` | `prefs:updateUi` | Update one global UI preference key. |
| `explorer.prefs.agentIcon.vendor` | `prefs:vendorAgentIcon` | Vendor an icon asset into the SSOT cache dir. |

### UI Preferences (global)
- Store: `_preferences_store` (disk-backed) at
  `$TE2_CONFIG_HOME/code_te2/preferences.json`, under the `ui` object.
- Update flow:
  - client -> server: `prefs:updateUi` payload `{key, value}`
  - server -> all clients: `prefs:setUi` payload `{ui: { ...full snapshot... }}`
- Icon vending flow (used by agent shortcuts/toggle):
  - client -> server: `prefs:vendorAgentIcon` payload `{abs_path: "/abs/to/icon.svg"}`
  - server -> requesting client: `prefs:vendorAgentIconResult` payload `{ok: true, name, url}`
  - asset URL is served by the worker: `GET /api/app/code_te2/agent_icons/{name}`

### Agent Toggle + Shortcuts (host shell)
The agent toggle is owned by the host shell and configured through the Explorer RPC/UI preference channel.

Behavior:
- The toolbar button (`#fe-agent-toggle`) is always icon-only.
- The `icon/text/both` setting applies only to how entries render inside the agent shortcuts dropdown (`#fe-agent-dd`).
- Toolbar icon precedence:
  1. If the active `agentDrawerIframeUrl` matches a shortcut that has an icon, that shortcut icon wins.
  2. Otherwise use the global `agentToggleIcon` (emoji/asset).
  3. If `agentToggleIcon.kind == "default"`, keep the default/manifest icon.
- Dropdown open gesture: right-click (desktop) or long-press (touch) opens the shortcuts dropdown.
- Selecting a shortcut updates `agentDrawerIframe=true` and sets `agentDrawerIframeUrl` via `prefs:updateUi`.
- No full page reload: mode/header changes hot-swap the agent controller in-place to preserve SSOT session/editor state.

### Server -> Client broadcasts

| Type | Purpose |
|---|---|
| `explorer:updateDecorations` | Draft flags `{drafts: {rel: {hasDraft: true}}}`. |
| `review:setEntries` | Review list `{entries: [{path, rel, has_draft, hunks?, timestamp}]}`. |
| `explorer:tree` | File tree data. |
| `explorer:gitStatus` | Git status decorations projected as presentation state. |
| `explorer.search.started` | Search session started. |
| `search.job.progress` | Search progress/count update. |
| `search.job.result` | Progressive search result payload. |
| `search.job.done` | Terminal search completion payload. |
| `search.job.error` | Terminal search error payload. |
| `explorer.search.more.result` | More cached search results response. |
| `explorer.search.moreInFile.result` | More cached matches for one file. |
| `explorer.search.cancelled` | Search cancellation acknowledgement. |
| `explorer.project.opened` | One global successful project-switch projection emitted from `ProjectSwitchFinished`; failed switches do not publish it. |

### Draft decoration pipeline
When a file is edited:
1. `on_editor_mirror` -> `upsert_cached_document` -> `DraftIndexSidecar.update_from_abs_file`
2. `notify_draft_state_changed()` fires (debounced)
3. `_broadcast_draft_decorations()` reads `DraftIndexSidecar.snapshot()` and broadcasts:
   - `explorer:updateDecorations` with `{drafts: {rel: {hasDraft: true}, ...}}`
   - `review:setEntries` with full review list (including diff hunks)
4. Explorer UI applies `data-hasDraft="1"` attribute to file/folder nodes (CSS handles visual indicator)

### Editor draft deletion markers

`editor_draft_diff_runtime.ts` renders normal-editor deletion boundaries from the
existing `del-draft` blocks in `editor.draftDiff.updated`. With draft insertion
highlighting enabled and no full/inline diff editor, each consecutive deletion
block adds one non-whole-line `linesDecorationsClassName` caret to the existing
draft decoration collection only when the zero-context hunk has `newLines === 0`
and no added lines. Replacements are modifications, including net-shrinking
replacements: they retain blue insertion highlighting without a deletion caret,
matching VS Code's empty-modified-range Delete classification.
The range anchors at the preceding logical line's
end (VS Code QuickDiffDecorator's MAX_VALUE-column pattern), so wrapping does not
move it to that line's first visual row. A beginning-of-file deletion uses the top
of line 1; EOF/empty documents retain valid model anchors. The inline-host CSS
draws a translucent red, theme-variable-aware triangle without input interception.
Expanded diff views keep their existing stock deletion widgets without duplicate
carets. Existing collection replacement/clear removes markers on fresh or clean
projections; no new backend diff, model text, WBA or persistence path is involved.

### Review panel flow

The Drafts overlay requests `explorer.review.list` on its Explorer RPC lane.
Initial requests, session bootstrap and live/post-mutation updates share
`explorer/services/review_projection.py`. The owner builds complete snapshots
off-loop, retaining unchanged per-file diffs by draft hash/disk stamp. Strict
sidecar reads distinguish a real empty membership from a failed read and check
the persisted document revision before/after building. Project-generation changes
reject the result rather than publishing it under a new project.

Snapshots carry project root/generation, projection ID, revision and `complete`.
Live snapshots use `explorer.review.entries.updated`. The client rejects malformed,
wrong-project and stale snapshots, atomically reconciles membership and retains
unchanged row objects/DOM groups/selection. Only omissions from an accepted full
snapshot remove items. Refresh/loading errors retain the last complete view.

Save/Discard remain whole-file operations through `explorer.review.save/discard`;
mutation replies have separate completion methods and never impersonate empty
entries notifications. The backend still owns writes/cache clearing and editor
notifications. Draft persistence stores full document content. Review-only hunks
now include three context lines; shared inline-editor diffs retain zero context.
Each review hunk has a confirmed `explorer.review.revertHunk` action. Backend
projection/item, draft revision/hash and disk identity guards protect exact draft
replacements; disk remains unchanged. Strict sidecar persistence has no
success-shaped fallback. Conditional editor mirrors check prior model content
before applying and update WBA through the existing document publisher.
Bulk Save/Discard remain whole-file operations; selected hunk Save uses the
separate guarded `explorer.review.saveHunks` method.
Drafts uses the shared Explorer overlay file/hunk chrome with independent collapse
and checkbox controls. Parent checkboxes select every hunk; partial selection is
indeterminate. Selection belongs to the retained
file identity and is cleared when it changes. Revert Selected sends hunk indexes
together per file to the same guarded RPC for one draft commit; files are processed
sequentially, without cross-file atomicity or mutation retries. File Discard remains
independent of selection and available when preview hunks are suppressed.
Save Selected converts retained hunks into exact UTF-8 byte edits for existing
`fs.textEdits.apply`, then advances the latest full draft's base hash without
changing its content. Newer edits survive; matching content/disk hashes become
clean. Original-base admission, post-write disk validation and strict fresh-draft
compare/commit guard reconciliation. A committed disk write is not rolled back if
sidecar reconciliation fails; explicit result flags identify that case. Owned tasks
finish after caller cancellation; attempted receipts prohibit replaying uncertain
writes. Same-content conditional editor mirrors update base/dirty metadata without
replacing model text. Existing pipe size/path/encoding limits remain; new files
retain whole-file Save. Disk and sidecar are not a joint atomic transaction.
Plan/tests/activation gates: `docs/apps/draft_overlay/PLAN.md` and `TRACKER.md`.

### Cross-surface communication (explorer -> editor)
Explorer does not connect to the editor frontend directly. Cross-surface actions flow through backend hooks/services and then through the target surface notification lane:

```text
Explorer frontend -> /rpc/explorer -> Explorer backend -> editor backend hook/service -> /rpc/editor notification
```

Used by review save/discard, open/jump, search highlighting, and project-switch notifications.

## 6.6) Search system (progressive Rust pipe provider)

`explorer.services.search_sessions` owns the retained typed session/file/match
records and subscribes through the existing `pipe_runtime` listener. It consumes
the shared `PipeEnvelope` and projects through the normal Explorer RPC owner;
there is no search-specific wire codec. Mypyc's build-only inventory includes
this lazy owner and `explorer.search`, while runtime schema contracts stay
interpreted and Explorer initialization retains its lazy import. Build inventory
coverage does not prove an existing selected snapshot contains these modules;
matching domain build/adoption is separate. See the native worker README and
`tests/test_search_mypyc_coverage.py` for coverage/activation contracts.

Content results use bounded UTF-8 display previews, not full source lines per
occurrence. `lineText`, `snippet` and `matchText` are display data capped at
4096 bytes each; `lineRanges`/`snippetRanges` address those previews. Original
line/column and guarded `editTarget` source-byte coordinates remain independent.
The Rust producer borrows matching input and retains the existing per-file
snapshot/hash policy; previews do not add a read pass. Progressive results split
into conservative 256 KiB batches appended to the same Python per-file record.
Search progress is optional and coalesced to at most one frame per 50 ms;
pressure on a live bounded pipe writer may drop progress without cancelling.
Required results/completion/errors wait for queue capacity on the blocking
search emitter, observing close; invalid frames and real transport failures
still cancel the producer. Existing non-search send behavior is unchanged.
Source-owned `endLineNumber` survives Python as `endLine` and gives multiline
hits a source-line range label independent of clipped snippets. Shift+Enter
inserts a query newline through the existing flexible input-box pipeline.
This does not cap total result count or eliminate the input line
buffer. See `docs/apps/search_memory/PLAN.md` for scope and limits.

Explorer filename search has both its source-tree input and a separately created
sticky-scope input. Set mobile input attributes, including `autocapitalize="off"`,
on both: the sticky control can own Android focus even when the source input is
correctly configured. Sticky projection preserves the bound input/IME element;
subtree limits use the source directory's border-box geometry, not estimates.

Comparison scheduling source anchors: `handle_git_set_diff_base` only persists/validates and publishes `GitDiffBaseChanged`. Separate `LatestProjection` runners fence active and newest pending reads without cancelling underlying `to_thread` work. The retired `search:query` event and temporary `changes_timing` logs are not part of the production path.

### Ownership
- Rust framework service: `service.search`
- Python pipe wrapper/client: `explorer/search.py`
- Python session cache and notification projection: `explorer/services/search_sessions.py`
- Explorer RPC methods: `explorer.search.run`, `explorer.search.more`, `explorer.search.moreInFile`, `explorer.search.cancel`

### Pipe methods and notifications

| Method / notification | Purpose |
|---|---|
| `search.files.start` | Start file-name search. |
| `search.content.start` | Start content search. |
| `search.changes.start` | Start one bounded progressive selected-commit diff page. |
| `search.job.cancel` | Cancel an active search job. |
| `search.job.progress` | Progress/count notification from Rust to the initiating pipe lane. |
| `search.job.result` | Progressive result notification. |
| `search.job.done` | Terminal completion notification. |
| `search.job.error` | Terminal error notification. |

### Presentation and limits

#### Guarded Text-Edit Foundation (Phase 5)

`service.fs` (NID 2100) exposes `fs.textEdits.compute` through the existing
framework pipe. This is a pure computation, not a disk/draft mutation API.
The required `TextEditsRequest` v1 contains `content`, `expectedSha256`, and
`edits` with `startByte`, `endByte`, `expectedText`, and `replacement`.
Unknown fields are rejected. Ranges address the original UTF-8 snapshot;
Monaco UTF-16 coordinates must be converted by the producer. Regex replacement
expansion is a producer responsibility; replacements here are literal strings.

The Rust primitive verifies the full-content SHA-256 and expected range text,
rejects invalid Unicode boundaries and overlaps (including ambiguous insertions
at one position), and builds the result once from unmodified source slices.
Untouched BOM/newline bytes are preserved; non-UTF-8 support is not implied by
this string DTO. Content/output are capped at 375 KiB, edit count at 10,000,
and aggregate expected/replacement text at 750 KiB. It runs on the bounded
blocking filesystem read lane and retains its permit if its caller disconnects.

`TextEditsResult` v1 returns `content`, `sourceSha256`, `contentSha256`, `changed`,
and `appliedEdits` (excluding individually unchanged replacements). Stable
`textEdit.*` error codes distinguish stale content, bad ranges, overlap, limits,
and invalid expected text. No source content appears in error messages.
Hunk Restore now uses this foundation; Find/Replace integration remains pending.
Both will use disk content and direct disk writes regardless of autosave mode.
Python must obtain draft-discard consent and fence draft revisions before sending
mutations. Draft-aware search and replacement-as-draft are not part of Phase 5.

`fs.textEdits.apply` accepts `DiskEditsRequest` v1: `root`, relative `path`,
`expectedSha256`, and the same exact edits. Rust reads bounded strict UTF-8 disk
content (no lossy decoding), validates all edits, stages output beside the file,
preserves permissions, fsyncs, rechecks content/identity, and atomically replaces.
Missing/special files, symlink path components, hardlinks, `.git` components,
and traversal are rejected. No-op edits do not replace the inode. The result
reports directory-fsync status separately because failure there is post-commit.
Same-canonical-root edit transactions serialize through the scheduler and retain
their lock through a running blocking write even on caller disconnect. Arbitrary
external processes still have a final check-to-rename race; this is not filesystem
compare-and-swap. Find/Replace producers and controls remain pending.

`worker_services/text_edit_service.py` provides the typed asynchronous Python
adapter. It validates response DTO versions, exact path/source identity, hashes,
and field types rather than casting the transport reply into a trusted DTO.
It does not retry timeouts or convert a post-commit directory-sync failure into
a failed write. This adapter is internal; no Explorer mutation endpoint exposes
it directly.

`explorer/services/guarded_text_edits.py` owns internal prepare/execute transactions.
Backend producers supply immutable exact edits and the source hash. Confirmations
are client/project/path/generation/revision bound, expire after five minutes, and
are bounded to 64 entries with 750 KiB edit-text payloads each. Hunk producers may
also bind the selector; replacement is independent of Git comparison selection.
Execution requires explicit draft-discard consent when applicable. The accepted
task survives caller disconnect and shares `restore_activity.active_paths` with
whole-file Restore. Failure/no-op leaves drafts untouched; a successful write
clears only the confirmed revision and retains any newer draft. The shared
`guarded_restore.project_disk_result` projects through existing editor, Git, WBA,
and Explorer paths, rechecking revision before publishing clean cache state.
Explorer Restore hunkPrepare/hunkApply phases use this transaction. Uncertain pipe timeouts are not retried;
multi-file outcome reporting remains part of the subsequent Find/Replace integration.

The internal `fs.textEdits.reverseHunk` computation accepts `ReverseHunkRequest`
v1 (`baseline`, `content`, `expectedSha256`, `hunkIndex`) and returns
`ReverseHunkResult` v1 with both buffer hashes and exact edits. It uses libgit2
buffer diffing with three context lines and no interhunk merging. Original
buffer slices, not the display rows that strip line endings, supply replacement
bytes. Both buffers are bounded to 375 KiB and NUL content is rejected. It runs
off-loop under the read semaphore and never writes. The disk-bound companion
`fs.textEdits.prepareHunk` accepts a full immutable commit ID, root/path, disk hash,
and index, reads the Git blob and guarded disk snapshot in Rust, and returns the
exact edit. Moving refs are rejected. By Changes attaches action identity only
when canonical buffer-hunk coordinates and display lines agree. Missing disk
files, unsupported text, or ambiguous grouping remain display-only. Preparation
also verifies the selector still resolves to the captured commit. The existing
Explorer Restore RPC uses hunkPrepare/hunkApply phases; the per-hunk button warns
that the entire unsaved draft will be discarded, while only the selected disk
hunk is changed. Staged/index contents are never modified by this action.

#### Search Replacement Preparation

`explorer.search.replace` uses the Explorer lane with `prepare` and `apply`
phases. Preparation selects `relativePath` plus `matchIndexes` from the current
client-owned retained `searchId`/`projectGeneration`, not frontend-supplied edits.
The session retains the original query and case/word/regex options. Each selected
hit must carry one consistent `editTarget` hash and exact UTF-8 byte range.

Python calls Rust `fs.textEdits.prepareReplace` with `PrepareReplaceRequest` v1:
root/path, expectedSha256, query/options, replacement, and selected byte ranges.
Rust reads one guarded disk snapshot, rejects a changed hash, verifies each range
against the same search matcher, and returns `PreparedReplaceResult` v1 containing
path/sourceSha256/edits without writing. Single-line BOM/transcoded hits remain
display-only. Literal replacement is literal, including an empty string. Regex
capture expansion supports `$0`, `$1`, `${name}`, `$name`, `$$`, and `$&`; expansion
is bounded during construction. This is the current producer grammar, not a
claim of complete Monaco replacement-pattern parity (case transforms, for example,
are not implemented).

Preparation is bounded to 700 distinct ranges, 375 KiB input/output and 750 KiB
aggregate edit text. It runs in the scheduler's bounded blocking filesystem-read
lane. Python rechecks session validity after the read, then creates a normal
guarded text-edit consent. Apply consumes the token with explicit `discardDraft`;
the existing disk-write, revision and result-projection contracts above apply.

By contents uses `replacement-controller.ts` for ephemeral selection, dismissed
files and replacement state. A twisty exposes a multiline replacement input;
empty input means deletion. Static hit/file controls work without hover. Show All
fetches one `explorer.search.more` window from `global:0` with both limits set to
700; it reveals retained results rather than running another search. Select All
also reveals all; file selection reveals and selects that file's retained hits.
Checkboxes are created only for desktop user agents, not mobile user agents at
any viewport width. Mobile selection uses an inset highlight without reserving
checkbox space. Mobile-UA long press enters selection mode, movement cancels it, and later taps
toggle hits instead of opening files. File-header long press also enters selection
and reveals/selects the group. While selecting, header taps clear a fully selected
group or reveal/select all retained hits if any is unselected. The long-press
release click is guarded for both headers and hits.

Replace All/Selected/File/Hit operate on retained indexes, excluding dismissed
files. Hidden in-scope hits require a separate warning. Explicitly revealing them
first avoids that warning, but never bypasses draft consent. Display-only targets
reject replacement rather than being silently skipped. Actions wait for search
completion. Search identity is rechecked around asynchronous reads/dialogs.

Multi-file batches prepare and apply one file at a time, respecting the existing
64-confirmation capacity. Each draft-bearing file has its own discard/cancel
dialog. Outcomes are reported per file; errors stop remaining work and uncertain
writes are never retried. Successful writes dismiss that file's now-stale result
snapshot, including its unselected hits. Refresh results explicitly reruns the
query for current disk identities. Successful earlier files are never rolled back.
User live acceptance and broader end-to-end concurrency validation remain pending.

#### Progressive Results

- By changes uses the same start/result/done/error/cancel job lifecycle. The
  start acknowledgement does not wait for Git enumeration or hunk generation.
  Rust `framework_services/search_changes.rs` runs discovery on the scheduler's
  bounded blocking search lane. It renders the first confirmed path
  synchronously, then pipelines remaining per-file diff/restore materialization
  through bounded ordered workers using the content-search thread configuration.
  Each worker opens independent Git repository state; only the changes-job
  coordinator emits pipe events. The editor file-open/Git lanes remain separate.
- Each changes job resolves the requested comparison to an immutable commit.
  The first page emits discovery metadata without a total, then its first
  confirmed diff before validating later historical candidates. Remaining
  workers may finish out of order, but sequence buffering preserves discovery
  order, tracked-before-untracked ordering, pagination, and continuation
  semantics. Final metadata supplies the exact bounded total and continuation
  token before `search.job.done`. Existing
  frontend metadata merging preserves file DOM and local expansion during this final update. Compact gapless file headers expose per-file Stage (`+`) and a shared Stage and commit all action when the index is empty, otherwise Commit selected (the index), through existing Explorer RPCs; both are HEAD-only. Restore remains confirmation-gated, labeled `×` at HEAD and `Restore` in history. There is no hunk staging. The shared commit prompt rejects project/comparison changes before dispatch; the backend waits for staging and stops if staging fails. SVG fe-btn Push/Pull/Fetch controls reuse Git services. Fetch updates origin refs without merging; History separates Fetch from its local Refresh button. Untracked files retain real Git +/- statistics without bodies and follow tracked results across pagination; bodyless preview headers open the file directly. Status labels use `M` and green `A` for modified/untracked.
  Staging cues come from the live project Git-status snapshot, independently of
  preview status. Headers show `Staged` with a disabled checkmark when fully
  staged, or `Staged + edits` with Stage still available for additional disk
  changes. Existing status notifications update retained headers without losing
  their expansion state or restarting search.
  HEAD browsing retains HEAD status enumeration; historical discovery uses
  index-backed candidates with per-path selected-tree-to-disk verification.
  Every hunk reads the pinned baseline. Continuations validate the full token
  before emitting any results and reject HEAD movement in HEAD view.
- Code TE2 retains at most 700 file objects and initially reveals 40 rows;
  scrolling reveals another 40 without rerunning Git or evicting revealed rows. File headers start collapsed with preview +/- counts, basename-resolved vendored icons and tail-clipped paths. Header toggles reveal bodies without navigation; diff rows navigate and Restore remains independent. Unavailable previews show unknown counts rather than fabricated totals.
  The projection's 700-result enumeration bound is explicitly reported as
  truncation. A serialized file preview over 256 KiB retains its summary and
  shows an omitted-body notice; existing binary/minified/whole-file suppression
  remains in the Git provider. Suppressed text diffs retain Git insertion/deletion statistics against the same selected base, including oversized tracked lines and deleted files; the renderer uses these summaries even with preview warnings. Editor admission limits remain independent. The shown-file heading right-aligns retained tracked +/- totals, labels untracked additions separately, and marks incomplete/truncated/stale or unavailable projections partial. Totals do not depend on rendered rows. Header-only client-local MRU matches History styling: a click replaces selection; each live delta replaces it with the updated path group, including unrendered rows. Initial enumeration does not highlight files as live edits.
- Native callers can still use fingerprinted 40-file continuation pages, but
  Code TE2 requests a bounded projection instead. Python retains all file objects;
  WorkspaceFilesChanged/FileSaved enqueue exact paths, read in batches of eight
  through search.changes.paths. No full enumeration runs on routine file facts.
  Broad directory events, overflow or failed reads expose explicit recovery.
- Python retains comparison metadata and up to 700 file previews, including
  not-yet-rendered results. A bounded early-event buffer plus ordered startup
  delivery handles events arriving before the correlated start reply. Late-start
  jobs are cancelled after supersede/disconnect/project change. Cancellation is
  cooperative between Git operations, not interruption inside a libgit2 call.
- The frontend fences results by correlation/project/mode and reuses existing
  file-group DOM while appending results. Closing, changing comparison, switching
  projects, and disconnect discard obsolete jobs through the established event
  lifecycle. Comparison/HEAD changes refresh; path facts replace only affected
  objects. By Contents also expands on early scroll; neither view uses polling.
  Each By Contents file group has one faint outer card outline around its header
  and hit rows. Its desktop checkbox and dismiss action, or mobile dismiss action,
  remain on the fixed single-line header while only the path truncates; hit
  snippets retain their independent wrapping behavior.

- File/folder name search is an inline Explorer-tree projection, not a search
  overlay. The project-root label becomes the query field, direct hits and their
  ancestor paths are expanded in a sibling result tree, and a direct directory
  hit is hydrated with only one shallow child listing. The normal tree DOM and
  its open-directory state remain intact behind that projection.
- Shallow directory hydration is backend-composed. Python collects every direct
  directory hit and requests one bounded `fs.listDirectories` pipe DTO from the
  Rust filesystem service, then includes those listings in the initiating
  client's `explorer.search.results.updated` payload. The browser must not issue
  an `explorer.list` RPC for every hit.
- The browser constructs the complete result projection in a detached tree,
  attaches it once, and runs aggregate Git/diagnostic decoration once. Repeated
  results with the same projection are idempotent, while previous/next changes
  only the active-hit class and scroll position instead of rebuilding the tree.
- A dedicated `🔭` button beside the Explorer ellipsis opens the separate
  advanced search surface for By contents, By changes, Drafts, and Diagnostics.
  The ellipsis does not duplicate that action. Opening either search surface
  closes the other before it starts a progressive search.
- Inline name search keeps its query while files are opened. Its clear control
  cancels the active search and restores the normal tree while leaving the empty
  field focused; an empty blur closes the field. Selecting a result directory
  requests `explorer.openDirs.set` with that directory and its ancestor chain.
  The backend persists and validates that chain, returns its authoritative
  `dirs` plus shallow listings, and publishes an `ExplorerRenderStateChanged`
  fact. The render-state projector broadcasts `explorer.openDirs.updated` and
  listings to every project client; each client reconciles its normal-tree DOM,
  and the invoking client closes search only after applying its reply. It then
  waits 350 ms for the restored tree layout to settle and smooth-centers the
  exact directory, unless the project changed or search reopened meanwhile.
- When Explorer sticky headers are enabled, they remain operational throughout
  search, mirror the root query controls, and permit the first direct hit to be
  centered automatically. With sticky headers disabled, typing never scrolls the
  tree away from the root query field. Previous/next controls always remain an
  explicit centered smooth-scroll action in either mode.
- Sticky-chain or viewport recomposition must preserve the existing sticky
  search input while it remains bound to the same authoritative root input.
  Controls and the current menu target update in place. Replacing a focused
  clone dismisses Android IME and can feed a false empty `focusout` into the
  search-close rule, so replacement is reserved for an actual source-input or
  search-mode transition.
- Sticky-scope push geometry uses the represented source directory's rendered
  border-box bottom as the collision boundary. That box already encloses its
  subtree and every nested margin, border, and padding. The visual push leads
  that boundary by one lower-left card radius (currently 8 px) so the rounded
  edge cannot bleed through. Never infer scope end from the next row or a fixed
  ancestor-climb allowance.
- Expanded Explorer directory cards retain 3px of child-list top padding plus
  the first child's 4px top margin. Grid row gap and list margin are zero;
  this compact undocked waterfall approximates the existing sticky row steps.
  Horizontal indentation, 8px column gaps, header padding and later sibling
  spacing remain intact. This is CSS geometry, not a sticky-scope offset fix.
- Extremely large, deeply expanded trees may still show minor transient sticky
  animation artifacts while browser layout and live DOM measurements settle.
  This is a known presentation limitation, not a reason to reintroduce inferred
  row boundaries or fixed ancestor-gap compensation.
- Python requests a presentation window with `maxInitialMatchesTotal=50` and `maxInitialMatchesPerFile=10`.
- Python imposes `maxMatchesTotal: 700` for broad/noisy content searches.
- Rust reports truncation metadata with `matchLimit` and `truncatedReason: "matchLimit"` when the cap is hit.
- Python stores compact cached result state so the frontend can request more results without rerunning the search.
- Search worker thread count can be passed per request; when omitted, Rust uses its configured default.

---

## 6.7) Source Control History Component Foundation

The component under `src/explorer/history/vscode_scm/` is mounted in the advanced
Explorer History tab. It is not a WBA feature. Its controller consumes the
Explorer history notification/RPC lane independently of the search scheduler.
The production build verifies and bundles the real upstream tree into the existing
`host.js` and `host.css`; no additional runtime script is requested.

Open acknowledgements and early notifications are reconciled by generation;
reconnect starts fresh, and leaving the tab closes its session (including an
open acknowledged after disposal). Metadata and statistics update the same tree,
preserving expanded children. Commit expansion reads native file pages lazily;
file clicks pass the pinned generation/commit/native index to `history.openFile`.
The controller bounds presentation to 500 commits, 500 files per expansion and
2,000 indexed summaries per generation. File-limit failures are explicit, not
silently truncated results. Native-device acceptance remains pending.

History establishes a missing restored-project fact generation before admission,
using the worker event bus rather than storing a private generation-zero fallback.
The native five-minute idle lease publishes an exact-session expiry notification.
That lease is native transport lifetime, not logical History lifetime. Python
serializes renewal against connection commands, stops the old statistics producer,
closes the expired session, and opens a replacement. Rust's SHA-256 snapshot
identity covers HEAD, the active/upstream/base roles, and every captured ref name
and OID. When that identity matches, Python silently replays and verifies the
already-published commit frontier before swapping sessions and restarting bounded
statistics under the same frontend generation. Commands arriving during renewal
wait for that atomic substitution. A changed identity or failed replay publishes
the existing expiry fallback instead of exposing a partially renewed session.

The frontend fallback keeps a controller-local presentation ledger containing
only expanded commit OIDs and the previous bounded page frontier. A real refresh
replays that frontier and re-expands matching commits as their rows reappear;
missing commits stay closed. The ledger is scoped by project and is destroyed
when History closes, never persisted in browser or backend storage. Document
visibility and intersection events still defer fallback refresh while backgrounded
or offscreen. A failed refresh requires explicit retry; disposal removes observers.
There is no polling, keepalive, or automatic replay of a historical file click.

The standalone pane removes the visible twisty/indent gutter; whole-row expansion
and keyboard/ARIA semantics remain owned by the actual upstream tree. File graphs
are in-flow first-column content, not negative-offset workbench overlays. File
rows use the file tabs' filename-aware vendored Seti resolver, with a generic
Codicon fallback, and a green A from native `added` status. Late icon resolution
cannot mutate a recycled row. Each row separates a dimmed directory prefix from
the full-bright basename. The complete path remains left-aligned when it fits;
under width pressure only the directory prefix reveals its trailing end, clipping
the repository/root side first and preserving the filename. Numeric
addition/deletion pills share a host-wide digit width which grows with observed
counts. Selected rows use a square 2px light-blue inset border/dark-gray fill;
the History font is 12px while graph rows retain their 22px height.
Count pills are 16px tall with 10px text and a `currentColor` border, leaving
vertical breathing room without changing row geometry. Refresh History uses
the same dark-gray background as selected rows.
Their shared columns also measure `ch` at 10px and reserve only the widest signed
count (including partial markers) plus 10px for padding, border and margins.
selection remains local to this tree/client.

Commit headers show local branch names and grouped cloud/tag pills, not total
counts. Snapshot ref names are classified into local/remote/tag icons and passed
through upstream's color map; the active local ref uses the upstream active-ref
color even before a fork. Native upstream/base reference roles receive the
upstream remote/base colors; other labels inherit their actual lane color,
without inventing a new graph edge.

`history_roles.rs` resolves the current branch's configured upstream (including
a local `remote = .` upstream), and a distinct remote base. Base precedence is a
valid `branch.<name>.vscode-merge-base` remote, unique branch-creation reflog
evidence (or oldest matching HEAD checkout), then symbolic HEAD of `origin` or
the first configured remote. A local creation source contributes its remote
upstream. No main/master name is assumed, no Git setting is written, and a base
identical to upstream is omitted. Detached HEAD has neither role.

Role refs must exist in the captured ref/OID set. Their identities contribute to
the snapshot hash and typed Python/frontend adapters reject out-of-snapshot
roles. Reflog evidence is bounded to 1 MiB and 4,096 entries per log; unavailable
or ambiguous evidence falls through to the symbolic remote-HEAD fallback.
Repository config/config.worktree and the exact HEAD/current-branch reflogs
invalidate History through the native watcher. External/global included Git
config changes require explicit Refresh; there is no broad config-tree watcher.

Mobile UA (independent of width) keeps the fixed 22px commit header identical to
desktop and inserts one details child before file rows only while expanded. Its
SVG continues the parent lanes, and its darker card uses the same subject,
identity, author/date byline, full branch/ref names, hash and totals presentation
as the desktop hover/focus panel. Long refs wrap inside the card. The native graph
timestamp remains part of the typed page projection: the frontend converts its
epoch seconds once to the millisecond history-item contract and both detail
surfaces display localized date/time at the right of the shared author row,
without another Git read.
Both surfaces place an eight-character hash to the right of the ref list and above
the count pills. Activating it copies the full commit ID without selecting,
expanding, or otherwise activating the owning history row; desktop hover remains
open while the pointer crosses from the commit row into this interactive panel.
The existing statistics stream updates both surfaces; neither hover nor a totals
rerender reads Git files again. Scroll/Escape/leave/disposal remove desktop hover
DOM. `commit-details.ts` owns these presentation-only surfaces; file counts and
historical-open behavior remain unchanged.

The tree's own scroll event requests a page within three 22px rows of the end.
Requests are single-flight and require row-count advancement before another
automatic request; errors require explicit retry. Layout can fill an undersized
viewport. The continuation row retains keyboard/click access as a fallback,
without a timer or DOM intersection sentinel for virtualized rows.

`UPSTREAM.md`, the manifests and patch series record the exact VS Code revision,
original hashes and reproducible adaptations. The graph algorithm, SVG geometry,
commit/ref grouping and continuation geometry derive from the preserved upstream
files. `tree/build.mjs` builds the actual base CompressibleAsyncDataTree from 164
pinned dependencies, retaining upstream compiler semantics. Both dependency CSS
and adapted history styles are scoped to `.te2-scm-history`.

`HistoryTreeHost` is the TE2-owned replacement for outer workbench service wiring.
It receives the real constructor through `tree-contract.ts`, summary rows, a
typed asynchronous child reader, and file-open/load-more/error callbacks. It owns
one immutable history generation and its own DOM, not project state or files.
Mouse and touch share upstream's single pointer event; Enter activates file or
continuation rows. Load-more and retries are guarded against duplicate execution.

`SCMHistoryTreeDataSource` enumerates commit rows without loading their files.
Expansion passes an immutable commit ID and its first parent (explicitly null
for roots) to the reader. It caches summaries only for retained commits in that
generation, avoiding duplicate Git reads when upstream refreshes expanded nodes
after a root metadata update. Failed reads evict cache entries and show retry
rows, never false empty commits; pending/binary/unavailable counts never mean zero.
No document text is part of these row contracts.

Disposal cancels native refresh promises before destroying their render-event
sources, aborts the reader, drops subscriptions/cache and removes the owned DOM.
Late reads cannot render into a replacement host. Two explicit upstream patches
fix unobserved active-node debounce and refresh-cleanup rejections; there is no
global error suppressor or production grace timer. DOM tests exercise the actual
tree, including mouse/touch/keyboard events, expanded-row retention, retries,
in-flight disposal, and stylesheet scope. Device acceptance remains pending.

The SCM upstream source is pinned to code-server VS Code revision `591199df409fbf59b4b52d5ad4ee0470152a9b31`. The editable `vscode-te2-diff` fork does not contain SCM; its absence must not trigger a hand-written substitute. Native lifecycle methods are `git.historyGraph.open/next/close` on `service.git`.

### Native Graph Reader Foundation

Commit traversal follows the pinned VS Code Git extension's `--topo-order`
convention: libgit2 `Sort::TOPOLOGICAL` without `Sort::TIME`. Adding TIME
interleaves independent branch histories by timestamp. A paged fixture compares
interleaved branch dates with Git itself; a read-only 500-commit HEAD probe on
this repository matched Git exactly without the TIME flag. Root/ref selection
and equal-time ties can still differ when comparing different viewers' scopes.
The captured unique tip OIDs are seeded newest-first by committer date (pushed
oldest-first because libgit2 prepends). Hash order is not traversal priority.
This keeps inactive branch tips from preceding the current feature/main chain
while preserving branch-contiguous topology. A multi-ref regression covers old
branches, main, the current feature, remote refs and duplicate tag tips. A
read-only 500-commit branches/remotes/tags probe matched Git's full order.

`framework_services/history_graph.rs` contains the metadata-only reader.
`history_sessions.rs` owns the repository and reader on a retained blocking
worker between page requests. One revwalk supplies successive pages without
offset rescans. The scheduler owns this registry separately from interactive
Git read permits; at most four history workers exist, including idle sessions.
Admission rejects at capacity instead of accumulating queued workers.

The existing `service.git` pipe now supports `git.historyGraph.open`, `.next`
and `.close`. Params are strict version 1 plus `sessionId`; next additionally
requires the expected `offset` and accepts `limit`. Root and project generation
come from the envelope. Sessions bind the exact origin NID/name, root spelling
and generation; IDs are caller-generated bounded alphanumeric/hyphen strings,
not snapshot fingerprints. Open returns `GitHistoryOpened` with metadata only;
next returns `GitHistoryPageResult`; close returns `GitHistoryClosed`.

Each worker has one bounded command slot, rejects overlapping requests, and
invalidates its traversal after an unexpected offset or dropped request wait.
Close sets cancellation and wakes the channel. A single five-minute idle lease
expires abandoned sessions; it is not a polling loop. Finished registry entries
are pruned on admission and explicit close. Native traversal memory and time
inside libgit2 still have the limitations below.

`worker_services/history_service.py` provides the typed asynchronous adapter and
`history_session` context manager. It uses existing `pipe_runtime.call_async`
(which offloads the synchronous pipe wait), validates DTO/session/snapshot/offset
identities and closes on context exit. Cancelled opening waits for admission to
settle before closing; an uncertain/lost transport is ultimately bounded by the
native idle lease. It never retries page advancement. The legacy synchronous
Git adapter remains unchanged. Explorer lifecycle/fact routing remains pending;
no frontend uses these calls yet.

Snapshot capture records commit-valued local/remote branches and tags plus HEAD,
sorts their identities, and pins the traversal roots. Annotated tags peel to
commits; tree/blob tags are excluded. Empty repositories and detached HEAD are
explicit. A SHA-256 metadata fingerprint is not a session authorization token or
a repository identity. Ref capture is not an atomic Git transaction; later ref
changes require a new generation rather than modifying the retained reader.

Pages contain ordered parent IDs and commit metadata, never file diffs/stats or
worktree content. They accept 1-500 commits, with 100 as the intended default.
At an exact page boundary, completion may require one final empty page, avoiding
lookahead work solely to calculate a total. Capture rejects more than 4,096
commit refs, metadata fields over 16 KiB, or commits with more than 128 parents.
These are explicit errors, not silently missing graph edges. Output is bounded;
libgit2's internal topological state is not proven bounded by the page size.

Cancellation is checked during ref capture and around every native walk step.
It cannot interrupt libgit2 inside a step, including initial topology preparation.
A failed or cancelled page invalidates the reader, preventing a retry from
silently skipping already-consumed rows. The owner must discard that generation.
First-page timing and native memory measurements remain acceptance requirements.

### Lazy Historical File Reads

`history_files.rs` supplies `git.historyGraph.files` and `.blob` through the same
owner-checked sessions. Files takes a full immutable `commitId`, offset and limit
(40 default, 100 maximum). Blob takes that commit and its file index. The worker
retains one commit's tree diff for reuse and replaces it when another commit is
requested; it does not retain text bodies across calls. These operations never
advance the metadata graph cursor.

The comparison is the commit's first parent, or an absent tree at a root commit.
Rename detection is shared by the summaries and blob-pair reader with libgit2's
rename candidate limit set to 200. Beyond that limit, heuristic rename matches
may remain separate additions/deletions. A commit exceeding 20,000 changed files
fails explicitly. Native tree enumeration/rename matching precedes the first file
page; per-file patches/counts are computed only for the requested page, not for
the entire commit or graph. The statistics producer below schedules aggregation.

Line counts have a separate 16 MiB-per-side native budget. Both object headers
are checked before constructing a zero-context libgit2 patch; counting does not
materialize preview strings or impose preview UTF-8 admission. Large generated
text can therefore have exact line counts while its editor preview remains
blocked by the unchanged 375 KiB limit. Binary/unsupported/over-budget counts
remain explicit. These bounds do not make libgit2 diff allocation or execution
interruptible within an individual patch operation.

The frontend preserves known totals for incomplete/error statistics as starred
numeric pills, with a partial-total tooltip identifying uncounted files or an
interrupted calculation. An unknown file never turns the entire known sum into
Unavailable, and partial sums are never labeled as complete.

File summaries return status, old/new paths and blob IDs, plus counts with ready,
binary, tooLarge or unavailable states. Blob sides are absent, text, binary,
tooLarge, invalidUtf8 or unsupported (including gitlinks). Returned text is strict
UTF-8, at most 375 KiB per side. The reader checks the Git object header before
loading a blob body. This does not claim a bound on all internal libgit2 diff or
rename allocations. Non-UTF-8 paths fail explicitly rather than becoming a wrong
file identity. Worktree/draft content is not read as either displayed side.

The Python adapter validates typed file pages and continuation offsets. Its
`blob_pair` accepts the selected `HistoryFile`, then verifies returned blob IDs
and old/new paths against that row as well as commit/index/session identities.
It cannot silently substitute a different file after a native list rebuild.
The second-editor content lifecycle and UI projection are still unimplemented.

### Progressive Statistics Producer

`explorer/services/history_statistics.py` owns one generation-local producer,
with one native file page in flight at a time. Call `retain` only after graph
rows have been published. It reconciles at most 500 retained commit descriptors;
this is a statistics work-set bound, not a cap on reachable repository history.
Completed retained commits are deduplicated; pruning removes pending/completed
state, and there is no cross-generation cache or polling timer.

Each 40-file read executes in Rust through the typed session adapter. Python
adds the small returned integers and publishes one cumulative update before
requesting another page, yielding between pages. The session lock is released
between reads, allowing queued interactive History requests to proceed. This
does not preempt a native page already in flight.

Updates carry generation, commit ID, processed/total files, known additions and
deletions, and unknown-file count. State is computing, ready, incomplete or error.
Known sums are never presented as complete totals when some file counts are
unavailable. Failed commits do not become clean or retry automatically. A read
failure does not prevent processing later retained commits.

The owner supplies the asynchronous publication callback and must dispose this
producer before closing its native session. Disposal and retention checks fence
late results, including a read which completes after cancellation. Publication
failures propagate through the producer task (`settled`/`dispose`) and a done
callback observes/logs them even when no caller is awaiting completion.

### Explorer History Projection

`explorer/services/history_projection.py` owns one native session per requesting
Explorer connection. `explorer.history.open` and `.refresh` acknowledge with a
connection-local generation immediately; native initialization runs separately.
`explorer.history.updated` publishes generation-fenced snapshot, page, statistics,
or error notifications through `emit_personal`, never a broadcast. Typed
dataclass payloads currently retain snake_case field names inside the envelope;
the eventual frontend adapter must normalize these explicitly.

`explorer.history.more` and `.files` require that generation; files also takes
`commitId` and an optional offset. `.close` requires the current generation.
Graph pages are published before scheduling counts for their rows. Statistics
retain only the latest 500 commit descriptors, not every paginated row. Superseded
initialization, reads and publication cannot populate the next generation.

Disconnect cleanup disposes the controller and unsubscribes its fact handlers.
Project changes invalidate it synchronously. Async exit-stack ordering stops the
statistics producer before closing the native session. Opening a replacement
waits for prior cleanup without blocking the fact handler or initial RPC ack.

History ref invalidation is owned by Rust `history_watch.rs`, independently of
WBA, workspace watcher mode, and Python Git facts. libgit2 resolves `path()` and
`commondir()` so linked-worktree HEAD and shared refs outside the worktree are
both watched. Native `notify` uses inotify on Linux/Android; no polling fallback
is instantiated. Metadata-root and ref-directory watches are nonrecursive and
bounded to 4096 directories per admitted session. Objects/logs/worktree contents
are never recursively watched. HEAD, packed-refs, shallow, and heads/remotes/tags
changes invalidate; locks, index and access events do not.

Watches precede snapshot construction. A capacity-one channel coalesces events
into one `git.historyGraph.changed` pipe notification per immutable session.
Pipe writes run outside the OS callback. Python registers its filtered listener
before admission, validates sender/root/generation/session, and retains one
notification even if it precedes the open reply. Normal invalidation disposes
statistics and closes the old session before scheduling its replacement. This
also handles A -> B -> A by taking a fresh snapshot, not comparing stale HEAD
facts. Project/disconnect cleanup removes listeners and cancels scheduled refresh.

Watch admission failure fails History open explicitly. Runtime watch error or
overflow emits `watcherError` and leaves explicit Refresh available, without an
automatic retry loop. Native-filesystem event availability remains a prerequisite;
unsupported/network filesystems do not gain an implicit polling fallback.
The existing session idle lease also bounds abandoned watches. Production History
UI mounting and secondary-editor historical content routing are connected.

`history_performance.rs` contains an ignored, explicit-root read-only benchmark
of watched History startup, first-page traversal, and scheduler baseline reads
before/during/after file-statistics work. It emits test-only JSON, not production
logs. Reproduction, Termux measurements, and the distinction from full frontend
open latency are in `docs/apps/source_control_graph/PERFORMANCE.md`.

---

### Secondary History Content State Foundation

`host/secondary_content_state.py` separates working-file and immutable History
blob-pair content from window presentation. Event-loop-owned state is bounded to
64 exact-client slots; admission fails rather than evicting another client.
Monotonic tokens fence superseded reads, close/recreate and project generations.

`host/secondary_content_backend.py` now owns the worker-local state instance.
Trusted backend callers prepare a token, obtain the validated immutable pair,
and commit it. Commit clears only that secondary foreground using the existing
sidecar write; it neither saves nor discards drafts nor removes shared recents.
Existing edit persistence remains authoritative, with no additional flush step.
The activation caller publishes the returned foreground fact after committing.

Host boot snapshots project `secondaryContent` on the event loop after shared
and off-loop snapshot construction. Foreground notifications carry the same
exact-client descriptor. Foreground revision fencing ignores queued facts older
than the historical commit; newer working-file facts remove historical content.
Explicit secondary close and ProjectSwitchStarted clear retained state. Client
disconnect alone does not clear it; worker restart does not persist historical
content. An existing null secondary foreground prevents legacy file revival.

Tests cover actual sidecar draft preservation, disk/recents/primary isolation,
project and supersession rejection, old-fact handling and private boot projection.
The `explorer.history.openFile` route validates generation/retained commit/index,
rereads the exact native file descriptor, validates its blob pair and issues an
opaque backend capability. `host/history_handoff.py` retains at most 32 bounded
pairs, one outstanding per invoking client. Tickets expire after 60 seconds, are
single-use, and reject project-generation or source-session invalidation. Expired
entries are pruned on issuance; no polling task is introduced.

The existing exact-client `ui.host.secondEditor.open` notification carries only
`projectPath` and `historyTicket`. Mobile presentation and Electron's validated
primary-only `open_second_editor` IPC forward a `history` command to their own
secondary. That renderer redeems through `ui.host.history.open`; authenticated
secondary role is required. `history_activation.py` commits the retained pair
and publishes the existing foreground fact, separate from the state module to
avoid a circular import. The secondary page defers a kind-switch reload until
in-flight presentation commands are acknowledged. History opening bypasses WBA
readiness and never uses `hostFileOpen` or a fabricated disk path.

The graph UI now invokes this handoff. User-click activation and WBA facade
disposal/end-to-end native behavior still require acceptance. Handoff tests cover
single use, capacity, expiry, supersession, project/session fencing, secondary
role enforcement and publication after descriptor commitment.

The standalone `monaco_editor/historical_diff_view.ts` now consumes the strict
`main_page/frontend/secondary-history-content.ts` decoder. It owns a diff control
and two `te2-history:` models with per-view identities, readOnly/domReadOnly and
originalEditable=false. Binary, oversized, invalid UTF-8 and unsupported sides
render explicit status instead of fabricated empty diffs. Abort/dispose releases
the owned control/models/DOM; syntax preparation failures cannot mount late.

The secondary runtime supplies
an isolated syntax-only Monaco realm and lexical setup, not a working-editor realm
with installed intelligence providers. The pinned standalone diff implementation
accepts global configuration options despite omitting them from the constructor
interface; the options use the intersection with IGlobalEditorOptions to disable
semantic highlighting. Semantic rendering, inlay hints, CodeLens, lightbulbs,
suggestions, links and hover are disabled. These settings alone are not proof of
zero provider traffic in a reused working-editor realm. Ten DOM/fake-Monaco tests
validate ownership/options; real renderer and native acceptance remain pending.

`historical_monaco_boot.ts` provides a fresh-realm syntax-only bootstrap. The
Monaco bootstrap build script now supports `basicLanguagesOnly`, separately
loading existing basic/Monarch contributions without TS/JSON/CSS/HTML language
service contributions. Existing normal worker/code-server modes retain their
behavior. Historical boot permits only the `editorWorkerService` worker used for
diff computation, reuses Gecko's module-worker transport, awaits the stylesheet,
and resolves languages by filename/longest extension with plaintext fallback.
It does not load the WBA-backed TextMate runtime. Four focused bootstrap tests
use dependency stubs; actual secondary browser acceptance remains outstanding.
The generated bootstrap is published by scripts/build_monaco_bootstrap_bundle.mjs,
not by editing its bundle, and requires no VS Code compilation.

Secondary runtime now branches on its private host snapshot before editor boot.
The working module is one-shot and has no complete public teardown/reboot
lifecycle, so working/historical kind changes reload only the secondary page
after backend commitment. Historical-to-historical revisions abort and replace
the disposable renderer in place; duplicate snapshots retain it. Page disposal
fences pending mounts. Facts received during cold boot trigger a fresh snapshot,
and newer facts fence older snapshot replies. Null working foregrounds with
historical content do not trigger automatic presentation close.

Historical mode hides working menus/issues and rejects Save, Save As, draft
discard and the working special-key dispatch path. A historical title identifies
the file and commit without publishing a fabricated working foreground. A separate
validated mobile presentation message carries only kind/label/commit and keeps
the drawer populated independently of working-file ownership. Historical menus
offer Find and Copy Selection. The special-key allowlist maps navigation and
Shift-selection to Monaco core commands, supports Ctrl+F/A/C and Ctrl+Home/End,
and rejects mutation/unknown commands. Focus listeners retain the selected diff
side across menu focus and are disposed with the view. Clipboard failures surface
through the host toast; no working-model fallback is allowed.

Graph mounting/click activation and mobile touch-selection are connected.
Six lifecycle tests cover boot,
reconnect reuse, replacement, cross-kind reload, failure retry and disposal;
real secondary-client acceptance remains pending.

Historical appearance now comes from `host_state.preferences` at boot/reconnect and
`ui.preferences.changed` on the existing host lane. The secondary retains the newest
preference projection while a view mounts and fences older snapshot replies.
`historical_appearance.ts` reuses normal font scaling/family and theme registry,
URL and VS Code-theme conversion helpers. It applies only font, line-number and
wrap options; read-only, syntax-only and provider restrictions remain fixed.
Theme requests are revision- and disposal-fenced, so slow previous selections
cannot overwrite the current view. No polling, WBA traffic or extra backend
preference authority is introduced.

Mobile-UA historical boot loads the maintained touch helper and shared editor
presentation CSS (including the Cefrium Find-input font floor), assigning the
same Monaco namespace for its EditorOption lookup. The source fork at
`worktrees/monaco-touch-selection/src/index.ts` accepts `historicalReadOnly: true`:
its main tools are Copy, Select Word, Select All, Find and Close; custom main,
leading and navigation tool callbacks cannot add editing actions. Both diff
controls attach helpers, and Monaco disposal removes each helper's handles,
menus, observers and listeners. Working-editor defaults are unchanged.
Build with `npm run build` in that fork and publish `dist/index.umd.cjs` to the
existing `static/vendor/monaco-touch-selection/monaco-touch-selection.patched.umd.js`.
The stylesheet is unchanged. This does not require rebuilding VS Code/Monaco.
The historical mode source is committed in the maintained touch fork as `e5f22e7`.

Regression coverage includes appearance allowlisting, out-of-order theme delivery,
view disposal, mobile attachment, immutable diff options, and the deployed touch
bundle's restricted/default menus. GeckoView and Cefrium live acceptance passed
for this refinement; desktop acceptance remains pending.

## 7) Monaco asset pipeline (pinned VS Code build)

The Monaco editor runtime uses the pinned VS Code `monaco-editor-core` ESM output:
- mounted at `/api/app/code_te2/ui/monaco_vscode/esm/...`

The harness also serves language-bundle assets when they are present:
- `/api/app/code_te2/ui/monaco_vscode/lang/...`

Because the VS Code Monaco ESM imports CSS files, the harness serves `.css` as:
- `Content-Type: application/javascript` module shim (injects `<link>` to `?raw=1`)
- raw CSS is available when `?raw=1` is present

### Publication boundary
The bootstrap build applies `scripts/monaco_native_touch_scroll.mjs` to the
pinned ESM inputs. On mobile, the browser owns vertical panning; a spacer
tracks Monaco's visual scroll extent and carries both its text and its gutter.
Programmatic reveals still use Monaco's layout model. The extra layout nodes
are transparent to editor hit testing; the minimap stays outside the scroller.
Desktop also uses the native viewport for ordinary vertical wheel scrolling.
The inline-diff gutter source is in fork commit `99c21af`; the mobile
selection-handle integration is in touch-selection commit `a8530ea`.

The committed deployed ESM tree is
`app/static/vendor/monaco-editor-core/esm/`. Its patched VS Code source checkout
is user-local at `worktrees/vscode-te2-diff`, shallow-cloned from
`https://github.com/mrsurge/vscode-te2-diff.git`, branch
`te2/pinned-baseline-diff` (baseline `f2d5196`). The nested checkout is not shipped
or tracked by TE2. Do not treat source-map paths as dependency discovery.

When an approved external publication is available, copy its verified ESM output
into the committed vendor tree, rebuild `node scripts/build_monaco_bootstrap_bundle.mjs`
from the TE2 root, then rebuild Code TE2 with `node build.mjs`. Native clients
require an explicit asset OTA before live validation; reload alone is insufficient.

In inline mode the original editor is hidden at zero width, retains its model
and layout, and does not participate in vertical scroll synchronization. Both
line-number columns belong to the modified editor's margin. The diff mapping
supplies original numbers for document rows; deleted blocks supply their own
original numbers using the block renderer's wrap counts. Side-by-side mode
retains its two editors and synchronized scrolling.

The hidden original editor deliberately has wrapping disabled. Diff alignment zones mirror the modified editor's
wrapped line heights. Inlay hints can change those heights without changing the
wrapping column or textual diff; the fork now observes injected-text changes on
both current models and coalesces alignment updates after view-model processing.
Model replacement clears old listeners, and disposal cancels queued work.
Do not enable wrapping on the hidden original editor to size the visible gutter.

Reproduction/source patch and browser regression test are preserved in
`docs/apps/client_runtime_polish/monaco-inline-gutter.patch`. Apply to the nested
baseline, install root and `build/` locked npm dependencies with `npm ci --ignore-scripts`,
run `node node_modules/gulp/bin/gulp.js editor-distro`, then
`node test/te2/inline-diff-injected-text.mjs` (Chrome path configurable with
`CHROME_BIN`). The test checks hint add/remove wrapping and detached-model
listener cleanup. The old vendor failed with modified line 3 at 120px and original
at 40px; the patched build aligns all four tested transitions. Only the generated
alignment module and map are published for this fix; unrelated ESM is retained.
Fork source/test commit: `4fe94d7` on `te2/pinned-baseline-diff`; user live
acceptance confirmed after the frontend rebuild.

### Common failure mode: inline editor boot is blank but worker is running
Symptom:
- The host page loads, but `#editor-frame` stays blank or the inline Monaco boot falls back to an error panel.

Cause:
- Required Monaco build artifacts or the built host bundle were missing, so the host could not complete inline editor boot.

Fix:
- Verify the committed ESM tree and rebuild `app/apps/code_te2` with
  `node build.mjs`. Restart only the relevant app worker when approved, then
  hard refresh.

---

## 8) UI "knobs" (what you can safely tune)

Fresh editor preferences use `github-dark-default`; missing or unavailable theme
values fall back to that same packaged theme. The old `cm6-dark` seed migrates
once, while explicit registered themes remain authoritative. Baseline debounce
dependencies must wrap `window.setTimeout` and `window.clearTimeout`. Passing
native methods unbound through an options object changes their receiver and can
throw `Illegal invocation`, leaving enabled inline diff preferences stranded in
a plain editor.

### Preferences -> Monaco options mapping
The inline editor runtime builds Monaco options from SSOT preferences (`buildMonacoOptionsFromPrefs()`):
- line numbers
- word wrap
- minimap on/off (but forced off in Git diff mode)
- indent guides
- auto closing brackets
- autocompletion toggles (`quickSuggestions`, `suggestOnTriggerCharacters`, etc.)
- font scale -> `fontSize`
- font family (default `JetBrains Mono Nerd`)
- font ligatures (`fontLigatures` enabled by default for the local Nerd Font)
- theme (Monaco base: `vs` / `vs-dark`, plus catalogued GitHub and installed VSIX themes)
  - `github-dark`
  - `github-dark-default` (fresh-install and invalid-selection fallback)
  - `github-light-default` (preferred)
  - `github-light`
  - the nine vendored GitHub themes under
    `monaco_editor/themes/vendored/github/`
  - installed Code Server theme contributions, with `ext:` catalog IDs
  - `te2-vs-dark`, used only for the diff-scoped dark presentation

The catalog supplies the resource URL for both built-in and installed themes.
Built-in JSON remains on the native OTA/APK-intercepted asset path; installed
theme JSON is resolved from the registered extension directory. Both feed the
same converter and Monaco/TextMate theme application path.
The catalog's `uiTheme` also supplies the Monaco base (`vs`, `vs-dark`,
`hc-black`, or `hc-light`) for both sources; the static JSON need not duplicate
extension-manifest metadata.

`cursorStyle` is a validated `PreferencesStore` value. The Editor Settings selector maps `line`, `block`, and `block-outline` directly to Monaco and the preference projection updates live working editor surfaces; invalid persisted values migrate to `line`.

### Diff mode behavior

Explorer push completion is backend-owned. The worker-lifetime
`worker_services/git_push_completion.py` listener consumes successful typed
`GitJobProgress` pipe notifications independently of Explorer socket lifetimes.
It invalidates the originating repository/workspace Git cache, then uses the
existing scheduled snapshot -> `GitSnapshotChanged` projection with
`require_connection=False`. Workspace root and project generation come from the
completed job, not the currently focused client. Late inactive/stale results
invalidate their original cache but do not publish into another project.
Progress/failed/cancelled jobs do not trigger this success refresh. The bridge
filters before posting onto the worker loop and is removed/fenced on shutdown.
Frontend push success retains its toast but no longer requests Explorer refresh;
pull/clone behavior is unchanged. This covers Code TE2's pipe-backed push jobs,
not an arbitrary external shell's `git push` or worker-process crash recovery.

- `git.diffBase.updated` starts visible By changes enumeration immediately from
  the persisted selection. Each selection fact carries an opaque
  `selectionRevision`, echoed in its completion snapshot. The frontend skips
  only a matching `selectionOnly` snapshot after it has initiated that search;
  actual worktree/index snapshots still refresh, even with the same selection.
  Snapshot application itself remains presentation-only. Overlay open and paging
  are unchanged. Pending worktree invalidations survive coalescing with selection.
  The Python selector handler only validates/persists and publishes
  `GitDiffBaseChanged`; its render-state projector owns cache invalidation and
  scheduled Git refresh. A direct handler broadcast duplicates that fact path,
  especially when HEAD computation finishes before the scheduled refresh.
- `worker_services/latest_projection.py` bounds each scheduled projection to one
  running read and the latest pending callback. Baseline and Git-decoration
  runners are independent; comparison/snapshot subscribers return after
  scheduling, so native reads no longer hold the serial fact dispatcher. Running
  thread-backed work is not cancelled on supersession: validity callbacks stop
  obsolete publication after awaits. Project-generation and selected-ref checks
  remain in force. Selection snapshots do not schedule a second baseline pass.
  Workspace-file facts use the existing GitSnapshotRequested owner rather than
  two separately timed refresh queues. This does not parallelize mutation facts.

- By changes file headers use the same `src/explorer/tree/restore-action.ts`
  guarded whole-file Restore flow as tree menus. Hunk header buttons toggle
  their bodies without navigation; the complete expandable file header likewise
  toggles only, including padding outside its title button. Bodyless previews
  still open the file. MRU outlines enclose the complete file group, while other
  expanded files use a fainter outline. Contents and Changes share dark chrome;
  file/hunk rows share compact geometry and right-aligned Restore controls.
  Split path prefixes are muted without dimming the basename. Unstage is shown
  whenever actual index state contains any staged changes (including partial
  staging), using the existing Explorer Git lane and HEAD mutation guards.
  Unpaired added/deleted lines receive full changed-text emphasis; replacements
  retain word-level emphasis and syntax highlighting.
  Contents file headers dock only for groups with at least three displayed hits.
  Changes file headers dock at the results viewport top; hunk headers dock below
  the 34px file row and push off at the end of their own hunk. File boundaries
  release the whole stack. Native CSS sticky retains the original controls and
  handlers; `overflow: clip` avoids an intermediate scrolling ancestor. Group
  outlines follow the remaining body; docked headers have no bottom outline.
  This is independent of the source-tree sticky-scope projection and requires
  no clones, scroll-time DOM reconstruction, or backend state.
  Each hunk initially displays at most 50 lines
  including context; larger hunks offer a dark fade/blind control to snap fully
  open or retract. This is visual clipping, not backend truncation or deferred
  diff construction. Expansion lives only in the rendered DOM; progressive
  appends preserve existing groups, while fresh results recreate controls.
  Restore, collapse, and blind clicks never initiate file navigation. Error
  notices and file summaries remain outside collapsed hunk bodies.
- Git diff mode uses Monaco DiffEditor in inline mode (not side-by-side).
- Draft-versus-disk uses the inline DiffEditor with disk as its original model.
  Existing draft annotations still style the stock inline view where applicable.
- Minimap is forced off in diff mode to avoid layout artifacts.
- File switches clear the previous diff pair, complete the visible Monaco open,
  then issue a non-blocking `editor.gitBaselines.get` request. Its returned
  mode-aware disk/selected-commit payload is applied only while its path is still active; original
  models are not retained as per-tab authority.
- `comparison_backend.py` materializes both request and Git-fact push baselines
  off the asyncio loop. Disk comparison performs no Git blob/commit reads;
  commit comparison resolves the shared history-store ref to an immutable hash
  before reading through the existing Rust `git.headBlob` `rev` parameter.
- Host comparison commands live in `host/comparison_actions_backend.py`, keeping
  baseline reads independent of editor runtime/preference dispatch. Outbound
  UI IPC encoding/emission lives in `ui_ipc/notifications.py`; `ui_ipc_ws.py`
  re-exports its emitter for existing callers. Editor runtime and preferences
  import the outbound module directly rather than the namespace request layer,
  avoiding a dependency cycle without changing routing or wire encoding.
- The far-left status control combines filename, mode, and the shared Explorer
  selector. `ui.host.comparison` is the host control lane; `GitDiffBaseChanged`
  and `GitSnapshotChanged` project updates without reopening the active file.
  Historical comparison selections are yellow in both selectors. This is a
  baseline selection, not checkout or replacement of the editable document.
- `comparisonMode` is a command, not a separate persisted preference. It updates
  the established `showInlineDiffs`/`showDraftDiffs` flags atomically; disk mode
  also sets `autoSave: false`. Drafts links apply disk mode before navigation.
- Editor comparison notifications fence older baselines by ref and monotonic
  revision; path and mode checks reject obsolete responses. By changes uses
  correlated, generation-fenced requests and refreshes on Git/selection facts.
- Historical candidates are the union of selected-tree-to-index deltas and
  current index/worktree status paths, not just HEAD dirty paths. Only these
  candidates undergo direct selected-tree-to-disk comparison, with literal
  pathspecs. The same visitor powers collected Explorer decorations and streamed
  By changes files; those consumers still schedule independently, without a
  shared cache or waiting for each other's full projection.
  Clean-against-HEAD files remain eligible;
  files equal to the selected baseline are excluded even when dirty against HEAD.
  HEAD retains its existing status semantics and result limits remain bounded.
- Diff editor children hide vertical scrollbar chrome but retain automatic
  10-pixel horizontal scrollbars for long lines.

Historical Explorer appearance is separate from actual Git safety state:

- `explorer/services/git_comparison.py` retains one project/ref comparison map.
  `runtime_notifications.py` resolves the selected immutable commit, enumerates
  through `git.worktreeChanges.get`, and aggregates both selected and actual
  ancestor decorations off-loop. Ref, refresh-revision, and supplied project
  generation fences reject obsolete results before cache/publication.
- `GitSnapshotChanged.decorations.statuses` stays actual HEAD/index status for
  existing consumers. `nodes` supplies selected-comparison appearance;
  `actualNodes` supplies independent action/warning metadata. Selection facts
  schedule the existing Git refresh; no polling is added. Directory hydration
  reads the comparison cache only. Historical files absent on disk remain in
  By changes rather than synthetic normal-tree entries.
- Enumeration is capped at 100,000 paths. Reaching that cap or failing to
  resolve the comparison publishes empty historical decorations plus an explicit
  `comparisonError` exposed on the tree; it never substitutes HEAD colors.
- File tabs retain actual colors. Host boot and file-tab decoration events carry
  `gitActual` for recent documents; active-file status shows separate modified
  and staged warnings only with a non-HEAD comparison selection. These derive from actual
  unstaged/untracked and staged lists, not drafts or historical appearance.
- Explorer warning spans use CSS-generated icons, keeping label text and
  canonical names clean, including sticky/compressed scopes.
  The selector gates their visibility through `explorer-historical-view`;
  returning to HEAD hides warnings without clearing underlying actual state.
- Only `source: explorer_tree` navigation can enable commit diff based on a
  cached historical path lookup. It performs no Git reads; explicit Drafts
  navigation retains its disk-diff choice.
- Historical stage/commit/reset are blocked at the UI/backend
  boundary, with a second canonical-selection check immediately before the
  off-loop mutation; these guards do not serialize external Git operations.
- `explorer.git.restore` uses prepare/unstage/apply phases and a required captured
  `projectPath`. `explorer/services/guarded_restore.py` owns up to 64 single-use
  five-minute confirmation tokens bound to client, project generation, path,
  comparison ref, immutable source, and draft revision. Rust
  `git.restore.preview` fingerprints HEAD/index/worktree and guarded restore
  checks that fingerprint again before writing, with index updates disabled.
  Staged files require explicit path-scoped unstaging followed by fresh restore
  confirmation. Missing source paths require explicit deletion confirmation.
- Restore confirmation explicitly includes draft discard. Clear only the
  confirmed draft state after Git succeeds; retain edits that arrive during the
  mutation and report that retention. `restore_activity.py` prevents the ordinary
  external-change watcher from independently clearing drafts during the owned
  operation; the existing save-SHA guard handles delayed self-write events.
  Backend document reload/close and `GitPathRestored` drive editor/WBA projection;
  `editorProjected` prevents Explorer from reloading an unrelated foreground.
  Accepted operations finish their projection even if the requesting socket
  disconnects. Directory relists remain project/generation fenced.
- A restored document that fails the existing editor admission policy closes
  its shared tab membership with an explicit result message; restoring other
  files does not attempt to load them into a foreground editor.
- Guarded restore initially supports repository-root projects and regular files
  up to 32 MiB; conflicts, symlinks, directories, and submodules fail closed.
  Rename paths are independent, not an automatic two-path operation. State
  checks cannot make the final write exclusive against arbitrary external Git
  or filesystem processes. Old clients must reload to obtain confirmation tokens.

### Z-index policy

- The inline Monaco editor host normally remains at `z-index: auto`.
- The primary editor container and frame use visible outer overflow so Monaco's own overflow widgets and managed context-view tooltips can cross the inactive toolbar and file-tab rows. Monaco's internal overflow guard still clips editor text, canvas, and scrolling content.
- Monaco content and glyph hovers share TE2's `z-index: 300` widget tier with the Find widget. Managed tooltips retain Monaco's higher internal context-view layer.
- An opened host dropdown or modal, a body-owned tab/editor/Explorer context menu, or an opened mobile Explorer/Sidebar gives the complete editor container a local `z-index: 0` stacking context. This places every Monaco popup below the active host surface without focus listeners; desktop tiled side panels do not trigger that isolation.
- Editor-container root viewport clipping remains intentional at the application shell boundary.

---

## 9) Debugging checklist (what to verify first)

### 1) Transport is correct (no reconnect loops)
- Confirm Rust framework Socket.IO route proxy:
  `framework/rust/crates/te2-server/src/sio_proxy.rs`.
- Confirm file_editor route config: `app/apps/code_te2/sio_service.json`.
- Confirm `framework/native_editor_worker/src/web.rs` maps `/socket.io` and
  `/editor_ws/socket.io`, `/explorer_ws/socket.io`, `/ui_ipc_ws/socket.io`,
  `/terminal_ws/socket.io` aliases to its single Socketioxide gateway.
- Editor RPC: canonical path `/api/app/code_te2/socket.io`, alias `/editor_ws/socket.io`, namespace `/rpc/editor`.
- Explorer RPC: canonical path `/api/app/code_te2/socket.io`, alias `/explorer_ws/socket.io`, namespace `/rpc/explorer`.
- UI IPC: canonical path `/api/app/code_te2/socket.io`, alias `/ui_ipc_ws/socket.io`, namespace `/ui_ipc`.
- Terminal: canonical path `/api/app/code_te2/socket.io`, alias `/terminal_ws/socket.io`, namespace `/terminal`.
- WBA: canonical path `/api/app/code_te2/services/wba/socket.io`, alias `/wba_ws/socket.io`, namespace `/wba`.

### 2) Inline editor boot completes
- The host boot path is `template.html` -> `main.ts` -> `static/dist/host.js` -> `bootInlineEditorHost(...)` -> `inline_host.ts` -> `m_editor_app.ts`.
- If the editor surface stays blank, inspect:
  - `static/dist/host.js` load/boot
  - Monaco ESM asset freshness under `static/vendor/monaco-editor-core/esm/`
  - worker stderr for boot-snapshot / adapter bootstrap failures
  - browser console for `[inline_monaco] boot failed`

### 3) SSOT is present
- `GET /api/app/code_te2/state` returns:
  - `activeProject`, `preferences`, `lastFile`, etc.

### 4) Open path convergence
- `editor.open` / `editor.jumpToLine` should update only the originating stable-client foreground, retain shared membership, and result in typed `/rpc/editor` file-open notifications in that client's exact room.

### 5) Draft persistence and live indicators
- `editor.mirror.publish` should produce a cached draft entry (project sidecar).
- `editor.save` should clear the draft and write disk.
- On save, the server broadcasts clean cache/draft state; the inline editor runtime must refresh git baselines so the inline git diff view updates.
- On edit, mirror publication emits dirty cache state and triggers Explorer draft decorations/review entries.

### 6) Cross-process consistency
- If drafts appear empty in the review panel, verify `sidecar.reload()` is called before reads.
- If Explorer shows stale hasDraft icons, verify `DraftIndexSidecar` is being updated by `upsert_cached_document`.
- Editor and Explorer namespaces must run on the same shared worker Socket.IO server, not on separate main-process servers.

---

---

## 11) Monaco language backend modes and ownership

### Mode boundary

Code TE2 has two mutually exclusive language backends selected by the persisted
`webWorkersEnabled` preference:

- **Code Server mode** (the default) loads Monaco editor core without Monaco's
  basic/rich language contributions. It opens the direct strict-MessagePack
  `/wba` lane, obtains language/provider metadata from the WBA, installs client-
  side TextMate tokenization from the backend extension-registry projection, and
  registers WBA-backed Monaco providers.
- **Web Worker mode** lazy-loads Monaco's basic/rich language contributions and
  language workers. It does not open or probe the WBA, install the WBA language
  catalog, or register WBA-backed providers.

The modes must not be blended. Code Server mode must not register Monaco worker
providers and then remove them through private Monaco registries. Worker mode
must not quietly fall back to Code Server. Switching into Worker mode stops the
live WBA and Code Server shells but preserves the pinned managed installation
under `$TE2_DATA_HOME/code_server/4.130.0`; changing runtime mode must never
turn into a 709 MiB uninstall. The app-worker eager-start hook also honors the
persisted Worker-mode selection.

Before presenting an install choice, host boot performs a fresh backend
prerequisite read when its first snapshot reported the managed runtime missing.
This closes the cross-view install/reload race: an installation and shells that
became ready after the first snapshot are adopted instead of prompting again.

Startup separates document display from intelligence: host boot observes WBA
readiness without awaiting it before mounting Monaco, and Monaco announces
editor-ready without awaiting the language catalog. Existing baton/connect replay
opens the current model and enriches language/providers when WBA becomes ready.
Worker startup primes both code-server and WBA before a browser request is needed;
it still respects Worker mode and never installs a missing runtime implicitly.
Each shell manager serializes ensure/adopt/spawn operations. Registry/config
preparation runs off-loop but completes before its corresponding process starts.
Both managed shellspecs pass an absolute private `NODE_COMPILE_CACHE` directory
under `$TE2_CACHE_HOME/node_compile/<service>` (code-server/workbench-adapter).
Cache failure is nonfatal; Node handles version-specific entries, and Bun is not
claimed to support this Node feature. This does not change managed executable
selection or require Electron to forward environment variables to a remote host.

### Generic WBA language path

WBA startup/control does not use the retired Python
`/workbench_adapter/{discover,start,attach,status,cmd}` or
`/workbench/extensions/enabled` HTTP routes. Worker lifecycle and boot-snapshot
RPC use the shared intelligence primer; the adapter's existing shell manager
owns process/pipe control and browsers use direct `/wba` RPC. The removed router
had no active callers. Sidecar extension-list data/accessors remain intact; this
cleanup does not change extension activation policy or startup ordering.

The Code Server path is data-driven:

1. The WBA publishes language, language-configuration, theme, and provider-
   registration metadata from the installed built-in and user
   extensions. Contributions with the same language ID are composed rather
   than replaced: file-association arrays are unioned, higher-priority user
   metadata wins where it is present, and language configuration changes owner
   only when that contribution supplied readable configuration content. A
   partial user declaration therefore cannot erase the built-in bracket,
   auto-closing, or indentation rules.
2. The inline editor registers the contributed language IDs and applies the
   contributed language configuration.
3. `extension_registry.py` persists complete built-in/user TextMate contribution
   descriptors and one deterministic projection revision during its normal scan.
   `editor_textmate_runtime.ts` requests that catalog through typed editor RPC,
   selects the first contribution for a language, lazily requests its body and
   any referenced/injected grammar bodies under the same revision, and installs
   it using the vendored TextMate and
   Oniguruma runtimes.
4. Provider registration events and reconnect snapshots install one stable
   Monaco bridge per advertised language and feature. There are no JavaScript,
   HTML, CSS, or other language-specific routing branches.

Active grammar discovery/content travels over `/rpc/editor` as
`editor.textmate.catalog.get` / bounded `editor.textmate.grammars.get` batches;
the single-body `editor.textmate.grammar.get` remains available to editor RPC
callers. There is no WBA or
HTTP fallback. The obsolete WBA grammar aliases, handlers and duplicate scanner
are removed. Catalog metadata is available from persisted registry state before
WBA connects. Grammar bodies remain backend-owned lazy reads and are bounded to
4 MiB. Each body read verifies the exact projection revision, managed extension
root, relative path, recorded size and mtime. Install/update/uninstall scans publish
a revision fact; editors atomically dispose stale token providers and rebuild only
the active language without taking focus. Batch reads share one registry/root
snapshot, cap at 16 unique IDs and 8 MiB of returned bodies, and isolate per-ID
resource errors. The client coalesces at most two in-flight batches and retains
successful raw bodies for its current page and revision; failed dependencies do
not enter the cache. A failed dependency load discards the partial TextMate
factory so a later open retries only missing bodies. Oniguruma initialization is
shared across those retries. No grammar-body cache survives a page reload.
The separate HTTP resource boundary in
`monaco_editor/editor_asset_routes.py` serves `/ui/monaco_editor/textmate/onig.wasm`,
Monaco ESM/language assets and theme JSON, retaining native OTA/APK interception
and CSS-module shim behavior. `editor_backend.py` owns no HTTP routes or web
framework imports. The obsolete refresh-diffs/jump/search/debug-state HTTP
controls are removed; host/editor RPC and notifications own active controls.
`http_app.py` composes these Starlette resource routes into the native ASGI app
exported by `main.py`; no FastAPI/Pydantic imports are needed for this assembly.

Document highlights use `$provideDocumentHighlights` and back Monaco's
cursor-occurrence highlighting. Definitions, references, and implementations
use their public Monaco provider APIs. Call hierarchy remains on the existing
Code Inspector path because Monaco's public `languages` API does not expose a
call-hierarchy registration surface.

### Bootstrap and validation

`scripts/build_monaco_bootstrap_bundle.mjs` builds the shared Monaco bootstrap.
Its contribution imports are lazy and execute only for Web Worker mode. The
inline editor itself remains part of the single `static/dist/host.js` bundle;
it has no separate editor document or frontend bundle.

For Code TE2 frontend changes, run:

```bash
cd app/apps/code_te2
npm run typecheck
node build.mjs
node --test tests/*.test.mjs
```

When the Monaco bootstrap source changes, also run:

```bash
node scripts/build_monaco_bootstrap_bundle.mjs
```

## 12) Draft deletion widgets ordering (Git diff + Draft diff together)

### The “3-row” mental model (recommended)
When both Git diff and Draft diff are enabled, the intended visual model is:
- Git baseline row (HEAD)
- Current disk/SSOT row
- Draft-applied row (what you’ll save)

### Ordering invariant (important)
In unified inline Git diff mode, Git deletions are rendered using Monaco **view zones**.
Our draft deletion widgets are also view zones.

To keep the UI readable:
- Draft deletion zones must render **below** Git deletion zones.

### Implementation note
We re-append the draft zones after Git diff updates by:
- installing a `onDidChangeViewZones` hook on the DiffEditor’s **modified** editor
- re-applying the last computed draft zones after Git diff inserts/removes its own view zones

Primary implementation lives in:
- `app/apps/code_te2/monaco_editor/m_editor_app.ts`
  - `_installDraftZoneOrderingHook()`
  - `applyDraftZones(...)`
  - `reapplyDraftZones()`

---

## 13) Diff and draft stability invariants

### Project save-mode ownership and switching

`ProjectSidecar.autosave` owns `{enabled, revision}`. PreferencesStore projects
it as `autoSave`, `autosaveProject`, and `autosaveRevision`; legacy global
`editor.autoSave` is not runtime authority. Missing project choices default to
Draft Mode. `project_autosave.py` owns the consent-bound Save All / Discard All /
Cancel transition. A short-lived one-use receipt pins project generation, mode
revision, draft watermark/content and exact connected-editor snapshots. Supporting
editors acknowledge a temporary read-only pause before confirmation is applied.
Pause/release are transient configuration changes and must not publish persisted
`readOnly` preferences. Snapshot responses complete an outstanding backend
operation, so they use the existing reliable, disconnect-fenced publisher rather
than volatile notifications. They are never replayed across disconnect.
New/changed clients, content, project or mode invalidate consent. Exact confirmed
drafts alone are evicted; multi-file writes are sequential and report partial
completion rather than pretending rollback or retrying uncertain operations.

`project_autosave_runtime.py` owns normal autosave scheduling by project and file,
not by whichever tab is active when a browser timer fires. Existing persisted
full-model mirrors are pending-write safety buffers. Coalescing happens only
before write admission. The existing guarded atomic writer preserves disk-base,
Unicode/newline and mode semantics. Newer text received during a write remains
pending with its base advanced; hash-conditional mirrors update matching clients.
Bounded own-write ancestry repairs delayed mirror bases only with matching
mode/generation and exact disk proof, never for unrelated external changes.
Failure retains recoverable content, stops automatic admission for that mode
revision and projects Draft Mode. There is no uncertain-write replay.

Manual Save, autosave and enabling-mode Save All share `write_editor_file` in
`save_service.py`. It fences the existing external-file watcher while the atomic
write runs off-loop, then registers the exact committed content SHA before
releasing that fence. Matching watcher notifications (including duplicates) do
not emit `editor:open` or recreate Monaco models. The bounded last-own-write map
retains 512 paths; a different observed disk SHA invalidates that path's receipt
and follows normal external-change handling. This watcher receipt is separate
from the autosave ancestry used to rebase delayed mirrors. Same-content save
mirrors remain metadata-only; cursor/selection restoration is not a workaround
for redundant model reopening.

Project switching flushes the old autosave project's pending buffers before
changing roots, retaining the editor pause through the handoff. A conflict stops
the switch; Draft Mode switches do not save drafts. Accepted saves, mode changes
and project switches use the same worker-owned admission fences. Destination
preferences are restored from its sidecar; host/editor preference projections
reject another project or older mode revision. On first worker-owned sidecar
adoption, interrupted autosave buffers recover in Draft Mode without automatic
save/discard. Standalone projection reads and normal reloads do not change modes.

Activation requires matching Code TE2 Python/mypyc and host assets. No framework
protocol, Android binary or WBA implementation change is needed for this slice.

Inline Git and draft-diff presentation must preserve cursor stability under
autosave and EOF edits:

- Projection gates use `te2AutosaveMode`; autosave takes the normal diff
  recompute path instead of draft-projection machinery.
- EOF range mappings absorb the trailing-line boundary rather than depending on
  an assertion or a deletion widget.
- Switching from autosave to draft mode snapshots current model content as the
  draft baseline.
- Mirror-originated cache updates suppress autosave so a second client does not
  create an echo loop.

The current runtime is split across the editor diff and baseline modules, rather
than the historic line locations in `m_editor_app.ts`. Frontend behavior is
the validation target: rapid typing must not reset the model, move the cursor,
or reapply a stale baseline.

## 14) Workbench Adapter and Extension-Host Protocol

### Optional Copilot ghost text and next edits

**Editor → Copilot Suggestions** (also a Monaco command and
Ctrl/Cmd+Alt+G) starts the standalone GitHub Copilot Language Server on demand.
It is separate from code-server's extension-host providers. If the private
runtime is missing, a manual toggle offers **Install** or **Cancel**. Silent
restore never installs or prompts. If signed out, the editor offers a device-code modal;
the language server owns the credentials. Regular suggestions remain on until
authorization is confirmed. Cancel closes the pending session. Turning off
suggestions does not sign out; the separate Sign Out action can affect other
windows sharing the backend account. The Editor menu starts with a neutral
GitHub Copilot Account action and rechecks authorization before offering
sign-out. An unavailable adapter is not evidence of sign-in or sign-out.
Remember suggestion mode defaults to on
per client, separately for each editor. Restore checks authorization silently.

Monaco shows the inline toolbar on hover on desktop and automatically with
ghost text on mobile. When there is no ordinary completion, WBA can request
`textDocument/copilotInlineEdit`. Only edits targeting the current URI and
version reach Monaco's gutter and Tab-to-jump controls.
WBA includes up to 16 nearby error and warning diagnostics in next-edit
requests only, when the active file's text matches its registered document
and the diagnostic snapshot is current. Messages, ranges, sources and codes
can therefore reach Copilot. Mobile Tab sends the same keystroke as desktop:
Monaco decides whether to jump, accept, or perform normal Tab handling.

The editor backend installs `@github/copilot-language-server` 1.580.1 under
`$TE2_DATA_HOME/copilot/1.580.1` (normally `~/.local/share/te2/copilot/1.580.1`).
It uses the shared Node/npm resolver and packaged lockfiles, disables npm
lifecycle scripts and verifies the staged server before publishing it. Termux
ARM64 also needs system `rg` (install `ripgrep`); provisioning supplies and
loads the Parcel 2.6.0 Android watcher, and WBA passes the ripgrep override
only to the Copilot process. No global npm installation is used or modified.
For development WBA accepts an explicit absolute `TE2_COPILOT_SERVER` path
to `dist/language-server.js` and an optional absolute `TE2_COPILOT_NODE` path.
After authorization, inline requests can send the current unsaved document
snapshot to GitHub Copilot. Other documents are not mirrored to that process.

The workbench adapter is the headless VS Code client between the direct editor
lane and the remote code-server extension host. Editable sources are
`workbench_protocol_proxy/node_workbench_adapter/src/server/server.ts` and
`src/client/workbench-client.ts`; framework shells execute their `dist/`
output. The adapter is not a replacement app SSOT.

### Transport and ownership

- The inline editor uses strict MessagePack JSON-RPC on the public
  `/api/app/code_te2/services/wba/socket.io` path and `/wba` namespace for
  `vscode.openFile`, hover, symbols, changes, provider events, and diagnostics.
- Backend lifecycle/control work uses the pipe protocol
  (`<<<RPC>>>` replies and `<<<PUSH>>>` facts). The local HTTP `/cmd`
  endpoint remains a control compatibility surface, not the editor hot path.
- WBA tracks one shared extension-host document per URI and projects a synthetic
  editor facade per stable client. Client role is established by the app editor
  and UI IPC lanes; WBA document membership remains role-neutral.

### Extension-host invariants

- Builtin loading filters problematic wildcard-activating non-language
  extensions while retaining user extensions, language/grammar/theme
  contributions, language-feature extensions, and
  `vscode.configuration-editing`.
- Bootstrap uses `onLanguage`; a file open adds `onLanguage:<languageId>`.
  Do not emit wildcard activation.
- Extension-host replies must use the expected typed value. In particular:
  storage receives `{}`, tools receives `[]`, initial state is focused and
  active, workspace trust is granted, output registration receives a string
  channel id, file search receives bounded URI results, text search receives
  `null`, and commands may use an empty acknowledgement.
- The client derives a language id from the path when an open request does not
  provide one, preserving distinct JavaScript and TypeScript activation.

### Validation and source inspection

Validate language behavior as a feature set, not merely an installed extension:
open, symbols, hover, and diagnostics for Python, TypeScript/JavaScript, C++,
and Rust as applicable. The sprint plan is
`MONACO_WORKBENCH_SPRINT_PLAN.md`; this document owns architecture and protocol
facts.

When inspecting an intentionally targeted bundle, keep the operation
stream-only, for example `prettier <file> 2>/dev/null | nl -ba | rg`. The
repository policy is **Search Discipline** in `AGENTS.md`; annotations live at
`app/CTAG-ANNOTATIONS.md`. Do not infer a local worktree from source-map
paths embedded in a vendored bundle.

## 15) Breadcrumb navigation

Breadcrumbs are implemented as a TE2-native plain-DOM bar. `inline_host.ts`
injects `#te2-breadcrumbs`; `editor_breadcrumb_runtime.ts` renders path and
symbol state. Path clicks use `editor.breadcrumb.navigate`; symbol clicks
navigate within the active model. Only the deployed stylesheet from the
vendored Monaco tree is used. The former external-worktree extraction and
build plan is not a current dependency.

## 19) File watcher pipeline — triple fallback

### Architecture
Code TE2 relies primarily on code-server's native watcher/IPC path, with fallback support for inotify-limit raising, optional watchexec polling, and manual refresh.

### Pipeline

```text
code-server parcel watcher detects disk change
  -> remoteFilesystem IPC channel fires EventFire (ResponseType 204)
  -> src/client/workbench-client.ts onEvent({type: "watcher/fileChanges", changes: [...]})
  -> wba_event_bridge.py handles watcher/fileChanges and watcher/enospc
  -> workspace_events.py publishes normalized file-change events
  -> Explorer watcher handlers update backend-owned tree/decorations state
  -> Explorer emits typed state notifications to the frontend
```

### Triple fallback modes
1. Native code-server watcher path.
2. Raise inotify limits when the environment allows it.
3. `watchexec --poll -- cat` framework-shell fallback.
4. None/manual refresh when watcher support is unavailable.

### watchexec framework shell
- Shellspec: `app/apps/code_te2/shellspec/watchexec.yaml`
- Poll mode is declared as `watchexec-poll`.
- Watchexec is a fallback watcher source; it is not the primary code-server IPC watcher path.

### Key files
- `app/apps/code_te2/workbench_protocol_proxy/node_workbench_adapter/src/src/client/workbench-client.ts`: receives code-server watcher events.
- `app/apps/code_te2/wba_event_bridge.py`: handles `watcher/enospc` and `watcher/fileChanges` events from WBA.
- `app/apps/code_te2/workspace_events.py`: publishes normalized file-change events and calls `handle_external_file_change`.
- `app/apps/code_te2/watchexec_shell_manager.py`: fallback watchexec shell manager.
- `app/apps/code_te2/shellspec/watchexec.yaml`: fallback shellspec.
- `app/apps/code_te2/explorer/handlers/watcher.py`: Explorer watcher integration.
- `app/apps/code_te2/main_page/frontend/ui/watcher-settings.ts`: watcher settings UI wiring.

### External edit detection (watcher -> editor pipeline)
- Watcher events enter through `wba_event_bridge.py` / `workspace_events.py`.
- The backend checks whether a changed/created/deleted path affects the active file and then notifies the editor lane through backend hooks.
- Explorer updates are model/state notifications; the frontend should render the state it receives, not rediscover filesystem or Git facts itself.

### VS Code watcher settings sync (dual-watcher suppression)
The WBA/code-server side remains the primary watcher source. TE2 fallback watcher settings should avoid running a duplicate expensive watcher unless the native watcher path is unavailable or explicitly degraded.

Code Server's settings-file synchronization and WBA's management-IPC recursive
watch are separate consumers. WBA resolves its `excludes` from the existing
configuration projection for every subscription/restart: VS Code resource
defaults, User, then workspace boolean overrides, with Git lock suppression
retained. Writing settings.json alone does not configure that explicit watch.
Regression: `tests/watcher_exclusions.test.mjs` in Code TE2.

---

## 20) Cursor stability and published Monaco artifacts

Autosave and Git/draft diff must not reset a model or move the cursor while a
user types. The inline runtime debounces mirror and Git-baseline work, ignores
stale path/revision results, and delays baseline application during active
typing. Published Monaco diff logic additionally honors `te2AutosaveMode`.

The deployed ESM tree is the only in-repository source for its patched Monaco
behavior. Copy an approved external publication **into** its contents, never as
a nested `esm/esm` directory, then rebuild `static/dist/host.js`. No local
VS Code worktree is required or documented here.

## 21) UI IPC — Backend-mediated app UI facts

### Problem

The editor, host/main page, Explorer, sidebar, and terminal surfaces remain separate authority domains. When one surface needs another surface to act, the request must travel through its own backend lane and then through a target backend hook/service. UI IPC is the host/main-page app lane for typed facts and low-frequency host coordination; it is not a frontend-to-frontend event bus.

### Architecture

`/ui_ipc` is a Socket.IO namespace on the shared app Socket.IO path. It uses strict `msgpack-v1` JSON-RPC payloads and backend dispatch in Python.

```text
Host/main page frontend
  -> /ui_ipc msgpack-v1 JSON-RPC
  -> native rpc_codec.rs validates MessagePack; PyO3 carries original bytes plus native socket context
  -> network_rpc_ingress.py decodes the body, then the existing namespace owner
  -> ui_ipc_ws.py validates the JSON-RPC envelope
  -> ui_ipc.rpc_contract dispatch method
  -> backend hook/service
  -> target surface notification when needed
```

### Current responsibilities

| Area | Contract |
|---|---|
| Host/main page boot/readiness | Backend-owned boot snapshots and adapter-state facts. |
| Native/Android IME focus hints | Typed focus/blur facts on `/ui_ipc`; Android consumes strict msgpack-v1, not raw JSON `ui_event`. |
| Secondary-editor close | `ui.host.clientForeground.clear` accepts only the authenticated secondary browser client, clears that exact foreground, and requests an exact-client editor SSOT projection. |
| Cross-surface actions | Frontend -> own backend -> target backend hook/service -> target notification. |
| Metrics | `CODE_TE2_RPC_CODEC_METRICS=1` enables default-off native codec metadata on stderr; stdout remains the framework pipe. |

### Key files

- `app/apps/code_te2/ui_ipc/ui_ipc_ws.py` — `/ui_ipc` domain namespace, JSON-RPC parsing, dispatch.
- `app/apps/code_te2/ui_ipc/rpc_contract.py` — Python UI IPC method/notification contract.
- `app/apps/code_te2/src/ui_ipc/rpc_contract.ts` — TypeScript UI IPC contract.
- `app/apps/code_te2/main_page/frontend/connections/ui-ipc-rpc.ts` — browser `/ui_ipc` JSON-RPC connection.
- `app/apps/code_te2/main_page/frontend/connections/ui-ipc.ts` — host/main-page UI IPC fact handling.
- `app/apps/code_te2/frontend_rpc_codec.py` — codec auth negotiation only; no Python wire codec.
- `framework/native_editor_worker/src/rpc_codec.rs` — bounded MessagePack decode/encode for the three frontend RPC lanes. No JSON fallback; one value per payload, string-key DTO maps, no extension/reserved markers. Bad wire payloads retain `-32700`; Python domain-envelope validation retains `-32600`.
- `app/apps/code_te2/sio_service.json` — route proxy declaration for canonical app Socket.IO path and legacy alias.

### Extending

To add a new UI IPC operation:
1. Add the method/notification to `ui_ipc/rpc_contract.py` and `src/ui_ipc/rpc_contract.ts`.
2. Add the backend dispatch/hook in `ui_ipc/ui_ipc_ws.py` or the appropriate backend service.
3. Emit a target-surface notification from that target backend when another surface needs to react.
4. Do not add raw `ui_event` relays or synthetic DOM-event bridges.

Browser UI IPC sessions carry the same validated stable client identity and
`clientRole` as the editor lane. A host action must not forge a client id or
clear a primary foreground on behalf of a secondary presentation.

---

## 22) Extension configuration and settings

The WBA initializes extension configuration from three effective scopes:

1. extension `contributes.configuration.properties` defaults;
2. Code TE2 User settings; and
3. the active project `.vscode/settings.json`.

`src/client/workbench-client.ts` scans every extension contribution, nests each
declared default into `IConfigurationInitData.defaults`, and publishes
`` plus ``. This removes
per-extension hardcoding while retaining normal VS Code precedence.

### User and Workspace authority

The Languages & Extensions UI exposes only these scopes:

- **User**: registry-v2 `user_settings`, atomically materialized with TE2 gates
  at `/code_te2/code_server/User/settings.json` and sent as
  `userRemote`.
- **Workspace**: `<projectRoot>/.vscode/settings.json`, sent as both
  `workspace` and `folders[0]`.

The schema form and JSON editor are two views of the same scope; neither creates
a third settings store. WBA leaves application, policy, user-local, and profile
sections empty. Workspace settings override User values, while language servers
can still apply their own on-disk project-configuration precedence.

`rebuild_settings_gate()` writes the User file atomically: generated global
and language gates, existing framework watcher exclusions, then user-owned
settings with the last value winning. Registry-v1 values migrate once into
`user_settings`.

### Key files

| File | Role |
|---|---|
| `extension_registry.py` | Registry settings, migration, and User-file materialization. |
| `explorer/handlers/extensions.py` | User and Workspace settings RPC handlers. |
| `src/client/configuration.ts` | WBA configuration-model conversion. |
| `main_page/frontend/ui/settings-*.ts` | Scope-aware JSON and schema presentation. |

## 23) Semantic tokens and TextMate tokenization

### Revision-scoped grammar preparation

Generic-browser asset delivery supports negotiated gzip in the framework and
native worker HTTP asset handlers. The shared `framework/asset_gzip.rs` policy
requires an explicit asset response marker and successful compressible GET;
ranges/HEAD, encoded responses and application transports bypass it. Preserve
Accept-Encoding and Origin `Vary` fields together. This is server-side delivery,
not a change to native APK/OTA asset formats; browsers decompress automatically.

Before constructing a tokenizer, the editor requests `editor.textmate.closure.get`
on its own editor RPC lane with the factory-selected root scope, catalog revision
and cached grammar IDs. Code TE2 resolves reachable rules/injections from installed
grammar resources, retaining registry revision, allowed-root and size/mtime guards.
This is dependency preparation, not WBA tokenization or a WBA-readiness dependency.
The browser remains the grammar parser/tokenizer through TextMate and Oniguruma.

Production requests set `metadataOnly: true`: the compact reply carries selected
IDs and SHA-256 fingerprints, not the multi-megabyte bodies. The local asset
`monaco_editor/textmate/markdown-cache.json` contains the built-in Markdown family;
Shared SHA-256 verification checks each body once, then matching ID/hash pairs seed the existing
revision-scoped cache. Native clients use `editor.textmate.chunk.get` for changed
grammars or missing seeds, with two streams and 64 KiB UTF-8 per reply. Generic
browsers instead GET `/api/app/code_te2/textmate/grammar` with logical ID, revision
and optional expected SHA-256. The guarded resource read rechecks revision and
returns identity-bearing JSON through negotiated gzip, outside packaged-asset
interception. Responses are no-store; the revision cache owns reuse. Plain HTTP
origins can verify seeds through the JavaScript SHA-256 fallback. HTTP failures
never retry or fall back to another transport.
Closure discovery remains bounded to 256 bodies/8 MiB; oversized graphs return a
partial preload and further dependencies use the same client-selected transport.
On-demand HTTP reads return the current resource fingerprint. Failures
do not switch routes. Native assets require explicit OTA or package publication.
Warm prepared scopes need no further body request. Same-revision contribution
refresh retains installed providers/cache; changed revisions invalidate them and
fence pending results. See `docs/apps/editor_loading/PLAN.md` for contract and
publication requirements, and its tracker for validation versus live acceptance.

After matching packaged seeds, closure misses consult origin-scoped IndexedDB
`te2-textmate-bodies` (version 1, `bodies`/`metadata` stores). Keys are logical
ID plus SHA-256; current backend metadata still selects the grammar, and stored
content is hash-verified before reuse. Changed revisions can reuse unchanged
matching bodies but never stale selections. Reads batch metadata first, admit
at most 8 MiB of bodies and have a 250ms deadline. Missing, blocked, denied,
corrupt or unavailable storage is a miss, not a load failure. Background writes verify fetched bodies and
transactionally retain at most 512 entries/32 MiB UTF-8 body bytes with oldest-
stored eviction; queues and individual bodies are bounded. These application
byte budgets do not measure IndexedDB overhead. No documents/catalogs/themes
or credentials are stored here. The existing RPC/HTTP transports and generation
fences remain; storage work cannot bypass the editor readiness barrier. Native
OTA publishes this frontend-only change; no mypyc/worker rebuild is required.

Packaged and persistent bodies share `editor_textmate_sha256.ts`: WebCrypto is
preferred; when unavailable, pinned `@noble/hashes` 2.4.0 computes the identical
SHA-256 over UTF-8 bytes. Large fallback inputs yield between 256 KiB chunks so
cache deadlines and disconnect fences can run. Digest failures remain misses;
there is no MD5/size-only admission or database migration. This establishes
content identity against backend-selected hashes, not authentication of an
unencrypted HTTP peer.

The inline editor receives semantic-token replies over direct WBA JSON-RPC and
installs normal Monaco providers. Token data is the VS Code five-integer delta
stream: delta line, delta start, length, legend token type, and modifier mask.

### Runtime invariants

- Cancellable WBA calls do not add a fake cancellation argument; the protocol
  owns cancellation framing.
- Adapter decoding copies Buffer data before constructing a Uint32Array, so a
  pooled unaligned byte offset cannot break semantic-token decoding.
- The committed standalone theme service enables semantic highlighting. The
  editor runtime also repairs a theme that reports it disabled.
- vscodeThemeToMonacoTheme() converts contributed semantic rules and
  TextMate-compatible theme data before Monaco defineTheme / setTheme.
- The TextMate registry applies the selected raw theme, publishes its color map
  through monaco.languages.setColorMap(), and resets all loaded models for
  retokenization.

No _patchSemanticTokenColorIndices() runtime exists. Do not document a
palette-index monkey patch or infer a replacement from stale history; inspect
the committed Monaco vendor tree and the current theme runtime before changing
palette behavior.

### Reconnect

te2.resync is a frontend WBA request. A fresh editor client asks the WBA to
replay provider and diagnostics state without restarting the extension host.
The replay is idempotent and supplies each client only through the WBA lane.

### Key files

| File | Role |
|---|---|
| src/client/workbench-client.ts and src/server/server.ts | WBA semantic-token request and event handling. |
| editor_wba_rpc_transport.ts | Direct editor WBA transport. |
| editor_textmate_runtime.ts | Encoded TextMate provider, color-map publish, and model reset. |
| editor_theme_apply_runtime_utils.ts | Theme definition and application order. |
| editor_ui_editor_runtime.ts | Defensive semantic-highlighting repair. |

### TextMate syntax for Explorer snippets and README fences

The primary inline editor publishes a view-only snippet tokenizer after its existing theme/syntax boot barrier. Search, Changes/review and extension README consumers use that tokenizer's actual grammar factory, backend-selected catalog and revision-aware body loader (packaged seeds/IndexedDB/HTTP or chunk RPC as already configured). There is no separate registry, grammar catalog, cache, transport or WBA document/model. Highlight.js is no longer imported by this rendering path.

Text and search/diff markup render synchronously. Syntax adds safe text-node spans asynchronously, preserving the existing hit/added/removed wrappers. Render/content/connection and theme/catalog generations reject obsolete paints. Weakly tracked surfaces are bounded to 2048 entries/8 MiB UTF-8, four concurrent preparations, 64 KiB per input and 10,000 output tokens. Multiline rule state is retained inside each snippet/fence; isolated search fragments do not reconstruct preceding document state. Missing/failed grammars or time-limited tokenization stay plain, without another transport fallback.

Snippet-only grammar preparation must not register Monaco token providers or alter the selected editor language-worker mode. Later/concurrent editor preparation still installs its provider through the same existing single-flight lane. Theme/catalog changes invalidate connected snippet spans; native live testing requires OTA/package publication, not a server-side frontend build or page reload alone.

## 24) Completions Pipeline (End-to-End)

### Overview

Completions flow from the frontend through the same WBA RPC pipeline as other editor language features. The user types → Monaco fires `provideCompletionItems` → the inline editor runtime serializes the request onto `/wba` → the adapter calls `$provideCompletionItems` on the ext host → results come back as a minified `ISuggestResultDto` → the adapter inflates the DTO → results propagate back to Monaco.

### Data flow

```
Monaco CompletionItemProvider.provideCompletionItems()
  → editor_language_bridge_providers.ts / editor_workbench_runtime.ts
  → editor_wba_rpc_transport.ts: /wba RPC "vscode.completions"
  → src/server/server.ts: route to wb.completions()
  → src/client/workbench-client.ts: $provideCompletionItems(handle, resource, position, context, token)
  → ext host: language server computes completions
  ← ISuggestResultDto (minified wire format)
  ← src/client/workbench-client.ts: _inflateCompletionItems() → Monaco suggestions
  ← src/server/server.ts → /wba reply → Monaco widget
```

### The debounce race condition

The ext host computes completions against its internal document model. `didChange` events are debounced at 180ms (`_localMirrorDebounceMs`) before being sent to the ext host. Completion requests fire immediately on every keystroke. Result: the ext host's document is 1 keystroke behind.

**Symptoms**:
- First character after trigger: zero-width completion range (ext host has no word yet)
- Second character: range covers only 1 char, results are generic globals instead of contextual
- Third character: finally correct (previous didChange has arrived)
- Deleting back makes results work for the position that previously failed

### Solution: pre-flight document sync

Two-part fix ensures the ext host always has the latest document content:

**Part 1 — Frontend (`m_editor_app.ts`)**:
- `_flushMirrorDebounce()` force-fires the pending debounce timer before each completion request
- `text: m.getValue()` is included in every completion RPC as the authoritative full document content

**Part 2 — Adapter (`src/client/workbench-client.ts`)**:
- `completions()` checks for `params.text`; if present, calls `this.didChange()` synchronously before `$provideCompletionItems`
- `didChange()` writes `$acceptModelChanged` directly to the ext host's stdin pipe — synchronous, no transport delay
- The ext host processes the didChange before the completion request because both run in the same Node.js event loop tick

### Wire format — `ISuggestResultDto`

The ext host returns a minified DTO with single-letter field names for wire efficiency:

**Top-level `ISuggestResultDto`**:
- `a`: defaultRanges (applied to items without their own range)
- `b`: completions array (`ISuggestDataDto[]`)
- `c`: isIncomplete flag
- `d`: duration
- `x`: cache ID for `$releaseCompletionItems`

**Per-item `ISuggestDataDto`**:
- `a`: label, `b`: kind, `c`: detail, `d`: documentation
- `e`: sortText, `f`: filterText, `g`: preselect
- `h`: insertText, `i`: insertTextRules
- `j`: range (overrides defaultRanges), `k`: commitCharacters
- `l`: additionalTextEdits, `m`: kindModifier (tags)
- `n/o/p`: command (ident/id/arguments), `x`: item cache ID

### Key files

| File | Role |
|---|---|
| `editor_language_bridge_providers.ts` | Monaco `provideCompletionItems` bridge and request shaping. |
| `m_editor_app.ts` | `_flushMirrorDebounce()` and editor-runtime assembly. |
| `editor_wba_rpc_transport.ts` | direct `/wba` RPC transport |
| `editor_workbench_runtime.ts` | maps completion requests to WBA RPC |
| `src/server/server.ts` | `vscode.completions` route — passes text to `wb.completions()` |
| `src/client/workbench-client.ts` | `completions()` — pre-flight didChange, `$provideCompletionItems`, `_inflateCompletionItems()` |

### Inflation and range handling

`_inflateCompletionItems()` in `src/client/workbench-client.ts`:
1. Reads `dto.a` as `defaultRanges` (insert + replace ranges for all items)
2. For each item in `dto.b`: maps minified fields to Monaco's `CompletionItem` shape
3. If an item has its own `c.j` range, uses that; otherwise uses `defaultRanges`
4. Ranges are `{ insert: { startLineNumber, startColumn, endLineNumber, endColumn }, replace: {...} }` (1-based, Monaco convention)

### Resolve and release

- `$resolveCompletionItem(handle, id, token)` — lazily loads full documentation for a selected item
- `$releaseCompletionItems(handle, id)` — frees the cached completion set when the widget closes

## 25) Console Observability System (vConsole + Socket.IO)

### Built-in bridge activation policy

Code TE2's host, Terminal and File Explorer use `initBuiltinConsoleBridge`, an
opt-in wrapper around the unchanged agnostic `initConsoleBridge`. They are quiet
by default. `te2 --debug-console` / `TE2_DEBUG_CONSOLE=1` enables logging without
other runtime diagnostics; `--runtime-debug` / `TE2_RUNTIME_DEBUG=1` also enables
them. `--no-debug-console` overrides the inherited console flag, but runtime
debug still seeds logging on. Rust's existing app-bootstrap payload supplies
`debug_console`; the app shell sets the page policy before importing app code.
Missing/older policy remains off unless the existing runtime_debug flag is true.

Built-in setup always connects/registers and serves eval, including when quiet.
This preserves worker IDs consumed by existing Sidebar state publication. Quiet
mode installs no console/error hooks and performs no log argument serialization;
the local browser console remains normal. Native/local DevTools or console eval
may explicitly run:

```js
await window.te2DebugConsole.enable();
window.te2DebugConsole.status();
window.te2DebugConsole.disable();
```

The override is document-local, never persisted or broadcast. Disable changes
logging only, preserving socket/registration/eval, even during dependency loading.
`status().forwarding` distinguishes logging from active/connected control state.
Failure leaves explicit activation retryable. This hook is not a native debugger
transport or a substitute for its authentication/target ownership. The generic
bridge API and run-profile behavior remain unchanged, as does Android's native
control worker. ALS owns a separate bridge/snapshot and is not gated by this slice.
Framework rebuild/adoption plus matching template/bridge/frontend assets are
required; no Code TE2 domain/mypyc build or new Android mapping is needed. Client
disk logging and native CDP/RDP MCP access remain separate work.

`te2 console logging on|off|status [--url URL]` controls the default for new or
reloaded built-in app pages without a framework restart. /api/console/logging
GET/POST owns bounded strict JSON, no-store responses and a required non-simple
mutation header, under existing framework network admission. CLI submissions
never follow redirects/proxies or retry. Runtime atomic state is seeded by the
launch flags/environment, not persisted or implemented via environment mutation.
Explicit runtime off can override runtime-debug's initial logging default without
disabling runtime debugging. App-bootstrap's boolean debug_console is authoritative;
only older payloads lacking it fall back to runtime_debug. Existing pages retain
their settings until reload or explicit page eval; no mass activation is implied.

### Existing relay and identity contracts

Console observability is framework-owned. Browser producers and drawer clients use namespace `/te2_console` on path `/te2_console_ws/socket.io`, backed by `app/te2_console_runtime.py` and mounted by `app/te2_runtime_mounts.py`.

The old worker-owned `/ui_ipc` console relay has been removed from the live source path. `ui_ipc` does not handle `console:*` events.

Console eval wraps results with `Promise.resolve`, maps JavaScript `undefined` to `null`, and races the Python timeout plus two seconds. Disconnect rejects pending evaluations; teardown removes owned listeners/sockets and pending work.

`app/libs/console_workers.py` owns live SID/address registrations. Code TE2's
Sidebar backend persists collision-checked four-character references for each
shared state and client+window main page. It registers `main_page:f0f0` and
qualifies the actual Sidebar URL as `als:a1b2.f0f0`; another main page rendering
the same state gets `als:a1b2.c3d4`. The URL carries `mainPageId`, `sidebarStateId`
and `sidebarWindowId`, and console registration preserves that qualified name.
Shared restore state strips parent-specific fields. These references are not
credentials: opens/mentions still require live SID, original client/slot and
incarnation validation. Generic unqualified producers retain compact random
handles. Rediscover live workers before eval.
Duplicate legacy names remain separate registrations and ambiguous eval names
reject. Eval/cancellation targets one SID; replies must match its captured
registration. Disconnect/matching-handle unregister removes only that page.
Log/result worker IDs come from the registry, not supplied labels. Sidebar
effects continue to use separately validated client/slot/presentation tuples.

### Architecture overview

```text
main_page bridge --console:log--> framework TE2 console --console:log/replay/eval--> Console drawer / MCP
                                      |
                                      v
                         $TE2_CACHE_HOME/console/te2_console_log.jsonl
```

### Files

| File | Role |
|---|---|
| `app/te2_console_runtime.py` | Framework-owned Socket.IO console runtime and transcript storage. |
| `app/te2_runtime_mounts.py` | Mounts `/te2_console_ws/socket.io`. |
| `app/libs/native_console_owner.py` | Private console owner API used by native MCP. |
| `app/cli/console_cli.py` | `te2 console` CLI implementation. |
| `app/apps/code_te2/main_page/frontend/console_bridge.ts` | Typed Code TE2 browser console monkey-patcher; emits `console:log` and handles `console:eval` / `console:evalCancel`. |
| `app/apps/code_te2/main_page/frontend/host-console-drawer.ts` | vConsole drawer client; registers as `role: "drawer"` on `/te2_console`. |

### Event protocol

| Event | Direction | Payload | Notes |
|---|---|---|---|
| `console:register` | client -> server | `{ role: "drawer" | "worker", workerId?, workerLabel?, compactIdentity?, qualifiedIdentity?, clientInstanceId?, presentationId?, tail_lines? }` | Drawers join `console:drawers`; workers receive a SID-owned address. |
| `console:registered` | server -> worker | `{ workerId, requestedWorkerId }` | Assigned handle; reconnect still sends original identity. |
| `console:log` | worker -> server -> drawers | `{ workerId, workerLabel?, level, ts, args[] }` | Appended to the framework transcript and fanned out to drawers. |
| `console:eval` | drawer/MCP -> server -> worker | `{ targetWorkerId, reqId, code, timeoutSeconds }` | Routed to one resolved SID, never a shared worker-name room. |
| `console:evalCancel` | server -> worker | `{ reqId, targetWorkerId }` | Sent when Python-side eval times out so the Code TE2 bridge can reject the pending Promise. |
| `console:evalResult` | worker -> server -> requester | `{ workerId, reqId, ok, value|error, errorType? }` | Owner-checked; resolves only the matching requester/waiter. |
| `console:replay` | drawer -> server | `{ tail_lines? }` | Replays transcript entries from `$TE2_CACHE_HOME/console/te2_console_log.jsonl` after canonical root resolution. |
| `console:clear` | drawer -> server -> drawers | `{}` | Clears transcript and drawer state. |

### CLI

```bash
te2 console list-workers
te2 console eval --worker <worker-id> --code 'document.title'
te2 console eval --worker <worker-id> < debug-script.js
te2 console tail --worker <worker-id> --limit 100
te2 console search "query" --worker <worker-id> --limit 100
```

`list-workers` and `eval` require a running framework. `tail` and `search` can inspect the local transcript offline.

### vConsole integration notes

- vConsole is drawer-only. The producer bridge just patches browser `console.*`, serializes args, and ships events.
- The drawer writes TE2 console rows through vConsole's `model.addLog(..., { noOrig: true })` path so replayed rows do not feed back into the framework console bridge.
- Code TE2 sends its original main-page identity plus parent-client context; inspection targets the server-assigned live handle.
- The shared static bridge at `app/static/js/te2_console_bridge.js` is not necessarily at the same feature level as the Code TE2 main-page bridge. Do not document Code TE2-only timeout/cancel behavior as a shared bridge guarantee unless the shared bridge is updated too.

---

## 26) Themes, TextMate palette, and retokenization

Theme selection is a preference-backed editor concern. Python resolves only
the selected theme and projects its JSON to the working editor, which converts
it to Monaco data in `applyMonacoThemeRuntime()`. The editor does not load the
entire catalog's theme definitions before opening a document.

`theme_catalog.py` constructs typed catalog metadata off the event loop. The
settings picker/summary use `ui.host.themes.list`; working editors use
`editor.theme.selected`, which reads the current Python preferences and resolves
only that definition. The catalog remains picker metadata, not a boot gate.
Historical secondary views request metadata on their existing host lane and
fetch only their selected theme, without starting an editor/WBA session. The
former `/ui/monaco_editor/available_themes`
HTTP endpoint is removed with no fallback. JSON theme files, TextMate resources
and Monaco assets remain HTTP resource routes, retaining native OTA/APK asset
interception.

Monaco loads its runtime and connects its own editor socket before awaiting the
selected theme. The boot snapshot first seeds preferences only; document models
are created/attached only after theme application succeeds. Normal opens and
socket replays share this barrier, while historical secondary views apply their
host-supplied theme before mounting either diff model. Preference changes during
loading select the latest theme before releasing model consumers. Live snapshots
invalidate the older bootstrap document, and newer replays supersede pending
ones, including empty-project snapshots. WBA readiness is not a dependency.
Theme errors reject readiness rather than displaying a falsely themed document.
The selected-theme RPC resolves the preference's theme off the event loop; a
cold load or another client's preference change cannot cause serial frontend
fetches of every theme. Failed selections remain retryable. Concurrent picker
catalog requests share an in-flight promise; only validated successes are
cached. Request failures clear the promise rather than caching an empty catalog.
The settings picker exposes failure separately from a genuinely empty catalog.

The catalog contains the nine bundled GitHub themes and compatible installed
Code Server theme contributions. Extension theme resources support JSONC and
relative `include` inheritance. The backend merges inherited UI colors,
TextMate rules, and explicit semantic-token rules; unsupported external
`tokenColors` files and legacy `settings` formats remain excluded. Theme IDs
and URLs are catalog-owned, not hardcoded by the editor frontend.

The same raw VS Code theme is applied to the TextMate registry. Its color map,
extended with explicit semantic foregrounds, is published to Monaco and every
loaded model is reset for tokenization. The patched standalone Monaco theme
service applies VS Code-style type/modifier/language selector scoring per
semantic style property. TextMate-derived rules remain the fallback when a
theme has no explicit semantic style. This keeps encoded TextMate scopes,
semantic-token rules, and visible Monaco theme state aligned without a
separate built-in-theme parser.
The Monaco token-theme reindexer must preserve external palette indices exactly,
including duplicate RGB values and alpha. Color.toString() may return rgba(),
not hexadecimal; use Color.Format.CSS for keys rather than slicing that string.
Rebuild/publish only the required ESM modules when the source fork and vendored
semantic-theme patches differ. Regression: `test/te2/theme-palette-alpha.mjs`
in the fork, plus Code TE2's `tests/textmate_palette_alpha.test.mjs`.
TextMate grammar catalog persistence is independent of selected-theme projection:
the extension registry stores only bounded contribution descriptors, identities and
filename/extension language associations, while raw grammar bodies are loaded on
demand. Cold boot first awaits that exact client's authenticated editor RPC
connection, then prepares the selected theme, catalog, Oniguruma factory and active
grammar concurrently before creating the first document model. Socket construction
is not readiness, and one warm client cannot satisfy another client's barrier. Later file-model
replacements use the same syntax barrier. Neither path waits for WBA; its language
configuration and intelligence attach asynchronously after syntax is visible. The
browser never receives the installed grammar corpus or theme collection. A changed
or missing grammar fails the revision-checked request until the next registry scan
publishes a coherent catalog.
On a cold live SSOT, the event may supersede the cached boot snapshot before
Monaco reads its path. Boot still loads the projected grammar catalog with an
empty path; the SSOT path awaits its active grammar before creating a model and
rechecks snapshot/revision identity after that wait. Without this boundary a
Rust document briefly mounted as `plaintext` and selected the frontmatter
TextMate scope despite a correct `github-dark` theme and Rust catalog entry.
The standalone matcher carries VS Code's built-in `member` -> `method` type
inheritance; extension-defined semantic type hierarchies are not yet registered
in the standalone editor.

With `--runtime-debug`/`TE2_RUNTIME_DEBUG`, the selected-theme RPC adds a
debug-only marker. The editor holds at most 24 pre-reply boot milestones, then
prints at most 64 `cold_boot_trace` events across theme application, TextMate
catalog revision/scope and first-model mount. Normal runs discard them. The
backend logs the selected theme's source and SHA prefix to stderr (never the
MessagePack stdout pipe). The semantic bridge records request/current model
versions and, for full-token replies only, the first out-of-range offset after
bounded validation. It does not alter returned tokens or validate delta-token
contents. The trace contains IDs, counts and offset summaries, not document text.

Theme changes are idempotent: project the selected JSON, define the Monaco
theme, set the selected id, update the page base class, apply the TextMate
theme/color map, then reset tokenization. A missing contributed theme must fail
locally without changing the active theme.

Key sources: `theme_catalog.py`, `editor_theme_apply_runtime_utils.ts`,
`editor_theme_convert_utils.ts`, `editor_textmate_runtime.ts`, the vendored
GitHub theme directory, and `standaloneSemanticTokenRules.ts` in the patched
Monaco source checkout.

## 30) RPC Protocol IDs (`rpcId`) — How They Work and Auto-Discovery

### How VS Code assigns rpcIds

The extension-host ↔ renderer protocol uses numeric IDs (`rpcId`) to route
messages to the correct service (LanguageFeatures, OutputService, Configuration,
etc.).  These IDs are **not negotiated at runtime** — they are determined by
**declaration order** of `createProxyIdentifier()` calls in a single file:

```
src/vs/workbench/api/common/extHost.protocol.ts
```

`ProxyIdentifier` has a static counter (`ProxyIdentifier.count`) that starts at 0
and auto-increments with each call.  All ~150 identifiers (both `MainContext.*`
and `ExtHostContext.*`) share the same counter, so the nid is simply the 1-based
position in the file.

**There are no other files that call `createProxyIdentifier()`** — the mapping
is fully contained in `extHost.protocol.ts`.

### How the real front end resolves them

Both sides (renderer and extension host) import the same `MainContext` /
`ExtHostContext` objects from `extHost.protocol.ts`.  When either side calls
`getProxy(identifier)`, it reads `identifier.nid` and uses that as the `rpcId`
for all `_remoteCall()` invocations:

```typescript
// rpcProtocol.ts:243
public getProxy<T>(identifier: ProxyIdentifier<T>): Proxied<T> {
    const { nid: rpcId, sid } = identifier;
    if (!this._proxies[rpcId]) {
        this._proxies[rpcId] = this._createProxy(rpcId, sid);
    }
    return this._proxies[rpcId];
}
```

Because both sides import the same module, the nids always agree.  There is no
handshake or discovery step.

### Pinned WBA protocol map

WBA imports `src/protocol/pinned-rpc-ids.ts` through `rpc-ids.ts`. The map is
explicitly shipped by `build.mjs` as `dist/protocol/pinned-rpc-ids.mjs` beside the
adapter modules. It is frozen, and is the sole authority, not a fallback.
It covers the 30 currently consumed actors for code-server 4.130.0, Code commit
`197ef3e8da8ee99ed6ca8f1a630157527e6d448f`.

Adding an actor requires adding its exact NID to this source map. Upgrading the
managed Code build requires explicitly reviewing/updating the map, its pin/commit,
and protocol tests together. NIDs follow the exact pinned Code protocol declaration
order; they are not assigned independently by extension or interface name.

There is no runtime NID parsing, `code-server --version` probe, generated JSON
config, environment override, or stale/default-map fallback. Legacy
`te2_rpc_config.json` files left on disk are ignored. Named runtime-adapter fields
continue to supply the actor IDs to intelligence, commands, storage and webviews.
Connect logging identifies the pinned map/version/commit. Tests in
`tests/extension_storage_runtime.test.mjs` verify stale config cannot override it.

## 31) Adapter restart and status

Extension installation, removal, enablement, and settings changes restart the
minimum WBA or code-server path necessary to rebuild extension-host state. The
backend restart implementation lives in explorer/services/extension_restarts.py;
the Explorer request handler is explorer/handlers/extensions.py. The restart
fact is explorer.extensions.adapter.restarting.

The host exposes one persistent busy, ok, or error adapter indicator and
remounts the editor frame through _reloadEditorFrame() when a replacement editor
runtime is required. The indicator is presentation only: readiness remains a
backend and framework-shell fact. Termination releases adapter pipe state and
pending requests before a new shell is adopted.

## 32) Touch selection

Code TE2 ships a patched vendored monaco-touch-selection UMD and stylesheet at
static/vendor/monaco-touch-selection/. It supplies mobile cursor/selection
handles, a context menu, drag-to-reveal, and rendered-column hit testing without
changing desktop right-click behavior.

The deployed integration keeps Monaco option lookup at editor-init time, updates
handle geometry after configuration changes, samples drag movement at a bounded
rate, and uses the rendered visual row/column rather than a raw character
estimate. The default touch menu supplies clipboard, undo/redo, word/all
selection, hover, and close actions. Tab-navigation and Code Inspector controls
are separate utility islands.

editor_touch_menu_utils.ts initializes the helper after editor DOM readiness.
It passes the current mobile flag plus leading and navigation tools; it does not
rely on an implicit all-tools default. inline_host.ts loads the UMD asset.

The helper owns one registration per Monaco editor instance. Monaco `setModel()`
can replace `getDomNode()` without disposing that editor: the fork listens to
`onDidChangeModel`, disposes the old view's menu, handles, observer, timers and
editor/DOM listeners, then attaches to the new view with the same tool policy.
A null model removes the view binding; editor disposal removes the owner too.
Repeated initialization is idempotent. Do not rely only on the host's handle DOM
marker: after a file switch it disappears while stale editor-level long-press
subscriptions otherwise survive. `tests/historical_touch_menu.test.mjs` exercises
view replacement followed by `-monaco-gesturehold`, repeated initialization,
null-model transitions and historical read-only policy.

The editable fork on this development device is `worktrees/monaco-touch-selection`
(remote `mrsurge/monaco-touch-selection`). Run its `npm run build` and copy
`dist/index.umd.cjs` to the vendored `monaco-touch-selection.patched.umd.js`.
The historical `monaco-touch-selection-patched` directory is not the current
source. Validate touch handles, wrapped lines, configuration changes, and the
menu on a target device after publication.

Handle coordinates use Monaco's `getScrolledVisiblePosition`, which already
includes the gutter. Never subtract a cached margin width: editor recreation
can change when the gutter first becomes measurable. The overlay sits at the
editor origin, with document-coordinate handles and a matching negative scroll
translation initialized during selection sync. Layout and content-size events
resync selection geometry after inline diff changes.

Monaco's pointer/touch handlers opt `.lines-content` into editor gesture arbitration
in `base/browser/editorTouchGesture.ts` and `touch.ts`. Other gesture targets keep
their existing behavior. Editor touches tolerate 10 px movement before scrolling;
once scrolling begins, returning to the origin cannot select text. A stationary
700 ms hold selects through native word selection without textarea focus. Release
cannot then emit a tap or desktop context menu. Double taps are editor-local, at
most 400 ms apart and within 24 px. Cancel, blur, multitouch and disposal invalidate
pending holds. Existing Monaco scrolling/inertia remains the scroll implementation.

The maintained touch fork owns handle/menu presentation. It appends handles to
`.overflow-guard`, outside the text gesture target. Stems pass through touches;
teardrops own dragging. A first-tap caret handle stays inert for 450 ms so it cannot
intercept the second tap. Nonempty selections release this cooldown immediately.
Hidden/repositioning handles also stop hit testing. Source hold events reach the
public editor context-menu event; the fork presents the menu for the existing
selection, while the desktop context-menu contribution skips its focus operation.

Touch-origin mouse movement/context-menu duplicates are filtered in the source
pointer handler. Explicit hover actions and real mouse hover remain available.
`ContentHoverWidget._initTouchDrag` still moves an already-visible hover; it is not
the automatic hover trigger. No changes to guarded textarea input are needed.

`cursorParagraphUp/Down` and their `Select` variants bind Ctrl+vertical arrows to
Monaco's `cursorMove` blank-line operations. Hardware and projected extra keys use
the same commands; historical secondary keys explicitly allow them. Ctrl+horizontal
arrows retain word navigation, and terminal/quick-input routing stays separate.
Validation and native-client acceptance: backend_native_observability/TRACKER.md,
Mobile Editor Gesture Ergonomics.

Monaco publication is a dependency chain, not independent builds. Both
`editor_monaco_boot_runtime.ts` and `historical_monaco_boot.ts` statically import
`monaco.bootstrap.bundle.js`; Code TE2's host build embeds it. After publishing
Monaco ESM modules, run `node scripts/build_monaco_bootstrap_bundle.mjs` from the
repository root, then `node build.mjs` from `app/apps/code_te2`. Only then publish
the native client assets. Rebuilding bootstrap after host does not update the
embedded Monaco in `static/dist/host.js`. Verify the final host artifact and live
command/handler registration rather than merely the separate bootstrap artifact.

## 33) Diagnostics owner-keyed markers

### Mentions from diagnostic surfaces

Explorer diagnostic rows and Monaco's inline Problems peek share
`src/diagnostics/diagnostic-mention.ts` for severity/code/message/source and range
formatting. The inline action uses the displayed marker, not the editor's current
selection. `scripts/monaco_problem_mentions.mjs` adds the action to the pinned
widget at bootstrap build time, with exact integration-point checks; vendored
Monaco source remains unchanged. The widget captures model identity/version,
updates its receipt when the displayed diagnostic changes, and clears it when
the widget becomes stale.

`editor_problem_mention_runtime.ts` binds the editor's stable container once and
removes the listener at editor disposal. Monaco's `getDomNode()` is the transient
model view, so neither widget dispatch nor binding may use it for this event.
It rejects malformed ranges, stale model/version,
path or active-model mismatches. Inline diff binds only the modified editor.
Accepted intent goes through the existing `sendEditorMentionRequest` callback,
which attaches exact-client Sidebar target proof and uses `editor.mention.request`;
no new backend lane, global target or console-ID routing is introduced. Shared
`editor_mention_request_runtime.ts` uses the existing acknowledged editor request
and local host notification event for success/failure feedback for both inline
Problems and editor code/line mentions; failed/disconnected requests never replay.
Rebuild
Monaco bootstrap then host, and publish/reload matching client assets. No Python,
mypyc or WBA restart is required.

### Owner-scoped projection

Extension-host diagnostics preserve their original owner. Monaco marker writes are
replace-all only within an owner, so sharing one owner would make a later
TypeScript, ESLint, or other update erase earlier markers.

The editor WBA runtime keeps a marker service keyed by resource and owner. It
reprojects every owner for the active model, clears rendered owners when leaving
a model, and aggregates toolbar counts from the retained marker state. A WBA
resync replays the bounded owner/resource snapshot to a newly connected editor;
there is no polling or frontend-to-frontend diagnostics relay.

VS Code diagnostics have two distinct removal operations: `$changeMany` with an
empty marker list clears one resource; `MainThreadDiagnostics.$clear(owner)`
clears the owner's entire collection. The pinned Diagnostics actor is NID 16 for
the managed Code Server build. Its arguments must be in WBA's decoding allowlist.
WBA projects `$clear` as `diagnostics/clear` with the exact owner, evicts that
owner from the retained resync snapshot before broadcast, and forwards the event
over both the editor lane and backend pipe. The editor marker service clears
only that owner and reprojects the active model, preserving other owners. Backend
diagnostics clears the same owner and republishes the existing full detail/count
projection for Explorer/Problems/file tabs. The distinct clear event is a pipe
coalescing barrier, not an empty per-resource update; updates before and after it
retain their order. Unknown/empty owners and `$clear` calls on other RPC actors
must not clear diagnostic collections. No synthetic edits or diagnostic replay
requests are used to repair a clear.

The main Code TE2 build explicitly emits `pinned-rpc-ids.ts` along with WBA's
other modules; editing a pin without regenerating its module is not activation.

The backend normalization path is separate from that direct editor path:
adapter stdout PUSH frames enter workbench_adapter_shell_manager.py, flow through
wba_event_bridge.py, and call diagnostics_bridge.handle_wba_diagnostics_update().
That cache is bounded by DIAG_CACHE_MAX = 500. The removed adapter-WebSocket
subscriber and its older consumer-ready, nudge, and pending-entry helper names
are not current interfaces.

Key files: editor_workbench_runtime.ts, src/server/event-bridge.ts,
src/extensions/intelligence/diagnostics-snapshot.mjs,
wba_event_bridge.py, and diagnostics_bridge.py.

The private diagnostics cache uses an explicitly typed dictionary record built only after intake normalizes marker maps/keys. Aggregation shallow-copies each cached marker dictionary without repeating ingress normalization; published outer marker maps cannot mutate the cache, while nested extension values retain their existing shared identity. Timestamp, accepted-marker counts and log paths read the trusted internal fields directly. Owner/project eviction, debounce, wire dictionaries and direct editor diagnostics are unchanged. This does not expand the startup compile inventory: lazy-loaded diagnostics_bridge was absent from the inspected selected domain; isolated actual-module mypyc parity is qualification, not runtime activation. Source/measurement details: docs/apps/release_0_2_356/EVENT_DIAGNOSTICS_PROBE.md.

## 34) Multi-provider language features

Provider registration is WBA-driven and generic. The registry matches the exact
document selector (language, scheme, authority, and path), not just a language
id, and invokes every matching provider. Results are merged where meaningful:
hover contents and symbol lists combine; semantic-token requests use the richest
compatible response. Completion providers are projected separately to Monaco,
which owns their grouping, result reuse and incomplete-list refresh.

The editor installs public Monaco providers from WBA registration events and a
reconnect snapshot. It registers a missing contributed language before applying
TextMate tokenization, then repeats bridge installation after the asynchronous
language application so a plaintext cold model cannot permanently miss its
providers.

Extension contribution metadata remains available to activation and
configuration. Unsupported vscode scheme file-system calls receive typed error
replies rather than an empty value with the wrong wire type. Hover content is
normalized and type-checked before Monaco receives it; grammar loading for a
fenced language is cancelled when the active document version changes.

Key sources: editor_language_bridge_providers.ts,
editor_wba_runtime_handlers.ts, src/extensions/provider-registry.ts,
src/extensions/intelligence/code-navigation.ts, and
src/server/request-dispatch.ts.

## 35) Android / GeckoView IME and Browser Text Input

The published editable xterm source checkpoint is branch `te2-mobile-touch-routing` at `1d71ed0732d592980eb0960ce3da001213d2636e`, based on xterm 5.3.0. Its source-owned capture surface and shared adapter must be published together. Android IME context switching defaults false. Settings refresh notification/power state on foreground events, and both activities resynchronize PersistentNetworkService in `onResume` after permission changes, without polling.

### Problem

Android IME composition, especially Gboard, can fight Monaco's desktop-oriented textarea transaction model. Cursor position, composition ranges, and visible model content can diverge when composition text is applied through the browser path as if it were desktop input.

### Current architecture

There are three distinct layers:

1. **Android native focus/filter layer**
   - `FilteredGeckoView.kt` subclasses `GeckoView` and can wrap the platform `InputConnection` with `EditorInputFilter`.
   - `EditorInputFilter.kt` can strip composition-style calls into simpler committed text when the native workaround is enabled.
   - `UiIpcClient.kt` connects to the complete configured framework origin and consumes strict `msgpack-v1` `/ui_ipc` focus/blur facts. It does not consume raw JSON `ui_event` messages.
   - `InputMethodManager.restartInput(geckoView)` is called on filter state changes so `onCreateInputConnection()` re-runs with the current policy.

2. **Monaco browser-side Android transaction layer**
   - Android disables Monaco native `EditContext` even when Chromium exposes it.
   - The patched Monaco `TextAreaEditContext` / `TextAreaInput` path uses a physically detached textarea containing `⇝` + the complete model line + two trailing newlines.
   - Native `input` events coalesce to one latest-value read per animation frame.
   - The coalesced transaction retains the latest `InputEvent.inputType`.
   - One cumulative UTF-16 range edit is applied before a generation-guarded canonical reseed.
   - Android composition start/update/end events do not gate input or create Monaco's visible composition textarea. Selection-only `selectionchange` (including Gboard spacebar-slide) maps unchanged guarded line offsets directly to model selection in both Gecko and Chromium, before the desktop Chrome restriction. `deduceAndroidImeSelection` rejects guard positions, stale line identity and changed text; pending IME transactions retain ownership. The selection handoff updates retained offsets and suppresses synchronous textarea reseeding, avoiding keyboard resets or fabricated edits. `tests/android_selection_sync.test.mjs` exercises source and published ESM with actual input/wrapper classes.
   - Aligned ordinary insertion remains on Monaco's typing path. An aligned
     `insertLineBreak` or `insertParagraph` newline is also routed through
     typing so `EnterOperation` applies language indentation; multiline paste,
     replacement, and recomposition newlines remain raw Android range edits.
   - The legacy rapid raw-key paste classifier cannot suppress `\n`, so a real
     Enter remains a command boundary even immediately after a fast text burst.
   - The mobile Ctrl state reuses the terminal helper's Gboard conversion.
     Monaco's adapter replays the resulting control byte as one
     synthetic Ctrl chord while bypassing helper re-entry, allowing Monaco's
     normal keybinding service to resolve commands such as Ctrl+S. One tap arms
     Ctrl for the next command, a double tap locks it across dock and Gboard
     actions, and another tap releases it; the locked state is never represented
     by an unpaired synthetic keydown.
     For an armed Ctrl on Android, the editor adapter claims cancelable ASCII
     `insertText` before textarea mutation and replays its control chord in a
     microtask guarded by editor/input/focus identity. The matching 229 keyup
     cannot replay it again, including locked Ctrl. Shift's text transformer
     yields to the Ctrl transaction. This prevents focus-changing commands from
     flushing the shortcut letter as pending Android text on blur; ordinary
     text/paste/non-ASCII and noncancelable input retain their existing paths.
   - The mobile special-key dock is visible by default and has two rows. The
     first provides Ctrl, Alt, persistent Select/Shift, and arrow navigation;
     the second provides one-shot Shift, Tab, Home, End, Page Up/Down, Cmd and Esc. Enter remains on the virtual keyboard, not duplicated in the dock.
     F1, Ctrl/Cmd+Shift+P and Ctrl/Cmd+colon open the unprefixed Quick Access help/options view through `editor.action.te2QuickAccess`, registered by the authored Monaco bootstrap builder. Ctrl+Shift+O retains the symbol picker; stock `editor.action.quickCommand` and typed `>` retain explicit commands. The bootstrap binds colon as Shift+Semicolon, while the editor-scoped key helper recognizes the actual colon key value for other layouts. Quick Access is a separate context-menu entry; Command Palette remains explicit commands. Extra keys preserve focused quick-input fields; caret defaults are explicit because synthetic keys do not perform native text navigation.
     One-shot Shift is separate from sticky Sel, composes with modifiers and is carried through guarded Ctrl-byte reconstruction. It uppercases only cancellable committed insertText, never active composition or guessed punctuation layouts.
     The implementation is in editor_quick_input_keys.ts and editor_mobile_special_keys_utils.ts; existing editor realms own their actions. Historical command restrictions stay unchanged.
     TE2's root provider adds `rn` + Enter (Relative Line Numbers On/Off toggle)
     and `e` + Enter (open/focus Explorer), without executing partial typed queries.
     `scripts/monaco_quick_access.mjs` extends the existing help/Go to Line
     providers; `:8:k` / `:8:j` jumps eight logical lines up/down, with optional
     column such as `:8:k:4`. Absolute and offset syntax remain Monaco-owned.
     Root rn/e entries follow the stock choices. The bootstrap's guarded
     `scripts/monaco_preserve_relative_gutter.mjs` transform omits the pinned
     Go to Line provider's temporary absolute-number override; relative gutters
     remain visible while choosing a jump. Vendored source is not modified;
     upstream block drift fails the build for review rather than silently patching.
     The same guarded bundle path gates preview independently of acceptance:
     relative gutters suppress absolute-number previews until Enter, while
     complete j/k expressions still preview. Absolute gutter behavior is unchanged.
     The existing preference service owns `relativeLineNumbers` (default false);
     hidden line numbers still win.
     Inline diff creation and live preference projection apply
     `editor_diff_line_numbers.ts`: relative becomes absolute only for the diff
     presentation, without persisting that override. Plain recreation restores
     the saved relative choice; hidden gutters remain hidden.
     Editor-focused Ctrl+Shift+Comma/Period cycles the displayed host tab order with wrap, through the existing open
     owner, not a second file-state registry. Explorer keyboard presentation is
     owned by `src/explorer/tree/keyboard.ts`: visible-row arrows, Space/Enter
     click semantics, scoped Ctrl+F, search/tree Tab adjacency and two-stage Escape.
     The open transaction owns bounded per-client cursor presentation memory
     (`editor_cursor_memory.ts`, 100 paths, no cross-reload persistence). Desktop
     opens or explicit focus/place-cursor intent restore a clamped cursor without
     changing the separately restored scroll viewport; explicit line/column
     navigation wins. Keyboard tab cycling uses existing focus/place_cursor fields;
     keyboard Explorer click semantics pass focus=true, mobile touch passes false.
     When the Terminal drawer owns focus, navigation keys still use its established request bridge rather than another input path.
   - The four arrow buttons repeat after a 420 ms hold delay at a 55 ms cadence.
     The editor dock replaces PgUp/PgDn with one Jmp button, invoking the existing
     editor.action.gotoLine (`:` Quick Access) in the owning primary/secondary
     editor. It consumes one-shot modifiers without inserting a literal colon
     or changing terminal keys.
     Pointer capture preserves the gesture if the finger drifts outside the
     button, while release, cancellation, lost capture, window blur, document
     hiding, or runtime disposal stops it synchronously. The focused target and
     Ctrl/Alt/Shift state are snapshotted at pointer-down. One-shot modifiers
     apply to the complete hold gesture and are consumed once at its end;
     locked Ctrl and persistent Select/Shift retain their established behavior.
   - The Ctrl adapter follows model/view replacement and
     text focus as well as widget focus: setModel recreates the textarea without
     necessarily changing widget focus. Pre-model-change, blur and disposal
     remove the prior input listeners; unfocused attachment never claims another
     editor, and old-editor cleanup cannot clear a replacement owner.
   - The host owns one viewport-wide dock across the primary and mobile
     secondary editors. Positive Monaco focus or pointer ownership selects the
     target; collapse, close, or hiding the secondary surface returns ownership
     to the primary editor. The secondary iframe receives only typed key and
     modifier intent over its existing exact-window, exact-origin presentation
     channel. Ctrl lock/one-shot state is projected into the focused iframe so
     its local Gboard helper remains authoritative for native text input.
   - Mobile layout reserves an explicit trailing grid row for that dock. Drawer
     fullscreen collapses only the primary editor row and lets the drawer fill
     the remaining bounded grid space; the status bar and a visible key dock
     therefore remain inside the viewport. A dismissed dock keeps its existing
     `hidden` behavior and its automatic row consumes no space.
   - A horizontally scrollable translucent action rail preserves editor focus
     and exposes hover, touch context, cut/copy/paste, and the
     client-owned Second Window shortcut. Save is pinned at the opposite edge
     and reserves the keyboard-recovery slot only while the dismissal guard
     is active. Save publishes the same `editor.host.save` action used by Ctrl+S.
     The rail's Ctrl control collapses or reveals the dock and auxiliary actions;
     it is not a second modifier authority. Each Monaco document owns a local
     rail in its own DOM realm; only the focused editor's rail is rendered, so
     the controls visually move into the secondary iframe rather than being
     reparented across documents.

3. **Shared xterm Android transaction layer**
   - The maintained `xterm-te2` fork gives Android custom mode exclusive
     ownership of printable text through a guarded cumulative helper-textarea
     projection.
   - Printable keydown and xterm's upstream keypress fallback do not emit text
     in that mode. Enter, Backspace, navigation, Ctrl/Alt combinations, and
     other non-text terminal keys retain xterm's keydown path.
   - Enter and Ctrl+C immediately reseed the guarded projection after xterm's
     accessibility clear. Key-code-229 composition and ordinary printable
     keydown also repair a missing guard before yielding to native input.
   - Xterm's disposable `attachCustomInputEventHandler` runs before its
     `beforeinput` and `input` transaction, survives reset, and restores the
     guarded projection when an embedder claims an event. The shared mobile
     Ctrl helper reads Gboard's actual character from `InputEvent.data`, emits
     one control byte, and claims any trailing input instead of inferring text
     from the guarded textarea. Monaco retains its established key-event
     adapter because it does not expose this xterm hook.
   - This contract is shared by the standalone Terminal and Code TE2 terminal
     drawer. Non-Android and screen-reader paths retain upstream xterm behavior.

4. **Shared xterm mobile touch-selection layer**
   - The maintained `xterm-te2` fork owns a transparent capture surface above
     rendered text and blank cells, classifies movement as scrolling once, and
     exposes the result through a synchronous disposable
     `attachCustomTouchEventHandler` hook. Its source and build workflow are
     recorded in `worktrees/xterm-te2/TE2_PATCH_GUIDE.md`.
   - `touch_to_mouse_handler.js` is the embedder adapter. The standalone
     Terminal copy is canonical for this experiment and the Code TE2 copy
     remains byte-identical; it does not patch xterm prototypes.
   - `te2TerminalTouchSelection.attach(terminal)` uses xterm's public selection
     and paste APIs, renders body-level handles and a Copy/Paste/Select all
     toolbar, and owns deterministic disposal. The fixed layer derives its
     `z-index` from xterm's outer host stacking layer, or from xterm's internal
     touch-capture layer when no numbered host exists. Terminal controls remain
     hittable without escaping over Sidebar drawers or app menus.
   - The layer uses the established Android/mobile user-agent predicate, maps
     visual viewport geometry to buffer cells, resolves handle drags three rows
     above the finger, supports endpoint crossover and wide cells, and hides the
     toolbar during terminal or handle drags.
   - A long press invokes the fork's narrow public `selectWordAt` API, which
     reuses xterm's configured separators, wrapped-line handling, and wide-cell
     logic. Subsequent movement extends an anchored cell range directly through
     the public selection API; no synthetic mouse lifecycle can collapse it on
     finger release. The adapter claims touchstart before Chromium can enter its
     native long-press context path and blur the terminal IME. Xterm retains that
     ownership for the complete touch sequence, including stationary pending
     moves before the long-press threshold; only a completed tap replays a
     detail-1 xterm `mousedown`/`mouseup`/`click` sequence. Text and blank cells
     use the same source-owned scroll route.

### Key files

| File | Role |
|---|---|
| `android/.../FilteredGeckoView.kt` | GeckoView subclass, IC interception point. |
| `android/.../EditorInputFilter.kt` | InputConnection wrapper, composition stripping. |
| `android/.../UiIpcClient.kt` | Strict msgpack-v1 `/ui_ipc` native focus/blur consumer. |
| `android/.../MainActivity.kt` | Wires filter, IPC client, restartInput callback. |
| `monaco_editor/editor_mobile_ctrl_helper_utils.ts` | Adapts vendored Gboard Ctrl control bytes into Monaco keybinding chords. |
| `monaco_editor/editor_mobile_special_keys_utils.ts` | Owns two-row mobile keys, modifier state, and the shared translucent action rail. |
| `src/mobile-input/editor-special-key-bridge.ts` | Projects active-editor ownership, key intent, panel state, and modifiers between the mobile host and secondary iframe. |
| `src/mobile-input/pointer-hold-repeat.ts` | Owns deterministic directional-key hold timing, pointer capture, and cancellation. |
| `src/mobile-input/terminal-special-key-bridge.ts` | Carries combined Ctrl/Alt/Shift navigation to the active editor or Terminal target. |
| `vendor/android-terminalapp-assets-js/ctrl_key_handler.js` | Shared terminal/Monaco Ctrl state and Gboard control-character adapter. |
| `app/static/vendor/monaco-editor-core/esm/` | Committed patched Monaco artifacts; their editable VS Code source is external. |
| `app/static/vendor/xterm/xterm.js` | Published shared xterm browser artifact; editable source is in the external `xterm-te2` worktree. |

### Publication path

An approved external Monaco publication overlays scoped ESM/CSS into
`app/static/vendor/monaco-editor-core/esm`, then Code TE2 rebuilds
`static/dist/host.js`. Android native source is not part of that publication
unless the native filter layer itself changes.

---

## 36) Android Static Asset Bundling

### Problem

Without the native asset seed, GeckoView would fetch every static editor asset
from the remote framework server on each load. That adds first-load latency and
makes rendering unnecessarily sensitive to the remote connection.

### Architecture

**Two-tier storage:**
- **APK `assets/editor_static/`** — Read-only, manifest-generated seed (currently 205 files / ~39 MiB unpacked)
- **`filesDir/editor_static/`** — Runtime source of truth, seeded from APK on first boot

`app/android_editor_assets_bundle.json` is the only bundle inventory. The
publication script renders that inventory into a temporary tree and atomically
replaces the APK seed, so renamed app identities and removed assets cannot
survive as stale files.

**Request interception via WebExtension:**
- `asset_intercept` extension uses `webRequest.onBeforeRequest` to redirect matching static asset URLs to a local HTTP file server
- Local server (`LocalAssetServer.kt`) runs on a random port, serves from `filesDir/editor_static/`
- Port communicated to extension via native messaging (`MessageDelegate`)

**Cefrium routing through the framework relay:**
- `AndroidFrameworkRelay` resolves the same declared asset families into
  `filesDir/editor_static/` before considering the upstream framework server.
- A declared asset missing from the local root returns `404`; it never falls
  through to the upstream server.

For both renderers, the materialized local tree is the asset authority rather
than a best-effort cache. The remote framework remains authoritative for
server-rendered documents, APIs, Socket.IO/WebSockets, and other dynamic
services. Local file responses carry
`X-TE2-Android-Asset-Source: files-dir` so live network inspection can prove
their provenance.

Native Android framework documents do not use TE2's PWA Service Worker. The
shared framework relay rejects the exact root `/sw.js` request before local
routing or upstream proxying. Other Service Worker script paths are unaffected.
This prevents Cache Storage from becoming an asset authority ahead of the
APK-seeded/OTA tree.

### What gets bundled

The manifest currently includes the framework shell assets, canonical
`code_te2` host build and icons, TextMate grammars/themes, the selected Monaco
bootstrap and worker assets, Android launcher/settings assets, and the app
catalog support files needed by the native shell.

Anything not declared in the manifest is excluded. Tree entries additionally
exclude source maps, backup files, Python bytecode/cache directories, and
`node_modules`. Server-rendered application content remains dynamic.

### Asset versioning

- The canonical version comes from the manifest's `version_file`, currently
  `app/apps/code_te2/static/version.txt`.
- The script rejects a supplied version that differs from that source version.
- Publication writes the same value to `editor_static/version.txt`; APK
  `versionCode`/`versionName` are advanced to identify the native package that
  carries that seed.
- `EditorAssetManager.seedFromApk()` compares bundled vs local version; skips copy if matching
- A frontend/native contract change must advance the synchronized frontend
  versions before handoff. When Android source participates, build Code TE2,
  publish that exact version into the APK seed, and only then assemble the APK.
  GeckoView and Cefrium do not use a Service Worker for these assets, so a
  stale same-version seed cannot be repaired by browser cache invalidation.

### URL pattern interception

The WebExtension intercepts these URL patterns (redirecting to local server):

| URL Pattern | Local Path (mirrors server structure) |
|-------------|--------------------------------------|
| `/static/vendor/codicons/*` | `static/vendor/codicons/*` |
| `/static/vendor/monaco-editor-core/te2-lang/*` (not workers) | `static/vendor/monaco-editor-core/te2-lang/*` |
| `/static/vendor/monaco-editor-core/esm/*` | `static/vendor/monaco-editor-core/esm/*` |
| `/static/fonts/*`, `/static/js/*` | `static/fonts/*`, `static/js/*` |
| `/apps/code_te2/static/*` | `apps/code_te2/static/*` |
| `/api/app/code_te2/static/*` | → remapped to `apps/code_te2/static/*` |
| `/api/app/code_te2/ui/monaco_editor/*` | `api/app/code_te2/ui/monaco_editor/*` |
| `/api/app/code_te2/ui/monaco_vscode/lang/*` | `static/vendor/monaco-editor-core/te2-lang/*` |
| `/api/app/code_te2/ui/monaco_vscode/esm/*` | `static/vendor/monaco-editor-core/esm/*` |

### Bundle script

```bash
# Re-bundle assets (from repo root):
./scripts/bundle_gecko_assets.sh "$(<app/apps/code_te2/static/version.txt)"

# Then rebuild the native clients:
cd android
./gradlew :app:assembleGeckoDebug
# Cefrium is a separate build; select JDK 25 and an Android 37 SDK first.
cd cefrium
./gradlew assembleDebug
```

### Boot sequence

1. `onCreate()` → `initEditorAssets()`
2. `EditorAssetManager.seedFromApk()` — copies APK assets → filesDir (skips if version matches)
3. `LocalAssetServer.start()` — binds random port
4. `installAssetExtension()` — installs `asset_intercept` WebExtension, sends port via `MessageDelegate`
5. GeckoSession opens → pages load → WebExtension intercepts static requests → local server responds

### Key files

| File | Role |
|------|------|
| `app/android_editor_assets_bundle.json` | Canonical, explicit Android asset inventory and version source |
| `scripts/bundle_gecko_assets.sh` | Validates, stages, and atomically publishes the manifest inventory into the APK seed |
| `android/.../EditorAssetManager.kt` | APK→filesDir seeding, version comparison |
| `android/.../LocalAssetServer.kt` | Lightweight HTTP file server for local assets |
| `android/.../assets/asset_intercept/manifest.json` | WebExtension manifest |
| `android/.../assets/asset_intercept/background.js` | URL pattern matching + redirect logic |
| `android/.../MainActivity.kt` | `initEditorAssets()`, `installAssetExtension()`, lifecycle cleanup |

### User-triggered OTA

The canonical Android Settings page exposes the installed local asset version
and an explicit **Update assets** action through the same-origin
`AndroidShellGateway`. `GET /android-api/assets/status` reports whether the
materialized tree is complete; `POST /android-api/assets/update` only schedules
the renderer's existing native force-update path and returns immediately.
GeckoView and Cefrium remain responsible for single-flight download,
validation, atomic installation, cache clearing, native success/failure
feedback, and page reload. The settings frontend does not poll and does not
implement a second update lifecycle.

## 37) Run Profiles, Runtime Launchers, And Draft-Save Transaction

Run Profile execution is backend-owned through `ui.host.file.run`. The frontend sends run intent; backend hooks resolve the active project/file, select a profile, decide what must be saved, and only then launch a runner shell or the default terminal fallback.

Run Profile shell state is projected from one process-local fact store. The existing FWS lifecycle bridge performs one authoritative `fws.dashboard.open` snapshot after namespace connection, replaces the complete running-shell set, then applies `fws.shell.*` events; launch and stop paths update the same facts immediately. The initial connect handler yields one event-loop turn before requesting the snapshot so python-socketio completes `/fws` namespace bookkeeping. `runner_profile_shell_state()` and `page_preview_shell_state()` are constant-time fact reads and never query the Framework-Shell manager. Before the first authoritative snapshot, absence is not proof of a stopped shell and stale-route cleanup is suppressed. There is no polling. Live validation on 2026-08-17 reduced `ui.host.runProfile.state.get` from about 6.7 seconds to about 107 ms end-to-end and full boot from about 13 seconds to about 154 ms; the exact three-profile `test-python` projection measured a 4.8 ms median.

### Config and schema

Project-local config lives at `.code_te2/run_profiles.json`, owned by `runner_profiles.py`.

A config may be an object with `profiles`, a single profile object, or a profile list. The normalized object shape is:

```json
{
  "version": 1,
  "fallback": { "showSaveWarning": true },
  "profiles": [
    {
      "profileId": "page-preview",
      "runner": "pagePreview",
      "entry": "index.html",
      "include": ["index.html"],
      "runningBehavior": "just save",
      "saveDrafts": "included",
      "showSaveWarning": true,
      "devTools": false
    },
    {
      "profileId": "express-vite",
      "runner": "custom",
      "include": ["server.js", "src/**"],
      "exec": "node",
      "args": ["server.js"],
      "sidebarUrl": "http://127.0.0.1:8000/",
      "port": 8000,
      "additionalPorts": [
        { "port": 5173, "label": "Vite / HMR" }
      ],
      "devRuntime": true
    }
  ]
}
```

Current profile fields:

| Field | Purpose |
|---|---|
| `profileId` / `profile_id` | Stable profile id. Required and unique within the project config. |
| `runner` | `pagePreview`, `node`, `python`, or `custom`; defaults to `custom`. |
| `entry` | Page Preview entry, defaulting to `index.html` for `pagePreview`. |
| `include` | Relative path/glob matchers. Required, except `pagePreview` can derive it from `entry`. |
| `sidebarUrl` / `sidebar_url` | Optional sidebar URL to open after launch. `pagePreview` defaults to `http://127.0.0.1:3000/`. |
| `port` | Optional preferred native-client loopback port for a non-`pagePreview` runner. It requires a credential-free loopback HTTP `sidebarUrl` whose effective port matches this integer in `1..65535`. |
| `additionalPorts` / `additional_ports` | Up to eight labeled auxiliary ports, such as Vite/HMR. Requires `port`; ports must be unique and cannot duplicate the primary port. Unsupported for Page Preview. |
| `runningBehavior` / `running_behavior` | `just save` or `relaunch`; defaults to `just save`. |
| `exec` | Runner command or project-relative executable path. Required for non-`pagePreview` runners. |
| `cwd` | Optional project-relative or absolute cwd; must resolve inside the project. |
| `args` | Extra argv list. |
| `env` | Extra environment, validated as shell-safe names with string values. |
| `saveDrafts` / `save_drafts` | `included`, `opened`, `all`, or `none`; defaults to `included`. |
| `showSaveWarning` / `show_save_warning` | Boolean warning setting; JSON `0`/`1` are accepted for compatibility. |
| `devRuntime` / `dev_runtime` | Boolean, default `false`. For custom/node/python URL profiles, one umbrella enabling save-triggered refresh plus native-client console instrumentation and exact-origin no-cache/no-store HTTP policy. Page Preview receives the native runtime behavior implicitly while Vite owns its save/HMR refresh. |
| `devTools` | Boolean, default `false`. On GeckoView, expose this profile's Sidebar URL iframe as a selectable native Inspector target. |

The generated Run Profiles form renders `additionalPorts` as repeatable Port and Label rows. `5173` and `Vite / HMR` are placeholders, not implicit configuration. Its declarative `visibleWhen` rules hide Page Preview-inapplicable process, URL, routing, running-behavior, and explicit `devRuntime` controls. Page Preview keeps its identity, entry/include, save policy/warning, and applicable instrumentation controls. Hidden incompatible keys remain round-trippable in raw JSON so changing the runner is reversible, but the Page Preview parser ignores them and supplies canonical backend-owned runtime values before validation.

### Runner dispatch

- `host/terminal_actions_backend.py` owns the `ui.host.file.run` flow, draft-save confirmation, save-before-play, and terminal fallback.
- `host/runner_profiles_backend.py` resolves ordinary owner candidates or an explicit profile id and dispatches already-resolved profiles.
- `runner_profile_shell_manager.py` launches `node`, `python`, and `custom` runners via `shellspec/runner_profile.yaml#runner-profile`.
- `page_preview_shell_manager.py` launches page previews via `shellspec/page_preview.yaml#page-preview` and one deterministic `page-preview:<app>:<project>:<profile>` label.
- `host/page_preview_backend.py` installs the default Page Preview profile into the project config.

`pagePreview` profiles start a project-local preview shell and create an owned URL surface after the URL becomes ready. Non-preview profiles do the same only when `sidebarUrl` is non-empty; URL-less profiles retain process state without a Sidebar surface. When `devTools` is enabled, the backend projects a stable project/profile target id with that URL slot. The Sidebar places the id in a namespaced iframe `window.name` marker before navigation; it does not append target metadata to the application URL.

Ordinary Play keeps the one-owner fast path. If more than one profile owns the
active file, Python returns a candidate-selection projection instead of treating
the overlap as a launch error. The shared `teUI.dialog` selector then sends the
chosen `profileId` back through the same backend Run transaction. Right-click or
touch long-press on Play opens the forced selector with every configured profile
plus `Run current file`; an explicit profile may therefore intentionally run
even when its `include` patterns do not own the active file. `Run current file`
is an explicit bypass and cannot fall back into profile matching on confirmation.
Profile selection is independent of `saveDrafts`; only after selection does the
chosen profile's existing save policy run.

Run Profile process lifecycle is not fire-and-forget. The app worker opens one
Socket.IO subscription to Framework-Shells `/fws`, requests
`fws.dashboard.open` once after each transport connection for the authoritative
snapshot, and then consumes `fws.shell.*` lifecycle notifications. It filters
those facts to the deterministic `runner-profile:code_te2:*` and
`page-preview:code_te2:*` labels and republishes the resolved state as a
backend `RunProfileStateChanged` fact.

Boot snapshots, UI IPC reconnect snapshots, active-file/project changes,
profile-config saves, Run/Stop actions, and natural shell exits all converge on
`ui.runProfile.state.changed`. Every client therefore renders the same state
without a frontend or backend polling timer. The one-shot
`ui.host.runProfile.state.get` method remains available for explicit repair,
debugging, and the user-triggered forced selector. The projection separates
active-file `candidates` from project-wide `runningProfiles`, so running state
does not depend on the currently active file.

Play remains a stable Run action while an adjacent Stop control appears whenever
`runningProfiles` is non-empty. One running profile stops directly; multiple
running profiles require exact selection from a running-only modal. Ambiguous
and forced Run selectors omit profiles that are already running, while the
forced selector retains `Run current file`. A sole owner already running can
still apply its configured `runningBehavior`. `ui.host.runProfile.stop` accepts
the exact project/profile/shell identity and terminates only that shell. Page
Preview and ordinary runner profiles share this state contract.

### Native preferred-port routing

The optional `port` and `additionalPorts` fields solve remote native-client access to server processes that listen only on the framework host's loopback interface. They are deliberately unsupported as user configuration for `pagePreview`; its backend always registers the active primary HTTP port `3000` and Vite middleware HMR port `24678`.

After a routed shell starts, Python registers its deterministic owner label, exact Framework-Shell id, primary port, and bounded auxiliary list through Rust pipe target `2400` (`service.runTarget`) using `runTarget.routes.register`. For non-preview profiles those ports come from the profile; for Page Preview they come from the backend implementation. Rust returns an atomic `RunTargetRouteSet`: one primary descriptor plus one labeled descriptor per auxiliary port. Every port receives an independent unguessable 256-bit bearer ticket and 24-hour renewable tunnel path:

```text
/api/run-targets/<ticket>/tunnel
```

Each Axum WebSocket route connects only to its registered `127.0.0.1:<port>` destination on the framework host and bridges binary WebSocket frames to raw TCP. Registration validates the complete owner/shell route set before replacing live state. An exact repeated registration reuses and renews the group; relaunch replaces every prior ticket; owner/shell release removes the complete group. The singular `runTarget.route.register` operation remains compatible by delegating to a one-port route set.

The Sidebar preserves the original primary URL and the complete route set.
Ordinary browsers use the original URL. Rust additionally exposes
`runTarget.routes.list`, a full projection of the active owner/shell route
generations. The framework serves that projection directly through no-store
`GET /api/run-targets/routes` and an event-driven no-store
`GET /api/run-targets/events` SSE stream. Every SSE connection begins with an
authoritative snapshot and then receives complete replacement projections after
registration or release. Code TE2 also publishes
`ui.runTarget.routes.changed` over strict MessagePack UI IPC for Electron and
sends Electron a current snapshot when its native client reconnects.

Android's started-and-bound client-runtime service reconciles the framework SSE
projection after its stable process-local framework relay is ready; Electron
reconciles its direct UI IPC projection. Both determine locality once from the
configured framework origin:
`localhost`, `127.0.0.1`, and `::1` are local, while every other configured host
is remote. No DNS, loopback-port, or framework-identity probe participates. A
configured local framework needs no Run Target listeners. A remote framework binds the primary
preferred port and every declared auxiliary port on `127.0.0.1` before marking
the projection ready. Any occupied port is a fatal collision; auxiliary failure
rolls back the complete partially created group, and `EADDRINUSE` /
`BindException` never implies locality. Generation fencing prevents a
superseded projection from binding or resurrecting a removed group.

Requests and WebSocket upgrades to auxiliary ports, including declared Vite
ports or Page Preview HMR port 24678, traverse their own ticketed raw-TCP
tunnels. The projection event itself creates, reuses, and removes listener
groups; no page, iframe, preload, or WebExtension request participates. A route
feed interruption preserves existing listeners, and the reconnect snapshot
reconciles them. Electron gates new app navigation while its UI IPC authority is
unavailable; Android gates only an actual pending cold-session restore. A fully
restarted Android service reconstructs every required listener from its first
fresh snapshot before a bound Gecko or Cefrium Activity restores the app.
Projection snapshots are serialized with route registration and release
publications, preventing a connect-time snapshot from overwriting a newer
lifecycle event. Android cold start retargets its framework relay, opens the
framework projection stream, reconciles the first snapshot, and only then
allows remote-app restoration. A complete serialized `GeckoSession` is restored
only when both random loopback origins still match; otherwise Gecko loads the
saved app URL rebased through the current framework relay. Cefrium applies the
same fresh-projection restore gate without a serialized Gecko session. Warm
background return preserves the live renderer without reloading it. Exact
Framework-Shell removal immediately closes that generation's owned listeners;
same-owner relaunch replaces its old generation. Framework retarget, service
shutdown, and process death retain whole-client cleanup.

There is no route/proxy polling. The only retry loop in this flow is the bounded
backend HTTP page-readiness check before initial surface publication.

`PersistentNetworkService` owns Android's configured upstream identity, stable
`AndroidFrameworkRelay`, Run Target SSE client/listener manager, UI IPC socket,
and native-console socket. Gecko and Cefrium Activities bind only to observe
projection/connection state and receive IME, console, or native-command
callbacks; Activity recreation and ordinary backgrounding do not close those
service-owned transports. A service process restart reads only Android settings,
starts the framework relay first, and then reconnects for a fresh complete Run
Target projection. Route sets are never persisted as restart authority.

Persistent remote runtime is an explicit Settings opt-in. While a non-loopback
remote app is active, the service uses the `connectedDevice` foreground-service
type and holds a partial CPU wake lock plus a high-performance Wi-Fi lock only
while an Internet-capable Wi-Fi network is present. Exiting the app shell,
disabling persistence, task removal, timeout, or service shutdown releases this
power policy. Settings show the current battery-optimization exemption and link
to Android's system panel; TE2 does not grant itself an exemption. Notification
permission denial does not disable the runtime.

Native negotiation never changes URL paths, queries, or fragments, never dynamically remaps ports, and never exposes an arbitrary framework-host TCP destination.

### Owned URL surfaces and development refresh

Python creates a project/profile-scoped `RunProfileSurface` only for a profile
with a resolved URL. Its stable `surfaceId` is independent of the current
Framework-Shell generation and client presentation. The surface records project,
profile, runner, exact shell id/label, source URL, `devRuntime`, and
`refreshRevision`; the Sidebar slot additionally retains the route set and
Inspector metadata. Browser iframe, GeckoView target, and Electron detached
window identifiers are presentations, not lifecycle authority.

After Framework-Shell readiness and before creating the surface, Python performs
one bounded, cancellable HTTP readiness transaction. Connection failures and
HTTP 404 retry with bounded backoff; any non-404 response succeeds without
reading the body. Stop, relaunch, project switch, or shell-generation replacement
cancels the transaction. A newly launched shell that times out is stopped and
its route set is released; a reused shell remains running without creating a
new surface. This is launch readiness, not periodic health polling.

Exact Stop, terminal lifecycle, and stale-shell reconciliation remove the owned
Sidebar slot. The dock icon's right-click/touch-long-press menu routes Stop
through Python with the surface's project/profile/shell identity rather than
inferring ownership from the active editor file.

The canonical active-file save path and bulk `save_reviews` path publish typed
post-commit `FileSaved` worker events. Publication is scheduled outside the save
response path. Each running custom/node/python profile with `devRuntime: true`,
a URL surface, and an include match advances that exact surface's
`refreshRevision`; the Sidebar reloads the presentation while retaining its
surface and route identity. Page Preview is implicitly a development runtime,
but Vite owns its watch, cache invalidation, HMR, and full reload behavior, so
TE2 does not add a duplicate hard refresh.

For GeckoView and Electron, the same `devRuntime` surface metadata is registered
before navigation. Gecko's Run Target WebExtension and Electron's framework
session apply request `no-cache` and response `no-store` headers only to the
surface's exact primary and auxiliary origins, excluding WebSocket upgrades.
They also inject the shared TE2 console bridge into the marked Run Profile frame
with an explicit framework origin and a profile-aware unique worker label.
Run Profile selectors use the compact
`rp-<profile4>-<injector4>-<owner4>` worker-id form: the profile segment is the
first four normalized alphanumeric characters (or `prof`), the injector is
`gkvw` or `elct`, and the four-character base62 owner remains stable in session
storage for that page/window. The full surface-aware label remains registered as
worker metadata and is not repeated in the selector id.
Surface removal carries the stable `surfaceId` independently of `devRuntime` and
releases runtime/cache policy, console injection, Inspector registration, and
presentation state. It does not own relay listener lifetime. Native listeners
are owned by exact Run Target `ownerId + shellId` generations and reconcile from
the client's authoritative projection feed. A shell removed during an asynchronous
resolve cannot bind or resurrect a listener afterward. Framework retarget,
service shutdown, and process death retain whole-client relay cleanup; Activity
recreation and ordinary backgrounding do not.
The separate `devTools` option still controls only GeckoView's full Chobitsu
Inspector target runtime. Ordinary browsers keep refresh behavior but cannot
receive native cross-origin header mutation or bridge injection.

### Draft-save transaction

Profiles that omit `saveDrafts` default to `included`, and profiles that omit `showSaveWarning` default to warning enabled.

Save policies:

| Policy | Meaning |
|---|---|
| `included` | Intersect the profile `include` matchers with unsaved sidecar drafts. Clean matching files are not rewritten. |
| `opened` | Save the canonical bounded sidecar open-file set. |
| `all` | Save every unsaved project draft. |
| `none` | Perform no pre-run writes. |

For a file with no matching profile, the fallback runner keeps active-file-only save behavior, and its warning suppression is stored under `fallback.showSaveWarning` because there is no profile object.

When warning is enabled, the first Run request returns a confirmation projection and performs no save or launch. A confirmed request preserves the explicit profile/current-file intent, re-resolves the target and current profile config, verifies the confirmation key against the current target, save policy, and include set, then obtains a fresh active Monaco snapshot for the expected active path. The active project/file is checked before the save transaction and again before launch. Stale confirmation, a tab/project switch, or any required save error prevents launch. Concurrent Run requests for one project are serialized.

The Run Profiles modal is `main_page/frontend/ui/run-profiles-modal.ts`. It uses CM6 JSON fields and preserves top-level config such as `fallback` while editing profile forms or raw JSON.

---

## 38) Native clients and secondary-editor integration

The active Linux desktop client is the Electron shell under `desktop_client/electron/`. `desktop_client/ui.py` remains a GTK/WebKit behavioral reference, not the current runtime.

Electron settings v3 separates `startLocalFrameworkOnLaunch` from preferred-app
`autostart` and canonical `preferredAppId`. At process startup, Electron reads
its independent settings, local-framework configuration, and stable identities
concurrently. Local-framework adoption/spawn and the preferred-app open request
then run while the launcher renderer boots. Framework selection retains the
initial collision/health probe and post-spawn HTTP readiness check; the app open
endpoint remains the framework authority for catalog validation and worker start.
App-view creation and navigation begin as soon as the open request resolves and
do not wait for launcher renderer readiness. The launcher's `shell-ready` event
only replays current navigation into its header and releases deferred error
presentation. When both startup options and a preferred app are configured, the
renderer also defers loading the launcher iframe; any startup failure steers home
and loads it on demand. With local startup disabled, an already reachable local,
remote, or headless framework remains eligible. Failure leaves the launcher interactive.
Fresh managed Linux installs enable local-framework startup, while existing user
settings are preserved.

The two startup checkboxes and preferred-app selector persist immediately
through one serialized settings queue, so rapid UI changes cannot complete out of
order. Host and port edits remain explicit and use the existing connection
transaction. Automatic adoption skips rewriting connection settings when the
selected loopback origin already matches the adopted port.

### Runtime shape

- A local `te2-desktop://shell/` renderer owns the desktop launcher, Settings, persistent header, asset version/toasts, zoom, app-scoped Quit, and window controls.
- Framework apps run in a separate `WebContentsView` with Node integration disabled and context isolation enabled.
- The app view uses the `persist:te2-framework` partition.
- Electron keeps Chromium's automatic native Ozone backend selection; Wayland sessions are not forced through X11.
- Development and packaged launch paths intentionally pass `--no-sandbox` because the client runs from a user-owned tree and Ubuntu AppArmor blocks the unprivileged namespace sandbox.
- Selecting a saved framework bookmark immediately enters the same Electron-main `saveConnection` transaction as the editable Save action. The launcher projects intent only; Electron main persists the endpoint, reconnects UI IPC, clears stale Run Target state, and retargets the stable loopback relay.
- Electron exit awaits bounded shutdown only for its spawned framework child;
  adopted local and remote frameworks remain external. Shared Electron/Android
  launcher app cards expose close through right-click or touch long-press with
  one SVG `X Close` action rather than an always-visible destructive ellipsis.

### Relay and assets

Electron binds one dynamically allocated `127.0.0.1` HTTP origin for each configured HTTP or HTTPS framework target. The in-process relay:

- proxies ordinary HTTP, streaming SSE, Socket.IO, and raw WebSocket upgrades;
- serves only inventory-approved installed assets from the same browser origin, preserving Monaco module-worker same-origin requirements;
- retargets the existing listener when the framework target changes, closing active connections without restarting Electron;
- appends `gv_native=1` to app URLs so the PWA Service Worker cannot mask the desktop asset layer.

Shared desktop assets reuse `/api/editor_version` and `/api/editor_assets_bundle`. They install under `$TE2_DATA_HOME/desktop_assets` after canonical root resolution through monotonic staged validation, backup, atomic rename, and rollback. The desktop asset inventory is `desktop_client/desktop_asset_inventory.json`; Android's `android-shell/` launcher is intentionally omitted because desktop owns a separate launcher and Settings surface.

Successful asset installs clear the `persist:te2-framework` HTTP cache and generated V8 code cache, then reload an active app view with cache bypass. Forced same-version updates must activate without requiring an Electron restart.

#### Native Client Asset Publication And Validation

The relay origin does not make the framework worktree the frontend asset
authority. Electron's local asset mode serves its installed inventory from the
desktop asset root; GeckoView and Cefrium serve their materialized Android asset
trees. Building Code TE2 on the framework host does not update those client trees.
Before native-client frontend validation, explicitly invoke that client's OTA/
asset-update path or install a package/APK carrying the rebuilt seed. Verify local
version, update result and served bytes. Reload alone reloads the installed copy;
do not interpret it as publication or blame cache without concrete asset evidence.

Electron has a specific incomplete-tree exception: `framework-relay.ts` enables
local interception only when `DesktopAssetManager.missingRequiredAsset()` finds
all inventory-required files. If required files are missing, interception is
disabled and requests can proxy upstream. With local serving enabled, a missing
mapped file returns 404 instead of a per-file upstream retry. Inspect client asset
status and response provenance rather than assuming every loopback response is local.
Update activation refreshes this relay state, clears `persist:te2-framework` HTTP
and generated-code caches after installation, and reloads requested primary and
secondary views. Forced same-version updates use the existing updater, not an
Electron restart or deletion of valid Sidebar state.

Android's declared assets resolve only into `filesDir/editor_static`; a missing
mapped file fails locally, never through upstream fallback. Local responses carry
`X-TE2-Android-Asset-Source: files-dir`. APK seeding skips equal or newer local
versions, so a stale same-version seed is not repaired by page reload. Android
Settings schedules the existing renderer-owned, single-flight OTA transaction;
download, validation, atomic install, cache clearing, feedback and reload remain
native-owned. The relay blocks exact root `/sw.js`, not every Service Worker path;
cleanup must be scoped rather than a blanket Service Worker ban.

Launcher source names are misleading: `desktop_client/android_shell/` is
Desktop source also reused by the TE2 Termux consumer's `bundleTermuxShell` task;
`app/android_shell/` is source for the ordinary Gecko/Cefrium launcher.
TE2 Termux's `/electromux-shell/` launcher, chrome and settings are APK-owned,
outside editor OTA. That task does not publish the editor/framework seed: use
the existing `scripts/bundle_gecko_assets.sh` publication before consumer APK
assembly and verify the resulting APK's actual resources/module imports.
`android/app/src/main/assets/editor_static/android-shell/` is generated APK output.
Trace source → build → inventory/bundle → client install → served response before
editing or validating; do not infer shared ownership from the directory name.

Framework relays prefer a persisted per-install port. Direct bind uses a temporary
free port only on address collision and does not overwrite the preferred value;
retargeting retains the listener/origin. Preferred/actual/fallback ports are not
native client, upstream or presentation identities. See editor-loading PLAN's
**Stable native origin implementation**. Kotlin relay changes require APK
publication, not editor OTA; installed packages have separate native state.

OTA uses the complete server-side `app/android_editor_assets_bundle.json`
inventory to build a Deflate ZIP, not a delta/per-file inventory protocol. Android
extracts to a fresh staging tree and replaces the active tree, removing omitted
old files. Explicitly declared files removed from source must also be removed
from the server inventory; the client's minimum-required file list is a separate
compatibility gate. Asset HTTP gzip and editor RPC gzip do not change this ZIP
contract. The detailed trim/compression evidence belongs in editor-loading TRACKER.

For Monaco changes, publish the changed ESM, run
`node scripts/build_monaco_bootstrap_bundle.mjs` from the TE2 root, then
`node build.mjs` in `app/apps/code_te2`, followed by the approved client update.
The bootstrap is embedded in `host.js`; regenerating bootstrap alone leaves the
host bundle unchanged even after successful OTA. Synchronize release-facing
frontend/native versions and never bundle a stale host build. Dynamic framework
documents, APIs, Socket.IO and WebSocket traffic remain upstream; asset inventory,
installation and activation are distinct from backend/intelligence readiness.

Launcher icon delivery uses the same local asset authority as the app frontend. Android catalog normalization applies the service-owned framework relay URL rewrite to `icon_src` and `asset_base_url`; Electron already projects framework-owned asset URLs to its browser relay origin. External-origin URLs remain external. Code TE2's packaged `/apps/code_te2/static/icons/CODE_TE2.png` is included in both inventories; no duplicate icon download/store is needed. The launchers retain a 52px icon container and render the Code TE2 image at 40px. Android URL changes require a new APK, while launcher JS/CSS require client asset publication; server rebuilding/reloading alone does not publish these changes.

Launcher icon routing and the smaller Code TE2 image subsequently received user
live acceptance after client publication. Regression coverage verifies local
icon delivery with an unreachable upstream and preserves external icon URLs.

### Native app-view bridge

Code TE2 app views in Electron expose frozen `window.te2Electron` from `desktop_client/electron/src/preload/app-view-preload.ts`. The shared contract is `desktop_client/electron/src/shared/app-view-contracts.ts`.

Allowed app-view commands are:

| Command | Purpose |
|---|---|
| `inspect` | Return current URL, relay origin, configured framework origin, cache size, Electron/Chromium versions, and asset status. |
| `reload` | Reload the exact app view. |
| `home` | Return to the desktop launcher. |
| `read_client_identity` | Read the calling renderer role's stable Electron client identity from `$TE2_CONFIG_HOME/desktop-state.json`. |
| `reset_client_identity` | From the primary renderer only, atomically rotate both desktop editor identities and clear secondary presentation after Code TE2 removes the old reconstruction records. |
| `wait_for_app_prerequisites` | Await the first current Code TE2 Run Target projection after backend readiness; both primary and reduced secondary Code TE2 renderers use this shared app-shell gate, while all other apps are a no-op. |
| `force_asset_update` | Run the desktop asset updater. |
| `register_run_target_surface` | Register exact-frame `devRuntime` instrumentation metadata; it does not create a proxy. |
| `release_run_target_surface` | Release exact-frame instrumentation metadata; it does not tear down a running shell's proxy. |
| `open_sidebar_menu` | Present one bounded OS-native Sidebar dock menu and return only the selected action id. |
| `read_sidebar_presentation_state` / `write_sidebar_presentation_state` | Read or persist the bounded per-client Sidebar presentation state. |
| `place_sidebar_surface` | Create or reposition one persistent extension renderer over its DOM-owned embedded placeholder. |
| `detach_sidebar_surface` | Move a persistent extension renderer into an Electron-main-owned floating window, or reconstruct an ordinary URL surface there. |
| `focus_sidebar_surface` | Focus the exact detached surface presentation. |
| `close_sidebar_surface` | Close the exact detached presentation and request inline reattachment. |
| `reconcile_sidebar_surfaces` | Close native presentations absent from the current authoritative Sidebar ledger. |
| `refresh_sidebar_surface` | Explicitly reload the exact native Sidebar renderer. |
| `set_projection_probe_enabled` / `inspect_projection_probe` | Control and inspect the bounded native projection diagnostic probe. |
| `open_second_editor` | From the primary renderer only, open one selected admitted project path in the stable secondary editor client. |
| `sync_second_editor_project` | From the primary renderer only, reconcile the secondary presentation against the active project. |
| `place_second_editor_surface` | From the primary renderer only, place the retained secondary view over the Code TE2-owned grid placeholder. |
| `set_second_editor_dock_size` | From the primary renderer only, persist a bounded dock width in the current framework/project presentation record. |
| `set_second_editor_mode` | Change the secondary presentation among closed, docked, collapsed, and detached. |
| `second_editor_ready` | After the reduced renderer's local Monaco boot completes, let only that current secondary renderer release its queued canonical file-open intent. |

The command allowlist is exact-view and origin validated in Electron main. The
preload also delivers bounded detached-surface events only to that exact app
view. Code TE2 console workers in Electron app views register as
`main_page:<clientInstanceId>:<windowId>` with the existing
`electron:main_page` label. Browser and GeckoView use the same exact worker-id
shape with their own stable client identity providers.

### Detached Sidebar presentations

Detachment changes only the requesting Electron client's presentation. The
backend ledger and stable `surfaceId` remain lifecycle authority. For an
extension surface, Electron main creates one framework-partition
`WebContentsView` at the first embedded presentation, while Code TE2 owns a DOM
placeholder that reports its bounds and visibility. Hidden presentation makes
that view invisible without destroying it. Detach moves the exact same view
from the main window into a normal floating `BrowserWindow` with trusted local
header chrome; Attach moves it back over the placeholder. Neither transition
navigates the view, reconnects the trusted wrapper, or replaces the extension
document's JavaScript heap. A main-page reload temporarily hides the retained
view until the reconstructed host reports its current placement.

Detached foreground and docked rendering are separate projections. Activating a
detached icon continues to raise that window on every click, but the Sidebar
keeps the most recently displayed eligible docked surface instead of an empty
placeholder. Local rendering history is pruned against current visible/project
membership; cold fallback uses existing MRU selection. It does not create another
durable foreground owner. Actual focus in the displayed docked iframe activates
it through the existing client selection path. Electron persistent views report
focus with their exact surface/presentation identity; hidden, replaced or detached
views cannot claim embedded focus. No background fallback changes mention routing
or shared membership merely by being displayed.

Ordinary user URL and Run Profile surfaces keep the prior reconstruction path:
their detached frame starts at `about:blank`, receives the complete namespaced
`window.name` marker, and then navigates to the final URL.

The Electron Sidebar dock's icon/action, refresh, and app-drawer menus use the
exact-view native bridge instead of DOM dropdowns that cannot composite above a
sibling `WebContentsView`. The request is declarative and bounded to labels,
separators, enabled action ids, and coordinates. Electron returns only the
selected id; Code TE2 executes the existing action, so Electron never becomes
Sidebar lifecycle authority. Browser and Android retain one keyed DOM menu owner:
the launcher tap toggles its menu, while an icon long-press opens its menu once
per gesture. A matching native context-menu event cannot immediately close it.
The release click is consumed; a later tap on the icon closes its open menu.
Dock icons suppress text selection and native image dragging without changing
the separate slot-reordering gesture. Both native and DOM menus offer Close all
and kill for app slots: one backend ledger transaction closes all slots with
the selected app id, publishes the shared membership snapshot, and the host
then invokes the framework's existing app quit action once.

The trusted header exposes Attach, Refresh, Console, DevTools, exact Stop, and
Close. Attach or user Close publishes an exact reattach event. Extension
surfaces retain their deterministic client/surface presentation identity and
live renderer; ordinary URL surfaces recreate an inline iframe with a new
transient presentation id. Stop travels back through the existing
project/profile/shell backend action and never kills Framework-Shells directly
from Electron. Backend ledger removal, app-view loss, renderer loss, framework
retarget, and process exit close the native presentation without recreating
stale inline state.

Detached window lifetime remains independent from Run Target listener lifetime.
The exact `ownerId + shellId` framework projection owns primary and auxiliary
relay listeners; detach, attach, window close, and iframe reconstruction do not
release that group. Runtime/cache/console instrumentation remains surface-scoped
and is applied before either embedded or detached navigation.

Run-target listeners are owned by Electron main, not the renderer. Electron main
also owns a direct strict-MessagePack Code TE2 UI IPC client which receives the
authoritative owner/shell route projection. Electron app navigation loads the
shared app shell immediately, so the framework-owned lifecycle/readiness SSE
remains visible and authoritative. After backend readiness and before Code TE2's
frontend template is injected, the shared shell asks the exact-view preload to
await one current Run Target projection event; other apps have no native
prerequisite. The preload exposes no Run Target resolve operation, and neither
readiness layer polls. App-view navigation does not tear down a still-running
shell's group. Electron closes all relay listeners and active streams when the
framework connection changes or the desktop process exits.

### Second editor surface

Electron exposes one **Open in a Second Window** surface. Each physical
renderer retains a stable `clientInstanceId`, but declares its logical
`mainPageClientInstanceId` and primary/secondary area during connection.
`editor_renderer_bindings.py` fixes that association for the worker lifetime;
RPC payloads cannot reassign it. This uses the existing app identity trust
boundary, not a new external authentication mechanism. Updated Electron
preload/main code supplies the parent identity; older Electron clients must
update before opening a secondary renderer.

`ProjectSidecar.editor_open_state` owns shared document membership and ordered
per-logical-client area placements, independently of bounded recent-file history.
Unknown clients default existing documents to primary. Direct secondary opens
need not add a primary presentation for that logical client. Close requests
carry project-generation and state-revision fences: closing one of two local
presentations is local; closing the last local presentation closes the shared
document everywhere, even if another client presents it in both areas. Only
that global close publishes DocumentClosed. Disconnect does not close documents.
Foreground remains renderer-specific in `client_foregrounds`; UI open-state
projections carry only that renderer's area membership. Closing a tab preserves
persisted draft content. Secondary area closure removes its working-file
placements in one revision/project-fenced backend transaction before mobile or
Electron disposes the presentation; last-local files close globally while local
primary copies remain open. A secondary boot with assigned working files but no
foreground and no active/pending content rehomes orphaned placements to primary
and publishes its repaired foreground. It does not infer closure from disconnect,
remove global documents, disturb valid secondary views or replace history.
The shared File menu captures the backend-selected focused renderer before
opening a picker or prompt. Open/save/close, edit, find and line-jump intents
revalidate its trusted same-main-page association, live connection, project
generation and foreground path at execution; they never fall back to another
renderer after a dialog. Close retains the open-state revision fence. Save As
validates the source snapshot separately from its destination. New retains its
primary-host reset behavior pending an explicit secondary untitled contract.
`startWorkingEditorRuntime` returns an instance handle (`ready`, `dispose`).
`disposeInlineEditorHost` aborts pending asset/import boot and disposes an active
instance before clearing its DOM, without closing backend documents or removing
shared assets. Boot admission is per root, with a distinct validated renderer
identity for each concurrent working mount. Repeated calls for one root share
its result; contradictory/duplicate identities fail before host DOM changes.
Failed roots do not retry silently. Disposal releases that renderer admission
for a fresh root; a stale root cannot release a replacement's admission. The
disposed root itself remains terminal. Shared styles target host markers rather
than a unique `editor-frame` ID. Visible secondary presentation remains isolated
until its container/focus cutover.
`editor_renderer_context.ts` snapshots a validated renderer/main-page/role
identity per runtime. Inline boot accepts an explicit identity; existing isolated
pages default to their configured identity. Editor/WBA socket queries, mirror
source matching, quick fixes and mobile role use that snapshot. Readiness and
project-switch gates are per instance: host notifications and WBA acknowledgments
update the same object consumed by workbench barriers, not page-global fields.
Renderer-owned UI, Editor and WBA connections explicitly bypass Socket.IO's
manager cache (`RENDERER_SOCKET_IO_OPTIONS.forceNew`). That cache is keyed by
origin/path, not the renderer query. Passing a new identity query to another
namespace on a cached manager does not replace its Engine.IO handshake identity;
without isolation, cold-boot order can bind both editors to primary and converge
their foregrounds. Tests exercise the shipped Socket.IO client and both boot
orders, not only option-recording mocks. Other generic RPC callers retain their
existing multiplexing default unless they request an isolated connection.
Working editors acquire a shared TextMate lease per window/Monaco realm.
Its catalog, grammar factory and language-wide token providers outlive any one
editor; new grammar requests use a remaining owner's editor RPC transport.
Final release disposes providers and invalidates pending publication. Snippet
syntax-provider leases similarly restore a live survivor or clear on last
release, preventing retained snippets from calling a disposed editor.
Both primary and secondary working-file tabs use `createFileTabsController` and
the shared `file-tab-styles.ts` chrome. Secondary consumes only its UI RPC
placement/foreground/decoration facts, never the primary page's window state.
Tab activation and revision/generation-fenced close reuse existing host RPCs.
Ordering is optional local presentation state keyed by project, main-page id
and area; legacy primary order seeds the new primary key. Unknown membership
and global final-close remain backend-owned. Tab-cycle routing queries the
existing mount input owner, so only the active area responds. Controller
disposal removes global/document listeners, reorder timers/scroll locks and
context menus. Historical content hides the working strip instead of becoming
a working-file tab. Ordinary browsers move one working mount between the drawer
and desktop grid as the host layout changes.
Electron and mobile both mount the docked working shell directly in the host page.

Electron creates a framework-partition `WebContentsView` for a detached working
editor in a frameless `BrowserWindow`. Attach remounts the docked working shell
with the same secondary client identity. Historical comparisons use an isolated
native renderer even when docked. Close disposes the
renderer only after the existing fenced backend area-close succeeds; collapse
and detach do not close documents. Closing one tab uses the existing local
presentation/global-final-close transaction instead. The reduced renderer
mounts one inline Monaco surface and a working-file tab/action header. Its Save,
Save As, Discard Draft, file open, and WBA traffic use its own
authenticated UI IPC, Editor, and WBA identities; Editor-originated Save, Focus,
and Blur notifications target only that client's presentation room.

When embedded, the primary Code TE2 page reserves a grid column below the
shared toolbar and between the primary editor and Sidebar. For historical
comparisons and clients using the older native dock, a DOM placeholder
reports CSS-pixel bounds and visibility through the exact-view preload;
Electron applies the primary app-view zoom and places the retained native view
over it while leaving the primary app view full-sized. The primary tab strip's
Electron-only right-click/Context Menu action opens the clicked admitted path in
the secondary client without activating it in the primary client. The reduced
renderer may use the shared Code TE2 app-readiness prerequisite, but placement,
project synchronization, and path-open initiation remain primary-only native
commands.

The reduced boot removes only the primary template's visual nodes and retains
the injected link/style/font assets required by Monaco, its breadcrumb widget,
and Codicons. In docked mode, a primary-page drag handle owns the boundary. It
temporarily hides the sibling native view so the primary page keeps pointer
capture, updates the grid column during the gesture, and commits the final
bounded width through `set_second_editor_dock_size`. The existing Electron
presentation store remains the sole dock-size authority; Code TE2 layout
`localStorage` does not retain that value.

Secondary presentation readiness is a local renderer barrier. The inline host
publishes a boot promise that settles only after Monaco creation, editor socket
subscription, and the local `editor_ready` publication step complete. The
reduced renderer then acknowledges presentation readiness, allowing Electron
main or the mobile parent to deliver its queued file-open command. The backend
`ui.editor.ready` echo remains an idempotent reconnect/compatibility signal, but
it is not the prerequisite for native presentation readiness: gating the queued
open on that echo creates a cycle in which no secondary model can be established.
Boot failures reject the local promise and remain visible instead of falsely
releasing the queued open.

Versioned `$TE2_CONFIG_HOME/desktop-state.json` atomically owns distinct primary
and secondary client identities, existing Sidebar presentation, and bounded
secondary presentation keyed by configured upstream framework origin plus
canonical project path. It migrates the former identity and Sidebar files once.
The loopback relay origin is never a native presentation persistence key. Browser, GeckoView,
and Cefrium do not receive this Electron-native placement contract; their mobile
secondary presentation uses the portable drawer contract below.

Cold restoration is WBA-gated in Code Server mode. The primary page may restore
and visibly attach its own Monaco model immediately, but it retains the latest
secondary-project request until the backend projects authoritative adapter
`ready`; only then does it ask Electron to recreate a persisted non-closed
secondary renderer. A manual **Open in a Second Window** action awaits the same
event-driven readiness promise. Monaco web-worker mode is exempt because it
intentionally has no WBA lifecycle.

When the Python app worker restarts while the global WBA Framework-Shell
survives, the shell manager re-subscribes to its pipe and performs one
`adapter.status` adoption handshake. It accepts only a connected extension-host
session for the exact active workspace, or explicitly retargets a connected
session before publishing `ready`. A late WBA `adapter/ready` event repairs
Python state after a slow `adapter.connect`; there is no readiness polling. This
prevents the restored secondary foreground from racing extension-host
initialization while preserving the rule that ordinary visible Monaco opens do
not wait for WBA acknowledgement.

### Mobile second editor surface

Eligible mobile browser profiles, GeckoView, and Cefrium expose the same
**Open in a Second Window** document semantics through a retained direct element
in the bottom drawer for working documents. Capability comes from the mobile/native
client identity, never from a narrow desktop viewport. The host reuses the portable
reduced editor with an injected presentation bridge and independently persisted secondary `clientInstanceId`
and its own authenticated UI IPC, Editor, and WBA lanes. Its canonical file is
the existing `ProjectSidecar.client_foregrounds` entry for that client; shared
membership, drafts, writes, diagnostics, and WBA documents remain unchanged.

Ordinary mobile browsers store a separate primary/secondary identity pair in
browser storage. GeckoView and Cefrium store both installation identities in
Android application-private preferences and expose the requested role through
their existing native identity bridges. Reset rotates both ids in one native
transaction. The random process-local framework relay origin is never identity
authority.

The mobile host owns drawer visibility and the direct presentation lifetime.
Collapse and mobile breakpoint exit retain the mount and its backend
foreground. Close is different: the authenticated secondary UI IPC client asks
backend to close its area membership with project/revision fences, and the host
disposes the mount and removes the **Second Window** tab only after success. An
explicit `clientForeground.path: null` is authoritative empty state and never
falls back to the primary/shared `currentPath`; a newly observed secondary
identity also starts empty instead of seeding from shared MRU. The retained
shell reports its exact foreground to the host, so the tab is visible only
while that foreground is populated. Explorer file cards send a validated
file-only request through `/rpc/explorer`; Python checks project containment and
document admission, then notifies only the invoking client's UI IPC room. The
secondary renderer performs the canonical open, so the host reveals the tab
only after that open succeeds, the primary foreground does not move, and no
document content is copied through a presentation bridge. Working commands use
direct typed callbacks; historical comparisons alone use a same-origin isolated
frame (`te2_secondary_isolated=1`). Returning working/empty content replaces that
frame with a fresh direct mount. Historical Monaco never mounts in the main
document, and presentation replacement never reloads the whole main page.

Mobile input presentation follows the same boundary. The parent retains the
single two-row special-key dock and remembers the last positively focused
Monaco role; Terminal focus remains a temporary independent override. Each
editor renderer creates its own translucent action rail, but the host projects
the active role so only the primary or secondary rail is visible. Secondary
working keys use the same-window role-addressed event bridge, with no iframe
forwarder. Focus returning to primary changes the shared active role, while the
single panel and sticky/consumed modifiers keep their existing owner. Isolated
historical keys retain their validated frame bridge and read-only allowlist.
Hiding, collapsing, closing or destroying the secondary restores primary input
ownership. Native keyboard recovery and Cefrium dismissal resolve host markers,
not a duplicate `editor-frame` ID.

Secondary shell disposal aborts pending boot, removes its document/window hooks
and disposes its UI RPC client. Working-runtime cleanup disconnects only its
created Editor/WBA namespace socket instances after transport/provider/model
cleanup, never a shared manager or another editor's sockets. Late client-library
loads, notifications and callbacks cannot resurrect the disposed presentation.
Electron's direct shell hands detached presentations to the native registry.

The portable reduced header consumes the auxiliary client's exact diagnostics
count projection and renders the same error/warning pills as the primary
editor. Its Next Issue action stays on that auxiliary UI IPC lane. A translucent
mobile Second Window shortcut exists only while the auxiliary foreground is
populated and reopens a locally dismissed or collapsed drawer without choosing
or creating a file.

The former bottom-drawer Problems presentation is removed. Explorer Diagnostics
remains the project-wide diagnostics UI, while a nonvisual host projection keeps
summary/export consumers independent of hidden DOM.

Opening the bottom-drawer shell is presentation-only. Console, Extensions,
Code Inspector, and Second Window may open an otherwise empty drawer without
constructing xterm, connecting `/terminal`, or creating a PTY. Terminal runtime
initialization occurs only when the Terminal tab or an explicit terminal command
is selected.

Panel resize handles use one primary-pointer gesture with pointer capture and
`touch-action: none`, not the legacy full-screen iframe shield or competing
mouse/touch streams. Page-level capture is the fallback when element capture
is unavailable. Only actual iframes temporarily receive `pointer-events: none`;
their previous inline value/priority and page cursor/selection styles are restored
on release, cancellation, lost capture, blur, hidden page or disposal. Reinitializing
the manager disposes the old binding. Existing drawer clamps, layout persistence
and Electron secondary-view resize start/move/end callbacks remain unchanged.

### Desktop shell behavior

- Native Quit validates the current `/app/<app_id>` URL, posts only that app's quit endpoint, and returns to the desktop launcher without terminating Electron.
- The native context menu contains only Copy and Paste and invokes the focused renderer's native commands directly.
- Offline framework state leaves the app view intact and exposes a native-header route back to the local launcher. Recovery clears that control without restarting Electron.
- Electron modal/dialog windows use the shared modal presenter and retain parent-modal ownership without global always-on-top behavior.
- Floating custom surfaces have incarnation-scoped unload/observer callbacks;
  retired popup events cannot close a successor or clear its portal records.
  Queued close-focus restoration yields to a newly opened surface, preventing
  a New Project → picker handoff from focusing the main page and triggering
  Electron's close-on-focus-handoff policy. Dialog dropdowns resolve their current
  owner document when opened, since live controls may have been adopted into
  the floating window. New Project uses the existing modal frame/declarative form,
  with conditional clone URL and unchanged Explorer/backend creation intent.

Validation owner docs live in `desktop_client/desktop_client.md` and `desktop_client/electron/README.md`.

---

## 39) WBA Logical Documents And Multi-File Extension Handling

Editor admission precedes sidecar mutation. Source files including `.sh` are
accepted; known binary/media/object/font formats, extensionless executables and
disk/draft content above 375 KiB are rejected. Background hydration does not
bypass this policy or turn browser model residency into logical membership.

Code TE2 now separates each client's visible editor from semantic working-set
hydration. Every stable client renders at most one foreground Monaco model per
editor surface, while WBA retains one shared extension-host document per URI and
one synthetic editor facade per `clientInstanceId`. Multiple Electron and mobile
surfaces may therefore point at the same URI without duplicating the logical
document or stealing one another's active editor identity.

Host file-open intent does not preflight a boot snapshot. The frontend may use its last projected project root only to form a tentative path, then sends the request directly to Python; the backend's canonical returned path drives visible-open acknowledgement and editor connection for the originating client. A failed host-state refresh preserves the last valid frontend projection. Lightweight `scope: hostState` refreshes are single-flight in the frontend, while complete backend boot snapshots share only their disk-heavy core assembly across concurrent clients and materialize each requesting client's exact editor SSOT off-loop before returning. Initial UI IPC connection does not trigger a duplicate resync; only a genuine reconnect requests fresh host state.

### Authority split

- `ProjectSidecar` recents provide the shared bounded admitted/open set.
- `open_state_backend.py` and bounded `ProjectSidecar.client_foregrounds` provide one reconnectable foreground per stable `clientInstanceId`; legacy `last_file` is migration seed only.
- Each foreground entry retains its authenticated `primary` or `secondary` client role. Removing a shared document commits membership and all affected foreground transitions atomically, then publishes one `DocumentClosed` fact: affected primary clients move to shared MRU, affected secondary clients clear, and exact-client editor SSOT replaces or disposes their Monaco model.
- Shared open-state projections carry membership only and never dispose or clear a client's Monaco model. Exact-client SSOT and file-open notifications own visible model creation and replacement.
- `ProjectSidecar.document_state_revision` plus its bounded 256-entry `document_revisions` map order path-scoped content state. Evicted paths fall back to the global watermark, so pruning cannot lower their next revision.
- Python owns sidecar-to-WBA projection in `logical_document_reconciler.py`.
- WBA owns extension-host document lifetime in `workbench_protocol_proxy/node_workbench_adapter/src/workspace/document-registry.ts`.
- WBA retains one shared, role-neutral logical document registry and extension host while projecting one synthetic editor facade per stable client. `windowId` remains metadata; Electron's secondary editor follows this rule by allocating an explicit second stable client rather than inferring authority from a window.
- Client-sensitive extension commands, menus, editor state, and navigation pass through one fair bounded operation gate. Ordinary concurrency is FIFO even for the same client. Only an in-process operation token or an exact registered `requestId`/`operationId` round trip may reenter the owner; client-id equality alone is never reentrancy authority. A bounded lease or reset rejects the owner and queued callers so one stalled operation cannot poison every later client.
- The direct WBA Socket.IO boundary authenticates and injects `clientInstanceId` plus metadata-only `windowId`. The worker editor and UI IPC lanes additionally carry the authenticated client role; WBA does not infer that role from a window. Request normalization must preserve the WBA identity through `vscode.openFile` into `WorkbenchClient.openFile`; otherwise the client facade cannot acknowledge the active document, leaving hover and semantic-token requests blocked even though shared extension-host diagnostic pushes can still arrive.
- Draft-aware materialization is centralized in `monaco_editor/editor_backend_services/document_materialization_service.py`.

### Draft-first WBA initialization

`workbench_document_initialization.py` captures the bounded opened set using
the existing sidecar snapshot/materializer. The existing local pipe
`adapter.connect` / `adapter.reconnect` request carries `initialDocuments`:
project path/generation, open-state revision and exact text, content SHA,
content identity, base SHA and dirty state for each document. WBA validates the
complete handoff and publishes those bodies as the first `addedDocuments` DTOs
after the extension-host handshake, before connect completion. It does not
open disk first and rely on a remote client to correct the text later.

Ordinary backend file opens send `vscode.documents.initialize` over that same
pipe using the already materialized editor payload before client notification.
If intelligence is unavailable, the visible editor may still open; its WBA
attach waits for initialization (bounded, reset-cancellable) and fails explicitly
rather than substituting disk. Missing paths discovered by the existing
metadata reconciliation use this initialization method as well. Initialization
and logical hydration methods are not admitted from HTTP/browser RPC.

Initialization is create-only: retained entries survive late/repeated payloads.
Foreground `vscode.openFile` is a presentation attach, including force-refresh,
new-generation and multi-client reopens. It cannot read disk or replace shared
document text. Extension-host `$tryOpenDocument` also waits for the connect
initialization barrier before checking the registry. Extension-requested files
outside the already opened set retain their existing document-content behavior.
Client initial-open, SSOT replay and reconnect no longer synthesize `didChange`
to repair a disk-backed WBA model. Actual edits and guarded mirrors retain their
existing direct intelligence path.

Each registry entry records the version last established/acknowledged by the
backend. Revision-scoped reconciliation may update an unchanged backend version
even if presentations are attached; it may also acknowledge identical current
text after draft persistence. A newer differing client edit remains protected.
Thus draft updates, save/discard and disk invalidation do not rely on reopening
the editor, and a stale backend snapshot cannot erase unpublished text.
Project/generation/revision/hash admission and reset invalidation remain required.
Matching Python domain, WBA outputs and client assets are one activation slice.

### Metadata-first reconcile

`logical_document_reconciler.py` builds a metadata-only snapshot:

- `projectPath`
- `projectGeneration`
- `openStateRevision`
- `activePath`
- bounded `background` descriptors

Background descriptors carry only identity first: path, `contentIdentity`, `baseSha256`, and dirty state. For unsaved drafts, identity is the draft content SHA. For clean files, identity is a stat tuple. This lets WBA decide what it already has without Python materializing every background file.

WBA exposes two stdio JSON-RPC methods through the existing adapter control plane:

| Method | Purpose |
|---|---|
| `vscode.logicalDocuments.reconcile` | Accept sidecar metadata and return only missing or content-stale hydration requests. |
| `vscode.logicalDocuments.hydrate` | Accept exact materialized text for one requested background document. |

Hydration carries exact content, language, content/base identities, dirty state, and reconcile-time active epoch. Stale project generations, open-state revisions, active epochs, and active-document replacement are rejected.

Before WBA reconciles that Python snapshot, `WorkbenchClient` injects the exact
union of every retained client facade path and every in-flight open. Those paths
are protected from release and from overwriting newer client-owned text even
though Python's metadata snapshot intentionally has no global active path.
Presentation ownership alone does not prohibit initialization of a missing
document or revision-guarded updates to an unchanged backend-owned version.

### Document and editor lifetime

The document registry has no global `active`, `background`, or provisional role.
It owns one shared document entry per canonical path. Client foreground is a
separate reference set derived from the synthetic editor-facade map plus
in-flight opens. A new client opening an already-retained URI gets a distinct
editor id while reusing the same extension-host document; switching one client
removes and replaces only that client's prior editor facade.

The shared document entry owns content, language, document version, and
extension-host lifetime, but it does not own a frontend open generation. Each
client editor facade owns its own current generation. Every document-backed
activation, provider request, and `didChange` therefore enters the fair
exact-client projection gate with the authenticated `clientInstanceId` before
consulting that facade. This prevents one client's newer generation from making
another client's valid edits or intelligence requests look stale when both
surfaces display the same URI.

A normal client tab switch therefore does not duplicate `addedDocuments` or
cause LSP close/open churn. Logical reconciliation releases a document only when
it is absent from the shared desired set and from every client/open reference.
Workspace switches release all retained documents and editor facades.
Extension-host reset clears WBA-local registry, facade, correlation, and gate
state.

After a client foreground open, WBA publishes `document/activeChanged` with that
client identity over the existing framework-shell pipe so Python schedules
latest-wins reconciliation. Draft changes, workspace-file changes,
adapter-ready/reset, and project-switch facts also drive reconciliation. There
is no timer, polling path, new socket, or Python editor-intelligence hop.

### Foreground transaction and reconnect boundaries

A foreground switch first creates and attaches the replacement Monaco model,
then disposes the detached previous model. After the expected URI is visibly
attached, the transaction invokes one canonical `openFileFlow`; visible
`editor.openComplete.publish` remains independent of that WBA promise.

`editor.modelReady` is only a frontend-to-Python lifecycle notification. It
does not flush a WBA open or replay providers. A genuine direct-WBA Socket.IO
connection calls `te2.resync`; that replay remains socket-scoped. The active-model
phase is separate because the socket can win the cold-start race before the first
Monaco model exists. A deferred phase is retained and, when the model attaches,
flushes its WBA open, hydrates providers, reapplies retained diagnostics, replays
the language and invalidates semantic tokens. A semantic provider arriving after
the model invalidates that matching language immediately. This covers both
orderings without polling, synthetic typing, or making ordinary file switches
replay workspace/provider/webview state.

Semantic-token ownership follows VS Code: WBA pushes provider registration and
change events, while an attached Monaco model pulls the actual full/range token
DTO through that provider. Diagnostics remain extension-host pushes. The direct
semantic bridge gives the ext-host operation 30 seconds and its outer WBA RPC
36 seconds so a cold basedpyright provider is not discarded by the generic
12-second browser deadline. Monaco cancellation is checked before dispatch and
again before applying a late result. This bound is not polling or a retry; a
future generalized queued-request lease/heartbeat protocol remains a separate
transport change.

WBA treats a same-client, same-path open with the same non-null generation as an
idempotent duplicate. It does not reread disk, replace text, clear dirty state,
advance the document version or mutation epoch, emit another active-document
event, or invalidate prewarmed semantic tokens. A newer generation remains a
real facade refresh and retains the draft-safe full-text synchronization path.
An A -> other file -> A reopen therefore replays A's facade and current
generation even when another client still retains A's shared document. If the
full text is byte-identical, this replay does not fabricate an edit, duplicate
the extension-host document, advance its version, or cause LSP close/open churn.

### Extension activation and language resolution

WBA extension activation is extension-agnostic:

- `extensions/activation-events.ts` derives declared activation events and Code OSS implicit activation events from each executable extension manifest's `contributes` map.
- Missing or `plaintext` document language IDs are resolved from extension-contributed filenames, extensions, filename patterns, and first-line expressions.
- File open starts non-blocking language activation.
- Language-provider RPCs await both `onLanguage:<id>` and generic `onLanguage`
  before dispatch. Code Server activates every matching extension for those
  events; WBA does not choose one activation candidate.
- Provider selection is a separate document-scoped step. WBA matches every
  registered selector against the exact language, scheme, authority, and path,
  then aggregates where appropriate. Completions retain individual providers for
  Monaco's suggest model, with WBA rechecking each pinned selector. This includes valid pattern-only
  selectors without a `language` field, such as HTML-to-CSS completion
  providers registered for `**/*.{css,scss,less,sass,styl}`.
- Extension-host `workspace.findFiles` calls are handled generically through
  `$startFileSearch`. WBA searches the requested relative root or active
  workspace, honors explicit include/exclude glob patterns and `maxResults`,
  and returns remote-workspace URI components. This scan is part of provider
  initialization for extensions that derive completion state from other files;
  returning a fabricated empty result activates the extension but leaves its
  provider semantically empty.
- Missing background documents must be published before `onLanguage` activation so newly-started language clients discover the complete open set.

The visible frontend open path does not wait for WBA background hydration. `editor.openComplete.publish` is the control-plane acknowledgement that visible open completed; WBA and agent hydration remain outside that critical path.

---

## 40) Code Inspector And Navigation

Code Inspector is a backend-retained bottom-drawer projection for References, Implementations, Call Hierarchy and Document Symbols. It is not a direct frontend-to-frontend channel and does not add a new socket or HTTP endpoint.

Symbol navigation carries `symbol_range` (full symbol extent), `place_cursor`
and `focus: false`, with `scroll_y: center`, from the Inspector through host
file-open to the editor. `host/file_ops_backend.py` forwards these bounded options,
including existing scroll aliases; the shared editor-open service validates and
canonicalizes them. Do not rebuild a host payload that retains line/column but
silently discards the accent or no-focus cursor-placement intent. The renderer
keeps symbol decoration separate from Find/Inspector-result highlights. Tests in
`tests/test_host_symbol_navigation.py` exercise the real host handler and editor
service together, mocking only persistence/file materialization and transport.

The Inspector panel's bottom-right clear control sends `clearHighlights` through
`ui.host.codeInspector.command` with the retained request ID. The backend rejects
stale IDs and notifies the editor; it does not discard the result projection.
The editor clears both result and symbol-target decoration channels, suppresses
reapplication for the cleared request across ordinary editor resyncs, and reenables
highlighting when a new inspection request starts. Search/Find decorations,
cursor, selection, and drawer presentation are unaffected.

Contents search, References, Implementations, and Call Hierarchy share one subtle navigation-result decoration style with minimap and overview-ruler markers. Call-hierarchy highlighting includes the retained root and expanded current-file call nodes. Document Symbol navigation keeps a separate outline-only target decoration, also represented in the minimap and overview ruler. Closing the Contents search overlay always publishes an authoritative highlight-clear fact even if frontend deduplication state was reconstructed or lost.

### Flow

```text
editor context action
  -> direct /wba request
  -> WBA provider dispatch and normalization
  -> editor publishes normalized projection through /rpc/editor
  -> Python retains revision-guarded projection
  -> worker event bus publishes CodeInspectorChanged
  -> /ui_ipc projects host bottom-drawer state
```

Key backend files:

- `code_inspector_backend.py`
- `code_inspector_projection.py`
- `code_inspector_events.py`
- `monaco_editor/editor_code_inspector_runtime.ts`
- `workbench_protocol_proxy/node_workbench_adapter/src/extensions/intelligence/code-navigation.ts`

WBA performs Code OSS document-selector scoring/order, semantic provider dispatch, reference/implementation merge-sort-deduplication, and lazy call-hierarchy session management. Reference and implementation locations are enriched with source previews capped at 240 characters; preview reads are deduplicated per file with bounded concurrency. The editor replaces the active file preview from Monaco's live model so unsaved text remains authoritative.

Lazy call-hierarchy expansion and release return through backend-mediated editor commands. Browser reload does not release a WBA call-hierarchy session; project switch, adapter reset, replacement, or worker teardown invalidates it. Document Symbols uses the existing `symbols` -> `vscode.documentSymbols` WBA route against the open document (including its draft overlay). The touch inspection island exposes a structural SVG action. `src/code-inspector/document-symbols.ts` preserves provider hierarchy and one-based selection ranges, maps zero-based VS Code SymbolKind to vendored codicons, and bounds snapshots to 2,000 visited entries / 32 levels with explicit truncation. Invalid ranges are not converted into first-line jumps. Clicking a row navigates to its selection range through existing host file navigation without force-refreshing the model; the twisty expands independently. Rerun the action to refresh the snapshot. Requests reject changed paths, versions and replaced models; existing project/adapter resets clear retained state. Historical syntax-only views remain outside WBA inspection.

Go to Definition is intentionally separate from the retained Code Inspector drawer mode. It is a direct editor-to-WBA action that invokes selector-ordered definition providers, returns the first canonical target, and navigates through backend-owned `editor.open` with `focus: false` and centered reveal.

---

## 41) Code-Server Installer

The private Code Server installer is pinned to Code Server 4.130.0 and serialized by a cache-scoped filesystem lock. Startup never downloads or probes the executable; installation only runs after user confirmation through the existing UI IPC path. Successful launch can persist a pre-ledger installation migration.

### Linux

Linux uses the official standalone Code Server installer:

- `code_server_bootstrap.py` downloads `https://code-server.dev/install.sh` with a bounded 1 MiB script limit.
- The installer runs with `--method=standalone`, `--prefix=<stage>`, and `--version 4.130.0`.
- Installation happens in a staged TE2 data prefix, then atomically activates the staged prefix.
- The official installer emits an absolute launcher symlink into the staging prefix. TE2 verifies that the target remains inside the staged tree and rewrites it as a relative in-prefix symlink before activation.
- Prefixes created by the former broken relocation are repaired without downloading the payload again when possible.
- Explicit installation validates the exact private `lib/code-server-4.130.0/lib/vscode` tree. It does not walk launcher parents to `/lib`, where a system Code Server installation could otherwise be mistaken for the private runtime's bundled workbench.

### Termux / Android aarch64

Termux uses a TE2-published package instead of the official installer:

- Installs only the package's declared runtime dependencies with `apt`.
- Downloads the TE2 `0.2.327` `code-server_4.130.0_aarch64.deb` release asset.
- Verifies the published SHA-256 before extraction.
- Manually extracts `lib/code-server` into the staged TE2 prefix.
- Creates a private relocatable shell launcher under the TE2-managed prefix.
- The persisted Termux layout identifies that launcher's adjacent `lib/code-server/lib/vscode` tree directly rather than evaluating its shell-local `$ROOT`; existing managed prefixes do not require reinstallation.

The bootstrap does not register the Code Server package with `apt` and does not vendor the 709 MiB Code Server tree in the repository.

The managed executable and its mutable user state have separate ownership:

- the pinned executable remains under `$TE2_DATA_HOME/code_server/4.130.0`;
- Code TE2 owns private code-server user data, installed extensions, extension
  registry, and generated User settings beneath
  `$TE2_DATA_HOME/code_te2/code_server`;
- the code-server Unix socket is
  `$TE2_RUNTIME_HOME/code_te2/code_server.sock`;
- WBA receives the exact extension manifest and User settings paths through its
  Framework-Shell environment; protocol IDs ship in its imported map. It never probes
  the user's global `~/.config/code-server`; and
- generated probe records stay beneath `$TE2_CACHE_HOME/code_server/probes`.

Extension install and uninstall commands receive both the private
`--user-data-dir` and `--extensions-dir`. Existing global code-server data is
left untouched and is not imported during startup.

### Open VSX marketplace installs

Marketplace installation does not reject UI-only `extensionKind` metadata:
extension-host placement is not an API compatibility verdict. The overlay warns
that UI extensions have limited support and compatibility varies; install
eligibility does not promise that every contribution works. Artifact identity,
exact version and digest validation remain mandatory. Explorer overlay close
buttons are right-aligned, separate from the drawer close control.

Open VSX resources accept identity-preserving unqualified and allowlisted
platform-qualified paths, including real icon filenames such as `logo.jpg`.
Detail/install selection follows the backend host, never the renderer platform
or the arbitrary artifact returned by an unqualified endpoint. Linux/macOS/
Windows prefer their architecture target then universal; Termux prefers universal
then its explicit Linux architecture compatibility artifact (never Alpine/musl).
Detail displays the selected target and warns that bundled Linux native servers
may require a Termux-installed replacement. Metadata and artifact/digest redirects
must retain exact publisher/name/version and selected target; checksums remain
mandatory. Unsupported targets fail rather than installing another architecture.

The Explorer extension overlay has mutually exclusive Marketplace and Installed
panels. Installed user entries come from the existing extension registry list;
selection reuses marketplace detail, with local package-derived metadata fallback.
Installed list/local-detail icons use the manifest-declared `icon` through
`/api/app/code_te2/extensions/icon?id=...&version=...`, not arbitrary renderer
paths or gallery substitutes. The domain resolves only managed user-extension
resources with version/path/symlink guards and a 1 MiB read limit. PNG, SVG,
JPEG, GIF and WebP use explicit image MIME types; native HTTP adds nosniff and
sandbox CSP for SVG/document safety. Missing/invalid images fall back to the
puzzle glyph. Older registry entries read the declared icon from package.json
without a registry rebuild. This dynamic route is upstream, not client assets.
The selected installed extension's gear hands off to the existing scoped settings
dialog, retaining current User/Workspace values. It does not install/restart WBA.

README expands beneath detail action buttons and loads lazily through the detail
RPC (`readme: true`, exact selected `version`). Backend remote/local reads and
frontend admission cap the UTF-8 body at 1 MiB. Open VSX `files.readme` redirects
are identity/HTTPS-origin guarded before each hop; local fallback uses only the
registered user extension tree and rejects symlink escapes. Markdown uses vendored
streaming-markdown 0.2.15, inert raw HTML and HTTPS-only links/images. The existing
hljs runtime highlights known fences up to 64 KiB; other fences remain plain text.
Prose/images are viewport-bounded, tables/code have independent horizontal scroll.
Late selection results are discarded. TextMate README highlighting is deferred.

Open VSX search and detail views use the public metadata API, but marketplace installation does not delegate extension selection to Code Server's gallery client. TE2 resolves the requested extension and exact version from Open VSX metadata, validates that the artifact and digest URLs belong to the same namespace/name/version under the Open VSX API, and accepts only the corresponding identity-preserving redirect through the Open VSX Eclipse content CDN.

The VSIX and published SHA-256 are downloaded with explicit byte limits. The artifact is streamed to a temporary file, verified before use, and removed on success or failure. TE2 then invokes the existing managed-runtime local-VSIX install path with the private `--user-data-dir` and `--extensions-dir`, and verifies that the expected extension id is present after installation.

This artifact-driven path is required on Termux because Node reports the Android platform and Code Server consequently classifies the gallery target as web. Its gallery client filters out workspace-only extensions before installation even when the extension's Linux/server process is usable on Termux or configurable to use a Termux `apt` language server. TE2 therefore does not hard-code language or extension exceptions and does not fall back to `publisher.name@version` gallery installation.

---

## 42) Android Cefrium Client

The standalone `android/cefrium` build pins Cefrium SDK/plugin 0.9.0 while reusing
the shared Android source and packaged assets. It is no longer a subproject of
`android/`: AGP 9.4 / Gradle 9.7.1 / JDK 25 / compileSdk 37 are isolated from
GeckoView's existing toolchain. GeckoView in `android/app` remains the primary renderer.

### Module boundary

The Cefrium module is intentionally isolated:

- `android/cefrium` owns its activity, layout, manifest, and Cefrium-specific local
  relay routing; its process-local `PersistentNetworkService` owns the
  `AndroidFrameworkRelay` lifecycle.
- It applies the `com.cefrium` Gradle plugin only inside the Cefrium module.
- The plugin must not be applied to Gecko variants because it generates Chromium resource classes and carries the large CEF runtime.
- The module shares the packaged asset model and common Android source, but remains an evaluation path until the primary-renderer decision changes.
- Keep at least 2 GB free before Android builds.

### Runtime behavior

Cefrium always loads TE2 through one dynamically allocated `127.0.0.1` relay origin owned by the shared `AndroidFrameworkRelay`, even when a configured framework host is reachable directly.

`CefriumApplication.attachBaseContext` selects `--javaless-renderers=disabled`
before the SDK initialization provider runs, preserving existing switches. SDK
0.9.0 lacks the native-only sandboxed service that Chromium otherwise selects,
causing a fatal `NameNotFoundException`. Use the SDK's existing Java-backed
services; reassess this compatibility policy when upgrading the SDK. Gecko is
unaffected. Activity or application `onCreate` is too late for this policy.

With SDK 0.9.0, main app, Inspector and Processes browser creation immediately
sets `setPinchToZoomEnabled(false)` before page loading. This native pinch policy
is independent of the older main-surface selection/readability corrections
described below, which remain intact. On 2026-09-18, Termux JDK 25/SDK 37 debug
isolation, all 47 unit tests and APK assembly passed. Native library stripping
was unavailable with the x86-64 NDK tools, so Gradle packaged those libraries
unstripped. The subsequent startup fix passed 49 tests; the user confirmed zoom
suppression and normal framework operation with the installed debug APK.
Non-debug variants and exhaustive cross-surface checks remain separate;
this does not establish a guarantee against every possible page-zoom path.

The relay behavior is:

- `/android-shell` and `/android-api` are handled locally.
- Declared installed editor assets are served locally.
- Other HTTP and SSE traffic streams to the configured TE2 target.
- WebSocket upgrades tunnel byte-for-byte to TE2.
- Changing the framework address retargets the relay without changing the browser origin; existing connections close so Socket.IO and other clients reconnect against the new target.
- Redirects pointing back to the configured TE2 origin are rewritten to the relay origin.

Only paths declared by Cefrium asset routing are served from installed assets. Dynamic API, Socket.IO, terminal, and app-worker traffic pass through the relay.

The activity provides the Android launcher and Settings behavior, native controls, app-scoped quit, native context menus, trusted-localhost clipboard permission, file-picker forwarding, renderer recovery, lifecycle pause/resume, native diagnostics, and TE2 console access. Electron has a distinct launcher implementation.

The main browser installs Cefrium's controllable download handler before any
page navigation. Each request waits for an explicit Android `CreateDocument`
result; picker presentation is serialized while accepted downloads may proceed
concurrently. Cefrium writes only to an app-private staging file. On completion,
TE2 copies those bytes off the UI thread into the chosen `content://` document
and removes the staging file. Picker cancellation, native interruption, browser
close, and Activity teardown cancel retained callbacks/download ids and remove
owned partial state. This path requests no broad storage permission. Automated
debug tests and APK assembly pass; live HTTP/`blob:`/`data:` acceptance remains
a separate device check.

Native app URLs retain `gv_native=1` for the established app-shell contract and add exact `te2_renderer=gecko|cefrium` identity. Code TE2 resolves Electron first, then the explicit Android renderer. A missing renderer on an established `gv_native=1` URL is legacy Gecko compatibility for APKs receiving newer OTA frontend assets; an unknown explicit renderer still fails instead of falling back to browser-local identity. Cefrium uses an exact-relay-origin `cefriumQuery` handler for stable installation identity and Run Profile surface registration, so it never waits for Gecko's WebExtension bridge. The app shell persists and forwards valid explicit renderer identity across its own navigation.

Cefrium shares Android-owned Tools state and remote-app health semantics. The selected tab persists, but overlay visibility is scoped to the current native app-header session and each newly appearing header starts with Tools closed. Console and a persistent Processes browser are supported, with Processes loaded from the relay's `/fws` route. Missing-worker or terminal-readiness snapshots must occur three consecutive times before returning to the launcher. Unreachable or invalid health responses preserve the current app and reset the failure sequence.

The high-level Cefrium wrapper does not expose CDP, but its bundled Chromium runtime includes an application-private `DevToolsServer`. Cefrium relays that abstract-domain socket through a dynamically allocated loopback-only listener, uses one browser control channel for event-driven page-target discovery, and attaches the selected target with a flattened CDP session. Kotlin owns the target picker and persists selection; a separate persistent Cefrium browser hosts the packaged Inspector frontend and exchanges raw protocol messages only through its exact local-asset `cefriumQuery` bridge. Framework Socket.IO and UI IPC are not CDP transports. Code TE2 Sidebar iframes remain frames/execution contexts under their owning page target rather than becoming a second `surfaceId`-based target authority.

One Cefrium Inspector session is owned by each appearance of the native app-shell header. After the main browser completes a real framework-relay app document load, the CDP runtime and persistent Inspector browser start in the background even while Tools is closed or another Tools tab is selected. The first gear open force-reselects the first available target exactly once, including selecting an already-active sole target; if no target exists yet, the one-shot waits for target discovery. This deliberately exercises the same CDP detach/attach or frame-generation reset path as a manual target switch. Overlay close, Tools-tab changes, and app backgrounding retain the runtime/browser. Returning to the launcher, disabling Inspector, Activity destruction, or otherwise removing the app header closes the runtime/browser/targets and resets the one-shot state. The Inspector document's `client_ready` query remains the only document-readiness authority, and browser-wide child-frame loading callbacks must not clear established readiness or delivered target generation.

Cefrium still retains validated Run Profile `devRuntime` registrations by exact `surfaceId`, but reports `cachePolicy=false` and `consoleInjection=false`: Run Target listeners bypass `AndroidFrameworkRelay`, and the Cefrium API cannot mutate response headers or inject into an exact cross-origin child frame. Do not add a partial raw-HTTP parser to the byte-for-byte Run Target relay. Browser-wide Inspector ownership is independent of this instrumentation gap.

Cefrium's wrapper also omits Chromium's selection ActionMode host callback. A narrow same-package `WebContents` shim installs an application callback that delegates to Chromium's `ActionModeCallbackHelper` and enables Chromium's SurfaceControl magnifier. The same readiness transaction disables multi-touch and double-tap zoom through Chromium's `GestureListenerManager` and resets ordinary CEF page zoom to 100%. Live acceptance proved that these controls do not suppress every Cefrium page-zoom path, so complete zoom suppression remains unresolved rather than being an established native invariant. This runs only after the main app-content browser has connected delegates and is idempotently reapplied by the existing integration retry; it does not alter Inspector or Processes browser gesture policy. Native Cut/Copy/Paste/Select All and related selection actions remain Chromium-owned and do not use JavaScript editing commands.

After each completed document load, an idempotent page policy wraps Monaco's exact `textarea.inputarea.android-ime-input` focus path and forces `preventScroll: true`. It patches the top realm plus every existing and future same-origin iframe realm, which gives the retained mobile secondary editor the same correction without crossing an origin boundary. Code TE2 additionally marks the editor frame from the explicit native renderer query and applies a Cefrium-only 16 px font size to both the Monaco Find/Replace textarea and the exact editor IME textarea. This renderer-scoped floor prevents the known focused-editable readability zoom when Monaco's hidden input would otherwise inherit its 10 px size, without changing Gecko, desktop, or ordinary editor input styling; it is not a complete browser-wide zoom lock. Do not replace either correction with a broad page-wide input workaround.

On Android 11/API 30 and newer, Cefrium observes root `WindowInsets.Type.ime()`
animation state. `onPrepare` records the pre-layout visibility and `onStart`
reads the applied end state before the first animated frame is drawn; only a
real `visible -> hidden` animation dispatches. `onEnd` reconciles final
visibility and covers Android's documented cancelled-before-`onStart` case.
The reducer emits at most once per visible epoch and requires exact UI IPC
editor ownership, a resumed/focused app page, and hidden native Tools chrome.
Aggregate browser/subframe loading is not a lifecycle reset or readiness gate.

The native client dispatches one event into the deepest focused same-origin
document. The owning working editor temporarily sets its focused textarea to
`inputmode="none"` rather than focusing the File button. The guard is not
read-only and does not move the caret. Working panes in the same document
share the guard through tab switches and Monaco remounts. The recovery button
travels in the active overlay beside Save. Leaving the editor workspace
restores the previous input modes; only explicit keyboard recovery blurs and refocuses
it in the button's click handler. Electromux supplies native IME visibility;
on mobile browsers without a native signal, the guard uses a keyboard-sized
shrink and recovery of the same-origin **top-level visual viewport**.
Drawer size is not a signal, and the guard does not opt into overlay mode.

### Cefrium CDP-over-ADB investigation workflow

Use this when TE2 console can inspect a page but a Chromium worker or renderer
needs lower-level inspection. Page JavaScript console, native Cefrium console,
and CDP have different owners; this is a debugging path, not a production
framework transport. Capture evidence before reloading the failing page or
restarting the shared framework.

1. Discover the exact device with `adb devices -l` and the exact live page/native
   workers with `te2 console list-workers`. Labels alone are not unique.
2. Evaluate this request in the **native Cefrium console worker**, not the
   JavaScript main-page worker:
   `{"jsonrpc":"2.0","method":"android.devTools.state.get","params":{}}`.
   Read `bridgePort`, `controlConnected`, `activeTargetId` and inspector readiness.
   Ports, target IDs and session IDs are runtime values; rediscover after restart.
3. Set `DEVICE` to that device's serial and `DEVICE_CDP_PORT` to its reported
   bridge port. Forward only that device's loopback endpoint:
   `adb -s "$DEVICE" forward tcp:0 tcp:"$DEVICE_CDP_PORT"`.
   Record the returned host port as `LOCAL_PORT`. Inspect
   `http://127.0.0.1:$LOCAL_PORT/json/list` and `/json/version`. Select by current
   type, URL and parent relationship, not display label. Keep this unauthenticated
   control interface loopback-only; do not expose it publicly.
4. Connect a WebSocket client to the discovered `webSocketDebuggerUrl`. If its
   authority still names the device-side port, rebase only the authority to
   `127.0.0.1:$LOCAL_PORT`, preserving the discovered path and query. Do not
   construct target URLs from remembered IDs. Use bounded timeouts and correlate
   replies by request ID; unsolicited events can arrive before the reply.
5. Inspect before mutating. For stalled diff computation, distinguish live
   original/modified models, baseline receipt, diff result/up-to-date state and
   worker initialization. Temporary worker probes change runtime state; use them
   only in approved scope and terminate them/revoke Blob URLs afterward.
6. With explicit approval, a narrowly scoped diagnostic intervention may send
   `{"id":1,"method":"Runtime.runIfWaitingForDebugger"}` to the **exact worker**.
   This resumes execution; it is not read-only and must not become a blanket
   startup workaround. Record the response and changed state without substituting
   page navigation/model replacement for evidence.
7. Close probe sockets and remove only the forwarding created for this session:
   `adb -s "$DEVICE" forward --remove tcp:"$LOCAL_PORT"`.
   Never use `--remove-all`, which disrupts other debugging sessions.

The Inspector's complete flattened CDP subtree must route before native monitor
dispatch. Preserve `Target.attachedToTarget`, execution-context events and child
`sessionId` values on commands/replies; prune detached descendants. The embedded
DevTools frontend can request `waitForDebuggerOnStart=true`, then resume workers
with `Runtime.runIfWaitingForDebugger`. Swallowing attachment events or replies
strands worker initialization. Keep native monitor sessions separate; do not
disable debugger waits to mask a routing defect. Source ownership is in
`CefriumDevToolsRuntime.kt`, `CefriumInspectorSessions.kt` and
`CefriumDevToolsSocketBridge.kt` under `android/cefrium/src/main/java/com/termux/extensions/`.

For unexpected renderer reloads, correlate device time, `logcat -b crash`, recent
main/system logs, `dumpsys activity exit-info <package>` and page navigation timing.
Main-process survival does not rule out renderer failure. Later “isolated not
needed” exits may be cleanup, not the initiating cause. Toast records may omit
text; TE2's “Browser renderer restarted” callback identifies a termination event,
not its cause. Do not attribute a current incident to an older tombstone.
Incident evidence remains in `docs/apps/client_runtime_polish/PLAN.md`; its old
port examples are not stable endpoints or configuration.

### Validation

Validate the Cefrium module with:

```bash
cd android/cefrium
./gradlew -I ../verify-native-debug.init.gradle verifyNativeDebugIsolation testDebugUnitTest
./gradlew assembleDebug
```

Keep primary-renderer comparison coverage with:

```bash
cd android
./gradlew :app:testGeckoDebugUnitTest
./gradlew :app:assembleGeckoDebug
```

Shared variant Kotlin directories are explicitly registered in Cefrium's AGP 9
source sets; Java source registration alone does not include the debug reflection
implementation, its tests, or non-debug stubs. `android/verify-native-debug.init.gradle`
supports each independent build and checks source/dependency isolation. The 0.9.0
integration still requires a Cefrium build and live acceptance on the new toolchain.

---

## 43) GeckoView Native Inspector Targets

The GeckoView Inspector is a separate persistent `GeckoSession` and
`GeckoView`, not an element injected into the inspected page. Its frontend is
Chii 1.15.5; eligible inspected documents host Chobitsu 1.8.6 as the page-local
CDP target.

The transport is direct WebExtension native messaging:

```text
inspected document Chobitsu
  -> te2_devtools_target native port
  -> GeckoDevToolsInspector Kotlin target registry and CDP broker
  -> te2_devtools_client native port
  -> persistent Inspector GeckoView / Chii frontend
```

There is no Socket.IO, raw WebSocket, framework RPC, shared-memory, or FD
negotiation in this path. The WebExtension content scripts run at document
start in all frames, but `target-config.js` only enables the top-level framework
document and child frames carrying the Sidebar's `te2-devtools:` `window.name`
marker. This keeps ordinary framework and application iframes unmodified.

Kotlin stores live targets by stable target id, renders the authoritative native
target picker above the Inspector `GeckoView`, and attaches the existing bounded
`DevToolsProtocolBroker` only to the selected target. The Inspector document's
HTML selector is hidden and retains target snapshots only for client routing and
debug telemetry; GeckoView HTML selector projection is not part of selection.
The framework page is the initial target. A selected Run Profile iframe retains
its selection while navigation recreates the WebExtension port, so the same id
reattaches without a second transport or framework lifecycle dependency.

The source contract is split across:

- `android/app/src/main/assets/devtools_inspector/` for Chii/Chobitsu assets,
  frame eligibility, and target/client native-port bridges.
- `android/app/src/gecko/java/com/termux/extensions/GeckoDevToolsInspector.kt`
  for the persistent Inspector session, target registry, native picker
  projection, selection, and raw CDP routing.
- `android/app/src/gecko/java/com/termux/extensions/MainActivity.kt` and
  `android/app/src/gecko/res/layout/activity_main.xml` for the native picker
  controls and Inspector surface layout.
- `main_page/frontend/sidebar-shortcuts/devtools-target.ts` for the opt-in
  iframe marker.
- `host/runner_profiles_backend.py` and `ui_ipc/sidebar_window_state.py` for
  backend-owned Run Profile target metadata and sidebar-state projection.

Target registration is readiness-gated rather than inferred from a native-port
connection. `target-loader.js` evaluates Chobitsu and the target runtime in
Firefox's page world, verifies both page globals, and only then allows
`target-native-bridge.js` to emit `target_ready`. The native
`android.devTools.state.get` console command exposes bounded frame probes,
target lifecycle events, the Inspector client's target snapshot, and active
Kotlin selection. Opening the Inspector surface republishes the authoritative
target snapshot so a hidden client cannot retain stale routing state.

Run-target routing is independent of the Inspector CDP broker, WebExtension
messages, and Code TE2 UI IPC. After `AndroidFrameworkRelay` is retargeted,
Kotlin opens the Rust framework's no-store `/api/run-targets/events` stream;
each connection starts with a fresh authoritative owner/shell route snapshot,
and every later event is a complete replacement projection. Kotlin immediately
reconciles every listener group. Local mode requires an explicitly configured loopback
origin; every configured non-loopback host uses remote mode and binds the exact
preferred ports. `BindException` is a collision. Shell route removal tears down
the exact group, and a superseded projection cannot resurrect it.

Native Settings retain the real upstream framework IP/port. Gecko itself loads
framework pages through a process-local `AndroidFrameworkRelay` origin, which
proxies HTTP, SSE, Socket.IO, and WebSocket traffic to that upstream. This keeps
the page in a localhost browser security context without making the Run Target
locality check mistake the browser relay for the framework host. Launcher
app-open responses are rewritten through the relay so `/app/...` navigation
activates the Kotlin replacement header. Cold app restoration occurs only after
the first fresh native route snapshot has reconciled. Gecko restores complete
serialized session state only when the saved random loopback origins still
match; otherwise it loads the saved `/app/<id>` URL through the current relay.
Remote-app health distinguishes transport availability from authoritative app
lifecycle. An unreachable or invalid running-app projection preserves the
current/saved remote app and clears the consecutive authoritative-failure
count; it never sends the user to the launcher. Only a successful projection
that omits the app or reports terminal readiness advances the count, and three
consecutive authoritative failures return home. This policy reuses the existing
health path and adds no retry poller.
There is no route polling; iframe refresh performs no proxy request.
Configured-framework changes and client-runtime service shutdown tear down all
groups; Activity recreation and ordinary backgrounding do not.

## 44) UI VSIX Webviews And Editor Contributions

The first supported UI-extension slice is a workspace-scoped activity-bar webview. The existing extension registry remains install/enablement authority, and the existing User/Workspace configuration projection remains settings authority. In particular, the active project's `.vscode/settings.json` continues to populate WBA's `workspace` and `folders[0]` configuration tiers; webview presentation does not add another settings store or project selector.

WBA discovers `contributes.viewsContainers.activitybar` and matching `contributes.views` records whose type is `webview`. It activates `onView:<viewId>`, retains one logical Sidebar-membership surface per workspace/view, and implements the current Code Server 4.130 `MainThreadWebviews`, `MainThreadWebviewViews`, `ExtHostWebviews`, and `ExtHostWebviewViews` actors. The logical surface is not an extension-host webview instance. WBA resolves one lazy runtime per `(surfaceId, clientInstanceId)`, each with its own Code OSS handle, HTML/options/state, resource capability, transport generation, event journal, and binary-safe bidirectional `postMessage` path.

The browser shape is:

```text
extension host
  <-> WBA Code OSS RPC
  <-> shared logical membership surface
       `- client-scoped runtime handle
          |- strict MessagePack /wba browser control
          |- trusted outer wrapper
          |- sandboxed extension-document iframe
          `- shared capability-scoped local-resource HTTP route
  <-> backend ExtensionWebviewSurface snapshot
  <-> existing Sidebar URL slot
```

The outer wrapper supplies one-shot `acquireVsCodeApi()` with `postMessage`, `setState`, and `getState`. Extension HTML retains its own CSP inside the iframe. WBA rewrites `vscode-resource.vscode-cdn.net` URLs to an unguessable WBA-epoch resource scope keyed by extension identity, workspace, extension location, and normalized `localResourceRoots`. Identical activity-view and panel roots reuse that URL and browser cache, but their document, message, state, visibility, and disposal lifecycles remain separate. The scope is reference-counted by live runtimes and serves a file only while realpath containment succeeds beneath its exact roots; extension location and workspace are the normal defaults. Extension-install resources use private immutable caching bounded by the epoch token, while mutable admitted roots retain weak ETag/Last-Modified revalidation. Text, JavaScript, JSON, and SVG resources use asynchronous Brotli/gzip negotiation so large remote extension bundles do not repeatedly traverse the network uncompressed. The Rust app proxy retains `Content-Encoding` with those unchanged encoded bytes; its reqwest transport does not decode them. Script and form capabilities follow the webview content options.

WBA publishes complete workspace-scoped `ExtensionWebviewSurface` snapshots over its existing Framework-Shell event pipe. Python validates them and projects membership into the Sidebar ledger. Browser and GeckoView use the existing inline URL presentation. Electron creates one framework-partition `WebContentsView` from the extension surface's first embedded presentation, positions it over a DOM-owned Sidebar placeholder, and retains that renderer while the surface is embedded, hidden, or detached. Activity-view Close changes only that client's presentation to `hidden`; WBA membership survives, and the contributed extension icon remains in the Extension Views app-drawer section for reopening. Provider/workspace/WBA lifecycle removal remains authoritative. Ordinary user URL slots retain destructive close behavior and the existing URL-reconstruction detach path.

Provider activation and shared membership discovery do not call `$resolveWebviewView`. The first attach from a stable client creates that client's runtime and only then asks the provider to resolve it, so an extension's startup watchdog cannot begin while no renderer exists. A resolve failure disposes only that client runtime and cannot replace another client's HTML with its error page or remove the shared launcher membership. Events carry the exact `clientInstanceId`, and wrappers ignore events for other clients. A presentation reconnect reuses its warm runtime for the WBA/workspace lifetime.

Workspace switch disposes every old client runtime before creating membership for the new workspace. Provider registrations survive that switch because the extension host survives; full WBA reset, provider unregister, and stale/empty snapshots remove membership and every associated runtime. A browser presentation disconnect does not dispose its provider runtime. Secondary-Sidebar views, custom editors, and chat-session APIs remain deferred. Multiple Codex conversations still require the extension's panel/custom-editor identities; multiple client handles for the single activity view do not manufacture conversation surfaces.

Ordinary extension webview panels use the same secure document runtime but have a distinct lifecycle. WBA implements the Code Server 4.130 `MainThreadWebviewPanels` and `ExtHostWebviewPanels` actors, retains panel title/icon/column/context-retention metadata, publishes each panel as temporary Sidebar membership, and reports view-state changes to the extension host. Panel Close crosses the host UI IPC lane into WBA and truly disposes the extension-host panel; it never reuses the activity-view hidden state.

Saved Sidebar extension slots are presentation membership, not runtime readiness.
`get_sidebar_window_state()` overlays process-local WBA surface admission as
`readiness`; this proof is never persisted. Embedded, native Electron and detached
mounts require the matching current surface, while waiting preserves local
visibility/order/placement. Adapter reset and non-authoritative disconnect snapshots
invalidate admission without deleting saved slots. Initial WBA resync snapshots
remain non-pruning until primary-view activation completes; individual confirmed
surfaces may load during partial activation.

Document startup readiness is distinct from installing the injected head API.
The bridge reports ready after the document load event; the wrapper retains its
loading overlay and queues extension messages until then. Every inner/outer
message carries that document's bootstrap token as an incarnation fence (not an
authorization credential); stale-document ready/state/message/link events cannot
flush or mutate the replacement. Bootstrap tokens also pin the HTML revision:
an intervening HTML update cannot serve newer HTML under an older receipt.
Transport resume preserves the live document and token; actual document reload
uses the existing ordered, revision-scoped startup journal. Extension-authored
handshakes, such as JSON Crack's React-ready message, remain ordinary messages.
This is not an extension-specific timeout, graph-layout workaround or claim that
all asynchronous application initialization is complete at document load.

Trusted unhandled file/command anchor clicks are forwarded from the sandbox to
`vscode.webview.openLink` on its authenticated WBA connection. Existing
extension-handled clicks, local fragments and HTTP/mail links are not swallowed.
WBA verifies the current surface/runtime/epoch/generation/HTML revision, then
uses the requesting client's existing editor facade and navigation owner.
Relative files resolve against a panel's creation-time source document, or the
current client document for activity views; supported numeric fragments preserve
line/column. Existing backend project/open permission rules remain authoritative.
Mapped asWebviewUri file links are decoded only through that runtime's current
resource-scope token; foreign scopes reject rather than navigating the iframe or
interpreting an HTTP route as a filesystem path.
Command URIs require the webview's enableCommandUris policy and normal extension
command admission; this is not an unrestricted command or external opener API.

Webview icons distinguish ThemeIcon ids from file resources. Sidebar renders the
typed codicon projection using its existing font rather than requesting a file
named `$(markdown)`. Missing contributed image paths fall back to the admitted
extension's declared package icon, whose field survives catalog sanitization;
there are no extension-id exceptions or filesystem scans. File icons retain
existing realpath/resource-root checks. Matching Python/mypyc icon projection,
WBA and host assets are required for activation; no native client rebuild.

Code Server's management scan remains extension-admission authority, but its
DTOs are not assumed to retain every manifest contribution. WBA overlays
manifest-owned fields from the canonical private `extensions.json` package only
for matching, already-admitted non-builtin extension ids. Management-owned
runtime identity/location data wins, and disk-only or management-rejected
extensions are not added. This prevents a partial scan DTO from silently
dropping commands such as Codex's `chatgpt.addToThread` while preserving Code
Server's enablement and compatibility decisions.

The bounded contributed-command slice reads `contributes.commands` plus `editor/title`, `editor/context`, `editor/title/context`, `explorer/context`, and `webview/context` menus. WBA retains command icons, group/order, enablement, alternate-command, and extension-defined `setContext` state, evaluates the implemented `when` forms, activates `onCommand:<id>`, and invokes the registered command through `ExtHostCommands`. Unprojected positive context keys evaluate false rather than becoming truthy string literals; unquoted right-hand comparison literals such as `.json` remain supported. This suppresses built-in Debug Pretty Print and Copilot accept/reject editor-title actions until TE2 projects their real debug or active-diff context and supports the corresponding editor semantics. The suppression is eligibility-based, not a command-id/title blacklist. The editor resolves and executes eligible commands over its existing strict MessagePack WBA lane: icon-bearing navigation commands render in the horizontally scrollable `.fe-toolbar` extension-action strip. The touch surface installs one stable Extension Context launcher synchronously, then resolves `editor/title/context` and `editor/context` from the current file and selection each time it opens; asynchronous WBA results are never frozen at Monaco construction time. The Explorer resolves and executes its Extension Context submenu only through `/rpc/explorer` and Python; the backend verifies the clicked and selected resources against the active project before WBA evaluates or invokes the contribution. For `webview/context`, the inner opaque document forwards only bounded primitive `data-vscode-context` values and pointer metadata to the trusted wrapper. The wrapper supplies the authoritative surface `webviewId`, resolves the menu over strict MessagePack, renders the popup above the sandbox, and invokes the command without pretending it is an editor-selection action. The strip uses native horizontal touch panning and maps mouse-wheel input to horizontal movement without moving its fixed Run/Stop/status siblings. Resolution is event-driven on model, menu open, and WBA reconnect; there is no selection polling. `MainThreadMessageService` maps extension information/warning/error requests to the existing editor notification UI. WBA's `workspaceContains` activation matching uses the vendored `picomatch` implementation, including brace expressions.

Active Monaco cursor and selection state is also an event-driven extension-host
projection independent of command invocation. The editor coalesces rapid
selection changes to at most one direct strict-MessagePack WBA notification per
16 ms. WBA accepts only the current active path/editor and forwards the exact
selection plus Code OSS source kind through
`ExtHostEditors.$acceptEditorPropertiesChanged`; this updates
`window.activeTextEditor.selection` and fires
`window.onDidChangeTextEditorSelection` in extensions such as Code Visualizer.
Notifications are volatile while disconnected. The authoritative recovery is
one exact resynchronization after WBA acknowledges opening the active document;
there is no polling or reconnect-era notification replay. Command invocation
still performs its own exact selection synchronization as the final execution
barrier.

The same `vscode.editorState.update` projection now carries independently
deduplicated full `selections`, `visibleRanges`, and resolved `options` deltas.
Scroll/layout events read Monaco's actual visible ranges; editor/model option
events read resolved tab/indent/space, cursor-style and line-number values.
Code OSS `$acceptEditorPropertiesChanged` updates the corresponding TextEditor
properties and emits its native selection/visible-range/options events. This
supplies Markdown's `TopmostLineMonitor` without a preview-specific bridge.
Viewport-only updates leave selections null, not reset or spuriously changed.
Arrays are bounded to 1,024 entries and the whole delta validates before emission;
empty visible ranges are valid. Selection direction/anchor and all cursors survive.
Authenticated client facades, active path and supplied open generation fence
delivery. Timers/listeners are attachment-scoped; model replacement cancels stale
work, and post-open ACK resync restores all available properties without polling
or replaying disconnected events. The singular selection field remains for older
peers; old selection-only publishers remain accepted. Existing extension-requested
selection/reveal APIs are unchanged. This does not implement extension-driven
option mutation, decorations, arbitrary edits or editor-group management.
Activation requires matching WBA and host assets, not Python/mypyc/Rust changes.

Extension-requested navigation uses the bounded Code Server 4.130
`MainThreadTextEditors` actor and the internal `_workbench.open` command. WBA
emits one correlated backend request; Python routes it through Code TE2's
canonical project-contained open action and waits for Monaco's existing
`editor.openComplete.publish` acknowledgement before WBA returns the logical
editor id. Supported follow-up selection, reveal, and focus operations cross
the direct strict-MessagePack editor/WBA lane and use public Monaco APIs.
Unsupported editor mutation and hide calls fail explicitly rather than
reporting empty success. Workspace replacement cancels pending navigation and
clears extension context state; no part of this protocol polls.

The current command surface remains smaller than the complete Code OSS menu
service. Extension-view context and `view/title` placement, targeted initial
panel reveal, generic diff surfaces, custom editors, and arbitrary editor
mutation remain deferred.

The first acceptance fixture is `openai.chatgpt_26.5803.41515.vsix`, using `chatgpt.sidebarView`.

The inner document intentionally keeps an opaque sandbox origin. Host messages are re-emitted with `window.location.origin` so origin-validating extension runtimes receive the native webview event shape. Because opaque origins cannot access browser Web Storage, the injected API supplies synchronous `localStorage` and `sessionStorage` adapters without adding `allow-same-origin` or exposing the framework DOM.

Destroyed webview documents reconstruct from a client-partitioned opaque record,
not from shared Sidebar membership or extension content state. The stable
`surfaceId` remains WBA's logical workspace/view identity. The main page adds a
stable `clientInstanceId`, a reload-stable per-window `windowId`, and a renderer
`presentationId`. Browser profiles store the client identity in
`localStorage`; Electron stores it beneath `$TE2_CONFIG_HOME`; GeckoView projects
its existing application-private installation id through the always-on
asset-intercept WebExtension. Editor Settings displays and copies the identity;
reset is confirmation-gated and removes only that client's records before the
native/browser identity changes and the page reloads.

The trusted wrapper authenticates its own strict-MessagePack `/wba` Socket.IO
connection with that exact `clientInstanceId` and `windowId`; identity in the
wrapper document URL is not inherited by the nested Socket.IO handshake. A
missing window identity may be generated only in canonical
`window_<lowercase-alphanumeric>` form and retained for that page session, while
an explicitly supplied malformed identity fails closed. Inline, hidden, and
Electron-detached presentations therefore retain the same authenticated client
runtime instead of falling into `invalid_client_presentation_identity`.

WBA stores bounded reconstruction records beneath
`$TE2_DATA_HOME/code_te2/code_server/User/te2-webview-reconstruction`, keyed by
the hashes of `(clientInstanceId, surfaceId)`. Each attach atomically issues a
new writer lease and a one-time document bootstrap token. The trusted wrapper
uses that token to inject the last accepted `acquireVsCodeApi()` state and
persistent Web Storage entries before the first extension-authored script can
run. Writes require the current lease and a strictly newer revision, so a
destroyed inline or detached renderer cannot overwrite its replacement. Other
clients remain isolated while the extension host's semantic workspace/content
state stays shared. `windowId` and `presentationId` are routing/observability
metadata, not persistence keys. Electron extension surfaces keep one deterministic
client/surface presentation id while their live `WebContentsView` moves between
embedded and detached parents; Browser and Gecko presentations remain transient
when their renderer is reconstructed. There is no state polling or `allow-same-origin`
fallback.

Extension-document lifetime is independent of the wrapper's WBA Socket.IO
connection. The WBA process owns a random epoch, each client-scoped activity
runtime owns a generation and monotonically increasing event sequence, and each
HTML/options replacement advances that runtime's `htmlRevision`. On the first
token-backed load, WBA also returns the retained `message` suffix after the
current HTML revision's last authoritative reload event. The wrapper queues
that bounded startup suffix until the inner document reports ready; if the
revision boundary has fallen out of the journal, it reports an incomplete
bootstrap instead of replaying an arbitrary partial suffix. After the initial load, the
wrapper reports those four facts plus its last applied event sequence on every
reconnect. WBA answers with an explicit `resume`, bounded `replay`, or `reload`
decision. A valid resume or replay leaves the existing iframe, DOM, JavaScript
heap, and scroll/selection state alive; only an epoch/generation/revision change,
event-journal gap, or authoritative reload/dispose crosses the reconstruction
boundary. Per-surface event retention is bounded to 256 events and 2 MiB.
The generic Sidebar shortcut version never treats an `ExtensionWebviewSurface`
HTML revision as an outer-wrapper reload request: the trusted wrapper remains
stable while WBA reconstructs only its sandboxed extension document. Ordinary
URL slots retain their version-triggered wrapper reload.
Within the current WBA epoch and surface generation, the wrapper discards a
buffered event whose sequence is already covered by the latest attach before
comparing its HTML revision. A temporary loading document followed immediately
by final HTML therefore causes one final reconstruction rather than repeatedly
reconciling the stale temporary revision.

Interactive browser RPCs are never a reconnect queue. A disconnect rejects all
pending calls and clears Socket.IO's client send buffer, so a message that may
already have executed is not replayed. Reconstruction state is deliberately
different: the wrapper retains the newest local VS Code API/Web Storage
projection, renews its writer lease during resume, and coalesces one newer write
after reconnect. The lease/revision fence rejects the replaced presentation.
The protocol remains strict MessagePack and fully event-driven; raw WebSocket is
deferred unless live Socket.IO acceptance proves its heartbeat or delivery
behavior nondeterministic.

Extension-context Mementos are a separate WBA main-thread contract. WBA implements Code Server 4.130's `MainThreadStorage` actor: `$initializeExtensionStorage` returns the last persisted raw JSON value and `$setValue` serializes an atomic replacement beneath `$TE2_DATA_HOME/code_te2/code_server/User/te2-extension-storage`. Global state is keyed by canonical extension id; workspace state is additionally partitioned by the resolved active-workspace identity. The exact root is resolved by Python and passed through the Framework-Shell environment, so Node does not independently resolve TE2/XDG roots. `$registerExtensionStorageKeysToSync` intentionally retains data locally because TE2 does not currently implement VS Code Settings Sync. This store is neither extension settings authority nor webview presentation state.

The current extension-webview theme contract is intentionally fixed rather than coupled to Monaco's selectable editor theme. WBA requires the packaged `monaco_editor/themes/vendored/github/dark-default.json`, projects its string color entries with Code Server's `--vscode-<color-id>` naming, and decorates the extension body with the `vscode-dark` class and VS Code theme data attributes before extension scripts run. The trusted wrapper uses the same GitHub Dark Default Sidebar background. Missing or mismatched theme assets fail WBA initialization; WBA-provided dynamic themes remain deferred.

Python reconciles each complete WBA extension-surface snapshot as one idempotent Sidebar ledger transaction. It removes stale project surfaces, upserts changed members, writes preferences at most once, and publishes one membership update only when material state changed. Identical snapshots do not advance slot timestamps or rewrite preferences.

---

## 45) Sidebar Membership And Host Presentation Ownership

### Embedded App Presentation State

**Embedded App Presentation State** names the host/embedded-app relationship,
not app intents or framework FS/search/Git services. It covers stable app/session
membership, host/client association, restoration and client-local presentation
(visibility, focus, docked/hidden/detached modes). Code TE2 presents this contract
as its Sidebar; the concept is not inherently editor- or sidebar-specific. This
name does not rename existing `sidebar.*` methods or claim a second independent
framework-owned presentation store/API has been implemented.

Sidebar state deliberately has two authorities. The shared backend ledger owns
which surfaces exist; every client host owns how those surfaces are presented.
This separation prevents a browser, Electron, GeckoView, or Cefrium renderer
from overwriting another renderer's local dock order or foreground choice.

### Shared membership ledger

Backend CWD/restore publication for Terminal, File Explorer and File Editor now
uses the existing owned framework pipe's generic `app.rpc.call` relay. Code TE2
declares `ipc.services.sidebar` version 1; framework-owned app/shell identity and
manifest admission precede the app-owned receiver. Existing-slot/app/token/URL
guards and the normal ledger/global projection remain in charge. Publication
cannot activate a client or create slots. Terminal/File Editor use ordinary
HTTP-plus-pipe workers; frontend sockets and HTTP readiness are unchanged.
ALS explicit framework mode uses the same relay for file/project intents,
review/MCP drafts and CWD/state; standalone ALS retains its socket integration.
Managed backend calls never fall back to sockets on timeout, disconnect or stale
route state. Route discovery admits standalone integration only on complete
managed absence, not a failed/starting route. Matching installations/domain and
ALS caller-proof assets must be activated together; frontend presentation sockets
remain separate from this backend-to-backend cutover.
Contract, bounds and matching activation: `docs/apps/sidebar_app_intents/APP_RPC.md`.

Ledger v2 persists only stable slot identity, membership, lifecycle/readiness,
and surface metadata. It does not persist dock order and it has no global-active
Sidebar surface. A complete membership snapshot deterministically removes
missing slots, preserves valid identities, and publishes only a material change.
An unchanged snapshot must not rewrite preferences or advance slot timestamps.

The backend remains the authority for lifecycle removal. An ordinary user URL
slot has destructive Close semantics. An activity-bar extension webview instead
changes only the current client's presentation to `hidden`; its WBA membership
and Extension Views drawer entry remain available for reopening. See §44 for
the extension-webview runtime and lifetime rules.

### Per-host presentation

Embedded app file opens name the originating URL's `clientInstanceId`, shared
`te2_host_id` and ephemeral `presentationId`. ALS preserves this target through
its own frontend/Rust RPC; it must not select a client from global last-focus
state. Code TE2 admits only a live registered host, matching app slot, active
client-local window and exact presentation. Document opens alone may proceed
with an exact registered incarnation despite lagging client active-window state;
this does not rewrite focus authority or weaken other intents. Shared document
membership updates remain independent of the initiating client's foreground
notification. No missing/stale-identity broadcast or global-client fallback exists.

Presentation registration republishes `active: true` for the locally foreground
slot on reconnect. The backend restores only that client's transient active
window, without changing shared slots. A delayed disconnect from an old SID
cannot remove presentations while a replacement host SID for that client exists.
Console worker labels identify observability, not delivery authority. See
`docs/apps/sidebar_app_intents/PLAN.md` for matching activation requirements.

Each host stores versioned local presentation state: dock order, foreground host,
stable last-agent host, and embedded/hidden/detached mode. It retains a bounded
most-recent project map. Ordinary browsers use stable origin-local storage, and
Electron uses its validated preload/main bridge plus atomic XDG-config storage.
GeckoView and Cefrium use one shared Android store implementation independently
of the browser relay origin; each APK retains its own
application-private records. Those records are partitioned by stable client id,
selected upstream framework origin, and normalized project path. Gecko uses its
existing WebExtension/native-message bridge and Cefrium its existing
native-query bridge. Only an authoritative
complete membership snapshot prunes absent slots; transient WBA reset/disconnect
snapshots preserve ledger membership and parked client preferences while the
adapter rehydrates. Authoritative reconciliation preserves surviving local
order, appends new slots, and chooses a local fallback foreground.

During concurrent primary-view activation, WBA snapshots carry
`membershipComplete: false`. Python upserts ready surfaces immediately but cannot
prune absent ones until activation completes; ordinary complete snapshots retain
their removal semantics. Cancellation fences the old activation batch.
Persistent contributed-view identities (`vsix-webview:vsix:...`) retain their
local hide/order preferences even when absent from live membership, including
worker restart or a failed provider. Only live slots render or receive routing;
stale foreground and mention identities are cleared. Disposable panels and run
targets are not retained by this preference rule. Existing client-local stores
remain the persistence authority; the proposed backend migration and expiry were
cancelled after live acceptance of the reconciliation fix.

The host also treats its pre-snapshot empty slot list as uninitialized, not as
an authoritative empty ledger. Loading durable presentation state before the
first ledger snapshot must never prune or rewrite it.

Native app URLs carry `te2_framework_origin` for stable partition diagnostics.
If no native record exists, the currently reachable relay-local record may be
adopted once. The runtime never scans extinct random relay origins and never
polls for presentation state.

Backend `windowActivated` and legacy active-shortcut notifications are
coordination/replay facts, not permission to change a host's presentation
mode. In particular, startup replay must not convert `hidden` back to
`embedded`. Only an explicit local action—selecting the extension from that
client's app drawer or another visible local launcher—may reopen a hidden
extension view.

`clientInstanceId` is the stable client authority. `windowId` is reload-stable
metadata and `presentationId` identifies a transient inline/detached incarnation.
Neither is shared Sidebar membership authority, and `presentationId` is never
durable state. A re-created host must publish its fresh presentation identity
before exact-client mention routing may succeed. Canonical legacy slot and
presentation identities migrate once; canonical records win collisions.

Backend-issued `mainPageId`, `sidebarStateId` and qualified `sidebarWindowId`
associate shared state with its exact parent presentation; they do not replace
the live client/slot/incarnation guards. The compact console name can reflect
that relationship but never grants routing authority (see §25). Deliberately
duplicated full app instances sharing one persistent client identity are
unsupported mirror projections, not independent routing clients.

Terminal directory destination is a separate client/framework-wide preference (`ask`, `drawer`, `sidebar`), independent of dock layout and project membership. The initiating Code TE2 host owns the shared dialog for its Explorer and embedded File Explorer; Don't ask again persists the choice, and the app-owned selector beneath Cursor style in Editor Settings can restore Ask every time. Electron stores a bounded map in existing `desktop-state.json`; GeckoView/Cefrium store separate records in their existing application-private state container through the native bridge, keyed by stable client and configured upstream origin. Browser clients use localStorage; native clients never silently use random relay-origin storage. Reads are lazy/cached, and preference changes create no PTY. Storage errors are reported without pretending persistence succeeded.

`ui.terminal.destination` is an exact-client host notification, answered by `ui.host.terminal.destination` on the host's own RPC lane. The originating intent returns pending immediately rather than holding the 15-second framework broker window open. Backend single-use choice records are bounded (64 overall, one/client), expire after 120 seconds and are cancelled on host disconnect. Replies revalidate the saved project generation and embedded presentation before the existing fresh-session service runs; cancellation, stale/wrong-client/replayed replies have no creation effects. See sidebar-app PLAN, Terminal Intent Slice. New native bridge methods require matching native/client publication, not just a server reload.

### Stateful App Peer Routing

Managed ALS `--stdio` uses its owned bidirectional framework pipe, including
request correlation and bounded admission/writes. Readiness is flushed before
CWD hydration; shutdown closes pipe admission before adapter owners. It does not
connect a backend Sidebar socket. Explicit standalone integration retains peer
registration/reconnect and resolves injected `TE_FRAMEWORK_URL`, then `TE_PORT`,
then standalone loopback 8089; its own listener is not the framework destination.
Frontends do not bypass their backend or use another surface's private API.

### Exact-client Sidebar mentions

An agent/Sidebar mention carries the originating `clientInstanceId`, stable
agent host id, and current `presentationId`. The host republishes that ephemeral
tuple when its iframe is created/replaced and after Sidebar IPC registration.
Python derives the client from its connection and validates the tuple against
the live host, ledger membership, agent conversation, and registered app peer.
It derives conversation identity from the ledger slot. Owned managed ALS uses
the framework-pipe service and returns composer-owner acceptance/queued receipts;
standalone ALS uses its registered app room only when no managed route exists.
Starting/stale routes and uncertain delivery errors never select a second lane.
A missing or stale tuple fails closed: there is no global-active or broadcast
fallback. Mention paths are preserved intact; oversized identities reject rather
than being silently truncated. Review routing excludes the originating app.

### Lane boundary

Presentation actions follow the normal Code TE2 rule: frontend -> own backend
-> target backend hook -> target notification. Do not connect frontend lanes
directly or use Sidebar state as cross-client editor/document authority. The
general UI IPC contract is §21; WBA extension-surface reconciliation is §44.

## 46) Code TE2 Terminal Drawer Transport

File Explorer is a separate ordinary Python worker with its own Node PTY worker,
shellspec, dependency lock, codecs and frontend build. It shares the app-neutral
Pyte projection core, not Code TE2's embedded native manager or another app's
backend/shellspec. Its durable tab/control and checkpoint-first raw MessagePack
output lanes, prompt-safe directory control and stream-preserving resize rules
are documented in `app/apps/file_explorer/TERMINAL.md`. Keep those application
owners distinct from the Code TE2 drawer contract below.

The host terminal drawer retains its existing Framework-Shells PTY backend. Its
browser control and bootstrap plane is the app-worker Socket.IO namespace
`/terminal` on the canonical `/api/app/code_te2/socket.io` path; the drawer
does not use terminal API HTTP requests.

The obsolete terminal REST endpoints and raw `/ws/terminal/{shell_id}` transport
are removed, including their parallel client registry. `terminal_backend.py`
and the host Run service import no FastAPI. Service failures use
`terminal_outcomes.TerminalServiceError` (invalid/missing/conflict/internal);
terminal request replies retain detail-only errors and other existing socket
consumers retain numeric-prefixed string errors. Run always enters the host RPC
save/confirmation/profile flow; there is no HTTP fallback. The existing
`close_active_terminal_sockets` service hook now only emits Socket.IO rebind
notifications; it does not close the shared socket transport.

Control methods are correlated acknowledgements for `shells.get`,
`shell.create`, `shell.activate`, `shell.title`, `shell.remove` /
`shell.destroy`, and compatibility `shell.history`. Registration is a reliable
`terminal:register` emit. PTY input and resize are connected-only volatile
notifications; output, close, rebind, shell-list, and history are server events.
Disconnect rejects pending control calls, clears the Socket.IO send buffer, and
requires authoritative registration again.

Registration resolves and binds one shell, then emits `terminal:shell_id` with
a monotonically increasing per-connection bind generation before starting
checkpoint or list work. The browser supplies its current rows and columns in
that registration. Shell-list decoration never gates identity, output, or
writable state.

The gateway registers lightweight terminal handlers without importing Pyte.
`app/libs/terminal_runtime/pyte_parser.py` owns the demand-loaded parser implementation;
the Code TE2 `terminal_pyte.py` path is a compatibility export. The shared
`screen_projection.py` owns the unchanged checkpoint/delta algorithm and requires
an application-injected context-managed log reader per registry. Code TE2's
`terminal_screen_projection.py` remains the thin adapter supplying its native log
reader and existing singleton; the shared core imports no app backend, shell manager
or transport and does not choose an I/O fallback. The first
projection constructs its screen and stream in `asyncio.to_thread` under the
registry lock. Concurrent first requests share one published projection.
Construction errors propagate without publishing state, allowing a later retry.
Cancellation before publication also leaves no registered projection; an already
running construction thread may finish, but owns no shell or open log handle.
This deferral does not change Framework-Shells ownership or defer its other
callers. No terminal process is created by importing the gateway.

Historical state is not a raw ANSI log tail. Python retains up to five
per-shell `pyte.HistoryScreen` projections with 5,000 lines of scrollback and
feeds them through `pyte.ByteStream`. Initial construction incrementally parses
the complete raw stdout log in a worker thread; terminal output therefore does
not block the app-worker asyncio loop or retain the complete log in memory.
Pyte projections are not resized in place: Pyte preserves cursor rows across
viewport changes and can thereby synthesize blank lines. A PTY resize records
the requested dimensions and marks the retained projection stale while live raw
deltas continue normally. Only the next history/reconnect checkpoint rebuilds
the projection from the canonical raw log, directly at that client's requested
dimensions and off the asyncio loop. Routine drawer, keyboard, and orientation
resizes therefore do not replay terminal history.

FWS `fws.logs.chunk` notifications are event wakeups rather than content
authority. Framework-Shells has flushed the PTY bytes before publishing each
event, so the projection consumes the raw log from its last exact byte offset
to the current end. Repeated or coalesced wakeups are harmless. Log truncation,
replacement, and explicit FWS reset force a generation-fenced rebind; removed
shells discard their projection. There is no polling and no decoded-text or raw
history fallback.

`terminal:history` now carries a styled ANSI checkpoint synthesized from the
headless screen, pending UTF-8/control-parser prefix bytes, and the exact stdout
offset it represents. `terminal:output` carries raw binary bytes plus exact
start/end offsets. The renderer buffers those records until the matching bind
generation arrives, discards checkpoint-covered records, trims only a byte
range that crosses the checkpoint offset, and rebinds on a real gap. This is the
Code TE2/Pyte analogue of the standalone Terminal's headless-xterm checkpoint
plus live-delta contract.

The renderer applies shell identity, xterm reset, generation state, and pending
output reset synchronously before starting asynchronous helper-script rebinding.
Otherwise a fast history event can render while the identity handler is awaiting
the helper, then be erased by a late `term.reset()` when that await resumes.

The existing Code TE2 FWS lifecycle client takes one reconnect snapshot and
then consumes lifecycle events to maintain compact terminal shell facts. Menu
projection joins those status/pid/log facts with `ProjectSidecar` membership,
titles, and active identity. It does not run a sequential `mgr.get_shell()`
scan for menu rendering or registration; exact mutation and missing-history
fallback paths may validate only their target shell. Existing REST routes
remain compatibility wrappers over the same operations and are not used by the
host drawer.

Project switch, explicit activation, active-shell close, and new-shell creation
retain the established rebind event. There is no polling or transport fallback.

The shared desktop/mobile status bar exposes one bottom-panel toggle. It restores the currently active available drawer tab, falls back to Terminal only when that tab is unavailable, and collapses the drawer when already open. Drawer selection remains page-local; the terminal controller emits only a local visibility event for `aria-expanded` synchronization. Restoring Console, Second Window, Extensions, or Code Inspector opens the existing drawer without creating a PTY.

Before xterm opens, the drawer loads the vendored web-font addon and the template's `JetBrains Mono Nerd` face, matching the standalone Terminal's font-readiness contract and monospace fallback stack. Font preload failure is nonfatal and falls back to `document.fonts`; it does not block terminal startup.

## 47) Framework Runtime And Deployment Reference

### Generic Worker Module Identity

Built-in backend module identity comes from package path rather than public app id. Code TE2's branch-default native executable imports its domain module through PyO3; ordinary HTTP workers require callable `TE2_ASGI_APP`, with app-owned routes/mounts/lifespan. Legacy FastAPI router assembly (`TE2_APP_ROUTER`, `<app_id>_bp`, worker-level `SUBAPPS`) is retired and fails explicitly rather than importing FastAPI. Pipe-only workers retain dispatch without importing the web stack. The legacy watcher bridge and `te2.onFilesChanged` API are removed, not compatibility mechanisms.

### Framework Runtime And State

- Rust owns framework filesystem, Git, search, bookmarks, settings, state, app
  lifecycle, proxying, shell orchestration, and the loaded-app/running-app index.
  Ordinary request, WebSocket, proxy, and Socket.IO handling never rediscovers
  FWS metadata or scans `/proc`. Catalog reload preserves existing running-owner
  records; separate lifecycle reconciliation retains its established owner.

- The Rust server uses a multi-threaded Tokio runtime. Each app-worker bridge
  has a bounded 256-frame nonblocking queue and dedicated blocking writer:
  dispatch encodes/enqueues only, preserves accepted-frame order, and reports
  saturation, closure, or writer failure without blocking a Tokio worker.

- `app.libs.jobs` is a core-only persisted job manager/handler registry. Its
  unmounted FastAPI/SSE router and global `/api/jobs` surface were removed.
  TE2 does not directly declare `sse-starlette`; native MCP owns its transports.

- App manifests are the catalog contract. Semantic backend readiness opts in
  with `readiness_support: true` and publishes at
  `/api/apps/{app_id}/readiness`.

- Framework-readiness shells use one app-scoped
  `/api/apps/events?app_id=...` SSE stream. Do not restore serialized boot GETs
  or `/ws/apps` as an application-shell gate.

- Framework settings, generic state, and bookmarks have canonical config/data
  roots. TE2-owned per-app durable state is under
  `$TE2_DATA_HOME/app_state/<app_id>`; `$TE2_DATA_HOME/apps/<app_id>` remains
  user-app source, never an app-state partition.

- The JetBrains Mono webfont payload contains only the published WOFF2 Regular,
  Italic, Bold, and BoldItalic faces. Do not restore release archives, TTFs,
  variable/no-ligature/proportional variants, or unused weights.

- Legacy-root recovery is only the standalone dry-run-first
  `te2 migrate-legacy-roots` command. `--apply` requires a stopped framework,
  locks, validates an allowlist, stages atomic replacements, and records a
  versioned one-time receipt. Startup never invokes it.

- Canonical `TE2_*_HOME` overrides are final roots. Otherwise resolve XDG bases
  plus `/te2`, with `$HOME` fallback for cache/data/config and a private
  `te2-$UID` runtime directory. Bootstrap exports resolved roots to Rust and
  workers; Android storage is separate.

### Network Exposure

- The Rust framework is loopback-only by default. Bootstrap resolves
  `--broadcast` once into exact bind hosts and immutable Rust exposure policy;
  invalid selectors fail before binding. `te2 --list-interfaces` emits Linux /
  Termux structured JSON using `getifaddrs`.

- Exact IP/CIDR selectors filter peer addresses; interface selectors filter the
  accepted socket's local destination. Loopback is always allowed. One outer
  Axum middleware protects HTTP, SSE, raw WebSockets, Socket.IO, app proxy,
  console, and MCP routes.

- Public bind addresses are distinct from the loopback `TE_FRAMEWORK_URL` given
  to app workers, Framework-Shells, console, and MCP. IPv4 and IPv6 wildcard
  listeners use separate sockets.

### Build And Installation Contracts

- Package/CLI metadata is `pyproject.toml`; Python runtime requirements are in
  `requirements.txt`. Release versioning synchronizes package/Rust, Code TE2
  version asset, app manifests, versioned frontend URLs, launcher, and shipped
  Electron distribution. Dependency/protocol schema versions are separate.

- Generated bundles, vendor trees, Android asset copies, and release candidates
  are publication output, not editable source unless an approved task explicitly
  targets them. Build wheels from clean isolated staging; never package the
  working directory, bytecode caches, profiler output, or build intermediates.

- Framework builds are optimized by default; `--debug` is opt-in. Cache builds
  use the existing cross-process lock and validated atomic publication. Retain
  Cargo caches and fingerprinted validated binaries; changing back to a previous
  source fingerprint can reuse that artifact rather than rebuilding it.

#### Manifest-driven native preparation and selection

`framework/bootstrap/native_build.json` configures the server. Apps declare their
own `native_build.json` under configured app roots; first-root manifest ownership
also applies when an earlier app has no native declaration. App ID and directory
need not match. The shared framework-source-v2 fingerprint/cache/ABI-receipt flow
builds each declared Cargo target and selects its declared executable environment
key. An optional app-relative `runtimeProvider` supplies app-owned preparation,
such as Code TE2's editable/mypyc or private packaged Python policy. Discovery
and refresh never import/execute providers or build code.

The bootstrap's bounded `TE2_NATIVE_SELECTION_CONTEXT` records explicit runtime
preparation. Its existing private sidecar exposes capability-protected
`POST /internal/native-runtime/select`; callers cannot choose roots/profile/env.
The selector reuses Python's existing fingerprint/receipt implementation rather
than duplicating it in Rust. Selection reports `ready`, `build_required` or
`preparation_required`, with strict bounds and no proxy/redirect/retry fallback.
Changed provider/declaration context requires renewed bootstrap preparation;
refresh cannot silently run app code to repair it.

Catalog publication captures matching selections. A future launch uses that
generation's executable/environment defaults rather than a frozen old inherited
worker path, while explicit shellspec/app overrides keep precedence. Parent
process environment is not mutated. Existing workers keep their executable and
imports until an explicit lifecycle action replaces them. See
`framework/native_editor_worker/README.md` and the app-agnostic audit in §3.

#### Other build and deployment contracts

- Supported framework source is `framework/` (bootstrap/runtime bridge,
  `tests/`, Rust workspace), and active Electron source is
  `desktop_client/electron/`. Launcher/server settings use `TE2_SERVER_*`,
  bridge settings use `TE2_RUNTIME_BRIDGE_*`, and Electron smoke settings use
  `TE2_DESKTOP_*`; no experimental-name aliases remain.

- Rust app-worker launch explicitly supplies matching loopback
  `TE_FRAMEWORK_URL` and `TE_PORT`, independent of shellspecs/parent environment.

- Code TE2, WBA, and browser vendor artefacts are checked-in built/vendored
  inputs. Terminal first-use bootstrap and source-desktop bootstrap are the only
  installed `npm ci` owners; no global npm application package is required.

- Linux x86_64 installs exact `nodejs-wheel==24.16.0` in the private Python
  environment. The shared resolver prefers sibling Node/npm, exports the
  package's matching Node headers, prepends that environment for framework
  children, and gives WBA the exact resolved Node executable. Termux retains a
  separately validated native package mapping.

- The supported Debian/Ubuntu Linux alpha requires `build-essential` for the
  standalone Terminal's first-use `node-pty` native build. The private Python
  environment still owns exact Node/npm and matching headers through
  `nodejs-wheel`; users must not install a second global Node runtime for this.

- Framework-Shells and ALS native payloads require target-specific ABI/artifact
  validation. TE2 declares bare `framework-shells` and `agent-log-server`
  dependencies, not old release pins; exact tested versions belong to release
  receipts, not this runtime contract. Release construction must reject
  incomplete native/runtime resources rather than silently degrade to pure
  Python or Cargo.

- New framework builds serve all 24 MCP tools natively through rmcp 3.5.1 at
  `/te2_mcp_http`; root and trailing slash share sessions. Native status reports
  `framework_owned_native`, and build-info lists `native-mcp`. Existing native
  services/worker pipes own actions; private capability-protected loopback APIs
  reach the existing Python console relay, scaffold and log-analysis owners.
  No generic FastMCP forwarding or second manager is used. Legacy `/te2_mcp`
  returns HTTP 410 naming the native endpoint; no Python MCP transport remains.
  Matching worker/domain and framework/bridge activation is required; builds
  do not change a running framework. See dependency_trim PLAN/TRACKER and
  `framework/mcp_probe/README.md` for transport and acceptance gates.

- TE2's direct FastMCP requirement and Python MCP implementation are removed.
  ALS's separately owned conversation-scoped `agent-pty-blocks` server uses its
  native rmcp/PyO3 executable behind the retained Python invocation/bootstrap.
  Do not infer its dependency/runtime state from retired Python SDK code or
  old release locks; installed wheel closure remains a release-validation fact.

- Memory profiling is explicit through `te2 --memory-profile OUTPUT_DIR` and
  relies on Heaptrack plus opt-in process-separated Python/Node snapshots.
  Production retains the platform allocator; do not attribute extension-host or
  language-server growth to Rust without process-separated evidence.

- Runtime diagnostics opt-in is `--runtime-debug` / `TE2_RUNTIME_DEBUG`, not
  the unoptimized-build `--debug`. `--no-runtime-debug` overrides inherited
  enablement. Bootstrap normalizes the value to `1`/`0`; the Rust app launcher
  overwrites manifest values with the framework-owned setting, including zero.
  It does not automatically enable memory or CPU profiling. Capture endpoints
  remain separate work; discovery/status/evaluation are available below.

- Opt-in `[startup_timing]` records separate Python module entry, FastAPI/Uvicorn
  imports, worker support, backend assembly, lifespans, listener-ready and serving
  hooks. Python carries app/PID, module-relative milliseconds, wall-clock unixMs,
  duration and outcome; interpreter/package startup before module entry is excluded.
  Rust marks launch/spawn and readiness receipt/publication/catalog completion.
  Updated app-shell assets mark bootstrap, gate release, native prerequisites,
  template/module load and initialization when bootstrap enables runtime-debug.
  Browser clocks may differ; readiness is not intelligence readiness. The generic
  worker releases its serving hook immediately after Uvicorn confirms the bound
  listener, replacing the old fixed lifespan delay; the hook's framework POST
  remains asynchronous and lifecycle-owned. Disabled runs are silent. Import
  timing requires a fresh worker.

- The Python worker reserves `runtime.debug.*` on its existing framework pipe
  (now concatenated MessagePack maps, retaining the JSON-RPC-shaped envelope).
  `runtime.debug.status` reports live-loop/thread status only when opted in and
  bound after mounted-app startup. At most one diagnostic operation is admitted;
  disabled, unbound, wrong-target and busy requests receive explicit errors.
  Shutdown/pipe EOF closes admission and requests cooperative cancellation, not
  rollback. Pipe-only workers have no live HTTP loop and reject diagnostics.
  Ordinary app dispatch remains unchanged. Replies and outbound calls share one
  writer lock; duplicate responses never block the stdin reader. Diagnostic reply
  writes run off-loop. Diagnostic admission releases once the reply owns the
  shared writer, before its bytes reach the peer, avoiding a false busy result
  on an immediate subsequent call.

- Rust diagnostic routing retains exact app/shell/random bridge-instance identity
  only for opted-in bridges. It uses the existing writer and stdout reader, with
  one pending diagnostic request per worker, matching request/correlation IDs and
  framework reply destination. Waits must be positive and at most 30 seconds.
  Timeout, caller cancellation and enqueue failure remove the waiter; disconnect
  and writer failure wake it. Neither timeout nor cancellation proves execution
  stopped, and requests are never automatically retried. Registration cleanup is
  instance-scoped so an old bridge cannot remove its replacement. Ordinary
  service dispatch uses the same binary framing and remains unchanged.

- The existing Rust listener exposes GET `/api/runtime-debug/workers` and POST
  `/api/runtime-debug/status` and `/api/runtime-debug/eval`. Each requires runtime
  opt-in and a per-start bearer credential. Startup atomically publishes
  `$TE2_RUNTIME_HOME/runtime-debug-<port>.json` (0600, in an owned private runtime
  directory). The file contains frameworkUrl/token; the token rotates at startup.
  A stopped instance's file is inert and is not unlinked during shutdown, avoiding
  deletion races with a replacement process. No token is placed in request URLs.
  Local CLI reads the private file only for its matching loopback framework URL;
  explicit remote CLI credentials use `TE2_RUNTIME_DEBUG_TOKEN`. Use trusted
  tunnels, not untrusted plaintext HTTP, for remote credential-bearing traffic.

- `te2 framework list-workers`, `status` and `eval` share one typed HTTP adapter
  with `te2_framework_workers/status/eval` MCP tools. MCP requires an explicit
  `credential` argument and never reads the local token on a remote caller's
  behalf. Exact targets require appId, shellId and instanceId from discovery.
  There is no ambiguous app-only fallback, retry or stale-instance recovery.

```sh
te2 framework list-workers
te2 framework status --app code_te2 --shell SHELL_ID --instance INSTANCE_ID
te2 framework eval --app code_te2 --shell SHELL_ID --instance INSTANCE_ID --code 'backend.__name__'
```

- Eval accepts `--code` or stdin, at most 32 KiB UTF-8 source, with a 1-30 second
  waiting timeout. It executes trusted Python on the live app loop with builtins,
  `backend` (the live module), `asyncio`, and lazy `inspect_runtime()`. Expressions
  return a value; statements assign `result`; top-level await works. Bindings are
  fresh per request, but mutations of live objects persist. There is no sandbox,
  rollback, or preemption of blocking synchronous code. stdout stays in worker
  logs rather than being intercepted. Missing inspect returns a capability error.
  Result projection avoids arbitrary repr/properties, handles cycles, and caps
  traversal at 2048 units/depth 12, strings at 4096 characters and encoded results
  at 64 KiB. It reports truncation explicitly; unsupported objects should be
  inspected explicitly inside the evaluation. No object handles are retained.

- Supported x86_64 GNU/Linux TE2 binary-release wheels carry the audited
  optimized Rust server plus explicit target/version/source/digest provenance.
  Bootstrap verifies the payload after explicit server overrides and never
  falls through to Cargo when binary-release provenance is missing, corrupt, or
  incompatible; only source-build provenance retains the canonical fingerprinted
  Cargo path. Final publication artifacts are clean synchronized-tag builds;
  dirty candidates are validation inputs only.

- `te2-server` enables the canonical `ferrous-framework-native` host by
  default. Every Linux and Termux release candidate must pass its non-starting
  machine-readable `--build-info` identity/target/feature contract. Termux
  records that report in the target manifest and executes the staged binary to
  confirm exact equality before activation; ELF shape and checksums alone are
  insufficient.

- Termux managed releases use the active Termux Python without a venv. Only
  target-manifest-approved apt packages are shared; TE2, Framework-Shells,
  Agent Log Server, and every non-apt Python input live in a versioned
  release-local Python tree materialized from a verified binary-only wheelhouse.
  `nodejs-wheel` remains Linux x86_64-only and Termux obtains Node/npm from apt.
  A native x86_64 Termux container may validate clean installer transactions,
  but physical AArch64 Termux remains authoritative for Android wheel tags,
  ELF/Bionic linkage, the server, app workers, and Terminal acceptance.

- The Termux archive carries one exact audited wheel inventory: 93 locked
  third-party wheels plus TE2, Framework-Shells, and Agent Log Server (96
  wheels total). Its
  installer atomically manages the versioned release tree, `current` pointer,
  receipt, and the `te2`, `te2-rust`, `fws`, `als-rs`, and
  `als-rs-extension-adapter` wrappers. Repair and uninstall preserve TE2 state;
  unmanaged wrapper collisions fail before mutation.

- Termux archive construction is deterministic and publication-gated. Dirty
  first-party inputs are rejected by default; the explicit validation-only
  override records the dirty component and `publicationEligible: false` in the
  manifest. Never promote such a candidate to a release.

- Physical AArch64 Termux acceptance covers exact packaged-server selection,
  all eight built-in apps, an actual app-worker launch through that server, ALS
  static/proxy delivery, Terminal's first-use native
  `node-pty` bootstrap and strict MessagePack PTY flow, corrupt/missing-wheel
  rejection, same-version repair, uninstall state preservation, and SIGTERM.
  ALS 0.2.122 includes the clean Android packaged-target fix and is published
  with the matching AArch64 wheel.

- Termux target manifests explicitly install the official `tur-repo`
  subscription package during the initial apt transaction. Managed Android Code
  Server retains its own confirmation-gated dependency installer and expects
  TUR's `nodejs-24`; do not duplicate or bypass that source installer.

- Termux target manifests also install TUR's `bun` package and validate its
  executable as a forward JavaScript-runtime prerequisite; current WBA and
  Terminal ownership remains on the separately declared Node/npm runtime.

- The public release installer detects Termux before generic Linux. Its initial
  Linux target is apt-based glibc x86_64; it installs the manifest-pinned PyPI
  release into a staged versioned private venv, relocates generated venv paths
  before atomic publication, validates every managed command, and exposes them
  through user-local wrappers following `install/current`.

- Linux `install-te2 --desktop` delegates to that exact venv's existing
  `te2 desktop install` command. The established Electron bootstrap owns its
  fingerprint/cache, 3 GiB guard, runtime, receipt, wrapper, icon, and desktop
  entry. A fresh install still requires `--desktop`; once its receipt exists,
  later Linux upgrades reconcile it automatically. Its launcher follows the
  stable managed `te2 desktop launch` command rather than one release venv, and
  launch verifies the executing source fingerprint before starting Electron.
  The installer seeds the existing local-framework config with stable managed
  command/venv paths while preserving explicit user policy and paths.

- The Linux prerequisite transaction is limited to `git`, `build-essential`,
  `python3-venv`, and the available Debian `libarchive` runtime. Termux's
  target manifest also includes `git`; Termux continues to obtain Node/npm
  from apt and never installs `nodejs-wheel`.

- Installed-release activation retains exactly current plus one prior-version
  fallback after successful validation; same-version replacements remain
  transaction-local and explicit rollback rotates the pair. Candidate failure
  restores the exact prior pointers and managed files before pruning. Linux
  desktop activation rewrites managed `command`/`venvPath` while preserving
  user `broadcast`, `port`, and `env`. Electron runtime publication likewise
  retains current plus one prior fingerprint, and a valid cache hit still repairs
  missing receipt-owned wrapper, icon, and desktop-entry files.

## 48) Standalone Terminal Contracts

An explicit `shell_id` or `new_session` query selects the initial terminal loading
layout immediately, instead of rendering the session list until the first
lifecycle snapshot arrives. Query state is presentation intent only: existing
shell IDs still require a ready/live backend snapshot, and explicit creation
retains its single-use launch ID and existing backend acknowledgement. No-query
launches remain in list mode. Missing/exited shells, creation failure or lifecycle
startup failure return to the list; no automatic creation/retry compensates for
an invalid restored identity. This frontend change requires Terminal assets and
client reload, not a Code TE2 mypyc build or worker restart.

Terminal session-list drawer motion is opt-in per user interaction:
`drawer-motion-enabled` is added by `openDrawer`, retained for manual closing,
and cleared by every mode/session layout handoff. The base terminal-layout drawer
has no transition. Otherwise app-shell template insertion can paint the list
before initialization and animate it offscreen on full-page restoration, even
when frame-only reload timing conceals that sequence. Both Terminal template and
generated frontend must be updated together; no global shell transition policy
or deliberate drawer animation is removed.

The standalone Terminal is a separate app from Code TE2's Python/Pyte drawer (section 46). Its Node/headless-xterm ownership and local UI controls are preserved here for shared-input maintenance.

Its Python `backend.py` exports `TE2_ASGI_APP`; app-owned `http_app.py` composes
the retained HTTP shell routes, raw `/ws/terminal` stream and lifecycle
`/socket.io` mount without FastAPI. `request_dtos.py` supplies four msgspec shapes
shared by HTTP and binary lifecycle admission. Generic worker hooks retain
listener-ready/service ownership. HTTP request bodies are bounded to 1 MiB;
invalid/disconnected bodies cannot reach mutation handlers. Node stream/shell
ownership, checkpoints and frontend protocols are unchanged. Framework-Shells'
own dependency migration is separate from this Terminal-owned ASGI boundary.

Both standalone and native drawer PTYs set `TERM=xterm-256color` explicitly at
creation. The framework's parent may be tmux (`TERM=tmux-256color`), but that
terminal is not the emulator serving the new PTY. The standalone broker sets
both node-pty's terminal name and child environment; the native drawer launcher
overrides the rendered shell environment. Existing sessions are not rewritten.
Starting tmux inside the new shell remains normal: tmux owns its inner terminal
identity. The inherited mismatch was live-verified to break htop touch/mouse input;
the two terminfo definitions advertise different mouse encodings.

- The standalone terminal supports only the Node shellspec. Browser traffic is
  strict one-object-per-frame MessagePack; FWS pipe traffic is length-prefixed
  MessagePack. Node owns pty, headless xterm, 5,000-row scrollback, sequence,
  and reconnect checkpoints. There is no JSON/base64 shell fallback.

- Standalone Terminal lifecycle/control uses websocket-only `/terminal` at
  `/api/app/terminal/socket.io` with strict MessagePack payloads. One FWS
  snapshot plus lifecycle events owns generation-fenced revisioned shell-list
  projection; frontend selection remains client-local. The frontend has no
  application-control HTTP fallback or lifecycle polling.

- Standalone Terminal soft keys are two fixed seven-key rows: `ESC`, `≡`, `-`,
  `HOME`, `↑`, `END`, `PGUP`, then `TAB`, `CTRL`, `ALT`, `LEFT`, `DOWN`,
  `RIGHT`, `PGDN`. `≡` only opens the shell drawer and has a 300 ms capture
  guard against activating newly overlaid controls. Other action keys use
  synthetic keydown/keyup on xterm's active textarea so xterm owns escape
  translation. Ctrl is one-shot with double-tap lock; Alt is independently
  one-shot; combined modifiers are supported. Standalone Python transport
  ingress decodes to `object` and validates mappings rather than propagating
  inferred `Any`.

- Standalone Terminal directional soft keys emit immediately, repeat after
  420 ms every 55 ms, and retain the exact xterm/textarea plus Ctrl/Alt snapshot
  for the complete pointer hold. Release/cancel/lost capture, window blur,
  document hiding, or disposal stops repetition; one-shot modifiers are
  consumed once when the gesture ends.

- The standalone key dock and its header `Keys` toggle are Android/mobile-only;
  visibility defaults on and is client-local/non-persisted. Plain dash uses a
  guarded textarea `insertText` event because Android xterm suppresses
  printable keydown, while modified dash remains keyboard-event-owned.

- The standalone Terminal's initial list and minibar share one client-local
  `Show exited` checkbox. It defaults off, is not persisted or broadcast, and
  filters only rendered cards while preserving the authoritative shell snapshot.

- A standalone Terminal card is active only when it matches that frontend's
  client-local `activeId`; `aria-current` and the selected accent are separate
  from shared shell alive/exited status.

## 49) Historical Release Provenance

These are recorded release-time provenance and acceptance facts, moved from repository memory without re-running release verification. Statements such as "latest", "current", or "green" describe the publication checkpoint, not today's release catalog. Digests and immutable tags remain historical evidence; source manifests and current release tooling own future publication.

- Historical production PyPI release `te2==0.2.342` was published from annotated tag
  `0.2.342` at integrated main commit
  `e4243671490fe3361a93770cd283ceb5051f19c8`. It pins exact first-party
  dependencies `framework-shells==0.0.63` and
  `agent-log-server==0.2.122`. The Linux wheel SHA-256 is
  `3faf0440474b49e8bde0fba6ac3dc0400d98903fff25d938c99a34638e8ac5ca`;
  the sdist is
  `2ba1d3c63e4f0204d05373bbf74268c38c46d6e2e75d50a0d92ac96cdefaaf31`,
  and the packaged Ferrous-native server is
  `ea5fb1d7307bbf998a01ae8d84852a296dd89f77225468adb968be083ef10ab5`.
  Public latest-curl Debian acceptance selected the packaged Ferrous-native
  server, returned health 0.2.342, discovered all eight apps, started a real
  worker, and materialized the receipt-owned Electron desktop integration.

- Historical GitHub Release `0.2.342` used `alpha` only in its title and
  `prerelease: false`. Its 13 API-reported asset digests
  match the audited set; public `SHA256SUMS` is
  `43aab1e620c89c1a9542a6c9545f80acf5c7bc236f778ae6aca44407088ea516`.
  The Termux archive SHA-256 is
  `c27f4f63364cc242ae5d6dbeba6918be99ef8e5b7a5744face56ed8b2e039b22`;
  its Ferrous-native Android/AArch64 server is
  `3a2c9ef2bfb2bf0c65629e1356e4122cf8d6e3eb30cd9b2b45920eeaa692fd1f`.
  Physical Motorola public-install live acceptance is green. The APKs carry
  version code 20342 and synchronized 0.2.342 assets; GeckoView SHA-256 is
  `6c5b12f0b8818245d02b8c14481360b0e186d925e7643bd3f1c2c637412cf681`
  and Cefrium is
  `d6991ee38d8977f03e1de9b5c28a9821ee88d739c0ce605a61c87e53ab250485`.
  They remain development-certificate sideloading artifacts. Immutable 0.2.340
  contains a defective Termux server without Ferrous native support and must
  never be reused or replaced in place.

- Production PyPI release `te2==0.2.345` is published from annotated tag
  `0.2.345` at integrated main commit
  `234981e4b892bc579074f7c4c8050f7353c4c9fb`. It pins exact first-party
  dependencies `framework-shells==0.0.63` and
  `agent-log-server==0.2.123`. The Linux wheel SHA-256 is
  `06bf65412f09bfde20c7ebcbf314e4927beaeb820de50b8b4e16ac4ac600267d`,
  the sdist is
  `5271b6a792d6c0c5291c585d2175863924304d33e7e272f7625267b05c294c40`,
  and the packaged Ferrous-native server is
  `4f0b95f291844ff25a1b504c9856fe04e4d1b010829a5b294bc50944ab16ac8a`.
  Agent Log Server 0.2.123 is published for Linux and Android from clean tag
  commit `bc97253e7bbdfdd4ccc9b96d2b6bf8a39926c656`.

- GitHub Release `0.2.345`, titled `TE2 0.2.345 alpha`, is the normal/latest
  release with `prerelease: false`. All 13 draft assets were downloaded and
  checksum-verified before promotion; public `SHA256SUMS` is
  `2570412eab97b6367475271130ea362b2861bbeb59d1bef7e1c03c5f6c55797e`.
  The clean 96-wheel Termux archive SHA-256 is
  `d7d6ffa136e03db462884e1e4f66648bd730496fa501995564117644dc4ec4ac`;
  its Ferrous-native Android/AArch64 server is
  `09a3352a00690255df01e4eeb2204d4cba2a10b6e25ee560f179902a50bb3766`.
  The APKs carry version code 20345 and synchronized 0.2.345 assets;
  GeckoView SHA-256 is
  `a3d4cdf6baed0cdfbb1f9804f3b976e2e39d058606365fb11b5e8a88f9893fae`
  and Cefrium is
  `20aaf1625a6b299567e13b3bd6a02ea151fe78923d4953441bb7252d13f214b9`.
  Public latest-curl Debian desktop/framework/real-worker acceptance is green.
  Physical Motorola exact-archive acceptance upgraded `0.2.344` to `0.2.345`,
  retained the former as fallback, installed TUR Bun 1.4.1, and passed framework
  discovery plus real-worker launch.

- Production PyPI release `te2==0.2.346` is published from annotated tag
  `0.2.346` at integrated main commit
  `c72c18432ce73c6d6f15a8bb448bba4952afbffb`. It pins exact first-party
  dependencies `framework-shells==0.0.63` and
  `agent-log-server==0.2.124`, plus `fastmcp==3.4.7`. The Linux wheel
  SHA-256 is
  `b4f776a6b42090c687469b0882db5c6466fbcd1ab0913df34cb064213e980192`,
  the sdist is
  `00b7f10a973d5da6072893f9013cff8987571fac8b5be428b524c9ce508d9b53`,
  and the packaged Ferrous-native server is
  `ec8540d0161ccdffe12ca55ff9048718bf8851419ac8acb7a0837017abdbc929`.
  Agent Log Server 0.2.124 is published for Linux and Android from clean tag
  commit `f59a37d82c3ce4578974214b1ab292d261cc8bae`.

- GitHub Release `0.2.346`, titled `TE2 0.2.346 alpha`, is the normal/latest
  release with `prerelease: false`. All 13 private-draft assets were downloaded
  and checksum-verified before promotion; public `SHA256SUMS` is
  `996b9793cca184562b43d4650e2950b4a317862d496a38794a5f907ccf2abacb`.
  The clean 96-wheel Termux archive SHA-256 is
  `81bafaa7012cbabd4fde8b50ef6dd0907448e4a17925a5847e4f30501218d292`;
  its Ferrous-native Android/AArch64 server is
  `15ece56be33934a8234bff4d80b23553c7bfd63ad30a310c261a22b85c586535`.
  The APKs carry version code 20346 and synchronized 0.2.346 assets; GeckoView
  SHA-256 is
  `52eefb47304e5b3cdd564bc2fd2bb5d8aa363474d30c8c4af0c87f8bf688ffef`
  and Cefrium is
  `a857ff2efcd95dec99237e3c55f906206d18f4b395db73ab10ec085c78e7954f`.
  Public latest-curl Debian desktop/framework/real-worker/MCP acceptance is
  green. Physical Motorola acceptance upgraded `0.2.345` to `0.2.346`,
  retained the former as its sole fallback, and passed framework discovery,
  real-worker launch, and MCP initialize/ping/tool-list validation.

- Production release `te2==0.2.347` is published from annotated tag
  `0.2.347` at integrated main commit
  `cce287ca3c90fb85d4eedd16b894fc3ad95f9b01`. It retains exact
  `framework-shells==0.0.63` and `agent-log-server==0.2.124` dependencies.
  The Linux wheel SHA-256 is
  `bf898090af9da3f3dbda707451d6fa400676e77543e61b14be71deb3b9c190ba`,
  the sdist is
  `8faf3f7da49ad347b90fd0df7c8228b4a29ec47e271a66819325e11e18e535b3`,
  and the packaged Ferrous-native server is
  `dcd6d1b5e98a014bb34007ddbad8cbdaf995cc09ad87eb29f341dc03f5a80806`.

- GitHub Release `0.2.347`, titled `TE2 0.2.347 alpha`, is normal/latest and
  not a prerelease. All 13 draft assets passed API-digest and authenticated
  byte-for-byte round-trip verification before promotion; public `SHA256SUMS`
  is `7ea1bcd3b0d91544374a91d47945e5bad3c879ef537ff0e3a92574dbb505ac98`.
  The deterministic 96-wheel Termux archive is
  `d8c7e0b541140a6d55e252bd871ec2616297ce6f5e9a6c466103eb2cfebaea36`;
  its Android/AArch64 Ferrous server is
  `8e461e4d5468125078a3385287a16a34b90b86f8883dae60dd2cd081a707cd0a`.
  GeckoView APK SHA-256 is
  `d366a39b19631e2da103938ce86e89213479e7b89cd6abfb240a6e1d96033a8d`
  and Cefrium is
  `64d48aea138126a9fc26beaa86f299db2f852141a16dd90d8926817741af3736`.
  Public Debian desktop/framework/worker acceptance and physical Motorola
  archive/APK plus live framework/worker acceptance are green.

- Production release `te2==0.2.349` is published from annotated tag
  `0.2.349` at integrated main commit
  `7e248c0212e6d573de28a835b871f644ec79fc22`. It pins exact dependencies
  `framework-shells==0.0.63`, `agent-log-server==0.2.125`, and
  `fastmcp==3.4.7`. The Linux wheel SHA-256 is
  `423b1f566bad60ae56e91e40bda78fc2ccf0e54ddca2649459787d3c88ba0e0c`,
  the sdist is
  `fc3666d2a6fc0b6b6607c987971635b71e11014e92caac3a2d1b429cc9f4688f`,
  and the packaged Linux Ferrous-native server is
  `40dfdf821d4e613f2d51c17df51929229892873a3156008fa935e0f2250bf04b`.
  Agent Log Server 0.2.125 is published for Linux and Android from clean tag
  commit `3adc3b1d696fc99be00409eb94028d1e34164dd3`.

- GitHub Release `0.2.349`, titled `TE2 0.2.349 alpha`, was promoted as the
  normal/latest release with `prerelease: false` after all 13 private-draft
  assets were downloaded and compared byte-for-byte. Public `SHA256SUMS`
  SHA-256 is
  `1c4e863b15775fd5c61056dddfed8c5338e9377724cf5499acb8f0d742ec9b1c`.
  The deterministic 96-wheel Termux archive is
  `11ba859e5e2b93a217d00db6c2fc267f5356f1cd2f08c0ef8f6f00a953fc377e`;
  its Android/AArch64 Ferrous server is
  `ce3f5425ba12ce3c13f675bc17b8c79af4e63a14edfe3752a003fc4346834782`.
  GeckoView APK SHA-256 is
  `c939e146fd80eceafa90916e9b803e741d2309c7e715220c25b41379742d1dfc`
  and Cefrium is
  `3b790bbb3686de61a0932fbd5af9984cb8f1a574ffcd665e64227e1a421a9513`.
  Public Debian acceptance installed the desktop integration and launched a
  real File Explorer worker. Physical Motorola acceptance upgraded from
  0.2.347 with one fallback and launched real File Explorer and ALS-RS workers;
  both targets reported health 0.2.349 and all eight built-in apps.

- Production release `te2==0.2.350` is published from annotated tag
  `0.2.350` at integrated main commit
  `fa4d09c202eec0951490b03e8864a2f8407d15e7`. It pins exact dependencies
  `framework-shells==0.0.64`, `agent-log-server==0.2.131`, and
  `fastmcp==3.4.7`. The Linux wheel SHA-256 is
  `be74a1dd6300e9fdff7f8f4e352794360f5c0bfd7ae54044160c15c9bc85eeb0`,
  the sdist is
  `05b67b3fd9df77812f8d308a33df8246469f70f7bbd2a9bc8c760c25e757e383`,
  and the packaged Linux Ferrous-native server is
  `462173ea9a76e0b98d684e0ac7cdee726b6c248ffffa6f73fba617cb650366c9`.

- GitHub Release `0.2.350`, titled `TE2 0.2.350 alpha`, was promoted as the
  normal/latest release with `prerelease: false` after all 13 private-draft
  assets were downloaded and compared byte-for-byte. Public `SHA256SUMS`
  SHA-256 is
  `ae7f91f829f612cacbcc80b0a13aadeceb3b4566be9583162c817b94d7ef2475`.
  The deterministic 96-wheel Termux archive is
  `8040a6320dfeecd4210d7df406f6f84ae85feda70c10fcb2f417e847ade0d8c3`;
  its Android/AArch64 Ferrous server is
  `5946020e1e27ceedcdba4530cf2a9a7ae3028c6a588e73bf070363e154b1ed85`.
  GeckoView APK SHA-256 is
  `8e16a6344f73db33dbc74f72da01ebc2efb594968ca0a27e5a1332e0de0093d4`
  and Cefrium is
  `370d1855200cd282a06e5dcc85ccdba737039d483f455bd2c7476d53362d5715`.
  Public latest-curl Debian and physical Motorola acceptance both returned
  health 0.2.350, discovered all eight apps, and launched a real File Explorer
  worker through `ferrous_framework_native` to ready/HTTP 200.

- Production release `te2==0.2.351` is published from annotated tag
  `0.2.351` at integrated main commit
  `92b8a6195f9456c22bd071fabd4e8a2c3a9c91ef`. It pins exact dependencies
  `framework-shells==0.0.64`, `agent-log-server==0.2.132`, and
  `fastmcp==3.4.7`. The Linux wheel SHA-256 is
  `7161fef8c8430f80cc10dad29ae8ae5a7b5f2acf56e36878bcbe4addaf7ef74c`,
  the sdist is
  `e00b7fb5cee7b9f6a1025169ae82ae125ab2c3643ace611e19b09f5383a89dbf`,
  and the packaged Linux Ferrous-native server is
  `7edb1bdc9e2769c82241809dc9bc3583aa77b6edfa956bf6ffdb9b6a71e0eecb`.
  Agent Log Server 0.2.132 comes from commit
  `2a7bf78d00024cfdfd4a5175f445e9db70bb9303`.

- GitHub Release `0.2.351`, titled `TE2 0.2.351 alpha`, was promoted as the
  normal/latest release with `prerelease: false` after all 13 private-draft
  assets were downloaded and compared byte-for-byte. Public `SHA256SUMS`
  SHA-256 is
  `6105b33540a828a11197509014ff13d16f91c0b48d8353e7129e913bb01b4189`.
  The deterministic 96-wheel Termux archive is
  `1c15dc1f603da4cbbef8ec732865c471ff4740383e4c07ee59f99f78552e919f`;
  its Android/AArch64 Ferrous server is
  `b1061c135f70f7c5b7a12a0af054ce0e97d2fb03bc5083906a6d8981471bcb5f`.
  GeckoView APK SHA-256 is
  `e3b72e5ad596aae83afce410f3d72d88709682f288eeb9fd9e29caea88a90d22`
  and Cefrium is
  `7d94bdd8aaa377efceb796420ccd7965515d17abb1a3526534de233125c29684`.
  Public latest-curl Debian desktop and physical Motorola Termux acceptance
  both returned health 0.2.351, discovered all eight apps, and launched a real
  Code TE2 worker through `ferrous_framework_native`; both APKs also installed
  and launched successfully on the Motorola.

## 50) Worker Import And Run Profile Projection Boundaries

Host, Monaco and editor-service package initializers do not eagerly re-export
service implementations. Import contracts/services from their owning modules;
main.py explicitly registers editor routes during assembly. FWS event hooks still
register at startup, independently of whether a run profile is currently running.

Run-profile URL readiness imports HTTPX only when invoked. Terminal shell actions
import Framework-Shells on use; WBA still imports it during worker assembly, so
this is dependency isolation rather than complete removal from worker startup.
Run profiles remain owned by Code TE2's lifecycle; no independent supervisor or
new networking transport is introduced.

Run-profile configuration loading validates/constructs profiles once. Projection
reads run off-loop; candidate matching reuses that parsed list instead of reading
it again. Each client fan-out shares a single per-broadcast configuration snapshot,
with generation checks around asynchronous work. This is not a persistent cache:
subsequent updates read current configuration, including external edits. Running
shell state remains event-backed, with no process discovery or polling added.

### Parallel Intelligence Process Preparation

`intelligence_startup.prime_intelligence_runtime` starts WBA preparation from
code-server's post-spawn notification, after installation, extension registry and
settings prerequisites. Both processes can initialize while code-server's existing
output subscription waits for its listening message. WBA acquires its pipe and
answers ping before awaiting that dependency; only `adapter.connect` and its
completed workbench handshake can publish intelligence-ready. No UDS-existence
heuristic or new polling loop is used. Missing pipes/output timeout fail explicitly.

The adapter's single-flight lock spans prepare/wait/connect so competing callers
cannot mistake a staging process for a failed session. A process-local prepared
shell marker supports retry after dependency cancellation without respawning that
shell. Cancelling the orchestrator drains its owned task, not shared processes.
Warm/adopted paths retain their existing session checks. Runtime-debug timing
separates process preparation, dependency waiting and workbench connection.

With runtime-debug enabled, the managed WBA shell receives TE2_RUNTIME_DEBUG and
emits at most 100 startup-only `connect.*` spans to stderr. Paired begin/end records
include PID/span ID, unix milliseconds, monotonic duration and outcome, but no
request data. These supplement Python's aggregate connection timing and do not
prove that a language provider has completed activation or returned diagnostics.

Sidebar primary-view activation is background work after the extension-host
handshake, not a prerequisite for `adapter.connect` completion. WebviewRuntime
owns an abort controller per session/workspace: clear cancels provider timers and
waiters, and continuations check cancellation before surface creation/publication.
Already-dispatched extension activation RPCs retain their existing bounded timeout;
reset does not attempt to undo extension-host execution. Workspace switching retains
its existing awaited activation path, with the same stale-work guards.

Runtime-debug also emits at most 32 once-per-phase milestones per WBA process:
connection ready, first document-open attempt/success/failure, language activation
begin/success/failure, first provider event per kind, and first diagnostic update.
They contain timestamps/PID and phase names only, not file paths or document text.
A provider registration or empty diagnostic update does not prove usable language
results; these are observation boundaries, not new readiness gates.

During startup transport investigation, `[wba_startup_transport]` browser records
are capped at 80 per editor realm, independently of backend runtime-debug. They
trace Socket.IO manager/namespace boundaries and language/provider RPC timing,
without RPC payloads or changing reconnect policy. Runtime-debug WBA records
`socket.listener.ready` and up to 20 Engine.IO connection/error events. The static
framework WBA proxy targets localhost:18181. TextMate catalog/grammar requests use
the editor lane and do not depend on that socket, document-open acknowledgement or
language activation.

Shared Rust proxy diagnostics under runtime-debug emit `websocket_startup_timing`
for WBA public-route arrival and bridge upgrade/upstream-connect/closure boundaries.
Route arrivals and bridge lifetimes are each bounded to 128 per framework process;
records omit client query strings and credentials. These require a framework
restart onto the rebuilt binary, not just an app-worker restart. A regression test
covers prompt downstream termination when the upstream listener does not exist.

The editor constructs its WBA Socket.IO socket with `autoConnect: false` and
connects from the existing `editor.adapter.state` ready notification. The Python
editor lane replays this state on connection, covering warm loads and reconnects;
the editor also checks already-delivered readiness after attaching WBA handlers.
Monaco mounting and editor RPC/document loading do not await this gate. Repeated
ready notifications reuse Socket.IO's idempotent connect on the same socket;
ordinary post-connect transport reconnection remains unchanged. This avoids a
cold first handshake against a not-yet-listening WBA without reducing timeouts.

### Android Debug Runtime Inspection (GeckoView And Cefrium)

Both debug variants compile `app/src/debug`'s `NativeRuntimeDebug`; release and
staging compile only the inert `app/src/nonDebug` seam. Cefrium shares these
source sets with Gecko. Debug minification is disabled in both modules. Kotlin
reflection 2.2.10 matches the Kotlin plugin and is a debug-only dependency.
No APK assets or versions change as part of this instrumentation.

The existing native console worker accepts JSON-RPC `android.debug.*` commands.
ADB ordered broadcasts invoke the identical dispatcher without needing TE2, a
network connection, or a console registration. Open the app first to obtain live
roots. A broadcast does not create an activity or start the framework.

```sh
adb shell "am broadcast --receiver-foreground \
  -n com.termux.extensions.gecko/com.termux.extensions.NativeDebugReceiver \
  --es code '{\"jsonrpc\":\"2.0\",\"method\":\"android.debug.roots\",\"params\":{}}'"
```

Use the installed application ID (Cefrium: `com.termux.extensions.cefrium`) in
place of `com.termux.extensions.gecko` if applicable. The receiver is debug-manifest
only and requires `android.permission.DUMP`, held by ADB shell and privileged
callers, not ordinary applications. It is not a sandbox or an untrusted plugin
API. The existing trusted native console transport is the other access boundary.

```sh
te2 console eval --worker android:gecko:INSTALLATION_ID --code \
  '{"jsonrpc":"2.0","method":"android.debug.inspect","params":{"target":"activity"}}'
```

Commands (all use the `android.debug.` prefix):

- `roots`: discover registered `activity`/`service` roots. `application`, `decor`
  and `focus` resolve dynamically from the current activity and may be unavailable.
- `inspect`: list up to 128 fields/methods, with type/signature metadata and an
  explicit truncation flag and `nextOffset`. Use `offset` (0-4096) for subsequent
  pages and `kind: fields|methods|all` to select members. Optional
  `kotlinMetadata: true` adds property names.
- `get`: read `field` from the target; `set` writes `value`, returning prior/current
  values. Final fields are rejected. Platform access restrictions still apply.
- `invoke`: requires `method`, explicit `parameterTypes` and `arguments` arrays.
  For example `{"target":"focus","method":"requestFocus","parameterTypes":[],
  "arguments":[]}` calls the zero-argument method. Invocation exceptions are
  unwrapped, not disguised as successful results.
- `trace.configure`: `enabled` and optional `logcat` booleans control recording;
  returns previous/current flags. `trace.read` exports; `trace.clear` clears.

Targets accept a root or returned `object:N` handle plus an optional `path` array
of field names (at most 12). Method arguments support JSON primitives, null and
`{"ref":"object:N"}` references. Exact signatures choose overloads; fractional
or overflowing integer inputs are rejected, not truncated. No arbitrary Kotlin
compilation, expression interpreter, implicit property getters, or arbitrary
object `toString` traversal is involved. Strings return `{text,truncated}`;
other objects return `{class,handle}` rather than recursive object graphs.

Reflection executes on the main thread. One queued/executing request is admitted;
others fail busy. Requests older than five seconds when dequeued do not execute.
A running arbitrary method cannot be safely preempted: invoking blocking code can
hang the UI. Caller timeout does not cancel or roll back side effects. Never retry
an uncertain mutation automatically. Limits: 16 KiB commands, 16 arguments,
60 KiB results, 64 weak object handles, 128 trace records, 4096-character strings.
Weak roots are removed on destruction only if their identity still matches;
activity/service teardown also invalidates handles. A GC-cleared handle reports
unavailable rather than targeting a new object.

Tracing is disabled by default, bounded and local; optional logcat uses
`TE2NativeDebug`. This foundation records dispatcher and root lifecycle events,
not raw text or IME transactions. Detailed focus/InputConnection/IME hooks remain
separate work; do not imply this generic seam already traces composition events.

### Worker-Owned Application Lifetime

Networked `app.libs.app_worker` supports paired async `te2_app_start()` and
`te2_app_stop()` exports through `app.libs.app_lifecycle`. Apps without either
hook retain their existing ASGI lifecycle. A partial pair is an error. Startup
completes before transport startup/readiness; shutdown runs after transport
service exits, including startup failure or cancellation. Uvicorn's `_serve`
override keeps this scope inside signal capture so SIGTERM re-raising cannot
skip cleanup; its normal loop factory remains in control.

Code TE2 initializes its project/session from this hook instead of module import.
`worker_services.runtime` owns the eager intelligence task independently of
application readiness and cancels/awaits it at shutdown. FWS observation closes
its client and reconnect/snapshot tasks without terminating shells. The fact bus
fences new publications, gives queued facts up to two seconds to drain, then
cancels dispatcher/metrics tasks and clears loop references. Stable handler
registrations survive a same-process restart; this queue is not an edit-command
queue. Explorer's loop reference is cleared as well.

This is an ownership boundary, not process separation: ASGI/socket adapters,
stores and application services still share a process and owning event loop.
The later opt-in bootstrap moves import/assembly only to a thread (see Early
Intelligence Preparation And Backend Assembly below). Other projector tasks and pipe-only worker lifetime are not yet
migrated. No startup-speed improvement is implied. Lifecycle tests include
partial failure, cancellation, repeated starts/stops and a real worker SIGTERM.

### Worker Transport Exports

`app/libs/app_worker.py` accepts callable `TE2_ASGI_APP` for native ASGI apps.
That app owns routing, mounted applications and ASGI lifespan; explicit router
exports or nonempty `SUBAPPS` cannot be combined with it. `app_worker_asgi.py`
forwards HTTP/WebSocket scopes unchanged except for the reserved
`GET /__te2/runtime/loop` probe. Native startup must complete successfully before
worker readiness/debug-loop binding; worker cleanup runs before native shutdown.
Paired application hooks still surround Uvicorn serving inside signal capture.

Legacy `TE2_APP_ROUTER`, `<app_id>_bp` and mounted-subapp FastAPI assembly are
retired, not fallback contracts. Ordinary HTTP apps export `TE2_ASGI_APP`;
pipe-only workers import no HTTP stack. Worker lifecycle/readiness stays separate
from app-owned routes, DTOs and request policy.

On the native-services branch, Code TE2 instead launches the separate FWS-owned
raw `code-te2-worker` executable resolved by framework bootstrap through
`CODE_TE2_WORKER_BIN`. Source startup and `--build-only` prepare the registry's
independent Cargo builds under per-app TE2 cache roots; no wrapper sits on the pipe. Rust
Hyper owns health/resources and Socketioxide owns the five existing namespaces,
rooms, polling/WebSocket transport and binary packet framing. It uses the common
Engine.IO parser with application `msgpack-v1` bytes, not the optional Socket.IO
MessagePack parser. The lockfile requires Engineioxide 0.17.7 to avoid the 0.17.3
waiting-poll binary-batch separator defect.

`native_worker.py` owns one Python asyncio thread with real intelligence bootstrap,
application start/stop and runtime-debug dispatch. `native_socketio.py` adapts the
existing namespace handlers to native emit/room/session operations through typed
local namespace helpers, not Python Socket.IO server classes. Domain state,
client identity, validation and effects stay Python-owned. Rust decodes/encodes
framework pipe frames and frontend RPC payloads. Framework control ingress now
crosses PyO3 as validated original bytes (see below). Outbound conversion is
unchanged. The three frontend RPC request
lanes also use validated bytes plus separate native context (see below), while
other events and native HTTP helpers retain graph conversion. msgspec DTO validation and Python persistence/HTTP work
remain. FWS observation networking is Rust-owned. Fresh main-module import tests
also block socketio, engineio, aiohttp and framework_shells; this does not certify
every optional feature's later import graph or eliminate every external import.

The listener binds after application startup; native code emits the serving
readiness fact through the framework MessagePack pipe, not HTTP. The manifest's
`readiness_support: "pipe"` mode requires a pipe app-worker shell and rejects
HTTP readiness POST/PUT with 403. Boolean `true` retains the existing callback
behavior for apps that declare it; managed ALS also declares pipe readiness. Catalogs
project the supported mode as boolean `true` for existing frontend gates.
`app.readiness` is a notification addressed to `framework.rust` (NID 1), with
exact params `{status: "ready", phase: "serving"}`. The framework attributes it
to the owned pipe's app/current shell; stale shells, undeclared mode and invalid
payloads fail closed. New shell generations reset the gate; no HTTP/TCP-probe
fallback or periodic readiness polling is introduced. Both native binaries must
be rebuilt together. Resource containment resolves symlinks; existing resource paths,
CSS shims and GET/HEAD distinctions remain. Conditional/range static responses
are not implemented in this initial native slice. The old Python HTTP resource
module remains a parity fixture, not a fallback listener. Direct WBA transport,
existing shell ownership and native-client frontend asset authority do not change.

Bootstrap prepares/selects declared native artifacts; packaged installs validate
their payload rather than building. Explicit mypyc compilation/activation remains
separate. ABI/resource/provenance and deployment details are in
`framework/native_editor_worker/README.md`; source tests alone do not prove that
a running worker adopted a newly built artifact.

#### Native Intelligence Child Ownership

The independent `code-te2-worker` now owns a worker-local Ferrous manager for
WBA and managed code-server. `native_shells.py` supplies typed async application
adapters to the PyO3 shell methods; `shells.rs` renders the existing shellspecs
and owns subprocess handles, binary pipe reads/writes and code-server log draining.
It reuses the inherited FWS roots/secret and Ferrous's automatic parent peer.
This does not embed the editor in the framework, move child launch decisions to
the framework, or introduce an HTTP orchestration round trip.

Python retains intelligence policy, readiness marker/protocol handshakes, WBA
JSON-RPC correlation, push dispatch and domain DTO validation. The native
`wba_codec.rs` owns bounded concatenated MessagePack records on the WBA control
pipe: `wba_pipe_codec.py` selects its per-subscription decoder and encoder before
domain imports. Shell replacement discards partial records from the old stream.
The interpreted codec remains a tests/tools reference, never a native-error
fallback. This does not move direct browser-to-WBA traffic or remove msgspec
from other Python uses. One native read remains in flight across Python timeouts;
release cancels and joins that read before retiring its token. After code-server's
readiness subscription ends, stdout becomes logs-only in Rust. A second consumer
cannot compete with that drainer. The registry bounds application readers.

Persisted metadata is not live pipe ownership: inaccessible/adopted children
follow the existing replace policy. Exact PID-tree shutdown protects worker
ancestry and avoids the persisted-record process-group termination path.
Worker shutdown stops readers/drainers without claiming framework tree-cleanup
authority. The outbound FWS observer is now native; whole-worker dependency
elimination and startup measurements remain later gates. No Python-manager fallback exists
for migrated intelligence children. Rebuild the independent worker for this slice.

The drawer's interactive PTY shellspec now uses the same native manager (Ferrous
revision `f7ce068`, native-drawer branch). It remains a shell process, not a
separate Pyte parsing child. The native PTY establishes its own session and
controlling terminal; the kernel delivers resize to the foreground job. Native
log draining flushes bytes before publishing FWS output wakeups. Close first
shuts down the exact owned process tree, stops its drainer, then removes the
exited owned record/logs and publishes removal; foreign persisted PTYs do not
grant control or reuse authority.

The drawer projects live shells only. Missing observer facts hide entries without
pruning persisted membership. Default display names use the project shell-label
sequence (`Terminal 1`, `Terminal 2`), not opaque Ferrous ID suffixes; custom
titles are displayed unchanged. Close of a missing or foreign exited record
forgets drawer membership without deleting retained Ferrous history; foreign
live shells remain protected. This follow-up requires the rebuilt host assets
(native-client OTA) as well as the independent native worker.

Pyte and the checkpoint/delta protocol remain in Python. `terminal_log_io.py`
uses `terminal_log.rs` for production descriptor ownership: open/fstat identify
the same file, reads are bounded to 64 KiB and the captured size, and close runs
even on parser failure. Existing offset, decoder-prefix, replacement/truncation
and resize-reset policy stays in the shared `app/libs/terminal_runtime/screen_projection.py`,
behind Code TE2's native-log adapter. The interpreted
reader supports isolated tests/tools, not retry after a native error. The FWS
observer now supplies output wakeups through the Rust transport described below;
no state polling or duplicate observation connection is introduced. Rebuild only
the independent worker; no frontend update is needed for that transport slice.

Run-profile and page-preview launch/list/stop also use that native manager.
Their `wait_ready=true` shellspec output markers are matched directly from live
pipe bytes, with bounded 64 KiB context and the declared timeout (maximum 120s),
not repeated whole-log reads. Invalid probes fail before spawn; failed readiness
reaps the exact child; successful readiness switches to native logs-only draining.
The drainer registry admits at most 64 concurrent logs-only children. Existing
profile locks, reuse/replace behavior, preview port conflicts and post-readiness
proxy publication stay in Python. Native listing exposes only migrated labels.

Watchexec remains a worker-owned shell; its native binary reader feeds bounded
64 KiB newline framing and existing Python JSON/event policy. Start, stop and
project replacement serialize so a stale reader cannot attach to the replacement
shell. Raw-log writes remain Ferrous-owned. This removes direct Python subprocess
handles from the watcher, not its polling mode or workspace event semantics.

#### Native FWS Observation

`fws_observer.rs` replaces the outbound Python Socket.IO client, not Ferrous's
manager-publishing peer. It uses the existing `/fws` namespace and
`/fws_ws/socket.io` WebSocket endpoint and JSON acknowledgement protocol.
URL precedence remains `FRAMEWORK_SHELLS_FWS_SOCKETIO_URL`, `TE_FRAMEWORK_URL`,
then loopback 8089. The Rust Socket.IO dependency is the same locked 0.8.1
implementation already used by Ferrous; no separate network protocol is added.

`native_fws.py` consumes structural events on the domain asyncio loop. Python
retains shell facts, run-profile route/surface decisions and Pyte projection.
The reconnect snapshot finishes before serial notification replay; buffered
notifications are retained because an acknowledgement is not a revision fence
and must not erase a lifecycle change concurrent with snapshot capture.
Native connection generations reject old acknowledgements/callbacks. Disconnect,
overflow or failed snapshot rejects pending requests and reconnects for fresh
state, with one-second transport backoff and no state polling. Terminal log
subscriptions are restored through the existing reconnect handler.

The native queue is bounded to 256 events and an 8 MiB conservative retained-tree
budget; at most 16 requests wait for ten-second acknowledgements. The namespace
handshake has a five-second deadline after Engine.IO connection establishment.
These application bounds do not change the underlying library's wire parser or
connection-establishment timeout. Stop releases blocked reads and pending calls
immediately, fences callbacks, and signals native transport cleanup. An in-flight
library connection attempt may outlive domain shutdown until that call returns;
it then disconnects without publishing or retrying. Domain cleanup does not
wait on that network handshake, and this layer claims no new bound on it.

`fws.logs.open` sets `projection: true`: subscribe to live wakeups without reading
or sending the entire historical log. Rust descriptor reads remain terminal
history authority. There is no Python networking fallback. This removes the
displaced networking/FWS modules from a fresh main-module import, not msgspec,
all lazy HTTP clients, or the remaining Python filesystem operations.

#### Native Domain Compilation And Artifact Preservation

The native worker requires regular CPython 3.14 ABI compatibility. Linux wheels
carry their private runtime; Termux uses the resolved system ABI. The app-owned
runtime provider selects `CODE_TE2_MYPYC_DIR`, not a mandatory workspace scratch
path or the retired central `app/native_worker_builds.json` registry. Mypyc builds
are explicit and publish verified immutable snapshots separately from compiler
caches and worker execution. Build success does not restart or activate a worker.

Editable installs may use interpreted modules in the same Rust/PyO3 worker when
the automatic selector target is absent; explicit/broken selections stay strict.
`CODE_TE2_FORCE_INTERPRETED=1` deliberately selects editable interpreted execution,
including over an explicit domain path. Packaged installs reject that override
and retain strict payload/ABI validation. No startup mypyc compile or packaged
Cargo fallback is introduced. See the native worker README for snapshot recipes,
ccache probing/progress and activation contracts.

The compiler-cache context fixes LANG/LC_ALL/LC_CTYPE/LC_MESSAGES to portable
`C` for compiler subprocesses and restores the caller environment afterward.
Ccache hashes locale inputs, so otherwise identical terminal/agent launches can
miss despite generating byte-identical objects. This does not disable header,
compiler, flags or source validation. A first build under the normalized locale
may need to warm its entries once. Each successful compilation atomically records
`compile-inputs.json` in its toolchain cache: generated C/header content hashes,
selected compiler environment and toolchain digest. Subsequent builds report
changed/added/removed generated files and environment/toolchain drift. Timestamps
alone are not reported as content changes; interrupted compilations retain the
previous successful input record. Compiler commands remain in build.log.

Mypyc type-check/shared-library success does not prove domain runtime parity.
Retain interpreted islands or adapt them with behavior tests: mutable `ClassVar`
dataclass caches, async-generator/coroutine deletion, builtin-exception inheritance
and compiled `@runtime_checkable` Protocol identity have exposed incompatibilities.
Direct `object` annotations in compiled DTOs can fail import; a local
`TypeAlias = object` preserves the type while avoiding that lookup failure.
Keep msgspec Struct schema modules interpreted until annotation/runtime-validation
parity is proven. Do not remove msgspec until all codec/Struct/validation uses
have tested replacements; compiling Python is not a replacement for validation.

Avoid assigning heterogeneous `asyncio.gather` results in compiled code: its
runtime list can conflict with tuple annotations. Preserve concurrency by awaiting
the group then reading typed task results; discard unused group returns directly.
Reader cleanup must reach native token release. CPython 3.14 `shield` can report
an expected cancelled-reader error after cleanup retrieves it; distinguish that
report from failed release. EOF/error status and pending-call cleanup must precede
application-queue sender drop, which is itself observable completion. The
pipe-only fixture demonstrates handoff, not full editor migration/startup savings.

Production PyO3 structural conversion accepts lists and tuples as MessagePack
arrays; dataclass `asdict` preserves tuple fields such as History refs/parents/pages.
Rejecting tuples loses real publications. Sets/arbitrary iterators remain
unsupported; verify real History payloads over polling and WebSocket, not only
generic DTOs. This is the production frontend boundary, not the separately
documented pipe-only fixture's more restrictive DTO contract.

Preserve `.release/mypyc-checkpoint-20260929/`: accepted Linux x86_64 and Termux
aarch64 native-worker/domain groups for regular CPython 3.14. Scratch cleanup must
not delete the only accepted copies. Both platforms have recorded user live
acceptance; wheel publication remains planned. Package resources and validate
ABI/provenance rather than shipping developer symlinks. Exact compile counts,
test results and acceptance evidence live in `framework/native_editor_worker/README.md`
and `docs/apps/client_runtime_polish/PLAN.md`, not always-loaded memory.

### Editor Service Outcome Boundary

Preference/view-setting services use `editor_backend_services/outcomes.py` for
typed application errors, and the save service returns a `SaveConflict` carrying
current disk metadata. These services import no FastAPI/Starlette/Pydantic.
The temporary HTTP outcome adapter and its save/preference endpoints have been
removed. Normal saves retain their socket `BASE_MISMATCH` response/confirmation
flow. Ordinary save results remain dictionaries. Socket callers keep
their existing generic error handling; application error strings deliberately
retain the old numeric prefix for wire compatibility. Cancellation is not caught.
Service isolation is separate from transport ownership. Code TE2 on this branch
uses the Hyper/Socketioxide worker described in **Worker Transport Exports**;
generic Python ASGI workers retain their separately scoped contracts.

Host preference state comes from `ui.host.editorState.get`; session telemetry is
updated with `ui.host.session.update` and does not own project/client foreground.
Preference edits, Save/Save As and draft discard use their existing host RPCs.
Monaco uses `editor.preferences.get` / `editor.preference.update` on its own lane,
including cold-start reads and read-only changes. There is no HTTP fallback.
Backend socket identity supplies preference source attribution. Cache state
comes from editor bootstrap/live projections, not an HTTP boot refresh.

Diagnostic text export and directory checks/creation use
`ui.host.diagnostics.export`. The backend enforces project containment, refuses
draft collisions and reuses write/acknowledgement/diff primitives. Existing
directory-creation confirmation stays in the host UI. Superseded HTTP endpoints
for session/cache/preferences/write/review save/discard are removed; deploy the
worker and regenerated frontend together. Static/theme/grammar HTTP is unchanged.

### Git And Project Transport Ownership

Explorer's Git-init affordance projects the backend `isRepository === false`
fact, not `hasHead` (an initialized empty repository is still a repository).
Status notifications must preserve that Init visibility after applying their
embedded diff-base snapshot; unconditionally projecting normal controls here
overwrites correct hydration and makes visibility depend on arrival order.
The existing footer confirmation sends `explorer.git.init`; detection and the
mutation remain backend-owned. Regression: `explorer_git_init_footer.test.mjs`.

The former `main_page/backend/git_routes.py` and `project_routes.py` HTTP routers
are removed along with their route-only assembly in `main.py`. Host branch and
remote actions use `ui.host.git.*`; Explorer Git/project actions use
`explorer.git.*` / `explorer.project.*`, and Sidebar project lookup/open/create
use `sidebar.project.*`. No HTTP fallback remains for these removed routes.
The shared `project_service.py` and `state_payload.py` are retained: they serve
live RPC/bootstrap consumers, not only the deleted routers. Historical mutation
guards, staged/draft restore confirmations, project-switch effects and Rust
Git/file-ops ownership remain on the existing service paths.

The main app's unused `/read`, `/state`, `/diff`, `/review/list`,
`/edit_tracker/status`, `/ws/read`, `/ws/edit_tracker`, `/ws/debug_console` and
`/editor/update_diffs` routes are also removed. This removes only legacy transport
entrypoints and their private wrappers; shared state/read/diff/edit-tracker
services still serve the active RPC and event paths. The real console bridge is
unchanged, as are readiness, project initialization and intelligence startup.
The native HTTP assembly registers only `/`, `/status`, `/static/{file_path:path}`
and `/agent_icons/{name}`, plus the separate editor asset routes and Socket.IO
mounts. See Worker Transport Exports for its lifecycle/import boundary.

The host no longer creates a separate file-read WebSocket on boot/open/Save As.
Its old `file-websocket.ts` used app_shell's `wsPort.buildWsUrl()` to construct
`/ws/app/code_te2/read`, rewritten by the proxy to `/ws/read`; this indirect
consumer was initially missed when the backend route was retired. The manager,
legacy sync handler and their call sites are removed. Save RPC replies own saved
status and disk hash; revision-checked editor cache-state notifications own
current-file draft/hash updates and external refresh. Backend watcher/editor
delivery is unchanged. Deploy/load the rebuilt host frontend with this removal:
older already-loaded clients retry the missing route and produce 403 warnings.
Do not restore that redundant subscription or mask proxy errors.

Retained Git/diff cache optimizations preserve existing ownership: diff cache
keys remain normalized root/relative path/base with the same TTL/invalidation,
and hits return the same payload object. Removed DiffCacheEntry.size was unused
metadata, not a size-admission guard; misses no longer stringify the whole payload
just to populate it. Cached and freshly fetched Git status projections return a
new builtin dictionary over the validated status map, never the retained map
itself. Dirty/unknown cached reads still return no statuses without provider I/O.
Existing diff/draft/Git cache dataclasses already have native mypyc types; no
replacement wrapper or draft-index native conversion is needed. Compilation,
source/codegen qualification and runtime adoption remain distinct. Evidence and
activation gates: docs/apps/release_0_2_356/RETAINED_CACHE_PROBE.md.

### Production Projects Modal

`projects-debug-modal.ts` retains its legacy internal/CSS names but is production
UI, not gated by runtime debugging. The host installs typed transport callbacks
once for both the File menu and Explorer entry points. List/reset/remove/open use
`ui.host.projects.*` on `/ui_ipc`, with no HTTP fallback or Explorer-socket calls.
`host/projects_backend.py` owns the operations and returns ready-to-send DTOs.
Listing reads independent sidecar snapshots off-loop; opening delegates to the
shared backend project-switch service.

Reset and removal are distinct confirmed intents. The backend checks current
active-project status again before writing, so a stale dialog cannot turn Reset
into Remove or vice versa. Reset clears recents, client foregrounds, draft cache
and tracked job references, restores HEAD comparison, advances open-state revision,
then reuses editor/draft/comparison projections for connected clients. Removing an
inactive entry deletes its sidecar and history and clears its cached sidecar data;
neither operation deletes project files. Write failures propagate to the modal;
the history and sidecar files are not one cross-file transaction.

The old `history_routes.py` assembly and its `/debug/projects`, raw state,
history touch/list/remove routes are removed. Deploy worker and generated host
frontend together. Shared HistoryStore/ProjectSidecar services remain authoritative.

File Explorer's **Open as Project** uses `project.openDirectory` through its own backend and the production framework pipe when embedded. Standalone navigation supplies a one-shot `project` query; the host consumes it before its boot snapshot/model restoration and uses `ui.host.project.directory` on its own authenticated UI IPC lane. Failed/cancelled launch intent does not prevent loading the current project.

`host/project_intent_backend.py` prepares a 120-second, single-use confirmation ticket bound to client, exact embedded presentation/app (when applicable), canonical directory/device/inode, and current project root/generation. One pending ticket per client and 64 globally bound admission; expiry is lazy, with no polling. Cancel has no project effects; acceptance consumes before asynchronous work and never retries an uncertain switch. Embedded proof uses the live Sidebar host/presentation; standalone proof uses the registered browser host UI IPC session. Shared project-switch logic revalidates before and after asynchronous watcher cleanup, immediately before root mutation. Known projects retain normal history/sidecar restoration; unknown existing directories are adopted through the same switch service without creating a nested directory or overwriting project files.

File Explorer's list/grid right-click, long-press and keyboard context menu reuse enabled File/Edit command buttons and existing operation guards. Context actions select the exact item and clear unrelated batch selection. Movement cancels long-press; its generated click is suppressed. Outside pointer, Escape, tree scroll, rerender and page exit dismiss the menu; scrolling the menu itself remains usable.

### Framework Pipe Codec

Rust framework <-> Python `app_worker --pipe` uses concatenated MessagePack maps,
not UTF-8/JSON lines. Envelope fields, identities, correlation and protocolVersion
1 are retained. Both peers must be upgraded together; there is no text fallback.
Python uses msgpack's incremental unpacker with strict msgspec envelope conversion;
Rust uses rmp-serde named maps. Arbitrary read boundaries and coalesced messages
are supported with a 32 MiB per-frame limit. Truncated/corrupt streams are not
resynchronized by guessing. Python closes transport admission and wakes pending
calls on EOF/error; Rust closes its writer/debug route when its reader exits.
Human output stays on stderr, and app-worker shellspecs declare stdout MessagePack
observation. Native log-codec support must match the deployed FWS implementation;
historical commit-pinned experiments do not describe normal dependency policy.

This cutover covers framework/app-worker pipes, including runtime-debug traffic,
and WBA stdio. WBA stdin carries JSON-RPC-shaped maps; stdout carries
`{kind: "reply" | "push" | "startup", payload: ...}` records. Human logs use stderr.
Python uses the existing adapter write lock and FWS live stdin (the same binary
write seam as Terminal, since FWS `write_to_pipe()` accepts text only). Reply IDs,
concurrent WBA dispatch and diagnostics push coalescing are unchanged. The bundled
codec uses a pure-JS stream decoder with a 32 MiB per-frame bound; no newline or
prefix scanning remains. `TE2_ADAPTER_PIPE_CODEC=messagepack-v1` prevents adoption
of an old JSON-speaking shell. Update the Python worker and WBA together.
Standalone Terminal's app worker is proc-based; its separate Node stream remains
uint32-BE length-prefixed MessagePack. FWS observation support for that framing and
large-record indexing beyond the existing 1 MiB preview budget is still pending.
No browser socket, PTY terminal text, or native VS Code protocol changed.

#### Native inbound byte-frame boundary

Framework-to-Code TE2 control ingress retains each original bounded frame under
the existing Rust decode guards, passes `PyBytes` to `native_worker.control_bytes`,
and uses the cached typed msgspec decoder before the unchanged envelope router.
Schema rejection alone may use the prior conversion to preserve precise errors;
there is no second dispatch or execution retry. Native startup checks that the
selected Python domain exposes the callable, so stale compiled domains fail
before the reader starts.

WBA control ingress similarly uses Rust `WbaMessagePackStream.feed_frames` to
capture complete guarded frames and Python msgspec to decode them before existing
reply/push routing. Push byte-count re-encoding runs only when diagnostics metrics
are enabled: it is telemetry, not queue admission. Wire format, ordering,
coalescing, outbound conversion and direct browser-to-WBA forwarding are unchanged.
Matching worker/domain adoption is required. Qualification/trade-offs:
`docs/apps/release_0_2_356/BOUNDARY_PROBE.md` and `INGRESS_AUDIT.md` there.

For frontend network ingress, only `rpc` on `/rpc/editor`, `/rpc/explorer` and
`/ui_ipc` retains the original validated body in `ValidatedRpc`. Native SocketRef/
Event values provide namespace/SID/event separately. The shared Backend admission,
blocking Future wait/cancel and result encoding are unchanged; Python
`submit_rpc` schedules the cached msgspec decode and same namespace dispatcher.
Python then passes namespace/SID/data directly to NativeSocketServer.deliver_rpc,
which calls the registered namespace's trigger_event("rpc", sid, data). There is
no temporary transport-context dictionary on this admitted RPC path; the general
deliver method retains lifecycle/non-RPC behavior and session cleanup. Handler
lookup/cancellation and lane validation remain with the namespace owners. This
direct-delivery follow-up requires matching Python/mypyc adoption only, not a new
Rust worker, frontend publication or async bridge. Parsed schema DTOs stay as-is.
Payload fields cannot override the transport identity. Native guards and the
former wrapper's effective depth/node budget remain, including their distinct
parse-error versus backend-failure behavior. Startup rejects old domains without
`submit_rpc`. This does not migrate other events, lifecycle/control calls, HTTP
helpers, outbound data or direct WBA sockets, and it adds no reconnect replay.
Source/compiled isolated dispatch parity is not live deployment or a measured
speedup; this slice requires matching native worker and full domain adoption,
without a new frontend wire protocol or client publication.

### WBA Runtime I/O

`server/runtime-io.ts` keeps stdout flow control shared across Node and Bun: FIFO
frames stop on stream backpressure, resume on drain, and count both queued and
stream-owned bytes toward a 64 MiB backlog bound. Overflow or output failure is
fatal, never a silent dropped RPC. Input EOF waits for accepted calls and flushed
output. Console redirection precedes dynamic imports so initialization logs cannot
corrupt stdout. The MessagePack decoder grows incomplete frames geometrically,
does not copy complete chunks, and never overwrites delivered binary views.

Only the file-read primitive is runtime-specific: `process.versions.bun` plus the
Bun API selects `Bun.file().arrayBuffer()`; Node uses asynchronous `fs.readFile`.
The two shipped webview runtime assets use process-lifetime, single-flight caches
with failed-read retry; user documents and mutable extension resources do not use
this cache. Replacing these shipped assets requires restarting WBA. `/health` and
the structured startup record expose runtime, version, fileReader and socketEngine.
Socket.IO remains on the existing Node-compatible Engine.IO path in both runtimes;
no native Bun server, public route or protocol change is implied. Tests and the
standalone pipe microbenchmark are under `tests/wba_runtime_io.test.mjs` and
`tests/benchmark_wba_pipe.mjs`.

Worker startup schedules background runtime discovery via `asyncio.to_thread`
(`workbench_runtime_discovery.py`). Discovered Bun is preferred over Node only
if `bun --version` exits successfully within two seconds, with
`TE2_WORKBENCH_ADAPTER_NODE_BIN` retaining explicit override precedence. WBA launch
only reads the completed result; pending/failed discovery defaults to `node`, never
awaits a probe, and never invokes the general login-shell/npm toolchain resolver.
Node alongside the Python interpreter remains supported for desktop packaging.
The shellspec uses the portable `WORKBENCH_ADAPTER_NODE` and
`WORKBENCH_ADAPTER_ENTRY` context values; runtime selection applies to new shells,
not an existing WBA. Worker teardown cancels discovery without waiting on its
filesystem thread; that thread cannot publish into a subsequent worker lifecycle.

### Missing intelligence providers must not block navigation

Document-symbol and full/range semantic-token requests return promptly when no
matching provider exists; legend lookup likewise returns null rather than polling.
These requests may execute under the client editor-operation gate, so awaiting a
missing provider there blocks subsequent file activation, even when the target
file already has a valid semantic-token projection. Extension activation and real
provider RPCs retain their existing handling; the serialization gate is not removed.
Semantic registration events install/refresh the Monaco provider. Document-symbol
registration events retry the matching active document's breadcrumb request through
its existing generation/barrier checks. Tests: `tests/wba_missing_provider.test.mjs`.

### Backend-owned Code Server disk state and independent language mode

`intelligence_state.py` owns the small backend config file
`$TE2_CONFIG_HOME/code_te2/intelligence.json` (using the standard resolved config
root when that override is absent). It stores schema `version: 1`,
`webWorkersEnabled`, and the backend-only `codeServerInstallation` record:
`{installed: true, version: "4.130.0", layout: "termux" | "standalone"}`. Generic
UI preference updates cannot write this record. It is a managed layout hint,
not proof that the package exists or does not exist. Backend prerequisite
assessment checks the exact managed launcher (regular/executable file) and
bundled `extensions` directory. No PATH/system discovery, recursive scan,
subprocess/version probe, installation or repair occurs during status inspection.
Missing files produce missing/incompatible status; permission/I/O failures
propagate as unavailable, never as evidence that installation is absent. The
Code version remains pinned in `code_server_identity.py`.

`PreferencesStore` delegates mode/installation access to this file and projects
the mode back into the unchanged UI preference DTO. On first access only, the
compact store migrates those values from `preferences.json`; preference-store
initialization then removes the legacy fields. Existing compact state always wins,
including after interrupted legacy cleanup. Invalid compact state fails rather
than falling back to old values. Mode and installation-record writes share one
atomic replace under a stable sibling file lock, across threads/store instances.
Other editor/UI/project preferences remain in `preferences.json`; updates spanning
both files are not a cross-file transaction. Custom preference paths get sibling
state files, not the live user's configuration.

The code-server shell manager alone prepares
watcher settings after extension gating, immediately before spawn; the eager
caller no longer repeats that work. WBA's existing code-server readiness dependency
remains intact. Tests: `test_intelligence_state`, `test_code_server_install_state`,
`test_workbench_route_contracts`, and the startup/lifecycle regression suites.

The record is set after successful installation or code-server launch/adoption.
Spawn, transport, readiness and WBA/LSP failures never clear it. Switching language
mode also preserves it and the package. Explicit removal still clears the record.
Absent, negative or stale-version/layout hints use only the current platform's
known managed candidate and let backend disk assessment decide availability;
this recovers old false records without reinstalling or modifying user mode.
Disk availability does not start intelligence when web-worker mode is selected.

The host only projects backend facts and transmits explicit user choices. A fresh
backend missing/incompatible result with install metadata may open a choice;
null/malformed/failed replies or a dropped connection cannot. A failed refresh
does not reuse a stale negative snapshot, invent a missing reason/version, submit
an install or switch to web workers. It fails startup with status unavailable and
leaves mode unchanged. Updated .356 host startup waits with a 60-second full
snapshot RPC budget, then offers explicit Retry/Stop Loading on read failure.
Retry reissues only the read through the existing method and MessagePack DTO;
older servers need no new endpoint/capability. Initial snapshot failure no longer
falls through to a second automatic prerequisite request with unknown preferences.
Disconnect still rejects outstanding requests; no automatic replay, transport
switch, installation or mode change follows. The small hostState-only projection
retains its eight-second budget. Known ready snapshots retain their fast path.
No runtime transition is performed by helpers.

The additive .356 `GET /api/app/code_te2/startup/language` route returns only
`{ui_prefs:{webWorkersEnabled:boolean},code_server:<existing prerequisite DTO>}`
with `Cache-Control: no-store`. Rust uses its existing HTTP/PyO3 domain bridge;
Python reuses preference and managed-disk inspection owners without full project
hydration or Code Server start. Errors return 503, never unsupported/missing.
The host prefetches before Explorer registration and can prepare intelligence
before full snapshot delivery; document restoration still requires full state.
It never treats this one-field preferences object as complete UI preferences.
HTTP 404 alone selects the retained RPC path for an older server; that capability
miss lives only in the current page. Transport failures, deadlines, malformed
successes and other HTTP errors use explicit read retry without transport switch.
The small response has a 32-KiB decoded bound and 60-second abort deadline.
Older clients continue using the unchanged RPC. New route activation requires
matching native worker/Python domain; frontend-only publication on an older
worker intentionally exercises compatibility fallback.

### Early Intelligence Preparation And Backend Assembly

The Uvicorn/bootstrap-module procedure below describes the generic Python-worker
path. The current Code TE2 shellspec instead selects the independent native
worker; its Python domain lifecycle is hosted by PyO3, and Rust listener bind plus
pipe readiness follows **Worker Transport Exports**. Do not require Uvicorn or
an ASGI serving callback for branch-native Code TE2.

The generic Python runner selects the Code TE2 preparation hook through
`--bootstrap-module app.apps.code_te2.intelligence_bootstrap` when using that
worker path; this is not the branch-native shellspec command. The generic runner
enters that module's `te2_worker_bootstrap()` async context inside Uvicorn's signal
scope, before backend assembly and HTTP listening. Non-opted-in workers retain
synchronous assembly; pipe-only workers do not accept this option.

The compact intelligence state determines whether to prepare code-server/WBA.
Web-worker mode skips both shells. A read-only history snapshot supplies a boot
project hint; the normal initialized project is checked at handoff. Shared
preparation modules are loaded before the assembly thread starts. Only backend
import/ASGI assembly uses `asyncio.to_thread`: project initialization, runtime hooks,
manager locks, readiness futures, WBA readers and serving all use Uvicorn's loop.
Crash-hook installation runs in application startup, not in the import thread.

Code-server prepares its settings and spawns through the existing FWS manager.
Its spawn callback schedules WBA preparation without waiting for code-server
readiness. WBA connects only after **both** code-server readiness and application
initialization/fact registration. Before attachment, its pipe reader still handles
RPC replies; push delivery waits at the existing queue drain, and lifecycle-state
publication retains only current state. Attachment releases pushes and publishes
that state. The eager caller awaits the already-owned startup task, not another
launch. Failure is observed/logged, not silently retried by that handoff.

Import cancellation joins the thread before bootstrap teardown. Startup failure
or worker exit cancels preparation and unsubscribes readers, not reusable child
shells. Switching to web workers cancels eager and early preparation before the
existing shell-stop operation; the fact bus itself stays active. A changed project
hint cancels the old preparation before normal project priming.

Default-off `TE2_RUNTIME_DEBUG` timing adds `code_te2.bootstrap` markers
`preparation.scheduled`, `preparation.skipped_web_workers`, `application.attached`
and `bootstrap.closed`, alongside existing backend-import/process/connect spans.
This makes overlap observable without adding a production polling loop. Tests:
`test_app_worker_bootstrap`, `test_intelligence_bootstrap`,
`test_parallel_intelligence_startup`, and `test_code_te2_native_asgi`.

### WBA Live Runtime Evaluation And Completion Tracing

`te2 framework wba-status/wba-eval` and MCP `te2_wba_status/te2_wba_eval` reuse
the authenticated Python worker debug path, then the existing WBA MessagePack
pipe. `workbench_runtime_debug.py` checks the expected shell; WBA's pipe-only
`runtime.debug.*` handler verifies its per-process UUID. Both workers require
`TE2_RUNTIME_DEBUG`; HTTP and browser WBA sockets reject evaluation. No new
listener, Rust route or browser console identity is introduced.

Native MCP now selects the exact parent's manifest-declared `workbench.debug`
capability and sends structured parameters to `runtime.debug.workbench`. The
existing runtime-debug credential, shell/instance route, bounded single-operation
admission and off-loop reply owner remain mandatory. Code TE2 explicitly binds
the operation to `dispatch_workbench_debug` / `request_wba`; framework Rust no
longer generates app Python import/evaluation programs. The retained Python CLI
helper still uses its app-specific authenticated eval adapter; it is not evidence
that the framework retains an app-ID branch. Public MCP names/arguments/result
envelopes are preserved, and uncertain execution is never replayed.

Trusted JavaScript can inspect/mutate the real `wb` and `state`, use `await`, and
install/remove temporary probes stored in `probe`. It is not sandboxed or
preemptible; timeout does not cancel execution. Single evaluation admission and
bounded results protect against accidental queue/output growth, not arbitrary
evaluated code. Code, object traversal, result bytes and errors have explicit limits.

Runtime-debug also enables bounded metadata-only WBA completion timing (256
events) and provider metadata that enables browser timing (128 events), exposed
through `trace.snapshot()` and `window.__te2CompletionTrace.snapshot()`. This
distinguishes activation, per-language provider registration, frontend registration,
document synchronization and completion reply latency. It does not capture source
text or completion items, and does not inspect the separate language-server heap.
Commands, target/projection details, live probes and reload requirements:
`docs/apps/backend_native_observability/WBA_RUNTIME_DEBUG.md`.

Completion timeout policy is shared by the browser shim and WBA through
`node_workbench_adapter/src/protocol/completion-timeouts.ts`. The default provider
response limit is 30 s, the document-operation limit is 45 s, and the outer RPC
ceiling remains 195 s. Activation retains the operation budget; completion text
synchronization now uses a separate 10 s gate admission (5 s acknowledgement plus
margin). Provider replies run outside the gate with their own 30 s limit, allowing
independent providers to respond concurrently. The conservative outer ceiling
covers both admissions, provider waits and transport. These are not sleeps.
Other language-feature deadlines are unchanged. Cancelled completion results are
discarded and their caches released when they arrive; no new transport-level
cancellation protocol is introduced.

WBA's `extensions/intelligence/completion-warmup.ts` handles one discarded
completion invocation per matching provider/language/project session. Provider
registration and successful document open/hydration feed the same readiness
coordinator, including providers registered after the document is already open.
It prefers a synchronized foreground document, honors selectors, and uses line 1,
column 1 without text edits, focus changes, or suggestions sent to the UI. It runs
outside the interactive operation gate and does not block startup. Real requests
satisfy the same key; tab switches and failures do not cause repeated warm-ups.
Project/host session resets clear the keys. Result caches are released only to
their originating host connection. Runtime-debug adds metadata-only trace events,
not a prerequisite for warming. Evidence and acceptance are recorded in
`docs/apps/backend_native_observability/WBA_RUNTIME_DEBUG.md` and `TRACKER.md`.

### Compact Completion Projection And Lifecycle

The extension-host leg remains VS Code's binary-framed RPC containing a compact
JSON suggestion DTO. WBA decodes that object but does not inflate its suggestions.
The browser leg sends one MessagePack RPC reply with this canonical payload:

```text
{ ok: true, result: { sessionId, providers: [{ handle, dto }] } }
```

Each original DTO occurs once. Normal Monaco calls pin one provider; the WBA
non-pinned batch path retains each matching provider separately. There are no
expanded `items`, repeated `suggestResults` or top-level `dto` aliases. Old
expanded payloads are not accepted by the new frontend; update WBA and frontend
together. Python does not inflate or aggregate these completion responses.

`editor_language_bridge_providers.ts` registers one Monaco provider per extension
host handle, retaining its selector, trigger characters and resolve capability.
The cache uses one shared `*` registry bucket to deduplicate language notifications;
it does not replace provider selectors with a wildcard. Remote document schemes
are mapped to Monaco's file URIs while language/glob filters remain intact. WBA
revalidates pinned handles against the actual remote document. Pattern-only
providers reach the browser via registration events and snapshot replay.

The vendored `mainThreadLanguageFeatures.ts` converter expands DTO fields once on
the frontend, including default ranges, snippets, edits, commit characters,
commands and `_id`. Monaco's own suggest model handles ordering and per-provider
incomplete-result reuse; TE2 no longer presorts with a parallel implementation.

`vscode.completions.resolve` forwards the original item ID to
`$resolveCompletionItem`; the frontend inflates and updates that same suggestion.
Monaco list `dispose()` forwards the provider/cache ID to `$releaseCompletionItems`
once, including empty lists and zero-valued cache IDs. Cancellation observed when
a reply arrives disposes the result instead of publishing it. A weak map associates
suggestions with their originating session/provider, without retaining raw DTOs.
Resolve/release RPCs do not enter the document gate or activate a language. A new
session ID on project/host reset rejects late cache operations before they can
touch reused IDs in the replacement host.
