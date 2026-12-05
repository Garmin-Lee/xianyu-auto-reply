import { useEffect, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuthStore } from '@/store/authStore'
import { useMenuVisibilityStore } from '@/store/menuVisibilityStore'
import {
  adminNavItems,
  bottomNavItems,
  buildRailSections,
  findRailLocation,
  getVisibleBottomNavItems,
  getVisibleNavEntries,
  mainNavItems,
  type RailSection,
} from '@/config/navigation'

const LAST_PAGE_KEY = 'xy-rail-last'

function readLastPages(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LAST_PAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** 点左栏的分区图标时去哪一页：这个分区上次打开的那一页，没有就是第一页 */
export function sectionEntryPath(section: RailSection): string {
  const last = readLastPages()[section.key]
  if (last && section.items.some((item) => last === item.path || last.startsWith(`${item.path}/`) || last.startsWith(`${item.path}?`))) {
    return last
  }
  return section.items[0].path
}

/** 左栏分区、当前所在分区和页面；顺带记住每个分区最后打开的页面 */
export function useRailNav() {
  const { user } = useAuthStore()
  const { hiddenMenuKeys, isExeMode } = useMenuVisibilityStore()
  const location = useLocation()
  const isAdmin = Boolean(user?.is_admin)

  const sections = useMemo(() => {
    const entries = [
      ...getVisibleNavEntries(mainNavItems, hiddenMenuKeys, isAdmin, isExeMode),
      ...getVisibleNavEntries(adminNavItems, hiddenMenuKeys, isAdmin, isExeMode),
    ]
    const bottom = getVisibleBottomNavItems(bottomNavItems, hiddenMenuKeys, isAdmin, isExeMode)
    return buildRailSections(entries, bottom)
  }, [hiddenMenuKeys, isAdmin, isExeMode])

  const current = useMemo(() => findRailLocation(sections, location.pathname), [sections, location.pathname])

  useEffect(() => {
    if (!current) return
    const pages = readLastPages()
    pages[current.section.key] = location.pathname + location.search
    try {
      localStorage.setItem(LAST_PAGE_KEY, JSON.stringify(pages))
    } catch {
      // 本地存储不可用时不记
    }
  }, [current, location.pathname, location.search])

  return { sections, current }
}
