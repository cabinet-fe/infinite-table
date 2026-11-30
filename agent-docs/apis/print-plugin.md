---
title: createPrintPlugin 打印插件
description: infinitable 打印插件 createPrintPlugin（ureport2 双模式移植，headless 内核 + DOM 输出）：handle.paginate 分页（fitpage 行高累加 / fixrows 固定行数、重复表头、分组换页、fit-width 缩放）、buildDocumentHtml 页面 HTML、print iframe 打印输出与 openPreview 预览弹层；供数走协议 GridReadView（getCellImage 格内图片通道——签名图等经 <img> 进打印，0.4.0 起），PrintConfig 纸张/边距/页眉页脚占位符（{page}/{pageSum:COL}）与水印配置，derivePrintableArea 可用打印区域推导（96dpi mm→px、边距归一化、页眉页脚预留）。
aliases: [print 插件, 打印, 打印预览, paginate, 分页, printPages, openPrintPreview]
keywords: [createPrintPlugin, PrintPluginOptions, PrintPluginHandle, paginate, buildDocumentHtml, print, openPreview, PrintConfig, GridReadView, getCellImage, paperSize, A4, orientation, landscape, fitpage, fixrows, headerRepeatRows, groupBreakBy, "pageSum", PrintPaperPreset, derivePrintableArea, PrintableArea, 打印, 分页, 页眉页脚, 页边距, 可用页宽, 套打, 打印预览, 格内图片]
---

# createPrintPlugin 打印插件

`infinitable`（plugins 层）导出 `createPrintPlugin(options)` 工厂（ureport2 双模式移植）：返回值同时是 `EnginePlugin`（可经构造 `plugins` / `table.use()` 注册；mount 只记录挂载引擎，无表侧副作用）与运行时 handle——打印链路本身 headless（不接线表格任何挂点），`paginate`（分页纯函数零 DOM）、`buildDocumentHtml`（页面 HTML 构建：页眉页脚占位符求值 + 表格页 + 水印平铺）、`print`（隐藏 iframe 装载 → 调起打印）与 `openPreview`（DOM 预览薄壳）全部经 handle 方法达成，可脱离表格直接以 handle 形态消费。供数走协议 `GridReadView` 窄接口（0.4.0 起；`@infinitable/protocol` 契约、`infinitable` 主入口转出，成员签名见 `apis/engine-protocol.md`）：`options.source` 显式传入，或缺省取挂载引擎的 `capabilities.gridRead`，两者皆缺时 handle 方法 fail-fast 抛错（不静默产出空文档）。配置走 `PrintConfig`（纸张/方向/边距/缩放/分页/重复表头/分组换页/页眉页脚/水印），方法调用可逐次覆盖插件 options 的基线 config。原散装函数（`paginate`/`printPages`/`openPrintPreview` 等，0.1.2 起不再导出）收敛为 handle 方法。

## 快速上手

```ts
import { createPrintPlugin, type GridReadView, type PrintConfig } from 'infinitable'

// GridReadView 是协议供数窄接口：普通对象字面量即可装配（行高/列宽 px，96dpi）
const source: GridReadView = {
  name: '销售明细',
  rowCount: 20,
  colCount: 4,
  getRowHeight: () => 28,
  getColWidth: (col) => [120, 160, 140, 140][col] ?? 100,
  getMergeRanges: () => [{ startCol: 0, startRow: 0, endCol: 3, endRow: 0 }], // 首行合并作表头
  getCellValue: (col, row) => (row === 0 ? '表头' : `${col}-${row}`),
  getCellStyle: () => undefined,
  getCellText: (col, row) => (row === 0 ? '表头' : `${col}-${row}`),
}

const print = createPrintPlugin({
  source,
  config: {
    paperSize: 'A4',
    orientation: 'portrait',
    headerRepeatRows: 1, // 每页重复第 0 行作表头
    headerFooter: {
      footer: { center: '第 {page} 页 / 共 {pageCount} 页' },
    },
  } satisfies PrintConfig,
})

await print.print() // 隐藏 iframe 装载并调起系统打印对话框
```

打印引擎实例（`ListTable` / `SheetGrid` / `PivotGrid`）时可省略 `source`：插件注册到引擎后经其 `capabilities.gridRead` 缺省供数。

