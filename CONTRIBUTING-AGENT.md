# Contributing with an agent · 使用 Agent 参与贡献

[English](#english) · [简体中文](#简体中文)

## English

You can use a coding agent for contributions. Follow the [general contribution guide](./CONTRIBUTING.md#english) for issues, resource suggestions, and pull requests. You remain responsible for the changes you submit.

1. **Set the scope.** Give the agent one problem and name the behavior that must stay intact. If you ask it to move an order toolbar, the permission check and click handler should stay unchanged.
2. **Review every change.** Read the complete diff, including new files, generated output, and dependencies. Remove unrelated edits. If the agent suggests a resource, read the original to check the advice, attribution, and any applicable license. Mark any uncertainties.
3. **Verify the result.** Run the relevant checks yourself. For documentation, inspect both language versions and open the cited links. For a UI change, try the affected interaction if you have a runnable build. Say what you couldn’t check.
4. **Explain the contribution.** In the pull request, briefly describe what the agent helped with and what you personally verified. Keep prompts, chat logs, private data, and local configuration out of the submission.

### Example pull request note

> I used an agent to draft the English translation of the icon credits. I compared the wording against the upstream license page and checked both README links. I couldn’t verify a release package because none is available yet.

## 简体中文

欢迎使用编程 Agent 辅助贡献。提交 Issue、推荐资源或发起 Pull Request 时，请先参考[常规贡献指南](./CONTRIBUTING.md#简体中文)。提交者对最终改动负责。

1. **明确范围。** 一次说明一个问题，写清必须保留的行为。例如，移动订单工具栏时，保留权限判断和点击事件。
2. **逐项审阅。** 阅读完整差异，包括新增文件、生成内容和依赖。移除无关改动。若 Agent 推荐了设计资料，亲自打开原始链接，核对建议的适用场景、作者和相关许可，注明不确定的地方。
3. **亲自验证。** 文档改动要对照两种语言并打开引用链接。界面改动若有可运行版本，应实际操作受影响的功能。说明哪些检查无法完成。
4. **说明协助范围。** 在 Pull Request 中简述 Agent 协助了什么、自己验证了什么。提交内容中请勿包含提示词、聊天记录、私人数据或本机配置。

### Pull Request 说明示例

> 我用 Agent 起草了图标署名段落的英文翻译，随后对照上游许可页核对措辞，并检查了两份 README 的链接。目前没有发行包，因此未验证包内的署名文件。
