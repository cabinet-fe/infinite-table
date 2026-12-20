// 甘特量测原语：统计口径、rAF 交互流、左右对齐校验、堆与设备采样、排期预览计时。
// rAF 流直接由引擎 frame 事件驱动，浏览器真实帧节奏，不使用定时器伪造帧率。

import type { GanttGrid, GanttScheduler } from '@infinitable/gantt'

export type GanttGridFrame = ReturnType<GanttGrid['getFrame']>

export interface StatsSummary {
  count: number
  min: number
  p50: number
  p95: number
  p99: number
  max: number
  mean: number
}

function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]!
}

export function summarize(values: readonly number[]): StatsSummary {
  if (values.length === 0) {
    return { count: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 }
  }
  const sorted = [...values].sort((a, b) => a - b)
  let sum = 0
  for (const value of values) sum += value
  return {
    count: values.length,
    min: sorted[0]!,
    p50: percentileSorted(sorted, 50),
    p95: percentileSorted(sorted, 95),
    p99: percentileSorted(sorted, 99),
    max: sorted[sorted.length - 1]!,
    mean: sum / values.length,
  }
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

// ---- rAF 交互流 ----

export interface AnchorProbe {
  /** 指针锚点像素（画布 CSS px） */
  px: number
  /** 交互前的锚点对应时间（UTC ms） */
  time: number
  /** 交互前时间跨度（ms） */
  spanBefore: number
}

export interface ApplyOutcome {
  handled: boolean
  anchor?: AnchorProbe
}

export interface InteractionStreamOptions {
  frames: number
  warmupFrames: number
  apply: (step: number, grid: GanttGrid) => ApplyOutcome
  getLeftNodeCount: () => number
  onFrameCheck: (frame: GanttGridFrame) => void
  onHeapSample?: () => void
}

export interface AnchorZoomStats {
  checkedFrames: number
  maxDriftPx: number
  spanRatioMin: number
  spanRatioMax: number
}

export interface FrameStatsSummary {
  tierLast: string
  renderedTasksMin: number
  renderedTasksMax: number
  renderedTasksLast: number
  visibleTaskCountMax: number
  densityBucketsMax: number
  dependencyCountMax: number
}

export interface InteractionStreamResult {
  frames: number
  warmupFrames: number
  handledFrames: number
  unhandledFrames: number
  rafIntervalMs: StatsSummary
  interactionToFrameMs: StatsSummary
  applyCallMs: StatsSummary
  leftNodes: { min: number; max: number; last: number; samples: number[] }
  frameStats: FrameStatsSummary
  anchor: AnchorZoomStats | null
}

const WAIT_FRAME_TIMEOUT_MS = 15_000

/**
 * 连续交互流：每轮同步发起一次模拟交互（handleWheel 等价 API），等待引擎下一帧 frame 事件，
 * 随后立即在微任务中发起下一轮，使每个 rAF 连续渲染一帧。
 * - rAF 间隔：相邻 frame 事件的 performance.now() 差值；
 * - 交互→下一帧：交互调用开始到对应 frame 事件（右画布绘制 + 左栏 DOM 更新之后）；
 * - applyCallMs：模拟交互调用本身的同步耗时。
 */
export async function measureInteractionStream(
  grid: GanttGrid,
  options: InteractionStreamOptions,
): Promise<InteractionStreamResult> {
  const { frames, warmupFrames } = options
  const total = warmupFrames + frames
  let resolveNext: ((frame: GanttGridFrame, time: number) => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  const off = grid.on('frame', (frame) => {
    const time = performance.now()
    const resolve = resolveNext
    resolveNext = null
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    resolve?.(frame, time)
  })

  const nextFrame = (): Promise<{ frame: GanttGridFrame; time: number }> =>
    new Promise((resolve, reject) => {
      resolveNext = (frame, time) => resolve({ frame, time })
      timer = setTimeout(() => {
        resolveNext = null
        timer = null
        reject(new Error('等待 GanttGrid 渲染帧超时（15s）'))
      }, WAIT_FRAME_TIMEOUT_MS)
    })

  const rafIntervals: number[] = []
  const latencies: number[] = []
  const applyCalls: number[] = []
  const leftSamples: number[] = []
  let prevFrameTime: number | null = null
  let handledFrames = 0
  let unhandledFrames = 0
  let anchorChecked = 0
  let maxAnchorDriftPx = 0
  let spanRatioMin = Infinity
  let spanRatioMax = 0
  let renderedMin = Infinity
  let renderedMax = 0
  let renderedLast = 0
  let visibleTaskCountMax = 0
  let densityBucketsMax = 0
  let dependencyCountMax = 0
  let tierLast = 'bars'

  try {
    for (let step = 0; step < total; step++) {
      const measured = step >= warmupFrames
      const pending = nextFrame()
      const tApply = performance.now()
      const outcome = options.apply(step, grid)
      const applyMs = performance.now() - tApply
      const { frame, time } = await pending
      options.onFrameCheck(frame)

      if (measured) {
        if (outcome.handled) handledFrames++
        else unhandledFrames++

        if (outcome.anchor) {
          const drift = Math.abs(grid.timeToX(outcome.anchor.time) - outcome.anchor.px)
          if (drift > maxAnchorDriftPx) maxAnchorDriftPx = drift
          const spanAfter = frame.timeline.end - frame.timeline.start
          const ratio = spanAfter / outcome.anchor.spanBefore
          if (ratio < spanRatioMin) spanRatioMin = ratio
          if (ratio > spanRatioMax) spanRatioMax = ratio
          anchorChecked++
        }

        latencies.push(Math.max(0, time - tApply))
        applyCalls.push(applyMs)
        if (prevFrameTime !== null) rafIntervals.push(time - prevFrameTime)
        leftSamples.push(options.getLeftNodeCount())
        const stats = frame.stats
        const rendered = stats.renderedTasks
        if (rendered < renderedMin) renderedMin = rendered
        if (rendered > renderedMax) renderedMax = rendered
        renderedLast = rendered
        if (stats.visibleTaskCount > visibleTaskCountMax) {
          visibleTaskCountMax = stats.visibleTaskCount
        }
        if (stats.densityBuckets > densityBucketsMax) densityBucketsMax = stats.densityBuckets
        if (stats.dependencyCount > dependencyCountMax) {
          dependencyCountMax = stats.dependencyCount
        }
        tierLast = stats.tier
        if (options.onHeapSample && leftSamples.length % 8 === 0) options.onHeapSample()
      }
      prevFrameTime = time
    }
  } finally {
    off()
    if (timer !== null) clearTimeout(timer)
    resolveNext = null
  }

  return {
    frames,
    warmupFrames,
    handledFrames,
    unhandledFrames,
    rafIntervalMs: summarize(rafIntervals),
    interactionToFrameMs: summarize(latencies),
    applyCallMs: summarize(applyCalls),
    leftNodes: {
      min: leftSamples.length > 0 ? Math.min(...leftSamples) : 0,
      max: leftSamples.length > 0 ? Math.max(...leftSamples) : 0,
      last: leftSamples.length > 0 ? leftSamples[leftSamples.length - 1]! : 0,
      samples: leftSamples,
    },
    frameStats: {
      tierLast,
      renderedTasksMin: frames > 0 ? renderedMin : 0,
      renderedTasksMax: renderedMax,
      renderedTasksLast: renderedLast,
      visibleTaskCountMax,
      densityBucketsMax,
      dependencyCountMax,
    },
    anchor:
      anchorChecked > 0
        ? {
            checkedFrames: anchorChecked,
            maxDriftPx: maxAnchorDriftPx,
            spanRatioMin,
            spanRatioMax,
          }
        : null,
  }
}

// ---- 左右行对齐校验 ----

export interface AlignmentTracker {
  framesChecked: number
  windowMismatchFrames: number
  leftNodeMismatchFrames: number
  domGeometryChecks: number
  domGeometryMismatches: number
  hitTestChecks: number
  hitTestMismatches: number
  maxDomOffsetPx: number
  maxDomHeightDeltaPx: number
  maxLeftNodes: number
  maxWindowRows: number
  maxVisibleRows: number
  lastFrameRows: number
  lastLeftNodeCount: number
  firstError: string | null
}

export interface AlignmentSummary extends AlignmentTracker {
  ok: boolean
}

export interface AlignmentDom {
  leftRail: HTMLElement
  leftHeader: HTMLElement
  leftRows: HTMLElement
  canvas: HTMLCanvasElement
}

const ALIGN_TOLERANCE_PX = 0.75

export function createAlignmentTracker(): AlignmentTracker {
  return {
    framesChecked: 0,
    windowMismatchFrames: 0,
    leftNodeMismatchFrames: 0,
    domGeometryChecks: 0,
    domGeometryMismatches: 0,
    hitTestChecks: 0,
    hitTestMismatches: 0,
    maxDomOffsetPx: 0,
    maxDomHeightDeltaPx: 0,
    maxLeftNodes: 0,
    maxWindowRows: 0,
    maxVisibleRows: 0,
    lastFrameRows: 0,
    lastLeftNodeCount: 0,
    firstError: null,
  }
}

function noteAlignmentError(tracker: AlignmentTracker, message: string): void {
  if (tracker.firstError === null) tracker.firstError = message
}

/** 逐帧廉价校验：窗口范围、左栏实际节点数、帧行坐标与可见标记 */
export function checkFrameStructure(
  frame: GanttGridFrame,
  leftNodeCount: number,
  tracker: AlignmentTracker,
): void {
  tracker.framesChecked++
  const rows = frame.rows
  const visibleSpan = frame.visibleEnd - frame.visibleStart
  if (rows.length > tracker.maxWindowRows) tracker.maxWindowRows = rows.length
  if (visibleSpan > tracker.maxVisibleRows) tracker.maxVisibleRows = visibleSpan
  if (leftNodeCount > tracker.maxLeftNodes) tracker.maxLeftNodes = leftNodeCount
  tracker.lastFrameRows = rows.length
  tracker.lastLeftNodeCount = leftNodeCount

  if (leftNodeCount !== rows.length) {
    tracker.leftNodeMismatchFrames++
    noteAlignmentError(tracker, `左栏节点数 ${leftNodeCount} ≠ 帧窗口行数 ${rows.length}`)
  }

  let badWindow = false
  if (rows.length !== frame.end - frame.start) badWindow = true
  if (rows.length > visibleSpan + frame.overscan * 2) badWindow = true
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const expectedY = frame.headerHeight + row.top - frame.scrollTop
    const expectedVisible = row.index >= frame.visibleStart && row.index < frame.visibleEnd
    if (
      row.index !== frame.start + i ||
      row.height <= 0 ||
      Math.abs(row.y - expectedY) > 0.01 ||
      Math.abs(row.bottom - (row.top + row.height)) > 0.01 ||
      row.visible !== expectedVisible
    ) {
      badWindow = true
      break
    }
  }
  if (badWindow) {
    tracker.windowMismatchFrames++
    noteAlignmentError(tracker, '帧窗口行结构不一致（窗口范围/行坐标/可见标记）')
  }
}

/** 完整校验：左栏 DOM 几何 + 表头/画布对齐 + 右侧 hitTest 行命中一致性（每阶段抽检） */
export function checkAlignmentGeometry(
  grid: GanttGrid,
  frame: GanttGridFrame,
  dom: AlignmentDom,
  tracker: AlignmentTracker,
): void {
  const railRect = dom.leftRail.getBoundingClientRect()
  const canvasRect = dom.canvas.getBoundingClientRect()
  const headerRect = dom.leftHeader.getBoundingClientRect()
  let geometryBad = false
  const failGeometry = (message: string): void => {
    geometryBad = true
    noteAlignmentError(tracker, message)
  }

  if (Math.abs(railRect.top - canvasRect.top) > ALIGN_TOLERANCE_PX) {
    failGeometry('左栏与画布顶部未对齐')
  }
  if (Math.abs(railRect.height - canvasRect.height) > ALIGN_TOLERANCE_PX) {
    failGeometry('左栏与画布高度不一致')
  }
  if (Math.abs(railRect.right - canvasRect.left) > ALIGN_TOLERANCE_PX) {
    failGeometry('左栏与画布水平边界未贴合')
  }
  if (Math.abs(headerRect.top - canvasRect.top) > ALIGN_TOLERANCE_PX) {
    failGeometry('左栏表头与画布顶部未对齐')
  }
  if (Math.abs(headerRect.height - frame.headerHeight) > ALIGN_TOLERANCE_PX) {
    failGeometry('左栏表头高度与帧表头高度不一致')
  }
  if (
    Math.abs(canvasRect.width - frame.timeline.width) > ALIGN_TOLERANCE_PX ||
    Math.abs(canvasRect.height - frame.viewportHeight) > ALIGN_TOLERANCE_PX
  ) {
    failGeometry('画布 CSS 尺寸与帧视口不一致')
  }

  const rows = frame.rows
  const children = dom.leftRows.children
  if (children.length !== rows.length) {
    tracker.leftNodeMismatchFrames++
    failGeometry(`左栏 DOM 子节点数 ${children.length} ≠ 帧窗口行数 ${rows.length}`)
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const node = children[i] as HTMLElement | undefined
    if (!node || node.dataset.rowId !== row.id) {
      failGeometry(`左栏第 ${i} 行节点与帧行 ${row.id} 不匹配`)
      continue
    }
    const rect = node.getBoundingClientRect()
    const offsetDelta = Math.abs(rect.top - railRect.top - row.y)
    const heightDelta = Math.abs(rect.height - row.height)
    if (offsetDelta > tracker.maxDomOffsetPx) tracker.maxDomOffsetPx = offsetDelta
    if (heightDelta > tracker.maxDomHeightDeltaPx) tracker.maxDomHeightDeltaPx = heightDelta
    if (offsetDelta > ALIGN_TOLERANCE_PX || heightDelta > ALIGN_TOLERANCE_PX) {
      failGeometry(
        `左栏行 ${row.id} DOM 位置偏移 ${offsetDelta.toFixed(2)}px / 高度差 ${heightDelta.toFixed(2)}px`,
      )
    }

    const bodyTop = Math.max(row.y, frame.headerHeight)
    const bodyBottom = Math.min(row.y + row.height, frame.viewportHeight)
    if (bodyTop >= bodyBottom) continue
    const hit = grid.hitTest(frame.timeline.width / 2, (bodyTop + bodyBottom) / 2)
    tracker.hitTestChecks++
    if (!hit || hit.rowId !== row.id || hit.rowIndex !== row.index) {
      tracker.hitTestMismatches++
      noteAlignmentError(
        tracker,
        `右侧命中行 ${hit ? `${hit.rowId}@${hit.rowIndex}` : 'null'} ≠ 左栏帧行 ${row.id}@${row.index}`,
      )
    }
  }

  tracker.domGeometryChecks++
  if (geometryBad) tracker.domGeometryMismatches++
  tracker.lastFrameRows = rows.length
  tracker.lastLeftNodeCount = children.length
}

export function summarizeAlignment(tracker: AlignmentTracker): AlignmentSummary {
  return {
    ...tracker,
    ok:
      tracker.framesChecked > 0 &&
      tracker.domGeometryChecks > 0 &&
      tracker.hitTestChecks > 0 &&
      tracker.windowMismatchFrames === 0 &&
      tracker.leftNodeMismatchFrames === 0 &&
      tracker.domGeometryMismatches === 0 &&
      tracker.hitTestMismatches === 0 &&
      tracker.maxDomOffsetPx <= ALIGN_TOLERANCE_PX &&
      tracker.maxDomHeightDeltaPx <= ALIGN_TOLERANCE_PX,
  }
}

// ---- JS 堆采样 ----

interface PerformanceMemory {
  usedJSHeapSize: number
  totalJSHeapSize?: number
  jsHeapSizeLimit?: number
}

interface HeapPerformance extends Performance {
  memory?: PerformanceMemory
}

const BYTES_PER_MB = 1024 * 1024

export interface HeapReport {
  available: boolean
  peakUsedMB: number | null
  samples: number
  checkpoints: { stage: string; usedMB: number }[]
}

export interface HeapTracker {
  readonly available: boolean
  sample(stage?: string): void
  report(): HeapReport
}

export function createHeapTracker(): HeapTracker {
  const available = Boolean((performance as HeapPerformance).memory)
  const checkpoints: { stage: string; usedMB: number }[] = []
  let peakUsedBytes = 0
  let samples = 0
  const readUsed = (): number | null => {
    const memory = (performance as HeapPerformance).memory
    if (!memory || !Number.isFinite(memory.usedJSHeapSize)) return null
    return memory.usedJSHeapSize
  }
  return {
    get available() {
      return available
    },
    sample(stage?: string) {
      const used = readUsed()
      if (used === null) return
      samples++
      if (used > peakUsedBytes) peakUsedBytes = used
      if (stage) checkpoints.push({ stage, usedMB: roundTo(used / BYTES_PER_MB, 2) })
    },
    report() {
      return {
        available,
        peakUsedMB: available && samples > 0 ? roundTo(peakUsedBytes / BYTES_PER_MB, 2) : null,
        samples,
        checkpoints,
      }
    },
  }
}

// ---- 设备/浏览器信息 ----

export interface BenchEnvironment {
  userAgent: string
  platform: string
  hardwareConcurrency: number | null
  deviceMemoryGB: number | null
  devicePixelRatio: number
  language: string
  timezone: string
  screen: { width: number; height: number; availWidth: number; availHeight: number }
  window: { width: number; height: number }
  crossOriginIsolated: boolean
  measuredAt: string
}

export function collectBenchEnvironment(): BenchEnvironment {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const isolation = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true
  return {
    userAgent: nav.userAgent,
    platform: nav.platform ?? '',
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    devicePixelRatio: window.devicePixelRatio,
    language: nav.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    screen: {
      width: window.screen.width,
      height: window.screen.height,
      availWidth: window.screen.availWidth,
      availHeight: window.screen.availHeight,
    },
    window: { width: window.innerWidth, height: window.innerHeight },
    crossOriginIsolated: isolation,
    measuredAt: new Date().toISOString(),
  }
}

// ---- 排期预览 ----

export interface SchedulePreviewMeasurement {
  kind: 'local' | 'chain'
  taskId: string
  baseStart: number
  editStart: number
  chainLength: number
  affectedCount: number
  canCommit: boolean
  conflictCount: number
  warningCount: number
  reasonCount: number
  durationMs: number
}

/** 单次冷启动 preview 计时（不提交，不改基准）；受影响数取预览 changes 长度 */
export function measureSchedulePreview(
  scheduler: GanttScheduler,
  kind: 'local' | 'chain',
  taskId: string,
  baseStart: number,
  shiftMs: number,
  chainLength: number,
): SchedulePreviewMeasurement {
  const editStart = baseStart + shiftMs
  const t0 = performance.now()
  const preview = scheduler.preview({ taskId, start: editStart })
  const durationMs = performance.now() - t0
  return {
    kind,
    taskId,
    baseStart,
    editStart,
    chainLength,
    affectedCount: preview.changes.length,
    canCommit: preview.canCommit,
    conflictCount: preview.conflicts.length,
    warningCount: preview.warnings.length,
    reasonCount: preview.reasons.length,
    durationMs,
  }
}

// ---- 结果结构与口径 ----

export interface BenchCheck {
  id: string
  label: string
  passed: boolean
}

export interface FirstFrameMetrics {
  rows: number
  leftNodes: number
  renderedTasks: number
  visibleTaskCount: number
  tier: string
  renderedMilestones: number
  densityBuckets: number
  dependencyCount: number
  tickCount: number
}

export interface FirstScreenMetrics {
  dataPrepMs: number
  schedulerInitMs: number
  gridInitMs: number
  leftFirstRenderMs: number
  firstScreenMs: number
  firstPresentedMs: number
  firstFrame: FirstFrameMetrics
}

export interface PreviewsResult {
  enabled: boolean
  local: SchedulePreviewMeasurement | null
  chain: SchedulePreviewMeasurement | null
}

export interface GanttBenchViewportConfig {
  leftWidth: number
  rightWidth: number
  height: number
  headerHeight: number
  rowHeight: number
  overscan: number
  laneHeight: number
  laneGap: number
  rowPaddingY: number
}

export interface GanttBenchConfig {
  seed: number
  precision: string
  dependencyDensity: number
  viewRange: { start: number; end: number }
  fixedNow: number
  viewport: GanttBenchViewportConfig
  frames: { warmup: number; scroll: number; pan: number; zoom: number }
  previewEnabled: boolean
  chainCap: number
}

export interface GanttBenchScenarioInfo {
  id: string
  label: string
  mode: string
  taskCount: number
  rowCount: number
  dependencyCount: number
  dependencyDensity: number
  chainLength: number
  chainRequested: number | null
  chainClamped: boolean
}

export interface GanttBenchResult {
  tool: 'infinitable-gantt-bench'
  version: 1
  passed: boolean
  scenario: GanttBenchScenarioInfo
  config: GanttBenchConfig
  env: BenchEnvironment
  startedAt: string
  finishedAt: string
  durationMs: number
  stages: FirstScreenMetrics
  interactions: {
    scroll: InteractionStreamResult
    pan: InteractionStreamResult
    zoom: InteractionStreamResult
  }
  alignment: AlignmentSummary
  previews: PreviewsResult
  heap: HeapReport
  checks: BenchCheck[]
  definitions: Record<string, string>
}

export const BENCH_DEFINITIONS: Record<string, string> = {
  dataPrepMs: '开始生成确定性任务输入到任务数组准备好的同步耗时（不含调度器与引擎构造）。',
  firstScreenMs:
    '从输入数据准备完成（prepared）到调度器构造、GanttGrid 构造（含右画布首帧绘制）、左栏 DOM 首帧写入并完成一次对齐布局读回的同步耗时。',
  firstPresentedMs:
    '从输入数据准备完成到首帧完成后的下一次 requestAnimationFrame 回调，额外包含一帧浏览器呈现等待。',
  rafIntervalMs:
    '连续交互流中相邻 frame 事件的 performance.now() 差值；每轮交互在下一 rAF 渲染一帧，即真实 rAF 帧间隔。',
  interactionToFrameMs:
    '模拟交互调用（handleWheel 等价 API）开始到对应 frame 事件完成（右画布绘制与左栏 DOM 更新之后）的耗时，含等待下一 rAF 与渲染成本。',
  applyCallMs: '模拟交互 API 调用本身的同步耗时，不含等待渲染帧。',
  leftNodes: '左栏实际 DOM 行节点数（仅帧窗口 rows，含 overscan），逐帧采样；不含表头节点。',
  alignment:
    '逐帧校验窗口范围与左栏节点数；首帧、各交互阶段后与复位后校验左栏 DOM rect、表头/画布几何及右侧 grid.hitTest 行命中一致（容差 0.75px）。',
  anchorZoom:
    '通过 Ctrl+滚轮等价 API 连续放大/缩小，校验交互前同一时间点在锚点像素处的漂移 ≤ 0.01px。',
  preview:
    '单次冷启动 scheduler.preview 耗时（不提交）；局部为无依赖叶任务后移 1 天，连锁为独立链头后移 2 小时并传导至链尾，报告链长与受影响数。',
  heap: 'performance.memory.usedJSHeapSize 采样峰值（仅 Chromium 系可用；采样粒度粗、不强制 GC）。',
}
