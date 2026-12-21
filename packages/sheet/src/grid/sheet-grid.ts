import {
  EditorRegistry,
  ListTable,
  type CellChangeEvent,
  type CellRenderer,
  type ColumnDefine,
  type ListTableOptions,
  type TableEngine,
} from '@infinitable/table'
import {
  cellKey,
  extendsTheme,
  PluginHost,
  type CellRange as EngineCellRange,
  type ScrollbarOptions,
  type ThemeOverride,
} from '@infinitable/grid'
import type {
  EngineAssembly,
  EngineCapabilities,
  EnginePlugin,
  GridReadView,
  PainterRegistration,
} from '@infinitable/protocol'

import type { CellAddress, SheetRange } from '../core/address'
import { colIndexToName } from '../core/address'
import type { CellImagePayload, CellLinkPayload } from '../core/cell-meta'
import type { CellValue } from '../core/cell-store'
import type { Sheet } from '../core/sheet'
import {
  buildContextMenuInfo,
  hitTestSheetAddr as hitTestSheetAddrAt,
  type SheetGridContextMenuInfo,
} from './grid-coords'
import { GridCellImages } from './grid-cell-images'
import { GridCellLinks } from './grid-cell-links'
import { GridEditorRouting, SHEET_TEXT_EDITOR, type SheetGridEditorsOptions } from './grid-editors'
import { GridFloatImages } from './grid-float-images'
import { GridHeaderLayer, type SheetGridHeaderOptions } from './grid-header'
import {
  createEngineCellStyle,
  createEngineDisplayValue,
  createSheetTableModel,
  getSheetDisplayValue,
  type ResolveCellStyleHook,
  type ResolveDisplayValue,
} from './grid-model'
import { GridRowHeightEngine } from './grid-row-height-engine'
import { GridSelectionController, type SelectionInterceptMeta } from './grid-selection-controller'
import {
  SHEET_DEFAULT_COL_WIDTH,
  SHEET_DEFAULT_ROW_HEIGHT,
  SHEET_GRID_THEME,
  SHEET_HEADER_HEIGHT,
  SHEET_ROW_HEADER_WIDTH,
} from './grid-theme'

/** 动态单元格渲染 hook（门面形态）：返回引擎 CellRenderer 接管该格内容绘制，undefined 回落默认渲染 */
export type ResolveCellRenderer = (
  addr: CellAddress,
  base: CellValue | undefined,
) => CellRenderer | undefined

/** 公式引用拾取染色框条目：模型区域 + 边框颜色（宿主循环色板逐条指定） */
export interface SheetGridHighlight {
  range: SheetRange
  color: string
}

/** 容器未布局时的视口兜底尺寸（happy-dom / 隐藏挂载场景） */
const FALLBACK_VIEW_W = 960
const FALLBACK_VIEW_H = 420
/**
 * 滚动缓冲缺省（引擎 overscanRows/Cols）：可视窗口外两侧各预建 N 行/列场景，
 * 快速滚动不闪白；绝大部分场景无需配置。
 */
const DEFAULT_OVERSCAN_ROWS = 10
const DEFAULT_OVERSCAN_COLS = 4
/**
 * 容器 resize 尾部防抖（毫秒）。拖动浏览器宽度时 ResizeObserver 几乎每帧触发，
 * 每次都改 canvas 尺寸会立刻清空位图，重绘又要等下一帧，画面会一直闪。
 * 连续观察只重置计时，停手后再量一次真实尺寸。
 */
const RESIZE_DEBOUNCE_MS = 100

export interface SheetGridOptions {
  container: HTMLElement
  sheet: Sheet
  rows?: number
  cols?: number
  /** 表视口宽（CSS 像素）；缺省测量容器，未布局回落 960 */
  width?: number
  /** 表视口高（CSS 像素）；缺省测量容器，未布局回落 420 */
  height?: number
  resolveDisplayValue?: ResolveDisplayValue
  resolveCellStyle?: ResolveCellStyleHook
  resolveCellRenderer?: ResolveCellRenderer
  /** 列头机制：按列列头标题与表头自定义 DOM 渲染（不传保持缺省字母表头） */
  header?: SheetGridHeaderOptions
  /**
   * 类型化编辑器机制：多编辑器注册与按格路由（不传保持统一文本编辑器）；
   * readonly 下忽略
   */
  editors?: SheetGridEditorsOptions
  onContextMenu?: (info: SheetGridContextMenuInfo) => void
  onEditStart?: (addr: CellAddress) => void
  onEditEnd?: (addr: CellAddress) => void
  /**
   * 列宽拖拽开关：readonly 下置 true 仅放开列头 resize 手柄（行高拖拽与编辑入口
   * 仍关闭），供只读预览宿主微调列宽；缺省 false 行为不变（readonly 禁 resize）。
   * 非 readonly 本就允许拖拽，该选项无额外作用。
   */
  colResize?: boolean
  /** 列宽拖拽落定回调（拖拽写模型之后触发；载荷含列索引与最终宽度） */
  onColResizeEnd?: (event: { col: number; width: number }) => void
  interceptSelection?: (meta?: SelectionInterceptMeta) => boolean
  onSelectionIntercept?: (range: SheetRange, meta: SelectionInterceptMeta) => void
  readonly?: boolean
  /** 是否显示行号列，默认 true */
  showRowHeader?: boolean
  /** 是否显示列字母表头，默认 true */
  showColHeader?: boolean
  /**
   * 滚动条（全形态透传引擎内建，缺省 true）：false 整体关闭；对象形态与 grid
   * `ScrollbarOptions` 同形——`mode: 'native'` 切换浏览器原生滚动条（挂载容器内
   * 装配真实 DOM 滚动容器 + `scrollbar-gutter: stable` 预留，滚动条随 OS 外观/
   * 触控板惯性，宿主滚轮接线自动让位不双滚，`growOnScroll` 扩容后滚动范围随
   * 引擎边界同步）；其余字段为 canvas 档显示策略（画布右/下缘绘制）。
   */
  scrollbar?: boolean | ScrollbarOptions
  /**
   * 主题覆盖层（grid `ThemeOverride` 同形）：以内置 SHEET_GRID_THEME 为底经
   * `extendsTheme` 深覆盖合成——未给的 token 保持内置缺省，未传（undefined）
   * 与现状完全一致。运行时换肤用 `updateTheme`（原地深覆盖，不重建网格）。
   */
  theme?: ThemeOverride
  /**
   * 链接单击默认打开开关（table 同形透传）：true（缺省）单击命中链接格或带链接图片时
   * 引擎在派发链接点击事件后默认打开 URL；false 关闭默认打开，打开行为由宿主经
   * onCellLinkClick / onImageLinkClick 事件接管。
   */
  openCellLinkOnClick?: boolean
  /**
   * 编辑浮层内缩开关（table 同形透传）：true 时编辑浮层落在锚定格四周可视边框内侧，
   * 格边框编辑期保持可见（对齐 Excel/WPS，双击进入编辑不再吞掉粗边框）；
   * 缺省 false 保持现状（浮层骑格缘）。
   */
  editorInsideBorder?: boolean
  /**
   * 滚动近端动态增长（WPS 式无限表格，缺省 true）：滚动缓冲末端触到当前行列数时，
   * 模型与引擎同步扩容（初始尺寸 = 宿主下限或缺省 100×26 与「可视 + 缓冲」的较大者，
   * 滚动触界后每次扩「一幅可视 + 缓冲」）。false 为固定尺寸网格：滚动与容器 resize
   * 均不增长（容器放大超出当前行列数的部分为空白区）。
   */
  growOnScroll?: boolean
  /**
   * 渲染设备像素比（table hostOptions.dpr 透传，缺省 window.devicePixelRatio）：
   * 像素断言/截图对比等确定性场景锁定 1，画布背板与 CSS 坐标系 1:1。
   */
  dpr?: number
  /** 插件：构造即挂载生效，销毁时逆序卸载 */
  plugins?: readonly EnginePlugin[]
}

