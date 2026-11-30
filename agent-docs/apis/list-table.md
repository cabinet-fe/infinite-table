---
title: ListTable 表格主类
description: infinitable 表格主类 ListTable 与构造选项 ListTableOptions：数据三形态（records/model/rowCount+hook）、虚拟滚动 API、冻结（含底部冻结行 frozenBottomRowCount）与合并运行时变更、列头自定义样式/局部刷新/热区点击隔离、事件订阅（onCellChange/onSelectionChange/onColHeaderClick/onBottomCellClick 等）、插件注册与生命周期、内建滚动条（ScrollbarOptions）。含 TableModel/SheetModel。
aliases: [Table, DataTable, Grid, 表格, ListTable]
keywords: [ListTable, ListTableOptions, ColumnDefine, records, model, rowCount, resolveDisplayValue, TableModel, SheetModel, ScrollbarOptions, ScrollbarMode, scrollbar, mode, native, visibility, hideDelay, usesNativeScrollbar, scrollbar-gutter, fillHandle, 填充柄开关, interactiveSelection, rowHeights, doc, pointerEventHost, resolveDevicePixelRatio, registerPainter, scrollBy, batchUpdate, updateCell, frozenColCount, frozenBottomRowCount, bottomRowHeight, resolveColHeaderStyle, resolveColHeaderRegions, ColHeaderHitRegion, onColHeaderClick, onBottomCellClick, refreshColHeader, refreshBottomCell, setColWidths, setRowHeights, mergeCells, setMergeCells, sanitizeMerges, MergeOverlapError, onCellChange, onSelectionChange, editorInsideBorder, 编辑浮层内缩, 虚拟滚动, 底部冻结行, 合并单元格, merge ranges overlap, 滚动条, 原生滚动条]
---

# ListTable 表格主类

`infinitable`（table 层）导出表格主类 `ListTable` 与构造选项 `ListTableOptions`。构造时按可视窗口建场景（窗口外行列不进入场景树），滚动由引擎内部唯一状态源驱动并按方向提交 band 失效；数据供给三形态任选其一：`records` 数组、`model`（TableModel，如内置 `SheetModel` 或自实现 `TableModel`）、`rowCount` + `resolveDisplayValue` 钩子。内建滚动条经 `scrollbar` 选项开关与配档（`boolean | ScrollbarOptions`），样式全部走主题 interaction token。

## 快速上手

```ts
import { ListTable } from 'infinitable'

// 容器：position 非 static（四层 canvas 以绝对定位叠放其内）
const container = document.querySelector<HTMLDivElement>('#table')!
container.style.position = 'relative'

const table = new ListTable({
  width: 800,
  height: 400,
  columns: [
    { field: 'name', title: '名称', width: 160 },
    { field: 'score', title: '分数', width: 100 },
  ],
  records: Array.from({ length: 100_000 }, (_, i) => ({ name: `行 ${i}`, score: i })),
  hostOptions: { container }, // 不传 host 时引擎经 hostOptions 自建 RenderHost
})

// 滚轮滚动由宿主接线（引擎内置触控/键盘/滚动条，滚轮不内置）
container.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    table.scrollBy(e.deltaX, e.deltaY)
  },
  { passive: false },
)

// => 画布上渲染行列头 + 可视区数据格；滚动时只重绘对应 band
```

## API 签名

