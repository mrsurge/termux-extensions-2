# 0.2.357 tracker

## Release triage — 2026-12-14

User accepted all outstanding live gates for implemented features, including
terminal task reuse and reconnect, Copilot suggestions and managed installation,
second-root installation and the editable mypyc workflow. Earlier dated notes
describe the state at the time. Acceptance does not certify individual test
matrices, experimental builds, release wheels or APKs.

- [x] User live-accepted the sidebar extension Hide fix and selected-host
  installer and launcher controls (2026-12-15). CLI installation was checked
  against a simulated framework. Third reported bug awaits details.

## Git push upstream projection refresh — 2026-11-05

- [x] Replace frontend-triggered post-push refresh with a worker-lifetime pipe
  completion bridge and existing backend GitSnapshotChanged publication. Success
  invalidates the original repository cache; active matching generations refresh
  even without Explorer clients. Stale results cannot retarget a new project.
  Pull/clone behavior and dirty-submodule decorations remain unchanged.
- [x] 13 Python tests (real pipe ingress, no Explorer connection, project/generation
  fencing, nested workspace routing, shutdown and fresh dirty-submodule snapshot
  publication), 7 focused frontend tests, strict Python extra/no-Any checks,
  frontend/WBA no-Any gates and frontend build pass.
- [x] Live upstream-projection acceptance after Python worker and frontend refresh.
  The changed runtime/listener modules are lazy interpreted imports, absent from
  the inspected active compiled inventory; no new mypyc build or Rust rebuild is
  required. User confirms the push succeeds after correcting ALS origin to HTTPS;
  automatic upstream/decorations refresh is not separately confirmed. External
  shell pushes remain watcher/manual-refresh territory, not these notifications.

## First priority: second editor area — 2026-11-02

This takes precedence over the older intake below. Concrete design, source
findings and validation scope: PLAN.md, "First priority: second editor area".

- [x] Initial investigation/planning recorded. User's 2026-11-04 clarification
  supersedes shared cross-client primary/secondary tab groups: one backend shared
  opened-document set, per-client area placement/order/foreground, unknown
  placement defaulting to primary. No duplicate tab within either area.
- [x] Confirm desktop mismatch: secondary host/vertical handle span terminal
  row; terminal/horizontal handle span only primary column. Electron overlay
  consumes measured host bounds with zoom.
- [x] Confirm one shared document membership today, with separate client
  foregrounds; secondary historical descriptor is not a persisted tab set.
  Reuse document authority and client presentation state, not cloned
  document/draft/WBA state machines.
- [x] Confirm ordinary desktop browser exclusion is an explicit mobile/layout
  gate. Monaco already mounts inline; outer page isolation cannot be removed
  safely without addressing non-disposable working-editor providers.
- [x] Identify extension panel/view distinction and surface/presentation identity
  as rehosting boundaries. Keep native Electron overlays and webview isolation.
- [x] S1 approved and implemented (2026-11-03): secondary host and vertical
  divider stop at grid line 4; terminal and horizontal handle span columns 2/3.
  Keep desktop horizontal hitbox inside terminal row so the native secondary
  WebContentsView cannot cover it. Mobile geometry and side rails unchanged.
  Existing host ResizeObserver/native placement path follows the new rectangle;
  no JS/backend/state changes or native rebuild. Regression demonstrated failing
  old spans before the fix. Fourteen focused layout/terminal/lifecycle tests pass;
  frontend and WBA strict no-Any typechecks report zero findings/diagnostics;
  node build.mjs and git diff --check pass. Existing Node module-type warning
  remains visible; no source suppression. Generated tracked bundles unchanged.
- [x] User live acceptance: "Its fixed" (2026-11-03). Desktop layout accepted;
  no separate exhaustive mode/zoom matrix is claimed by this confirmation.
- [x] Record close contract: remove one of two local presentations locally;
  closing the last local presentation requests global document closure across
  all clients, regardless of other-client placement/counts. Disconnect never
  closes documents. Derive 0/1/2 from explicit placement flags, not client totals.
- [x] Record unified desktop/mobile behavior: shared File menu targets the
  last-focused editor area; no redundant secondary hamburger. Extension panels
  need no editor File menu; disable inapplicable editor actions for panel tabs.
- [x] Record terminal-drawer focus/extra-key pattern reuse and mobile regression:
  extra-key ownership sticks to secondary after focus returns to primary.
  Outer working-editor iframe removal is an explicit lifecycle prerequisite
  for unified same-DOM menu/focus integration, not an assumed tab-bar side effect.
- [x] S2 approve typed shared-document/per-client-placement contract, migration
  and validated backend close semantics; implement through existing state owners.
- [x] S2a foundation approved/implemented (2026-11-04), **not live cut over**:
  editor_open_state.py supplies immutable typed shared document membership and
  per-logical-client ordered primary/secondary placements, revision-fenced close
  transitions and validated JSON persistence. Duplicate tabs within an area are
  idempotent; direct secondary admission defaults other clients to primary;
  reconnect retains known placement. One-of-two close is local; last-local close
  removes all clients' presentations even when another client has two. Disconnect
  is not a mutation. Capacity rejects new clients without evicting existing ones.
- [x] ProjectSidecar read/set helpers add a dormant editor_open_state field.
  Lazy migration derives current legacy MRU membership/revision without disk
  mutation; persisted S2 membership is independent of the 12-entry MRU. Store
  checks revision/canonical project paths; existing lock/reload/save owns the
  transaction. No live legacy reader/writer/RPC/WBA behavior switched yet.
- [x] 37 targeted state/persistence/legacy-open/secondary-content tests pass;
  strict mypy plus extra/disallow-Any checks pass on editor_open_state.py,
  project_sidecar.py and test_editor_open_state.py. This is a scoped typing gate,
  not a whole-tree claim. New module mypyc C generation passes (two extension
  targets); no native compilation/activation, frontend/OTA build or restart.
- [x] S2b approved/implemented: explicit immutable renderer-to-logical-client
  association, atomic open/close/bootstrap/restore membership and targeted area
  projections. Close checks project generation and membership revision. Local
  closes retain the shared document; last-local closes publish DocumentClosed
  globally. Draft content survives tab closure. Reopened documents reject delayed
  close publication. Gecko secondary identity queries target their parent even
  when requesting its primary ID. Electron supplies the parent ID explicitly.
- [x] S2b live acceptance: refresh Python worker (interpreted or new activated
  mypyc build), frontend and Electron client. No shared framework restart or
  Android/OTA publication performed. Secondary tabs/container/focus remain below.
- [x] S2b resolved regression (reported 2026-11-04): opening
  pyproject.toml only in a client's second editor correctly opens it in other
  clients' primary editors, but closing that second-editor presentation leaves
  the initiating client with zero open files while the other clients retain
  pyproject.toml. The last-local close must close every presentation in every
  client. Reload also fails to project a backend-open file into primary when
  that client has no corresponding presentation. Trace both paths before
  claiming the shared-membership/placement cutover correct; the automated tests
  did not cover this failing live sequence. User requested recording only in
  this pass, not an editor-behavior fix. Iframe removal and extra-key focus
  routing are still unimplemented.
- [x] Follow-up semantic repair implemented (2026-11-04), pending live test:
  the actual secondary close RPC now closes all secondary-area working-file
  presentations atomically, retaining local primary copies and globally closing
  last-local files. Revision/project fences reject stale closes. Both mobile
  and Electron header closes commit backend membership before hiding; detached
  Electron window X asks its renderer to run the same transaction rather than
  silently disposing it. In-flight close notifications cannot dispose that
  renderer before its RPC acknowledgement. Restore repairs an existing empty
  primary foreground when its placement has a valid backend-open file. Persisted
  draft contents and disk contents survive document closure.
- [x] Semantic-repair automated gate: 59 backend tests, strict extra/no-Any
  checks on the three touched Python modules/tests, 30 focused frontend tests,
  frontend/WBA no-Any checks and build, Electron typecheck/127 tests/compile pass.
- [x] First live gate: refresh worker/frontend/Electron; repeat secondary-only
  open -> secondary close -> all clients empty -> reload; repeat primary+secondary
  local ownership -> secondary close retains primary; repeat remote open into
  an already-empty client's primary and reload. Existing stale placement from
  the failed old close must also be checked, not assumed repaired by new close
  routing. No new mypyc activation, shared runtime restart or OTA publication.