/**
 * 引擎适配层 Facade 入口类：Sheet 模型 ↔ table 引擎。
 *
 * 引擎经协议面消费（P7）：构造 ListTable（引擎唯一构造点）后，实例以 TableEngine
 * 协议面持有并传递给全部协作模块——中立装配本体（EngineAssembly：数据面/渲染宿主/
 * 主题/painter 槽位/生命周期）+ 表格领域公共操作增量，协作面不触碰 ListTable 具体类型，
 * 未来平级引擎（透视/甘特）按同一协议面接入时适配层无需改消费姿势。
 *
 * 数据面模型直挂（TableModel 适配 Sheet 存储，编辑提交经引擎回写 Sheet 命令系统）；
 * 样式/显示 pull 式按格取值（引擎渲染热路径回调，模型变更无需推送）；选区/冻结/
 * 合并/浮动图经公开事件与运行时 API 双向同步。渲染、触控/惯性滚动、表头拖选、
 * 填充柄交互、编辑浮层、共享边裁决均为引擎内置，无 vtable 绕坑代码。
 */
export class SheetGrid implements EngineAssembly {
  readonly capabilities: EngineCapabilities
  private readonly sheet: Sheet
  private readonly table: TableEngine
  private readonly container: HTMLElement
  private readonly pluginHost = new PluginHost(this)
  private readonly hooks: {
    resolveDisplayValue?: ResolveDisplayValue
    resolveCellStyle?: ResolveCellStyleHook
    resolveCellRenderer?: ResolveCellRenderer
  }
  private readonly resolveTitle?: (col: number) => string | undefined
  private readonly isReadonly: boolean
  private readonly showRowHeader: boolean
  private readonly showColHeader: boolean
  /** 滚动近端动态增长开关（growOnScroll，缺省 true；false 固定尺寸网格，滚动/resize 均不增长） */
  private readonly growOnScroll: boolean
  private readonly headerLayer: GridHeaderLayer | undefined
  private readonly editorRouting: GridEditorRouting | undefined
  private readonly rowHeightEngine: GridRowHeightEngine
  private readonly selectionController: GridSelectionController
  private readonly floatImages: GridFloatImages
  private readonly cellImages: GridCellImages
  private readonly cellLinks: GridCellLinks
  private readonly disposers: (() => void)[] = []
  /** ModelBinding 的单元格变更转发集合（与批缓冲共链：batch-end 统一合并刷新） */
  private readonly modelCellChangeListeners = new Set<(change: CellChangeEvent) => void>()
  /** 批事件嵌套深度（Sheet batch-start / batch-end 成对计数） */
  private sheetBatchDepth = 0
  /** 批内缓冲的单元格变更（按格去重保序） */
  private readonly batchCells = new Map<number, CellChangeEvent>()
  /** 批内缓冲的 wrap 行号（batch-end 统一重估） */
  private readonly batchWrapRows = new Set<number>()
  /** 批内是否发生结构变更（batch-end 合并进同一次 table.batchUpdate） */
  private batchHasStructure = false
  /** LRU 可见性：隐藏实例停用视图同步（只置脏），激活时一次性全量同步 */
  private visible = true
  private dirty = false
  private resyncScheduled = false
  /** 隐藏期间发生值变更的行（激活后补 wrap 行高估算） */
  private pendingWrapRows = new Set<number>()
  private released = false
  private resizeObserver: ResizeObserver | undefined
  /** 容器 resize 防抖计时；destroy 时清掉，避免销毁后仍改画布 */
  private resizeTimer: ReturnType<typeof setTimeout> | undefined
  /** 已应用到引擎的合并区签名（判重跳过） */
  private lastMergeSignature = ''

