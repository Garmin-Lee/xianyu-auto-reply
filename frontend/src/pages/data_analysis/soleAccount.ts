import type { AccountDetail } from '@/types'

/**
 * 只登录了一个闲鱼账号时返回它的 pk，数据分析的两个模块据此自动选中，不用再手动选；
 * 有多个启用中的账号时返回 null，照旧让用户自己选（只有一个启用的账号时选它）。
 */
export function pickSoleAccount(accounts: AccountDetail[]): number | null {
  const enabled = accounts.filter((acc) => acc.enabled)
  if (enabled.length === 1) return enabled[0].pk ?? null
  if (enabled.length === 0 && accounts.length === 1) return accounts[0].pk ?? null
  return null
}
