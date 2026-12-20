---
title: 导出面判据与清单
description: infinitable 对外导出面的判定判据、逐项清单（导出/不导出与理由）、core 拆分与 0.4.0 协议重塑迁移登记（无兼容层，破坏性变更明示）、移出项与过渡方案、0.1.x 已发布使用者兼容结论。主入口（render/grid/protocol/table/formulas/plugins 六层显式转售）、./sheet 子路径（@infinitable/sheet 白名单）、./sheet/io 子路径（XLSX/CSV 导入导出）、./pivot 子路径（@infinitable/pivot 白名单）与独立 ./gantt 子路径（@infinitable/gantt 白名单，不并入主入口）的符号集合由 packages/infinitable/tests/public-surface.test.ts 快照冻结。
aliases: [exports, 导出面, 公共 API, public surface, API 面, 导出清单]
keywords: [导出面, public API, export, 快照冻结, public-surface, 显式导出, 星号导出, 0.1.x, 兼容性, CellRef, CellAddress, GridReadView, ScrollbarOptions, ScrollbarMode, 移出, deprecation, core 拆分, grid, table, EngineAssembly, TableEngine, createSnapshotPrintSource, derivePrintableArea, dashedLine, roundRectPath, sheet/io, 引擎装配协议, GanttGrid, GanttScheduler, gantt]
---

# 导出面判据与清单

infinitable 对外有五个发布入口：主入口 `infinitable`（npm 单包，re-export render / grid / protocol / table / formulas / plugins 六层公共 API）、子路径 `infinitable/sheet`（`@infinitable/sheet` 白名单全量转售）、子路径 `infinitable/sheet/io`（XLSX / CSV 导入导出与快照替换，0.4.0 起自 `./sheet` 拆出，只用 `Sheet` / `Workbook` / `SheetGrid` 的宿主不再加载 XLSX 解析库）、子路径 `infinitable/pivot`（`@infinitable/pivot` 白名单全量转售——透视表领域引擎，下游不依赖仓内私有包 `@infinitable/pivot`）与独立子路径 `infinitable/gantt`（`@infinitable/gantt` 白名单全量转售——框架无关甘特引擎，不并入主入口，不实现 `EngineAssembly`，不参与共享 `engine` chunk/插件/打印协议）。五个入口的导出符号集合由 `packages/infinitable/tests/public-surface.test.ts` 以显式快照冻结——增删导出必须显式改快照才能通过，防止内部实现经星号转售泄漏成事实公共 API。源码同时断言各入口不含星号导出语句（仓内 grep `export *` 于 `packages/infinitable/src/` 应零命中）。

## 判据

各发布入口（主入口 / `./sheet` / `./sheet/io` / `./pivot` / `./gantt` 子路径）与各子包 `src/index.ts` 同一判据，逐项判定：

**导出**——稳定公共 API：

- 类型：构造/选项/事件载荷/插件契约等对外形态（`ListTableOptions`、`SheetGridOptions`、`EnginePlugin`、命令参数类型族…）。
- 配置对象与常量：主题、样式键集、边框预设等可定制面（`extendsTheme`、`BORDER_SIDES`…）。
- 注册函数：宿主注入扩展点的写入面（`registerFormulaFunction`、`EditorRegistry`、`defaultCommandRegistry`…）。
- 插件接口与工厂：`EnginePlugin` 契约、`createChartPlugin` / `createWatermarkPlugin` / `createPrintPlugin` 工厂及其 handle/配置类型。

**不导出**——下列性质的符号不进发布面（包间接线统一走子包公共入口，深路径消费已移除）：

- 内部实现细节：滚动状态源（`ScrollManager`）、模型绑定（`ModelBinding`）、取值管线（`CellValuePipeline`）、分词原语（`tokenizeFormula`）、`coerceTo*` 强转族、chart-loader/渲染实现等。
- 实验性 API：未定稿能力，不进发布面。
- 跨层内部工具：为其它包内部接线服务的原语（grid 布局/滚动/滚动条装配纯函数族、`MediaCache`、`CellNode` 等；包间接线统一走子包公共入口——table 经 `@infinitable/grid/src/<module>` 的深路径消费与 grid 的 `./src/*` exports 条目已移除，仓内 `@infinitable/grid/src` 零引用）。

支撑口径（满足其一即可保留在公共面）：仓内非测试消费（playground / 跨包公共入口）、红线文档面（`docs/plugin-interface-map.md` 红线 + `agent-docs/index.md` 速查表逐项覆盖）。同名消歧（0.4.0 起）：formulas 的 A1 引用保留 `CellRef`（配 `parseCellRef`/`formatCellRef`/`createRangeRef`）；格坐标统一为 protocol 的 `CellAddress`（`{ col, row }`），旧 `GridCellRef` 别名已移除。主入口的 `cellKey(col, row)`（grid 格键，入参两坐标）与 `./sheet` 的 `addressKey(addr)`（入参 `CellAddress` 对象）键值同源但入参形态不同，不是同一个函数。同源去重：`RenderContext`/`Size`（render 定义）与 `EnginePlugin`（protocol 定义、table/plugins 亦转出）在主入口各从定义包导出一次。

## 主入口逐项清单（src/index.ts）

