import { describe, expect, it, vi } from 'vitest'

import {
  createGanttTheme,
  defaultGanttTheme,
  GanttGrid,
  GanttScheduler,
  type GanttResource,
  type GanttRow,
  type GanttTask,
  type GanttTaskBarPaintInfo,
  type GanttTaskStyle,
  type GanttTheme,
} from '../src/index'
import { isLightColor, mixColor, withAlpha } from '../src/theme'
import { createFakeCanvas, FakeEventTarget } from './testing/fake-canvas'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const T0 = Date.UTC(2026, 0, 1)

/** 2026 年 1 月 UTC 时间：day 从 1 开始 */
function utc(day: number, hour = 0): number {
  return T0 + (day - 1) * DAY + hour * HOUR
}

function makeTask(
  id: string,
  start: number,
  end: number,
  extra: Partial<GanttTask> = {},
): GanttTask {
  return { id, label: id, start, end, ...extra }
}

describe('GanttGrid 共享纵向布局：窗口、折叠、动态行高与锚点', () => {
  it('64px/96px 取最大、左侧变小、上方高度变化保持锚点与折叠边界', () => {
    const rows: GanttRow[] = [
      { id: 'p1', label: '项目一', baseHeight: 64 },
      { id: 'p1-a', label: '阶段 A', parentId: 'p1', baseHeight: 96 },
      { id: 'p1-b', label: '阶段 B', parentId: 'p1', baseHeight: 40 },
      { id: 'p2', label: '项目二', baseHeight: 80 },
      { id: 'p2-a', label: '阶段 C', parentId: 'p2', baseHeight: 120 },
      { id: 'p3', label: '项目三', baseHeight: 72 },
    ]
    const tasks = [
      makeTask('a1', utc(1), utc(4), { projectId: 'p1-a' }),
      makeTask('a2', utc(2), utc(5), { projectId: 'p1-a' }),
      makeTask('b1', utc(1), utc(2), { projectId: 'p1-b' }),
      makeTask('c1', utc(3), utc(4), { projectId: 'p2-a' }),
    ]
    const scheduler = new GanttScheduler({ tasks })
    const grid = new GanttGrid({
      scheduler,
      rows,
      height: 44 + 500,
      headerHeight: 44,
      overscan: 2,
      viewRange: { start: utc(1), end: utc(20) },
      measureLeftRow: (row) => row.row.baseHeight as number,
    })

    const initial = grid.getFrame()
    expect(initial.headerHeight).toBe(44)
    expect(initial.rows.map((row) => [row.id, row.height])).toEqual([
      ['p1', 64],
      ['p1-a', 96],
      ['p1-b', 40],
      ['p2', 80],
      ['p2-a', 120],
      ['p3', 72],
    ])
    expect(initial.rows[1]!.depth).toBe(1)
    expect(initial.rows[1]!.taskCount).toBe(2)
    expect(initial.totalHeight).toBe(472)

    grid.setViewportSize({ height: 44 + 100 })
    grid.setScrollTop(70)
    let frame = grid.getFrame()
    expect(frame.viewportHeight).toBe(144)
    expect(frame.bodyHeight).toBe(100)
    expect(frame.rows.find((row) => row.id === 'p1-a')!.y).toBe(44 + 64 - 70)

    // 上方行 64 -> 96：锚点行 p1-a 的 y 保持不变，scrollTop 随上方高度增加
    rows[0]!.baseHeight = 100
    frame = grid.render()
    expect(frame.scrollTop).toBe(106)
    expect(frame.rows.find((row) => row.id === 'p1-a')!.y).toBe(44 + 64 - 70)
    expect(frame.rows.find((row) => row.id === 'p1')!.height).toBe(100)
    expect(frame.totalHeight).toBe(472 + 36)

    // 上方行缩回 64：锚点仍不变
    rows[0]!.baseHeight = 64
    frame = grid.render()
    expect(frame.scrollTop).toBe(70)
    expect(frame.rows.find((row) => row.id === 'p1-a')!.y).toBe(44 + 64 - 70)
    expect(frame.totalHeight).toBe(472)

    // 左侧测量变小但仍不低于右侧两 lane 高度（60）
    rows[1]!.baseHeight = 40
    frame = grid.render()
    const stageA = frame.rows.find((row) => row.id === 'p1-a')!
    expect(stageA.height).toBe(60)
    expect(stageA.y).toBe(44 + 64 - 70)
    expect(frame.scrollTop).toBe(70)
    expect(frame.totalHeight).toBe(472 - 36)

    // 折叠：锚点被隐藏时退回被折叠行；折叠下方子树时锚点保持
    expect(grid.setExpanded('p1', false)).toBe(true)
    expect(grid.isExpanded('p1')).toBe(false)
    frame = grid.getFrame()
    expect(frame.scrollTop).toBe(0)
    expect(frame.rows.map((row) => row.id)).toEqual(['p1', 'p2', 'p2-a', 'p3'])
    expect(frame.totalHeight).toBe(64 + 80 + 120 + 72)
    expect(grid.setExpanded('p1', true)).toBe(true)
    expect(grid.toggleExpanded('p1')).toBe(true)
    expect(grid.isExpanded('p1')).toBe(false)
    expect(grid.toggleExpanded('p1')).toBe(true)

    grid.setScrollTop(180)
    expect(grid.setExpanded('p2', false)).toBe(true)
    frame = grid.getFrame()
    expect(frame.scrollTop).toBe(180)
    expect(frame.rows.some((row) => row.id === 'p2-a')).toBe(false)
    expect(frame.totalHeight).toBe(436 - 120)
    expect(frame.rows.find((row) => row.id === 'p3')!.y).toBe(44 + 64 + 60 + 40 + 80 - 180)
    // 对扁平行或未知行不产生折叠副作用
    expect(grid.setExpanded('p3', false)).toBe(false)
    expect(grid.setExpanded('missing', false)).toBe(false)
  })

  it('百万行扁平列表窗口只访问可见与缓冲行', () => {
    const count = 1_000_000
    const rows: GanttRow[] = Array.from({ length: count }, (_, i) => ({
      id: `r${i}`,
      label: `r${i}`,
    }))
    const scheduler = new GanttScheduler({ tasks: [] })
    let measureCalls = 0
    const grid = new GanttGrid({
      scheduler,
      rows,
      height: 44 + 320,
      headerHeight: 44,
      overscan: 2,
      viewRange: { start: utc(1), end: utc(10) },
      measureLeftRow: () => {
        measureCalls++
        return 40
      },
    })
    let frame = grid.getFrame()
    expect(frame.rowCount).toBe(count)
    expect(frame.rows.length).toBeLessThanOrEqual(16)
    expect(frame.totalHeight).toBeGreaterThan(32_000_000)
    // 最多两轮测量收敛，调用量只与可见/缓冲行相关，与百万总行数无关
    expect(measureCalls).toBeLessThanOrEqual(32)

    measureCalls = 0
    grid.setScrollTop(500_000 * 32)
    frame = grid.getFrame()
    expect(frame.rows.length).toBeLessThanOrEqual(16)
    expect(frame.rows.some((row) => row.id === 'r0')).toBe(false)
    expect(frame.visibleStart).toBeGreaterThan(499_990)
    expect(frame.visibleStart).toBeLessThan(500_020)
    const visible = frame.rows.filter((row) => row.visible)
    expect(visible.length).toBeGreaterThan(0)
    expect(visible[0]!.id).toBe(`r${frame.visibleStart}`)
    expect(measureCalls).toBeLessThanOrEqual(32)
    expect(frame.maxScrollTop).toBeGreaterThan(31_000_000)
  })
})

describe('GanttGrid 指针缩放、平移与生命周期', () => {
  it('指针锚定连续缩放、Shift 平移、表头拖动平移与事件解绑', () => {
    const target = new FakeEventTarget()
    const keyTarget = new FakeEventTarget()
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [makeTask('t1', utc(5), utc(8), { projectId: 'p1' })],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 1000,
      height: 44 + 300,
      headerHeight: 44,
      viewRange: { start: T0, end: T0 + 365 * DAY },
      eventTarget: target.asEventTarget(),
      keyTarget: keyTarget.asEventTarget(),
      now: () => utc(10),
    })
    expect(target.listenerCount('pointerdown')).toBe(1)
    expect(target.listenerCount('wheel')).toBe(1)
    expect(keyTarget.listenerCount('keydown')).toBe(1)

    const anchorX = 250
    const anchorTime = grid.xToTime(anchorX)
    const spanBefore = grid.getViewRange().end - grid.getViewRange().start
    expect(grid.handleWheel({ x: anchorX, deltaY: -300, ctrlKey: true })).toBe(true)
    expect(Math.abs(grid.xToTime(anchorX) - anchorTime)).toBeLessThan(1)
    expect(grid.getViewRange().end - grid.getViewRange().start).toBeLessThan(spanBefore)
    for (let i = 0; i < 60; i++) {
      grid.handleWheel({ x: anchorX, deltaY: -600, ctrlKey: true })
    }
    const zoomedSpan = grid.getViewRange().end - grid.getViewRange().start
    expect(zoomedSpan).toBeCloseTo(MINUTE, 3)
    expect(Math.abs(grid.xToTime(anchorX) - anchorTime)).toBeLessThan(1)

    // Shift + 滚轮平移时间轴
    grid.setTimeRange(T0, T0 + 30 * DAY)
    const panBefore = grid.getViewRange()
    const pxPerDay = 1000 / 30
    expect(grid.handleWheel({ x: 0, deltaY: 100, shiftKey: true })).toBe(true)
    expect(grid.getViewRange().start - panBefore.start).toBeCloseTo((100 / pxPerDay) * DAY, 4)

    // 绑定到事件目标的 Ctrl 滚轮：指针为锚缩放并阻止默认滚动
    const boundAnchor = 200
    const boundTime = grid.xToTime(boundAnchor)
    const spanBeforeEvent = grid.getViewRange().end - grid.getViewRange().start
    const wheelEvent = target.dispatch('wheel', {
      offsetX: boundAnchor,
      offsetY: 100,
      deltaY: -200,
      ctrlKey: true,
    })
    expect(wheelEvent.defaultPrevented).toBe(true)
    expect(grid.getViewRange().end - grid.getViewRange().start).toBeLessThan(spanBeforeEvent)
    expect(Math.abs(grid.xToTime(boundAnchor) - boundTime)).toBeLessThan(1)

    // 表头指针拖动平移
    const beforePanDrag = grid.getViewRange().start
    target.dispatch('pointerdown', { offsetX: 100, offsetY: 10, button: 0, pointerId: 1 })
    target.dispatch('pointermove', { offsetX: 60, offsetY: 10, pointerId: 1 })
    target.dispatch('pointerup', { offsetX: 60, offsetY: 10, pointerId: 1 })
    expect(grid.getViewRange().start).toBeGreaterThan(beforePanDrag)

    const rangeAtDestroy = grid.getViewRange()
    grid.destroy()
    expect(target.totalListeners()).toBe(0)
    expect(keyTarget.totalListeners()).toBe(0)
    target.dispatch('wheel', { offsetX: 200, deltaY: -200, ctrlKey: true })
    expect(grid.getViewRange()).toEqual(rangeAtDestroy)
    expect(grid.handleWheel({ x: 200, deltaY: -200, ctrlKey: true })).toBe(false)
  })

  it('注入帧调度合并请求并在销毁时取消待执行帧', () => {
    const pending = new Map<number, () => void>()
    const cancelled: number[] = []
    let nextId = 1
    const scheduler = new GanttScheduler({
      tasks: [makeTask('t1', utc(1), utc(2), { projectId: 'p1' })],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      width: 500,
      height: 200,
      viewRange: { start: utc(1), end: utc(11) },
      scheduleFrame: (callback) => {
        const id = nextId++
        pending.set(id, callback)
        return id
      },
      cancelFrame: (handle) => {
        cancelled.push(handle)
        pending.delete(handle)
      },
    })
    let frames = 0
    grid.on('frame', () => frames++)
    grid.panByPx(10)
    grid.panByPx(20)
    expect(pending.size).toBe(1)
    expect(frames).toBe(0)
    const [handle, callback] = Array.from(pending.entries())[0]!
    pending.delete(handle)
    callback()
    expect(frames).toBe(1)
    const before = grid.getViewRange().start
    expect(before).toBeGreaterThan(utc(1))

    grid.panByPx(10)
    expect(pending.size).toBe(1)
    grid.destroy()
    expect(pending.size).toBe(0)
    expect(cancelled.length).toBe(1)
  })
})

describe('GanttGrid 项目行与资源行共享任务同步', () => {
  it('同一任务多资源行展示，改动在一处提交后三处同步', () => {
    const resources: GanttResource[] = [
      { id: 'r1', label: '张三' },
      { id: 'r2', label: '李四' },
      { id: 'r3', label: '空闲' },
    ]
    const tasks = [
      makeTask('t1', utc(1), utc(4), { projectId: 'p1', resourceIds: ['r1', 'r2'] }),
      makeTask('t2', utc(2), utc(5), { projectId: 'p1', resourceIds: ['r1'] }),
      makeTask('t3', utc(3), utc(4), { projectId: 'p2', resourceIds: ['r2'] }),
    ]
    const scheduler = new GanttScheduler({ tasks, resources })
    const grid = new GanttGrid({
      scheduler,
      rows: [
        { id: 'p1', label: '项目一' },
        { id: 'p2', label: '项目二' },
      ],
      resources,
      width: 800,
      height: 44 + 50,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(2),
    })
    const commitEvents: { taskId: string }[][] = []
    grid.on('commit', (changes) => {
      commitEvents.push(changes.map((change) => ({ taskId: change.taskId })))
    })

    const projectFrame = grid.getFrame()
    expect(projectFrame.rows.find((row) => row.id === 'p1')!.height).toBe(60)
    expect(projectFrame.rows.find((row) => row.id === 'p1')!.taskCount).toBe(2)
    grid.setScrollTop(10)
    expect(grid.scrollTop).toBe(10)

    // 切换资源视图：滚动、视口、表头高度保持一致
    grid.setView('resource')
    let frame = grid.getFrame()
    expect(frame.view).toBe('resource')
    expect(frame.scrollTop).toBe(10)
    expect(frame.headerHeight).toBe(44)
    expect(frame.viewportHeight).toBe(94)
    expect(frame.rows.map((row) => [row.id, row.height, row.taskCount])).toEqual([
      ['r1', 60, 2],
      ['r2', 60, 2],
      ['r3', 32, 0],
    ])
    const r1Tasks = grid.getRowTasks('r1')
    const r2Tasks = grid.getRowTasks('r2')
    expect(r1Tasks.map((task) => task.id).sort()).toEqual(['t1', 't2'])
    expect(r2Tasks.map((task) => task.id).sort()).toEqual(['t1', 't3'])
    expect(r1Tasks.find((task) => task.id === 't1')).toBe(r2Tasks.find((task) => task.id === 't1'))

    // 同一任务在 r1 与 r2 行各自命中（滚动后两者均落在视口内）
    const midX = grid.timeToX(utc(1) + DAY / 2)
    const r1Hit = grid.hitTest(midX, 50)
    expect(r1Hit).toMatchObject({ kind: 'task', taskId: 't1', rowId: 'r1' })
    grid.setScrollTop(60)
    const r2Hit = grid.hitTest(midX, 60)
    expect(r2Hit).toMatchObject({ kind: 'task', taskId: 't1', rowId: 'r2' })

    // 在 r1 视图移动 t1 +1 天并提交一次
    const drag = grid.beginDrag({ taskId: 't1', mode: 'move', originTime: utc(1) })
    expect(drag?.canCommit).toBe(true)
    const next = grid.updateDrag(utc(2))
    expect(next?.canCommit).toBe(true)
    const result = grid.endDrag(true)
    expect(result.committed).toBe(true)
    expect(scheduler.revision).toBe(1)
    expect(commitEvents).toHaveLength(1)
    expect(commitEvents[0]).toHaveLength(1)

    const updatedR1 = grid.getRowTasks('r1').find((task) => task.id === 't1')!
    const updatedR2 = grid.getRowTasks('r2').find((task) => task.id === 't1')!
    expect(updatedR1).toBe(updatedR2)
    expect(updatedR1.start).toBe(utc(2))
    expect(updatedR1.end).toBe(utc(5))
    const movedHit = grid.hitTest(grid.timeToX(utc(2) + DAY / 3), 60)
    expect(movedHit).toMatchObject({ kind: 'task', taskId: 't1', rowId: 'r2' })

    // 切回项目视图：同一任务、同一滚动与表头保持同步
    grid.setView('project')
    frame = grid.getFrame()
    expect(frame.view).toBe('project')
    // 切回项目视图时保留滚动值，但受新内容最大滚动范围 92 - 50 = 42 约束
    expect(frame.scrollTop).toBe(42)
    expect(frame.headerHeight).toBe(44)
    const projectTask = grid.getRowTasks('p1').find((task) => task.id === 't1')!
    expect(projectTask.start).toBe(utc(2))
    expect(projectTask.end).toBe(utc(5))
  })
})

