/**
 * 主布局（参照「不背公式」的界面布局）：
 * - 电脑（≥768px）：最左边是图标加名称的左栏；分区里有多页时第二栏是目录；
 *   右边一整块圆角「纸」放正文，和左栏交界处没有实线，只有一圈很淡的阴影。
 * - 手机：底部毛玻璃标签栏 +「更多」，分区里有多页时正文顶上一行切换按钮。
 * 没有顶栏，也没有打开记录的标签栏，要开什么页面从左边点。
 */
import React, { Suspense, useCallback, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Toast } from '@/components/common/Toast'
import { PageLoading } from '@/components/common/Loading'
import { cn } from '@/utils/cn'
import { AlertCenter } from './AlertCenter'
import { AppRail } from './AppRail'
import { CatalogPanel } from './CatalogPanel'
import { MobileSectionTabs, MobileTabBar } from './MobileNav'
import { useRailNav } from './useRailNav'

// 懒加载 ChatNew，由 MainLayout 直接管理生命周期以实现 KeepAlive
const ChatNew = React.lazy(() => import('@/pages/chat-new/ChatNew').then(m => ({ default: m.ChatNew })))

const FOLD_KEY = 'xy-catalog-fold'

export function MainLayout() {
  const location = useLocation()
  const isChatNew = location.pathname === '/online-chat-new'
  // 首次访问后始终挂载，切换菜单时仅隐藏不卸载
  const [chatNewMounted, setChatNewMounted] = useState(false)
  const { sections, current } = useRailNav()
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLD_KEY) === '1')

  // 旧版本留下的标签栏记录、侧边栏状态不再使用
  useEffect(() => {
    localStorage.removeItem('tabs-storage')
  }, [])

  useEffect(() => {
    if (isChatNew && !chatNewMounted) setChatNewMounted(true)
  }, [isChatNew, chatNewMounted])

  const toggleFold = useCallback(() => {
    setFolded((prev) => {
      const next = !prev
      try {
        localStorage.setItem(FOLD_KEY, next ? '1' : '0')
      } catch {
        // 本地存储不可用时只在本次生效
      }
      return next
    })
  }, [])

  const section = current?.section
  const hasCatalog = Boolean(section && section.items.length > 1)

  return (
    <div className={cn('app-shell', hasCatalog && 'has-catalog', hasCatalog && folded && 'is-folded')}>
      <AppRail sections={sections} activeKey={section?.key} />
      {hasCatalog && section && (
        <CatalogPanel section={section} activeItem={current?.item} folded={folded} onToggle={toggleFold} />
      )}

      <main className={cn('app-main', isChatNew && 'is-flush')}>
        {section && <MobileSectionTabs section={section} activeItem={current?.item} />}
        {/* 其他页面通过 Outlet 渲染，ChatNew 活跃时隐藏 */}
        <div style={{ display: isChatNew ? 'none' : undefined }}>
          {/* 路由级 Suspense：懒加载页面首次加载时只替换内容区，避免整个布局卸载重建 */}
          <Suspense fallback={<PageLoading />}>
            <Outlet />
          </Suspense>
        </div>
        {/* ChatNew KeepAlive：首次访问后始终挂载，切换菜单时仅隐藏 */}
        {chatNewMounted && (
          <div style={{ display: isChatNew ? undefined : 'none' }}>
            <Suspense fallback={<PageLoading />}>
              <ChatNew />
            </Suspense>
          </div>
        )}
      </main>

      <MobileTabBar sections={sections} activeItem={current?.item} />

      <AlertCenter />

      {/* Toast notifications */}
      <Toast />
    </div>
  )
}