  constructor(options: SheetGridOptions) {
    this.sheet = options.sheet
    this.container = options.container
    this.hooks = {
      resolveDisplayValue: options.resolveDisplayValue,
      resolveCellStyle: options.resolveCellStyle,
      resolveCellRenderer: options.resolveCellRenderer,
    }
    this.resolveTitle = options.header?.resolveTitle
    this.isReadonly = options.readonly ?? false
    this.showRowHeader = options.showRowHeader ?? true
    this.showColHeader = options.showColHeader ?? true
    this.growOnScroll = options.growOnScroll !== false
    // 仅传 resolveHeader DOM hook 时才实例化 DOM 覆盖层；纯标题/画布自绘直通引擎 hook
    this.headerLayer = options.header?.resolveHeader
      ? new GridHeaderLayer(options.header)
      : undefined
    // 编辑器机制：仅非只读时装配原生会话型编辑器路由
    this.editorRouting =
      !this.isReadonly && options.editors
        ? new GridEditorRouting(options.editors, this.container)
        : undefined

    // 初始尺寸 = 宿主下限（缺省 100×26）与「可视 + 缓冲」的较大者；与已存数据高水位
    // 一次 max 合并（原两次连续 ensureTableSize 合并为一次声明）。WPS 式无限表格：
    // 宿主不指定行列数时按视口给足初始网格，后续增长由滚动驱动（growOnScroll）
    const viewWidth = options.width ?? this.measureContainerWidth()
    const viewHeight = options.height ?? this.measureContainerHeight()
    const fitRows = Math.ceil(
      Math.max(0, viewHeight - (this.showColHeader ? SHEET_HEADER_HEIGHT : 0)) /
        this.defaultRowHeight,
    )
    const fitCols = Math.ceil(
      Math.max(0, viewWidth - (this.showRowHeader ? SHEET_ROW_HEADER_WIDTH : 0)) /
        this.defaultColWidth,
    )
    // 宿主显式声明行列数时按声明（固定网格意图），未声明才按「可视 + 缓冲」给足初始网格
    const initialRows =
      options.rows ?? (this.growOnScroll ? Math.max(100, fitRows + DEFAULT_OVERSCAN_ROWS + 1) : 100)
    const initialCols =
      options.cols ?? (this.growOnScroll ? Math.max(26, fitCols + DEFAULT_OVERSCAN_COLS + 1) : 26)
    this.sheet.ensureTableSize(
      Math.max(initialRows, this.sheet.rowCount),
      Math.max(initialCols, this.sheet.colCount),
    )
    const rows = Math.max(this.sheet.rows, 1)
    const cols = Math.max(this.sheet.cols, 1)

    this.normalizeContainer()

    // wrap 估算先写模型：行高覆盖在构造后统一落地
    this.rowHeightEngine = new GridRowHeightEngine(this.sheet, rows, cols)
    this.rowHeightEngine.applyWrapEstimates(this.defaultColWidth)

    // 按格嵌入图桥先于引擎构造（初始装配的 resolveCellImage 回调直接可用）；
    // 事件监听在引擎实例就绪后 attach
    this.cellImages = new GridCellImages(this.sheet)
    // 按格超链接桥同先例：构造期 resolveCellLink 即从模型取值（初始已设链接的格首帧生效）
    this.cellLinks = new GridCellLinks(this.sheet)

    const editorRegistry = this.editorRouting?.createRegistry() ?? new EditorRegistry()
    if (!this.isReadonly && !this.editorRouting) {
      editorRegistry.registerEditor(SHEET_TEXT_EDITOR, {})
    }

    // 主题合成（两层 extendsTheme）：内置 SHEET_GRID_THEME 先展开为完整底座（与
    // 引擎单独消费该 override 的派生结果一致），宿主 theme 再深覆盖其上；未传等价现状
    const theme = extendsTheme(options.theme ?? {}, extendsTheme(SHEET_GRID_THEME))

    this.table = new ListTable({
      width: options.width ?? this.measureContainerWidth(),
      height: options.height ?? this.measureContainerHeight(),
      columns: this.buildColumns(cols),
      model: createSheetTableModel(this.sheet, (listener) => {
        this.modelCellChangeListeners.add(listener)
        return () => this.modelCellChangeListeners.delete(listener)
      }),
      resolveDisplayValue: createEngineDisplayValue(this.sheet, this.hooks),
      resolveCellStyle: createEngineCellStyle(this.sheet, this.hooks),
      // 按格嵌入图：无条件接入引擎图片格渲染通道（宿主无需传 hook，模型有图即渲染），
      // 缩放 fit 与图片链接同链取值（缺省 contain 保比例；带链接嵌入图单击派发图片链接点击事件）
      resolveCellImage: (col: number, row: number): string | null | undefined =>
        this.cellImages.resolveUrl(col, row),
      resolveCellImageFit: (col: number, row: number) => this.cellImages.resolveFit(col, row),
      resolveCellImageLink: (col: number, row: number) => this.cellImages.resolveLink(col, row),
      // 按格超链接：无条件接入引擎链接渲染/事件通道（宿主无需传 hook，模型有链接即
      // 蓝字下划线 + 悬停 pointer 光标 + hover/leave/单击事件）
      resolveCellLink: (col: number, row: number) => this.cellLinks.resolveLink(col, row),
      // 链接单击默认打开开关透传（缺省开；false 交宿主经事件接管）
      ...(options.openCellLinkOnClick !== undefined
        ? { openCellLinkOnClick: options.openCellLinkOnClick }
        : {}),
      // 编辑浮层内缩开关透传（缺省关；true 浮层落在格边框内侧、边框编辑期可见）
      editorInsideBorder: options.editorInsideBorder,
      // 仅宿主提供 hook 时安装分发器：渲染热路径零差异（ADR-0004）
      ...(this.hooks.resolveCellRenderer
        ? {
            resolveCellRenderer: (col: number, row: number): CellRenderer | null =>
              this.resolveCellLayout(col, row),
          }
        : {}),
      resolveEditable:
        this.isReadonly === false
          ? (col: number, row: number) => !this.sheet.isCellReadonly({ row, col })
          : undefined,
      editorRegistry,
      editorMaxLength: 50000,
      rowHeight: this.defaultRowHeight,
      rowHeights: this.sheet.getRowHeights(),
      defaultColWidth: this.defaultColWidth,
      headerHeight: SHEET_HEADER_HEIGHT,
      rowHeaderWidth: SHEET_ROW_HEADER_WIDTH,
      showRowHeader: this.showRowHeader,
      showColHeader: this.showColHeader,
      theme,
      frozenColCount: this.sheet.frozen.cols,
      frozenRowCount: this.sheet.frozen.rows,
      mergeCells: this.readMergeCells(),
      // colResize 仅放开列 resize（readonly 下手柄解锁）；行 resize 仍随 readonly 关闭
      canResizeCol: this.isReadonly && options.colResize !== true ? () => false : undefined,
      canResizeRow: this.isReadonly ? () => false : undefined,
      // 滚动条全形态透传（undefined 缺省 / false 关闭 / 对象形态含 mode: 'native' 原生档）
      ...(options.scrollbar !== undefined ? { scrollbar: options.scrollbar } : {}),
      // 滚动缓冲：窗口外预建缓冲行列（growOnScroll 关闭时同样受益于平滑滚动）
      overscanRows: DEFAULT_OVERSCAN_ROWS,
      overscanCols: DEFAULT_OVERSCAN_COLS,
      // 增出列（setColCount）的列头标题：自定义表头机制优先，缺省字母表头
      resolveColTitle: (col) => this.resolveHeaderTitle(col),
      ...(options.header?.resolveHeaderRenderer
        ? {
            resolveColHeaderRenderer: (col: number) =>
              options.header!.resolveHeaderRenderer!(col) ?? null,
          }
        : {}),
      // Excel 键位组合（Enter 进编辑 / 关闭 Ctrl 加选）：本仓引擎两开关缺省即关，
      // 由下方两项显式表达（只读覆盖为关闭），无需外部键位预设展开
      ctrlMultiSelect: false,
      // shift+点选扩展锚点：引用拾取手势期以「上次拾取段锚点」扩展（画布选区在拾取期
      // 被回推为被编辑格，引擎缺省锚点取不到拾取段）；非拾取期返回 undefined 交引擎缺省
      resolveShiftSelectAnchor: () => this.selectionController.resolveShiftExtendAnchor(),
      editCellOnEnter: !this.isReadonly,
      hostOptions: {
        container: this.container,
        ...(options.dpr !== undefined ? { dpr: options.dpr } : {}),
      },
    } satisfies ListTableOptions)

    this.capabilities = {
      gridRead: this.read,
      gridData: this.table,
      writableGridData: this.table,
    }

    this.lastMergeSignature = JSON.stringify(this.readMergeCells())

    // 表头 DOM 覆盖层挂载（列头带存在且传 resolveHeader 时）；滚动帧同步定位
    if (this.headerLayer && this.showColHeader) {
      this.headerLayer.attach(this.table, this.container)
      this.disposers.push(this.table.onScrollFrame(() => this.headerLayer!.sync()))
    }
    // 滚动近端动态增长（WPS 式无限表格；growOnScroll: false 固定尺寸网格）
    if (this.growOnScroll) {
      this.disposers.push(this.table.onScrollFrame(() => this.growOnNearEdge()))
    }

    this.selectionController = new GridSelectionController(this.sheet, this.table, {
      isReadonly: this.isReadonly,
      container: this.container,
      interceptSelection: options.interceptSelection,
      onSelectionIntercept: options.onSelectionIntercept,
    })
    this.disposers.push(...this.selectionController.bind())
    // 模型初始选区（默认 A1 / 宿主预置）落引擎画布：native 初挂即绘制活动格选区框
    this.selectionController.syncInitialSelection()

    this.floatImages = new GridFloatImages({
      table: this.table,
      sheet: this.sheet,
      readonly: this.isReadonly,
    })
    this.floatImages.sync()
    this.disposers.push(() => this.floatImages.dispose())

    // 嵌入图事件监听（写入/清除后定向刷新该格；构造期已有图的格已在引擎首帧装配）
    this.cellImages.attach(this.table)
    this.disposers.push(() => this.cellImages.dispose())

    // 超链接事件监听（写入/清除后定向刷新该格外观与命中态；构造期已有链接的格已在首帧装配）
    this.cellLinks.attach(this.table)
    this.disposers.push(() => this.cellLinks.dispose())

    this.bindSheetEvents(options.onColResizeEnd)
    this.bindKeyboard()
    this.bindWheel()
    this.bindContextMenu(options.onContextMenu)
    this.bindEditLifecycle(options.onEditStart, options.onEditEnd)
    this.bindResize()
    this.bindFocus()
    for (const plugin of options.plugins ?? []) {
      this.use(plugin)
    }
  }

