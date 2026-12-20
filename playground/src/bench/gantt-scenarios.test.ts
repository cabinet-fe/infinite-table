// 甘特量测数据生成 headless 冒烟：确定性、场景结构、依赖链隔离与 URL 参数解析。
// 只断言结构性事实，不设设备时间阈值。

import { describe, expect, it } from 'vitest'

import {
  BENCH_DEPENDENCY_DENSITY,
  BENCH_VIEW_END,
  BENCH_VIEW_START,
  DEFAULT_CHAIN_LENGTH,
  DEFAULT_FRAMES,
  HOUR_MS,
  MAX_CHAIN_LENGTH,
  generateGanttScenario,
  parseBenchQuery,
  type GeneratedGanttScenario,
} from './gantt-scenarios'

function fingerprint(generated: GeneratedGanttScenario): string {
  let hash = 2166136261
  const mix = (value: number): void => {
    hash ^= value >>> 0
    hash = Math.imul(hash, 16777619)
  }
  for (const task of generated.tasks) {
    mix(task.start)
    mix(task.end)
    mix(task.start ^ task.end)
    const pred = task.predecessors?.[0]
    if (pred !== undefined) {
      for (let i = 0; i < pred.length; i++) mix(pred.charCodeAt(i))
    }
    for (let i = 0; i < task.id.length; i++) mix(task.id.charCodeAt(i))
  }
  return `${generated.tasks.length}:${generated.dependencyCount}:${generated.chainLength}:${hash >>> 0}`
}

describe('甘特量测场景生成', () => {
  it('10 万平铺场景：固定种子完全确定、一行一任务、独立链与局部叶可预览', () => {
    const first = generateGanttScenario('flat-100k')
    const second = generateGanttScenario('flat-100k')
    expect(fingerprint(second)).toBe(fingerprint(first))
    expect(first.tasks).toHaveLength(100_000)
    expect(first.rows).toBeUndefined()
    expect(first.rowCount).toBe(100_000)
    expect(first.chainLength).toBe(DEFAULT_CHAIN_LENGTH)
    expect(first.chainStartIndex).toBe(100_000 - DEFAULT_CHAIN_LENGTH)
    expect(first.localIndex).toBe(first.chainStartIndex - 1)

    const projectIds = new Set<string>()
    let flatRowViolations = 0
    for (const task of first.tasks) {
      if (task.projectId !== task.id) flatRowViolations++
      projectIds.add(task.projectId)
    }
    expect(flatRowViolations).toBe(0)
    expect(projectIds.size).toBe(100_000)

    const normalCount = first.chainStartIndex - 1
    const normalDeps = first.dependencyCount - (first.chainLength - 1)
    expect(normalDeps / normalCount).toBeGreaterThan(BENCH_DEPENDENCY_DENSITY - 0.03)
    expect(normalDeps / normalCount).toBeLessThan(BENCH_DEPENDENCY_DENSITY + 0.03)

    const chainHead = first.tasks[first.chainStartIndex]!
    const chainSecondId = first.tasks[first.chainStartIndex + 1]!.id
    expect(chainHead.id).toBe(first.chainHead.id)
    expect(chainHead.predecessors).toBeUndefined()
    let chainLinkViolations = 0
    let chainTimingViolations = 0
    for (let i = first.chainStartIndex + 1; i < first.tasks.length; i++) {
      const task = first.tasks[i]!
      const previous = first.tasks[i - 1]!
      if (task.predecessors?.length !== 1 || task.predecessors[0] !== previous.id) {
        chainLinkViolations++
      }
      if (task.start !== previous.start + HOUR_MS) chainTimingViolations++
    }
    expect(chainLinkViolations).toBe(0)
    expect(chainTimingViolations).toBe(0)

    const localLeaf = first.tasks[first.localIndex]!
    expect(localLeaf.id).toBe(first.localLeaf.id)
    expect(localLeaf.predecessors).toBeUndefined()
    let localReferences = 0
    let headReferences = 0
    let headReferenceOutsideChain = 0
    for (const task of first.tasks) {
      for (const pred of task.predecessors ?? []) {
        if (pred === localLeaf.id) localReferences++
        if (pred === chainHead.id) {
          headReferences++
          if (task.id !== chainSecondId) headReferenceOutsideChain++
        }
      }
    }
    expect(localReferences).toBe(0)
    expect(headReferences).toBe(1)
    expect(headReferenceOutsideChain).toBe(0)
  })

  it('10 万单行密集场景：全部任务落同一行且时间在固定窗口内', () => {
    const dense = generateGanttScenario('dense-100k')
    expect(dense.tasks).toHaveLength(100_000)
    expect(dense.rows).toEqual([{ id: 'dense', label: '密集单行' }])
    expect(dense.rowCount).toBe(1)
    let rowViolations = 0
    let durationViolations = 0
    let rangeViolations = 0
    for (const task of dense.tasks) {
      if (task.projectId !== 'dense') rowViolations++
      if (task.end - task.start !== HOUR_MS) durationViolations++
      if (task.start < BENCH_VIEW_START || task.end > BENCH_VIEW_END) rangeViolations++
    }
    expect(rowViolations).toBe(0)
    expect(durationViolations).toBe(0)
    expect(rangeViolations).toBe(0)
    expect(dense.tasks[dense.localIndex]!.predecessors).toBeUndefined()
    expect(fingerprint(generateGanttScenario('dense-100k'))).toBe(fingerprint(dense))
  })

  it('URL 参数：场景别名、自动运行/预览开关、链长截断与帧数解析', () => {
    const fallback = parseBenchQuery('')
    expect(fallback.scenarioId).toBe('flat-100k')
    expect(fallback.autorun).toBe(true)
    expect(fallback.previewEnabled).toBe(true)
    expect(fallback.chainLength).toBe(DEFAULT_CHAIN_LENGTH)
    expect(fallback.frames).toEqual(DEFAULT_FRAMES)

    const million = parseBenchQuery(
      '?scenario=1m&autorun=0&preview=0&chain=999999&frames=25&warmup=3',
    )
    expect(million.scenarioId).toBe('flat-1m')
    expect(million.autorun).toBe(false)
    expect(million.previewEnabled).toBe(false)
    expect(million.chainRequested).toBe(999_999)
    expect(million.chainLength).toBe(MAX_CHAIN_LENGTH)
    expect(million.frames).toEqual({ warmup: 3, scroll: 25, pan: 25, zoom: 25 })

    expect(parseBenchQuery('?scenario=dense').scenarioId).toBe('dense-100k')
    const unknown = parseBenchQuery('?scenario=unknown&frames=2')
    expect(unknown.scenarioId).toBe('flat-100k')
    expect(unknown.frames.scroll).toBe(10)
  })
})
