// 甘特量测文本报告：从结构化结果生成可读摘要，数值不做阈值判定以外的修饰。

import type {
  GanttBenchResult,
  InteractionStreamResult,
  SchedulePreviewMeasurement,
  StatsSummary,
} from './gantt-measure'

function fmt(value: number, digits = 2): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '—'
}

function isoTime(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z')
}

function fmtStats(stats: StatsSummary, digits = 2): string {
  if (stats.count === 0) return '无样本'
  return `P50 ${fmt(stats.p50, digits)} / P95 ${fmt(stats.p95, digits)} / max ${fmt(stats.max, digits)} ms（${stats.count} 样本）`
}

function fmtStreamLines(name: string, stream: InteractionStreamResult): string[] {
  const lines = [
    `${name}（${stream.frames} 帧，预热 ${stream.warmupFrames} 帧，有效交互 ${stream.handledFrames}/${stream.frames}）：`,
    `    rAF 帧间隔：${fmtStats(stream.rafIntervalMs)}`,
    `    交互→下一帧：${fmtStats(stream.interactionToFrameMs)}`,
    `    交互 API 同步调用：${fmtStats(stream.applyCallMs, 3)}`,
    `    左栏实际 DOM 节点：${stream.leftNodes.min}~${stream.leftNodes.max}（末帧 ${stream.leftNodes.last}）；末帧渲染任务 ${stream.frameStats.renderedTasksLast} / 可见 ${stream.frameStats.visibleTaskCountMax} / 密度桶 ${stream.frameStats.densityBucketsMax} / tier ${stream.frameStats.tierLast}`,
  ]
  if (stream.anchor) {
    lines.push(
      `    锚点漂移最大 ${fmt(stream.anchor.maxDriftPx, 4)} px；缩放跨度比 ${fmt(stream.anchor.spanRatioMin, 3)}~${fmt(stream.anchor.spanRatioMax, 3)}（${stream.anchor.checkedFrames} 帧）`,
    )
  }
  return lines
}

function fmtPreview(label: string, preview: SchedulePreviewMeasurement | null): string {
  if (!preview) return `${label}：未运行`
  const status = preview.canCommit ? '可提交' : '不可提交'
  return `${label}：${fmt(preview.durationMs, 3)} ms，链长 ${preview.chainLength}，受影响 ${preview.affectedCount}，${status}，冲突 ${preview.conflictCount} / 警告 ${preview.warningCount} / 阻塞原因 ${preview.reasonCount}`
}

export function formatGanttReport(result: GanttBenchResult): string {
  const { scenario, config, env, stages, interactions, alignment, previews, heap } = result
  const lines: string[] = [
    `infinitable Gantt 量测报告 · ${scenario.label}（${scenario.id}）`,
    `结论：${result.passed ? '通过（自检全部通过）' : '未通过（存在失败自检项）'} · 总耗时 ${fmt(result.durationMs, 1)} ms`,
    `场景：${scenario.taskCount.toLocaleString('en-US')} 任务 / ${scenario.rowCount.toLocaleString('en-US')} 行 · 依赖 ${scenario.dependencyCount.toLocaleString('en-US')}（密度 ${fmt(scenario.dependencyDensity, 2)}） · 链长 ${scenario.chainLength}${scenario.chainClamped ? `（请求 ${scenario.chainRequested} 已截断至上限 ${config.chainCap}）` : ''}`,
    `固定配置：seed=${config.seed} · 精度=${config.precision} · 时间窗=${isoTime(config.viewRange.start)}~${isoTime(config.viewRange.end)} · 固定今天=${isoTime(config.fixedNow)} · 视口 ${config.viewport.leftWidth}+${config.viewport.rightWidth}×${config.viewport.height}（表头 ${config.viewport.headerHeight}，行高 ${config.viewport.rowHeight}）`,
    `设备/浏览器：${env.userAgent} · ${env.platform || '未知平台'} · ${env.hardwareConcurrency ?? '?'} 核 · 内存 ${env.deviceMemoryGB ?? '?'} GB · DPR ${env.devicePixelRatio} · 屏幕 ${env.screen.width}×${env.screen.height} · 窗口 ${env.window.width}×${env.window.height} · ${env.timezone}`,
    `首屏（prepared 输入 → 首帧）：${fmt(stages.firstScreenMs)} ms；分段：调度器 ${fmt(stages.schedulerInitMs)} ms / 引擎初始化含画布准备与右画布首绘 ${fmt(stages.gridInitMs)} ms / 左栏首帧与对齐读回 ${fmt(stages.leftFirstRenderMs)} ms（不合计，另含采样与状态更新）；数据准备 ${fmt(stages.dataPrepMs)} ms（prepared 之前另计，不含在首屏内）；prepared 到首帧后的下一 rAF ${fmt(stages.firstPresentedMs)} ms（含首屏同步耗时与一帧呈现等待）`,
    `    首帧：窗口 ${stages.firstFrame.rows} 行 / 左栏节点 ${stages.firstFrame.leftNodes} / renderedTasks ${stages.firstFrame.renderedTasks} / visibleTaskCount ${stages.firstFrame.visibleTaskCount} / tier ${stages.firstFrame.tier}`,
    ...fmtStreamLines('快速滚动', interactions.scroll),
    ...fmtStreamLines('时间轴平移', interactions.pan),
    ...fmtStreamLines('锚定缩放', interactions.zoom),
    `左右对齐：${alignment.ok ? '通过' : '失败'} · 已检 ${alignment.framesChecked} 帧（窗口错配 ${alignment.windowMismatchFrames}，左节点错配 ${alignment.leftNodeMismatchFrames}） · DOM 几何抽检 ${alignment.domGeometryChecks} 次（错配 ${alignment.domGeometryMismatches}，最大行位置偏差 ${fmt(alignment.maxDomOffsetPx, 3)} px） · 右侧命中 ${alignment.hitTestChecks} 次（错配 ${alignment.hitTestMismatches}） · 左栏节点最大 ${alignment.maxLeftNodes}（窗口行最大 ${alignment.maxWindowRows} / 可见行最大 ${alignment.maxVisibleRows}）`,
    `排期预览（单次冷启动、不提交）：${previews.enabled ? '' : '已关闭（preview=0）'}`,
  ]
  if (previews.enabled) {
    lines.push(`    ${fmtPreview('局部', previews.local)}`)
    lines.push(`    ${fmtPreview('大规模连锁', previews.chain)}`)
  }
  lines.push(
    `JS 堆峰值：${heap.available ? `${heap.peakUsedMB ?? 0} MB（${heap.samples} 次采样，末次检查点 ${heap.checkpoints[heap.checkpoints.length - 1]?.usedMB ?? 0} MB）` : '不可用（当前浏览器未暴露 performance.memory）'}`,
    `自检项：`,
  )
  for (const check of result.checks) {
    lines.push(`    [${check.passed ? '✓' : '✗'}] ${check.label}`)
  }
  if (alignment.firstError) lines.push(`对齐首错：${alignment.firstError}`)
  lines.push(
    `口径：rAF 间隔 = 相邻 frame 事件 performance.now() 差值；交互→下一帧 = handleWheel 调用到对应 frame 事件（含画布绘制与左栏更新）；首屏不含数据准备（prepared 之前另计）；左栏节点仅帧窗口行；缩放容差 0.01px、对齐容差 0.75px。`,
  )
  return lines.join('\n')
}
