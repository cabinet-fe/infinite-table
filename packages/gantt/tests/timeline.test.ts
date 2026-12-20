import { describe, expect, it } from 'vitest'
import { TimeAxis, TaskIndex } from '../src/timeline'
import type { GanttTask } from '../src/types'

function makeTask(
  id: string,
  start: number,
  end: number,
  extra: Partial<GanttTask> = {},
): GanttTask {
  return { id, label: id, start, end, ...extra }
}

describe('TimeAxis：几何与锚定缩放', () => {
  const yearStart = Date.UTC(2026, 0, 1)
  const yearEnd = Date.UTC(2027, 0, 1)

  it('时间像素互转、视口变化与平移', () => {
    const axis = new TimeAxis(yearStart, yearEnd, 1200)
    expect(axis.spanMs).toBe(yearEnd - yearStart)
    expect(axis.pxPerMs).toBeCloseTo(1200 / (yearEnd - yearStart), 12)
    expect(axis.timeToX(yearStart)).toBe(0)
    expect(axis.timeToX(yearEnd)).toBeCloseTo(1200, 9)
    expect(axis.xToTime(600)).toBeCloseTo((yearStart + yearEnd) / 2, 6)
    expect(axis.xToTime(axis.timeToX(yearStart + 123456789))).toBeCloseTo(yearStart + 123456789, 6)

    const beforePxPerMs = axis.pxPerMs
    axis.panByMs(2 * 60 * 60 * 1000)
    expect(axis.start).toBe(yearStart + 2 * 60 * 60 * 1000)
    expect(axis.spanMs).toBe(yearEnd - yearStart)

    const startBeforePxPan = axis.start
    const msPerPx = axis.msPerPx
    axis.panByPx(120)
    expect(axis.start).toBeCloseTo(startBeforePxPan + 120 * msPerPx, 6)
    expect(axis.end - axis.start).toBe(yearEnd - yearStart)

    axis.setViewport(yearStart, 2 * yearEnd - yearStart)
    expect(axis.range).toEqual({ start: yearStart, end: 2 * yearEnd - yearStart })
    expect(axis.pxPerMs).toBeCloseTo(beforePxPerMs / 2, 12)

    axis.setWidth(600)
    expect(axis.width).toBe(600)
    expect(axis.spanMs).toBe(2 * (yearEnd - yearStart))

    expect(() => axis.setViewport(10, 10)).toThrow(RangeError)
    expect(() => axis.panByPx(Number.NaN)).toThrow(RangeError)
  })

  it('指针锚定连续缩放：从全年概览到分钟且锚点时间不动', () => {
    const axis = new TimeAxis(yearStart, yearEnd, 1000)
    const anchorPx = 317
    const anchorTime = axis.xToTime(anchorPx)
    const initialSpan = axis.spanMs

    axis.zoomAt(anchorPx, 2)
    expect(axis.spanMs).toBeCloseTo(initialSpan / 2, 6)
    expect(axis.xToTime(anchorPx)).toBeCloseTo(anchorTime, 4)
    expect(axis.timeToX(anchorTime)).toBeCloseTo(anchorPx, 9)

    for (let i = 0; i < 40; i++) {
      const spanBefore = axis.spanMs
      axis.zoomAt(anchorPx, 1.5)
      expect(axis.spanMs).toBeLessThanOrEqual(spanBefore)
      expect(axis.xToTime(anchorPx)).toBeCloseTo(anchorTime, 3)
    }
    expect(axis.spanMs).toBe(60 * 1000)
    expect(axis.xToTime(anchorPx)).toBeCloseTo(anchorTime, 3)

    const minuteTicks = axis.ticks()
    expect(minuteTicks.length).toBeGreaterThan(0)
    expect(minuteTicks.every((tick) => tick.unit === 'minute')).toBe(true)
    expect(minuteTicks[0]!.label).toMatch(/^\d{2}:\d{2}$/)

    // 缩小同样连续，直到默认最大跨度 10 年
    for (let i = 0; i < 60; i++) axis.zoomAt(anchorPx, 0.5)
    expect(axis.spanMs).toBe(10 * 366 * 24 * 60 * 60 * 1000)
    expect(axis.xToTime(anchorPx)).toBeCloseTo(anchorTime, 3)
  })
})

