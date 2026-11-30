---
title: EngineAssembly 引擎装配协议契约
description: "@infinitable/protocol 契约包（纯类型、零运行时）：四类平级引擎（表格/sheet/透视/甘特）装配进宿主的公共路径。含中立本体 EngineAssembly（painter 注册槽位 + 插件槽位 + 可选能力探测）、插件契约 EnginePlugin（协议插件/领域面插件/注册表插件三分类）、可选能力面 capabilities（GridReadView 导出读取、GridDataModel 数据面）。"
aliases: [EngineAssembly, EnginePlugin, GridReadView, 引擎装配协议, 装配协议, 协议插件, Plugin Contract]
keywords: [EngineAssembly, EnginePlugin, EngineCapabilities, GridReadView, GridDataModel, WritableGridDataModel, registerPainter, PainterSlot, PainterRegistration, LayerPainter, CellChangeEvent, CellAddress, mount, unmount, use, unuse, capabilities, gridRead, 协议插件, 领域面插件, 注册表插件, 插件分类, 跨引擎挂载, 多引擎]
---

# EngineAssembly 引擎装配协议契约

`@infinitable/protocol`（经 `infinitable` 主入口转出同名类型）是引擎装配协议的契约包：纯类型、零运行时代码。任何引擎（表格 `ListTable` / 电子表格 `SheetGrid` / 透视表 `PivotGrid`）装配进宿主的公共路径都由 `EngineAssembly` 描述；插件契约 `EnginePlugin` 的 mount 只收协议面；导出类插件经可选能力 `engine.capabilities.gridRead`（`GridReadView`）读取引擎有效数据。协议类型只有一个家——不消费表格引擎的引擎与插件无需依赖 `@infinitable/table`。

## 快速上手

```ts
import type { EngineAssembly, EnginePlugin } from 'infinitable'

// 协议插件：mount 只收 EngineAssembly，任意引擎可挂（ListTable / SheetGrid / PivotGrid）
const loggerPlugin: EnginePlugin = {
  name: 'logger',
  mount(engine: EngineAssembly) {
    console.log(engine.capabilities?.gridData?.rowCount) // => 数据行数（可选能力，按需探测）
    // mount 可返回清理函数：卸载（unuse / destroy）时自动调用
    return () => {
      console.log('cleaned up')
    }
  },
  unmount(engine: EngineAssembly) {
    console.log('unmounted')
  },
}

// ListTable 构造挂载或运行时注册，两者等效
// new ListTable({ ..., plugins: [loggerPlugin] })
// table.use(loggerPlugin)
```

## API 签名

```ts
/** 引擎装配协议（中立本体） */
interface EngineAssembly {
  /** 渲染宿主（画布面）：层创建 / 失效提交 / 帧调度 / 文本测量 */
  readonly host: RenderHost
  /** 当前视口宽（CSS 像素） */
  readonly width: number
  /** 当前视口高（CSS 像素） */
  readonly height: number
  /** 调整引擎视口尺寸（CSS 像素） */
  resize(width: number, height: number): void
  /** 当前生效主题 */
  getTheme(): EngineTheme
  /** 运行时更新主题（深覆盖合并） */
  updateTheme(override: EngineThemeOverride): void
  /** 注册整层绘制器；返回注销函数 */
  registerPainter(registration: PainterRegistration): () => void
  /** 注册插件并立即挂载；返回卸载函数 */
  use(plugin: EnginePlugin): () => void
  /** 卸载已注册插件（按实例或插件名） */
  unuse(plugin: EnginePlugin | string): void
  /** 销毁引擎：卸载全部插件、解绑事件、回收渲染资源（幂等） */
  destroy(): void
  /** 引擎可选能力集合 */
  readonly capabilities?: EngineCapabilities
}

/** 插件契约（挂载/卸载生命周期） */
interface EnginePlugin {
  readonly name: string
  /** 挂载：构造传入或 use() 注册时调用；可返回清理函数 */
  readonly mount: (engine: EngineAssembly) => void | (() => void)
  /** 卸载：引擎销毁或 unuse() 时调用 */
  readonly unmount?: (engine: EngineAssembly) => void
}

/** 引擎可选能力集合（按需探测） */
interface EngineCapabilities {
  /** 导出读取面：导出类插件（print / 图片导出）读取有效数据、样式、几何、合并区与图片引用 */
  readonly gridRead?: GridReadView
  /** 只读数据面：行数、原始值读取与变更订阅 */
  readonly gridData?: GridDataModel
  /** 可写数据面：回写数据源并触发派生格刷新 */
  readonly writableGridData?: WritableGridDataModel
}

/** 只读网格数据模型能力面 */
interface GridDataModel {
  readonly rowCount: number
  readonly colCount?: number
  getCellValue(col: number, row: number): unknown
  onCellChange(listener: (change: CellChangeEvent) => void): () => void
}

/** 可写网格数据模型能力面 */
interface WritableGridDataModel extends GridDataModel {
  updateCell(col: number, row: number, value: unknown): void
}

/** 整层绘制槽位：underlay（内容之下）| overlay（内容之上） */
type PainterSlot = 'underlay' | 'overlay'

/** 整层绘制回调：每次层重绘时以层上下文与视口尺寸调用 */
type LayerPainter = (ctx: RenderContext, viewport: Size) => void

/** 整层绘制器注册描述符（支持多插件按 order 叠加与独立注销） */
interface PainterRegistration {
  readonly id: string
  readonly slot: PainterSlot
  readonly order?: number
  readonly paint: LayerPainter
}

/** 数据面变更事件 */
interface CellChangeEvent {
  col: number
  row: number
  oldValue: unknown
  newValue: unknown
}

/** 0 基单元格坐标 */
interface CellAddress {
  col: number
  row: number
}
```

