---
title: infinitable 总览
description: infinitable 是高性能 canvas 表格引擎（多层 canvas 失效驱动渲染 + 全量虚拟滚动），npm 包名 infinitable，@cat-kit/core 为 peerDependency 须自装。主入口含六层模块（render/grid/protocol/table/formulas/plugins，core 已拆为 grid+table，协议归位起新增 protocol 契约层）与全部公共导出到文档路径的速查表（主入口显式导出 + ./sheet、./sheet/io、./pivot、./gantt 子路径逐项）；plugins 层插件（watermark/print 为协议插件、chart 为领域面组合模块）均为 createXxxPlugin 工厂对象形态，sheet 能力由 @infinitable/sheet 提供、透视表引擎由 @infinitable/pivot 提供，分别经 infinitable 的 ./sheet、./pivot 子路径转出（XLSX/CSV 导入导出另经 ./sheet/io 子路径）；甘特引擎经 ./gantt 子路径独立转出（@infinitable/gantt 白名单全量，不并入主入口，不实现 EngineAssembly，也不参与共享 engine chunk/插件/打印协议）；protocol 层为引擎装配协议契约包（EngineAssembly/GridReadView/EnginePlugin，纯类型零运行时），table 层承载表格引擎协议面 TableEngine。导出面判据、core 拆分与 0.4.0 协议重塑迁移登记及移出项过渡方案见 apis/exports.md，符号集合被 public-surface 快照测试冻结。
aliases: [infinitable, infinite-table, InfiniTable, 表格引擎, canvas 表格]
keywords: [infinitable, ListTable, createRenderHost, extendsTheme, evaluate, parseFormula, '@infinitable/sheet', '@infinitable/pivot', '@infinitable/gantt', GanttScheduler, GanttGrid, PivotGrid, createChartPlugin, createWatermarkPlugin, createPrintPlugin, ScrollbarOptions, ScrollbarMode, EditorRegistry, CellChartMedia, EngineAssembly, GridReadView, TableEngine, registerPainter, interactiveSelection, SHEET_DEFAULT_ROW_HEIGHT, SHEET_DEFAULT_COL_WIDTH, formatByNumFmt, sheetStyleToEngineStyle, frozenBottomRowCount, ColHeaderHitRegion, BottomCellClickEvent, 引擎装配协议, 虚拟滚动, 安装, 模块列表, canvas, 表格, 插件, 导出面]
---

# infinitable 总览

infinitable 是多层 canvas 失效驱动渲染 + 全量虚拟滚动的高性能表格引擎，npm 包名 `infinitable`（当前 0.4.0，MIT）。构造与首次渲染只处理可视区窗口，10 万~100 万行数据下性能不随数据量劣化；最小构建 gzip 61.4KB。统一入口 `import { ... } from 'infinitable'` 单包显式 re-export 六层：render（canvas 渲染引擎）、grid（共享网格内核：合并/选区/主题/滚动条配置词汇）、protocol（引擎装配协议契约，纯类型零运行时）、table（表格主体 ListTable 与表格引擎协议面 TableEngine）、formulas（公式引擎）、plugins（官方插件：watermark / print 为协议插件——插件对象同时是 `EnginePlugin` 与运行时 handle，任意引擎可挂；chart 为领域面组合模块，经构造缝注入）。原 core 层已拆为 grid + table，插件契约重塑为中立装配协议（均 0.4.0 起，无兼容层，迁移登记见 `apis/exports.md`）。运行环境为浏览器 DOM（无 DOM 环境可注入 `doc` 等构造选项构造并出图，编辑与指针事件能力受限）。电子表格能力经 `infinitable/sheet` 子路径转出（`@infinitable/sheet` 白名单全量），XLSX / CSV 导入导出另经 `infinitable/sheet/io` 子路径转出（0.4.0 起拆出，只用 Sheet / Workbook / SheetGrid 不再加载 XLSX 解析库）；透视表引擎经 `infinitable/pivot` 子路径转出（`@infinitable/pivot` 白名单全量——PivotGrid 领域引擎，包本体 private 不发布）；甘特引擎经 `infinitable/gantt` 子路径独立转出（`@infinitable/gantt` 白名单全量——GanttScheduler / GanttGrid 等，不并入主入口，不实现 EngineAssembly，也不参与共享 engine chunk、插件与打印协议，详见 `../docs/gantt.md`）。五个入口的导出符号集合由 `packages/infinitable/tests/public-surface.test.ts` 快照冻结，判据与逐项清单见 `apis/exports.md`。

