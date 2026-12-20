import { describe, expect, it } from 'vitest'

import {
  GanttScheduler,
  type GanttResource,
  type GanttTask,
  type RangeCalendar,
  type WeeklyCalendar,
} from '../src/index'
import { getGanttSchedulerData } from '../src/scheduler'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** 2026 年 1 月 UTC 时间：1 日周四、2 日周五、3 日周六、4 日周日、5 日周一、7 日周三、9 日周五 */
function utc(day: number, hour = 0, minute = 0): number {
  return Date.UTC(2026, 0, day, hour, minute)
}

function shift(startHour: number, endHour: number) {
  return { start: startHour * HOUR, end: endHour * HOUR }
}

/** 9–11 与 13–18 共同可用，周一至周五 */
const splitDay: WeeklyCalendar = {
  type: 'weekly',
  workingDays: [1, 2, 3, 4, 5],
  shifts: [shift(9, 11), shift(13, 18)],
}

const splitRanges: RangeCalendar = {
  type: 'ranges',
  ranges: [
    { start: utc(5, 9), end: utc(5, 11) },
    { start: utc(5, 13), end: utc(5, 18) },
  ],
}

function previewTaskIds(changes: readonly { taskId: string }[]): string[] {
  return changes.map((change) => change.taskId)
}

describe('自然日与间隔策略', () => {
  const tasks: GanttTask[] = [
    { id: 'P', label: '主任务', start: utc(7), end: utc(8) },
    {
      id: 'S',
      label: '后续任务',
      start: utc(9),
      end: utc(10),
      predecessors: ['P'],
    },
  ]

  it('最小调整：主任务延至周五结束后后续从周六开始', () => {
    const scheduler = new GanttScheduler({ tasks })
    const preview = scheduler.preview({ taskId: 'P', end: utc(10) })
    expect(preview.canCommit).toBe(true)
    expect(previewTaskIds(preview.changes)).toEqual(['P', 'S'])
    const successor = preview.changes.find((change) => change.taskId === 'S')!.after
    expect(successor.start).toBe(utc(10))
    expect(successor.end).toBe(utc(11))
  })

  it('缓冲可吸收小幅延长，不移动后续任务', () => {
    const scheduler = new GanttScheduler({ tasks })
    const preview = scheduler.preview({ taskId: 'P', end: utc(9) })
    expect(preview.canCommit).toBe(true)
    expect(previewTaskIds(preview.changes)).toEqual(['P'])
  })

  it('保持间隔：原有 1 天间隔保留，后续改到周日开始', () => {
    const scheduler = new GanttScheduler({ tasks })
    const preview = scheduler.preview({ taskId: 'P', end: utc(10), gapMode: 'preserve' })
    expect(preview.canCommit).toBe(true)
    const successor = preview.changes.find((change) => change.taskId === 'S')!.after
    expect(successor.start).toBe(utc(11))
    expect(successor.end).toBe(utc(12))
  })
})