```ts
import { ListTable, createPrintPlugin } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#grid')!
const table = new ListTable({
  width: 800,
  height: 600,
  columns: Array.from({ length: 8 }, (_, col) => ({ title: `列 ${col + 1}`, width: 100 })),
  rowCount: 50,
  hostOptions: { container },
})

const print = createPrintPlugin({ config: { paperSize: 'A4' } })
table.use(print) // mount 记录挂载引擎；print() 经 table 的 capabilities.gridRead 供数
await print.print()
```

## API 签名

```ts
// ---- 数据源（协议契约 @infinitable/protocol，经 infinitable 主入口转出）----

export interface GridReadView {
  /** 可选视图名称（如工作表名）；缺省时页面标题回落取页眉配置里的纯文本段 */
  readonly name?: string
  readonly rowCount: number
  readonly colCount: number
  /** 可选底部冻结行数（缺省 0） */
  readonly frozenBottomRowCount?: number
  /** 行高/列宽一律 px（96dpi，与引擎行列尺寸同口径） */
  getRowHeight(row: number): number
  getColWidth(col: number): number
  /** 有效显示文本（经取值管线；被合并覆盖的格取主格文本） */
  getCellText(col: number, row: number): string
  /** 原始格值（分组换页按此判定，不受显示链影响） */
  getCellValue(col: number, row: number): unknown
  getCellStyle(col: number, row: number): CellStyle | undefined
  /** 合并区集合：扁平区间形状（闭区间，start ≤ end） */
  getMergeRanges(): readonly CellRange[]
  /** 可选格图通道（0.4.0 起）：返回图源 URL/dataURL 的格输出 <img>（约束在格内，
   *  不出显示文本）；空值回落 getCellText；屏上对应引擎 resolveCellImage，同一数据源两口径 */
  getCellImage?(col: number, row: number): string | null | undefined
}

// ---- 配置 ----

export type PrintPaperPreset = 'A3' | 'A4' | 'A5' | 'Letter'
export type PrintPaperSpec = PrintPaperPreset | { widthMm: number; heightMm: number }
export type PrintOrientation = 'portrait' | 'landscape'
export interface PrintMargin {
  top?: number
  right?: number
  bottom?: number
  left?: number
}
export type PrintScaleMode = 'origin' | 'fit-width'
export type PrintPagingMode = 'fitpage' | 'fixrows'

export interface PrintHeaderFooterSection {
  left?: string
  center?: string
  right?: string
}

export interface PrintHeaderFooterConfig {
  header?: PrintHeaderFooterSection | null
  footer?: PrintHeaderFooterSection | null
  headerHeight?: number
  footerHeight?: number
}

export interface PrintConfig {
  paperSize?: PrintPaperSpec
  orientation?: PrintOrientation
  margin?: number | PrintMargin
  scale?: PrintScaleMode
  paging?: PrintPagingMode
  fixRows?: number
  headerRepeatRows?: number
  groupBreakBy?: number | readonly number[]
  headerFooter?: PrintHeaderFooterConfig
  /** 与水印插件同一配置模型；enabled 才平铺 */
  watermark?: WatermarkTextConfig
}

// ---- 纸张几何（纯函数零 DOM；@infinitable/plugins 包公共面与 infinitable 主入口均可导入）----

/** 可用打印区域推导产物（px） */
export interface PrintableArea {
  /** 纸张全宽（px，@page 宽） */
  pageWidth: number
  /** 纸张全高（px，@page 高） */
  pageHeight: number
  /** 可用页宽（px = 纸宽 − 左右边距；下限 0） */
  width: number
  /** 可用页高（px = 纸高 − 上下边距 − 页眉高 − 页脚高；下限 0） */
  height: number
  /** 页眉预留高（px） */
  headerHeight: number
  /** 页脚预留高（px） */
  footerHeight: number
  /** 归一化后的四边距（px） */
  margin: Required<PrintMargin>
}

/**
 * 推导可用打印区域（paginate 与 openPreview 页面几何的同一推导入口）：纸张尺寸按
 * 96dpi 由 mm 换 px（预设 portrait 口径 A3 297×420 / A4 210×297 / A5 148×210 /
 * Letter 215.9×279.4 mm；landscape 交换宽高）。margin 为 number 时四边同距，为
 * PrintMargin 时缺边回落缺省 48px；页眉/页脚高取显式 headerFooter.headerHeight/
 * footerHeight，缺省按 section 是否存在自动（存在预留 32px，不存在 0）。页眉页脚
 * 不占数据区（ureport2 fitpage 口径）。边距/预留超出纸面时可用宽高夹取 0（分页
 * 退化为每页单行，配置问题在预览一望可知）。
 */
export function derivePrintableArea(config: PrintConfig): PrintableArea

// ---- 插件 ----

export interface PrintPluginOptions {
  /** 打印数据源（协议 GridReadView）；缺省时经挂载引擎 capabilities.gridRead 供数，
   *  两者皆缺时 handle 方法抛错 */
  source?: GridReadView
  /** 基线打印配置（方法调用未显式给 config 时回落到此；缺省字段走各模块缺省值） */
  config?: PrintConfig
  /** 打印钩子（未导出为独立类型；print 输出与预览内打印按钮共用；测试注入桩替换真实 print） */
  hooks?: {
    /** 打印触发（缺省 iframe.contentWindow.print()）；返回 Promise 时等待其完成后再清理 */
    print?: (iframe: HTMLIFrameElement) => void | Promise<void>
  }
}

/** 打印插件句柄：EnginePlugin 契约 + 打印链路既有入口（可脱离表格 headless 调用） */
export interface PrintPluginHandle extends EnginePlugin {
  /** 打印分页（headless 纯函数零 DOM）：按配置把数据源划分为页 */
  paginate(config?: PrintConfig): PrintPage[]
  /** 构建完整打印文档 HTML（headless 纯函数：分页 + 各页拼装） */
  buildDocumentHtml(config?: PrintConfig): string
  /** 打印输出（触 DOM）：隐藏 iframe 装载文档 → 调起打印 → 清理 */
  print(config?: PrintConfig): Promise<void>
  /** 打开打印预览弹层（触 DOM）：缩略列表 + 当前页放大预览 + 打印按钮；返回句柄 close() 幂等清理 */
  openPreview(config?: PrintConfig): { close(): void }
}

/** paginate 返回的页结构（未导出为独立类型） */
interface PrintPage {
  /** 本页数据行区间（源表行号，不含重复表头行；含 start 不含 end） */
  rowRange: { start: number; end: number }
  /** 每页重复的表头行区间（源表前 N 行）；headerRepeatRows = 0 时为 null */
  headerRows: { start: number; end: number } | null
  /** 末尾补的空白行数（fixrows 补齐每页行数一致；fitpage 恒 0） */
  blankRows: number
  /** 本页缩放系数（origin 恒 1；fit-width 按可用页宽/内容宽只缩不放） */
  scale: number
}

export function createPrintPlugin(options: PrintPluginOptions): PrintPluginHandle
```

