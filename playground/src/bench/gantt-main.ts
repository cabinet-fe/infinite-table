// 甘特量测页浏览器入口：真实虚拟 DOM 左栏（仅渲染帧窗口行）+ Canvas 右侧共用 GanttGrid 帧快照，
// 通过 URL 参数或按钮单场运行，暴露 window.__GANTT_BENCH__ 与 #result-json 供脚本读取。

import { GanttGrid, GanttScheduler } from '@infinitable/gantt'

import {
  BENCH_DEFINITIONS,
  checkAlignmentGeometry,
  checkFrameStructure,
  collectBenchEnvironment,
  createAlignmentTracker,
  createHeapTracker,
  measureInteractionStream,
  measureSchedulePreview,
  summarizeAlignment,
  type ApplyOutcome,
  type BenchCheck,
  type GanttBenchResult,
  type GanttGridFrame,
  type InteractionStreamResult,
  type PreviewsResult,
} from './gantt-measure'
import { formatGanttReport } from './gantt-report'
import {
  BENCH_DEPENDENCY_DENSITY,
  BENCH_FIXED_NOW,
  BENCH_PRECISION,
  BENCH_SEED,
  BENCH_VIEW_END,
  BENCH_VIEW_START,
  BENCH_VIEWPORT,
  CHAIN_PREVIEW_SHIFT_MS,
  LOCAL_PREVIEW_SHIFT_MS,
  MAX_CHAIN_LENGTH,
  generateGanttScenario,
  getGanttScenario,
  parseBenchQuery,
  parseScenarioId,
  type GanttScenarioId,
} from './gantt-scenarios'

type BenchStatus = 'idle' | 'running' | 'done' | 'failed'

interface GanttBenchGlobal {
  version: 1
  status: BenchStatus
  stage: string
  scenarioId: GanttScenarioId | null
  error: string | null
  result: GanttBenchResult | null
  run: (scenarioId?: string, options?: { preview?: boolean }) => Promise<GanttBenchResult | null>
}

declare global {
  interface Window {
    __GANTT_BENCH__?: GanttBenchGlobal
  }
}

function mustElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`gantt-bench.html 缺少挂载点 ${selector}`)
  return element
}

const dom = {
  viewport: mustElement<HTMLDivElement>('#gantt-viewport'),
  leftRail: mustElement<HTMLElement>('#gantt-left'),
  leftHeader: mustElement<HTMLDivElement>('#gantt-left-header'),
  leftRows: mustElement<HTMLDivElement>('#gantt-left-rows'),
  canvas: mustElement<HTMLCanvasElement>('#gantt-canvas'),
  status: mustElement<HTMLDivElement>('#status'),
  statusText: mustElement<HTMLSpanElement>('#status-text'),
  stage: mustElement<HTMLDivElement>('#stage'),
  error: mustElement<HTMLParagraphElement>('#error'),
  report: mustElement<HTMLPreElement>('#report'),
  json: mustElement<HTMLPreElement>('#result-json'),
  previewToggle: mustElement<HTMLInputElement>('#preview-toggle'),
  configHint: mustElement<HTMLSpanElement>('#config-hint'),
}

dom.viewport.style.width = `${BENCH_VIEWPORT.leftWidth + BENCH_VIEWPORT.rightWidth}px`
dom.viewport.style.height = `${BENCH_VIEWPORT.height}px`
dom.leftRail.style.width = `${BENCH_VIEWPORT.leftWidth}px`
dom.leftRail.style.height = `${BENCH_VIEWPORT.height}px`
dom.leftHeader.style.height = `${BENCH_VIEWPORT.headerHeight}px`
dom.canvas.style.width = `${BENCH_VIEWPORT.rightWidth}px`
dom.canvas.style.height = `${BENCH_VIEWPORT.height}px`

