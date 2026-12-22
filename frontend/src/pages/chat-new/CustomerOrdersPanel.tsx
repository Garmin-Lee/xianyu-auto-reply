/**
 * 在线聊天工作台 - 右侧客户订单面板
 *
 * 展示当前会话对方买家的近期订单，并提供查看详情、取消订单、无物流发货、发卡发货等操作。
 * 仅负责渲染与回调透传，数据与业务逻辑由父组件 ChatNew 维护。
 */
import { Loader2, RefreshCw } from 'lucide-react'
import type { CustomerOrder } from '@/api/chatNew'
import { cn } from '@/utils/cn'
import { CANCELLABLE_STATUSES, SHIPPABLE_STATUSES, getOrderStatusMeta } from './orderStatus'

interface CustomerOrdersPanelProps {
  /** 客户订单列表 */
  orders: CustomerOrder[]
  /** 订单列表加载中 */
  loading: boolean
  /** 正在发卡发货的订单号 */
  deliveringOrderNo: string
  /** 正在无物流发货的订单号 */
  confirmingOrderNo: string
  /** 正在取消的订单号 */
  cancellingOrderNo: string
  /** 订单详情加载中 */
  loadingOrderDetail: boolean
  /** 同步并刷新订单 */
  onSync: () => void
  /** 查看订单详情 */
  onViewDetail: (orderNo: string) => void
  /** 取消订单 */
  onCancel: (orderNo: string) => void
  /** 无物流发货 */
  onNoLogistics: (orderNo: string) => void
  /** 发卡发货 */
  onDeliver: (orderNo: string) => void
}

export function CustomerOrdersPanel({
  orders,
  loading,
  deliveringOrderNo,
  confirmingOrderNo,
  cancellingOrderNo,
  loadingOrderDetail,
  onSync,
  onViewDetail,
  onCancel,
  onNoLogistics,
  onDeliver,
}: CustomerOrdersPanelProps) {
  const anyActionRunning = !!deliveringOrderNo || !!confirmingOrderNo
  return (
    <section className="cx-orders">
      <div className="cx-group-head">
        <span>客户订单{orders.length > 0 && <i>{orders.length}</i>}</span>
        <button type="button" onClick={onSync} disabled={loading} className="cx-icon-btn" title="同步订单" aria-label="同步订单">
          <RefreshCw className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      <div className="cx-list">
        {loading && orders.length === 0 ? (
          <div className="cx-empty"><Loader2 className="cx-spin" /></div>
        ) : orders.length === 0 ? (
          <p className="cx-empty">暂无订单</p>
        ) : orders.map((order) => {
          const status = getOrderStatusMeta(order.status)
          const shippable = SHIPPABLE_STATUSES.includes(order.status)
          return (
            <article key={order.order_no} className="cx-order">
              <h4>{order.item_title}</h4>
              <div className="cx-order-line">
                <span>¥{order.amount || '--'} × {order.quantity}</span>
                <span className={cn('cx-tag', status.className)}>{status.label}</span>
              </div>
              <div className="cx-order-no" title={order.order_no}>{order.order_no}</div>
              {order.delivery_fail_reason && <div className="cx-order-fail">{order.delivery_fail_reason}</div>}
              <div className="cx-actions">
                {shippable && (
                  <button type="button" onClick={() => onNoLogistics(order.order_no)} disabled={anyActionRunning} className="cx-btn is-primary">
                    {confirmingOrderNo === order.order_no && <Loader2 className="animate-spin" />}
                    无物流发货
                  </button>
                )}
                {shippable && (
                  <button type="button" onClick={() => onDeliver(order.order_no)} disabled={anyActionRunning || order.card_only_delivered} className="cx-btn">
                    {deliveringOrderNo === order.order_no && <Loader2 className="animate-spin" />}
                    {order.card_only_delivered ? '卡券已发送' : '发卡发货'}
                  </button>
                )}
                <button type="button" onClick={() => onViewDetail(order.order_no)} disabled={loadingOrderDetail} className="cx-btn">
                  订单详情
                </button>
                {CANCELLABLE_STATUSES.includes(order.status) && (
                  <button type="button" onClick={() => onCancel(order.order_no)} disabled={!!cancellingOrderNo || anyActionRunning} className="cx-btn is-danger">
                    {cancellingOrderNo === order.order_no && <Loader2 className="animate-spin" />}
                    取消订单
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
