// 甘特量测场景：固定种子/时间/视口/精度/依赖密度，确定性生成调度器输入与预览目标。
// 仅产出可结构化传给 GanttScheduler 的任务数据，不依赖引擎与 DOM，便于 headless 冒烟。

export const DAY_MS = 24 * 60 * 60 * 1000
export const HOUR_MS = 60 * 60 * 1000
export const BENCH_SEED = 20260101
export const BENCH_PRECISION = 'hour' as const
export const BENCH_DEPENDENCY_DENSITY = 0.2
/** 固定视口时间窗：2026-01-01T00:00:00Z ~ 2026-04-01T00:00:00Z（90 天） */
export const BENCH_VIEW_START = Date.UTC(2026, 0, 1)
export const BENCH_VIEW_END = Date.UTC(2026, 3, 1)
/** 固定“今天”，保证今天线与自适应刻度可复现 */
export const BENCH_FIXED_NOW = Date.UTC(2026, 1, 15, 12, 0, 0)
export const DEFAULT_CHAIN_LENGTH = 2048
/** 连锁预览与数据链的长度上限，避免百万任务全链克隆导致内存不足 */
export const MAX_CHAIN_LENGTH = 4096
export const LOCAL_PREVIEW_SHIFT_MS = DAY_MS
export const CHAIN_PREVIEW_SHIFT_MS = 2 * HOUR_MS

export const BENCH_VIEWPORT = {
  leftWidth: 280,
  rightWidth: 960,
  height: 600,
  headerHeight: 44,
  rowHeight: 32,
  overscan: 2,
  laneHeight: 24,
  laneGap: 4,
  rowPaddingY: 4,
} as const

export const DEFAULT_FRAMES = {
  warmup: 24,
  scroll: 180,
  pan: 100,
  zoom: 100,
} as const

const DENSE_HOUR_SLOTS = (BENCH_VIEW_END - BENCH_VIEW_START) / HOUR_MS
const DENSE_SLOT_STRIDE = 1439
const UNIT = 4294967296

export type GanttScenarioId = 'flat-100k' | 'flat-1m' | 'dense-100k'
export type GanttScenarioMode = 'flat' | 'dense'

export interface GanttScenarioDef {
  id: GanttScenarioId
  label: string
  mode: GanttScenarioMode
  taskCount: number
  description: string
}

export const GANTT_SCENARIOS: readonly GanttScenarioDef[] = [
  {
    id: 'flat-100k',
    label: '10 万任务 · 扁平行',
    mode: 'flat',
    taskCount: 100_000,
    description: '每任务独占一行（10 万平铺虚拟行），验证快速滚动、平移与锚定缩放',
  },
  {
    id: 'flat-1m',
    label: '100 万任务 · 扁平行',
    mode: 'flat',
    taskCount: 1_000_000,
    description: '每任务独占一行（100 万平铺虚拟行），仅在显式选择该场景时构建',
  },
  {
    id: 'dense-100k',
    label: '10 万任务 · 单行密集',
    mode: 'dense',
    taskCount: 100_000,
    description: '单行 10 万密集任务，时间轴按像素桶聚合绘制',
  },
]

const SCENARIO_BY_ID = new Map(GANTT_SCENARIOS.map((scenario) => [scenario.id, scenario]))
const SCENARIO_ALIASES = new Map<string, GanttScenarioId>([
  ['100k', 'flat-100k'],
  ['100000', 'flat-100k'],
  ['flat', 'flat-100k'],
  ['1m', 'flat-1m'],
  ['1000k', 'flat-1m'],
  ['1000000', 'flat-1m'],
  ['million', 'flat-1m'],
  ['dense', 'dense-100k'],
  ['single-row', 'dense-100k'],
])

export function getGanttScenario(id: GanttScenarioId): GanttScenarioDef {
  const scenario = SCENARIO_BY_ID.get(id)
  if (!scenario) throw new RangeError(`未知甘特场景：${id}`)
  return scenario
}

export function parseScenarioId(raw: string | null | undefined): GanttScenarioId | null {
  if (raw === null || raw === undefined) return null
  const normalized = raw.trim().toLowerCase()
  const direct = GANTT_SCENARIOS.find((scenario) => scenario.id === normalized)
  if (direct) return direct.id
  return SCENARIO_ALIASES.get(normalized) ?? null
}

export interface BenchGanttTask {
  id: string
  label: string
  projectId: string
  start: number
  end: number
  predecessors?: string[]
}

export interface BenchGanttRow {
  id: string
  label: string
  [key: string]: unknown
}

export interface BenchPreviewTarget {
  id: string
  start: number
  end: number
}

export interface GeneratedGanttScenario {
  scenario: GanttScenarioDef
  tasks: BenchGanttTask[]
  /** 仅密集单行场景提供显式行；平铺场景由引擎按 projectId 自动派生行 */
  rows: BenchGanttRow[] | undefined
  dependencyCount: number
  chainLength: number
  chainStartIndex: number
  localIndex: number
  chainHead: BenchPreviewTarget
  localLeaf: BenchPreviewTarget
  rowCount: number
}

export interface BenchQuery {
  scenarioId: GanttScenarioId
  autorun: boolean
  previewEnabled: boolean
  chainRequested: number | null
  chainLength: number
  frames: { warmup: number; scroll: number; pan: number; zoom: number }
}

