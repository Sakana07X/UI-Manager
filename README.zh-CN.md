<h1 align="center">
  <img src="./docs/assets/ui-manager-logo.png" width="144" height="144" alt=""><br>
  UI-Manager
</h1>

<p align="center"><a href="./README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">
  <strong><a href="#快速开始">快速开始</a></strong> ·
  <strong><a href="#订单页演示">订单页演示</a></strong> ·
  <a href="#工作原理">工作原理</a> ·
  <a href="#安装">安装</a> ·
  <a href="#从源码构建">源码构建</a> ·
  <a href="#第三方来源">第三方来源</a> ·
  <a href="#参与贡献">贡献</a>
</p>

**UI-Manager** 把散落在 Skill、设计文章、案例站和开源项目里的前端规划方法与设计灵感，按实际要解决的问题整理到一起。你可以从「我要做什么页面」出发，比较设计方案，再把自己的选择用到 Vue 3 项目里。

做一个订单页，你可能在一份 Skill 里见过后台布局的建议，在一篇文章里读过移动端表格的适配方法，又收藏过一组配色。真正动手时，最难找回的往往是某条建议适合什么场景、为什么值得用。UI-Manager 希望把这些判断和原始出处一起留下来。

> **可从源码构建。** 仓库包含 Vue 示例、Rust 命令行工具、MCP 服务和 Windows 桌面端。本地生成的安装包不是已签名的公开发行版。

## 快速开始

按当前要做的事选择入口：

