/**
 * 电脑左栏（参照「不背公式」电脑端 / ChatGPT 的样式）：
 * 52px 宽，只有图标；每个分区一个 36px、圆角 10px 的按钮，选中的灰底、图标颜色加深；
 * 名称是鼠标停上去时右边冒出来的黑色小标签（没有动画）。底部是「设置」和头像（账号菜单）。
 */
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { LogOut, Moon, Sun, UserCog } from 'lucide-react'
import { useAuthStore } from '@/store/authStore'
import { initializeThemeMode, toggleThemeMode } from '@/utils/theme'
import type { RailSection } from '@/config/navigation'
import { cn } from '@/utils/cn'
import { sectionEntryPath } from './useRailNav'

interface AppRailProps {
  sections: RailSection[]
  activeKey?: string
}

interface TipState {
  label: string
  top: number
}

export function AppRail({ sections, activeKey }: AppRailProps) {
  const [tip, setTip] = useState<TipState | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const topSections = sections.filter((s) => !s.bottom)
  const bottomSections = sections.filter((s) => s.bottom)

  // 小标签挂在 fixed 层上，不会被左栏的滚动裁掉
  const showTip = (label: string) => (event: React.SyntheticEvent<HTMLElement>) => {
    if (event.type === 'focus' && !(event.currentTarget as HTMLElement).matches(':focus-visible')) return
    const rect = event.currentTarget.getBoundingClientRect()
    setTip({ label, top: rect.top + rect.height / 2 })
  }
  const hideTip = () => setTip(null)

  const renderSection = (section: RailSection) => {
    const Icon = section.icon
    const active = section.key === activeKey
    return (
      <Link
        key={section.key}
        to={sectionEntryPath(section)}
        aria-label={section.label}
        aria-current={active ? 'page' : undefined}
        className={cn('rail-btn', active && 'is-active')}
        onMouseEnter={showTip(section.label)}
        onMouseLeave={hideTip}
        onFocus={showTip(section.label)}
        onBlur={hideTip}
        onClick={hideTip}
      >
        <Icon className="rail-icon" strokeWidth={active ? 2.3 : 2} />
      </Link>
    )
  }

  return (
    <>
      <nav className="app-rail" aria-label="主菜单">
        <div className="rail-list">{topSections.map(renderSection)}</div>
        <div className="rail-bottom">
          {bottomSections.map(renderSection)}
          <AccountButton
            open={menuOpen}
            onOpenChange={(open) => {
              setMenuOpen(open)
              if (open) hideTip()
            }}
            onTip={showTip}
            onHideTip={hideTip}
          />
        </div>
      </nav>
      {tip && !menuOpen && (
        <div className="rail-tip" style={{ top: tip.top }} role="tooltip">
          {tip.label}
        </div>
      )}
    </>
  )
}

interface AccountButtonProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onTip: (label: string) => (event: React.SyntheticEvent<HTMLElement>) => void
  onHideTip: () => void
}

function AccountButton({ open, onOpenChange, onTip, onHideTip }: AccountButtonProps) {
  const navigate = useNavigate()
  const { user, clearAuth } = useAuthStore()
  const [isDark, setIsDark] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const name = user?.username || '管理员'

  useEffect(() => {
    setIsDark(initializeThemeMode() === 'dark')
  }, [])

  // 点菜单外面或按 Esc 收起
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) onOpenChange(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onOpenChange])

  const go = (path: string) => {
    onOpenChange(false)
    navigate(path)
  }

  return (
    <div className="rail-account" ref={wrapRef}>
      <button
        type="button"
        className={cn('rail-btn', open && 'is-active')}
        aria-label="账号"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        onMouseEnter={onTip('账号')}
        onMouseLeave={onHideTip}
        onFocus={onTip('账号')}
        onBlur={onHideTip}
      >
        <span className="rail-avatar">{name.charAt(0).toUpperCase()}</span>
      </button>
      {open && (
        <div className="shell-menu rail-menu" role="menu">
          <div className="shell-menu-head">
            <span className="rail-avatar lg">{name.charAt(0).toUpperCase()}</span>
            <div className="min-w-0">
              <b>{name}</b>
              <small>管理员</small>
            </div>
          </div>
          <button type="button" role="menuitem" onClick={() => go('/personal-settings')}>
            <UserCog />
            个人设置
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => setIsDark(toggleThemeMode() === 'dark')}
          >
            {isDark ? <Sun /> : <Moon />}
            {isDark ? '浅色模式' : '深色模式'}
          </button>
          <div className="shell-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={() => {
              onOpenChange(false)
              clearAuth()
              navigate('/login')
            }}
          >
            <LogOut />
            退出登录
          </button>
        </div>
      )}
    </div>
  )
}