```ts
/** records 形态的一行数据 */
export type DataRecord = Record<string, unknown>

/** 列定义（records/columns 数组形态的取值与表头描述） */
export interface ColumnDefine {
  /** records 取值字段；缺省时该列无数组值（仍可经 hook / 模型供给） */
  field?: string
  /** 列头标题 */
  title?: string
  /** 列宽（缺省用 ListTableOptions.defaultColWidth） */
  width?: number
  /** 内置单元格类型（缺省 'text'） */
  cellType?: 'text' | 'checkbox'
  /** 该列单元格的编辑器注册名（EditorRegistry 格级路由的列级来源） */
  editor?: string
  /** 该列编辑器多行形态：true 走 textarea（缺省单行 input） */
  editorMultiline?: boolean
  /** 该列编辑器字符上限（覆盖 options.editorMaxLength）；未配置沿 options 级 */
  editorMaxLength?: number
  /** 该列文本自动换行：超宽文本在格内断行，不向右侧空格溢出 */
  textWrap?: boolean
  /** 列级样式片段（覆盖链「主题分区 token → 列级 → 按格 hook」） */
  style?: CellStyle
}

/** 按格显示 hook：纯函数、同步、O(1)；value 为基础值，返回最终显示文本 */
export type ResolveDisplayValue = (col: number, row: number, value: unknown) => string

/** 外部数据模型（模型事件订阅形态） */
export interface TableModel {
  readonly rowCount?: number
  getCellValue(col: number, row: number): unknown
  setCellValue?(col: number, row: number, value: unknown): void
  onCellChange(listener: (change: CellChangeEvent) => void): () => void
}

/** 模型单元格变更事件 */
export interface CellChangeEvent {
  col: number
  row: number
  oldValue: unknown
  newValue: unknown
}

/** 格坐标（0 基；0.4.0 起统一为 CellAddress，旧 GridCellRef 别名已移除；A1 引用的 CellRef 在 formulas 层） */
export interface CellAddress {
  col: number
  row: number
}

/** 列头内交互热区描述（如排序按钮、菜单按钮），坐标相对该列头格左上角 */
export interface ColHeaderHitRegion {
  /** 热区标识（命中时经 ColHeaderClickEvent.hitId 回传） */
  id: string
  /** 相对列头格左上角的局部矩形（CSS 像素） */
  rect: Region
  /** 悬停该热区时的指针光标（缺省 'pointer'） */
  cursor?: string
}

/** 列头交互热区解析 hook：同步 O(1)；点击命中热区时仅派发列头单击事件而不触发整列选中 */
export type ResolveColHeaderRegions = (
  col: number,
  size: Size,
) => readonly ColHeaderHitRegion[] | null | undefined

/** 按列头样式 hook：同步 O(1)；返回 null/undefined 表示沿用主题 header 分区基础样式 */
export type ResolveColHeaderStyle = (col: number) => CellStyle | null | undefined

/** 底部冻结格样式 hook：row 为 0 基底部冻结行索引；返回 null/undefined 沿用基础样式 */
export type ResolveBottomCellStyle = (col: number, row: number) => CellStyle | null | undefined

/** 底部冻结格自定义渲染 hook：row 为 0 基底部冻结行索引；返回 null/undefined 走默认文本渲染 */
export type ResolveBottomCellRenderer = (
  col: number,
  row: number,
) => CellRenderer | null | undefined

/** 底部冻结行行头格样式 hook：row 为 0 基底部冻结行索引 */
export type ResolveBottomRowHeaderStyle = (row: number) => CellStyle | null | undefined

/** 底部冻结行行头格自定义渲染 hook：row 为 0 基底部冻结行索引 */
export type ResolveBottomRowHeaderRenderer = (row: number) => CellRenderer | null | undefined

/** 列头单击事件：主键按下抬起落在同一列头且位移在阈值内（非 resize 手柄）时派发 */
export interface ColHeaderClickEvent {
  col: number
  x: number
  y: number
  /** 列头格在画布视口中的矩形（CSS 像素） */
  rect: Region
  /** 命中的列头交互热区标识；点在列头本体时为 null */
  hitId: string | null
  /** 命中的交互热区在画布视口中的矩形（CSS 像素）；点在列头本体时为 null */
  hitRect: Region | null
  originalEvent: SceneEvent['originalEvent']
}

export type ColHeaderClickListener = (event: ColHeaderClickEvent) => void

/** 底部冻结格单击事件：主键按下抬起落在同一底部冻结格且位移在阈值内时派发 */
export interface BottomCellClickEvent {
  col: number
  /** 0 基底部冻结行索引 */
  row: number
  /** 命中格在画布视口中的矩形（CSS 像素） */
  rect: Region
  x: number
  y: number
  originalEvent: SceneEvent['originalEvent']
}

export type BottomCellClickListener = (event: BottomCellClickEvent) => void

export interface ListTableOptions {
  width: number
  height: number
  columns: ColumnDefine[]
  records?: readonly DataRecord[]
  rowCount?: number
  model?: TableModel
  resolveDisplayValue?: ResolveDisplayValue
  /** 按格样式 hook（未导出为独立类型）：返回 CellStyle 片段或 null（沿用基础样式） */
  resolveCellStyle?: (col: number, row: number) => CellStyle | null
  /** 自定义渲染 hook（未导出为独立类型）：返回 CellRenderer 或 null（走内置 cellType 渲染） */
  resolveCellRenderer?: (col: number, row: number) => CellRenderer | null
  /** 按列头自定义渲染 hook（未导出为独立类型）：返回渲染器即接管该列头内容绘制 */
  resolveColHeaderRenderer?: (col: number) => CellRenderer | null
  /** 按列头自定义样式 hook：返回样式片段覆盖主题 header 分区基础样式 */
  resolveColHeaderStyle?: ResolveColHeaderStyle
  /** 列头交互热区解析 hook：返回局部坐标热区列表，命中热区不触发整列选中 */
  resolveColHeaderRegions?: ResolveColHeaderRegions
  /** 底部冻结格自定义渲染 hook：row 为 0 基底部冻结行索引 */
  resolveBottomCellRenderer?: ResolveBottomCellRenderer
  /** 底部冻结格自定义样式 hook：row 为 0 基底部冻结行索引 */
  resolveBottomCellStyle?: ResolveBottomCellStyle
  /** 底部冻结行行头格自定义渲染 hook：row 为 0 基底部冻结行索引 */
  resolveBottomRowHeaderRenderer?: ResolveBottomRowHeaderRenderer
  /** 底部冻结行行头格自定义样式 hook：row 为 0 基底部冻结行索引 */
  resolveBottomRowHeaderStyle?: ResolveBottomRowHeaderStyle
  /** 按格图片 hook（未导出为独立类型）：返回 URL 的格按图片渲染，null 走常规管线 */
  resolveCellImage?: (col: number, row: number) => string | null | undefined
  resolveEditable?: (col: number, row: number) => boolean
  editCellOnEnter?: boolean
  editorRegistry?: EditorRegistry
  editorMaxLength?: number
  /** 编辑浮层内缩（0.2.2 起）：true 浮层落在锚定格四周可视边框内侧，格边框编辑期保持可见 */
  editorInsideBorder?: boolean
  /** 图片服务配置（类型未导出，字段见 apis/media-float.md） */
  imageServiceOptions?: {
    maxCacheBytes?: number
    maxCacheCount?: number
    concurrency?: number
    placeholderDelay?: number
    crossOrigin?: string | null
    loadImage?: (url: string, crossOrigin: string | null | undefined) => Promise<LoadedImage>
    estimateBytes?: (image: LoadedImage) => number
  }
  frozenColCount?: number
  frozenRowCount?: number
  /** 底部冻结行数（独立于数据行之外，钉固于数据区视口底部；缺省 0） */
  frozenBottomRowCount?: number
  /** 底部冻结行行高（CSS 像素；缺省沿用 rowHeight，有限值下限 20px） */
  bottomRowHeight?: number
  mergeCells?: readonly CellRange[]
  rowHeight?: number
  /** 逐行高度覆盖（0.4.0 起；构造期直接注入，先于首次布局计算生效） */
  rowHeights?: ReadonlyMap<number, number> | Iterable<readonly [number, number]> | Record<number, number>
  defaultColWidth?: number
  headerHeight?: number
  rowHeaderWidth?: number
  showColHeader?: boolean
  showRowHeader?: boolean
  host?: RenderHost
  hostOptions?: Omit<RenderHostOptions, 'width' | 'height'>
  /** 文档源注入（0.4.0 起）：层 canvas 与测量画布经它创建，缺省回落 globalThis.document；无 DOM 环境注入替身后可构造并出图 */
  doc?: CanvasDocSource
  /** 画布外指针会话事件宿主（0.4.0 起）：滚动条拖拽、行列 resize 等接续监听挂它上面，缺省 window；无 window 环境不挂接续（画布内会话不受影响） */
  pointerEventHost?: PointerEventHost
  /** dpr 读取源（0.4.0 起）：构造与 resize 时经它读取，缺省 window.devicePixelRatio（无 window 回落 1）；hostOptions.dpr 显式注入仍最优先 */
  resolveDevicePixelRatio?: () => number
  /** 单元格链接默认打开实现（0.4.0 起）：缺省浏览器 window.open；无头/SSR 宿主注入替身接管打开行为 */
  openCellLink?: (url: string) => void
  theme?: ThemeOverride
  plugins?: readonly EnginePlugin[]
  canResizeCol?: (col: number) => boolean
  canResizeRow?: (row: number) => boolean
  ctrlMultiSelect?: boolean
  /** 交互选区开关（0.4.0 起）：false 时指针/键盘不再驱动选区（拖选/点选/表头与角点全选/方向键 Tab/填充柄一并关闭），选区退化为 applyExternalSelection 外部回写的高亮面；缺省 true */
  interactiveSelection?: boolean
  fillHandle?: boolean
  scrollbar?: boolean | ScrollbarOptions
}

/** 内建滚动条配置（ListTableOptions.scrollbar 的对象形态） */
export interface ScrollbarOptions {
  /**
   * 滚动条形态（0.1.4 起；缺省 'canvas'，旧语义完全保留）：
   * - 'canvas'：画布内建滚动条——sky 浮层绘制 + 右/下缘条带指针拦截；
   * - 'native'：浏览器原生滚动条——引擎在挂载容器内装配真实 DOM 滚动容器
   *   （overflow 滚动 + `scrollbar-gutter: stable`），外观/显隐/触控板惯性/
   *   辅助功能完全随 OS；此档下 visibility/hideDelay 不适用（给出即忽略）。
   */
  mode?: ScrollbarMode // 'canvas' | 'native'
  /**
   * 显示策略（canvas 档）：'hover' 悬停表格内或滚动时显示（boolean 缺省档）；'always'
   * 常驻（显式 true 语义）；'scrolling' 滚动或滚动条交互（拖拽/点按/悬停）时显示，
   * 静止 hideDelay 后隐藏。
   */
  visibility?: 'always' | 'scrolling' | 'hover'
  /** 'scrolling' 档静止后隐藏延时（ms）；缺省回落主题 interaction.scrollbarHideDelay */
  hideDelay?: number
}

export class ListTable {
  constructor(options: ListTableOptions)
  get width(): number
  get height(): number
  readonly options: ListTableOptions
  readonly host: RenderHost
  /** 滚动状态源实例（类型未单独导出；滚动读写走本表 scrollTo/scrollBy/getScroll* 方法） */
  readonly scroll: { readonly state: { left: number; top: number } }
  /** 选区状态机实例（类型未单独导出；选区读写走本表 selectCell / selectCells / getSelection 方法） */
  readonly selection: object
  readonly editorRegistry: EditorRegistry
  /** 图片加载服务实例（类型未单独导出；见 apis/media-float.md 实例面） */
  readonly imageService: object
  /** 浮动对象层实例（类型未单独导出；见 apis/media-float.md 实例面） */
  get floatObjects(): object
  getTheme(): TableTheme
  updateTheme(override: ThemeOverride): void
  registerPainter(registration: PainterRegistration): () => void
  use(plugin: EnginePlugin): () => void
  unuse(plugin: EnginePlugin | string): void
  destroy(): void
}

/** 内置内存坐标模型：实现 TableModel，写值同步通知订阅者 */
export class SheetModel implements TableModel {
  constructor(rowCount: number, colCount: number)
  constructor(initialCells: readonly (readonly unknown[])[])
  get rowCount(): number
  setRowCount(rowCount: number): void
  getCellValue(col: number, row: number): unknown
  setCellValue(col: number, row: number, value: unknown): void
  onCellChange(listener: (change: CellChangeEvent) => void): () => void
}

/** 插件契约（0.4.0 起挂参数为协议面）：构造传入或 table.use() 注册即挂载，销毁逆序卸载 */
export interface EnginePlugin {
  readonly name: string
  mount(engine: EngineAssembly): void | (() => void)
  unmount?(engine: EngineAssembly): void
}
```

