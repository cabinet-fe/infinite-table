# infinitable

## 0.4.0

### Minor Changes

- 807887d: 新增底部冻结行：`ListTableOptions.frozenBottomRowCount` 在数据区底部钉固 N 行独立于数据行的区域（`bottomRowHeight` 设行高，缺省 0），适合放汇总行；`setFrozenBottomRowCount` 可运行时调整数量
  
  - 底部冻结格的自定义渲染与样式：`resolveBottomCellRenderer` / `resolveBottomCellStyle`；底部行头格对应 `resolveBottomRowHeaderRenderer` / `resolveBottomRowHeaderStyle`。
  - `onBottomCellClick` 订阅底部冻结格单击，`getBottomCellRelativeRect` 读取其视口矩形。
  
  新增列头交互样式与热区：
  
  - `ListTableOptions.resolveColHeaderStyle` 覆盖列头样式，`resolveColHeaderRenderer` 自定义列头渲染。
  - `resolveColHeaderRegions` 在列头内声明独立按钮 / 热区（`ColHeaderHitRegion`），点击命中热区不触发整列选中；`onColHeaderClick` 订阅列头单击。
  
  新增局部刷新 API，样式或数据变化不再整表重绘：`refreshCell(col, row)` 刷新单格（被合并覆盖的坐标路由到主格），`refreshColHeader(col)` / `refreshColHeaders()` 刷新列头，`refreshBottomCell(col, row)` / `refreshBottomRow(row)` 刷新底部冻结格。可视窗口外的目标安全跳过。
  
  构造选项新增 `rowHeights`：逐行高度覆盖在首次布局计算前生效。
- 02cae19: ListTable 构造选项新增 `fillHandle`（缺省 `true`）：`false` 时整体关闭选区填充柄——不绘制柄与拖拽预览、柄位不命中指针、不抛填充事件，选区交互不受影响。同时修复画布内建滚动条滑块落在无可拾取节点空白区（列总宽不超过视口时的纵向滑块、末行下方横向滑块）时无法按住拖拽、悬停不显影的缺陷。
- 807887d: 新增实例函数集：自定义公式函数可按工作簿隔离，不再只能写全局注册表
  
  全局 `registerFormulaFunction` 写的是模块级注册表，多工作簿场景下自定义函数互相串扰，也无法只对单个工作簿覆盖内置函数。新增类型 `FormulaFunctionOverrides`：
  
  - `evaluate` / `evaluateAst` 的 `options.functions` 注入实例函数集。查询、求值与易失性探针先于全局注册表命中，未命中回落全局，不改写全局。
  - `infinitable/sheet` 的 `Workbook` 与 `FormulaEngine` 经构造选项 `functions` 注入实例函数集，`FormulaEngine.registerFunction` 运行时增补；`recalcAll` 会全量追溯此前算出 `#NAME?` 的公式格。
  
  同步转出类型 `EvalValue`（求值中间值，自定义函数入参与返回的类型）、`FormulaFunctionOverrides`、`FormulaEvaluateOptions`，以及 `infinitable/sheet` 的 `FormulaEngineOptions` / `WorkbookOptions`。
- 807887d: 转出公式求值的批内查找索引：`FormulaLookupCache` 让同一轮重算里的 `VLOOKUP` / `HLOOKUP` / `MATCH` 精确匹配共享首列 / 首行哈希索引
  
  此前每次查找都对引用区域线性扫描。宿主按求值批次创建 `FormulaLookupCache`，经 `FormulaEvaluateOptions.lookupCache` 传入 `evaluate` / `evaluateAst`，批内多次查找由逐格扫描降为哈希命中；批次结束即销毁，不跨编辑持久化。`infinitable/sheet` 的公式引擎已在增量重算中接入。
  
  新增转出：`evaluateAst`（对已解析的 `AstNode` 求值，配合 `parseFormula` 复用语法树）、`FormulaLookupCache`，以及类型 `ExactLookupIndex` / `FormulaEvaluateOptions`。
  
  同时优化大数据量下的合并区与失效提交：大合并区不再逐格展开，改按行分桶索引，超大合并区的内存占用与查询开销不再随面积线性增长；同帧多个零散脏区归并后再提交，避免逐一遍历场景树。