  /** 底层引擎（协议面 TableEngine：装配本体 + 表格领域公共操作；调试/测试用） */
  getTable(): TableEngine {
    return this.table
  }

  /** 容器内相对坐标 → 模型地址（行号/列头返回 null）；宿主拖放命中用 */
  hitTestSheetAddr(x: number, y: number): CellAddress | null {
    return hitTestSheetAddrAt(this.table, x, y)
  }

  /**
   * 选区锚点（fx 引用拾取等编辑会话）：锚定格以选区样式持续绘制（合并格自动按
   * 包围盒展开），实际选区照常流动；null 清除。纯视图态，不写模型。
   */
  setSelectionAnchor(addr: CellAddress | null): void {
    if (this.released) return
    this.table.setSelectionAnchor(addr)
  }

  /**
   * 公式引用拾取染色框（Excel 点选反馈）：每个引用段一圈彩色细边框（颜色由宿主
   * 循环色板逐条指定），随滚动/选区同内容源重绘；空数组清除。纯视图态，不写模型、
   * 不拦截事件。
   */
  setHighlightRanges(items: readonly SheetGridHighlight[]): void {
    if (this.released) return
    this.table.setHighlightRanges(
      items.map(({ range, color }) => ({
        bounds: {
          minCol: Math.min(range.start.col, range.end.col),
          minRow: Math.min(range.start.row, range.end.row),
          maxCol: Math.max(range.start.col, range.end.col),
          maxRow: Math.max(range.start.row, range.end.row),
        },
        color,
      })),
    )
  }

  // ---- EngineAssembly 协议面（插件直接挂本引擎即生效） ----

  get host(): EngineAssembly['host'] {
    return this.table.host
  }

  get width(): number {
    return this.table.width
  }

  get height(): number {
    return this.table.height
  }

  resize(width: number, height: number): void {
    if (this.released) return
    this.table.resize(width, height)
    if (this.growOnScroll) this.growOnNearEdge()
  }

  getTheme() {
    return this.table.getTheme()
  }

