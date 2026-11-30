---
title: infinitable 插件接入
description: infinitable 插件体系实战：EnginePlugin 契约（mount 收 EngineAssembly、可返回清理函数）、构造 plugins 与 table.use 两种注册路径、单元格图表（createChartPlugin 句柄经 ListTableOptions.resolveCellChart 构造缝注入，句柄不是 EnginePlugin；Chart.js 按需加载）、文字水印插件（createWatermarkPlugin + 顶层 overlay）、自写插件 registerPainter 注册整层绘制（underlay/overlay、order 叠加、独立注销）。完成后得到一个带图表列、水印与自定义整层绘制的表格。
aliases: [插件开发, 插件接入, plugin, EnginePlugin, 挂载插件]
keywords: [EnginePlugin, mount, unmount, table.use, unuse, plugins, registerPainter, PainterRegistration, PainterSlot, createChartPlugin, resolveCellChart, 构造缝注入, chart.js, createWatermarkPlugin, updateConfig, floatObjects, 插件, 自定义插件, 图表列, 水印, 整层绘制]
---

# infinitable 插件接入

本指南覆盖插件体系全链路：官方能力（图表 `createChartPlugin` 句柄经构造缝注入、水印插件 `createWatermarkPlugin`）接入、`EnginePlugin` 契约（定义在 `@infinitable/protocol` 契约包）自写插件、引擎整层绘制注册（`registerPainter`：underlay/overlay 槽位、多绘制器按 `order` 叠加）与浮动对象层的正确用法。插件按挂载点分三类：协议插件（实现 EnginePlugin，mount 只收 EngineAssembly——任意引擎可挂）、领域面插件（消费特定引擎领域 API 组合接入，如 chart 经构造缝注入）、注册表插件（经注册表写入实现，如编辑器/公式函数）。完成后得到一个图表列 + 水印 + 自定义整层角标的表格。适用 `infinitable` 0.4.x（插件契约 0.4.0 起重塑：`TablePlugin` 更名 `EnginePlugin`、整层绘制改 `registerPainter` 注册）；图表须自装 `chart.js` v4。

## 前置条件

- 已按 `guide/quick-start.md` 完成安装与基础挂载（`infinitable` + `@cat-kit/core`）。
- 图表：`bun add chart.js`（Chart.js v4；不用图表可不装，chart 模块按需动态加载不进主产物）。
- sheet 能力（`@infinitable/sheet`：Sheet/Workbook 模型 + SheetGrid 装配 + xlsx/csv IO）不是插件形态，经 `infinitable` 的 `./sheet` 子路径消费，本指南不展开，见 `apis/sheet.md`。
- 透视表引擎（`@infinitable/pivot`：`PivotGrid` 领域引擎——行维度树 × 列维度多级表头 × 度量交叉聚合）同为子路径形态，经 `infinitable` 的 `./pivot` 子路径消费，见 `apis/pivot.md`；`PivotGrid` 实现 `EngineAssembly` 装配协议面，水印等协议插件可跨引擎挂载（`pivot.use(createWatermarkPlugin(...))` 即生效）。

## 步骤

1. 注册路径二选一（决策规则）：构造时已知插件用 `options.plugins`（先于首帧场景重建，渲染接线参与首帧）；运行时动态启停用 `table.use(plugin)`（注册即挂载，晚挂载由插件 mount 自行触发全量重建）。销毁时引擎逆序调 `unmount`。

   ```ts
   import type { EnginePlugin } from 'infinitable'

   // 自写插件最小形态：
   const myPlugin: EnginePlugin = {
     name: 'my-plugin',
     mount(engine) {
       // 挂载：注册绘制器 / 订阅事件 / 注入渲染接线；可返回清理函数
     },
     unmount(engine) {
       // 卸载（可选）：注销绘制器、退订事件
     },
   }
   ```

2. 图表列：`createChartPlugin` 返回的句柄不是 `EnginePlugin`（0.4.0 起不放进 `plugins`），把它的 `resolveCellChart` 作为 `ListTableOptions.resolveCellChart` 注入；chart 离屏出图落 cell 级缓存：

   ```ts
   import { createChartPlugin } from 'infinitable'

   const chartPlugin = createChartPlugin({
     resolveCellChart: (col, row) =>
       col === 1
         ? {
             type: 'line',
             labels: ['一月', '二月', '三月', '四月'],
             datasets: [{ label: '趋势', data: [8, null, 22, 30] }], // null 为断点缺口
           }
         : null,
   })
   ```

