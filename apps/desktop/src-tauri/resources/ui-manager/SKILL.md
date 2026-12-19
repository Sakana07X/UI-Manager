---
name: ui-manager
description: 在已接入 UI-Manager 的项目中检查 Vue/Nuxt 页面布局绑定、设计或评审前端。纯后端任务跳过。
---

先确认本机受管应用根目录（含 `.ui-manager.json`）。单页任务还需确认页面 ID，不从路由或仓库名猜。用「连接 Agent」显示的 CLI 绝对路径，或已核实的 UI-Manager 安装目录中与 `ui-manager-desktop.exe` 同级的 `ui-manager.exe`。不要用项目同名程序、自动安装或改全局配置。路径不明时看[定位与验收](references/browser-verification.md)。

接入时默认只读核对整个项目。使用已核实的程序和应用根运行以下命令，报告门禁结果、阻断项和警告，不构建、不修复、不修改文件。

```powershell
& '<安装目录>\ui-manager.exe' check --workspace-dir '<应用根目录>' --all --json
```

只读核对绑定时，仅运行以下命令（PowerShell，替换为已核实的程序、应用根和页面 ID）：

```powershell
& '<安装目录>\ui-manager.exe' binding status --workspace-dir '<应用根目录>' --page about --json
```

报告该页的 `status`、`reason` 和下一步。`pending` 也可能退出 0；`bound` 仅说明静态结构匹配，不代表实际运行或全项目通过。失败时报告原因，不猜测、不写文件。

其他前端任务：沿用同一 CLI 和 `--workspace-dir <应用根目录> --json`，先用 `context --page <id>`，后续带返回的 `--task`。按需 `review pull --page <id>`，用 `context --page <id> --brief "需求"` 比较依据与取舍。用户选择后再加 `--scenario <id>`。仅经授权修改约定范围，勿手改 `src/ui-gen/`。另获准后再构建、检查和[浏览器验收](references/browser-verification.md)。
