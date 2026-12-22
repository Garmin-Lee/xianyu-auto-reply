/** 所有账号还没处理完的退款。 */
import { get } from '@/utils/request'
import type { ApiResponse } from '@/types'
import type { WorkbenchRefund } from './chatWorkbench'

export interface PendingRefund extends WorkbenchRefund {
  orderNo: string
  accountId: string
  accountName: string
  accountAvatar: string
  buyerName: string
  title: string
  pic: string
  spec: string
  /** 卡密用没用过；不清楚时为空 */
  cardState: 'used' | 'unused' | ''
  /** 一直不处理时闲鱼自动退款的时间，如 2026-12-25 22:45 */
  deadline: string
  /** 闲鱼原话，如「2天23时后未处理，将自动退款」 */
  statusDesc: string
  /** 工作台的拒绝页面 */
  rejectUrl: string
}

export const getRefunds = async (): Promise<{ refunds: PendingRefund[]; errors: string[] }> => {
  const res = await get<ApiResponse<{ refunds: PendingRefund[]; errors: string[] }>>('/api/v1/admin/refunds')
  if (!res.success || !res.data) throw new Error(res.message || '查询退款列表失败')
  return res.data
}