- [x] Orphaned-secondary restore repair implemented after live Pixel inspection:
  README.md was globally open but assigned only to that client's secondary,
  with both working foregrounds empty and a hidden frame displaying No file open.
  On the bound secondary's boot-snapshot request, backend reconciliation now
  rehomes those orphaned assignments to primary and seeds its empty foreground.
  Global membership, other clients' placements, existing primary foregrounds and
  document lifetime are unchanged. Valid secondary foregrounds and active/pending
  historical content block recovery. Content guard and sidecar mutation have no
  intervening await; revision/generation fencing and targeted foreground
  publication preserve restore/open races and an already-booted primary.
- [x] Recovery gate: 64 backend tests pass, including the actual boot-snapshot
  route, exact orphaned state, idempotence, valid working view, pending/active
  history and stale project generation. Strict extra/no-Any checks pass on six
  changed modules/tests. This follow-up is Python-only: requires matching mypyc
  build/activation and worker refresh, not another frontend/OTA publication.
- [x] Live orphaned-state acceptance complete. No saved client/project
  state was cleared and no live runtime was restarted during investigation/fix.
- [x] 2026-11-05 live close receipt: user updated runtime/assets, opened a
  document only in mobile secondary with no other files open, then closed it.
  Read-only inspection confirmed backend revision 4259 has zero global documents,
  empty primary/secondary placements for all three stored logical clients and
  cleared foregrounds for those clients. The sole console-connected main page
  had no tabs or secondary frame. Other clients were disconnected: their stored
  state was verified, not their rendered UI. This accepts that global-close
  scenario, not the still-pending iframe/focus work or every restore scenario.
- [x] Combined foundation approved: after semantic gate, replace one-shot
  m_editor_app.ts/global boot state and fixed DOM-ID ownership with explicit
  instance-scoped working-editor lifecycle and safe shared model/provider
  ownership; remove the mobile/browser secondary working iframe. Historical and
  extension isolation and Electron native detach/overlay remain. Unify active-area
  focus/extra-key ownership before secondary tab UI. Current source still uses
  the working iframe; these lifecycle/focus changes are not yet implemented.
- [x] 2026-11-06 first lifecycle prerequisite: replace import-time editor boot
  and window snapshot/mention/readiness mailboxes with an explicit typed boot
  function and retained mount promise. Repeated mount is idempotent; a second
  same-realm mount fails before DOM mutation while provider/model ownership is
  still page-scoped. Failed partial boot is not silently retried. Host-action,
  keyboard and UI-layout owners now expose idempotent teardown, reject rebinding,
  and fence late callbacks; pagehide uses those disposers. This is not complete
  editor disposal or shared provider/model ownership. Existing iframe isolation,
  Electron overlays, shared document authority and WBA protocol are unchanged.
- [x] Explorer card menu, file-tab menu and File-menu wording now consistently
  read "Open in Second Window" (remove "a").
- [x] First prerequisite automated gate: 68 focused boot/keyboard/mobile-key/tab/
  theme/history tests pass; frontend and WBA checks report zero Any findings and
  compiler diagnostics; frontend build passes. Three unrelated terminal-menu
  tests still expect frontend destination selection and fail against the unchanged
  backend-owned terminal route; the full menu suite is not claimed green.
- [x] Live prerequisite accepted 2026-11-06: user reports everything seems to be
  working after this change. No exhaustive additional mode matrix is claimed.
  No Python/mypyc/Rust rebuild or shared runtime restart needed; Android
  bundled-asset publication not performed. Continue with shared
  provider/model and DOM ownership before iframe removal, focus fix and tabs.
- [x] Next lifecycle prerequisite (2026-11-06): WBA language bridge now owns
  teardown of all 13 registration families, including formerly dropped hover,
  symbol/folding and navigation handles. Disposal is idempotent; catalog/legend
  continuations cannot re-register after teardown. Semantic listener/invalidation
  state is released. Late completion/inlay/inline DTOs reach existing release
  RPCs rather than leaking extension-host caches or publishing stale results.
  Pagehide invokes this teardown. This is not yet shared provider dispatch,
  shared model ownership, complete runtime disposal or iframe removal.
- [x] Provider prerequisite gate: 83 combined focused tests pass, including all
  registration families, queued invalidations, late catalogs/legends and retained
  result cleanup; frontend/WBA typing reports zero Any/compiler findings. Build
  passes with the existing module-type warning. Generated host.js retains the
  same 14 upstream/template trailing-whitespace lines as HEAD; source diff-check
  is clean. No copied vendor code or protocol/backend changes.
- [x] Live provider prerequisite accepted 2026-11-06: user confirms everything
  works after the requested hover/completion/navigation and secondary-startup
  check. No mypyc/Rust build or framework restart; no Android publication. Current
  mobile/browser working iframe and active-area input/menu behavior are unchanged.
- [x] Shared document-resource/mirror slice approved and implemented 2026-11-06:
  canonical URI leases reuse models within each Monaco namespace and retain them
  until the last presentation release; repeated same-owner acquisition is
  idempotent. Creation errors no longer silently create anonymous duplicates.
  Working replacement/clear/teardown use release hooks, not direct model disposal;
  failed replacement attachment releases its unused lease. Backend membership,
  durable drafts, baseline/history ownership and wire protocols are unchanged.
- [x] Mirroring now binds one physical content listener and pending timer per
  model, not per editor. Connected current participants elect one publisher;
  surviving views can take over. Remote application suppresses echoes/cancels
  obsolete work; final detach cancels timer/listener. Flush before file switching
  or plain/diff replacement preserves pending edits. Path checks prevent stale
  work from publishing old-model text against a new path. Remove the now-unused
  per-editor mirror publisher instead of maintaining two implementations.
- [x] Resource/mirror automated gate: 102 focused lifecycle/input/provider/theme/
  cursor/projection tests pass plus 7 targeted transport/open/replay tests.
  Frontend/WBA typing reports zero Any/compiler findings; frontend build passes.
  Tests use two leases/views sharing one model, single publication, remote
  suppression, handoff, disconnected ownership, flush/cancel, final disposal,
  path-switch fencing and failed canonical creation. Existing TextMate transport
  fixtures remain outside this green scoped gate; no whole-suite claim.
  The full transport file currently reports 40 pass / 4 existing TextMate fixture
  failures (missing location/retired grammar setup); the updated release-hook
  fixture and visible-open completion test pass.
- [x] Live resource/mirror accepted 2026-11-07: user reports everything seems
  fine and approves a local checkpoint. No exhaustive additional scenario matrix
  is claimed. No binary rebuild or framework restart; Android publication not
  performed. Shared provider dispatch and fixed
  DOM identity remain unresolved, so the same-realm boot guard and working iframe
  remain in place. Mobile focus/menu fixes and secondary tabs are not yet enabled.
- [x] Inner DOM ownership slice approved/implemented 2026-11-08: explicit typed
  root/editor/breadcrumb/optional-debug references are resolved per marked host
  and passed into working boot. Layout, breadcrumb rendering/intents and debug
  helpers no longer use document-wide ID lookups. Inner editor/breadcrumb IDs
  become classes/data parts; corresponding layout/breadcrumb styles follow the
  host marker. Nested host parts cannot satisfy missing parent parts. No backend,
  shared provider dispatch, outer/window identity or same-realm boot admission
  changes; current iframe/native overlay isolation remains intact.
- [x] Inner DOM automated gate: 120 focused resource/provider/boot/input/theme/
  autosave/mention/projection tests pass; frontend and WBA typing have zero Any
  findings/compiler diagnostics; frontend asset build and source diff-check pass.
  Two-mount regressions verify exact layout targets, isolated debug/breadcrumb
  updates, originating breadcrumb intents and missing/nested part rejection.
  Existing unrelated TextMate/terminal-menu fixture failures are not addressed;
  no whole-suite claim. Local AOT shellspec override remains untouched.