## 参数说明

ListTableOptions 全部字段（五要素）：

| 参数 | 类型 | 默认 | 必填 | 约束 |
| --- | --- | --- | :---: | --- |
| `width` / `height` | `number` | — | 是 | 表格视口尺寸（CSS 像素）；构造后经 `resize()` 原地调整 |
| `columns` | `ColumnDefine[]` | — | 是 | 列平面；表格列数 = `columns.length` |
| `records` | `readonly DataRecord[]` | — | 否 | 数组形态数据；行数兜底取 `records.length` |
| `model` | `TableModel` | — | 否 | 模型直挂形态；给了 `model` 则基础值一律走模型（优先于 records） |
| `rowCount` | `number` | — | 否 | 无 records、模型也未给 rowCount 时（纯 hook 形态）的行数兜底 |
| `resolveDisplayValue` | `(col, row, value) => string` | — | 否 | 作用于取值管线末端，可与另两形态叠加 |
| `resolveCellStyle` | `(col, row) => CellStyle \| null` | — | 否 | 按格样式 hook，返回 null 沿用基础样式 |
| `resolveCellRenderer` | `(col, row) => CellRenderer \| null` | — | 否 | 返回渲染器即接管该格内容绘制 |
| `resolveColHeaderRenderer` | `(col) => CellRenderer \| null` | — | 否 | 按列头自定义渲染 hook，返回渲染器即接管该列头内容绘制 |
| `resolveColHeaderStyle` | `ResolveColHeaderStyle` | — | 否 | 按列头样式 hook（`(col) => CellStyle \| null \| undefined`），覆盖主题 `header` 分区基础样式 |
| `resolveColHeaderRegions` | `ResolveColHeaderRegions` | — | 否 | 列头交互热区解析 hook（`(col, size) => readonly ColHeaderHitRegion[] \| null \| undefined`），局部坐标相对列头格左上角；点击命中热区仅派发 `onColHeaderClick`（带 `hitId`/`hitRect`），不触发整列选中 |
| `resolveBottomCellRenderer` | `ResolveBottomCellRenderer` | — | 否 | 底部冻结格自定义渲染 hook（`(col, row) => CellRenderer \| null \| undefined`），`row` 为 0 基底部冻结行索引 |
| `resolveBottomCellStyle` | `ResolveBottomCellStyle` | — | 否 | 底部冻结格样式 hook（`(col, row) => CellStyle \| null \| undefined`），覆盖基于 `theme.header` 的底部冻结格基础样式 |
| `resolveBottomRowHeaderRenderer` | `ResolveBottomRowHeaderRenderer` | — | 否 | 底部冻结行行头格自定义渲染 hook（`(row) => CellRenderer \| null \| undefined`） |
| `resolveBottomRowHeaderStyle` | `ResolveBottomRowHeaderStyle` | — | 否 | 底部冻结行行头格样式 hook（`(row) => CellStyle \| null \| undefined`），覆盖基于 `theme.rowHeader` 的底部行头基础样式 |
| `resolveCellImage` | `(col, row) => string \| null` | — | 否 | 返回 URL 的格按图片渲染（L2 media 层） |
| `resolveEditable` | `(col, row) => boolean` | — | 否 | 返回 false 该格不可编（缺省全部可编） |
| `editCellOnEnter` | `boolean` | `false` | 否 | 开启后非编辑态按 Enter 进入焦点格编辑 |
| `editorRegistry` | `EditorRegistry` | 空表 | 否 | 可编第一级判定与格级路由；也可事后经 `table.editorRegistry` 注册 |
| `editorMaxLength` | `number` | 不截断 | 否 | 编辑器字符上限；列级 `editorMaxLength` 优先 |
| `editorInsideBorder` | `boolean` | `false` | 否 | true 编辑浮层按锚定格四周可视边框线宽内缩（含浮层自带边框骑缘补偿），浮层落在边框内侧、格边框编辑期保持可见（Excel/WPS 表现）；缺省浮层骑格缘，盖住本格自画的 right/bottom 边框（0.2.2 起） |
| `imageServiceOptions` | 图片服务配置对象 | `maxCacheBytes: 256MB`、`maxCacheCount: 1000`、`concurrency: 10`、`placeholderDelay: 80` | 否 | 位图 LRU 预算/并发/占位延迟/加载器注入（字段见 `apis/media-float.md`；类型未导出） |
| `frozenColCount` | `number` | `0` | 否 | 左侧冻结列数（数据列，不含行号列），构造时夹取到 [0, 列数] |
| `frozenRowCount` | `number` | `0` | 否 | 顶部冻结行数（数据行，不含列头），构造时夹取到 [0, 行数] |
| `frozenBottomRowCount` | `number` | `0` | 否 | 底部冻结行数（独立于数据行之外，钉固于数据区视口底部、不随纵向滚动移出），非有限值回落 `0`、小数向下夹取为非负整数 |
| `bottomRowHeight` | `number` | `rowHeight` | 否 | 底部冻结行行高（CSS 像素）；非有限值回落 `rowHeight`，有限值下限 `20`px |
| `mergeCells` | `readonly CellRange[]` | `[]` | 否 | 闭区间；重叠项自动规范化（0.2.0 起：保留先声明、丢弃冲突项并 console 提示，不抛错）、越出表格抛错；跨冻结边界合法 |
| `rowHeight` | `number` | 主题 `rowHeight`（32） | 否 | 全表行高基准；逐行覆盖走 `setRowHeight` 或构造选项 `rowHeights` |
| `rowHeights` | `ReadonlyMap<number, number> \| Iterable<readonly [number, number]> \| Record<number, number>` | 不覆盖 | 否 | 逐行高度覆盖（0.4.0 起）：构造期直接注入，先于首次布局计算生效；运行时批量改行走 `setRowHeights` |
| `defaultColWidth` | `number` | 主题 `defaultColWidth`（100） | 否 | 列未给 width 时的列宽 |
| `headerHeight` | `number` | 主题 `headerHeight`（36） | 否 | 列头高度；`showColHeader: false` 时归一化为 0（忽略显式值） |
| `rowHeaderWidth` | `number` | 主题 `rowHeaderWidth`（48） | 否 | 行号列宽；`showRowHeader: false` 时归一化为 0 |
| `showColHeader` | `boolean` | `true` | 否 | false 关闭列头，内容原点上移到 y=0 |
| `showRowHeader` | `boolean` | `true` | 否 | false 关闭行号列，内容原点左移到 x=0 |
| `host` | `RenderHost` | 自建 | 否 | 注入渲染宿主；注入后 destroy 不销毁宿主 |
| `hostOptions` | `Partial<RenderHostOptions>` | — | 否 | 未注入 host 时创建 RenderHost 的参数（width/height 取视口尺寸） |
| `doc` | `CanvasDocSource` | `globalThis.document` | 否 | 文档源注入（0.4.0 起）：层 canvas 与测量画布经它创建；无 DOM 环境注入替身后可构造表格并出图；`hostOptions.createCanvas` 显式注入仍优先 |
| `pointerEventHost` | `PointerEventHost`（类型未导出：`addEventListener` / `removeEventListener` 收 `'pointermove' \| 'pointerup'`，真实 `Window` 天然满足） | `window` | 否 | 画布外指针会话（滚动条拖拽、行列 resize 等）的事件宿主（0.4.0 起）；无 window 环境不注入则不挂接续（画布内会话不受影响） |
| `resolveDevicePixelRatio` | `() => number` | `window.devicePixelRatio`（无 window 回落 `1`） | 否 | dpr 读取源（0.4.0 起）：构造与 resize 时每次读取；`hostOptions.dpr` 显式注入仍最优先（不随本读取源刷新） |
| `openCellLink` | `(url: string) => void` | 浏览器 `window.open`（新标签 + noopener；无 window 环境静默跳过） | 否 | 链接默认打开实现（0.4.0 起）：`openCellLinkOnClick` 未关闭时单击链接格后调用；无头/SSR 宿主注入替身接管 |
| `theme` | `ThemeOverride` | 默认主题 | 否 | 基于默认主题 extends 派生 |
| `plugins` | `readonly EnginePlugin[]` | `[]` | 否 | 构造即挂载生效（先于首帧场景重建） |
| `canResizeCol` | `(col) => boolean` | 全部允许 | 否 | 返回 false 禁止该列拖拽改宽 |
| `canResizeRow` | `(row) => boolean` | 全部允许 | 否 | 返回 false 禁止该行拖拽改高 |
| `ctrlMultiSelect` | `boolean` | `false` | 否 | 开启后 Ctrl/Cmd 点数据格追加选区段 |
| `interactiveSelection` | `boolean` | `true` | 否 | 交互选区开关（0.4.0 起）：`false` 时指针/键盘不再驱动选区——表体拖选/点选（含 shift/ctrl 扩展）、行/列头与角点拖选全选、方向键/Tab 移动焦点、填充柄（绘制与命中）一并关闭；`applyExternalSelection` 写入的选区照常绘制与广播。供透视表这类「选区即领域高亮」的引擎接管选区 |
| `fillHandle` | `boolean` | `true` | 否 | `false` 时整体关闭选区右下角填充柄（0.4.0 起）：不绘制柄方点与拖拽预览、柄位按下不命中（无 crosshair 光标）、不触发 `onFillHandleDown`/`onFillDragEnd`/`onFillHandleDoubleClick`；选区交互（拖选/加选/键盘导航）不受影响 |
| `scrollbar` | `boolean \| ScrollbarOptions` | 省略（`'hover'` 档） | 否 | 内建滚动条：`false` 整体关闭（不绘制、右/下缘条带不拦截指针）；省略 = `'hover'` 档（悬停表格内或滚动时显示）；显式 `true` = `'always'` 常驻（旧语义）；对象形态 `mode: 'native'`（0.1.4 起）切换浏览器原生滚动条档（见下方「原生滚动条模式」节）；对象形态配显隐档——`visibility: 'hover' \| 'always' \| 'scrolling'`（`'scrolling'`/`'hover'` 静止 `hideDelay`（默认回落主题 `interaction.scrollbarHideDelay` = 1000ms）后隐藏）。内容溢出该轴才显示该轴；支持拖滑块/点轨道跳转 |

