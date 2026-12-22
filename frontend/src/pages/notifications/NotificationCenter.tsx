/** 通知中心：把闲鱼卖家工作台里每个账号的通知同步过来，按类别看。只读，不改闲鱼上的已读状态。 */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, Loader2, RefreshCw } from 'lucide-react'
import { getChatAccounts, type ChatAccount } from '@/api/chatNew'
import { getNoticeMenus, getNotices, type Notice, type NoticeMenu, type NoticePage } from '@/api/notices'
import { useUIStore } from '@/store/uiStore'
import { cn } from '@/utils/cn'
import './notificationCenter.css'

const EMPTY: NoticePage = { notices: [], hasMore: false, nextCursor: null }

export function NotificationCenter() {
  const { addToast } = useUIStore()
  const [accounts, setAccounts] = useState<ChatAccount[]>([])
  const [accountId, setAccountId] = useState('')
  const [menus, setMenus] = useState<NoticeMenu[]>([])
  const [sessionId, setSessionId] = useState('')
  const [page, setPage] = useState<NoticePage>(EMPTY)
  const [loading, setLoading] = useState(true)
  const requestRef = useRef(0)

  const fail = useCallback((e: unknown) => {
    addToast({ message: (e instanceof Error && e.message) || '加载通知失败', type: 'error' })
  }, [addToast])

  useEffect(() => {
    getChatAccounts(1, 50).then(({ data }) => {
      const active = data.filter((a) => a.status === 'active')
      setAccounts(active)
      setAccountId(active[0]?.account_id || '')
      if (!active.length) setLoading(false)
    }).catch((e) => { setLoading(false); fail(e) })
  }, [fail])

  // 换账号：重新拿分类，默认看「全部」
  useEffect(() => {
    if (!accountId) return
    let cancelled = false
    setLoading(true)
    setMenus([])
    setSessionId('')
    setPage(EMPTY)
    getNoticeMenus(accountId).then((list) => {
      if (cancelled) return
      setMenus(list)
      setSessionId(list.find((m) => m.sessionId)?.sessionId || '')
      if (!list.length) setLoading(false)
    }).catch((e) => { if (!cancelled) { setLoading(false); fail(e) } })
    return () => { cancelled = true }
  }, [accountId, fail])

  const load = useCallback(async (cursor?: number | null) => {
    if (!accountId || !sessionId) return
    const request = ++requestRef.current
    setLoading(true)
    try {
      const next = await getNotices(accountId, sessionId, cursor)
      if (request !== requestRef.current) return
      setPage((prev) => (cursor ? { ...next, notices: [...prev.notices, ...next.notices] } : next))
    } catch (e) {
      if (request === requestRef.current) fail(e)
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [accountId, sessionId, fail])

  useEffect(() => {
    setPage(EMPTY)
    void load()
    return () => { requestRef.current += 1 }
  }, [load])

  const menuButton = (menu: NoticeMenu) => (
    <button key={menu.key} type="button" className={cn('nc-menu-item', sessionId === menu.sessionId && 'is-active')} onClick={() => setSessionId(menu.sessionId)}>
      {menu.title}
    </button>
  )

  return (
    <div className="nc-page">
      <div className="page-header flex-between">
        <h1 className="page-title">通知中心</h1>
        <button type="button" className="btn-ios-secondary" onClick={() => load()} disabled={loading || !sessionId}>
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />刷新
        </button>
      </div>

      {accounts.length > 1 && (
        <div className="nc-accounts">
          {accounts.map((a) => (
            <button key={a.account_id} type="button" className={cn(accountId === a.account_id && 'is-active')} onClick={() => setAccountId(a.account_id)}>
              {a.avatar && <img src={a.avatar} alt="" />}{a.display_name || a.remark || a.account_id}
            </button>
          ))}
        </div>
      )}

      <div className="nc-body">
        <nav className="nc-menu" aria-label="通知分类">
          {menus.map((menu) => (menu.children?.length
            ? <Fragment key={menu.key}><p>{menu.title}</p>{menu.children.map(menuButton)}</Fragment>
            : menuButton(menu)))}
        </nav>
        <div className="nc-list">
          {page.notices.map((notice) => <NoticeCard key={notice.id} notice={notice} />)}
          {loading && !page.notices.length && <div className="nc-empty"><Loader2 className="h-5 w-5 animate-spin" /></div>}
          {!loading && !page.notices.length && <p className="nc-empty">暂无通知</p>}
          {page.hasMore && (
            <button type="button" className="btn-ios-secondary self-center" disabled={loading} onClick={() => load(page.nextCursor)}>
              {loading ? '加载中...' : '加载更多'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function NoticeCard({ notice }: { notice: Notice }) {
  return (
    <article className="nc-card">
      <header><span>{notice.tag}</span><time>{notice.time}</time></header>
      <h2>{notice.title}</h2>
      {notice.content && <p className="nc-content">{notice.content}</p>}
      {(notice.itemTitle || notice.itemPic) && (
        <div className="nc-item">
          {notice.itemPic && <img src={notice.itemPic} alt="" />}
          <div>
            <b>{notice.itemTitle}</b>
            {notice.buyerName && <span>{notice.buyerAvatar && <img src={notice.buyerAvatar} alt="" />}{notice.buyerName}</span>}
          </div>
        </div>
      )}
      {notice.url && <a href={notice.url} target="_blank" rel="noreferrer">去查看<ChevronRight /></a>}
    </article>
  )
}
