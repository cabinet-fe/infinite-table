/**
 * 甘特排期核心类型。
 *
 * 统一时间约定：
 * - 所有时间点均为 UTC epoch 毫秒，时间区间一律为半开区间 [start, end)。
 * - 日历中的日期为 UTC 日期 YYYY-MM-DD，当日 00:00 即该日 UTC 零点。
 * - precision 只控制排期对齐精度与编辑锚点吸附，独立于界面显示精度。
 */
import type { TimeRange, WorkingCalendar } from './calendar.js'

/** 时间精度：自然日（UTC 0 点）、小时或分钟 */
export type TimePrecision = 'day' | 'hour' | 'minute'

/** 各精度对应的毫秒步长 */
export const TIME_PRECISION_MS = {
  day: 24 * 60 * 60 * 1000,
  hour: 60 * 60 * 1000,
  minute: 60 * 1000,
} as const satisfies Record<TimePrecision, number>

/** 资源冲突策略：提示（默认，可提交）、禁止（不可提交）、自动避让（推迟被占用任务并传导下游） */
export type ConflictPolicy = 'warn' | 'forbid' | 'avoid'

/** 自动调整间隔策略：minimal 最小调整（默认，可利用原有缓冲）；preserve 保持任务间原间隔 */
export type GapMode = 'minimal' | 'preserve'

/** 甘特任务：基准数据，调度器不会修改传入对象 */
export interface GanttTask {
  id: string
  label: string
  /** 项目分组/项目行标识 */
  projectId?: string
  /** 开始时间（UTC 毫秒，含） */
  start: number
  /** 结束时间（UTC 毫秒，不含） */
  end: number
  /**
   * 实际工作分段（UTC 毫秒半开区间，按时间升序、互不重叠）。
   * 缺省时按连续区间 [start, end) 计算；可中断任务排期后保留各实际分段，
   * 冲突检测只检查这些分段。
   */
  segments?: readonly TimeRange[]
  /** 完成进度 0–1 */
  progress?: number
  /** 截止时间（UTC 毫秒） */
  deadline?: number
  /** 是否为零工期里程碑（允许 start === end） */
  milestone?: boolean
  /** 分配的多个资源 id */
  resourceIds?: readonly string[]
  /** 中断策略：默认 false 连续执行；true 允许被不可用时段打断 */
  interruptible?: boolean
  /** 完成到开始（FS）前置任务 id */
  predecessors?: readonly string[]
}

/** 甘特资源 */
export interface GanttResource {
  id: string
  label?: string
  /** 冲突策略，缺省为 warn */
  policy?: ConflictPolicy
  /** 资源独立日历，与全局日历取共同可用交集 */
  calendar?: WorkingCalendar
}

/** 调度器构造选项 */
export interface GanttSchedulerOptions {
  tasks: readonly GanttTask[]
  resources?: readonly GanttResource[]
  /** 全局工作日历；与每个任务所分配资源的日历取交集；为空时按自然时间（24/7） */
  calendars?: readonly WorkingCalendar[]
  /** 排期对齐精度，默认 'day'（自然日） */
  precision?: TimePrecision
  /** 自动调整默认间隔策略，默认 'minimal' */
  gapMode?: GapMode
  /** 有限搜索范围（毫秒），默认 MAX_SEARCH_MS（10 年）；实际不超过日历内置上限 */
  searchRangeMs?: number
}

/**
 * 用户编辑提议：
 * - 仅 start：移动任务，保留工时与中断策略，按日历从新起点排入；
 * - 仅 end：保持 start，按新 end 换算工期；
 * - 仅 duration：保持 start，设置新工期；
 * - start + end：设置新首尾并换算工期；
 * - start + duration：设置新起点与工期；
 * - end 与 duration 不能同时提供。
 */
export interface TaskEdit {
  taskId: string
  start?: number
  end?: number
  duration?: number
  /** 本次调整的间隔策略，覆盖调度器默认值 */
  gapMode?: GapMode
}

/** 精确冲突区间：同一资源上两个任务实际工作分段的交集 */
export interface ScheduleConflict {
  taskId: string
  otherTaskId: string
  resourceId: string
  policy: ConflictPolicy
  /** UTC 毫秒半开冲突区间 */
  range: TimeRange
}

/** 阻塞原因 */
export type ScheduleBlockReason =
  | {
      code: 'dependency-cycle'
      taskIds: readonly string[]
      message: string
    }
  | {
      code: 'predecessor-constraint'
      taskId: string
      predecessorId: string
      predecessorEnd: number
      taskStart: number
      message: string
    }
  | {
      code: 'forbid-conflict'
      conflicts: readonly ScheduleConflict[]
      message: string
    }
  | {
      code: 'no-feasible-time'
      taskId: string
      duration: number
      earliestStart: number
      searchEnd: number
      message: string
    }
  | {
      code: 'propagation-limit'
      taskIds: readonly string[]
      message: string
    }

/** 单个任务的差量变更，before/after 均为深拷贝快照 */
export interface TaskChange {
  taskId: string
  before: GanttTask
  after: GanttTask
}

/** 编辑提议的差量预览；只有 canCommit 为 true 时才能提交 */
export interface SchedulePreview {
  taskId: string
  revision: number
  changes: readonly TaskChange[]
  /** 所有当前保留在受影响任务上的冲突（含提示与阻塞） */
  conflicts: readonly ScheduleConflict[]
  /** 提示策略（warn）冲突，不阻塞提交 */
  warnings: readonly ScheduleConflict[]
  /** 阻塞策略（forbid 或未解决的 avoid）冲突 */
  blockedConflicts: readonly ScheduleConflict[]
  canCommit: boolean
  reasons: readonly ScheduleBlockReason[]
}