`CellRange`（合并区，闭区间）：`{ startCol, startRow, endCol, endRow }`，构造与 `setMergeCells` 前先归一化（start ≤ end），1×1 单格区间不算合并。

## 方法与事件

实例方法（均为同步）：

- `getTheme(): TableTheme` — 当前生效主题。
- `updateTheme(override: ThemeOverride): void` — 以当前主题为 base 深覆盖合并（可多次调用累积），重建场景并整层失效；不触碰滚动/选区/冻结；几何 token 已生效值不重算。
- `use(plugin: EnginePlugin): () => void` — 注册即挂载（0.4.0 起返回卸载函数）；构造期 `plugins` 数组同一路径。`unuse(plugin: EnginePlugin | string)` — 按实例或插件名卸载。
- `scrollTo(left, top)` / `scrollBy(dx, dy)` — 位置自动夹取到 `[0, max]`。
- `getScrollState()` / `getScrollLeft()` / `getScrollTop()` / `setScrollLeft(left)` / `setScrollTop(top)`。
- `getVisibleRange(): { rows: { start: number; end: number }; cols: { start: number; end: number } }` — 当前滚动窗口（[start, end)，不含冻结区；区间类型未单独导出）。
- `getBodyVisibleCellRange()` — 可视数据格范围（冻结行列并入）。
- `scrollToCell(cell: CellAddress): void` — 滚动到目标格完整可见（冻结轴恒可见跳过）。
- `getCellText(col, row): string` — 最终显示文本（经取值管线，同步 O(1)）；被合并覆盖的格取主格文本。
- `updateCell(col, row, value): void` — 表格回驱模型（仅 model 形态生效；无 binding 直接返回）。模型同步 echo 回来的派生格变更收集去重后统一局部刷新。
- `refreshCell(col, row): void` — 局部刷新单格（cell 级失效；合并区失效为主格包围盒）。
- `refreshColHeader(col): void` / `refreshColHeaders(): void` — 局部刷新单个列头或当前可视窗口内的全部列头（重算样式与自定义渲染器，窗外列安全跳过）。
- `refreshBottomCell(col, row): void` / `refreshBottomRow(row): void` — 局部刷新单个底部冻结格（`col = -1` 刷新底部行头格）或整行底部冻结格（`row` 为 0 基底部冻结行索引；窗外或越界安全跳过）。
- `batchUpdate(fn: () => void): void` — fn 内多次变更的失效区域收集，结束时只提交一次 band 失效。
- `resize(width, height): void` — 原地调整视口（不重建实例）；滚动位置与选区保留。
- `getColWidth(col)` / `setColWidth(col, width)` / `getRowHeight(row)` / `setRowHeight(row, height)` — 越界索引为空操作/返回 0；宽度夹取最小 20px。
- `setColWidths(widths)` / `setRowHeights(heights)` — 批量改列宽/行高（0.4.0 起；入参 `ReadonlyMap<number, number> | Iterable<readonly [number, number]> | Record<number, number>`；`batchUpdate` 内多次改只重算一次布局）。`clearRowHeight(row)` — 清除单行覆盖（未设置时空操作）。`resetRowHeights()` — 清除全部逐行覆盖，回到 `rowHeight` 基准。
- `getFrozenColCount()` / `setFrozenColCount(count)` / `getFrozenRowCount()` / `setFrozenRowCount(count)` / `getFrozenBottomRowCount()` / `setFrozenBottomRowCount(count)`（及只读属性 `frozenBottomRowCount`）— 运行时修改冻结数：`frozenColCount`/`frozenRowCount` 夹取到 [0, 列数/行数]，`frozenBottomRowCount` 夹取为非负整数并重算底部冻结带与滚动视口。
- `setMergeCells(ranges)` / `addMergeCell(range)` / `removeMergeCell(range)` — 运行时整体替换/新增/移除合并区。`setMergeCells` 重叠项规范化（保留先声明、丢弃冲突项并 console 提示）、越界抛错保持原状；`addMergeCell` 重叠抛 `MergeOverlapError`、越界抛错并保持原状；`removeMergeCell` 按归一化后精确匹配，未命中为空操作。
- `getCellRelativeRect(col, row): Region | null` — 数据格视口矩形（CSS 像素）；窗口外返回 null。
- `getBottomCellRelativeRect(col, row): Region | null` — 底部冻结格视口矩形（CSS 像素）；`row` 或 `col` 越界、或列不在当前可视窗口（含左侧冻结列）内返回 `null`。
- `getCellAtRelativePosition(x, y): CellAddress | null` — 视口坐标命中数据格；点在行列头/空白处返回 null。
- `getDrawRange(): Region` — 内容区矩形（扣除行号列与列头）。
- `isSeriesNumber(col, row): boolean` — 是否行号列格。
- `getHeaderLevelCount(): number` — 恒 1（列头固定一层）。
- `startEdit(col, row): boolean` / `commitEdit(): boolean` / `cancelEdit(): void` / `isEditing(): boolean` — 编辑会话 API。`startEdit` 三级判定全通过才打开浮层并返回 true（① 列声明 `editor` 或格级路由命中 `EditorRegistry` 已注册名；② `resolveEditable` 未拒绝；③ 有回写目标——model 形态恒有、records 形态列须有 `field` 且行对象存在）；不可编返回 false 且无浮层；编辑中锚定格滚出视口按 Enter 语义自动提交。键位：Enter 提交并下移、Tab 提交并右移、Esc 取消。
- `registerPainter({ id, slot, order, paint }): () => void` — 整层绘制器注册（0.4.0 起取代 `setUnderlayPainter`/`setOverlayPainter`）：`slot: 'underlay'`（内容之下）或 `'overlay'`（内容之上），多个绘制器按 `order` 叠加、各自独立注销；锚定视口不随滚动平移。
- `setHighlightRanges(ranges)` — sky 浮层宿主高亮区（公式引用染色框等）。
- `setSelectionAnchor(anchor | null)` — 编辑拾取会话的选区锚点绘制。
- `selectCell(col, row)` / `selectCells(ranges)` / `selectRow(row)` / `selectCol(col)` / `selectAll()` / `clearSelection()` — 程序化选区。
- `getSelection(): SelectionSnapshot` / `getSelectedCellRanges()`（选区段数组副本，段形态见 `apis/interaction-selection.md`，类型未单独导出）/ `applyExternalSelection(snapshot)`（钳制到数据区、不广播防回环）。
- `destroy(): void` — 幂等；逆序卸载插件、解绑事件、销毁自建 host。