  /**
   * 运行时更新主题：转发引擎 `table.updateTheme`——以当前生效主题（内置
   * SHEET_GRID_THEME 底座 + 构造期 override）为 base 级联深覆盖并整表重绘，
   * 不重建网格、不触碰滚动/选区/冻结等运行时状态；同形 override 幂等，
   * 主题来回切换安全。
   */
  updateTheme(override: ThemeOverride): void {
    if (this.released) return
    this.table.updateTheme(override)
  }

  registerPainter(registration: PainterRegistration): () => void {
    if (this.released) return () => {}
    return this.table.registerPainter(registration)
  }

  use(plugin: EnginePlugin): () => void {
    if (this.released) return () => {}
    return this.pluginHost.use(plugin)
  }

  unuse(plugin: EnginePlugin | string): void {
    if (this.released) return
    this.pluginHost.unuse(plugin)
  }

  get read(): GridReadView {
    return this.table.read
  }

  /**
   * LRU 可见性：隐藏只置脏；激活时若脏则一次性全量同步（选区/冻结/合并/
   * 行列尺寸/浮动图/可视窗口刷新），隐藏期间的值变更补 wrap 行高估算。
   */
  setVisible(on: boolean): void {
    if (this.released) return
    this.visible = on
    if (on && this.dirty) {
      this.dirty = false
      this.fullResync()
    }
  }

  destroy(): void {
    if (this.released) return
    this.released = true
    this.pluginHost.unmountAll()
    this.headerLayer?.dispose()
    for (const dispose of this.disposers) dispose()
    this.disposers.length = 0
    this.modelCellChangeListeners.clear()
    this.batchCells.clear()
    this.batchWrapRows.clear()
    this.batchHasStructure = false
    this.sheetBatchDepth = 0
    this.resizeObserver?.disconnect()
    this.resizeObserver = undefined
    if (this.resizeTimer !== undefined) {
      clearTimeout(this.resizeTimer)
      this.resizeTimer = undefined
    }
    this.table.destroy()
  }

  /**
   * 模型尺寸覆盖 → 引擎 table 即时同步（右键菜单数值项写入路径；`Sheet.setRowHeight`
   * /`setColWidth` 不发事件，拖拽路径经 resize 事件已即时生效，此路径补齐门面写入）。
   * 对齐拖拽落定语义：列宽变化重估该列各内容行 wrap 行高（只升不降），几何重绘由
   * 引擎 set API 自带；隐藏实例只置脏，激活时 fullResync 全量落地。
   */
  applyAxisSizes(axis: 'row' | 'col', indexes: number[]): void {
    if (this.released) return
    if (!this.visible) {
      this.dirty = true
      return
    }
    if (axis === 'row') {
      this.table.batchUpdate(() => {
        for (const row of indexes) {
          const height = this.sheet.getRowHeight(row)
          if (height == null) {
            this.table.clearRowHeight(row)
          } else if (this.table.getRowHeight(row) !== height) {
            this.table.setRowHeight(row, height)
          }
        }
      })
      return
    }
    this.table.batchUpdate(() => {
      for (const col of indexes) {
        const width = this.sheet.getColWidth(col)
        if (width == null) {
          if (this.table.getColWidth(col) !== this.defaultColWidth) {
            this.table.setColWidth(col, this.defaultColWidth)
          }
          continue
        }
        if (this.table.getColWidth(col) === width) continue
        this.table.setColWidth(col, width)
        // 列宽变化影响 wrap 折行：该列各行重估 wrap 行高（同拖拽落定路径）
        for (const row of this.sheet.store.rowsForColumn(col)) {
          this.rowHeightEngine.syncWrapRowHeight(row, this.table)
        }
      }
    })
    // 表头覆盖层随列几何重定位
    this.headerLayer?.sync()
  }

  // ─── 单元格超链接（模型命令入口） ────────────────────────

  /**
   * 写入单元格超链接：透传模型命令通道（可 undo/redo、随快照序列化、
   * 行列插入删除时平移）；link 为 null 或 URL 空白时清除该格链接。
   */
  setCellLink(addr: CellAddress, link: CellLinkPayload | null): void {
    this.sheet.setCellLink(addr, link)
  }

  /** 读取单元格超链接（副本）；无链接返回 undefined */
  getCellLink(addr: CellAddress): CellLinkPayload | undefined {
    return this.sheet.getCellLink(addr)
  }

  /** 清除单元格超链接（模型命令通道，可 undo/redo）；无链接时无操作 */
  clearCellLink(addr: CellAddress): void {
    this.sheet.clearCellLink(addr)
  }

  // ─── 按格嵌入图（模型命令入口） ────────────────────────

  /**
   * 插入（或覆盖）按格嵌入图：透传模型命令通道（可 undo/redo、随快照序列化、
   * 行列插入删除时平移；发定向 cell-image-change）。载荷缺 src 与 data 时无操作。
   */
  insertCellImage(addr: CellAddress, image: CellImagePayload): void {
    this.sheet.insertCellImage(addr, image)
  }

  /** 移除按格嵌入图（模型命令通道，可 undo/redo）；无图时无操作 */
  removeCellImage(addr: CellAddress): void {
    this.sheet.removeCellImage(addr)
  }

  /** 默认行高：模型声明优先（xlsx 导入写入），未声明回落内置缺省 */
  private get defaultRowHeight(): number {
    return this.sheet.defaultRowHeight ?? SHEET_DEFAULT_ROW_HEIGHT
  }

  /** 默认列宽：模型声明优先（xlsx 导入写入），未声明回落内置缺省 */
  private get defaultColWidth(): number {
    return this.sheet.defaultColWidth ?? SHEET_DEFAULT_COL_WIDTH
  }

  // ─── 滚动近端动态增长（WPS 式无限表格） ─────────────────

  /** 可视行数（当前表高；容器 resize 后跟随） */
  private fitRows(): number {
    return Math.max(
      1,
      Math.ceil(
        Math.max(0, this.table.height - (this.showColHeader ? SHEET_HEADER_HEIGHT : 0)) /
          this.defaultRowHeight,
      ),
    )
  }

  /** 可视列数（当前表宽；容器 resize 后跟随） */
  private fitCols(): number {
    return Math.max(
      1,
      Math.ceil(
        Math.max(0, this.table.width - (this.showRowHeader ? SHEET_ROW_HEADER_WIDTH : 0)) /
          this.defaultColWidth,
      ),
    )
  }