- 807887d: 新增无头 / SSR 注入缝：`ListTable` 与渲染宿主对 `window` / `document` 的依赖都改为可注入的缺省值，无 DOM 环境可构造并出图
  
  - `ListTableOptions.doc`：最小文档源 `CanvasDocSource`，层画布与测量画布经它创建；缺省回落 `globalThis.document`。
  - `ListTableOptions.pointerEventHost`：滚动条拖拽、行列 resize 等画布外指针会话的事件宿主，缺省 `window`；无 `window` 的环境不挂接续，画布内的会话不受影响。
  - `ListTableOptions.openCellLink`：单元格链接的默认打开实现，缺省 `window.open`。
  - `ListTableOptions.resolveDevicePixelRatio`：dpr 读取源，构造与 resize 时经它读取；缺省 `window.devicePixelRatio`，无 `window` 回落 `1`。显式注入的 `hostOptions.dpr` 仍最优先。
  - `RenderHostOptions.resolveEnvironmentDpr`：渲染宿主的环境 dpr 读取源，构造初值与运行期 DPR 跟随都经它取值。
  - `createWatermarkPlugin` 新增可选第二参数（`WatermarkPluginOptions`），可注入离屏画布工厂 `canvasFactory`。
  
  缺省行为不变。无 DOM 环境下显式 `createCanvas` 的缺省实现改为抛出明确错误，不再是 `ReferenceError`。新增转出类型 `CanvasDocSource` / `CanvasFactory` / `WatermarkPluginOptions`。
- 807887d: 新增 `ListTableOptions.interactiveSelection`：设为 `false` 时指针与键盘不再驱动选区，选区退化为由外部回写的高亮面
  
  关闭后表体拖选 / 点选（含 shift / ctrl 扩展）、行 / 列头与角点拖选全选、方向键 / Tab 移动焦点、填充柄（绘制与命中）一并关闭；`applyExternalSelection` 写入的选区照常绘制与广播。供透视表这类「选区即领域高亮、不需要表格式选区交互」的引擎接管选区。缺省 `true`，行为不变。
- 807887d: 新增透视表引擎，经子路径 `infinitable/pivot` 发布：`PivotGrid` 以行 / 列维度树 × 度量聚合矩阵呈现交叉表，渲染与交互复用表格引擎
  
  ```ts
  import { PivotGrid } from 'infinitable/pivot'
  
  const pivot = new PivotGrid({
    container,
    dimensions: [{ key: 'region', title: '地区', width: 120 }],
    measures: [{ key: 'sales', title: '销售额', field: 'amount', agg: 'sum', width: 140 }],
    records,
  })
  ```
  
  - 行维度是多列树形布局（同组跨行合并，可折叠），列维度是多级表头；度量支持 `sum` / `count` / `avg` / `min` / `max` 聚合，可选总计行，双击数据格可订阅下钻事件。
  - 运行时改结构不重建实例：`setRowDimensions` / `setColumnDimensions` / `setMeasures` 改勾选序列，`updateMeasure` 改聚合方式、标题与列宽，`setRecords` 换数据，`setDimensions` / `setMeasurePool` 原地替换维度池与度量池（已勾选但失效的项自动回落）。`expandAll` / `collapseAll` / `toggleNode` 控制折叠，`setShowGrandTotal` 开关总计行并保留折叠态与列宽。
  - `sum` / `avg` 按十进制精确计算，`0.1 + 0.2` 得 `0.3`。聚合值缺省按千分位并保留有效小数显示，`setMeasureFormatter` 可按度量自定义格式。
  - 实现 `EngineAssembly`：水印、打印等协议插件可直接挂在 `PivotGrid` 上。
  
  同步转出 `PivotModel` 与类型 `PivotGridOptions` / `PivotDimension` / `PivotMeasure` / `PivotAggregator` / `PivotRecord` / `PivotColumn` / `PivotRow` / `PivotCellDrillEvent`。
