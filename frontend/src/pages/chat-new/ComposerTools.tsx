/**
 * 输入框下面的工具：表情、图片、截图、宝贝、位置、文件
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { FolderUp, ImagePlus, Loader2, MapPin, Scissors, Search, ShoppingBag, Smile } from 'lucide-react'
import { searchItems, type ChatEmoji, type ChatPlace, type WorkbenchItem } from '@/api/chatWorkbench'
import { searchAmapInputTips } from '@/api/publishAddresses'
import { cn } from '@/utils/cn'

type Panel = 'emoji' | 'item' | 'location'

interface ComposerToolsProps {
  accountId: string
  cid: string
  disabled: boolean
  emojis: ChatEmoji[]
  onEmoji: (alias: string) => void
  onImage: (file: File) => void
  onScreenshot: (file: File) => void
  onItem: (item: WorkbenchItem) => void
  onLocation: (place: ChatPlace) => void
  onFile: (file: File) => void
  onError: (message: string) => void
}

/** 截屏接口只在 HTTPS 或本机打开时才有 */
const canCapture = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia

async function captureScreen(): Promise<File> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true })
  try {
    const video = document.createElement('video')
    video.srcObject = stream
    video.muted = true
    await video.play()
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('截图失败')
    return new File([blob], `screenshot-${Date.now()}.png`, { type: 'image/png' })
  } finally {
    stream.getTracks().forEach((track) => track.stop())
  }
}