3. 水印：`createWatermarkPlugin` 配置必给 `enabled`/`text`，绘制在顶层 overlay（sky 层最顶、覆盖内容之上、锚定视口）：

   ```ts
   import { createWatermarkPlugin } from 'infinitable'

   const watermark = createWatermarkPlugin({ enabled: true, text: '内部资料' })
   ```

4. 自写插件注册顶层 overlay 绘制器（角标/版权条等自绘内容；0.4.0 起 `registerPainter` 注册，返回注销函数）：

   ```ts
   import type { EnginePlugin } from 'infinitable'

   const badgePlugin: EnginePlugin = {
     name: 'corner-badge',
     mount(engine) {
       return engine.registerPainter({
         id: 'corner-badge',
         slot: 'overlay',
         paint: (ctx, viewport) => {
           ctx.fillStyle = 'rgba(31, 35, 41, 0.6)'
           ctx.fillRect(viewport.width - 140, viewport.height - 28, 140, 28)
           ctx.fillStyle = '#ffffff'
           ctx.font = '12px sans-serif'
           ctx.fillText('infinitable', viewport.width - 128, viewport.height - 10)
         },
       }) // 返回注销函数：卸载时自动注销绘制器
     },
   }
   ```

5. 组装（chart 经构造缝注入，协议插件经构造 `plugins` 挂载）：

   ```ts
   import { ListTable } from 'infinitable'

   const container = document.querySelector<HTMLDivElement>('#table')!
   const table = new ListTable({
     width: 48 + 120 + 150 + 12,
     height: 36 + 4 * 110 + 4,
     columns: [
       { title: '指标', width: 120 },
       { title: '趋势图', width: 150 },
     ],
     rowCount: 4,
     rowHeight: 110,
     resolveDisplayValue: (col, row) => (col === 0 ? `指标-${row}` : ''),
     resolveCellChart: chartPlugin.resolveCellChart, // 句柄不是插件：经构造缝注入
     plugins: [watermark, badgePlugin], // 协议插件构造即挂载
     hostOptions: { container },
   })
   ```

## 完整示例

步骤合并后的最终形态，可直接复制：

```html
<!-- index.html 片段 -->
<style>
  #table {
    position: relative;
    width: 330px;
    height: 480px;
  }
</style>
<div id="table"></div>
<button id="toggle-watermark">切换水印</button>
```

```ts
// src/main.ts
import {
  createChartPlugin,
  createWatermarkPlugin,
  ListTable,
  type EnginePlugin,
  type WatermarkHandle,
} from 'infinitable'

// 1) 图表句柄（不是 EnginePlugin）：第 2 列（col === 1）折线图（Chart.js 首次出图时动态加载）
const chartPlugin = createChartPlugin({
  resolveCellChart: (col, row) =>
    col === 1
      ? {
          type: 'line',
          labels: ['一月', '二月', '三月', '四月'],
          datasets: [{ label: '趋势', data: [8 + row * 2, null, 22 + row, 30] }],
        }
      : null,
})

// 2) 水印插件（句柄可运行时改配置）
const watermark: WatermarkHandle = createWatermarkPlugin({
  enabled: true,
  text: 'infinitable 内部资料',
  opacity: 0.15,
})

// 3) 自写插件：右下角徽标（overlay 绘制器注册）
const badgePlugin: EnginePlugin = {
  name: 'corner-badge',
  mount(engine) {
    return engine.registerPainter({
      id: 'corner-badge',
      slot: 'overlay',
      paint: (ctx, viewport) => {
        ctx.fillStyle = 'rgba(31, 35, 41, 0.6)'
        ctx.fillRect(viewport.width - 140, viewport.height - 28, 140, 28)
        ctx.fillStyle = '#ffffff'
        ctx.font = '12px sans-serif'
        ctx.fillText('infinitable', viewport.width - 128, viewport.height - 10)
      },
    }) // 注销函数交给引擎：unuse/destroy 时自动调用
  },
}

// 4) 组装
const container = document.querySelector<HTMLDivElement>('#table')!
const table = new ListTable({
  width: 330,
  height: 480,
  columns: [
    { title: '指标', width: 120 },
    { title: '趋势图', width: 150 },
  ],
  rowCount: 4,
  rowHeight: 110,
  resolveDisplayValue: (col, row) => (col === 0 ? `指标-${row}` : ''),
  resolveCellChart: chartPlugin.resolveCellChart, // 句柄不是插件：经构造缝注入
  plugins: [watermark, badgePlugin], // 协议插件构造即挂载
  hostOptions: { container },
})

// 5) 运行时控制
document.querySelector<HTMLButtonElement>('#toggle-watermark')!.addEventListener('click', () => {
  watermark.updateConfig({ enabled: !watermark.isEnabled() }) // 开关即时重绘
})

window.addEventListener('beforeunload', () => {
  table.destroy() // 逆序卸载插件：badgePlugin 注销绘制器、watermark 注销 painter
})
```

