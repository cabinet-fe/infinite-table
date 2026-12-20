// 甘特计划演示区：GanttScheduler 真实排期 + GanttGrid 时间轴画布，左侧为自绘 DOM 行面板。
// 左侧只挂载 GanttGridFrame 中的可见 + 缓冲行，y / height / headerHeight / scrollTop 与右侧
// Canvas 同帧共享；行高经 measureLeftRow 回传（项目 WBS 与人员设备卡片使用不同行高，并随
// 视口高度自适应），滚轮转发、展开收起、选中依赖、拖动改期 / Esc / 冲突均经引擎 API 驱动。
// 页面控件面（工具栏 / 反馈条）由 GanttPage 以 shadcn 渲染，经本模块句柄操作。

import { GanttGrid, GanttScheduler, type GanttResource, type GanttTask } from '@infinitable/gantt'

import { resolveDpr } from '../mount'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000

/** 默认时间窗：今天前 6 天 ~ 后 17 天，完整覆盖计划并保留左右呼吸边距 */
export const GANTT_VIEW_BEFORE_DAYS = 6
export const GANTT_VIEW_AFTER_DAYS = 17
const DEFAULT_SPAN_MS = (GANTT_VIEW_BEFORE_DAYS + GANTT_VIEW_AFTER_DAYS) * DAY_MS

export const GANTT_PROJECT_NAME = '滨江智造园一期改造'

const HEADER_HEIGHT = 44
/** 单个任务行高 = 单 lane 自然行高（2 * ROW_PADDING_Y + LANE_HEIGHT），左右文字与任务条同心 */
const TASK_ROW_HEIGHT = 24
const MIN_PHASE_ROW_HEIGHT = 26
const MAX_PHASE_ROW_HEIGHT = 60
const PROJECT_ROW_EXTRA = 4
const MIN_RESOURCE_ROW_HEIGHT = 52
const MAX_RESOURCE_ROW_HEIGHT = 72

/** 与 GanttGrid laneHeight / rowPaddingY 对齐：单 lane 自然行高 = 2*2 + 20 = 24 */
const LANE_HEIGHT = 20
const LANE_GAP = 4
const ROW_PADDING_Y = 2

export type GanttPhaseKey = 'design' | 'procure' | 'build' | 'commission'

interface PhaseDef {
  key: GanttPhaseKey
  label: string
  rowId: string
  fill: string
  progress: string
  border: string
}

const PHASE_KEYS: readonly GanttPhaseKey[] = ['design', 'procure', 'build', 'commission']

const PHASE_LIST: readonly PhaseDef[] = [
  {
    key: 'design',
    label: '规划设计',
    rowId: 'phase-design',
    fill: '#2563eb',
    progress: '#1d4ed8',
    border: '#1e3a8a',
  },
  {
    key: 'procure',
    label: '采购制造',
    rowId: 'phase-procure',
    fill: '#7c3aed',
    progress: '#5b21b6',
    border: '#4c1d95',
  },
  {
    key: 'build',
    label: '现场施工',
    rowId: 'phase-build',
    fill: '#b45309',
    progress: '#92400e',
    border: '#78350f',
  },
  {
    key: 'commission',
    label: '联调验收',
    rowId: 'phase-commission',
    fill: '#0f766e',
    progress: '#115e59',
    border: '#134e4a',
  },
]

const PHASE_BY_KEY = new Map<GanttPhaseKey, PhaseDef>(PHASE_LIST.map((phase) => [phase.key, phase]))

/** 工具栏图例（阶段 → 主色） */
export const GANTT_PHASES: readonly { key: GanttPhaseKey; label: string; color: string }[] =
  PHASE_LIST.map((phase) => ({ key: phase.key, label: phase.label, color: phase.fill }))

interface TaskSeed {
  id: string
  label: string
  phase: GanttPhaseKey
  start: number
  end: number
  progress?: number
  deadline?: number
  milestone?: boolean
  resourceIds?: readonly string[]
  predecessors?: readonly string[]
}

