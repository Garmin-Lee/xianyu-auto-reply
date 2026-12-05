/**
 * 第二栏目录（参照「不背公式」电脑端）：分区里有多页时常驻在左栏右边，
 * 标题是分区名，下面一行一页（选中的灰底），分组用灰色小标题；
 * 右上角一个侧栏图标按钮可以收起，收起后按钮挪到正文左上角，记在本机。
 */
import { NavLink } from 'react-router-dom'
import { PanelLeft } from 'lucide-react'
import type { NavItem, RailSection } from '@/config/navigation'
import { cn } from '@/utils/cn'

interface CatalogPanelProps {
  section: RailSection
  activeItem?: NavItem
  folded: boolean
  onToggle: () => void
}

export function CatalogPanel({ section, activeItem, folded, onToggle }: CatalogPanelProps) {
  return (
    <>
      {!folded && (
        <aside className="catalog-panel" aria-label={`${section.label}目录`}>
          <div className="catalog-title">{section.label}</div>
          <div className="catalog-scroll">
            {section.groups.map((group, index) => (
              <div key={group.label || index} className="catalog-group">
                {group.label && <div className="catalog-group-label">{group.label}</div>}
                {group.items.map((item) => {
                  const Icon = item.icon
                  return (
                    <NavLink
                      key={item.key}
                      to={item.path}
                      className={cn('catalog-link', activeItem?.key === item.key && 'is-active')}
                      aria-current={activeItem?.key === item.key ? 'page' : undefined}
                    >
                      <Icon className="catalog-link-icon" />
                      <span>{item.label}</span>
                    </NavLink>
                  )
                })}
              </div>
            ))}
          </div>
        </aside>
      )}
      <button
        type="button"
        className={cn('catalog-toggle', folded && 'is-folded')}
        onClick={onToggle}
        aria-label={folded ? `展开${section.label}目录` : `收起${section.label}目录`}
        aria-expanded={!folded}
      >
        <PanelLeft />
        <span className="catalog-toggle-tip">{folded ? `展开${section.label}目录` : `收起${section.label}目录`}</span>
      </button>
    </>
  )
}