describe('资源冲突策略与自动避让', () => {
  function deviceTasks(): GanttTask[] {
    return [
      {
        id: 'A',
        label: '甲',
        start: utc(5, 9),
        end: utc(5, 11),
        resourceIds: ['device'],
        progress: 0.4,
        projectId: 'proj-1',
        deadline: utc(9, 18),
      },
      {
        id: 'B',
        label: '乙',
        start: utc(5, 11),
        end: utc(5, 12),
        resourceIds: ['device'],
      },
      {
        id: 'C',
        label: '丙',
        start: utc(5, 12),
        end: utc(5, 13),
        resourceIds: ['device'],
        predecessors: ['B'],
      },
    ]
  }

  const editA = { taskId: 'A', end: utc(5, 11, 30) }

  it('提示策略：精确报告 30 分钟冲突且可提交，字段保留', () => {
    const sourceTasks = deviceTasks()
    const scheduler = new GanttScheduler({
      tasks: sourceTasks,
      resources: [{ id: 'device', policy: 'warn' }],
      precision: 'minute',
    })
    const preview = scheduler.preview(editA)
    expect(preview.canCommit).toBe(true)
    expect(preview.conflicts).toHaveLength(1)
    expect(preview.conflicts[0]).toMatchObject({
      taskId: 'A',
      otherTaskId: 'B',
      resourceId: 'device',
      policy: 'warn',
      range: { start: utc(5, 11), end: utc(5, 11, 30) },
    })
    expect(preview.warnings).toHaveLength(1)
    expect(preview.blockedConflicts).toEqual([])
    expect(previewTaskIds(preview.changes)).toEqual(['A'])

    scheduler.commit(preview)
    const after = scheduler.getTask('A')!
    expect(after.end).toBe(utc(5, 11, 30))
    expect(after.progress).toBe(0.4)
    expect(after.projectId).toBe('proj-1')
    expect(after.deadline).toBe(utc(9, 18))
    expect(sourceTasks[0]!.end).toBe(utc(5, 11))
  })

  it('禁止策略：阻止提交且不修改任何任务', () => {
    const scheduler = new GanttScheduler({
      tasks: deviceTasks(),
      resources: [{ id: 'device', policy: 'forbid' }],
      precision: 'minute',
    })
    const preview = scheduler.preview(editA)
    expect(preview.canCommit).toBe(false)
    expect(preview.conflicts).toHaveLength(1)
    expect(preview.conflicts[0]!.range).toEqual({
      start: utc(5, 11),
      end: utc(5, 11, 30),
    })
    expect(preview.blockedConflicts).toHaveLength(1)
    expect(preview.reasons[0]!.code).toBe('forbid-conflict')
    expect(() => scheduler.commit(preview)).toThrowError(/不可提交/)
    expect(scheduler.revision).toBe(0)
    expect(scheduler.getTask('A')!.end).toBe(utc(5, 11))
    expect(scheduler.getTask('B')!.start).toBe(utc(5, 11))
  })

  it('自动避让：乙顺延到 11:30–12:30 并联动后续丙', () => {
    const scheduler = new GanttScheduler({
      tasks: deviceTasks(),
      resources: [{ id: 'device', policy: 'avoid' }],
      precision: 'minute',
    })
    const preview = scheduler.preview(editA)
    expect(preview.canCommit).toBe(true)
    expect(preview.reasons).toEqual([])
    expect(preview.conflicts).toEqual([])
    expect(previewTaskIds(preview.changes)).toEqual(['A', 'B', 'C'])

    const byId = new Map(preview.changes.map((change) => [change.taskId, change.after]))
    expect(byId.get('A')).toMatchObject({ start: utc(5, 9), end: utc(5, 11, 30) })
    expect(byId.get('B')).toMatchObject({
      start: utc(5, 11, 30),
      end: utc(5, 12, 30),
      segments: [{ start: utc(5, 11, 30), end: utc(5, 12, 30) }],
    })
    expect(byId.get('C')).toMatchObject({
      start: utc(5, 12, 30),
      end: utc(5, 13, 30),
    })

    const committed = scheduler.commit(preview)
    expect(committed).toHaveLength(3)
    expect(scheduler.getTask('B')!.start).toBe(utc(5, 11, 30))
    expect(scheduler.getTask('C')!.end).toBe(utc(5, 13, 30))
  })

  it('先检查禁止策略再自动避让', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        {
          id: 'A',
          label: 'A',
          start: utc(5, 9),
          end: utc(5, 11),
          resourceIds: ['rForbid', 'rAvoid'],
        },
        {
          id: 'B',
          label: 'B',
          start: utc(5, 11),
          end: utc(5, 12),
          resourceIds: ['rForbid', 'rAvoid'],
        },
      ],
      resources: [
        { id: 'rForbid', policy: 'forbid' },
        { id: 'rAvoid', policy: 'avoid' },
      ],
      precision: 'minute',
    })
    const preview = scheduler.preview(editA)
    expect(preview.canCommit).toBe(false)
    expect(preview.reasons[0]!.code).toBe('forbid-conflict')
    expect(previewTaskIds(preview.changes)).toEqual(['A'])
    expect(scheduler.getTask('B')!.start).toBe(utc(5, 11))
  })

  it('自动避让后剩余提示冲突可提交', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        {
          id: 'A',
          label: 'A',
          start: utc(5, 9),
          end: utc(5, 11),
          resourceIds: ['resAvoid', 'resWarn'],
        },
        {
          id: 'B',
          label: 'B',
          start: utc(5, 11),
          end: utc(5, 12),
          resourceIds: ['resAvoid'],
        },
        {
          id: 'C',
          label: 'C',
          start: utc(5, 11),
          end: utc(5, 12),
          resourceIds: ['resWarn'],
        },
      ],
      resources: [
        { id: 'resAvoid', policy: 'avoid' },
        { id: 'resWarn', policy: 'warn' },
      ],
      precision: 'minute',
    })
    const preview = scheduler.preview(editA)
    expect(preview.canCommit).toBe(true)
    expect(previewTaskIds(preview.changes)).toEqual(['A', 'B'])
    expect(preview.conflicts).toHaveLength(1)
    expect(preview.conflicts[0]).toMatchObject({
      taskId: 'A',
      otherTaskId: 'C',
      resourceId: 'resWarn',
      policy: 'warn',
      range: { start: utc(5, 11), end: utc(5, 11, 30) },
    })
    expect(preview.warnings).toHaveLength(1)
    expect(preview.blockedConflicts).toEqual([])
  })

  it('多资源冲突分别报告，禁止策略优先阻塞', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 11), resourceIds: ['r1', 'r2'] },
        {
          id: 'B',
          label: 'B',
          start: utc(5, 11),
          end: utc(5, 12),
          resourceIds: ['r1', 'r2'],
        },
      ],
      resources: [
        { id: 'r1', policy: 'warn' },
        { id: 'r2', policy: 'forbid' },
      ],
      precision: 'minute',
    })
    const preview = scheduler.preview(editA)
    expect(preview.canCommit).toBe(false)
    expect(preview.conflicts).toHaveLength(2)
    expect(preview.conflicts.map((conflict) => conflict.resourceId).sort()).toEqual(['r1', 'r2'])
    expect(preview.warnings).toHaveLength(1)
    expect(preview.blockedConflicts).toHaveLength(1)
    expect(preview.reasons[0]!.code).toBe('forbid-conflict')
  })

  it('无可行避让时段时明确阻塞且不能部分提交', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 11), resourceIds: ['device'] },
        {
          id: 'B',
          label: 'B',
          start: utc(5, 11),
          end: utc(5, 12),
          resourceIds: ['device', 'limitedCal'],
        },
      ],
      resources: [
        { id: 'device', policy: 'avoid' },
        {
          id: 'limitedCal',
          calendar: {
            type: 'ranges',
            ranges: [{ start: utc(5, 9), end: utc(5, 11) }],
          },
        },
      ],
      precision: 'minute',
      searchRangeMs: 3 * HOUR,
    })
    const preview = scheduler.preview(editA)
    expect(preview.canCommit).toBe(false)
    expect(preview.blockedConflicts.length).toBeGreaterThan(0)
    expect(preview.reasons[0]).toMatchObject({
      code: 'no-feasible-time',
      taskId: 'B',
      earliestStart: utc(5, 11),
      searchEnd: utc(5, 14),
      duration: HOUR,
    })
    expect(() => scheduler.commit(preview)).toThrowError(/不可提交/)
    expect(scheduler.revision).toBe(0)
    expect(scheduler.getTask('A')!.end).toBe(utc(5, 11))
    expect(scheduler.getTask('B')!.start).toBe(utc(5, 11))
  })

  it('有限搜索范围可配置并在原因中明示', () => {
    const makeScheduler = (searchRangeMs: number) =>
      new GanttScheduler({
        tasks: [
          { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 11), resourceIds: ['device'] },
          {
            id: 'B',
            label: 'B',
            start: utc(5, 11),
            end: utc(5, 12),
            resourceIds: ['device', 'windowCal'],
          },
        ],
        resources: [
          { id: 'device', policy: 'avoid' },
          {
            id: 'windowCal',
            calendar: {
              type: 'ranges',
              ranges: [
                { start: utc(5, 9), end: utc(5, 11) },
                { start: utc(5, 14), end: utc(5, 15) },
              ],
            },
          },
        ],
        precision: 'minute',
        searchRangeMs,
      })

    const shortRange = makeScheduler(3 * HOUR).preview(editA)
    expect(shortRange.canCommit).toBe(false)
    expect(shortRange.reasons[0]).toMatchObject({
      code: 'no-feasible-time',
      taskId: 'B',
      earliestStart: utc(5, 11),
      searchEnd: utc(5, 14),
    })

    const longRange = makeScheduler(4 * HOUR)
    const preview = longRange.preview(editA)
    expect(preview.canCommit).toBe(true)
    const movedB = preview.changes.find((change) => change.taskId === 'B')!.after
    expect(movedB.start).toBe(utc(5, 14))
    expect(movedB.end).toBe(utc(5, 15))
  })
})