  /**
   * 滚动近端增长：引擎可视窗口已含 overscan 缓冲，缓冲末端触到模型行列数时，
   * 模型与引擎同步扩到「末端 + 一幅可视 + 缓冲」——增长量恒大于触发余量，
   * 扩后条件自然退出不循环。模型先行（ensureTableSize 持久化尺寸），引擎随后
   * setRowCount/setColCount 重算布局；增出列的自定义列宽与表头覆盖层随批同步。
   */
  private growOnNearEdge(): void {
    if (this.released) return
    const visible = this.table.getBodyVisibleCellRange()
    const rows = this.sheet.rows
    const cols = this.sheet.cols
    const needRows = visible.rows.end >= rows
    const needCols = visible.cols.end >= cols
    if (!needRows && !needCols) return
    this.sheet.ensureTableSize(
      needRows ? visible.rows.end + this.fitRows() + DEFAULT_OVERSCAN_ROWS : rows,
      needCols ? visible.cols.end + this.fitCols() + DEFAULT_OVERSCAN_COLS : cols,
    )
    if (this.sheet.rows !== rows) {
      this.table.setRowCount(this.sheet.rows)
    }
    if (this.sheet.cols !== cols) {
      this.table.setColCount(this.sheet.cols, this.isReadonly ? {} : { editor: SHEET_TEXT_EDITOR })
      // 增出列的自定义宽度（模型稀疏 colWidths）落到引擎
      for (const [col, width] of this.sheet.getColWidths()) {
        if (col >= cols && this.table.getColWidth(col) !== width) {
          this.table.setColWidth(col, width)
        }
      }
      this.headerLayer?.sync()
    }
  }

  // ─── 构造装配 ───────────────────────────────────────────

  private resolveHeaderTitle(col: number): string {
    return this.headerLayer?.colTitle(col) ?? this.resolveTitle?.(col) ?? colIndexToName(col)
  }

  private buildColumns(cols: number): ColumnDefine[] {
    return Array.from({ length: cols }, (_, col) => ({
      field: String(col),
      // 列头机制：自定义渲染列置空（覆盖层接管内容）、resolveTitle 覆盖、缺省字母表头
      title: this.resolveHeaderTitle(col),
      // 列宽进列定义：构造期一次布局，避免逐列 setColWidth 反复全量重建
      width: this.sheet.getColWidth(col) ?? this.defaultColWidth,
      // 单元格级只读由 resolveEditable 拦截；整表只读不注册编辑器；
      // 编辑器路由命中自定义名时优先于该列级声明（引擎 route hook 语义）
      ...(this.isReadonly ? {} : { editor: SHEET_TEXT_EDITOR }),
    }))
  }

  /** 读取模型合并区为引擎区间（过滤模型越界项；跨冻结边界合并区引擎合法） */
  private readMergeCells(): EngineCellRange[] {
    return this.sheet.merges
      .getMerges()
      .filter((merge) => merge.end.row < this.sheet.rows && merge.end.col < this.sheet.cols)
      .map((merge) => ({
        startCol: merge.start.col,
        startRow: merge.start.row,
        endCol: merge.end.col,
        endRow: merge.end.row,
      }))
  }

  /**
   * custom renderer 按格分发器（ADR-0004）：仅数据格回调宿主 hook（引擎命中
   * 已合并区路由主格）；hook 返回 undefined 时回落默认渲染。
   */
  private resolveCellLayout(col: number, row: number): CellRenderer | null {
    if (col >= 0 && row >= 0) {
      const base = getSheetDisplayValue(this.sheet, col, row, this.hooks)
      const renderer = this.hooks.resolveCellRenderer?.({ row, col }, base)
      if (renderer) return renderer
    }
    return null
  }

  /** 容器定位归一：引擎层画布绝对定位，静态容器会导致多实例叠放错位 */
  private normalizeContainer(): void {
    try {
      if (getComputedStyle(this.container).position === 'static') {
        this.container.style.position = 'relative'
      }
    } catch {
      // 无 getComputedStyle 环境（极端测试）跳过
    }
  }

  private measureContainerWidth(): number {
    return this.container.clientWidth || FALLBACK_VIEW_W
  }

  private measureContainerHeight(): number {
    return this.container.clientHeight || FALLBACK_VIEW_H
  }

  // ─── 事件接线 ───────────────────────────────────────────