describe('GanttGrid 拖动预览、提交、取消与冲突策略', () => {
  it('联动任务虚拟预览与提交一次；回原点、取消、Esc 无副作用；精度独立于时间轴', () => {
    const canvas = createFakeCanvas()
    const keyTarget = new FakeEventTarget()
    const tasks = [
      makeTask('P', utc(7), utc(8), { projectId: 'p1' }),
      makeTask('S', utc(9), utc(10), { projectId: 'p1', predecessors: ['P'] }),
    ]
    const scheduler = new GanttScheduler({ tasks })
    const paintedStates: { id: string; state: string }[] = []
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(20) },
      editPrecision: 'day',
      now: () => utc(5),
      keyTarget: keyTarget.asEventTarget(),
      paintTaskBar: (info: GanttTaskBarPaintInfo) => {
        paintedStates.push({ id: info.task.id, state: info.state })
        return false
      },
    })
    const dragEvents: (string | null)[] = []
    const commitEvents: { taskId: string }[][] = []
    grid.on('dragpreview', (preview) => dragEvents.push(preview ? preview.taskId : null))
    grid.on('commit', (changes) => {
      commitEvents.push(changes.map((change) => ({ taskId: change.taskId })))
    })

    grid.selectTask('P')
    expect(grid.getRelatedTaskIds()).toEqual({ upstream: [], downstream: ['S'] })

    const atOrigin = grid.beginDrag({ taskId: 'P', mode: 'move', originTime: utc(7) })!
    expect(atOrigin.canCommit).toBe(true)
    expect(atOrigin.changes).toEqual([])
    expect(atOrigin.target?.start).toBe(utc(7))

    // 基于拖动开始排期：P +2 天，S 随之顺延；每次更新实时虚影
    paintedStates.length = 0
    const moved = grid.updateDrag(utc(7) + 2 * DAY + 5 * HOUR)!
    expect(moved.proposal.start).toBe(utc(9))
    expect(moved.canCommit).toBe(true)
    expect(moved.changes.map((change) => change.taskId)).toEqual(['P', 'S'])
    const movedP = moved.changes.find((change) => change.taskId === 'P')!.after
    const movedS = moved.changes.find((change) => change.taskId === 'S')!.after
    expect(movedP.start).toBe(utc(9))
    expect(movedP.end).toBe(utc(10))
    expect(movedS.start).toBe(utc(10))
    expect(movedS.end).toBe(utc(11))
    expect(paintedStates.some((entry) => entry.id === 'P' && entry.state === 'ghost')).toBe(true)
    expect(paintedStates.some((entry) => entry.id === 'S' && entry.state === 'ghost')).toBe(true)
    expect(canvas.strokes).toContain(defaultGanttTheme.preview)
    expect(scheduler.revision).toBe(0)

    const committed = grid.endDrag(true)
    expect(committed.committed).toBe(true)
    expect(committed.changes.map((change) => change.taskId)).toEqual(['P', 'S'])
    expect(commitEvents).toEqual([[{ taskId: 'P' }, { taskId: 'S' }]])
    expect(scheduler.revision).toBe(1)
    expect(scheduler.getTask('P')).toMatchObject({ start: utc(9), end: utc(10) })
    expect(scheduler.getTask('S')).toMatchObject({ start: utc(10), end: utc(11) })
    expect(grid.getFrame().revision).toBe(1)
    expect(dragEvents[dragEvents.length - 1]).toBeNull()
    expect(grid.endDrag(true)).toMatchObject({ committed: false, changes: [] })
    expect(commitEvents).toHaveLength(1)

    // 拖回原点：预览回空，松手不提交、不通知
    grid.beginDrag({ taskId: 'P', mode: 'move', originTime: utc(9) })
    const away = grid.updateDrag(utc(9) + 2 * DAY)!
    expect(away.changes.length).toBe(2)
    const back = grid.updateDrag(utc(9))!
    expect(back.changes).toEqual([])
    expect(back.canCommit).toBe(true)
    expect(grid.endDrag(true)).toMatchObject({ committed: false, changes: [] })
    expect(scheduler.revision).toBe(1)
    expect(commitEvents).toHaveLength(1)

    // 取消与 Esc：不改基准
    grid.beginDrag({ taskId: 'P', mode: 'move', originTime: utc(9) })
    const beforeCancel = grid.updateDrag(utc(9) + DAY)!
    expect(beforeCancel.changes.length).toBeGreaterThan(0)
    expect(grid.endDrag(false)).toMatchObject({ committed: false, changes: [] })
    expect(scheduler.revision).toBe(1)

    grid.beginDrag({ taskId: 'P', mode: 'move', originTime: utc(9) })
    expect(grid.updateDrag(utc(9) + 2 * DAY)!.changes.length).toBe(2)
    keyTarget.dispatch('keydown', { key: 'Escape' })
    expect(grid.getDragPreview()).toBeNull()
    expect(scheduler.revision).toBe(1)
    expect(scheduler.getTask('P')!.start).toBe(utc(9))
    expect(commitEvents).toHaveLength(1)

    // 时间轴缩放到小时级，编辑仍按自然日吸附
    grid.setTimeRange(utc(9), utc(9) + 6 * HOUR)
    const sStart = scheduler.getTask('S')!.start
    expect(grid.getViewRange().end - grid.getViewRange().start).toBe(6 * HOUR)
    grid.beginDrag({ taskId: 'S', mode: 'move', originTime: sStart })
    const withinDay = grid.updateDrag(sStart + 5 * HOUR)!
    expect(withinDay.proposal.start).toBe(sStart)
    expect(withinDay.changes).toEqual([])
    const nextDay = grid.updateDrag(sStart + 25 * HOUR)!
    expect(nextDay.proposal.start).toBe(sStart + DAY)
    expect(nextDay.changes.find((change) => change.taskId === 'S')!.after.start).toBe(sStart + DAY)
    grid.cancelDrag()
    expect(scheduler.revision).toBe(1)

    // 首尾改工期：基于拖动开始基准
    grid.setTimeRange(utc(1), utc(20))
    grid.beginDrag({ taskId: 'P', mode: 'resize-end', originTime: utc(10) })
    const longer = grid.updateDrag(utc(10) + 2 * DAY)!
    expect(longer.changes.find((change) => change.taskId === 'P')!.after.end).toBe(utc(12))
    expect(longer.changes.find((change) => change.taskId === 'S')!.after.start).toBe(utc(12))
    grid.cancelDrag()
    grid.beginDrag({ taskId: 'P', mode: 'resize-start', originTime: utc(9) })
    const earlier = grid.updateDrag(utc(9) - 2 * DAY)!
    expect(earlier.changes.find((change) => change.taskId === 'P')!.after.start).toBe(utc(7))
    grid.cancelDrag()
    expect(scheduler.revision).toBe(1)
  })

  it('禁止冲突阻止提交并可见，避让自动传导，提示冲突可提交并通知', () => {
    const makeGrid = (policy: 'forbid' | 'avoid' | 'warn') => {
      const canvas = createFakeCanvas()
      const resource: GanttResource = { id: 'r1', policy }
      const scheduler = new GanttScheduler({
        resources: [resource],
        tasks: [
          makeTask('A', utc(1), utc(3), { projectId: 'p1', resourceIds: ['r1'] }),
          makeTask('B', utc(4), utc(6), { projectId: 'p1', resourceIds: ['r1'] }),
        ],
      })
      const grid = new GanttGrid({
        scheduler,
        rows: [{ id: 'p1', label: 'p1' }],
        resources: [resource],
        ctx: canvas.ctx,
        width: 800,
        height: 44 + 140,
        headerHeight: 44,
        viewRange: { start: utc(1), end: utc(12) },
        now: () => utc(1),
      })
      const commits: number[] = []
      grid.on('commit', (changes) => commits.push(changes.length))
      return { grid, canvas, scheduler, commits }
    }

    // 先禁止：冲突不可提交，消息与冲突区间绘制可见
    const forbid = makeGrid('forbid')
    forbid.grid.beginDrag({ taskId: 'B', mode: 'move', originTime: utc(4) })
    const blocked = forbid.grid.updateDrag(utc(1))!
    expect(blocked.canCommit).toBe(false)
    expect(blocked.blocked).toBe(true)
    expect(blocked.blockedConflicts.length).toBe(1)
    expect(blocked.blockedConflicts[0]!.policy).toBe('forbid')
    expect(blocked.reasons[0]?.code).toBe('forbid-conflict')
    expect(blocked.message).toContain('禁止')
    expect(forbid.canvas.texts.some((call) => call.text.includes('禁止'))).toBe(true)
    expect(forbid.canvas.texts.some((call) => call.text.includes('冲突'))).toBe(true)
    const blockedEnd = forbid.grid.endDrag(true)
    expect(blockedEnd.committed).toBe(false)
    expect(blockedEnd.message).toContain('禁止')
    expect(forbid.scheduler.revision).toBe(0)
    expect(forbid.scheduler.getTask('B')!.start).toBe(utc(4))
    expect(forbid.commits).toEqual([])

    // 再避让：被占用的 A 自动后移，一次提交两个合法变更
    const avoid = makeGrid('avoid')
    avoid.grid.beginDrag({ taskId: 'B', mode: 'move', originTime: utc(4) })
    const avoided = avoid.grid.updateDrag(utc(1))!
    expect(avoided.canCommit).toBe(true)
    expect(avoided.conflicts).toEqual([])
    expect(avoided.changes.map((change) => change.taskId)).toEqual(['A', 'B'])
    expect(avoided.changes.find((change) => change.taskId === 'B')!.after).toMatchObject({
      start: utc(1),
      end: utc(3),
    })
    expect(avoided.changes.find((change) => change.taskId === 'A')!.after).toMatchObject({
      start: utc(3),
      end: utc(5),
    })
    const avoidEnd = avoid.grid.endDrag(true)
    expect(avoidEnd.committed).toBe(true)
    expect(avoidEnd.changes).toHaveLength(2)
    expect(avoid.commits).toEqual([2])
    expect(avoid.scheduler.revision).toBe(1)
    expect(avoid.scheduler.getTask('A')!.start).toBe(utc(3))
    expect(avoid.scheduler.getTask('B')!.start).toBe(utc(1))

    // 最后提示：warn 冲突可提交并展示提示
    const warn = makeGrid('warn')
    warn.grid.beginDrag({ taskId: 'B', mode: 'move', originTime: utc(4) })
    const warned = warn.grid.updateDrag(utc(1))!
    expect(warned.canCommit).toBe(true)
    expect(warned.warnings).toHaveLength(1)
    expect(warned.blockedConflicts).toEqual([])
    expect(warned.message).toContain('提示')
    expect(warn.canvas.texts.some((call) => call.text.includes('提示'))).toBe(true)
    const warnEnd = warn.grid.endDrag(true)
    expect(warnEnd.committed).toBe(true)
    expect(warn.commits).toEqual([1])
    expect(warn.scheduler.revision).toBe(1)
  })

  it('绑定指针选择、命中首尾缩放与移动，悬停随指针更新', () => {
    const target = new FakeEventTarget()
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [makeTask('A', utc(1), utc(3), { projectId: 'p1' })],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      eventTarget: target.asEventTarget(),
      now: () => utc(2),
    })
    let commits = 0
    const selections: (string | null)[] = []
    grid.on('commit', () => commits++)
    grid.on('selection', (taskId) => selections.push(taskId))

    // 80px/天：A 条位于 x=0..160，行 y=44，lane 中心 y=60
    expect(grid.hitTest(158, 60)).toMatchObject({ kind: 'task', taskId: 'A', edge: 'end' })
    expect(grid.hitTest(80, 60)).toMatchObject({ kind: 'task', taskId: 'A', edge: null })
    expect(grid.hitTest(480, 60)).toMatchObject({ kind: 'row', rowId: 'p1' })

    target.dispatch('pointerdown', { offsetX: 80, offsetY: 60, button: 0, pointerId: 1 })
    expect(grid.selectedTaskId).toBe('A')
    expect(selections).toEqual(['A'])
    target.dispatch('pointermove', { offsetX: 160, offsetY: 60, pointerId: 1 })
    expect(
      grid.getDragPreview()?.changes.find((change) => change.taskId === 'A')!.after,
    ).toMatchObject({
      start: utc(2),
      end: utc(4),
    })
    target.dispatch('pointerup', { offsetX: 160, offsetY: 60, pointerId: 1 })
    expect(commits).toBe(1)
    expect(scheduler.getTask('A')).toMatchObject({ start: utc(2), end: utc(4) })
    expect(scheduler.revision).toBe(1)

    // 命中尾部缩放：x=238 在 A 新右边界 240 的命中带内
    expect(grid.hitTest(238, 60)).toMatchObject({ kind: 'task', taskId: 'A', edge: 'end' })
    target.dispatch('pointerdown', { offsetX: 238, offsetY: 60, button: 0, pointerId: 2 })
    target.dispatch('pointermove', { offsetX: 318, offsetY: 60, pointerId: 2 })
    expect(grid.getDragPreview()?.mode).toBe('resize-end')
    target.dispatch('pointerup', { offsetX: 318, offsetY: 60, pointerId: 2 })
    expect(commits).toBe(2)
    expect(scheduler.getTask('A')).toMatchObject({ start: utc(2), end: utc(5) })

    // 悬停与离开
    target.dispatch('pointermove', { offsetX: 160, offsetY: 60, pointerId: 3 })
    expect(grid.hoveredTaskId).toBe('A')
    target.dispatch('pointermove', { offsetX: 700, offsetY: 60, pointerId: 3 })
    expect(grid.hoveredTaskId).toBeNull()

    // 指针取消不提交
    target.dispatch('pointerdown', { offsetX: 160, offsetY: 60, button: 0, pointerId: 4 })
    target.dispatch('pointermove', { offsetX: 240, offsetY: 60, pointerId: 4 })
    target.dispatch('pointercancel', { pointerId: 4 })
    expect(grid.getDragPreview()).toBeNull()
    expect(commits).toBe(2)
    expect(scheduler.revision).toBe(2)
  })
})