- 9244491: 快照级打印/版面能力下沉库层：`@infinitable/sheet` 新增快照边界、快照行变换与快照打印供数；`@infinitable/plugins` 公开纸张可打印区推导；`@infinitable/render` 补命令式路径助手
  
  **@infinitable/sheet**（新增导出，均为纯函数）：
  
  - `snapshotContentBounds` / `clampSnapshotToBounds` / `ContentBounds`：无限画布快照的内容包围盒推导与裁剪（自 print-form-designer 的 content-bounds 下沉，原 `contentBounds` 更名）。
  - `insertSnapshotRows` / `deleteSnapshotRows`：快照级静默插行/删行变换。与 `Sheet.applyStructureChange` 的命令级变换语义**有意分叉**：不平移公式引用（`f` 原文随格平移不改写）、不入 undo，见模块头注。
  - `createSnapshotPrintSource`：「SheetSnapshot → 打印供数」适配，返回打印插件的供数接口 `GridReadView`（cellData/effectiveStyle/displayValue 经显示链纯投影取值）。
  
  **@infinitable/plugins**：公开 `derivePrintableArea` / `PrintableArea`（原 print 插件内部函数）——纸张预设 mm→px 与可打印区推导成为公共面，宿主侧不再复制同源常量。
  
  **@infinitable/render**：新增 `dashedLine` / `roundRectPath` / `DashPattern` / `DashLineContext` / `RoundRectPathContext`——`RenderContext` 无 `setLineDash`/`roundRect` 场景下的命令式路径原语（窄结构化 ctx 接口，overlay painter 消费者直用）。
  
  **动机**：print-form-designer 中这三组通用能力原先各留一份在实现层（其中纸张常量为逐字复制、靠测试锁同步）。下沉后任何 sheet 消费者（导出/打印/序列化）可直接复用；运行时行为零变化。新增符号随发布入口一并转出：`dashedLine`/`roundRectPath`/`derivePrintableArea`（+4 类型）入主入口，快照级版面/打印供数入 `infinitable/sheet` 子路径。