`PrintConfig` 缺省值：`paperSize: 'A4'`、`orientation: 'portrait'`、`margin: 48px`（四边）、`scale: 'origin'`、`paging: 'fitpage'`、`headerRepeatRows: 0`、页眉页脚 section 存在即预留 32px 高（可显式覆盖）。

占位符集：`{page}`/`{pageCount}`/`{date}`（yyyy-MM-dd）/`{time}`（HH:mm）/`{title}`（缺省取 `GridReadView.name`；引擎供数且源无 `name` 时回落页眉配置里第一段不含 `{` 的纯文本）与页级聚合 `{pageSum:COL}`/`{pageAvg:COL}`/`{pageMax:COL}`/`{pageMin:COL}`（COL 为 0 起列索引）；未识别占位符原样保留（宿主自定义文案不破坏）。聚合：sum 空集为 0，avg/max/min 空集为空串；格式化消除浮点累加尾差（0.1+0.2 → 0.3）。

## 参数说明

`PrintPluginOptions`：

| 参数 | 类型 | 默认 | 必填 | 约束 |
| --- | --- | --- | :---: | --- |
| `source` | `GridReadView` | 挂载引擎 `capabilities.gridRead` | 否 | 显式 `source` 优先；缺省经挂载引擎供数；两者皆缺时 handle 方法抛 `打印插件无可供数源：显式给 options.source，或挂载提供 capabilities.gridRead 的引擎` |
| `config` | `PrintConfig` | 各字段缺省值 | 否 | 基线配置；方法调用显式给 config 时逐次覆盖 |
| `hooks` | `{ print?: (iframe) => void \| Promise<void> }` | `iframe.contentWindow.print()` | 否 | print 输出与预览内打印按钮共用的触发钩子 |

