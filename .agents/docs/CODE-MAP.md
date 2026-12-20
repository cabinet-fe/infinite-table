# 代码地图

按包名、路径或类名检索。包的主入口均为 `src/index.ts`，下表中的文件相对所在模块。完整公开 API 见 [导出清单](../../agent-docs/apis/exports.md)。

## 模块

| 模块 | 路径 | 职责 | 主要入口 |
| --- | --- | --- | --- |
| render | `packages/render` | Canvas 宿主、场景树、分层绘制、失效调度与事件 | `src/render-host.ts`、`src/frame-scheduler.ts` |
| protocol | `packages/protocol` | 纯类型的装配协议、网格能力与插件契约 | `src/engine.ts`、`src/grid.ts`、`src/plugin.ts` |
| grid | `packages/grid` | 滚动、布局、选区、共享边、浮动几何、插件与绘制器管理 | `src/scroll-manager.ts`、`src/grid-layout.ts`、`src/assembly/` |
| table | `packages/table` | `ListTable` 的渲染、交互、编辑、媒体与浮动对象 | `src/list-table.ts`、`src/engine.ts` |
| formulas | `packages/formulas` | A1 解析与求值、函数注册、引用分析和依赖图 | `src/parser.ts`、`src/evaluator.ts`、`src/dependency-graph.ts` |
| plugins | `packages/plugins` | 图表、水印与打印 | `src/chart/`、`src/watermark/`、`src/print/` |
| pivot | `packages/pivot` | `PivotModel` 聚合与 `PivotGrid` 树形表头、折叠和下钻 | `src/pivot-model.ts`、`src/pivot-grid.ts` |
| sheet | `packages/sheet` | 工作簿、命令、重算、`SheetGrid` 与 XLSX/CSV 导入导出 | `src/core/workbook.ts`、`src/grid/sheet-grid.ts`、`src/io.ts` |
| gantt | `packages/gantt` | 框架无关甘特排期与视图引擎：工作日历、依赖传导、行布局、时间轴与 Canvas 绘制 | `src/scheduler.ts`、`src/gantt-grid.ts` |
| infinitable | `packages/infinitable` | 唯一 npm 发布包。主入口和 `./sheet`、`./sheet/io`、`./pivot`、`./gantt` 子路径 | `src/index.ts`、`src/sheet.ts`、`src/sheet-io.ts`、`src/pivot.ts`、`src/gantt.ts` |
| playground | `playground` | React 示例、架构走读、性能基准与浏览器自检 | `src/main.tsx`、`bench.html`、`scripts/smoke.mjs` |
| website | `website` | VitePress 文档站与交互示例 | `.vitepress/config.mts`、`index.md` |
| print-form-designer | `apps/print-form-designer` | 打印模板设计、数据集管理和打印预览 | `src/main.tsx`、`src/server/index.ts` |
| smart-table | `apps/smart-table` | 多维数据台（DataDesk）的数据源、视图、权限和分享 | `src/main.tsx`、`src/server/index.ts` |

## 模块内检索

定位到目录级。模块内部加删文件不算地图变更，文件清单以盘上为准。

### grid — `packages/grid/src`

- 滚动和窗口查 `scroll-manager.ts`、`grid-layout.ts`、`scrollbar.ts`、`native-scrollbar.ts` 与 `touch-scroll.ts`。合并与选区查 `cell-range.ts`、`selection.ts`，边框和主题查 `shared-edges.ts`、`theme.ts`。
- 浮动几何查 `float/float-geometry.ts`，轴向拖拽和区域命中查 `interaction/`，插件与绘制器查 `assembly/plugin-host.ts`、`assembly/painter-registry.ts`。

### table — `packages/table/src`

- `list-table.ts` 装配 `TableEngine`，`internal/table-states.ts` 管理状态。场景和冻结区查 `list-table-scene.ts`，单元格绘制查 `cell-node.ts`、`cell-renderer.ts` 和 [溢出调研](../../docs/overflow-rendering-research.md)。
- 交互查 `list-table-interaction.ts`、`keyboard-navigation.ts`、`fill-handle.ts` 与 `interaction-overlay.ts`。数据和编辑查 `sheet-model.ts`、`model-binding.ts`、`editor-registry.ts`、`editing/`。图片与图表查 `list-table-media.ts`、`media/`，浮动对象查 `float/float-object-layer.ts`。

### protocol — `packages/protocol/src`

- 引擎装配协议契约（纯类型）：`engine.ts`（EngineAssembly 中立本体 + EngineTheme/PainterRegistration 等词汇）、`grid.ts`（GridReadView/GridDataModel/WritableGridDataModel 与纯结构网格值类型）、`plugin.ts`（EnginePlugin 契约与三分类判据）；文件清单以盘上为准

### render — `packages/render/src`

`scene/` 场景树、`layers/` 分层 canvas、`invalidation/` 失效登记、`events/` federated 事件、`frame-scheduler.ts` 帧调度、`render-host.ts` RenderHost 窄接口

### formulas — `packages/formulas/src`

`address.ts`、`errors.ts`、`tokenizer.ts`、`parser.ts`、`evaluator.ts`；内置函数注册表 `functions/`；依赖图 `dependency-graph.ts`；静态引用 `ast-refs.ts`；编辑中容错扫描 `scan-refs.ts`。边界：无数组公式，循环检测由宿主护栏

### plugins — `packages/plugins/src`