事件订阅（全部返回退订函数）：

| 方法 | 触发 | 载荷 |
| --- | --- | --- |
| `onCellChange` | 编辑提交回写后 | `{ col, row, oldValue, newValue }` |
| `onEditStart` | 编辑会话打开（可编判定通过且浮层已开） | `{ col, row, initialValue }`（基础值口径） |
| `onEditEnd` | 会话结束（提交在 onCellChange 之后） | `{ col, row, initialValue, finalValue?, committed }` |
| `onSelectionChange` | 选区变更 | `SelectionSnapshot` |
| `onScrollFrame` | 滚动帧（同帧多次滚动只触发一次） | `{ left, top }`（滚动状态，类型未单独导出） |
| `onContextMenu` | 右键 | `{ cell: CellAddress \| null, region: 'body' \| 'row-header' \| 'col-header', x, y, originalEvent }` |
| `onColHeaderClick` | 列头单击（主键按下抬起落在同一列头且位移在阈值内、非 resize 手柄；按下与抬起须落在同一热区或同在本体） | `ColHeaderClickEvent`：`{ col, x, y, rect, hitId, hitRect, originalEvent }`（`rect` 为列头视口矩形；点在本体时 `hitId` 与 `hitRect` 均为 `null`） |
| `onBottomCellClick` | 底部冻结格单击（主键按下抬起落在同一底部冻结格且位移在阈值内） | `BottomCellClickEvent`：`{ col, row, rect, x, y, originalEvent }`（`row` 为 0 基底部冻结行索引，`rect` 为命中格视口矩形） |
| `onColResizeEnd` / `onRowResizeEnd` | 列宽/行高拖拽会话结束 | `{ col, width }` / `{ row, height }`（夹取后生效值） |
| `onFillHandleDown` / `onFillDragEnd` / `onFillHandleDoubleClick` | 填充柄按下/拖拽结束/双击 | 按下载荷 `{ range }`（柄所在选区段，start/end 可反向）；拖拽结束载荷 `{ anchor, target }`（均 min/max 序，轴锁定：位移绝对值大的轴为主轴、相等取纵向）；双击与拖拽结束互斥。填充生成不在内核，写入由宿主完成 |

