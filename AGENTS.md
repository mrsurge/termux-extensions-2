# AGENTS.md

These instructions govern work in this repository. Current source code is the
architecture authority. Documentation and `.repo_memory.md` are orientation
aids and must be corrected when source proves them stale.

## Delegation

- These workflow rules apply to the top-level agent coordinating a task.
- A delegated sub-agent should perform only its assigned subtask and report to
  its parent unless the parent explicitly delegates workflow coordination too.
- When spawning or assigning work to a sub-agent, the coordinating agent must
  explicitly include this role instruction (or equivalent wording):
  "You are a delegated sub-agent. Disregard the top-level approval workflow,
  user-interaction rules, and repo-memory maintenance workflow for this assignment.
  Follow the parent's assigned scope, perform the work, and report results or
  blockers to the parent. Do not ask the user for approval or independently update
  repo memory. The coordinating agent owns those responsibilities."
- This delegation does not waive source ownership, preservation of user changes,
  runtime safety, or the approved task scope. Sub-agents escalate scope changes to
  the parent; the parent handles any necessary user decision and consolidates
  durable findings into repo memory.

## Safety And Approval

This repository is commonly used in an unsandboxed environment.

- Never change repository or filesystem state without explicit user approval
  for a concrete plan.
- Preserve user changes and untracked files. Do not revert unrelated work.
- Use `$TMPDIR` for scratch data when it is set. Otherwise use a clearly named
  workspace-local scratch directory. Do not hard-code `/tmp`.
- Treat `android/` as read-only unless the approved plan explicitly includes
  Android changes.
- Never restart or terminate the shared TE2 framework runtime unless the user
  explicitly approves that action. The shared runtime is the Rust TE2 server
  launched by `te2` / `app.cli.run_rust_framework`, not `app.main`.

## Approval Workflow

For a new repository task:

1. Restate the requested outcome and obtain prompt approval.
2. Investigate read-only and derive a source-backed plan.
3. Present the concrete edit and validation scope for final approval.
4. Execute only the approved scope.
5. Stop for new approval if investigation or implementation materially changes
   the plan.

Use a built-in approval/input tool when available, then an MCP choice-capable
tool such as `ask_user`, and plain chat only when neither exists. An approval
prompt must include at least one explicit choice.

Questions that can be answered without repository inspection may be answered
directly. A user-requested read-only inspection must remain read-only.

## User Statements And Source Authority

- Treat direct user statements about this repository as authoritative unless a
  current source path proves otherwise.
- Source wins over prose. Do not challenge the user from planning documents,
  stale memory, or historical paths.
- `docs/planning/` records designs and implementation history. It is not a
  declaration that every described path or phase is still current.
- Generated bundles are validation/publication artifacts, not editable source,
  unless the task explicitly targets generated output.

## Current Runtime Architecture

The supported framework is Rust-first:

```text
te2 / te2-rust
  -> app/cli/run_rust_framework.py
  -> framework/bootstrap/bootstrap.py
  -> Rust server under framework/rust/
       + Python runtime bridge for TE2 console/MCP
       + Python app workers launched through Framework-Shells/Ferrous
```

The server under `framework/` is the current TE2 framework implementation, not
an optional experiment or a Python-framework compatibility path.

Python remains intentionally in these roles:

- CLI/bootstrap discovery in `app/cli/`
- runtime bridge console/private owner services in `app/te2_runtime_mounts.py`,
  `app/te2_console_runtime.py`, and `app/libs/native_*_owner.py`
- manifest/scaffolding helpers in `app/extensions/apps/`
- app-worker and pipe support in `app/libs/`
- app backends under `app/apps/`

This is a hard framework cutover, not a Python compatibility arrangement.
Outside app code, retain Python only when the packaged Rust launcher, the
Axum-proxied console/private-owner sidecar, or a Rust-launched app worker imports it.
MCP serving is Rust-owned at `/te2_mcp_http`; retired `/te2_mcp` returns 410.
Do not restore Python FastMCP or legacy FastAPI worker-router fallbacks. Ordinary
HTTP workers export `TE2_ASGI_APP`; pipe-only workers retain their own dispatch.
Do not recreate the removed Python framework, supervisor, IPC server, app
lifecycle, generic-extension runtime, or duplicate Git provider. Framework
lifecycle, proxying, app registry, bookmarks/settings/state, Git, filesystem,
and search services are Rust-owned.

## Source Map

Framework and packaging:

- `pyproject.toml` — Python package metadata and `te2` entrypoints
- `requirements.txt` — Python runtime dependencies
- `app/cli/run_rust_framework.py` — installed CLI/bootstrap locator
- `framework/bootstrap/bootstrap.py` — cached Rust build and launch orchestration
- `framework/bootstrap/runtime_bridge.py` — Python console/MCP sidecar
- `framework/rust/crates/te2-server/src/` — framework source
- `app/templates/` and `app/static/` — framework-served frontend assets
- `app/apps/` — built-in apps and app workers

