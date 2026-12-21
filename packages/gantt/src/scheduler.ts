import { MAX_SEARCH_MS, scheduleWork, workingDuration } from './calendar.js'
import type { RangeCalendar, TimeRange, WorkingCalendar } from './calendar.js'
import {
  TIME_PRECISION_MS,
  type ConflictPolicy,
  type GapMode,
  type GanttSchedulerOptions,
  type GanttTask,
  type ScheduleBlockReason,
  type ScheduleConflict,
  type SchedulePreview,
  type TaskChange,
  type TaskEdit,
} from './types.js'

interface ResolvedResource {
  id: string
  policy: ConflictPolicy
  calendar?: WorkingCalendar
}

interface PreviewEntry {
  revision: number
  canCommit: boolean
  changes: readonly { taskId: string; before: GanttTask; after: GanttTask }[]
}

const EMPTY_IDS: readonly string[] = []

/** 同包内部只读数据视图；不经 src/index.ts 导出，禁止修改其中数组与 Map */
export interface GanttSchedulerData {
  /** 当前稳定规范化任务数组（提交时原位替换元素） */
  readonly tasks: readonly GanttTask[]
  /** 任务 id 到 tasks 下标的稳定索引 */
  readonly taskIndex: ReadonlyMap<string, number>
  /** 稀疏后继表：只包含存在后继任务的前置 id */
  readonly successors: ReadonlyMap<string, readonly string[]>
  /** 所有任务都满足 (projectId ?? id) === id，可复用自动扁平项目视图 */
  readonly flatProject: boolean
  /** 全局工作日历（供画布绘制非工作日底纹） */
  readonly calendars: readonly WorkingCalendar[]
}

const schedulerData = new WeakMap<GanttScheduler, GanttSchedulerData>()

