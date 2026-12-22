/** 右上角的异常提醒：账号收不到闲鱼消息、付了款的订单没有自动发货、用过卡密的退款快要自动退。半分钟查一次，恢复后自动消失。 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, X } from 'lucide-react'
import { getAlerts, type SystemAlert } from '@/api/alerts'

const POLL_MS = 30_000
const ALERT_PAGES: Record<SystemAlert['kind'], string> = { account: '/accounts', order: '/orders', refund: '/refunds' }

export function AlertCenter() {
  const navigate = useNavigate()
  const [alerts, setAlerts] = useState<SystemAlert[]>([])
  const [dismissed, setDismissed] = useState<string[]>([])

  useEffect(() => {
    let cancelled = false
    const load = () => {
      if (document.hidden) return
      getAlerts().then((list) => {
        if (cancelled) return
        setAlerts(list)
        // 恢复过的下次再出问题还要提醒
        setDismissed((prev) => prev.filter((id) => list.some((a) => a.id === id)))
      }).catch(() => {})
    }
    load()
    const timer = window.setInterval(load, POLL_MS)
    document.addEventListener('visibilitychange', load)
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', load) }
  }, [])

  const visible = alerts.filter((a) => !dismissed.includes(a.id))
  if (visible.length === 0) return null
  return (
    <div className="alert-center" role="alert">
      {visible.slice(0, 3).map((alert) => (
        <div key={alert.id} className="alert-item">
          <button type="button" className="alert-body" onClick={() => navigate(ALERT_PAGES[alert.kind])}>
            <AlertTriangle />
            <span><b>{alert.title}</b><small>{alert.detail}</small></span>
          </button>
          <button type="button" className="alert-close" aria-label="关闭" title="关闭" onClick={() => setDismissed((prev) => [...prev, alert.id])}><X /></button>
        </div>
      ))}
      {visible.length > 3 && <p className="alert-more">还有 {visible.length - 3} 条</p>}
    </div>
  )
}