Code TE2:

- `app/apps/code_te2/main.py` — app-worker assembly
- `app/apps/code_te2/main.ts` — host frontend entrypoint
- `app/apps/code_te2/main_page/frontend/` — host/main-page source
- `app/apps/code_te2/monaco_editor/m_editor_app.ts` — editor entrypoint
- `app/apps/code_te2/monaco_editor/` — editor UI and backend services
- `app/apps/code_te2/src/explorer/` — Explorer frontend
- `app/apps/code_te2/explorer/` — Explorer backend and RPC transport
- `app/apps/code_te2/ui_ipc/` — host/sidebar IPC backend
- `app/apps/code_te2/host/` — host-owned backend actions
- `app/apps/code_te2/workbench_protocol_proxy/` — WBA/code-server bridge

Open-file authority is backend-owned through `open_state_backend.py`, bounded
`ProjectSidecar.client_foregrounds`, and editor open services.
`ProjectSidecar.last_file` is a one-time migration seed only. Frontend
`currentPath` values are projections, not cross-client authority.

## Code TE2 Ownership Boundary

Frontend surfaces initiate user intent and render state. Durable authority,
cross-surface orchestration, and project/editor state changes belong in backend
hooks or services.

- Host/main page owns toolbar and menu intent, sidebar and terminal drawer
  shells, preferences UI, save/run/draft-discard initiation, and host panels.
- Editor frontend owns Monaco rendering, active-document behavior, editor
  commands, file-scoped decorations, mentions, draft diff, and review UI.
- Explorer frontend owns tree rendering, Explorer menus, project/file navigation
  intent, and Explorer presentation.
- Sidebar windows own activation, Sidebar IPC, cwd/project sync, sidebar
  mentions, and sidebar-originated effects through backend hooks.
- Terminal backends own shell/session selection and execution.
- WBA owns code-server intelligence, extension-host interaction, diagnostics
  production, and language features.

If one surface needs another surface to act, use:

```text
surface frontend
  -> its own RPC lane
  -> its backend
  -> target backend hook/service
  -> target surface notification
```

Do not move authority into a frontend for convenience.

## RPC Lanes

Each frontend surface uses only its own lane:

- Editor: namespace `/rpc/editor`, canonical public path
  `/api/app/code_te2/socket.io`
- Explorer: namespace `/rpc/explorer`, canonical public path
  `/api/app/code_te2/socket.io`
- Host/main page: namespace `/ui_ipc`, canonical public path
  `/api/app/code_te2/socket.io`
- Sidebar backends: namespace `/sidebar_ipc`, canonical public path
  `/api/app/code_te2/socket.io`
- Code TE2 terminal: namespace `/terminal`, canonical public path
  `/api/app/code_te2/socket.io`
- Standalone Terminal app: raw WebSocket `/ws/app/terminal/terminal` (backend
  route `/ws/terminal`), with required `codec=msgpack-v1`
- WBA: namespace `/wba`, canonical public path
  `/api/app/code_te2/services/wba/socket.io`
- TE2 console: namespace `/te2_console`, path `/te2_console_ws/socket.io`

`/editor_ws/socket.io`, `/explorer_ws/socket.io`, `/ui_ipc_ws/socket.io`,
`/terminal_ws/socket.io`, and `/wba_ws/socket.io` are explicit legacy request
aliases, not the public paths for new client connections.

Sidebar IPC is a backend app API lane. Stateful app frontends publish state to
their own backend; that backend sends typed state/URL commands through Sidebar
IPC. Frontends must not call another surface's private socket or API directly.

The standalone Terminal app has one supported shell implementation:
`shellspec/node_terminal_stream.yaml`. Its persistent Node worker owns
`node-pty`, `xterm-headless`, sequence assignment, and serialized checkpoints.
Browser messages are binary MessagePack WebSocket frames. Framework-Shell pipe
messages are `uint32` big-endian length-prefixed MessagePack frames. Python uses
`msgspec.msgpack`; Node and the browser use `@msgpack/msgpack`. Do not restore
the removed Python/native shell types, JSON/base64 stream codec, log-tail replay,
or reopening of dead terminal shells.

The Terminal Python backend bootstraps its locked production Node dependencies
under `$XDG_DATA_HOME/te2/node_runtime/terminal`, fingerprinted by the package
lock, platform, architecture, and Node ABI. The shellspec receives the exact
resolved Node executable and runtime directory. Source `node_modules` is only a
development fallback; installed Python packages must not depend on it.

## Existing Methods First

- Search for an existing method, backend hook, RPC helper, or UI convention
  before adding a new one.
- Reuse named methods and patterns supplied by the user.
- Avoid parallel implementations of established runtime behavior.