滚动语义（引擎内部唯一状态源驱动，`ScrollManager` 类 0.1.2 起不再导出）：`scrollTo`/`scrollBy` 位置自动夹取且未变时不广播；`table.scroll.state` 返回 `{ left, top }`；最大可滚动量 = `max(0, content − viewport)`。

`SheetModel`：`setCellValue` 越界（含负坐标）为空操作；`getCellValue` 越界返回 undefined；`setRowCount` 扩大补空行、缩小截断。

`updateCell(col, row, value)` 回驱链路（内部 `ModelBinding` 收口，0.1.2 起不再导出）：模型未提供 `setCellValue` 时直接返回不写入；正常写入后本次回驱窗口内模型 echo 的派生格变更收集去重并统一局部刷新。

## 引擎装配协议（0.4.0 起）

table 层同时导出引擎装配协议类型（`@infinitable/protocol` 契约，四类平级引擎——表格 / sheet / 透视 / 甘特——的公共装配路径，`ListTable` 即协议的 table 引擎实现；完整契约见 `apis/engine-protocol.md`）：

```ts
/** 引擎装配协议（中立本体）：渲染宿主 + 视口尺寸 + 主题 + painter 注册槽位 + 插件槽位 + 生命周期 + 可选能力探测 */
export interface EngineAssembly {
  readonly host: RenderHost          // 渲染宿主（画布面）：层创建 / 失效提交 / 帧调度 / 文本测量
  readonly width: number             // 当前视口宽（CSS 像素）
  readonly height: number            // 当前视口高（CSS 像素）
  resize(width: number, height: number): void
  getTheme(): EngineTheme
  updateTheme(override: EngineThemeOverride): void  // 深覆盖合并
  registerPainter(registration: PainterRegistration): () => void  // 整层绘制器注册；返回注销函数
  use(plugin: EnginePlugin): () => void    // 注册并立即挂载；返回卸载函数
  unuse(plugin: EnginePlugin | string): void
  destroy(): void                    // 幂等
  readonly capabilities?: EngineCapabilities  // 可选能力集合（按需探测）
}

/** 表格引擎协议面：EngineAssembly + 表格领域公共操作增量 */
export interface TableEngine extends EngineAssembly {
  // 视口与几何（width/height/colCount/resize/getRowHeight/setRowCount…）、滚动与命中
  // （scrollBy/getBodyVisibleCellRange/getCellAtRelativePosition/getBottomCellRelativeRect…）、
  // 局部刷新（refreshCell/refreshColHeader/refreshColHeaders/refreshBottomCell/refreshBottomRow）、
  // 冻结（含 getFrozenBottomRowCount/setFrozenBottomRowCount）与合并、批量行列尺寸
  // （setColWidths/setRowHeights/clearRowHeight/resetRowHeights）、选区
  // （applyExternalSelection/onSelectionChange/setHighlightRanges…）及交互事件
  // （onColHeaderClick/onBottomCellClick…）——即上文「方法与事件」实例面的签名集合，
  // SheetGrid 等适配层经本面消费、不触碰具体类
}
```

数据面与导出读取面是可选能力（不在 `EngineAssembly` 本体上）：table 引擎恒提供 `capabilities.gridRead`（`GridReadView`，含 `getCellImage` 格内图片通道）与 `capabilities.gridData` / `capabilities.writableGridData`（`TableModel` 形态的数据面与回写）；透视等引擎按自身语义决定是否提供。watermark/print 插件的挂载参数与 `EnginePlugin.mount` 均为协议面（不以 `ListTable` 具体类型为挂载参数）；`SheetGrid` 经协议面消费 table 引擎（`getTable()` 返回 `TableEngine`）。打印供数两路见 `apis/print-plugin.md`。

## 典型示例

### 模型直挂（SheetModel 驱动可编辑表）