describe('GanttGrid 主题、逐任务样式、自定义绘制与命中', () => {
  it('少量品牌色换肤、逐任务样式与四类自定义绘制保留命中几何', () => {
    const canvas = createFakeCanvas()
    const barCalls: GanttTaskBarPaintInfo[] = []
    const milestoneCalls: string[] = []
    const dependencyCalls: { highlighted: boolean; pair: string }[] = []
    const tickCalls: string[] = []
    const customTheme = createGanttTheme({ primary: '#ff0066' })
    expect(customTheme.primary).toBe('#ff0066')
    expect(customTheme.dependency).toBe(defaultGanttTheme.dependency)

    const tasks = [
      makeTask('A', utc(1), utc(3), { projectId: 'p1', label: '设计', progress: 0.4 }),
      makeTask('B', utc(4), utc(6), { projectId: 'p1', label: '开发', predecessors: ['A'] }),
      makeTask('M', utc(7), utc(7), { projectId: 'p1', label: '上线', milestone: true }),
      makeTask('C', utc(8), utc(9), { projectId: 'p1', label: '验收' }),
    ]
    const scheduler = new GanttScheduler({ tasks })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(2),
      theme: { primary: '#ff0066', selected: '#aa0044', highlight: '#00ccff' },
      taskStyle: (task): GanttTaskStyle | undefined =>
        task.id === 'A'
          ? { fill: '#00aa88', progressFill: '#006655', textColor: '#ffffff' }
          : undefined,
      paintTaskBar: (info) => {
        barCalls.push(info)
        info.ctx.fillStyle = info.colors.fill
        info.ctx.fillText(`CUSTOM-BAR:${info.task.id}`, info.x + 4, info.y + info.height / 2)
        return true
      },
      paintMilestone: (info) => {
        milestoneCalls.push(info.task.id)
        info.ctx.fillStyle = info.colors.fill
        info.ctx.fillText(`CUSTOM-MS:${info.task.id}`, info.x, info.y)
        return true
      },
      paintDependency: (info) => {
        dependencyCalls.push({
          highlighted: info.highlighted,
          pair: `${info.predecessor.id}->${info.successor.id}`,
        })
        info.ctx.fillStyle = info.theme.highlight
        info.ctx.fillText(`CUSTOM-DEP:${info.predecessor.id}->${info.successor.id}`, 10, 60)
        return true
      },
      paintTick: (info) => {
        tickCalls.push(info.tier)
        info.ctx.fillText(`TICK-${info.tier}`, info.x + 2, info.headerHeight - 2)
        return true
      },
    })
    // 清空构造首帧的记录，观察选中后的重绘
    barCalls.length = 0
    milestoneCalls.length = 0
    dependencyCalls.length = 0
    tickCalls.length = 0
    canvas.texts.length = 0
    grid.selectTask('A')

    expect(barCalls.map((call) => call.task.id).sort()).toEqual(['A', 'B', 'C'])
    const callA = barCalls.find((call) => call.task.id === 'A')!
    const callB = barCalls.find((call) => call.task.id === 'B')!
    const callC = barCalls.find((call) => call.task.id === 'C')!
    expect(callA.colors.fill).toBe('#00aa88')
    expect(callA.colors.progressFill).toBe('#006655')
    expect(callA.state).toBe('selected')
    expect(callB.state).toBe('related')
    expect(callB.colors.border).toBe('#ff0066')
    expect(callC.state).toBe('normal')
    expect(callC.colors.fill).toBe('#ff0066')
    expect(milestoneCalls).toContain('M')
    expect(dependencyCalls).toContainEqual({ highlighted: true, pair: 'A->B' })
    expect(tickCalls).toContain('major')
    expect(tickCalls).toContain('minor')

    const texts = canvas.texts.map((call) => call.text)
    expect(texts).toContain('CUSTOM-BAR:A')
    expect(texts).toContain('CUSTOM-BAR:B')
    expect(texts).toContain('CUSTOM-BAR:C')
    expect(texts).toContain('CUSTOM-MS:M')
    expect(texts).toContain('CUSTOM-DEP:A->B')
    expect(texts).toContain('TICK-major')
    // 自定义绘制接管后不重复默认标签
    expect(texts).not.toContain('设计')
    expect(texts).not.toContain('开发')

    // 自绘不影响命中：A 条 x=0..160，M 在 day7 即 x=480
    expect(grid.hitTest(80, 60)).toMatchObject({ kind: 'task', taskId: 'A', edge: null })
    expect(grid.hitTest(158, 60)).toMatchObject({ kind: 'task', taskId: 'A', edge: 'end' })
    expect(grid.hitTest(482, 60)).toMatchObject({ kind: 'task', taskId: 'M', edge: null })
  })

  it('默认绘制覆盖今天线、分段任务、进度、截止延期与里程碑', () => {
    const canvas = createFakeCanvas()
    const tasks = [
      makeTask('seg', utc(1), utc(5), {
        projectId: 'p1',
        label: '分段任务',
        progress: 0.75,
        deadline: utc(4),
        segments: [
          { start: utc(1), end: utc(2) },
          { start: utc(3), end: utc(5) },
        ],
      }),
      makeTask('late', utc(6), utc(9), {
        projectId: 'p1',
        label: '延期任务',
        progress: 0.5,
        deadline: utc(7),
      }),
      makeTask('future', utc(1), utc(3), {
        projectId: 'p1',
        label: '未来截止',
        progress: 0.5,
        deadline: utc(10, 12),
      }),
      makeTask('ms', utc(10), utc(10), {
        projectId: 'p1',
        label: '里程碑',
        milestone: true,
      }),
    ]
    const scheduler = new GanttScheduler({ tasks })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(12) },
      now: () => utc(8),
    })
    const frame = grid.getFrame()
    expect(frame.timeline.todayX).toBeGreaterThan(0)
    expect(canvas.texts.some((call) => call.text === '今天')).toBe(true)
    expect(canvas.texts.some((call) => call.text === '分段任务')).toBe(true)
    expect(canvas.texts.some((call) => call.text === '里程碑')).toBe(true)
    expect(canvas.fills).toContain(defaultGanttTheme.primary)
    expect(canvas.rects.some((rect) => rect.fillStyle === defaultGanttTheme.selected)).toBe(true)
    expect(canvas.strokes).toContain(defaultGanttTheme.deadline)
    expect(canvas.strokes).toContain(defaultGanttTheme.danger)
    expect(
      canvas.rects.some(
        (rect) =>
          rect.fillStyle === defaultGanttTheme.today &&
          rect.height >= frame.bodyHeight &&
          rect.width <= 1,
      ),
    ).toBe(true)
    expect(canvas.fills).toContain(defaultGanttTheme.milestone)
  })

  it('渲染分层：bars 与 detail（标签与依赖层）按窗口密度出现', () => {
    const tasks = [
      makeTask('T1', utc(1), utc(3), { projectId: 'p1', label: '任务一' }),
      makeTask('T2', utc(4), utc(6), { projectId: 'p1', label: '任务二', predecessors: ['T1'] }),
    ]
    const scheduler = new GanttScheduler({ tasks })
    const detailCanvas = createFakeCanvas()
    const detailGrid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: detailCanvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(2),
    })
    const detailFrame = detailGrid.getFrame()
    expect(detailFrame.stats.tier).toBe('detail')
    expect(detailFrame.stats.dependencyLayer).toBe(true)
    expect(detailFrame.stats.labelCount).toBeGreaterThan(0)
    expect(detailFrame.stats.dependencyCount).toBe(1)
    expect(detailCanvas.texts.some((call) => call.text === '任务一')).toBe(true)

    const barCanvas = createFakeCanvas()
    const barGrid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: barCanvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(2),
      labelMinWidth: 5000,
      dependencyLimit: 0,
    })
    const barFrame = barGrid.getFrame()
    expect(barFrame.stats.tier).toBe('bars')
    expect(barFrame.stats.dependencyLayer).toBe(false)
    expect(barFrame.stats.labelCount).toBe(0)
    expect(barFrame.stats.dependencyCount).toBe(0)
    expect(barFrame.stats.renderedTasks).toBe(2)
  })
})

describe('GanttGrid 十万任务密集层级与窗口访问上限', () => {
  it('单行十万任务宽窗走像素桶，放大后出现明细与跨屏长任务', () => {
    const count = 100_000
    const year = 365 * DAY
    const tasks: GanttTask[] = Array.from({ length: count }, (_, i) => {
      // 均匀铺满全年（避免大跨度取模前乘积未回绕导致聚集）
      const start = Math.floor((((i * 7919) % count) / count) * year)
      if (i % 25 === 0) {
        return makeTask(`m${i}`, start, start, {
          projectId: 'p1',
          milestone: true,
          label: `m${i}`,
        })
      }
      const duration = HOUR + ((i * 104729) % (2 * DAY))
      return makeTask(`t${i}`, start, start + duration, {
        projectId: 'p1',
        label: `t${i}`,
      })
    })
    tasks.push(
      makeTask('long', 0, year, {
        projectId: 'p1',
        label: '跨屏长任务',
        progress: 0.5,
      }),
    )
    const scheduler = new GanttScheduler({ tasks })
    const canvas = createFakeCanvas()
    const painted: { id: string; x: number; width: number }[] = []
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: '全部任务' }],
      ctx: canvas.ctx,
      width: 1000,
      height: 44 + 140,
      headerHeight: 44,
      overscan: 0,
      viewRange: { start: 0, end: year },
      now: () => 0,
      labelMinWidth: 20,
      dependencyLimit: 300,
      paintTaskBar: (info) => {
        painted.push({ id: info.task.id, x: info.x, width: info.width })
        return false
      },
    })

    let frame = grid.getFrame()
    expect(frame.rows).toHaveLength(1)
    expect(frame.rows[0]!.taskCount).toBe(count + 1)
    expect(frame.stats.tier).toBe('density')
    expect(frame.stats.densityRows).toBe(1)
    expect(frame.stats.detailRows).toBe(0)
    expect(frame.stats.renderedTasks).toBe(0)
    expect(frame.stats.renderedMilestones).toBe(0)
    expect(frame.stats.visibleTaskCount).toBe(count + 1)
    expect(frame.stats.densityBuckets).toBeGreaterThan(900)
    expect(frame.stats.dependencyLayer).toBe(false)
    expect(frame.stats.dependencyCount).toBe(0)
    expect(frame.stats.tickCount).toBeLessThan(60)
    expect(painted).toHaveLength(0)
    expect(canvas.texts.some((call) => call.text.includes('密集'))).toBe(true)
    expect(canvas.rects.length).toBeGreaterThan(600)
    // 密集分布真实落在当前可见行切片内（行高极大时也不会被画到视口外）
    const densityBars = canvas.rects.filter(
      (rect) =>
        rect.fillStyle === defaultGanttTheme.density ||
        rect.fillStyle === defaultGanttTheme.densityStrong,
    )
    expect(densityBars.length).toBeGreaterThan(500)
    expect(
      densityBars.every(
        (rect) => rect.y >= 44 && rect.y + rect.height <= frame.viewportHeight + 1e-6,
      ),
    ).toBe(true)
    const densityHit = grid.hitTest(500, 64)
    expect(densityHit).toMatchObject({ kind: 'bucket', totalVisible: count + 1 })
    const bucketCount = densityHit?.kind === 'bucket' ? densityHit.count : 0
    expect(bucketCount).toBeGreaterThan(0)

    // 放大到稀疏窗口：只枚举窗口内少量任务，跨屏长任务宽度完整保留
    painted.length = 0
    grid.setTimeRange(0, 0.05 * DAY)
    frame = grid.getFrame()
    expect(frame.stats.densityRows).toBe(0)
    expect(frame.stats.detailRows).toBe(1)
    expect(frame.stats.tier).toBe('detail')
    expect(frame.stats.dependencyLayer).toBe(true)
    expect(frame.stats.visibleTaskCount).toBeLessThan(60)
    expect(frame.stats.renderedTasks + frame.stats.renderedMilestones).toBe(
      frame.stats.visibleTaskCount,
    )
    expect(painted.length).toBeLessThan(60)
    const longBar = painted.find((entry) => entry.id === 'long')
    expect(longBar).toBeDefined()
    expect(longBar!.x).toBeCloseTo(0, 5)
    expect(longBar!.width).toBeGreaterThan(990)
    expect(frame.stats.labelCount).toBeGreaterThan(0)
  })
})

describe('GanttGrid 指针与拖动语义回归', () => {
  it('单击未对齐精度任务不提交；松手最终坐标刷新；第二指与 Esc 不误提交', () => {
    const target = new FakeEventTarget()
    const keyTarget = new FakeEventTarget()
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('Q', utc(1, 9), utc(3, 9), { projectId: 'p1' }),
        makeTask('T', utc(1), utc(10), { projectId: 'p1' }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: createFakeCanvas().ctx,
      width: 800,
      height: 44 + 140,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      eventTarget: target.asEventTarget(),
      keyTarget: keyTarget.asEventTarget(),
      now: () => utc(1),
    })
    let commits = 0
    grid.on('commit', () => commits++)

    // Q 位于 09:00，未对齐自然日精度；在起点单击不应提交到 00:00
    // 行高 60（两条重叠任务），Q 在 lane1，中心 y=88；起点 x=30
    target.dispatch('pointerdown', { offsetX: 30, offsetY: 88, button: 0, pointerId: 1 })
    target.dispatch('pointerup', { offsetX: 30, offsetY: 88, pointerId: 1 })
    expect(grid.selectedTaskId).toBe('Q')
    expect(scheduler.revision).toBe(0)
    expect(scheduler.getTask('Q')).toMatchObject({ start: utc(1, 9), end: utc(3, 9) })
    expect(commits).toBe(0)

    // T 在 lane0 中心 y=60，条 x=0..720；按下 200 → 移动 400 → 松手最终坐标 200
    target.dispatch('pointerdown', { offsetX: 200, offsetY: 60, button: 0, pointerId: 1 })
    target.dispatch('pointermove', { offsetX: 400, offsetY: 60, pointerId: 1 })
    expect(grid.getDragPreview()?.changes[0]?.after.start).toBe(utc(3))
    target.dispatch('pointerup', { offsetX: 200, offsetY: 60, pointerId: 1 })
    expect(scheduler.revision).toBe(0)
    expect(scheduler.getTask('T')!.start).toBe(utc(1))
    expect(commits).toBe(0)

    // 第二指按下/移动/松手均被忽略，不覆盖活动指针也不提前提交
    target.dispatch('pointerdown', { offsetX: 200, offsetY: 60, button: 0, pointerId: 1 })
    target.dispatch('pointermove', { offsetX: 400, offsetY: 60, pointerId: 1 })
    expect(grid.getDragPreview()?.changes[0]?.after.start).toBe(utc(3))
    target.dispatch('pointerdown', { offsetX: 400, offsetY: 60, button: 0, pointerId: 2 })
    target.dispatch('pointermove', { offsetX: 700, offsetY: 60, pointerId: 2 })
    target.dispatch('pointerup', { offsetX: 700, offsetY: 60, pointerId: 2 })
    target.dispatch('pointercancel', { pointerId: 2 })
    expect(scheduler.revision).toBe(0)
    expect(grid.getDragPreview()?.changes[0]?.after.start).toBe(utc(3))
    target.dispatch('pointermove', { offsetX: 200, offsetY: 60, pointerId: 1 })
    expect(grid.getDragPreview()?.changes).toEqual([])
    target.dispatch('pointerup', { offsetX: 200, offsetY: 60, pointerId: 1 })
    expect(scheduler.revision).toBe(0)
    expect(commits).toBe(0)

    // Esc 取消后松手不再提交；API cancel 同样无副作用
    target.dispatch('pointerdown', { offsetX: 200, offsetY: 60, button: 0, pointerId: 3 })
    target.dispatch('pointermove', { offsetX: 400, offsetY: 60, pointerId: 3 })
    expect(grid.getDragPreview()?.changes.length).toBe(1)
    keyTarget.dispatch('keydown', { key: 'Escape' })
    expect(grid.getDragPreview()).toBeNull()
    target.dispatch('pointerup', { offsetX: 400, offsetY: 60, pointerId: 3 })
    expect(scheduler.revision).toBe(0)
    expect(commits).toBe(0)
    grid.beginDrag({ taskId: 'T', mode: 'move', originTime: utc(1) })
    expect(grid.updateDrag(utc(4))?.changes.length).toBe(1)
    grid.cancelDrag()
    expect(scheduler.revision).toBe(0)
    expect(commits).toBe(0)
  })

  it('提交监听器抛错时不把已提交结果伪装为失败', () => {
    const scheduler = new GanttScheduler({
      tasks: [makeTask('T', utc(1), utc(3), { projectId: 'p1' })],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      width: 800,
      height: 44 + 100,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(1),
    })
    const seen: string[] = []
    grid.on('commit', (changes) => {
      seen.push(...changes.map((change) => change.taskId))
      throw new Error('listener boom')
    })
    grid.beginDrag({ taskId: 'T', mode: 'move', originTime: utc(1) })
    expect(grid.updateDrag(utc(3))?.changes).toHaveLength(1)
    expect(() => grid.endDrag(true)).toThrow('listener boom')
    expect(scheduler.revision).toBe(1)
    expect(scheduler.getTask('T')?.start).toBe(utc(3))
    expect(grid.getTask('T')?.start).toBe(utc(3))
    expect(grid.getRowTasks('p1')[0]!.start).toBe(utc(3))
    expect(grid.getFrame().revision).toBe(1)
    expect(grid.getDragPreview()).toBeNull()
    expect(seen).toEqual(['T'])
  })
})

