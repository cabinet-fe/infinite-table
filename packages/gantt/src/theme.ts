/** GanttGrid 主题：少量语义色即可替换品牌，逐任务样式与自定义绘制在此基础上覆盖。 */
export interface GanttTheme {
  /** 画布底色 */
  background: string
  /** 表头与面板底色 */
  panel: string
  /** 外边框与强调分隔线 */
  border: string
  /** 行分隔线与普通网格线 */
  gridLine: string
  /** 正文文字 */
  text: string
  /** 次要文字与刻度标签 */
  mutedText: string
  /** 更柔和的辅助文字（周末日期、汇总百分比等） */
  subtleText: string
  /** 品牌主色：普通任务条、里程碑强调线 */
  primary: string
  /** 主色上的文字颜色 */
  onPrimary: string
  /** 主色浅底 */
  primarySoft: string
  /** 选中与已完成进度主色 */
  selected: string
  /** 悬停浅强调色 */
  hover: string
  /** 普通依赖连线 */
  dependency: string
  /** 高亮上下游依赖连线 */
  highlight: string
  /** 今天线与今天胶囊 */
  today: string
  /** 今天背景带 */
  todayBackground: string
  /** 周末与非工作时段底纹 */
  weekendBackground: string
  /** 行悬停柔和底色 */
  rowHover: string
  /** 汇总括号条底色 */
  summaryFill: string
  /** 汇总括号条进度色 */
  summaryProgress: string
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
  /** 画布统一字体栈 */
  fontFamily: string
}

/** 主题覆写：只传需要更换的颜色或字体 */
export type GanttThemeOverride = Partial<GanttTheme>

export const defaultGanttTheme: GanttTheme = {
  background: '#ffffff',
  panel: '#f8f9fa',
  border: '#e5e7eb',
  gridLine: '#f1f3f5',
  text: '#1f2329',
  mutedText: '#646a73',
  subtleText: '#8f959e',
  primary: '#3b82f6',
  onPrimary: '#ffffff',
  primarySoft: '#eff6ff',
  selected: '#2563eb',
  hover: '#f5f8ff',
  dependency: '#cbd5e1',
  highlight: '#3b82f6',
  today: '#ef4444',
  todayBackground: 'rgba(239, 68, 68, 0.04)',
  weekendBackground: '#f7f8fa',
  rowHover: 'rgba(15, 23, 42, 0.025)',
  summaryFill: '#cbd5e1',
  summaryProgress: '#475569',
  danger: '#ef4444',
  dangerBackground: '#fef2f2',
  warning: '#f59e0b',
  warningBackground: '#fffbeb',
  deadline: '#ef4444',
  milestone: '#f59e0b',
  ghost: 'rgba(148, 163, 184, 0.16)',
  preview: 'rgba(59, 130, 246, 0.22)',
  density: 'rgba(59, 130, 246, 0.28)',
  densityStrong: '#2563eb',
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
}

interface RgbaColor {
  r: number
  g: number
  b: number
  a: number
}

function clampByte(value: number): number {
  const rounded = Math.round(value)
  return rounded < 0 ? 0 : rounded > 255 ? 255 : rounded
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function toHex2(value: number): string {
  const hex = clampByte(value).toString(16)
  return hex.length === 1 ? `0${hex}` : hex
}

function parseColor(input: string): RgbaColor | null {
  const trimmed = input.trim()
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1)
    if (!/^([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) return null
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16)
      const g = Number.parseInt(hex[1]! + hex[1]!, 16)
      const b = Number.parseInt(hex[2]! + hex[2]!, 16)
      const a = hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : 1
      return { r, g, b, a }
    }
    const r = Number.parseInt(hex.slice(0, 2), 16)
    const g = Number.parseInt(hex.slice(2, 4), 16)
    const b = Number.parseInt(hex.slice(4, 6), 16)
    const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1
    return { r, g, b, a }
  }
  const match =
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(
      trimmed,
    )
  if (!match) return null
  const r = Number.parseFloat(match[1]!)
  const g = Number.parseFloat(match[2]!)
  const b = Number.parseFloat(match[3]!)
  let a = 1
  if (match[4] !== undefined) {
    a = match[4].endsWith('%') ? Number.parseFloat(match[4]) / 100 : Number.parseFloat(match[4])
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a)) {
    return null
  }
  return { r: clampByte(r), g: clampByte(g), b: clampByte(b), a: clampUnit(a) }
}

/** 按比例混合两个颜色：ratio=0 返回 colorA，ratio=1 返回 colorB */
export function mixColor(colorA: string, colorB: string, ratio: number): string {
  const a = parseColor(colorA)
  const b = parseColor(colorB)
  if (!a || !b) return colorA
  const t = clampUnit(ratio)
  const inv = 1 - t
  const r = clampByte(a.r * inv + b.r * t)
  const g = clampByte(a.g * inv + b.g * t)
  const bl = clampByte(a.b * inv + b.b * t)
  const alpha = a.a * inv + b.a * t
  if (alpha >= 0.999) {
    return `#${toHex2(r)}${toHex2(g)}${toHex2(bl)}`
  }
  return `rgba(${r}, ${g}, ${bl}, ${Number(alpha.toFixed(3))})`
}

/** 返回应用指定透明度的 rgba 颜色字符串 */
export function withAlpha(color: string, alpha: number): string {
  const parsed = parseColor(color)
  if (!parsed) return color
  const nextAlpha = clampUnit(alpha)
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${Number(nextAlpha.toFixed(3))})`
}

/** 判断颜色是否偏亮，用于自动选择高对比文字色 */
export function isLightColor(color: string): boolean {
  const parsed = parseColor(color)
  if (!parsed) return false
  const luminance = (0.299 * parsed.r + 0.587 * parsed.g + 0.114 * parsed.b) / 255
  return luminance > 0.62
}

/**
 * 基于默认主题生成完整主题；只传入 `primary` 时自动派生柔和的品牌色系，
 * 其余未覆写字段保持基准主题默认值。
 */
export function createGanttTheme(
  override: GanttThemeOverride = {},
  base: GanttTheme = defaultGanttTheme,
): GanttTheme {
  const derived: GanttThemeOverride = {}
  const background = override.background ?? base.background
  const text = override.text ?? base.text
  const darkBackground = !isLightColor(background)

  // 从浅色基准切到深色底时，为未显式覆写的汇总条与行悬停色派生柔和暗色
  if (override.background !== undefined && darkBackground && isLightColor(base.background)) {
    derived.summaryFill = mixColor(text, background, 0.78)
    derived.summaryProgress = mixColor(text, background, 0.45)
    derived.rowHover = withAlpha(text, 0.05)
  }

  const primary = override.primary
  if (primary !== undefined && primary !== base.primary && parseColor(primary) !== null) {
    const deeper = mixColor(primary, darkBackground ? background : text, 0.18)
    derived.onPrimary = isLightColor(primary)
      ? isLightColor(text)
        ? background
        : text
      : isLightColor(base.onPrimary)
        ? base.onPrimary
        : text
    derived.primarySoft = mixColor(primary, background, 0.88)
    derived.hover = mixColor(primary, background, 0.93)
    derived.selected = deeper
    derived.highlight = primary
    derived.preview = withAlpha(primary, 0.22)
    derived.density = withAlpha(primary, 0.28)
    derived.densityStrong = deeper
  }

  return { ...base, ...derived, ...override }
}