```ts
import { EditorRegistry, ListTable, SheetModel } from 'infinitable'

const registry = new EditorRegistry()
registry.registerEditor('text', {}) // 注册名与列定义 editor 对应；空对象即占位编辑器
const model = new SheetModel([
  ['名称-0', '备注-0'],
  ['名称-1', '备注-1'],
])

const container = document.querySelector<HTMLDivElement>('#table')!
const table = new ListTable({
  width: 620,
  height: 220,
  columns: [
    { title: '名称', width: 160, editor: 'text' },
    { title: '备注', width: 220, editor: 'text', editorMultiline: true },
  ],
  model,
  editorRegistry: registry,
  hostOptions: { container },
})

table.onCellChange((change) => {
  console.log(change.col, change.row, change.oldValue, '->', change.newValue)
  // => 0 0 '名称-0' -> '改名'（双击编辑提交后）
})
```

### 纯 hook 形态（rowCount + resolveDisplayValue，10 万行 + scrolling 档滚动条）

```ts
import { ListTable } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#table')!
const table = new ListTable({
  width: 660,
  height: 360,
  columns: [
    { title: '编号', width: 120 },
    { title: '部门', width: 160 },
    { title: '金额', width: 160 },
  ],
  rowCount: 100_000,
  resolveDisplayValue: (col, row) => {
    if (col === 0) return `NO-${row + 1}`
    if (col === 1) return `部门-${(row % 8) + 1}`
    return `${((row * 37) % 900) + 100}.00`
  },
  // 滚动条 'scrolling' 档：滚动/拖拽/悬停时显示，静止 600ms 后隐藏（缺省回落主题 1000ms）
  scrollbar: { visibility: 'scrolling', hideDelay: 600 },
  hostOptions: { container },
})
table.scrollTo(0, 3200) // 滚动到第 100 行附近，仍只有可视区进场景；滚动条随滚动显现
```

### 冻结 + 合并 + 批量写收敛

```ts
import { ListTable } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#table')!
const table = new ListTable({
  width: 760,
  height: 420,
  columns: [
    { field: 'id', title: 'ID', width: 80 },
    { field: 'name', title: '名称', width: 140 },
    { field: 'note', title: '备注', width: 160 },
  ],
  records: Array.from({ length: 1000 }, (_, row) => ({
    id: `ID-${row}`,
    name: `商品-${row}`,
    note: `备注-${row}`,
  })),
  frozenColCount: 1,
  frozenRowCount: 1,
  mergeCells: [{ startCol: 1, startRow: 2, endCol: 2, endRow: 3 }],
  hostOptions: { container },
})

// 批量改 2000 格：所有 cell 失效合并为一次 band 提交
table.batchUpdate(() => {
  for (let row = 0; row < 1000; row++) {
    table.updateCell(1, row, `改-${row}`)
  }
})

table.setFrozenColCount(2) // 运行时改冻结（跨冻结边界的既有合并区合法）
```

### 底部冻结汇总行 + 列头热区隔离与局部刷新

```ts
import type { ColHeaderHitRegion } from 'infinitable'
import { ListTable } from 'infinitable'

let activeSortCol: number | null = null
const container = document.querySelector<HTMLDivElement>('#table')!

const table = new ListTable({
  width: 720,
  height: 360,
  columns: [
    { field: 'name', title: '名称', width: 180 },
    { field: 'amount', title: '金额', width: 140 },
  ],
  records: [
    { name: '华东', amount: 120 },
    { name: '华南', amount: 80 },
  ],
  frozenBottomRowCount: 1,
  bottomRowHeight: 30,
  resolveColHeaderStyle: (col) =>
    col === activeSortCol ? { color: '#2563eb', fontWeight: 'bold' } : null,
  resolveColHeaderRegions: (col, size): readonly ColHeaderHitRegion[] => [
    // 列头右侧 22×22 排序按钮热区（局部坐标）
    { id: `sort:${col}`, rect: { x: size.width - 26, y: (size.height - 22) / 2, width: 22, height: 22 } },
  ],
  resolveBottomCellStyle: () => ({ fontWeight: 'bold', background: '#f8fafc' }),
  resolveBottomCellRenderer: (col) => ({ ctx, height }) => {
    ctx.fillStyle = '#0f172a'
    ctx.font = 'bold 12px sans-serif'
    // RenderContext 没有 textBaseline（引擎不设置，canvas 缺省 alphabetic）：垂直居中用引擎同款偏移 = 高度一半 + 字号 / 3
    ctx.fillText(col === 0 ? '汇总' : '200', 8, height / 2 + 4) // 12px 字号 → 偏移 round(12 / 3) = 4
  },
  hostOptions: { container },
})

table.onColHeaderClick((event) => {
  if (event.hitId?.startsWith('sort:')) {
    // 命中按钮热区：仅触发排序并局部刷新列头（未触发整列选中）
    activeSortCol = event.col
    table.refreshColHeaders()
  }
})

table.onBottomCellClick((event) => {
  // 宿主可按 event.rect 锚定统计菜单；修改汇总状态后局部刷新该底部格
  console.log('bottom click', event.col, event.row, event.rect)
  table.refreshBottomCell(event.col, event.row)
})
```

## 注意事项

