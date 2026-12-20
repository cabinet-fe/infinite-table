// 甘特量测口径回归：交互流只统计正式 measured 帧（预热帧不进入 handled/unhandled 与锚点校验），
// 报告中的首屏等式不把数据准备耗时计入首屏，firstPresentedMs 从 prepared 起算。

import type { GanttGrid } from '@infinitable/gantt'
import { describe, expect, it } from 'vitest'

import {
  createAlignmentTracker,
  measureInteractionStream,
  summarizeAlignment,
  type GanttBenchResult,
  type GanttGridFrame,
  type InteractionStreamResult,
  type StatsSummary,
} from './gantt-measure'
import { formatGanttReport } from './gantt-report'

function createFakeGrid() {
  let listener: ((frame: GanttGridFrame) => void) | null = null
  const grid = {
    on(_event: 'frame', callback: (frame: GanttGridFrame) => void) {
      listener = callback
      return () => {
        if (listener === callback) listener = null
      }
    },
    timeToX(time: number) {
      return time / 10
    },
  }
  const emit = (spanAfter: number): void => {
    const frame: GanttGridFrame = {
      view: 'project',
      revision: 0,
      scrollTop: 0,
      headerHeight: 44,
      viewportHeight: 480,
      bodyHeight: 436,
      totalHeight: 480,
      maxScrollTop: 0,
      rowCount: 1,
      visibleStart: 0,
      visibleEnd: 1,
      start: 0,
      end: 1,
      overscan: 0,
      rows: [],
      timeline: {
        start: 0,
        end: spanAfter,
        width: 800,
        pxPerMs: 800 / spanAfter,
        minorTicks: [],
        majorTicks: [],
        now: 0,
        todayX: null,
      },
      stats: {
        view: 'project',
        rowCount: 1,
        frameRowCount: 0,
        detailRows: 0,
        densityRows: 0,
        tier: 'bars',
        renderedTasks: 1,
        renderedMilestones: 0,
        densityBuckets: 0,
        labelCount: 0,
        dependencyCount: 0,
        dependencyLayer: false,
        tickCount: 0,
        visibleTaskCount: 1,
      },
    }
    listener?.(frame)
  }
  return { grid: grid as unknown as GanttGrid, emit }
}

const EMPTY_STATS: StatsSummary = { count: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 }

function emptyStream(): InteractionStreamResult {
  return {
    frames: 40,
    warmupFrames: 24,
    handledFrames: 40,
    unhandledFrames: 0,
    rafIntervalMs: EMPTY_STATS,
    interactionToFrameMs: EMPTY_STATS,
    applyCallMs: EMPTY_STATS,
    leftNodes: { min: 1, max: 1, last: 1, samples: [] },
    frameStats: {
      tierLast: 'bars',
      renderedTasksMin: 1,
      renderedTasksMax: 1,
      renderedTasksLast: 1,
      visibleTaskCountMax: 1,
      densityBucketsMax: 0,
      dependencyCountMax: 0,
    },
    anchor: null,
  }
}

function reportFixture(): GanttBenchResult {
  return {
    tool: 'infinitable-gantt-bench',
    version: 1,
    passed: true,
    scenario: {
      id: 'flat-100k',
      label: '测试场景',
      mode: 'flat',
      taskCount: 100,
      rowCount: 100,
      dependencyCount: 10,
      dependencyDensity: 0.1,
      chainLength: 5,
      chainRequested: null,
      chainClamped: false,
    },
    config: {
      seed: 1,
      precision: 'day',
      dependencyDensity: 0.1,
      viewRange: { start: 0, end: 86_400_000 },
      fixedNow: 0,
      viewport: {
        leftWidth: 240,
        rightWidth: 800,
        height: 480,
        headerHeight: 44,
        rowHeight: 24,
        overscan: 2,
        laneHeight: 20,
        laneGap: 4,
        rowPaddingY: 2,
      },
      frames: { warmup: 24, scroll: 40, pan: 40, zoom: 40 },
      previewEnabled: false,
      chainCap: 64,
    },
    env: {
      userAgent: 'test',
      platform: 'test',
      hardwareConcurrency: 4,
      deviceMemoryGB: 8,
      devicePixelRatio: 1,
      language: 'zh-CN',
      timezone: 'UTC',
      screen: { width: 1280, height: 720, availWidth: 1280, availHeight: 720 },
      window: { width: 1280, height: 720 },
      crossOriginIsolated: false,
      measuredAt: '2026-01-01T00:00:00.000Z',
    },
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:00.010Z',
    durationMs: 10,
    stages: {
      dataPrepMs: 12,
      schedulerInitMs: 2,
      gridInitMs: 5,
      leftFirstRenderMs: 3,
      firstScreenMs: 11,
      firstPresentedMs: 25,
      firstFrame: {
        rows: 5,
        leftNodes: 5,
        renderedTasks: 4,
        visibleTaskCount: 4,
        tier: 'detail',
        renderedMilestones: 0,
        densityBuckets: 0,
        dependencyCount: 2,
        tickCount: 4,
      },
    },
    interactions: { scroll: emptyStream(), pan: emptyStream(), zoom: emptyStream() },
    alignment: summarizeAlignment(createAlignmentTracker()),
    previews: { enabled: false, local: null, chain: null },
    heap: { available: false, peakUsedMB: null, samples: 0, checkpoints: [] },
    checks: [],
    definitions: {},
  }
}

describe('甘特量测口径', () => {
  it('交互流只统计 measured 帧：预热不进入 handled/unhandled 与锚点计数', async () => {
    const fake = createFakeGrid()
    const warmupFrames = 3
    const frames = 4
    const stream = await measureInteractionStream(fake.grid, {
      frames,
      warmupFrames,
      apply: (step) => {
        const measured = step >= warmupFrames
        fake.emit(1000)
        if (!measured) {
          return {
            handled: false,
            anchor: { px: 123, time: 1000, spanBefore: 2000 },
          }
        }
        return {
          handled: true,
          anchor: { px: 100, time: 1000, spanBefore: 2000 },
        }
      },
      getLeftNodeCount: () => 2,
      onFrameCheck: () => {},
    })

    expect(stream.frames).toBe(frames)
    expect(stream.warmupFrames).toBe(warmupFrames)
    expect(stream.handledFrames).toBe(frames)
    expect(stream.unhandledFrames).toBe(0)
    expect(stream.anchor).not.toBeNull()
    expect(stream.anchor?.checkedFrames).toBe(frames)
    expect(stream.anchor?.maxDriftPx).toBe(0)
  })

  it('报告首屏分列明细不写等式，分项和小于总值也如实展示，firstPresentedMs 从 prepared 起算', () => {
    const report = formatGanttReport(reportFixture())
    expect(report).toContain(
      '首屏（prepared 输入 → 首帧）：11.00 ms；分段：调度器 2.00 ms / 引擎初始化',
    )
    expect(report).toContain(
      '右画布首绘 5.00 ms / 左栏首帧与对齐读回 3.00 ms（不合计，另含采样与状态更新）',
    )
    expect(report).not.toContain('10.00 ms = 调度器')
    expect(report).not.toContain('3.00 ms + 左栏')
    expect(report).toContain('数据准备 12.00 ms（prepared 之前另计，不含在首屏内）')
    expect(report).not.toContain('数据准备 12.00 ms（另计）+')
    expect(report).toContain('prepared 到首帧后的下一 rAF 25.00 ms')
    expect(report).not.toContain('首帧到下一 rAF')
  })
})