## 安装

```bash
bun add infinitable @cat-kit/core
# npm / pnpm / yarn 同理：
# npm install infinitable @cat-kit/core
```

- `@cat-kit/core`（`^1.2.1`）是 peerDependency，必须与 `infinitable` 一起安装：公式引擎的四则运算与 SUM/AVERAGE/ROUND/ABS 精确计算依赖其 `$n`。
- `chart.js` 不在依赖里：chart 插件按需动态 `import('chart.js')`，只用到单元格图表时才安装。
- 仓内 monorepo 开发分层引用（`@infinitable/render` / `grid` / `protocol` / `table` / `formulas` / `plugins`，领域引擎 `@infinitable/sheet` / `@infinitable/pivot` / `@infinitable/gantt` 分别对应 `./sheet` / `./pivot` / `./gantt` 子路径），发布为单包 `infinitable`；使用方一律从 `infinitable`（含上述子路径）导入。

## 模块速查

统一入口与 `./sheet`、`./sheet/io`、`./pivot`、`./gantt` 子路径全部公共导出（含 `CellRef` 消歧：formulas 的 A1 引用保留 `CellRef`，格坐标统一为 `CellAddress`）按下表定位篇目，逐项可 grep 核对。个别符号只在子包公共面、不经发布入口转出，在用途列标注所在包名。

