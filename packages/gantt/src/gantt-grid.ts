/**
 * GanttGrid：与 Pivot/Table 平级的甘特领域引擎，框架无关、原生 Canvas 注入。
 *
 * - 纵向布局复用 GanttRowLayout（项目层级 / 资源行共享同一滚动、可见窗口与表头高度），
 *   每帧产出一份帧快照，左侧自绘与右侧画布、宿主通知共享同一次布局；
 * - 横向复用 TimeAxis 与单行 TaskIndex，密集窗口按像素桶聚合、稀疏窗口逐条绘制；
 * - 交互（选择/悬停/拖动/滚轮）全部回流到可直接调用的等价 API，
 *   拖动预览只调用 GanttScheduler.preview，松手一次性提交并通知宿主。
 */
import type {
  GanttDragEndResult,
  GanttDragMode,
  GanttDragPreview,
  GanttDragStart,
  GanttGridEvents,
  GanttGridFrame,
  GanttGridFrameRow,
  GanttGridFrameStats,
  GanttGridOptions,
  GanttHit,
  GanttTaskHit,
  GanttViewMode,
  GanttWheelInput,
} from './gantt-types.js'
import {
  paintGantt,
  type GanttPainterDrag,
  type GanttPainterHooks,
  type GanttPainterRelated,
  type GanttPainterRowData,
} from './gantt-painter.js'
import type { TimeRange } from './calendar.js'
import {
  batchGanttRowLayoutHeightUpdatesDeferred,
  createFlatGanttRowLayout,
  GanttRowLayout,
  settleGanttRowLayoutDeferredScroll,
  type GanttRow,
  type GanttRowFrame,
} from './row-layout.js'
import { getGanttSchedulerData, type GanttScheduler, type GanttSchedulerData } from './scheduler.js'
import {
  TaskIndex,
  TimeAxis,
  type TaskDensityResult,
  type TaskDetailResult,
  type TaskQueryResult,
} from './timeline.js'
import { createGanttTheme, type GanttTheme, type GanttThemeOverride } from './theme.js'
import {
  TIME_PRECISION_MS,
  type GanttResource,
  type GanttTask,
  type SchedulePreview,
  type TaskChange,
  type TaskEdit,
  type TimePrecision,
} from './types.js'

const DAY_MS = 24 * 60 * 60 * 1000
const EDGE_HIT_PX = 6
const WHEEL_ZOOM_RATE = 0.002

const DEFAULT_WIDTH = 800
const DEFAULT_HEIGHT = 480
const DEFAULT_HEADER_HEIGHT = 44
const DEFAULT_ROW_HEIGHT = 32
const DEFAULT_LANE_HEIGHT = 24
const DEFAULT_LANE_GAP = 4
const DEFAULT_ROW_PADDING_Y = 4
const DEFAULT_OVERSCAN = 2
const DEFAULT_DETAIL_LIMIT = 1500
const DEFAULT_DENSITY_PER_PIXEL = 4
const DEFAULT_DEPENDENCY_LIMIT = 300
const DEFAULT_LABEL_MIN_WIDTH = 44

type GanttListenerMap = {
  [K in keyof GanttGridEvents]: Set<(payload: Parameters<GanttGridEvents[K]>[0]) => void>
}

interface ActiveDrag {
  taskId: string
  mode: GanttDragMode
  originTime: number
  baseStart: number
  baseEnd: number
  baseRevision: number
  baseTask: GanttTask
  sequence: number
  preview: GanttDragPreview | null
}

interface TaskDelta {
  taskId: string
  before: GanttTask | undefined
  after: GanttTask | undefined
}

const EMPTY_TASKS: readonly GanttTask[] = []
const EMPTY_ROWS: readonly GanttRow[] = []

function snapshotTask(task: GanttTask): GanttTask {
  const copy: GanttTask = { ...task }
  if (task.segments) copy.segments = task.segments.map((segment) => ({ ...segment }))
  if (task.resourceIds) copy.resourceIds = [...task.resourceIds]
  if (task.predecessors) copy.predecessors = [...task.predecessors]
  return copy
}

interface PointerLikeEvent extends Event {
  pointerId?: number
  button?: number
  offsetX?: number
  offsetY?: number
  clientX?: number
  clientY?: number
  deltaX?: number
  deltaY?: number
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  key?: string
}

function assertFinite(value: number, name: string): number {
  if (!Number.isFinite(value)) throw new RangeError(`${name} 必须为有限数字`)
  return value
}

function assertNonNegative(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} 必须为非负有限数字`)
  return value
}

function assertPositive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} 必须为正有限数字`)
  return value
}

function floorToStep(value: number, step: number): number {
  return Math.floor(value / step) * step
}

function ceilToStep(value: number, step: number): number {
  return Math.ceil(value / step) * step
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

function deriveViewRange(tasks: Iterable<GanttTask>, now: number): { start: number; end: number } {
  let count = 0
  let minStart = Infinity
  let maxEnd = -Infinity
  for (const task of tasks) {
    count++
    if (task.start < minStart) minStart = task.start
    if (task.end > maxEnd) maxEnd = task.end
  }
  if (count === 0) {
    const start = floorToStep(now, DAY_MS) - 7 * DAY_MS
    return { start, end: start + 30 * DAY_MS }
  }
  if (maxEnd <= minStart) maxEnd = minStart + DAY_MS
  const pad = Math.max(DAY_MS, Math.ceil((maxEnd - minStart) * 0.05))
  const start = floorToStep(minStart - pad, DAY_MS)
  const end = ceilToStep(maxEnd + pad, DAY_MS)
  return { start, end: end > start ? end : start + DAY_MS }
}

function sameStringList(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const left = a ?? EMPTY_STRINGS
  const right = b ?? EMPTY_STRINGS
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false
  }
  return true
}

function sameSegments(
  a: readonly TimeRange[] | undefined,
  b: readonly TimeRange[] | undefined,
): boolean {
  const left = a ?? EMPTY_SEGMENTS
  const right = b ?? EMPTY_SEGMENTS
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    if (left[i]!.start !== right[i]!.start || left[i]!.end !== right[i]!.end) return false
  }
  return true
}

const EMPTY_STRINGS: readonly string[] = []
const EMPTY_SEGMENTS: readonly TimeRange[] = []

function sameTaskData(a: GanttTask, b: GanttTask): boolean {
  return (
    a.id === b.id &&
    a.label === b.label &&
    a.start === b.start &&
    a.end === b.end &&
    a.progress === b.progress &&
    a.deadline === b.deadline &&
    Boolean(a.milestone) === Boolean(b.milestone) &&
    Boolean(a.interruptible) === Boolean(b.interruptible) &&
    a.projectId === b.projectId &&
    sameStringList(a.resourceIds, b.resourceIds) &&
    sameStringList(a.predecessors, b.predecessors) &&
    sameSegments(a.segments, b.segments)
  )
}