/** 业务任务（day 偏移相对当前 UTC 日 0 点；真实排期由 GanttScheduler 持有与重算） */
const TASK_SEEDS: readonly TaskSeed[] = [
  // 规划设计
  {
    id: 'survey',
    label: '需求调研与现场复测',
    phase: 'design',
    start: -5,
    end: -3,
    progress: 1,
    deadline: -3,
    resourceIds: ['chen-min', 'total-station'],
  },
  {
    id: 'scheme',
    label: '方案设计与评审',
    phase: 'design',
    start: -3,
    end: 1,
    progress: 0.72,
    deadline: 1,
    resourceIds: ['chen-min', 'lin-hao'],
    predecessors: ['survey'],
  },
  {
    id: 'approval',
    label: '报批报建手续',
    phase: 'design',
    start: -1,
    end: 3,
    progress: 0.35,
    deadline: 2,
    resourceIds: ['chen-min'],
  },
  {
    id: 'drawing',
    label: '施工图设计',
    phase: 'design',
    start: -1,
    end: 2,
    progress: 0.6,
    deadline: 2,
    resourceIds: ['lin-hao'],
  },
  // 采购制造
  {
    id: 'bidding',
    label: '设备选型与招标',
    phase: 'procure',
    start: -5,
    end: -1,
    progress: 1,
    deadline: -1,
    resourceIds: ['zhao-lin'],
  },
  {
    id: 'fabrication',
    label: '钢构构件加工',
    phase: 'procure',
    start: -1,
    end: 4,
    progress: 0.55,
    deadline: 4,
    resourceIds: ['zhao-lin', 'cutter'],
    predecessors: ['bidding'],
  },
  {
    id: 'procurement',
    label: '设备采购与进场',
    phase: 'procure',
    start: 2,
    end: 6,
    progress: 0.15,
    deadline: 6,
    resourceIds: ['zhao-lin'],
    predecessors: ['bidding'],
  },
  // 现场施工
  {
    id: 'site-prep',
    label: '临建与场地平整',
    phase: 'build',
    start: -2,
    end: 2,
    progress: 0.85,
    deadline: 2,
    resourceIds: ['wang-qiang', 'excavator'],
  },
  {
    id: 'foundation',
    label: '基坑支护与开挖',
    phase: 'build',
    start: 1,
    end: 5,
    progress: 0.4,
    deadline: 5,
    resourceIds: ['wang-qiang', 'excavator'],
  },
  {
    id: 'steel',
    label: '主体钢结构吊装',
    phase: 'build',
    start: 4,
    end: 8,
    progress: 0,
    deadline: 8,
    resourceIds: ['wang-qiang', 'lin-hao', 'tower-crane'],
    predecessors: ['fabrication'],
  },
  {
    id: 'envelope',
    label: '幕墙与屋面安装',
    phase: 'build',
    start: 8,
    end: 11,
    progress: 0,
    deadline: 11,
    resourceIds: ['wang-qiang', 'tower-crane'],
    predecessors: ['steel'],
  },
  {
    id: 'mep',
    label: '机电管线安装',
    phase: 'build',
    start: 2,
    end: 7,
    progress: 0,
    deadline: 7,
    resourceIds: ['zhou-ning'],
    predecessors: ['drawing'],
  },
  {
    id: 'interior',
    label: '室内装修与精装',
    phase: 'build',
    start: 7,
    end: 11,
    progress: 0,
    deadline: 11,
    resourceIds: ['sun-yue'],
    predecessors: ['mep'],
  },
  // 联调验收
  {
    id: 'commissioning',
    label: '设备单机调试',
    phase: 'commission',
    start: 11,
    end: 13,
    progress: 0,
    deadline: 13,
    resourceIds: ['zhou-ning'],
    predecessors: ['mep'],
  },
  {
    id: 'integration',
    label: '系统联调联试',
    phase: 'commission',
    start: 13,
    end: 15,
    progress: 0,
    deadline: 15,
    resourceIds: ['zhou-ning', 'chen-min'],
    predecessors: ['commissioning'],
  },
  // 里程碑（无工期菱形）
  {
    id: 'm-scheme',
    label: '方案定稿',
    phase: 'design',
    start: 1,
    end: 1,
    milestone: true,
    predecessors: ['scheme'],
  },
  {
    id: 'm-arrival',
    label: '首批构件到场',
    phase: 'procure',
    start: 4,
    end: 4,
    milestone: true,
    predecessors: ['fabrication'],
  },
  {
    id: 'm-acceptance',
    label: '竣工验收',
    phase: 'commission',
    start: 15,
    end: 15,
    milestone: true,
    resourceIds: ['chen-min'],
    predecessors: ['integration'],
  },
]

const TASK_PHASE = new Map<string, GanttPhaseKey>(TASK_SEEDS.map((seed) => [seed.id, seed.phase]))

interface ResourceSeed {
  id: string
  name: string
  role: string
  category: '人员' | '设备'
}

/** 人员与设备共用任务与排期；塔吊禁用冲突策略（拖动重叠即阻塞），其余为提示策略 */
const RESOURCE_SEEDS: readonly ResourceSeed[] = [
  { id: 'chen-min', name: '陈敏', role: '项目经理', category: '人员' },
  { id: 'lin-hao', name: '林浩', role: '结构工程师', category: '人员' },
  { id: 'zhao-lin', name: '赵琳', role: '采购经理', category: '人员' },
  { id: 'wang-qiang', name: '王强', role: '施工主管', category: '人员' },
  { id: 'zhou-ning', name: '周宁', role: '机电工程师', category: '人员' },
  { id: 'sun-yue', name: '孙悦', role: '装饰工程师', category: '人员' },
  { id: 'total-station', name: '全站仪 TS-06', role: '测量设备', category: '设备' },
  { id: 'cutter', name: '数控切割机 CNC-02', role: '加工设备', category: '设备' },
  { id: 'excavator', name: '挖掘机 EX-21', role: '土方设备', category: '设备' },
  { id: 'tower-crane', name: '塔式起重机 TC-01', role: '吊装设备', category: '设备' },
]

export const GANTT_PEOPLE_COUNT = RESOURCE_SEEDS.filter((seed) => seed.category === '人员').length
export const GANTT_EQUIPMENT_COUNT = RESOURCE_SEEDS.length - GANTT_PEOPLE_COUNT
export const GANTT_TASK_COUNT = TASK_SEEDS.length
export const GANTT_RESOURCE_COUNT = RESOURCE_SEEDS.length

const RESOURCE_NAME = new Map<string, string>(RESOURCE_SEEDS.map((seed) => [seed.id, seed.name]))

const RESOURCES: readonly GanttResource[] = RESOURCE_SEEDS.map((seed): GanttResource => ({
  id: seed.id,
  label: seed.name,
  policy: seed.id === 'tower-crane' ? 'forbid' : 'warn',
}))

type ProjectRow = {
  id: string
  label: string
  parentId?: string
  kind: 'project' | 'phase' | 'task'
  phase?: GanttPhaseKey
  taskId?: string
  [key: string]: unknown
}