| 导出名 | 用途 | 文档路径 |
| --- | --- | --- |
| `ListTable` | 表格主类：构造选项、生命周期、滚动/冻结/合并/事件/插件注册 | `apis/list-table.md` |
| `ListTableOptions` / `CanvasDocSource` / `ColumnDefine` / `DataRecord` | 构造选项与列定义（`CanvasDocSource` 为文档源注入形态：无 DOM 环境经 `doc` 选项创建 canvas 构造出图） | `apis/list-table.md` |
| `TableModel` / `SheetModel` | 模型直挂接口与内置内存坐标模型 | `apis/list-table.md` |
| `ResolveDisplayValue` / `ResolveCellLink` / `ResolveCellImageLink` | 按格显示与链接解析 hook（取值管线末端；链接格自动链接外观/悬停/单击事件） | `apis/list-table.md` |
| `ScrollbarOptions` / `ScrollbarMode` | 内建滚动条配置（`scrollbar` 选项对象形态：mode/visibility/hideDelay；`mode: 'native'` 浏览器原生滚动条档，0.1.4 起） | `apis/list-table.md` |
| `CellChangeEvent` / `CellRef` / `CellAddress` / `cellKey` / `TableContextMenuEvent` / `CellLink` / `CellLinkClickEvent` / `CellLinkHoverEvent` / `CellLinkLeaveEvent` | 格坐标与事件载荷（`CellAddress` 为 0 基格坐标 `{ col, row }`，0.4.0 起统一格坐标词汇；`cellKey(col, row)` 为格键数值函数，与 `./sheet` 的 `addressKey(addr)` 不是同一个函数；含单元格超链接载荷与悬停/离开/单击事件） | `apis/list-table.md` |
| `ResolveColHeaderStyle` / `ResolveColHeaderRegions` / `ColHeaderHitRegion` / `ColHeaderClickEvent` / `ColHeaderClickListener` | 列头样式 hook、列头交互热区描述/解析（命中热区隔离整列选中）与列头/热区单击事件（`onColHeaderClick`，0.4.0 起新增） | `apis/list-table.md` |
| `ResolveBottomCellStyle` / `ResolveBottomCellRenderer` / `ResolveBottomRowHeaderStyle` / `ResolveBottomRowHeaderRenderer` | 底部冻结行格与底部行头格的样式与自定义渲染 hook | `apis/list-table.md` |
| `BottomCellClickEvent` / `BottomCellClickListener` | 底部冻结格单击事件载荷与监听类型（`onBottomCellClick`） | `apis/list-table.md` |
| `EnginePlugin` / `EngineCapabilities` | 插件契约（mount 只收 EngineAssembly、可返回清理函数；协议插件/领域面插件/注册表插件三分类判据）与引擎可选能力面（`gridRead`/`gridData`/`writableGridData` 按需探测） | `apis/engine-protocol.md` |
| `LayerPainter` / `PainterSlot` / `PainterRegistration` | 整层绘制槽位与注册描述符（`engine.registerPainter` 注册，多绘制器按 `order` 叠加、独立注销；`slot: 'underlay' \| 'overlay'`，0.4.0 起取代 setUnderlayPainter/setOverlayPainter 单写方槽位） | `apis/engine-protocol.md` |
| `extendsTheme` / `TableTheme` / `ThemeOverride` | 主题深覆盖派生与分区 token（含滚动条 token） | `apis/theme-style.md` |
| `CellStyle` / `CellBorder` / `CellBorderEdge` / `projectCellStyle` | 逐格样式、逐边边框与样式投影 | `apis/theme-style.md` |
| `SelectionSnapshot` / `RangeBounds` / `normalizeRange` | 选区快照与归一化 | `apis/interaction-selection.md` |
| `HighlightRange` / `FillDragEndEvent` | sky 浮层高亮区与填充柄拖拽结束事件 | `apis/interaction-selection.md` |
| `ResizeEdge` / `cursorForEdge` / `floatHandleEdge` / `regionBoundsOf` / `regionHandleRect` / `hitRegionHandle` / `hitRegionEdge` / `resizeRegionRect` / `REGION_HANDLE_SIZE` / `REGION_HANDLE_SIZE_ACTIVE` / `REGION_HANDLE_INSET` / `REGION_EDGE_HIT_PX`（+ 类型 `RegionRect` / `RegionHitTarget` / `CellRectSource`） | 区域交互几何：8 方向边词汇与方向光标、浮层缩放手柄→边换算、格区间区域包围盒/右下角手柄/边缘热区命中与拖拽落点应用（纯函数；自 print-form-designer 下沉，方向语义与 FloatObjectLayer 变换手柄单源） | `apis/region-interaction.md` |
| `EditorRegistry` / `CellEditor` / `CellEditorSession` | 编辑器注册表、格级路由与编辑器契约形态（0.4.0 起转出契约类型） | `apis/editing.md` |
| `CellRenderer` | 自定义单元格渲染器（`resolveCellRenderer` hook） | `apis/cell-rendering.md` |
| `CellRange` / `normalizeCellRange` / `sanitizeMerges` / `MergeCellMap` / `MergeOverlapError` | 合并单元格区间模型与重叠消解（`sanitizeMerges` 纯函数 + `MergeOverlapError` 类型化报错 + `warnMergeConflicts` 提示工具；`MergeConflict`/`SanitizedMerges` 类型同行） | `apis/cell-rendering.md` |
| `LoadedImage` / `CellChartMedia` | 加载完成的位图（图片加载器注入面）与图表格媒体描述 | `apis/media-float.md` |
| `FloatObject` / `FloatAnchor` / `FloatGeometry` / `FloatTransformEndEvent` / `FloatDragEndEvent` / `FloatTransformHandle` / `FloatContextMenuEvent` / `ImageLinkClickEvent` / `ImageLinkClickListener` | 浮动对象与锚点/几何词汇、变换/拖拽结束/右键事件（`table.floatObjects` 实例面）、浮动与嵌入图片链接点击事件（`onImageLinkClick`） | `apis/media-float.md` |
| `createRenderHost` / `RenderHostOptions` / `RenderHost` | 渲染宿主（窄接口唯一实现入口） | `apis/render-engine.md` |
| `SceneNode` / `SceneNodeInit` / `SceneEvent` / `SceneEventType` / `SceneEventListener` | 场景树与 federated 事件 | `apis/render-engine.md` |
| `LayerHandle` / `LayerKind` / `LayerOpts` / `Invalidation` / `FrameTask` | 层句柄与三档失效 | `apis/render-engine.md` |
| `Region` / `Size` / `RenderContext` / `RenderCanvas` / `RenderImageSource` | 渲染基础类型（render 层导出，table 层亦转出 `RenderContext`/`Size`） | `apis/render-engine.md` |
| `dashedLine` / `roundRectPath` / `DashPattern` / `DashLineContext` / `RoundRectPathContext` | canvas 路径助手：手动虚线分段铺路径与 arc 拼四角圆角矩形（窄 ctx 接口，RenderContext 与原生 2D 上下文天然满足；主入口与 `@infinitable/render` 包公共面均可导入） | `apis/render-engine.md` |
| `parseCellRef` / `formatCellRef` / `colLetters` / `formatRangeRef` / `createRangeRef` / `CellRef` | A1 地址系统（0 基坐标） | `apis/formula-engine.md` |
| `FormulaError` / `formulaError` / `isFormulaError` / `isFormulaErrorCode` / `FormulaParseError` | 公式错误值体系（7 种错误码） | `apis/formula-engine.md` |
| `parseFormula` / `evaluateAst` / `AstNode` | Pratt 解析器与 AST（`evaluateAst` 对已解析 AST 求值，配合 `parseFormula` 复用语法树；0.4.0 起重新转出） | `apis/formula-engine.md` |
| `collectAstReferences` / `astHasVolatileCall` | AST 静态引用收集 | `apis/formula-engine.md` |
| `DependencyGraph` / `FormulaRefCoord` / `SheetCellCoord` | 公式依赖图（增量重算标脏；formulasOf/affectedBySheet 按表查询） | `apis/formula-engine.md` |
| `scanFormulaReferences` | 容错引用扫描（编辑染色框） | `apis/formula-engine.md` |
| `shiftFormulaText` / `shiftFormulaRefs` / `FormulaShiftResult` / `tokenText` | 公式引用平移（行列插删改写公式文本；`shiftFormulaRefs` 填充柄按行列增量平移）与 token 文本 | `apis/formula-engine.md` |
| `evaluate` / `FormulaResolver` / `FormulaEvalContext` / `ScalarValue` / `EvalValue` / `FormulaEvaluateOptions` | 求值器与宿主取值接口（含自定义函数求值上下文、求值中间值类型与 `options.functions` / `options.lookupCache` 求值选项，0.4.0 起转出选项类型） | `apis/formula-engine.md` |
| `FormulaLookupCache` / `ExactLookupIndex` | 批内查找索引（0.4.0 起转出：`VLOOKUP`/`HLOOKUP`/`MATCH` 精确匹配共享首列/首行哈希索引，宿主按求值批次创建并经 `options.lookupCache` 注入，批次结束即销毁） | `apis/formula-engine.md` |
| `FORMULA_FUNCTION_CATEGORIES` / `registerFormulaFunction` / `getFormulaFunction` / `getFormulaFunctionInfo` / `listFormulaFunctions` / `FormulaFunction` / `FormulaFunctionInfo` / `FormulaFunctionCategory` / `FormulaFunctionOverrides` | 函数注册表读写（49 内置函数元数据 + 全局自定义函数注册 + 实例函数集 `evaluate` 的 `options.functions`） | `apis/formula-engine.md` |
| `infinitable/sheet` | 电子表格模型、工作簿、命令、重算和 SheetGrid 视图适配，仓内入口为 `@infinitable/sheet` | `apis/sheet.md` |
| `addressKey` / `colIndexToName` / `colNameToIndex` / `parseAddress` / `formatAddress` / `createRange` / `parseRange` / `formatRange` / `rangesEqual` / `rangesIntersect` / `rangeContainsAddress` / `boundingBox` / `iterateRange` / `CellAddress` / `SheetRange` | sheet 地址系统（A1 名称与区间运算，与 formulas 的 A1 坐标系统分立；0.4.0 起消歧改名：地址键函数 `cellKey` → `addressKey`、区间类型 `CellRange` → `SheetRange`） | `apis/sheet.md` |
| `NUMERIC_TEXT_RE` / `normalizeInputValue` / `inferCellType` / `isEmptyCellData` / `cellDataEqual` / `CellStore` / `CellType` / `CellValue` / `CellData` / `CellSnapshotItem` | sheet 单元格存储与输入归一化 | `apis/sheet.md` |
| `cellMetaKey` / `cellMetaKeyFrom` / `cloneCellMetaPayload` / `cellMetaPayloadEqual` / `CellMetaStore` / `CELL_READONLY_META_NAMESPACE` / `CELL_IMAGE_META_NAMESPACE` / `CELL_LINK_META_NAMESPACE` / `CellMetaSnapshotItem` / `CellImagePayload` / `CellLinkPayload` | sheet 单元格元数据存储（含按格嵌入图与超链接载荷命名空间） | `apis/sheet.md` |
| `BORDER_SIDES` / `BORDER_STYLE_WIDTH` / `BORDER_EDGE_DEFAULTS` / `FONT_STYLE_KEYS` / `ALIGN_STYLE_KEYS` / `StylePool` / `composeCellStyles` / `buildBorderPresetItems` / `BorderLineStyle` / `BorderSide` / `BorderEdge` / `HorizontalAlign` / `VerticalAlign` / `CellFont` / `CellAlign` / `SheetCellStyle` / `StyleId` / `SheetCellStylePatch` / `NumFmt` / `BorderPreset` / `BorderPresetItem` | sheet 样式池、样式合成与边框预设（0.4.0 起消歧改名：`CellStyle` → `SheetCellStyle`、`CellStylePatch` → `SheetCellStylePatch`，与主入口同名类型区分） | `apis/sheet.md` |
| `MergeManager` / `SelectionModel` / `computeFillTargetRange` / `generateFill` / `findAll` / `findNext` / `findNextFrom` / `findPrev` / `findPrevFrom` / `MergedCellKind` / `CellInfo` / `MergeResult` / `SheetSelectionState` / `FillDirection` / `GenerateFillOptions` / `FindOptions` / `FindMatch` | sheet 合并区、选区模型、填充生成与查找（0.4.0 起消歧改名：`SelectionState` → `SheetSelectionState`） | `apis/sheet.md` |
| `Sheet` / `Workbook` / `FormulaEngine` / `TypedEventEmitter` / `FrozenState` / `SheetSnapshot` / `SheetEvents` / `WorkbookEvents` / `WorkbookOptions` / `FormulaEngineOptions` / `AddSheetOptions` / `AddSheetCellInput` | sheet 模型、多表簿（构造注入实例函数集 + `recalcAllFormulas` 全量重算）、公式引擎门面（实例函数集 `functions`/`registerFunction`/`recalcAll`）与事件基类 | `apis/sheet.md` |
| `HistoryManager` / `CommandRegistry` / `defaultCommandRegistry` / `SetCellValueCommand` / `SetCellFormulaCommand` / `SetCellStyleCommand` / `SetAxisStyleCommand` / `InsertCellsCommand` / `MergeCellsCommand` / `UnmergeCellsCommand` / `MergeCellsBatchCommand` / `InsertImageCommand` / `RemoveImageCommand` / `UpdateImageCommand` / `SetCellMetaCommand` / `ClearCellMetaCommand` / `SetCellLinkCommand` / `ClearCellLinkCommand` / `InsertCellImageCommand` / `RemoveCellImageCommand` / `HistoryState` / `PatchDirection` / `CellPatch` / `MergePatch` / `StructureChange` / `StructurePatch` / `SnapshotPatch` / `ImagePatch` / `CellMetaPatch` / `AxisStylePatch` / `Patch` / `Mutation` / `CommandResult` / `CommandContext` / `Command` / `SetCellValueItem` / `SetCellValueParams` / `SetCellFormulaParams` / `SetCellStyleItem` / `SetCellStyleParams` / `SetAxisStyleItem` / `SetAxisStyleParams` / `InsertCellsParams` / `MergeCellsParams` / `UnmergeCellsParams` / `MergeCellsBatchParams` / `InsertImageParams` / `RemoveImageParams` / `ImageUpdateFields` / `UpdateImageParams` / `SetCellMetaParams` / `ClearCellMetaParams` / `SetCellLinkParams` / `ClearCellLinkParams` / `InsertCellImageParams` / `RemoveCellImageParams` | sheet 命令族（撤销栈与可注册命令面） | `apis/sheet.md` |
| `createImageId` / `cloneImageAnchor` / `cloneSheetImage` / `IMAGE_MIME` / `SheetImageType` / `SheetImageAnchor` / `SheetImage` / `ImageInput` / `ImageFitMode` | sheet 浮动图片锚点与克隆（`IMAGE_MIME` 类型→MIME 映射、`ImageFitMode` 嵌入图 fit 档） | `apis/sheet.md` |
| `exportWorkbookXlsx` / `exportSheetXlsx` / `exportSheetCsv` / `importXlsx` / `importCsv` / `replaceWorkbookWithSnapshots` / `SheetReplaceItem` | 从 `infinitable/sheet/io` 导入 XLSX、CSV 读写和快照替换能力，仓内入口为 `@infinitable/sheet/io` | `apis/sheet.md` |
| `SHEET_DEFAULT_ROW_HEIGHT` / `SHEET_DEFAULT_COL_WIDTH` / `formatByNumFmt` / `sheetStyleToEngineStyle` | sheet 显示链纯投影：内置缺省行高/列宽（28px/80px，模型未声明默认尺寸的回落值）、numFmt 数字显示文本格式化、sheet 样式 → 引擎样式纯映射；导出/打印适配与屏上渲染共用同一显示口径（所见即所打，P8 打印供数起公开） | `apis/sheet.md` |
| `snapshotContentBounds` / `clampSnapshotToBounds` / `ContentBounds` | 快照内容包围盒与按包围盒裁剪：cells/meta/merges/images/行列尺寸/行列默认样式/数据块七类来源取最大行列 + 1，空内容回落 1×1、不尊重声明行列数；裁剪时越界合并区/图片整条丢弃、styles 池与选区原样保留（经 `./sheet` 子路径转出） | `apis/sheet.md` |
| `insertSnapshotRows` / `deleteSnapshotRows` | 快照行平移纯变换：插/删行时值/公式原文/meta/合并区/行高/行样式随行平移，列向字段与 styles 池不动；**不平移公式引用**——与命令级结构变换（`Sheet.insertRows`/`deleteRows`）有意分叉（经 `./sheet` 子路径转出） | `apis/sheet.md` |
| `createSnapshotPrintSource` | 快照 → 打印数据源适配：还原进只读 Sheet 模型逐项映射，返回协议 `GridReadView` 读取面（行高列宽回落内置缺省与屏上同口径，merges 为扁平区间形状；经 `./sheet` 子路径转出） | `apis/sheet.md` |
| `SheetGrid` / `ResolveCellRenderer` / `SheetGridOptions` / `SelectionInterceptMeta`（选区拦截手势载荷） / `ScrollbarOptions`（grid 同形再导出，`mode: 'native'` 档） / `ResolveCellStyleHook` / `ResolveDisplayValue` / `SheetGridContextMenuInfo` / `SheetGridContextMenuKind` / `SheetGridHeaderOptions` / `GridCellEditor` / `GridEditorRect` / `GridEditorSession` / `SheetGridEditorsOptions` / `CellRenderer` / `CellRenderTarget` | SheetGrid 装配（Sheet 模型 ↔ ListTable 适配层） | `apis/sheet.md` |
| `@infinitable/pivot` 全部符号经 `infinitable` 的 `./pivot` 子路径转出（透视表领域引擎：行维度树多列树形布局 × 列维度多级表头 × 度量交叉聚合，包本体 private 不发布），按域分见下列各行 | 透视表引擎装配与领域操作（运行时勾选/折叠/下钻，结构原地落地不重建实例） | `apis/pivot.md` |
| `infinitable/gantt` 全部符号（`@infinitable/gantt` 白名单全量：10 值 `GanttGrid` / `GanttRowLayout` / `GanttScheduler` / `MAX_SEARCH_MS` / `TIME_PRECISION_MS` / `TaskIndex` / `TimeAxis` / `createGanttTheme` / `defaultGanttTheme` / `scheduleWork` + 62 类型） | 独立甘特子路径：UTC 毫秒半开排期、工作日历与交集、连续/中断、FS 依赖间隔、资源冲突策略、预览/提交失败、左 DOM + 右 Canvas 共享帧快照、拖动事件与主题自绘；不并入主入口，不走 `EngineAssembly`/打印协议 | `../docs/gantt.md` |
| `PivotGrid` / `PivotModel` / `PivotGridOptions` / `PivotDimension` / `PivotMeasure` / `PivotAggregator` / `PivotRecord` / `PivotRow` / `PivotColumn` / `PivotCellDrillEvent`（双击下钻载荷） / `PIVOT_ROW_HEIGHT` / `PIVOT_HEADER_BACKGROUND` / `PIVOT_SUBTOTAL_BACKGROUND` / `PIVOT_GRAND_BACKGROUND`（冒烟像素断言锚点常量） | 透视表引擎（实现 EngineAssembly 转发面，协议插件可跨引擎挂载）、聚合模型（TableModel 数据面）与领域词汇 | `apis/pivot.md` |
| `EngineAssembly` / `GridReadView` / `GridDataModel` / `WritableGridDataModel` / `EngineTheme` / `EngineThemeOverride` / `EngineFrameStyle` / `EngineScrollbarTokens` / `CellChangeEvent` | 引擎装配协议契约包 `@infinitable/protocol`（纯类型零运行时，协议归位起独立成包）：中立本体（渲染宿主 + 视口尺寸 + 主题 + painter 注册槽位 + 插件槽位 + 生命周期，四类平级引擎公共装配路径）与可选能力面 `capabilities`（`gridRead` 导出读取面读引擎有效数据/样式/几何/合并区/图片引用、`gridData` 数据面、`writableGridData` 回写）、协议主题词汇 | `apis/engine-protocol.md` |
| `TableEngine` | 表格引擎协议面（中立本体的 table 领域增量：视口/滚动/冻结合并/选区/编辑，SheetGrid 等适配层消费） | `apis/list-table.md` |
| `createChartPlugin` / `ChartPluginOptions` / `ChartPluginHandle` | 图表插件工厂与句柄 | `apis/chart-watermark-plugin.md` |
| `ChartCellDeclaration` / `ChartDatasetDeclaration` / `ChartDatasetSpec` / `ChartSpec` / `ChartSpecType` / `ChartType` / `ChartCellMedia` / `ChartCellMediaSize` | 单元格图表声明、规范化与媒体描述类型（0.4.0 起转出媒体描述） | `apis/chart-watermark-plugin.md` |
| `createWatermarkPlugin` / `WatermarkHandle` / `WatermarkTextConfig` / `WatermarkPluginOptions` | 水印插件工厂（第二参数 `WatermarkPluginOptions` 可注入离屏画布工厂 `canvasFactory`，0.4.0 起新增）、句柄与配置 | `apis/chart-watermark-plugin.md` |
| `createPrintPlugin` / `PrintPluginOptions` / `PrintPluginHandle` | 打印插件工厂与句柄（分页/文档构建/打印输出/预览经 handle 方法；供数两路：`options.source` 显式给 `GridReadView`，或缺省取挂载引擎 `capabilities.gridRead`，两者皆缺时 handle 方法 fail-fast） | `apis/print-plugin.md` |
| `PrintConfig` / `PrintPaperPreset` / `PrintPaperSpec` / `PrintOrientation` / `PrintMargin` / `PrintScaleMode` / `PrintPagingMode` / `PrintHeaderFooterConfig` / `PrintHeaderFooterSection` | 打印配置（打印数据源为协议 `GridReadView`，见 `apis/engine-protocol.md`） | `apis/print-plugin.md` |
| `derivePrintableArea` / `PrintableArea` | 可用打印区域推导：96dpi mm→px、margin 单值四边同距或对象缺边回落 48px、页眉页脚缺省预留 32px、可用宽高下限 0；`paginate`/`openPreview` 同一推导入口（主入口与 `@infinitable/plugins` 包公共面均可导入） | `apis/print-plugin.md` |
| 公开 API 导出清单 | 主入口及 `./sheet`、`./sheet/io`、`./pivot`、`./gantt` 的导出范围、变更说明与快照校验 | `apis/exports.md` |

