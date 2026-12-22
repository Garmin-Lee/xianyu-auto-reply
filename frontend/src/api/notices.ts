/** 闲鱼卖家工作台的通知中心：订单、售后、违规、资金等通知。 */
import { get } from '@/utils/request'
import type { ApiResponse } from '@/types'

export interface NoticeMenu {
  key: string
  title: string
  sessionId: string
  children?: NoticeMenu[]
}

export interface Notice {
  id: string
  tag: string
  title: string
  content: string
  time: string
  itemTitle: string
  itemPic: string
  buyerName: string
  buyerAvatar: string
  url: string
}

export interface NoticePage {
  notices: Notice[]
  hasMore: boolean
  nextCursor: number | null
}

const load = async <T>(url: string): Promise<T> => {
  const res = await get<ApiResponse<T>>(`/api/v1/chat-new/workbench/${url}`)
  if (!res.success || !res.data) throw new Error(res.message || '加载通知失败')
  return res.data
}

export const getNoticeMenus = (accountId: string) => load<NoticeMenu[]>(`${accountId}/notices/menus`)

export const getNotices = (accountId: string, sessionId: string, cursor?: number | null) =>
  load<NoticePage>(`${accountId}/notices/${sessionId}${cursor ? `?cursor=${cursor}` : ''}`)
