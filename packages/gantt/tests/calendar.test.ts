import { describe, expect, it } from 'vitest'

import {
  MAX_SEARCH_MS,
  scheduleWork,
  type RangeCalendar,
  type WeeklyCalendar,
  type WorkingCalendar,
} from '../src/calendar'

const HOUR = 60 * 60 * 1000

/** 2026 年 1 月的 UTC 时间：1/3 周六、1/4 周日、1/5 周一、1/6 周二 */
function utc(day: number, hour = 0, minute = 0): number {
  return Date.UTC(2026, 0, day, hour, minute)
}

function shift(startHour: number, endHour: number) {
  return { start: startHour * HOUR, end: endHour * HOUR }
}

/** 9–11 与 13–18 共同可用 */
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

describe('scheduleWork 基础排期', () => {
  it('默认连续：9 点起 3 小时跳过不足以容纳的上午段，排 13–16', () => {
    expect(scheduleWork(utc(5, 9), 3 * HOUR, [splitDay])).toEqual([
      { start: utc(5, 13), end: utc(5, 16) },
    ])
  })

  it('可中断：9 点起 3 小时排为 9–11、13–14', () => {
    expect(scheduleWork(utc(5, 9), 3 * HOUR, [splitDay], true)).toEqual([
      { start: utc(5, 9), end: utc(5, 11) },
      { start: utc(5, 13), end: utc(5, 14) },
    ])
  })

  it('内置日历与外部区间日历等价', () => {
    for (const interruptible of [false, true]) {
      expect(scheduleWork(utc(5, 9), 3 * HOUR, [splitRanges], interruptible)).toEqual(
        scheduleWork(utc(5, 9), 3 * HOUR, [splitDay], interruptible),
      )
    }
  })

  it('多个日历取交集', () => {
    const other: RangeCalendar = {
      type: 'ranges',
      ranges: [
        { start: utc(5, 10), end: utc(5, 12) },
        { start: utc(5, 14), end: utc(5, 16) },
      ],
    }
    const calendars: WorkingCalendar[] = [
      { type: 'weekly', workingDays: [1], shifts: [shift(9, 18)] },
      other,
    ]
    expect(scheduleWork(utc(5, 9), 2 * HOUR, calendars)).toEqual([
      { start: utc(5, 10), end: utc(5, 12) },
    ])
    expect(scheduleWork(utc(5, 9), 3 * HOUR, calendars)).toBeNull()
  })

  it('相邻班次自动合并为连续可用段', () => {
    const adjacent: WeeklyCalendar = {
      type: 'weekly',
      workingDays: [1],
      shifts: [shift(9, 12), shift(12, 18)],
    }
    expect(scheduleWork(utc(5, 9), 4 * HOUR, [adjacent])).toEqual([
      { start: utc(5, 9), end: utc(5, 13) },
    ])
  })

  it('无日历时按自然时间排入', () => {
    expect(scheduleWork(utc(5, 9), 90 * 60 * 1000, [])).toEqual([
      { start: utc(5, 9), end: utc(5, 10, 30) },
    ])
    expect(scheduleWork(utc(5, 9), 2 * HOUR, [], true)).toEqual([
      { start: utc(5, 9), end: utc(5, 11) },
    ])
  })
})

describe('节假日与调休', () => {
  it('调休日可工作，节假日跳过', () => {
    const calendar: WeeklyCalendar = {
      type: 'weekly',
      workingDays: [1, 2, 3, 4, 5],
      shifts: [shift(9, 18)],
      holidays: ['2026-01-05'],
      makeupWorkdays: ['2026-01-03'],
    }
    // 周六 1/3 调休上班
    expect(scheduleWork(utc(3, 8), HOUR, [calendar])).toEqual([
      { start: utc(3, 9), end: utc(3, 10) },
    ])
    // 周一 1/5 节假日跳过，顺延到周二 1/6
    expect(scheduleWork(utc(5, 0), HOUR, [calendar])).toEqual([
      { start: utc(6, 9), end: utc(6, 10) },
    ])
  })
})

describe('无解与搜索范围', () => {
  it('无法容纳连续工时时默认返回 null，可中断时按段累计', () => {
    const ranges: RangeCalendar = {
      type: 'ranges',
      ranges: [
        { start: utc(5, 9), end: utc(5, 10, 30) },
        { start: utc(5, 13), end: utc(5, 14, 30) },
      ],
    }
    expect(scheduleWork(utc(5, 9), 2 * HOUR, [ranges])).toBeNull()
    expect(scheduleWork(utc(5, 9), 2 * HOUR, [ranges], true)).toEqual([
      { start: utc(5, 9), end: utc(5, 10, 30) },
      { start: utc(5, 13), end: utc(5, 13, 30) },
    ])
  })

  it('无可用时间或超出内置有限搜索范围返回 null', () => {
    const empty: WeeklyCalendar = { type: 'weekly', workingDays: [1, 2, 3, 4, 5], shifts: [] }
    expect(scheduleWork(utc(5, 9), HOUR, [empty])).toBeNull()

    const past: RangeCalendar = {
      type: 'ranges',
      ranges: [{ start: utc(1, 9), end: utc(1, 18) }],
    }
    expect(scheduleWork(utc(5, 9), HOUR, [past])).toBeNull()
    expect(scheduleWork(utc(5, 9), MAX_SEARCH_MS + 1, [splitDay])).toBeNull()
  })
})

describe('跨日排期', () => {
  it('跨日相邻班次可连续排成一个区间', () => {
    const nightShift: WeeklyCalendar = {
      type: 'weekly',
      workingDays: [1, 2],
      shifts: [shift(0, 3), shift(22, 24)],
    }
    // 周一 23 点起 4 小时：周一 23–24 + 周二 0–3
    expect(scheduleWork(utc(5, 23), 4 * HOUR, [nightShift])).toEqual([
      { start: utc(5, 23), end: utc(6, 3) },
    ])
  })

  it('跨日中断按各可用段输出', () => {
    const crossDay: RangeCalendar = {
      type: 'ranges',
      ranges: [
        { start: utc(5, 23), end: utc(6, 0, 30) },
        { start: utc(6, 1), end: utc(6, 2, 30) },
      ],
    }
    expect(scheduleWork(utc(5, 23, 30), 2 * HOUR, [crossDay])).toBeNull()
    expect(scheduleWork(utc(5, 23, 30), 2 * HOUR, [crossDay], true)).toEqual([
      { start: utc(5, 23, 30), end: utc(6, 0, 30) },
      { start: utc(6, 1), end: utc(6, 2) },
    ])
  })
})

describe('输入不可变', () => {
  it('不修改可中断与连续排期所用的日历输入', () => {
    const calendar: WeeklyCalendar = {
      type: 'weekly',
      workingDays: [1],
      shifts: [shift(9, 11), shift(13, 18)],
      holidays: ['2026-01-05'],
      makeupWorkdays: ['2026-01-06'],
    }
    const snapshot = structuredClone(calendar)
    scheduleWork(utc(5, 9), 3 * HOUR, [calendar])
    scheduleWork(utc(5, 9), 3 * HOUR, [calendar], true)
    expect(calendar).toEqual(snapshot)

    const rangeCalendar: RangeCalendar = {
      type: 'ranges',
      ranges: [
        { start: utc(5, 13), end: utc(5, 18) },
        { start: utc(5, 9), end: utc(5, 11) },
      ],
    }
    const rangeSnapshot = structuredClone(rangeCalendar)
    scheduleWork(utc(5, 9), 3 * HOUR, [rangeCalendar], true)
    expect(rangeCalendar).toEqual(rangeSnapshot)
  })
})