describe('TimeAxis：UTC 自适应刻度与中文标签', () => {
  it('全年视图按月刻度，跨月长度真实（2 月 28 天 vs 3 月 31 天）', () => {
    const axis = new TimeAxis(Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1), 1200)
    const ticks = axis.ticks()
    expect(ticks).toHaveLength(12)
    expect(ticks.every((tick) => tick.unit === 'month')).toBe(true)
    expect(ticks.map((tick) => tick.label)).toEqual([
      '1月',
      '2月',
      '3月',
      '4月',
      '5月',
      '6月',
      '7月',
      '8月',
      '9月',
      '10月',
      '11月',
      '12月',
    ])
    const febToMar = ticks[2]!.x - ticks[1]!.x
    const marToApr = ticks[3]!.x - ticks[2]!.x
    expect(febToMar / marToApr).toBeCloseTo(28 / 31, 9)
    expect(ticks[0]!.x).toBeCloseTo(0, 9)
    expect(ticks[2]!.time).toBe(Date.UTC(2026, 2, 1))
  })

  it('按像素间距切换日、小时、分钟与季/年', () => {
    const dayAxis = new TimeAxis(Date.UTC(2026, 0, 30), Date.UTC(2026, 1, 3), 400)
    const dayTicks = dayAxis.ticks()
    expect(dayTicks.map((tick) => tick.label)).toEqual(['30日', '31日', '1日', '2日'])
    expect(dayTicks.every((tick) => tick.unit === 'day')).toBe(true)
    expect(dayTicks[2]!.x - dayTicks[1]!.x).toBeCloseTo(100, 9)

    const hourAxis = new TimeAxis(Date.UTC(2026, 0, 1, 6), Date.UTC(2026, 0, 1, 10), 320)
    const hourTicks = hourAxis.ticks()
    expect(hourTicks.map((tick) => tick.label)).toEqual(['6时', '7时', '8时', '9时'])
    expect(hourTicks.every((tick) => tick.unit === 'hour')).toBe(true)

    const minuteAxis = new TimeAxis(Date.UTC(2026, 0, 1, 9, 0), Date.UTC(2026, 0, 1, 9, 30), 700)
    const minuteTicks = minuteAxis.ticks()
    expect(minuteTicks[0]!.unit).toBe('minute')
    expect(minuteTicks[0]!.label).toBe('09:00')
    expect(minuteTicks.map((tick) => tick.label).slice(0, 3)).toEqual(['09:00', '09:05', '09:10'])
    expect(
      minuteTicks.every((tick) => tick.time >= minuteAxis.start && tick.time < minuteAxis.end),
    ).toBe(true)

    const weekAxis = new TimeAxis(Date.UTC(2026, 0, 2), Date.UTC(2026, 0, 23), 500)
    const weekTicks = weekAxis.ticks()
    expect(weekTicks.length).toBeGreaterThan(0)
    expect(weekTicks.every((tick) => tick.unit === 'day')).toBe(true)
    for (let i = 1; i < weekTicks.length; i++) {
      expect(weekTicks[i]!.x - weekTicks[i - 1]!.x).toBeGreaterThanOrEqual(64 - 1e-6)
    }

    const quarterAxis = new TimeAxis(Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1), 700)
    const quarterTicks = quarterAxis.ticks()
    expect(quarterTicks.every((tick) => tick.unit === 'quarter')).toBe(true)
    expect(quarterTicks.map((tick) => tick.label)).toEqual([
      '2026年1季度',
      '2026年2季度',
      '2026年3季度',
      '2026年4季度',
    ])

    const yearAxis = new TimeAxis(Date.UTC(2024, 0, 1), Date.UTC(2028, 0, 1), 800)
    const yearTicks = yearAxis.ticks()
    expect(yearTicks.every((tick) => tick.unit === 'year')).toBe(true)
    expect(yearTicks.map((tick) => tick.label)).toEqual(['2024年', '2025年', '2026年', '2027年'])
  })

  it('越过 Date 上限的月份刻度可靠终止且不产出非法标签', () => {
    const end = Date.UTC(275760, 8, 13)
    const axis = new TimeAxis(Date.UTC(275760, 0, 1), end, 1200)
    expect(axis.ticks().length).toBeGreaterThan(0)
    const ticks = axis.ticks({ minSpacingPx: 100 })
    expect(ticks.length).toBeGreaterThan(0)
    expect(ticks.every((tick) => tick.unit === 'month')).toBe(true)
    expect(
      ticks.every(
        (tick) =>
          Number.isFinite(tick.time) &&
          Number.isFinite(tick.x) &&
          tick.time >= axis.start &&
          tick.time < axis.end &&
          !tick.label.includes('NaN'),
      ),
    ).toBe(true)
  })

  it('刻度像素间距不小于选择阈值（除非被最大步长兜底）', () => {
    const axis = new TimeAxis(Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1), 1200)
    for (const minSpacingPx of [40, 64, 120, 200]) {
      const ticks = axis.ticks({ minSpacingPx })
      expect(ticks.length).toBeGreaterThan(0)
      for (let i = 1; i < ticks.length; i++) {
        expect(ticks[i]!.x - ticks[i - 1]!.x).toBeGreaterThanOrEqual(minSpacingPx - 1e-6)
      }
    }
  })
})

