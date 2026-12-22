import type React from 'react'
import {
  AlertTriangle,
  Ban,
  BarChart3,
  Bell,
  BellOff,
  BookOpen,
  Bot,
  Database,
  FileText,
  Filter,
  Flower2,
  Image,
  Info,
  Key,
  Layers,
  LayoutDashboard,
  LogIn,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Package,
  PackageSearch,
  Repeat,
  ScrollText,
  Send,
  Settings,
  Shield,
  ShoppingCart,
  Star,
  Store,
  Tags,
  Ticket,
  Timer,
  Undo2,
  UserCog,
  Users,
  Megaphone,
} from 'lucide-react'

export interface NavItem {
  key: string
  icon: React.ElementType
  label: string
  path: string
  adminOnly?: boolean
}

export interface NavGroup {
  key: string
  icon: React.ElementType
  label: string
  adminOnly?: boolean
  children: NavItem[]
}

export type NavEntry = NavItem | NavGroup

export interface FirstLevelMenuOption {
  key: string
  label: string
}

export const HIDDEN_MENU_SETTING_KEY = 'navigation.hidden_menu_keys'
export const EXE_FORCED_HIDDEN_MENU_KEYS = ['product-publish'] as const

const EXE_BLOCKED_PATH_PREFIXES = ['/accounts/shared-scan', '/shared-scan']

export function isNavGroup(entry: NavEntry): entry is NavGroup {
  return 'children' in entry
}

export const mainNavItems: NavEntry[] = [
  { key: 'dashboard', icon: LayoutDashboard, label: '仪表盘', path: '/dashboard' },
  // 数据分析下面只有数据总览一页：不做成可展开的分组，点「数据分析」直接打开数据总览
  { key: 'data-analysis', icon: BarChart3, label: '数据分析', path: '/data-analysis/overview' },
  { key: 'accounts', icon: Users, label: '账号管理', path: '/accounts' },
  { key: 'online-chat-new', icon: MessageSquare, label: '在线聊天', path: '/online-chat-new' },
  { key: 'items', icon: Package, label: '商品管理', path: '/items' },
  { key: 'cards', icon: Ticket, label: '卡券管理', path: '/cards' },
  { key: 'orders', icon: ShoppingCart, label: '订单管理', path: '/orders' },
  { key: 'refunds', icon: Undo2, label: '退款处理', path: '/refunds' },
  {
    key: 'product-publish',
    icon: Store,
    label: '商品发布',
    children: [
      { key: 'product-publish-materials', icon: Image, label: '素材库', path: '/product-publish/materials' },
      { key: 'product-publish-single', icon: Send, label: '单品发布', path: '/product-publish/single' },
      { key: 'product-publish-batch', icon: Layers, label: '批量发布', path: '/product-publish/batch' },
      { key: 'product-publish-scheduled', icon: Timer, label: '定时发布', path: '/product-publish/scheduled' },
      { key: 'product-publish-addresses', icon: MapPin, label: '地址库', path: '/product-publish/addresses' },
      { key: 'product-publish-logs', icon: ScrollText, label: '发布日志', path: '/product-publish/logs' },
    ],
  },
  {
    key: 'product-monitor',
    icon: PackageSearch,
    label: '商品监控',
    children: [
      { key: 'product-monitor-overview', icon: LayoutDashboard, label: '监控总览', path: '/product-monitor/overview' },
      { key: 'product-monitor-categories', icon: Tags, label: '监控分类', path: '/product-monitor/categories' },
      { key: 'product-monitor-listing', icon: PackageSearch, label: '商品监控', path: '/product-monitor/listing' },
      { key: 'product-monitor-logs', icon: ScrollText, label: '监控日志', path: '/product-monitor/logs' },
      { key: 'product-monitor-items', icon: Package, label: '采集商品', path: '/product-monitor/items' },
      { key: 'product-monitor-order-fallback', icon: ShoppingCart, label: '下单账号', path: '/product-monitor/order-fallback-accounts' },
      { key: 'product-monitor-collect-fallback', icon: Users, label: '采集账号', path: '/product-monitor/collect-fallback-accounts' },
    ],
  },
  { key: 'keywords', icon: MessageSquare, label: '自动回复', path: '/keywords' },
  { key: 'message-logs', icon: ScrollText, label: '消息日志', path: '/message-logs' },
  { key: 'risk-logs', icon: Shield, label: '风控日志', path: '/risk-logs' },
  { key: 'message-filters', icon: Filter, label: '消息过滤', path: '/message-filters' },
  { key: 'notification-center', icon: Bell, label: '通知中心', path: '/notification-center' },
  { key: 'notification-channels', icon: Megaphone, label: '通知渠道', path: '/notification-channels' },
  { key: 'message-notifications', icon: MessageCircle, label: '消息通知', path: '/message-notifications' },
  { key: 'blacklist', icon: Ban, label: '黑名单管理', path: '/blacklist' },
  { key: 'personal-settings', icon: UserCog, label: '个人设置', path: '/personal-settings' },
]

