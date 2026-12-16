# 架构

infinitable 为列表、电子表格与透视表提供框架无关的 Canvas 渲染和交互。宿主负责业务数据、持久化和页面生命周期，渲染宿主与画布工厂可注入，支持浏览器、无头测试和服务端渲染。各包入口见 [代码地图](./CODE-MAP.md)，设计细节见 [架构总览](../../docs/architecture.md)。

## 引擎与数据归属

- `ListTable` 负责可见窗口、冻结区、单元格渲染与编辑。数据来自 `records`、`model` 或 `rowCount` 配合 `resolveDisplayValue`。`TableEngine` 定义表格专属操作。
- `SheetGrid` 将 `Sheet` 适配为表格模型。`Workbook` 与 `Sheet` 管理命令、历史和快照，`FormulaEngine` 组合 `formulas` 的解析、求值与依赖图。命令产生的改动沿依赖图标记待重算单元格，重算结果与命令一起撤销。工作簿实例函数优先于全局注册表。
- `PivotGrid` 使用 `PivotModel` 构建维度树和预聚合结果。展开或折叠时复用聚合结果生成可见行、矩阵和合并区。`PivotGrid` 与 `SheetGrid` 均通过 `TableEngine` 操作内部的 `ListTable`。

## 共享协议和渲染

`@infinitable/protocol` 仅导出类型，定义三个引擎共用的 `EngineAssembly`。插件通过 `use` 挂载，通过返回的清理函数或 `unuse` 卸载。数据操作按 `capabilities` 探测。三个引擎都提供 `gridRead`，`ListTable` 与 `SheetGrid` 另外提供 `gridData` 和 `writableGridData`。详见 [装配协议](../../docs/engine-assembly-protocol.md)。

- 水印通过 `registerPainter` 注册到 `overlay`。打印优先读取显式传入的 `GridReadView`，缺省读取挂载引擎的 `capabilities.gridRead`。
- 图表工厂提供 `resolveCellChart`，构造 `ListTable` 时传入。编辑器与公式函数各有注册表。
- `grid` 的 `ScrollManager` 统一滚动位置。`table` 维护可见窗口并向 `render` 提交 `region`、`band` 或 `full` 失效，渲染器按帧合并。画布从下到上为 `ground`（衬底）、`body`（表体和表头）、`media`（图片和图表）、`sky`（选区、滚动条、浮动对象和覆盖绘制）。

## 工作区与发布

- 两个全栈应用各自使用 React 前端和 Bun、Hono、`bun:sqlite` 后端。`playground` 承载示例与基准，`website` 用 VitePress 和 Vue 展示文档与交互示例。应用、文档站和测试通过内部包的 `dev` 条件使用源码。
- Bun workspaces 管理依赖，`tsc -b` 生成声明，Vite+ 构建 ESM。唯一公开的 npm 包 `infinitable` 提供主入口及 `./sheet`、`./sheet/io`、`./pivot`。共享引擎代码保证不同入口使用同一份类定义，`hucre` 随 IO 入口加载，Chart.js 按需加载，`@cat-kit/core` 由消费方提供。
- 本地发版脚本运行含性能基准的全量测试。主分支上的包更新日志变更触发 [发布工作流](../../.github/workflows/release.yml)，CI 排除性能基准，构建并校验导出后发布。详见 [发布包设计](../../docs/infinitable-package.md)。