const PROJECT_ROWS: readonly ProjectRow[] = [
  { id: 'project', label: GANTT_PROJECT_NAME, kind: 'project' },
  ...PHASE_LIST.flatMap((phase) => [
    {
      id: phase.rowId,
      label: phase.label,
      parentId: 'project',
      kind: 'phase' as const,
      phase: phase.key,
    },
    ...TASK_SEEDS.filter((seed) => seed.phase === phase.key).map((seed) => ({
      id: `task-${seed.id}`,
      label: seed.label,
      parentId: phase.rowId,
      kind: 'task' as const,
      phase: seed.phase,
      taskId: seed.id,
    })),
  ]),
]

type RowMeta =
  | { kind: 'project'; title: string; color: string }
  | { kind: 'phase'; title: string; color: string; phase: GanttPhaseKey }
  | { kind: 'task'; title: string; color: string; taskId: string; milestone: boolean }
  | {
      kind: 'resource'
      name: string
      role: string
      category: '人员' | '设备'
      color: string
    }

const ROW_META = new Map<string, RowMeta>()
ROW_META.set('project', { kind: 'project', title: GANTT_PROJECT_NAME, color: '#334155' })
for (const phase of PHASE_LIST) {
  ROW_META.set(phase.rowId, {
    kind: 'phase',
    title: phase.label,
    color: phase.fill,
    phase: phase.key,
  })
}
for (const seed of TASK_SEEDS) {
  const phase = PHASE_BY_KEY.get(seed.phase)
  if (!phase) continue
  ROW_META.set(`task-${seed.id}`, {
    kind: 'task',
    title: seed.label,
    color: phase.fill,
    taskId: seed.id,
    milestone: seed.milestone === true,
  })
}
for (const seed of RESOURCE_SEEDS) {
  ROW_META.set(seed.id, {
    kind: 'resource',
    name: seed.name,
    role: seed.role,
    category: seed.category,
    color: seed.category === '人员' ? '#3b82f6' : '#f59e0b',
  })
}

const GANTT_THEME = {
  background: '#ffffff',
  panel: '#f8fafc',
  border: '#dbe2ea',
  gridLine: '#eef2f6',
  primary: '#2563eb',
  selected: '#1d4ed8',
  hover: '#0284c7',
  today: '#ef4444',
  todayBackground: 'rgba(239, 68, 68, 0.06)',
  deadline: '#7c3aed',
  preview: '#0284c7',
}

const CHEVRON_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'

export type GanttViewMode = 'project' | 'resource'
export type GanttFeedbackTone = 'info' | 'success' | 'warn' | 'danger'

export interface GanttFeedback {
  tone: GanttFeedbackTone
  text: string
}

export interface GanttSelectionInfo {
  label: string
  upstream: number
  downstream: number
}

export interface GanttUiState {
  view: GanttViewMode
  /** 当前时间轴跨度（随缩放 / 滚轮实时变化） */
  spanLabel: string
  selection: GanttSelectionInfo | null
  feedback: GanttFeedback
  dragging: boolean
}

export const GANTT_HINT = '拖动任务条改期 · 拖表头平移 · Ctrl/⌘+滚轮缩放 · Esc 取消'

export const GANTT_INITIAL_UI: GanttUiState = {
  view: 'project',
  spanLabel: formatSpan(DEFAULT_SPAN_MS),
  selection: null,
  feedback: { tone: 'info', text: GANTT_HINT },
  dragging: false,
}

export interface GanttDemo {
  readonly scheduler: GanttScheduler
  readonly grid: GanttGrid
  getState(): GanttUiState
  subscribe(listener: (state: GanttUiState) => void): () => void
  setView(view: GanttViewMode): void
  /** 回到今天并恢复默认完整计划时间窗 */
  showToday(): void
  /** 以时间轴中心为锚点缩放：factor > 1 放大 */
  zoom(factor: number): void
  dispose(): void
}

interface GanttRowLike {
  id: string
  label: string
  parentId?: string
  kind?: unknown
  [key: string]: unknown
}

interface GanttFrameRowLike {
  index: number
  id: string
  depth: number
  row: GanttRowLike
  expandable: boolean
  expanded: boolean
  height: number
  y: number
  visible: boolean
  taskCount: number
}

interface GanttFrameLike {
  view: GanttViewMode
  revision: number
  headerHeight: number
  rows: readonly GanttFrameRowLike[]
  timeline: { start: number; end: number }
}

interface DragConflictLike {
  resourceId: string
  policy: string
}

interface DragChangeLike {
  taskId: string
  before: GanttTask
  after: GanttTask
}

interface ActiveDragPreview {
  taskId: string
  mode: 'move' | 'resize-start' | 'resize-end'
  changes: readonly DragChangeLike[]
  warnings: readonly DragConflictLike[]
  blockedConflicts: readonly DragConflictLike[]
  canCommit: boolean
  message: string | null
  error: string | null
  target: TaskSpanLike | null
}

type TaskSpanLike = { start: number; end: number; milestone?: boolean }
type BadgeTone = 'danger' | 'warning' | 'success'
type GanttFrame = GanttFrameLike
type GanttFrameRow = GanttFrameRowLike

interface RowHandle {
  el: HTMLDivElement
  meta: RowMeta
  sub?: HTMLElement
  badge?: HTMLElement
  progressFill?: HTMLElement
  chevron?: HTMLButtonElement
  count?: HTMLElement
  y: number
  height: number
  parity: number
  expanded: boolean | null
  hovered: boolean
  selected: boolean
  related: boolean
}

interface PhaseStats {
  total: number
  progress: number
  overdue: number
}

interface PlanStats {
  overall: PhaseStats
  phases: ReadonlyMap<GanttPhaseKey, PhaseStats>
}

interface RowMetrics {
  task: number
  phase: number
  project: number
  resource: number
}