describe('GanttGrid 行高索引与增量提交回归', () => {
  it('五行两层高 60 初始 scrollTop=180；滚底局部提交与 refresh 不跳动', () => {
    const tasks: GanttTask[] = []
    for (let i = 1; i <= 5; i++) {
      tasks.push(
        makeTask(`a${i}`, utc(1), utc(5), { projectId: `p${i}` }),
        makeTask(`b${i}`, utc(2), utc(6), { projectId: `p${i}` }),
      )
    }
    const scheduler = new GanttScheduler({ tasks })
    const grid = new GanttGrid({
      scheduler,
      rows: Array.from({ length: 5 }, (_, i) => ({ id: `p${i + 1}`, label: `p${i + 1}` })),
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      scrollTop: 180,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(1),
    })
    let frame = grid.getFrame()
    expect(frame.scrollTop).toBe(180)
    expect(frame.totalHeight).toBe(300)
    expect(frame.maxScrollTop).toBe(180)
    expect(frame.visibleStart).toBe(3)
    expect(frame.rows.find((row) => row.id === 'p5')!.y).toBe(44 + 240 - 180)

    const spy = vi.spyOn(scheduler, 'getTasks')
    const beforeP1 = grid.getRowTasks('p1')
    // 末行 b5 在 [1,5) 与 [2,6) 间来回移动：始终重叠、行高保持 60
    for (let i = 0; i < 4; i++) {
      const current = grid.getTask('b5')!.start
      const target = current === utc(1) ? utc(2) : utc(1)
      grid.beginDrag({ taskId: 'b5', mode: 'move', originTime: current })
      const preview = grid.updateDrag(target)
      expect(preview?.canCommit).toBe(true)
      expect(preview?.changes.map((change) => change.taskId)).toEqual(['b5'])
      expect(grid.endDrag(true).committed).toBe(true)
      expect(grid.scrollTop).toBe(180)
      frame = grid.getFrame()
      expect(frame.totalHeight).toBe(300)
      expect(frame.rows.find((row) => row.id === 'p5')!.y).toBe(104)
    }
    expect(spy).not.toHaveBeenCalled()
    expect(grid.getRowTasks('p1')).toBe(beforeP1)
    expect(grid.getRowTasks('p5').find((task) => task.id === 'b5')!.start).toBe(utc(2))

    // 外部提交仅修改末行任务后 refresh：不清高度、不跳滚动、只更新相关行
    const externalStart = utc(1)
    scheduler.commit(scheduler.preview({ taskId: 'b5', start: externalStart }))
    grid.refresh()
    frame = grid.getFrame()
    expect(frame.scrollTop).toBe(180)
    expect(frame.totalHeight).toBe(300)
    expect(frame.rows.find((row) => row.id === 'p5')!.y).toBe(104)
    expect(grid.getRowTasks('p5').find((task) => task.id === 'b5')!.start).toBe(externalStart)

    // 无变化 refresh 同样不跳动
    grid.refresh()
    expect(grid.scrollTop).toBe(180)
    expect(grid.getFrame().totalHeight).toBe(300)
    spy.mockRestore()
  })
})

describe('GanttGrid 多资源预览与冲突过滤回归', () => {
  it('同任务跨资源行使用各自 lane，预览不越行', () => {
    const resources: GanttResource[] = [
      { id: 'A', label: '设备 A', policy: 'forbid' },
      { id: 'B', label: '设备 B', policy: 'forbid' },
    ]
    const scheduler = new GanttScheduler({
      resources,
      tasks: [
        makeTask('T', utc(3), utc(5), { projectId: 'p1', resourceIds: ['A', 'B'] }),
        makeTask('X', utc(1), utc(4), { projectId: 'p1', resourceIds: ['A'] }),
        makeTask('Y', utc(1), utc(2), { projectId: 'p1', resourceIds: ['B'] }),
      ],
    })
    const canvas = createFakeCanvas()
    const grid = new GanttGrid({
      scheduler,
      resources,
      view: 'resource',
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 140,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(1),
    })
    // A 行两层高 60（T 在 lane1，顶 y=76）；B 行一层高 32（T 在 lane0，顶 y=108）
    grid.beginDrag({ taskId: 'T', mode: 'move', originTime: utc(3) })
    canvas.fillCalls.length = 0
    canvas.fills.length = 0
    const preview = grid.updateDrag(utc(4))!
    expect(preview.canCommit).toBe(true)
    const previewFills = canvas.fillCalls.filter(
      (call) => call.fillStyle === defaultGanttTheme.preview,
    )
    expect(previewFills.some((call) => Math.abs(call.moveToY! - 76) < 0.5)).toBe(true)
    expect(previewFills.some((call) => Math.abs(call.moveToY! - 108) < 0.5)).toBe(true)
    expect(previewFills.some((call) => Math.abs(call.moveToY! - 48) < 0.5)).toBe(false)
  })

  it('冲突区间与阻塞标红只落在冲突 resourceId 对应行', () => {
    const resources: GanttResource[] = [
      { id: 'A', label: '设备 A', policy: 'forbid' },
      { id: 'B', label: '设备 B', policy: 'forbid' },
    ]
    const scheduler = new GanttScheduler({
      resources,
      tasks: [
        makeTask('T', utc(4), utc(6), { projectId: 'p1', resourceIds: ['A', 'B'] }),
        makeTask('U', utc(1), utc(3), { projectId: 'p1', resourceIds: ['A'] }),
      ],
    })
    const canvas = createFakeCanvas()
    const grid = new GanttGrid({
      scheduler,
      resources,
      view: 'resource',
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 140,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(1),
    })
    grid.beginDrag({ taskId: 'T', mode: 'move', originTime: utc(4) })
    canvas.fillCalls.length = 0
    canvas.fills.length = 0
    canvas.rects.length = 0
    const preview = grid.updateDrag(utc(1))!
    expect(preview.canCommit).toBe(false)
    expect(preview.blockedConflicts).toHaveLength(1)
    expect(preview.blockedConflicts[0]!.resourceId).toBe('A')

    // 两行均单 lane 高 32：A 行 y=44..76，B 行 y=76..108
    const conflictRects = canvas.rects.filter(
      (rect) => rect.fillStyle === defaultGanttTheme.dangerBackground,
    )
    expect(conflictRects.length).toBeGreaterThan(0)
    expect(conflictRects.every((rect) => rect.y === 44)).toBe(true)
    // 提议任务条在 A 行用阻塞色（顶 y=48），在 B 行保留预览色（顶 y=80）
    const dangerFills = canvas.fillCalls.filter(
      (call) => call.fillStyle === defaultGanttTheme.danger,
    )
    expect(dangerFills.some((call) => Math.abs(call.moveToY! - 48) < 0.5)).toBe(true)
    expect(dangerFills.every((call) => call.moveToY! < 76)).toBe(true)
    const previewFills = canvas.fillCalls.filter(
      (call) => call.fillStyle === defaultGanttTheme.preview,
    )
    expect(previewFills.some((call) => Math.abs(call.moveToY! - 80) < 0.5)).toBe(true)
  })
})

describe('GanttGrid 依赖连线与进度裁剪回归', () => {
  it('依赖连线收录里程碑，选中任务只按上下游方向高亮相关边', () => {
    const pairs: { pair: string; highlighted: boolean }[] = []
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('A', utc(1), utc(2), { projectId: 'p1' }),
        makeTask('M', utc(3), utc(3), { projectId: 'p1', milestone: true }),
        makeTask('B', utc(4), utc(5), { projectId: 'p1', predecessors: ['M'] }),
        makeTask('C', utc(6), utc(7), { projectId: 'p1', predecessors: ['A'] }),
        makeTask('D', utc(8), utc(9), { projectId: 'p1', predecessors: ['B'] }),
      ].map((task) => (task.id === 'M' ? { ...task, predecessors: ['A'] } : task)),
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: createFakeCanvas().ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(1),
      paintDependency: (info) => {
        pairs.push({
          pair: `${info.predecessor.id}->${info.successor.id}`,
          highlighted: info.highlighted,
        })
        return true
      },
    })
    expect(grid.getFrame().stats.dependencyCount).toBe(4)
    expect(pairs.map((pair) => pair.pair).sort()).toEqual(['A->C', 'A->M', 'B->D', 'M->B'])
    expect(pairs.every((pair) => !pair.highlighted)).toBe(true)

    pairs.length = 0
    grid.selectTask('B')
    expect(
      pairs
        .filter((pair) => pair.highlighted)
        .map((pair) => pair.pair)
        .sort(),
    ).toEqual(['A->M', 'B->D', 'M->B'])
    expect(pairs.find((pair) => pair.pair === 'A->C')?.highlighted).toBe(false)
  })

  it('进度按实际已完成区间与视口求交（含分段任务）', () => {
    const makeProgressGrid = (
      task: GanttTask,
      viewStart: number,
      viewEnd: number,
    ): { grid: GanttGrid; canvas: ReturnType<typeof createFakeCanvas> } => {
      const canvas = createFakeCanvas()
      const scheduler = new GanttScheduler({ tasks: [task] })
      const grid = new GanttGrid({
        scheduler,
        rows: [{ id: 'p1', label: 'p1' }],
        ctx: canvas.ctx,
        width: 800,
        height: 44 + 100,
        headerHeight: 44,
        viewRange: { start: viewStart, end: viewEnd },
        now: () => T0,
      })
      return { grid, canvas }
    }
    const progressRects = (canvas: ReturnType<typeof createFakeCanvas>) =>
      canvas.rects.filter((rect) => rect.fillStyle === defaultGanttTheme.selected && rect.y >= 44)

    const halfTask = makeTask('H', T0, T0 + 8 * DAY, {
      projectId: 'p1',
      label: '半程',
      progress: 0.5,
    })
    // 只看任务后半（原任务 [0,8d)，进度 50% 已完成 [0,4d)）：已完成区间不可见
    const secondHalf = makeProgressGrid(halfTask, T0 + 4 * DAY, T0 + 12 * DAY)
    expect(progressRects(secondHalf.canvas)).toHaveLength(0)

    // 视口 [2d, 10d)：任务可见 [2d, 8d)，已完成 [2d, 4d) 对应 x=0..200
    const middle = makeProgressGrid(halfTask, T0 + 2 * DAY, T0 + 10 * DAY)
    const middleRects = progressRects(middle.canvas)
    expect(middleRects).toHaveLength(1)
    expect(middleRects[0]!.x).toBeCloseTo(0, 5)
    expect(middleRects[0]!.width).toBeCloseTo(200, 5)

    const segmentedTask = makeTask('G', T0, T0 + 8 * DAY, {
      projectId: 'p1',
      label: '分段',
      progress: 0.5,
      segments: [
        { start: T0, end: T0 + 2 * DAY },
        { start: T0 + 4 * DAY, end: T0 + 8 * DAY },
      ],
    })
    // 总工时 6d，50%=3d：首段 2d 全部完成，第二段完成 1d（到第 5 天）
    // 视口 [4.5d, 12.5d)：第二段可见 [4.5d, 8d)；已完成交集 [4.5d, 5d) 对应 x=0..50
    const segmented = makeProgressGrid(segmentedTask, T0 + 4.5 * DAY, T0 + 12.5 * DAY)
    const segmentedRects = progressRects(segmented.canvas)
    expect(segmentedRects).toHaveLength(1)
    expect(segmentedRects[0]!.x).toBeCloseTo(0, 5)
    expect(segmentedRects[0]!.width).toBeCloseTo(50, 5)
    expect(secondHalf.grid.getFrame().stats.renderedTasks).toBe(1)
    expect(middle.grid.getFrame().stats.renderedTasks).toBe(1)
    expect(segmented.grid.getFrame().stats.renderedTasks).toBe(1)
  })

  it('默认依赖线绘制在任务条下层，选中高亮依赖线提至任务条上层且保留原语义色', () => {
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('A', utc(1), utc(2), { projectId: 'p1', label: '前置' }),
        makeTask('B', utc(3), utc(4), { projectId: 'p2', label: '后继', predecessors: ['A'] }),
        makeTask('C', utc(4), utc(5), { projectId: 'p2', label: '无关' }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [
        { id: 'p1', label: 'p1' },
        { id: 'p2', label: 'p2' },
      ],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(6) },
      now: () => utc(1),
    })

    const depStroke = canvas.ops.indexOf(`stroke:${defaultGanttTheme.dependency}`)
    const barFill = canvas.ops.indexOf(`fill:${defaultGanttTheme.primary}`)
    expect(depStroke).toBeGreaterThanOrEqual(0)
    expect(barFill).toBeGreaterThan(depStroke)
    expect(canvas.ops).toContain('quadraticCurveTo')
    expect(grid.getFrame().stats.dependencyCount).toBe(1)

    canvas.ops.length = 0
    canvas.fills.length = 0
    grid.selectTask('A')
    const highlightStroke = canvas.ops.indexOf(`stroke:${defaultGanttTheme.highlight}`)
    const selectedBarFill = canvas.ops.indexOf(`fill:${defaultGanttTheme.primary}`)
    expect(highlightStroke).toBeGreaterThanOrEqual(0)
    expect(highlightStroke).toBeGreaterThan(selectedBarFill)
    expect(canvas.fills).toContain(defaultGanttTheme.highlight)
    expect(canvas.ops).toContain('arc')
  })
})