export const adminNavItems: NavEntry[] = [
  { key: 'settings', icon: Settings, label: '系统设置', path: '/settings', adminOnly: true },
  {
    key: 'admin-logs',
    icon: ScrollText,
    label: '日志管理',
    adminOnly: true,
    children: [
      { key: 'admin-system-logs', icon: FileText, label: '系统日志', path: '/admin/logs', adminOnly: true },
      { key: 'admin-redelivery-batches', icon: Repeat, label: '补发货日志', path: '/admin/redelivery-batches', adminOnly: true },
      { key: 'admin-account-login-logs', icon: LogIn, label: '账号登录日志', path: '/admin/account-login-logs', adminOnly: true },
      { key: 'admin-user-login-logs', icon: LogIn, label: '登录日志', path: '/admin/user-login-logs', adminOnly: true },
      { key: 'admin-security-logs', icon: Timer, label: '安全日志', path: '/admin/security-logs', adminOnly: true },
      { key: 'admin-rate-batches', icon: Star, label: '补评价日志', path: '/admin/rate-batches', adminOnly: true },
      { key: 'admin-polish-batches', icon: Star, label: '擦亮日志', path: '/admin/polish-batches', adminOnly: true },
      { key: 'admin-login-renew-batches', icon: Key, label: '登录续期日志', path: '/admin/login-renew-batches', adminOnly: true },
      { key: 'admin-token-renewal-batches', icon: Key, label: 'Token续期日志', path: '/admin/token-renewal-batches', adminOnly: true },
      { key: 'admin-cookies-refresh-batches', icon: Key, label: 'COOKIES刷新日志', path: '/admin/cookies-refresh-batches', adminOnly: true },
      { key: 'admin-api-cookie-renew-batches', icon: Key, label: '接口续期Cookies日志', path: '/admin/api-cookie-renew-batches', adminOnly: true },
      { key: 'admin-close-notice-batches', icon: BellOff, label: '消息通知关闭日志', path: '/admin/close-notice-batches', adminOnly: true },
      { key: 'admin-red-flower-batches', icon: Flower2, label: '求小红花日志', path: '/admin/red-flower-batches', adminOnly: true },
      { key: 'admin-db-backup-logs', icon: Database, label: '数据库备份日志', path: '/admin/db-backup-logs', adminOnly: true },
      { key: 'admin-email-logs', icon: Mail, label: '邮件日志', path: '/admin/email-logs', adminOnly: true },
    ],
  },
  { key: 'admin-scheduled-tasks', icon: Timer, label: '定时任务', path: '/admin/scheduled-tasks', adminOnly: true },
]

export const bottomNavItems: NavItem[] = [
  { key: 'tutorial', icon: BookOpen, label: '使用教程', path: '/tutorial' },
  { key: 'disclaimer', icon: AlertTriangle, label: '免责声明', path: '/disclaimer' },
  { key: 'about', icon: Info, label: '关于', path: '/about' },
]

const hideableFirstLevelMenuOptions: FirstLevelMenuOption[] = [...mainNavItems, ...bottomNavItems]
  .filter((entry) => !('adminOnly' in entry && entry.adminOnly))
  .map((entry) => ({ key: entry.key, label: entry.label }))

function matchesPath(currentPath: string, targetPath: string): boolean {
  return currentPath === targetPath || currentPath.startsWith(`${targetPath}/`)
}

export function getExeForcedHiddenMenuKeys(isExeMode: boolean): string[] {
  return isExeMode ? Array.from(EXE_FORCED_HIDDEN_MENU_KEYS) : []
}

function isExeBlockedPath(path: string, isExeMode: boolean): boolean {
  if (!isExeMode) {
    return false
  }
  return EXE_BLOCKED_PATH_PREFIXES.some((targetPath) => matchesPath(path, targetPath))
}

export function getHideableFirstLevelMenuOptions(excludedMenuKeys: string[] = []): FirstLevelMenuOption[] {
  if (excludedMenuKeys.length === 0) {
    return hideableFirstLevelMenuOptions
  }
  return hideableFirstLevelMenuOptions.filter((option) => !excludedMenuKeys.includes(option.key))
}