- [x] Live inner DOM accepted 2026-11-08: user reports everything seems to be
  working after the requested layout/breadcrumb/editing/touch/diff check. No
  exhaustive additional scenario matrix is claimed. No Python/mypyc/Rust rebuild
  or framework restart; Android asset publication not performed. Continue with shared provider
  dispatch and window/active-area ownership before removing the working iframe.
- [x] Seven model-addressed provider routing families approved/implemented
  2026-11-08: hover, symbols, folding, highlights, definitions, references and
  implementations share one SDK registration per exact selector/Monaco namespace.
  Typed producer contracts are reused; callbacks preserve arguments/tokens and
  choose a matching live URI/version context, preferring its focused working/
  modified editor. Reference-counted disposal leaves surviving owners registered.
  Async replies stay producer-bound across focus changes and are fenced by lease,
  context/path/language/version and model lifetime. Current errors propagate;
  obsolete request errors do not leak into the new presentation.
- [x] Router automated gate: 133 focused resource/provider/boot/input/theme/
  autosave/mention/projection tests pass, including all seven adapters, selector/
  namespace isolation, two actual WBA bridge owners, focus changes, disposal and
  pending reply fencing. Frontend/WBA typing reports zero Any/compiler findings;
  asset build passes. Existing unrelated fixture failures are not addressed;
  whole-suite success is not claimed.
- [x] Live router regression accepted 2026-11-08: user reports everything
  appears to work after the requested hover/symbol/folding/navigation/startup check.
  Current views still use separate realms; live two-runtime shared routing is
  not claimed until same-realm mounting is enabled. No backend/mypyc/Rust change,
  framework restart or Android publication. Completion/hint/color/semantic
  retained-result ownership, hover command gateway identity and window-level
  focus/menu routing remain next. Keep the working iframe/same-realm guard.
- [x] Completion/hover ownership slice: shared completion registration uses explicit
  producer signatures (not selector-only deduplication); resolve/release preserves
  producer affinity across focus changes. Obsolete pending lists release retained
  resources. Hover command gateways are runtime-unique and disposal is idempotent.
  Focused lifecycle tests and frontend/WBA checks cover the source changes.
- [x] Live completion/hover/inlay/inline regression accepted 2026-11-08: user
  reports everything live tested and working. No mypyc/Rust rebuild required;
  matching frontend assets only. Other retained providers and window/focus ownership
  remain prerequisites; iframe removal is not enabled.
- [x] Inlay/inline ownership slice: explicit provider signatures share registrations;
  hint resolve and inline show/free stay with the original producer across focus
  changes. List cleanup is idempotent and stale pending replies release resources.
  Metadata and original WBA release callbacks are preserved. Two real bridge-owner
  tests and focused synthetic lifecycle tests cover producer/disposal/version edges.
  All 158 selected editor/provider/lifecycle regression tests pass; frontend/WBA
  strict no-Any typechecks and asset build pass. User live acceptance recorded above;
  no runtime restart, native rebuild or Android publication performed by the agent.
  Checkpointed locally as a4eb1a69; no push requested.
- [x] Color/semantic ownership slice: color callbacks route by live model context;
  full/range semantic registrations share identical immutable legends, multiplex
  change events and detach owner subscriptions. Changed legends replace the SDK
  registration. Full-token result aliases preserve producer/URI cache affinity,
  restart full requests on producer changes and release obsolete results exactly
  once. Existing WBA release semantics are unchanged. All 182 selected regression
  tests pass; frontend/WBA no-Any checks/typechecks and asset build pass.
- [x] Live color/semantic regression: color decorators/presentations, semantic
  highlighting, file switches and reconnect. This slice is frontend-only: no
  mypyc/Rust/WBA binary rebuild required. User restored interpreted shellspec;
  preserve it and its binary backup. No agent restart or Android publication.
- [x] Next ownership prerequisite: editor/window lifecycle and active-area
  focus/menu routing, before working iframe removal and secondary tabs.
- [x] Input-ownership sub-slice: mount-scoped per-window ownership gates shared
  keyboard/palette/focus actions; toolbar focus retains the last editor. Nested,
  hidden/disconnected and disposed mounts cannot steal ownership. Diff mode uses
  the modified editor. Monaco keyboard action handles and DOM listeners are
  owner-disposed. Two-mount/toolbar/hidden/teardown, nested/separate-window and
  editor-replacement tests pass. All 185 selected regressions pass;
  frontend/WBA no-Any checks/typechecks and asset build pass.
- [x] This earlier single-editor ownership checkpoint is superseded by the
  subsequent accepted direct-mount/File-menu cutover and live focus fixes below;
  it is not another pending iframe-removal implementation task.
- [x] Mobile input-ownership sub-slice: working boot/host actions pass explicit
  role and mount; sticky modifier state is editor-owned. A shared-page secondary
  does not republish projected Ctrl state into the primary helper. Primary panel
  ownership, current-role dispatch, terminal routing and existing iframe paths
  remain intact. Cleanup is idempotent; secondary disposal preserves primary
  Ctrl lock and restores its ownership. Shared-document and existing mobile
  tests cover routing/modifiers/teardown and wrong/duplicate binding rejection.
  All 187 selected regressions pass; frontend/WBA no-Any checks/typechecks and
  asset build pass. No WBA server source change, native rebuild or restart.
- [x] This iframe-era mobile-input checkpoint is superseded by the accepted
  direct-mount and one-tap extra-key handoff below. Preserve the recorded tests
  and acceptance limits rather than scheduling the old iframe implementation.