`PrintConfig`：

| 参数 | 类型 | 默认 | 必填 | 约束 |
| --- | --- | --- | :---: | --- |
| `paperSize` | `PrintPaperSpec` | `'A4'` | 否 | 预设代号或自定义 mm 尺寸（portrait 口径宽高，landscape 自动交换） |
| `orientation` | `'portrait' \| 'landscape'` | `'portrait'` | 否 | landscape 宽高交换 |
| `margin` | `number \| PrintMargin` | `48`（px） | 否 | 单值四边同距；单边覆盖走 `PrintMargin`（未给的边回落缺省） |
| `scale` | `'origin' \| 'fit-width'` | `'origin'` | 否 | fit-width 按可用页宽/内容宽等比缩放，只缩不放 |
| `paging` | `'fitpage' \| 'fixrows'` | `'fitpage'` | 否 | fitpage 按行高累加分页；fixrows 按固定行数分页（套打） |
| `fixRows` | `number` | — | fixrows 时必填 | 每页总行数（含重复表头行）；缺省或 ≤ headerRepeatRows 抛 `fixrows 分页必须配置 fixRows（每页总行数，含重复表头行）` / `fixRows（N）必须大于 headerRepeatRows（M）` |
| `headerRepeatRows` | `number` | `0` | 否 | 每页重复的表头行数（取源表前 N 行）；负数按 0、超行数夹到行数 |
| `groupBreakBy` | `number \| readonly number[]` | 不分组 | 否 | 指定列值变化处强制换页（原始值口径）；与分页模式正交组合 |
| `headerFooter` | `PrintHeaderFooterConfig` | 不预留 | 否 | section 存在即预留高度 |
| `watermark` | `WatermarkTextConfig` | 不平铺 | 否 | 与水印插件同一配置模型；enabled 才平铺 |

`GridReadView.getRowHeight/getColWidth` 单位 px（96dpi）；`getCellValue` 是分组换页判定口径（显示变换不改变分组语义），`getCellText` 是页面渲染口径（返回 `string`）。

`GridReadView.getCellImage` 是可选格图通道（0.4.0 起；类型 `(col: number, row: number) => string \| null \| undefined`，缺省不提供）：返回图源 URL/dataURL 的格在打印页输出 `<img src="…">`（src 经属性转义，图经文档级 `.print-table img { max-width: 100%; max-height: 100%; object-fit: contain; }` 约束在格内，不改变列宽/行高栅格），命中格不再输出 `getCellText` 文本；未提供通道或返回 `null`/`undefined`/空串的格维持纯文本输出。一行用法：`getCellImage: (col, row) => rows[row].signDataUrl ?? null`——屏上对应 `ListTableOptions.resolveCellImage`（media 层按图渲染），同一数据源两口径，签名图等图片字段屏上与打印一致呈现。引擎挂载供数时由引擎实现该通道（宿主自备 `GridReadView` 时自行实现）。

`derivePrintableArea(config)` 参数即 `PrintConfig`（全字段可选，缺省口径同上表）；返回 `PrintableArea`：`pageWidth`/`pageHeight` 为纸张全宽/全高（px，@page 口径），`width` 为可用页宽（纸宽 − 左右边距，下限 0），`height` 为可用页高（纸高 − 上下边距 − 页眉高 − 页脚高，下限 0），`headerHeight`/`footerHeight` 为页眉/页脚预留高，`margin` 为归一化后的四边全量边距。`margin` 参数形态二选一：`number`（四边同距）或 `PrintMargin` 对象（未给的边回落缺省 48px）。

## 方法与事件

