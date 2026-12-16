# UI-Manager MCP

Run `cargo build --locked --offline --workspace` from the source checkout after installing the pinned dependencies and building the Vue companion with `npm run build:vue`. Use a trusted checkout and local project directories. A project must have a regular `.ui-manager.json` file.

## Default: stdio

    ui-manager-mcp --workspace-dir <absolute-project-path> [--workspace-dir <another-absolute-project-path>]

Each argument grants access to exactly one project. It does not grant a parent, sibling or nested project. Use the same absolute spelling in each call's `workspaceDir`. The server rechecks canonical identity and rejects linked directories. No workspace is inferred from the process directory or accepted from a client-supplied root list. Registering a project permits both reads and managed writes. Do not expose untrusted projects or run concurrent file mutations against the same tree.

Send one UTF-8 JSON-RPC message per line (maximum 1 MiB). Start with `initialize` including `protocolVersion`, `capabilities` and `clientInfo`, then `notifications/initialized`, then `tools/list` and `tools/call`. No progress text is written to stdout. Supported versions: 2025-11-25, 2025-06-18, 2025-03-26 and, over stdio only, 2024-11-05. This server offers tools, not resources or arbitrary command execution.

| Tool | Purpose |
| --- | --- |
| context | Read one page using `pageId`. Optionally choose one: `query` for design guidance, `assetId` for one asset, or `task` + `since` for a delta. |
| compose | Preview a page using `pageId`, optional `recipeId` and `query`. No project files are changed. |
| build | Regenerate managed output and manifest. Omit `refresh` unless explicitly accepting a reviewed asset-lock update. |
| check | Validate a scope. Optional `all`, `file`, `diff` or explicit `fix` for supported repairs. |
| knowledge_search | Search the offline design catalog by `query` (up to 256 UTF-8 bytes). Filter by `source`, `kind` or `framework`. |
| knowledge_get | Read a catalog entry by `assetId`, including guidance and attribution. |
| icon_search | Search enabled icons with `query`. |
| motion_get | Read a motion by `assetId`. |
| review_pull | Read open notes, optionally by `pageId`. |
| review_resolve | Resolve one `reviewId` at a checked `revision`; optionally supply `receipt`. |

Both knowledge tools require a registered `workspaceDir`. They use the project language unless you supply `lang` (`zh` or `en`). Search returns five entries by default. Set `limit` from 1 to 20 and repeat the same inputs with the returned `cursor` for another page. Use `web` for general guidance, `vue`, `react` or `svelte` for general and matching framework guidance, and `css` for styling, layout, materials and motion. A brief with no scenario matches may include up to five `relatedGuidance` references while awaiting input.

For design guidance with `context`, send a short local `query` (up to 256 UTF-8 bytes), optionally `lang` (`zh` or `en`) and `limit` (1–5, default 2). To continue, repeat the same inputs with the returned `task` and `cursor`. To read one result, replace the query and pagination fields with its `assetId`. Retired built-in cards return `ASSET_REMOVED` rather than substitute content. Ordinary page reads do not include search results.

For a read-only proposal on a saved page, use `brief` (single line, up to 1024 UTF-8 bytes) instead of `query`, `assetId`, `since` or pagination. Omit `scenario` to compare up to three matching `candidates`, each with a stable `scenarioId`, tradeoffs and source evidence. No match means more information is needed. Even a single match requires a choice. Repeat with the user's chosen ID in `scenario`. Pass either `priority` for an existing main block to suggest moving its row first, or `layoutId` for a reviewed layout mapped to that scenario (e.g. `uupm-layout-31` with `uupm-scenario-3`). An incompatible page keeps the reference without changing its slots. Any `layoutOption` is a separate choice, not an applied edit. Review the proposal and any layout difference in Studio before applying changes.

The complete input schemas are returned by `tools/list`. From protocol 2025-06-18, `structuredContent` contains the command JSON and `content[0].text` gives a brief status. Earlier clients receive the full JSON text instead. Invalid calls return JSON-RPC errors; execution failures return `isError: true`. Tool registration and result metadata report compact UTF-8 bytes before the measurement field itself, excluding the outer JSON-RPC envelope. This is not host token usage.

## Optional: authenticated local HTTP

    ui-manager-mcp --workspace-dir <absolute-project-path> --http 0 --origin http://127.0.0.1:<client-port>

Disabled by default. Port 0 asks the OS for a free loopback port. A local supervisor must supply 32 cryptographically random bytes encoded as 64 hexadecimal characters and a newline through a private stdin pipe; it must pass the same value to the client in memory. Do not paste secrets into shell commands, project files, configuration examples or logs. Only the loopback URL is printed to stderr.

POST to `/mcp` with the exact listener Host, the exact configured Origin, Bearer authorization, Content-Type `application/json`, Content-Length and Accept `application/json, text/event-stream`. After initialization include the returned MCP-Session-Id and negotiated MCP-Protocol-Version. Responses are JSON, or HTTP 202 for notifications. DELETE closes the session. Sessions expire after 30 minutes of inactivity. This small local transport handles one connection at a time, has a 32-session limit, and does not support SSE, chunked uploads, browser CORS or external access.

## Verification

- `cargo test --offline --locked -p ui-manager-mcp` launches real stdio and loopback processes under isolated data homes.
- `node tests/phase2/evaluation.mjs` compares the built CLI with a real MCP subprocess on disposable copies. See the evaluation notes under tests/phase2.