- d4db8c6: 重塑引擎装配协议：插件契约 `TablePlugin` 更名 `EnginePlugin`，挂载参数由 `ListTable` 改为中立装配面 `EngineAssembly`；协议契约独立为纯类型包 `@infinitable/protocol`
  
  引擎装配协议现在是表格 `ListTable`、电子表格 `SheetGrid`、透视表 `PivotGrid` 的公共装配路径。`EngineAssembly` 只含中立原语：渲染宿主、视口尺寸、主题、绘制器槽位、插件槽位、生命周期与可选能力探测；表格领域操作收在 `TableEngine`（`EngineAssembly` 的表格增量，`ListTable` 实现它）。不消费表格引擎的插件不必再依赖具体引擎类型。
  
  **破坏性变更**：
  
  - 插件契约 `TablePlugin` 更名 `EnginePlugin`，`mount` / `unmount` 收到的是 `EngineAssembly` 而不再是 `ListTable`，`mount` 可返回清理函数。旧名不再从主入口导出。
  
    ```ts
    // 旧
    import type { TablePlugin } from 'infinitable'
  
    const plugin: TablePlugin = {
      name: 'logger',
      mount(table) {
        console.log(table.rowCount)
      },
    }
    ```
  
    ```ts
    // 新：数据面是可选能力，按需探测
    import type { EnginePlugin } from 'infinitable'
  
    const plugin: EnginePlugin = {
      name: 'logger',
      mount(engine) {
        console.log(engine.capabilities?.gridData?.rowCount)
      },
    }
    ```
  
  - 整层绘制的 `setUnderlayPainter` / `setOverlayPainter` 移除，改用 `registerPainter` 注册：多个插件可按 `order` 叠加，各自拿到注销函数。类型 `UnderlayPainter` / `OverlayPainter` 由 `LayerPainter` / `PainterSlot` / `PainterRegistration` 取代。
  
    ```ts
    // 旧
    engine.setOverlayPainter((ctx, viewport) => paintOverlay(ctx, viewport))
  
    // 新
    const unregister = engine.registerPainter({
      id: 'my-overlay',
      slot: 'overlay',
      paint: (ctx, viewport) => paintOverlay(ctx, viewport),
    })
    ```
  
  - 数据面与导出读取面从 `EngineAssembly` 本体移到可选能力 `engine.capabilities`：`gridData`（行数、取值、变更订阅）、`writableGridData`（回写）、`gridRead`（导出类插件读取有效数据、样式、几何、合并区与图片引用）。`EngineReadView` 与打印供数接口 `PrintSource` 合一为 `GridReadView`，两个旧类型不再从主入口导出。`createPrintPlugin` 的 `source` 变为可选，缺省取挂载引擎的 `capabilities.gridRead`。
  
    ```ts
    // 旧
    import type { PrintSource } from 'infinitable'
  
    const source: PrintSource = {
      name: 'Sheet1',
      rowCount,
      colCount,
      rowHeight: (row) => heights[row],
      colWidth: (col) => widths[col],
      merges: () => mergeRanges,
      cellValue: getRawValue,
      cellStyle: getStyle,
      displayValue: getDisplayText,
    }
    ```
  
    ```ts
    // 新
    import type { GridReadView } from 'infinitable'
  
    const source: GridReadView = {
      name: 'Sheet1',
      rowCount,
      colCount,
      getRowHeight: (row) => heights[row],
      getColWidth: (col) => widths[col],
      getMergeRanges: () => mergeRanges,
      getCellValue: getRawValue,
      getCellStyle: getStyle,
      getCellText: (col, row) => String(getDisplayText(col, row)),
    }
    ```
  
  - 图表不再作为插件挂载：`createChartPlugin()` 返回的句柄不再是插件，把它暴露的 `resolveCellChart` 作为 `ListTableOptions.resolveCellChart` 注入引擎。新增转出类型 `ChartCellMedia` / `ChartCellMediaSize`。
  
    ```ts
    // 旧
    const chart = createChartPlugin({ resolveCellChart })
    new ListTable({ /* ... */, plugins: [chart] })
  
    // 新
    const chart = createChartPlugin({ resolveCellChart })
    new ListTable({ /* ... */, resolveCellChart: chart.resolveCellChart })
    ```
  
  - `EngineAssembly.use(plugin)` 改为返回卸载函数，新增 `unuse(plugin)` 按实例或插件名卸载。
  - `SheetGrid` 的 `release()` 更名为 `destroy()`。
  
  **新增**：主入口转出协议类型 `EngineAssembly`、`EngineCapabilities`、`EnginePlugin`、`EngineTheme`、`EngineThemeOverride`、`EngineFrameStyle`、`EngineScrollbarTokens`、`GridReadView`、`GridDataModel`、`WritableGridDataModel`、`LayerPainter`、`PainterRegistration`、`PainterSlot`、`CellAddress`、`TableEngine`；`infinitable/sheet` 同步转出其中与装配相关的 `EngineAssembly` / `EngineCapabilities` / `EnginePlugin` / `GridReadView` / `LayerPainter` / `PainterRegistration` / `PainterSlot`。水印与打印是协议插件，可挂在 `ListTable`、`SheetGrid`、`PivotGrid` 任意引擎上。
  
  **动机**：装配契约只有一个家。此前协议类型散在表格引擎里，插件挂载参数绑定 `ListTable`，非表格引擎与跨引擎插件只能依赖具体引擎类型。中立化后四类引擎平级装配，插件按「协议插件 / 领域面 / 注册表」三类各归其位。