const query = parseBenchQuery(window.location.search)
dom.previewToggle.checked = query.previewEnabled
dom.configHint.textContent = `固定：seed=${BENCH_SEED} · 精度=${BENCH_PRECISION} · 依赖=${Math.round(BENCH_DEPENDENCY_DENSITY * 100)}% · 视口 ${BENCH_VIEWPORT.leftWidth}+${BENCH_VIEWPORT.rightWidth}×${BENCH_VIEWPORT.height} · 链长 ${query.chainLength}（上限 ${MAX_CHAIN_LENGTH}） · 帧 warmup=${query.frames.warmup} / scroll=${query.frames.scroll} / pan=${query.frames.pan} / zoom=${query.frames.zoom} · 参数 ?scenario=flat-100k|flat-1m|dense-100k&autorun=0|1&preview=0|1&chain=N&frames=N&warmup=N`

const scenarioButtons = [...document.querySelectorAll<HTMLButtonElement>('button[data-scenario]')]

// ---- 左栏虚拟 DOM：只保留帧快照 rows 窗口节点，节点池复用 ----

interface RowParts {
  label: HTMLSpanElement
  count: HTMLSpanElement
}

const rowParts = new WeakMap<HTMLElement, RowParts>()
const rowPool: HTMLElement[] = []

function createRowNode(): HTMLElement {
  const node = document.createElement('div')
  node.className = 'gantt-row'
  const label = document.createElement('span')
  label.className = 'row-label'
  const count = document.createElement('span')
  count.className = 'row-count'
  node.append(label, count)
  rowParts.set(node, { label, count })
  return node
}

function renderLeftRail(frame: GanttGridFrame): void {
  const rows = frame.rows
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    let node = dom.leftRows.children[i] as HTMLElement | undefined
    if (!node) {
      node = rowPool.pop() ?? createRowNode()
      dom.leftRows.appendChild(node)
    }
    const rowIndexText = String(row.index)
    if (node.dataset.rowId !== row.id || node.dataset.rowIndex !== rowIndexText) {
      node.dataset.rowId = row.id
      node.dataset.rowIndex = rowIndexText
      node.className = `gantt-row ${row.index % 2 === 0 ? 'even' : 'odd'}`
      node.style.paddingLeft = `${10 + row.depth * 14}px`
      const parts = rowParts.get(node)
      if (parts) {
        parts.label.textContent = row.row.label || row.id
        parts.count.textContent = String(row.taskCount)
      }
    }
    node.classList.toggle('tall', row.height > 56)
    node.style.transform = `translateY(${row.y}px)`
    node.style.height = `${row.height}px`
    const visible = row.visible ? '1' : '0'
    if (node.dataset.visible !== visible) node.dataset.visible = visible
  }
  for (let i = dom.leftRows.children.length - 1; i >= rows.length; i--) {
    const extra = dom.leftRows.children[i] as HTMLElement
    extra.remove()
    if (rowPool.length < 64) rowPool.push(extra)
  }
}

function leftRailReset(): void {
  dom.leftRows.replaceChildren()
  rowPool.length = 0
}

function leftRailNodeCount(): number {
  return dom.leftRows.childElementCount
}

// ---- 画布与模拟交互 ----

function prepareCanvas(): CanvasRenderingContext2D {
  const ratio = window.devicePixelRatio || 1
  dom.canvas.width = Math.max(1, Math.round(BENCH_VIEWPORT.rightWidth * ratio))
  dom.canvas.height = Math.max(1, Math.round(BENCH_VIEWPORT.height * ratio))
  const ctx = dom.canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  return ctx
}

const SCROLL_FRACTIONS = [0.62, 0.95, 0.18, 0.77, 0.34, 0.99, 0.05, 0.51, 0.88, 0.26] as const
const POINTER_X = BENCH_VIEWPORT.rightWidth / 2
const POINTER_Y = BENCH_VIEWPORT.height / 2

/** 快速滚动：每帧以 handleWheel 纵向大跳，覆盖全列表不同位置 */
function applyFastScroll(step: number, grid: GanttGrid): ApplyOutcome {
  const max = grid.maxScrollTop
  const fraction = SCROLL_FRACTIONS[step % SCROLL_FRACTIONS.length]!
  let target = Math.round(max * fraction)
  if (target === Math.round(grid.scrollTop)) {
    target = target >= max ? Math.max(0, target - 1) : target + 1
  }
  return {
    handled: grid.handleWheel({ x: POINTER_X, y: POINTER_Y, deltaY: target - grid.scrollTop }),
  }
}