/** 单任务行的轻量查询：与 TaskIndex 语义一致，避免为百万普通行分配索引结构 */
function querySingleTask(
  task: GanttTask,
  viewStart: number,
  viewEnd: number,
  widthPx: number,
  detailLimit: number,
  densityPerPixel: number,
): TaskQueryResult {
  if (!Number.isFinite(viewStart)) throw new RangeError('viewStart 必须是有限数字')
  if (!Number.isFinite(viewEnd)) throw new RangeError('viewEnd 必须是有限数字')
  if (viewEnd <= viewStart) throw new RangeError('viewEnd 必须大于 viewStart')
  if (!Number.isFinite(widthPx) || widthPx <= 0) throw new RangeError('widthPx 必须大于 0')
  const point = Boolean(task.milestone) || task.end === task.start
  const start = task.start
  const end = point ? task.start : task.end
  const visible = point ? start >= viewStart && start < viewEnd : start < viewEnd && end > viewStart
  if (!visible) {
    const empty: TaskDetailResult = { mode: 'detail', totalLanes: 1, totalVisible: 0, tasks: [] }
    return empty
  }
  if (1 > detailLimit || 1 > widthPx * densityPerPixel) {
    const bucketCount = Math.max(1, Math.ceil(widthPx))
    const counts = new Uint32Array(bucketCount)
    const span = viewEnd - viewStart
    if (point) {
      const bucket = clamp(
        Math.floor(((start - viewStart) / span) * bucketCount),
        0,
        bucketCount - 1,
      )
      counts[bucket] = 1
    } else {
      for (let i = 0; i < bucketCount; i++) {
        const bucketStart = viewStart + (span * i) / bucketCount
        const bucketEnd = viewStart + (span * (i + 1)) / bucketCount
        if (start < bucketEnd && end > bucketStart) counts[i] = 1
      }
    }
    const density: TaskDensityResult = {
      mode: 'density',
      totalLanes: 1,
      totalVisible: 1,
      bucketWidthPx: widthPx / bucketCount,
      counts,
      maxCount: 1,
    }
    return density
  }
  const pxPerMs = widthPx / (viewEnd - viewStart)
  if (point) {
    const x = clamp((start - viewStart) * pxPerMs, 0, widthPx)
    return {
      mode: 'detail',
      totalLanes: 1,
      totalVisible: 1,
      tasks: [
        {
          task,
          index: 0,
          lane: 0,
          milestone: true,
          visibleStart: start,
          visibleEnd: start,
          x,
          width: 0,
        },
      ],
    }
  }
  const rawStartX = (start - viewStart) * pxPerMs
  const rawEndX = (end - viewStart) * pxPerMs
  const x = Math.max(0, rawStartX)
  const right = Math.min(widthPx, rawEndX)
  return {
    mode: 'detail',
    totalLanes: 1,
    totalVisible: 1,
    tasks: [
      {
        task,
        index: 0,
        lane: 0,
        milestone: false,
        visibleStart: Math.max(start, viewStart),
        visibleEnd: Math.min(end, viewEnd),
        x,
        width: Math.max(0, right - x),
      },
    ],
  }
}