**我在规划页面。** 先看下面的[订单页演示](#订单页演示)。比较同一份订单数据在经营分析、仓库发货和手机查询三种场景里的布局。无需安装工具。

**我在开发 Vue 页面。** 跳到[布局与业务代码](#布局与业务代码)，看移动工具栏时哪些文件需要变，哪些代码应该保持原样。

**我想运行项目。** 按[从源码构建](#从源码构建)准备环境，然后运行订单示例或构建 Windows 桌面端。

## 订单页演示

假设仓库人员需要连续处理订单。把工具栏移到表格上方，常用操作和对应的订单就能同时出现在视野里。

<p align="center">
  <img src="./docs/assets/orders-layout.svg" width="880" alt="订单页改版前后对照。蓝色虚线框中的工具栏从统计卡上方移到订单表格上方。">
  <br>
  <sub>左图为改版前，右图为改版后。移动的是 <code>toolbar</code> 槽位，按钮沿用原来的权限和点击事件。</sub>
</p>

同一个「订单页」，还可以有这些选择。

| 使用场景 | 可以采用的布局 | 选择依据 |
| --- | --- | --- |
| 查看今天的经营情况 | 先展示订单量、营收和趋势，再列出明细 | 先了解整体变化，再定位异常订单 |
| 连续处理待发货订单 | 把筛选、待办数量和批量操作放在列表附近，收起次要指标 | 让高频操作和对应数据同时出现在视野里 |
| 在手机上查询单笔订单 | 优先显示订单号、状态和主要操作，其余字段进详情页 | 窄屏下也能快速识别订单，减少左右滚动 |

## 能做什么

- **查找设计思路。** 把不同来源对同一问题的建议放在一起，合并重复内容，保留各自的适用条件和出处。设计库已内置 20 个已核定来源的 320 条设计参考，覆盖结构、动效、交互与无障碍，并提供 3 项离线交互试点：列表与详情的宽窄布局适配、带键盘语义的可排序表格，以及数值过渡与减弱动效对照。
- **编排页面。** 多个页面共用导航和外框。调整栅格、筛选区、列表和抽屉的位置时，继续使用项目已有的组件。三栏页面编排把页面树、支持桌面、平板与手机三端切换的比例画布，以及主题与提案检查器放在一起。修改先留在草稿中；草稿可单独保存在本机而不修改项目文件，同步写入项目布局则需先审阅差异并确认。
- **统一设计。** 用同一组设计令牌管理颜色、字体、间距和动效。例如，修改主按钮的颜色后，订单页和详情页可以一起更新。
- **预览页面结构。** 选择项目和页面，查看区块顺序与分组，给具体区块添加批注。默认在不运行项目代码、也不会自动启动 Vue 应用的安全结构视图中查看。需要对照实际渲染效果时，先在受信任副本中启用预览适配器并启动 Vite，再在可写项目里选择已开放预览的非导入页，填写本机 Vite 端口并连接，随后点击「在独立窗口打开」（`Open separate window`）查看页面；在该窗口中点选区块作为批注目标，并在批注面板提交内容。
- **让改动可复现。** `.ui-manager/lock.json` 记录项目采用的资源版本和内容摘要。团队成员使用相同输入和工具版本时，应得到相同的布局文件。

**默认模式**用于选择项目与页面、填写设计要求、检查布局、批注、同步和撤回。你可以复制交接内容给编程助手，应用不会自动发送。两种模式都能从工作区的「连接 Agent」查看 CLI + Skill 用法，或在没有终端时确认生成单项目 MCP stdio 配置。配置需手动启用，生成不代表外部客户端已连接。**专家模式**额外显示资源锁摘要（SHA-256）、编译器版本、诊断明细、页面决策 JSON 和 CLI 复查命令，并在编排页提供种子色、对比度与令牌导出。切换模式不会增加权限或跳过写入确认。

工作台主题与预览项目的配色相互独立。

### 离线检索与主题工坊

20 个来源的 320 条参考均可离线检索。运行 `ui-manager knowledge search --query contrast --framework vue --json` 按框架筛选，再把结果中的条目 ID 代入 `ui-manager knowledge get ID --json`，查看建议和出处。MCP 客户端可用 `knowledge_search` 的可选参数 `framework` 筛选，再向 `knowledge_get` 传入 `assetId`。

引擎 0.4.0 内置一个基线预设 `workbench-slate`。打开可写项目，在视觉与骨架墙的 25 套 UI UX Pro Max 配色中任选一套，点击「合成双主题」。主题工坊用五个可编辑的十六进制种子色生成 11 级 OKLCH 主色色阶和浅深两套主题，每套含 22 个核心色槽。核心文字配对满足 WCAG AA 对比度要求（至少 4.5:1）。还可通过 `extras` 添加最多 16 对浅深扩展色，请按实际用途另行核对对比度。点击「保存并选入草稿」，再审阅差异并确认同步，即可在 `tokens.css` 中使用 `--ui-<name>`。

也可以在命令行离线预览，以下命令不会写入文件。

```sh
ui-manager palette synthesize --primary "#2563EB" --secondary "#3B82F6" --cta "#EA580C" --background "#F8FAFC" --text "#1E293B" --json
```

桌面端默认采用 `subtle` 动效，`--ui-spring-sm`、`--ui-spring-md`、`--ui-spring-lg` 分别为 140、180、240 毫秒。系统开启减弱动效（`prefers-reduced-motion: reduce`）时，三档时长自动归零。

**选品托盘的交接目标。** 选择 Vue 3 可使用完整编译器和 Nuxt 集成，选择 HTML 可生成静态页面与令牌，选择 Web 可交接跨框架 CSS 变量。任意 Web 技术栈都可使用离线知识检索和 `--ui-*` 令牌。React 和 Svelte 编译器已预留接口，仍在规划中。

### 换一个对话继续检查同一项目

例如，应用在 `outer/repo`，但 DeepSeek Harness（DSH）打开的是 `outer`。在 DSH 工作区列表中悬停核对完整路径，不要只看显示名。DSH [从会话工作目录向上找最近的 `.git`](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/src/discover.ts#L152-L170)，找不到才用工作目录；[不会递归查找子项目](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/src/discover.ts#L209-L218)。

1. 在 UI-Manager 打开有 `.ui-manager.json` 的应用。进入「连接 Agent → CLI + Skill → DeepSeek Harness (DSH)」。两边根目录相同，预览当前应用目录即可。若 DSH 实际打开的是应用的直接上级，点击「选择 DSH 会话实际打开的工作区」，明确选择该目录。上级放置会让同一工作区的其他会话也有机会读到此说明；不希望共享时，只使用应用目录。
2. 核对目标和两份内容，再确认安装。DSH 目标是所选根下的 `.dsh/skills/ui-manager/`，Codex 使用应用内的 `.agents/skills/ui-manager/`。上级方案在 `SKILL.md` 标出相对应用路径，如 `./repo`。从该文件所在目录向上三级得到工作区，再定位实际应用；所有 CLI 命令的 `--workspace-dir` 仍指向核实后的应用绝对路径。不是绑定外层目录。
3. 在所选工作区新开 DSH 会话。启用[本地发现](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md)时，同名项目 Skill 以 `.dsh/skills` 优先于 `.agents/skills`。先在[输入框候选](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-skill/README.md)核对来源，确认后可发 `/ui-manager 只读检查 about 的布局绑定`。安装只放置文件，不刷新客户端目录、不改全局配置、不自动发送。已有副本不静默覆盖；如有同名冲突，不要写入另一个位置遮蔽原件。

如果上层另有 Git 根、目录不符合范围或没有正确候选，不要继续向上复制。可直接说：「读取 UI-Manager 安装目录中 resources/ui-manager/SKILL.md，只读检查当前应用 about 的布局绑定。」路径不明时用「连接 Agent」中核实的完整路径。将 `about` 换成页面 ID。检查命令为 `ui-manager binding status --workspace-dir <应用根目录> --page about --json`，退出 0 仅表示只读核对已完成。请看 `status`：`bound` 仅表示本页静态结构匹配；`pending` 也包括 Vue 语法错误（`reason: syntax`）和无法静态判断的结构（`reason: unsupported`）。例如 `issue: missing-end-tag` 会尽可能定位到未闭合的起始标签。可选的 `line`、`column` 从 1 起算，列按 UTF-16 计。核对不更新构建记录，也不代表项目检查或实际渲染通过。修改和构建另需授权。

## 工作原理

```text
规划 Skill、设计指南、社区案例、开源组件
    ↓ 按场景整理，保留来源和适用条件
设计知识库 → 比较方案 → 选定页面结构、样式和组件
    ↓ 保存到项目
.ui-manager.json + .ui-manager/lock.json
    ↓ 编译
src/ui-gen/ 生成的布局和样式，与 src/views/ 现有业务逻辑组合
    ↓
在 Vite 中预览，在 Git 中审阅
```

### 布局与业务代码

把 `toolbar` 从统计卡上方移到表格上方时，修改页面定义并重新编译。布局决定工具栏放在哪里，Vue 视图里的代码决定谁能看到按钮、点击后发生什么。

```vue
<!-- OrdersView.vue · 移动工具栏时，这段业务代码保持不变 -->
<OrdersLayout>
  <template #toolbar>
    <UiButton v-if="canCreateOrder" @click="openCreateOrder">
      新建订单
    </UiButton>
  </template>
</OrdersLayout>
```

审阅这次改动时，可以直接看 Git 差异。`.ui-manager.json` 和 `src/ui-gen/` 中的布局文件应体现新的顺序，`src/views/OrdersView.vue` 应保持原样。再用有权限和无权限的账号分别预览，确认按钮只对前者可见，点击后仍打开原来的抽屉。

### 与 AI 编程工具协作

你选定的布局和样式保存在项目里。支持命令行或模型上下文协议（MCP）的 AI 编程工具，可以按页读取槽位、已有组件路径和设计令牌。换个助手或新开对话，也能从同一份设计继续，无需重新粘贴整套参考资料。

例如，给订单页增加导出功能时，助手可以先查到 `toolbar` 和项目现有的按钮组件，在业务视图里接入导出权限与接口。布局编译器负责生成页面结构，检查工具负责指出已经失效的槽位绑定。

选好场景后，可以在应用根目录指定结构做只读比较，例如 `ui-manager context --page home --brief "展示产品优势" --scenario uupm-scenario-3 --layout uupm-layout-31 --json`。把 `home` 换成已有页面 ID。MCP 的 `context` 和规划新页面的 `studio propose` JSON 使用 `layoutId`。结构必须适用于所选场景，不能同时指定优先区块 `priority`。页面不兼容时仅保留参考。是否采用结构，仍需在编排页另行选择并审阅。

## 安装

如需在 Windows x64 上本地试用，请先[从源码构建](#从源码构建)。桌面端需要 WebView2，可直接运行生成的程序，无须安装。打包、限制与隔离安装测试见 [Windows 构建说明](./tools/windows/README.md)。

## 第三方来源

一份前端规划 Skill 可以提供页面结构和配色的选择依据，一篇指南可以解释适用条件，一个开源项目可以展示具体实现。UI-Manager 会按用途把这些资料整理为设计建议、页面模板、检查项或可选资源。每条建议保留原始出处，方便你回看作者的解释。

**早期共登记 35 项来源，其中 22 项作为候选，13 项仅作参考或已排除。当前仓库已提供 20 个已核定来源投影（320 条设计参考，含 `emil-design-skills`）与 4 套图标快照。** 每个设计来源都标明固定提交、作者与许可，每套图标快照也注明版本、作者与许可。实际分发内容与署名以 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) 及各来源随附声明为准。下表列出其中的已收录来源举例。

| 类别 | 已收录来源举例 | 可以帮助回答的问题 |
| --- | --- | --- |
| 设计规划与灵感 | [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | 面向不同使用场景，页面结构、配色和字体有哪些搭配方式？ |
| 前端开发指南 | [Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance) | 如何利用浏览器原生能力处理响应式布局和弹层？ |
| 无障碍组件 | [Reka UI](https://github.com/unovue/reka-ui) | 怎样让组合框、菜单和标签页支持键盘操作？ |
| 交互动效 | [Motion for Vue](https://github.com/motiondivision/motion-vue) | 拖动抽屉时，怎样让动画跟随手势并随时停止？ |
| 图标 | [Lucide](https://github.com/lucide-icons/lucide)、[Tabler Icons](https://github.com/tabler/tabler-icons)、[Phosphor](https://github.com/phosphor-icons/core)、[Heroicons](https://github.com/tailwindlabs/heroicons) | 哪组图标的线条和视觉风格更适合当前页面？ |
| 社区界面示例 | [Uiverse Galaxy](https://github.com/uiverse-io/galaxy) | 按钮、开关和加载状态有哪些不同的反馈方式？ |

收录前，我们会逐个核对文件或包的版本、作者、原始链接和许可，确认能否修改与再分发。即使同一仓库里的代码允许复用，其中的字体、图片和模板也可能另有授权条件。仅供参考的内容、受限模板和授权不明的素材不进入发行包。用户自行导入的私有资源留在本地，不会自动进入公共资源库。

## 技术栈

| 部分 | 技术选型 | 用途 |
| --- | --- | --- |
| 桌面应用 | Tauri 2、Vue 3.5 | 在 Windows x64 上提供页面编排、设计资源浏览和结构预览 |
| 核心引擎 | Rust | 解析页面结构、计算设计令牌、校验引用并生成布局 |
| Vue 编译与预览 | TypeScript、`@vue/compiler-sfc`、Lightning CSS、Vite | 编译 Vue 单文件组件与样式，检查槽位绑定，刷新本地预览 |
| 本地存储与搜索 | SQLite、FTS5 | 在本机按中英文名称检索组件、图标、页面模板和动效 |
| 项目格式 | JSON、JSON Schema | 描述页面、主题和资源依赖，检查字段与格式 |

Windows x64 是桌面工具的目标平台。生成的 Vue 页面面向手机、平板和桌面浏览器。Vue 编译和预览复用项目的 Node.js 与 Vite 环境。

## 从源码构建

以下命令适用于 Windows x64，请在完整源码根目录打开 PowerShell。

### 准备环境

- 安装 Node.js 24、npm 和 Rust MSVC 工具链。契约测试需要 Python 3 和 `jsonschema >= 4.18`，若没有 `py -3`，请用环境变量 `PYTHON` 指定解释器路径。
- 按 [Tauri 2 的 Windows 环境说明](https://v2.tauri.app/start/prerequisites/)安装 Microsoft C++ Build Tools，勾选「使用 C++ 的桌面开发」和 Windows SDK，确认已安装 Microsoft Edge WebView2 Runtime。

在 PowerShell 中检查工具版本。`rustc -vV` 的 `host` 应为 `x86_64-pc-windows-msvc`。

```powershell
node --version
npm --version
rustc -vV
cargo --version
```

<details>
<summary>展开查看依赖安装、测试、示例与打包步骤</summary>

### 获取源码与安装依赖

基线检查会编译 Vue 目标，验证资源、契约、配方、Vue 类型并运行 Rust 核心单元测试，不含性能基准、浏览器和安装包验证。请先准备好锁定版本的依赖，再运行离线测试。

```powershell
npm ci
cargo fetch --locked
npm run phase1:check
cargo test --workspace --locked --offline
```

### 运行 Vue 示例，或构建命令行工具和 MCP 服务

运行 `npm run demo:vue` 查看订单示例。若需单独构建命令行工具和 MCP 服务，执行：

```powershell
cargo build --locked --offline --release -p ui-manager-cli -p ui-manager-mcp
.\target\release\ui-manager.exe --version
```

请保留两个程序在源码树中的位置，以便找到资源库与编译器。[配置 stdio](./crates/ui-manager-mcp/README.md) 时请使用 `target/release/ui-manager-mcp.exe` 的绝对路径，而不是 CLI 路径。只注册可信项目目录。

### 运行与打包桌面端

Windows 打包要求官方 Node.js 24.20.0 x64、7-Zip、Chromium 内核浏览器及[构建缓存](./tools/windows/README.md)。原生宿主使用单独的 Cargo 锁文件。

```powershell
cargo fetch --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
npm run desktop:dev
```

手动打开 `target/desktop-native/work/windows-stage-dev/app/ui-manager-desktop.exe`。如需改为生成本地 NSIS 安装包，请执行：

```powershell
npm run desktop:build
```

此命令生成 `target/windows/UI-Manager_0.1.0_x64-setup.exe`，不会自动安装。用 `npm run phase4:test:mcp -- <APP_DIR>` 验证打包的 stdio 服务，将 `<APP_DIR>` 换成预览版的 `target/desktop-native/work/windows-stage-dev/app` 文件夹。检查需要同目录的 MCP 程序，使用隔离的订单示例副本。

</details>

## 常见问题

<details>
<summary><strong>我需要安装所有被参考的 Skill 吗？</strong></summary>

不需要。按场景查阅设计建议和出处，无需逐个安装上游 Skill。若选定的组件需要额外的运行依赖，再根据项目情况决定是否引入。

</details>

<details>
<summary><strong>下载的 ZIP 里找不到 <code>package.json</code>，怎么办？</strong></summary>

请确认解压的是完整源码而非文档包。源码根目录应包含 `package.json`、`package-lock.json`、`Cargo.toml` 和 `Cargo.lock`。

</details>

<details>
<summary><strong>需要安装 Rust 和 C++ 工具才能使用桌面版吗？</strong></summary>

这些工具用于从源码构建。安装已打包的桌面版无需本机编译器。要编译或预览自己的 Vue 项目，仍需准备该项目的 Node.js 环境和依赖。

</details>

<details>
<summary><strong>页面批注为什么只显示线框？</strong></summary>

批注页默认按所选项目的配置，以安全结构画布展示页面，不会自动启动你的 Vue 应用。如需对照真实渲染效果，先在受信任副本中启用预览适配器并启动 Vite，再在可写项目中选择已开放预览的非导入页，填写本机 Vite 端口并连接，然后点击「在独立窗口打开」（`Open separate window`）；在独立预览窗口中点选区块作为批注目标，并在批注面板提交内容。订单页仍是源码示例（`npm run demo:vue`），不是桌面预置项目。

</details>

## 参与贡献

欢迎推荐你常用的前端规划 Skill、设计文章、案例集或开源项目。请附上原始链接，说明它帮你解决了哪个设计问题。如果两份资料给出了不同建议，也欢迎分享你做选择时考虑的条件。

[常规贡献指南](./CONTRIBUTING.md#简体中文) · [使用 Agent 参与贡献](./CONTRIBUTING-AGENT.md#简体中文)

## 许可与署名

UI-Manager 的核心引擎和原创设计规范拟采用 [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)。第三方代码、图标及其他素材各自沿用上游许可。

例如，[Lucide 的许可页](https://lucide.dev/license)列出了 ISC 许可，以及部分源自 Feather 的图标适用的 MIT 声明。发行时会按实际使用的内容，在 `THIRD_PARTY_NOTICES.md` 中列出来源、作者和许可，并随包保留必要的许可原文、版权声明和修改说明。