按包分组；组内符号的保留理由是组级判据，个别符号另有特别说明。全部符号可在 `agent-docs/index.md` 速查表逐项 grep 到文档路径。

| 分组 | 符号 | 理由 |
| --- | --- | --- |
| render 值 | `createRenderHost`、`SceneNode`、`dashedLine`、`roundRectPath` | 渲染宿主装配唯一入口与场景树节点（宿主注入 host 必用）；命令式路径助手（RenderContext 无 `setLineDash`/`roundRect`，overlay painter 消费者铺虚线/圆角路径用，本轮起转出） |
| render 类型 | `RenderHostOptions`、`SceneEventListener`、`SceneNodeInit`、`SceneEvent`、`SceneEventType`、`FrameTask`、`Invalidation`、`LayerHandle`、`LayerKind`、`LayerOpts`、`Region`、`RenderCanvas`、`RenderContext`、`RenderHost`、`RenderImageSource`、`Size`、`DashPattern`、`DashLineContext`、`RoundRectPathContext`、`CanvasFactory` | 渲染窄接口的对外形态：宿主选项、federated 事件、层句柄与三档失效、绘制上下文与基础几何（自定义 CellRenderer / 整层 painter 消费）、路径助手的图案与窄 ctx 接口；`CanvasFactory` 为离屏画布工厂注入形态（无头 / 无 DOM 环境经 `ListTableOptions.doc` 消费，0.4.0 起新增） |
| grid 值 | `extendsTheme`、`normalizeCellRange`、`normalizeRange`、`cellKey`、`MergeCellMap`、`MergeOverlapError`、`sanitizeMerges`、`warnMergeConflicts`、`cursorForEdge`、`floatHandleEdge`、`hitRegionEdge`、`hitRegionHandle`、`regionBoundsOf`、`regionHandleRect`、`resizeRegionRect`、`REGION_HANDLE_SIZE`、`REGION_HANDLE_SIZE_ACTIVE`、`REGION_HANDLE_INSET`、`REGION_EDGE_HIT_PX` | 共享网格内核的合并区集合与重叠消解、选区段归一化、主题派生公共工具（`MergeCellMap`/`MergeOverlapError`/`sanitizeMerges`/`warnMergeConflicts` 为合并区集合与重叠消解，0.2.0 起新增）；`cellKey(col, row)` 为格键数值函数（0.4.0 起新增；与 `./sheet` 的 `addressKey` 入参形态不同，见判据节消歧）；区域交互几何（自 print-form-designer 下沉：8 方向 resize 光标与浮层缩放手柄→方向换算、格区间区域包围盒/右下角手柄/边缘拖拽命中与应用及手柄尺寸常量——宿主画布自绘区域 overlay 与命中拦截直用，方向语义与 FloatObjectLayer 变换手柄单源） |
| grid 类型 | `CellRange`、`CellStyle`、`CellBorder`、`CellBorderEdge`、`TableTheme`、`ThemeOverride`、`RangeBounds`、`SelectionSnapshot`、`SanitizedMerges`、`MergeConflict`、`LoadedImage`、`FloatAnchor`、`FloatGeometry`、`FloatTransformHandle`、`ScrollbarOptions`、`ScrollbarMode`、`ResizeEdge`、`RegionRect`、`RegionHitTarget`、`CellRectSource` | 网格内核的格/样式/主题/选区/媒体/浮动层词汇：选区状态与视口/文本读取所依赖的选区快照形态在此层；`FloatAnchor`/`FloatGeometry` 为浮动对象锚点与几何词汇（0.4.0 起转出）；`ScrollbarOptions`/`ScrollbarMode` 为内建滚动条配置（`scrollbar` 选项对象形态，`mode: 'native'` 原生滚动条档，0.1.4 起新增）；`ResizeEdge`/`RegionRect`/`RegionHitTarget`/`CellRectSource` 为区域交互几何词汇（与值侧同轮转出） |
| table 值 | `ListTable`、`SheetModel`、`EditorRegistry`、`projectCellStyle` | 表格主类、内置模型、编辑器注册表、样式投影纯函数（样式解析链公共面可达） |
| table 类型 | `ListTableOptions`、`CanvasDocSource`、`ColumnDefine`、`DataRecord`、`TableModel`、`ResolveDisplayValue`、`TableContextMenuEvent`、`CellRenderer`、`CellEditor`、`CellEditorSession`、`HighlightRange`、`FillDragEndEvent`、`FloatObject`、`FloatDragEndEvent`、`FloatContextMenuEvent`、`FloatTransformEndEvent`、`CellChartMedia`、`CellLink`、`CellLinkClickEvent`、`CellLinkHoverEvent`、`CellLinkLeaveEvent`、`ResolveCellLink`、`ResolveCellImageLink`、`ImageLinkClickEvent`、`ImageLinkClickListener`、`ColHeaderHitRegion`、`ColHeaderClickEvent`、`ColHeaderClickListener`、`ResolveColHeaderRegions`、`ResolveColHeaderStyle`、`ResolveBottomCellRenderer`、`ResolveBottomCellStyle`、`ResolveBottomRowHeaderRenderer`、`ResolveBottomRowHeaderStyle`、`BottomCellClickEvent`、`BottomCellClickListener` | 构造/列/模型/事件/选区/编辑/媒体/浮动层的公共形态；`CanvasDocSource` 为文档源注入形态（`ListTableOptions.doc`：无 DOM 环境经它创建 canvas，构造与出图不依赖全局 document）；`CellEditor`/`CellEditorSession` 为编辑器契约形态（`EditorRegistry` 注册面，0.4.0 起转出）；`CellLink`/`ResolveCellLink` 与三个链接事件为单元格超链接载荷与事件，`ResolveCellImageLink`/`ImageLinkClick*` 为嵌入图链接 hook 与点击事件；`ColHeaderHitRegion`/`ResolveColHeaderRegions`/`ResolveColHeaderStyle` 与 `ColHeaderClickEvent`/`ColHeaderClickListener` 为列头样式、热区描述/解析 hook 与热区/列头单击事件（0.4.0 起新增）；`ResolveBottomCell*`/`ResolveBottomRowHeader*` 与 `BottomCellClick*` 为底部冻结行样式/渲染 hook 与点击事件载荷 |
| protocol 契约 | `EngineAssembly`、`EngineCapabilities`、`EnginePlugin`、`EngineTheme`、`EngineThemeOverride`、`EngineFrameStyle`、`EngineScrollbarTokens`、`GridReadView`、`GridDataModel`、`WritableGridDataModel`、`LayerPainter`、`PainterRegistration`、`PainterSlot`、`CellAddress`、`CellChangeEvent` | 引擎装配协议契约包 `@infinitable/protocol`（纯类型零运行时，协议归位起独立成包）：中立本体（渲染宿主 + 视口尺寸 + 主题 + painter 注册槽位 + 插件槽位 + 生命周期，四类平级引擎的公共装配路径）、可选能力面 `EngineCapabilities`（`gridRead` 导出读取 / `gridData` 数据面 / `writableGridData` 回写，导出类插件读取引擎有效数据/样式/几何/合并区/图片引用）、插件契约（协议插件/领域面插件/注册表插件三分类）与槽位/事件/坐标词汇 |
| table 协议面 | `TableEngine` | 表格领域公共操作增量（中立本体的 table 领域面），SheetGrid 等适配层按协议面消费 table 引擎 |
| formulas 值 | `colLetters`、`parseCellRef`、`formatCellRef`、`formatRangeRef`、`createRangeRef`、`formulaError`、`isFormulaError`、`isFormulaErrorCode`、`FormulaParseError`、`tokenText`、`parseFormula`、`evaluateAst`、`astHasVolatileCall`、`collectAstReferences`、`DependencyGraph`、`scanFormulaReferences`、`shiftFormulaText`、`shiftFormulaRefs`、`evaluate`、`FormulaLookupCache`、`FORMULA_FUNCTION_CATEGORIES`、`getFormulaFunction`、`getFormulaFunctionInfo`、`listFormulaFunctions`、`registerFormulaFunction` | A1 地址系统、错误值体系、Pratt 解析、AST 求值与静态分析、依赖图、容错引用扫描、引用平移（`tokenText` 随引用级文本改出公共化）、求值器、批内查找索引（`FormulaLookupCache`，0.4.0 起新增：`VLOOKUP`/`HLOOKUP`/`MATCH` 精确匹配共享首列/首行哈希索引，经 `evaluate` 的 `options.lookupCache` 注入）、函数注册表读写（宿主自定义函数注册面）；`evaluateAst` 0.4.0 起重新转出（对已解析 `AstNode` 求值，配合 `parseFormula` 复用语法树） |
| formulas 类型 | `CellRef`（原名）、`RangeRef`（A1 区间引用）、`FormulaError`、`AstNode`、`FormulaRefCoord`、`SheetCellCoord`、`FormulaShiftResult`、`FormulaEvalContext`、`FormulaResolver`、`ScalarValue`、`EvalValue`（求值中间值：自定义函数 impl 的入参与返回）、`ScannedReference`（容错引用扫描结果）、`FormulaEvaluateOptions`（`evaluate`/`evaluateAst` 的 `options.functions`/`options.lookupCache` 口径，0.4.0 起转出）、`ExactLookupIndex`（精确匹配查找索引词汇，0.4.0 起转出）、`FormulaFunction`、`FormulaFunctionCategory`、`FormulaFunctionInfo`、`FormulaFunctionOverrides`（实例函数集，`evaluate` 的 `options.functions`） | 地址/区间/错误/AST/依赖/平移/求值上下文（自定义函数求值需要）/扫描/注册表元数据与实例函数集、查找索引形态 |
| plugins 值 | `createChartPlugin`、`createWatermarkPlugin`、`createPrintPlugin`、`derivePrintableArea` | 官方插件工厂（watermark / print 为协议插件：插件对象同时是 EnginePlugin 与运行时 handle，任意引擎可挂；chart 为领域面组合模块，经 `ListTableOptions.resolveCellChart` 构造缝注入）；print 供数经 `PrintPluginOptions.source`（`GridReadView`）显式传入或挂载引擎能力探测（`capabilities.gridRead`）缺省供数；`derivePrintableArea` 为纸张可打印区推导（mm→px，与 print 插件分页同口径，本轮起转出） |
| plugins 类型 | `ChartPluginOptions`、`ChartPluginHandle`、`ChartCellDeclaration`、`ChartDatasetDeclaration`、`ChartDatasetSpec`、`ChartSpec`、`ChartSpecType`、`ChartType`、`ChartCellMedia`、`ChartCellMediaSize`、`WatermarkHandle`、`WatermarkPluginOptions`、`WatermarkTextConfig`、`PrintPluginOptions`、`PrintPluginHandle`、`PrintConfig`、`PrintPaperPreset`、`PrintPaperSpec`、`PrintOrientation`、`PrintMargin`、`PrintScaleMode`、`PrintPagingMode`、`PrintHeaderFooterConfig`、`PrintHeaderFooterSection`、`PrintableArea` | 三插件的配置与声明/预设形态（`WatermarkTextConfig` 与打印水印共享同一模型，经插件入口一并转出；`WatermarkPluginOptions` 为水印离屏画布工厂注入形态，0.4.0 起新增；`ChartCellMedia`/`ChartCellMediaSize` 为图表格媒体描述与尺寸词汇，0.4.0 起新增） |