/** 平移：成对反向 handleWheel 横向平移，维持视口在固定时间窗附近往复 */
function applyPan(step: number, grid: GanttGrid): ApplyOutcome {
  const pair = Math.floor(step / 2)
  const magnitude = 120 + ((pair * 47) % 220)
  const direction = step % 2 === 0 ? 1 : -1
  return {
    handled: grid.handleWheel({ x: POINTER_X, y: POINTER_Y, deltaX: direction * magnitude }),
  }
}

/** 锚定缩放：成对同锚点放大/缩小，锚点像素逐对变化，验证缩放前后锚点时间不漂移 */
function applyAnchoredZoom(step: number, grid: GanttGrid): ApplyOutcome {
  const pair = Math.floor(step / 2)
  const anchorX = 100 + ((pair * 137) % (BENCH_VIEWPORT.rightWidth - 200))
  const deltaY = step % 2 === 0 ? -140 : 140
  const range = grid.getViewRange()
  const anchor = { px: anchorX, time: grid.xToTime(anchorX), spanBefore: range.end - range.start }
  const handled = grid.handleWheel({ x: anchorX, y: POINTER_Y, deltaY, ctrlKey: true })
  return { handled, anchor }
}

// ---- 页面状态与运行编排 ----

let running = false
let active: { grid: GanttGrid; offFrame: () => void } | null = null
let currentScenarioId: GanttScenarioId | null = null

const benchGlobal: GanttBenchGlobal = {
  version: 1,
  status: 'idle',
  stage: '待运行',
  scenarioId: null,
  error: null,
  result: null,
  run: async (scenarioId?: string, options?: { preview?: boolean }) => {
    const resolved =
      scenarioId === undefined
        ? (parseScenarioId(new URLSearchParams(window.location.search).get('scenario')) ??
          'flat-100k')
        : parseScenarioId(scenarioId)
    if (!resolved) {
      const message = `未知场景：${String(scenarioId)}`
      benchGlobal.error = message
      dom.error.textContent = message
      setStatus('failed', '失败 · 未知场景')
      return null
    }
    return runScenario(resolved, options?.preview ?? dom.previewToggle.checked)
  },
}
window.__GANTT_BENCH__ = benchGlobal

function setStatus(status: BenchStatus, text: string): void {
  dom.status.dataset.status = status
  document.documentElement.dataset.benchStatus = status
  dom.statusText.textContent = text
  benchGlobal.status = status
}

function setStage(text: string): void {
  dom.stage.textContent = text
  benchGlobal.stage = text
}

function updateControls(): void {
  for (const button of scenarioButtons) button.disabled = running
  dom.previewToggle.disabled = running
}