- 3329e0b: 区域交互几何下沉 grid 并与浮层变换手柄几何单源收敛
  
  **@infinitable/grid**（新增导出，均为纯函数/常量）：
  
  - `resize-geometry`（新模块）：`ResizeEdge`（8 方向边/角词汇）与 `cursorForEdge`（方向 → 鼠标光标，对角 nwse/nesw、正边 ns/ew）。方向 → 光标语义自此单源：table 浮层变换手柄的私有光标真值表改为 `cursorForEdge(floatHandleEdge(handle))` 推导，逐字面等价（指针派发测试锁死）。
  - `floatHandleEdge`：浮层 8 缩放手柄名 → 共享 8 方向边（由 `SCALE_HANDLES` 轴向符号推导，不另立真值表）；`FloatObjectLayer` 手柄命中同步改用共享 `hitSquare`。
  - `region-interaction`（新模块，自 print-form-designer 纯搬运）：`regionBoundsOf`（格区间区域视口包围盒）、`regionHandleRect` + `REGION_HANDLE_SIZE`/`REGION_HANDLE_SIZE_ACTIVE`/`REGION_HANDLE_INSET`（右下角单元格内角手柄几何）、`hitRegionHandle`/`hitRegionEdge` + `REGION_EDGE_HIT_PX`（手柄/边缘热区命中）、`resizeRegionRect`（拖拽落点合入区域矩形，start ≤ end 恒成立）。模型矩形口径收敛到既有 `CellRange`，方向语义复用 `ResizeEdge`。
  
  **动机**：print-form-designer 的数据块画布交互几何原留一份在应用实现层；且方向 → 光标知识此前在 table（浮层手柄）与 app（区域边缘）各有一份字面表。下沉后宿主构建「格区间区域」类设计器（数据块/打印区/命名区域）可直接复用，浮层手柄与区域拖拽共用同一份方向词汇。新增符号随发布入口一并转出：11 值 + 4 类型入主入口。运行时行为零变化。
- 807887d: 扩展渲染层窄接口：`RenderContext` 补齐路径原语，失效档 `cell` 更名 `region`，层失效消费策略可按层指定
  
  - `RenderContext` 新增必选成员 `moveTo` / `lineTo` / `bezierCurveTo` / `quadraticCurveTo` / `arc` / `closePath` / `stroke` / `fill`：自绘折线、贝塞尔、排序指示、依赖箭头不再依赖 canvas 特有类型，真实 2D 上下文天然满足。**破坏性**：自定义或测试用的 `RenderContext` 替身需要补齐这些成员，否则类型不通过。
  - 失效档类型 `Invalidation` 的 `type` 字面量 `'cell'` 更名 `'region'`。渲染引擎是通用 2D 场景层，不带表格语义；**按 `'cell'` 匹配的代码需要跟着改**。
  - `LayerOpts` 新增可选的 `consumption`，建层时指定该层响应哪些失效档：`'regions'`（缺省，按脏区增量补画）、`'band-full-only'`（只响应 band / full 档）、`'always-full'`（响应一切失效但整层重画）。此前策略按层种类硬编码。`ListTable` 各层的策略与此前一致，重绘行为不变。
- 807887d: 拆出 `infinitable/sheet/io` 子路径并给 sheet 类型加前缀消歧，XLSX / CSV 导入导出不再随 `infinitable/sheet` 加载
  
  **破坏性变更**：
  
  - XLSX / CSV 导入导出与快照替换从 `infinitable/sheet` 移到独立子路径 `infinitable/sheet/io`：`exportWorkbookXlsx` / `exportSheetXlsx` / `exportSheetCsv` / `importXlsx` / `importCsv` / `replaceWorkbookWithSnapshots` 与类型 `SheetReplaceItem`。只用 `Sheet` / `Workbook` / `SheetGrid` 的宿主不再需要加载 XLSX 解析库。
  
    ```ts
    // 旧
    import { exportWorkbookXlsx, importXlsx } from 'infinitable/sheet'
  
    // 新
    import { exportWorkbookXlsx, importXlsx } from 'infinitable/sheet/io'
    ```
  
  - `infinitable/sheet` 的四个类型更名，以区别于主入口的同名类型：`CellRange` → `SheetRange`、`CellStyle` → `SheetCellStyle`、`CellStylePatch` → `SheetCellStylePatch`、`SelectionState` → `SheetSelectionState`。
  
    ```ts
    // 旧
    import type { CellRange, CellStyle, SelectionState } from 'infinitable/sheet'
  
    // 新
    import type { SheetRange, SheetCellStyle, SheetSelectionState } from 'infinitable/sheet'
    ```
  
  - `infinitable/sheet` 的地址键函数 `cellKey` 更名 `addressKey`。主入口新转出的 `cellKey(col, row)` 是网格层的格键函数，入参形态不同，两者不是同一个函数。
  - 主入口的 `GridCellRef` 别名移除，格坐标类型统一为 `CellAddress`（`{ col, row }`）。公式的 A1 引用类型仍是 `CellRef`，未变。
  
    ```ts
    // 旧
    import type { GridCellRef } from 'infinitable'
  
    // 新
    import type { CellAddress } from 'infinitable'
    ```