/** 分段任务只在实际工作分段内命中，连续任务交由视口裁剪区间判断 */
function timeInTaskWork(task: GanttTask, time: number): boolean {
  const segments = task.segments
  if (!segments || segments.length === 0) return true
  for (const segment of segments) {
    if (time < segment.start) return false
    if (time < segment.end) return true
  }
  return false
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class GanttGrid {
  readonly scheduler: GanttScheduler
  private readonly ctx: CanvasRenderingContext2D | undefined
  private themeValue: GanttTheme
  private viewValue: GanttViewMode
  private widthValue: number
  private heightValue: number
  private headerHeightValue: number
  private readonly rowHeightValue: number
  private readonly minRowHeightValue: number
  private readonly overscanValue: number
  private readonly laneHeightValue: number
  private readonly laneGapValue: number
  private readonly rowPaddingYValue: number
  private readonly detailLimitValue: number
  private readonly densityPerPixelValue: number
  private readonly dependencyLimitValue: number
  private readonly labelMinWidthValue: number
  private readonly editPrecisionMs: number
  private readonly nowFn: () => number
  private readonly measureLeftRow:
    | ((row: GanttGridFrameRow) => number | null | undefined)
    | undefined
  private readonly hooks: GanttPainterHooks
  private readonly eventTarget: EventTarget | undefined
  private readonly keyTarget: EventTarget | undefined
  private readonly scheduleFrameFn: (callback: () => void) => number
  private readonly cancelFrameFn: (handle: number) => void

  private readonly schedulerData: GanttSchedulerData
  private projectRows: readonly GanttRow[]
  private resources: readonly GanttResource[]
  private deriveProjectRows: boolean
  private deriveResourceRows: boolean
  private currentRows: readonly GanttRow[] = EMPTY_ROWS
  private syncedTasks: GanttTask[] | null = null
  private syncedRevision = -1
  private layoutValue!: GanttRowLayout
  private pendingScrollTop: number | null = null
  private readonly axisValue: TimeAxis
  private readonly collapsedIds = new Set<string>()
  private readonly explicitLeftHeights = new Map<string, number>()
  private readonly measuredLeftCache = new Map<string, number | null>()

  private readonly rowIndices = new Map<string, TaskIndex>()
  private readonly rowTasks = new Map<string, GanttTask[]>()
  private readonly rowTaskSnapshots = new Map<string, readonly GanttTask[]>()
  private readonly publicTaskSnapshots = new Map<
    string,
    { source: GanttTask; snapshot: GanttTask }
  >()
  private readonly rightHeightRowIds = new Set<string>()
  private readonly currentRowIdSet = new Set<string>()

  private selectedTaskIdValue: string | null = null
  private hoveredTaskIdValue: string | null = null
  private relatedValue: GanttPainterRelated | null = null
  private drag: ActiveDrag | null = null
  private pan: { lastX: number } | null = null
  private activePointerId: number | null = null
  private lastFrame: GanttGridFrame | null = null
  private destroyed = false
  private pendingFrame = false
  private pendingHandle = 0
  private readonly bindings: (() => void)[] = []
  private readonly listeners: GanttListenerMap = {
    frame: new Set(),
    selection: new Set(),
    hover: new Set(),
    dragpreview: new Set(),
    commit: new Set(),
  }

  constructor(options: GanttGridOptions) {
    if (!options || !options.scheduler) throw new RangeError('GanttGrid 需要 scheduler')
    this.scheduler = options.scheduler
    this.schedulerData = getGanttSchedulerData(this.scheduler)
    this.ctx = options.ctx
    this.viewValue = options.view ?? 'project'
    if (this.viewValue !== 'project' && this.viewValue !== 'resource') {
      throw new RangeError('view 必须是 project 或 resource')
    }
    this.widthValue = assertPositive(options.width ?? DEFAULT_WIDTH, 'width')
    this.heightValue = assertNonNegative(options.height ?? DEFAULT_HEIGHT, 'height')
    this.headerHeightValue = assertNonNegative(
      options.headerHeight ?? DEFAULT_HEADER_HEIGHT,
      'headerHeight',
    )
    this.rowHeightValue = assertPositive(options.rowHeight ?? DEFAULT_ROW_HEIGHT, 'rowHeight')
    this.minRowHeightValue = assertPositive(options.minRowHeight ?? 1, 'minRowHeight')
    this.overscanValue = Math.floor(
      assertNonNegative(options.overscan ?? DEFAULT_OVERSCAN, 'overscan'),
    )
    this.laneHeightValue = assertPositive(options.laneHeight ?? DEFAULT_LANE_HEIGHT, 'laneHeight')
    this.laneGapValue = assertNonNegative(options.laneGap ?? DEFAULT_LANE_GAP, 'laneGap')
    this.rowPaddingYValue = assertNonNegative(
      options.rowPaddingY ?? DEFAULT_ROW_PADDING_Y,
      'rowPaddingY',
    )
    this.detailLimitValue = assertPositive(
      options.detailLimit ?? DEFAULT_DETAIL_LIMIT,
      'detailLimit',
    )
    this.densityPerPixelValue = assertPositive(
      options.densityPerPixel ?? DEFAULT_DENSITY_PER_PIXEL,
      'densityPerPixel',
    )
    this.dependencyLimitValue = assertNonNegative(
      options.dependencyLimit ?? DEFAULT_DEPENDENCY_LIMIT,
      'dependencyLimit',
    )
    this.labelMinWidthValue = assertNonNegative(
      options.labelMinWidth ?? DEFAULT_LABEL_MIN_WIDTH,
      'labelMinWidth',
    )
    const precision: TimePrecision = options.editPrecision ?? 'day'
    if (precision !== 'day' && precision !== 'hour' && precision !== 'minute') {
      throw new RangeError('editPrecision 必须是 day、hour 或 minute')
    }
    this.editPrecisionMs = TIME_PRECISION_MS[precision]
    this.nowFn = options.now ?? (() => Date.now())
    this.measureLeftRow = options.measureLeftRow
    this.themeValue = createGanttTheme(options.theme)
    this.hooks = {
      taskStyle: options.taskStyle,
      paintTaskBar: options.paintTaskBar,
      paintMilestone: options.paintMilestone,
      paintDependency: options.paintDependency,
      paintTick: options.paintTick,
    }
    this.projectRows = [...(options.rows ?? [])]
    this.resources = [...(options.resources ?? [])]
    this.deriveProjectRows = options.rows === undefined
    this.deriveResourceRows = options.resources === undefined
    this.eventTarget = options.eventTarget
    this.keyTarget = options.keyTarget
    if (options.collapsedIds) {
      for (const id of options.collapsedIds) this.collapsedIds.add(id)
    }

    const raf =
      typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame.bind(globalThis)
        : null
    const caf =
      typeof globalThis.cancelAnimationFrame === 'function'
        ? globalThis.cancelAnimationFrame.bind(globalThis)
        : null
    this.scheduleFrameFn =
      options.scheduleFrame ??
      (raf
        ? (callback) => raf(() => callback())
        : (callback) => {
            callback()
            return 0
          })
    this.cancelFrameFn = options.cancelFrame ?? (caf ? (handle) => caf(handle) : () => {})

    this.loadTasks()
    this.currentRows = this.isFlatProjectRows() ? EMPTY_ROWS : this.computeRows()
    const now = this.nowFn()
    const range = options.viewRange
      ? {
          start: assertFinite(options.viewRange.start, 'viewRange.start'),
          end: assertFinite(options.viewRange.end, 'viewRange.end'),
        }
      : deriveViewRange(this.schedulerData.tasks, now)
    this.axisValue = new TimeAxis(range.start, range.end, this.widthValue, options.axisOptions)
    const initialScrollTop = assertFinite(options.scrollTop ?? 0, 'scrollTop')
    // 先建立布局与行高，目标滚动暂存到首帧测量后再收敛
    this.buildLayout()
    this.rebuildAllRowIndices()
    this.pendingScrollTop = initialScrollTop
    this.bindEvents()
    this.render()
  }

  // ---- 只读状态 ----

  get view(): GanttViewMode {
    return this.viewValue
  }

  get scrollTop(): number {
    return this.layoutValue.scrollTop
  }

  get totalHeight(): number {
    return this.layoutValue.totalHeight
  }

  get maxScrollTop(): number {
    return this.layoutValue.maxScrollTop
  }

  get rowCount(): number {
    return this.layoutValue.rowCount
  }

  get headerHeight(): number {
    return this.headerHeightValue
  }

  get viewportHeight(): number {
    return this.heightValue
  }

  get width(): number {
    return this.widthValue
  }

  get height(): number {
    return this.heightValue
  }

  get selectedTaskId(): string | null {
    return this.selectedTaskIdValue
  }

  get hoveredTaskId(): string | null {
    return this.hoveredTaskIdValue
  }

  /** 当前帧快照；尚未渲染时立即计算一帧 */
  getFrame(): GanttGridFrame {
    if (this.lastFrame) return this.lastFrame
    return this.render()
  }

  /** 选中任务的上/下游依赖 id（传递闭包） */
  getRelatedTaskIds(): { upstream: string[]; downstream: string[] } {
    if (!this.relatedValue) return { upstream: [], downstream: [] }
    return {
      upstream: [...this.relatedValue.upstream],
      downstream: [...this.relatedValue.downstream],
    }
  }

  /** 当前视图下行内任务快照（只读数组） */
  getRowTasks(rowId: string): readonly GanttTask[] {
    if (this.isFlatProjectRows()) {
      const task = this.internalTask(rowId)
      return task ? [snapshotTask(task)] : EMPTY_TASKS
    }
    const source = this.rowTasks.get(rowId)
    if (!source || source.length === 0) return EMPTY_TASKS
    const cached = this.rowTaskSnapshots.get(rowId)
    if (
      cached &&
      cached.length === source.length &&
      cached.every((snapshot, index) => sameTaskData(snapshot, source[index]!))
    ) {
      return cached
    }
    const snapshots = source.map((task) => this.cachedPublicTask(task))
    this.rowTaskSnapshots.set(rowId, snapshots)
    return snapshots
  }

  getTask(taskId: string): GanttTask | undefined {
    const task = this.internalTask(taskId)
    return task ? snapshotTask(task) : undefined
  }

  getDragPreview(): GanttDragPreview | null {
    return this.drag?.preview ?? null
  }

  timeToX(time: number): number {
    return this.axisValue.timeToX(time)
  }

  xToTime(x: number): number {
    return this.axisValue.xToTime(x)
  }

  getViewRange(): { start: number; end: number } {
    return this.axisValue.range
  }

  // ---- 事件订阅 ----

  on<K extends keyof GanttGridEvents>(event: K, listener: GanttGridEvents[K]): () => void {
    if (this.destroyed) return () => {}
    const set = this.listeners[event] as unknown as Set<GanttGridEvents[K]>
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  // ---- 视图与数据切换 ----

  setView(view: GanttViewMode): void {
    if (this.destroyed || view === this.viewValue) return
    if (view !== 'project' && view !== 'resource')
      throw new RangeError('view 必须是 project 或 resource')
    this.viewValue = view
    this.reloadRows()
    if (this.hoveredTaskIdValue !== null) {
      this.hoveredTaskIdValue = null
      this.emit('hover', null)
    }
    this.requestRender()
  }

  setRows(rows: readonly GanttRow[]): void {
    if (this.destroyed) return
    this.projectRows = [...rows]
    this.deriveProjectRows = false
    if (this.viewValue === 'project') {
      this.reloadRows()
      this.requestRender()
    }
  }

  setResources(resources: readonly GanttResource[]): void {
    if (this.destroyed) return
    this.resources = [...resources]
    this.deriveResourceRows = false
    if (this.viewValue === 'resource') {
      this.reloadRows()
      this.requestRender()
    }
  }

  /** 视图或行集合切换：重建布局与行索引，并保留原滚动值（受新内容范围约束） */
  private reloadRows(): void {
    const scroll = this.pendingScrollTop ?? this.layoutValue.scrollTop
    if (this.isFlatProjectRows()) {
      this.currentRows = EMPTY_ROWS
      this.syncedTasks = null
      this.syncedRevision = this.scheduler.revision
    } else {
      this.currentRows = this.computeRows()
      this.syncedTasks = [...this.schedulerData.tasks]
      this.syncedRevision = this.scheduler.revision
    }
    this.buildLayout()
    this.rebuildAllRowIndices()
    this.pendingScrollTop = scroll
  }

  /** 外部提交后重读共享调度器基准，仅重建发生变化的项目/资源行 */
  refresh(): void {
    if (this.destroyed) return
    if (this.drag) this.cancelDrag()
    if (this.isFlatProjectRows()) {
      this.syncedRevision = this.scheduler.revision
      this.recomputeRelated()
      this.requestRender()
      return
    }
    if (this.syncedRevision !== this.scheduler.revision) {
      const tasks = this.schedulerData.tasks
      const previous = this.syncedTasks
      const deltas: TaskDelta[] = []
      if (previous && previous.length === tasks.length) {
        for (let index = 0; index < tasks.length; index++) {
          const before = previous[index]!
          const after = tasks[index]!
          if (before === after) continue
          deltas.push({ taskId: after.id, before, after })
          previous[index] = after
        }
      } else {
        this.syncedTasks = [...tasks]
        this.rebuildAllRowIndices()
      }
      this.syncedRevision = this.scheduler.revision
      if (deltas.length > 0) this.applyTaskDeltas(deltas)
    }
    if (this.selectedTaskIdValue !== null && !this.hasTask(this.selectedTaskIdValue)) {
      this.selectedTaskIdValue = null
      this.emit('selection', null)
    }
    this.recomputeRelated()
    this.requestRender()
  }

  // ---- 纵向布局与折叠 ----

  setScrollTop(scrollTop: number): void {
    if (this.destroyed) return
    this.pendingScrollTop = null
    this.layoutValue.setScrollTop(assertFinite(scrollTop, 'scrollTop'))
    this.requestRender()
  }

  scrollBy(delta: number): void {
    if (this.destroyed) return
    const value = assertFinite(delta, 'delta')
    if (this.pendingScrollTop !== null) {
      this.pendingScrollTop = Math.max(0, this.pendingScrollTop + value)
    } else {
      this.layoutValue.scrollBy(value)
    }
    this.requestRender()
  }

  setExpanded(id: string, expanded: boolean): boolean {
    if (this.destroyed) return false
    if (!this.layoutValue.isExpandable(id)) return false
    if (this.layoutValue.isExpanded(id) === expanded) return true
    this.layoutValue.setExpanded(id, expanded)
    if (expanded) this.collapsedIds.delete(id)
    else this.collapsedIds.add(id)
    this.requestRender()
    return true
  }

  toggleExpanded(id: string): boolean {
    if (this.destroyed) return false
    if (!this.layoutValue.isExpandable(id)) return false
    return this.setExpanded(id, !this.layoutValue.isExpanded(id))
  }

  isExpanded(id: string): boolean {
    return this.layoutValue.isExpanded(id)
  }

  isExpandable(id: string): boolean {
    return this.layoutValue.isExpandable(id)
  }

  /** 左侧行高覆写：支持增大、变小与清除；上方行变化保持视口锚点 */
  setLeftRowHeight(id: string, pixels: number | null | undefined): boolean {
    if (this.destroyed) return false
    const value = pixels === null || pixels === undefined ? null : assertFinite(pixels, 'pixels')
    const applied = this.layoutValue.setLeftHeight(id, value)
    if (!applied) return false
    if (value === null) this.explicitLeftHeights.delete(id)
    else this.explicitLeftHeights.set(id, value)
    this.requestRender()
    return true
  }

  setViewportSize(size: { width?: number; height?: number; headerHeight?: number }): void {
    if (this.destroyed) return
    if (size.width !== undefined) {
      this.widthValue = assertPositive(size.width, 'width')
      this.axisValue.setWidth(this.widthValue)
    }
    if (size.height !== undefined) {
      this.heightValue = assertNonNegative(size.height, 'height')
      this.layoutValue.setViewportHeight(this.heightValue)
    }
    if (size.headerHeight !== undefined) {
      this.headerHeightValue = assertNonNegative(size.headerHeight, 'headerHeight')
      this.layoutValue.setHeaderHeight(this.headerHeightValue)
    }
    this.requestRender()
  }

  // ---- 时间轴：平移与指针锚定缩放 ----

  setTimeRange(start: number, end: number): void {
    if (this.destroyed) return
    this.axisValue.setViewport(start, end)
    this.requestRender()
  }

  panByPx(deltaPx: number): void {
    if (this.destroyed) return
    this.axisValue.panByPx(assertFinite(deltaPx, 'deltaPx'))
    this.requestRender()
  }

  panByMs(deltaMs: number): void {
    if (this.destroyed) return
    this.axisValue.panByMs(assertFinite(deltaMs, 'deltaMs'))
    this.requestRender()
  }

  zoomAt(anchorPx: number, factor: number): void {
    if (this.destroyed) return
    this.axisValue.zoomAt(anchorPx, factor)
    this.requestRender()
  }

  /** 滚轮等价 API：Ctrl/Cmd 缩放（指针为锚）、Shift/横向平移时间轴、纵向滚动行 */
  handleWheel(input: GanttWheelInput): boolean {
    if (this.destroyed) return false
    const deltaX = input.deltaX ?? 0
    const deltaY = input.deltaY ?? 0
    if (input.ctrlKey || input.metaKey) {
      const delta = deltaY !== 0 ? deltaY : deltaX
      if (delta === 0) return false
      const anchorX = clamp(assertFinite(input.x, 'x'), 0, this.widthValue)
      const factor = Math.exp(-delta * WHEEL_ZOOM_RATE)
      this.axisValue.zoomAt(anchorX, factor)
      this.requestRender()
      return true
    }
    if (input.shiftKey || (deltaX !== 0 && Math.abs(deltaX) >= Math.abs(deltaY))) {
      const delta = deltaX !== 0 ? deltaX : deltaY
      if (delta === 0) return false
      this.axisValue.panByPx(delta)
      this.requestRender()
      return true
    }
    if (deltaY !== 0) {
      this.scrollBy(deltaY)
      return true
    }
    return false
  }

  // ---- 选择、悬停与命中 ----

  selectTask(taskId: string | null): void {
    if (this.destroyed) return
    const next = taskId !== null && this.hasTask(taskId) ? taskId : null
    if (next === this.selectedTaskIdValue) return
    this.selectedTaskIdValue = next
    this.recomputeRelated()
    this.emit('selection', next)
    this.requestRender()
  }

  setHoveredTask(taskId: string | null): void {
    if (this.destroyed) return
    const next = taskId !== null && this.hasTask(taskId) ? taskId : null
    if (next === this.hoveredTaskIdValue) return
    this.hoveredTaskIdValue = next
    this.emit('hover', next)
    this.requestRender()
  }

  /** 视口坐标命中：任务条（含首尾边缘）/ 密集桶 / 空白行 */
  hitTest(x: number, y: number): GanttHit | null {
    if (this.destroyed) return null
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    if (x < 0 || x > this.widthValue || y < 0 || y >= this.heightValue) return null
    if (y < this.headerHeightValue) return null
    const contentY = y - this.headerHeightValue + this.layoutValue.scrollTop
    const rowIndex = this.layoutValue.getRowIndexAt(contentY)
    if (rowIndex < 0) return null
    const rect = this.layoutValue.getRowRect(rowIndex)
    if (!rect) return null
    const time = this.axisValue.xToTime(x)
    const flat = this.isFlatProjectRows()
    const flatTask = flat ? this.internalTask(rect.id) : undefined
    const tasks = flat ? undefined : this.rowTasks.get(rect.id)
    const taskCount = flat ? (flatTask ? 1 : 0) : (tasks?.length ?? 0)
    if (taskCount === 0) {
      return { kind: 'row', rowId: rect.id, rowIndex, time }
    }
    const result =
      taskCount === 1
        ? querySingleTask(
            flatTask ?? tasks![0]!,
            this.axisValue.start,
            this.axisValue.end,
            this.widthValue,
            this.detailLimitValue,
            this.densityPerPixelValue,
          )
        : this.ensureRowIndex(rect.id)!.query(
            this.axisValue.start,
            this.axisValue.end,
            this.widthValue,
            {
              detailLimit: this.detailLimitValue,
              densityPerPixel: this.densityPerPixelValue,
            },
          )
    if (result.mode === 'density') {
      const bucket = clamp(
        Math.floor(x / result.bucketWidthPx),
        0,
        Math.max(0, result.counts.length - 1),
      )
      return {
        kind: 'bucket',
        rowId: rect.id,
        rowIndex,
        time,
        count: result.counts[bucket] ?? 0,
        totalVisible: result.totalVisible,
      }
    }
    for (const visible of result.tasks) {
      const laneTop =
        rect.y + this.rowPaddingYValue + visible.lane * (this.laneHeightValue + this.laneGapValue)
      if (y < laneTop || y > laneTop + this.laneHeightValue) continue
      if (visible.milestone) {
        if (Math.abs(x - visible.x) <= 8) {
          const hit: GanttTaskHit = {
            kind: 'task',
            taskId: visible.task.id,
            rowId: rect.id,
            rowIndex,
            task: snapshotTask(visible.task),
            lane: visible.lane,
            x: visible.x,
            width: 0,
            edge: null,
          }
          return hit
        }
        continue
      }
      if (time < visible.visibleStart || time >= visible.visibleEnd) continue
      if (!timeInTaskWork(visible.task, time)) continue
      let edge: 'start' | 'end' | null = null
      if (visible.width >= 20) {
        const startX = this.axisValue.timeToX(visible.task.start)
        const endX = this.axisValue.timeToX(visible.task.end)
        if (startX >= 0 && startX <= this.widthValue && x - visible.x <= EDGE_HIT_PX) {
          edge = 'start'
        } else if (
          endX >= 0 &&
          endX <= this.widthValue &&
          visible.x + visible.width - x <= EDGE_HIT_PX
        ) {
          edge = 'end'
        }
      }
      return {
        kind: 'task',
        taskId: visible.task.id,
        rowId: rect.id,
        rowIndex,
        task: snapshotTask(visible.task),
        lane: visible.lane,
        x: visible.x,
        width: visible.width,
        edge,
      }
    }
    return { kind: 'row', rowId: rect.id, rowIndex, time }
  }

  // ---- 拖动 API（与指针事件等价） ----

  beginDrag(input: GanttDragStart): GanttDragPreview | null {
    if (this.destroyed) return null
    if (!input || typeof input.taskId !== 'string') return null
    if (!Number.isFinite(input.originTime)) return null
    const mode = input.mode ?? 'move'
    if (mode !== 'move' && mode !== 'resize-start' && mode !== 'resize-end') return null
    const baseTask = this.scheduler.getTask(input.taskId)
    if (!baseTask) return null
    if (mode !== 'move' && baseTask.milestone) return null
    if (this.drag) this.cancelDrag()
    this.drag = {
      taskId: input.taskId,
      mode,
      originTime: input.originTime,
      baseStart: baseTask.start,
      baseEnd: baseTask.end,
      baseRevision: this.scheduler.revision,
      baseTask,
      sequence: 0,
      preview: null,
    }
    return this.updateDrag(input.originTime)
  }

  updateDrag(time: number): GanttDragPreview | null {
    const drag = this.drag
    if (!drag) return null
    if (this.destroyed) return null
    if (!Number.isFinite(time)) return drag.preview
    if (this.scheduler.revision !== drag.baseRevision) {
      this.cancelDrag()
      return null
    }
    const delta = time - drag.originTime
    const sequence = ++drag.sequence
    let proposal: TaskEdit
    let localError: string | null = null
    if (delta === 0) {
      // 零位移保持原排期与版本（即使任务起点未对齐编辑精度）
      proposal = { taskId: drag.taskId }
    } else if (drag.mode === 'move') {
      const nextStart = floorToStep(drag.baseStart + delta, this.editPrecisionMs)
      proposal = { taskId: drag.taskId, start: nextStart }
    } else if (drag.mode === 'resize-end') {
      const nextEnd = ceilToStep(drag.baseEnd + delta, this.editPrecisionMs)
      if (!drag.baseTask.milestone && nextEnd <= drag.baseStart) {
        localError = '结束时间不能早于或等于开始时间'
      }
      proposal = { taskId: drag.taskId, end: nextEnd }
    } else {
      const nextStart = floorToStep(drag.baseStart + delta, this.editPrecisionMs)
      if (!drag.baseTask.milestone && nextStart >= drag.baseEnd) {
        localError = '开始时间不能晚于或等于结束时间'
      }
      proposal = { taskId: drag.taskId, start: nextStart, end: drag.baseEnd }
    }

    if (localError !== null) {
      const blockedPreview: GanttDragPreview = {
        taskId: drag.taskId,
        mode: drag.mode,
        sequence,
        proposal,
        preview: null,
        changes: [],
        conflicts: [],
        warnings: [],
        blockedConflicts: [],
        canCommit: false,
        blocked: true,
        reasons: [],
        message: localError,
        error: localError,
        baseTask: drag.baseTask,
        target: null,
      }
      drag.preview = blockedPreview
      this.emit('dragpreview', blockedPreview)
      this.requestRender()
      return blockedPreview
    }

    let schedulePreview: SchedulePreview | null = null
    let error: string | null = null
    try {
      schedulePreview = this.scheduler.preview(proposal)
    } catch (caught) {
      error = errorMessage(caught)
    }

    const preview: GanttDragPreview = schedulePreview
      ? buildDragPreview(drag, sequence, proposal, schedulePreview)
      : {
          taskId: drag.taskId,
          mode: drag.mode,
          sequence,
          proposal,
          preview: null,
          changes: [],
          conflicts: [],
          warnings: [],
          blockedConflicts: [],
          canCommit: false,
          blocked: true,
          reasons: [],
          message: error,
          error,
          baseTask: drag.baseTask,
          target: null,
        }
    drag.preview = preview
    this.emit('dragpreview', preview)
    this.requestRender()
    return preview
  }

  /** 松手提交：仅当存在合法变更时一次性提交并通知 commit；取消/回原点无副作用 */
  endDrag(commit = true): GanttDragEndResult {
    const drag = this.drag
    if (!drag || !drag.preview) {
      return { committed: false, changes: [], preview: null, message: null }
    }
    const dragPreview = drag.preview
    this.drag = null
    let result: GanttDragEndResult
    if (!commit) {
      result = { committed: false, changes: [], preview: dragPreview.preview, message: null }
    } else if (!dragPreview.preview || !dragPreview.canCommit) {
      result = {
        committed: false,
        changes: [],
        preview: dragPreview.preview,
        message: dragPreview.message ?? '当前提议不可提交',
      }
    } else if (dragPreview.preview.revision !== this.scheduler.revision) {
      result = {
        committed: false,
        changes: [],
        preview: dragPreview.preview,
        message: '预览已过期，已取消提交',
      }
    } else if (dragPreview.preview.changes.length === 0) {
      result = { committed: false, changes: [], preview: dragPreview.preview, message: null }
    } else {
      let changes: readonly TaskChange[]
      try {
        changes = this.scheduler.commit(dragPreview.preview)
      } catch (caught) {
        this.emit('dragpreview', null)
        this.requestRender()
        return {
          committed: false,
          changes: [],
          preview: dragPreview.preview,
          message: errorMessage(caught),
        }
      }
      this.syncAfterCommit(changes)
      result = { committed: true, changes, preview: dragPreview.preview, message: null }
      this.emit('dragpreview', null)
      this.requestRender()
      this.emit('commit', changes)
      return result
    }
    this.emit('dragpreview', null)
    this.requestRender()
    return result
  }

  /** 取消拖动：不改调度器、不触发 commit */
  cancelDrag(): void {
    if (!this.drag) return
    this.drag = null
    this.emit('dragpreview', null)
    this.requestRender()
  }

  // ---- 主题与渲染 ----

  setTheme(override: GanttThemeOverride): void {
    if (this.destroyed) return
    this.themeValue = { ...this.themeValue, ...override }
    this.requestRender()
  }

  requestRender(): void {
    if (this.destroyed) return
    this.scheduleRender()
  }

  /** 同步计算并绘制一帧：通知 frame 监听者与右侧画布共享同一帧快照 */
  render(): GanttGridFrame {
    if (this.destroyed) {
      if (this.lastFrame) return this.lastFrame
      throw new Error('GanttGrid 已销毁')
    }
    if (this.pendingFrame) {
      this.pendingFrame = false
      if (this.pendingHandle !== 0) this.cancelFrameFn(this.pendingHandle)
      this.pendingHandle = 0
    }
    this.layoutValue.setViewportHeight(this.heightValue)
    this.layoutValue.setHeaderHeight(this.headerHeightValue)

    // 目标越界时先按临时合法窗口取待测行，同时暂存最终目标到测量完成后收敛
    let pendingTarget: number | null = null
    const pendingScrollTop = this.pendingScrollTop
    if (pendingScrollTop !== null) {
      this.pendingScrollTop = null
      const target = Math.max(0, pendingScrollTop)
      this.layoutValue.setScrollTop(target)
      if (this.layoutValue.scrollTop !== target) pendingTarget = target
    }

    let rowFrame: GanttRowFrame = this.layoutValue.getFrame()
    const measureLeftRow = this.measureLeftRow
    if (measureLeftRow) {
      for (let pass = 0; pass < 4; pass++) {
        let changed = false
        this.layoutValue.batchHeightUpdates(() => {
          for (const item of rowFrame.rows) {
            const measuredRow: GanttGridFrameRow = {
              ...item,
              taskCount: this.rowTaskCount(item.id),
            }
            const raw = measureLeftRow(measuredRow)
            const next = raw === null || raw === undefined ? null : raw
            const hasPrevious = this.measuredLeftCache.has(item.id)
            const previous = this.measuredLeftCache.get(item.id)
            if (hasPrevious && previous === next) continue
            if (!hasPrevious && next === null) {
              this.measuredLeftCache.set(item.id, null)
              continue
            }
            this.measuredLeftCache.set(item.id, next)
            this.layoutValue.setLeftHeight(item.id, next)
            changed = true
          }
        })
        if (!changed) break
        rowFrame = this.layoutValue.getFrame()
      }
    }

    settleGanttRowLayoutDeferredScroll(this.layoutValue)
    if (pendingTarget !== null) this.layoutValue.setScrollTop(pendingTarget)
    rowFrame = this.layoutValue.getFrame()

    const headerHeight = this.headerHeightValue
    const viewportHeight = this.heightValue
    const bodyHeight = this.layoutValue.bodyHeight
    const width = this.widthValue
    const axis = this.axisValue
    const now = this.nowFn()
    const majorSpacing = Math.max(96, Math.min(220, width / 8))
    const majorTicks = axis.ticks({ minSpacingPx: majorSpacing })
    const minorTicks = axis.ticks({ minSpacingPx: 64 })
    const todayX = now >= axis.start && now <= axis.end ? axis.timeToX(now) : null

    const frameRows: GanttGridFrameRow[] = rowFrame.rows.map((item) => ({
      ...item,
      taskCount: this.rowTaskCount(item.id),
    }))

    const flatRows = this.isFlatProjectRows()
    const painterRows: GanttPainterRowData[] = []
    let detailRows = 0
    let densityRows = 0
    let visibleTaskCount = 0
    for (const item of frameRows) {
      if (!(item.y + item.height > headerHeight && item.y < viewportHeight)) continue
      if (flatRows) {
        const task = this.internalTask(item.id)
        if (!task) {
          painterRows.push({ item, index: null, result: null })
          continue
        }
        const result = querySingleTask(
          task,
          axis.start,
          axis.end,
          width,
          this.detailLimitValue,
          this.densityPerPixelValue,
        )
        if (result.mode === 'density') densityRows++
        else detailRows++
        visibleTaskCount += result.totalVisible
        painterRows.push({ item, index: null, result })
        continue
      }
      const tasks = this.rowTasks.get(item.id)
      if (!tasks || tasks.length === 0) {
        painterRows.push({ item, index: null, result: null })
        continue
      }
      const index = tasks.length > 1 ? this.ensureRowIndex(item.id) : null
      const result =
        tasks.length === 1
          ? querySingleTask(
              tasks[0]!,
              axis.start,
              axis.end,
              width,
              this.detailLimitValue,
              this.densityPerPixelValue,
            )
          : index!.query(axis.start, axis.end, width, {
              detailLimit: this.detailLimitValue,
              densityPerPixel: this.densityPerPixelValue,
            })
      if (result.mode === 'density') densityRows++
      else detailRows++
      visibleTaskCount += result.totalVisible
      painterRows.push({ item, index, result })
    }
    const dependencyLayer =
      densityRows === 0 && visibleTaskCount > 0 && visibleTaskCount <= this.dependencyLimitValue

    const stats: GanttGridFrameStats = {
      view: this.viewValue,
      rowCount: this.layoutValue.rowCount,
      frameRowCount: frameRows.length,
      detailRows,
      densityRows,
      tier: 'bars',
      renderedTasks: 0,
      renderedMilestones: 0,
      densityBuckets: 0,
      labelCount: 0,
      dependencyCount: 0,
      dependencyLayer,
      tickCount: majorTicks.length + minorTicks.length,
      visibleTaskCount,
    }

    const frame: GanttGridFrame = {
      view: this.viewValue,
      revision: this.scheduler.revision,
      rowCount: this.layoutValue.rowCount,
      scrollTop: this.layoutValue.scrollTop,
      headerHeight,
      viewportHeight,
      bodyHeight,
      totalHeight: this.layoutValue.totalHeight,
      maxScrollTop: this.layoutValue.maxScrollTop,
      visibleStart: rowFrame.visibleStart,
      visibleEnd: rowFrame.visibleEnd,
      start: rowFrame.start,
      end: rowFrame.end,
      overscan: rowFrame.overscan,
      rows: frameRows,
      timeline: {
        start: axis.start,
        end: axis.end,
        width,
        pxPerMs: axis.pxPerMs,
        minorTicks,
        majorTicks,
        now,
        todayX,
      },
      stats,
    }

    let painterDrag: GanttPainterDrag | null = null
    if (this.drag && this.drag.preview) {
      const ghostIds = new Set<string>([this.drag.taskId])
      for (const change of this.drag.preview.changes) ghostIds.add(change.before.id)
      painterDrag = { preview: this.drag.preview, ghostIds }
    }

    if (this.ctx && width > 0 && viewportHeight > 0) {
      paintGantt({
        ctx: this.ctx,
        frame,
        theme: this.themeValue,
        axis,
        rows: painterRows,
        getTask: (taskId) => this.internalTask(taskId),
        selectedTaskId: this.selectedTaskIdValue,
        hoveredTaskId: this.hoveredTaskIdValue,
        related: this.relatedValue,
        drag: painterDrag,
        hooks: this.hooks,
        options: {
          laneHeight: this.laneHeightValue,
          laneGap: this.laneGapValue,
          rowPaddingY: this.rowPaddingYValue,
          labelMinWidth: this.labelMinWidthValue,
          dependencyLayer,
        },
        stats,
      })
    }
    stats.tier =
      stats.densityRows > 0
        ? 'density'
        : stats.dependencyLayer && stats.labelCount > 0
          ? 'detail'
          : 'bars'

    this.lastFrame = frame
    this.emit('frame', frame)
    return frame
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    if (this.pendingFrame) {
      this.pendingFrame = false
      if (this.pendingHandle !== 0) this.cancelFrameFn(this.pendingHandle)
      this.pendingHandle = 0
    }
    for (const unbind of this.bindings) unbind()
    this.bindings.length = 0
    this.drag = null
    this.pan = null
    this.activePointerId = null
    this.listeners.frame.clear()
    this.listeners.selection.clear()
    this.listeners.hover.clear()
    this.listeners.dragpreview.clear()
    this.listeners.commit.clear()
  }

  // ---- 内部：数据与索引 ----

  private loadTasks(): void {
    if (this.isFlatProjectRows()) {
      this.syncedTasks = null
      this.syncedRevision = this.scheduler.revision
      return
    }
    this.syncedTasks = [...this.schedulerData.tasks]
    this.syncedRevision = this.scheduler.revision
  }

  private isFlatProjectRows(): boolean {
    return this.viewValue === 'project' && this.deriveProjectRows && this.schedulerData.flatProject
  }

  private internalTask(taskId: string): GanttTask | undefined {
    const index = this.schedulerData.taskIndex.get(taskId)
    return index === undefined ? undefined : this.schedulerData.tasks[index]
  }

  private hasTask(taskId: string): boolean {
    return this.schedulerData.taskIndex.has(taskId)
  }

  private cachedPublicTask(task: GanttTask): GanttTask {
    const cached = this.publicTaskSnapshots.get(task.id)
    if (cached && cached.source === task && sameTaskData(cached.snapshot, task)) {
      return cached.snapshot
    }
    const snapshot = snapshotTask(task)
    this.publicTaskSnapshots.set(task.id, { source: task, snapshot })
    return snapshot
  }

  private rowTaskCount(rowId: string): number {
    if (this.isFlatProjectRows()) return this.hasTask(rowId) ? 1 : 0
    return this.rowTasks.get(rowId)?.length ?? 0
  }

  private computeRows(): readonly GanttRow[] {
    if (this.viewValue === 'project') {
      if (!this.deriveProjectRows) return this.projectRows
      const rows: GanttRow[] = []
      const seen = new Set<string>()
      for (const task of this.schedulerData.tasks) {
        const id = task.projectId ?? task.id
        if (seen.has(id)) continue
        seen.add(id)
        rows.push({ id, label: id, kind: 'project' })
      }
      return rows
    }
    if (!this.deriveResourceRows) {
      return this.resources.map((resource) => ({
        ...resource,
        id: resource.id,
        label: resource.label ?? resource.id,
        kind: 'resource',
        resourceId: resource.id,
      }))
    }
    const rows: GanttRow[] = []
    const seen = new Set<string>()
    for (const task of this.schedulerData.tasks) {
      for (const resourceId of task.resourceIds ?? EMPTY_STRINGS) {
        if (seen.has(resourceId)) continue
        seen.add(resourceId)
        rows.push({
          id: resourceId,
          label: resourceId,
          kind: 'resource',
          resourceId,
        })
      }
    }
    return rows
  }

  /** 只建立布局（滚动置 0），调用方在建完索引后设置滚动值 */
  private buildLayout(): void {
    this.rowTaskSnapshots.clear()
    this.measuredLeftCache.clear()
    this.rightHeightRowIds.clear()
    if (this.isFlatProjectRows()) {
      const data = this.schedulerData
      const layout = createFlatGanttRowLayout(
        {
          count: data.tasks.length,
          idIndex: data.taskIndex,
          idAt: (index) => data.tasks[index]!.id,
          rowAt: (index) => {
            const id = data.tasks[index]!.id
            return { id, label: id, kind: 'project' }
          },
        },
        {
          viewportHeight: this.heightValue,
          headerHeight: this.headerHeightValue,
          rowHeight: Math.max(this.rowHeightValue, this.laneRowHeight(1)),
          minRowHeight: this.minRowHeightValue,
          overscan: this.overscanValue,
          collapsedIds: this.collapsedIds,
        },
      )
      this.layoutValue = layout
      for (const [id, height] of this.explicitLeftHeights) layout.setLeftHeight(id, height)
      this.currentRowIdSet.clear()
      this.rowTasks.clear()
      this.rowIndices.clear()
      return
    }
    const layout = new GanttRowLayout(this.currentRows, {
      viewportHeight: this.heightValue,
      headerHeight: this.headerHeightValue,
      rowHeight: this.rowHeightValue,
      minRowHeight: this.minRowHeightValue,
      overscan: this.overscanValue,
      collapsedIds: this.collapsedIds,
    })
    this.layoutValue = layout
    for (const [id, height] of this.explicitLeftHeights) {
      layout.setLeftHeight(id, height)
    }
    this.currentRowIdSet.clear()
    for (const row of this.currentRows) this.currentRowIdSet.add(row.id)
  }

  private rowIdsForTask(task: GanttTask): string[] {
    if (this.viewValue === 'project') return [task.projectId ?? task.id]
    return task.resourceIds ? [...task.resourceIds] : []
  }

  private laneRowHeight(lanes: number): number {
    const count = Math.max(1, lanes)
    return (
      this.rowPaddingYValue * 2 +
      count * this.laneHeightValue +
      Math.max(0, count - 1) * this.laneGapValue
    )
  }

  private applyRowHeight(rowId: string, natural: number): void {
    const floor = Math.max(this.rowHeightValue, this.minRowHeightValue)
    if (natural > floor) {
      this.layoutValue.setRightHeight(rowId, natural)
      this.rightHeightRowIds.add(rowId)
    } else if (this.rightHeightRowIds.has(rowId)) {
      this.layoutValue.setRightHeight(rowId, null)
      this.rightHeightRowIds.delete(rowId)
    }
  }

  private rebuildRowIndex(rowId: string, tasks: GanttTask[]): void {
    if (tasks.length <= 1) {
      this.rowIndices.delete(rowId)
      if (tasks.length === 1) this.applyRowHeight(rowId, this.laneRowHeight(1))
      else this.clearRowHeight(rowId)
      return
    }
    const index = new TaskIndex(tasks, {
      detailLimit: this.detailLimitValue,
      densityPerPixel: this.densityPerPixelValue,
    })
    this.rowIndices.set(rowId, index)
    this.applyRowHeight(rowId, this.laneRowHeight(index.totalLanes))
  }

  private clearRowHeight(rowId: string): void {
    if (!this.rightHeightRowIds.has(rowId)) return
    this.layoutValue.setRightHeight(rowId, null)
    this.rightHeightRowIds.delete(rowId)
  }

  private ensureRowIndex(rowId: string): TaskIndex | null {
    const existing = this.rowIndices.get(rowId)
    if (existing) return existing
    const tasks = this.rowTasks.get(rowId)
    if (!tasks || tasks.length <= 1) return null
    const index = new TaskIndex(tasks, {
      detailLimit: this.detailLimitValue,
      densityPerPixel: this.densityPerPixelValue,
    })
    this.rowIndices.set(rowId, index)
    return index
  }

  private rebuildAllRowIndices(): void {
    this.rowIndices.clear()
    this.rowTasks.clear()
    this.rowTaskSnapshots.clear()
    this.rightHeightRowIds.clear()
    if (this.isFlatProjectRows()) return
    const groups = new Map<string, GanttTask[]>()
    for (const task of this.schedulerData.tasks) {
      for (const rowId of this.rowIdsForTask(task)) {
        if (!this.currentRowIdSet.has(rowId)) continue
        let list = groups.get(rowId)
        if (!list) {
          list = []
          groups.set(rowId, list)
        }
        list.push(task)
      }
    }
    this.layoutValue.batchHeightUpdates(() => {
      for (const [rowId, tasks] of groups) {
        this.rowTasks.set(rowId, tasks)
        this.rebuildRowIndex(rowId, tasks)
      }
    })
  }

  private removeTaskFromRow(rowId: string, taskId: string): void {
    this.rowTaskSnapshots.delete(rowId)
    const list = this.rowTasks.get(rowId)
    if (!list) return
    const index = list.findIndex((task) => task.id === taskId)
    if (index >= 0) list.splice(index, 1)
    if (list.length === 0) {
      this.rowTasks.delete(rowId)
      this.rowIndices.delete(rowId)
      this.clearRowHeight(rowId)
    }
  }

  /** 按差量更新行成员与相关行索引；批量改高保持首可见行锚点，不触碰无关行 */
  private applyTaskDeltas(deltas: readonly TaskDelta[]): void {
    const update = () => {
      const affected = new Set<string>()
      for (const delta of deltas) {
        const oldIds = delta.before
          ? this.rowIdsForTask(delta.before).filter((rowId) => this.currentRowIdSet.has(rowId))
          : []
        const newIds = delta.after
          ? this.rowIdsForTask(delta.after).filter((rowId) => this.currentRowIdSet.has(rowId))
          : []
        const newSet = new Set(newIds)
        for (const rowId of oldIds) {
          if (newSet.has(rowId)) continue
          this.removeTaskFromRow(rowId, delta.taskId)
          if (this.rowTasks.has(rowId)) affected.add(rowId)
        }
        if (!delta.after) continue
        for (const rowId of newIds) {
          let list = this.rowTasks.get(rowId)
          if (!list) {
            list = []
            this.rowTasks.set(rowId, list)
          }
          const index = list.findIndex((task) => task.id === delta.taskId)
          if (index >= 0) list[index] = delta.after
          else list.push(delta.after)
          this.rowTaskSnapshots.delete(rowId)
          affected.add(rowId)
        }
      }
      for (const rowId of affected) {
        const tasks = this.rowTasks.get(rowId)
        if (!tasks || tasks.length === 0) {
          this.rowTasks.delete(rowId)
          this.rowIndices.delete(rowId)
          this.rowTaskSnapshots.delete(rowId)
          this.clearRowHeight(rowId)
          continue
        }
        this.rebuildRowIndex(rowId, tasks)
      }
    }
    // 有左栏测量时暂缓上限 clamp，由同帧 render 完成左右两侧测量后统一收敛
    if (this.measureLeftRow) batchGanttRowLayoutHeightUpdatesDeferred(this.layoutValue, update)
    else this.layoutValue.batchHeightUpdates(update)
  }

  /** 提交路径：共享调度器数组已原位替换任务，仅增量更新受影响行索引 */
  private syncAfterCommit(changes: readonly TaskChange[]): void {
    const data = this.schedulerData
    const flat = this.isFlatProjectRows()
    const deltas: TaskDelta[] = []
    for (const change of changes) {
      const index = data.taskIndex.get(change.taskId)
      if (index === undefined) continue
      const after = data.tasks[index]!
      if (flat) continue
      const before = this.syncedTasks?.[index] ?? change.before
      if (this.syncedTasks) this.syncedTasks[index] = after
      deltas.push({ taskId: change.taskId, before, after })
    }
    this.syncedRevision = this.scheduler.revision
    if (!flat && deltas.length > 0) this.applyTaskDeltas(deltas)
    this.recomputeRelated()
  }

  private recomputeRelated(): void {
    const selected = this.selectedTaskIdValue
    if (selected === null) {
      this.relatedValue = null
      return
    }
    const upstream = new Set<string>()
    const downStack = [...(this.internalTask(selected)?.predecessors ?? EMPTY_STRINGS)]
    while (downStack.length > 0) {
      const id = downStack.pop()!
      if (id === selected || upstream.has(id)) continue
      upstream.add(id)
      for (const next of this.internalTask(id)?.predecessors ?? EMPTY_STRINGS) downStack.push(next)
    }
    const downstream = new Set<string>()
    const upStack = [...(this.schedulerData.successors.get(selected) ?? EMPTY_STRINGS)]
    while (upStack.length > 0) {
      const id = upStack.pop()!
      if (id === selected || downstream.has(id)) continue
      downstream.add(id)
      for (const next of this.schedulerData.successors.get(id) ?? EMPTY_STRINGS) {
        upStack.push(next)
      }
    }
    this.relatedValue = { upstream, downstream }
  }

  private emit<K extends keyof GanttGridEvents>(
    event: K,
    payload: Parameters<GanttGridEvents[K]>[0],
  ): void {
    const set = this.listeners[event] as unknown as Set<
      (value: Parameters<GanttGridEvents[K]>[0]) => void
    >
    if (set.size === 0) return
    for (const listener of Array.from(set)) listener(payload)
  }

  private scheduleRender(): void {
    if (this.destroyed || this.pendingFrame) return
    this.pendingFrame = true
    let ran = false
    const handle = this.scheduleFrameFn(() => {
      ran = true
      this.pendingFrame = false
      this.pendingHandle = 0
      this.render()
    })
    if (ran || this.destroyed) {
      this.pendingFrame = false
      this.pendingHandle = 0
    } else {
      this.pendingHandle = handle
    }
  }

  // ---- 内部：事件绑定与解绑 ----

  private bindEvents(): void {
    const target = this.eventTarget
    if (target) {
      this.bind(target, 'pointerdown', (event) => this.onPointerDown(event))
      this.bind(target, 'pointermove', (event) => this.onPointerMove(event))
      this.bind(target, 'pointerup', (event) => this.onPointerUp(event))
      this.bind(target, 'pointercancel', (event) => this.onPointerCancel(event))
      this.bind(target, 'wheel', (event) => this.onWheel(event))
    }
    const keyTarget = this.keyTarget
    if (keyTarget) {
      this.bind(keyTarget, 'keydown', (event) => this.onKeyDown(event))
    }
  }

  private bind(target: EventTarget, type: string, listener: (event: Event) => void): void {
    target.addEventListener(type, listener as EventListener)
    this.bindings.push(() => target.removeEventListener(type, listener as EventListener))
  }

  private eventPoint(event: Event): { x: number; y: number } {
    const pointer = event as PointerLikeEvent
    if (Number.isFinite(pointer.offsetX) && Number.isFinite(pointer.offsetY)) {
      return { x: pointer.offsetX!, y: pointer.offsetY! }
    }
    const target = event.currentTarget ?? this.eventTarget
    let left = 0
    let top = 0
    if (
      target &&
      typeof (target as { getBoundingClientRect?: unknown }).getBoundingClientRect === 'function'
    ) {
      const rect = (
        target as unknown as { getBoundingClientRect(): { left: number; top: number } }
      ).getBoundingClientRect()
      left = rect.left
      top = rect.top
    }
    const clientX = Number.isFinite(pointer.clientX) ? pointer.clientX! : 0
    const clientY = Number.isFinite(pointer.clientY) ? pointer.clientY! : 0
    return { x: clientX - left, y: clientY - top }
  }

  private optionalEventPoint(event: Event): { x: number; y: number } | null {
    const pointer = event as PointerLikeEvent
    if (Number.isFinite(pointer.offsetX) && Number.isFinite(pointer.offsetY)) {
      return { x: pointer.offsetX!, y: pointer.offsetY! }
    }
    if (Number.isFinite(pointer.clientX) && Number.isFinite(pointer.clientY)) {
      return this.eventPoint(event)
    }
    return null
  }

  private pointerMatches(pointer: PointerLikeEvent): boolean {
    if (this.activePointerId === null) return true
    return pointer.pointerId !== undefined && pointer.pointerId === this.activePointerId
  }

  private onPointerDown(event: Event): void {
    if (this.destroyed) return
    const pointer = event as PointerLikeEvent
    if (pointer.button !== undefined && pointer.button !== 0) return
    // 已有活动指针/拖动/平移时忽略后续指针，避免第二指覆盖或误提交
    if (this.activePointerId !== null || this.drag !== null || this.pan !== null) return
    const point = this.optionalEventPoint(event)
    if (!point) return
    const { x, y } = point
    this.activePointerId = pointer.pointerId ?? null
    const target = event.currentTarget ?? this.eventTarget
    if (this.activePointerId !== null && target) {
      const capture = (target as { setPointerCapture?: (id: number) => void }).setPointerCapture
      if (typeof capture === 'function') {
        try {
          capture.call(target, this.activePointerId)
        } catch {
          // 某些无头事件目标不支持指针捕获，忽略即可
        }
      }
    }
    if (y < this.headerHeightValue) {
      this.pan = { lastX: x }
      return
    }
    const hit = this.hitTest(x, y)
    if (hit && hit.kind === 'task') {
      this.selectTask(hit.taskId)
      const mode: GanttDragMode =
        hit.edge === 'start' ? 'resize-start' : hit.edge === 'end' ? 'resize-end' : 'move'
      this.beginDrag({ taskId: hit.taskId, mode, originTime: this.axisValue.xToTime(x) })
    } else {
      this.selectTask(null)
    }
  }

  private onPointerMove(event: Event): void {
    if (this.destroyed) return
    const pointer = event as PointerLikeEvent
    if (!this.pointerMatches(pointer)) return
    const point = this.optionalEventPoint(event)
    if (!point) return
    const { x, y } = point
    if (this.pan) {
      const delta = this.pan.lastX - x
      this.pan.lastX = x
      if (delta !== 0) this.panByPx(delta)
      return
    }
    if (this.drag) {
      this.updateDrag(this.axisValue.xToTime(x))
      return
    }
    const hit = this.hitTest(x, y)
    this.setHoveredTask(hit && hit.kind === 'task' ? hit.taskId : null)
  }

  private onPointerUp(event: Event): void {
    if (this.destroyed) return
    const pointer = event as PointerLikeEvent
    if (!this.pointerMatches(pointer)) return
    const point = this.optionalEventPoint(event)
    if (point) {
      if (this.pan) {
        const delta = this.pan.lastX - point.x
        this.pan.lastX = point.x
        if (delta !== 0) this.panByPx(delta)
      } else if (this.drag) {
        // 松手前按最终指针坐标刷新预览，避免最后一段位移缺失导致错误提交
        this.updateDrag(this.axisValue.xToTime(point.x))
      }
    }
    const hadDrag = this.drag !== null
    const hadPan = this.pan !== null
    this.pan = null
    const pointerId = this.activePointerId
    this.activePointerId = null
    if (pointerId !== null) {
      const target = event.currentTarget ?? this.eventTarget
      const release = (target as { releasePointerCapture?: (id: number) => void } | null)
        ?.releasePointerCapture
      if (typeof release === 'function') {
        try {
          release.call(target, pointerId)
        } catch {
          // 忽略不支持指针捕获的目标
        }
      }
    }
    if (!hadDrag && !hadPan) return
    if (hadDrag) this.endDrag(true)
  }

  private onPointerCancel(event: Event): void {
    if (this.destroyed) return
    const pointer = event as PointerLikeEvent
    if (!this.pointerMatches(pointer)) return
    this.pan = null
    this.activePointerId = null
    this.cancelDrag()
  }

  private onWheel(event: Event): void {
    if (this.destroyed) return
    const wheel = event as PointerLikeEvent
    const { x, y } = this.eventPoint(event)
    const handled = this.handleWheel({
      x,
      y,
      deltaX: wheel.deltaX,
      deltaY: wheel.deltaY,
      ctrlKey: wheel.ctrlKey,
      metaKey: wheel.metaKey,
      shiftKey: wheel.shiftKey,
    })
    if (handled && event.cancelable) event.preventDefault()
  }

  private onKeyDown(event: Event): void {
    if (this.destroyed) return
    const keyEvent = event as PointerLikeEvent
    if (keyEvent.key !== 'Escape') return
    if (!this.drag && !this.pan) return
    if (this.drag) this.cancelDrag()
    this.pan = null
    if (event.cancelable) event.preventDefault()
  }
}

function buildDragPreview(
  drag: ActiveDrag,
  sequence: number,
  proposal: TaskEdit,
  schedulePreview: SchedulePreview,
): GanttDragPreview {
  const canCommit = schedulePreview.canCommit
  const blocked = !canCommit
  const targetChange = schedulePreview.changes.find((change) => change.taskId === drag.taskId)
  const target = targetChange ? targetChange.after : canCommit ? drag.baseTask : null
  let message: string | null = null
  if (!canCommit) {
    message =
      schedulePreview.reasons[0]?.message ??
      (schedulePreview.blockedConflicts.length > 0
        ? `存在 ${schedulePreview.blockedConflicts.length} 处禁止或避让冲突`
        : '当前提议不可提交')
  } else if (schedulePreview.warnings.length > 0) {
    message = `提示：${schedulePreview.warnings.length} 处资源冲突`
  }
  return {
    taskId: drag.taskId,
    mode: drag.mode,
    sequence,
    proposal,
    preview: schedulePreview,
    changes: schedulePreview.changes,
    conflicts: schedulePreview.conflicts,
    warnings: schedulePreview.warnings,
    blockedConflicts: schedulePreview.blockedConflicts,
    canCommit,
    blocked,
    reasons: schedulePreview.reasons,
    message,
    error: null,
    baseTask: drag.baseTask,
    target,
  }
}