## ./sheet 子路径逐项清单（src/sheet.ts，82 值 + 103 类型）

与 `packages/sheet/src/index.ts` 白名单同步维护（同判据、同集合）。公式引擎 API 不在此转售（下游直接 `import '@infinitable/formulas'`）。分组与理由：

| 分组 | 符号 |
| --- | --- |
| 地址系统 | `addressKey`、`colIndexToName`、`colNameToIndex`、`parseAddress`、`formatAddress`、`createRange`、`parseRange`、`formatRange`、`rangesEqual`、`rangesIntersect`、`rangeContainsAddress`、`boundingBox`、`iterateRange`；类型 `CellAddress`、`SheetRange` |
| 单元格存储 | `NUMERIC_TEXT_RE`（输入归一化判值口径，伴生公共）、`normalizeInputValue`、`inferCellType`、`isEmptyCellData`、`cellDataEqual`、`CellStore`；类型 `CellType`、`CellValue`、`CellData`、`CellSnapshotItem` |
| 单元格元数据 | `cellMetaKey`、`cellMetaKeyFrom`、`cloneCellMetaPayload`、`cellMetaPayloadEqual`、`CellMetaStore`、`CELL_READONLY_META_NAMESPACE`、`CELL_IMAGE_META_NAMESPACE`、`CELL_LINK_META_NAMESPACE`；类型 `CellMetaSnapshotItem`、`CellImagePayload`、`CellLinkPayload` |
| 样式 | `BORDER_SIDES`、`BORDER_STYLE_WIDTH`、`BORDER_EDGE_DEFAULTS`、`FONT_STYLE_KEYS`、`ALIGN_STYLE_KEYS`、`StylePool`、`composeCellStyles`、`buildBorderPresetItems`；类型 `BorderLineStyle`、`BorderSide`、`BorderEdge`、`HorizontalAlign`、`VerticalAlign`、`CellFont`、`CellAlign`、`SheetCellStyle`、`StyleId`、`SheetCellStylePatch`、`NumFmt`、`BorderPreset`、`BorderPresetItem` |
| 合并/选区/填充/查找 | `MergeManager`、`SelectionModel`、`computeFillTargetRange`、`generateFill`、`findAll`、`findNext`、`findNextFrom`、`findPrev`、`findPrevFrom`；类型 `MergedCellKind`、`CellInfo`、`MergeResult`、`SheetSelectionState`、`FillDirection`、`GenerateFillOptions`、`FindOptions`、`FindMatch` |
| 模型与簿 | `Sheet`、`Workbook`、`FormulaEngine`（组合 @infinitable/formulas 的图簿联动门面 + 实例函数集）、`TypedEventEmitter`（Sheet/Workbook 事件基类，宿主自定义事件源同基类）；类型 `FrozenState`、`SheetSnapshot`、`SheetEvents`、`WorkbookEvents`、`WorkbookOptions`（构造注入实例函数集）、`FormulaEngineOptions`（`functions` / `registerFunction` / `recalcAll` 口径）、`AddSheetOptions`、`AddSheetCellInput` |
| 命令与撤销 | `HistoryManager`、`CommandRegistry`、`defaultCommandRegistry` 与 17 个 `XxxCommand` 类；类型 `HistoryState`、`PatchDirection`、`CellPatch`、`MergePatch`、`StructureChange`、`StructurePatch`、`SnapshotPatch`、`ImagePatch`、`CellMetaPatch`、`AxisStylePatch`、`Patch`、`Mutation`、`CommandResult`、`CommandContext`、`Command`、`SetCellValueItem` 与各命令 `*Params` 族 |
| 图片 | `createImageId`、`cloneImageAnchor`、`cloneSheetImage`、`IMAGE_MIME`；类型 `SheetImageType`、`SheetImageAnchor`、`SheetImage`、`ImageInput`、`ImageFitMode` |
| IO（独立子路径 `./sheet/io`） | `exportWorkbookXlsx`、`exportSheetXlsx`、`exportSheetCsv`、`importXlsx`、`importCsv`、`replaceWorkbookWithSnapshots`；类型 `SheetReplaceItem` |
| 显示链纯投影 | `SHEET_DEFAULT_ROW_HEIGHT`、`SHEET_DEFAULT_COL_WIDTH`（内置缺省行高/列宽 px：模型未声明 `defaultRowHeight`/`defaultColWidth` 时视图与导出共同的回落值）、`formatByNumFmt`（numFmt 数字显示文本：date/thousands/cnUpper/fixed(digits)）、`sheetStyleToEngineStyle`（sheet 样式 → 引擎 CellStyle 纯映射：font pt→px、thin/medium/thick 归并 solid）；导出/打印适配与屏上渲染共用同一显示口径（P8 打印供数起公开） |
| 快照级版面与打印供数 | `snapshotContentBounds`、`clampSnapshotToBounds`（类型 `ContentBounds`）：快照内容包围盒推导与按包围盒裁剪；`insertSnapshotRows`、`deleteSnapshotRows`：快照行平移纯变换（不平移公式引用，与命令级 `Sheet.insertRows`/`deleteRows` 有意分叉）；`createSnapshotPrintSource`（返回协议 `GridReadView` 读取面）：快照还原进只读 Sheet 后逐项映射打印供数，行高列宽回落内置缺省与屏上同口径。自 print-form-designer 下沉（本轮起公开） |
| 装配协议类型 | 类型 `EngineAssembly`、`EngineCapabilities`、`EnginePlugin`、`GridReadView`、`LayerPainter`、`PainterRegistration`、`PainterSlot`（自 `@infinitable/protocol` 转出，0.4.0 起）：`SheetGrid` 经引擎装配协议挂载协议插件（watermark / print）所需的最小契约子集 |
| SheetGrid 适配 | `SheetGrid`；类型 `ResolveCellRenderer`、`SheetGridHighlight`（公式引用拾取染色框条目）、`SheetGridOptions`、`SelectionInterceptMeta`（选区拦截手势载荷，配 `SheetGridOptions.interceptSelection`/`onSelectionIntercept`）、`ScrollbarOptions`（grid 同形再导出，`mode: 'native'` 原生滚动条档，0.1.4 起新增）、`ResolveCellStyleHook`、`ResolveDisplayValue`、`SheetGridContextMenuInfo`、`SheetGridContextMenuKind`、`SheetGridHeaderOptions`、`GridCellEditor`、`GridEditorRect`、`GridEditorSession`、`SheetGridEditorsOptions`、`CellRenderer`、`CellRenderTarget` |