### Patch Changes

- 87045f3: 末列右缘可以向右拖宽：列内容右侧的空白区域不再丢掉拖拽事件
  
  画布宽于列内容时（如设计器 A–H），最右列右缘的外侧没有可拾取节点，pointermove/pointerup 只送到 sky 根，列宽会话收不到，向右拖不动。会话期间改由 sky 根接回这些事件；指针真正离开容器时仍走画布外接续。提交尺寸按指针位移计算（下限 20px）。
- 807887d: 修复冻结行 / 列滚动出现空隙后选区框、高亮框与填充预览整块消失或跨区溢出的问题
  
  同批修复与补齐：
  
  - 修复 `Sheet` 插入 / 删除行列后依赖公式不重算：结构变更全链路打通，公式引用平移按工作表隔离，依赖图原子迁移并触发受影响公式重算，`Sheet.restore` 重建公式依赖图，`SheetGrid` 全量同步视图。
  - 修复图片地址变化后画布仍显示旧图：图片缓存键纳入 URL。
  - 修复图表格在节点缺失时刷新不生效：补回原位重建分支。
  - 修复样式投影中边框对象被复用的问题，以及单格刷新级联重绘相邻格。
  - `batchUpdate` 内多次改列宽 / 行高只重算一次布局；新增批量接口 `setColWidths` / `setRowHeights` 与 `clearRowHeight` / `resetRowHeights`。
- 807887d: 修复打印页格内图片输出为纯文本：签名图等格内静态图此前只在屏幕上渲染，打印页与屏幕两处口径不一致
  
  `GridReadView` 新增可选的 `getCellImage(col, row)`，命中格在打印页输出为图片，且不撑破列宽 / 行高栅格；未提供或返回空值时回落显示文本，既有纯文本行为不变。
- 807887d: 修复跨入口 `instanceof` 判定失败：`infinitable/sheet` 内部的引擎类对主入口导出的同名类做 `instanceof` 此前必然为 `false`
  
  主入口与 `infinitable/sheet` 各自内联了一份引擎实现，类身份分裂：`SheetGrid` 持有的 `ListTable`、`MergeCellMap`、`MergeOverlapError` 与主入口导出的同名类不是同一个构造函数，产物体积也因此翻倍。引擎实现改为各入口共享的单一 chunk。`infinitable/pivot` 同样受益。
  
  同时声明 `sideEffects: false`，打包器可以安全摇掉未用到的导出，接入方产物更小。

## 0.3.4

### Patch Changes

- b83cd6e: fix(core): 格内图片不再盖住单元格边框——media 层绘制区按本格生效边框线宽内缩（默认网格线右/下 1px），显式边框变化经 refreshCell 联动同步

## 0.3.3

### Patch Changes

- 9c79d35: fix: 容器宽度连续变化时防抖后再调整表格视口，避免拖动浏览器宽度时画布反复清空闪烁

## 0.3.2

### Patch Changes

- ad92ae3: fix: 修复 xlsx 导出后行高整体偏小及单元格垂直对齐与 UI 不一致

## 0.3.1

### Patch Changes

- 55cd6d8: feat(print): 横向分页（列切带）、打印区域 rowRange/colRange、自定义百分比缩放
  fix(print): 真实打印路径延迟回收 iframe，修复 Firefox/Safari 打印截断
  fix(core,sheet): resize 沿构造期显式 dpr，不再被环境值覆盖
  fix(sheet): xlsx 导出物化合并区覆盖格有效样式，修复多行/列合并外边框缺失

## 0.3.0

### Minor Changes