- [x] Original mobile secondary extra-key focus bug fixed and live-accepted: user
  reproduced it after the ownership changes and again after working iframe
  removal. Direct mounting did not resolve the live failure. Investigate and
  validate the handoff; do not infer acceptance from shared-document unit tests.
  First follow-up (capture on Monaco's element) failed live. A bounded Cefrium
  trace confirmed primary textarea focus followed by a handled secondary key
  request, without an ownership-change event. The corrected binding reuses
  `bindMobileEditorFocusCapture` on the stable outer mount, ahead of Monaco's
  own capture handlers. A regression with earlier stopImmediatePropagation
  capture listeners fails before this correction and passes after it; both
  editor handoffs and teardown are covered. All 25 selected mobile/direct-mount/
  keyboard tests pass; frontend/WBA typechecks report zero Any findings/compiler
  diagnostics and the asset build passes. At that checkpoint live acceptance remained open; no
  restart/APK publication.
  User confirmed routing works after the outer-mount correction, but switching
  editors requires two taps. A second bounded Cefrium trace shows first-tap
  ownership changing correctly, then old-editor focus restoring at touch-end.
  Focus stacks identify Android `TextAreaInput` blur -> native textarea write ->
  `setSelectionRange` -> `focus()`, before `_hasFocus` is cleared. The maintained
  `worktrees/vscode-te2-diff` source now flushes/cancels pending IME work, clears
  focus, then reseeds without selecting/refocusing the old textarea. The real
  source regression in `android_selection_sync.test.mjs` fails before and passes
  after the fix for Chromium and Gecko; it also checks exactly-once pending-input
  delivery, no delayed refocus and subsequent return focus. Monaco `editor-distro`
  compiled with zero errors; only the affected ESM module/map was published,
  followed by bootstrap/host regeneration. All nine IME tests pass against both
  fork source and published ESM; 18 selected direct-mount/input/keyboard tests
  pass, and frontend/WBA typechecks report zero Any/compiler findings. User
  confirmed one-tap switching and requested commit/push (2026-11-10), closing
  this focus bug. This is not an APK/native change.
- [x] Extra-key haptic feedback implemented: Code TE2's shared editor key row
  (also used for terminal-drawer routing) and editor overlay buttons request
  one optional 100 ms vibration per primary-pointer press. Hold repeats and
  secondary dispatch do not duplicate pulses. Missing/throwing APIs leave input
  intact. `MobileEditorInputBinding.getVibrationDurationMs` supports a live
  future settings value; zero disables, invalid values fall back to 100 ms.
  All 26 selected extra-key/direct-mount/palette tests pass, including held-key
  single-pulse behavior, renderer/terminal targeting, live override, unavailable/
  denied vibration and teardown. Frontend/WBA no-Any typechecks and asset build
  pass. Repaired one stale zoom-guard assertion to use the existing shared mount
  selector; production zoom CSS is unchanged.
- [x] User live-accepted extra-key vibration in the browser (2026-11-10).
  User reports the current Android Cefrium port does not support the API;
  feedback remains an optional no-op there. The planned replacement Electron
  port will provide its own API support; no native workaround is added here.
- [ ] Later wire haptic duration/disable UI and persistence through the existing
  preference owner. Standalone Terminal/File Explorer rows remain unchanged.
- [x] Transport teardown sub-slice: editor/WBA frontend transports now support
  terminal idempotent disposal. Pending RPCs/startup waits reject, timers and
  local notification handlers clear, owned socket/manager listeners detach,
  ordered decoding aborts and late callbacks cannot revive/send/deliver work.
  Disposal does not disconnect a shared socket or remove another owner's handlers.
  Working page cleanup invokes it after provider/mirror/model cleanup. WBA server
  source/protocol and native binaries are unchanged. Full instance teardown and
  File-menu targeting remain separate unfinished prerequisites.
  Automated gate: 218 selected tests pass, one optional Rust-fixture test skips;
  frontend/WBA no-Any checks/typechecks and asset build pass. Separately, the
  broader socket suite has 40 passes and its four pre-existing TextMate fixture
  failures. No whole-suite green claim, commit, runtime restart or Android publish.
- [x] Instance-lifetime sub-slice: ordered failure-isolated cleanup replaces the
  monolithic pagehide callback. Instance timers are tracked/cancelled and stale
  timer callbacks cannot execute. Startup and late language-catalog stages are
  disposal-fenced; a late preference fetch cannot create or update a disposed
  editor. Scroll subscriptions and raw editor/WBA connection hooks are owned,
  and connection disposal invalidates in-flight replay sequences. Widget detach/
  disposal precedes model-lease release. Shared services/backend documents remain.
  Automated gate: 229 selected tests pass and one optional fixture skips;
  frontend/WBA no-Any checks/typechecks and asset build pass. The broader socket
  suite retains only its four known TextMate fixture failures. No commit, restart,
  native/WBA-server build or Android publication performed.
- [x] Remaining activation acceptance: live-test the direct secondary working
  mount and secondary -> primary mobile extra-key focus handoff implemented below.
- [x] Controlled working-editor disposal API: runtime returns `ready` plus an
  idempotent `dispose`; inline host exposes presentation-only disposal. Abort
  during asset/import waits rejects boot immediately and fences late mounting;
  an active runtime uses the same ordered cleanup as pagehide. Disposed boot
  cannot redraw an error over a removed host. The realm reservation remains:
  neither second same-realm mounting nor remount is enabled yet. Backend
  membership and shared assets are untouched. 31 focused lifecycle/transport
  tests pass; frontend/WBA no-Any checks and build pass. No runtime restart or
  Android asset publication. Checkpoint committed/pushed as `55cc4e04`.
- [x] Renderer context ownership: socket queries, mirror source identity, quick
  fixes and mobile input role use an immutable per-instance identity snapshot,
  validated by the existing topology normalizer. Inline boot accepts an explicit
  identity; isolated pages retain the configured page identity as their default.
  Host-action notifications, WBA acknowledgments and workbench barriers use an
  instance-owned readiness/project-switch object instead of shared `window`
  fields. Diagnostic role/renderer metadata follows that context too. Existing
  helper callers without the new injection retain their legacy behavior.
  36 focused identity/lifecycle/workbench tests, strict frontend/WBA no-Any
  checks and asset build pass. No backend/WBA-server source change,
  runtime restart, iframe removal, Android publish or live shared-mount claim.
  User live acceptance: everything still working (2026-11-09); checkpoint approved.
- [x] Shared TextMate ownership: working editors lease one window/Monaco-realm
  catalog, factory and language-wide tokenizer registration set. New reads use a
  surviving owner's transport; one release cannot dispose another editor's
  tokenizer. Final release disposes providers and fences pending catalog/grammar
  publication. Snippet-provider leases restore a survivor or clear on final
  release instead of retaining a disposed editor. Same-realm admission and the
  working iframe remain unchanged; live acceptance pending.
  Repaired all four stale TextMate transport fixtures to use native metadata/
  chunk RPC and valid packaged-cache assets. Updated the readiness assertion to
  match the instance context. Full socket transport file: 46/46 pass. Expanded
  sequential TextMate/lifecycle/transport selection: 104/104 pass; strict
  frontend/WBA no-Any checks and build pass. A parallel run hit the existing
  snippet tokenization time budget; that test passes isolated/sequentially.
  No backend/native source change, restart or Android publication. Uncommitted.
- [x] Controlled same-page mount admission: `EditorBootOwner` uses per-root boot
  records and duplicate-renderer protection, replacing its page-wide reservation.
  Inline host snapshots/validates identity before DOM mutation; repeated root
  calls retain their boot result. Disposal releases only that renderer admission
  for a fresh root, and stale disposal cannot evict its replacement. Failed boot
  disposes its runtime. Shared presentation CSS uses host markers, and secondary
  diagnostics cannot overwrite the primary boot alias.
  Host-wiring tests use a runtime boundary double for two roots/assets/identity,
  repeated mount, cancellation, failed boot and independent disposal. Actual
  paired provider/model/input implementations are covered by their regression
  suites, not a claim of live dual-Monaco rendering. 138 selected tests pass
  sequentially; strict frontend/WBA no-Any checks and asset build pass. Existing
  secondary iframe remains; visible direct mounting/mobile handoff is next.
  User explicitly skips live acceptance of the preceding small TextMate slice;
  neither that nor this controlled admission slice has live cutover acceptance.
  No Python/Rust source change, restart, Android publication or new commit.
- [x] Visible mobile working-iframe cutover: the existing secondary shell now
  accepts an injected typed presentation bridge and explicit identity. The host
  mounts working Monaco directly, hides its redundant File hamburger and uses
  the shared same-window extra-key role routing. Historical comparisons retain
  an isolated same-origin frame; working/empty transitions recreate a direct
  mount without reloading the main page. Electron's native bridge/view/detach
  path remains unchanged; generic desktop-browser enablement is still separate.
  Shell disposal removes owned global hooks, aborts pending boot and terminally
  disposes its UI RPC client. Runtime-created Editor/WBA namespace sockets now
  have explicit ownership/disconnection on teardown; shared managers and other
  editor instances are untouched. Native keyboard helpers use mount markers.
  Integration tests use real controller/shell/key routing with Monaco/network
  boundary doubles: direct DOM, primary focus return, close/reopen, historical
  isolation/return, stale notification and slow-boot destruction pass. Expanded
  gate: 147 selected frontend regressions, strict frontend/WBA no-Any checks and
  asset build pass. User live-accepts the resulting cutover, except the extra-key
  focus bug, which remains reproducible and open. This general acceptance does
  not assert separately observed coverage of every restore/project-switch case.
  Frontend only: no mypyc/Rust rebuild, runtime restart or Android publication.
- [x] Reload lockstep identity fix: live Cefrium inspection confirmed two Monaco
  editors on one file while requests contained distinct renderer IDs. The shipped
  Socket.IO lookup caches a manager by origin/path and ignores a new namespace's
  identity query when reusing it. A secondary editor booting against the cached
  primary UI manager consequently inherits primary's handshake identity.
  Renderer-owned UI, Editor and WBA sockets now explicitly bypass that cache;
  generic RPC callers retain their default. A real shipped-client regression
  reproduces query inheritance and proves isolated managers retain two distinct
  foreground identities in either cold-boot order. 151 selected tests, strict
  frontend/WBA no-Any checks and asset build pass. No cache diagnosis, restart,
  backend state edit or Android publication was used. User live-accepted the
  reload identity fix and requested commit/push; the separate extra-key focus
  bug remains open.
- [x] File-menu target-capture foundation: backend focus selection is scoped to
  trusted same-main-page renderer associations and live connections. Blur retains
  focus through a dialog; disconnect falls back without evicting a live duplicate
  connection. Secondary-local menus stay local. Existing editor-state RPC can
  capture renderer/path/project/revision metadata without changing ordinary reads.
  Seven target/focus/host tests and 29 selected backend regression tests pass;
  strict mypy plus disallow-any expression/explicit/generic/decorated checks pass
  across all 255 Code TE2 source files and the new target test module.
- [x] User confirmed live acceptance of the preceding slice before File-menu
  action wiring (2026-11-09). This is not acceptance of the new actions below.
- [x] File-menu capture/use: Open, Save, Save As, Close, edit commands, Find and
  Go to Line pin a backend-selected renderer before dialogs. Execution rejects
  stale document/project generation, disconnected or cross-main-page targets.
  Close uses existing revision-fenced presentation membership. Save As checks
  the source snapshot independently of its destination. New stays unchanged
  until the secondary-tab/untitled-document slice.
  Automated gate: 38 selected frontend tests, 32 selected backend tests and
  29 autosave regressions pass; frontend/WBA no-Any checks, full Code TE2 strict
  mypy plus extra disallow-any checks (255 files), and asset build pass.
  Broader TextMate fixture repairs are completed in the shared-ownership gate above.
- [x] User live-tested File-menu action routing: everything working (2026-11-09).
  WBA server source is unchanged; `node build.mjs` also rebuilds WBA artifacts.
  No shared-runtime restart or Android publication was performed by the agent.
- [x] S2b automated: backend integration/state/legacy tests and focused frontend
  identity/tab/lifecycle tests pass; frontend and WBA strict no-Any checks/build
  pass. Electron strict checks and unit suite passed at that checkpoint. The
  four TextMate transport failures recorded then are repaired in the shared
  TextMate ownership gate above; the transport suite now passes.
- [x] Direct Explorer-to-secondary opening already exists for Electron and
  mobile through `main.ts::openInSecondWindow`; this slice preserves it.
- [x] Secondary working-file tab bar implemented using the primary controller
  and shared tab chrome, not another file/model state machine. Both areas scope
  order to project/main-page/area; existing primary order seeds migration.
  Secondary snapshots and its own UI IPC facts project backend placement,
  foreground and decorations. Existing host open/close RPCs preserve membership
  and revision/project-generation fences. Historical comparisons remain separate.
  Controllers now dispose listeners, reorder timers/scroll locks, pending reveal
  and menus. Both tab bars query the existing editor input owner for cycle chords;
  secondary never consumes primary window state or overwrites its singleton.
  Automated gate: 58 selected tab/direct-shell/mobile/keyboard/content/geometry
  tests pass; the Electron bridge test uses native/network/Monaco construction
  boundary doubles, not a live native window. Unchanged backend ownership/
  restore/content suites pass 37 tests plus 10 subtests. Frontend/WBA no-Any
  typechecks and asset build pass. No Python/Rust/WBA server source changes,
  shared restart or Android asset publication; no mypyc/native rebuild required.
- [x] User generally live-accepted the new tab UI and requested commit/push
  (2026-11-14): everything working well. This does not claim separately observed
  coverage of every Electron/mobile restore/close/project-switch scenario.
- [x] Follow-up presentation-state report identified: legacy bottom-drawer resize
  uses mouse/touch document handlers and a fullscreen iframe shield despite tiled
  editors. Approved cleanup replaces the shared resize gesture with one primary
  Pointer Events/capture path. No fullscreen shield is created; actual iframes
  alone temporarily disable pointer events. Release/cancel/lost capture/blur/
  hidden page/disposal restore original inline values/priorities and release the
  gesture. Reinitialization disposes the previous manager. Existing sizing,
  persistence and Electron secondary-view callbacks remain.
- [x] Live resize acceptance after asset refresh: bottom drawer on mobile/desktop,
  dragging across primary/secondary Monaco, remaining iframe apps, other panel
  handles and Electron native secondary presentation.
  Focused gesture tests cover pointer identity, Monaco interception, iframe/style
  restoration, collapsed/invalid handles, geometry limits, teardown, unsupported
  capture and failed storage. Broader validation also exposed two unrelated
  existing fixtures: `host_toolbar_chrome.test.mjs` expects the old secondary
  grid row 2 / 5 instead of accepted 2 / 4; `startup_preparation.test.mjs`'s VM
  context lacks `createLanguageBootstrapRequest`. These remain outside this fix.
  Final focused gate: 32 resize/drawer/geometry/keyboard/direct-secondary tests
  pass; frontend/WBA no-Any typechecks and asset build pass. The wider run was
  42/44 before the additional window-release regression. Assets regenerated
  include host and early-preparation bundles; no backend/native source changes,
  shared runtime restart, Android publication or commit performed.
- [x] S3 ordinary browsers share one responsive second-editor container. The
  working mount moves between the narrow drawer and wide desktop grid with its
  tabs. The user verified state persistence across a full browser refresh and
  confirmed the pane switches correctly at the layout breakpoint.
  Mobile direct working mounting/iframe removal is implemented above;
  that cutover is live-accepted. Preserve historical/extension isolation and
  native Electron overlay/detach behavior.
- [x] S3 shared File-menu target capture/action routing implemented and
  live-accepted above. New/untitled secondary semantics and extension-panel
  action policy stay with their later feature slices.
- [x] S3 primary/secondary extra-key focus handoff fixed and live-accepted above;
  do not reopen it as an iframe-removal prerequisite. Preserve its regressions.
- [x] S4 desktop extension-created secondary panels as tabs and sidebar transfer;
  Desktop Electron implementation and automated checks cover retaining the native
  extension view across sidebar, second-pane and detached placement. Electron's
  docked pane moves into the bottom drawer at the portrait breakpoint. The user
  live-accepted the Electron panel transfer and responsive presentation. Mobile native integration is
  deferred to the Electron port.
  support moving a live panel between sidebar and second pane on desktop and mobile.
  preserve surface identity, live state, messages, readiness, focus/visibility,
  retained contexts, disposal, native reparenting and project/WBA generation.
- [x] Mobile editor overlay hit area: user live-tested that the gap before Save
  passes touches through to Monaco.
- [x] Desktop-only Explorer/sidebar layout persistence: restore open/collapsed
  state and widths after refresh on the same client; verify a narrower viewport
  fits and a visit to the mobile breakpoint preserves the desktop arrangement.
- [x] Markdown document-tab context menus: open code-server’s built-in preview
  for the clicked Markdown file in the sidebar or second window; verify both
  destinations, including from a background tab.
- [x] Mobile breakpoint: make “II” show or dismiss the drawer-docked second
  window; verify reopen restores its tabs and selection without closing content.
- [x] Grouped user acceptance on
  Electron/desktop browser/mobile, multi-client placement/foreground, close/open,
  project switch/cold restore/reconnect and historical/extension content.

Initial intake was planning-only; S1 source/build scope was subsequently
approved above and live-accepted. User approves this 2026-11-04 plan/tracker
revision only. No asset publication, shared restart, APK update or additional
live acceptance is claimed. Remaining implementation slices need approval.

## First priorities — user intake 2026-10-31

These precede all older work below. Keep room for further user priorities.

### 1. WBA experimental native AOT

- [x] Read root SKILL.md completely and inspect WBA build/entrypoint. Current
  local Bun 1.3.14 has no advertised AOT compiler; ordinary --compile is not AOT.
- [x] User approves a separately pinned VPS toolchain and isolated trial; no
  global upgrade, production launch replacement, runtime restart or APK build.
- [x] Verify compatible toolchain/version and attempt true native AOT with
  retained diagnostics; audit runtime-relative imports and required assets.
- [x] Check executable behavior/relocation and source/JIT controls where feasible;
  report compatibility failures honestly, without broad casts or exclusions.
- [x] Measure qualified candidates in isolated matched trials (receipts below).
  Platform adoption and live runtime acceptance remain separate.

Initial trial evidence (VPS /mnt/vdb/te2-wba-aot-20261031; frozen source
920322c2; no production edits/activation):

- Official stable Bun 1.4.4+38afee6c8 matches its published download checksum,
  but lacks `bun compile`; `build --compile --aot` accepts an invalid TS type
  assignment and emits an ordinary bundle. Do not label that artifact native AOT.
- Official canary 1.4.4-canary.1+da867c60b exposes the actual compiler. Download
  metadata/asset ID and SHA256 are retained under toolchain/canary. Root SKILL.md
  is used directly, not installed or edited. Its stable-version assumption needs
  this qualification; do not globally upgrade a working Bun installation.
- `bun check --aot src/server/server.ts`: exit 0, no type errors in 142 files.
  `bun build --compile --aot src/server/server.ts --outfile <artifacts>/wba-aot`:
  exit 0, 83,291,112 bytes; compiler reports 452 ms bundling / 5.317 s compilation,
  build ID 67b0e215cf867279d67319cfa0438ab0. This is build output, not benchmarking.
- Warnings: interpreted dynamic regular expressions, optional supports-color
  resolution, and debug-only Buffer.concat built-in mutation. Do not suppress
  diagnostics or claim all dependency execution is native.
- Unchanged generated dist under the same canary passes structured startup,
  MessagePack te2.ping, HTTP health, browser codec and Socket.IO client assets,
  and clean EOF. Raw TS also starts/pings but its browser codec .mjs URL fails
  because it is a generated dist asset. No live code-server/exthost connection
  was attempted; these are isolated process/asset smoke checks only.
- Relocated AOT exits before startup: missing
  /monaco_editor/themes/vendored/github/dark-default.json. JIT executable
  (141,163,176 bytes) exits on runtime-relative vendor/picomatch import. Actual
  serialized WBA pipe values are concatenated MessagePack, not length-prefixed;
  the first probe's framing assumption was corrected in smoke-results-v2.json.
- [x] Next approval: minimal manifest/asset and dependency-resolution packaging
  strategy for compiled WBA; retain the normal dist launch as the control and
  preserve browser-served resources. No runtime source changes made in this trial.

Packaging follow-up (2026-11-01):

- [x] User approves isolated embedded-assets/build-root recipe and relocation
  checks, without production source or launcher edits. Follow root SKILL.md's
  AOT/JIT distinction and retain pinned canary da867c60b; no global tool changes.
- [x] Explicit app-level --root plus --asset inputs fix the AOT theme/resource
  layout. Inputs: shipped dark-default.json, generated messagepack-codec.mjs,
  vendor/picomatch and vendor/node_socketio/node_modules. Stage an identical copy
  of the generated codec under src/protocol solely in the disposable build
  checkout because the TS entrypoint's browser resource URL resolves there.
  Do not edit generated JS or embed installed user themes/extensions/workspaces.
- [x] AOT v3 compiles successfully: 85,777,384 bytes (about 81.8 MiB), SHA256
  57d08b1d33e2dd26da44b5f5eb0ad5993075b1738852e6876cbc038c7c262762,
  build ID 5e5135698642b45e27db8fd71df62e2c. Compiler reports 936 ms bundling /
  9.43 s compilation (shell elapsed 10.417 s); not a controlled performance study.
- [x] Copy executable to a separate artifact directory and temporarily hide
  only the owned disposable source checkout; restore it through an EXIT trap.
  AOT still passes startup, concatenated-MessagePack pipe ping, real Socket.IO
  WebSocket binary ping, HTTP health, both browser runtime assets and clean EOF.
  Served codec/client SHA256 match generated-dist control bytes. No source-tree
  fallback is needed for those checks; unrelated dependency trees were not hidden.
- [x] Preserve honest JIT controls: v2 still fails on runtime-relative picomatch;
  v3 additionally rejects duplicate codec basenames during embedding. No passing
  JIT-standalone baseline or AOT throughput/memory advantage is claimed. Ordinary
  generated-dist control under the same Bun passes the checked protocol/assets.
- [ ] Full isolated code-server/exthost integration, installed-theme switching,
  extension/webview behavior, debug-flag behavior and representative load tests
  before adoption. Current smoke checks do not connect to a real code-server.
- [ ] Approve any needed JIT/source compatibility or production packaging changes
  separately; existing runtime launch remains untouched. No APK/OTA, Rust/mypyc
  rebuild, shared restart, version bump, commit or push in this packaging trial.

Receipts on VPS: /mnt/vdb/te2-wba-aot-20261031/embedded-20261101-v3 and
relocated-20261101 (smoke-results-v2.json, build logs, hashes and executable).
Recipe: wba-embedded-assets-v3.sh; relocation driver: wba-isolate-executable.sh.
The initial embedded-20261101 attempt found /usr/bin/time absent; retained its
exit-127 logs, then used Bash time in v2/v3 without installing system packages.

#### Live AOT trial and webview binary protocol correction — 2026-11-01

- [x] User reports ordinary/UI extensions working well and fast with the AOT
  candidate; Codex stalls/reloads at intro. Current FWS WBA PID 1072812 is the
  AOT executable; no agent restart. This is user live integration evidence,
  not full extension compatibility or a controlled speed/memory comparison.
- [x] Trace Codex's `unknown special value: ["bytes",{}]` to our wrapper codec:
  VS Code sends Uint8Array type ID 2; constructor-name lookup returns ArrayBuffer.
  Reproduce the exact diagnostic in ordinary Node from actual wrapper source;
  confirm pre-AOT source has the same mismatch. Do not attribute it to AOT or
  claim readiness/reload symptoms fully explained before live retest.
- [x] User approves canonical numeric typed-array IDs both directions, tests and
  replacement candidate. Preserve offsets/lengths, shared backing buffers and
  bare ArrayBuffers; retain JSON-only mode and reject invalid references.
- [x] Three new regressions exercise all 11 typed-array IDs and Codex's exact
  bytes shape. VPS focused suite: 28 pass, zero failures after supplying the
  existing validated Python venv on PATH for the cross-language test. Preserve
  the first failed test log (missing `python`), no test exclusions/suppressions.
  Full host/WBA build and strict no-Any frontend/WBA gates pass. Only generated
  webview-runtime.mjs changes; host.js remains unchanged. No OTA/APK change.
- [x] Rebuild native AOT with unchanged pinned canary/embedding recipe: build ID
  e3e989aff8d9123dba1bdd1eaad30f16; 85,756,904 bytes; SHA256
  c4f9f720b0da28ac00b1d1bab3509e8f5b966e8f0419f922353123a76ccf84a4.
  Isolated startup, pipe ping, binary Socket.IO ping, HTTP/browser asset hashes
  and EOF checks pass. VPS receipts: binary-view-fix-20261101 under trial root.
- [x] Download to ignored .codex-scratch/wba-aot-local/wba-aot-c4f9f720 and verify
  hash/executable mode; update only the temporary shellspec command. Keep old
  binary running and intact. Command uses absolute checkout path because
  ctx:REPO_ROOT resolves to the compiled mypyc domain, not the editable checkout.
  Generated WBA module imported unchanged from VPS. No runtime restart/commit/push.
- [x] User fresh-WBA launch and Codex intro/reload/binary-message acceptance.

#### Server codec, matched benchmark, and missing Bun engine — 2026-11-01

- [x] Server-only msgpackr codec: root native-capable entry with bundled JS
  fallback; browser codec remains @msgpack/msgpack. Preserve standard maps,
  binary view bounds, undefined omission and numeric int64 behavior. Corrected
  an initial BigInt regression found by interoperability tests. Native addon
  availability is observable; native extraction is not shipped into wheels by
  this change. Four Node/Bun native/fallback configurations passed 33 tests each.
  VPS receipts: server-codec-trial-20261101-v3 under the existing AOT trial root.
- [x] User requested actual AOT versus interpreted WBA, not codecs alone.
  First matched comparison passed nine runs, but incorrectly omitted the
  required optional Bun engine. Preserve that receipt as standard-engine-only;
  do not claim it measured the intended Bun transport.
- [x] Implement @socket.io/bun-engine 0.1.2 as an optional dependency, bundled
  separately for installed runtime use and included by the AOT source graph.
  Bun selects it automatically; Node, absent module, or TE2_WBA_BUN_ENGINE=0
  use standard Engine.IO. A present but broken engine is fatal, not a silent
  fallback. Startup beacon and /health report socketEngine.
- [x] Native Bun listener shares the exact HTTP dispatcher with Node, including
  webview compression/ETags, browser resources and pipe-only method guards.
  Socket namespace, identity validation, client rooms, MessagePack and buffer
  limits remain unchanged. No extra HTTP/WebSocket proxy is introduced.
- [x] Direct-WebSocket test exposed our old UDS factory overwriting the native
  WebSocket global, so WebSocket.OPEN was undefined and the Bun engine silently
  skipped sends. Remove only that global mutation; the code-server adapter
  already constructs UdsWebSocket directly. Initial drain hypothesis was wrong;
  discard its workaround. Add regression for preservation of native WebSocket.
- [x] Full frontend build and both strict no-Any typechecks pass. Node/Bun tests
  cover actual native engine, disabled/missing fallback, HTTP/resource codec,
  binary RPC, rejected identity, reconnect, clean EOF and compression/ETags.
  Final suite: Node 41 pass / one Bun-only skip; Bun 42 pass. A broken installed
  module must fail startup; Node must never import it. Preserve failed
  harness/diagnostic attempts; no test suppression added.
- [x] Rebuild true native AOT with pinned canary da867c60b and embedded assets.
  Compare AOT-native/AOT-standard/Bun-TS-native/Bun-TS-standard/Node-dist,
  three fresh processes each with rotating order and identical msgpackr JS
  fallback. All 15 complete with expected engine telemetry and clean exit.
  AOT-native median startup beacon 15.7 ms, initial RSS 34,852 KiB, post-load
  RSS 47,236 KiB; Bun-native 77.4 ms / 52,196 / 76,520 KiB; Node-dist
  125.5 ms / 77,388 / 101,372 KiB. Socket RPC/s medians: 3,159 / 3,369 /
  3,165 respectively. Native versus standard is mixed (AOT-standard 3,395,
  Bun-standard 3,113), not a proven universal network speedup.
  These are short localhost Python-client/ping tests without code-server/LSP,
  not disk-cache-cold startup or sustained production capacity. Separate codec
  AOT measurements also show slower small diagnostics despite large-data wins.
- [x] User acceptance of a newly selected WBA containing both codec and Bun
  engine changes. User approved selecting 032ea097 in the temporary shellspec;
  executable mode and SHA256 verified. No worker/framework restart performed.
  No mypyc/Rust/frontend OTA/APK change
  is required for this server-only WBA integration. User reports works and fast;
  checkpoint/Pixel PoC now tracked in docs/apps/wba_bun_aot/TRACKER.md.
- [x] Pixel Termux native compile and isolated protocol test with user's
  ~/bun-binary pass. Source checkpoint be6d7a5c on feature/0.2.357-wba-bun-aot;
  visible ~/te2-android workspace. Full receipts and pending live activation:
  docs/apps/wba_bun_aot/TRACKER.md. No installed runtime replacement or APK build.

Receipts: /mnt/vdb/te2-wba-aot-20261031/bun-engine-trial-20261101
(logs/, artifacts/wba-aot, comparison/{summary,runtime-results}.json).
Build/test driver: qualify-bun-engine.sh; comparison: benchmark-wba-modes.py.
Isolated npm dependencies live in that trial's deps/, not the shared build tree.
Final source rebuild and 15-run confirmation: comparison-final/, with startup
engine assertions; all pass. Final AOT: 86,739,944 bytes, SHA256
032ea0972125ada08ad277b32827e1408ad6bbcb005129aea3dcd237a1d2b16e.
Copied and checksum-verified locally as ignored
.codex-scratch/wba-aot-local/wba-aot-bun-engine-032ea097; subsequently selected
in the shellspec at the user's request, without launching/restarting it.
Final Socket.IO medians remain close: AOT-native 3,108 RPC/s versus standard
3,078; Bun-native 3,154 versus standard 3,255. Do not claim a universal engine win
from short Python-driven ping trials. Running-process replacement remains user-owned.

### 2. Main interface and app-shell favicon

- [x] Initial source audit: index.html and app_shell.html have manifest and
  apple-touch-icon links but no explicit standard favicon declaration.
- [x] Live acceptance (2026-11-26, user): framework and app-shell favicons work.
  The shell uses the app's same-origin icon when available, with the TE2 icon as fallback.
- [x] Same slice, live accepted: breadcrumbs initially show the target, not the
  root, and preserve deliberate wheel scrolling. Alt+Z toggles wrap for the
  document; Alt+Shift+Z toggles the client default. Matching the default clears
  the document override.
- [ ] Separate packaging check: bundled/OTA favicon routing was not independently verified.

### 3. Client settings bookmark creation

- [x] Initial audit: Electron copies desktop_client/android_shell; its bookmark
  creator is in a separate section with a permanent name input.
- [ ] Audit all client/native settings and existing generic text-entry dialogs.
- [ ] Approve/implement creation button below host/port/Connect with name entry
  through the shared generic text dialog; retain saved bookmarks and host APIs.
- [ ] Validate narrow/wide layout, save/cancel/validation errors and all clients;
  separately approve Android assets/builds and collect live acceptance.

## Consolidated terminal and app-install UX

### Terminal app stop/kill and shell-exit cleanup — 2026-11-09

- [x] Record user report and intended behavior without interrupting the editor cutover.
- [x] Trace Stop/Kill semantics, shell-exit/stream closure and unsupported-pipe
  toast spam; confirm the cause from source/runtime evidence.
- [x] Replace Stop/Kill with one termination action and bounded graceful-to-force
  escalation if applicable. Preserve keyboard interrupts and backend ownership.
- [x] Natural exit: retain the final terminal screen with “Press Enter to exit”
  and touch/click dismissal to the splash/session list; no dead-shell input or reopen.
- [x] Deliberate UI termination: return to splash/session list after confirmation,
  without retained-screen limbo or repeated error toasts.
- [x] Distinguish expected exit from connectivity loss/genuine failure; test final
  snapshot, startup/exit races, escalation, repeated events and desktop/mobile UX.
  Preserve drawer-specific navigation if shared lifecycle code is touched.

### Existing terminal/profile/app-install intake

Canonical active scope: matching section in this release's PLAN.md. Only the
deferred shell-execution section is carried from .356, not the entire old plan.

- [x] Transfer shell-execution profile, `%` / `%<` example, trailing arguments,
  command-palette execution and terminal-focus requirements without losing notes.
- [x] Add explicit `.desktop`-style `%f` field-code support to that scope.
- [x] Record Termux login shells inheriting a venv prompt without the matching
  active environment; cause not yet diagnosed. Preserve explicit environment use.
- [x] Record terminal profile/setup modal: exec/command, arguments, shell/login,
  sizes; audit persistence/defaults and existing per-surface preferences first.
- [x] Clarify second-root app backend already exists; missing work is install/
  open UX for app files/ZIPs, not reimplementing second-root discovery/lifecycle.
- [x] Audit login-shell environment and prompt setup; approve/fix the specific
  inheritance issue and test real shell/Python/PATH identity on Termux/Linux.
  Keep the terminal worker in TE2’s venv; the interactive shell it spawns should
  use the user’s login environment unless the user explicitly activates a venv.
- [x] Standalone global Terminal Profiles shipped on the development branch:
  single Command, literal environment overrides, global default and picker;
  live accepted through `e3bbf1c9`. No cross-surface sharing implied.
- [x] Implement standalone Terminal project-default reference to an existing
  profile; automated coverage for missing/disabled/no-project fallback,
  sidecar persistence, explicit selection and stale-project rejection.
- [x] Project-default changes accepted live; user confirmed standalone Terminal
  recognizes the active Code TE2 project after framework restart.
- [x] System-shell selection in File Explorer and editor drawer:
  user acceptance complete.
- [x] Isolated task command builder and exit-policy tests: custom shell argv,
  literal %f / %d / %% arguments, exit status, and output-retention decision.
- [x] Backend task PTY launch entry and project/profile repeat-Play arbitration.
  Adapter test covers concurrent Play; local PTY test covers immediate nonzero
  exit and projecting the last bytes from a log. Not an end-to-end drawer test.
- [x] Wire raw `terminalTask` profiles through Play to a caller-local drawer
  reveal. Keep task membership separate from interactive selection; present
  retained exits from their FWS log rather than attaching another PTY.
- [x] Live-check final output on fast exits, repeat Play, and conditional tab
  restoration when another client or the invoking client has switched views.
- [x] Expose Run in editor terminal, conditional custom shell and After run
  in the existing Run Profiles form; hide managed-process and preview controls.
- [x] Live validate form → Play, save consent, literal substitutions and multi-client focus end to end.
- [x] Optional sidebar URL for a terminal task: reveal the caller's PTY first;
  reuse preview readiness, port routing, inspection and refresh-on-save. Tie
  preview identity and cleanup to the shell invocation, independently of After run.
- [x] Live: start a server that needs terminal input before listening, inspect
  its preview, then exit and verify only its routes and preview disappear.
- [→] Broader sharing and palette scope moved to the .358 plan.
- [x] Implement serialized, latest-intent sidebar placement, reconcile drawer
  transition completion/cancellation, and retain native bounds while hidden.
- [x] Portrait sidebar extension placement fix live-tested and accepted by the user.
- [x] Replace built-in Markdown preview toolbar action icon and reveal the
  invoking sidebar after successful execution. User live-validated the icon
  and drawer opening; repeat-open about:blank error no longer observed.
- [x] Add Markdown tab preview destinations: sidebar, second window,
  and detached sidebar window where supported.
- [x] Live acceptance: activate a background Markdown tab in either editor;
  reuse the following preview across destinations and repeat invocations.
  With another sidebar app selected, the toolbar must foreground the preview.
- [x] After Markdown preview: main/second editor focus and blur colors,
  including selected tabs in unfocused panes; animate opening and switching
  tabs, respecting reduced motion without changing focus or file state.
- [x] Mobile: tab taps switch semantic pane with IME dismissed.
- [x] Compared native and JS scrolling in GeckoView and Chromium; Pixel Chrome
  lab verified dismissal with a focused, movable caret and explicit reopen.
- [x] Live-accept shared dismissal guard: Back, tap a tab, scroll the other
  pane, verify the bright underline and keyboard control follow the overlay,
  then reopen there or exit to an outside input. Verify native IME events
  and browser viewport fallback.
  Landscape overlay mode is a separate future experiment, not a guard requirement.
- [ ] Next mypyc investigation: compare ccache inputs for generated
  __native_app___apps___code_te2___app_intent_pipe.c and bytearray_extra_ops.c
  across a controlled rebuild without clearing the cache.
- [x] Audit existing package/archive/picker/launcher integration; approve the
  install UX and package-validation/atomic-install/registry-refresh contract.
- [x] Implement user-consented file/ZIP app installation and open flow; test
  invalid packages, path traversal, duplicate/update/cancel/error behavior and
  existing second-root app compatibility. User acceptance complete.

## Wheel-bundled native Node dependencies

- [x] Record user requirement: bundle node-pty and other required/native Node
  dependencies (including server MessagePack acceleration where supported) with
  wheels so ordinary installs do not depend on runtime npm/build behavior.
- [x] Record Pixel-native build path: upstream Android prebuilds not required.
  Existing isolated node-pty build loads and runs a real PTY on Node 26.13.0;
  detailed receipt: docs/apps/wba_bun_aot/TRACKER.md. Not yet a wheel payload or
  evidence of Node 24 compatibility. Preserve experimental WBA AOT artifacts.
- [ ] Audit all shipped Node/native consumers, wrappers/support files/licenses,
  supported platforms, shared libraries and Node-API/module-ABI contracts.
- [ ] Approve release-time build/packaging/materialization changes. Build Termux
  addons natively on Pixel and Linux addons in the Linux wheel build environment.
- [ ] Qualify Node 24 baseline and any additionally supported runtimes; bundle
  tested artifacts with manifest/fingerprint-based compatibility selection.
- [ ] Remove runtime npm installation/building for supported wheel paths; clear
  mismatch errors and explicitly opt-in editable/source build fallback only.
- [ ] Validate clean installed wheels without network/npm/compiler: native load,
  real PTY lifecycle and MessagePack interoperability/optional acceleration.
- [ ] Check wheel publication sizes and obtain joint Linux/Termux acceptance.

## Fail-closed built-in asset routing

- [x] User defers broader hardening from .356 on 2026-10-27; the exact codex-ext
  alias fix stays in .356. Not a current-release blocker.
- [ ] Audit client routing and define manifest-backed local-only asset ownership
  versus dynamic/backend routes, including redirected ESM/local asset origins.
- [ ] Approve and implement fail-closed missing/unmapped built-in assets across
  Gecko, Cefrium, TE2 Termux and Electron without breaking genuine proxy traffic.
- [ ] Test real URL mappings, missing files and wrong aliases; assert zero upstream
  fetches on asset failures and continued proxying of dynamic APIs/sockets.
- [ ] Obtain client runtime acceptance; no implementation approved by scheduling.

## Code TE2 pipe concurrency — O2 continuation

- [x] Record user-requested deferral from .356 on 2026-10-26; preserve completed
  boundary optimizations and user-reported sub-second 6,000+ file search acceptance.
- [ ] Establish an actual workload/queue-pressure or responsiveness need before
  resuming; not an automatic next task or a .356 release blocker.
- [ ] Audit reusable framework scheduler process/thread/queue machinery and
  Code TE2 Python intake/handler ownership; distinguish transport from processing.
- [ ] Approve a bounded design with ordering, cancellation and memory limits.
- [ ] Implement only if justified, compare end-to-end responsiveness and obtain
  live acceptance. No transport replacement or multiprocessing adoption implied.

## Shared-library continuation

- [x] Record user-requested deferral from .356; preserve PoC source and results.
- [x] Isolated Linux stripped cdylib comparison and boundary/loader checks
  completed under .356; see framework/shared_runtime_probe/README.md and
  ../release_0_2_356/TRACKER.md for evidence and limitations.
- [ ] Approve concrete production API/consumer scope.
- [ ] Qualify ABI, toolchain/dependency alignment and platform loader policy.
- [ ] Implement approved manifest/fingerprint/packaging integration.
- [ ] Measure actual total artifact savings and rebuild behavior.
- [ ] Validate Linux and Termux artifacts and obtain live acceptance.

No production integration or release approval is implied by this backlog.

## Paired ALS release — transcript downloads

- [x] ALS assistant Markdown download/copy controls, scoped temporary links,
  and streaming HTTP attachments through the TE2 proxy shell.
- [ ] Live-test a release ZIP on Electromux-2 with matching ALS backend,
  transcript assets and TE2 framework. Defer ALS version bump to paired release.

## ALS — repo-memory maintenance and integration flags

- [x] Schedule user-requested ALS feature in this release (2026-11-09), after
  existing work and before the deferred Android presentation-hints proposal.
- [ ] Audit ALS KB responses, repo-memory/developer-instruction injection at
  initialization/handoffs, subagent identity/permission handling and settings.
- [ ] Decide size threshold and reserved maintenance-subagent name/marker;
  approve a concrete implementation and enforceable temporary grant contract.
- [ ] Alert on every relevant KB response and init/handoff memory concatenation
  while oversized; instruct automatic delegated compression of the canonical file.
- [ ] Enforce Markdown-only, exact repo-memory-path writes by the maintenance
  subagent. Other repo documentation needs explicit user approval. Enforce CWD/
  symlink containment and grant expiry; naming alone must not bypass permissions.
- [ ] Preserve user notes/facts during compression; obtain user direction only
  for optional documentation offload within the maintenance workflow.
- [ ] Add KB MCP usage instructions and non-clobbering automatic generic
  repo-memory creation when enabled.
- [ ] Split Repo memory integration from TE2 integration; migrate settings and
  developer instructions without unintended loss or duplicated injection.
- [ ] Test thresholds, all alert paths, safe creation, fidelity/offload, marker
  spoofing/write restrictions/grant expiry and every settings combination;
  obtain live acceptance separately. No implementation is authorized by intake.

## Final backlog — native window presentation hints

- [x] Record user proposal 2026-11-09 at the end of the plan/tracker.
- [ ] Wait for the user to confirm the Android Electron application base is ready.
- [ ] Audit existing dialog/window contracts and approve optional semantic role,
  placement and animation hints for external hosts. Preserve desktop defaults,
  reduced-motion behavior, modality/focus/security and existing lifecycle owners.
- [ ] Implement and validate only after separate approval; no Android edits,
  build, dependency or current-cutover scope expansion is authorized now.
