# Project checks / 项目检查

These examples are opt-in. They do not install an editor integration, edit Git hooks or enable a required check. Use a trusted local build and select one project root. Pass forward-slash file names relative to that root.

以下示例按需运行，不安装编辑器集成、不改 Git Hook，也不启用必需检查。使用可信本地构建，指定单个项目根目录；文件参数用相对于该目录的正斜杠路径。

```sh
ui-manager hook --workspace-dir APP --capability pre-write --file src/views/OrdersView.vue
ui-manager hook --workspace-dir APP --capability post-write --file src/views/OrdersView.vue --json
ui-manager hook --workspace-dir APP --capability none --file src/views/OrdersView.vue
ui-manager hook --workspace-dir APP --pause
ui-manager hook --workspace-dir APP --resume
ui-manager check --workspace-dir APP --all --json
```

- **pre-write**: A host with a real before-write event must honor `decision: deny`. It may still have uncovered write channels. The result does not prove an edit was prevented.
- **post-write / none**: Report only, never claim interception. Restore compiler-owned files before rebuilding. A host must stop its retry loop when `stopRetry` is true.
- **0 / 1 / 2**: success / incomplete execution / blocked. A hook decision renders three lines by default. JSON failures are on stderr under `details`; success uses stdout. Neither quick results nor a pause are a full validation receipt.

写前事件只有在客户端实际支持并执行拒绝时才会拦截；写后和无 Hook 只能反馈，不能证明阻止过写入。对同文件同规则连续两次失败，调用端收到 `stopRetry: true` 应停止自动重试。退出码 0/1/2 分别表示操作成功、执行未完成、规则或文件归属阻断。普通 Hook 结果为三行；JSON 成功走 stdout，失败走 stderr 的 `details`。快检和暂停不签发交付回执。

L0 is on demand; ownership still applies. L1 blocks confirmed UI001–UI006 violations. L2 also requires a matching build for a view. L3 requires the full applicable check set, including Vue warnings and successful type checking for Vue projects. Static review notes are distinct from confirmed violations. A 15-minute pause affects local hook checks, never project ownership, explicit full validation or CI. A receipt identifies a local result, not a signer.

L0 按需检查，保留生成物归属保护。L1 阻断确认的 UI001–UI006 命中；L2 还核对关联视图的构建；L3 全量核验，Vue 警告也阻断，并要求类型检查成功。人工核查提示与已确认命中分开。15 分钟暂停只影响本地 Hook，不关闭归属保护、显式全量检查或 CI。回执仅定位本地记录，不能作签名凭据。

## Optional isolated snapshot example / 可选的隔离快照示例

Build the local CLI and Vue target first. Use a clean, separately materialized **application** directory with its locked dependencies, not a live editing directory. The caller is responsible for exporting only the intended index or commit and verifying its origin. Use a fresh directory per snapshot, without links or pending recovery transactions. Keep the tools and policy outside the candidate application.

先构建本地 CLI 和 Vue 目标。每次把暂存版本或候选提交单独导出为干净的**应用目录**，准备锁定依赖，不要指向正在编辑的工作区。导出方负责核验 Git 来源，确保没有链接和待恢复事务。校验工具及策略独立于候选应用。

```sh
node tools/hooks/check-snapshot.mjs staged STAGED_DIRECTORY
node tools/hooks/check-snapshot.mjs candidate CANDIDATE_DIRECTORY
node --test tools/hooks/cli.test.mjs
cargo test -p ui-manager-core --lib -- hooks:: rules::
```

The candidate must specify L3. The example compares the generated inventory, runs the real read-only full check in separate local state, and compares file bytes before and after. It excludes top-level `.git`, `node_modules`, `target` and `dist` from the file digest. The local index binds snapshot kind, canonical workspace identity, content and the validation result. `gitVerified: false` means exactly that: these are isolated-copy tests, not branch protection or an authenticated Git check.

候选版本必须为 L3。示例核对生成物清单，在隔离的本地状态目录执行实际全量检查，并比较运行前后文件字节。内容摘要不计顶层 `.git`、`node_modules`、`target`、`dist`。本地索引绑定快照类型、规范化工作区标识、内容和检查结果。`gitVerified: false` 表示仅核验隔离副本，不等于 Git 来源已确认或分支保护已启用。
