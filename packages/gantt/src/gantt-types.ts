/** GanttGrid 公共类型：帧快照、命中、拖动预览、事件与注入钩子。 */
import type { TimeRange } from './calendar.js'
import type { GanttRow, GanttRowFrameItem } from './row-layout.js'
import type { GanttScheduler } from './scheduler.js'
import type { TimeAxisOptions, TimeTick } from './timeline.js'
import type { GanttTheme, GanttThemeOverride } from './theme.js'
import type {
  GanttResource,
  GanttTask,
  ScheduleBlockReason,
  ScheduleConflict,
  SchedulePreview,
  TaskChange,
  TaskEdit,
  TimePrecision,
} from './types.js'

/** 视图模式：项目层级行 / 按资源平铺行 */
export type GanttViewMode = 'project' | 'resource'

/** 拖动模式：整体移动、改开始、改结束 */
export type GanttDragMode = 'move' | 'resize-start' | 'resize-end'

/** 单任务样式覆写（逐任务覆盖主题色） */
export interface GanttTaskStyle {
  fill?: string
  progressFill?: string
  textColor?: string
  borderColor?: string
}

/** 任务绘制状态 */
export type GanttTaskVisualState =
  | 'normal'
  | 'selected'
  | 'hovered'
  | 'related'
  | 'ghost'
  | 'preview'

/** 任务条解析后的颜色 */
export interface GanttTaskColors {
  fill: string
  progressFill: string
  text: string
  border: string
}

export interface GanttTaskStyleContext {
  rowId: string
  row: GanttRow
  rowIndex: number
  selected: boolean
  hovered: boolean
  related: boolean
  state: GanttTaskVisualState
}

export type GanttTaskStyleResolver = (
  task: GanttTask,
  context: GanttTaskStyleContext,
) => GanttTaskStyle | null | undefined

/** 任务条默认绘制信息；x/width 已按时间窗裁剪 */
export interface GanttTaskBarPaintInfo {
  ctx: CanvasRenderingContext2D
  task: GanttTask
  rowId: string
  row: GanttRow
  rowIndex: number
  lane: number
  x: number
  y: number
  width: number
  height: number
  state: GanttTaskVisualState
  colors: GanttTaskColors
  theme: GanttTheme
}

/** 里程碑默认绘制信息 */
export interface GanttMilestonePaintInfo {
  ctx: CanvasRenderingContext2D
  task: GanttTask
  rowId: string
  row: GanttRow
  rowIndex: number
  lane: number
  x: number
  y: number
  radius: number
  state: GanttTaskVisualState
  colors: GanttTaskColors
  theme: GanttTheme
}

/** 依赖连线默认绘制信息；points 为折线顶点，末点指向后继任务起点 */
export interface GanttDependencyPaintInfo {
  ctx: CanvasRenderingContext2D
  predecessor: GanttTask
  successor: GanttTask
  points: readonly { x: number; y: number }[]
  highlighted: boolean
  theme: GanttTheme
}

/** 时间刻度默认绘制信息 */
export interface GanttTickPaintInfo {
  ctx: CanvasRenderingContext2D
  tick: TimeTick
  tier: 'major' | 'minor'
  x: number
  y: number
  width: number
  height: number
  headerHeight: number
  theme: GanttTheme
}

/** 自定义绘制钩子：返回 true 表示完全接管，不再执行默认绘制；命中几何保持不变 */
export type GanttTaskBarPainter = (info: GanttTaskBarPaintInfo) => boolean | void
export type GanttMilestonePainter = (info: GanttMilestonePaintInfo) => boolean | void
export type GanttDependencyPainter = (info: GanttDependencyPaintInfo) => boolean | void
export type GanttTickPainter = (info: GanttTickPaintInfo) => boolean | void

export interface GanttFrameTimeline {
  start: number
  end: number
  width: number
  pxPerMs: number
  /** 次级刻度（更密） */
  minorTicks: readonly TimeTick[]
  /** 主刻度（标题层） */
  majorTicks: readonly TimeTick[]
  now: number
  /** 今天在视口内的像素位置，不在视口内为 null */
  todayX: number | null
}

export interface GanttGridFrameRow extends GanttRowFrameItem {
  /** 当前视图下行内任务总数 */
  taskCount: number
}

export interface GanttGridFrameStats {
  view: GanttViewMode
  rowCount: number
  frameRowCount: number
  detailRows: number
  densityRows: number
  /** 渲染层级：density=像素桶分布；bars=仅任务条；detail=出现标签与依赖层 */
  tier: 'density' | 'bars' | 'detail'
  renderedTasks: number
  renderedMilestones: number
  densityBuckets: number
  labelCount: number
  dependencyCount: number
  dependencyLayer: boolean
  tickCount: number
  /** 本帧相交任务总数（来自索引统计，不代表逐条枚举） */
  visibleTaskCount: number
}

/** 帧快照：左侧自绘、右侧画布与宿主通知共享同一份布局与时间轴 */
export interface GanttGridFrame {
  view: GanttViewMode
  revision: number
  /** 当前未折叠行总数（含不可见行） */
  rowCount: number
  scrollTop: number
  headerHeight: number
  viewportHeight: number
  bodyHeight: number
  totalHeight: number
  maxScrollTop: number
  visibleStart: number
  visibleEnd: number
  start: number
  end: number
  overscan: number
  rows: GanttGridFrameRow[]
  timeline: GanttFrameTimeline
  stats: GanttGridFrameStats
}

