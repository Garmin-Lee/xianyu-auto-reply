/**
 * 右侧「买家信息」：买家卡片、当前宝贝 / 收藏 / 咨询过的宝贝、这个买家的订单
 *
 * 数据来自闲鱼卖家工作台；账号没有开通鱼小铺、拿不到工作台订单时，改用本系统记录的订单。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Copy, Loader2, MoreHorizontal, Pencil, RefreshCw } from 'lucide-react'
import { getCustomerOrders, type Conversation } from '@/api/chatNew'
import {
  getBuyerItems, getOrders, getPanel, remindReceive, saveBuyerRemark, saveOrderMemo,
  type BuyerPanel as PanelData, type WorkbenchItem, type WorkbenchOrder,
} from '@/api/chatWorkbench'
import { cancelOrder, getOrderDetail, manualDelivery, noLogisticsDelivery, type OrderDetail } from '@/api/orders'
import { useUIStore } from '@/store/uiStore'
import { cn } from '@/utils/cn'
import { copyToClipboard } from '@/utils/clipboard'
import { OrderDetailModal } from './OrderDetailModal'
import { RefundModal } from './RefundModal'
import { getOrderStatusMeta } from './orderStatus'

type Confirm = (options: { title?: string; message: string; confirmText?: string; type?: 'warning' | 'danger' | 'info' }) => Promise<boolean>

interface BuyerPanelProps {
  accountId: string
  conv: Conversation
  /** 变化时重新拉订单（收到下单、付款、退款等消息） */
  orderSignal: number
  confirm: Confirm
  onRemark: (cid: string, remark: string) => void
}

const ORDER_TABS = [
  ['ALL', '全部'], ['NOT_PAY', '待付款'], ['NOT_SHIP', '待发货'], ['SHIPPED', '已发货'],
  ['REFUND', '退款中'], ['TRADE_CLOSED', '交易关闭'], ['TRADE_SUCCESS', '交易成功'],
] as const
/** 一行放不下的收进「···」 */
const VISIBLE_ORDER_TABS = 5
const ITEM_TABS = [['current', '当前宝贝'], ['collect', '收藏宝贝'], ['chat', '咨询过的宝贝']] as const

type OrderTab = (typeof ORDER_TABS)[number][0]

const errorText = (e: unknown) => (e instanceof Error && e.message) || '操作失败'
const itemUrl = (itemId: string) => `https://www.goofish.com/item?id=${itemId}`

