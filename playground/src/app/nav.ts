// 侧栏导航配置：路由页（key 与 hash 路由契约一致）+ bench 独立页外链。
// 分组按演示内容的能力域组织（渲染显示 / 数据交互 / 插件场景 / 性能工程）；图标一律 lucide-react 矢量图标。

import type { LucideIcon } from 'lucide-react'
import {
  ArrowUpDown,
  ChartColumn,
  ChartGantt,
  Database,
  Droplets,
  Grid3x3,
  FileText,
  FlaskConical,
  Home,
  Image as ImageIcon,
  Infinity as InfinityIcon,
  Layers,
  Link2,
  MousePointerClick,
  Palette,
  Pencil,
  Printer,
  Table2,
  Timer,
} from 'lucide-react'

export const BRAND_ICON = InfinityIcon

/** hash 路由 key（bench 为外链，不走路由但占导航位） */
export type RouteKey =
  | 'home'
  | 'architecture'
  | 'display'
  | 'native-scroll'
  | 'infinite-sheet'
  | 'data-forms'
  | 'interaction'
  | 'hyperlink-image'
  | 'media'
  | 'chart'
  | 'watermark'
  | 'print'
  | 'editing'
  | 'pivot'
  | 'gantt'
  | 'report'
  | 'bench'
  | 'smoke'

export interface NavRouteItem {
  key: PageKey
  label: string
  icon: LucideIcon
  badge?: string
  desc?: string
}

/** 外链菜单项（bench 独立页） */
export interface NavLinkItem {
  key: RouteKey
  label: string
  icon: LucideIcon
  badge?: string
  desc?: string
  href: string
}

export type NavItem = NavRouteItem | NavLinkItem

export interface NavGroup {
  title: string
  /** 组的一句话能力域描述（总览页分组导航处展示） */
  desc?: string
  items: NavItem[]
}

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    title: '总览',
    items: [
      {
        key: 'home',
        label: '总览',
        icon: Home,
        desc: '引擎概览 · 实测指标 · 全部入口',
      },
      {
        key: 'architecture',
        label: '架构',
        icon: Layers,
        badge: 'packages',
        desc: '子包分层 · 场景走读 · 扩展举例',
      },
    ],
  },
  {
    title: '渲染与显示',
    desc: '视口内 O(1) 渲染：虚拟滚动与冻结合并、图片与浮动对象、格内图表共用分层管线',
    items: [
      {
        key: 'display',
        label: '显示能力',
        icon: Palette,
        badge: '10万行',
        desc: '虚拟滚动 · 冻结 · 合并 · 逐边边框 · 自定义渲染',
      },
      {
        key: 'native-scroll',
        label: '原生滚动条',
        icon: ArrowUpDown,
        badge: 'mode: native',
        desc: '浏览器渲染 · gutter 预留 · 双向同步 · 不双滚',
      },
      {
        key: 'media',
        label: '图片与浮动对象',
        icon: ImageIcon,
        desc: 'L2 位图缓存 · 窗口化加载 · 浮动对象',
      },
      {
        key: 'chart',
        label: '单元格图表',
        icon: ChartColumn,
        badge: 'Chart.js',
        desc: '格内声明图表 · 离屏出图 · 无闪回滚',
      },
    ],
  },
  {
    title: '数据与交互',
    desc: 'records / 模型直挂 / rowCount 钩子三种供数形态，选区、键盘与编辑管线',
    items: [
      {
        key: 'data-forms',
        label: '数据供给三形态',
        icon: Database,
        desc: 'records / 模型直挂 / rowCount + 钩子',
      },
      {
        key: 'interaction',
        label: '交互能力',
        icon: MousePointerClick,
        desc: '拖选 · resize · 键盘 · 右键菜单 · 批量更新',
      },
      {
        key: 'hyperlink-image',
        label: '超链接与图片',
        icon: Link2,
        desc: '单元格链接 · 嵌入图缩放平移 · 图片右键',
      },
      {
        key: 'editing',
        label: '单元格编辑',
        icon: Pencil,
        desc: 'SheetModel · 双击编辑 · 滚出提交',
      },
      {
        key: 'pivot',
        label: '透视表',
        icon: Table2,
        badge: 'multi-engine',
        desc: '行/列维度交叉 · 度量聚合 · 动态勾选',
      },
    ],
  },
  {
    title: '插件与场景',
    desc: 'EnginePlugin 契约下的完整形态示例：文字水印、打印分页与只读报表',
    items: [
      {
        key: 'watermark',
        label: '文字水印',
        icon: Droplets,
        desc: 'ground 层平铺 · 锚定视口 · 参数即时生效',
      },
      {
        key: 'print',
        label: '打印预览与输出',
        icon: Printer,
        desc: 'fitpage/fixrows 分页 · 重复表头 · 页脚占位符',
      },
      {
        key: 'report',
        label: '报表只读快照',
        icon: FileText,
        desc: '九字段快照灌入 + readonly 渲染',
      },
      {
        key: 'infinite-sheet',
        label: '无限表格',
        icon: Grid3x3,
        desc: '不指定行列数 · 滚动触界自动扩容 · 预留轨道滚动条',
      },
      {
        key: 'gantt',
        label: '甘特计划',
        icon: ChartGantt,
        badge: '拖拽改期',
        desc: '项目/人员设备视图 · 依赖联动 · 拖动改期与冲突反馈',
      },
    ],
  },
  {
    title: '性能与工程',
    desc: 'headless 量化基准与端到端冒烟自检',
    items: [
      {
        key: 'bench',
        label: '量化基准',
        icon: Timer,
        desc: 'TTFF / 滚动 FPS / 失效面积（独立页）',
        href: 'bench.html',
      },
      {
        key: 'smoke',
        label: '冒烟自检',
        icon: FlaskConical,
        badge: '60+ 项',
        desc: '端到端像素级自检断言套件',
      },
    ],
  },
]

export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items)

export const ROUTE_KEYS: readonly RouteKey[] = NAV_ITEMS.map((item) => item.key)

/** 可路由页面 key（bench 为独立页外链，不占路由位；hash 落到 #/bench 视为非法，回落 home） */
export type PageKey = Exclude<RouteKey, 'bench'>

export const PAGE_KEYS: readonly PageKey[] = ROUTE_KEYS.filter((key) => key !== 'bench')

export function findNavItem(key: RouteKey): NavItem {
  const item = NAV_ITEMS.find((entry) => entry.key === key)
  if (!item) {
    throw new Error(`未知路由 key：${key}`)
  }
  return item
}