`createPrintPlugin(options)` — 返回 `PrintPluginHandle`（name `'print'`，同时是 `EnginePlugin`；mount 只记录挂载引擎供缺省取数，无表侧副作用）：

- `paginate(config?): PrintPage[]` — 同步纯函数零 DOM：
  - fitpage：行高（× scale）累加至放不下即换页；重复表头行每页先占高；单行高超可用页高时该行独占一页按原样输出（不截断行）。
  - fixrows：每页数据行数 = `fixRows − headerRepeatRows`，按行数切页不看行高；未满额的页（末页、分组提前换页的中间页）补空白行使各页行数一致（套打行栅格）。
  - groupBreakBy：列值变化处提前收页/切页，两模式通用。
  - fit-width：先按内容宽（列宽和）算缩放系数，行高按系数折算后再累加。
  - 空表（数据行数为 0）返回空页列表；`buildDocumentHtml` 对空表输出单页兜底（重复表头照常、无数据行）。
- `buildDocumentHtml(config?): string` — 完整文档 HTML：分页 → 各页拼装（页眉 + 表格体 + 页脚 + 水印层）；全页共享同一时间戳（同一次打印的 `{date}/{time}` 一致）。
- `print(config?): Promise<void>` — 触 DOM：隐藏 iframe 装载（load 等待上限 5s，超时降级直通）→ 等待文档内图片 decode → 调起打印（缺省 `iframe.contentWindow.print()`，可经 `options.hooks.print` 接管）→ afterprint/print 返回后清理 iframe（幂等）。无 DOM 环境抛 `printPages 需要浏览器 DOM 环境（headless 场景消费 buildPrintDocumentHtml）`。
- `openPreview(config?)` — 预览弹层（触 DOM；缩略列表 + 当前页放大 + 打印按钮）：逐页内容装进独立 iframe 隔离渲染（与真实打印同一份样式）；关闭（按钮/ESC/背景点击/handle.close）幂等清理；打印按钮汇到 `options.hooks` 同一钩子。无 DOM 环境抛 `openPrintPreview 需要浏览器 DOM 环境（headless 场景消费 paginate/buildPrintPageHtml）`。返回句柄 `{ close(): void }`。

## 典型示例

### fitpage + 重复表头 + 页脚页码

```ts
import { createPrintPlugin, type GridReadView, type PrintConfig } from 'infinitable'

const source: GridReadView = {
  name: '月度报表',
  rowCount: 48,
  colCount: 4,
  getRowHeight: () => 28,
  getColWidth: (col) => [120, 160, 140, 140][col] ?? 100,
  getMergeRanges: () => [{ startCol: 0, startRow: 0, endCol: 3, endRow: 0 }], // 首行合并作表头
  getCellValue: (col, row) => (row === 0 ? '表头' : `${col}-${row}`),
  getCellStyle: () => undefined,
  getCellText: (col, row) => (row === 0 ? '表头' : `${col}-${row}`),
}

const config: PrintConfig = {
  paperSize: 'A4',
  headerRepeatRows: 1,
  headerFooter: {
    header: { left: '月度报表', right: '{date} {time}' },
    footer: { center: '第 {page} 页 / 共 {pageCount} 页', right: '合计 {pageSum:3}' },
  },
}

const print = createPrintPlugin({ source, config })
const pages = print.paginate() // 基线 config 生效
console.log(pages.length, pages[0]?.rowRange) // 分页结果（页数与首页行区间）
await print.print() // 调起系统打印
```

### fixrows 套打 + 分组换页

```ts
import { createPrintPlugin, type GridReadView } from 'infinitable'

const source: GridReadView = {
  name: '套打凭证',
  rowCount: 100,
  colCount: 6,
  getRowHeight: () => 24,
  getColWidth: () => 100,
  getMergeRanges: () => [],
  getCellValue: (col, row) => (col === 0 ? `组${Math.floor(row / 20)}` : row * 6 + col),
  getCellStyle: () => undefined,
  getCellText: (col, row) => String(col === 0 ? `组${Math.floor(row / 20)}` : row * 6 + col),
}

const print = createPrintPlugin({
  source,
  config: {
    paging: 'fixrows',
    fixRows: 21, // 每页 21 行 = 1 行表头 + 20 行数据
    headerRepeatRows: 1,
    groupBreakBy: 0, // 第 0 列值变化处强制换页
  },
})

console.log(print.paginate().map((page) => page.blankRows))
// => 每页 20 数据行；组边界提前换页的页 blankRows > 0（补齐行栅格）
```