export interface GanttTaskHit {
  kind: 'task'
  taskId: string
  rowId: string
  rowIndex: number
  task: GanttTask
  lane: number
  x: number
  width: number
  edge: 'start' | 'end' | null
}

export interface GanttBucketHit {
  kind: 'bucket'
  rowId: string
  rowIndex: number
  time: number
  count: number
  totalVisible: number
}

export interface GanttRowHit {
  kind: 'row'
  rowId: string
  rowIndex: number
  time: number
}

export type GanttHit = GanttTaskHit | GanttBucketHit | GanttRowHit

export interface GanttDragStart {
  taskId: string
  mode?: GanttDragMode
  /** 指针按下时对应的 UTC 毫秒 */
  originTime: number
}

/** 拖动实时预览：每次提议都基于拖动开始时的调度器基准 */
export interface GanttDragPreview {
  taskId: string
  mode: GanttDragMode
  /** 本次拖动内递增序号 */
  sequence: number
  proposal: TaskEdit
  preview: SchedulePreview | null
  changes: readonly TaskChange[]
  conflicts: readonly ScheduleConflict[]
  warnings: readonly ScheduleConflict[]
  blockedConflicts: readonly ScheduleConflict[]
  canCommit: boolean
  blocked: boolean
  reasons: readonly ScheduleBlockReason[]
  /** 可直接展示的阻塞/警告摘要 */
  message: string | null
  error: string | null
  /** 拖动开始时的基准任务 */
  baseTask: GanttTask
  /** 主任务提议结果（计算成功且可提交或可预览时） */
  target: GanttTask | null
}

export interface GanttDragEndResult {
  committed: boolean
  changes: readonly TaskChange[]
  preview: SchedulePreview | null
  message: string | null
}

export interface GanttWheelInput {
  x: number
  y?: number
  deltaX?: number
  deltaY?: number
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
}

export interface GanttGridEvents {
  frame: (frame: GanttGridFrame) => void
  selection: (taskId: string | null) => void
  hover: (taskId: string | null) => void
  dragpreview: (preview: GanttDragPreview | null) => void
  commit: (changes: readonly TaskChange[]) => void
}

export interface GanttGridOptions {
  /** 调度器：任务基准与提交的唯一来源 */
  scheduler: GanttScheduler
  /** 项目层级行；缺省时按任务 projectId 自动派生 */
  rows?: readonly GanttRow[]
  /** 资源列表；缺省时按任务 resourceIds 出现顺序自动派生 */
  resources?: readonly GanttResource[]
  view?: GanttViewMode
  /** 注入画布上下文；无头场景可省略或传入轻量实现 */
  ctx?: CanvasRenderingContext2D
  /** 时间轴像素宽度，默认 800 */
  width?: number
  /** 视口总高度（含表头），默认 480 */
  height?: number
  /** 表头高度，默认 44 */
  headerHeight?: number
  /** 默认行高，默认 32 */
  rowHeight?: number
  /** 任务 lane 高度，默认 24 */
  laneHeight?: number
  /** lane 间距，默认 4 */
  laneGap?: number
  /** 行上下内边距，默认 4 */
  rowPaddingY?: number
  /** 最小行高 */
  minRowHeight?: number
  /** 可见区上下缓冲行数，默认 2 */
  overscan?: number
  scrollTop?: number
  collapsedIds?: Iterable<string>
  /** 左侧行高测量：可为可见/缓冲行返回高度，未返回则保持原高度 */
  measureLeftRow?: (row: GanttGridFrameRow) => number | null | undefined
  theme?: GanttThemeOverride
  taskStyle?: GanttTaskStyleResolver
  paintTaskBar?: GanttTaskBarPainter
  paintMilestone?: GanttMilestonePainter
  paintDependency?: GanttDependencyPainter
  paintTick?: GanttTickPainter
  /** 初始时间窗；缺省按全部任务范围并留边 */
  viewRange?: TimeRange
  axisOptions?: TimeAxisOptions
  /** 编辑吸附精度，默认自然日；独立于时间轴显示刻度 */
  editPrecision?: TimePrecision
  /** 当前时间来源，默认 Date.now */
  now?: () => number
  /** 绑定指针与滚轮事件的宿主对象（通常为 canvas） */
  eventTarget?: EventTarget
  /** 绑定 Esc 等键盘事件的对象，默认不单独绑定 window */
  keyTarget?: EventTarget
  /** 帧调度注入，默认 requestAnimationFrame，无则同步执行 */
  scheduleFrame?: (callback: () => void) => number
  cancelFrame?: (handle: number) => void
  /** 单行明细模式上限，默认 1500 */
  detailLimit?: number
  /** 每像素明细密度上限，默认 4 */
  densityPerPixel?: number
  /** 依赖层显示的最大可见任务数，默认 300 */
  dependencyLimit?: number
  /** 任务条内显示标签的最小像素宽度，默认 44 */
  labelMinWidth?: number
}