describe('GanttGrid 默认视觉引擎：主题派生、双层表头、周末底纹、汇总条、外置标签与光标', () => {
  it('单品牌色自动派生和谐主题且画布统一使用 theme.fontFamily', () => {
    const emerald = createGanttTheme({ primary: '#10b981' })
    expect(emerald.primary).toBe('#10b981')
    expect(emerald.highlight).toBe('#10b981')
    expect(emerald.selected).not.toBe(defaultGanttTheme.selected)
    expect(emerald.primarySoft).not.toBe(defaultGanttTheme.primarySoft)
    expect(emerald.dependency).toBe(defaultGanttTheme.dependency)
    expect(emerald.weekendBackground).toBe(defaultGanttTheme.weekendBackground)
    expect(emerald.fontFamily).toBe(defaultGanttTheme.fontFamily)

    const canvas = createFakeCanvas()
    const customFont = '"Inter", "PingFang SC", sans-serif'
    const grid = new GanttGrid({
      scheduler: new GanttScheduler({
        tasks: [
          makeTask('t1', utc(1), utc(4), { projectId: 'p1', label: '需求评审', progress: 0.5 }),
        ],
      }),
      rows: [{ id: 'p1', label: '项目' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(12) },
      now: () => utc(2),
      theme: { primary: '#10b981', fontFamily: customFont },
    })
    expect(canvas.texts.length).toBeGreaterThan(0)
    expect(canvas.texts.every((call) => call.font.includes(customFont))).toBe(true)
    grid.destroy()
  })

  it('严格父子双层表头随缩放切换，上层 sticky 贴左且今日胶囊不与下层日期重叠', () => {
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [makeTask('t1', utc(5), utc(10), { projectId: 'p1', label: '开发' })],
    })
    // 日级视图：2026-01-01 ~ 2026-01-16（约 53px/天）
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1) + 12 * HOUR, end: utc(16) + 12 * HOUR },
      now: () => utc(5),
    })
    const headerTexts = canvas.texts.filter((call) => call.y < 44)
    expect(headerTexts.some((call) => call.text === '2026年1月')).toBe(true)
    const todayText = headerTexts.find((call) => call.text === '今天')!
    expect(todayText).toBeDefined()
    // 上层在 header 上半区，下层今日胶囊在下半区，绝不上下重叠
    const monthText = headerTexts.find((call) => call.text === '2026年1月')!
    expect(monthText.y).toBeLessThan(22)
    expect(todayText.y).toBeGreaterThan(22)
    // 今天（1月5日）普通日期标签被胶囊替换，不重复绘制
    expect(headerTexts.some((call) => call.text.startsWith('5 ') || call.text === '5')).toBe(false)

    // 缩放到月级视图（全年 365 天 -> ~2.2px/天）：上层 YYYY年，下层 M月
    canvas.texts.length = 0
    grid.setTimeRange(Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1))
    const monthScaleTexts = canvas.texts.filter((call) => call.y < 44)
    expect(monthScaleTexts.some((call) => call.text === '2026年')).toBe(true)
    expect(monthScaleTexts.some((call) => call.text === '6月')).toBe(true)

    // 缩放到小时级视图（2 天 800px -> 400px/天）：上层 M月D日 周X，下层 HH:00
    canvas.texts.length = 0
    grid.setTimeRange(utc(5), utc(7))
    const hourScaleTexts = canvas.texts.filter((call) => call.y < 44)
    expect(hourScaleTexts.some((call) => call.text.includes('1月5日'))).toBe(true)
    expect(hourScaleTexts.some((call) => call.text === '12:00')).toBe(true)
    grid.destroy()
  })

  it('周末与自定义工作日历非工作日绘制淡底纹，且去掉交替斑马纹', () => {
    const canvas = createFakeCanvas()
    // 2026-01-01 为周四，2026-01-03 周六、2026-01-04 周日
    const scheduler = new GanttScheduler({
      tasks: [makeTask('t1', utc(1), utc(6), { projectId: 'p1', label: '任务' })],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [
        { id: 'p1', label: '行一' },
        { id: 'p2', label: '行二' },
      ],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(9) },
      now: () => utc(2),
    })
    const weekendBodyRects = canvas.rects.filter(
      (rect) => rect.fillStyle === defaultGanttTheme.weekendBackground && rect.y >= 44,
    )
    expect(weekendBodyRects).toHaveLength(2)
    // 主体行不再画 theme.panel 交替斑马纹
    const bodyPanelRects = canvas.rects.filter(
      (rect) => rect.fillStyle === defaultGanttTheme.panel && rect.y >= 44,
    )
    expect(bodyPanelRects).toHaveLength(0)
    grid.destroy()

    // 自定义日历：仅周日休息 + 周一 2026-01-05 放假
    const calCanvas = createFakeCanvas()
    const calScheduler = new GanttScheduler({
      calendars: [
        {
          type: 'weekly',
          workingDays: [1, 2, 3, 4, 5, 6],
          shifts: [{ start: 0, end: DAY }],
          holidays: ['2026-01-05'],
        },
      ],
      tasks: [makeTask('t1', utc(1), utc(6), { projectId: 'p1', label: '任务' })],
    })
    const calGrid = new GanttGrid({
      scheduler: calScheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: calCanvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(9) },
      now: () => utc(2),
    })
    const customNonWorkRects = calCanvas.rects.filter(
      (rect) => rect.fillStyle === defaultGanttTheme.weekendBackground && rect.y >= 44,
    )
    // 2026-01-04（周日，x=300）与 2026-01-05（节假日，x=400）
    expect(customNonWorkRects.map((rect) => Math.round(rect.x))).toEqual([300, 400])
    calGrid.destroy()
  })

  it('树形分组父行自动聚合后代绘制汇总括号条，不污染 taskCount 与命中', () => {
    const canvas = createFakeCanvas()
    const rows: GanttRow[] = [
      { id: 'proj', label: '总项目' },
      { id: 'stage1', label: '阶段一', parentId: 'proj' },
      { id: 'stage2', label: '阶段二', parentId: 'proj' },
    ]
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('a', utc(2), utc(4), { projectId: 'stage1', label: '设计', progress: 1 }),
        makeTask('b', utc(4), utc(8), { projectId: 'stage2', label: '研发', progress: 0.5 }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows,
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 140,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(3),
    })
    const frame = grid.getFrame()
    expect(frame.rows.find((row) => row.id === 'proj')!.taskCount).toBe(0)
    expect(grid.getRowTasks('proj')).toEqual([])
    // 加权进度 = (2*1 + 4*0.5) / 6 = 67%
    expect(canvas.fills).toContain(defaultGanttTheme.summaryFill)
    expect(canvas.rects.some((rect) => rect.fillStyle === defaultGanttTheme.summaryProgress)).toBe(
      true,
    )
    expect(canvas.texts.some((call) => call.text === '67%')).toBe(true)
    // 点击汇总行仍作为普通空白行命中，不伪造任务命中
    expect(grid.hitTest(200, 56)).toMatchObject({ kind: 'row', rowId: 'proj' })
    grid.destroy()
  })

  it('窄任务条自动将标签优雅外置在右侧，且自动避让同泳道紧邻任务', () => {
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [
        // 30 天 900px -> 30px/天：t1 宽 24px（窄条，外置标签），右侧无紧邻任务
        makeTask('t1', utc(2), utc(2) + 19 * HOUR, { projectId: 'p1', label: '上线评审' }),
        // t2 宽 24px，右侧紧贴 t3，外置标签应被抑制避免压住 t3
        makeTask('t2', utc(10), utc(10) + 19 * HOUR, { projectId: 'p1', label: '极短紧邻' }),
        makeTask('t3', utc(11), utc(16), { projectId: 'p1', label: '后续主任务' }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 900,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(31) },
      now: () => utc(1),
    })
    const t1EndX = grid.timeToX(utc(2) + 19 * HOUR)
    const extLabel = canvas.texts.find((call) => call.text === '上线评审')
    expect(extLabel).toBeDefined()
    expect(extLabel!.x).toBeGreaterThan(t1EndX)
    expect(canvas.texts.some((call) => call.text === '极短紧邻')).toBe(false)
    expect(canvas.texts.some((call) => call.text === '后续主任务')).toBe(true)
    grid.destroy()
  })

  it('悬停与交互自动同步光标样式（表头/条身/边缘/里程碑/拖拽/离开）', () => {
    const target = new FakeEventTarget()
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('A', utc(1), utc(4), { projectId: 'p1', label: '开发' }),
        makeTask('M', utc(6), utc(6), { projectId: 'p1', label: '发布', milestone: true }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      eventTarget: target.asEventTarget(),
      now: () => utc(2),
    })
    // 80px/天：A 在 x=0..240，M 在 x=400，lane 中心 y=60
    target.dispatch('pointermove', { offsetX: 100, offsetY: 16, pointerId: 1 })
    expect(target.style.cursor).toBe('grab')

    target.dispatch('pointermove', { offsetX: 120, offsetY: 60, pointerId: 1 })
    expect(target.style.cursor).toBe('grab')

    target.dispatch('pointermove', { offsetX: 238, offsetY: 60, pointerId: 1 })
    expect(target.style.cursor).toBe('ew-resize')

    target.dispatch('pointermove', { offsetX: 400, offsetY: 60, pointerId: 1 })
    expect(target.style.cursor).toBe('pointer')

    target.dispatch('pointermove', { offsetX: 700, offsetY: 60, pointerId: 1 })
    expect(target.style.cursor).toBe('default')

    target.dispatch('pointerdown', { offsetX: 120, offsetY: 60, button: 0, pointerId: 2 })
    expect(target.style.cursor).toBe('grabbing')
    target.dispatch('pointerup', { offsetX: 120, offsetY: 60, pointerId: 2 })
    expect(target.style.cursor).toBe('grab')

    target.dispatch('pointerleave')
    expect(target.style.cursor).toBe('default')
    grid.destroy()
  })
})

describe('GanttGrid 默认任务条绘制回归', () => {
  it('任务条内缩圆角且进度裁剪落在 lane 内，窄任务与分段不产生越界尺寸', () => {
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('narrow', utc(1), utc(1) + 2 * MINUTE, { projectId: 'p1', progress: 0.5 }),
        makeTask('seg', utc(2), utc(5), {
          projectId: 'p1',
          progress: 0.6,
          segments: [
            { start: utc(2), end: utc(3) },
            { start: utc(4), end: utc(5) },
          ],
        }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(1),
    })

    const laneTop = 44 + 4
    const laneHeight = 24
    const progressRects = canvas.rects.filter(
      (rect) => rect.fillStyle === defaultGanttTheme.selected,
    )
    expect(progressRects.length).toBeGreaterThan(0)
    for (const rect of progressRects) {
      expect(rect.width).toBeGreaterThanOrEqual(0)
      expect(rect.height).toBeGreaterThanOrEqual(0)
      expect(rect.y).toBeGreaterThanOrEqual(laneTop)
      expect(rect.y + rect.height).toBeLessThanOrEqual(laneTop + laneHeight)
    }
    expect(canvas.rects.every((rect) => rect.width >= 0 && rect.height >= 0)).toBe(true)
    expect(canvas.ops).toContain('quadraticCurveTo')
    expect(grid.getFrame().stats.renderedTasks).toBe(2)
  })
})

describe('GanttGrid 扁平自动派生行共享索引与快照隔离', () => {
  it('十万扁平任务复用共享数组与索引：按需可见行、隔离快照并增量提交/刷新', () => {
    const count = 100_000
    const tasks: GanttTask[] = []
    for (let i = 0; i < count; i++) {
      const id = `t${i}`
      if (i === 0) {
        tasks.push(makeTask(id, T0, T0 + 10 * MINUTE, { projectId: id }))
      } else if (i === 1) {
        tasks.push(
          makeTask(id, T0 + 10 * MINUTE, T0 + 20 * MINUTE, {
            projectId: id,
            predecessors: ['t0'],
          }),
        )
      } else if (i === 2) {
        tasks.push(
          makeTask(id, T0 + 20 * MINUTE, T0 + 30 * MINUTE, {
            projectId: id,
            predecessors: ['t1'],
          }),
        )
      } else {
        const start = T0 + DAY + (i - 3) * MINUTE
        tasks.push(makeTask(id, start, start + 30 * MINUTE, { projectId: id }))
      }
    }
    const scheduler = new GanttScheduler({ tasks, precision: 'minute' })
    const spy = vi.spyOn(scheduler, 'getTasks')
    const grid = new GanttGrid({
      scheduler,
      width: 800,
      height: 44 + 200,
      headerHeight: 44,
      overscan: 2,
      viewRange: { start: T0, end: T0 + 90 * DAY },
      editPrecision: 'minute',
      now: () => T0,
    })
    expect(spy).not.toHaveBeenCalled()
    let frame = grid.getFrame()
    expect(frame.rowCount).toBe(count)
    expect(frame.rows.length).toBeLessThanOrEqual(64)
    expect(frame.rows[0]).toMatchObject({
      id: 't0',
      taskCount: 1,
      depth: 0,
      expandable: false,
      expanded: false,
    })
    expect(frame.rows.every((row) => row.taskCount === 1 && !row.expandable)).toBe(true)

    // 选中上下游直接查询共享稀疏依赖，不依赖全量拷贝
    grid.selectTask('t1')
    expect(grid.getRelatedTaskIds()).toEqual({ upstream: ['t0'], downstream: ['t2'] })

    // 公开任务与行快照隔离：修改返回值不影响调度器与后续查询
    const rowTasks = grid.getRowTasks('t1')
    expect(rowTasks).toHaveLength(1)
    rowTasks[0]!.start = -1
    rowTasks[0]!.predecessors = ['bad']
    expect(scheduler.getTask('t1')).toMatchObject({
      start: T0 + 10 * MINUTE,
      predecessors: ['t0'],
    })
    expect(grid.getTask('t1')).toMatchObject({
      start: T0 + 10 * MINUTE,
      predecessors: ['t0'],
    })
    const taskView = grid.getTask('t1')!
    taskView.start = -2
    expect(scheduler.getTask('t1')!.start).toBe(T0 + 10 * MINUTE)
    expect(grid.getRowTasks('t1')[0]!.start).toBe(T0 + 10 * MINUTE)
    expect(grid.getRowTasks('missing')).toEqual([])

    // 左行高覆写与远距离滚动只访问窗口行
    expect(grid.setLeftRowHeight('t0', 64)).toBe(true)
    frame = grid.getFrame()
    expect(frame.rows.find((row) => row.id === 't0')!.height).toBe(64)
    expect(frame.totalHeight).toBe(count * 32 + 32)
    expect(grid.setLeftRowHeight('t0', null)).toBe(true)
    grid.setScrollTop(50_000 * 32)
    frame = grid.getFrame()
    expect(frame.visibleStart).toBeGreaterThan(49_990)
    expect(frame.rows.length).toBeLessThanOrEqual(64)
    const visibleStartRow = frame.rows.find((row) => row.index === frame.visibleStart)!
    expect(visibleStartRow.id).toBe(`t${frame.visibleStart}`)
    expect(visibleStartRow.taskCount).toBe(1)

    // 本地提交走共享数组原位替换与增量逻辑，不触发调度器全量快照
    const originalStart = tasks[1]!.start
    grid.beginDrag({ taskId: 't1', mode: 'move', originTime: originalStart })
    const preview = grid.updateDrag(originalStart + DAY)!
    expect(preview.canCommit).toBe(true)
    expect(grid.endDrag(true).committed).toBe(true)
    expect(scheduler.revision).toBe(1)
    expect(grid.getTask('t1')!.start).toBe(originalStart + DAY)
    expect(grid.getRowTasks('t1')[0]!.start).toBe(originalStart + DAY)
    expect(grid.getTask('t2')!.start).toBe(originalStart + DAY + 10 * MINUTE)
    expect(spy).not.toHaveBeenCalled()

    // 外部提交后 refresh 读共享数组并更新相关行快照，不清空结构或滚动
    const externalTask = scheduler.getTask('t100')!
    const nextStart = externalTask.start + HOUR
    const externalPreview = scheduler.preview({ taskId: 't100', start: nextStart })
    expect(externalPreview.canCommit).toBe(true)
    scheduler.commit(externalPreview)
    grid.refresh()
    expect(grid.getTask('t100')!.start).toBe(nextStart)
    expect(grid.getRowTasks('t100')[0]!.start).toBe(nextStart)
    expect(grid.getFrame().revision).toBe(2)
    expect(grid.scrollTop).toBe(50_000 * 32)
    expect(spy).not.toHaveBeenCalled()
    grid.destroy()
  })

  it('扁平项目视图与资源视图往返切换按需分组并保持同一任务对象', () => {
    const resources: GanttResource[] = [
      { id: 'r1', label: '资源一' },
      { id: 'r2', label: '资源二' },
    ]
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('A', T0, T0 + 2 * DAY, { projectId: 'A', resourceIds: ['r1', 'r2'] }),
        makeTask('B', T0 + DAY, T0 + 3 * DAY, { projectId: 'B', resourceIds: ['r1'] }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      resources,
      width: 800,
      height: 44 + 140,
      headerHeight: 44,
      viewRange: { start: T0, end: T0 + 10 * DAY },
      now: () => T0,
    })
    let frame = grid.getFrame()
    expect(frame.rows.map((row) => [row.id, row.taskCount])).toEqual([
      ['A', 1],
      ['B', 1],
    ])
    expect(grid.getRowTasks('A').map((task) => task.id)).toEqual(['A'])

    grid.setView('resource')
    frame = grid.getFrame()
    expect(frame.rows.map((row) => [row.id, row.taskCount])).toEqual([
      ['r1', 2],
      ['r2', 1],
    ])
    const r1Tasks = grid.getRowTasks('r1')
    const r2Tasks = grid.getRowTasks('r2')
    expect(r1Tasks.map((task) => task.id).sort()).toEqual(['A', 'B'])
    expect(r2Tasks.map((task) => task.id)).toEqual(['A'])
    expect(r1Tasks.find((task) => task.id === 'A')).toBe(r2Tasks.find((task) => task.id === 'A'))
    grid.setView('project')
    frame = grid.getFrame()
    expect(frame.rows.map((row) => row.id)).toEqual(['A', 'B'])
    expect(grid.getRowTasks('A')[0]!.start).toBe(T0)
    grid.destroy()
  })

  it('自绘钩子拿到任务快照，篡改不污染调度器与公开查询', () => {
    const scheduler = new GanttScheduler({
      tasks: [makeTask('A', T0, T0 + DAY, { projectId: 'A' })],
    })
    const canvas = createFakeCanvas()
    const grid = new GanttGrid({
      scheduler,
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: T0, end: T0 + 5 * DAY },
      now: () => T0,
      taskStyle: (task) => {
        task.start = -1
        task.label = '篡改'
        return null
      },
      paintTaskBar: (info) => {
        info.task.start = -2
        info.task.label = '篡改'
        return false
      },
    })
    expect(scheduler.getTask('A')).toMatchObject({ start: T0, label: 'A' })
    expect(grid.getTask('A')).toMatchObject({ start: T0, label: 'A' })
    expect(grid.getRowTasks('A')[0]).toMatchObject({ start: T0, label: 'A' })
    expect(canvas.texts.some((call) => call.text === '篡改')).toBe(false)
    grid.destroy()
  })
})