describe('TaskIndex：低密度相交枚举、lane 与边界', () => {
  it('半开区间与里程碑点边界、跨窗长任务裁剪', () => {
    const tasks: GanttTask[] = [
      makeTask('before', -100, 0),
      makeTask('after', 1000, 1100),
      makeTask('spanning', -50, 1050),
      makeTask('edge-start', 100, 200),
      makeTask('edge-end', 900, 1000),
      makeTask('milestone-start', 0, 0, { milestone: true }),
      makeTask('milestone-end', 1000, 1000, { milestone: true }),
      makeTask('milestone-mid', 500, 500, { milestone: true }),
    ]
    const index = new TaskIndex(tasks)
    expect(index.size).toBe(tasks.length)
    expect(index.countVisible(0, 1000)).toBe(5)

    const result = index.query(0, 1000, 500)
    expect(result.mode).toBe('detail')
    if (result.mode !== 'detail') return
    expect(result.totalVisible).toBe(5)
    expect(result.tasks.map((item) => item.task.id).sort()).toEqual(
      ['edge-end', 'edge-start', 'milestone-mid', 'milestone-start', 'spanning'].sort(),
    )

    const spanning = result.tasks.find((item) => item.task.id === 'spanning')!
    expect(spanning.x).toBe(0)
    expect(spanning.width).toBe(500)
    expect(spanning.visibleStart).toBe(0)
    expect(spanning.visibleEnd).toBe(1000)
    expect(spanning.milestone).toBe(false)

    const edgeStart = result.tasks.find((item) => item.task.id === 'edge-start')!
    expect(edgeStart.x).toBeCloseTo(50, 9)
    expect(edgeStart.width).toBeCloseTo(50, 9)

    const edgeEnd = result.tasks.find((item) => item.task.id === 'edge-end')!
    expect(edgeEnd.x).toBeCloseTo(450, 9)
    expect(edgeEnd.width).toBeCloseTo(50, 9)

    const mStart = result.tasks.find((item) => item.task.id === 'milestone-start')!
    expect(mStart.milestone).toBe(true)
    expect(mStart.width).toBe(0)
    expect(mStart.x).toBe(0)
    expect(mStart.visibleStart).toBe(0)
    expect(mStart.visibleEnd).toBe(0)

    const mMid = result.tasks.find((item) => item.task.id === 'milestone-mid')!
    expect(mMid.x).toBeCloseTo(250, 9)
    expect(mMid.width).toBe(0)

    // 窗口整体落在两任务之间
    const empty = index.query(1100, 1200, 100)
    expect(empty.mode).toBe('detail')
    if (empty.mode !== 'detail') return
    expect(empty.tasks).toHaveLength(0)
  })

  it('防重叠 lane：相离或首尾相接共 lane，重叠另起 lane', () => {
    const tasks: GanttTask[] = [
      makeTask('a', 0, 10),
      makeTask('b', 5, 15),
      makeTask('c', 10, 20),
      makeTask('d', 20, 30),
      makeTask('e', 22, 25),
    ]
    const index = new TaskIndex(tasks)
    expect(index.totalLanes).toBe(2)
    const result = index.query(0, 30, 300)
    expect(result.mode).toBe('detail')
    if (result.mode !== 'detail') return
    expect(result.totalLanes).toBe(2)
    const lanes = new Map(result.tasks.map((item) => [item.task.id, item.lane]))
    expect(lanes.get('a')).toBe(lanes.get('c'))
    expect(lanes.get('c')).toBe(lanes.get('e'))
    expect(lanes.get('b')).toBe(lanes.get('d'))
    expect(lanes.get('a')).not.toBe(lanes.get('b'))

    // 同一 lane 内任意两条任务半开区间不重叠
    for (const first of result.tasks) {
      for (const second of result.tasks) {
        if (first.index >= second.index || first.lane !== second.lane) continue
        expect(
          first.visibleEnd <= second.visibleStart || second.visibleEnd <= first.visibleStart,
        ).toBe(true)
      }
    }
  })

  it('里程碑点与同刻区间/里程碑不共 lane', () => {
    const tasks: GanttTask[] = [
      makeTask('bar', 0, 10),
      makeTask('m1', 10, 10, { milestone: true }),
      makeTask('m2', 10, 10, { milestone: true }),
      makeTask('bar2', 10, 20),
    ]
    const index = new TaskIndex(tasks)
    // bar 与 m1 可以共 lane；m2 需独占；bar2 与 10 时刻的里程碑冲突
    expect(index.totalLanes).toBe(3)
    const result = index.query(0, 20, 200)
    expect(result.mode).toBe('detail')
    if (result.mode !== 'detail') return
    const lanes = new Map(result.tasks.map((item) => [item.task.id, item.lane]))
    expect(lanes.get('bar')).toBe(lanes.get('m1'))
    expect(lanes.get('m2')).not.toBe(lanes.get('m1'))
    expect(lanes.get('bar2')).not.toBe(lanes.get('m1'))
    expect(lanes.get('bar2')).not.toBe(lanes.get('m2'))
  })

  it('高密度分布精确并支持强制切换', () => {
    const tasks: GanttTask[] = [
      makeTask('bar', 0, 10),
      makeTask('m5', 5, 5, { milestone: true }),
      makeTask('m10', 10, 10, { milestone: true }),
    ]
    const index = new TaskIndex(tasks)
    const result = index.query(0, 10, 10, { detailLimit: 1, densityPerPixel: 100 })
    expect(result.mode).toBe('density')
    if (result.mode !== 'density') return
    expect(result.totalVisible).toBe(2)
    expect(result.bucketWidthPx).toBe(1)
    expect(Array.from(result.counts)).toEqual([1, 1, 1, 1, 1, 2, 1, 1, 1, 1])
    expect(result.maxCount).toBe(2)
  })
})