export function getVisibleNavEntries(entries: NavEntry[], hiddenMenuKeys: string[], isAdmin: boolean, isExeMode: boolean = false): NavEntry[] {
  const forcedHiddenMenuKeys = getExeForcedHiddenMenuKeys(isExeMode)
  return entries.filter((entry) => {
    if (forcedHiddenMenuKeys.includes(entry.key)) {
      return false
    }
    if (entry.adminOnly && !isAdmin) {
      return false
    }
    if (!isAdmin && hiddenMenuKeys.includes(entry.key)) {
      return false
    }
    return true
  })
}

export function getVisibleBottomNavItems(items: NavItem[], hiddenMenuKeys: string[], isAdmin: boolean, isExeMode: boolean = false): NavItem[] {
  const forcedHiddenMenuKeys = getExeForcedHiddenMenuKeys(isExeMode)
  if (isAdmin) {
    return items.filter((item) => !forcedHiddenMenuKeys.includes(item.key))
  }
  return items.filter((item) => !hiddenMenuKeys.includes(item.key) && !forcedHiddenMenuKeys.includes(item.key))
}

const routeParentKeyMap: Record<string, string> = {
  '/accounts/shared-scan': 'accounts',
  '/shared-scan': 'accounts',
}

function getRouteParentEntry(path: string): NavEntry | NavItem | null {
  const parentKey = Object.entries(routeParentKeyMap).find(([routePath]) => matchesPath(path, routePath))?.[1]
  if (!parentKey) {
    return null
  }

  const allEntries: Array<NavEntry | NavItem> = [...mainNavItems, ...adminNavItems, ...bottomNavItems]
  return allEntries.find((entry) => entry.key === parentKey) || null
}

export function getTopLevelMenuEntryByPath(path: string): NavEntry | NavItem | null {
  const routeParentEntry = getRouteParentEntry(path)
  if (routeParentEntry) {
    return routeParentEntry
  }

  const allEntries: NavEntry[] = [...mainNavItems, ...adminNavItems]
  for (const entry of allEntries) {
    if (isNavGroup(entry)) {
      if (entry.children.some((child) => matchesPath(path, child.path))) {
        return entry
      }
      continue
    }
    if (matchesPath(path, entry.path)) {
      return entry
    }
  }

  for (const item of bottomNavItems) {
    if (matchesPath(path, item.path)) {
      return item
    }
  }

  return null
}

export function findTopLevelMenuKeyByPath(path: string): string | null {
  return getTopLevelMenuEntryByPath(path)?.key || null
}

export function isPathBlockedForUser(path: string, hiddenMenuKeys: string[], isAdmin: boolean, isExeMode: boolean = false): boolean {
  if (isExeBlockedPath(path, isExeMode)) {
    return true
  }

  const topLevelEntry = getTopLevelMenuEntryByPath(path)
  if (!topLevelEntry) {
    return false
  }

  const forcedHiddenMenuKeys = getExeForcedHiddenMenuKeys(isExeMode)
  if (forcedHiddenMenuKeys.includes(topLevelEntry.key)) {
    return true
  }

  if (topLevelEntry.adminOnly && !isAdmin) {
    return true
  }

  if (isAdmin) {
    return false
  }

  return hiddenMenuKeys.includes(topLevelEntry.key)
}

export function getMenuAccessFallbackPath(hiddenMenuKeys: string[], isAdmin: boolean, isExeMode: boolean = false): string {
  if (isAdmin) {
    return '/dashboard'
  }

  const forcedHiddenMenuKeys = getExeForcedHiddenMenuKeys(isExeMode)
  const visibleMain = mainNavItems.find((entry) => !hiddenMenuKeys.includes(entry.key) && !forcedHiddenMenuKeys.includes(entry.key) && !('adminOnly' in entry && entry.adminOnly))
  if (visibleMain) {
    if (isNavGroup(visibleMain)) {
      return visibleMain.children[0]?.path || '/dashboard'
    }
    return visibleMain.path
  }

  const visibleBottom = bottomNavItems.find((item) => !hiddenMenuKeys.includes(item.key) && !forcedHiddenMenuKeys.includes(item.key))
  return visibleBottom?.path || '/dashboard'
}

