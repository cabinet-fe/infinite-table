# AGENTS

Agent 入口索引。详细内容在 `.agents/docs/`，**按需读取，禁止一次加载全部**（标「始终读取」的除外）。可在文档表追加其它 `.agents/docs/` 文件。禁止短注、流程章、规范正文。

## 文档

| 文件 | 何时读 | 何时更新 |
| --- | --- | --- |
| [.agents/docs/PROJECT.md](.agents/docs/PROJECT.md) | 了解项目、工作区和各类文档入口 | 项目用途、组织结构或交付方式变化。代码与非代码类别切换时先运行 `setup` |
| [.agents/docs/INSTRUCTIONS.md](.agents/docs/INSTRUCTIONS.md) | 始终读取 | 用户维护，Agent 仅按用户明确要求修改 |
| [.agents/docs/ARCHITECTURE.md](.agents/docs/ARCHITECTURE.md) | 涉及引擎边界、插件、数据流或构建发布 | 分层、关键选型或应用边界变化时通过 `setup` 校准 |
| [.agents/docs/DEV-STANDARDS.md](.agents/docs/DEV-STANDARDS.md) | 写代码、评审或查阅[验证命令](.agents/docs/DEV-STANDARDS.md#测试) | 仅按用户明确要求修改规范 |
| [.agents/docs/CODE-MAP.md](.agents/docs/CODE-MAP.md) | 定位模块，按模块或路径检索，禁止全文加载 | 模块增删或职责、路径、入口、依赖变化时只改相关条目。架构变化先校准架构文档。模块内部新增文件可略过 |
