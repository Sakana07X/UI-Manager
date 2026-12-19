# Windows x64 desktop

This host packages the Vue build, the upstream design library, a
fixed local compiler, and the portable CLI and MCP stdio binaries. It does not require a Vite server
at run time. The native host has a separate Cargo lock and uses Tauri 2.13.0,
tauri-build 2.8.0 and tauri-plugin-updater 2.14.1.

## Build and check

Use Windows x64, the MSVC Rust toolchain (including the Windows SDK), WebView2,
7-Zip in its default location, and official Node.js v24.20.0 x64. Install the
workspace dependencies first and populate the Cargo and npm caches; assembly
uses locked, offline Rust packages. Source builds do not depend on a global
Tauri CLI or a system NSIS installation.

Use the same Node executable for the Windows checks and packaging. This release
includes the [Windows shutdown fix](https://github.com/nodejs/node/pull/61999).
The [official x64 ZIP](https://nodejs.org/dist/v24.20.0/node-v24.20.0-win-x64.zip)
has SHA-256 `6cac9ffbca8f6a47091e4b5c772e0606049c3871cb67d900c0cedde630e545ba`.
A private tool directory first on the build process's PATH is sufficient; no
system installation is necessary. Verify both the archive and the extracted
`node.exe` against the official checksums, and check the executable signature
before use. A child-process error remains a failure, even after JSON output.

- `npm run desktop:build` prepares the layout, source catalog and runtime,
  builds the desktop binary, runs the official Tauri CLI 2.13.1
  `bundle --ci --bundles nsis` command for a per-user setup executable, and
  verifies the payload and an offline updater signature. It does not install.
- `npm run desktop:dev` prepares the same native directory without making
  an installer. Start its `app/ui-manager-desktop.exe` manually for a native
  preview. `npm run dev:desktop` is the separate Vite browser preview.
- `npm run desktop:test` prepares the same assets, then builds a separate test
  harness against copies under `target/`. It checks the restricted Tauri IPC,
  project workflows, bounded activity and updater. Only the harness receives a
  temporary desktop project for testing. No preview server is required.
- `node tools/windows/build.mjs --prepared` or `npm run desktop:test -- --prepared` skips generation and requires fresh desktop and standalone `npm run pack:phase4` outputs. For a
  local two-version test only, append `--fixture-a` to build 0.1.1 instead of
  0.1.2. Rebuild from clean, approved inputs before release.

The build verifies `ui-manager-mcp.exe` in the assembled directory by launching
a temporary stdio session against a copied repository-only test project. It checks the
declared tool list, workspace scoping, CLI parity, a missing slot and its repair.
No external client configuration or credentials are read or written. Recheck with
`npm run phase4:test:mcp -- target/desktop-native/work/windows-stage-dev/app`
after building the local preview. The portable pair alone supports the discovery and parity
subset; Vue checks require the bundled compiler and runtime.

## Output and recovery

The verified setup file is `target/windows/UI-Manager_0.1.2_x64-setup.exe`.
Only an explicit `--fixture-a` build produces the corresponding 0.1.1 file.
A new installer replaces that version by a same-volume rename **after** the
archive, extracted hashes and offline signature checks. The versioned digest
receipt lives under `target/desktop-native/work/`. If a previous file is
unrecognized or was changed by hand, move it aside first. A locked EXE is not
removed. The next build can reconcile an interrupted receipt update.

A local Windows lock serializes builds, previews and tests. Their fixed scratch
folders live under `target/desktop-native/work/`; installer and test scratch
are removed on success or handled failure. A preview stays at
`windows-stage-dev/app/ui-manager-desktop.exe` there. Close it before rebuilding;
if you edited its files, move the preview directory aside. After a hard stop,
one marked scratch directory can be preserved as `interrupted`. Inspect and
move it aside before another recovery. Existing historical stages are not
cleaned. Run `node --test tools/windows/output.test.mjs` for a standalone
lifecycle check using inert test bytes in an isolated directory.

The build wrapper verifies the pinned Tauri 2.13.1 per-user NSIS template,
applies a temporary language-only patch before bundling, then removes that
template. A template hash or structure change fails the build. Use the wrapper,
not a standalone Tauri invocation. At each launch, the installer and uninstaller
read the current Windows display language (`GetUserDefaultUILanguage`).
Only 2052 (zh-CN) and 4100 (zh-SG) select Simplified Chinese. Every other
or unavailable value selects English. There is no language prompt or saved
wizard language; the desktop app's language preference is independent.
With the offline cache ready, run `node --test tools/windows/wizard.test.mjs`
for isolated bundle inspection and a no-install language probe. This does
not execute the installer or uninstaller.

Tauri patches the main
executable’s bundle marker from `UNK` to `NSS`. Verification permits only
that change and checks every expected payload digest before publishing the
byte-identical setup file. Extraction must match the manifest exactly after
accounting for the uninstaller and five NSIS helper files. Bundling acceptance
projects or a simulated adapter fails verification. A normal installer is **unsigned**:
offline test signatures are not Authenticode or production signing. The desktop
update feed remains unconfigured. The fixture uses Tauri's offline metadata
restore and verification, not an HTTP request, download, or install. Its
private key is never persisted. The test also rejects changed bytes and a
changed announced version.

The first build can fetch the exact Node license, Tauri-pinned NSIS 3.13
archive, nsis_tauri_utils 0.6.1 and the official Windows x64 CLI packages
into `target/windows-cache/`. The Tauri CLI is verified against pinned npm
ECDSA signatures and SHA-512 hashes. The bundler uses an isolated local tool
cache. The additional `THIRD_PARTY_NSIS.txt` notice covers the NSIS compiler
distribution and Tauri NSIS plugin. See [Tauri bundle](https://v2.tauri.app/reference/cli/#bundle).
WebView2 installation mode is `skip`: WebView2 must already be installed.
The installer does not download or provision it.
The Node executable must match the [official published checksum](https://nodejs.org/dist/v24.20.0/SHASUMS256.txt)
and carry a valid OpenJS Foundation signature. See [Tauri's Windows packaging
guide](https://v2.tauri.app/distribute/windows-installer/). The application
includes the Node license and checksum, npm inventory and dependency licenses,
Rust crate notices, asset notices and icon attribution. Supplemental texts for
crates without independent license files are indexed in `licenses/sources.json`.

## Native boundary

Only the local main window can access the declared commands. There are no
filesystem, URL-opening, generic process, updater-install or remote-origin
permissions for the frontend.

- `project_choose` opens the native Windows folder picker for a local Vue 3
  project. The webview cannot supply a filesystem path. Selection is for the
  current session only; a new session starts with no workspace.
- `project_setup` requires a current review and native confirmation. The desktop
  preview includes the brief (`.ui-manager.json`), version lock (`.ui-manager/lock.json`),
  layout manifest (`.ui-manager/generated.json`) and initial files under
  `src/ui-gen/`. It does not run project scripts or insert slots into business views.
- For an existing managed project without an initial layout, use **Generate
  initial layout** in the workspace. `preview_initial_layout` lists proposed
  outputs without writing. `confirm_initial_layout` requires the current
  review and native confirmation. Conflicting outputs are not overwritten.
  Checking the workspace or simply opening it never creates a missing baseline.
  A successful baseline check does not mean business views are bound.
- `workspace_doctor` checks the selected workspace. Writability is a permission
  hint, not an attempted write. CLI presence is not a client handshake.
- `project_mcp` requires a ready project, an explicit click and native approval.
  It verifies the packaged server before revealing the actual project-specific
  command and arguments for manual JSON or TOML configuration. It does not
  launch a server, edit clients or report a handshake.
- `desktop_status` returns the project summary or null, version, updater status
  and at most eight operation summaries. Unknown token usage stays null.
- `studio` supports read, preview, apply, undo and save. Applying or undoing
  requires a matching review. `project_review` scopes context, pull and add to
  actual project pages. Writes require native confirmation for that project.

The host identifier is `local.ui-manager.desktop`. Project registration and
history persist in the same data root as the CLI (`UI_MANAGER_HOME`, or
`%LOCALAPPDATA%\UI-Manager-Data` by default), separately from session selection.
The installer does not bundle or initialize sample projects; older user-edited
samples are not removed. No preview listener is started.
Frontend preferences are origin-scoped. No real client profiles are edited.

## Isolated lifecycle still required

Use a disposable Windows 11 x64 machine with WebView2. Transfer only the
verified installers and compare their hashes. For normal testing use 0.1.2.
For upgrade testing start with 0.1.1. Both are builds of the same application
(`UI Manager`, identifier `local.ui-manager.desktop`), not parallel installs.
The default per-user folder is `%LOCALAPPDATA%\UI Manager`. The stock template
permits downgrades.

On the test machine install A, start it, exercise diagnostics, review and
Studio, then save a preference. Close A and run B manually. Verify its
version, shortcut, per-user uninstall entry and preservation of preferences,
edits and reviews. Close B, use the older installer to test a deliberate
downgrade, then uninstall and check removal of application files and
registration. Do not elect to remove application data if testing retention.
Neither static extraction nor offline signature tests substitute for this
lifecycle, a live updater, or production signing.
