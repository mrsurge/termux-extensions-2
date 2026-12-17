# Termux Extensions 2 

> It won't make you a professional programmer... but it'll make you feel like one.

---

> **Preview alpha:** TE2 is usable today, but its interfaces, extension coverage,
> and installation contracts are still evolving. Expect sharp edges and keep
> important work under version control.

TE2 is a local development workspace that runs the same project environment on
Linux desktops and in Termux. Its framework launches isolated apps, owns shell
and process orchestration, and provides shared filesystem, Git, search, state,
proxy, console, and debugging services.

Code TE2 is the flagship workspace app: a Monaco-based editor with an Explorer,
terminal surfaces, language tooling through code-server, diagnostics, drafts,
diff/review flows, and stateful sidebar apps.

## Install

This checkout prepares **0.2.356**. Published GitHub releases are available
through `latest`; use the matching tag to install a specific release.

### Command-line install: Linux or Termux

Install the framework and CLI. The installer detects the platform, installs
system prerequisites, and selects the prebuilt release artifacts:

```sh
curl -fsSL https://github.com/mrsurge/termux-extensions-2/releases/latest/download/install-te2 | sh -s -- --yes
```

For Linux with the Electron desktop client, use this command instead:

```sh
curl -fsSL https://github.com/mrsurge/termux-extensions-2/releases/latest/download/install-te2 | sh -s -- --yes --desktop
```

The desktop option builds/registers Electron and installs a user-local
`.desktop` application entry. It requires at least 3 GiB of free build space
and does not launch the application automatically. Linux uses a managed
private venv; Termux uses its shared system Python without a venv.

After installation, run `te2`, or `te2-desktop` for the desktop client.

### Android APK (experimental preview): TE2 Termux