## ./pivot 子路径逐项清单（src/pivot.ts，6 值 + 8 类型）

与 `packages/pivot/src/index.ts` 白名单同步维护（同判据、同集合）。`@infinitable/pivot` 为透视表领域引擎（平级引擎经引擎装配协议接入 table 引擎的参考实现），本子路径即其唯一对外发布面（包本体 private 不发布）。分组与理由：

| 分组 | 符号 |
| --- | --- |
| 引擎与模型 | `PivotGrid`（领域引擎：内部构造 ListTable 后以 TableEngine 协议面持有，对外实现 EngineAssembly 转发面）、`PivotModel`（行/列维度树 × 度量交叉聚合模型，实现 TableModel 数据面）；类型 `PivotGridOptions`（装配选项：维度池/度量池/记录/初始勾选序列）、`PivotColumn`、`PivotRow`（模型展平结构） |
| 领域词汇 | 类型 `PivotDimension`（分组字段）、`PivotMeasure`（聚合字段：key/title/field/agg/width）、`PivotAggregator`（聚合器枚举）、`PivotRecord`（记录，与 DataRecord 同形）、`PivotCellDrillEvent`（双击下钻事件载荷） |
| 冒烟锚点常量 | `PIVOT_ROW_HEIGHT`、`PIVOT_HEADER_BACKGROUND`、`PIVOT_SUBTOTAL_BACKGROUND`、`PIVOT_GRAND_BACKGROUND`（行高与表头/折叠载体/总计行底色，playground 冒烟像素断言锚点） |