export function ComposerTools(props: ComposerToolsProps) {
  const { disabled, emojis, onEmoji, onImage, onScreenshot, onItem, onLocation, onFile, onError } = props
  const [panel, setPanel] = useState<Panel | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { setPanel(null) }, [props.accountId, props.cid])

  // 点外面或按 Esc 收起
  useEffect(() => {
    if (!panel) return
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setPanel(null)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel(null) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [panel])

  const picked = (send: (file: File) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // 清空后同一个文件可以再选一次
    if (file) send(file)
  }

  const tool = (label: string, icon: ReactNode, onClick: () => void, key?: Panel) => (
    <button
      type="button"
      className={cn('cx-icon-btn is-lg', key && panel === key && 'is-active')}
      title={label}
      aria-label={label}
      aria-expanded={key ? panel === key : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </button>
  )
  const toggle = (key: Panel) => () => setPanel((prev) => (prev === key ? null : key))

  return (
    <div className="cx-toolbar" ref={wrapRef}>
      <input ref={imageRef} type="file" accept="image/*" className="hidden" onChange={picked(onImage)} />
      <input ref={fileRef} type="file" className="hidden" onChange={picked(onFile)} />
      {tool('表情', <Smile />, toggle('emoji'), 'emoji')}
      {tool('图片', <ImagePlus />, () => imageRef.current?.click())}
      {canCapture && tool('截图', <Scissors />, () => {
        captureScreen().then(onScreenshot).catch((e: Error) => { if (e.name !== 'NotAllowedError') onError(e.message) })
      })}
      {tool('宝贝', <ShoppingBag />, toggle('item'), 'item')}
      {tool('位置', <MapPin />, toggle('location'), 'location')}
      {tool('文件', <FolderUp />, () => fileRef.current?.click())}

      {panel === 'emoji' && (
        <div className="cx-pop is-emoji" role="dialog" aria-label="表情">
          {emojis.map((emoji) => (
            <button key={emoji.alias} type="button" title={emoji.alias} onClick={() => onEmoji(emoji.alias)}>
              <img src={emoji.url} alt={emoji.alias} loading="lazy" />
            </button>
          ))}
          {emojis.length === 0 && <p className="cx-empty">暂无表情</p>}
        </div>
      )}
      {panel === 'item' && (
        <ItemPicker accountId={props.accountId} cid={props.cid} onError={onError} onPick={(item) => { setPanel(null); onItem(item) }} />
      )}
      {panel === 'location' && (
        <PlacePicker onError={onError} onPick={(place) => { setPanel(null); onLocation(place) }} />
      )}
    </div>
  )
}

function SearchBox({ placeholder, onSearch }: { placeholder: string; onSearch: (keyword: string) => void }) {
  const [value, setValue] = useState('')
  return (
    <form className="cx-search" onSubmit={(e) => { e.preventDefault(); onSearch(value.trim()) }}>
      <Search />
      <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </form>
  )
}

function ItemPicker({ accountId, cid, onPick, onError }: {
  accountId: string
  cid: string
  onPick: (item: WorkbenchItem) => void
  onError: (message: string) => void
}) {
  const [role, setRole] = useState<'own' | 'other'>('own')
  const [keyword, setKeyword] = useState('')
  const [items, setItems] = useState<WorkbenchItem[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const requestRef = useRef(0)

  const load = useCallback((nextPage: number) => {
    const request = ++requestRef.current
    setLoading(true)
    if (nextPage === 1) setItems([])
    searchItems(accountId, cid, role, keyword, nextPage)
      .then((res) => {
        if (request !== requestRef.current) return
        setItems((prev) => (nextPage === 1 ? res.items : [...prev, ...res.items]))
        setHasMore(res.hasMore)
        setPage(nextPage)
      })
      .catch((e: Error) => { if (request === requestRef.current) onError(e.message) })
      .finally(() => { if (request === requestRef.current) setLoading(false) })
  }, [accountId, cid, role, keyword, onError])

  useEffect(() => {
    load(1)
    return () => { requestRef.current += 1 }
  }, [load])

  return (
    <div className="cx-pop" role="dialog" aria-label="选择宝贝">
      <div className="cx-pills">
        {([['own', '我的宝贝'], ['other', 'TA的宝贝']] as const).map(([key, label]) => (
          <button key={key} type="button" className={cn('cx-pill', role === key && 'is-active')} onClick={() => setRole(key)}>{label}</button>
        ))}
      </div>
      <SearchBox placeholder="搜索宝贝" onSearch={setKeyword} />
      <div className="cx-list">
        {items.map((item) => (
          <button key={item.itemId} type="button" className="cx-row" onClick={() => onPick(item)} title={item.title}>
            <img src={item.pic} alt="" className="cx-thumb" />
            <span className="cx-row-text">
              <span className="cx-row-title">{item.title}</span>
              <span className="cx-price">¥{item.price}</span>
            </span>
          </button>
        ))}
        {loading ? <div className="cx-empty"><Loader2 className="cx-spin" /></div>
          : items.length === 0 ? <p className="cx-empty">暂无宝贝</p>
            : hasMore && <button type="button" className="cx-more" onClick={() => load(page + 1)}>加载更多</button>}
      </div>
    </div>
  )
}

function PlacePicker({ onPick, onError }: { onPick: (place: ChatPlace) => void; onError: (message: string) => void }) {
  const [places, setPlaces] = useState<ChatPlace[] | null>(null)
  const [loading, setLoading] = useState(false)

  const search = async (keyword: string) => {
    if (!keyword) return
    setLoading(true)
    try {
      const res = await searchAmapInputTips(keyword)
      if (!res.success) throw new Error(res.message || '搜索失败')
      setPlaces((res.data?.tips || []).filter((tip) => tip.location.includes(',')).map((tip) => {
        const [longitude, latitude] = tip.location.split(',')
        return { name: tip.name, address: tip.district + tip.address, longitude, latitude }
      }))
    } catch (e) {
      onError(e instanceof Error ? e.message : '搜索失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="cx-pop" role="dialog" aria-label="发送位置">
      <SearchBox placeholder="搜索地点" onSearch={search} />
      <div className="cx-list">
        {loading ? <div className="cx-empty"><Loader2 className="cx-spin" /></div>
          : places?.length === 0 ? <p className="cx-empty">没有找到</p>
            : places?.map((place, i) => (
              <button key={i} type="button" className="cx-row" onClick={() => onPick(place)}>
                <span className="cx-row-text">
                  <span className="cx-row-title">{place.name}</span>
                  <span className="cx-row-sub">{place.address}</span>
                </span>
              </button>
            ))}
      </div>
    </div>
  )
}