- 99f3b23: chore: 清理死代码与迁移遗留，公共面收缩——主入口移除从未实现的 print 浮动图类型 `PrintImagePayload`（`PrintSource.images`/`imageData` 字段随删：收数口存在但渲染链路从未实现，声明即撒谎）；`./sheet` 子路径移除零调用的模型方法（`MergeManager.merge/unmerge/isMerged/isCovered`、`CellMetaStore.delete/has/entries`、`SelectionModel.clear`、`CellStore.setCellValue/peekEntries`、`Sheet.entriesCellMeta`，均为 sheet 自 plugins 迁入后失去消费方的旧 handle 面），并补齐 `SelectionInterceptMeta` 类型转出（`@infinitable/sheet` 已导出而 `./sheet` 快照漏转，两包面对齐）。其余为包内死代码删除与重复实现收敛（core 等行高旧布局三函数、formulas 词法原语收敛 lexicon.ts、playground 孤儿组件与未用依赖），不影响公共 API。

### Patch Changes

- 3d26714: fix: cnUpper 导出 xlsx 的通用格式关键字由中文 UI 写法 `G/通用格式` 改为跨 locale 标准写法 `General`（`[DBNum2][$-804]General`）——中文关键字在非中文 locale 的 Excel 中不被识别，格式码尾部被当字面量显示为「/通用格式」；`General` 中文 Excel 同样识别，导入侧按 `[DBNum2` 前缀识别不受影响，查看态显示路径不变。

## 0.2.4

### Patch Changes

- 1bfe209: fix: growOnScroll: false 固定尺寸网格不再被容器 resize 撑大——此前 bindResize 回调无条件调 growOnNearEdge，违背该选项「滚动与 resize 均不增长」的语义。growOnScroll 提为实例字段统一门控：滚动接线、容器 resize 补增长、初始网格估算三处同源；缺省（true）行为不变，容器放大后仍按新视口补增长

## 0.2.3

### Patch Changes

- 6b37b46: fix: 修复编辑提交空值清掉单元格样式——仅设样式（如边框）无值的格，双击进入编辑后失焦提交不再丢失样式。SetCellValueCommand 清值分支保留既有样式（清样式仍走 setCellStyle 独立通道）；EditManager 无变化提交跳过写回与变更事件，不再污染数据与 undo 栈；导入清空适配为值/样式两步清除（同一事务单 undo 单元）

## 0.2.2

### Patch Changes

- 4662fc3: feat(core,sheet): 编辑浮层边框内缩 editorInsideBorder——ListTableOptions/SheetGridOptions 新增 opt-in 开关（缺省 false 行为不变），开启后编辑浮层按锚定格（合并主格归一）四周可视边框线宽内缩（含浮层自带边框骑缘补偿 1px），浮层落在边框内侧、格边框编辑期保持可见（对齐 Excel/WPS），双击编辑不再吞掉本格自画的 right/bottom 粗边框；只读查看器不开编辑浮层不受影响

## 0.2.1

### Patch Changes

- a1b104d: feat(core,sheet): 公式引用拾取染色框——`SheetGrid.setHighlightRanges` 门面透出引擎 sky 浮层宿主高亮通道（每引用段一圈彩色细边框，随滚动/选区重绘，空数组清除），根包补导出 `scanFormulaReferences` 关联类型 `ScannedReference`/`RangeRef`，宿主可按公式文本扫描逐引用上框对齐 Excel 点选反馈

## 0.2.0

### Minor Changes

- a87051d: 合并区重叠不再打断渲染：脏合并区（历史模板/外部导入/程序化拼装）在批量数据入口自动规范化——保留先声明区间、丢弃冲突项并 console 提示，不再以未捕获异常打断网格重建与快照恢复

  - 新增类型化错误 `MergeOverlapError`：`MergeCellMap` 构造与 `addMergeCell`（程序化单命令 fail-fast 层）重叠时抛出，携带冲突坐标与两条冲突区间原文，宿主可 `instanceof` 定位
  - 新增 `sanitizeMerges(ranges)` 纯函数导出：与 `MergeCellMap` 同一套归一化语义，宿主可在写快照前自救脏数据；`ListTable` 构造参数与 `setMergeCells` 内部同源消解（附带 `warnMergeConflicts` 与 `MergeConflict`/`SanitizedMerges` 类型导出）
  - sheet 快照恢复（`restore` / `restoreContent`，含 RestoreSheetCommand 与 undo/redo 回放）对重叠合并区先规范化再入模型，脏快照的单条重叠不再污染合并索引
  - 行为变更：`setMergeCells` 重叠不再抛错（改为规范化 + warning）；模型越界校验不变仍抛错保持原状

