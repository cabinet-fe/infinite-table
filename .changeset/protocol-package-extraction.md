---
'infinitable': minor
---

重塑引擎装配协议：插件契约 `TablePlugin` 更名 `EnginePlugin`，挂载参数由 `ListTable` 改为中立装配面 `EngineAssembly`；协议契约独立为纯类型包 `@infinitable/protocol`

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