describe('TaskIndex：10 万任务密集聚合与稀疏查询', () => {
  const N = 100_000
  const viewStart = 0
  const viewEnd = 1_000_000
  const span = viewEnd - viewStart
  const width = 1000
  const tasks: GanttTask[] = []
  for (let i = 0; i < N; i++) {
    const start = (i * 7919) % span
    if (i % 20 === 0) {
      tasks.push(makeTask(`m${i}`, start, start, { milestone: true }))
    } else {
      const duration = 1 + ((i * 104729) % 50_000)
      tasks.push(makeTask(`t${i}`, start, start + duration))
    }
  }

  it('按像素桶统计与朴素扫描逐桶一致', () => {
    const index = new TaskIndex(tasks)
    const result = index.query(viewStart, viewEnd, width)
    expect(result.mode).toBe('density')
    if (result.mode !== 'density') return
    expect(result.counts).toHaveLength(width)
    expect(result.totalVisible).toBe(N)
    expect(result.bucketWidthPx).toBe(1)

    const diff = new Int32Array(width + 1)
    for (const task of tasks) {
      if (task.milestone || task.start === task.end) {
        if (task.start >= viewStart && task.start < viewEnd) {
          const bucket = Math.floor((task.start - viewStart) / ((viewEnd - viewStart) / width))
          diff[bucket]!++
          diff[bucket + 1]!--
        }
      } else {
        const start = Math.max(task.start, viewStart)
        const end = Math.min(task.end, viewEnd)
        if (start < end) {
          const bucketMs = (viewEnd - viewStart) / width
          const first = Math.floor((start - viewStart) / bucketMs)
          const lastExclusive = Math.ceil((end - viewStart) / bucketMs)
          diff[first]!++
          diff[lastExclusive]!--
        }
      }
    }
    let running = 0
    let maxCount = 0
    for (let i = 0; i < width; i++) {
      running += diff[i]!
      expect(result.counts[i]).toBe(running)
      if (running > maxCount) maxCount = running
    }
    expect(result.maxCount).toBe(maxCount)
    expect(result.totalLanes).toBe(index.totalLanes)
    expect(result.totalLanes).toBeGreaterThan(1)
  })

  it('同一索引低密度查询只返回相交任务，不逐帧全量枚举', () => {
    const index = new TaskIndex(tasks)

    // 视口末尾窗口：需要跳过此前已结束的任务；提高阈值以观察明细枚举
    const nearEndStart = 990_000
    const nearEnd = index.query(nearEndStart, viewEnd, 2000, {
      detailLimit: 10_000,
      densityPerPixel: 100,
    })
    expect(nearEnd.mode).toBe('detail')
    if (nearEnd.mode !== 'detail') return
    const expectedNearEnd = tasks.filter((task) =>
      task.start === task.end
        ? task.start >= nearEndStart && task.start < viewEnd
        : task.start < viewEnd && task.end > nearEndStart,
    )
    expect(nearEnd.totalVisible).toBe(expectedNearEnd.length)
    expect(nearEnd.tasks).toHaveLength(expectedNearEnd.length)
    expect(new Set(nearEnd.tasks.map((item) => item.task.id))).toEqual(
      new Set(expectedNearEnd.map((task) => task.id)),
    )
    for (const item of nearEnd.tasks) {
      expect(item.x).toBeGreaterThanOrEqual(0)
      expect(item.x + item.width).toBeLessThanOrEqual(2000 + 1e-9)
    }

    // 开头极窄窗口仍走明细并只含少量相交任务
    const narrow = index.query(0, 100, 50)
    expect(narrow.mode).toBe('detail')
    if (narrow.mode !== 'detail') return
    expect(narrow.tasks.length).toBeGreaterThan(0)
    expect(narrow.tasks.length).toBeLessThan(50)
  })
})