export function BuyerPanel({ accountId, conv, orderSignal, confirm, onRemark }: BuyerPanelProps) {
  const { addToast } = useUIStore()
  const [panel, setPanel] = useState<PanelData | null>(null)
  const cid = conv.cid

  // 连着点几个会话时，只查最后停下来的那个
  useEffect(() => {
    let cancelled = false
    setPanel(null)
    const timer = window.setTimeout(() => {
      getPanel(accountId, cid, conv.itemId || '')
        .then((data) => { if (!cancelled) setPanel(data) })
        .catch((e) => { if (!cancelled) addToast({ message: errorText(e), type: 'error' }) })
    }, 250)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [accountId, cid, conv.itemId, addToast])

  const saveRemark = async (text: string) => {
    addToast({ message: await saveBuyerRemark(accountId, cid, text), type: 'success' })
    onRemark(cid, text)
  }

  const buyer = panel?.buyer
  const facts = [
    buyer?.location, buyer?.lastVisit, buyer?.goodRatio && `好评率${buyer.goodRatio}%`,
  ].filter(Boolean)

  return (
    <div className="cx-scroll">
      <section className="cx-buyer">
        <div className="cx-buyer-head">
          {(buyer?.avatar || conv.otherUserAvatar) && <img src={buyer?.avatar || conv.otherUserAvatar} alt="" />}
          <b>{buyer?.name || conv.otherUserName || conv.otherUserId}</b>
          <InlineEdit key={cid} value={conv.buyerRemark || ''} placeholder="添加备注" onSave={saveRemark} />
        </div>
        {buyer && (
          <>
            <p className="cx-buyer-facts">
              {buyer.credit && <em>{buyer.credit}</em>}
              {facts.map((fact) => <span key={String(fact)}>{fact}</span>)}
            </p>
            <p className="cx-note">
              {buyer.orderCount
                ? <>老客，买过 <b>{buyer.orderCount}</b> 单，共 <b>¥{buyer.payAmount}</b></>
                : <><b>新客</b>，暂无本店消费</>}
            </p>
          </>
        )}
        {!panel && <div className="cx-empty"><Loader2 className="cx-spin" /></div>}
      </section>

      <ItemSection key={`item-${accountId}-${cid}`} accountId={accountId} conv={conv} current={panel?.item || null} />
      <OrderSection
        key={`order-${accountId}-${cid}`}
        accountId={accountId}
        conv={conv}
        orderSignal={orderSignal}
        confirm={confirm}
      />
    </div>
  )
}

/** 一行文字 + 铅笔，点一下变成输入框，回车保存 */
function InlineEdit({ value, placeholder, onSave }: { value: string; placeholder: string; onSave: (text: string) => Promise<void> }) {
  const { addToast } = useUIStore()
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (draft === null || saving) return
    if (draft.trim() === value) { setDraft(null); return }
    setSaving(true)
    try {
      await onSave(draft.trim())
      setDraft(null)
    } catch (e) {
      addToast({ message: errorText(e), type: 'error' })
    } finally {
      setSaving(false)
    }
  }

  if (draft === null) {
    return (
      <button type="button" className="cx-edit" onClick={() => setDraft(value)} title={value || placeholder}>
        <span>{value || placeholder}</span><Pencil />
      </button>
    )
  }
  return (
    <input
      className="cx-edit-input"
      autoFocus
      maxLength={50}
      value={draft}
      disabled={saving}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) void save()
        if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

function Tabs<T extends string>({ items, value, onChange }: {
  items: ReadonlyArray<readonly [T, string]>
  value: T
  onChange: (key: T) => void
}) {
  return (
    <div className="cx-line-tabs" role="tablist">
      {items.map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} className={cn(value === key && 'is-active')} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** 订单标签：前几个直接显示，其余在「···」里；选中「···」里的就把它放到最后一个位置 */
function OrderTabs({ value, onChange }: { value: OrderTab; onChange: (key: OrderTab) => void }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const first = ORDER_TABS.slice(0, VISIBLE_ORDER_TABS)
  const picked = ORDER_TABS.slice(VISIBLE_ORDER_TABS).find(([key]) => key === value)
  const visible = picked ? [...first.slice(0, -1), picked] : first
  const rest = ORDER_TABS.filter((tab) => !visible.includes(tab))
  return (
    <>
      <Tabs items={visible} value={value} onChange={onChange} />
      <div className="cx-menu-wrap" ref={wrapRef}>
        <button type="button" className="cx-icon-btn" title="更多" aria-label="更多" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <MoreHorizontal />
        </button>
        {open && (
          <div className="cx-menu" role="menu">
            {rest.map(([key, label]) => (
              <button key={key} type="button" role="menuitem" onClick={() => { setOpen(false); onChange(key) }}>{label}</button>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

function ItemSection({ accountId, conv, current }: { accountId: string; conv: Conversation; current: PanelData['item'] }) {
  const { addToast } = useUIStore()
  const [tab, setTab] = useState<(typeof ITEM_TABS)[number][0]>('current')
  const [lists, setLists] = useState<Partial<Record<'collect' | 'chat', WorkbenchItem[]>>>({})

  useEffect(() => {
    if (tab === 'current' || lists[tab]) return
    getBuyerItems(accountId, conv.cid, tab)
      .then((items) => setLists((prev) => ({ ...prev, [tab]: items })))
      .catch((e) => {
        setLists((prev) => ({ ...prev, [tab]: [] }))
        addToast({ message: errorText(e), type: 'error' })
      })
  }, [accountId, addToast, conv.cid, lists, tab])

  let body: ReactNode
  if (tab === 'current') {
    const itemId = current?.itemId || conv.itemId
    const pic = current?.pic || conv.itemPic
    body = itemId ? (
      <a className="cx-item" href={itemUrl(itemId)} target="_blank" rel="noreferrer">
        <span className="cx-item-pic">
          {pic && <img src={pic} alt="" />}
          {current?.status && <i>{current.status}</i>}
        </span>
        <span className="cx-item-text">
          <span className="cx-item-title">{conv.itemTitle}</span>
          {current && (
            <span className="cx-item-stats">
              <span>曝光 {current.exposure ?? '--'}</span><span>浏览 {current.views ?? '--'}</span><span>想要 {current.wants ?? '--'}</span>
            </span>
          )}
          {current?.price && <span className="cx-price is-lg">¥{current.price}</span>}
        </span>
      </a>
    ) : <p className="cx-empty">暂无宝贝</p>
  } else {
    const items = lists[tab]
    body = !items ? <div className="cx-empty"><Loader2 className="cx-spin" /></div>
      : items.length === 0 ? <p className="cx-empty">暂无宝贝</p>
        : (
          <div className="cx-thumbs">
            {items.map((item) => (
              <a key={item.itemId} href={itemUrl(item.itemId)} target="_blank" rel="noreferrer" title={item.title}>
                <img src={item.pic} alt="" /><span className="cx-price">¥{item.price}</span>
              </a>
            ))}
          </div>
        )
  }
  return (
    <section>
      <Tabs items={ITEM_TABS} value={tab} onChange={setTab} />
      {body}
    </section>
  )
}

/** 拿不到工作台订单时，用本系统记录的订单 */
async function localOrders(accountId: string, conv: Conversation): Promise<WorkbenchOrder[]> {
  const rows = await getCustomerOrders(accountId, conv.otherUserId, conv.cid)
  return rows.map((row) => ({
    orderNo: row.order_no,
    status: getOrderStatusMeta(row.status).label,
    createTime: row.placed_at.replace('T', ' ').slice(0, 19),
    payTime: '', consignTime: '', consignStatus: '', memo: '',
    itemId: row.item_id, title: row.item_title, pic: '', spec: '',
    price: row.amount, total: row.amount, quantity: row.quantity,
    inRefund: row.status === 'refunding', canRemind: false, refund: null,
    deliveryFail: row.delivery_fail_reason, cardOnlyDelivered: row.card_only_delivered, cardState: '',
  }))
}

function OrderSection({ accountId, conv, orderSignal, confirm }: {
  accountId: string
  conv: Conversation
  orderSignal: number
  confirm: Confirm
}) {
  const { addToast } = useUIStore()
  const [tab, setTab] = useState<OrderTab>('ALL')
  const [orders, setOrders] = useState<WorkbenchOrder[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState('') // 正在执行的操作：操作名:订单号
  const [detail, setDetail] = useState<OrderDetail | null>(null)
  const [refunding, setRefunding] = useState<WorkbenchOrder | null>(null)
  const requestRef = useRef(0)

  const load = useCallback(async (nextPage = 1) => {
    const request = ++requestRef.current
    setLoading(true)
    try {
      const res = await getOrders(accountId, conv.cid, tab, nextPage)
        .catch(async (e: Error) => {
          if (nextPage > 1) throw e
          const rows = await localOrders(accountId, conv)
          const label = ORDER_TABS.find(([key]) => key === tab)![1]
          return { orders: tab === 'ALL' ? rows : rows.filter((row) => row.status === label), hasMore: false }
        })
      if (request !== requestRef.current) return
      setOrders((prev) => (nextPage === 1 ? res.orders : [...prev, ...res.orders]))
      setHasMore(res.hasMore)
      setPage(nextPage)
    } catch (e) {
      if (request === requestRef.current) addToast({ message: errorText(e), type: 'error' })
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [accountId, addToast, conv.cid, conv.otherUserId, tab]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, orderSignal ? 900 : 250)
    return () => { window.clearTimeout(timer); requestRef.current += 1 }
  }, [load, orderSignal])

  /** 执行一个订单操作：可先确认，完成后提示并刷新订单 */
  const run = async (name: string, order: WorkbenchOrder, action: () => Promise<string>, ask?: Parameters<Confirm>[0]) => {
    if (running || (ask && !(await confirm(ask)))) return
    setRunning(`${name}:${order.orderNo}`)
    try {
      addToast({ message: await action(), type: 'success' })
      await load()
    } catch (e) {
      addToast({ message: errorText(e), type: 'error' })
    } finally {
      setRunning('')
    }
  }
  const viaApi = (call: Promise<{ success: boolean; message?: string }>, done: string) => call.then((res) => {
    if (!res.success) throw new Error(res.message || '操作失败')
    return res.message || done
  })

  const openDetail = async (order: WorkbenchOrder) => {
    setRunning(`detail:${order.orderNo}`)
    try {
      setDetail((await getOrderDetail(order.orderNo, true)).data)
    } catch (e) {
      addToast({ message: errorText(e), type: 'error' })
    } finally {
      setRunning('')
    }
  }

  return (
    <section>
      <div className="cx-tabs-row">
        <OrderTabs value={tab} onChange={setTab} />
        <button type="button" className="cx-icon-btn" onClick={() => load()} disabled={loading} title="刷新订单" aria-label="刷新订单">
          <RefreshCw className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {loading && orders.length === 0 ? <div className="cx-empty"><Loader2 className="cx-spin" /></div>
        : orders.length === 0 ? <p className="cx-empty">暂无订单</p>
          : orders.map((order) => (
            <OrderCard
              key={order.orderNo}
              order={order}
              running={running}
              onCopy={() => copyToClipboard(order.orderNo).then((ok) => addToast({ message: ok ? '已复制' : '复制失败', type: ok ? 'success' : 'error' }))}
              onDetail={() => openDetail(order)}
              onMemo={async (text) => {
                addToast({ message: await saveOrderMemo(accountId, order.orderNo, text), type: 'success' })
                setOrders((prev) => prev.map((o) => (o.orderNo === order.orderNo ? { ...o, memo: text } : o)))
              }}
              onRemind={() => run('remind', order, () => remindReceive(accountId, order.orderNo))}
              onRefund={() => setRefunding(order)}
              onNoLogistics={() => run('noLogistics', order, () => viaApi(noLogisticsDelivery(order.orderNo), '已发货'), { message: `确认将订单 ${order.orderNo} 标记为无物流发货吗？`, confirmText: '无物流发货' })}
              onDeliver={() => run('deliver', order, () => viaApi(manualDelivery(order.orderNo), '发货成功'), { message: `确认立即发货订单 ${order.orderNo} 吗？`, confirmText: '发货' })}
              onCancel={() => run('cancel', order, () => viaApi(cancelOrder(order.orderNo), '订单已取消'), { message: `确认取消客户订单 ${order.orderNo} 吗？取消后无法恢复。`, confirmText: '取消订单', type: 'danger' })}
            />
          ))}
      {hasMore && (
        <button type="button" className="cx-more" disabled={loading} onClick={() => load(page + 1)}>
          {loading ? '加载中...' : '加载更多'}
        </button>
      )}
      <OrderDetailModal order={detail} fallbackBuyerNick={conv.otherUserName} onClose={() => setDetail(null)} />
      {refunding && (
        <RefundModal
          accountId={accountId}
          buyerName={conv.otherUserName || conv.otherUserId}
          order={refunding}
          onClose={() => setRefunding(null)}
          onError={(message) => addToast({ message, type: 'error' })}
          onDone={(message) => { setRefunding(null); addToast({ message, type: 'success' }); void load() }}
        />
      )}
    </section>
  )
}

interface OrderCardProps {
  order: WorkbenchOrder
  running: string
  onCopy: () => void
  onDetail: () => void
  onMemo: (text: string) => Promise<void>
  onRemind: () => void
  onRefund: () => void
  onNoLogistics: () => void
  onDeliver: () => void
  onCancel: () => void
}

const statusTone = (order: WorkbenchOrder) =>
  order.inRefund ? 'is-danger' : order.status === '交易成功' ? 'is-ok' : /待|已发货/.test(order.status) ? 'is-wait' : 'is-off'

function OrderCard({ order, running, ...on }: OrderCardProps) {
  const action = (name: string, label: string, onClick: () => void, tone = '', disabled = false) => (
    <button type="button" className={cn('cx-btn', tone)} disabled={!!running || disabled} onClick={onClick}>
      {running === `${name}:${order.orderNo}` && <Loader2 className="animate-spin" />}
      {label}
    </button>
  )
  const shippable = order.status === '待发货' && !order.inRefund
  const { refund } = order
  const actions = [
    refund?.canAgree && action('refund', '同意退款', on.onRefund, 'is-primary'),
    shippable && action('noLogistics', '无物流发货', on.onNoLogistics, 'is-primary'),
    shippable && action('deliver', order.cardOnlyDelivered ? '卡券已发送' : '发卡发货', on.onDeliver, '', order.cardOnlyDelivered),
    order.canRemind && !order.inRefund && action('remind', '提醒收货', on.onRemind, 'is-primary'),
    (shippable || order.status === '待付款') && action('cancel', '取消订单', on.onCancel, 'is-danger'),
  ].filter(Boolean)

  return (
    <article className="cx-order">
      <header>
        <div className="cx-order-line">
          <span className={cn('cx-order-state', statusTone(order))}>{order.status}</span>
          <button type="button" className="cx-order-no" onClick={on.onCopy} title="复制订单编号">
            <span><em>订单编号</em>{order.orderNo}</span><Copy />
          </button>
          <button type="button" className="cx-link" onClick={on.onDetail} disabled={!!running}>详情</button>
        </div>
        <p className="cx-order-times">
          {order.createTime && <span>下单 {order.createTime}</span>}
          {order.payTime && <span>付款 {order.payTime}</span>}
        </p>
      </header>
      <div className="cx-item">
        {order.pic && <span className="cx-item-pic"><img src={order.pic} alt="" /></span>}
        <span className="cx-item-text">
          <span className="cx-item-title">{order.title}</span>
          {order.spec && <span className="cx-item-stats">规格: {order.spec}</span>}
        </span>
        <span className="cx-item-side"><b>¥{order.price}</b><small>[共{order.quantity}件]</small></span>
      </div>
      <dl className="cx-facts">
        <dt>成交价</dt><dd className="cx-price is-lg">¥{order.total}</dd>
        {order.consignStatus && <><dt>发货状态</dt><dd className="cx-muted">{order.consignStatus}</dd></>}
        {order.consignTime && <><dt>发货时间</dt><dd>{order.consignTime}</dd></>}
        {refund && <><dt>退款</dt><dd>¥{refund.fee}　{refund.reason}</dd></>}
        {order.cardState && (
          <><dt>卡密</dt><dd className={cn(order.cardState === 'used' && 'cx-danger')}>{order.cardState === 'unused' ? '没用过，已禁用' : '已使用'}</dd></>
        )}
        {order.deliveryFail && <><dt>发货失败</dt><dd className="cx-danger">{order.deliveryFail}</dd></>}
        <dt>订单备注</dt><dd><InlineEdit value={order.memo} placeholder="添加备注" onSave={on.onMemo} /></dd>
      </dl>
      {actions.length > 0 && <div className="cx-actions">{actions.map((node, i) => <span key={i}>{node}</span>)}</div>}
    </article>
  )
}
