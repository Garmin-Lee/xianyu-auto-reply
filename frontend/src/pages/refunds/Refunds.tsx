/** 退款处理：所有账号还没处理完的退款，标出卡密用没用过、还剩多久闲鱼自动退。 */
import { useCallback, useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { getRefunds, type PendingRefund } from '@/api/refunds'
import { RefundModal } from '@/pages/chat-new/RefundModal'
import { useUIStore } from '@/store/uiStore'
import { cn } from '@/utils/cn'
import '@/pages/chat-new/chatNew.css'
import './refunds.css'

const CARD_STATES = [
  { key: 'used', label: '用过', tag: '卡密已使用' },
  { key: 'unused', label: '没用过', tag: '卡密没用过，已禁用' },
  { key: '', label: '不确定', tag: '卡密状态不清楚' },
] as const
const WARN_MINUTES = 24 * 60

const minutesLeft = (deadline: string) => Math.floor((new Date(deadline.replace(' ', 'T')).getTime() - Date.now()) / 60_000)
const leftText = (minutes: number) => {
  if (minutes <= 0) return '即将自动退款'
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60)]
  const time = days ? `${days} 天 ${hours} 小时` : hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`
  return `${time}后自动退款`
}

export function Refunds() {
  const { addToast } = useUIStore()
  const [refunds, setRefunds] = useState<PendingRefund[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<string>('all')
  const [agreeing, setAgreeing] = useState<PendingRefund | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await getRefunds()
      setRefunds(data.refunds)
      setErrors(data.errors)
    } catch (e) {
      addToast({ message: e instanceof Error ? e.message : '查询退款列表失败', type: 'error' })
    } finally {
      setLoading(false)
    }
  }, [addToast])

  useEffect(() => { void load() }, [load])

  const count = (key: string) => refunds.filter((r) => r.cardState === key).length
  const tabs = [
    { key: 'all', label: '全部', count: refunds.length },
    ...CARD_STATES.map((s) => ({ key: s.key as string, label: s.label, count: count(s.key) })).filter((t) => t.key || t.count),
  ]
  const active = tabs.some((t) => t.key === filter) ? filter : 'all'
  const visible = active === 'all' ? refunds : refunds.filter((r) => r.cardState === active)

  return (
    <div className="rf-page">
      <div className="page-header flex-between">
        <h1 className="page-title">退款处理</h1>
        <button type="button" className="btn-ios-secondary" onClick={load} disabled={loading}>
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />刷新
        </button>
      </div>

      <div className="rf-tabs">
        {tabs.map((t) => (
          <button key={t.key} type="button" className={cn(active === t.key && 'is-active')} onClick={() => setFilter(t.key)}>
            {t.label}{t.count > 0 && <span>{t.count}</span>}
          </button>
        ))}
      </div>

      {errors.map((error) => <p key={error} className="rf-error">{error}</p>)}

      <div className="rf-list">
        {visible.map((r) => <RefundCard key={r.refundId} refund={r} onAgree={() => setAgreeing(r)} />)}
        {loading && !refunds.length && <div className="rf-empty"><Loader2 className="h-5 w-5 animate-spin" /></div>}
        {!loading && !visible.length && <p className="rf-empty">没有待处理的退款</p>}
      </div>

      {agreeing && (
        <RefundModal
          accountId={agreeing.accountId}
          buyerName={agreeing.buyerName}
          order={{ orderNo: agreeing.orderNo, cardState: agreeing.cardState, refund: agreeing }}
          onClose={() => setAgreeing(null)}
          onError={(message) => addToast({ message, type: 'error' })}
          onDone={(message) => {
            const { refundId } = agreeing
            setAgreeing(null)
            setRefunds((prev) => prev.filter((r) => r.refundId !== refundId))
            addToast({ message, type: 'success' })
          }}
        />
      )}
    </div>
  )
}

function RefundCard({ refund: r, onAgree }: { refund: PendingRefund; onAgree: () => void }) {
  const left = r.deadline ? minutesLeft(r.deadline) : null
  const state = CARD_STATES.find((s) => s.key === r.cardState)!
  // 没用过的卡密已经禁用，到期自动退没有损失，不用标红催
  const urgent = left !== null && left <= WARN_MINUTES && r.cardState !== 'unused'
  return (
    <article className="rf-card">
      <header>
        <span className="rf-account">{r.accountAvatar && <img src={r.accountAvatar} alt="" />}{r.accountName}</span>
        <span className={cn('rf-left', urgent && 'is-urgent')}>{left !== null ? leftText(left) : r.statusDesc || r.status}</span>
      </header>
      <div className="rf-goods">
        {r.pic && <img src={r.pic} alt="" />}
        <div>
          <b>{r.title}</b>
          {r.spec && <span>{r.spec}</span>}
          <span className={cn('rf-card-state', r.cardState === 'used' && 'is-used', r.cardState === 'unused' && 'is-unused')}>{state.tag}</span>
        </div>
        <strong>¥{r.fee}</strong>
      </div>
      <dl>
        <dt>买家</dt><dd>{r.buyerName}</dd>
        <dt>原因</dt><dd>{r.reason || '未填写'}</dd>
        <dt>申请时间</dt><dd>{r.createTime}</dd>
        <dt>订单号</dt><dd>{r.orderNo}</dd>
      </dl>
      {(r.canAgree || r.rejectUrl) && (
        <footer>
          {r.rejectUrl && <a className="btn-ios-secondary" href={r.rejectUrl} target="_blank" rel="noreferrer">去工作台拒绝</a>}
          {r.canAgree && <button type="button" className="btn-ios-primary" onClick={onAgree}>同意退款</button>}
        </footer>
      )}
    </article>
  )
}