function utcDayStart(time: number): number {
  return Math.floor(time / DAY_MS) * DAY_MS
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

function formatDay(time: number): string {
  const date = new Date(time)
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`
}

function formatTaskSpan(task: TaskSpanLike): string {
  if (task.milestone === true || task.start === task.end) return formatDay(task.start)
  return `${formatDay(task.start)}–${formatDay(task.end)}`
}

function formatSpan(ms: number): string {
  const days = ms / DAY_MS
  if (days >= 2) return `${Math.round(days)} 天`
  if (days >= 1) return `${days.toFixed(1)} 天`
  const hours = ms / HOUR_MS
  if (hours >= 1) return `${Math.round(hours)} 小时`
  return `${Math.max(1, Math.round(ms / MINUTE_MS))} 分钟`
}

function isTaskOverdue(task: GanttTask, now: number): boolean {
  if (task.deadline === undefined) return false
  if (task.end > task.deadline) return true
  return now > task.deadline && clamp01(task.progress ?? 0) < 1
}

function hasTaskOverlap(tasks: readonly GanttTask[]): boolean {
  if (tasks.length < 2) return false
  const intervals = tasks
    .map((task) => ({ start: task.start, end: task.end }))
    .sort((left, right) => left.start - right.start)
  const first = intervals[0]
  if (!first) return false
  let maxEnd = first.end
  for (let i = 1; i < intervals.length; i++) {
    const current = intervals[i]
    if (!current) continue
    if (current.start < maxEnd) return true
    if (current.end > maxEnd) maxEnd = current.end
  }
  return false
}

function resolveLeftWidth(totalWidth: number): number {
  if (totalWidth < 560) return Math.max(176, Math.round(totalWidth * 0.42))
  return Math.min(300, Math.max(232, Math.round(totalWidth * 0.26)))
}

function resolveRowMetrics(viewportHeight: number): RowMetrics {
  const body = Math.max(0, viewportHeight - HEADER_HEIGHT)
  const taskRowsHeight = TASK_SEEDS.length * TASK_ROW_HEIGHT
  const groupCount = PHASE_LIST.length + 1
  const phaseRaw = Math.floor((body - taskRowsHeight - PROJECT_ROW_EXTRA) / groupCount)
  const phase = Math.min(MAX_PHASE_ROW_HEIGHT, Math.max(MIN_PHASE_ROW_HEIGHT, phaseRaw))
  const resource = Math.min(
    MAX_RESOURCE_ROW_HEIGHT,
    Math.max(MIN_RESOURCE_ROW_HEIGHT, Math.floor(body / RESOURCE_SEEDS.length)),
  )
  return {
    task: TASK_ROW_HEIGHT,
    phase,
    project: phase + PROJECT_ROW_EXTRA,
    resource,
  }
}

function createTasks(today: number): GanttTask[] {
  return TASK_SEEDS.map((seed) => {
    const task: GanttTask = {
      id: seed.id,
      label: seed.label,
      projectId: `task-${seed.id}`,
      start: today + seed.start * DAY_MS,
      end: today + seed.end * DAY_MS,
    }
    if (seed.progress !== undefined) task.progress = seed.progress
    if (seed.deadline !== undefined) task.deadline = today + seed.deadline * DAY_MS
    if (seed.milestone === true) task.milestone = true
    if (seed.resourceIds) task.resourceIds = [...seed.resourceIds]
    if (seed.predecessors) task.predecessors = [...seed.predecessors]
    return task
  })
}

function makeElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text
}

function setBadge(badge: HTMLElement, text: string, tone?: BadgeTone): void {
  setText(badge, text)
  badge.classList.toggle('is-danger', tone === 'danger')
  badge.classList.toggle('is-warning', tone === 'warning')
  badge.classList.toggle('is-success', tone === 'success')
}

function resourceName(resourceId: string): string {
  return RESOURCE_NAME.get(resourceId) ?? resourceId
}

function describeDragPreview(preview: ActiveDragPreview): GanttFeedback {
  if (preview.error) {
    return { tone: 'danger', text: `无法改期：${preview.error} · Esc 取消` }
  }
  if (!preview.canCommit) {
    const conflict = preview.blockedConflicts[0]
    const detail = conflict
      ? `${resourceName(conflict.resourceId)} 在目标时段已被占用`
      : (preview.message ?? '当前提议不可提交')
    return { tone: 'danger', text: `禁止提交：${detail} · 松开不生效 · Esc 取消` }
  }
  if (preview.changes.length === 0 || !preview.target) {
    return { tone: 'info', text: '位置未变化 · 松开不提交 · Esc 取消' }
  }
  const verb =
    preview.mode === 'move' ? '移动至' : preview.mode === 'resize-start' ? '开始改为' : '结束改为'
  const linked = preview.changes.length > 1 ? ` · 联动 ${preview.changes.length - 1} 项` : ''
  const warning = preview.warnings.length > 0 ? ` · 提示 ${preview.warnings.length} 处资源重叠` : ''
  return {
    tone: preview.warnings.length > 0 ? 'warn' : 'info',
    text: `${verb} ${formatTaskSpan(preview.target)}${linked}${warning} · 松开提交 · Esc 取消`,
  }
}

export function mountGantt(root: HTMLElement): GanttDemo {
  let disposed = false
  const today = utcDayStart(Date.now())
  const scheduler = new GanttScheduler({ tasks: createTasks(today), resources: RESOURCES })

  const split = makeElement('div', 'gantt-split')
  const sidePane = makeElement('div', 'gantt-side')
  const sideHeader = makeElement('div', 'gantt-side-header')
  sideHeader.style.height = `${HEADER_HEIGHT}px`
  const sideTitle = makeElement('span', '', '项目 / 阶段')
  const sideCount = makeElement('span', 'gantt-side-count')
  sideHeader.append(sideTitle, sideCount)
  const sideBody = makeElement('div', 'gantt-side-body')
  sidePane.append(sideHeader, sideBody)

  const timelinePane = makeElement('div', 'gantt-timeline')
  const canvas = makeElement('canvas', 'gantt-canvas')
  timelinePane.appendChild(canvas)
  split.append(sidePane, timelinePane)
  root.appendChild(split)

  let leftWidth = resolveLeftWidth(Math.max(1, Math.floor(root.clientWidth)))
  sidePane.style.width = `${leftWidth}px`
  let timelineWidth = Math.max(1, Math.floor(root.clientWidth) - leftWidth)
  let timelineHeight = Math.max(1, Math.floor(root.clientHeight))
  let pixelRatio = resolveDpr()
  let rowMetrics = resolveRowMetrics(timelineHeight)

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    split.remove()
    throw new Error('当前环境无法创建 Canvas 2D 上下文')
  }

  const resizeCanvas = (): void => {
    canvas.width = Math.max(1, Math.round(timelineWidth * pixelRatio))
    canvas.height = Math.max(1, Math.round(timelineHeight * pixelRatio))
    canvas.style.width = `${timelineWidth}px`
    canvas.style.height = `${timelineHeight}px`
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  }
  resizeCanvas()

  const grid = new GanttGrid({
    scheduler,
    rows: PROJECT_ROWS,
    resources: RESOURCES,
    ctx,
    width: timelineWidth,
    height: timelineHeight,
    headerHeight: HEADER_HEIGHT,
    rowHeight: LANE_HEIGHT,
    laneHeight: LANE_HEIGHT,
    laneGap: LANE_GAP,
    rowPaddingY: ROW_PADDING_Y,
    overscan: 4,
    viewRange: {
      start: today - GANTT_VIEW_BEFORE_DAYS * DAY_MS,
      end: today + GANTT_VIEW_AFTER_DAYS * DAY_MS,
    },
    eventTarget: canvas,
    keyTarget: window,
    theme: GANTT_THEME,
    measureLeftRow: (item: GanttFrameRowLike) => {
      const kind = item.row.kind
      if (kind === 'resource') return rowMetrics.resource
      if (kind === 'project') return rowMetrics.project
      if (kind === 'phase') return rowMetrics.phase
      return rowMetrics.task
    },
    taskStyle: (task: GanttTask, context: { state: string }) => {
      if (context.state !== 'normal' || task.milestone === true) return null
      const phaseKey = TASK_PHASE.get(task.id)
      const phase = phaseKey ? PHASE_BY_KEY.get(phaseKey) : undefined
      if (!phase) return null
      return {
        fill: phase.fill,
        progressFill: phase.progress,
        textColor: '#ffffff',
        borderColor: phase.border,
      }
    },
  })

  const listeners = new Set<(state: GanttUiState) => void>()
  let state: GanttUiState = {
    ...GANTT_INITIAL_UI,
    feedback: { ...GANTT_INITIAL_UI.feedback },
  }
  const rowViews = new Map<string, RowHandle>()
  const hoveredRows = new Set<string>()
  let lastHeaderHeight = HEADER_HEIGHT
  let lastRevision = -1
  let lastView: GanttViewMode | null = null
  let dragActive = false
  let dragMoved = false
  let activeDragTaskId: string | null = null
  let escapeCancel = false

  let statsRevision = -1
  let statsCache: PlanStats | null = null

  function updateState(patch: Partial<GanttUiState>): void {
    let changed = false
    for (const key of Object.keys(patch) as (keyof GanttUiState)[]) {
      const nextValue = patch[key]
      if (nextValue !== undefined && state[key] !== nextValue) {
        changed = true
        break
      }
    }
    if (!changed) return
    state = { ...state, ...patch }
    for (const listener of listeners) listener(state)
  }

  function setFeedback(tone: GanttFeedbackTone, text: string): void {
    if (state.feedback.tone === tone && state.feedback.text === text) return
    updateState({ feedback: { tone, text } })
  }

  function getStats(): PlanStats {
    if (statsCache && statsRevision === scheduler.revision) return statsCache
    type Bucket = { total: number; weighted: number; weight: number; overdue: number }
    const buckets = new Map<GanttPhaseKey, Bucket>()
    let total = 0
    let weighted = 0
    let weight = 0
    let overdue = 0
    const now = Date.now()
    for (const task of scheduler.getTasks()) {
      const phase = TASK_PHASE.get(task.id)
      if (!phase) continue
      const progress = clamp01(task.progress ?? 0)
      const taskWeight = task.milestone === true ? 0 : Math.max(0, task.end - task.start)
      const overdueTask = isTaskOverdue(task, now)
      total++
      weighted += progress * taskWeight
      weight += taskWeight
      if (overdueTask) overdue++
      let bucket = buckets.get(phase)
      if (!bucket) {
        bucket = { total: 0, weighted: 0, weight: 0, overdue: 0 }
        buckets.set(phase, bucket)
      }
      bucket.total++
      bucket.weighted += progress * taskWeight
      bucket.weight += taskWeight
      if (overdueTask) bucket.overdue++
    }
    const phases = new Map<GanttPhaseKey, PhaseStats>()
    for (const phase of PHASE_KEYS) {
      const bucket = buckets.get(phase)
      if (!bucket) continue
      phases.set(phase, {
        total: bucket.total,
        overdue: bucket.overdue,
        progress: bucket.weight > 0 ? bucket.weighted / bucket.weight : 0,
      })
    }
    statsRevision = scheduler.revision
    statsCache = {
      overall: { total, overdue, progress: weight > 0 ? weighted / weight : 0 },
      phases,
    }
    return statsCache
  }

  function updateSideHeader(view: GanttViewMode): void {
    if (view === 'project') {
      sideTitle.textContent = '项目 / 阶段'
      sideCount.textContent = `${PHASE_LIST.length} 阶段 · ${TASK_SEEDS.length} 项`
    } else {
      sideTitle.textContent = '人员与设备'
      sideCount.textContent = `${GANTT_PEOPLE_COUNT} 人 · ${GANTT_EQUIPMENT_COUNT} 设备`
    }
  }

  function createRowHandle(item: GanttFrameRow, meta: RowMeta): RowHandle {
    const el = makeElement('div', 'gantt-row')
    el.dataset.rowId = item.id
    el.dataset.kind = meta.kind
    el.dataset.depth = String(item.depth)
    el.title = meta.kind === 'resource' ? `${meta.name} · ${meta.role}` : meta.title

    const accent = makeElement('span', 'gantt-row-accent')
    accent.style.backgroundColor = meta.color
    el.append(accent)

    const info = makeElement('span', 'gantt-row-info')
    const title = makeElement(
      'span',
      'gantt-row-title',
      meta.kind === 'resource' ? meta.name : meta.title,
    )
    info.append(title)

    if (meta.kind === 'resource') {
      const sub = makeElement('span', 'gantt-row-sub', meta.role)
      info.append(sub)
      const avatar = makeElement('span', 'gantt-row-avatar', meta.name.slice(0, 1))
      if (meta.category === '设备') avatar.classList.add('is-equipment')
      const side = makeElement('span', 'gantt-row-side')
      const tag = makeElement('span', 'gantt-row-tag', meta.category)
      if (meta.category === '设备') tag.classList.add('is-equipment')
      const count = makeElement('span', 'gantt-row-count')
      side.append(tag, count)
      el.append(avatar, info, side)
      return {
        el,
        meta,
        sub,
        count,
        y: Number.NaN,
        height: -1,
        parity: -1,
        expanded: null,
        hovered: false,
        selected: false,
        related: false,
      }
    }

    const badge = makeElement('span', 'gantt-row-badge')
    if (meta.kind === 'task') {
      el.append(info, badge)
      return {
        el,
        meta,
        badge,
        y: Number.NaN,
        height: -1,
        parity: -1,
        expanded: null,
        hovered: false,
        selected: false,
        related: false,
      }
    }

    const chevron = makeElement('button', 'gantt-row-chevron')
    chevron.type = 'button'
    chevron.dataset.action = 'toggle'
    chevron.tabIndex = item.visible ? 0 : -1
    chevron.innerHTML = CHEVRON_SVG
    const progress = makeElement('span', 'gantt-row-progress')
    const progressFill = makeElement('i', '')
    progressFill.style.backgroundColor = meta.kind === 'project' ? '#2563eb' : meta.color
    progress.appendChild(progressFill)
    info.appendChild(progress)
    el.append(chevron, info, badge)
    return {
      el,
      meta,
      badge,
      progressFill,
      chevron,
      y: Number.NaN,
      height: -1,
      parity: -1,
      expanded: null,
      hovered: false,
      selected: false,
      related: false,
    }
  }

  function syncExpanded(
    handle: RowHandle,
    chevron: HTMLButtonElement,
    item: GanttFrameRow,
    title: string,
  ): void {
    const expanded = item.expanded
    if (handle.expanded === expanded) return
    handle.expanded = expanded
    handle.el.classList.toggle('is-expanded', expanded)
    const value = expanded ? 'true' : 'false'
    chevron.setAttribute('aria-expanded', value)
    chevron.setAttribute('aria-label', `${expanded ? '收起' : '展开'}${title}`)
    chevron.title = expanded ? `收起${title}` : `展开${title}`
  }

  function updateRowContent(handle: RowHandle, item: GanttFrameRow): void {
    const { meta, badge, progressFill, chevron, count } = handle
    if (meta.kind === 'resource') {
      const overlap = hasTaskOverlap(grid.getRowTasks(item.id))
      if (count) {
        setText(count, overlap ? `${item.taskCount} 项 · 并行` : `${item.taskCount} 项`)
        count.classList.toggle('is-overlap', overlap)
      }
      return
    }
    if (meta.kind === 'project') {
      const overall = getStats().overall
      const pct = Math.round(overall.progress * 100)
      if (badge) setBadge(badge, `${pct}%`)
      if (progressFill) progressFill.style.width = `${pct}%`
      if (chevron) syncExpanded(handle, chevron, item, meta.title)
      return
    }
    if (meta.kind === 'phase') {
      const stats = getStats().phases.get(meta.phase)
      const pct = Math.round((stats?.progress ?? 0) * 100)
      if (badge) setBadge(badge, `${pct}%`)
      if (progressFill) progressFill.style.width = `${pct}%`
      if (chevron) syncExpanded(handle, chevron, item, meta.title)
      return
    }
    const task = grid.getTask(meta.taskId)
    if (!task) return
    const pct = Math.round(clamp01(task.progress ?? 0) * 100)
    const overdue = isTaskOverdue(task, Date.now())
    const milestone = meta.milestone || task.milestone === true
    let badgeText: string
    let badgeTone: BadgeTone | undefined
    if (overdue) {
      badgeText = '延期'
      badgeTone = 'danger'
    } else if (milestone) {
      badgeText = '里程碑'
      badgeTone = 'warning'
    } else if (pct >= 100) {
      badgeText = '已完成'
      badgeTone = 'success'
    } else if (pct > 0) {
      badgeText = `${pct}%`
    } else {
      badgeText = '待开始'
    }
    if (badge) setBadge(badge, badgeText, badgeTone)
  }

  function rowIdsForTask(task: GanttTask): string[] {
    if (grid.view === 'project') return task.projectId ? [task.projectId] : []
    return [...(task.resourceIds ?? [])]
  }

  function refreshSelectionDecoration(): void {
    const selectedId = grid.selectedTaskId
    const selectedTask = selectedId ? grid.getTask(selectedId) : undefined
    const selectedRows = selectedTask ? new Set(rowIdsForTask(selectedTask)) : null
    let relatedTaskIds: Set<string> | null = null
    if (selectedId && selectedTask) {
      const related = grid.getRelatedTaskIds()
      relatedTaskIds = new Set([...related.upstream, ...related.downstream])
    }
    for (const [rowId, handle] of rowViews) {
      const selected = selectedRows?.has(rowId) === true
      const meta = handle.meta
      const related =
        !selected &&
        relatedTaskIds !== null &&
        meta.kind === 'task' &&
        relatedTaskIds.has(meta.taskId)
      if (handle.selected !== selected) {
        handle.selected = selected
        handle.el.classList.toggle('is-selected', selected)
      }
      if (handle.related !== related) {
        handle.related = related
        handle.el.classList.toggle('is-related', related)
      }
    }
  }

  function applyHoverDecoration(): void {
    for (const [rowId, handle] of rowViews) {
      const hovered = hoveredRows.has(rowId)
      if (handle.hovered === hovered) continue
      handle.hovered = hovered
      handle.el.classList.toggle('is-hovered', hovered)
    }
  }

  function onFrame(frame: GanttFrame): void {
    if (disposed) return
    if (frame.headerHeight !== lastHeaderHeight) {
      lastHeaderHeight = frame.headerHeight
      sideHeader.style.height = `${frame.headerHeight}px`
    }
    const refreshContent = frame.revision !== lastRevision || frame.view !== lastView
    if (frame.view !== lastView) {
      lastView = frame.view
      updateSideHeader(frame.view)
      if (state.view !== frame.view) updateState({ view: frame.view })
    }
    const seen = new Set<string>()
    let created = false
    for (const item of frame.rows) {
      const meta = ROW_META.get(item.id)
      if (!meta) continue
      seen.add(item.id)
      let handle = rowViews.get(item.id)
      const isNew = !handle
      if (!handle) {
        handle = createRowHandle(item, meta)
        rowViews.set(item.id, handle)
        sideBody.appendChild(handle.el)
        created = true
      }
      if (handle.y !== item.y) {
        handle.y = item.y
        handle.el.style.transform = `translate3d(0, ${item.y}px, 0)`
      }
      if (handle.height !== item.height) {
        handle.height = item.height
        handle.el.style.height = `${item.height}px`
      }
      const parity = item.index % 2
      if (handle.parity !== parity) {
        handle.parity = parity
        handle.el.dataset.parity = parity === 0 ? 'even' : 'odd'
      }
      if (handle.chevron) {
        const tabIndex = item.visible ? 0 : -1
        if (handle.chevron.tabIndex !== tabIndex) handle.chevron.tabIndex = tabIndex
        if (handle.expanded !== item.expanded) {
          const rowMeta = handle.meta
          if (rowMeta.kind === 'project' || rowMeta.kind === 'phase') {
            syncExpanded(handle, handle.chevron, item, rowMeta.title)
          }
        }
      }
      if (refreshContent || isNew) updateRowContent(handle, item)
    }
    for (const [rowId, handle] of rowViews) {
      if (seen.has(rowId)) continue
      handle.el.remove()
      rowViews.delete(rowId)
    }
    if (refreshContent || created) {
      refreshSelectionDecoration()
      applyHoverDecoration()
    }
    lastRevision = frame.revision
    const spanLabel = formatSpan(frame.timeline.end - frame.timeline.start)
    if (spanLabel !== state.spanLabel) updateState({ spanLabel })
  }

  function onSelection(taskId: string | null): void {
    if (disposed) return
    refreshSelectionDecoration()
    if (!taskId) {
      updateState({ selection: null })
      return
    }
    const task = grid.getTask(taskId)
    if (!task) {
      updateState({ selection: null })
      return
    }
    const related = grid.getRelatedTaskIds()
    updateState({
      selection: {
        label: task.label,
        upstream: related.upstream.length,
        downstream: related.downstream.length,
      },
    })
  }

  function onHover(taskId: string | null): void {
    if (disposed) return
    hoveredRows.clear()
    if (taskId !== null) {
      const task = grid.getTask(taskId)
      if (task) {
        for (const rowId of rowIdsForTask(task)) hoveredRows.add(rowId)
      }
    }
    applyHoverDecoration()
  }

  function onDragPreview(preview: ActiveDragPreview | null): void {
    if (disposed) return
    if (preview) {
      dragActive = true
      activeDragTaskId = preview.taskId
      if (preview.changes.length > 0 || !preview.canCommit || preview.error !== null) {
        dragMoved = true
      }
      if (dragMoved) {
        const next = describeDragPreview(preview)
        setFeedback(next.tone, next.text)
      }
      if (!state.dragging) updateState({ dragging: true })
      return
    }
    const wasDragging = dragActive
    const wasMoved = dragMoved
    const wasEscape = escapeCancel
    dragActive = false
    dragMoved = false
    escapeCancel = false
    if (state.dragging) updateState({ dragging: false })
    if (wasDragging && (wasMoved || wasEscape)) {
      setFeedback('info', wasEscape ? '已取消拖动（Esc）· 计划保持原样' : '拖动结束 · 未产生变更')
    }
  }

  function onCommit(changes: readonly { taskId: string; after: GanttTask }[]): void {
    if (disposed) return
    const primary = changes.find((change) => change.taskId === activeDragTaskId) ?? changes[0]
    activeDragTaskId = null
    dragMoved = false
    if (!primary) {
      setFeedback('success', '已提交排期调整')
      return
    }
    const linked = changes.length > 1 ? ` · 联动 ${changes.length - 1} 项` : ''
    setFeedback(
      'success',
      `已改期并提交：${primary.after.label} → ${formatTaskSpan(primary.after)}${linked}`,
    )
  }

  function setView(next: GanttViewMode): void {
    if (disposed || grid.view === next) return
    grid.setView(next)
    grid.render()
    setFeedback(
      'info',
      next === 'project'
        ? '已切换为按项目视图（项目 / 阶段 / 任务）'
        : '已切换为人员与设备视图（同一计划共用任务与排期）',
    )
  }

  function showToday(): void {
    if (disposed) return
    const dayStart = utcDayStart(Date.now())
    grid.setTimeRange(
      dayStart - GANTT_VIEW_BEFORE_DAYS * DAY_MS,
      dayStart + GANTT_VIEW_AFTER_DAYS * DAY_MS,
    )
    grid.render()
    setFeedback(
      'info',
      `已回到今天 · 显示 ${GANTT_VIEW_BEFORE_DAYS + GANTT_VIEW_AFTER_DAYS} 天完整计划`,
    )
  }

  function zoom(factor: number): void {
    if (disposed || !Number.isFinite(factor) || factor <= 0) return
    const before = grid.getViewRange()
    grid.zoomAt(grid.width / 2, factor)
    const after = grid.getViewRange()
    grid.render()
    if (Math.abs(after.end - after.start - (before.end - before.start)) < 1) {
      setFeedback(
        'warn',
        factor > 1 ? '已达最大缩放（最小时间跨度 1 分钟）' : '已达最小缩放（最大时间跨度 10 年）',
      )
      return
    }
    setFeedback(
      'info',
      `时间轴已${factor > 1 ? '放大' : '缩小'} · 当前 ${formatSpan(after.end - after.start)}`,
    )
  }

  const onSideClick = (event: MouseEvent): void => {
    if (disposed || !(event.target instanceof Element)) return
    const rowEl = event.target.closest<HTMLElement>('[data-row-id]')
    if (!rowEl || !sideBody.contains(rowEl)) return
    const rowId = rowEl.dataset.rowId
    if (!rowId) return
    if (event.target.closest('[data-action="toggle"]')) {
      grid.toggleExpanded(rowId)
      return
    }
    const first = grid.getRowTasks(rowId)[0]
    if (!first) {
      grid.toggleExpanded(rowId)
      return
    }
    grid.selectTask(grid.selectedTaskId === first.id ? null : first.id)
  }

  const onSideWheel = (event: WheelEvent): void => {
    if (disposed) return
    const rect = sidePane.getBoundingClientRect()
    const handled = grid.handleWheel({
      x: event.ctrlKey || event.metaKey ? grid.width / 2 : 0,
      y: event.clientY - rect.top,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
    })
    if (handled) event.preventDefault()
  }

  const onKeyDownCapture = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && grid.getDragPreview() !== null) escapeCancel = true
  }

  sideBody.addEventListener('click', onSideClick)
  sidePane.addEventListener('wheel', onSideWheel, { passive: false })
  window.addEventListener('keydown', onKeyDownCapture, true)

  const unsubscribers = [
    grid.on('frame', onFrame),
    grid.on('selection', onSelection),
    grid.on('hover', onHover),
    grid.on('dragpreview', onDragPreview),
    grid.on('commit', onCommit),
  ]

  const applySize = (): void => {
    if (disposed) return
    const totalWidth = Math.max(1, Math.floor(root.clientWidth))
    const totalHeight = Math.max(1, Math.floor(root.clientHeight))
    const nextLeftWidth = resolveLeftWidth(totalWidth)
    if (nextLeftWidth !== leftWidth) {
      leftWidth = nextLeftWidth
      sidePane.style.width = `${leftWidth}px`
    }
    const nextWidth = Math.max(1, totalWidth - leftWidth)
    const nextHeight = totalHeight
    const nextDpr = resolveDpr()
    if (nextWidth === timelineWidth && nextHeight === timelineHeight && nextDpr === pixelRatio) {
      return
    }
    timelineWidth = nextWidth
    timelineHeight = nextHeight
    pixelRatio = nextDpr
    rowMetrics = resolveRowMetrics(timelineHeight)
    resizeCanvas()
    if (grid.width !== timelineWidth || grid.height !== timelineHeight) {
      grid.setViewportSize({ width: timelineWidth, height: timelineHeight })
    } else {
      grid.requestRender()
    }
  }

  const resizeObserver = new ResizeObserver(() => applySize())
  resizeObserver.observe(root)
  window.addEventListener('resize', applySize)

  updateSideHeader(grid.view)
  onFrame(grid.getFrame())

  function getState(): GanttUiState {
    return state
  }

  function subscribe(listener: (state: GanttUiState) => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    resizeObserver.disconnect()
    window.removeEventListener('resize', applySize)
    window.removeEventListener('keydown', onKeyDownCapture, true)
    sideBody.removeEventListener('click', onSideClick)
    sidePane.removeEventListener('wheel', onSideWheel)
    for (const unsubscribe of unsubscribers) unsubscribe()
    unsubscribers.length = 0
    grid.destroy()
    rowViews.clear()
    hoveredRows.clear()
    listeners.clear()
    split.remove()
  }

  return { scheduler, grid, getState, subscribe, setView, showToday, zoom, dispose }
}
