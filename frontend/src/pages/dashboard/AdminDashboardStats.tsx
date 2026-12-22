/**
 * 仪表盘统计（单管理员版）。
 *
 * 布局：顶部 4 个今日指标（订单、成交额按账号分开列出）→ 下方「订单与回复」「账号与规则」两块明细。
 * 每组统计独立加载 / 失败，刷新中保留上次真实值，遮罩只盖住对应指标。
 */
import { Loader2 } from 'lucide-react'
import type { AccountTodayOrders, AdminDashboardResults, AdminDashboardSection } from '@/api/dashboard'
import { RefreshButton } from '@/components/common/RefreshButton'
import type { DashboardErrors, DashboardLoading } from './useDashboardStats'

interface Props {
  data: AdminDashboardResults
  loading: DashboardLoading
  errors: DashboardErrors
  refreshing: boolean
  onRefresh: () => void
}

const formatValue = (value: number | null | undefined, format?: 'amount') => {
  if (value == null) return '-'
  return format === 'amount' ? `¥${value.toFixed(2)}` : value.toLocaleString('zh-CN')
}

function LoadingMask({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <div className="absolute inset-0 flex items-center justify-center rounded-[inherit] bg-white/60 dark:bg-slate-900/60">
      <Loader2 className="h-5 w-5 text-slate-500 motion-safe:animate-spin dark:text-slate-300" aria-hidden="true" />
    </div>
  )
}

/** 指标卡下半部分：每个账号一行，头像 + 名字 + 数值。 */
function AccountRows({ rows, format }: { rows: { account: AccountTodayOrders; value: number }[]; format?: 'amount' }) {
  return (
    <ul className="mt-3 space-y-2 border-t border-[color:var(--hair)] pt-3">
      {rows.map(({ account, value }) => (
        <li key={account.account_id || account.name} className="flex min-w-0 items-center gap-2 text-sm">
          {account.avatar
            ? <img src={account.avatar} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover" />
            : <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[10px] text-slate-600 dark:bg-slate-700 dark:text-slate-300">{account.name.charAt(0)}</span>}
          <span className="min-w-0 flex-1 truncate text-slate-500 dark:text-slate-400" title={account.name}>{account.name}</span>
          <span className="shrink-0 font-medium tabular-nums text-slate-900 dark:text-slate-100">{formatValue(value, format)}</span>
        </li>
      ))}
    </ul>
  )
}

/** 顶部指标卡：名称 + 大数字 + 副信息，有多个账号时在下面分开列。 */
function KpiCard({ label, value, hint, loading, accounts, format }: {
  label: string
  value: string
  hint?: string
  loading: boolean
  accounts?: { account: AccountTodayOrders; value: number }[]
  format?: 'amount'
}) {
  return (
    <div className="relative min-w-0 rounded-[20px] bg-slate-100/70 p-4 dark:bg-slate-800 sm:p-5" aria-busy={loading}>
      <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900 [overflow-wrap:anywhere] dark:text-slate-100 sm:text-[28px] sm:leading-9">{value}</p>
      <p className="mt-1 min-h-[1rem] truncate text-xs text-slate-500 dark:text-slate-400">{hint}</p>
      {accounts && accounts.length > 1 && <AccountRows rows={accounts} format={format} />}
      <LoadingMask show={loading} />
    </div>
  )
}

interface DetailItem {
  section: AdminDashboardSection
  label: string
  value: number | null | undefined
}

/** 明细面板：一组小指标。 */
function DetailPanel({ title, items, loading }: { title: string; items: DetailItem[]; loading: DashboardLoading }) {
  return (
    <div className="rounded-[20px] bg-slate-100/70 p-4 dark:bg-slate-800 sm:p-5">
      <h3 className="mb-4 text-sm font-medium text-slate-900 dark:text-slate-100">{title}</h3>
      <div className="grid grid-cols-3 gap-x-3 gap-y-5">
        {items.map(item => (
          <div key={item.label} className="relative min-w-0 rounded-lg" aria-busy={loading[item.section]}>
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
  const byAccount = todayOrders?.by_account
  const replies = data.replies
  const accounts = data.accounts
  const online = data.online?.online_cookies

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
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">今日概览</h2>
        <RefreshButton label="刷新统计" loading={refreshing} onRefresh={onRefresh} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="今日订单" loading={loading['today-orders']} value={formatValue(todayOrders?.today_orders)}
          hint={todayOrders ? `已发货 ${todayOrders.today_shipped} · 待处理 ${todayOrders.today_pending}` : undefined}
          accounts={byAccount?.map(account => ({ account, value: account.orders }))}
        />
        <KpiCard
          label="今日成交额" loading={loading['today-orders']} value={formatValue(todayOrders?.today_amount, 'amount')} format="amount"
          accounts={byAccount?.map(account => ({ account, value: account.amount }))}
        />
        <KpiCard
          label="今日回复" loading={loading.replies} value={formatValue(replies?.today_reply_count)}
          hint={replies ? `昨日 ${replies.yesterday_reply_count}` : undefined}
        />
        <KpiCard
          label="在线账号" loading={loading.online || loading.accounts}
          value={online == null ? '-' : `${online}${accounts ? ` / ${accounts.total_cookies}` : ''}`}
          hint={accounts ? `启用 ${accounts.active_cookies} 个` : undefined}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <DetailPanel title="订单与回复" items={orderItems} loading={loading} />
        <DetailPanel title="账号与规则" items={accountItems} loading={loading} />
      </div>

      {failed.length > 0 && (
        <div role="status" className="space-y-1 break-words text-sm text-red-600 dark:text-red-400">
          {failed.map(([section, message]) => <p key={section}>{message}</p>)}
        </div>
      )}
    </section>
  )
}