describe('时间精度', () => {
  it('默认精度下回到原始首尾不吸附，调整首部时不吸附未改的 end', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        {
          id: 'A',
          label: 'A',
          start: utc(5, 13),
          end: utc(5, 16),
          resourceIds: ['r'],
          interruptible: true,
        },
        { id: 'B', label: 'B', start: utc(6, 14), end: utc(6, 15), resourceIds: ['r'] },
      ],
      resources: [{ id: 'r', calendar: splitDay, policy: 'avoid' }],
    })
    const moved = scheduler.preview({ taskId: 'A', start: utc(6, 9) })
    expect(moved.canCommit).toBe(true)
    expect(previewTaskIds(moved.changes)).toEqual(['A'])
    expect(moved.changes[0]!.after).toMatchObject({
      start: utc(6, 9),
      end: utc(6, 14),
      segments: [
        { start: utc(6, 9), end: utc(6, 11) },
        { start: utc(6, 13), end: utc(6, 14) },
      ],
    })
    scheduler.commit(moved)
    expect(scheduler.revision).toBe(1)

    const backEnd = scheduler.preview({ taskId: 'A', end: utc(6, 14) })
    expect(backEnd.changes).toEqual([])
    expect(backEnd.conflicts).toEqual([])
    expect(scheduler.commit(backEnd)).toEqual([])
    expect(scheduler.revision).toBe(1)

    const backStart = scheduler.preview({ taskId: 'A', start: utc(6, 9) })
    expect(backStart.changes).toEqual([])
    expect(scheduler.commit(backStart)).toEqual([])
    expect(scheduler.revision).toBe(1)

    const head = scheduler.preview({ taskId: 'A', start: utc(5), end: utc(6, 14) })
    expect(head.canCommit).toBe(true)
    expect(head.changes[0]!.after.end).toBe(utc(6, 14))

    const next = scheduler.preview({ taskId: 'A', start: utc(7, 10) })
    expect(next.canCommit).toBe(true)
    expect(next.changes[0]!.after).toMatchObject({
      start: utc(7, 9),
      end: utc(7, 14),
      segments: [
        { start: utc(7, 9), end: utc(7, 11) },
        { start: utc(7, 13), end: utc(7, 14) },
      ],
    })
  })

  it('默认自然日，可选小时/分钟精度', () => {
    const makeScheduler = (precision?: 'day' | 'hour' | 'minute') =>
      new GanttScheduler({
        tasks: [{ id: 'T', label: 'T', start: utc(6, 9), end: utc(6, 10) }],
        ...(precision ? { precision } : {}),
      })
    const edit = { taskId: 'T', start: utc(5, 10, 30), duration: HOUR }

    expect(makeScheduler().preview(edit).changes[0]!.after).toMatchObject({
      start: utc(5),
      end: utc(5, 1),
    })
    expect(makeScheduler('hour').preview(edit).changes[0]!.after).toMatchObject({
      start: utc(5, 10),
      end: utc(5, 11),
    })
    expect(makeScheduler('minute').preview(edit).changes[0]!.after).toMatchObject({
      start: utc(5, 10, 30),
      end: utc(5, 11, 30),
    })
  })
})

