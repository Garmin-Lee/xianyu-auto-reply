/**
 * 在线聊天 主页面
 *
 * 左栏账号 + 会话，中间聊天记录，右栏客户订单 + 快捷短语（选中会话后出现）；
 * 不用卡片和边框，三栏直接铺在正文上，样式在 chatNew.css。
 * 支持多账号切换，基于WebSocket API获取数据
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useState, useRef, useCallback } from 'react'
import { AlertCircle, ArrowUp, Ban, CheckCheck, Loader2, MessageCircle, MoreHorizontal, RefreshCw, Search, Store, X } from 'lucide-react'
import { cn } from '@/utils/cn'
import { useUIStore } from '@/store/uiStore'
import {
  getChatAccounts,
  getConnectedChatAccountIds,
  connectAccount,
  getConversations,
  getMessages,
  sendTextMessage,
  sendImageMessage,
  queryUserInfos,
  getQuickPhrases,
  createQuickPhrase,
  updateQuickPhrase,
  deleteQuickPhrase,
  recallMessage,
  getOfficialBlacklistStatus,
  changeOfficialBlacklist,
  type ChatAccount,
  type ChatCard,
  type Conversation,
  type ChatMessage,
  type QuickPhrase,
  type WsPushMessage,
} from '@/api/chatNew'
import {
  getEmojis, getFileUrl, getStats, markRead, sendFile, sendItem, sendLocation,
  type AccountStats, type ChatEmoji, type SendResult,
} from '@/api/chatWorkbench'
import { useChatNewWs } from './useChatNewWs'
import { appendMsg, mergeConversations, mergeMessages, toTimestampMs } from './chat_history_merge'
import { ChatHistoryRecovery, recoverConversations, recoverMessages,
  type ConversationCache, type MessageCache } from './chat_history_recovery'
import { ConfirmModal } from '@/components/common/ConfirmModal'
import { BuyerPanel } from './BuyerPanel'
import { ColumnResizer, useColumnWidths } from './ColumnResizer'
import { ComposerTools } from './ComposerTools'
import { EmojiText, MessageBody, type EmojiMap } from './MessageBody'
import { QuickPhrasesPanel } from './QuickPhrasesPanel'
import './chatNew.css'

/** 检查昵称是否为纯数字（如用户ID），纯数字视为无效昵称 */
/** 还没拿到真正的昵称：空的、是用户 ID、或者打了码 */
const lacksName = (name?: string) => !name || /^\d+$/.test(name) || name.includes('***')

const canRecallMessage = (message: ChatMessage) =>
  message.isSelf &&
  !!message.messageId &&
  message.type !== 'system' &&
  Date.now() - toTimestampMs(message.time) >= 0 &&
  Date.now() - toTimestampMs(message.time) <= 120_000

/** 订单标签颜色：1 进行中，10 成功，其余灰色 */
const ORDER_TAG_TONE: Record<string, string> = { '1': 'is-wait', '10': 'is-ok' }
/** 上次看的账号，打开页面时先显示它 */
const LAST_ACCOUNT_KEY = 'xy-chat-account'

const convName = (conv: Conversation) => conv.otherUserName || conv.otherUserId || '未知用户'

/** 买家头像，没有头像时显示昵称第一个字 */
function Avatar({ src, name }: { src?: string; name: string }) {
  if (src) return <img src={src} className="cx-avatar" alt="" />
  return <span className="cx-avatar">{name.charAt(0).toUpperCase()}</span>
}

