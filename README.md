<h1 align="center">
  <img src="./docs/assets/ui-manager-logo.png" width="144" height="144" alt=""><br>
  UI-Manager
</h1>

<p align="center"><strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a></p>

<p align="center">
  <strong><a href="#quick-start">Quick start</a></strong> ·
  <strong><a href="#orders-demo">Orders demo</a></strong> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#install">Install</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#third-party-sources">Sources</a> ·
  <a href="#contributing">Contribute</a>
</p>

**UI-Manager** brings frontend planning methods and design ideas from Skills, articles, galleries, and open-source projects into one library organized around design questions. Start with the page you want to build, compare approaches, and apply your choices to a Vue 3 project.

You might find a dashboard layout in a Skill, a way to adapt tables for mobile in an article, and a palette in a gallery. By the time you build the page, it can be hard to remember when each idea works best. UI-Manager aims to keep that reasoning alongside the original source.

> **Local builds available.** This checkout contains the Vue demo, Rust CLI and MCP server, and Windows desktop app. A local installer is not a signed public release.

## Quick start

Pick a starting point based on what you want to do:

**I’m planning a page.** Start with the [orders demo](#orders-demo). The same data can call for different layouts depending on whether you’re checking sales or processing shipments. No installation required.

**I’m building a Vue app.** Jump to [layout and application code](#layout-and-application-code) to see which files should change when you move a toolbar and which code should stay untouched.

**I want to run the app.** Follow [Build from source](#build-from-source). Start with the orders demo or prepare a native Windows build.

## Orders demo

Suppose warehouse staff need to process a queue of orders. Moving the toolbar next to the table keeps the actions in view alongside the rows they affect.

<p align="center">
  <img src="./docs/assets/orders-layout.svg" width="880" alt="The toolbar in the dashed blue box moves from above the summary cards to just above the orders table.">
  <br>
  <sub>Before and after. The <code>toolbar</code> slot moves. The button keeps its permission check and click handler.</sub>
</p>

Here are three ways to arrange the same page.

| What someone needs to do | A layout to consider | Why it fits |
| --- | --- | --- |
| Check today’s business performance | Show order volume, revenue, and trends above the list | Spot a change in the totals before investigating individual orders |
| Process a queue of shipments | Keep filters, pending counts, and bulk actions near the list. Collapse secondary metrics. | Keep frequent actions in view alongside the data they affect |
| Look up an order on a phone | Show the order number, status, and primary action first. Put other fields in the detail view. | Identify the order quickly without scrolling sideways |

## What it does

In v0.1.2 the sidebar groups **Workspace**, **Page studio** and **Connect agent** under Workflow, **Design library** and **Private library & sources** under Assets, and **Settings & updates** under System.

- **Explore four galleries.** The component hub has two views: 20 live components built on Reka UI 2.12.0, each with interaction and keyboard guidance plus runnable source, and 22 original MIT widgets from UI Moments and Uiverse Galaxy that you can play with in place. Adjust examples in the centered, wide two-column live playground, where glass and non-glass materials and styles each open their own specimen with matching controls. Browse palettes, materials and wireframes, compare all 240 icons across four sets in the full-width, default-open comparison, or search 320 design references from 20 vetted sources. Sources, licenses and links to each source’s entries live in the single **Sources** catalog. The project’s inspiration kit stays within reach across all four galleries.
- **Arrange and annotate pages.** On desktop, Page studio fills the viewport with a page tree, canvas and inspector. Select a block on the canvas to edit it, or switch the inspector to Theme or Proposal. Check desktop, tablet and phone widths and attach notes to individual blocks. Save drafts locally without changing project files. Review the differences and confirm before syncing.
- **Keep styles consistent.** Use design tokens for colors, typography, spacing, and motion. Changing the primary button color in one place can update both the orders list and the detail page.
- **Check the rendered page.** The clean structure blueprint displays the layout without running project code or developer labels. For a live preview, start Vite with the preview adapter in a trusted copy. In a writable project, select a saved, non-imported page with preview enabled. Switch to **Live preview**, connect to the local Vite port and choose **Open separate window**. Select a block in that window to target a note in Page studio.
- **Reproduce a layout.** The `.ui-manager/lock.json` file records asset versions and content hashes. Teammates using the same inputs and tool versions should get identical layout files.

**Standard mode** covers project and page selection, briefs, layout review, notes, sync and undo. **Expert mode** adds the asset lock and its SHA-256, compiler version, diagnostics, page decisions in JSON and CLI checks, plus seed colors, contrast and token export in Page studio. Switching modes keeps the same permissions and confirmations.

**Connect agent** is a separate three-step wizard in both modes. Choose a connection method and tool, prepare a project Skill or select an MCP stdio configuration format, then copy the instructions or configuration. The scope step defaults to the whole project, with an optional single page. Nothing is sent automatically. Enable the single-project configuration in your client and verify the connection there.

Project Skills support monorepo layouts at both the app folder and a parent workspace folder (up to the repository root): Codex and DSH use `.agents/skills` or `.dsh/skills`, Claude Code uses `.claude/skills`, and OpenCode uses `.opencode/skills`. Native file and confirmation dialogs follow the app language, in Chinese or English only. Recent projects are kept across restarts and updates, so you can reopen a project from the project menu instead of starting from an empty workspace.

The workbench theme is independent of the project palette in the preview. Light and dark themes both offer the fixed monochrome **Swiss Ink** appearance, and scrolling stays inside the content area instead of appearing beside the window controls.

### Offline search and theme workshop

All 320 entries from 20 sources are available offline. Run `ui-manager knowledge search --query contrast --framework vue --json` to filter by framework, then `ui-manager knowledge get ID --json` with an ID from the results to read the guidance and attribution. MCP clients can use `knowledge_search` with the optional `framework` filter and `knowledge_get` with `assetId`.

Engine 0.4.0 ships one baseline preset, `workbench-slate`. In a writable project, choose **Synthesize Light/Dark** on any of the 25 UI UX Pro Max palettes under **Palettes, materials & wireframes**. The theme workshop uses five editable hex seeds to generate an 11-step OKLCH primary scale and two themes with 22 core roles each. Core text pairs meet WCAG AA (at least 4.5:1). You can add up to 16 paired light and dark colors in `extras`. Check their contrast for your intended use. Choose **Save & Apply to Draft**, then review and confirm sync to compile the custom roles as `--ui-<name>` in `tokens.css`.

Preview the same colors offline without writing files.

```sh
ui-manager palette synthesize --primary "#2563EB" --secondary "#3B82F6" --cta "#EA580C" --background "#F8FAFC" --text "#1E293B" --json
```

The desktop uses the `subtle` motion level. Its `--ui-spring-sm`, `--ui-spring-md` and `--ui-spring-lg` tokens resolve to 140, 180 and 240 ms. All three drop to zero under `prefers-reduced-motion: reduce`.

**Inspiration kit targets.** Choose Vue 3 for the full compiler and Nuxt integration, HTML for static pages and tokens, or Web for framework-independent CSS variables. Any web stack can use the offline guidance and `--ui-*` tokens. The React and Svelte compiler interfaces are reserved for planned implementations.

### Continue in a new conversation

Check which folder your client opens. For example, the workspace might be `outer` while the app containing `.ui-manager.json` is in `outer/repo`.

1. Open the app in UI-Manager. In **Connect agent**, choose **CLI + Skill** and your client. Preview installation in the app folder, or in a parent workspace folder up to the repository root when your client scans that level. Other sessions in that workspace may also discover the instructions.
2. Review the destination and both documents before confirming. For a parent workspace, the instructions include the relative app path, such as `./repo`. Keep `--workspace-dir` pointed at the verified absolute app path.
3. Start a new conversation in that workspace. Verify the suggested Skill’s source before asking for a read-only binding check. Installation does not refresh the client catalog, change global settings or send a message. Resolve any conflict with an existing copy before installing elsewhere.

If a higher Git root applies, the folder is out of scope or the correct entry is absent, do not keep copying upward. Ask: “Read resources/ui-manager/SKILL.md in the UI-Manager installation folder and check this app's about page binding, read only.” Supply the verified full path from **Connect agent** if needed. Replace `about` with the page ID. The command is `ui-manager binding status --workspace-dir <app-root> --page about --json`. Exit 0 means the read-only query completed. Check `status`: `bound` confirms only static structure on that page; `pending` includes invalid Vue syntax (`reason: syntax`) and unsupported constructs (`reason: unsupported`). For example, `issue: missing-end-tag` points to the opening tag when available. Optional `line` and `column` are one-based (UTF-16 columns). This does not update build records, pass the project gate or verify rendering. Editing and building require separate permission.

## How it works

```text
Planning Skills, design guides, community examples, open-source components
    ↓ Group by use case and keep the source and trade-offs
Design library → Compare approaches → Choose layout, styles, and components
    ↓ Save to the project
.ui-manager.json + .ui-manager/lock.json
    ↓ Compile
Generated layouts in src/ui-gen/ + existing behavior in src/views/
    ↓
Preview in Vite and review in Git
```

### Layout and application code

To move `toolbar` below the summary cards, reorder the blocks in the page definition and rebuild. The layout determines where the toolbar goes. The Vue view decides who can see the button and what happens on click.

```vue
<!-- OrdersView.vue · This code stays the same when the toolbar moves. -->
<OrdersLayout>
  <template #toolbar>
    <UiButton v-if="canCreateOrder" @click="openCreateOrder">
      New order
    </UiButton>
  </template>
</OrdersLayout>
```

In the Git diff, you should see the new order in `.ui-manager.json` and the layout files under `src/ui-gen/`. The view in `src/views/OrdersView.vue` should be unchanged. Preview the page with and without permission to create orders. Only authorized users should see the button, and it should still open the same drawer.

### Working with AI coding tools

Your layout and style choices live in your project. AI coding tools with command-line access or support for the Model Context Protocol (MCP) can request the current page’s slots, component paths, and design tokens. A new chat or a different assistant can pick up the same design without needing every original reference in the conversation.

For example, when you ask for an export action, the assistant can look up `toolbar` and the project’s existing button component, then connect the export permission and API in your Vue view. The compiler generates the layout, and the checker flags broken slot bindings.

To review a specific structure after choosing a scenario, run `ui-manager context --page home --brief "Show product benefits" --scenario uupm-scenario-3 --layout uupm-layout-31 --json` in the app root. Replace `home` with a saved page ID. MCP `context` and the JSON input to `studio propose` for new pages use `layoutId`. The layout must match the scenario and cannot be combined with `priority`. Incompatible pages keep the reference only. Review and choose the layout separately in Page studio.

## Install

For a local Windows x64 build, start with the [source instructions](#build-from-source). The desktop app requires WebView2. You can run the prepared app without installing it. See [Windows builds and verification](./tools/windows/README.md) for packaging, limitations and isolated installation tests.

## Third-party sources

A design Skill can suggest layouts and color palettes. A guide can explain when to use them. An open-source project can show how an interaction works. UI-Manager will organize those contributions into design guidance, page templates, review checks, and optional assets, with links back to the authors’ original work.

**Earlier review registered 35 sources, with 22 candidates and 13 reference-only or excluded. The repository now provides 20 vetted source projections (320 design references, including `emil-design-skills`) and four icon snapshots.** Each design source records its pinned commit, author, and license; each icon snapshot records its version, author, and license. The actual distributed contents and required notices are listed in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) and the notices shipped with each source. The table below lists examples from the library.

| Category | Examples in the library | Questions they can help answer |
| --- | --- | --- |
| Design planning and inspiration | [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Which combinations of layout, color, and typography suit different uses? |
| Frontend guidance | [Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance) | Which native browser features help with responsive layouts and popovers? |
| Accessible components | [Reka UI](https://github.com/unovue/reka-ui) | How should comboboxes, menus, and tabs work with a keyboard? |
| Motion | [Motion for Vue](https://github.com/motiondivision/motion-vue) | How can a drawer follow a drag gesture and stop when interrupted? |
| Icons | [Lucide](https://github.com/lucide-icons/lucide), [Tabler Icons](https://github.com/tabler/tabler-icons), [Phosphor](https://github.com/phosphor-icons/core), [Heroicons](https://github.com/tailwindlabs/heroicons) | Which set has the right stroke weight and visual style for this page? |
| Community examples | [Uiverse Galaxy](https://github.com/uiverse-io/galaxy) | What kinds of feedback work for buttons, switches, and loading states? |

Before including an asset, we’ll check its file or package version, author, source URL, and license for permission to modify and redistribute it. Fonts, images, and templates can have different terms from the code in the same repository. Reference-only material, restricted templates, and assets with unclear permissions stay out of releases. Privately imported assets stay local unless you choose to share them.

## Technology stack

| Area | Technology | Role |
| --- | --- | --- |
| Desktop app | Tauri 2, Vue 3.5 | Layout editing, asset browsing, and structure preview on Windows x64 |
| Core engine | Rust | Parse page structures, calculate design tokens, validate references, and generate layouts |
| Vue compiler and preview | TypeScript, `@vue/compiler-sfc`, Lightning CSS, Vite | Compile Vue single-file components and styles, check slot bindings, and refresh the local preview |
| Local storage and search | SQLite, FTS5 | Find components, icons, page templates, and motion presets by English or Chinese names |
| Project format | JSON, JSON Schema | Describe pages, themes, and asset dependencies and validate their structure |

Windows x64 is the desktop app’s target platform. Generated Vue pages target mobile, tablet, and desktop browsers. Compilation and preview use the project’s own Node.js and Vite environment.

## Build from source

Run the following commands in PowerShell from a complete source checkout on Windows x64.

### Prerequisites

- Node.js 24 with npm, Rust MSVC with Cargo and Python 3 with `jsonschema >= 4.18` for the schema tests. Set `PYTHON` to the interpreter path if `py -3` is unavailable.
- Follow the [Tauri 2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/). Install Microsoft C++ Build Tools with the **Desktop development with C++** workload and a Windows SDK. Confirm that the Microsoft Edge WebView2 Runtime is installed.

Check your tools in PowerShell. The `host` reported by `rustc -vV` should be `x86_64-pc-windows-msvc`.

```powershell
node --version
npm --version
rustc -vV
cargo --version
```

<details>
<summary>Dependencies, tests, demo and packaging</summary>

### Get the source and install dependencies

The baseline builds the Vue compiler and checks assets, schemas, recipes, Vue types and Rust core tests. It does not include benchmarks, browser tests or installer verification. Fetch the locked dependencies before running the offline Rust tests.

```powershell
npm ci
cargo fetch --locked
npm run phase1:check
cargo test --workspace --locked --offline
```

### Try the Vue demo or build the CLI and MCP server

Run `npm run demo:vue` for the orders page. To build both local tools instead:

```powershell
cargo build --locked --offline --release -p ui-manager-cli -p ui-manager-mcp
.\target\release\ui-manager.exe --version
```

Keep both binaries in the checkout so they can resolve the registry and compiler. For [stdio setup](./crates/ui-manager-mcp/README.md), use the full path to `target/release/ui-manager-mcp.exe`, not the CLI. Register only trusted project directories.

### Run and package the desktop app

Windows packaging requires official Node.js 24.20.0 x64, 7-Zip, a Chromium browser and populated [build caches](./tools/windows/README.md). The native host has its own Cargo lock.

```powershell
cargo fetch --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
npm run desktop:dev
```

Open `target/desktop-native/work/windows-stage-dev/app/ui-manager-desktop.exe`. For a local NSIS build instead, run:

```powershell
npm run desktop:build
```

This prepares `target/windows/UI-Manager_0.1.2_x64-setup.exe` without installing it. To verify the packaged stdio server, run `npm run phase4:test:mcp -- <APP_DIR>`, replacing `<APP_DIR>` with the preview’s `target/desktop-native/work/windows-stage-dev/app` folder. The check requires the sibling MCP executable and uses an isolated copy of the sample.

</details>

## FAQ

<details>
<summary><strong>Do I need to install every referenced Skill?</strong></summary>

No. You can consult design guidance and its sources without installing each upstream Skill. If a component needs an extra runtime dependency, you can decide whether to add it to your project.

</details>

<details>
<summary><strong>Why is <code>package.json</code> missing from the ZIP?</strong></summary>

Check that you extracted the source tree, not a documentation archive. Its root contains `package.json`, `package-lock.json`, `Cargo.toml` and `Cargo.lock`.

</details>

<details>
<summary><strong>Do I need Rust and C++ tools to use the desktop app?</strong></summary>

Those tools are for building from source. A packaged desktop installer won’t require a local compiler. Compiling or previewing your own Vue project still requires its Node.js environment and dependencies.

</details>

<details>
<summary><strong>Why does page review show a wireframe?</strong></summary>

Page studio starts with a structure blueprint and leaves your Vue app stopped. For a rendered page, follow the [live preview instructions](#what-it-does). Imported pages and new draft pages only support the blueprint. The orders demo is a separate source example available via `npm run demo:vue`.

</details>

## Contributing

Recommend a frontend planning Skill, design article, gallery, or open-source project you use. Include the original link and the design question it helped you answer. If two sources gave different advice, we’d love to hear what influenced your choice.

[General contribution guide](./CONTRIBUTING.md#english) · [Contributing with an agent](./CONTRIBUTING-AGENT.md#english)

## License and attribution

The intended license for the UI-Manager engine and original design specifications is the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). Third-party code, icons, and other assets retain their own licenses.

For example, [Lucide’s license page](https://lucide.dev/license) includes the ISC license and an MIT notice for specific icons derived from Feather. Each release will identify the sources, authors, and licenses of bundled assets in `THIRD_PARTY_NOTICES.md` and include the required license texts, copyright notices, and descriptions of changes.