describe('工作日历与中断排期', () => {
  it('09–11、13–18 下 3 小时连续排 13–16，中断排 09–11 与 13–14，内外日历等价', () => {
    for (const interruptible of [false, true]) {
      const makeScheduler = (calendar: WeeklyCalendar | RangeCalendar) =>
        new GanttScheduler({
          tasks: [
            {
              id: 'T',
              label: 'T',
              start: utc(5, 15),
              end: utc(5, 18),
              resourceIds: ['r'],
              interruptible,
            },
          ],
          resources: [{ id: 'r', calendar }],
          precision: 'minute',
        })
      const internal = makeScheduler(splitDay)
      const external = makeScheduler(splitRanges)
      const previewInternal = internal.preview({
        taskId: 'T',
        start: utc(5, 9),
        duration: 3 * HOUR,
      })
      const previewExternal = external.preview({
        taskId: 'T',
        start: utc(5, 9),
        duration: 3 * HOUR,
      })

      expect(previewExternal).toEqual(previewInternal)
      expect(previewInternal.canCommit).toBe(true)
      const after = previewInternal.changes[0]!.after
      expect(after).toMatchObject(
        interruptible
          ? {
              start: utc(5, 9),
              end: utc(5, 14),
              segments: [
                { start: utc(5, 9), end: utc(5, 11) },
                { start: utc(5, 13), end: utc(5, 14) },
              ],
            }
          : {
              start: utc(5, 13),
              end: utc(5, 16),
              segments: [{ start: utc(5, 13), end: utc(5, 16) }],
            },
      )
    }
  })

  it('全局日历与资源日历取共同可用交集', () => {
    const globalCalendar: WeeklyCalendar = {
      type: 'weekly',
      workingDays: [1, 2, 3, 4, 5],
      shifts: [shift(9, 18)],
    }
    for (const interruptible of [false, true]) {
      const scheduler = new GanttScheduler({
        tasks: [
          {
            id: 'T',
            label: 'T',
            start: utc(5, 14),
            end: utc(5, 16),
            resourceIds: ['r'],
            interruptible,
          },
        ],
        resources: [
          {
            id: 'r',
            calendar: {
              type: 'ranges',
              ranges: [
                { start: utc(5, 10), end: utc(5, 12) },
                { start: utc(5, 14), end: utc(5, 16) },
              ],
            },
          },
        ],
        calendars: [globalCalendar],
        precision: 'minute',
      })
      const preview = scheduler.preview({
        taskId: 'T',
        start: utc(5, 9),
        duration: interruptible ? 3 * HOUR : 2 * HOUR,
      })
      expect(preview.canCommit).toBe(true)
      const after = preview.changes[0]!.after
      expect(after.segments).toEqual(
        interruptible
          ? [
              { start: utc(5, 10), end: utc(5, 12) },
              { start: utc(5, 14), end: utc(5, 15) },
            ]
          : [{ start: utc(5, 10), end: utc(5, 12) }],
      )
    }
  })

  it('多资源日历取交集', () => {
    const resources: GanttResource[] = [
      {
        id: 'r1',
        calendar: {
          type: 'ranges',
          ranges: [
            { start: utc(5, 9), end: utc(5, 12) },
            { start: utc(5, 14), end: utc(5, 18) },
          ],
        },
      },
      {
        id: 'r2',
        calendar: {
          type: 'ranges',
          ranges: [
            { start: utc(5, 10), end: utc(5, 11) },
            { start: utc(5, 14), end: utc(5, 16) },
          ],
        },
      },
    ]
    for (const interruptible of [false, true]) {
      const scheduler = new GanttScheduler({
        tasks: [
          {
            id: 'T',
            label: 'T',
            start: utc(5, 14),
            end: utc(5, 15),
            resourceIds: ['r1', 'r2'],
            interruptible,
          },
        ],
        resources,
        precision: 'minute',
      })
      const preview = scheduler.preview({
        taskId: 'T',
        start: utc(5, 9),
        duration: interruptible ? 3 * HOUR : 2 * HOUR,
      })
      expect(preview.canCommit).toBe(true)
      const after = preview.changes[0]!.after
      expect(after).toMatchObject(
        interruptible
          ? {
              start: utc(5, 10),
              end: utc(5, 16),
              segments: [
                { start: utc(5, 10), end: utc(5, 11) },
                { start: utc(5, 14), end: utc(5, 16) },
              ],
            }
          : { start: utc(5, 14), end: utc(5, 16) },
      )
    }
  })

  it('冲突只看实际工作分段，落在中断间隙不算冲突', () => {
    const makeScheduler = (bStart: number, bEnd: number) =>
      new GanttScheduler({
        tasks: [
          {
            id: 'T',
            label: 'T',
            start: utc(5, 15),
            end: utc(5, 18),
            resourceIds: ['r'],
            interruptible: true,
          },
          { id: 'B', label: 'B', start: bStart, end: bEnd, resourceIds: ['r'] },
        ],
        resources: [{ id: 'r', policy: 'forbid', calendar: splitDay }],
        precision: 'minute',
      })

    const gapScheduler = makeScheduler(utc(5, 11, 30), utc(5, 12, 30))
    const gapPreview = gapScheduler.preview({
      taskId: 'T',
      start: utc(5, 9),
      duration: 3 * HOUR,
    })
    expect(gapPreview.canCommit).toBe(true)
    expect(gapPreview.conflicts).toEqual([])
    expect(gapPreview.changes[0]!.after.segments).toEqual([
      { start: utc(5, 9), end: utc(5, 11) },
      { start: utc(5, 13), end: utc(5, 14) },
    ])

    const overlapScheduler = makeScheduler(utc(5, 13, 30), utc(5, 14, 30))
    const overlapPreview = overlapScheduler.preview({
      taskId: 'T',
      start: utc(5, 9),
      duration: 3 * HOUR,
    })
    expect(overlapPreview.canCommit).toBe(false)
    expect(overlapPreview.conflicts).toHaveLength(1)
    expect(overlapPreview.conflicts[0]!.range).toEqual({
      start: utc(5, 13, 30),
      end: utc(5, 14),
    })
  })

  it('节假日跳过与调休工作日生效', () => {
    const scheduler = new GanttScheduler({
      tasks: [{ id: 'T', label: 'T', start: utc(2, 9), end: utc(2, 10) }],
      calendars: [
        {
          type: 'weekly',
          workingDays: [1, 2, 3, 4, 5],
          shifts: [shift(9, 18)],
          holidays: ['2026-01-05'],
          makeupWorkdays: ['2026-01-03'],
        },
      ],
      precision: 'minute',
    })

    const holidayPreview = scheduler.preview({
      taskId: 'T',
      start: utc(5, 9),
      duration: HOUR,
    })
    expect(holidayPreview.canCommit).toBe(true)
    expect(holidayPreview.changes[0]!.after).toMatchObject({
      start: utc(6, 9),
      end: utc(6, 10),
    })

    const makeupPreview = scheduler.preview({
      taskId: 'T',
      start: utc(3, 8),
      duration: HOUR,
    })
    expect(makeupPreview.canCommit).toBe(true)
    expect(makeupPreview.changes[0]!.after).toMatchObject({
      start: utc(3, 9),
      end: utc(3, 10),
    })
  })
})

