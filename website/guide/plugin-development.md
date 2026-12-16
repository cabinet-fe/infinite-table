---
title: 插件开发
description: 通过 EnginePlugin 挂载和卸载水印、打印与自定义插件，使用 registerPainter 叠加绘制，用 resolveCellChart 接入格内图表。
---

# 插件开发

`ListTable`、`SheetGrid` 与 `PivotGrid` 都实现 `EngineAssembly`。协议插件通过 `mount(engine)` 访问渲染宿主、视口和主题，注册绘制器或读取引擎提供的网格能力。水印和打印都可以挂到这三个引擎上。

单元格图表使用 `ListTableOptions.resolveCellChart`。工厂返回值和配置见[插件 API](/api/plugins)。

## 契约与生命周期

```ts
import type { EngineAssembly } from 'infinitable'

interface EnginePlugin {
  readonly name: string
  readonly mount: (engine: EngineAssembly) => void | (() => void)
  readonly unmount?: (engine: EngineAssembly) => void
}
```

`engine.capabilities` 的三个可选字段分别提供只读视图（`gridRead`）、数据读取与订阅（`gridData`）和写入（`writableGridData`）。`ListTable` 与 `SheetGrid` 提供全部三项，`PivotGrid` 提供 `gridRead`。需要订阅或写入时先确认对应能力可用。

插件按 `name` 管理。同一个实例重复注册会复用原卸载函数。同名的新实例会先卸载旧实例再挂载。卸载时引擎先执行 `mount` 返回的清理函数，再调用可选的 `unmount`。`destroy()` 按注册逆序卸载剩余插件。

## 两种注册路径

### 构造时传入 plugins

```ts
import { ListTable, type EnginePlugin } from 'infinitable'

const plugin: EnginePlugin = {
  name: 'cell-log',
  mount(engine) {
    return engine.capabilities?.gridData?.onCellChange((change) => {
      console.log(change)
    })
  },
}

const container = document.querySelector<HTMLDivElement>('#table')!
const table = new ListTable({
  width: 640,
  height: 360,
  columns: [{ title: '名称', width: 200 }],
  rowCount: 20,
  resolveDisplayValue: (_col, row) => `行 ${row}`,
  plugins: [plugin],
  hostOptions: { container },
})
```

构造时，`ListTable` 在首次场景重建前依次挂载 `plugins` 中的插件。

### 运行时 table.use

```ts
const remove = table.use(plugin)
// 停用插件时调用
remove()
```

`table.use(plugin)` 立即挂载，返回卸载函数。也可以调用 `table.unuse(plugin)` 或 `table.unuse('cell-log')`。

## 官方插件挂载

将水印和打印传入 `plugins`，将图表句柄的解析器传入 `resolveCellChart`。

```ts
import { createChartPlugin, createPrintPlugin, createWatermarkPlugin, ListTable } from 'infinitable'

const chart = createChartPlugin({
  resolveCellChart: (col, row) =>
    col === 1
      ? {
          type: 'line',
          labels: ['一月', '二月', '三月'],
          datasets: [{ label: '趋势', data: [12, null, 26] }],
        }
      : null,
})

const watermark = createWatermarkPlugin({
  enabled: true,
  text: '内部资料',
  opacity: 0.12,
})

const print = createPrintPlugin({})

const container = document.querySelector<HTMLDivElement>('#table')!
const table = new ListTable({
  width: 640,
  height: 360,
  columns: [
    { title: '指标', width: 160 },
    { title: '趋势', width: 160 },
  ],
  rowCount: 6,
  rowHeight: 96,
  resolveDisplayValue: (col, row) => (col === 0 ? `指标-${row}` : ''),
  resolveCellChart: chart.resolveCellChart,
  plugins: [watermark, print],
  hostOptions: { container },
})

// 从挂载引擎的 capabilities.gridRead 取数
const pages = print.paginate()
const html = print.buildDocumentHtml()
void pages
void html
```

也可以给 `createPrintPlugin` 显式传入 `source: GridReadView`。插件优先使用该数据源，适合[独立分页和打印](/examples/print)。

图表数据变更后仍需要宿主调 `table.refreshCell(col, row)`。`resolveCellChart` 是拉取式 hook，引擎不会感知声明对象内部的数据变化。`chart.getChartSpec(col, row)` 可独立解析声明，非法声明返回 `null`；`chart.loadLibrary()` 用于预热 Chart.js。

水印的运行时配置通过句柄修改，挂载态下一帧内重绘：

```ts
watermark.updateConfig({ text: '机密', rotate: -20 })
watermark.isEnabled()
watermark.getConfig()
```

## 引擎扩展点

### ground 层与 sky 层

`registerPainter` 在指定的 `slot` 注册绘制器，返回注销函数。`underlay` 位于表格内容下方，首次注册时创建 `ground` 层。`overlay` 绘制在 `sky` 层，适合水印、标尺和角标。两种绘制器都以视口为坐标系。

```ts
const removeTint = table.registerPainter({
  id: 'tint',
  slot: 'underlay',
  paint(ctx, viewport) {
    ctx.save()
    ctx.fillStyle = 'rgba(15, 23, 42, 0.04)'
    ctx.fillRect(0, 0, viewport.width, viewport.height)
    ctx.restore()
  },
})

// 需要移除衬底时调用
removeTint()
```