describe('GanttGrid 批量改高锚点回归', () => {
  it('提交中资源行一缩一增保持 scrollTop 与首可见行 H，与资源顺序无关', () => {
    for (const resourceIds of [
      ['A', 'B'],
      ['B', 'A'],
    ] as const) {
      const resources: GanttResource[] = [
        { id: 'H', label: 'H' },
        { id: 'A', label: 'A' },
        { id: 'B', label: 'B' },
      ]
      const scheduler = new GanttScheduler({
        resources,
        tasks: [
          makeTask('H', utc(0), utc(7), { projectId: 'p1', resourceIds: ['H'] }),
          makeTask('J', utc(1), utc(3), { projectId: 'p1', resourceIds }),
          makeTask('X', utc(0), utc(2), { projectId: 'p1', resourceIds: ['A'] }),
          makeTask('Y', utc(4), utc(6), { projectId: 'p1', resourceIds: ['B'] }),
        ],
      })
      const grid = new GanttGrid({
        scheduler,
        resources,
        view: 'resource',
        width: 800,
        height: 152,
        headerHeight: 44,
        scrollTop: 16,
        viewRange: { start: utc(0), end: utc(8) },
        now: () => utc(1),
      })
      let frame = grid.getFrame()
      expect(frame.scrollTop).toBe(16)
      expect(frame.maxScrollTop).toBe(16)
      expect(frame.totalHeight).toBe(124)
      expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
        ['H', 32],
        ['A', 60],
        ['B', 32],
      ])
      expect(frame.rows.find((row) => row.id === 'H')).toMatchObject({ y: 28, height: 32 })

      grid.beginDrag({ taskId: 'J', mode: 'move', originTime: utc(1) })
      expect(grid.updateDrag(utc(4))?.canCommit).toBe(true)
      expect(grid.endDrag(true).committed).toBe(true)

      frame = grid.getFrame()
      expect(frame.scrollTop).toBe(16)
      expect(frame.maxScrollTop).toBe(16)
      expect(frame.totalHeight).toBe(124)
      expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
        ['H', 32],
        ['A', 32],
        ['B', 60],
      ])
      expect(frame.rows.find((row) => row.id === 'H')).toMatchObject({ y: 28, height: 32 })
    }
  })

  it('同帧左侧测量多行改高保持锚点与行内偏移，不逐行 clamp', () => {
    const heights = new Map<string, number>([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])
    const grid = new GanttGrid({
      scheduler: new GanttScheduler({ tasks: [] }),
      rows: [
        { id: 'H', label: 'H' },
        { id: 'A', label: 'A' },
        { id: 'B', label: 'B' },
      ],
      width: 800,
      height: 152,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: (row) => heights.get(row.id) ?? null,
    })
    expect(grid.getFrame().totalHeight).toBe(124)
    grid.setScrollTop(16)
    let frame = grid.getFrame()
    expect(frame.scrollTop).toBe(16)
    expect(frame.rows.find((row) => row.id === 'H')).toMatchObject({ y: 28, height: 32 })

    heights.set('A', 32)
    heights.set('B', 60)
    frame = grid.render()
    expect(frame.scrollTop).toBe(16)
    expect(frame.totalHeight).toBe(124)
    expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
      ['H', 32],
      ['A', 32],
      ['B', 60],
    ])
    expect(frame.rows.find((row) => row.id === 'H')).toMatchObject({ y: 28, height: 32 })
  })

  it('首帧与 setRows 在左栏测量前保留目标 scrollTop，自动派生行设回同样保持', () => {
    const rows: GanttRow[] = [
      { id: 'H', label: 'H' },
      { id: 'A', label: 'A' },
      { id: 'B', label: 'B' },
    ]
    const heights = new Map<string, number>([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])
    const grid = new GanttGrid({
      scheduler: new GanttScheduler({ tasks: [] }),
      rows,
      width: 800,
      height: 152,
      headerHeight: 44,
      scrollTop: 16,
      viewRange: { start: utc(1), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: (row) => heights.get(row.id) ?? null,
    })
    let frame = grid.getFrame()
    expect(frame.scrollTop).toBe(16)
    expect(frame.maxScrollTop).toBe(16)
    expect(frame.totalHeight).toBe(124)
    expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])
    expect(frame.rows.find((row) => row.id === 'H')).toMatchObject({ y: 28, height: 32 })

    grid.setScrollTop(16)
    grid.setRows(rows)
    frame = grid.getFrame()
    expect(frame.scrollTop).toBe(16)
    expect(frame.maxScrollTop).toBe(16)
    expect(frame.totalHeight).toBe(124)
    expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])
    grid.destroy()

    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('H', utc(0), utc(7)),
        makeTask('A', utc(0), utc(2)),
        makeTask('B', utc(1), utc(3)),
      ],
    })
    const derivedGrid = new GanttGrid({
      scheduler,
      width: 800,
      height: 152,
      headerHeight: 44,
      scrollTop: 16,
      viewRange: { start: utc(0), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: (row) => heights.get(row.id) ?? null,
    })
    let derivedFrame = derivedGrid.getFrame()
    expect(derivedFrame.scrollTop).toBe(16)
    expect(derivedFrame.maxScrollTop).toBe(16)
    expect(derivedFrame.totalHeight).toBe(124)
    expect(derivedFrame.rows.map((row) => [row.id, row.height, row.taskCount])).toEqual([
      ['H', 32, 1],
      ['A', 60, 1],
      ['B', 32, 1],
    ])

    derivedGrid.setRows(derivedFrame.rows.map((row) => row.row))
    derivedFrame = derivedGrid.getFrame()
    expect(derivedFrame.scrollTop).toBe(16)
    expect(derivedFrame.maxScrollTop).toBe(16)
    expect(derivedFrame.totalHeight).toBe(124)
    expect(derivedFrame.rows.map((row) => [row.id, row.height, row.taskCount])).toEqual([
      ['H', 32, 1],
      ['A', 60, 1],
      ['B', 32, 1],
    ])
    expect(derivedGrid.getRowTasks('H').map((task) => task.id)).toEqual(['H'])
    expect(derivedGrid.getRowTasks('A').map((task) => task.id)).toEqual(['A'])
    expect(derivedGrid.getRowTasks('B').map((task) => task.id)).toEqual(['B'])
    derivedGrid.destroy()
  })

  it('同帧左右两侧改高按同一锚点收敛，不在右侧批次结束提前 clamp', () => {
    const resources: GanttResource[] = [
      { id: 'H', label: 'H' },
      { id: 'A', label: 'A' },
      { id: 'B', label: 'B' },
    ]
    const scheduler = new GanttScheduler({
      resources,
      tasks: [
        makeTask('H', utc(0), utc(7), { projectId: 'p1', resourceIds: ['H'] }),
        makeTask('J', utc(1), utc(3), { projectId: 'p1', resourceIds: ['A', 'B'] }),
        makeTask('X', utc(0), utc(2), { projectId: 'p1', resourceIds: ['A'] }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      resources,
      view: 'resource',
      width: 800,
      height: 152,
      headerHeight: 44,
      scrollTop: 16,
      viewRange: { start: utc(0), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: (row) => (row.id === 'B' && scheduler.revision === 1 ? 60 : 32),
    })
    let frame = grid.getFrame()
    expect(frame.scrollTop).toBe(16)
    expect(frame.maxScrollTop).toBe(16)
    expect(frame.totalHeight).toBe(124)
    expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])

    grid.beginDrag({ taskId: 'J', mode: 'move', originTime: utc(1) })
    expect(grid.updateDrag(utc(4))?.canCommit).toBe(true)
    expect(grid.endDrag(true).committed).toBe(true)
    expect(scheduler.revision).toBe(1)
    frame = grid.getFrame()
    expect(frame.scrollTop).toBe(16)
    expect(frame.maxScrollTop).toBe(16)
    expect(frame.totalHeight).toBe(124)
    expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
      ['H', 32],
      ['A', 32],
      ['B', 60],
    ])
    expect(frame.rows.find((row) => row.id === 'H')).toMatchObject({ y: 28, height: 32 })
    grid.destroy()
  })

  it('同帧左右改高后总高不足时最终帧 scrollTop 与行 y 一致', () => {
    const resources: GanttResource[] = [
      { id: 'H', label: 'H' },
      { id: 'A', label: 'A' },
      { id: 'B', label: 'B' },
    ]
    const scheduler = new GanttScheduler({
      resources,
      tasks: [
        makeTask('H', utc(0), utc(7), { projectId: 'p1', resourceIds: ['H'] }),
        makeTask('J', utc(1), utc(3), { projectId: 'p1', resourceIds: ['A', 'B'] }),
        makeTask('X', utc(0), utc(2), { projectId: 'p1', resourceIds: ['A'] }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      resources,
      view: 'resource',
      width: 800,
      height: 152,
      headerHeight: 44,
      scrollTop: 16,
      viewRange: { start: utc(0), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: () => 32,
    })
    let frame = grid.getFrame()
    expect(frame.scrollTop).toBe(16)
    expect(frame.maxScrollTop).toBe(16)
    expect(frame.totalHeight).toBe(124)
    expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])

    grid.beginDrag({ taskId: 'J', mode: 'move', originTime: utc(1) })
    expect(grid.updateDrag(utc(4))?.canCommit).toBe(true)
    expect(grid.endDrag(true).committed).toBe(true)
    frame = grid.getFrame()
    expect(frame.scrollTop).toBe(0)
    expect(frame.maxScrollTop).toBe(0)
    expect(frame.totalHeight).toBe(96)
    expect(frame.rows.map((row) => [row.id, row.height, row.y])).toEqual([
      ['H', 32, 44],
      ['A', 32, 76],
      ['B', 32, 108],
    ])
    grid.destroy()
  })

  it('初始滚动大幅越界先按临时合法窗口测量，测量后按最终合法位置出帧', () => {
    const rows: GanttRow[] = [
      { id: 'H', label: 'H' },
      { id: 'A', label: 'A' },
      { id: 'B', label: 'B' },
    ]
    const heights = new Map<string, number>([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])
    const measured = new Set<string>()
    const grid = new GanttGrid({
      scheduler: new GanttScheduler({ tasks: [] }),
      rows,
      width: 800,
      height: 152,
      headerHeight: 44,
      overscan: 0,
      scrollTop: 1000,
      viewRange: { start: utc(1), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: (row) => {
        measured.add(row.id)
        return heights.get(row.id) ?? null
      },
    })
    let frame = grid.getFrame()
    expect([...measured].sort()).toEqual(['A', 'B', 'H'])
    expect(frame.scrollTop).toBe(16)
    expect(frame.maxScrollTop).toBe(16)
    expect(frame.totalHeight).toBe(124)
    expect(frame.rows.map((row) => [row.id, row.height, row.y])).toEqual([
      ['H', 32, 28],
      ['A', 60, 60],
      ['B', 32, 120],
    ])
    grid.destroy()

    const plain = new GanttGrid({
      scheduler: new GanttScheduler({ tasks: [] }),
      rows,
      width: 800,
      height: 152,
      headerHeight: 44,
      overscan: 0,
      scrollTop: 1000,
      viewRange: { start: utc(1), end: utc(8) },
      now: () => utc(1),
    })
    frame = plain.getFrame()
    expect(frame.scrollTop).toBe(0)
    expect(frame.maxScrollTop).toBe(0)
    expect(frame.totalHeight).toBe(96)
    expect(frame.rows.map((row) => [row.id, row.height, row.y])).toEqual([
      ['H', 32, 44],
      ['A', 32, 76],
      ['B', 32, 108],
    ])
    plain.destroy()
  })

  it('overscan=0 且大幅越界时只测量末屏窗口并按最终末屏出帧', () => {
    const rows: GanttRow[] = Array.from({ length: 100 }, (_, index) => ({
      id: `r${index}`,
      label: `r${index}`,
    }))
    const measured = new Set<string>()
    const grid = new GanttGrid({
      scheduler: new GanttScheduler({ tasks: [] }),
      rows,
      width: 800,
      height: 152,
      headerHeight: 44,
      overscan: 0,
      scrollTop: 100_000,
      viewRange: { start: utc(1), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: (row) => {
        measured.add(row.id)
        return row.id === 'r99' ? 60 : 32
      },
    })
    const frame = grid.getFrame()
    expect(frame.scrollTop).toBe(3120)
    expect(frame.maxScrollTop).toBe(3120)
    expect(frame.totalHeight).toBe(3228)
    expect(frame.rows.map((row) => [row.id, row.height, row.index])).toEqual([
      ['r97', 32, 97],
      ['r98', 32, 98],
      ['r99', 60, 99],
    ])
    expect(frame.rows.find((row) => row.id === 'r99')).toMatchObject({
      y: 92,
      height: 60,
      bottom: 3228,
    })
    expect([...measured].sort()).toEqual(['r96', 'r97', 'r98', 'r99'])
    grid.destroy()
  })
})

describe('GanttGrid 待恢复滚动与跨侧临时锚点回归', () => {
  it('setRows 后同帧 scrollBy 累加到待恢复目标，默认 rAF 与自定义调度一致', () => {
    const rows: GanttRow[] = Array.from({ length: 20 }, (_, index) => ({
      id: `r${index}`,
      label: `r${index}`,
    }))
    const makeGrid = (scheduleFrame?: (callback: () => void) => number): GanttGrid =>
      new GanttGrid({
        scheduler: new GanttScheduler({ tasks: [] }),
        rows,
        width: 800,
        height: 152,
        headerHeight: 44,
        scrollTop: 96,
        viewRange: { start: utc(1), end: utc(8) },
        now: () => utc(1),
        scheduleFrame,
      })

    const queued = new Map<number, () => void>()
    let nextId = 1
    const flush = () => {
      const callbacks = [...queued.values()]
      queued.clear()
      for (const callback of callbacks) callback()
    }
    const grid = makeGrid((callback) => {
      const id = nextId++
      queued.set(id, callback)
      return id
    })
    grid.setRows(rows)
    grid.scrollBy(4)
    flush()
    let frame = grid.getFrame()
    expect(frame.scrollTop).toBe(100)

    grid.setRows(rows)
    grid.scrollBy(-30)
    grid.scrollBy(6)
    flush()
    frame = grid.getFrame()
    expect(frame.scrollTop).toBe(76)

    grid.setRows(rows)
    grid.scrollBy(4)
    grid.setScrollTop(20)
    flush()
    expect(grid.getFrame().scrollTop).toBe(20)
    grid.destroy()

    const originalRaf = globalThis.requestAnimationFrame
    const originalCaf = globalThis.cancelAnimationFrame
    let rafId = 1
    const rafQueue = new Map<number, FrameRequestCallback>()
    globalThis.requestAnimationFrame = (callback) => {
      const id = rafId++
      rafQueue.set(id, callback)
      return id
    }
    globalThis.cancelAnimationFrame = (id) => {
      rafQueue.delete(id)
    }
    try {
      const rafGrid = makeGrid()
      rafGrid.setRows(rows)
      rafGrid.scrollBy(4)
      for (const callback of rafQueue.values()) callback(0)
      rafQueue.clear()
      expect(rafGrid.getFrame().scrollTop).toBe(100)
      rafGrid.destroy()
    } finally {
      if (originalRaf) globalThis.requestAnimationFrame = originalRaf
      else Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
      if (originalCaf) globalThis.cancelAnimationFrame = originalCaf
      else Reflect.deleteProperty(globalThis, 'cancelAnimationFrame')
    }
  })

  it('H/A/B 左测行高下 setRows 同帧负向 scrollBy 基于待恢复滚动', () => {
    const heights = new Map<string, number>([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])
    const rows: GanttRow[] = ['H', 'A', 'B'].map((id) => ({ id, label: id }))
    const grid = new GanttGrid({
      scheduler: new GanttScheduler({ tasks: [] }),
      rows,
      width: 800,
      height: 152,
      headerHeight: 44,
      scrollTop: 16,
      viewRange: { start: utc(1), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: (row) => heights.get(row.id) ?? null,
    })
    expect(grid.getFrame().scrollTop).toBe(16)
    grid.setRows(rows)
    grid.scrollBy(-4)
    const frame = grid.getFrame()
    expect(frame.scrollTop).toBe(12)
    expect(frame.rows.map((row) => [row.id, row.height])).toEqual([
      ['H', 32],
      ['A', 60],
      ['B', 32],
    ])
    grid.destroy()
  })

  it.each([0, 2])('overscan=%i 同帧右侧缩短锚行保留 H 与行内偏移', (overscan) => {
    const resources: GanttResource[] = ['H', 'A', 'B', 'C', 'D', 'E'].map((id) => ({
      id,
      label: id,
    }))
    const scheduler = new GanttScheduler({
      resources,
      tasks: [
        makeTask('J', utc(1), utc(3), { projectId: 'p1', resourceIds: ['H'] }),
        makeTask('X', utc(0), utc(2), { projectId: 'p1', resourceIds: ['H'] }),
      ],
    })
    const measuredAtEdit = new Set<string>()
    const grid = new GanttGrid({
      scheduler,
      resources,
      view: 'resource',
      width: 800,
      height: 152,
      headerHeight: 44,
      overscan,
      scrollTop: 40,
      viewRange: { start: utc(0), end: utc(8) },
      now: () => utc(1),
      measureLeftRow: (row) => {
        if (scheduler.revision === 1) {
          measuredAtEdit.add(row.id)
          return row.id === 'H' ? 60 : 32
        }
        return 32
      },
    })
    let frame = grid.getFrame()
    expect(frame).toMatchObject({ scrollTop: 40, totalHeight: 220 })
    expect(frame.rows.find((row) => row.id === 'H')).toMatchObject({ y: 4, height: 60 })
    expect(frame.rows.find((row) => row.id === 'A')).toMatchObject({ y: 64, height: 32 })

    grid.beginDrag({ taskId: 'J', mode: 'move', originTime: utc(1) })
    expect(grid.updateDrag(utc(4))?.canCommit).toBe(true)
    expect(grid.endDrag(true).committed).toBe(true)
    expect(scheduler.revision).toBe(1)
    expect(measuredAtEdit.has('H')).toBe(true)

    frame = grid.getFrame()
    expect(frame).toMatchObject({ scrollTop: 40, totalHeight: 220 })
    expect(frame.rows.find((row) => row.id === 'H')).toMatchObject({ top: 0, y: 4, height: 60 })
    expect(frame.rows.find((row) => row.id === 'A')).toMatchObject({ top: 60, y: 64, height: 32 })
    for (const row of frame.rows) {
      expect(row.y).toBe(frame.headerHeight + row.top - frame.scrollTop)
    }
    grid.destroy()
  })
})

describe('GanttGrid 分段命中与缺省项目行回归', () => {
  it('分段任务空白间隔不命中，分段实体与外侧端点命中，真实事件不误提交', () => {
    const target = new FakeEventTarget()
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('S', utc(1), utc(6), {
          projectId: 'p1',
          segments: [
            { start: utc(1), end: utc(2) },
            { start: utc(5), end: utc(6) },
          ],
        }),
        makeTask('M', utc(7), utc(7), { projectId: 'p1', milestone: true }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: createFakeCanvas().ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(9) },
      eventTarget: target.asEventTarget(),
      now: () => utc(1),
      paintTaskBar: () => true,
    })
    let commits = 0
    grid.on('commit', () => commits++)

    // 100px/天：[1,2) 在 x=0..100，空白 [2,5) 在 x=100..400，[5,6) 在 x=400..500
    expect(grid.hitTest(50, 60)).toMatchObject({ kind: 'task', taskId: 'S', edge: null })
    expect(grid.hitTest(250, 60)).toMatchObject({ kind: 'row', rowId: 'p1' })
    expect(grid.hitTest(450, 60)).toMatchObject({ kind: 'task', taskId: 'S', edge: null })
    expect(grid.hitTest(4, 60)).toMatchObject({ kind: 'task', taskId: 'S', edge: 'start' })
    expect(grid.hitTest(496, 60)).toMatchObject({ kind: 'task', taskId: 'S', edge: 'end' })
    expect(grid.hitTest(98, 60)).toMatchObject({ kind: 'task', taskId: 'S', edge: null })
    expect(grid.hitTest(402, 60)).toMatchObject({ kind: 'task', taskId: 'S', edge: null })
    expect(grid.hitTest(604, 60)).toMatchObject({ kind: 'task', taskId: 'M', edge: null })

    // 真实事件：空白 3.5 天按下拖到 4.5 天松手，不选中、不拖动、不提交
    target.dispatch('pointerdown', { offsetX: 250, offsetY: 60, button: 0, pointerId: 1 })
    expect(grid.getDragPreview()).toBeNull()
    expect(grid.selectedTaskId).toBeNull()
    target.dispatch('pointermove', { offsetX: 350, offsetY: 60, pointerId: 1 })
    target.dispatch('pointerup', { offsetX: 350, offsetY: 60, pointerId: 1 })
    expect(commits).toBe(0)
    expect(scheduler.revision).toBe(0)
    expect(scheduler.getTask('S')).toMatchObject({
      start: utc(1),
      end: utc(6),
      segments: [
        { start: utc(1), end: utc(2) },
        { start: utc(5), end: utc(6) },
      ],
    })

    // 真实事件：外侧端点按下进入调期，取消后不提交
    target.dispatch('pointerdown', { offsetX: 4, offsetY: 60, button: 0, pointerId: 2 })
    expect(grid.getDragPreview()?.mode).toBe('resize-start')
    target.dispatch('pointercancel', { pointerId: 2 })
    target.dispatch('pointerdown', { offsetX: 496, offsetY: 60, button: 0, pointerId: 3 })
    expect(grid.getDragPreview()?.mode).toBe('resize-end')
    target.dispatch('pointercancel', { pointerId: 3 })
    expect(commits).toBe(0)
    expect(scheduler.revision).toBe(0)
  })

  it('无 projectId 的扁平自动派生行传回 setRows 后任务数保持且归属不变', () => {
    const scheduler = new GanttScheduler({
      tasks: [makeTask('a', utc(1), utc(2)), makeTask('b', utc(2), utc(4))],
    })
    const grid = new GanttGrid({
      scheduler,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(8) },
      now: () => utc(1),
    })
    const frame = grid.getFrame()
    expect(frame.rows.map((row) => [row.id, row.row.label, row.taskCount])).toEqual([
      ['a', 'a', 1],
      ['b', 'b', 1],
    ])
    grid.setRows(frame.rows.map((row) => row.row))
    const next = grid.getFrame()
    expect(next.rows.map((row) => [row.id, row.row.label, row.taskCount])).toEqual([
      ['a', 'a', 1],
      ['b', 'b', 1],
    ])
    expect(grid.getRowTasks('a').map((task) => task.id)).toEqual(['a'])
    expect(grid.getRowTasks('b').map((task) => task.id)).toEqual(['b'])
  })

  it('混合项目标识按 projectId ?? id 派生行、标签与拖动预览，传回 setRows 一致', () => {
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('a', utc(1), utc(3), { projectId: 'p1' }),
        makeTask('b', utc(2), utc(4)),
        makeTask('c', utc(3), utc(5), { projectId: 'c' }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(8) },
      now: () => utc(1),
    })
    let frame = grid.getFrame()
    expect(frame.rows.map((row) => [row.id, row.row.label, row.taskCount])).toEqual([
      ['p1', 'p1', 1],
      ['b', 'b', 1],
      ['c', 'c', 1],
    ])
    expect(grid.getRowTasks('b').map((task) => task.id)).toEqual(['b'])

    // 非扁平项目视图预览定位到缺省任务自身行 b（第二行 lane 顶 y=44+32+4=80）
    grid.beginDrag({ taskId: 'b', mode: 'move', originTime: utc(2) })
    canvas.fillCalls.length = 0
    expect(grid.updateDrag(utc(3))?.canCommit).toBe(true)
    const previewFills = canvas.fillCalls.filter(
      (call) => call.fillStyle === defaultGanttTheme.preview,
    )
    expect(previewFills.some((call) => Math.abs(call.moveToY! - 80) < 0.5)).toBe(true)
    grid.cancelDrag()

    grid.setRows(frame.rows.map((row) => row.row))
    frame = grid.getFrame()
    expect(frame.rows.map((row) => [row.id, row.row.label, row.taskCount])).toEqual([
      ['p1', 'p1', 1],
      ['b', 'b', 1],
      ['c', 'c', 1],
    ])
    expect(grid.getRowTasks('a')).toEqual([])
    expect(grid.getRowTasks('p1').map((task) => task.id)).toEqual(['a'])
    expect(grid.getRowTasks('b').map((task) => task.id)).toEqual(['b'])
  })
})