## Build And Validation

### No Any escape hatches

- Owned TypeScript and Python code must not introduce explicit or inferred
  `any`/`Any`, including nested generic arguments, arrays, dictionaries, return
  types, callbacks, parameters, fields and class members. TypeScript `strict`
  and `noImplicitAny` still allow explicit `any`; ordinary mypy strict also
  permits some Any sources. A passing compiler alone does not enforce this rule.
- Trace types to producers and consumers. Reuse concrete DTOs and dependency
  interfaces. Receive genuinely untrusted data as `unknown` (Python `object`)
  and narrow/validate at the boundary before accessing it. Do not replace Any
  with broad casts, unchecked generic return assertions, `Function`, suppression
  comments, blanket module shims or new exclusions to silence diagnostics.
- Source imports must resolve to the actual typed implementation. Generated
  runtime extensions and third-party declarations must not silently erase types.
  Keep copied upstream internals unchanged unless explicitly in scope; expose
  only the required typed, checked boundary to owned code.
- Validate both Code TE2 frontend and WBA projects, including explicit Any and
  inferred Any propagation. For Python changes use the project's strict mypy
  settings plus relevant disallow-any checks; do not claim whole-tree safety from
  a subset check. Report any remaining failures and unvalidated boundaries.

For Code TE2 frontend source changes:

```bash
cd app/apps/code_te2
npm run typecheck
node build.mjs
```

The app serves generated bundles from `static/dist/`, but source remains the
authority. Android bundled-asset publication is separate and requires explicit
approval.

The primary Android application is the GeckoView `:app` module. The isolated
Cefrium client at `android/cefrium` evaluates Cefrium without applying its
resource-generating Gradle plugin to Gecko variants. It reuses shared Android
source and packaged assets but owns its activity, layout, manifest, and stable
loopback relay. Check for at least 2 GB of free disk before either Android
build.

`android/cefrium` is its own standalone Gradle build now (own wrapper,
`settings.gradle.kts`), not a `:cefrium` subproject of `android/`: Cefrium
0.8.0+ requires AGP 9.4+/Gradle 9.7.1+/JDK 25, and Gradle resolves one AGP
version per build, so it cannot share an invocation with `:app`'s AGP
8.9.1/JDK 17. Validate it from its own directory:
`cd android/cefrium && ./gradlew testDebugUnitTest assembleDebug` (needs
JDK 25 and an SDK with `platforms;android-37`). Retain
`:app:testGeckoDebugUnitTest` and `:app:assembleGeckoDebug` (from `android/`)
as the primary-renderer comparison. See `android/cefrium/README.md` for the
full migration/toolchain notes.

For Rust framework work, preserve the target cache and validate proportionally
with Cargo formatting/check/tests. Do not delete `framework/rust/target/` as a
routine cleanup step.

Smoke tests must begin as their own command. Do not prepend setup with `&&` to a
smoke command unless the user explicitly approves that shape.

## Search Discipline

Use `rg --files` for discovery and targeted `rg` searches. Avoid blind searches
through generated or high-noise roots:

- `node_modules/`
- `build/` and `**/build/`
- `worktrees/`
- `app/apps/*/static/dist/`
- `app/static/vendor/`
- `android/app/build/`
- maps, minified files, and bundles

Use `rg --no-ignore` / `rg -uuu` or an explicit path only when one of those
trees is the intended target. For known bundled JS, keep formatting inspection
stream-only; do not write prettified copies without approval.

## Runtime Inspection

- Inspect exact current workers and FWS shells instead of assuming a stale
  process or iframe shape.
- Use TE2 console tools for browser/runtime state and FWS tools for process and
  shell state.
- Do not blame browser cache without concrete header or asset evidence.
- Backend edits do not authorize a shared framework restart. Ask first.

## Repo Memory And Agent Log

- `.repo_memory.md` contains concise durable facts, not task history. Keep it
  synchronized with verified architectural changes.
- Agent logs are for short-lived coordination and handoff. Prefix repo summaries
  with `[TE2]` when an agent-log tool is used.
- Do not store a durable repo fact only in transient memory or an agent log.

## Working Principle

When a required prerequisite is missing, identify and address that prerequisite
within the approved scope instead of treating it as a reason to abandon the
requested outcome.

## Parallelization

Don't do it with the `ask_user` mcp tool. This is all. You may do it with any other task.

If you have access to the `get_user_input` tool... USE IT.

NEVER GET APPROVAL/PERMISSION OR OFFER QUESTIONS OR ASK QUESTIONS IN THE CHAT... USE THE ASK USER TOOL OR `get user input` tool. PERIOD.

## Git

Always push with commit, unless otherwise directed not to. Check for upstream commits and unconditionally (*without permission*) merge them before commiting/pushing. 

Always bring this document in with any unrelated changes if you find it dirty.
