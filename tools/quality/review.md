# Change review · 变更审阅

Local draft only. Not an active pull-request template or an approval policy.
仅供本地审阅；未配置到托管平台，也不代替项目负责人的批准。

**Purpose / 目的：** What changes for the user? Which behaviors remain unchanged?

**Evidence / 证据：** Record the exact commands, platforms and results. Name
skipped checks, blockers and what still needs a real system. Do not attach
sensitive output.

- [ ] The reviewed source paths match the public inventory. No development
      ledger, personal paths, credentials, private assets or unreviewed binaries.
- [ ] Each new asset identifies the author, source, pinned revision, usage
      rights and modifications. Check notices, transitive dependencies and the
      difference between a reference and something actually distributed.
- [ ] Check both target builds where applicable. Verify keyboard operation,
      reduced motion and narrow layouts for user-facing changes.
- [ ] Verify the failure path: stale approval, rejected input or interrupted
      operation preserves the last usable state. Identify any migration.
- [ ] Review public command examples and both language versions when changed.
      Note any owner decisions needed before release.

**Release impact / 发布影响：** Identify compatibility, fallback and rollback
steps. A passing local test is not hosted CI, signing or authorization to publish.
