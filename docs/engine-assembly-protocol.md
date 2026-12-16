# 引擎装配协议（@infinitable/protocol）

`ListTable`、`SheetGrid` 和 `PivotGrid` 都实现 `EngineAssembly`。这里说明三种引擎怎样复用插件、怎样提供数据，以及谁负责释放资源。完整签名见 [协议 API](../agent-docs/apis/engine-protocol.md)，各包的位置见 [架构总览](./architecture.md)。

## 为什么要有独立契约包

水印只关心视口和绘制时机，打印需要读取网格的布局与内容。把这些需求放进独立的类型包后，插件可以直接接收宿主引擎。透视表和电子表格仍在内部构造 `ListTable`，通过 `TableEngine` 复用冻结、合并、滚动和选区。表头和编辑等表格专有操作由 [TableEngine](./list-table-engine.md) 提供。

`@infinitable/protocol` 仅引用 `@infinitable/render` 的类型。各引擎和插件共享同一组契约，运行时的插件宿主和绘制器注册表由 `@infinitable/grid` 提供。

| 定义位置 | 职责 |
| --- | --- |
| [engine.ts](../packages/protocol/src/engine.ts) | `EngineAssembly` 定义渲染宿主、视口、主题、绘制器、插件与销毁操作。`EngineCapabilities` 声明可选能力 |
| [grid.ts](../packages/protocol/src/grid.ts) | 网格读取、模型读写、变更事件、合并区域和样式类型 |
| [plugin.ts](../packages/protocol/src/plugin.ts) | `EnginePlugin` 的名称、挂载与卸载契约 |
| [index.ts](../packages/protocol/src/index.ts) | 工作区公共类型入口。npm 用户从 `infinitable` 导入公开类型 |

## 数据能力

协议插件先按用途读取 `engine.capabilities` 中的相应成员。每项均可独立提供。

| 能力 | 适用场景 | 提供者 |
| --- | --- | --- |
| `gridRead` · `GridReadView` | 打印或导出。读取显示文本、原始值、样式、尺寸、合并区和可选图片 | `ListTable`、`SheetGrid`、`PivotGrid` |
| `gridData` · `GridDataModel` | 读取原始值，通过 `onCellChange` 订阅单元格变化 | `ListTable`、`SheetGrid` |
| `writableGridData` · `WritableGridDataModel` | 通过 `updateCell` 回写数据模型 | `ListTable`、`SheetGrid` |

`ListTable` 将自身作为这三项能力的实现。`updateCell` 依赖构造时传入的 `model`，仅用 `records` 或显示回调时调用它会直接返回。`SheetGrid` 通过内部表格连接工作表模型。`PivotGrid` 只公开聚合后的只读视图，插件通过 `gridRead.getCellText(col, row)` 取得格式化后的文本，或用 `getCellValue` 取得原始值。

## 插件与绘制器的生命周期

三种引擎各自持有 [PluginHost](../packages/grid/src/assembly/plugin-host.ts)。构造参数 `plugins` 和运行时的 `use(plugin)` 都会立即调用 `mount(engine)`。例如 `pivot.use(watermark)` 将 `PivotGrid` 实例传给水印，水印调用 `pivot.registerPainter` 后，由内部表格执行绘制。

- 每个宿主按 `plugin.name` 管理插件。同一实例重复挂载返回已有的卸载函数。同名新实例会先卸载旧实例，旧卸载函数只对原挂载生效。
- 调用 `use` 返回的函数、`unuse(plugin)` 或 `unuse(name)` 都可以卸载插件。宿主先执行 `mount` 返回的清理函数，再调用可选的 `unmount(engine)`。引擎销毁时按挂载的逆序卸载。
- `registerPainter` 按 `(slot, id)` 注册绘制器，返回独立的注销函数。同槽位按 `order` 升序绘制，默认值为 `0`，同序时按注册顺序绘制。相同槽位和标识的新注册会替换旧项。[PainterRegistry](../packages/grid/src/assembly/painter-registry.ts)
- `underlay` 在首次使用时创建 `ground` 层，`overlay` 使用 `sky` 层。注册或移除绘制器时，`ListTable.syncPainterSlot` 使对应层整层重绘。[ListTable 实现](../packages/table/src/list-table.ts)

### 示例：给视口加角标

角标和水印使用不同的绘制器标识，可以同时显示。`mount` 直接返回注册时取得的注销函数，插件卸载时由宿主调用。绘制前后保存并恢复上下文，避免影响同槽位的其他绘制器。

