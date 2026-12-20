/** GanttGrid 主题：少量语义色即可替换品牌，逐任务样式与自定义绘制在此基础上覆盖。 */
export interface GanttTheme {
  /** 画布底色 */
  background: string
  /** 表头与交替行底色 */
  panel: string
  /** 外边框与强调分隔线 */
  border: string
  /** 行分隔线与普通网格线 */
  gridLine: string
  /** 正文文字 */
  text: string
  /** 次要文字与刻度标签 */
  mutedText: string
  /** 品牌主色：普通任务条、里程碑强调线 */
  primary: string
  /** 主色上的文字颜色 */
  onPrimary: string
  /** 主色浅底：关联任务与里程碑填充 */
  primarySoft: string
  /** 选中/进度加深色 */
  selected: string
  /** 悬停强调色 */
  hover: string
  /** 普通依赖连线 */
  dependency: string
  /** 高亮上下游依赖连线 */
  highlight: string
  /** 今天线 */
  today: string
  /** 今天背景带 */
  todayBackground: string
  /** 延期/阻塞/禁止冲突 */
  danger: string
  /** 阻塞与冲突区间底色 */
  dangerBackground: string
  /** 提示冲突与警告 */
  warning: string
  /** 警告区间底色 */
  warningBackground: string
  /** 截止时间标记 */
  deadline: string
  /** 里程碑填充 */
  milestone: string
  /** 原位虚影 */
  ghost: string
  /** 拖动提议虚影 */
  preview: string
  /** 密集桶浅色 */
  density: string
  /** 密集桶高强色 */
  densityStrong: string
}

/** 主题覆写：只传需要更换的颜色 */
export type GanttThemeOverride = Partial<GanttTheme>

export const defaultGanttTheme: GanttTheme = {
  background: '#ffffff',
  panel: '#f6f8fb',
  border: '#d6dee8',
  gridLine: '#e8eef4',
  text: '#1e293b',
  mutedText: '#64748b',
  primary: '#3b82f6',
  onPrimary: '#ffffff',
  primarySoft: '#dbeafe',
  selected: '#1d4ed8',
  hover: '#0ea5e9',
  dependency: '#94a3b8',
  highlight: '#f59e0b',
  today: '#ef4444',
  todayBackground: 'rgba(239, 68, 68, 0.07)',
  danger: '#dc2626',
  dangerBackground: 'rgba(220, 38, 38, 0.14)',
  warning: '#d97706',
  warningBackground: 'rgba(217, 119, 6, 0.16)',
  deadline: '#7c3aed',
  milestone: '#f59e0b',
  ghost: '#64748b',
  preview: '#0284c7',
  density: '#93c5fd',
  densityStrong: '#2563eb',
}

/** 基于默认主题生成完整主题，覆写项可只给少量品牌色 */
export function createGanttTheme(override: GanttThemeOverride = {}): GanttTheme {
  return { ...defaultGanttTheme, ...override }
}