## ./gantt 子路径逐项清单（src/gantt.ts，10 值 + 62 类型）

与 `packages/gantt/src/index.ts` 白名单同步维护（同判据、同集合）。`@infinitable/gantt` 是框架无关的独立甘特引擎，不依赖 `ListTable`，不实现 `EngineAssembly`，不并入主入口 bundle 或共享 `engine` chunk，也不参与协议插件/打印；本子路径即其唯一对外发布面（包本体 private 不发布）。分组与理由：

| 分组 | 符号 |
| --- | --- |
| 调度与日历值 | `GanttScheduler`（UTC 基准任务、日历交集排期、FS 依赖传导与资源冲突策略，preview 差量预览 / commit 原子提交）、`scheduleWork`（在日历交集内排入工时，连续或可中断）、`MAX_SEARCH_MS`（10 年搜索上限）、`TIME_PRECISION_MS`（day / hour / minute 毫秒步长） |
| 布局/时间轴/索引值 | `GanttRowLayout`（树形行折叠与可变行高虚拟布局，Fenwick 前缀和）、`TimeAxis`（时间↔像素、指针锚定缩放、UTC 自适应刻度）、`TaskIndex`（单行任务区间索引，低密度枚举 / 高密度像素桶） |
| 视图与主题值 | `GanttGrid`（原生 Canvas 注入的甘特视图：帧快照、左栏共享、拖动预览与提交、主题/自绘钩子）、`createGanttTheme` / `defaultGanttTheme`（语义 token 品牌色与默认主题） |
| 排期与任务类型 | 类型 `GanttTask`、`GanttResource`、`GanttSchedulerOptions`、`TaskEdit`、`TaskChange`、`SchedulePreview`、`ScheduleConflict`、`ScheduleBlockReason`、`ConflictPolicy`、`GapMode`、`TimePrecision` |
| 日历类型 | 类型 `TimeRange`、`ShiftRange`、`WeeklyCalendar`、`RangeCalendar`、`WorkingCalendar` |
| 布局类型 | 类型 `GanttRow`、`GanttRowLayoutOptions`、`GanttRowRect`、`GanttRowWindow`、`GanttRowFrame`、`GanttRowFrameItem` |
| 时间轴与索引类型 | 类型 `TimeAxisOptions`、`TimeTick`、`TimeTickOptions`、`TimeTickUnit`、`VisibleTask`、`TaskDetailResult`、`TaskDensityResult`、`TaskQueryResult`、`TaskIndexOptions` |
| 视图/帧/命中/拖动类型 | 类型 `GanttViewMode`、`GanttGridOptions`、`GanttGridFrame`、`GanttGridFrameRow`、`GanttGridFrameStats`、`GanttFrameTimeline`、`GanttGridEvents`、`GanttDragMode`、`GanttDragStart`、`GanttDragPreview`、`GanttDragEndResult`、`GanttWheelInput`、`GanttHit`、`GanttTaskHit`、`GanttBucketHit`、`GanttRowHit` |
| 主题与自绘类型 | 类型 `GanttTheme`、`GanttThemeOverride`、`GanttTaskStyle`、`GanttTaskStyleContext`、`GanttTaskStyleResolver`、`GanttTaskColors`、`GanttTaskVisualState`、`GanttTaskBarPaintInfo`、`GanttTaskBarPainter`、`GanttMilestonePaintInfo`、`GanttMilestonePainter`、`GanttDependencyPaintInfo`、`GanttDependencyPainter`、`GanttTickPaintInfo`、`GanttTickPainter` |