describe('依赖、预览与原子提交', () => {
  it('多前驱取最晚结束时间并向下游传导', () => {
    const makeScheduler = () =>
      new GanttScheduler({
        tasks: [
          { id: 'P1', label: 'P1', start: utc(5, 9), end: utc(5, 11) },
          { id: 'P2', label: 'P2', start: utc(5, 10), end: utc(5, 12) },
          {
            id: 'S',
            label: 'S',
            start: utc(5, 12),
            end: utc(5, 13),
            predecessors: ['P1', 'P2'],
          },
        ],
        precision: 'minute',
      })

    const previewP1 = makeScheduler().preview({ taskId: 'P1', end: utc(5, 13) })
    expect(previewP1.canCommit).toBe(true)
    const afterP1 = previewP1.changes.find((change) => change.taskId === 'S')!.after
    expect(afterP1.start).toBe(utc(5, 13))
    expect(afterP1.end).toBe(utc(5, 14))

    const previewP2 = makeScheduler().preview({ taskId: 'P2', end: utc(5, 14) })
    expect(previewP2.canCommit).toBe(true)
    const afterP2 = previewP2.changes.find((change) => change.taskId === 'S')!.after
    expect(afterP2.start).toBe(utc(5, 14))
    expect(afterP2.end).toBe(utc(5, 15))
  })

  it('编辑任务早于前置任务结束时阻塞', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 11) },
        {
          id: 'B',
          label: 'B',
          start: utc(5, 11),
          end: utc(5, 12),
          predecessors: ['A'],
        },
      ],
      precision: 'minute',
    })
    const preview = scheduler.preview({ taskId: 'B', start: utc(5, 10, 30) })
    expect(preview.canCommit).toBe(false)
    expect(preview.reasons[0]).toMatchObject({
      code: 'predecessor-constraint',
      taskId: 'B',
      predecessorId: 'A',
      predecessorEnd: utc(5, 11),
      taskStart: utc(5, 10, 30),
    })
    expect(preview.changes).toEqual([])
    expect(() => scheduler.commit(preview)).toThrowError(/不可提交/)
  })

  it('循环依赖被检测并阻止，不死循环', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        {
          id: 'A',
          label: 'A',
          start: utc(5, 9),
          end: utc(5, 10),
          predecessors: ['B'],
        },
        {
          id: 'B',
          label: 'B',
          start: utc(5, 10),
          end: utc(5, 11),
          predecessors: ['A'],
        },
      ],
      precision: 'minute',
    })
    const preview = scheduler.preview({ taskId: 'A', end: utc(5, 11) })
    expect(preview.canCommit).toBe(false)
    expect(preview.reasons[0]).toMatchObject({
      code: 'dependency-cycle',
      taskIds: ['A', 'B'],
    })
    expect(preview.changes).toEqual([])
  })

  it('依赖传导无可行时段时整体阻塞', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 11) },
        {
          id: 'B',
          label: 'B',
          start: utc(5, 11),
          end: utc(5, 12),
          resourceIds: ['r'],
          predecessors: ['A'],
        },
      ],
      resources: [
        {
          id: 'r',
          policy: 'avoid',
          calendar: { type: 'weekly', workingDays: [1], shifts: [] },
        },
      ],
      precision: 'minute',
    })
    const preview = scheduler.preview({ taskId: 'A', end: utc(5, 11, 30) })
    expect(preview.canCommit).toBe(false)
    expect(preview.reasons[0]).toMatchObject({
      code: 'no-feasible-time',
      taskId: 'B',
    })
    expect(() => scheduler.commit(preview)).toThrowError(/不可提交/)
    expect(scheduler.getTask('A')!.end).toBe(utc(5, 11))
  })

  it('预览稳定、回原位无副作用、提交原子且旧预览失效', () => {
    const sourceTasks: GanttTask[] = [
      { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 11), resourceIds: ['device'] },
      { id: 'B', label: 'B', start: utc(5, 11), end: utc(5, 12), resourceIds: ['device'] },
      {
        id: 'C',
        label: 'C',
        start: utc(5, 12),
        end: utc(5, 13),
        resourceIds: ['device'],
        predecessors: ['B'],
      },
    ]
    const sourceSnapshot = structuredClone(sourceTasks)
    const scheduler = new GanttScheduler({
      tasks: sourceTasks,
      resources: [{ id: 'device', policy: 'warn' }],
      precision: 'minute',
    })
    const edit = { taskId: 'A', end: utc(5, 11, 30) }
    const first = scheduler.preview(edit)
    const second = scheduler.preview(edit)
    expect(second).toEqual(first)
    expect(scheduler.getTasks()).toEqual(sourceSnapshot)
    expect(sourceTasks).toEqual(sourceSnapshot)
    expect(scheduler.revision).toBe(0)

    const back = scheduler.preview({ taskId: 'A', end: utc(5, 11) })
    expect(back.canCommit).toBe(true)
    expect(back.changes).toEqual([])
    expect(back.conflicts).toEqual([])
    expect(back.warnings).toEqual([])
    expect(scheduler.commit(back)).toEqual([])
    expect(scheduler.revision).toBe(0)

    const emptyEdit = scheduler.preview({ taskId: 'A' })
    expect(emptyEdit.changes).toEqual([])
    expect(scheduler.commit(emptyEdit)).toEqual([])

    const committed = scheduler.commit(first)
    expect(committed).toHaveLength(1)
    expect(scheduler.revision).toBe(1)
    expect(scheduler.getTask('A')!.end).toBe(utc(5, 11, 30))
    expect(sourceTasks).toEqual(sourceSnapshot)
    expect(() => scheduler.commit(first)).toThrowError(/过期/)

    const avoidScheduler = new GanttScheduler({
      tasks: sourceTasks,
      resources: [{ id: 'device', policy: 'avoid' }],
      precision: 'minute',
    })
    const avoidEdit = { taskId: 'A', end: utc(5, 11, 30) }
    const avoidPreview = avoidScheduler.preview(avoidEdit)
    expect(avoidPreview.canCommit).toBe(true)
    const returned = avoidScheduler.commit(avoidPreview)
    expect(returned).toHaveLength(3)
    expect(avoidScheduler.revision).toBe(1)
    expect(avoidScheduler.getTask('B')!.start).toBe(utc(5, 11, 30))
    expect(avoidScheduler.getTask('C')!.start).toBe(utc(5, 12, 30))
    expect(sourceTasks).toEqual(sourceSnapshot)
  })

  it('深依赖链迭代传导不栈溢出', () => {
    const count = 1200
    const base = utc(1)
    const tasks: GanttTask[] = []
    for (let i = 0; i < count; i++) {
      tasks.push({
        id: `T${i}`,
        label: `任务${i}`,
        start: base + i * DAY,
        end: base + (i + 1) * DAY,
        predecessors: i === 0 ? undefined : [`T${i - 1}`],
      })
    }
    const scheduler = new GanttScheduler({ tasks })
    const preview = scheduler.preview({ taskId: 'T0', end: base + 2 * DAY })
    expect(preview.canCommit).toBe(true)
    expect(preview.changes).toHaveLength(count)
    const last = preview.changes.find((change) => change.taskId === `T${count - 1}`)!.after
    expect(last.start).toBe(base + count * DAY)
    expect(last.end).toBe(base + (count + 1) * DAY)
  })
})