function nextRaf(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

/** 让状态文案先完成一次渲染再进入同步重活，便于界面识别运行中 */
function yieldToPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

function disposeActive(): void {
  if (!active) return
  const { grid, offFrame } = active
  active = null
  offFrame()
  grid.destroy()
  leftRailReset()
  dom.canvas.width = 0
  dom.canvas.height = 0
}

function syncUrl(scenarioId: GanttScenarioId, previewEnabled: boolean): void {
  const params = new URLSearchParams(window.location.search)
  params.set('scenario', scenarioId)
  params.set('autorun', '1')
  if (previewEnabled) params.delete('preview')
  else params.set('preview', '0')
  const next = `${window.location.pathname}?${params.toString()}${window.location.hash}`
  window.history.replaceState(null, '', next)
}

async function runScenario(
  scenarioId: GanttScenarioId,
  previewEnabled: boolean,
): Promise<GanttBenchResult | null> {
  if (running) return null
  running = true
  currentScenarioId = scenarioId
  updateControls()
  disposeActive()

  const scenarioDef = getGanttScenario(scenarioId)
  benchGlobal.scenarioId = scenarioId
  benchGlobal.result = null
  benchGlobal.error = null
  setStatus('running', `运行中 · ${scenarioDef.label}`)
  setStage('准备运行环境…')
  dom.error.textContent = ''
  dom.report.textContent = '量测运行中…'
  dom.report.dataset.passed = 'false'
  dom.json.textContent = 'null'
  await yieldToPaint()

  const startedAt = new Date()
  const runStart = performance.now()
  const heap = createHeapTracker()
  const alignment = createAlignmentTracker()
  let grid: GanttGrid | null = null
  let offFrame: (() => void) | null = null

  try {
    setStage('生成确定性输入数据…')
    heap.sample('start')
    const genStart = performance.now()
    const generated = generateGanttScenario(scenarioId, query.chainLength)
    const preparedAt = performance.now()
    const dataPrepMs = preparedAt - genStart
    const dependencyDensity = generated.dependencyCount / Math.max(1, generated.tasks.length - 1)
    heap.sample('afterData')

    setStage('初始化调度器与引擎（首屏）…')
    const schedulerStart = performance.now()
    const scheduler = new GanttScheduler({ tasks: generated.tasks, precision: BENCH_PRECISION })
    const schedulerDone = performance.now()
    const schedulerInitMs = schedulerDone - schedulerStart
    generated.tasks = [] // 释放生成阶段原始数组引用；调度器已持有规范化副本
    heap.sample('afterScheduler')

    const gridStart = performance.now()
    const ctx = prepareCanvas()
    leftRailReset()
    const engine = new GanttGrid({
      scheduler,
      view: 'project',
      ctx,
      width: BENCH_VIEWPORT.rightWidth,
      height: BENCH_VIEWPORT.height,
      headerHeight: BENCH_VIEWPORT.headerHeight,
      rowHeight: BENCH_VIEWPORT.rowHeight,
      overscan: BENCH_VIEWPORT.overscan,
      laneHeight: BENCH_VIEWPORT.laneHeight,
      laneGap: BENCH_VIEWPORT.laneGap,
      rowPaddingY: BENCH_VIEWPORT.rowPaddingY,
      viewRange: { start: BENCH_VIEW_START, end: BENCH_VIEW_END },
      editPrecision: BENCH_PRECISION,
      now: () => BENCH_FIXED_NOW,
      eventTarget: dom.canvas,
      keyTarget: window,
      ...(generated.rows ? { rows: generated.rows } : {}),
    })
    grid = engine
    const gridDone = performance.now()
    const gridInitMs = gridDone - gridStart

    const initialFrame = engine.getFrame()
    renderLeftRail(initialFrame)
    const unsubscribe = engine.on('frame', (frame) => {
      renderLeftRail(frame)
    })
    offFrame = unsubscribe
    active = { grid: engine, offFrame: unsubscribe }
    checkFrameStructure(initialFrame, leftRailNodeCount(), alignment)
    checkAlignmentGeometry(engine, initialFrame, dom, alignment)
    const initialLeftNodes = leftRailNodeCount()
    heap.sample('firstFrame')
    const leftDone = performance.now()
    const leftFirstRenderMs = leftDone - gridDone
    const firstScreenMs = leftDone - preparedAt

    await nextRaf()
    const firstPresentedMs = performance.now() - preparedAt

    const frames = query.frames
    const runStream = async (
      stage: string,
      frameCount: number,
      apply: (step: number, activeGrid: GanttGrid) => ApplyOutcome,
    ): Promise<InteractionStreamResult> => {
      setStage(stage)
      await yieldToPaint()
      const stream = await measureInteractionStream(engine, {
        frames: frameCount,
        warmupFrames: frames.warmup,
        apply,
        getLeftNodeCount: leftRailNodeCount,
        onFrameCheck: (frame) => checkFrameStructure(frame, leftRailNodeCount(), alignment),
        onHeapSample: () => heap.sample(),
      })
      checkAlignmentGeometry(engine, engine.getFrame(), dom, alignment)
      return stream
    }

    const scroll = await runStream(
      '测量快速滚动（handleWheel 纵向大跳）…',
      frames.scroll,
      applyFastScroll,
    )
    const pan = await runStream('测量时间轴平移（handleWheel 横向）…', frames.pan, applyPan)
    const zoom = await runStream(
      '测量锚定缩放（handleWheel + Ctrl）…',
      frames.zoom,
      applyAnchoredZoom,
    )

    // 复位到初始视口并同步渲染一帧，验证稳定状态对齐
    engine.setScrollTop(0)
    engine.setTimeRange(BENCH_VIEW_START, BENCH_VIEW_END)
    const resetFrame = engine.render()
    checkFrameStructure(resetFrame, leftRailNodeCount(), alignment)
    checkAlignmentGeometry(engine, resetFrame, dom, alignment)
    heap.sample('afterInteractions')

    let previews: PreviewsResult
    if (previewEnabled) {
      setStage('测量排期预览（局部 + 大规模连锁）…')
      await yieldToPaint()
      const local = measureSchedulePreview(
        scheduler,
        'local',
        generated.localLeaf.id,
        generated.localLeaf.start,
        LOCAL_PREVIEW_SHIFT_MS,
        1,
      )
      heap.sample('afterLocalPreview')
      const chain = measureSchedulePreview(
        scheduler,
        'chain',
        generated.chainHead.id,
        generated.chainHead.start,
        CHAIN_PREVIEW_SHIFT_MS,
        generated.chainLength,
      )
      heap.sample('afterChainPreview')
      previews = { enabled: true, local, chain }
    } else {
      previews = { enabled: false, local: null, chain: null }
    }

    const alignmentSummary = summarizeAlignment(alignment)
    const checks: BenchCheck[] = [
      {
        id: 'first-frame',
        label: '首帧左右均产出且左栏节点数 = 帧窗口行数',
        passed: initialFrame.rows.length > 0 && initialLeftNodes === initialFrame.rows.length,
      },
      {
        id: 'left-window',
        label: '左栏仅渲染帧窗口行（窗口错配 0，左节点错配 0）',
        passed: alignment.windowMismatchFrames === 0 && alignment.leftNodeMismatchFrames === 0,
      },
      {
        id: 'alignment',
        label: '左右行对齐（左栏 DOM 几何与右侧 hitTest 行命中一致）',
        passed: alignmentSummary.ok,
      },
      {
        id: 'streams',
        label: '滚动/平移/缩放均完成连续帧采样且每轮交互触发渲染',
        passed:
          scroll.frames === frames.scroll &&
          pan.frames === frames.pan &&
          zoom.frames === frames.zoom &&
          [scroll, pan, zoom].every(
            (stream) =>
              stream.unhandledFrames === 0 &&
              stream.rafIntervalMs.count > 0 &&
              stream.interactionToFrameMs.count === stream.frames,
          ),
      },
      {
        id: 'anchor-zoom',
        label: '锚定缩放锚点漂移 ≤ 0.01px 且缩放生效',
        passed:
          zoom.anchor !== null &&
          zoom.anchor.checkedFrames === frames.zoom &&
          zoom.anchor.maxDriftPx <= 0.01 &&
          zoom.anchor.spanRatioMin < 1 &&
          zoom.anchor.spanRatioMax > 1,
      },
    ]
    if (previewEnabled) {
      checks.push({
        id: 'preview-local',
        label: '局部排期预览可提交且仅影响自身（受影响数 = 1）',
        passed:
          previews.local !== null && previews.local.canCommit && previews.local.affectedCount === 1,
      })
      checks.push({
        id: 'preview-chain',
        label: '连锁排期预览可提交且传导覆盖整条链（受影响数 = 链长）',
        passed:
          previews.chain !== null &&
          previews.chain.canCommit &&
          previews.chain.affectedCount === generated.chainLength,
      })
    }
    const passed = checks.every((check) => check.passed)
    const finishedAt = new Date()
    heap.sample('finish')
    const result: GanttBenchResult = {
      tool: 'infinitable-gantt-bench',
      version: 1,
      passed,
      scenario: {
        id: scenarioDef.id,
        label: scenarioDef.label,
        mode: scenarioDef.mode,
        taskCount: scenarioDef.taskCount,
        rowCount: generated.rowCount,
        dependencyCount: generated.dependencyCount,
        dependencyDensity,
        chainLength: generated.chainLength,
        chainRequested: query.chainRequested,
        chainClamped:
          query.chainRequested !== null && query.chainRequested !== generated.chainLength,
      },
      config: {
        seed: BENCH_SEED,
        precision: BENCH_PRECISION,
        dependencyDensity: BENCH_DEPENDENCY_DENSITY,
        viewRange: { start: BENCH_VIEW_START, end: BENCH_VIEW_END },
        fixedNow: BENCH_FIXED_NOW,
        viewport: { ...BENCH_VIEWPORT },
        frames: { ...frames },
        previewEnabled,
        chainCap: MAX_CHAIN_LENGTH,
      },
      env: collectBenchEnvironment(),
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: performance.now() - runStart,
      stages: {
        dataPrepMs,
        schedulerInitMs,
        gridInitMs,
        leftFirstRenderMs,
        firstScreenMs,
        firstPresentedMs,
        firstFrame: {
          rows: initialFrame.rows.length,
          leftNodes: initialLeftNodes,
          renderedTasks: initialFrame.stats.renderedTasks,
          visibleTaskCount: initialFrame.stats.visibleTaskCount,
          tier: initialFrame.stats.tier,
          renderedMilestones: initialFrame.stats.renderedMilestones,
          densityBuckets: initialFrame.stats.densityBuckets,
          dependencyCount: initialFrame.stats.dependencyCount,
          tickCount: initialFrame.stats.tickCount,
        },
      },
      interactions: { scroll, pan, zoom },
      alignment: alignmentSummary,
      previews,
      heap: heap.report(),
      checks,
      definitions: BENCH_DEFINITIONS,
    }

    benchGlobal.result = result
    dom.report.textContent = formatGanttReport(result)
    dom.report.dataset.passed = String(passed)
    dom.json.textContent = JSON.stringify(result, null, 2)
    if (passed) {
      benchGlobal.error = null
      setStatus('done', `完成 · ${scenarioDef.label} · 自检通过`)
      setStage(
        `完成：${scenarioDef.taskCount.toLocaleString('en-US')} 任务 · 首屏 ${firstScreenMs.toFixed(1)} ms · 总耗时 ${(performance.now() - runStart).toFixed(0)} ms`,
      )
      dom.error.textContent = ''
    } else {
      const failed = checks.filter((check) => !check.passed).map((check) => check.label)
      benchGlobal.error = failed.join('；')
      setStatus('failed', `失败 · ${scenarioDef.label} · 自检未通过`)
      setStage('量测完成，但自检未通过；详见报告与错误信息')
      dom.error.textContent = `自检未通过：${failed.join('；')}`
    }
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (active) disposeActive()
    else if (grid) {
      try {
        offFrame?.()
        grid.destroy()
      } catch {
        // 清理失败不覆盖原始错误
      }
    }
    leftRailReset()
    dom.canvas.width = 0
    dom.canvas.height = 0
    benchGlobal.result = null
    benchGlobal.error = message
    setStatus('failed', `失败 · ${scenarioDef.label}`)
    setStage('运行失败，详见错误与报告')
    dom.error.textContent = `运行失败：${message}`
    dom.report.textContent = `运行失败：${message}`
    dom.report.dataset.passed = 'false'
    dom.json.textContent = JSON.stringify({ status: 'failed', scenarioId, error: message }, null, 2)
    console.error(error)
    return null
  } finally {
    running = false
    updateControls()
  }
}

for (const button of scenarioButtons) {
  button.addEventListener('click', () => {
    const scenarioId = parseScenarioId(button.dataset.scenario ?? null)
    if (!scenarioId) return
    const previewEnabled = dom.previewToggle.checked
    syncUrl(scenarioId, previewEnabled)
    void benchGlobal.run(scenarioId, { preview: previewEnabled })
  })
}

dom.previewToggle.addEventListener('change', () => {
  if (currentScenarioId) syncUrl(currentScenarioId, dom.previewToggle.checked)
})

if (query.autorun) {
  void benchGlobal.run(query.scenarioId, { preview: query.previewEnabled })
} else {
  currentScenarioId = query.scenarioId
  setStatus('idle', '待运行')
  setStage(`未自动运行（autorun=0）：点击场景按钮，或打开 ?scenario=${query.scenarioId}&autorun=1`)
  dom.report.textContent = '尚未运行。'
  dom.json.textContent = 'null'
}