```ts
import type { EnginePlugin } from 'infinitable'

const badge: EnginePlugin = {
  name: 'corner-badge',
  mount(engine) {
    return engine.registerPainter({
      id: 'corner-badge',
      slot: 'overlay',
      order: 10,
      paint(ctx, { width, height }) {
        ctx.save()
        ctx.fillStyle = '#1f2329'
        ctx.fillRect(width - 92, height - 32, 80, 24)
        ctx.fillStyle = '#fff'
        ctx.font = '12px sans-serif'
        ctx.fillText('内部预览', width - 76, height - 16)
        ctx.restore()
      },
    })
  },
}
```

### 示例：按需订阅数据变化

这个插件在支持 `gridData` 的引擎上订阅单元格变化。订阅返回的退订函数也可直接交给引擎管理。

```ts
import type { EnginePlugin } from 'infinitable'

const logChanges: EnginePlugin = {
  name: 'log-changes',
  mount(engine) {
    return engine.capabilities?.gridData?.onCellChange(({ col, row, oldValue, newValue }) => {
      console.log(col, row, oldValue, newValue)
    })
  },
}
```

## 扩展如何接入

| 接入点 | 适用场景 | 调用路径 |
| --- | --- | --- |
| 协议插件 | 水印、打印、角标等跨引擎能力 | 构造参数 `plugins` 或 `engine.use(plugin)`。水印启用时注册 `overlay` 绘制器，禁用时注销，卸载时同时清理平铺缓存。[水印实现](../packages/plugins/src/watermark/watermark-plugin.ts) |
| 领域扩展 | 图表格需要按格生成位图 | `createChartPlugin` 返回图表句柄。将它的 `resolveCellChart` 传给 `ListTableOptions.resolveCellChart`，表格按内容键缓存位图并交给 `media` 层绘制。[图表实现](../packages/plugins/src/chart/chart-plugin.ts) |
| 注册表扩展 | 编辑器和公式函数 | 使用 `EditorRegistry.registerEditor`、`registerFormulaFunction` 或工作簿内的 `FormulaEngine.registerFunction`。[公式引擎](./formulas.md) |

### 示例：从当前引擎生成打印文档

打印插件在挂载时保存引擎引用，在分页、生成 HTML、打印或预览时读取数据。显式传入的 `source` 优先，其次使用 `engine.capabilities?.gridRead`。两者均缺失时，调用打印句柄的方法会抛错。以下函数在生成 HTML 后卸载临时创建的插件，适用于尚未挂载同名打印插件的引擎。

```ts
import { createPrintPlugin, type EngineAssembly } from 'infinitable'

function buildPrintHtml(engine: EngineAssembly): string {
  const printer = createPrintPlugin({})
  const detach = engine.use(printer)
  try {
    return printer.buildDocumentHtml()
  } finally {
    detach()
  }
}
```

若宿主已经持有 `GridReadView`，可直接调用 `createPrintPlugin({ source }).buildDocumentHtml()`。分页、PDF 输出和接管打印的用法见 [打印插件](./print.md)，组合示例见 [插件接入指南](../agent-docs/guide/plugin-integration.md)。

## 测试与验证入口

| 验证内容 | 入口 |
| --- | --- |
| 同名替换、清理顺序、绘制器排序与独立注销 | [插件宿主](../packages/grid/tests/assembly/plugin-host.test.ts) · [绘制器注册表](../packages/grid/tests/assembly/painter-registry.test.ts) |
| 表格能力、主题、绘制与插件生命周期 | [引擎契约](../packages/table/tests/engine.test.ts) · [插件注册](../packages/table/tests/plugin.test.ts) |
| 插件收到的引擎实例、只读边界、视口调整 | [透视表装配](../packages/pivot/tests/pivot-grid-assembly.test.ts) · [电子表格装配](../packages/sheet/tests/grid/sheet-grid.test.ts) |
| 水印开关、打印数据源优先级和图表解析器 | [水印](../packages/plugins/tests/watermark/watermark-plugin.test.ts) · [打印](../packages/plugins/tests/print/print-plugin.test.ts) · [图表](../packages/plugins/tests/chart/chart-plugin.test.ts) |

新增协议插件时，挂载参数保持 `EngineAssembly` 类型。需要表格特有操作时，经表格公开的领域接口接入。接口约束见 [插件化接口面清单](./plugin-interface-map.md)。
