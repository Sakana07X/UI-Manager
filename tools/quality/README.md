# Public checkout gates

Do not publish the engineering checkout. The complete catalog, its sync lock,
local plans, agent workbooks and measurements are not public release inputs.
The public source file list here is a review boundary, not permission to publish.
Changing it requires reviewing every added path and its contents. No command
below pushes, updates the Git index, installs an app or configures a remote.

Use Windows x64, Node 24.20.0 with its bundled npm 11.19.0, Rust MSVC 1.100.0 with Clippy and the
Windows SDK, Python 3 with jsonschema 4.26.0 and Chrome/Edge. Prepare locked
npm and Cargo caches first. The package consumer also requires each locked npm
archive offline. Set PYTHON or UI_MANAGER_BROWSER if necessary.

- Engineering checkout: npm run check:checkout -- --inventory only checks the
  public projection. npm run check:checkout copies the reviewed files to a
  temporary workspace beneath target/quality, runs npm ci offline with install
  scripts disabled, then checks that copy. The scratch tree is removed even on
  test failure. This is not a physically separate checkout.
- Clean public source repository: npm ci --ignore-scripts, cargo fetch --locked,
  then npm run check:public. Use a disposable checkout; packaging jobs write
  build outputs inside target. Append -- --baseline for the shorter phase one
  run or -- gate-size-and-dedup for an individual job (see public-ci.yml).
- Maintainers keep the original catalog and lock checks with npm run
  schema:selfcheck and npm run test:sync. The public run substitutes exact
  icon-index and license digests plus synthetic policy tests. It does not audit
  the full catalog or run private benchmark/token replay.

On a prepared Windows build tree, npm run check:runtime tests the native dependency bundle in disposable scratch without creating or starting an installer. It checks a real type error and recovery with no Node on PATH, offline Vue compilation, CLI/MCP parity, absence of development bundlers and a 60 MB ceiling on packaged npm modules.

The standalone Clippy settings apply to the Rust workspace. biome.json only scopes an optional formatter to these review tools; no unpinned formatter is fetched or represented as a passing gate.

public-ci.yml is an inert review template for a separate public repository.
It is not a hosted result or branch rule. Verify runner/tool availability,
action pins, npm cache coverage and all four jobs on that repository before
enabling required checks. Before any publication obtain rights-holder approval
for project licensing, notices and distribution, named review owners, a working
private reporting channel, and an independent content and dependency review.
Testing a local unsigned package does not grant redistribution rights.