**TE2 Termux requires the GitHub debug build of
[Termux](https://github.com/termux/termux-app/releases), signed with its public
test key. F-Droid and Google Play Termux builds are not compatible with this APK.**
The matching signature/shared UID allows TE2 Termux to launch processes and
access files inside the Termux environment.

TE2 Termux is a separate Electromux-based Android client, not a replacement for
the GeckoView or Cefrium clients. It can install and start a local framework
inside Termux, or connect to a remote framework.

1. Install and open the compatible GitHub debug build of Termux once to initialize
   its userspace.
2. Install the TE2 Termux APK from the [release assets](https://github.com/mrsurge/termux-extensions-2/releases/latest) and open **TE2 Termux**.
3. If TE2 is not installed, choose **Install** in the launcher or the local-framework
   card in Settings, then confirm. Progress is shown in the app; no shell command
   needs to be pasted into Termux.
4. When installation finishes, choose **Start** to launch the local framework.
   Alternatively, select a remote framework URL in Settings/bookmarks.

The in-app installer runs the same published installer used below and supplies
the framework's Termux dependencies. Installation alone does not start the
framework or change the selected remote connection. A manually configured
command/venv uses that configuration instead of offering a fresh installation.

### Alternative: pip on Linux

On supported x86-64 Debian/Ubuntu Linux, you can install directly from PyPI
without the installer. Supply the system prerequisites yourself:

```sh
sudo apt-get update
sudo apt-get install -y git build-essential python3-venv libarchive13t64
python3 -m venv ~/.local/share/te2-venv
. ~/.local/share/te2-venv/bin/activate
python -m pip install te2
te2
```

`build-essential` is needed for the Terminal's first-use `node-pty` build.
The libarchive package name can vary by distribution; use its equivalent
runtime package if `libarchive13t64` is unavailable.

To add Electron to that pip installation, run these commands in the same venv:

```sh
te2 desktop install
te2-desktop
```

This also installs the user-local `.desktop` application entry. A supported
Linux wheel includes the framework/native Code TE2 binaries; source or Git
installs instead require the build toolchain described below.

### Termux pip installs

PyPI also provides the prebuilt TE2 wheel for Android ARM64 with CPython 3.14.
Compatible Termux pip selects it automatically; there is no need to download or
choose the wheel from GitHub. To install without the managed installer, supply
the system packages first:

```sh
pkg update
pkg install tur-repo
pkg update
pkg install python python-pip git codex nodejs-lts npm build-essential libarchive libgit2
python -m pip install --only-binary=te2,agent-log-server,framework-shells,uvloop-te2 te2
te2
```

Use ordinary CPython 3.14 on Android ARM64 and Node 24. `build-essential` supports
the Terminal's first-use `node-pty` build and small Python dependency builds.
The 0.2.356 dependency set removes the old heavyweight Python dependency stack
and selects the prebuilt `uvloop-te2` package on Termux (upstream `uvloop` on
Linux x86-64). Remaining small dependency source builds are supported.

The command above requires wheels for TE2/ALS/FWS/uvloop-te2, avoiding accidental
Rust/runtime or uvloop compilation while allowing lightweight dependencies to
build. Optional integrations also use `aria2` (Aria Downloader) and `watchexec`
(polling watcher). The managed script uses this same PyPI selection,
adds staging/rollback and installs prerequisites for you; GitHub supplies the
installer/release metadata, not the TE2 wheelhouse.

For a pinned installation, use the matching tagged download URL instead of
`latest` and set `TE2_RELEASE_TAG` for the script process:

```sh
curl -fsSL https://github.com/mrsurge/termux-extensions-2/releases/download/0.2.353/install-te2 | TE2_RELEASE_TAG=0.2.353 sh -s -- --yes
```

The installer also supports selecting older tags through
`TE2_RELEASE_TAG`: Termux releases before `0.2.354` use their checksum-verified
GitHub archive; `0.2.354` and newer use PyPI, including explicit tagged installs.
`latest` follows the selected release's version, not a different dependency policy.

## Known Issues And Workarounds

- **New Git repositories:** run `git init` manually in the project's terminal.
  The repository-initialization detection guard is broken. Git operations work
  normally afterward; existing repositories and repositories cloned through the
  UI are unaffected.
- **Code Server startup:** initialization can occasionally time out. Allow it
  to finish, then refresh the page manually if needed.
- **First Terminal app launch:** initial preparation can time out in the UI even
  though the terminal eventually launches. Wait before retrying; the reported
  error does not necessarily mean startup stopped. This does not affect Code
  TE2's terminal drawer.
- **Termux extensions:** some extensions display platform-incompatibility
  warnings or checks despite being installable. Installation does not guarantee
  their bundled native language servers support Termux. For **ty**, install the
  language-server executable through Termux's package manager and configure the
  extension to use that system executable. The latest ty extension also has a
  validation issue that is not limited to Termux; earlier TE2 releases allowed
  extension installation without these newer compatibility checks.
- **ALS / Codex authentication:** you may need to log in through the Codex CLI
  before using ALS. If ALS was already running when you authenticated, manually
  restart its Codex session/process so it picks up the login.

## Local And Remote Workspace

TE2 provides the same workspace experience locally and remotely, with shared
project state and client-specific views. Multi-client project mirroring, shared
drafting, and collaborative workflows work in either setting. One framework
owns the project, its open logical
documents, drafts, language and extension services, processes, and sidebar
membership. Each connected client keeps its own foreground document and local
presentation, so a desktop, phone, tablet, or another browser can work against
the same live project without screen sharing.

The framework can run on a conventional Linux host or directly inside Termux on
an Android device. A mobile device can therefore host the workspace as well as
connect to one hosted elsewhere.

The mobile and desktop clients are developed in parallel. Their layouts and
native controls differ, but features introduced for one form factor are designed
to remain meaningfully usable from the other rather than making mobile a
read-only or reduced companion.

Android editor input is supported with **Gboard 18 or newer**. Older Gboard
versions may work, but are unsupported.

Observed load times on the validated preview setups are approximately:

- **Warm project restoration:** 1–2 seconds.
- **Cold framework and project start:** about 5 seconds.
- **Document opens:** perceptually immediate on localhost and effectively
  immediate over ordinary remote/mobile connections. Testing has remained
  responsive even with slow transfer speeds and poor network latency.

These are practical observations, not performance guarantees. Project size,
storage, enabled extensions, host load, and network conditions still matter.

## Architecture

TE2 is Rust-first. Python remains a support and app-backend language, not the
framework authority.

```text
te2
  -> Python bootstrap locator
  -> fingerprinted Rust framework binary
       -> Ferrous / Framework-Shells process orchestration
       -> Rust filesystem, Git, search, state, app, and proxy services
       -> Python runtime bridge for TE2 console and MCP
       -> per-app Python/Node/native workers
```

The supported Rust framework source lives under `framework/`.

Important roots:

- `framework/rust/` — Rust framework workspace
- `framework/bootstrap/bootstrap.py` — cached build and launch bootstrap
- `app/apps/` — built-in TE2 apps
- `app/static/` and `app/templates/` — framework-served assets
- `app/te2_mcp/` and `app/te2_console_runtime.py` — runtime observability bridge
- `~/.local/share/te2/apps/` — user-local apps and proxy wrappers

## Included Apps

- `code_te2` — Code TE2, the primary workspace/editor app
- `terminal` — standalone Node PTY terminal with reconnect checkpoints
- `file_explorer` — standalone file browser
- `archive_manager` — archive browsing and extraction
- `aria_downloader` — aria2 download surface
- `settings` — framework settings and diagnostics
- `als-rs` — tracked ALS-RS proxy wrapper
- `file_editor` — older lightweight editor app retained separately from Code TE2

Integration depth varies by app. The app catalog is defined by the manifests
under `app/apps/*/manifest.json`; there is no built-in `codex_agent` app.

## VS Code Extension Compatibility

Code TE2 runs VS Code extensions through its private Code Server runtime and
WBA. Extensions can be searched and installed from the Explorer's **Open VSX**
tab. Language and LSP extensions generally work with little or no adjustment on
glibc Linux desktop hosts, especially when the extension bundles or can discover
a supported native language server.

Termux can run many of the same extension-host components, but a bundled glibc
language-server executable cannot run on Android/Bionic. The usual solution is
to install the native language server from the Termux repositories and point the
extension's normal executable setting at it. Confirmed examples include:

| Extension | Termux requirement |
| --- | --- |
| BasedPyright (`detachhead.basedpyright`) | Also install `ms-python.python` from the Open VSX tab. |
| Rust Analyzer (`rust-lang.rust-analyzer`) | Install the Termux `rust-analyzer` package and configure the extension to use that executable. |
| Clangd (`llvm-vs-code-extensions.vscode-clangd`) | Install Clang/LLVM, including `clangd`, from the Termux repositories and configure the extension to use the host-native server. |

This pattern applies to many other language extensions: install the extension,
provide a Termux-native LSP when its bundled server is incompatible, and use the
extension's existing server-path setting. Desktop installations usually discover
their supported server automatically.

Validated UI extensions include:

- Json Crack (`AykutSarac.jsoncrack-vscode`), including its editor action and
  visualization panel;
- Code Visualizer (`ducphamngoc.codevisualizer`), including live caret-driven
  visualization; and
- OpenAI Codex (`openai.chatgpt`).

The Codex extension overlaps with TE2's built-in ALS-RS Codex frontend; both are
supported, but running both presents two interfaces to the same underlying kind
of agent workflow. On desktop, the Codex extension works without a separate CLI
installation, while the built-in ALS-RS frontend expects the official Codex CLI
to already be available:

```bash
npm install -g @openai/codex
```

On Termux, both the Codex extension and ALS-RS require a Termux-compatible
`codex` executable to be installed and available on `PATH` before they start:

```bash
pkg install codex
```

Codex is available as an official Termux package. The managed TE2 installer
includes it in the Termux prerequisites; no separate npm workaround is needed.

## Requirements

TE2's Python runtime requires Python 3.12 or newer. On the supported x86-64
Debian/Ubuntu Linux alpha, the release installer validates or installs `git`,
`build-essential`, `python3-venv`, and the distribution's `libarchive` runtime.
`build-essential` is needed because the standalone Terminal's first launch
compiles the locked `node-pty` module. TE2's Linux Python dependency supplies
the exact Node.js/npm runtime and matching headers, so a separate global Node.js
install is not required.

The checked-in Code TE2 frontend, WBA backend, and shared browser assets are
already built or vendored; ordinary runtime does not install npm dependency
trees for them. The Linux wheel carries the small locked Electron source tree
without Chromium, `node_modules`, or build output. Electron is materialized only
when the user runs `te2 desktop install`, launches `te2-desktop` for the first
time, or selects the unified installer's `--desktop` option.

A source or Git/pip install also needs Rust with Cargo because the launcher
builds and caches the framework server. Building the optional desktop client
from that install requires a glibc Linux x86-64 host plus Node.js 22.12 or newer
and npm; its locked dependency and Electron downloads remain in the TE2 cache.
Outside that explicit desktop build and the Terminal's private first-use
runtime bootstrap, npm is development-only when regenerating checked-in
artifacts. No global npm application package is required. Git is needed to
clone the repository or resolve a Git dependency, but the running framework's
Git implementation is Rust/libgit2 owned.

Some source integrations invoke external tools:

- `aria2c` enables the Aria Downloader worker;
- `watchexec` enables Code TE2's optional polling watcher; and
- C/C++ compiler commands enable Code TE2's direct C/C++ Run action.

For installed releases, each retained integration is supplied through the
unified installer's validated Linux or Termux prerequisite manifest, or removed
from the product. Users are not sent to repository construction scripts for
dependency setup.

Code TE2 can use its built-in Monaco language workers without Code Server.
VS Code extension-host integration uses Code TE2's confirmation-gated pinned
private Code Server runtime; no global Code Server installation is supported.
The managed Code Server Linux standalone bootstrap may require `curl` or `wget`
when the user opts in. Its Termux path downloads the pinned package with Python
and installs the exact package dependencies at that time.

The release tooling provides one autodetecting `install-te2` entrypoint.
Detection checks Termux first, then supports an initial apt-based glibc Linux
x86-64 target. Unsupported libc implementations, package managers,
architectures, and platforms fail explicitly.

Linux installs the exact PyPI release into a versioned private venv beneath the
canonical TE2 data root. It publishes a receipt, an atomic `current` pointer,
and user-local command wrappers. `--desktop` opts a fresh installation into the
existing Electron bootstrap; after that, ordinary Linux upgrades automatically
reconcile the desktop runtime and integration. The `te2-desktop` wrapper follows
the stable managed `te2` command instead of embedding one release venv.
The installer seeds Electron's existing local-framework configuration with the
stable managed command and `current/venv` paths, while preserving an explicit
user configuration.

Termux reuses its shared Python interpreter and apt-supplied dependencies
without a venv, while TE2's own Python tree and Bionic server remain versioned
beneath the canonical TE2 data root. Its target manifest includes `git` and the
native Node/npm mapping. Both targets share receipts, atomic current-release
activation, rollback, and removal.

Repository scripts are developer/release construction tooling and may build the
public installer and target archives. They are not copied into an ordinary
install or exposed as user installation entrypoints; users see them only in a
cloned or editable source checkout.

## Source Installs And Running The Framework

For a source checkout:

```bash
python -m venv .venv
. .venv/bin/activate
python -m pip install -e .
te2
```

Source/editable startup builds and caches both the Rust framework and Code TE2
worker for the local architecture (not only x86-64). Install Rust/Cargo and the
platform's compiler and Python development libraries first. This source-build
route is separate from the release installer's supported prebuilt targets.
The framework and native app workers share one manifest-driven build/cache flow;
Code TE2 declares its worker in `app/apps/code_te2/native_build.json`. APK and
CLI launches reuse the same source/profile/platform build rather than generating
different keys from inherited compiler environment variables. The framework's
existing cache identity is preserved; Python-linked workers also verify a runtime
ABI receipt before reuse.

On a fresh editable checkout, Code TE2 runs its Python domain interpreted inside
the native Rust worker until a mypyc snapshot is built and activated. It keeps
the same native networking and framework pipe; no alternate Python server is
launched. To build the optimized domain, from the checkout root and the same
Python environment used to launch TE2:

```bash
python -m pip install 'mypy==2.3.0' 'setuptools==84.0.0'
python -B app/apps/code_te2/build_mypyc.py --jobs 4
```

Install working `ccache` for compiler reuse. If it is missing or cannot run, the
script prints the diagnostic and automatically builds without it; `--no-cache`
also bypasses it deliberately. Exact verified source/toolchain snapshot matches
are reused without compilation. Check the selected domain with:

```bash
python -B app/apps/code_te2/build_mypyc.py --status
```

Reduce `--jobs` on memory-constrained devices. The script builds, validates and
activates a snapshot; it does not restart running workers. Restart your framework
after the first activation so bootstrap selects it. Subsequent source changes to
compiled modules need a new build and worker activation. See the
[native worker build guide](framework/native_editor_worker/README.md#cached-build-and-retention-workflow-current-developer-behavior)
for artifact paths and cache details. A broken or explicitly selected snapshot
is not silently bypassed; packaged releases always require their validated
compiled payload.

If the automatic `.codex-scratch/mypyc-active` link points to a snapshot that
has been deleted, editable startup also runs interpreted; it leaves the link
untouched. Present-but-broken snapshots and explicit `CODE_TE2_MYPYC_DIR` paths
still fail clearly. To deliberately skip mypyc for an editable framework launch,
even when a compiled snapshot exists:

```bash
CODE_TE2_FORCE_INTERPRETED=1 te2
```

This overrides the domain selection only, retaining the same Rust worker and
Python ABI. It does not rebuild/delete snapshots or change an already running
worker. Omit the flag on the next framework launch to resume normal selection.
Packaged installs reject this editable-only override.

For a package install directly from Git:

```bash
python -m pip install "te2 @ git+https://github.com/mrsurge/termux-extensions-2.git"
te2
```

On supported Linux desktops, the same source/Git install can build and register
the Electron client in the current Python environment:

```bash
te2 desktop install
te2-desktop
```

`te2 desktop status`, `repair`, and `uninstall` inspect, rebuild, or remove the
fingerprinted user-local runtime and receipt-owned XDG integration. The build
requires at least 3 GiB of free disk space; a matching validated runtime is
reused without rebuilding.

Open `http://127.0.0.1:8089`. TE2 binds to localhost by default. Use
`te2 --broadcast all` only when unrestricted network access is intentional.
Prefer a narrower source or interface policy:

```bash
# Machine-readable names, addresses, prefixes, and networks.
te2 --list-interfaces

# Admit traffic whose destination is an address owned by this interface.
# This works for ordinary LAN adapters and /32 VPN adapters such as Tailscale.
te2 --broadcast tailscale0

# Admit only one client address or a client subnet.
te2 --broadcast 100.91.80.45
te2 --broadcast 100.64.0.0/10

# Mixed IPv4/IPv6 selectors are supported.
te2 --broadcast 192.168.1.0/24 fd7a:115c:a1e0::/48
```

Every filtered mode continues to admit loopback. The launcher resolves the
selectors once, opens only the required IPv4/IPv6 wildcard listeners, and
enforces the same policy before HTTP, SSE, raw WebSocket, or Socket.IO routing.
Framework-owned subprocesses continue to receive a loopback
`TE_FRAMEWORK_URL`, even when public listeners use wildcard addresses.

`--host <exact-ip>` remains an advanced bind override. A non-loopback exact
host binds that address plus a private same-family loopback listener; wildcard
host overrides allow all clients. Invalid selectors and interfaces without a
usable IP address fail before the framework binds any socket.

The launcher builds an optimized release server by default; pass `--debug` only
for an unoptimized development server. Cargo incremental artifacts live under
`$TE2_CACHE_HOME/framework/build/cargo-target`, where `$TE2_CACHE_HOME` means
the resolved canonical root described below. Final-binary publication is
locked and atomic, and only the selected validated fingerprint is retained.

Launcher overrides use the canonical `TE2_SERVER_*` namespace:
`TE2_SERVER_HOST`, `TE2_SERVER_PORT`, `TE2_SERVER_CACHE_DIR`,
`TE2_SERVER_BIN`, `TE2_SERVER_CARGO_MANIFEST`, `TE2_SERVER_DEBUG`,
`TE2_SERVER_FORCE_BUILD`, `TE2_SERVER_NO_BUILD_CACHE`, and
`TE2_SERVER_DISABLE_FERROUS_FRAMEWORK`. Bootstrap-to-server values use the same
namespace for bind hosts, internal host, network policy, project/app roots, and
Cargo target selection. The private Python sidecar uses
`TE2_RUNTIME_BRIDGE_HOST`, `TE2_RUNTIME_BRIDGE_PORT`, and
`TE2_RUNTIME_BRIDGE_URL`. Experimental-name environment variables are not read
as compatibility aliases. `TE_PORT` and `TE_FRAMEWORK_URL` remain the stable
cross-component framework contracts.

TE2 path overrides (`TE2_CACHE_HOME`, `TE2_DATA_HOME`, `TE2_CONFIG_HOME`, and
`TE2_RUNTIME_HOME`) name final TE2 roots. Without them, TE2 uses XDG bases when
available, normal `$HOME` fallbacks for cache/data/config, and a protected
runtime directory under `$TMPDIR` or Termux `$PREFIX/tmp`. Normal startup never
uses an old root as a fallback for these migrated caches. Durable framework and
Code TE2 store cutovers are tracked separately.

### Separate Configuration And Test Environments

To try a release or keep a separate configuration without mixing it with your
normal TE2 state, launch from a subshell with explicit roots. This works on
Linux and Termux; choose any absolute directory for `state`:

```bash
(
  state="$HOME/.cache/te2-test"

  export TE2_CONFIG_HOME="$state/config"
  export TE2_DATA_HOME="$state/data"
  export TE2_CACHE_HOME="$state/cache"
  export TE2_RUNTIME_HOME="$state/runtime"

  export XDG_CONFIG_HOME="$state/xdg/config"
  export XDG_DATA_HOME="$state/xdg/data"
  export XDG_CACHE_HOME="$state/xdg/cache"
  export XDG_RUNTIME_DIR="$state/xdg/runtime"

  export FRAMEWORK_SHELLS_BASE_DIR="$state/fws"

  mkdir -p "$TE2_RUNTIME_HOME" "$XDG_RUNTIME_DIR"
  chmod 700 "$TE2_RUNTIME_HOME" "$XDG_RUNTIME_DIR"
  te2 --host 127.0.0.1 --port 18089
)
```

Open `http://127.0.0.1:18089`. Use the `te2` executable from the environment you
want to test (activate its virtual environment first, if applicable).
`TE2_*_HOME` values are final roots, with no extra `/te2` appended. The XDG
overrides cover components using standard XDG locations, while
`FRAMEWORK_SHELLS_BASE_DIR` separates shell runtime records and logs. The
subshell keeps these overrides out of subsequent launches; omit them to use
your normal roots again. This separates application state, not filesystem
access: opening and saving a project still operates on its real files.

### Launcher Commands And Runtime Details

The first standalone Terminal launch installs its locked production Node
dependencies under `$TE2_DATA_HOME/node_runtime/terminal` (normally
`~/.local/share/te2/node_runtime/terminal` after root resolution). The runtime
is keyed by the lockfile, platform, architecture, and Node ABI, so Python
package installs do not depend on a source-checkout `node_modules` tree.

Useful launcher commands:

```bash
te2 --build-only
te2 --debug
te2 --print-command
te2 --memory-profile "$HOME/.cache/te2-memory-profile"
te2 console list-workers
te2 migrate-legacy-roots          # write-free report
te2 migrate-legacy-roots --json   # write-free structured report
```

`--memory-profile` is an explicit desktop diagnostic mode. It requires a
separately installed Heaptrack, uses an optimized symbolized Rust profile, and
enables explicit Python and Node heap snapshots. It is not a production
allocator mode. See
[the framework memory profiling guide](docs/apps/framework_memory_profiling/README.md)
before running it, especially when the active agent session is hosted by TE2.

Electron stores local launch policy separately at
`$TE2_CONFIG_HOME/desktop-local-framework.json`. When that file is absent,
Settings presents in-memory defaults and an unsaved `te2` PATH detection; the
Linux installer later seeds its exact private-venv and command paths. Source
smokes may still use the higher-priority absolute
`TE2_DESKTOP_TE2_EXECUTABLE` override. The versioned launch record owns the
command, optional venv, broadcast selectors, port, and bounded environment
overrides. An empty broadcast list stays loopback-only. Normal framework
traffic remains on HTTP/Socket.IO/WebSocket/SSE. The bootstrap's
`--stdio-control` mode is a desktop lifecycle channel: stdin accepts versioned
NDJSON control requests, inherited file descriptor 3 returns structured
responses/events, and stdout/stderr remain ordinary logs. Protocol v1 permits
only graceful shutdown; it is not an arbitrary command-execution interface.

Legacy-root recovery is deliberately opt-in. After reviewing the dry-run,
`te2 migrate-legacy-roots --apply` performs the versioned one-time migration
only while the framework is stopped. The allowlisted legacy source is
authoritative: matching canonical files are overwritten, while files that
exist only in a canonical destination tree are retained. Unknown or externally
owned content is reported and left untouched.

`te2-rust` is an alias for the same Rust launcher. `scripts/run_framework.sh`
is a source-checkout helper that also invokes the Rust launcher directly.

Code TE2 does not use a system, `PATH`, NVM, or environment-selected
code-server. Its Code Server mode always uses the pinned private runtime under
`$TE2_DATA_HOME/code_server/4.130.0` and routes process launch, VSIX/Open
VSX management, builtin-extension discovery, and WBA nid extraction through
that exact tree. The Languages & Extensions settings can switch the app to
Monaco language web workers instead; doing so stops the private runtime and
removes only its managed installation while preserving installed extensions.

## Build Code TE2 Frontend

Code TE2 serves generated bundles from `static/dist/`. After changing its
frontend source:

```bash
cd app/apps/code_te2
npm install
npm run typecheck
npm run build
```

The source entrypoints are `main.ts` for the host and
`monaco_editor/m_editor_app.ts` for the editor. Generated bundles are not the
source of truth.

## License

TE2 is available under the [PolyForm Noncommercial License 1.0.0](LICENSE).
If your planned use falls outside the permitted purposes, contact the
maintainer for separate permission. Third-party components retain their
own licenses. For earlier releases, see the license included with that release.

## App Model

Install a trusted local ZIP on a running TE2 framework:

```sh
te2 app install ./my-app.zip
te2 app install ./my-app.zip --framework-url http://server:8089
```

The CLI uploads the archive for preview before asking for confirmation. Use
`--yes` to skip that prompt. Unlike the CLI, the launcher picks files on the
selected server. Both check the preview digest before installing and neither
starts the app. To uninstall, close the app, then right-click or long-press
its launcher card and confirm Uninstall. TE2 moves the folder to
`_uninstalled/` under the user app root, including any files you added there.

Built-in and user-local apps share the same manifest model. An app may provide
frontend assets, an app-worker shellspec, backend routes, semantic readiness,
sidebar state, and proxy-wrapper configuration.

External applications do not need to be rewritten as TE2 internals. A thin
wrapper under `~/.local/share/te2/apps/<app_id>` can launch the real application
through Framework-Shells and expose it through TE2's proxy surface. The wrapped
application remains independently runnable; TE2 is its development harness,
not a hidden product dependency.

### Add A Second-Root App

A second-root app is a user-installed app outside TE2's built-in app tree.
Download the second-root app template ZIP from the
[release assets](https://github.com/mrsurge/termux-extensions-2/releases/latest).
Extract its `proxy_shell_wrapper`
directory to `~/.local/share/te2/apps/<your_app_id>` (or
`$TE2_DATA_HOME/apps/<your_app_id>` when overridden).

1. Give `manifest.json` a unique `id` and display name; set its proxy start and
   health paths to match your web app.
2. In `shellspec/app_worker.yaml`, replace the placeholder command with the
   app's real startup command, set `cwd` to its source directory, and match the
   listening port/environment and readiness check. Update the status label in
   `main.py` if desired.
3. Reload the app registry through TE2's MCP tools, then start/open the app.
   For a new app, create a normal standalone web server first; for an existing
   app, point the wrapper at it without moving its source into TE2.

There is no general app installer or build-automation command yet. With a
Codex conversation in ALS connected to TE2's MCP tools and integration
instructions, an agent can scaffold and validate the wrapper, run the app's
build steps, reload the registry, and launch it with your approval.

### ALS Extensions

ALS is extensible; Codex is the currently bundled provider. Copilot and OpenCode
extensions are planned, and UI-based extension installation is coming later.
Extensions can already be installed through the CLI:

```bash
als-rs extension install --path /path/to/extension --install-dependencies
# Or install a packaged extension:
als-rs extension install --zip /path/to/extension.zip
```

## Acknowledgements

TE2 depends on excellent independent open-source projects, including:

- [Cefrium](https://codeberg.org/cefrium/cef-android), which brings CEF to
  Android and powers TE2's Chromium-based Android client. Special thanks to its
  maintainer for the `0.7.1` iframe WebSocket and scheduling-latency fix.
- [Electron](https://www.electronjs.org/), whose Chromium and Node.js runtime
  powers TE2's Linux desktop shell.

## Repository Guidance

[Technical Deep Dive](docs/apps/code_te2/CODE_TE2.md) (for a technical deep dive in how one makes a code/editor dev platform
 with a python script and have it perform as good as a VS-Clone)

GeckoView remains the primary Android client. The isolated `android/cefrium`
application module evaluates the Cefrium CEF runtime without adding Chromium
resources or native libraries to Gecko builds; see
`android/cefrium/README.md` for its build and runtime contract.