- chart 插件 `chart/`：声明解析、Chart.js 按需加载、插件工厂、离屏出图；`scripts/assert-chart-chunk.mjs` 构建断言守 chart.js 不进主产物
- print 插件 `print/`：headless 分页引擎（fitpage/fixrows 双模式）+ 页面 HTML 构建（页眉页脚占位符）+ iframe 打印输出与 DOM 预览薄壳；数据经协议 GridReadView 抽象供数
- watermark 插件 `watermark/`：文字平铺水印，经引擎装配协议 overlay 绘制槽位挂载（锚定视口）
- 接口面红线：`docs/plugin-interface-map.md`

### pivot — `packages/pivot/src`

- 透视表领域引擎：`pivot-grid.ts`（PivotGrid：领域 API setRowDimensions/setColumnDimensions/setMeasures/updateMeasure + toggleNode/expandAll/collapseAll + getCellRecords/onCellDrill 明细下钻 + EngineAssembly 转发面 + resolveCellRenderer 树格自绘（合并组格展开钮）与点击命中）、`pivot-model.ts`（leaf/折叠载体/grand 行 × 列维度树路径 × 度量聚合矩阵与合并区计算，实现 TableModel，引擎坐标含表头行偏移）、`types.ts`（PivotDimension/PivotMeasure 五类聚合器/PivotRecord/装配选项）；文件清单以盘上为准

### sheet — `packages/sheet/src`

- `core/sheet.ts` 处理命令和变更，`core/command/` 定义命令与撤销历史，`core/formula-engine.ts` 组合公式引擎，`core/io/` 处理导入导出。`grid/grid-model.ts` 适配模型，`grid/sheet-grid.ts` 绑定表格和事件。

### playground — `playground`

- React 路由和页面位于 `src/app/`。架构页读 `src/app/architecture-data.ts`，示例位于 `src/sections/`。`?smoke=1` 由 `src/app/SmokeMode.tsx` 挂载示例，`scripts/smoke.mjs` 读取页内自检结果。
- `src/bench/headless.test.ts` 运行性能回归，`bench.html` 提供交互基准。

### apps — `apps/`

- `print-form-designer/src/` 的 `shared/template-schema.ts` 定义模板，`domain/form-doc.ts` 管理文档，`designer/form-canvas.ts` 装配画布，`data/dataset-service.ts` 负责取数，`server/routes.ts` 注册服务端路由。
- `smart-table/src/` 的 `shared/schema.ts` 定义表和视图，`domain/` 处理路由、查询、跨表匹配和公式列，`server/` 负责存储与鉴权。权限和数据结构见 [DataDesk 设计](../../apps/smart-table/DESIGN.md)。

## 依赖

箭头从使用方指向直接依赖，包含类型依赖和发布包的构建依赖。

```mermaid
graph TD
    grid --> render
    grid --> protocol
    protocol --> render
    table --> grid
    table --> render
    table --> protocol
    plugins --> grid
    plugins --> protocol
    plugins --> render
    pivot --> table
    pivot --> grid
    pivot --> protocol
    sheet --> table
    sheet --> grid
    sheet --> formulas
    sheet --> protocol
    infinitable --> render
    infinitable --> grid
    infinitable --> protocol
    infinitable --> table
    infinitable --> formulas
    infinitable --> plugins
    infinitable --> sheet
    infinitable --> pivot
    playground --> grid
    playground --> table
    playground --> render
    playground --> protocol
    playground --> plugins
    playground --> pivot
    playground --> sheet
    print-form-designer --> grid
    print-form-designer --> formulas
    print-form-designer --> sheet
    print-form-designer --> plugins
    print-form-designer --> render
    smart-table --> grid
    smart-table --> protocol
    smart-table --> table
    smart-table --> pivot
    smart-table --> plugins
    smart-table --> formulas
    smart-table --> render
    website --> formulas
    website --> grid
    website --> plugins
    website --> render
    website --> sheet
    website --> table
```

`protocol` 仅依赖 `render` 的类型。`plugins` 在测试中使用 `table`，源码使用 `grid`、`render`、`protocol` 的类型。构建与运行时依赖见 [发布包设计](../../docs/infinitable-package.md)。

## 关键路径

跨模块链路一链一行；模块内部主流程看代码入口。

- render 主循环：三档失效（region / band / full；各层失效消费策略建层参数化）→ FrameScheduler 单帧收敛 → 各层按策略消费脏区 → 合成上屏；grid 的滚动与 table 的交互/图片/批量更新都汇入这条失效语言
- grid 滚动窗口：ScrollManager 唯一滚动源 → table 的 ListTable 增量维护可视窗口场景 → band 失效进 render 主循环
- 图表经 `createChartPlugin` 提供 `resolveCellChart`，由 `ListTable` 接入 `media` 层缓存。水印通过 `registerPainter` 注册到 `overlay`，打印读取 `GridReadView`。
- 公式求值由宿主传入 `FormulaResolver`。`Sheet` 命令触发 `FormulaEngine` 增量重算，DataDesk 的 `src/domain/formula-column.ts` 为公式列提供取值逻辑。
- 发布入口由 `packages/infinitable/vite.config.ts` 打包、`packages/infinitable/scripts/build-types.mjs` 装配类型。导出快照见 `packages/infinitable/tests/public-surface.test.ts`，产物检查见 `scripts/check-package-exports.mjs`。