describe('边界与输入校验', () => {
  it('半开区间相邻不算冲突', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 10, 30), resourceIds: ['r'] },
        { id: 'B', label: 'B', start: utc(5, 11), end: utc(5, 12), resourceIds: ['r'] },
      ],
      resources: [{ id: 'r', policy: 'forbid' }],
      precision: 'minute',
    })
    const touching = scheduler.preview({ taskId: 'A', end: utc(5, 11) })
    expect(touching.canCommit).toBe(true)
    expect(touching.conflicts).toEqual([])

    const overlapping = scheduler.preview({ taskId: 'A', end: utc(5, 11, 30) })
    expect(overlapping.canCommit).toBe(false)
    expect(overlapping.conflicts[0]!.range).toEqual({
      start: utc(5, 11),
      end: utc(5, 11, 30),
    })
  })

  it('里程碑零工期移动不产生资源冲突', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        { id: 'B', label: 'B', start: utc(5, 9), end: utc(5, 10), resourceIds: ['r'] },
        {
          id: 'M',
          label: '里程碑',
          start: utc(5, 9),
          end: utc(5, 9),
          milestone: true,
          resourceIds: ['r'],
        },
      ],
      resources: [{ id: 'r', policy: 'forbid' }],
      precision: 'minute',
    })
    const preview = scheduler.preview({ taskId: 'M', start: utc(5, 9, 30) })
    expect(preview.canCommit).toBe(true)
    expect(preview.conflicts).toEqual([])
    expect(preview.changes[0]!.after).toMatchObject({
      start: utc(5, 9, 30),
      end: utc(5, 9, 30),
      milestone: true,
    })
    scheduler.commit(preview)
    expect(scheduler.getTask('M')!.start).toBe(utc(5, 9, 30))
  })

  it('非法输入与非法编辑被拒绝', () => {
    expect(
      () =>
        new GanttScheduler({
          tasks: [
            { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 10) },
            { id: 'A', label: '重复', start: utc(5, 9), end: utc(5, 10) },
          ],
        }),
    ).toThrowError(/重复/)

    expect(
      () =>
        new GanttScheduler({
          tasks: [
            {
              id: 'A',
              label: 'A',
              start: utc(5, 9),
              end: utc(5, 10),
              predecessors: ['missing'],
            },
          ],
        }),
    ).toThrowError(/前置任务不存在/)

    expect(
      () =>
        new GanttScheduler({
          tasks: [{ id: 'A', label: 'A', start: utc(5, 11), end: utc(5, 10) }],
        }),
    ).toThrowError(/start 不能晚于 end/)

    const scheduler = new GanttScheduler({
      tasks: [{ id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 10) }],
      precision: 'minute',
    })
    expect(() => scheduler.preview({ taskId: 'missing', end: utc(5, 11) })).toThrowError(
      /任务不存在/,
    )
    expect(() => scheduler.preview({ taskId: 'A', end: utc(5, 11), duration: HOUR })).toThrowError(
      /不能同时提供/,
    )
    expect(() => scheduler.preview({ taskId: 'A', start: utc(5, 9), end: utc(5, 9) })).toThrowError(
      /工期必须大于 0/,
    )
    expect(() => scheduler.preview({ taskId: 'A', end: utc(5, 8) })).toThrowError(
      /不能早于任务 start/,
    )
    expect(scheduler.getTask('A')!.start).toBe(utc(5, 9))
    expect(scheduler.getTask('A')!.end).toBe(utc(5, 10))
  })
})

describe('内部只读数据共享', () => {
  it('共享稳定任务、下标与稀疏后继，提交原位更新且输入隔离', () => {
    const bPredecessors = ['A', 'A']
    const bResources = ['r', 'r']
    const tasks: GanttTask[] = [
      { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 10) },
      {
        id: 'B',
        label: 'B',
        start: utc(5, 10),
        end: utc(5, 11),
        predecessors: bPredecessors,
        resourceIds: bResources,
      },
      { id: 'C', label: 'C', start: utc(5, 11), end: utc(5, 12) },
    ]
    const scheduler = new GanttScheduler({ tasks, precision: 'minute' })
    const data = getGanttSchedulerData(scheduler)
    const { tasks: stored, taskIndex, successors } = data
    expect(data.flatProject).toBe(true)
    expect(stored).toHaveLength(3)
    expect(stored[0]).not.toBe(tasks[0])
    expect(taskIndex.get('A')).toBe(0)
    expect(taskIndex.get('B')).toBe(1)
    expect(taskIndex.get('C')).toBe(2)
    expect(successors.get('A')).toEqual(['B'])
    expect(successors.has('B')).toBe(false)
    expect(successors.has('C')).toBe(false)
    expect(stored[1]!.predecessors).toEqual(['A'])
    expect(stored[1]!.resourceIds).toEqual(['r'])

    bPredecessors.push('C')
    bResources.push('other')
    expect(stored[1]!.predecessors).toEqual(['A'])
    expect(stored[1]!.resourceIds).toEqual(['r'])

    const preview = scheduler.preview({ taskId: 'C', end: utc(5, 12, 30) })
    expect(preview.canCommit).toBe(true)
    scheduler.commit(preview)
    const next = getGanttSchedulerData(scheduler)
    expect(next.tasks).toBe(stored)
    expect(next.taskIndex).toBe(taskIndex)
    expect(next.successors).toBe(successors)
    expect(stored[2]!.end).toBe(utc(5, 12, 30))
  })

  it('项目标识满足 (projectId ?? id) === id 才判定可复用扁平视图', () => {
    const base = { label: 'T', start: utc(5, 9), end: utc(5, 10) }
    const flat = [
      { ...base, id: 'A' },
      { ...base, id: 'B', projectId: 'B' },
    ]
    const grouped = [
      { ...base, id: 'A', projectId: 'A' },
      { ...base, id: 'B', projectId: 'group' },
    ]
    expect(getGanttSchedulerData(new GanttScheduler({ tasks: flat })).flatProject).toBe(true)
    expect(getGanttSchedulerData(new GanttScheduler({ tasks: grouped })).flatProject).toBe(false)
  })

  it('非排期器实例不能读取内部数据', () => {
    expect(() => getGanttSchedulerData({} as GanttScheduler)).toThrowError(/GanttScheduler/)
  })
})