/** 读取排期器内部只读数据，供同包 GanttGrid 共享，不构成公开 API */
export function getGanttSchedulerData(scheduler: GanttScheduler): GanttSchedulerData {
  const data = schedulerData.get(scheduler)
  if (!data) throw new TypeError('只能读取 GanttScheduler 实例的内部数据')
  return data
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} 必须是有限数字`)
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function iso(time: number): string {
  return new Date(time).toISOString()
}

function cloneTask(task: GanttTask): GanttTask {
  const copy: GanttTask = { ...task }
  if (task.segments) copy.segments = task.segments.map((segment) => ({ ...segment }))
  if (task.resourceIds) copy.resourceIds = [...task.resourceIds]
  if (task.predecessors) copy.predecessors = [...task.predecessors]
  return copy
}

function uniqueIds(values: readonly string[], message: string): string[] {
  const unique: string[] = []
  const seen = values.length === 0 || values.length === 1 ? undefined : new Set<string>()
  for (const value of values) {
    if (typeof value !== 'string' || value.length === 0) throw new RangeError(message)
    if (seen) {
      if (seen.has(value)) continue
      seen.add(value)
    }
    unique.push(value)
  }
  return unique
}

function normalizeTask(raw: GanttTask): GanttTask {
  if (!raw || typeof raw !== 'object') throw new RangeError('任务必须是对象')
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new RangeError('任务 id 必须是非空字符串')
  }
  if (typeof raw.label !== 'string') throw new RangeError(`任务 ${raw.id} 的 label 必须是字符串`)
  assertFinite(raw.start, `任务 ${raw.id} 的 start`)
  assertFinite(raw.end, `任务 ${raw.id} 的 end`)
  if (raw.start > raw.end) throw new RangeError(`任务 ${raw.id} 的 start 不能晚于 end`)
  if (raw.start === raw.end && !raw.milestone) {
    throw new RangeError(`任务 ${raw.id} 非里程碑任务必须满足 start < end`)
  }
  if (raw.progress !== undefined) {
    assertFinite(raw.progress, `任务 ${raw.id} 的 progress`)
    if (raw.progress < 0 || raw.progress > 1) {
      throw new RangeError(`任务 ${raw.id} 的 progress 必须在 0–1 之间`)
    }
  }
  if (raw.deadline !== undefined) assertFinite(raw.deadline, `任务 ${raw.id} 的 deadline`)

  const normalized: GanttTask = { ...raw }

  if (raw.segments && raw.segments.length > 0) {
    const segments: TimeRange[] = raw.segments.map((segment, index) => {
      assertFinite(segment.start, `任务 ${raw.id} segments[${index}].start`)
      assertFinite(segment.end, `任务 ${raw.id} segments[${index}].end`)
      if (segment.start >= segment.end) {
        throw new RangeError(`任务 ${raw.id} 的 segments[${index}] 必须满足 start < end`)
      }
      return { start: segment.start, end: segment.end }
    })
    segments.sort((a, b) => a.start - b.start || a.end - b.end)
    for (let i = 1; i < segments.length; i++) {
      const previous = segments[i - 1]!
      const current = segments[i]!
      if (previous.end > current.start) {
        throw new RangeError(`任务 ${raw.id} 的 segments 不能重叠`)
      }
    }
    const first = segments[0]!
    const last = segments[segments.length - 1]!
    if (first.start !== raw.start || last.end !== raw.end) {
      throw new RangeError(`任务 ${raw.id} 的 segments 必须覆盖任务首尾`)
    }
    normalized.segments = segments
  } else if ('segments' in normalized) {
    delete normalized.segments
  }

  if (raw.resourceIds) {
    normalized.resourceIds = uniqueIds(
      raw.resourceIds,
      `任务 ${raw.id} 的 resourceIds 必须是非空字符串`,
    )
  }
  if (raw.predecessors) {
    normalized.predecessors = uniqueIds(
      raw.predecessors,
      `任务 ${raw.id} 的 predecessors 必须是非空字符串`,
    )
  }
  return normalized
}

function effectiveSegments(task: GanttTask): TimeRange[] {
  if (task.segments && task.segments.length > 0) {
    return task.segments.filter((segment) => segment.end > segment.start)
  }
  return task.end > task.start ? [{ start: task.start, end: task.end }] : []
}

function workDuration(task: GanttTask): number {
  if (task.segments && task.segments.length > 0) {
    let total = 0
    for (const segment of task.segments) total += Math.max(0, segment.end - segment.start)
    return total
  }
  return Math.max(0, task.end - task.start)
}

function sameSegments(a: readonly TimeRange[], b: readonly TimeRange[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!
    const right = b[i]!
    if (left.start !== right.start || left.end !== right.end) return false
  }
  return true
}

function clipSegments(segments: readonly TimeRange[], start: number, end: number): TimeRange[] {
  const result: TimeRange[] = []
  for (const segment of segments) {
    const clippedStart = Math.max(segment.start, start)
    const clippedEnd = Math.min(segment.end, end)
    if (clippedStart < clippedEnd) result.push({ start: clippedStart, end: clippedEnd })
  }
  return result
}

function sameTiming(a: GanttTask, b: GanttTask): boolean {
  return (
    a.start === b.start &&
    a.end === b.end &&
    sameSegments(effectiveSegments(a), effectiveSegments(b))
  )
}

function mergeRanges(ranges: readonly TimeRange[]): TimeRange[] {
  const sorted = ranges
    .filter((range) => range.end > range.start)
    .map((range) => ({ start: range.start, end: range.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: TimeRange[] = []
  for (const range of sorted) {
    const last = merged[merged.length - 1]
    if (last && range.start <= last.end) {
      if (range.end > last.end) last.end = range.end
    } else {
      merged.push(range)
    }
  }
  return merged
}

function applySchedule(task: GanttTask, ranges: readonly TimeRange[]): GanttTask {
  const first = ranges[0]
  const last = ranges[ranges.length - 1]
  if (!first || !last) throw new Error('排期结果不能为空')
  const next = cloneTask(task)
  next.start = first.start
  next.end = last.end
  if (ranges.length === 1 && first.start === first.end) {
    delete next.segments
  } else {
    next.segments = ranges.map((range) => ({ start: range.start, end: range.end }))
  }
  return next
}

function assertPolicy(value: ConflictPolicy | undefined, name: string): ConflictPolicy {
  if (value === undefined) return 'warn'
  if (value !== 'warn' && value !== 'forbid' && value !== 'avoid') {
    throw new RangeError(`${name} 必须是 warn、forbid 或 avoid`)
  }
  return value
}

function assertGapMode(value: GapMode | undefined): GapMode {
  if (value === undefined) return 'minimal'
  if (value !== 'minimal' && value !== 'preserve') {
    throw new RangeError('gapMode 必须是 minimal 或 preserve')
  }
  return value
}

/**
 * 甘特排期调度器：
 * - 持有规范化基准任务、资源、依赖与资源占用索引；
 * - preview 只在受影响的任务/资源/依赖范围内计算差量，不修改基准；
 * - commit 一次性原子提交预览中的全部变更；
 * - 所有遍历均为迭代实现，深依赖链不会栈溢出。
 */
export class GanttScheduler {
  readonly #tasks: GanttTask[] = []
  readonly #taskIndex = new Map<string, number>()
  readonly #resources = new Map<string, ResolvedResource>()
  readonly #successors = new Map<string, string[]>()
  readonly #resourceTasks = new Map<string, string[]>()
  readonly #globalCalendars: readonly WorkingCalendar[]
  readonly #precisionMs: number
  readonly #defaultGapMode: GapMode
  readonly #searchRangeMs: number
  readonly #previews = new WeakMap<SchedulePreview, PreviewEntry>()
  #revision = 0

  constructor(options: GanttSchedulerOptions) {
    if (!options || !Array.isArray(options.tasks)) {
      throw new RangeError('tasks 必须是任务数组')
    }
    const precision = options.precision ?? 'day'
    if (precision !== 'day' && precision !== 'hour' && precision !== 'minute') {
      throw new RangeError('precision 必须是 day、hour 或 minute')
    }
    this.#precisionMs = TIME_PRECISION_MS[precision]
    this.#defaultGapMode = assertGapMode(options.gapMode)
    const rawSearchRange = options.searchRangeMs ?? MAX_SEARCH_MS
    assertFinite(rawSearchRange, 'searchRangeMs')
    if (rawSearchRange <= 0) throw new RangeError('searchRangeMs 必须大于 0')
    this.#searchRangeMs = Math.min(rawSearchRange, MAX_SEARCH_MS)
    this.#globalCalendars = options.calendars ? [...options.calendars] : []

    const resourceIds = new Set<string>()
    for (const resource of options.resources ?? []) {
      if (!resource || typeof resource.id !== 'string' || resource.id.length === 0) {
        throw new RangeError('资源 id 必须是非空字符串')
      }
      if (resourceIds.has(resource.id)) throw new RangeError(`资源 id 重复：${resource.id}`)
      resourceIds.add(resource.id)
      const resolved: ResolvedResource = {
        id: resource.id,
        policy: assertPolicy(resource.policy, `资源 ${resource.id} 的 policy`),
      }
      if (resource.calendar) resolved.calendar = resource.calendar
      this.#resources.set(resource.id, resolved)
    }

    const tasks = this.#tasks
    const taskIndex = this.#taskIndex
    let flatProject = true
    for (const rawTask of options.tasks) {
      const task = normalizeTask(rawTask)
      if (taskIndex.get(task.id) !== undefined) {
        throw new RangeError(`任务 id 重复：${task.id}`)
      }
      taskIndex.set(task.id, tasks.length)
      tasks.push(task)
      if (flatProject && (task.projectId ?? task.id) !== task.id) flatProject = false
    }

    for (const task of tasks) {
      for (const resourceId of task.resourceIds ?? EMPTY_IDS) {
        const list = this.#resourceTasks.get(resourceId)
        if (list) list.push(task.id)
        else this.#resourceTasks.set(resourceId, [task.id])
      }
      for (const predecessorId of task.predecessors ?? EMPTY_IDS) {
        if (!taskIndex.has(predecessorId)) {
          throw new RangeError(`任务 ${task.id} 的前置任务不存在：${predecessorId}`)
        }
        const successors = this.#successors.get(predecessorId)
        if (successors) successors.push(task.id)
        else this.#successors.set(predecessorId, [task.id])
      }
    }

    schedulerData.set(this, {
      tasks,
      taskIndex,
      successors: this.#successors,
      flatProject,
      calendars: this.#globalCalendars,
    })
  }

  /** 基准版本号；每次有效提交递增，空变更提交不递增 */
  get revision(): number {
    return this.#revision
  }

  /** 读取任务快照（深拷贝），不存在返回 undefined */
  getTask(taskId: string): GanttTask | undefined {
    const task = this.#taskById(taskId)
    return task ? cloneTask(task) : undefined
  }

  /** 读取全部基准任务快照（按构造顺序） */
  getTasks(): GanttTask[] {
    return this.#tasks.map((task) => cloneTask(task))
  }

  /** 计算编辑提议的差量预览，可重复调用且不修改基准 */
  preview(edit: TaskEdit): SchedulePreview {
    if (!edit || typeof edit.taskId !== 'string') throw new RangeError('edit.taskId 必须是字符串')
    const baseEdited = this.#taskById(edit.taskId)
    if (!baseEdited) throw new RangeError(`任务不存在：${edit.taskId}`)

    const hasStart = edit.start !== undefined
    const hasEnd = edit.end !== undefined
    const hasDuration = edit.duration !== undefined
    if (!hasStart && !hasEnd && !hasDuration) return this.#emptyPreview(edit.taskId)
    if (hasEnd && hasDuration) throw new RangeError('end 与 duration 不能同时提供')
    if (hasStart) assertFinite(edit.start!, 'edit.start')
    if (hasEnd) assertFinite(edit.end!, 'edit.end')
    if (hasDuration) assertFinite(edit.duration!, 'edit.duration')
    const gapMode = assertGapMode(edit.gapMode ?? this.#defaultGapMode)
    const precisionMs = this.#precisionMs
    const baseDuration = workDuration(baseEdited)
    const startUnchanged = hasStart && edit.start === baseEdited.start
    const endUnchanged = hasEnd && edit.end === baseEdited.end
    const exactNoop =
      (hasStart && !hasEnd && !hasDuration && startUnchanged) ||
      (!hasStart && hasEnd && !hasDuration && endUnchanged) ||
      (!hasStart && !hasEnd && hasDuration && edit.duration === baseDuration) ||
      (hasStart && hasEnd && !hasDuration && startUnchanged && endUnchanged) ||
      (hasStart && !hasEnd && hasDuration && startUnchanged && edit.duration === baseDuration)
    if (exactNoop) return this.#emptyPreview(edit.taskId)

    const snappedStart = hasStart
      ? startUnchanged
        ? edit.start!
        : Math.floor(edit.start! / precisionMs) * precisionMs
      : undefined
    const snappedEnd = hasEnd
      ? endUnchanged
        ? edit.end!
        : Math.ceil(edit.end! / precisionMs) * precisionMs
      : undefined

    if (hasEnd && !hasStart && snappedEnd! < baseEdited.start) {
      throw new RangeError('edit.end 不能早于任务 start')
    }
    if (hasStart && hasEnd && snappedEnd! < snappedStart!) {
      throw new RangeError('edit.end 不能早于 edit.start')
    }
    if (hasDuration && edit.duration! < 0) throw new RangeError('edit.duration 不能为负数')
    if (baseEdited.milestone && hasDuration && edit.duration !== 0) {
      throw new RangeError('里程碑任务工期必须为 0')
    }

    const isNoop =
      (hasStart && !hasEnd && !hasDuration && snappedStart === baseEdited.start) ||
      (!hasStart && hasEnd && !hasDuration && snappedEnd === baseEdited.end) ||
      (!hasStart && !hasEnd && hasDuration && edit.duration === baseDuration) ||
      (hasStart &&
        hasEnd &&
        !hasDuration &&
        snappedStart === baseEdited.start &&
        snappedEnd === baseEdited.end) ||
      (hasStart &&
        !hasEnd &&
        hasDuration &&
        snappedStart === baseEdited.start &&
        edit.duration === baseDuration)
    if (isNoop) return this.#emptyPreview(edit.taskId)

    const cycle = this.#findCycle(edit.taskId)
    if (cycle) {
      return this.#blockedPreview(edit.taskId, this.#cycleReason(cycle))
    }

    const desiredStart = hasStart ? snappedStart! : baseEdited.start
    let preservedSegments: TimeRange[] | undefined
    if (
      baseEdited.segments &&
      hasEnd &&
      desiredStart >= baseEdited.start &&
      snappedEnd! <= baseEdited.end
    ) {
      preservedSegments = clipSegments(effectiveSegments(baseEdited), desiredStart, snappedEnd!)
    }

    let duration: number
    if (preservedSegments) {
      duration = preservedSegments.reduce(
        (total, segment) => total + segment.end - segment.start,
        0,
      )
    } else if (hasEnd) {
      duration = workingDuration(desiredStart, snappedEnd!, this.#calendarFor(baseEdited))
    } else if (hasDuration) {
      duration = edit.duration!
    } else {
      duration = baseDuration
    }

    if (duration < 0) throw new RangeError('任务工期不能为负数')
    if (baseEdited.milestone) {
      if (duration !== 0) throw new RangeError('里程碑任务工期必须为 0')
    } else if (duration <= 0) {
      throw new RangeError('非里程碑任务工期必须大于 0')
    }

    const scheduledEdit =
      preservedSegments ?? this.#scheduleTask(baseEdited, desiredStart, [], duration)
    if (!scheduledEdit) {
      return this.#blockedPreview(
        edit.taskId,
        this.#noFeasibleReason(edit.taskId, desiredStart, duration),
      )
    }
    const editedCandidate = applySchedule(baseEdited, scheduledEdit)
    if (sameTiming(editedCandidate, baseEdited)) return this.#emptyPreview(edit.taskId)

    for (const predecessorId of baseEdited.predecessors ?? EMPTY_IDS) {
      const predecessor = this.#taskById(predecessorId)!
      if (editedCandidate.start < predecessor.end) {
        return this.#blockedPreview(edit.taskId, {
          code: 'predecessor-constraint',
          taskId: edit.taskId,
          predecessorId,
          predecessorEnd: predecessor.end,
          taskStart: editedCandidate.start,
          message: `任务 ${edit.taskId} 开始于 ${iso(editedCandidate.start)}，早于前置任务 ${predecessorId} 结束时间 ${iso(predecessor.end)}`,
        })
      }
    }

    const overrides = new Map<string, GanttTask>([[edit.taskId, editedCandidate]])
    const dependencyQueue: string[] = [edit.taskId]
    let queueHead = 0
    const taskCount = this.#tasks.length
    const maxSteps = Math.max(1024, taskCount * taskCount + taskCount * 4)
    let steps = 0
    const propagationLimit = (): ScheduleBlockReason => ({
      code: 'propagation-limit',
      taskIds: this.#sortedIds(overrides.keys()),
      message: `排期传导超过 ${maxSteps} 步仍未收敛，已停止计算`,
    })

    const currentTask = (taskId: string): GanttTask =>
      overrides.get(taskId) ?? this.#taskById(taskId)!

    while (true) {
      while (queueHead < dependencyQueue.length) {
        if (++steps > maxSteps) {
          return this.#finalizePreview(edit.taskId, overrides, [propagationLimit()])
        }
        const predecessorId = dependencyQueue[queueHead++]!
        for (const successorId of this.#successors.get(predecessorId) ?? EMPTY_IDS) {
          const successor = currentTask(successorId)
          let requiredStart = -Infinity
          let limitingPredecessorId = predecessorId
          for (const predId of successor.predecessors ?? EMPTY_IDS) {
            const predecessor = currentTask(predId)
            let required = predecessor.end
            if (gapMode === 'preserve') {
              const basePredecessor = this.#taskById(predId)!
              const baseSuccessor = this.#taskById(successorId)!
              const originalGap = Math.max(0, baseSuccessor.start - basePredecessor.end)
              required = predecessor.end + originalGap
            }
            if (required > requiredStart) {
              requiredStart = required
              limitingPredecessorId = predId
            }
          }
          if (requiredStart === -Infinity || successor.start >= requiredStart) continue

          if (successorId === edit.taskId) {
            const predecessor = currentTask(limitingPredecessorId)
            return this.#finalizePreview(edit.taskId, overrides, [
              {
                code: 'predecessor-constraint',
                taskId: edit.taskId,
                predecessorId: limitingPredecessorId,
                predecessorEnd: predecessor.end,
                taskStart: successor.start,
                message: `任务 ${edit.taskId} 开始于 ${iso(successor.start)}，早于前置任务 ${limitingPredecessorId} 结束时间 ${iso(predecessor.end)}`,
              },
            ])
          }

          const earliest = Math.ceil(requiredStart / precisionMs) * precisionMs
          const scheduled = this.#scheduleTask(successor, earliest, [])
          if (!scheduled) {
            return this.#finalizePreview(edit.taskId, overrides, [
              this.#noFeasibleReason(successorId, earliest, workDuration(successor)),
            ])
          }
          const next = applySchedule(successor, scheduled)
          if (!sameTiming(next, successor)) {
            overrides.set(successorId, next)
            dependencyQueue.push(successorId)
            if (++steps > maxSteps) {
              return this.#finalizePreview(edit.taskId, overrides, [propagationLimit()])
            }
          }
        }
      }

      const conflicts = this.#collectConflicts(overrides)
      const forbidden = conflicts.filter((conflict) => conflict.policy === 'forbid')
      if (forbidden.length > 0) {
        return this.#finalizePreview(
          edit.taskId,
          overrides,
          [
            {
              code: 'forbid-conflict',
              conflicts: forbidden,
              message: `违反禁止冲突策略：${this.#formatConflicts(forbidden)}`,
            },
          ],
          conflicts,
        )
      }

      const avoidConflicts = conflicts.filter((conflict) => conflict.policy === 'avoid')
      if (avoidConflicts.length === 0) {
        return this.#finalizePreview(edit.taskId, overrides, [], conflicts)
      }

      const targets = new Set<string>()
      for (const conflict of avoidConflicts) {
        const leftId = conflict.taskId
        const rightId = conflict.otherTaskId
        let targetId: string
        if (leftId === edit.taskId) {
          targetId = rightId
        } else if (rightId === edit.taskId) {
          targetId = leftId
        } else {
          const left = currentTask(leftId)
          const right = currentTask(rightId)
          if (left.start !== right.start) {
            targetId = left.start > right.start ? leftId : rightId
          } else {
            targetId =
              this.#taskIndex.get(leftId)! >= this.#taskIndex.get(rightId)! ? leftId : rightId
          }
        }
        if (targetId !== edit.taskId) targets.add(targetId)
      }

      const sortedTargets = this.#sortedIds(targets)
      if (sortedTargets.length === 0) {
        return this.#finalizePreview(edit.taskId, overrides, [
          {
            code: 'no-feasible-time',
            taskId: edit.taskId,
            duration: workDuration(currentTask(edit.taskId)),
            earliestStart: currentTask(edit.taskId).start,
            searchEnd: currentTask(edit.taskId).start + this.#searchRangeMs,
            message: `无法为任务 ${edit.taskId} 找到避让冲突的可行时段`,
          },
        ])
      }

      for (const targetId of sortedTargets) {
        const cycle = this.#findCycle(targetId)
        if (cycle) {
          return this.#finalizePreview(edit.taskId, overrides, [this.#cycleReason(cycle)])
        }
      }

      for (const targetId of sortedTargets) {
        const target = currentTask(targetId)
        const blockers = this.#collectBlockers(targetId, target, overrides)
        const scheduled = this.#scheduleTask(target, target.start, blockers)
        if (!scheduled) {
          return this.#finalizePreview(edit.taskId, overrides, [
            this.#noFeasibleReason(targetId, target.start, workDuration(target)),
          ])
        }
        const next = applySchedule(target, scheduled)
        if (sameTiming(next, target)) {
          return this.#finalizePreview(edit.taskId, overrides, [
            {
              code: 'no-feasible-time',
              taskId: targetId,
              duration: workDuration(target),
              earliestStart: target.start,
              searchEnd: target.start + this.#searchRangeMs,
              message: `任务 ${targetId} 在搜索范围 ${iso(target.start)} 至 ${iso(target.start + this.#searchRangeMs)} 内无法避开资源占用`,
            },
          ])
        }
        overrides.set(targetId, next)
        dependencyQueue.push(targetId)
        if (++steps > maxSteps) {
          return this.#finalizePreview(edit.taskId, overrides, [propagationLimit()])
        }
      }
    }
  }

  /** 提交当前版本中可提交的预览；一次性应用全部变更并返回差量 */
  commit(preview: SchedulePreview): readonly TaskChange[] {
    const entry = this.#previews.get(preview)
    if (!entry) throw new Error('预览无效：请使用当前调度器 preview() 返回的对象')
    if (entry.revision !== this.#revision || preview.revision !== entry.revision) {
      throw new Error('预览已过期，请重新计算')
    }
    if (!entry.canCommit || !preview.canCommit) {
      const message = preview.reasons[0]?.message ?? '存在阻塞项'
      throw new Error(`预览不可提交：${message}`)
    }
    if (entry.changes.length === 0) return []

    const prepared = entry.changes.map((change) => {
      const index = this.#taskIndex.get(change.taskId)
      if (index === undefined) {
        throw new Error(`预览中的任务不存在：${change.taskId}`)
      }
      return { index, task: cloneTask(change.after) }
    })
    for (const item of prepared) this.#tasks[item.index] = item.task
    this.#revision++

    return entry.changes.map((change) => ({
      taskId: change.taskId,
      before: cloneTask(change.before),
      after: cloneTask(change.after),
    }))
  }

  #calendarFor(task: GanttTask): WorkingCalendar[] {
    const calendars: WorkingCalendar[] = [...this.#globalCalendars]
    for (const resourceId of task.resourceIds ?? []) {
      const calendar = this.#resources.get(resourceId)?.calendar
      if (calendar) calendars.push(calendar)
    }
    return calendars
  }

  #policyFor(resourceId: string): ConflictPolicy {
    return this.#resources.get(resourceId)?.policy ?? 'warn'
  }

  #scheduleTask(
    task: GanttTask,
    earliestStart: number,
    blockers: readonly TimeRange[],
    duration = workDuration(task),
  ): TimeRange[] | null {
    if (duration === 0) return [{ start: earliestStart, end: earliestStart }]
    if (duration > this.#searchRangeMs) return null
    const searchEnd = earliestStart + this.#searchRangeMs
    if (!Number.isFinite(searchEnd)) throw new RangeError('搜索范围超出可表示时间')

    const mergedBlockers = mergeRanges(blockers)
    const freeRanges: TimeRange[] = []
    let cursor = earliestStart
    for (const blocker of mergedBlockers) {
      if (blocker.end <= earliestStart) continue
      if (blocker.start >= searchEnd) break
      const blockedStart = Math.max(blocker.start, earliestStart)
      if (blockedStart > cursor) freeRanges.push({ start: cursor, end: blockedStart })
      if (blocker.end > cursor) cursor = Math.min(blocker.end, searchEnd)
      if (cursor >= searchEnd) break
    }
    if (cursor < searchEnd) freeRanges.push({ start: cursor, end: searchEnd })
    if (freeRanges.length === 0) return null

    const availability: RangeCalendar = { type: 'ranges', ranges: freeRanges }
    const calendars = [...this.#calendarFor(task), availability]
    return scheduleWork(earliestStart, duration, calendars, task.interruptible === true)
  }

  #collectConflicts(overrides: ReadonlyMap<string, GanttTask>): ScheduleConflict[] {
    const conflicts: ScheduleConflict[] = []
    const touchedResources = new Set<string>()
    for (const task of overrides.values()) {
      for (const resourceId of task.resourceIds ?? []) touchedResources.add(resourceId)
    }

    for (const resourceId of touchedResources) {
      const memberIds = this.#resourceTasks.get(resourceId) ?? []
      if (memberIds.length <= 1) continue
      const policy = this.#policyFor(resourceId)
      const intervals: { taskId: string; start: number; end: number }[] = []
      for (const taskId of memberIds) {
        const task = overrides.get(taskId) ?? this.#taskById(taskId)!
        for (const segment of effectiveSegments(task)) {
          intervals.push({ taskId, start: segment.start, end: segment.end })
        }
      }
      intervals.sort(
        (a, b) => a.start - b.start || a.end - b.end || compareText(a.taskId, b.taskId),
      )

      const active: { taskId: string; start: number; end: number }[] = []
      for (const current of intervals) {
        let write = 0
        for (let i = 0; i < active.length; i++) {
          const previous = active[i]!
          if (previous.end > current.start) active[write++] = previous
        }
        active.length = write
        for (const other of active) {
          if (other.taskId === current.taskId) continue
          if (!overrides.has(current.taskId) && !overrides.has(other.taskId)) continue
          const overlapStart = Math.max(other.start, current.start)
          const overlapEnd = Math.min(other.end, current.end)
          if (overlapStart >= overlapEnd) continue
          const firstId = current.taskId < other.taskId ? current.taskId : other.taskId
          const secondId = current.taskId < other.taskId ? other.taskId : current.taskId
          conflicts.push({
            taskId: firstId,
            otherTaskId: secondId,
            resourceId,
            policy,
            range: { start: overlapStart, end: overlapEnd },
          })
        }
        active.push(current)
      }
    }

    conflicts.sort(
      (a, b) =>
        a.range.start - b.range.start ||
        a.range.end - b.range.end ||
        compareText(a.resourceId, b.resourceId) ||
        compareText(a.taskId, b.taskId) ||
        compareText(a.otherTaskId, b.otherTaskId),
    )
    return conflicts
  }

  #collectBlockers(
    targetId: string,
    target: GanttTask,
    overrides: ReadonlyMap<string, GanttTask>,
  ): TimeRange[] {
    const blockers: TimeRange[] = []
    const currentTask = (taskId: string): GanttTask =>
      overrides.get(taskId) ?? this.#taskById(taskId)!
    // 下游任务会随依赖传导让位，不应作为当前任务避让的占用阻塞
    const descendants = this.#descendants(targetId)
    for (const resourceId of target.resourceIds ?? EMPTY_IDS) {
      if (this.#policyFor(resourceId) === 'warn') continue
      for (const otherId of this.#resourceTasks.get(resourceId) ?? EMPTY_IDS) {
        if (otherId === targetId || descendants.has(otherId)) continue
        for (const segment of effectiveSegments(currentTask(otherId))) {
          blockers.push(segment)
        }
      }
    }
    return mergeRanges(blockers)
  }

  #descendants(taskId: string): Set<string> {
    const result = new Set<string>()
    const stack = [...(this.#successors.get(taskId) ?? EMPTY_IDS)]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (result.has(current)) continue
      result.add(current)
      for (const successor of this.#successors.get(current) ?? EMPTY_IDS) {
        if (!result.has(successor)) stack.push(successor)
      }
    }
    return result
  }

  #findCycle(taskId: string): string[] | null {
    // 只检查该任务实际会向前传导的有向后代子图，不受上游无关分支影响
    const reachable = new Set<string>([taskId])
    const stack = [taskId]
    while (stack.length > 0) {
      const current = stack.pop()!
      for (const neighbor of this.#successors.get(current) ?? EMPTY_IDS) {
        if (reachable.has(neighbor)) continue
        reachable.add(neighbor)
        stack.push(neighbor)
      }
    }

    const nodes = this.#sortedIds(reachable)
    const state = new Map<string, 1 | 2>()
    const path: string[] = []
    for (const root of nodes) {
      if (state.has(root)) continue
      state.set(root, 1)
      path.push(root)
      const frames: { id: string; children: string[]; index: number }[] = [
        {
          id: root,
          children: (this.#successors.get(root) ?? EMPTY_IDS).filter((id) => reachable.has(id)),
          index: 0,
        },
      ]
      while (frames.length > 0) {
        const frame = frames[frames.length - 1]!
        if (frame.index < frame.children.length) {
          const child = frame.children[frame.index++]!
          const childState = state.get(child)
          if (childState === undefined) {
            state.set(child, 1)
            path.push(child)
            frames.push({
              id: child,
              children: (this.#successors.get(child) ?? EMPTY_IDS).filter((id) =>
                reachable.has(id),
              ),
              index: 0,
            })
          } else if (childState === 1) {
            const position = path.lastIndexOf(child)
            return path.slice(position)
          }
        } else {
          state.set(frame.id, 2)
          path.pop()
          frames.pop()
        }
      }
    }
    return null
  }

  #sortedIds(ids: Iterable<string>): string[] {
    return [...ids].sort((a, b) => this.#taskIndex.get(a)! - this.#taskIndex.get(b)!)
  }

  #taskById(taskId: string): GanttTask | undefined {
    const index = this.#taskIndex.get(taskId)
    return index === undefined ? undefined : this.#tasks[index]
  }

  #noFeasibleReason(taskId: string, earliestStart: number, duration: number): ScheduleBlockReason {
    const searchEnd = earliestStart + this.#searchRangeMs
    return {
      code: 'no-feasible-time',
      taskId,
      duration,
      earliestStart,
      searchEnd,
      message: `任务 ${taskId} 在搜索范围 ${iso(earliestStart)} 至 ${iso(searchEnd)} 内找不到 ${duration}ms 可用工作时段`,
    }
  }

  #cycleReason(cycle: readonly string[]): ScheduleBlockReason {
    return {
      code: 'dependency-cycle',
      taskIds: cycle,
      message: `依赖存在循环：${[...cycle, cycle[0]].join(' -> ')}`,
    }
  }

  #formatConflicts(conflicts: readonly ScheduleConflict[]): string {
    return conflicts
      .map(
        (conflict) =>
          `${conflict.taskId}/${conflict.otherTaskId}@${conflict.resourceId} [${iso(conflict.range.start)}, ${iso(conflict.range.end)})`,
      )
      .join('；')
  }

  #buildChanges(overrides: ReadonlyMap<string, GanttTask>): {
    publicChanges: TaskChange[]
    internal: { taskId: string; before: GanttTask; after: GanttTask }[]
  } {
    const publicChanges: TaskChange[] = []
    const internal: { taskId: string; before: GanttTask; after: GanttTask }[] = []
    for (const taskId of this.#sortedIds(overrides.keys())) {
      const before = this.#taskById(taskId)!
      const after = overrides.get(taskId)!
      if (sameTiming(before, after)) continue
      const beforeCopy = cloneTask(before)
      const afterCopy = cloneTask(after)
      publicChanges.push({
        taskId,
        before: cloneTask(before),
        after: cloneTask(after),
      })
      internal.push({ taskId, before: beforeCopy, after: afterCopy })
    }
    return { publicChanges, internal }
  }

  #registerPreview(preview: SchedulePreview, changes: PreviewEntry['changes']): SchedulePreview {
    this.#previews.set(preview, {
      revision: this.#revision,
      canCommit: preview.canCommit,
      changes,
    })
    return preview
  }

  #emptyPreview(taskId: string): SchedulePreview {
    return this.#registerPreview(
      {
        taskId,
        revision: this.#revision,
        changes: [],
        conflicts: [],
        warnings: [],
        blockedConflicts: [],
        canCommit: true,
        reasons: [],
      },
      [],
    )
  }

  #blockedPreview(taskId: string, reason: ScheduleBlockReason): SchedulePreview {
    return this.#registerPreview(
      {
        taskId,
        revision: this.#revision,
        changes: [],
        conflicts: [],
        warnings: [],
        blockedConflicts: [],
        canCommit: false,
        reasons: [reason],
      },
      [],
    )
  }

  #finalizePreview(
    taskId: string,
    overrides: ReadonlyMap<string, GanttTask>,
    reasons: readonly ScheduleBlockReason[],
    knownConflicts?: readonly ScheduleConflict[],
  ): SchedulePreview {
    const conflicts = knownConflicts ? [...knownConflicts] : this.#collectConflicts(overrides)
    const warnings = conflicts.filter((conflict) => conflict.policy === 'warn')
    const blockedConflicts = conflicts.filter((conflict) => conflict.policy !== 'warn')
    const finalReasons = [...reasons]
    const canCommit = finalReasons.length === 0 && blockedConflicts.length === 0
    const { publicChanges, internal } = this.#buildChanges(overrides)
    const preview: SchedulePreview = {
      taskId,
      revision: this.#revision,
      changes: publicChanges,
      conflicts,
      warnings,
      blockedConflicts,
      canCommit,
      reasons: finalReasons,
    }
    return this.#registerPreview(preview, internal)
  }
}
