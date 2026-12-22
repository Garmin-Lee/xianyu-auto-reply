/**
 * 在线聊天工作台接口：买家 / 宝贝 / 订单卡片、提醒收货、同意退款、备注，以及发宝贝、位置、文件
 */
import { get, post, put } from '@/utils/request'
import type { ChatMessage } from '@/api/chatNew'

const PREFIX = '/api/v1/chat-new/workbench'

interface Result<T> {
  success: boolean
  message?: string
  data?: T
}

const unwrap = <T>(res: Result<T>): T => {
  if (!res.success) throw new Error(res.message || '操作失败')
  return res.data as T
}

export interface BuyerPanel {
  buyer: {
    name: string
    avatar: string
    credit: string
    location: string
    lastVisit: string
    goodRatio: string
    orderCount?: number
    payAmount?: string
    payAvgAmount?: string
  }
  item: {
    itemId: string
    pic: string
    price: string
    status: string
    exposure?: number
    views?: number
    wants?: number
  } | null
}

export interface WorkbenchItem {
  itemId: string
  title: string
  pic: string
  price: string
  time?: number
}

export interface WorkbenchRefund {
  refundId: string
  fee: string
  reason: string
  status: string
  createTime: string
  canAgree: boolean
}

export interface WorkbenchOrder {
  orderNo: string
  status: string
  createTime: string
  payTime: string
  consignTime: string
  consignStatus: string
  memo: string
  itemId: string
  title: string
  pic: string
  spec: string
  price: string
  total: string
  quantity: number
  inRefund: boolean
  canRemind: boolean
  refund: WorkbenchRefund | null
  deliveryFail: string
  cardOnlyDelivered: boolean
  /** 退款中的订单，卡密用没用过；查不到为空 */
  cardState: 'used' | 'unused' | ''
}

export interface ChatEmoji {
  alias: string
  url: string
}

export interface SendResult {
  messageId: string
  card: ChatMessage['card']
}

type Recipient = { cid: string; toUserId: string }

const query = (params: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()

/** 账号自己的昵称、头像、鱼小铺等级，和昨天的接待数据 */
export interface AccountStats {
  display_name: string
  avatar: string
  shop_level: string
  responseRate: number | null
  receptionCount: number | null
}

export const getStats = (accountId: string) =>
  get<Result<AccountStats>>(`${PREFIX}/${accountId}/stats`).then(unwrap)

export const getEmojis = (accountId: string) =>
  get<Result<ChatEmoji[]>>(`${PREFIX}/${accountId}/emojis`).then(unwrap)

export const getPanel = (accountId: string, cid: string, itemId: string) =>
  get<Result<BuyerPanel>>(`${PREFIX}/${accountId}/${cid}/panel?${query({ item_id: itemId })}`).then(unwrap)

export const getBuyerItems = (accountId: string, cid: string, scene: 'collect' | 'chat') =>
  get<Result<WorkbenchItem[]>>(`${PREFIX}/${accountId}/${cid}/buyer-items?${query({ scene })}`).then(unwrap)

export const searchItems = (accountId: string, cid: string, role: 'own' | 'other', keyword: string, page: number) =>
  get<Result<{ items: WorkbenchItem[]; hasMore: boolean }>>(
    `${PREFIX}/${accountId}/${cid}/items?${query({ role, keyword, page })}`,
  ).then(unwrap)

export const getOrders = (accountId: string, cid: string, status: string, page: number) =>
  get<Result<{ orders: WorkbenchOrder[]; hasMore: boolean }>>(
    `${PREFIX}/${accountId}/${cid}/orders?${query({ status, page })}`,
  ).then(unwrap)

const messageOf = (res: Result<unknown>) => {
  unwrap(res)
  return res.message || '操作成功'
}

export const remindReceive = (accountId: string, orderNo: string) =>
  post<Result<null>>(`${PREFIX}/${accountId}/orders/${orderNo}/remind`).then(messageOf)

export const saveOrderMemo = (accountId: string, orderNo: string, text: string) =>
  put<Result<null>>(`${PREFIX}/${accountId}/orders/${orderNo}/memo`, { text }).then(messageOf)

export const saveBuyerRemark = (accountId: string, cid: string, text: string) =>
  put<Result<null>>(`${PREFIX}/${accountId}/${cid}/remark`, { text }).then(messageOf)

/** 标为已读：买家会看到「已读」，闲鱼上的未读数同时清掉 */
export const markRead = (accountId: string, cid: string) =>
  post<Result<unknown>>(`${PREFIX}/${accountId}/${cid}/read`).then(unwrap)

/** 同意退款第一步：拿支付宝验证页面 */
export const startRefundVerify = (accountId: string, orderNo: string) =>
  post<Result<WorkbenchRefund & { verifyUrl: string; token: string }>>(
    `${PREFIX}/${accountId}/orders/${orderNo}/refund/verify`,
  ).then(unwrap)

/** 同意退款第二步：验证完成后提交，钱会退给买家 */
export const agreeRefund = (accountId: string, orderNo: string, refundId: string, token: string) =>
  post<Result<null>>(`${PREFIX}/${accountId}/orders/${orderNo}/refund/agree`, { refundId, token }).then(messageOf)

export const sendItem = (accountId: string, to: Recipient, item: WorkbenchItem) =>
  post<Result<SendResult>>(`${PREFIX}/${accountId}/send-item`, {
    ...to, itemId: item.itemId, title: item.title, pic: item.pic, price: item.price,
  }).then(unwrap)

export interface ChatPlace {
  name: string
  address: string
  longitude: string
  latitude: string
}

export const sendLocation = (accountId: string, to: Recipient, place: ChatPlace) =>
  post<Result<SendResult>>(`${PREFIX}/${accountId}/send-location`, { ...to, ...place }).then(unwrap)

export const sendFile = (accountId: string, to: Recipient, file: File) => {
  const form = new FormData()
  form.append('cid', to.cid)
  form.append('toUserId', to.toUserId)
  form.append('file', file)
  return post<Result<SendResult>>(`${PREFIX}/${accountId}/send-file`, form, { timeout: 300_000 }).then(unwrap)
}

export const getFileUrl = (accountId: string, cid: string, key: string, name: string) =>
  get<Result<string>>(`${PREFIX}/${accountId}/${cid}/file-url?${query({ key, name })}`).then(unwrap)
