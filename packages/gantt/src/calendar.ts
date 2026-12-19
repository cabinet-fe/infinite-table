/**
 * UTC 工作日历排期：支持工作周与每日多班次（含午休）、节假日、调休工作日，
 * 以及外部直接给出的可用区间；多个日历取交集。
 *
 * 内置有限搜索范围：从任务 start 起最多向后搜索 MAX_SEARCH_MS（10 年，按每年 366 天保守估算）。
 * 范围内无法排完即视为无解返回 null。搜索按 UTC 天惰性推进，不预生成整年区间。
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** 内置有限搜索范围：从 start 起最多向后 10 年（按每年 366 天保守估算） */
export const MAX_SEARCH_MS = 10 * 366 * DAY_MS

/** UTC 毫秒半开区间 [start, end) */
export interface TimeRange {
  start: number
  end: number
}

/** 班次区间：相对 UTC 当日 00:00 的毫秒偏移半开区间 [start, end) */
export interface ShiftRange {
  start: number
  end: number
}

/** 周期工作日历 */
export interface WeeklyCalendar {
  type: 'weekly'
  /** 工作星期，0=周日、1=周一 …… 6=周六 */
  workingDays: readonly number[]
  /** 每日多个班次（当日毫秒偏移，0 <= start < end <= 一天），相邻或重叠班次自动合并 */
  shifts: readonly ShiftRange[]
  /** 节假日（UTC 日期 YYYY-MM-DD），优先于调休和工作周 */
  holidays?: readonly string[]
  /** 调休工作日（UTC 日期 YYYY-MM-DD），覆盖工作周中的休息日 */
  makeupWorkdays?: readonly string[]
}

/** 外部可用区间日历 */
export interface RangeCalendar {
  type: 'ranges'
  /** 直接给出的 UTC 毫秒半开可用区间，可无序、重叠或相邻 */
  ranges: readonly TimeRange[]
}