`public-surface.test.ts` 的 `./gantt` 快照为 10 值 + 62 类型，并额外断言主入口源码不含 `@infinitable/gantt`；`check-package-exports.mjs` 第 8 条校验 `dist/gantt.js` 可导入 `GanttGrid`/`GanttScheduler`/`GanttRowLayout`/`TimeAxis` 且无 `@infinitable/*` 裸引用（不要求共享 `engine` chunk）。

## 各子包 src/index.ts 复核结论

`packages/{render,grid,protocol,table,formulas,plugins,sheet,pivot,gantt}` 各包公共入口按同一判据复核：原 core 公共面在 P4 拆分时逐项重判后按定义层落入 grid（合并/选区/主题/样式词汇/浮动对象/滚动条配置/区域交互几何）与 table（表格主体/编辑/媒体/插件契约），集合不变零移出；协议契约类型独立为 `@infinitable/protocol` 契约包（纯类型零运行时，0.4.0 协议归位起）；plugins 零 `@infinitable/table` 依赖（协议契约类型自 protocol 转出，chart 经 `resolveCellChart` 构造缝注入）。子包公共面同时是主入口显式清单的来源与插件红线边界（`docs/plugin-interface-map.md`：插件包只允许依赖 table/grid 公共入口显式导出的 API）。

快照纯变换与打印几何下沉轮子包面新增登记（全部纯新增，无删除无签名变更）：`@infinitable/sheet` 增快照级纯变换与打印供数组——`snapshotContentBounds`/`clampSnapshotToBounds`（类型 `ContentBounds`）、`insertSnapshotRows`/`deleteSnapshotRows`（快照行平移，不平移公式引用，与命令级结构变更有意分叉）、`createSnapshotPrintSource`（0.4.0 起返回协议 `GridReadView`；当时的 sheet 侧 `PrintSource` 类型已随协议重塑删除）；`@infinitable/plugins` 增 `derivePrintableArea`（类型 `PrintableArea`）；`@infinitable/render` 增 `dashedLine`/`roundRectPath`（类型 `DashPattern`/`DashLineContext`/`RoundRectPathContext`）。本组符号随发布入口一并转出：`dashedLine`/`roundRectPath`（+3 类型）与 `derivePrintableArea`（+类型 `PrintableArea`）入主入口，快照级版面/打印供数 7 符号入 `./sheet` 子路径白名单；`public-surface.test.ts` 冻结快照已同步显式更新（主入口 40→43 值 + 96→100 类型；`./sheet` 83→88 值 + 96→98 类型）。逐项事实见 `apis/sheet.md` / `apis/print-plugin.md` / `apis/render-engine.md`。

