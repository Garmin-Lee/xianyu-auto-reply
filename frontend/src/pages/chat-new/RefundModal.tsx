/**
 * 同意退款
 *
 * 闲鱼规定主账号同意退款前要本人在支付宝页面验证一次：先显示退款信息，再打开验证页面，
 * 验证通过后才提交。凭证由闲鱼校验，没验证过的提交会被拒绝。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { agreeRefund, startRefundVerify, type WorkbenchOrder } from '@/api/chatWorkbench'
import { cn } from '@/utils/cn'

interface RefundModalProps {
  accountId: string
  buyerName: string
  order: Pick<WorkbenchOrder, 'orderNo' | 'cardState' | 'refund'>
  onClose: () => void
  onDone: (message: string) => void
  onError: (message: string) => void
}

export function RefundModal({ accountId, buyerName, order, onClose, onDone, onError }: RefundModalProps) {
  const [verify, setVerify] = useState<{ refundId: string; verifyUrl: string; token: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [frameHeight, setFrameHeight] = useState(320)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const submittedRef = useRef(false)

  const start = async () => {
    setBusy(true)
    try {
      setVerify(await startRefundVerify(accountId, order.orderNo))
    } catch (e) {
      onError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  const submit = useCallback(async () => {
    if (!verify || submittedRef.current) return
    submittedRef.current = true
    setBusy(true)
    try {
      onDone(await agreeRefund(accountId, order.orderNo, verify.refundId, verify.token))
    } catch (e) {
      submittedRef.current = false
      onError(e instanceof Error ? e.message : '退款失败')
      setBusy(false)
    }
  }, [accountId, onDone, onError, order.orderNo, verify])

  // 支付宝验证页面嵌在弹窗里，验证结果通过 postMessage 发回来
  useEffect(() => {
    if (!verify) return
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return
      let data = event.data
      try {
        if (typeof data === 'string') data = JSON.parse(data)
      } catch {
        return
      }
      if (data?.type === 'UPDATE_HEIGHT' && Number(data.msg) > 0) setFrameHeight(Number(data.msg))
      if (data?.type === 'verify' && String(data.result?.code) === '1000') void submit()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [submit, verify])

  const refund = order.refund
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className={cn('cx-modal cx-refund', verify && 'is-wide')} role="dialog" aria-label="同意退款">
        <header>
          <h3>同意退款</h3>
          <button type="button" onClick={onClose} className="cx-icon-btn is-lg" title="关闭" aria-label="关闭"><X /></button>
        </header>
        <dl className="cx-facts">
          <dt>退给</dt><dd>{buyerName}</dd>
          <dt>金额</dt><dd className="cx-price is-lg">¥{refund?.fee}</dd>
          {refund?.reason && <><dt>原因</dt><dd>{refund.reason}</dd></>}
          {order.cardState && <><dt>卡密</dt><dd>{order.cardState === 'unused' ? '没用过，已禁用' : '已使用'}</dd></>}
        </dl>
        {verify && (
          <iframe ref={frameRef} src={verify.verifyUrl} title="支付宝验证" style={{ height: frameHeight }} />
        )}
        <footer>
          {verify && <a href={verify.verifyUrl} target="_blank" rel="noreferrer" className="cx-btn is-ghost">新窗口打开验证</a>}
          <button type="button" onClick={onClose} className="cx-btn">取消</button>
          <button type="button" onClick={verify ? submit : start} disabled={busy} className="cx-btn is-primary">
            {busy && <Loader2 className="animate-spin" />}
            {verify ? '已验证，确认退款' : '去验证'}
          </button>
        </footer>
      </div>
    </div>
  )
}
