/**
 * 仪表盘统计（单管理员版）。
 *
 * 布局：顶部 4 个今日关键指标 → 下方「订单」「账号与规则」两块明细。
 * 每组统计独立加载 / 失败，刷新中保留上次真实值，遮罩只盖住对应指标。
 */
import type { ComponentType } from 'react'
import {
  CircleDollarSign, Loader2, MessageSquare, PackageCheck, ShoppingCart, Users, Wifi,
} from 'lucide-react'
import type { AdminDashboardResults, AdminDashboardSection } from '@/api/dashboard'
import { RefreshButton } from '@/components/common/RefreshButton'
import type { DashboardErrors, DashboardLoading } from './useDashboardStats'

interface Props {
  data: AdminDashboardResults
  loading: DashboardLoading
  errors: DashboardErrors
  refreshing: boolean
  onRefresh: () => void
}

type IconType = ComponentType<{ className?: string }>

const formatValue = (value: number | null | undefined, format?: 'amount') => {
  if (value == null) return '-'
  return format === 'amount' ? `¥${value.toFixed(2)}` : value.toLocaleString('zh-CN')
}

function LoadingMask({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <div className="absolute inset-0 rounded-[inherit] bg-white/70 dark:bg-slate-900/70 flex items-center justify-center">
      <Loader2 className="w-5 h-5 motion-safe:animate-spin text-slate-500 dark:text-slate-300" aria-hidden="true" />
    </div>
  )
}

/** 顶部关键指标卡：图标 + 大数字 + 副信息。 */
function KpiCard({ icon: Icon, label, value, hint, accent, loading }: {
  icon: IconType
  label: string
  value: string
  hint?: string
  accent?: boolean
  loading: boolean
}) {
  return (
    <div
      className={`relative min-w-0 rounded-xl border p-4 ${accent
        ? 'border-[rgb(var(--theme-primary-300))] bg-[rgb(var(--theme-primary-50))] dark:border-[rgb(var(--theme-primary-800))] dark:bg-[rgb(var(--theme-primary-900)/0.35)]'
        : 'border-slate-100 bg-white dark:border-slate-700 dark:bg-slate-800'}`}
      aria-busy={loading}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${accent
          ? 'bg-[rgb(var(--theme-primary-500))] text-[rgb(var(--theme-on-primary))]'
          : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'}`}>
          <Icon className="w-4 h-4" />
        </span>
      </div>
      <p className="mt-3 text-2xl sm:text-3xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 [overflow-wrap:anywhere]">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">{hint}</p>}
      <LoadingMask show={loading} />
    </div>
  )
}

interface DetailItem {
  section: AdminDashboardSection
  label: string
  value: number | null | undefined
}

/** 明细面板：一组小指标，2~3 列紧凑排布。 */
function DetailPanel({ icon: Icon, title, items, loading }: {
  icon: IconType
  title: string
  items: DetailItem[]
  loading: DashboardLoading
}) {
  return (
    <div className="rounded-xl border border-slate-100 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
        <Icon className="w-4 h-4 text-[rgb(var(--theme-primary-text))]" />{title}
      </h3>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {items.map(item => (
          <div key={item.label} className="relative rounded-lg bg-slate-50 px-3 py-2.5 dark:bg-slate-900/40" aria-busy={loading[item.section]}>
            <p className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatValue(item.value)}</p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
            <LoadingMask show={loading[item.section]} />
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdminDashboardStats({ data, loading, errors, refreshing, onRefresh }: Props) {
  const todayOrders = data['today-orders']
  const replies = data.replies
  const accounts = data.accounts
  const online = data.online?.online_cookies

  const kpis = [
    {
      icon: ShoppingCart, label: '今日订单', accent: true, loading: loading['today-orders'],
      value: formatValue(todayOrders?.today_orders),
      hint: todayOrders ? `已发货 ${todayOrders.today_shipped} · 待处理 ${todayOrders.today_pending}` : undefined,
    },
    {
      icon: CircleDollarSign, label: '今日成交额', loading: loading['today-orders'],
      value: formatValue(todayOrders?.today_amount, 'amount'),
    },
    {
      icon: MessageSquare, label: '今日回复', loading: loading.replies,
      value: formatValue(replies?.today_reply_count),
      hint: replies ? `昨日 ${replies.yesterday_reply_count}` : undefined,
    },
    {
      icon: Wifi, label: '在线账号', loading: loading.online || loading.accounts,
      value: online == null ? '-' : `${online}${accounts ? ` / ${accounts.total_cookies}` : ''}`,
      hint: accounts ? `启用 ${accounts.active_cookies} 个` : undefined,
    },
  ]

  const orderItems: DetailItem[] = [
    { section: 'today-orders', label: '今日已发货', value: todayOrders?.today_shipped },
    { section: 'today-orders', label: '今日待处理', value: todayOrders?.today_pending },
    { section: 'effective-orders', label: '有效订单', value: data['effective-orders']?.total_orders },
    { section: 'all-orders', label: '全部订单', value: data['all-orders']?.all_orders },
    { section: 'replies', label: '昨日回复', value: replies?.yesterday_reply_count },
    { section: 'accounts', label: '今日新增账号', value: accounts?.today_accounts },
  ]
  const accountItems: DetailItem[] = [
    { section: 'accounts', label: '总账号', value: accounts?.total_cookies },
    { section: 'accounts', label: '启用账号', value: accounts?.active_cookies },
    { section: 'accounts', label: '已配置密码', value: accounts?.password_configured },
    { section: 'cards', label: '卡券', value: data.cards?.total_cards },
    { section: 'keywords', label: '关键词', value: data.keywords?.total_keywords },
    { section: 'keywords', label: '启用关键词', value: data.keywords?.active_keywords },
  ]

  const failed = Object.entries(errors).filter(([section, message]) => message && section !== 'trend' && section !== 'account')

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">今日概览</h2>
        <RefreshButton label="刷新统计" loading={refreshing} onRefresh={onRefresh} />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map(kpi => <KpiCard key={kpi.label} {...kpi} />)}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <DetailPanel icon={PackageCheck} title="订单与回复" items={orderItems} loading={loading} />
        <DetailPanel icon={Users} title="账号与规则" items={accountItems} loading={loading} />
      </div>

      {failed.length > 0 && (
        <div role="status" className="space-y-1 text-sm text-red-600 dark:text-red-400 break-words">
          {failed.map(([section, message]) => <p key={section}>{message}</p>)}
        </div>
      )}
    </section>
  )
}

