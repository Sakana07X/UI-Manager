# Local Windows package rehearsal

Use Node 24, the locked workspace dependencies and a Windows x64 Rust toolchain. These commands do not publish, install a system product, fetch a remote release, or create a production signing key.

- `npm run pack:local` builds the local candidate, with a verified offline source catalog. `npm run test:pack` checks the current candidate or builds it if absent.
- `npm run pack:phase4` and `npm run test:pack:phase4` use an independent `target/packages/phase4` tree and produce the trusted companion dependency set for the native host. Do not substitute `pack:local` for these commands when preserving an earlier candidate.
- `node tools/packager/install.mjs --phase4` refreshes the companion dependencies only, from the candidate and the local npm cache. The generated runtime has no workspace links. Retain licenses, including files in the installed modules, and the runtime inventory. The two supplementary licenses here are from the official [saxes 6.0.0](https://raw.githubusercontent.com/lddubeau/saxes/v6.0.0/LICENSE) and [Vue devtools 6.6.4](https://raw.githubusercontent.com/vuejs/vue-devtools/v6.6.4/LICENSE) tags. The native runtime does not ship a Vite server, Vue development plugin or Rolldown. It retains only the pinned Vite client declarations and license. The full consumer test still installs the bundler. TypeScript, vue-tsc and Lightning CSS remain because the offline Vue compiler and type checks import them directly.

## Layout

Paths below are relative to the chosen output tree.

- `local/`: test-signed manifest, detached signature, inspection-only public key (PEM and raw hex), gzip-compressed USTAR asset archive, Windows CLI test binary and two npm tarballs. This directory is **not** a production installer. The private key is never serialized. Input admission starts from the verifier's compile-time key, not a neighboring PEM file.
- `portable/`: conventional release-profile `ui-manager.exe` and `ui-manager-mcp.exe` **without** a test key, the runtime contract, verified icons, one reviewed design catalog (extended.json), its source-specific licenses and notices, and fixed companion modules. Baseline catalog, source manifests and review evidence stay out of release files. Existing signed gallery or baseline installations are verified for forward migration only; rollback cannot reactivate their retired payloads. No personal data directory, project overrides, development tools or user configuration. HTML operations use Rust directly. For Vue the production-shaped test host combines these files with `runtime/node_modules` and a trusted Node 24 executable in `bin/node.exe`. A desktop host never resolves Node through PATH. Keep the two executables and their Rust dependency notices together. For local stdio clients use the absolute `ui-manager-mcp.exe` path and `--workspace-dir` followed by the absolute approved project path. Neither tool registers a client, changes PATH, or starts automatically. The separate test-only CLI update does not replace the MCP executable.
- `runtime/`: separately installed dependencies; it is not part of the versioned asset tree. The runtime's npm metadata and dependency notices are not an application update signature.
- `consumer-*/`: a neutral new project and a desktop test copy removed after the child process exits. Each receives explicit, offline, script-disabled npm installations of the packed targets. All mandatory dependency resolutions and Vite module paths must be inside that fixture. The test runs in a scoped subdirectory, not a physically separate computer or checkout.

## Admission and rollback

The test binary requires both an explicitly selected test data home and a matching marker created by the harness. Normal binaries reject fixture updates. The local-only protocol is `update --offline ABSOLUTE_DIRECTORY` or `update --mirror ABSOLUTE_DIRECTORY`, optionally `--channel beta`; a mirror means a mounted copy, not an HTTP URL. Both paths verify the Ed25519 signature over the exact manifest bytes before consuming file metadata, then verify all artifacts. Only regular, allowlisted USTAR entries are accepted. The staged tree, notices and search index are checked before an atomic pointer change. `--stage` leaves the prior selection active. `update --rollback` verifies the previous tree again. New projects record a selected core version in their lock; existing locked projects are not silently upgraded.

`--cli` addresses only the isolated test home’s CLI copy. A separate process verifies the candidate bytes, retains the old executable and runs the new executable's version self-check. Failed checks restore the old copy. An explicit rollback is available while the backup exists. The harness never terminates an editor or replaces the invoking executable. This does not implement production trust provisioning, Windows code signing, live network delivery or automatic system restarts.

For a packaged Vue consumer, use `@ui-manager/target-vue3` and the `@ui-manager/target-vue3/plugin` export only as development dependencies. Runtime components and `@ui-manager/components/style.css` come from the separately packed component library. The generated starter builds without the development plugin. Regenerate layouts from the brief; do not edit compiler-owned files.

## Scoped desktop and CLI integration

The native host calls `commands::dispatch_at(workspace, data_home, operation, &args)` with a user-selected workspace and a separate state location. For the visual editor, pass an object under `payload`. The local CLI equivalent reads the object itself on stdin:

```powershell
'{}' | ui-manager studio read --workspace-dir . --stdin --json
```

Preview first; apply and undo require the exact current review and a deliberate approval. Reading or saving a preset never authorizes an apply. To select an imported palette, inspect one `context --page <id> --asset <palette-id>` response. After reviewing the desired change, set the project's palette preset and run `build --refresh` to accept the corresponding lock change. Ordinary builds leave pinned dependencies unchanged.