  private bindSheetEvents(onColResizeEnd?: SheetGridOptions['onColResizeEnd']): void {
    const emitModelCellChange = (change: CellChangeEvent): void => {
      for (const listener of this.modelCellChangeListeners) {
        listener(change)
      }
    }

    const syncWrapRow = (row: number): void => {
      if (this.released) return
      if (!this.visible) {
        this.pendingWrapRows.add(row)
        this.dirty = true
        return
      }
      this.rowHeightEngine.syncWrapRowHeight(row, this.table)
    }

    const scheduleResync = (): void => {
      if (this.released || this.resyncScheduled) return
      this.resyncScheduled = true
      queueMicrotask(() => {
        this.resyncScheduled = false
        if (this.released) return
        if (!this.visible) {
          this.dirty = true
          return
        }
        this.applyMerges()
        this.refreshWindow()
      })
    }

    const scheduleFloatSync = (): void => {
      if (this.released) return
      if (!this.visible) {
        this.dirty = true
        return
      }
      this.floatImages.sync()
    }

    this.disposers.push(
      this.sheet.on('batch-start', () => {
        this.sheetBatchDepth++
      }),
      this.sheet.on('batch-end', () => {
        if (this.sheetBatchDepth > 0) this.sheetBatchDepth--
        if (this.sheetBatchDepth > 0) return
        const cells = [...this.batchCells.values()]
        const wrapRows = [...this.batchWrapRows]
        const hasStructure = this.batchHasStructure
        this.batchCells.clear()
        this.batchWrapRows.clear()
        this.batchHasStructure = false
        if (this.released) return
        if (cells.length === 0 && wrapRows.length === 0 && !hasStructure) return

        // 单格（无结构变更）直刷保留单格 region 失效，避免退化为整批 band
        if (!hasStructure && cells.length <= 1 && wrapRows.length <= 1) {
          for (const change of cells) emitModelCellChange(change)
          for (const row of wrapRows) syncWrapRow(row)
          return
        }

        const syncStructureVisible = hasStructure && this.visible
        if (hasStructure && !this.visible) {
          this.dirty = true
        }
        this.table.batchUpdate(() => {
          if (syncStructureVisible) {
            this.syncStructureCore()
            this.refreshWindow()
          }
          for (const change of cells) emitModelCellChange(change)
          for (const row of wrapRows) syncWrapRow(row)
        })
        if (syncStructureVisible) {
          this.headerLayer?.sync()
          this.selectionController.pushSelectionToTable(this.sheet.getSelection())
        }
      }),
      this.sheet.on('cell-change', ({ addr }) => {
        if (this.released) return
        if (this.sheetBatchDepth > 0) {
          const key = cellKey(addr.col, addr.row)
          if (!this.batchCells.has(key)) {
            this.batchCells.set(key, {
              col: addr.col,
              row: addr.row,
              oldValue: undefined,
              newValue: undefined,
            })
          }
          this.batchWrapRows.add(addr.row)
          return
        }
        emitModelCellChange({
          col: addr.col,
          row: addr.row,
          oldValue: undefined,
          newValue: undefined,
        })
        syncWrapRow(addr.row)
      }),
      // 拖拽落定持久化：行列尺寸写模型（切 sheet 重建后还原；不进 undo 同旧约定）
      this.table.onRowResizeEnd((event) => {
        this.sheet.setRowHeight(event.row, event.height)
      }),
      this.table.onColResizeEnd((event) => {
        this.sheet.setColWidth(event.col, event.width)
        // 列宽变化影响 wrap 折行：该列各行重估 wrap 行高
        for (const row of this.sheet.store.rowsForColumn(event.col)) {
          syncWrapRow(row)
        }
        this.headerLayer?.sync()
        // 宿主转发（写模型之后）：只读预览宿主据此做会话级列宽接管
        onColResizeEnd?.(event)
      }),
      this.sheet.on('merge-change', () => scheduleResync()),
      this.sheet.on('content-reset', () => {
        scheduleResync()
        scheduleFloatSync()
      }),
      this.sheet.on('axis-style-change', () => scheduleResync()),
      this.sheet.on('meta-change', ({ addr }) => {
        // 只读标记的编辑拦截在下次 startEdit 拉取生效；占位样式覆盖需刷新可视窗口
        if (addr) return
        scheduleResync()
      }),
      this.sheet.on('frozen-change', () => {
        if (this.released) return
        if (!this.visible) {
          this.dirty = true
          return
        }
        this.applyFrozen()
      }),
      this.sheet.on('image-change', () => scheduleFloatSync()),
      this.sheet.on('structure-change', () => {
        if (this.released) return
        if (this.sheetBatchDepth > 0) {
          this.batchHasStructure = true
          return
        }
        if (!this.visible) {
          this.dirty = true
          return
        }
        this.table.batchUpdate(() => {
          this.syncStructureCore()
          this.refreshWindow()
        })
        this.headerLayer?.sync()
        this.selectionController.pushSelectionToTable(this.sheet.getSelection())
      }),
    )
  }

  /** 合并区运行时整体替换（签名判重跳过无变化；引擎校验失败抛错——越界项构造期已过滤） */
  private applyMerges(): void {
    const merges = this.readMergeCells()
    const signature = JSON.stringify(merges)
    if (this.lastMergeSignature === signature) return
    this.lastMergeSignature = signature
    this.table.setMergeCells(merges)
  }

  /** 冻结映射：模型冻结数即引擎数据冻结数（行列头不计数，无 ±1） */
  private applyFrozen(): void {
    const frozen = this.sheet.frozen
    if (this.table.getFrozenRowCount() !== frozen.rows) this.table.setFrozenRowCount(frozen.rows)
    if (this.table.getFrozenColCount() !== frozen.cols) this.table.setFrozenColCount(frozen.cols)
  }

  /** 可视窗口刷新（pull 式样式/显示的触发器）：窗口内逐格局部失效，批内合并提交 */
  private refreshWindow(): void {
    const { rows, cols } = this.table.getBodyVisibleCellRange()
    this.table.batchUpdate(() => {
      for (let row = rows.start; row < rows.end; row++) {
        for (let col = cols.start; col < cols.end; col++) {
          this.table.refreshCell(col, row)
        }
      }
    })
  }

  /** 结构几何同步内核（须在 table.batchUpdate 内调用）：行列数/行高/列宽/合并/浮动图 */
  private syncStructureCore(): void {
    const rows = Math.max(this.sheet.rows, 1)
    const cols = Math.max(this.sheet.cols, 1)
    this.rowHeightEngine.resize(rows, cols)
    this.table.setRowCount(rows)
    this.table.setColCount(cols, this.isReadonly ? {} : { editor: SHEET_TEXT_EDITOR })
    this.table.resetRowHeights()
    this.table.setRowHeights(this.sheet.getRowHeights())
    for (let col = 0; col < cols; col++) {
      const width = this.sheet.getColWidth(col) ?? this.defaultColWidth
      if (this.table.getColWidth(col) !== width) this.table.setColWidth(col, width)
    }
    this.applyMerges()
    this.floatImages.sync()
  }

  /** 全量同步（激活/隐藏后切回）：行列数/冻结/合并/行列尺寸/浮动图/选区/可视窗口 */
  private fullResync(): void {
    const wrapRows = this.pendingWrapRows
    this.pendingWrapRows = new Set()
    this.table.batchUpdate(() => {
      this.applyFrozen()
      this.syncStructureCore()
      for (const row of wrapRows) this.rowHeightEngine.syncWrapRowHeight(row, this.table)
      this.refreshWindow()
    })
    this.headerLayer?.sync()
    this.selectionController.pushSelectionToTable(this.sheet.getSelection())
  }

  private bindContextMenu(onContextMenu?: (info: SheetGridContextMenuInfo) => void): void {
    if (!onContextMenu) return
    this.disposers.push(
      this.table.onContextMenu((event) => {
        onContextMenu(buildContextMenuInfo(this.table, this.container, event))
      }),
    )
  }