### 格内图片打印（getCellImage 通道）

```ts
import { createPrintPlugin, type GridReadView } from 'infinitable'

// 签名图等格内静态图：命中格输出 <img>（约束在格内，不出显示文本），空值回落文本
const rows: { sign?: string }[] = [{ sign: '/signs/a.png' }, {}]
const source: GridReadView = {
  name: '签核单',
  rowCount: rows.length,
  colCount: 2,
  getRowHeight: () => 32,
  getColWidth: () => 120,
  getMergeRanges: () => [],
  getCellValue: (col, row) => (col === 0 ? rows[row].sign ?? '' : `r${row}`),
  getCellStyle: () => undefined,
  getCellText: (col, row) => (col === 0 ? '' : `r${row}`),
  getCellImage: (col, row) => (col === 0 ? rows[row].sign ?? null : null),
}

const print = createPrintPlugin({ source })
await print.print() // 第 0 列第 0 行输出 <img src="/signs/a.png">，其余格输出文本
```

### 可用打印区域推导（参考线 / 分页预判）

```ts
import { derivePrintableArea, type PrintConfig } from '@infinitable/plugins'

const config: PrintConfig = {
  paperSize: 'A4',
  orientation: 'landscape',
  margin: { top: 48, left: 64 }, // 未给的边（right/bottom）回落缺省 48px
  headerFooter: { footer: { center: '第 {page} 页' } }, // footer 存在且未给 footerHeight → 预留 32px
}

const area = derivePrintableArea(config)
console.log(area.pageWidth.toFixed(2)) // => "1122.52"（297mm × 96 / 25.4，landscape 全宽）
console.log(area.pageHeight.toFixed(2)) // => "793.70"（210mm 换 px）
console.log(area.width.toFixed(2)) // => "1010.52"（页宽 − 64 − 48：right 未给回落缺省 48）
console.log(area.height.toFixed(2)) // => "665.70"（页高 − 48 − 48 − 0 − 32）
console.log(area.margin) // => { top: 48, right: 48, bottom: 48, left: 64 }
```

`paginate` 与 `openPreview` 内部用同一入口推导页面几何；宿主做打印参考线、自绘分页预判时复用 `derivePrintableArea`，与插件输出保持同一口径。

### 引擎挂载供数 + 预览弹层

```ts
import { ListTable, createPrintPlugin } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#grid')!
const table = new ListTable({
  width: 800,
  height: 600,
  columns: Array.from({ length: 8 }, (_, col) => ({ title: `列 ${col + 1}`, width: 100 })),
  rowCount: 50,
  hostOptions: { container },
})

const print = createPrintPlugin({ config: { paperSize: 'A4' } })
table.use(print) // 挂载后经 capabilities.gridRead 缺省供数

const handle = print.openPreview() // 引擎数据分页预览
document.querySelector<HTMLButtonElement>('#close-preview')!.addEventListener('click', () => {
  handle.close() // 幂等清理弹层
})

await print.print() // 引擎供数打印
```

## 注意事项

