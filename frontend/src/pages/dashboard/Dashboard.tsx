/** 仪表盘（单管理员版）：今日概览 + 订单/账号明细 + 订单金额趋势。 */
import { useAuthStore } from '@/store/authStore'
import { OrderAmountChart } from '@/components/common/OrderAmountChart'
import { RefreshButton } from '@/components/common/RefreshButton'
import { AdminDashboardStats } from './AdminDashboardStats'
import { useDashboardStats } from './useDashboardStats'

export function Dashboard() {
  const { isAuthenticated, token, _hasHydrated, user } = useAuthStore()
  if (!_hasHydrated || !isAuthenticated || !token || user?.user_id == null) return null
  return <DashboardContent key={`${user.user_id}:${user.is_admin}`} userId={user.user_id} token={token} />
}

function DashboardContent({ userId, token }: { userId: number; token: string }) {
  const { adminSections, trend, loading, statsLoading, errors, blocked, checking, refresh } = useDashboardStats(userId, token, true)
  const today = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })

  return (
    <div className="space-y-4">
      <div className="page-header">
        <h1 className="page-title">仪表盘</h1>
        <p className="page-description">{today}</p>
      </div>

      {blocked ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm text-red-600 dark:text-red-400">当前统计权限不可用，请重新核验</p>
          <RefreshButton label="重新核验权限" loading={checking} onRefresh={() => refresh()} />
        </div>
      ) : (
        <>
          <AdminDashboardStats data={adminSections} loading={loading} errors={errors} refreshing={statsLoading} onRefresh={() => refresh('stats')} />
          <div className="space-y-2">
            <OrderAmountChart data={trend} loading={loading.trend} onRefresh={() => refresh('trend')} />
            {errors.trend && <p role="status" className="text-sm text-red-600 dark:text-red-400">{errors.trend}</p>}
          </div>
        </>
      )}
    </div>
  )
}