// ==================== 左栏分区（参照「不背公式」电脑端：图标左栏 + 第二栏目录 + 右边正文） ====================
// 左栏每个图标是一个分区；分区里只有一页时点图标直接打开那一页、没有第二栏，
// 有多页时第二栏列出这些页（可以分组，组名是灰色小标题）。条目按 key 引用上面的菜单，
// 引用到分组（如商品发布）时展开成它的子菜单；看不到的菜单自动跳过，分区里一页都没有就不显示。

export interface RailCatalogGroup {
  label?: string
  items: NavItem[]
}

export interface RailSection {
  key: string
  label: string
  icon: React.ElementType
  /** 放在左栏底部（设置） */
  bottom?: boolean
  groups: RailCatalogGroup[]
  /** 所有页面（按目录顺序） */
  items: NavItem[]
}

interface RailSectionDef {
  key: string
  label: string
  icon: React.ElementType
  bottom?: boolean
  groups: Array<{ label?: string; keys: string[] }>
}

const RAIL_SECTION_DEFS: RailSectionDef[] = [
  { key: 'dashboard', label: '仪表盘', icon: LayoutDashboard, groups: [{ keys: ['dashboard'] }] },
  { key: 'data-analysis', label: '数据分析', icon: BarChart3, groups: [{ keys: ['data-analysis'] }] },
  { key: 'accounts', label: '账号管理', icon: Users, groups: [{ keys: ['accounts'] }] },
  { key: 'online-chat-new', label: '在线聊天', icon: MessageSquare, groups: [{ keys: ['online-chat-new'] }] },
  { key: 'trade', label: '商品与订单', icon: Package, groups: [{ keys: ['items', 'cards', 'orders', 'refunds'] }] },
  { key: 'product-publish', label: '商品发布', icon: Store, groups: [{ keys: ['product-publish'] }] },
  { key: 'product-monitor', label: '商品监控', icon: PackageSearch, groups: [{ keys: ['product-monitor'] }] },
  { key: 'reply', label: '自动回复', icon: Bot, groups: [{ keys: ['keywords', 'message-filters', 'blacklist'] }] },
  { key: 'notify', label: '通知', icon: Bell, groups: [{ keys: ['notification-center', 'notification-channels', 'message-notifications'] }] },
  {
    key: 'logs',
    label: '日志',
    icon: ScrollText,
    groups: [
      { label: '业务日志', keys: ['message-logs', 'risk-logs'] },
      { label: '系统日志', keys: ['admin-logs'] },
    ],
  },
  {
    key: 'settings-center',
    label: '设置',
    icon: Settings,
    bottom: true,
    groups: [
      { keys: ['personal-settings', 'settings', 'admin-scheduled-tasks'] },
      { label: '帮助', keys: ['tutorial', 'disclaimer', 'about'] },
    ],
  },
]

/** 子菜单的名字在分区目录里更短一点（分区标题已经说明了是哪一类） */
const CATALOG_LABELS: Record<string, string> = {
  'product-monitor-listing': '监控商品',
}

export function buildRailSections(visibleEntries: NavEntry[], visibleBottomItems: NavItem[]): RailSection[] {
  const byKey = new Map<string, NavEntry>()
  for (const entry of [...visibleEntries, ...visibleBottomItems]) byKey.set(entry.key, entry)

  const sections: RailSection[] = []
  for (const def of RAIL_SECTION_DEFS) {
    const groups: RailCatalogGroup[] = []
    for (const g of def.groups) {
      const items: NavItem[] = []
      for (const key of g.keys) {
        const entry = byKey.get(key)
        if (!entry) continue
        if (isNavGroup(entry)) {
          items.push(...entry.children.map((c) => ({ ...c, label: CATALOG_LABELS[c.key] || c.label })))
        } else {
          items.push(entry)
        }
      }
      if (items.length) groups.push({ label: g.label, items })
    }
    const items = groups.flatMap((g) => g.items)
    if (!items.length) continue
    sections.push({ key: def.key, label: def.label, icon: def.icon, bottom: def.bottom, groups, items })
  }
  return sections
}

/** 当前地址属于哪个分区、哪一页（最长前缀匹配，详情页如 /admin/rate-batches/12 归到列表页） */
export function findRailLocation(sections: RailSection[], path: string): { section: RailSection; item: NavItem } | null {
  const parentKey = Object.entries(routeParentKeyMap).find(([routePath]) => matchesPath(path, routePath))?.[1]
  let best: { section: RailSection; item: NavItem } | null = null
  for (const section of sections) {
    for (const item of section.items) {
      const hit = parentKey ? item.key === parentKey : matchesPath(path, item.path)
      if (hit && (!best || item.path.length > best.item.path.length)) best = { section, item }
    }
  }
  return best
}