同一槽位的绘制器按 `order` 升序绘制，默认值为 `0`，相同值按注册先后排列。同槽位同 `id` 的新注册会替换旧项，旧注销函数只对原注册有效。注册和注销都会刷新相应图层。

### resolveCellChart 图表解析器

`ListTableOptions.resolveCellChart` 返回该格的 `CellChartMedia` 或空值。`createChartPlugin` 生成的解析器会把声明转换成位图生产描述。

```ts
interface CellChartMedia {
  key: string
  produce(size: { width: number; height: number; dpr: number }): Promise<LoadedImage> | LoadedImage
}
```

- `key` 是内容 key，table 会再叠加格尺寸与 DPR 组成完整缓存 key。
- `produce` 在 cell 级位图缓存未命中时调用，同 key 并发出图由 table 收敛。

## 最小自定义插件：sky 标尺

这个插件在视口底部绘制标尺。`mount` 直接返回绘制器的注销函数，卸载插件时由引擎调用。

```ts
import { ListTable, type LayerPainter, type EnginePlugin } from 'infinitable'

const rulerPlugin: EnginePlugin = {
  name: 'viewport-ruler',
  mount(engine) {
    const paint: LayerPainter = (ctx, viewport) => {
      const height = 26
      const top = viewport.height - height

      ctx.save()
      // 底条
      ctx.fillStyle = 'rgba(248, 250, 252, 0.92)'
      ctx.fillRect(0, top, viewport.width, height)

      // 刻度线（RenderContext 是最小 canvas 子集，用 fillRect 画线）
      ctx.fillStyle = '#94a3b8'
      for (let x = 0; x <= viewport.width; x += 25) {
        const major = x % 100 === 0
        ctx.fillRect(x, top, 1, major ? 11 : 5)
      }

      // 主刻度文字
      ctx.fillStyle = '#334155'
      ctx.font = '11px sans-serif'
      for (let x = 0; x <= viewport.width; x += 100) {
        ctx.fillText(String(x), x + 4, top + 21)
      }
      ctx.restore()
    }

    return engine.registerPainter({ id: 'ruler', slot: 'overlay', paint })
  },
}

const container = document.querySelector<HTMLDivElement>('#table')!
const table = new ListTable({
  width: 640,
  height: 360,
  columns: [
    { title: '名称', width: 200 },
    { title: '数值', width: 160 },
  ],
  rowCount: 200,
  resolveDisplayValue: (col, row) => (col === 0 ? `行 ${row}` : String(row * 3)),
  plugins: [rulerPlugin],
  hostOptions: { container },
})

window.addEventListener('beforeunload', () => table.destroy())
```

需要按需显示标尺时，构造时省略 `plugins`，用 `const removeRuler = table.use(rulerPlugin)` 显示，用 `removeRuler()` 移除。

## 插件接口红线

从 `infinitable` 和已发布的子路径导入插件所需类型与函数。插件自行维护状态，使用 `mount` 返回的函数或 `unmount` 释放事件订阅与绘制器。表格特有的刷新行为由持有表格实例的宿主调用 `refreshCell` 或 `batchUpdate`。

## 动态分包与可选依赖

chart 插件是唯一按需加载重依赖的官方插件：

- Chart.js 是可选能力依赖：不用图表时不会进入主入口路径，也不会触发动态加载。
- 源码中只有 chart-loader 触碰 Chart.js，通过 `import('chart.js')` 动态加载。
- 首次出图时才请求 Chart.js；未使用图表插件的宿主不会加载这部分代码。
- 发布包的构建会把 Chart.js 单独打成 `chart-*.js` 分包，主入口不包含 Chart.js 代码；源码方式消费 `@infinitable/plugins` 时，Chart.js 由该包的依赖提供。
- `Chart.register(...registerables)` 在模块加载后执行一次；Chart.js 4 主入口不自动注册控制器，缺少这一步会报 `bar is not a registered controller`。
- 需要预热时提前调 `chart.loadLibrary()`；测试或自定义模块通过 `chartJsModule` 注入，注入的模块需自行完成注册。
- `createCanvas` 可注入离屏画布工厂，默认 `document.createElement('canvas')`。

水印与打印不引入额外运行时依赖。打印的页面构建与分页是纯 TS；`print` / `openPreview` 触 DOM，在 SSR 环境应只消费 `paginate` / `buildDocumentHtml`。

## 常见问题

### 水印或 underlay 内容看不见

默认主题的单元格底色会遮挡 `underlay`。可以设置透明或半透明底色，或使用 `overlay` 把水印绘制在内容之上。

### 两个顶层插件互相覆盖

检查插件的 `name` 及同一槽位的绘制器 `id` 是否重复。需要叠加时分别指定名称与标识，再通过 `order` 设置绘制顺序。

### 图表数据更新后没有立刻出现

检查构造参数是否包含 `resolveCellChart: chart.resolveCellChart`。更新声明后调用 `table.refreshCell(col, row)`，引擎会按新内容重新选择位图。

### 卸载后旧水印还在

自定义水印插件可直接从 `mount` 返回 `registerPainter` 的注销函数，确保插件卸载时同步移除绘制器。