指南：`guide/quick-start.md`（快速上手）、`guide/performance-virtual-scroll.md`（大数据量性能与虚拟滚动）、`guide/plugin-integration.md`（插件接入：图表/水印/表格插件契约）。

> [!WARNING]
> - 0.1.2 起公共导出面大幅收敛（已生效于现行 0.1.3）：core 的 `ScrollManager`/`ModelBinding`/`CellValuePipeline`/`SelectionState`/`InteractionOverlay`/`EditManager`/`createTextEditor`/`ImageService`/`MediaCache`/`FloatObjectLayer`/`CellNode`/网格布局纯函数族、formulas 的 `tokenizeFormula`/`coerceTo*` 族（`evaluateAst` 0.4.0 起重新转出；注册表写入 `registerFormulaFunction` 族后随 `@infinitable/sheet` 模型层公共化）、plugins 的 `SheetStore`/`SheetBook`/`snapshot`/`restore`/`excelKeymapPreset`/`bindFillGeneration`/`UndoStack`/`paginate`/`printPages`/`openPrintPreview` 等散装符号不再从 `infinitable` 导出——滚动/选区/编辑/媒体/布局等内部原语经引擎内置接线消费，插件能力改经 `createXxxPlugin` 工厂的 handle 方法消费（逐篇见各 API 文档「注意事项」的破坏性变更条目）。
> - `defaultTheme` 不再导出：默认主题值经 `extendsTheme()` 派生结果或 `table.getTheme()` 读取。
> - `scrollbar` 选项类型从 `boolean` 变为 `boolean | ScrollbarOptions`（`true`/缺省语义不变）。
> - 0.4.0 起插件契约重塑：`TablePlugin` 更名 `EnginePlugin`（mount 只收 `EngineAssembly`，可返回清理函数）；`setUnderlayPainter`/`setOverlayPainter` 移除，改 `registerPainter` 注册（`UnderlayPainter`/`OverlayPainter` 类型由 `LayerPainter`/`PainterSlot`/`PainterRegistration` 取代）；`EngineReadView` 与打印供数 `PrintSource` 合一为 `GridReadView`，数据面/读取面移到 `engine.capabilities` 可选能力；`GridCellRef` 别名移除（格坐标统一 `CellAddress`）；`./sheet` 的 `CellRange`/`CellStyle`/`CellStylePatch`/`SelectionState`/`cellKey` 消歧改名为 `SheetRange`/`SheetCellStyle`/`SheetCellStylePatch`/`SheetSelectionState`/`addressKey`，XLSX/CSV 导入导出拆至 `./sheet/io` 子路径；`createEnginePrintSource` 移除（print 插件 `source` 可选，缺省取挂载引擎 `capabilities.gridRead`）——逐条迁移写法见 `apis/exports.md` 与各篇「注意事项」。
> - 0.1.4 起主入口消灭星号导出、改为显式具名导出，且与 `./sheet`、`./pivot` 子路径的符号集合被 `public-surface.test.ts` 快照冻结（判据与清单见 `apis/exports.md`）——显式面与 0.1.3 事实面逐符号一致，既有 import 不受影响；此后增删导出必须显式改快照与本文档速查表（后增 `./sheet/io`、`./gantt` 子路径同受快照约束）。