> [!WARNING]
> - 底部冻结行（`frozenBottomRowCount`）：独立于数据源行数之外，始终钉固于数据区视口底部、不随纵向滚动移出，与左侧冻结列（`frozenColCount`）及横向滚动像素级同步；纵向最大可滚动量与数据区可见裁剪高度自动扣除底部冻结带高度；点击底部冻结格仅派发 `onBottomCellClick`，不触发数据区选区与编辑。
> - 列头交互热区（`resolveColHeaderRegions`）：按返回数组逆序命中（后声明者优先）；悬停命中热区时光标取 `region.cursor ?? 'pointer'`；按下命中热区时不启动整列拖选，仅当按下与抬起命中同一列头同一热区时派发 `onColHeaderClick`（带 `hitId` 与视口 `hitRect`）；列宽 resize 手柄（列右缘）优先级高于列头热区。
> - 0.1.2 起公共导出面大幅收敛：`ScrollManager`/`ModelBinding`/`CellValuePipeline`/`SelectionState`/`InteractionOverlay`/`EditManager`/`createTextEditor`/`ImageService`/`MediaCache`/`FloatObjectLayer`/`CellNode`/网格布局纯函数族不再从 `infinitable` 导出（滚动/选区/编辑/媒体/布局原语经引擎内置接线消费，实例面见 `table.scroll`/`table.selection`/`table.imageService`/`table.floatObjects` 与本表方法）。
> - 无头 / SSR 注入缝（0.4.0 起）：`doc` / `pointerEventHost` / `openCellLink` / `resolveDevicePixelRatio` 与渲染宿主 `RenderHostOptions.resolveEnvironmentDpr` 均为可注入的缺省值缝，缺省行为不变；无 DOM 环境注入 `doc` 替身后可构造表格并出图，无 DOM 下显式 `createCanvas` 的缺省实现抛出明确错误（不再是 `ReferenceError`）。
> - 鼠标滚轮滚动不内置（canvas 档）：引擎内置触控惯性/键盘/内建滚动条，滚轮必须宿主自行 `container.addEventListener('wheel', ...)` 接线到 `table.scrollBy`（`preventDefault` + `passive: false`）。
> - 原生滚动条模式（`scrollbar: { mode: 'native' }`，0.1.4 起）：**由浏览器原生渲染的真实滚动条**——引擎在挂载容器内装配真实 DOM 滚动容器（`overflow` 滚动 + `scrollbar-gutter: stable`），非 canvas 自绘、非 DOM 模拟假滚动条；外观/显隐/触控板惯性/系统辅助功能完全随 OS，`visibility`/`hideDelay` 不适用（给出即忽略）。**gutter 口径**：横向、纵向（含右下角 corner）独立预留、从视口布局扣除、永不覆盖任何单元格（含行号列/列头/冻结区）；视口口径取滚动容器 `clientWidth`/`clientHeight`（已含原生 gutter 扣除），`table.width`/`height` 语义不变。**宿主滚轮接线让位**：原生档下引擎滚轮/触控板由原生滚动容器接管，宿主既有 wheel 接线不得造成双滚——引擎提供只读判定 `table.usesNativeScrollbar`，宿主接线处按 `if (table.usesNativeScrollbar) return` 让位（playground `attachWheel` 即此模式）。程序化滚动（`scrollTo`/`scrollBy`/键盘导航 `ensureCellVisible`）与原生容器双向同步，`ScrollManager` 仍是唯一滚动状态源；canvas 滚动条不再绘制、右/下缘条带不拦截指针。不支持 `scrollbar-gutter` 的旧浏览器回落为原生覆盖式行为（仅滚动显隐时短暂覆盖），不做 polyfill。
> - 内建滚动条（0.1.2 重构，canvas 档）行为：圆角胶囊滑块三态取色（拖拽激活 > hover > 默认，主题 `interaction.scrollbarThumb*` token）；hover/拖拽时收窄内缩视觉变粗（`scrollbarMarginHover`）；拖拽会话支持画布外指针接续（window 级监听，画布外松手正常终结会话，窗外释放后回画布不续滚）；一帧内多次拖拽位移合帧为一次滚动提交；`'scrolling'` 档悬停滑块期间保持可见、离开后重新计时隐藏。样式 token 见 `apis/theme-style.md`。0.4.0 起滑块落在无可拾取节点的空白区（列总宽 ≤ 视口时的纵向滑块、末行下方的横向滑块）同样可按住拖拽、悬停高亮与 `'scrolling'` 档显影（sky 根接回 pointerdown/pointermove）；空白区非滚动条落点的按下被忽略，不会误启选区。
> - 格坐标词汇 0.4.0 起统一：主入口的 `CellAddress`（`{ col, row }`，protocol 定义）是格坐标类型，旧 `GridCellRef` 别名已移除；`CellRef` 是 formulas 层的 A1 引用（含 `colAbsolute`/`rowAbsolute`/`sheet` 字段），两者不同。
> - 合并区重叠分两层（0.2.0 起）：批量入口（构造 `mergeCells` / `setMergeCells`）自动规范化——保留先声明区间、丢弃冲突项并 console.warn（`[infinitable] <来源>: dropped overlapping merge range ...`），不再抛错打断渲染；程序化单命令（`addMergeCell`）抛 `MergeOverlapError`（携带 `coord`/`range`/`existing`，报错原文 `merge ranges overlap at (col, row): existing [...] vs incoming [...]`）。越出表格抛 `assertMergesWithinTable` 系列错误。跨冻结边界的合并区合法（主格按冻结带钉固绘制）。
> - `updateCell` 只对 model 形态生效；records 形态直接改行对象字段后调 `refreshCell`。
> - `updateTheme` 不重算已生效的 rowHeight/headerHeight/rowHeaderWidth/defaultColWidth 几何值；运行时改行列尺寸走 `setRowHeight`/`setColWidth`。
> - 表头层数恒 1：`getHeaderLevelCount()` 固定返回 1，多级表头不在当前版本能力内。
> - destroy 后再调用渲染相关方法行为未定义；构造传入了 `host` 时 destroy 不销毁该 host（宿主自管）。

## 常见问题

### 报错 `merge ranges overlap at (2, 2): existing [1,1 ~ 3,3] vs incoming [...]`（0.1.x 为 `[...]` 单区间形态）

原因：`addMergeCell` 传入的区间与既有区间重叠（程序化单命令 fail-fast，抛 `MergeOverlapError`；批量入口 `mergeCells`/`setMergeCells` 0.2.0 起重叠自动规范化不抛错）。修复：先用 `sanitizeMerges` 消解（与引擎同语义：保留先声明、丢弃冲突项）再传入，或保证区间互斥。

```ts
import { ListTable, sanitizeMerges } from 'infinitable'

// 脏数据：两条区间互相重叠
const dirty = [
  { startCol: 1, startRow: 1, endCol: 3, endRow: 3 },
  { startCol: 2, startRow: 2, endCol: 2, endRow: 2 }, // 1×1 单格（会被丢弃）
]
const { ranges } = sanitizeMerges(dirty)

const table = new ListTable({
  width: 400,
  height: 300,
  columns: [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D' }],
  rowCount: 10,
  mergeCells: ranges, // 只保留互斥区间；含重叠时批量入口也会自动规范化
  hostOptions: { container: document.querySelector<HTMLDivElement>('#table')! },
})
```

### 双击单元格没反应（进不了编辑）

原因：可编三级判定全通过才开浮层——① 列声明 `editor` 或格级路由命中 `EditorRegistry` 已注册的名字；② `resolveEditable` 未对该格返回 false；③ 有回写目标（model 形态恒有；records 形态该列须有 `field` 且行对象存在）。修复：注册编辑器并声明列。

```ts
import { EditorRegistry, ListTable, SheetModel } from 'infinitable'

const registry = new EditorRegistry()
registry.registerEditor('text', {}) // 注册表里没有名字时，列声明 editor: 'text' 也判定不可编
const table = new ListTable({
  width: 400,
  height: 300,
  columns: [{ title: '名称', editor: 'text' }],
  model: new SheetModel(20, 1),
  editorRegistry: registry,
  hostOptions: { container: document.querySelector<HTMLDivElement>('#table')! },
})
```