## 参数说明

| 参数 | 类型 | 默认 | 必填 | 约束 |
| --- | --- | --- | :---: | --- |
| `host` | `RenderHost` | — | 是 | 渲染宿主窄接口（`@infinitable/render`）：层创建 / 失效提交 / 帧调度 / 文本测量 |
| `width` / `height` | `number` | — | 是 | 当前视口尺寸（CSS 像素），`resize` 更新 |
| `registerPainter(registration)` | `PainterRegistration` | — | 是 | `id` 标识注册方，`slot` 取 `'underlay'` 或 `'overlay'`；同槽位内按 `order` 升序、同 `order` 按注册先后叠加（`order` 缺省 `0`），同槽位同 `id` 覆盖替换旧注册；返回幂等注销函数 |
| `use(plugin)` | `EnginePlugin` | — | 是 | 注册即挂载生效；返回卸载函数；销毁时按注册逆序调用 `unmount` |
| `unuse(plugin)` | `EnginePlugin \| string` | — | 是 | 按插件实例或 `name` 卸载 |
| `capabilities` | `EngineCapabilities` | 引擎决定 | 否 | 不提供该能力的引擎为 `undefined`；`gridRead` / `gridData` / `writableGridData` 逐项可选，消费方须探测后再用 |

## 方法与事件

- `registerPainter({ id, slot, order, paint })`：注册整层绘制器，每次层重绘时以 `(ctx, viewport)` 调用 `paint`；返回注销函数。多个绘制器按 `order` 叠加（同槽位同 `id` 覆盖替换），各自独立注销——替代旧的单写方 `setUnderlayPainter` / `setOverlayPainter`（0.4.0 起移除）。
- `use(plugin)`：注册并立即挂载插件；返回卸载函数，调用等价于 `unuse(plugin)`。
- `unuse(plugin)`：按实例或插件名卸载，触发 `unmount` 与 mount 返回的清理函数。
- `updateTheme(override)`：深覆盖合并，不重建装配形状。
- `destroy()`：幂等；卸载全部插件、解绑事件、回收渲染资源。
- `capabilities.gridRead`：导出类插件（print / 图片导出）读取引擎有效数据 / 样式 / 几何 / 合并区与图片引用的窄接口（`GridReadView`）；合并区以闭区间几何语言（`CellRange[]`）表达，被合并覆盖的格取主格文本。
- `capabilities.gridData.onCellChange(listener)`：订阅数据变更（编辑提交回写等），回调收 `CellChangeEvent`（col/row/oldValue/newValue）；返回退订函数。

## 典型示例

### 判别插件三分类（协议插件 / 领域面插件 / 注册表插件）

```ts
import type { EnginePlugin } from 'infinitable'
import { createChartPlugin, createWatermarkPlugin } from 'infinitable'

// 1. 协议插件：实现 EnginePlugin 契约，mount 只收 EngineAssembly——任意引擎可挂。
//    判据：跨引擎生效（watermark 挂 ListTable 或 PivotGrid 都工作）。
const watermark = createWatermarkPlugin({ enabled: true, text: '内部资料' })

// 2. 领域面插件：不靠协议槽位，而是把暴露的领域函数经构造缝注入特定引擎
//    （chart 经 ListTableOptions.resolveCellChart 构造缝注入 table 引擎）。
//    判据：换引擎即失效，类型依赖具体引擎。
const chart = createChartPlugin() // 不是 EnginePlugin（没有 name / mount）：解析器注入构造缝
// new ListTable({ resolveCellChart: chart.resolveCellChart, /* ... */ })

// 3. 注册表插件：经注册表写入实现（editor-registry 编辑器、公式函数注册表、媒体解析器）。
//    判据：注册即插拔，机制不换只换实现。
// registry.registerEditor('my-editor', myEditor)

const _t: EnginePlugin = watermark // 协议插件：句柄即 EnginePlugin
```