describe('中断任务起止缩放净工时', () => {
  function makeScheduler(): GanttScheduler {
    return new GanttScheduler({
      tasks: [
        {
          id: 'T',
          label: 'T',
          start: utc(5, 9),
          end: utc(5, 14),
          segments: [
            { start: utc(5, 9), end: utc(5, 11) },
            { start: utc(5, 13), end: utc(5, 14) },
          ],
          interruptible: true,
          resourceIds: ['r'],
        },
      ],
      resources: [{ id: 'r', calendar: splitDay }],
      precision: 'minute',
    })
  }

  it('结束拖至 13:30 按净工时排为 09–11、13–13:30', () => {
    const preview = makeScheduler().preview({ taskId: 'T', end: utc(5, 13, 30) })
    expect(preview.canCommit).toBe(true)
    expect(preview.changes[0]!.after).toMatchObject({
      start: utc(5, 9),
      end: utc(5, 13, 30),
      segments: [
        { start: utc(5, 9), end: utc(5, 11) },
        { start: utc(5, 13), end: utc(5, 13, 30) },
      ],
    })
  })

  it('起点与终点同时缩放按区间内实际共同可工作时长换算', () => {
    const preview = makeScheduler().preview({
      taskId: 'T',
      start: utc(5, 10),
      end: utc(5, 13, 30),
    })
    expect(preview.canCommit).toBe(true)
    expect(preview.changes[0]!.after).toMatchObject({
      start: utc(5, 10),
      end: utc(5, 13, 30),
      segments: [
        { start: utc(5, 10), end: utc(5, 11) },
        { start: utc(5, 13), end: utc(5, 13, 30) },
      ],
    })
  })

  it('移动仍保留净工时并跳过午休', () => {
    const preview = makeScheduler().preview({ taskId: 'T', start: utc(5, 10) })
    expect(preview.canCommit).toBe(true)
    expect(preview.changes[0]!.after).toMatchObject({
      start: utc(5, 10),
      end: utc(5, 15),
      segments: [
        { start: utc(5, 10), end: utc(5, 11) },
        { start: utc(5, 13), end: utc(5, 15) },
      ],
    })
  })

  it('无日历显式分段缩短首尾保留原分段且不推走避让任务', () => {
    const makeScheduler = () => {
      const scheduler = new GanttScheduler({
        tasks: [
          {
            id: 'A',
            label: 'A',
            start: utc(5, 9),
            end: utc(5, 12),
            resourceIds: ['device'],
            interruptible: true,
          },
          {
            id: 'B',
            label: 'B',
            start: utc(5, 13),
            end: utc(5, 15),
            resourceIds: ['device'],
          },
        ],
        resources: [{ id: 'device', policy: 'avoid' }],
        precision: 'minute',
      })
      const avoided = scheduler.preview({ taskId: 'B', start: utc(5, 11) })
      expect(avoided.canCommit).toBe(true)
      scheduler.commit(avoided)
      expect(scheduler.getTask('A')).toMatchObject({
        start: utc(5, 9),
        end: utc(5, 14),
        segments: [
          { start: utc(5, 9), end: utc(5, 11) },
          { start: utc(5, 13), end: utc(5, 14) },
        ],
      })
      expect(scheduler.getTask('B')).toMatchObject({ start: utc(5, 11), end: utc(5, 13) })
      return scheduler
    }
    const workTotal = (segments: readonly { start: number; end: number }[]): number =>
      segments.reduce((sum, segment) => sum + segment.end - segment.start, 0)

    const tailScheduler = makeScheduler()
    const tail = tailScheduler.preview({ taskId: 'A', end: utc(5, 13, 30) })
    expect(tail.canCommit).toBe(true)
    expect(previewTaskIds(tail.changes)).toEqual(['A'])
    expect(tail.changes[0]!.after).toMatchObject({
      start: utc(5, 9),
      end: utc(5, 13, 30),
      segments: [
        { start: utc(5, 9), end: utc(5, 11) },
        { start: utc(5, 13), end: utc(5, 13, 30) },
      ],
    })
    expect(workTotal(tail.changes[0]!.after.segments!)).toBe(2.5 * HOUR)
    expect(tail.conflicts).toEqual([])
    tailScheduler.commit(tail)
    expect(tailScheduler.getTask('B')).toMatchObject({ start: utc(5, 11), end: utc(5, 13) })

    const headScheduler = makeScheduler()
    const head = headScheduler.preview({
      taskId: 'A',
      start: utc(5, 9, 30),
      end: utc(5, 14),
    })
    expect(head.canCommit).toBe(true)
    expect(previewTaskIds(head.changes)).toEqual(['A'])
    expect(head.changes[0]!.after).toMatchObject({
      start: utc(5, 9, 30),
      end: utc(5, 14),
      segments: [
        { start: utc(5, 9, 30), end: utc(5, 11) },
        { start: utc(5, 13), end: utc(5, 14) },
      ],
    })
    expect(workTotal(head.changes[0]!.after.segments!)).toBe(2.5 * HOUR)
    expect(head.conflicts).toEqual([])
    expect(head.changes.find((change) => change.taskId === 'B')).toBeUndefined()

    const expectTrim = (
      edit: { start?: number; end?: number },
      expected: Pick<GanttTask, 'start' | 'end' | 'segments'>,
      duration: number,
    ) => {
      const scheduler = makeScheduler()
      const preview = scheduler.preview({ taskId: 'A', ...edit })
      expect(preview.canCommit).toBe(true)
      expect(previewTaskIds(preview.changes)).toEqual(['A'])
      expect(preview.changes[0]!.after).toMatchObject(expected)
      expect(workTotal(preview.changes[0]!.after.segments!)).toBe(duration)
      expect(preview.conflicts).toEqual([])
      scheduler.commit(preview)
      expect(scheduler.getTask('B')).toMatchObject({ start: utc(5, 11), end: utc(5, 13) })
    }
    const firstOnly: Pick<GanttTask, 'start' | 'end' | 'segments'> = {
      start: utc(5, 9),
      end: utc(5, 11),
      segments: [{ start: utc(5, 9), end: utc(5, 11) }],
    }
    const secondOnly: Pick<GanttTask, 'start' | 'end' | 'segments'> = {
      start: utc(5, 13),
      end: utc(5, 14),
      segments: [{ start: utc(5, 13), end: utc(5, 14) }],
    }
    expectTrim({ end: utc(5, 12) }, firstOnly, 2 * HOUR)
    expectTrim({ end: utc(5, 13) }, firstOnly, 2 * HOUR)
    expectTrim({ start: utc(5, 12), end: utc(5, 14) }, secondOnly, HOUR)
    expectTrim({ start: utc(5, 11), end: utc(5, 14) }, secondOnly, HOUR)

    const emptyTailScheduler = makeScheduler()
    expect(() => emptyTailScheduler.preview({ taskId: 'A', end: utc(5, 9) })).toThrowError(
      /工期必须大于 0/,
    )
    expect(emptyTailScheduler.getTask('B')).toMatchObject({ start: utc(5, 11), end: utc(5, 13) })
    expect(emptyTailScheduler.revision).toBe(1)

    const emptyHeadScheduler = makeScheduler()
    expect(() =>
      emptyHeadScheduler.preview({ taskId: 'A', start: utc(5, 14), end: utc(5, 14) }),
    ).toThrowError(/工期必须大于 0/)
    expect(emptyHeadScheduler.getTask('B')).toMatchObject({ start: utc(5, 11), end: utc(5, 13) })
    expect(emptyHeadScheduler.revision).toBe(1)
  })
})

