/**
 * 电脑左栏（参照「不背公式」电脑端 / ChatGPT 的样式）：
 * 每个分区一行，图标右边是名称，高 40px、圆角 10px，选中的灰底、颜色加深。
 * 底部是「设置」和头像（账号菜单）。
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

export function AppRail({ sections, activeKey }: AppRailProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const topSections = sections.filter((s) => !s.bottom)
  const bottomSections = sections.filter((s) => s.bottom)

  const renderSection = (section: RailSection) => {
    const Icon = section.icon
    const active = section.key === activeKey
    return (
      <Link
        key={section.key}
        to={sectionEntryPath(section)}
        aria-current={active ? 'page' : undefined}
        className={cn('rail-btn', active && 'is-active')}
      >
        <Icon className="rail-icon" strokeWidth={active ? 2 : 1.75} />
        <span className="rail-label">{section.label}</span>
      </Link>
    )
  }

  return (
    <nav className="app-rail" aria-label="主菜单">
      <div className="rail-list">{topSections.map(renderSection)}</div>
      <div className="rail-bottom">
        {bottomSections.map(renderSection)}
        <AccountButton open={menuOpen} onOpenChange={setMenuOpen} />
      </div>
    </nav>
  )
}

interface AccountButtonProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function AccountButton({ open, onOpenChange }: AccountButtonProps) {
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
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        <span className="rail-avatar">{name.charAt(0).toUpperCase()}</span>
        <span className="rail-label">{name}</span>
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
