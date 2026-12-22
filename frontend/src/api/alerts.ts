/** 异常提醒接口。 */
import { get } from '@/utils/request'
import type { ApiResponse } from '@/types'

export interface SystemAlert {
  id: string
  kind: 'account' | 'order' | 'refund'
  title: string
  detail: string
}

export const getAlerts = async (): Promise<SystemAlert[]> => {
  const res = await get<ApiResponse<SystemAlert[]>>('/api/v1/admin/alerts')
  return res.success && Array.isArray(res.data) ? res.data : []
}