  private bindEditLifecycle(
    onEditStart?: (addr: CellAddress) => void,
    onEditEnd?: (addr: CellAddress) => void,
  ): void {
    if (onEditStart) {
      this.disposers.push(
        this.table.onEditStart((event) => onEditStart({ row: event.row, col: event.col })),
      )
    }
    if (onEditEnd) {
      this.disposers.push(
        this.table.onEditEnd((event) => onEditEnd({ row: event.row, col: event.col })),
      )
    }
  }

  /** 全局快捷键：Ctrl/Cmd+Z 撤销、Shift+Z / Ctrl+Y 重做（模型命令栈），Ctrl+A 全选，Delete 删选中图 */
  private bindKeyboard(): void {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
        return
      // Delete/Backspace：删除选中浮动图片（无选中不接管；编辑器输入已被上方守卫拦截）
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (this.isReadonly) return
        if (!this.floatImages.getSelectedId()) return
        event.preventDefault()
        event.stopPropagation()
        this.floatImages.removeSelected()
        return
      }
      const mod = event.metaKey || event.ctrlKey
      if (!mod) return
      const key = event.key.toLowerCase()
      if (key === 'a' && !event.shiftKey) {
        this.table.selectAll()
        event.preventDefault()
        return
      }
      if (this.isReadonly) return
      if (key === 'z' && !event.shiftKey) {
        if (this.sheet.undo()) event.preventDefault()
      } else if ((key === 'z' && event.shiftKey) || (key === 'y' && event.ctrlKey)) {
        if (this.sheet.redo()) event.preventDefault()
      }
    }
    this.container.addEventListener('keydown', onKeyDown)
    this.disposers.push(() => this.container.removeEventListener('keydown', onKeyDown))
  }

  /**
   * 宿主滚轮接线：引擎无内置滚轮；shift+deltaY→deltaX 换轴（Chrome 不自动换轴）。
   * 只在引擎确实消费了滚动（scrollBy 前后位置变化）时才 preventDefault：某轴余量
   * 为 0（宿主把 grid 定为内容全量尺寸导致视口==内容，或已滚到该轴边缘）时吞掉
   * 事件会饿死外层原生滚动容器——放行让 wheel 沿滚动链冒泡给祖先。
   *
   * 原生滚动条模式（scrollbar.mode === 'native'）整体让位：滚轮/触控板由引擎
   * 装配的原生滚动容器接管，本接线不挂监听——不 preventDefault、不 scrollBy，
   * 单次增量恰好一次等量位移（判定用引擎只读判定 usesNativeScrollbar）。
   */
  private bindWheel(): void {
    if (this.table.usesNativeScrollbar) return
    const onWheel = (event: WheelEvent): void => {
      let deltaX = Number.isFinite(event.deltaX) ? event.deltaX : 0
      let deltaY = Number.isFinite(event.deltaY) ? event.deltaY : 0
      if (event.shiftKey && deltaY && !deltaX) {
        deltaX = deltaY
        deltaY = 0
      }
      if (!deltaX && !deltaY) return
      const beforeLeft = this.table.getScrollLeft()
      const beforeTop = this.table.getScrollTop()
      this.table.scrollBy(deltaX, deltaY)
      const consumed =
        this.table.getScrollLeft() !== beforeLeft || this.table.getScrollTop() !== beforeTop
      if (consumed && event.cancelable) event.preventDefault()
    }
    this.container.addEventListener('wheel', onWheel, { passive: false })
    this.disposers.push(() => this.container.removeEventListener('wheel', onWheel))
  }

  /** 容器 resize 原地自适应（不重建实例，滚动位置与选区保留） */
  private bindResize(): void {
    if (typeof ResizeObserver === 'undefined') return
    this.resizeObserver = new ResizeObserver(() => {
      this.scheduleContainerResize()
    })
    this.resizeObserver.observe(this.container)
  }

  /**
   * 尾部防抖：拖动过程中只重置计时，停手后再量尺寸。
   * 不在观察回调里直接 resize——那会每帧清空画布位图。
   */
  private scheduleContainerResize(): void {
    if (this.resizeTimer !== undefined) clearTimeout(this.resizeTimer)
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = undefined
      this.applyContainerResize()
    }, RESIZE_DEBOUNCE_MS)
  }

  /** 防抖落地：跳过 0 尺寸（布局过渡态），避免把画布写成 0 后容器塌陷、观察不再触发 */
  private applyContainerResize(): void {
    if (this.released) return
    // 读原始 clientWidth/clientHeight（不走构造兜底）：0 是过渡态而非「未布局」，
    // 跳过并保留现值，等下一次观察拿稳定尺寸
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    if (width <= 0 || height <= 0) return
    this.resize(width, height)
  }

  /**
   * 容器可聚焦（tabindex="-1"：不进 Tab 序，指针/挂载编程聚焦）——键盘事件
   * 经冒泡进入容器监听（撤销/重做/引擎方向键导航）；对齐引擎 demo 宿主契约。
   */
  private bindFocus(): void {
    this.container.tabIndex = -1
    // 指针按下聚焦容器；编辑器输入等容器内已有焦点不夺（其 Cmd/Ctrl+Z 走原生文本撤销）
    const onPointerDown = (): void => {
      if (!this.container.contains(document.activeElement)) {
        this.container.focus({ preventScroll: true })
      }
    }
    this.container.addEventListener('pointerdown', onPointerDown)
    this.disposers.push(() => this.container.removeEventListener('pointerdown', onPointerDown))
    // 挂载即聚焦：指针点击前键盘快捷键即可用；preventScroll 避免首屏滚动跳位。
    // 构造期宿主可能仍隐藏（focus 静默失败），下一帧兜底重试一次；
    // 重试仅在期间无其它元素获焦（activeElement 仍为 body）时进行，不抢即时焦点
    this.container.focus({ preventScroll: true })
    if (document.activeElement !== this.container) {
      requestAnimationFrame(() => {
        if (this.released) return
        if (document.activeElement !== document.body) return
        this.container.focus({ preventScroll: true })
      })
    }
  }
}