describe('TimeAxis：Date 最小值附近的向下对齐刻度', () => {
  const MIN_DATE = -8_640_000_000_000_000

  function validTicks(axis: TimeAxis, minSpacingPx?: number) {
    const ticks = minSpacingPx === undefined ? axis.ticks() : axis.ticks({ minSpacingPx })
    for (const tick of ticks) {
      expect(Number.isFinite(tick.time)).toBe(true)
      expect(Number.isFinite(tick.x)).toBe(true)
      expect(tick.time).toBeGreaterThanOrEqual(MIN_DATE)
      expect(tick.time).toBeGreaterThanOrEqual(axis.start)
      expect(tick.time).toBeLessThan(axis.end)
      expect(tick.label).not.toContain('NaN')
    }
    return ticks
  }

  it('21 天窗口与 365 天窗口跳过非法首刻度并从合法刻度起产出', () => {
    const dayAxis = new TimeAxis(MIN_DATE, MIN_DATE + 21 * 86_400_000, 500)
    expect(validTicks(dayAxis).length).toBeGreaterThan(0)
    const yearAxis = new TimeAxis(MIN_DATE, MIN_DATE + 365 * 86_400_000, 1200)
    expect(validTicks(yearAxis).length).toBeGreaterThan(0)
    expect(validTicks(yearAxis, 100).length).toBeGreaterThan(0)
  })
})