describe('循环检测与传播子图', () => {
  it('仅延长叶节点 D 不被上游分支的 B/C 环阻断', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        { id: 'A', label: 'A', start: utc(5, 9), end: utc(5, 10) },
        {
          id: 'B',
          label: 'B',
          start: utc(5, 10),
          end: utc(5, 11),
          predecessors: ['A', 'C'],
        },
        {
          id: 'C',
          label: 'C',
          start: utc(5, 11),
          end: utc(5, 12),
          predecessors: ['B'],
        },
        {
          id: 'D',
          label: 'D',
          start: utc(5, 10),
          end: utc(5, 11),
          predecessors: ['A'],
        },
      ],
      precision: 'minute',
    })

    const leaf = scheduler.preview({ taskId: 'D', end: utc(5, 12) })
    expect(leaf.canCommit).toBe(true)
    expect(leaf.reasons).toEqual([])
    expect(previewTaskIds(leaf.changes)).toEqual(['D'])
    expect(leaf.changes[0]!.after).toMatchObject({
      start: utc(5, 10),
      end: utc(5, 12),
    })

    const branch = scheduler.preview({ taskId: 'A', end: utc(5, 11) })
    expect(branch.canCommit).toBe(false)
    expect(branch.reasons[0]).toMatchObject({
      code: 'dependency-cycle',
      taskIds: ['B', 'C'],
    })
  })

  it('自动避让新增分支存在循环时阻止而非死循环', () => {
    const scheduler = new GanttScheduler({
      tasks: [
        {
          id: 'X',
          label: 'X',
          start: utc(5, 9),
          end: utc(5, 11),
          resourceIds: ['device'],
        },
        {
          id: 'Y',
          label: 'Y',
          start: utc(5, 11),
          end: utc(5, 12),
          resourceIds: ['device'],
        },
        {
          id: 'Z',
          label: 'Z',
          start: utc(5, 12),
          end: utc(5, 13),
          resourceIds: ['device'],
          predecessors: ['Y', 'W'],
        },
        {
          id: 'W',
          label: 'W',
          start: utc(5, 13),
          end: utc(5, 14),
          resourceIds: ['device'],
          predecessors: ['Z'],
        },
      ],
      resources: [{ id: 'device', policy: 'avoid' }],
      precision: 'minute',
    })
    const preview = scheduler.preview({ taskId: 'X', end: utc(5, 11, 30) })
    expect(preview.canCommit).toBe(false)
    expect(preview.reasons[0]).toMatchObject({
      code: 'dependency-cycle',
      taskIds: ['Z', 'W'],
    })
    expect(() => scheduler.commit(preview)).toThrowError(/不可提交/)
    expect(scheduler.revision).toBe(0)
    expect(scheduler.getTask('X')!.end).toBe(utc(5, 11))
    expect(scheduler.getTask('Y')!.start).toBe(utc(5, 11))
  })
})

describe('长链预览性能', () => {
  const HALF_HOUR = 30 * MINUTE
  const chainBase = utc(1)

  function buildDeviceChain(count: number): GanttTask[] {
    const tasks: GanttTask[] = []
    for (let i = 0; i < count; i++) {
      tasks.push({
        id: `T${i}`,
        label: `任务${i}`,
        start: chainBase + i * HALF_HOUR,
        end: chainBase + (i + 1) * HALF_HOUR,
        resourceIds: ['device'],
        predecessors: i === 0 ? undefined : [`T${i - 1}`],
      })
    }
    return tasks
  }

  function measure(count: number, repeats: number): number {
    const scheduler = new GanttScheduler({
      tasks: buildDeviceChain(count),
      resources: [{ id: 'device', policy: 'avoid' }],
      precision: 'minute',
    })
    const edit = { taskId: 'T0', end: chainBase + HOUR }
    for (let i = 0; i < 5; i++) scheduler.preview(edit)
    let preview = scheduler.preview(edit)
    const started = performance.now()
    for (let i = 0; i < repeats; i++) preview = scheduler.preview(edit)
    const elapsed = performance.now() - started
    expect(preview.canCommit).toBe(true)
    expect(preview.changes).toHaveLength(count)
    const last = preview.changes[count - 1]!.after
    expect(last.start).toBe(chainBase + count * HALF_HOUR)
    expect(last.end).toBe(chainBase + (count + 1) * HALF_HOUR)
    return elapsed
  }

  it('同设备连续依赖链增长趋于线性或 n log n', () => {
    const small = Math.min(measure(1500, 20), measure(1500, 20), measure(1500, 20))
    const large = Math.min(measure(3000, 20), measure(3000, 20), measure(3000, 20))
    expect(large / Math.max(small, 0.01)).toBeLessThan(3)
  })
})