> [!WARNING]
> - 0.1.2 起 print 散装函数（`paginate`/`buildPrintDocumentHtml`/`buildPrintPageHtml`/`evaluatePlaceholders`/`renderHeaderFooter`/`printPages`/`openPrintPreview` 与 `PrintPage`/`PrintHooks`/`PrintPreviewHandle` 等类型）不再导出：能力一律经 `createPrintPlugin` 的 handle 方法（`paginate`/`buildDocumentHtml`/`print`/`openPreview`）消费。
> - 0.4.0 破坏性变更：供数接口由本插件自定义的 `PrintSource` 改为协议 `GridReadView`（`EngineReadView` 与 `PrintSource` 合一）；`createEnginePrintSource` 移除，改经 `options.source` 显式传 `GridReadView` 或挂载引擎 `capabilities.gridRead` 缺省供数。成员对应：`rowHeight`→`getRowHeight`、`colWidth`→`getColWidth`、`merges()`→`getMergeRanges()`、`cellValue`→`getCellValue`、`cellStyle`→`getCellStyle`、`displayValue`→`getCellText`（返回 `string`）、`cellImage`→`getCellImage`。
> - `source` 缺省后二选一供数：显式 `options.source` 优先，否则挂载引擎 `capabilities.gridRead`；两者皆缺时 handle 方法抛 `打印插件无可供数源：显式给 options.source，或挂载提供 capabilities.gridRead 的引擎`（不静默产出空文档）。
> - `print`/`openPreview` 触 DOM：无 DOM 环境（SSR/纯测试）直接抛错（报错原文仍以 `printPages`/`openPrintPreview` 函数名开头）——headless 场景消费 `handle.paginate`/`handle.buildDocumentHtml`。
> - fixrows 模式 `fixRows` 缺省或 ≤ `headerRepeatRows` 抛错（配置错误快速失败），两个报错原文：`fixrows 分页必须配置 fixRows（每页总行数，含重复表头行）`、`fixRows（N）必须大于 headerRepeatRows（M）`。
> - 行高/列宽单位是 px（96dpi），与引擎行列尺寸同口径；mm 纸张换算由内核处理，宿主不要二次换算。
> - `groupBreakBy` 按 `getCellValue`（原始值）判定分组，显示链（numFmt 等）不影响换页。
> - 占位符求值对未识别的 `{...}` 原样保留——宿主自定义文案里的花括号不会被清空。
> - `GridReadView` 是纯表格供数接口（值/样式/合并/行列几何/格内图）：浮动图与图表不进打印输出，格内静态图仅经可选 `getCellImage` 通道输出 `<img>`（0.4.0 起，签名图等格内静态图此前只在屏幕上渲染、打印页输出纯文本，两口径已对齐）。
> - `derivePrintableArea`/`PrintableArea` 从 `@infinitable/plugins` 包公共面与 `infinitable` 主入口均可导入。它是 `paginate`/`openPreview` 页面几何的同一推导入口——宿主复用它做参考线/分页预判即可与打印输出同口径，禁止自行换算 mm→px 造成口径漂移。
> - `@infinitable/sheet` 的 `createSnapshotPrintSource` 产物即 `GridReadView`：快照供数直接喂给 `options.source`，与本插件同一接口，无需适配层。

## 常见问题

### 报错 `printPages 需要浏览器 DOM 环境（headless 场景消费 buildPrintDocumentHtml）`

原因：在 SSR/Node 环境调用了触 DOM 的输出方法（`handle.print` / `handle.openPreview`）。修复：headless 消费纯函数产物，浏览器环境再调 `print`。

```ts
import { createPrintPlugin, type GridReadView, type PrintConfig } from 'infinitable'

declare const source: GridReadView
declare const config: PrintConfig
const print = createPrintPlugin({ source })
const pages = print.paginate(config) // headless：只算分页
const html = print.buildDocumentHtml(config) // headless：只产 HTML（自行上传/内嵌）
```

### 报错 `打印插件无可供数源：显式给 options.source，或挂载提供 capabilities.gridRead 的引擎`

原因：未显式给 `options.source`，插件也未挂载到提供 `capabilities.gridRead` 的引擎（或挂载前就调用 handle 方法）。修复二选一：构造时显式传 `source`；或先 `table.use(print)` 挂载引擎再调用。

```ts
import { createPrintPlugin, type GridReadView } from 'infinitable'

declare const engineSource: GridReadView
const print = createPrintPlugin({ source: engineSource }) // 修复：显式供数
const pages = print.paginate()
```

### fixrows 抛 `fixRows（1）必须大于 headerRepeatRows（1）`

原因：每页总行数不大于重复表头行数，数据行配额为 0。修复：`fixRows` 至少为 `headerRepeatRows + 1`。

```ts
import { createPrintPlugin, type GridReadView } from 'infinitable'

declare const source: GridReadView
const print = createPrintPlugin({
  source,
  config: {
    paging: 'fixrows',
    headerRepeatRows: 1,
    fixRows: 21, // 修复：21 > 1（每页 20 行数据）
  },
})
```