区域交互几何下沉轮新增登记（grid 包 + 主入口，纯新增）：`@infinitable/grid` 增 `interaction/` 两模块——`resize-geometry.ts`（8 方向 `ResizeEdge` 词汇、`EDGE_SIGN` 轴向符号、`cursorForEdge` 方向光标、`hitSquare` 手柄方块命中；`EDGE_SIGN`/`hitSquare` 留包内不转出）与 `region-interaction.ts`（`regionBoundsOf`/`regionHandleRect`/`hitRegionHandle`/`hitRegionEdge`/`resizeRegionRect` + 手柄尺寸常量，自 print-form-designer 纯搬运，模型矩形口径收敛到既有 `CellRange`）；浮层手柄换算 `floatHandleEdge`（由 SCALE_HANDLES 轴向符号推导，`FloatObjectLayer` 命中改用共享 `hitSquare`）。table 的浮层变换手柄光标真值表（原私有 `TRANSFORM_CURSOR` 字面表）改为 `cursorForEdge(floatHandleEdge(handle))` 单源推导，行为逐字面等价（既有指针派发测试锁死）。主入口转售 11 值 + 4 类型（`cursorForEdge`/`floatHandleEdge`/`hitRegionEdge`/`hitRegionHandle`/`regionBoundsOf`/`regionHandleRect`/`resizeRegionRect` + 4 常量；`ResizeEdge`/`RegionRect`/`RegionHitTarget`/`CellRectSource`），`public-surface.test.ts` 同步（主入口 43→54 值 + 100→104 类型）。

## core 拆分更名迁移登记（0.4.0 起，无兼容层）

`@infinitable/core` 已删除并拆为 `@infinitable/grid`（共享网格内核：合并区/选区/主题投影/格坐标/样式词汇/浮动对象/滚动条配置）与 `@infinitable/table`（ListTable 引擎：主类/模型/编辑/媒体/插件契约/装配协议）。按 spec 非目标约定：不提供兼容层、deprecation 垫片或迁移工具（用户明示忽略兼容性），破坏性变更明示如下：

- **对 `infinitable` 主入口消费者：零迁移成本。** 原 core 组符号在主入口全部保留（来源换为定义包，import 语句不变），协议契约类型经 protocol 层转出（终态清单见上表 protocol 契约行与下节收口登记）。
- **对 `@infinitable/core` 直接消费者（仅仓内 workspace，该包从未发布到 npm）：全部 import 失效。** 仓内消费方（playground/website/各包测试）已随拆分全量迁移至 `@infinitable/grid` / `@infinitable/table`（符号级对照：合并/选区/主题/滚动条词汇 → grid，ListTable/模型/编辑/媒体/插件契约 → table）。
- **grid 深路径消费口径（已移除）：** 0.4.0 拆分时 table 曾对 grid 内部原语（布局/滚动/滚动条装配等）经 `@infinitable/grid/src/<module>` 深路径接线，grid 的 `./src/*` exports 条目（types/dev/import 三条件，import 指源码）是该接线的契约；后续已移除该口径——grid exports 仅剩 `.`，仓内 `@infinitable/grid/src` 深路径零引用，包间消费统一走公共入口。

## 0.4.0 协议重塑与发布面收口登记（0.4.0 起，无兼容层）

0.4.0 收口轮（协议重塑 + 发布面收尾）对导出面的终态变更，破坏性变更明示、无兼容垫片：

- **`TablePlugin` 更名 `EnginePlugin`**，旧名不再导出；`mount` 可返回清理函数，`use(plugin)` 返回卸载函数，新增 `unuse(plugin)`。
- **`EngineReadView` 与打印供数 `PrintSource` 合一为 `GridReadView`**，两个旧类型不再导出；数据面与导出读取面从 `EngineAssembly` 本体移到可选能力 `engine.capabilities`（`gridData` / `writableGridData` / `gridRead`）。
- **整层绘制槽位词汇更替**：`UnderlayPainter` / `OverlayPainter` 类型与 `setUnderlayPainter` / `setOverlayPainter` 方法移除，改 `registerPainter`（`PainterRegistration`，多插件按 `order` 叠加、独立注销）；`LayerPainter` / `PainterSlot` 转出。
- **`GridCellRef` 别名移除**：格坐标统一为 `CellAddress`（`{ col, row }`，protocol 定义）。
- **`./sheet/io` 子路径拆出**：`exportWorkbookXlsx` / `exportSheetXlsx` / `exportSheetCsv` / `importXlsx` / `importCsv` / `replaceWorkbookWithSnapshots` 与类型 `SheetReplaceItem` 移到 `infinitable/sheet/io`（快照冻结断言同步为四入口：主入口 + 三个子路径）。
- **`./sheet` 类型消歧改名**：`CellRange` → `SheetRange`、`CellStyle` → `SheetCellStyle`、`CellStylePatch` → `SheetCellStylePatch`、`SelectionState` → `SheetSelectionState`；地址键函数 `cellKey` → `addressKey`（主入口新转出的 `cellKey(col, row)` 是 grid 格键函数，两者不是同一个函数）。
- **`createEnginePrintSource` 移除**：print 插件 `source` 变为可选，缺省取挂载引擎 `capabilities.gridRead`；宿主打印引擎实例不再需要独立适配器函数。
- **公式面新增**：`evaluateAst` 重新转出、`FormulaLookupCache`（值）与 `FormulaEvaluateOptions` / `ExactLookupIndex`（类型）转出。
- **其他新增**：grid `cellKey`、`FloatAnchor` / `FloatGeometry`；table `CellEditor` / `CellEditorSession`、`ColHeaderClickEvent` / `ColHeaderClickListener`、`FloatDragEndEvent`；plugins `ChartCellMedia` / `ChartCellMediaSize`、`WatermarkPluginOptions`；render `CanvasFactory`。
- **打包语义（0.4.0 起）**：`infinitable` 声明 `sideEffects: false`——打包器可安全摇掉未用到的导出；主入口与 `infinitable/sheet` 各自内联的引擎实现收敛为共享 chunk，跨入口 `instanceof` 同名类（`ListTable`/`MergeCellMap`/`MergeOverlapError`）判定成立（`infinitable/pivot` 同受益；`./gantt` 独立打包，不参与共享 engine chunk/跨入口类身份契约）。
- **终态快照规模**：主入口 56 值 + 135 类型；`./sheet` 82 值 + 103 类型；`./sheet/io` 6 值 + 1 类型；`./pivot` 6 值 + 8 类型；`./gantt` 10 值 + 62 类型。