export function clampChainLength(requested: number): number {
  if (!Number.isFinite(requested)) return DEFAULT_CHAIN_LENGTH
  return Math.min(MAX_CHAIN_LENGTH, Math.max(2, Math.floor(requested)))
}

function parseFlag(raw: string | null, fallback: boolean): boolean {
  if (raw === null) return fallback
  const value = raw.trim().toLowerCase()
  if (value === '0' || value === 'false' || value === 'off' || value === 'no') return false
  if (value === '1' || value === 'true' || value === 'on' || value === 'yes') return true
  return fallback
}

function parseIntInRange(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function parseBenchQuery(search: string): BenchQuery {
  const params = new URLSearchParams(search)
  const scenarioId = parseScenarioId(params.get('scenario')) ?? 'flat-100k'
  const rawChain = params.get('chain')
  let chainRequested: number | null = null
  if (rawChain !== null && rawChain.trim() !== '') {
    const parsed = Number(rawChain)
    if (Number.isFinite(parsed)) chainRequested = Math.floor(parsed)
  }
  const chainLength = clampChainLength(chainRequested ?? DEFAULT_CHAIN_LENGTH)
  const warmup = parseIntInRange(params.get('warmup'), DEFAULT_FRAMES.warmup, 0, 120)
  const rawFrames = params.get('frames')
  const framesOf = (fallback: number): number => parseIntInRange(rawFrames, fallback, 10, 600)
  return {
    scenarioId,
    autorun: parseFlag(params.get('autorun'), true),
    previewEnabled: parseFlag(params.get('preview'), true),
    chainRequested,
    chainLength,
    frames: {
      warmup,
      scroll: framesOf(DEFAULT_FRAMES.scroll),
      pan: framesOf(DEFAULT_FRAMES.pan),
      zoom: framesOf(DEFAULT_FRAMES.zoom),
    },
  }
}

function hash32(value: number): number {
  let x = value >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}

function taskId(index: number): string {
  return `T${String(index).padStart(7, '0')}`
}

/**
 * 确定性数据布局：
 * - 前 total - chainLength 个为普通任务（平铺场景一行一任务；密集场景全部落在同一行）；
 * - 末尾 chainLength 个为独立依赖链（每项前置为链内前一项，按小时连续排布），不与普通任务相连；
 * - 普通任务按索引升序、以固定种子的哈希决定 20% 依赖（只指向前序普通任务）；
 * - 局部预览目标 localIndex 位于普通任务末尾，既无前置也不被任何任务引用。
 */
export function generateGanttScenario(
  scenarioId: GanttScenarioId,
  requestedChainLength: number = DEFAULT_CHAIN_LENGTH,
): GeneratedGanttScenario {
  const scenario = getGanttScenario(scenarioId)
  const total = scenario.taskCount
  const chainLength = Math.min(total, clampChainLength(requestedChainLength))
  const chainStartIndex = total - chainLength
  const localIndex = chainStartIndex - 1
  const dense = scenario.mode === 'dense'
  const denseRowId = 'dense'

  const tasks: BenchGanttTask[] = []
  let dependencyCount = 0

  for (let i = 0; i < total; i++) {
    const id = taskId(i)
    if (i >= chainStartIndex) {
      const chainIndex = i - chainStartIndex
      const start = BENCH_VIEW_START + chainIndex * HOUR_MS
      const task: BenchGanttTask = {
        id,
        label: id,
        projectId: dense ? denseRowId : id,
        start,
        end: start + HOUR_MS,
      }
      if (chainIndex > 0) {
        task.predecessors = [taskId(i - 1)]
        dependencyCount++
      }
      tasks.push(task)
      continue
    }

    let start: number
    let end: number
    if (dense) {
      const slot = (i * DENSE_SLOT_STRIDE) % DENSE_HOUR_SLOTS
      start = BENCH_VIEW_START + slot * HOUR_MS
      end = start + HOUR_MS
    } else {
      const hStart = hash32(i + BENCH_SEED)
      const dayOffset = hStart % 85
      const hourOffset = (hStart >>> 8) % 24
      const durationDays = 1 + ((hStart >>> 16) % 3)
      start = BENCH_VIEW_START + dayOffset * DAY_MS + hourOffset * HOUR_MS
      end = start + durationDays * DAY_MS
    }

    const task: BenchGanttTask = {
      id,
      label: id,
      projectId: dense ? denseRowId : id,
      start,
      end,
    }
    if (i > 0 && i < localIndex) {
      const hPred = hash32((i + BENCH_SEED) ^ 0x9e3779b9)
      if (hPred / UNIT < BENCH_DEPENDENCY_DENSITY) {
        const predecessorIndex = hash32((i + BENCH_SEED) ^ 0x85ebca6b) % i
        task.predecessors = [taskId(predecessorIndex)]
        dependencyCount++
      }
    }
    tasks.push(task)
  }

  const chainHeadTask = tasks[chainStartIndex]!
  const localLeafTask = tasks[localIndex]!
  return {
    scenario,
    tasks,
    rows: dense ? [{ id: denseRowId, label: '密集单行' }] : undefined,
    dependencyCount,
    chainLength,
    chainStartIndex,
    localIndex,
    chainHead: { id: chainHeadTask.id, start: chainHeadTask.start, end: chainHeadTask.end },
    localLeaf: { id: localLeafTask.id, start: localLeafTask.start, end: localLeafTask.end },
    rowCount: dense ? 1 : total,
  }
}
