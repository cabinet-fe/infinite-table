# 项目

infinitable 是面向大数据量展示和编辑的 Canvas 表格引擎，支持列表、电子表格和透视表。仓库使用 Bun workspaces 管理 TypeScript 源码。

类别：代码（前端库、全栈应用和文档站）

## 工作区

| 路径 | 用途与入口 |
| --- | --- |
| [packages/](../../packages/) | 八个内部库和唯一公开的 npm 包 [infinitable](../../packages/infinitable/package.json)。按包名查 [代码地图](./CODE-MAP.md) |
| [apps/print-form-designer/](../../apps/print-form-designer/) | 打印表单设计器，管理模板与数据集 |
| [apps/smart-table/](../../apps/smart-table/DESIGN.md) | 多维数据台（DataDesk），支持多视图、权限和分享 |
| [playground/](../../playground/) | 交互示例、架构演示、性能基准与浏览器冒烟自检 |
| [website/](../../website/index.md) | VitePress 开发者文档和可交互示例，根目录执行 `bun run docs:dev` 预览 |

两个应用均通过各自的 `bun run dev` 启动前后端，入口为 `src/main.tsx` 和 `src/server/index.ts`。

## 按任务查阅

- 安装、开发与基准命令见 [仓库 README](../../README.md)，交付前检查见 [开发规范](./DEV-STANDARDS.md#测试)。
- 引擎边界见 [架构](./ARCHITECTURE.md)，各模块设计与调研见 [docs/ 阅读地图](../../docs/architecture.md)。
- 检索公开 API 见 [agent-docs 索引](../../agent-docs/index.md)，核对入口与符号见 [导出清单](../../agent-docs/apis/exports.md)。