### 注册 overlay 绘制器并按需注销

```ts
import { ListTable } from 'infinitable'
import type { EngineAssembly, EnginePlugin } from 'infinitable'

const highlightPlugin: EnginePlugin = {
  name: 'highlight',
  mount(engine: EngineAssembly) {
    const unregister = engine.registerPainter({
      id: 'highlight-overlay',
      slot: 'overlay',
      paint: (ctx, viewport) => {
        ctx.fillRect(0, 0, viewport.width, viewport.height)
      },
    })
    return unregister // 卸载时自动注销绘制器
  },
}

const container = document.querySelector<HTMLDivElement>('#app')!
const table = new ListTable({
  width: 600,
  height: 400,
  columns: [{ title: 'A' }, { title: 'B' }],
  rowCount: 100,
  plugins: [highlightPlugin],
  hostOptions: { container },
})
table.unuse('highlight') // 按插件名卸载
```

### 消费能力读取面做导出

```ts
import type { EngineAssembly } from 'infinitable'

function exportSnapshot(engine: EngineAssembly): string[][] | null {
  const read = engine.capabilities?.gridRead
  if (!read) return null // 引擎不提供导出能力时 gridRead 为 undefined
  const rows: string[][] = []
  for (let r = 0; r < read.rowCount; r++) {
    const line: string[] = []
    for (let c = 0; c < read.colCount; c++) line.push(read.getCellText(c, r))
    rows.push(line)
  }
  return rows
}
```

## 注意事项

> [!WARNING]
> - 本契约与开源库的 plugin API 无对应关系：`EnginePlugin.mount` 只收 `EngineAssembly`，不绑定具体引擎类型与事件类型——不要在 mount 参数上写 `ListTable` 类型。
> - 0.4.0 破坏性变更：插件契约 `TablePlugin` 更名 `EnginePlugin`，旧名不再导出；`mount` / `unmount` 收到 `EngineAssembly` 而非 `ListTable`。
> - 0.4.0 破坏性变更：整层绘制 `setUnderlayPainter` / `setOverlayPainter` 移除，改用 `registerPainter` 注册（多个绘制器按 `order` 叠加、各自拿注销函数）；类型 `UnderlayPainter` / `OverlayPainter` 由 `LayerPainter` / `PainterSlot` / `PainterRegistration` 取代。
> - 0.4.0 破坏性变更：数据面与导出读取面从 `EngineAssembly` 本体移到可选能力 `engine.capabilities`（`gridData` / `writableGridData` / `gridRead`）；旧 `EngineReadView` 与打印供数 `PrintSource` 合一为 `GridReadView`，两个旧类型不再导出。`rowCount` / `getCellValue` / `updateCell` / `onCellChange` 分别经 `capabilities.gridData` / `capabilities.writableGridData` 探测后使用。
> - 0.4.0 起 `use(plugin)` 返回卸载函数，新增 `unuse(plugin)` 按实例或插件名卸载。
> - 协议本体不含行号列 / 表头 / 合并等表格领域概念（中立性）：表格领域操作在 `TableEngine`（`@infinitable/table`），按需窄化的判据是「插件确实需要引擎领域操作」。
> - `@infinitable/protocol` 是纯类型包（零运行时代码）：没有可 new 的实现，实现方是各引擎（table 引擎即 `ListTable implements TableEngine`）。

## 常见问题

### 自定义插件在 PivotGrid 上挂载不生效？

原因：插件窄化到了 `TableEngine` / `ListTable`（领域面插件只在 table 引擎生效）。修复：协议插件只依赖 `EngineAssembly` 成员（painter 注册 / 能力探测 / 主题 / 生命周期），即可跨引擎挂载：

```ts
import type { EngineAssembly, EnginePlugin } from 'infinitable'

const plugin: EnginePlugin = {
  name: 'cross-engine',
  mount(engine: EngineAssembly) {
    const unregister = engine.registerPainter({
      id: 'cross-engine-overlay',
      slot: 'overlay',
      paint: (ctx, viewport) => {
        ctx.fillRect(0, 0, viewport.width, viewport.height)
      },
    })
    return unregister
  },
}
```
