/**
 * 手机布局（参照「不背公式」手机端）：底部一条半透明毛玻璃标签栏（图标 + 文字），
 * 常用的四页放在栏上，其余页面在「更多」里按分区列出；
 * 分区里有多页时，正文顶上一行可以左右滑的切换按钮代替电脑上的第二栏目录。
 */
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { LogOut, Menu, Moon, Sun, X } from 'lucide-react'
import type { NavItem, RailSection } from '@/config/navigation'
import { useAuthStore } from '@/store/authStore'
import { initializeThemeMode, toggleThemeMode } from '@/utils/theme'
import { cn } from '@/utils/cn'

const TAB_KEYS: Array<{ key: string; label: string }> = [
  { key: 'dashboard', label: '仪表盘' },
  { key: 'orders', label: '订单' },
  { key: 'online-chat-new', label: '聊天' },
  { key: 'items', label: '商品' },
]

interface MobileNavProps {
  sections: RailSection[]
  activeItem?: NavItem
}

export function MobileTabBar({ sections, activeItem }: MobileNavProps) {
  const [moreOpen, setMoreOpen] = useState(false)
  const location = useLocation()
  const allItems = sections.flatMap((s) => s.items)
  const tabs = TAB_KEYS.map((t) => {
    const item = allItems.find((i) => i.key === t.key)
    return item ? { ...item, label: t.label } : null
  }).filter(Boolean) as NavItem[]
  const inTabs = tabs.some((t) => t.key === activeItem?.key)

  useEffect(() => {
    setMoreOpen(false)
  }, [location.pathname])

  return (
    <>
      <nav className="mobile-tabbar" aria-label="主菜单">
        {tabs.map((tab) => {
          const Icon = tab.icon
          const active = activeItem?.key === tab.key
          return (
            <Link key={tab.key} to={tab.path} className={cn('mobile-tab', active && 'is-active')} aria-current={active ? 'page' : undefined}>
              <Icon strokeWidth={active ? 2.3 : 2} />
              <span>{tab.label}</span>
            </Link>
          )
        })}
        <button
          type="button"
          className={cn('mobile-tab', (moreOpen || !inTabs) && 'is-active')}
          onClick={() => setMoreOpen(true)}
          aria-haspopup="dialog"
        >
          <Menu strokeWidth={moreOpen || !inTabs ? 2.3 : 2} />
          <span>更多</span>
        </button>
      </nav>
      {moreOpen && <MoreSheet sections={sections} activeItem={activeItem} onClose={() => setMoreOpen(false)} />}
    </>
  )
}

/** 「更多」里只有一页的分区（仪表盘、数据分析……）合成一组「常用」，放在最上面 */
function groupForSheet(sections: RailSection[]): Array<{ key: string; label: string; items: NavItem[] }> {
  const singles = sections.filter((s) => s.items.length === 1 && !s.bottom).flatMap((s) => s.items)
  const rest = sections.filter((s) => s.items.length > 1 || s.bottom)
  return [...(singles.length ? [{ key: 'common', label: '常用', items: singles }] : []), ...rest]
}

function MoreSheet({ sections, activeItem, onClose }: MobileNavProps & { onClose: () => void }) {
  const navigate = useNavigate()
  const { user, clearAuth } = useAuthStore()
  const [isDark, setIsDark] = useState(false)

  useEffect(() => {
    setIsDark(initializeThemeMode() === 'dark')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="more-sheet-layer" onClick={onClose}>
      <div className="more-sheet" role="dialog" aria-label="全部页面" onClick={(e) => e.stopPropagation()}>
        <div className="more-sheet-head">
          <b>全部页面</b>
          <button type="button" className="more-sheet-close" onClick={onClose} aria-label="关闭">
            <X />
          </button>
        </div>
        <div className="more-sheet-body">
          {groupForSheet(sections).map((section) => (
            <section key={section.key}>
              <h3>{section.label}</h3>
              <div className="more-grid">
                {section.items.map((item) => {
                  const Icon = item.icon
                  return (
                    <Link
                      key={item.key}
                      to={item.path}
                      className={cn('more-link', activeItem?.key === item.key && 'is-active')}
                      onClick={onClose}
                    >
                      <Icon />
                      <span>{item.label}</span>
                    </Link>
                  )
                })}
              </div>
            </section>
          ))}
          <section>
            <h3>{user?.username || '管理员'}</h3>
            <div className="more-grid">
              <button type="button" className="more-link" onClick={() => setIsDark(toggleThemeMode() === 'dark')}>
                {isDark ? <Sun /> : <Moon />}
                <span>{isDark ? '浅色模式' : '深色模式'}</span>
              </button>
              <button
                type="button"
                className="more-link danger"
                onClick={() => {
                  onClose()
                  clearAuth()
                  navigate('/login')
                }}
              >
                <LogOut />
                <span>退出登录</span>
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

/** 手机上分区里有多页时，正文顶上一行切换按钮 */
export function MobileSectionTabs({ section, activeItem }: { section: RailSection; activeItem?: NavItem }) {
  const rowRef = useRef<HTMLDivElement>(null)
  // 选中的那一项滑到看得见的位置
  useEffect(() => {
    const row = rowRef.current
    const active = row?.querySelector<HTMLElement>('.is-active')
    if (row && active) row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2
  }, [activeItem?.key])
  if (section.items.length < 2) return null
  return (
    <div ref={rowRef} className="mobile-section-tabs" role="navigation" aria-label={`${section.label}页面`}>
      {section.items.map((item) => (
        <NavLink
          key={item.key}
          to={item.path}
          className={cn('mobile-section-tab', activeItem?.key === item.key && 'is-active')}
        >
          {item.label}
        </NavLink>
      ))}
    </div>
  )
}
