# Local CLI and MCP evaluation

Prerequisites: Node 24, the installed workspace dependencies, Rust with the locked crates cached, Python with tiktoken 0.13.0 and cached o200k_base / cl100k_base dictionaries. Use UI_MANAGER_PYTHON and TIKTOKEN_CACHE_DIR to select the local interpreter and dictionary cache. Run from the repository root:

```sh
npm run build:vue
cargo build --workspace --locked --offline
cargo test --offline --locked -p ui-manager-mcp
node tests/phase2/evaluation.mjs
```

Append one or more scenario IDs for a targeted replay. The test uses temporary data homes and workspaces under target/, without touching installed client settings. The normal cases reuse an initial generated layout. Only the two desktop copies start the measured flow with empty generated directories.

| ID | Layout change | Preserved in unchanged business views |
| --- | --- | --- |
| orders-list | Put summary cards above toolbar | Create drawer and detail route |
| knowledge | Article above contents | Anchor to article |
| saas | Signup above examples | Signup link |
| product | Summary above gallery | Purchase dialog |
| complex-form | Error summary before fields | Confirmation dialog |
| connect | Desktop clean rebuild, checked separately with --all | Connection center and components |

The first and last inputs are repository fixtures. The other four are synthetic, compiled Vue views. All invoke the actual CLI and MCP server. Successful first checks require no blockers, exit 0 and no skipped checks. The comparison checks file names, SHA-256, scope, status and diagnostics independently from entry type, task IDs, revision strings and receipts. A deliberately missing slot is tested after each run. The probe only measures detection of this one known fault; it cannot estimate general recall or UI usability.

The optional local Skill is read only for counting. Without it, the report marks total budget unknown. Each normal scenario reports both tokenizers separately. CLI content = resident + workflow and contexts + build and check outputs. CLI visible adds the four command strings. The full-repeat alternative, negative probe and extra API checks are separate from this shortest successful path. The thresholds are 80/300/250 by layer, content ≤630 and visible <700. Budget overruns are reported individually as over; functional assertions fail the process. Task and revision values vary between runs.

MCP registration is the complete tools/list response. Request and response wire counts exclude initialization and registration; text and structured values are also shown separately and must not be added again to their enclosing response. The real host's display policy, model use, billing, and input cache effects are unknown. This is local protocol replay, not a deployed client measurement or proof of autonomous workflow adoption. No real account tokens or personal configurations are needed.