## 验证

```bash
bun add chart.js
bunx vite --open
# => 第 2 列（col === 1）每格渲染 110px 高折线图（首次出图触发 chart.js 动态加载，其后共享模块缓存）
# => 水印文字平铺覆盖在表格内容之上；滚动表格水印不动（锚定视口）
# => 右下角出现半透明徽标条
# => 点击「切换水印」按钮：水印消失/重现（一帧内生效）
```

浏览器控制台：

```ts
// 接完整示例的 table / chartPlugin 变量
chartPlugin.getChartSpec(1, 0)?.type // => 'line'（独立解析声明）
chartPlugin.loadLibrary() // => Promise<typeof import('chart.js')>（按需加载 Chart.js）
// 滚动再滚回：图表格同 key 命中 cell 级位图缓存直贴（无闪）
```

## 注意事项

> [!WARNING]
> - 0.4.0 破坏性变更：图表不再作为插件挂载——`createChartPlugin()` 返回的句柄不实现 `EnginePlugin`，`plugins: [chartPlugin]` 类型报错；改经构造缝 `resolveCellChart: chartPlugin.resolveCellChart` 注入。
> - 图表能力依赖 `chart.js` v4 且不随 infinitable 安装：漏装时首次出图报模块加载失败；未启用图表的宿主不受影响（动态 import 独立分包）。首次出图触发 `import('chart.js')` 的网络加载，需要预热的宿主提前调 `chartPlugin.loadLibrary()`（`void chartPlugin.loadLibrary()`）。
> - `resolveCellChart` 返回声明的格整格按图表位图渲染（与 `resolveCellImage` 同层互斥），不叠加文本；数据变更后必须 `table.refreshCell(col, row)` 定向失效。
> - 0.4.0 起整层绘制为注册制（`registerPainter`）：多个绘制器按 `order` 叠加共存，不再是单写方槽位；未给 `order` 时按注册顺序叠加，同一区域多绘制器重叠时注意绘制次序。
> - 内容之下的衬底水印注册 `slot: 'underlay'` 绘制器（ground 层恒在最底）：默认主题 body 不透明底色会遮挡它，须配透明底或改用顶层 overlay。
> - `table.use(plugin)` 按 `name` 去重：同一插件对象重复 `use` 幂等（返回既有卸载函数，不会挂载两次）；同名不同实例先卸载旧实例再挂载新实例；运行时启停走 `const unload = table.use(plugin)`，调 `unload()` 等价 `table.unuse(plugin)`。
> - 自写插件禁止 import 引擎内部模块或 `@internal` 成员：只依赖 `infinitable` 公开导出面（`EnginePlugin`、`ListTable`、`registerPainter` 等）。
> - `mount(engine)` 收 `EngineAssembly` 协议面（0.4.0 起不再收 `ListTable`）：表格领域操作经 `capabilities.gridData` / `TableEngine` 探测消费，见 `apis/engine-protocol.md`。
> - `mount` 里注册的绘制器 / 订阅必须可清理（`mount` 返回清理函数，或实现 `unmount` 注销）：否则 `unuse` 后残留的绘制器仍会绘制，直到引擎 `destroy()` 清空绘制器注册表。

多种顶层内容合并成一个 painter 的写法：

```ts
import type { EnginePlugin } from 'infinitable'

const combinedPlugin: EnginePlugin = {
  name: 'combined-overlay',
  mount(engine) {
    return engine.registerPainter({
      id: 'combined-overlay',
      slot: 'overlay',
      paint: (ctx, viewport) => {
        // 第一段：角标
        ctx.fillStyle = 'rgba(31, 35, 41, 0.6)'
        ctx.fillRect(viewport.width - 140, viewport.height - 28, 140, 28)
        // 第二段：顶部提示条
        ctx.fillStyle = 'rgba(46, 106, 219, 0.9)'
        ctx.fillRect(0, 0, viewport.width, 24)
      },
    })
  },
}
```

也可以不合并：多种顶层内容各自注册绘制器，用 `order` 控制叠加次序（数值小的先画）。