describe('GanttGrid 视觉精修与深色主题、增量汇总、Esc 光标回归', () => {
  it('深色主题渲染不回退硬编码色，今日胶囊自动选对比字，非法 hex 安全回退，尊重显式 taskStyle.textColor', () => {
    // 非法 hex 正则校验与安全回退
    expect(mixColor('#12g', '#ffffff', 0.5)).toBe('#12g')
    expect(mixColor('#12345z', '#000000', 0.5)).toBe('#12345z')
    expect(withAlpha('#xyz123', 0.5)).toBe('#xyz123')
    expect(isLightColor('#12345z')).toBe(false)

    const darkTheme: GanttTheme = createGanttTheme({
      background: '#0f172a',
      panel: '#1e293b',
      border: '#334155',
      gridLine: '#1e293b',
      text: '#f1f5f9',
      mutedText: '#94a3b8',
      subtleText: '#64748b',
      primary: '#3b82f6',
      onPrimary: '#ffffff',
      selected: '#2563eb',
      today: '#fde047', // 亮黄今日胶囊 -> 自动选暗色文字（#0f172a），而非白色
      todayBackground: 'rgba(253, 224, 71, 0.08)',
      weekendBackground: '#172033',
      dependency: '#475569',
    })

    const canvas = createFakeCanvas()
    const manyTasks: GanttTask[] = [
      makeTask('a', utc(2), utc(6), { projectId: 'p1', label: '深色任务', progress: 0.5 }),
      makeTask('custom', utc(2), utc(6), { projectId: 'p2', label: '自定义字色', progress: 0.5 }),
    ]
    // 额外构造密集行以验证密集胶囊不回退白色 rgba(255, 255, 255, 0.9)
    for (let i = 0; i < 60; i++) {
      manyTasks.push(
        makeTask(`d${i}`, utc(1) + i * HOUR, utc(1) + (i + 2) * HOUR, { projectId: 'dense' }),
      )
    }

    const scheduler = new GanttScheduler({ tasks: manyTasks })
    const grid = new GanttGrid({
      scheduler,
      rows: [
        { id: 'p1', label: '普通' },
        { id: 'p2', label: '自定义' },
        { id: 'dense', label: '密集' },
        { id: 'p4', label: '滚动占位1' },
        { id: 'p5', label: '滚动占位2' },
        { id: 'p6', label: '滚动占位3' },
      ],
      ctx: canvas.ctx,
      width: 600,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(10) },
      now: () => utc(4),
      detailLimit: 20,
      theme: darkTheme,
      taskStyle: (task) => (task.id === 'custom' ? { textColor: '#fef08a' } : undefined),
    })

    // 1. 不回退硬编码白底密集胶囊、暗色滚动滑块或浅色 #1f2329 文字
    expect(canvas.fills).not.toContain('rgba(255, 255, 255, 0.9)')
    expect(canvas.fills).not.toContain('rgba(15, 23, 42, 0.18)')
    expect(canvas.fills).toContain(withAlpha(darkTheme.background, 0.9))
    expect(canvas.fills).toContain(withAlpha(darkTheme.mutedText, 0.35))

    // 2. 深色主题下未完成段文字必须为高对比亮色（非硬编码 #1f2329）
    const darkTaskTexts = canvas.texts.filter((call) => call.text === '深色任务')
    expect(darkTaskTexts.length).toBe(2)
    expect(darkTaskTexts.every((call) => isLightColor(call.fillStyle))).toBe(true)

    // 3. 显式 taskStyle.textColor 在两段均获尊重
    const customTexts = canvas.texts.filter((call) => call.text === '自定义字色')
    expect(customTexts.length).toBe(2)
    expect(customTexts.every((call) => call.fillStyle === '#fef08a')).toBe(true)

    // 4. 亮黄今日胶囊文字自动取暗色
    const todayLabel = canvas.texts.find((call) => call.text === '今天')!
    expect(todayLabel).toBeDefined()
    expect(isLightColor(todayLabel.fillStyle)).toBe(false)

    grid.destroy()
  })

  it('双色 clip 文字在 0 < progress < 1 严格分两段裁剪，hover 把手距边 3px 与 12px 文本内边距留白', () => {
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('t1', utc(2), utc(8), { projectId: 'p1', label: '施工图设计', progress: 0.6 }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(5),
    })

    // 80px/天：t1 在 x=80..560（宽 480），进度 60% 位于 x=368
    const labelCalls = canvas.texts.filter((call) => call.text === '施工图设计')
    expect(labelCalls).toHaveLength(2)
    // 首段在深主色进度区（亮字），次段在浅轨道未完成区（高对比暗字）
    expect(isLightColor(labelCalls[0]!.fillStyle)).toBe(true)
    expect(isLightColor(labelCalls[1]!.fillStyle)).toBe(false)
    // 文本起点 padX = 12（80 + 12 = 92）
    expect(labelCalls[0]!.x).toBeCloseTo(92, 3)
    expect(labelCalls[1]!.x).toBeCloseTo(92, 3)
    // 两段均有对应 rect + clip 裁切
    expect(canvas.ops.some((op) => op.startsWith('rect:80,'))).toBe(true)
    expect(canvas.ops.some((op) => op.startsWith('rect:368,'))).toBe(true)

    // Hover 态左把手距边缘 3px（drawX + 3 = 83，宽 2px -> 右缘 85，距文字 92 有 7px 呼吸间距）
    canvas.ops.length = 0
    grid.setHoveredTask('t1')
    expect(canvas.ops.some((op) => op.startsWith('moveTo:84,'))).toBe(true)
    // 右把手在 drawX + drawWidth - 5 = 555（圆角半径 1 -> moveTo 556）
    expect(canvas.ops.some((op) => op.startsWith('moveTo:556,'))).toBe(true)

    // 今日 1px 垂直红线绘于任务条之下
    const todayRectOpIndex = canvas.ops.findIndex((op) => op === 'fillRect')
    const todayRect = canvas.rects.find(
      (rect) =>
        rect.fillStyle === defaultGanttTheme.today &&
        rect.width === 1 &&
        rect.height >= grid.getFrame().bodyHeight,
    )
    expect(todayRect).toBeDefined()
    expect(todayRectOpIndex).toBeGreaterThanOrEqual(0)
    // 在 ops 中验证最后一个网格后今日红线出现在任务条 fill 之前
    canvas.ops.length = 0
    grid.render()
    let todayLineOpIdx = -1
    let rectCursor = 0
    const allRectsStart = canvas.rects.length
    canvas.ops.length = 0
    grid.render()
    const freshRects = canvas.rects.slice(allRectsStart)
    for (let i = 0; i < canvas.ops.length; i++) {
      if (canvas.ops[i] === 'fillRect') {
        const rect = freshRects[rectCursor++]
        if (
          rect &&
          rect.fillStyle === defaultGanttTheme.today &&
          rect.width === 1 &&
          rect.height >= grid.getFrame().bodyHeight
        ) {
          todayLineOpIdx = i
          break
        }
      }
    }
    const barFillIdx = canvas.ops.indexOf(`fill:${defaultGanttTheme.primary}`)
    expect(todayLineOpIdx).toBeGreaterThanOrEqual(0)
    expect(barFillIdx).toBeGreaterThan(todayLineOpIdx)

    grid.destroy()
  })

  it('短条条内放不下完整标题且右侧有空白时优先完整外置，右侧被挡才回退条内截断', () => {
    const canvas = createFakeCanvas()
    // 80px/天：
    // t1 宽 64px（0.8天），label '需求调研评审' 宽 6*7=42px -> 64 < 42 + 24 (66)，条内放不下完整标题；
    // 右侧大片空白 -> 优先完整外置（不带省略号）！
    // t2 宽 64px，右侧仅 16px 紧接 t3 -> 右侧放不下完整标题，但 64 >= 48 -> 回退条内截断！
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('t1', utc(1), utc(1) + 19.2 * HOUR, { projectId: 'p1', label: '需求调研评审' }),
        makeTask('t2', utc(6), utc(6) + 19.2 * HOUR, { projectId: 'p1', label: '机电管线安装' }),
        makeTask('t3', utc(7), utc(10), { projectId: 'p1', label: '竣工验收' }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      now: () => utc(1),
    })

    const t1EndX = grid.timeToX(utc(1) + 19.2 * HOUR)
    const t1Label = canvas.texts.find((call) => call.text === '需求调研评审')
    expect(t1Label).toBeDefined()
    expect(t1Label!.x).toBeCloseTo(t1EndX + 8, 2)
    expect(t1Label!.fillStyle).toBe(defaultGanttTheme.text)

    // t2 右侧被 t3 挡住，回退到条内截断（落在 t2 条内区间 x=400..464）
    const t2StartX = grid.timeToX(utc(6))
    const t2EndX = grid.timeToX(utc(6) + 19.2 * HOUR)
    const t2InsideLabel = canvas.texts.find(
      (call) => call.x >= t2StartX && call.x < t2EndX && call.text.includes('…'),
    )
    expect(t2InsideLabel).toBeDefined()
    expect(canvas.texts.some((call) => call.text === '机电管线安装')).toBe(false)

    grid.destroy()
  })

  it('汇总行支持折叠保持、空父行跳过、提交增量更新与选中态同步淡化', () => {
    const canvas = createFakeCanvas()
    const rows: GanttRow[] = [
      { id: 'root', label: '总项目' },
      { id: 'empty-parent', label: '空分组', parentId: 'root' },
      { id: 'empty-leaf', label: '空子项', parentId: 'empty-parent' },
      { id: 'phase', label: '核心阶段', parentId: 'root' },
      { id: 'leaf1', label: '子任务一', parentId: 'phase' },
      { id: 'leaf2', label: '子任务二', parentId: 'phase' },
    ]
    const scheduler = new GanttScheduler({
      tasks: [
        makeTask('a', utc(2), utc(4), { projectId: 'leaf1', label: 'A', progress: 1 }),
        makeTask('b', utc(4), utc(8), { projectId: 'leaf2', label: 'B', progress: 0.5 }),
      ],
    })
    const grid = new GanttGrid({
      scheduler,
      rows,
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 240,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(15) },
      now: () => utc(3),
    })

    // 初始：root 与 phase 有汇总条（67%），empty-parent 无后代任务不画汇总条
    const summaryFills = canvas.fillCalls.filter(
      (call) => call.fillStyle === defaultGanttTheme.summaryFill,
    )
    expect(summaryFills).toHaveLength(2)
    expect(canvas.texts.filter((call) => call.text === '67%')).toHaveLength(2)

    // 折叠 phase：root 与 phase 的汇总条依然保留完整后代聚合
    canvas.fillCalls.length = 0
    canvas.texts.length = 0
    expect(grid.setExpanded('phase', false)).toBe(true)
    expect(
      canvas.fillCalls.filter((call) => call.fillStyle === defaultGanttTheme.summaryFill),
    ).toHaveLength(2)
    expect(canvas.texts.filter((call) => call.text === '67%')).toHaveLength(2)

    // 展开后拖拽 b 延长 +2 天并提交：增量重算同步更新 phase 与 root 汇总（(2*1 + 6*0.5)/8 = 62.5% -> 63%）
    expect(grid.setExpanded('phase', true)).toBe(true)
    canvas.texts.length = 0
    grid.beginDrag({ taskId: 'b', mode: 'resize-end', originTime: utc(8) })
    expect(grid.updateDrag(utc(10))?.canCommit).toBe(true)
    expect(grid.endDrag(true).committed).toBe(true)
    expect(canvas.texts.filter((call) => call.text === '63%')).toHaveLength(2)

    // 选中态同步淡化汇总条（globalAlpha = 0.28）
    canvas.fillCalls.length = 0
    grid.selectTask('a')
    const dimmedSummaries = canvas.fillCalls.filter(
      (call) => call.fillStyle === defaultGanttTheme.summaryFill,
    )
    expect(dimmedSummaries).toHaveLength(2)
    expect(dimmedSummaries.every((call) => Math.abs(call.globalAlpha - 0.28) < 1e-6)).toBe(true)

    grid.destroy()
  })

  it('Esc 取消拖拽与表头平移时同步重置光标为当前 hover 态或 default', () => {
    const target = new FakeEventTarget()
    const keyTarget = new FakeEventTarget()
    const scheduler = new GanttScheduler({
      tasks: [makeTask('A', utc(1), utc(4), { projectId: 'p1', label: '开发' })],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: createFakeCanvas().ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(11) },
      eventTarget: target.asEventTarget(),
      keyTarget: keyTarget.asEventTarget(),
      now: () => utc(2),
    })

    // 拖拽任务条中途按 Esc：指针落在任务条内部 -> 光标由 grabbing 恢复为 grab
    target.dispatch('pointerdown', { offsetX: 120, offsetY: 60, button: 0, pointerId: 1 })
    expect(target.style.cursor).toBe('grabbing')
    target.dispatch('pointermove', { offsetX: 180, offsetY: 60, pointerId: 1 })
    expect(target.style.cursor).toBe('grabbing')
    keyTarget.dispatch('keydown', { key: 'Escape' })
    expect(grid.getDragPreview()).toBeNull()
    expect(target.style.cursor).toBe('grab')

    // 指针移到空白处拖拽中按 Esc -> 光标恢复 default
    target.dispatch('pointerdown', { offsetX: 120, offsetY: 60, button: 0, pointerId: 2 })
    target.dispatch('pointermove', { offsetX: 600, offsetY: 60, pointerId: 2 })
    expect(target.style.cursor).toBe('grabbing')
    keyTarget.dispatch('keydown', { key: 'Escape' })
    expect(target.style.cursor).toBe('default')

    // 表头平移中按 Esc -> 指针在表头内，光标由 grabbing 恢复 grab
    target.dispatch('pointerdown', { offsetX: 200, offsetY: 16, button: 0, pointerId: 3 })
    expect(target.style.cursor).toBe('grabbing')
    keyTarget.dispatch('keydown', { key: 'Escape' })
    expect(target.style.cursor).toBe('grab')

    grid.destroy()
  })

  it('周 / 季 / 年表头缩放切换与上层 sticky 贴左显示正常', () => {
    const canvas = createFakeCanvas()
    const scheduler = new GanttScheduler({
      tasks: [makeTask('t1', Date.UTC(2026, 2, 1), Date.UTC(2026, 5, 1), { projectId: 'p1' })],
    })
    const grid = new GanttGrid({
      scheduler,
      rows: [{ id: 'p1', label: 'p1' }],
      ctx: canvas.ctx,
      width: 800,
      height: 44 + 100,
      headerHeight: 44,
      // 周级（80天 -> 10px/天，从月中开始测试上层 sticky 贴左 x=8）
      viewRange: { start: Date.UTC(2026, 0, 10), end: Date.UTC(2026, 2, 31) },
      now: () => Date.UTC(2026, 1, 1),
    })

    const weekTexts = canvas.texts.filter((call) => call.y < 44)
    const janUpper = weekTexts.find((call) => call.text === '2026年1月' && call.y < 22)
    expect(janUpper).toBeDefined()
    // 1 月左边界在视口外（x < 0），sticky 贴左停在 x = 8
    expect(janUpper!.x).toBeCloseTo(8, 3)
    expect(weekTexts.some((call) => call.y > 22 && call.text.includes('/'))).toBe(true)

    // 季级（3 年 -> ~0.73px/天，从 2026-04-15 起跨年）
    canvas.texts.length = 0
    grid.setTimeRange(Date.UTC(2026, 3, 15), Date.UTC(2029, 3, 15))
    const quarterTexts = canvas.texts.filter((call) => call.y < 44)
    const y2026Upper = quarterTexts.find((call) => call.text === '2026年' && call.y < 22)
    expect(y2026Upper).toBeDefined()
    expect(y2026Upper!.x).toBeCloseTo(8, 3)
    expect(quarterTexts.some((call) => call.y > 22 && call.text === 'Q3')).toBe(true)

    // 年级（8 年 -> ~0.27px/天，2026-06 起跨 2020-2029 与 2030-2039）
    canvas.texts.length = 0
    grid.setTimeRange(Date.UTC(2026, 5, 1), Date.UTC(2034, 5, 1))
    const yearTexts = canvas.texts.filter((call) => call.y < 44)
    const decadeUpper = yearTexts.find((call) => call.text === '2020–2029年' && call.y < 22)
    expect(decadeUpper).toBeDefined()
    expect(decadeUpper!.x).toBeCloseTo(8, 3)
    expect(yearTexts.some((call) => call.y > 22 && call.text === '2028年')).toBe(true)

    grid.destroy()
  })

  it('深树与宽父行汇总构建与增量提交线性不退化且边界收缩准确', () => {
    // 1. 1500 层深树：非递归 O(N) 自底向上不爆栈，末叶提交只更新祖先链
    const depth = 1500
    const deepRows: GanttRow[] = Array.from({ length: depth }, (_, i) => ({
      id: `n${i}`,
      label: `层级${i}`,
      ...(i > 0 ? { parentId: `n${i - 1}` } : {}),
    }))
    const deepScheduler = new GanttScheduler({
      tasks: [makeTask('leaf', utc(2), utc(6), { projectId: `n${depth - 1}`, progress: 0.5 })],
    })
    const deepCanvas = createFakeCanvas()
    const deepGrid = new GanttGrid({
      scheduler: deepScheduler,
      rows: deepRows,
      ctx: deepCanvas.ctx,
      width: 800,
      height: 44 + 120,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(20) },
      now: () => utc(3),
    })
    expect(deepCanvas.texts.some((call) => call.text === '50%')).toBe(true)
    deepGrid.beginDrag({ taskId: 'leaf', mode: 'move', originTime: utc(2) })
    expect(deepGrid.updateDrag(utc(4))?.canCommit).toBe(true)
    expect(deepGrid.endDrag(true).committed).toBe(true)
    expect(deepScheduler.getTask('leaf')).toMatchObject({ start: utc(4), end: utc(8) })
    deepGrid.destroy()

    // 2. 宽父行（200 直接子行 > 64 快速路径阈值）：普通更新走 O(1) 差分，边界收缩精确回扫
    const wideRows: GanttRow[] = [{ id: 'wide-root', label: '宽根' }]
    const wideTasks: GanttTask[] = []
    for (let i = 0; i < 200; i++) {
      const rowId = `w${i}`
      wideRows.push({ id: rowId, label: rowId, parentId: 'wide-root' })
      wideTasks.push(
        makeTask(`wt${i}`, utc(2 + (i === 0 ? 0 : 2)), utc(6 + (i === 1 ? 4 : 0)), {
          projectId: rowId,
          progress: i % 2 === 0 ? 1 : 0,
        }),
      )
    }
    const wideCanvas = createFakeCanvas()
    const wideScheduler = new GanttScheduler({ tasks: wideTasks })
    const wideGrid = new GanttGrid({
      scheduler: wideScheduler,
      rows: wideRows,
      ctx: wideCanvas.ctx,
      width: 800,
      height: 44 + 80,
      headerHeight: 44,
      viewRange: { start: utc(1), end: utc(15) },
      now: () => utc(3),
    })
    // 拖动非边界任务 wt2（走 O(1) 快速路径）
    wideGrid.beginDrag({ taskId: 'wt2', mode: 'resize-end', originTime: utc(6) })
    expect(wideGrid.updateDrag(utc(8))?.canCommit).toBe(true)
    expect(wideGrid.endDrag(true).committed).toBe(true)

    // 拖动最左边界任务 wt0 向右移（触发 minStart 边界收缩精确回扫，root 新起点应变为 utc(4)）
    wideCanvas.fillCalls.length = 0
    wideGrid.beginDrag({ taskId: 'wt0', mode: 'move', originTime: utc(2) })
    expect(wideGrid.updateDrag(utc(4))?.canCommit).toBe(true)
    expect(wideGrid.endDrag(true).committed).toBe(true)
    const rootXAfterShrink = wideGrid.timeToX(utc(4))
    expect(
      wideCanvas.rects.some(
        (rect) =>
          rect.fillStyle === defaultGanttTheme.summaryProgress &&
          Math.abs(rect.x - rootXAfterShrink) < 1,
      ),
    ).toBe(true)
    wideGrid.destroy()
  })
})