/** 工作日历：周期工作日历或外部可用区间日历 */
export type WorkingCalendar = WeeklyCalendar | RangeCalendar

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} 必须是有限数字`)
}

function appendMerged(target: TimeRange[], range: TimeRange): void {
  const last = target[target.length - 1]
  if (last && range.start <= last.end) {
    if (range.end > last.end) last.end = range.end
    return
  }
  target.push({ start: range.start, end: range.end })
}

function normalizeShifts(shifts: readonly ShiftRange[]): TimeRange[] {
  for (const shift of shifts) {
    assertFinite(shift.start, 'shift.start')
    assertFinite(shift.end, 'shift.end')
    if (shift.start < 0 || shift.end > DAY_MS || shift.start >= shift.end) {
      throw new RangeError('班次必须满足 0 <= start < end <= 一天')
    }
  }
  const result: TimeRange[] = []
  for (const shift of [...shifts].sort((a, b) => a.start - b.start)) {
    appendMerged(result, { start: shift.start, end: shift.end })
  }
  return result
}

function normalizeRanges(ranges: readonly TimeRange[]): TimeRange[] {
  for (const range of ranges) {
    assertFinite(range.start, 'range.start')
    assertFinite(range.end, 'range.end')
    if (range.start >= range.end) throw new RangeError('可用区间必须满足 start < end')
  }
  const result: TimeRange[] = []
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    appendMerged(result, { start: range.start, end: range.end })
  }
  return result
}

function* weeklyIntervals(
  calendar: WeeklyCalendar,
  start: number,
  deadline: number,
): Generator<TimeRange> {
  const workingDays = new Set<number>()
  for (const day of calendar.workingDays) {
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new RangeError('workingDays 必须由 0–6 的整数组成')
    }
    workingDays.add(day)
  }
  const shifts = normalizeShifts(calendar.shifts)
  if (shifts.length === 0) return

  const holidays = new Set(calendar.holidays ?? [])
  const makeupWorkdays = new Set(calendar.makeupWorkdays ?? [])
  const firstDay = Math.floor(start / DAY_MS) * DAY_MS

  for (let day = firstDay; day < deadline; day += DAY_MS) {
    const date = new Date(day)
    const key = date.toISOString().slice(0, 10)
    const working =
      !holidays.has(key) && (makeupWorkdays.has(key) || workingDays.has(date.getUTCDay()))
    if (!working) continue
    for (const shift of shifts) {
      const rangeStart = Math.max(day + shift.start, start)
      const rangeEnd = Math.min(day + shift.end, deadline)
      if (rangeStart < rangeEnd) yield { start: rangeStart, end: rangeEnd }
    }
  }
}

function* rangeIntervals(
  calendar: RangeCalendar,
  start: number,
  deadline: number,
): Generator<TimeRange> {
  for (const range of normalizeRanges(calendar.ranges)) {
    if (range.end <= start) continue
    if (range.start >= deadline) break
    const rangeStart = Math.max(range.start, start)
    const rangeEnd = Math.min(range.end, deadline)
    if (rangeStart < rangeEnd) yield { start: rangeStart, end: rangeEnd }
  }
}

function calendarIntervals(
  calendar: WorkingCalendar,
  start: number,
  deadline: number,
): Generator<TimeRange> {
  return calendar.type === 'weekly'
    ? weeklyIntervals(calendar, start, deadline)
    : rangeIntervals(calendar, start, deadline)
}

interface StreamState {
  iterator: Generator<TimeRange>
  current: TimeRange | null
}

function advance(state: StreamState): boolean {
  const next = state.iterator.next()
  if (next.done) {
    state.current = null
    return false
  }
  state.current = next.value
  return true
}

function* commonIntervals(
  calendars: readonly WorkingCalendar[],
  start: number,
  deadline: number,
): Generator<TimeRange> {
  const states: StreamState[] = calendars.map((calendar) => {
    const state: StreamState = {
      iterator: calendarIntervals(calendar, start, deadline),
      current: null,
    }
    advance(state)
    return state
  })

  while (true) {
    let maxStart = -Infinity
    let minEnd = Infinity
    for (const state of states) {
      const current = state.current
      if (!current) return
      if (current.start > maxStart) maxStart = current.start
      if (current.end < minEnd) minEnd = current.end
    }

    if (maxStart < minEnd) {
      yield { start: maxStart, end: minEnd }
      for (const state of states) {
        const current = state.current
        if (current && current.end === minEnd && !advance(state)) return
      }
    } else {
      for (const state of states) {
        const current = state.current
        if (current && current.end === minEnd && !advance(state)) return
      }
    }
  }
}

/**
 * 在多个日历的交集内排入 duration 毫秒工时。
 * 无日历时按自然时间连续排入。默认连续：返回最早能完整容纳工时的单个区间；
 * interruptible 为 true 时允许被不可用时段打断，按可用段顺序累计并返回各段。
 * 输入不会被修改；范围内无解返回 null。
 */
export function scheduleWork(
  start: number,
  duration: number,
  calendars: readonly WorkingCalendar[],
  interruptible = false,
): TimeRange[] | null {
  assertFinite(start, 'start')
  assertFinite(duration, 'duration')
  if (duration < 0) throw new RangeError('duration 不能为负数')
  if (duration === 0) return []
  if (calendars.length === 0) return [{ start, end: start + duration }]
  if (duration > MAX_SEARCH_MS) return null

  const deadline = start + MAX_SEARCH_MS

  if (interruptible) {
    const result: TimeRange[] = []
    let remaining = duration
    for (const range of commonIntervals(calendars, start, deadline)) {
      const take = Math.min(remaining, range.end - range.start)
      const end = range.start + take
      const last = result[result.length - 1]
      if (last && last.end === range.start) last.end = end
      else result.push({ start: range.start, end })
      remaining -= take
      if (remaining === 0) return result
    }
    return null
  }

  let block: TimeRange | null = null
  for (const range of commonIntervals(calendars, start, deadline)) {
    if (block && range.start <= block.end) {
      if (range.end > block.end) block.end = range.end
    } else {
      block = { start: range.start, end: range.end }
    }
    if (block.end - block.start >= duration) {
      return [{ start: block.start, end: block.start + duration }]
    }
  }
  return null
}

/**
 * 计算 [start, end) 内多个日历共同可用的净工时（毫秒）。
 * 无日历时按自然时间长度计；不修改输入。
 */
export function workingDuration(
  start: number,
  end: number,
  calendars: readonly WorkingCalendar[],
): number {
  assertFinite(start, 'start')
  assertFinite(end, 'end')
  if (end < start) throw new RangeError('end 不能早于 start')
  if (end === start) return 0
  if (calendars.length === 0) return end - start
  let total = 0
  for (const range of commonIntervals(calendars, start, end)) {
    total += range.end - range.start
  }
  return total
}
