// 甘特计划页：紧凑时间轴工具栏（视图切换 / 项目阶段图例 / 回到今天 / 缩放）+ 占满视口的
// 甘特工作区（左侧自绘行面板 + 右侧 GanttGrid Canvas，由 sections/gantt 挂载）+ 底部反馈条
// （拖动实时提示、提交结果、Esc 取消、冲突告警与选中任务的上下游依赖计数）。
// 布局随视口高度自适应，宿主高度不足时由最小高度与引擎虚拟滚动兜底；宽度变化由 ResizeObserver 跟随。

import {
  CalendarDays,
  FolderTree,
  type LucideIcon,
  UsersRound,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'

import {
  GANTT_INITIAL_UI,
  GANTT_PHASES,
  GANTT_PROJECT_NAME,
  GANTT_RESOURCE_COUNT,
  GANTT_TASK_COUNT,
  mountGantt,
  type GanttDemo,
  type GanttFeedbackTone,
  type GanttUiState,
} from '../../sections/gantt'

const FEEDBACK_TONE: Record<GanttFeedbackTone, { dot: string; text: string }> = {
  info: { dot: 'bg-blue-500', text: 'text-muted-foreground' },
  success: { dot: 'bg-emerald-500', text: 'text-emerald-700' },
  warn: { dot: 'bg-amber-500', text: 'text-amber-700' },
  danger: { dot: 'bg-red-500', text: 'text-red-600' },
}

const VIEW_OPTIONS: readonly { value: GanttUiState['view']; label: string; icon: LucideIcon }[] = [
  { value: 'project', label: '按项目', icon: FolderTree },
  { value: 'resource', label: '人员与设备', icon: UsersRound },
]

export function GanttPage() {
  const hostRef = useRef<HTMLDivElement>(null)
  const demoRef = useRef<GanttDemo | null>(null)
  const [ui, setUi] = useState<GanttUiState>(GANTT_INITIAL_UI)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const demo = mountGantt(host)
    demoRef.current = demo
    setUi(demo.getState())
    const unsubscribe = demo.subscribe(setUi)
    return () => {
      unsubscribe()
      demo.dispose()
      demoRef.current = null
    }
  }, [])

  const tone = FEEDBACK_TONE[ui.feedback.tone]

  return (
    <section
      aria-label="甘特计划工作区"
      className="flex h-[calc(100vh-100px)] min-h-[360px] flex-col overflow-hidden rounded-xl border bg-card shadow-sm"
    >
      <header className="flex h-11 shrink-0 items-center gap-2 border-b bg-card px-3">
        <div
          role="group"
          aria-label="甘特视图切换"
          className="flex shrink-0 items-center rounded-md bg-muted p-0.5"
        >
          {VIEW_OPTIONS.map((option) => {
            const Icon = option.icon
            const active = ui.view === option.value
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => demoRef.current?.setView(option.value)}
                className={cn(
                  'inline-flex h-6 items-center gap-1.5 rounded-[5px] px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                  active
                    ? 'bg-card text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" />
                {option.label}
              </button>
            )
          })}
        </div>

        <Separator orientation="vertical" className="mx-1 h-4" />

        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden truncate text-[13px] font-semibold tracking-tight md:inline">
            {GANTT_PROJECT_NAME}
          </span>
          <div className="hidden items-center gap-3 lg:flex">
            {GANTT_PHASES.map((phase) => (
              <span
                key={phase.key}
                className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground"
              >
                <span
                  aria-hidden
                  className="size-1.5 rounded-full"
                  style={{ backgroundColor: phase.color }}
                />
                {phase.label}
              </span>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span className="mr-1 hidden text-[11px] text-muted-foreground tabular-nums sm:inline">
            {ui.spanLabel}
          </span>
          <Button
            variant="outline"
            size="xs"
            title="回到今天并显示完整计划"
            aria-label="回到今天并显示完整计划"
            onClick={() => demoRef.current?.showToday()}
          >
            <CalendarDays />
            <span className="hidden min-[440px]:inline">回到今天</span>
          </Button>
          <Separator orientation="vertical" className="mx-0.5 h-4" />
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="缩小时间轴"
            title="缩小时间轴（Ctrl/⌘ + 滚轮）"
            onClick={() => demoRef.current?.zoom(1 / 1.4)}
          >
            <ZoomOut />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="放大时间轴"
            title="放大时间轴（Ctrl/⌘ + 滚轮）"
            onClick={() => demoRef.current?.zoom(1.4)}
          >
            <ZoomIn />
          </Button>
        </div>
      </header>

      <div ref={hostRef} className="relative min-h-0 flex-1 overflow-hidden" />

      <footer className="flex h-9 shrink-0 items-center justify-between gap-3 border-t bg-muted/30 px-3 text-xs">
        <div className="flex min-w-0 items-center gap-2" aria-live="polite">
          <span
            aria-hidden
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              tone.dot,
              ui.dragging && 'animate-pulse',
            )}
          />
          <span className={cn('truncate', tone.text)}>{ui.feedback.text}</span>
        </div>
        <div className="hidden shrink-0 items-center gap-3 text-muted-foreground sm:flex">
          <span className="tabular-nums">
            {GANTT_TASK_COUNT} 项任务 · {GANTT_RESOURCE_COUNT} 项资源
          </span>
          <span aria-hidden className="h-3 w-px bg-border" />
          <span className={cn('tabular-nums', ui.selection && 'text-foreground')}>
            {ui.selection
              ? `已选「${ui.selection.label}」· 上游 ${ui.selection.upstream} / 下游 ${ui.selection.downstream}`
              : '点击任务查看上下游依赖'}
          </span>
        </div>
      </footer>
    </section>
  )
}