## 移出项与过渡方案

**本轮（core 拆分同步）移出项：无。** 主入口符号集合对拆分前逐符号保留（见上节迁移登记），无 import 受影响。

后续清理轮移出登记（0.2.x 死代码清理）：

- 主入口删类型 `PrintImagePayload`：print 浮动图「收数口存在、渲染口从未实现」的死链整体删除（`PrintSource.images`/`imageData` 字段与 plugins print 的 `waitForImages` 同删），`PrintSource`（0.4.0 起已由 `GridReadView` 取代）收缩为纯表格供数；过渡方案：打印场景无需迁移——该载荷从未有生效的输出路径。
- `@infinitable/formulas` 子包 8 个内部符号去 export（`evaluateAst`、`EvaluateOptions`、`FormulaOperator`、`AstReference`、`ShiftedRange`、`FlatArg`、`FormulaFunctionParam`、`FormulaFunctionMeta`）：主入口当时未转售，下游改经 `parseFormula`/`evaluate`/`collectAstReferences` 与注册表读写面消费；词法原语收敛到包内 `src/lexicon.ts`。其中 `evaluateAst` 于 0.4.0 起重新从主入口转出（见上节收口登记），其余仍不导出。
- `@infinitable/sheet` 类方法收缩（非导出面变化，类仍导出）：`MergeManager.merge/unmerge/isMerged/isCovered`、`CellMetaStore.delete/has/entries`、`SelectionModel.clear`、`CellStore.setCellValue/peekEntries`、`Sheet.entriesCellMeta`——等价能力一律走 `Sheet` 门面方法（`mergeCells`/`getCellMeta`/`selectCell`/`setCells` 等）。

历史移出（0.1.2 收敛，已生效于 0.1.3，非本轮；当时相关符号属 core 包，现按定义层分属 grid/table）：core 的 `ScrollManager`/`ModelBinding`/`CellValuePipeline`/`SelectionState`（core 内部）/`InteractionOverlay`/`EditManager`/`createTextEditor`/`ImageService`/`MediaCache`/`FloatObjectLayer`/`CellNode`/网格布局纯函数族、formulas 的 `tokenizeFormula`/`evaluateAst`/`coerceTo*` 族、plugins 的 `SheetStore`/`SheetBook`/`snapshot`/`restore`/`excelKeymapPreset`/`bindFillGeneration`/`UndoStack`/`paginate`/`printPages`/`openPrintPreview`、`defaultTheme`——逐条理由与替代路径见 `agent-docs/index.md` 速查表后的破坏性变更警示。后续如需再移出：必须「保留导出 + deprecation 注释（至少一个次版本）或移入包内深路径 + 版本化说明」，并在本文档登记名称、理由、过渡方案，无静默移除。

## 0.1.x 已发布使用者兼容结论

- **主入口**：0.1.3 事实导出面（星号转售四层）与 0.1.4 显式面逐符号一致（快照即两版本交集的显式化）；core 拆分（0.4.0）后主入口符号继续逐符号保留、仅增不改（见迁移登记）——**既有 import 全部不受影响，零迁移成本**。
- **./sheet 子路径**：纯新增 `ScrollbarOptions`（配合 `SheetGridOptions.scrollbar` 全形态透传）；既有 import 不受影响。
- **新增能力**：`ScrollbarMode` 与 `ScrollbarOptions.mode`（`'canvas'` 缺省 / `'native'` 原生滚动条档）随主入口与 `./sheet` 子路径一并导出；缺省 `'canvas'` 与旧语义完全一致。
- **升级路径**：无需任何代码改动即可升级；启用原生滚动条见 `apis/list-table.md` 滚动条节与 `apis/sheet.md` 注意事项的滚动条透传条目。
- **维护约束**：自 0.1.4 起主入口与 `./sheet` 的导出集合被 `packages/infinitable/tests/public-surface.test.ts` 快照冻结（后增 `./sheet/io`、`./pivot`、`./gantt` 子路径同受冻结）——新增/移除导出须同步改快照、速查表（`agent-docs/index.md`）与本文档清单；dist 类型垫片由 `packages/infinitable/scripts/build-types.mjs` 从 src 同口径生成（公共入口与深路径裸说明符均改写为 dist/types 内相对路径），`bun run build` 后 `node scripts/check-package-exports.mjs` 校验外部消费姿态。