### Patch Changes

- e014376: fix(core,media): 同格替换或移除后再嵌入图片，不再始终显示第一张图——`refreshImageCell` 在换 URL / 移除时同步失效 cell 级位图缓存（缓存 key 不含 URL，旧条目残留会让新 URL 永不发起加载）；undo/redo 回放 clone 载荷换 URL 的同源场景一并修复

  feat(core,sheet): 函数参数格支持 shift+点选批量扩展——新增 `resolveShiftSelectAnchor` 锚点解析 hook 与选区拦截回交元信息 `SelectionInterceptMeta`（shiftKey/extend），引用拾取手势以上次拾取锚点连续扩展（宿主据此替换上次插入的引用）；普通模式 shift+点选按画布选区末段锚点扩展（键盘 shift 扩展的同语义指针版）

## 0.1.8

### Patch Changes

- 589da32: 图片格白底收窄到位图实际区域：contain 缩放的留白不再整格填充白底（原实现把网格线盖住），格底色与网格线从留白处透出；透明位图在位图区域内仍有白底兜底保证可读。fill 铺满语义不变

## 0.1.7

### Patch Changes

- ac0e5ff: fix(formulas): affectedBy 恢复批量点查两段式（#8）并修复百万格批量写 O(n²) 卡死

  - `affectedBy` 曾用 `queue.shift()` 排空整批变更坐标（V8 下每次搬移剩余元素，O(n²)）：十万行 × 12 列单批 `setCells` 主线程阻塞数分钟，且与有无公式无关
  - 两段式恢复旧 sheet-core 的批量口径：初始变更坐标按表分组——单格依赖逐点 O(1) 点查，区域依赖合并为按行列区间后每条目一次相交判定（连续矩形批量变更区间数 ≪ 格数，随机分散退化同阶不更差）；仅命中公式格进 BFS 队列（游标消费）
  - 空图快路径：全簿无公式格时闭包必空，直接返回，跳过逐格遍历与按表分组
  - `FormulaEngine.recalc` 空簿早退：无公式数据下百万级批量初始化写重算编排零开销（恢复 Phase 6 文档承诺）
  - 回归防护：15 万坐标级大批量用例 + 随机图 × 随机变更集与朴素参考闭包的 30 轮差分等价测试

- 79cca48: feat: sheet 超链接与图片能力（对齐 WPS 桌面核心体验）

  - 单元格超链接全链路：sheet 模型按格存链接（URL+可选显示文本，可 undo/redo、随结构平移）；有链接格自动蓝字下划线（resolveCellStyle 可覆盖，主题 token `linkColor`）；悬停 pointer 光标 + hover/leave 事件；单击打开（`openCellLinkOnClick` 默认开、可关给宿主接管）；框选/拖选/键盘选中不误触；SheetGrid 经 `GridCellLinks` 桥自动接线，宿主零 hook
  - 图片嵌入单元格：模型按格存图（字节或 URL），自动接入 media 渲染通道，随格缩放（contain 默认/fill 可选）、随行列插删平移；`insertCellImage`/`removeCellImage` 可 undo，`cell-image-change` 事件，`hasCellImage` 查询 API
  - 浮动图片右键不穿透：contextmenu 优先命中浮动层，命中图片改派发 `floatObjects.onContextMenu`（带图片 id/位置），不再落到单元格菜单
  - 图片超链接：`SheetImage`/嵌入图新增 `link` 字段（可 undo 写入/清除），带链接图片单击打开链接、无链接保持原选中行为
  - 公共面新增 23 个类型与值导出（infinitable 主入口 + `infinitable/sheet` 子路径），快照与 agent-docs 同步；playground 新增 `hyperlink-image` 演示页