export function ChatNew() {
  const { addToast } = useUIStore()

  // 账号相关（分页加载）
  const [accounts, setAccounts] = useState<ChatAccount[]>([])
  const [activeAccountId, setActiveAccountId] = useState('')
  const [loadingAccounts, setLoadingAccounts] = useState(false)
  const [connectingIds, setConnectingIds] = useState<string[]>([])
  const connectingRef = useRef(new Set<string>())
  /** 其他账号收到的未读消息数，切过去后清零 */
  const [accountUnread, setAccountUnread] = useState<Record<string, number>>({})
  const [stats, setStats] = useState<AccountStats | null>(null)
  const [accountPage, setAccountPage] = useState(1)
  const [accountHasMore, setAccountHasMore] = useState(false)

  // 会话相关
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [loadingConvs, setLoadingConvs] = useState(false)
  const [activeCid, setActiveCid] = useState('')
  const [convKeyword, setConvKeyword] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [convHasMore, setConvHasMore] = useState(false)
  const [convCursor, setConvCursor] = useState<number | null>(null)

  // 消息相关
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  const [msgHasMore, setMsgHasMore] = useState(false)
  const [msgCursor, setMsgCursor] = useState<number | null>(null)
  const msgContainerRef = useRef<HTMLDivElement>(null)

  // 图片预览
  const [previewImage, setPreviewImage] = useState('')

  // 用户信息缓存（otherUserId -> {avatar, nick}）
  const userInfoCacheRef = useRef<Record<string, { avatar: string; nick: string }>>({})

  // 发送消息
  const [inputText, setInputText] = useState('')
  const [sending, setSending] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [emojis, setEmojis] = useState<ChatEmoji[]>([])
  const emojiMap: EmojiMap = useMemo(() => new Map(emojis.map((emoji) => [emoji.alias, emoji.url])), [emojis])
  const [pendingImage, setPendingImage] = useState<{ file: File; previewUrl: string } | null>(null)
  const pendingImageRef = useRef<{ file: File; previewUrl: string } | null>(null)

  // 右侧买家信息与快捷回复
  const { bodyRef, bodyStyle, resizerProps } = useColumnWidths()
  const [toolTab, setToolTab] = useState<'buyer' | 'phrases'>('buyer')
  const [orderSignal, setOrderSignal] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [markingRead, setMarkingRead] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const [blacklisting, setBlacklisting] = useState(false)
  const [isOfficiallyBlocked, setIsOfficiallyBlocked] = useState(false)
  const [recallingMessageId, setRecallingMessageId] = useState('')
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string
    message: string
    confirmText: string
    type: 'warning' | 'danger' | 'info'
  } | null>(null)
  const confirmResolverRef = useRef<((confirmed: boolean) => void) | null>(null)
  const [quickPhrases, setQuickPhrases] = useState<QuickPhrase[]>([])
  const [editingPhraseId, setEditingPhraseId] = useState<number | null>(null)
  const [phraseTitle, setPhraseTitle] = useState('')
  const [phraseContent, setPhraseContent] = useState('')
  const [savingPhrase, setSavingPhrase] = useState(false)

  // 页面需要实时订阅的账号列表（手动连接成功后加入，刷新后自动恢复已连接账号）
  const [wsAccountIds, setWsAccountIds] = useState<string[]>([])

  // 窄屏 Tab 切换（宽屏三栏并排，本 state 不影响宽屏布局）
  type MobileTab = 'convs' | 'chat' | 'tools'
  const [mobileTab, setMobileTab] = useState<MobileTab>('convs')

  const requestConfirm = useCallback((options: {
    title?: string
    message: string
    confirmText?: string
    type?: 'warning' | 'danger' | 'info'
  }) => new Promise<boolean>((resolve) => {
    confirmResolverRef.current?.(false)
    confirmResolverRef.current = resolve
    setConfirmDialog({
      title: options.title || '确认操作',
      message: options.message,
      confirmText: options.confirmText || '确定',
      type: options.type || 'warning',
    })
  }), [])

  const closeConfirm = (confirmed: boolean) => {
    confirmResolverRef.current?.(confirmed)
    confirmResolverRef.current = null
    setConfirmDialog(null)
  }

  // 用 ref 保持 accounts 最新引用，避免 effect 闭包取到旧值
  const accountsRef = useRef(accounts)
  useEffect(() => { accountsRef.current = accounts }, [accounts])

  // 用 ref 保存当前选中的账号和会话，供 WebSocket 回调使用（避免闭包问题）
  const activeAccountIdRef = useRef(activeAccountId)
  useEffect(() => { activeAccountIdRef.current = activeAccountId }, [activeAccountId])
  const activeCidRef = useRef(activeCid)
  useEffect(() => { activeCidRef.current = activeCid }, [activeCid])
  const convCursorRef = useRef<number | null>(null)
  useEffect(() => { convCursorRef.current = convCursor }, [convCursor])
  const msgCursorRef = useRef<number | null>(null)
  useEffect(() => { msgCursorRef.current = msgCursor }, [msgCursor])
  const messagesRef = useRef<ChatMessage[]>([])
  useEffect(() => { messagesRef.current = messages }, [messages])
  const conversationsRef = useRef<Conversation[]>([])
  useEffect(() => { conversationsRef.current = conversations }, [conversations])
  const historyPageRef = useRef({ convHasMore, msgHasMore })
  useEffect(() => { historyPageRef.current = { convHasMore, msgHasMore } }, [convHasMore, msgHasMore])
  const convRequestIdRef = useRef<Record<string, number>>({})
  const msgRequestIdRef = useRef(0)

  /** 同步更新账号 ref，避免账号切换后旧请求把数据写入新账号窗口 */
  const selectAccount = useCallback((accountId: string) => {
    activeAccountIdRef.current = accountId
    setActiveAccountId(accountId)
  }, [])

  /** 同步更新会话 ref，避免会话切换后旧请求把消息写入新会话窗口 */
  const selectCid = useCallback((cid: string) => {
    activeCidRef.current = cid
    setActiveCid(cid)
  }, [])

  // ==================== 按账号缓存：切换账号时保留数据 ====================
  /** 每个账号的会话列表缓存 */
  const convsCacheRef = useRef<Record<string, ConversationCache>>({})
  /** 每个账号每个会话的消息缓存 */
  const msgsCacheRef = useRef<Record<string, Record<string, MessageCache>>>({})
  const recoveryRef = useRef(new ChatHistoryRecovery())
  /** 记住每个账号上次选中的会话 */
  const activeConvPerAccountRef = useRef<Record<string, string>>({})

  /** 冻结断线前范围；重复断线和后续实时推送不能提前推进补偿边界。 */
  const prepareAccountRecovery = useCallback((accountId: string, disconnected = false) => {
    let conversationCache = convsCacheRef.current[accountId]
    const messageCaches = { ...msgsCacheRef.current[accountId] }
    if (accountId === activeAccountIdRef.current) {
      conversationCache = { convs: conversationsRef.current,
        hasMore: historyPageRef.current.convHasMore, cursor: convCursorRef.current }
      if (activeCidRef.current) {
        messageCaches[activeCidRef.current] = { msgs: messagesRef.current,
          hasMore: historyPageRef.current.msgHasMore, cursor: msgCursorRef.current }
      }
    }
    recoveryRef.current.prepare(accountId, conversationCache, messageCaches, disconnected)
  }, [])

  /**
   * 同步当前会话列表到缓存
   * 注意：切换账号时 activeAccountId 已变但 conversations 还是旧账号的，
   * 必须跳过这次同步，否则会把旧数据写到新账号的缓存中
   */
  const convSyncAccountRef = useRef('')
  useEffect(() => {
    if (activeAccountId !== convSyncAccountRef.current) {
      convSyncAccountRef.current = activeAccountId
      return // activeAccountId 刚切换，conversations 还是旧的，跳过
    }
    if (activeAccountId && conversations.length > 0) {
      convsCacheRef.current[activeAccountId] = { convs: conversations, hasMore: convHasMore, cursor: convCursor }
    }
  }, [conversations, convHasMore, convCursor, activeAccountId])
  /** 同步当前消息列表到缓存（同理，切换账号或会话时跳过） */
  const msgSyncKeyRef = useRef('')
  useEffect(() => {
    const key = `${activeAccountId}:${activeCid}`
    if (key !== msgSyncKeyRef.current) {
      msgSyncKeyRef.current = key
      return
    }
    if (activeAccountId && activeCid && messages.length > 0) {
      if (!msgsCacheRef.current[activeAccountId]) msgsCacheRef.current[activeAccountId] = {}
      msgsCacheRef.current[activeAccountId][activeCid] = { msgs: messages, hasMore: msgHasMore, cursor: msgCursor }
    }
  }, [messages, msgHasMore, msgCursor, activeAccountId, activeCid])
  /** 记住每个账号的当前会话（同理跳过） */
  const cidSyncAccountRef = useRef('')
  useEffect(() => {
    if (activeAccountId !== cidSyncAccountRef.current) {
      cidSyncAccountRef.current = activeAccountId
      return
    }
    if (activeAccountId) activeConvPerAccountRef.current[activeAccountId] = activeCid
  }, [activeCid, activeAccountId])

  // ==================== WebSocket 实时推送（多账号） ====================
  /** 更新会话列表的通用逻辑（可作用于 state 数组或缓存数组） */
  const updateConvList = (convs: Conversation[], cid: string, summary: string, msg: ChatMessage, push: WsPushMessage): Conversation[] => {
    const unread = msg.isSelf ? 0 : 1 // 不自动已读：正在看的会话也照样计未读，点「已读」才清
    const tag = push.orderTag ? { orderTag: push.orderTag, orderTagStyle: push.orderTagStyle } : {}
    const exists = convs.some((c) => c.cid === cid)
    if (exists) {
      const updated = convs.map((c) => {
        if (c.cid !== cid) return c
        return { ...c, ...tag, lastMessageSummary: summary, lastMessageTime: msg.time, unreadCount: c.unreadCount + unread }
      })
      const target = updated.find((c) => c.cid === cid)!
      return [target, ...updated.filter((c) => c.cid !== cid)]
    }
    // 新会话
    const newConv: Conversation = {
      cid, rawCid: cid,
      otherUserId: msg.isSelf ? '' : msg.senderId,
      otherUserName: msg.isSelf ? '' : (msg.senderName || ''),
      otherUserAvatar: '', itemTitle: '',
      lastMessageSummary: summary, lastMessageTime: msg.time,
      unreadCount: unread,
      ...tag,
    }
    return [newConv, ...convs]
  }

  // 后台列表有变化时重新读一份：新会话的昵称、头像、商品图由后台补好再通知
  const loadConversationsRef = useRef<(accountId: string, append?: boolean, merge?: boolean) => void>(() => {})
  const handleConversationsChanged = useCallback((accountId: string) => {
    if (accountId === activeAccountIdRef.current || convsCacheRef.current[accountId]) {
      loadConversationsRef.current(accountId, false, true)
    }
  }, [])

  const handleWsNewMessage = useCallback((accountId: string, cid: string, msg: ChatMessage, push: WsPushMessage) => {
    const summary = msg.type === 'image' ? '[图片]' : (msg.text || '').slice(0, 50)
    const isActiveAccount = accountId === activeAccountIdRef.current
    const isViewingConv = isActiveAccount && cid === activeCidRef.current
    const conversationCache = convsCacheRef.current[accountId]
    if (conversationCache) {
      conversationCache.convs = updateConvList(conversationCache.convs, cid, summary, msg, push)
    }
    let messageCache = msgsCacheRef.current[accountId]?.[cid]
    if (!messageCache && isViewingConv) {
      msgsCacheRef.current[accountId] ??= {}
      messageCache = { msgs: messagesRef.current,
        hasMore: historyPageRef.current.msgHasMore, cursor: msgCursorRef.current }
      msgsCacheRef.current[accountId][cid] = messageCache
    }
    // 当前账号的非当前会话也更新缓存；补偿边界保存在独立对象中。
    if (messageCache) messageCache.msgs = appendMsg(messageCache.msgs, msg)
    if (!isActiveAccount && !msg.isSelf) {
      setAccountUnread((prev) => ({ ...prev, [accountId]: (prev[accountId] || 0) + 1 }))
    }
    if (isActiveAccount) {
      const nextConversations = conversationCache?.convs ??
        updateConvList(conversationsRef.current, cid, summary, msg, push)
      conversationsRef.current = nextConversations
      setConversations(nextConversations)
      if (isViewingConv && messageCache) {
        messagesRef.current = messageCache.msgs
        setMessages(messageCache.msgs)
        // 下单、付款、退款等消息会带卡片或订单标签，这时刷新右侧订单
        if (msg.card?.kind === 'order' || msg.type === 'system' || push.orderTag) setOrderSignal((n) => n + 1)
      }
    }
  }, [])

  // 对方看了消息：当前会话和缓存里的都标成已读
  const handleWsMessagesRead = useCallback((accountId: string, cid: string, messageIds: string[]) => {
    const ids = new Set(messageIds)
    const mark = (msgs: ChatMessage[]) => msgs.map((m) => (ids.has(m.messageId) ? { ...m, read: true } : m))
    const cache = msgsCacheRef.current[accountId]?.[cid]
    if (cache) cache.msgs = mark(cache.msgs)
    if (accountId === activeAccountIdRef.current && cid === activeCidRef.current) setMessages(mark)
  }, [])

  // 卡片状态变了：改原来那张卡片，不当成新消息；订单状态也跟着变了，刷新右侧订单
  const handleWsCardUpdated = useCallback((accountId: string, cid: string, messageId: string, button: string) => {
    const update = (msgs: ChatMessage[]) => msgs.map((m) => (
      m.messageId === messageId && m.card && button ? { ...m, card: { ...m.card, button } } : m
    ))
    const cache = msgsCacheRef.current[accountId]?.[cid]
    if (cache) cache.msgs = update(cache.msgs)
    if (accountId === activeAccountIdRef.current && cid === activeCidRef.current) {
      setMessages(update)
      setOrderSignal((n) => n + 1)
    }
  }, [])

  // WebSocket 断连时刷新账号状态，保留订阅以等待 IM 临时离线后恢复
  // （节流：最多每 5 秒刷一次，避免网络抖动时请求风暴）
  const lastDisconnectRefreshRef = useRef(0)
  const handleWsDisconnect = useCallback((accountId: string) => {
    prepareAccountRecovery(accountId, true)
    const now = Date.now()
    if (now - lastDisconnectRefreshRef.current < 5000) return
    lastDisconnectRefreshRef.current = now
    getChatAccounts(1)
      .then((res) => {
        setAccounts(res.data)
        setAccountPage(1)
        setAccountHasMore(res.hasMore)
      })
      .catch((error: Error) => addToast({ message: error.message, type: 'error' }))
  }, [addToast, prepareAccountRecovery])

  // WebSocket 首次连接或重连成功后，补偿会话缓存，并刷新当前窗口
  const reloadCurrentChatRef = useRef<(accountId: string) => void>(() => {})
  const handleWsConnected = useCallback((accountId: string, isReconnect: boolean) => {
    setAccounts((prev) => prev.map((account) => (
      account.account_id === accountId ? { ...account, connected: true } : account
    )))
    // 首次建连只补当前窗口，避免页面刷新时对全部在线账号并发拉取；
    // 断线重连仍需补偿所有账号，确保断线期间的新会话不会丢失。
    if (isReconnect || accountId === activeAccountIdRef.current) {
      prepareAccountRecovery(accountId)
      void reloadCurrentChatRef.current(accountId)
    }
  }, [prepareAccountRecovery])

  // 为当前页面需要实时接收消息的账号建立独立 WebSocket
  useChatNewWs({
    accountIds: wsAccountIds,
    onNewMessage: handleWsNewMessage,
    onMessagesRead: handleWsMessagesRead,
    onCardUpdated: handleWsCardUpdated,
    onConversationsChanged: handleConversationsChanged,
    onConnected: handleWsConnected,
    onDisconnect: handleWsDisconnect,
  })

  // ==================== 加载账号列表（分页） ====================
  const loadAccounts = useCallback(async (page = 1) => {
    setLoadingAccounts(true)
    try {
      const res = await getChatAccounts(page)
      if (page === 1) {
        setAccounts(res.data)
      } else {
        setAccounts((prev) => [...prev, ...res.data])
      }
      setAccountPage(page)
      setAccountHasMore(res.hasMore)
    } catch (e: any) {
      addToast({ message: e.message || '获取账号列表失败', type: 'error' })
    } finally {
      setLoadingAccounts(false)
    }
  }, [addToast])

  /** 加载更多账号 */
  const loadMoreAccounts = useCallback(() => {
    if (!loadingAccounts && accountHasMore) {
      loadAccounts(accountPage + 1)
    }
  }, [loadingAccounts, accountHasMore, accountPage, loadAccounts])

  useEffect(() => {
    loadAccounts()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // 页面刷新后，自动恢复所有已连接账号的实时消息订阅
  useEffect(() => {
    let cancelled = false
    getConnectedChatAccountIds()
      .then((accountIds) => {
        if (cancelled || accountIds.length === 0) return
        setWsAccountIds((prev) => {
          const next = [...prev]
          for (const accountId of accountIds) {
            if (!next.includes(accountId)) next.push(accountId)
          }
          return next.length === prev.length ? prev : next
        })
      })
      .catch((e: any) => {
        if (!cancelled) {
          addToast({ message: e.message || '获取已连接账号失败', type: 'error' })
        }
      })
    return () => {
      cancelled = true
    }
  }, [addToast])

  // ==================== 账号连接 ====================
  // 服务器启动后会自动连上所有账号并保持在线，这里平时直接用；
  // 只有服务刚重启、还没连上时，才由页面催一次。
  /** 连接一个账号，成功返回 true；自动连接失败不弹提示，列表里会显示「未连接」 */
  const connect = useCallback(async (accountId: string, silent: boolean): Promise<boolean> => {
    if (connectingRef.current.has(accountId)) return false
    connectingRef.current.add(accountId)
    setConnectingIds([...connectingRef.current])
    try {
      const res = await connectAccount(accountId)
      if (!res.success) throw new Error(res.message || '连接失败')
      const markConnected = (list: ChatAccount[]) => list.map((a) => (a.account_id === accountId ? { ...a, connected: true } : a))
      accountsRef.current = markConnected(accountsRef.current)
      setAccounts(markConnected)
      setWsAccountIds((prev) => (prev.includes(accountId) ? prev : [...prev, accountId]))
      return true
    } catch (e: any) {
      if (!silent) addToast({ message: e.message || '连接失败', type: 'error' })
      return false
    } finally {
      connectingRef.current.delete(accountId)
      setConnectingIds([...connectingRef.current])
    }
  }, [addToast])

  const openAccount = useCallback((accountId: string) => {
    localStorage.setItem(LAST_ACCOUNT_KEY, accountId)
    setAccountUnread((prev) => ({ ...prev, [accountId]: 0 }))
    setWsAccountIds((prev) => (prev.includes(accountId) ? prev : [...prev, accountId]))
    selectAccount(accountId)
  }, [selectAccount])

  /** 点账号直接切过去；没连上的先连接 */
  const handleSelectAccount = async (acc: ChatAccount) => {
    if (acc.connected || await connect(acc.account_id, false)) openAccount(acc.account_id)
  }

  // 打开页面：先显示上次看的账号，再订阅所有账号的新消息（掉线的由服务器重连，连上后自动恢复）
  const autoStartedRef = useRef(false)
  useEffect(() => {
    if (autoStartedRef.current || accounts.length === 0) return
    autoStartedRef.current = true
    const last = localStorage.getItem(LAST_ACCOUNT_KEY)
    const queue = accounts.filter((a) => a.connected || a.status === 'active').sort((a, b) =>
      Number(b.account_id === last) - Number(a.account_id === last) || Number(b.connected) - Number(a.connected))
    void (async () => {
      for (const acc of queue) {
        const online = acc.connected || await connect(acc.account_id, true)
        if (online && !activeAccountIdRef.current) openAccount(acc.account_id)
      }
      setWsAccountIds((prev) => [...new Set([...prev, ...queue.map((acc) => acc.account_id)])])
    })()
  }, [accounts, connect, openAccount])

  // 昨天的接待数据、闲鱼表情
  useEffect(() => {
    setStats(null)
    if (!activeAccountId) return
    let cancelled = false
    getStats(activeAccountId).then((data) => {
      const { display_name, avatar, shop_level } = data
      setAccounts((prev) => prev.map((a) => (a.account_id === activeAccountId ? { ...a, display_name, avatar, shop_level } : a)))
      if (!cancelled) setStats(data)
    }).catch(() => {})
    if (!emojis.length) getEmojis(activeAccountId).then(setEmojis).catch(() => {})
    return () => { cancelled = true }
  }, [activeAccountId]) // eslint-disable-line react-hooks/exhaustive-deps

  // ==================== 加载会话列表 ====================
  const loadConversations = useCallback(async (accountId: string, append = false, merge = false, refresh = false) => {
    if (!accountId) return
    const requestId = (convRequestIdRef.current[accountId] ?? 0) + 1
    convRequestIdRef.current[accountId] = requestId
    const generation = recoveryRef.current.generation(accountId)
    const isCurrent = () => requestId === convRequestIdRef.current[accountId] &&
      generation === recoveryRef.current.generation(accountId)
    const isActive = () => accountId === activeAccountIdRef.current
    if (isActive()) setLoadingConvs(true)
    const existing = convsCacheRef.current[accountId] ?? { convs: [], hasMore: false, cursor: null }
    let boundary = recoveryRef.current.conversations.get(accountId)
    const compensating = merge || (append && !!boundary)
    if (compensating) boundary ??= recoveryRef.current.ensureConversations(accountId, existing)

    const fetchPage = async (cursor?: number) => {
      const page = await getConversations(accountId, cursor, refresh)
      return { items: page.conversations, hasMore: page.hasMore, nextCursor: page.nextCursor }
    }
    const request = compensating && boundary
      ? recoverConversations(fetchPage, boundary, isCurrent)
      : fetchPage(append ? existing.cursor ?? undefined : undefined).then((page) => ({
        items: page.items, hasMore: page.hasMore, cursor: page.nextCursor, complete: true,
      }))
    await request.then((result) => {
      if (!result || !isCurrent()) return
      const latest = result.items.map((conversation) => {
        const info = userInfoCacheRef.current[conversation.otherUserId]
        if (!info) return conversation
        return { ...conversation,
          otherUserAvatar: conversation.otherUserAvatar || info.avatar,
          otherUserName: lacksName(conversation.otherUserName)
            ? info.nick || conversation.otherUserName : conversation.otherUserName }
      })
      const cached = convsCacheRef.current[accountId]
      const next: ConversationCache = {
        convs: append || compensating ? mergeConversations(latest, cached?.convs ?? []) : latest,
        hasMore: result.hasMore, cursor: result.cursor,
      }
      convsCacheRef.current[accountId] = next
      if (result.complete) recoveryRef.current.conversations.delete(accountId)
      else if (boundary) boundary.nextCursor = result.cursor
      if (isActive()) {
        conversationsRef.current = next.convs
        convCursorRef.current = next.cursor
        setConversations(next.convs)
        setConvHasMore(next.hasMore)
        setConvCursor(next.cursor)
      }
      if (!result.complete) {
        addToast({ message: `账号 ${accountId} 会话较多，请点击加载更多继续补齐`, type: 'warning' })
      }
    }).catch((error: Error) => {
      if (isCurrent()) addToast({ message: error.message, type: 'error' })
    }).finally(() => {
      if (requestId === convRequestIdRef.current[accountId] && isActive()) setLoadingConvs(false)
    })
  }, [addToast])

  useEffect(() => { loadConversationsRef.current = loadConversations }, [loadConversations])

  // ==================== 加载用户信息（头像+昵称） ====================
  // 找出缺少头像或昵称的会话，构建 [{userId, cid}] 查询列表
  const missingInfoConvs = conversations.filter(
    (c) => {
      if (!c.otherUserId || !c.cid) return false
      if (c.otherUserAvatar && !lacksName(c.otherUserName)) return false
      // 缓存中已有完整信息则跳过
      const cached = userInfoCacheRef.current[c.otherUserId]
      if (cached && cached.avatar && cached.nick) return false
      return true
    },
  )
  // 以 userId 去重后构建依赖 key
  const missingInfoKey = [...new Set(missingInfoConvs.map((c) => c.otherUserId))].sort().join(',')

  useEffect(() => {
    if (!activeAccountId || !missingInfoKey) return

    // 以 userId 去重后构建查询参数
    const seen = new Set<string>()
    const queries: { userId: string; cid: string }[] = []
    for (const c of missingInfoConvs) {
      if (!seen.has(c.otherUserId)) {
        seen.add(c.otherUserId)
        queries.push({ userId: c.otherUserId, cid: c.cid })
      }
    }
    if (queries.length === 0) return

    // 分批查询（每批3个），每批完成立即更新UI
    const BATCH_SIZE = 3
    let cancelled = false

    const applyInfos = (infos: Record<string, { avatar: string; nick: string }>) => {
      for (const [uid, info] of Object.entries(infos)) {
        // 同时缓存 avatar 和 nick
        const prev = userInfoCacheRef.current[uid] || { avatar: '', nick: '' }
        userInfoCacheRef.current[uid] = {
          avatar: info.avatar || prev.avatar,
          nick: info.nick || prev.nick,
        }
      }
      setConversations((prev) =>
        prev.map((c) => {
          const info = infos[c.otherUserId]
          if (!info) return c
          const updates: Partial<Conversation> = {}
          if (info.avatar && !c.otherUserAvatar) updates.otherUserAvatar = info.avatar
          if (info.nick && lacksName(c.otherUserName)) updates.otherUserName = info.nick
          return Object.keys(updates).length > 0 ? { ...c, ...updates } : c
        }),
      )
    }

    ;(async () => {
      for (let i = 0; i < queries.length; i += BATCH_SIZE) {
        if (cancelled) break
        const batch = queries.slice(i, i + BATCH_SIZE)
        try {
          const infos = await queryUserInfos(activeAccountId, batch)
          if (!cancelled && infos && Object.keys(infos).length > 0) {
            applyInfos(infos)
          }
        } catch {
          // 单批失败不影响后续批次
        }
      }
    })()

    return () => { cancelled = true }
  }, [activeAccountId, missingInfoKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // ==================== 加载聊天记录 ====================
  const catchUpActiveConversation = useCallback(async (accountId: string, cid: string) => {
    if (accountId !== activeAccountIdRef.current || cid !== activeCidRef.current) return
    const requestId = ++msgRequestIdRef.current
    const generation = recoveryRef.current.generation(accountId)
    const isCurrent = () => requestId === msgRequestIdRef.current &&
      generation === recoveryRef.current.generation(accountId) &&
      accountId === activeAccountIdRef.current && cid === activeCidRef.current
    const cached = msgsCacheRef.current[accountId]?.[cid] ?? {
      msgs: messagesRef.current, hasMore: historyPageRef.current.msgHasMore, cursor: msgCursorRef.current,
    }
    const boundary = recoveryRef.current.ensureMessage(accountId, cid, cached)
    setLoadingMsgs(true)
    await recoverMessages(async (cursor, limit) => {
      const page = await getMessages(accountId, cid, cursor, limit)
      return { items: page.messages, hasMore: page.hasMore, nextCursor: page.nextCursor }
    }, boundary, isCurrent).then((result) => {
      if (!result || !isCurrent()) return
      const current = msgsCacheRef.current[accountId]?.[cid]?.msgs ?? messagesRef.current
      const next: MessageCache = { msgs: mergeMessages(result.items, current),
        hasMore: result.hasMore, cursor: result.cursor }
      msgsCacheRef.current[accountId] ??= {}
      msgsCacheRef.current[accountId][cid] = next
      if (result.complete) recoveryRef.current.messages.get(accountId)?.delete(cid)
      else boundary.nextCursor = result.cursor
      messagesRef.current = next.msgs
      msgCursorRef.current = next.cursor
      setMessages(next.msgs)
      setMsgHasMore(next.hasMore)
      setMsgCursor(next.cursor)
      if (!result.complete) {
        addToast({ message: '断线期间消息较多，请点击加载更多继续补齐', type: 'warning' })
      }
    }).catch((error: Error) => {
      if (isCurrent()) addToast({ message: error.message, type: 'error' })
    }).finally(() => {
      if (requestId === msgRequestIdRef.current) setLoadingMsgs(false)
    })
  }, [addToast])

  const loadMessages = useCallback(async (accountId: string, cid: string, append = false) => {
    if (!accountId || !cid) return
    if (recoveryRef.current.message(accountId, cid)) {
      await catchUpActiveConversation(accountId, cid)
      return
    }
    const requestId = ++msgRequestIdRef.current
    const generation = recoveryRef.current.generation(accountId)
    const isCurrent = () => requestId === msgRequestIdRef.current &&
      generation === recoveryRef.current.generation(accountId) &&
      accountId === activeAccountIdRef.current && cid === activeCidRef.current
    setLoadingMsgs(true)
    await getMessages(accountId, cid, append ? msgCursorRef.current ?? undefined : undefined)
      .then((result) => {
        if (!isCurrent()) return
        const current = msgsCacheRef.current[accountId]?.[cid]?.msgs ?? messagesRef.current
        const next = { msgs: mergeMessages(result.messages, current),
          hasMore: result.hasMore, cursor: result.nextCursor }
        msgsCacheRef.current[accountId] ??= {}
        msgsCacheRef.current[accountId][cid] = next
        messagesRef.current = next.msgs
        msgCursorRef.current = next.cursor
        setMessages(next.msgs)
        setMsgHasMore(next.hasMore)
        setMsgCursor(next.cursor)
      }).catch((error: Error) => {
        if (isCurrent()) addToast({ message: error.message, type: 'error' })
      }).finally(() => {
        if (requestId === msgRequestIdRef.current) setLoadingMsgs(false)
      })
  }, [addToast, catchUpActiveConversation])

  // 边界已在断线时冻结，等待会话补偿期间收到的实时消息不会推进消息补偿终点。
  const reloadCurrentChat = useCallback(async (accountId: string) => {
    await loadConversations(accountId, false, true)
    if (accountId !== activeAccountIdRef.current) return
    const cid = activeCidRef.current
    if (cid) await catchUpActiveConversation(accountId, cid)
  }, [catchUpActiveConversation, loadConversations])

  useEffect(() => {
    reloadCurrentChatRef.current = reloadCurrentChat
  }, [reloadCurrentChat])

  /** 账号和会话切换共用恢复入口，后台缓存待补偿时立即拉取缺失消息。 */
  const restoreConversation = useCallback((accountId: string, cid: string) => {
    msgRequestIdRef.current += 1
    const cached = msgsCacheRef.current[accountId]?.[cid]
    const restored = cached ?? { msgs: [], hasMore: false, cursor: null }
    messagesRef.current = restored.msgs
    msgCursorRef.current = restored.cursor
    setMessages(restored.msgs)
    setMsgHasMore(restored.hasMore)
    setMsgCursor(restored.cursor)
    setLoadingMsgs(false)
    if (cid && (!cached || recoveryRef.current.message(accountId, cid))) {
      void loadMessages(accountId, cid)
    }
  }, [loadMessages])

  // 选中账号时恢复缓存；离线期间产生的缺口通过同一补偿入口补齐。
  useEffect(() => {
    const accountId = activeAccountId
    const account = accountsRef.current.find((item) => item.account_id === accountId)
    if (!accountId || !account?.connected) {
      setConversations([])
      selectCid('')
      restoreConversation(accountId, '')
      return
    }
    const cached = convsCacheRef.current[accountId]
    conversationsRef.current = cached?.convs ?? []
    convCursorRef.current = cached?.cursor ?? null
    setConversations(cached?.convs ?? [])
    setConvHasMore(cached?.hasMore ?? false)
    setConvCursor(cached?.cursor ?? null)
    if (!cached || recoveryRef.current.conversations.has(accountId)) {
      void loadConversations(accountId, false, !!cached)
    }
    const cid = activeConvPerAccountRef.current[accountId] || ''
    selectCid(cid)
    restoreConversation(accountId, cid)
  }, [activeAccountId]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectConversation = (cid: string) => {
    selectCid(cid)
    setMobileTab('chat')
    restoreConversation(activeAccountId, cid)
  }

  const activeConversation = conversations.find((c) => c.cid === activeCid)
  const activeAccount = accounts.find((a) => a.account_id === activeAccountId)
  const selfName = activeAccount?.display_name || activeAccount?.remark || activeAccountId

  useEffect(() => {
    let cancelled = false
    setIsOfficiallyBlocked(false)
    if (!activeAccountId || !activeCid) return
    getOfficialBlacklistStatus(activeAccountId, activeCid)
      .then((blocked) => { if (!cancelled) setIsOfficiallyBlocked(blocked) })
      .catch(() => { if (!cancelled) setIsOfficiallyBlocked(false) })
    return () => { cancelled = true }
  }, [activeAccountId, activeCid])

  const loadQuickPhrases = useCallback(async () => {
    try {
      setQuickPhrases(await getQuickPhrases())
    } catch (e: any) {
      addToast({ message: e.message || '获取快捷短语失败', type: 'error' })
    }
  }, [addToast])

  useEffect(() => {
    loadQuickPhrases()
  }, [loadQuickPhrases])

  const resetPhraseForm = () => {
    setEditingPhraseId(null)
    setPhraseTitle('')
    setPhraseContent('')
  }

  const handleSavePhrase = async () => {
    if (!phraseTitle.trim() || !phraseContent.trim() || savingPhrase) return
    setSavingPhrase(true)
    try {
      const payload = { title: phraseTitle.trim(), content: phraseContent.trim(), sort_order: 0 }
      if (editingPhraseId) {
        await updateQuickPhrase(editingPhraseId, payload)
      } else {
        await createQuickPhrase(payload)
      }
      resetPhraseForm()
      await loadQuickPhrases()
      addToast({ message: editingPhraseId ? '快捷短语已更新' : '快捷短语已添加', type: 'success' })
    } catch (e: any) {
      addToast({ message: e.message || '保存快捷短语失败', type: 'error' })
    } finally {
      setSavingPhrase(false)
    }
  }

  const handleDeletePhrase = async (id: number) => {
    if (!(await requestConfirm({ message: '确认删除这条快捷短语吗？', confirmText: '删除', type: 'danger' }))) return
    try {
      await deleteQuickPhrase(id)
      if (editingPhraseId === id) resetPhraseForm()
      await loadQuickPhrases()
    } catch (e: any) {
      addToast({ message: e.message || '删除快捷短语失败', type: 'error' })
    }
  }

  /** 只有点了「已读」才告诉闲鱼：买家会看到「已读」，未读数同时清掉 */
  const handleMarkRead = async () => {
    if (!activeCid || markingRead) return
    const [accountId, cid] = [activeAccountId, activeCid]
    setMarkingRead(true)
    try {
      await markRead(accountId, cid)
      const clear = (list: Conversation[]) => list.map((c) => (c.cid === cid ? { ...c, unreadCount: 0 } : c))
      const cache = convsCacheRef.current[accountId]
      if (cache) cache.convs = clear(cache.convs)
      if (activeAccountIdRef.current === accountId) setConversations(clear)
    } catch (e: any) {
      addToast({ message: e.message || '操作失败', type: 'error' })
    } finally {
      setMarkingRead(false)
    }
  }

  // 点菜单外面或按 Esc 收起
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const handleBlacklistCustomer = async () => {
    if (!activeConversation || !activeAccountId || blacklisting) return
    const action = isOfficiallyBlocked ? 'remove' : 'add'
    const label = isOfficiallyBlocked ? '解除黑名单' : '加入黑名单'
    if (!(await requestConfirm({
      title: `确认${label}`,
      message: `确认在闲鱼官方${label}客户 ${activeConversation.otherUserName || activeConversation.otherUserId} 吗？`,
      confirmText: label,
      type: isOfficiallyBlocked ? 'warning' : 'danger',
    }))) return
    setBlacklisting(true)
    try {
      const res = await changeOfficialBlacklist(activeAccountId, activeConversation.cid, action)
      if (!res.success) throw new Error(res.message || '黑名单操作失败')
      setIsOfficiallyBlocked(action === 'add')
      addToast({ message: res.message || `${label}成功`, type: 'success' })
    } catch (e: any) {
      addToast({ message: e.message || '加入黑名单失败', type: 'error' })
    } finally {
      setBlacklisting(false)
    }
  }

  const handleRecallMessage = async (msg: ChatMessage) => {
    if (!activeAccountId || !msg.messageId || recallingMessageId) return
    if (!canRecallMessage(msg)) {
      addToast({ message: '消息发送超过两分钟，无法撤回', type: 'error' })
      return
    }
    if (!(await requestConfirm({
      title: '撤回消息',
      message: '确认撤回这条消息吗？撤回仅支持发送后两分钟内操作。',
      confirmText: '撤回',
      type: 'danger',
    }))) return
    setRecallingMessageId(msg.messageId)
    try {
      const res = await recallMessage(activeAccountId, msg.messageId, msg.time)
      if (!res.success) throw new Error(res.message || '撤回失败')
      setMessages((prev) => prev.map((item) => item.messageId === msg.messageId
        ? { ...item, type: 'system', text: '你撤回了一条消息', images: [] }
        : item))
      addToast({ message: res.message || '消息已撤回', type: 'success' })
    } catch (e: any) {
      addToast({ message: e.message || '撤回失败', type: 'error' })
    } finally {
      setRecallingMessageId('')
    }
  }

  // ==================== 消息区滚动 ====================
  const scrollRef = useRef({ lastKey: '', count: 0, height: 0, top: 0, atBottom: true })
  /** 原来停在底部的继续停在底部（图片加载完、输入框变高时用） */
  const keepAtBottom = useCallback(() => {
    const container = msgContainerRef.current
    if (!container) return
    if (scrollRef.current.atBottom) container.scrollTop = container.scrollHeight
    scrollRef.current.height = container.scrollHeight
  }, [])

  // 换会话或有新消息时滚到底部；加载更早的消息时停在原来看的位置
  useLayoutEffect(() => {
    const container = msgContainerRef.current
    const state = scrollRef.current
    const last = messages[messages.length - 1]
    const lastKey = last ? `${activeCid}:${last.messageId || last.time}` : ''
    if (container) {
      if (lastKey !== state.lastKey) {
        state.atBottom = true
        container.scrollTop = container.scrollHeight
      } else if (messages.length > state.count) {
        container.scrollTop += container.scrollHeight - state.height
      }
      state.height = container.scrollHeight
    }
    state.lastKey = lastKey
    state.count = messages.length
  }, [messages, activeCid])

  useLayoutEffect(keepAtBottom, [inputText, pendingImage, keepAtBottom])

  // ==================== 发送消息 ====================
  const sendMessageText = async (rawText: string, clearInput = false) => {
    if (!rawText.trim() || !activeAccountId || !activeCid || sending) return

    // 获取当前会话的对方用户ID
    const conv = conversations.find((c) => c.cid === activeCid)
    if (!conv) {
      addToast({ message: '未找到当前会话信息', type: 'error' })
      return
    }

    const text = rawText.trim()
    setSending(true)
    // 先清空：发送期间输入框仍可打字，等结果回来再清会清掉新打的字
    if (clearInput) setInputText('')
    try {
      const res = await sendTextMessage(activeAccountId, activeCid, conv.otherUserId, text)
      // 无论成功失败，都把这条消息展示在聊天记录中；
      // 失败时标记 failed + failReason，气泡前显示红色感叹号，点击查看原因
      const sentMsg: ChatMessage = {
        messageId: res.data?.messageId || '',
        senderId: activeAccountId,
        senderName: '',
        isSelf: true,
        type: 'text',
        text,
        images: [],
        time: Date.now(),
        failed: !res.success,
        failReason: res.success ? undefined : (res.message || '发送失败'),
      }
      setMessages((prev) => appendMsg(prev, sentMsg))
      if (res.success) {
        // 成功才更新会话列表摘要
        setConversations((prev) =>
          prev.map((c) =>
            c.cid === activeCid
              ? { ...c, lastMessageSummary: text.slice(0, 50), lastMessageTime: sentMsg.time }
              : c,
          ),
        )
      } else {
        addToast({ message: res.message || '发送失败', type: 'error' })
      }
    } catch (e: any) {
      // 网络等异常：同样以失败态展示该条消息
      const failReason = e?.message || '发送失败'
      const sentMsg: ChatMessage = {
        messageId: '',
        senderId: activeAccountId,
        senderName: '',
        isSelf: true,
        type: 'text',
        text,
        images: [],
        time: Date.now(),
        failed: true,
        failReason,
      }
      setMessages((prev) => appendMsg(prev, sentMsg))
      addToast({ message: failReason, type: 'error' })
    } finally {
      setSending(false)
    }
  }

  // ==================== 发送图片 ====================
  const clearPendingImage = useCallback(() => {
    setPendingImage((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl)
      return null
    })
  }, [])

  useEffect(() => {
    pendingImageRef.current = pendingImage
  }, [pendingImage])

  useEffect(() => () => {
    if (pendingImageRef.current) URL.revokeObjectURL(pendingImageRef.current.previewUrl)
  }, [])

  useEffect(() => {
    clearPendingImage()
  }, [activeAccountId, activeCid, clearPendingImage])

  const getClipboardImageFileName = (type: string) => {
    const extMap: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif',
    }
    return `clipboard-${Date.now()}.${extMap[type] || 'png'}`
  }

  const validateImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      addToast({ message: '请选择图片文件', type: 'error' })
      return false
    }
    if (file.size > 10 * 1024 * 1024) {
      addToast({ message: '图片大小不能超过10MB', type: 'error' })
      return false
    }
    return true
  }

  const sendImageFile = async (file: File) => {
    if (!file || !activeAccountId || !activeCid || sending) return false

    if (!validateImageFile(file)) return false

    const conv = conversations.find((c) => c.cid === activeCid)
    if (!conv) {
      addToast({ message: '未找到当前会话信息', type: 'error' })
      return false
    }

    setSending(true)
    try {
      const res = await sendImageMessage(activeAccountId, activeCid, conv.otherUserId, file)
      // 成功用CDN地址；失败则用本地预览地址，保证用户都能看到所发图片
      const displayUrl = res.success && res.data?.imageUrl ? res.data.imageUrl : URL.createObjectURL(file)
      // 无论成功失败，都把这条图片消息展示在聊天记录中
      const sentMsg: ChatMessage = {
        messageId: res.data?.messageId || '',
        senderId: activeAccountId,
        senderName: '',
        isSelf: true,
        type: 'image',
        text: '',
        images: [displayUrl],
        time: Date.now(),
        failed: !res.success,
        failReason: res.success ? undefined : (res.message || '发送失败'),
      }
      setMessages((prev) => appendMsg(prev, sentMsg))
      if (res.success) {
        setConversations((prev) =>
          prev.map((c) =>
            c.cid === activeCid
              ? { ...c, lastMessageSummary: '[图片]', lastMessageTime: sentMsg.time }
              : c,
          ),
        )
      } else {
        addToast({ message: res.message || '发送失败', type: 'error' })
      }
      return res.success
    } catch (e: any) {
      const failReason = e?.message || '发送失败'
      const displayUrl = URL.createObjectURL(file)
      const sentMsg: ChatMessage = {
        messageId: '',
        senderId: activeAccountId,
        senderName: '',
        isSelf: true,
        type: 'image',
        text: '',
        images: [displayUrl],
        time: Date.now(),
        failed: true,
        failReason,
      }
      setMessages((prev) => appendMsg(prev, sentMsg))
      addToast({ message: failReason, type: 'error' })
      return false
    } finally {
      setSending(false)
    }
  }

  /** 放到输入框里，点发送才发 */
  const showPendingImage = (file: File) => {
    if (!validateImageFile(file)) return
    setPendingImage((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl)
      return { file, previewUrl: URL.createObjectURL(file) }
    })
  }

  const showError = useCallback((message: string) => addToast({ message, type: 'error' }), [addToast])

  /** 在光标处插入表情 */
  const insertEmoji = (alias: string) => {
    const input = inputRef.current
    const at = input?.selectionStart ?? inputText.length
    const end = input?.selectionEnd ?? at
    setInputText(inputText.slice(0, at) + alias + inputText.slice(end))
    requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(at + alias.length, at + alias.length)
    })
  }

  /** 发宝贝、位置、文件 */
  const sendCard = async (send: (to: { cid: string; toUserId: string }) => Promise<SendResult>) => {
    if (!activeConversation || sending) return
    const cid = activeConversation.cid
    setSending(true)
    try {
      const { messageId, card } = await send({ cid, toUserId: activeConversation.otherUserId })
      if (!card) return
      const time = Date.now()
      const sentMsg: ChatMessage = {
        messageId,
        senderId: activeAccountId,
        senderName: '',
        isSelf: true,
        type: 'card',
        text: card.title,
        images: [],
        card,
        time,
        failed: false,
      }
      // 上传文件要等一会儿，期间可能已经切到别的会话
      if (activeCidRef.current === cid) setMessages((prev) => appendMsg(prev, sentMsg))
      setConversations((prev) => prev.map((c) => (
        c.cid === cid ? { ...c, lastMessageSummary: card.title.slice(0, 50), lastMessageTime: time } : c
      )))
    } catch (e: any) {
      showError(e.message || '发送失败')
    } finally {
      setSending(false)
    }
  }

  const handleOpenFile = async (card: ChatCard) => {
    try {
      window.location.assign(await getFileUrl(activeAccountId, activeCid, card.fileKey || '', card.title))
    } catch (e: any) {
      showError(e.message || '打开文件失败')
    }
  }

  const handlePasteImage = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || [])
    const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'))
    if (!imageItem) return

    e.preventDefault()
    const blob = imageItem.getAsFile()
    if (!blob) {
      addToast({ message: '读取剪贴板图片失败', type: 'error' })
      return
    }

    const file = new File([blob], getClipboardImageFileName(blob.type), {
      type: blob.type || 'image/png',
      lastModified: Date.now(),
    })
    showPendingImage(file)
  }

  const handleSendMessage = async () => {
    if (pendingImage) {
      const file = pendingImage.file
      clearPendingImage()
      await sendImageFile(file)
      return
    }
    sendMessageText(inputText, true)
  }

  // ==================== 时间格式化 ====================
  const formatTime = (ts: number) => {
    if (!ts) return ''
    const d = new Date(ts)
    const now = new Date()
    const isToday =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    if (isToday) {
      return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    }
    return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) +
      ' ' +
      d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  }

  /** 会话列表里的时间：一天内显示多久以前，更早的只显示日期 */
  const formatListTime = (ts: number) => {
    if (!ts) return ''
    const minutes = Math.floor((Date.now() - ts) / 60_000)
    if (minutes < 1) return '刚刚'
    if (minutes < 60) return `${minutes}分钟前`
    if (minutes < 1440) return `${Math.floor(minutes / 60)}小时前`
    return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
  }

  // ==================== 渲染 ====================
  // 窄屏各 Tab 对应未读 / 状态提示
  const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0)
  const keyword = convKeyword.trim().toLowerCase()
  const shownConversations = conversations.filter((c) =>
    (!unreadOnly || c.unreadCount > 0 || c.cid === activeCid) && (!keyword || convName(c).toLowerCase().includes(keyword)))
  const tabItems: Array<{ key: MobileTab; label: string; badge?: number; disabled?: boolean }> = [
    { key: 'convs', label: '会话', badge: totalUnread },
    { key: 'chat', label: '聊天', disabled: !activeCid },
    { key: 'tools', label: '买家', disabled: !activeCid },
  ]

  return (
    <div className="cx-page">
      {/* 窄屏一次只看一栏，用上面的切换按钮切换；宽屏三栏并排 */}
      <div className="cx-tabs">
        {tabItems.map((item) => (
          <button
            key={item.key}
            type="button"
            disabled={item.disabled}
            onClick={() => setMobileTab(item.key)}
            className={cn('cx-tab', mobileTab === item.key && 'is-active')}
          >
            {item.label}
            {!!item.badge && <span className="cx-badge">{item.badge > 99 ? '99+' : item.badge}</span>}
          </button>
        ))}
      </div>

      <div className="cx-body" data-tab={mobileTab} ref={bodyRef} style={bodyStyle}>
        {/* 左栏：账号 + 会话 */}
        <aside className="cx-side" aria-label="账号和会话">
          <div className="cx-side-head">
            <h1>在线聊天</h1>
            <button
              type="button"
              onClick={() => { void loadAccounts(); if (activeAccountId) { setConvCursor(null); void loadConversations(activeAccountId, false, false, true) } }}
              className="cx-icon-btn"
              title="刷新"
              aria-label="刷新"
            >
              <RefreshCw className={loadingAccounts || loadingConvs ? 'animate-spin' : ''} />
            </button>
          </div>
          <div
            className="cx-accounts"
            onScroll={(e) => {
              const el = e.currentTarget
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) loadMoreAccounts()
            }}
          >
            {loadingAccounts && accounts.length === 0 && <div className="cx-empty"><Loader2 className="cx-spin" /></div>}
            {!loadingAccounts && accounts.length === 0 && <p className="cx-empty">暂无可用账号</p>}
            {accounts.map((acc) => {
              const name = acc.display_name || acc.remark || acc.account_id
              const connecting = connectingIds.includes(acc.account_id)
              const state = acc.connected ? '' : connecting ? '连接中' : acc.status !== 'active' ? '已禁用' : '未连接'
              const unread = acc.account_id === activeAccountId ? 0 : accountUnread[acc.account_id] || 0
              return (
                <button
                  type="button"
                  key={acc.account_id}
                  className={cn('cx-account', activeAccountId === acc.account_id && 'is-active')}
                  onClick={() => handleSelectAccount(acc)}
                  disabled={connecting}
                  title={[name, acc.account_id, state || '已连接'].join('\n')}
                >
                  <span className="cx-account-avatar">
                    <Avatar src={acc.avatar} name={name} />
                    <i className={cn('cx-dot', acc.connected ? 'is-on' : acc.status !== 'active' && 'is-warn')} />
                  </span>
                  <span className="cx-row-text">
                    <span className="cx-account-name">
                      <span className="cx-row-title">{name}</span>
                      {acc.shop_level && <span className="cx-shop-level">鱼小铺 {acc.shop_level.replace(/^L/i, 'Lv')}</span>}
                    </span>
                    <span className="cx-row-sub">{[state, acc.account_id, acc.remark].filter(Boolean).join(' · ')}</span>
                  </span>
                  {unread > 0 && <span className="cx-badge">{unread > 99 ? '99+' : unread}</span>}
                </button>
              )
            })}
          </div>

          {activeAccountId && (
            <>
              {stats && (
                <dl className="cx-stats">
                  <div><dd>{stats.responseRate == null ? '--' : stats.responseRate.toFixed(1)}<small>%</small></dd><dt>昨日1分钟响应率</dt></div>
                  <div><dd>{stats.receptionCount ?? '--'}<small>人</small></dd><dt>昨日接待人数</dt></div>
                </dl>
              )}
              <div className="cx-conv-filter">
                <label className="cx-search">
                  <Search />
                  <input value={convKeyword} onChange={(e) => setConvKeyword(e.target.value)} placeholder="搜索昵称" aria-label="搜索昵称" />
                </label>
                <div className="cx-pills">
                  <button type="button" className={cn('cx-pill', !unreadOnly && 'is-active')} onClick={() => setUnreadOnly(false)}>全部</button>
                  <button type="button" className={cn('cx-pill', unreadOnly && 'is-active')} onClick={() => setUnreadOnly(true)}>
                    未读{totalUnread > 0 && ` ${totalUnread > 99 ? '99+' : totalUnread}`}
                  </button>
                </div>
              </div>
              <div
                className="cx-list"
                onScroll={(e) => {
                  const el = e.currentTarget
                  if (el.scrollHeight - el.scrollTop - el.clientHeight < 40 && convHasMore && !loadingConvs) {
                    loadConversations(activeAccountId, true)
                  }
                }}
              >
                {loadingConvs && conversations.length === 0 ? (
                  <div className="cx-empty"><Loader2 className="cx-spin" /></div>
                ) : shownConversations.length === 0 ? (
                  <p className="cx-empty">
                    {!accounts.find((a) => a.account_id === activeAccountId)?.connected ? '账号未连接'
                      : conversations.length === 0 ? '暂无会话' : '没有找到'}
                  </p>
                ) : shownConversations.map((conv, idx) => (
                  <button
                    type="button"
                    key={conv.cid || `conv-${idx}`}
                    className={cn('cx-row cx-conv', activeCid === conv.cid && 'is-active')}
                    onClick={() => handleSelectConversation(conv.cid)}
                    title={conv.itemTitle || undefined}
                  >
                    <span className="cx-conv-avatar">
                      <Avatar src={conv.otherUserAvatar} name={convName(conv)} />
                      {conv.unreadCount > 0 && <span className="cx-badge">{conv.unreadCount > 99 ? '99+' : conv.unreadCount}</span>}
                    </span>
                    <span className="cx-row-text">
                      <span className="cx-conv-name">
                        <span className="cx-row-title">{convName(conv)}</span>
                        {conv.orderTag && <span className={cn('cx-order-tag', ORDER_TAG_TONE[conv.orderTagStyle || ''])}>{conv.orderTag}</span>}
                      </span>
                      <span className="cx-row-sub"><EmojiText text={conv.lastMessageSummary || '暂无消息'} emojis={emojiMap} /></span>
                      <span className="cx-row-time">{formatListTime(conv.lastMessageTime)}</span>
                    </span>
                    {conv.itemPic && <img src={conv.itemPic} alt="" className="cx-thumb" loading="lazy" />}
                  </button>
                ))}
                {convHasMore && conversations.length > 0 && (
                  <button type="button" onClick={() => loadConversations(activeAccountId, true)} disabled={loadingConvs} className="cx-more">
                    {loadingConvs ? '加载中...' : '加载更多'}
                  </button>
                )}
              </div>
            </>
          )}
        </aside>

        <ColumnResizer label="调整会话列表宽度" {...resizerProps('side')} />

        {/* 中间：聊天记录 */}
        <section className="cx-chat" aria-label="聊天记录">
          {!activeConversation ? (
            <div className="cx-blank">
              <MessageCircle />
              <span>未选择会话</span>
            </div>
          ) : (
            <>
              <header className="cx-chat-head">
                <div className="cx-chat-who">
                  <b>{convName(activeConversation)}</b>
                  {activeConversation.itemTitle && <span title={activeConversation.itemTitle}>{activeConversation.itemTitle}</span>}
                </div>
                {activeConversation.unreadCount > 0 && (
                  <button type="button" className="cx-btn" onClick={handleMarkRead} disabled={markingRead}>
                    {markingRead ? <Loader2 className="animate-spin" /> : <CheckCheck />}已读
                  </button>
                )}
                <a
                  className="cx-btn"
                  href={`https://www.goofish.com/personal?userId=${activeConversation.otherUserId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Store />闲鱼号
                </a>
                <div className="cx-menu-wrap" ref={menuRef}>
                  <button
                    type="button"
                    className="cx-icon-btn is-lg"
                    title="更多"
                    aria-label="更多"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    onClick={() => setMenuOpen((open) => !open)}
                  >
                    {blacklisting ? <Loader2 className="animate-spin" /> : <MoreHorizontal />}
                  </button>
                  {menuOpen && (
                    <div className="cx-menu" role="menu">
                      <button type="button" role="menuitem" disabled={blacklisting} onClick={() => { setMenuOpen(false); void handleBlacklistCustomer() }}>
                        <Ban />{isOfficiallyBlocked ? '解除黑名单' : '加入黑名单'}
                      </button>
                    </div>
                  )}
                </div>
              </header>

              <div
                ref={msgContainerRef}
                className="cx-msgs"
                onScroll={(e) => {
                  // 往上滚才算离开底部；内容变高（图片加载完）不算
                  const el = e.currentTarget
                  const state = scrollRef.current
                  if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) state.atBottom = true
                  else if (el.scrollTop < state.top) state.atBottom = false
                  state.top = el.scrollTop
                }}
              >
                <div className="cx-msgs-inner">
                  {loadingMsgs && messages.length === 0 ? (
                    <div className="cx-empty"><Loader2 className="cx-spin" /></div>
                  ) : (
                    <>
                      {msgHasMore && (
                        <button
                          type="button"
                          onClick={() => loadMessages(activeAccountId, activeCid, true)}
                          disabled={loadingMsgs}
                          className="cx-more"
                        >
                          {loadingMsgs ? '加载中...' : '加载更早的消息'}
                        </button>
                      )}
                      {messages.map((msg, idx) => {
                        const prev = messages[idx - 1]
                        const next = messages[idx + 1]
                        // 同一个人五分钟内连着发的算一组：第一条带头像、名字、时间，已读状态变了或到最后一条才显示
                        const isGap = !prev || Math.abs(toTimestampMs(msg.time) - toTimestampMs(prev.time)) > 5 * 60_000
                        const isFirst = isGap || prev.isSelf !== msg.isSelf || prev.type === 'system'
                        const name = msg.isSelf ? selfName : convName(activeConversation)
                        const showRead = msg.isSelf && !msg.failed &&
                          !(next?.isSelf && next.type !== 'system' && !next.failed && !!next.read === !!msg.read)
                        const avatar = (
                          <span className="cx-msg-avatar">
                            {isFirst && <Avatar src={msg.isSelf ? activeAccount?.avatar : activeConversation.otherUserAvatar} name={name} />}
                          </span>
                        )
                        return (
                          <Fragment key={msg.messageId || idx}>
                            {msg.type === 'system' && isGap && <div className="cx-time">{formatTime(msg.time)}</div>}
                            {msg.type === 'system' ? (
                              <div className="cx-system">{msg.text}</div>
                            ) : (
                              <div className={cn('cx-msg', msg.isSelf ? 'is-self' : 'is-other', isFirst && 'is-first')}>
                                {!msg.isSelf && avatar}
                                <div className="cx-msg-main">
                                  {isFirst && (
                                    <div className="cx-msg-head">
                                      <span className="cx-msg-name">{name}</span>
                                      <time>{formatTime(msg.time)}</time>
                                    </div>
                                  )}
                                  <div className="cx-msg-row">
                                    {canRecallMessage(msg) && (
                                      <button
                                        type="button"
                                        onClick={() => handleRecallMessage(msg)}
                                        disabled={!!recallingMessageId}
                                        className="cx-recall"
                                      >
                                        {recallingMessageId === msg.messageId ? '撤回中...' : '撤回'}
                                      </button>
                                    )}
                                    {msg.isSelf && msg.failed && (
                                      <button
                                        type="button"
                                        title={msg.failReason || '发送失败'}
                                        aria-label="发送失败"
                                        onClick={() => showError(msg.failReason || '发送失败')}
                                        className="cx-failed"
                                      >
                                        <AlertCircle />
                                      </button>
                                    )}
                                    <MessageBody
                                      message={msg}
                                      emojis={emojiMap}
                                      timeText={formatTime(msg.time)}
                                      onImageLoad={keepAtBottom}
                                      onPreview={setPreviewImage}
                                      onOpenFile={handleOpenFile}
                                    />
                                  </div>
                                  {showRead && <span className="cx-msg-read">{msg.read ? '已读' : '未读'}</span>}
                                </div>
                                {msg.isSelf && avatar}
                              </div>
                            )}
                          </Fragment>
                        )
                      })}
                    </>
                  )}
                </div>
              </div>

              <div className="cx-composer-wrap">
                <div className="cx-composer">
                  {pendingImage && (
                    <div className="cx-pending">
                      <img
                        src={pendingImage.previewUrl}
                        alt="待发送图片"
                        onClick={() => setPreviewImage(pendingImage.previewUrl)}
                      />
                      <button type="button" onClick={clearPendingImage} disabled={sending} title="移除图片" aria-label="移除图片">
                        <X />
                      </button>
                    </div>
                  )}
                  <textarea
                    ref={inputRef}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onPaste={handlePasteImage}
                    onKeyDown={(e) => {
                      // Enter 发送；Shift+Enter / Ctrl+Enter 在输入框内换行
                      // 中文输入法选词阶段的回车（compositionend 前）不触发发送
                      const isComposing = e.nativeEvent.isComposing || (e as any).keyCode === 229
                      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !isComposing) {
                        e.preventDefault()
                        handleSendMessage()
                      }
                    }}
                    placeholder="输入消息"
                    aria-label="输入消息"
                    rows={1}
                  />
                  <div className="cx-composer-row">
                    <ComposerTools
                      accountId={activeAccountId}
                      cid={activeCid}
                      disabled={sending}
                      emojis={emojis}
                      onEmoji={insertEmoji}
                      onImage={(file) => { void sendImageFile(file) }}
                      onScreenshot={showPendingImage}
                      onItem={(item) => sendCard((to) => sendItem(activeAccountId, to, item))}
                      onLocation={(place) => sendCard((to) => sendLocation(activeAccountId, to, place))}
                      onFile={(file) => sendCard((to) => sendFile(activeAccountId, to, file))}
                      onError={showError}
                    />
                    <button
                      type="button"
                      // 点发送不抢走输入框的焦点
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => { inputRef.current?.focus(); void handleSendMessage() }}
                      disabled={sending || (!inputText.trim() && !pendingImage)}
                      title="发送"
                      aria-label="发送"
                      className="cx-send"
                    >
                      {sending ? <Loader2 className="animate-spin" /> : <ArrowUp />}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>

        {/* 右栏：买家信息（买家、宝贝、订单）和快捷回复，选中会话后才出现 */}
        {activeConversation && <ColumnResizer label="调整买家信息宽度" {...resizerProps('tools')} />}
        {activeConversation && (
          <aside className="cx-tools" aria-label="买家信息">
            <div className="cx-line-tabs is-main" role="tablist">
              {([['buyer', '买家信息'], ['phrases', '快捷回复']] as const).map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={toolTab === key} className={cn(toolTab === key && 'is-active')} onClick={() => setToolTab(key)}>
                  {label}
                </button>
              ))}
            </div>
            {toolTab === 'buyer' ? (
              <BuyerPanel
                accountId={activeAccountId}
                conv={activeConversation}
                orderSignal={orderSignal}
                confirm={requestConfirm}
                onRemark={(cid, buyerRemark) => setConversations((prev) => prev.map((c) => (c.cid === cid ? { ...c, buyerRemark } : c)))}
              />
            ) : (
              <QuickPhrasesPanel
                phrases={quickPhrases}
                sending={sending}
                editingPhraseId={editingPhraseId}
                phraseTitle={phraseTitle}
                phraseContent={phraseContent}
                savingPhrase={savingPhrase}
                onSend={(content) => sendMessageText(content)}
                onEdit={(phrase) => { setEditingPhraseId(phrase.id); setPhraseTitle(phrase.title); setPhraseContent(phrase.content) }}
                onDelete={handleDeletePhrase}
                onReset={resetPhraseForm}
                onTitleChange={setPhraseTitle}
                onContentChange={setPhraseContent}
                onSave={handleSavePhrase}
              />
            )}
          </aside>
        )}
      </div>

      {/* 图片预览弹窗 */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
          onClick={() => setPreviewImage('')}
        >
          <button
            className="absolute top-4 right-4 text-white hover:text-gray-300 transition-colors"
            onClick={() => setPreviewImage('')}
          >
            <X className="w-8 h-8" />
          </button>
          <img
            src={previewImage}
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg"
            alt="预览"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
      <ConfirmModal
        isOpen={!!confirmDialog}
        title={confirmDialog?.title}
        message={confirmDialog?.message || ''}
        confirmText={confirmDialog?.confirmText}
        type={confirmDialog?.type}
        onConfirm={() => closeConfirm(true)}
        onCancel={() => closeConfirm(false)}
      />
    </div>
  )
}

export default ChatNew
