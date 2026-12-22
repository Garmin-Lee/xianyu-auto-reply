/**
 * 聊天里的一条消息内容：文字（带闲鱼表情）、图片、订单 / 宝贝 / 位置 / 文件卡片
 */
import { Fragment, type ReactNode } from 'react'
import { FileText, MapPin } from 'lucide-react'
import type { ChatCard, ChatMessage } from '@/api/chatNew'
import { cn } from '@/utils/cn'

/** 表情名 -> 图片地址，如 [微笑] */
export type EmojiMap = Map<string, string>

/** 把文字里的 [微笑] 换成表情图片，不认识的原样显示 */
export function EmojiText({ text, emojis }: { text: string; emojis: EmojiMap }): ReactNode {
  if (!emojis.size || !text.includes('[')) return text
  return text.split(/(\[[^[\]]{1,10}\])/).map((part, i) => {
    const url = emojis.get(part)
    return url ? <img key={i} src={url} alt={part} title={part} className="cx-emoji" /> : <Fragment key={i}>{part}</Fragment>
  })
}

const fileSizeText = (size = 0) =>
  size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`

interface MessageBodyProps {
  message: ChatMessage
  emojis: EmojiMap
  timeText: string
  onImageLoad: () => void
  onPreview: (url: string) => void
  onOpenFile: (card: ChatCard) => void
}

export function MessageBody({ message, emojis, timeText, onImageLoad, onPreview, onOpenFile }: MessageBodyProps) {
  const card = message.card
  if (card) return <CardBody card={card} timeText={timeText} onImageLoad={onImageLoad} onOpenFile={onOpenFile} />
  const isImage = message.type === 'image' && message.images.length > 0
  return (
    <div className={cn('cx-bubble', isImage && 'is-image')} title={timeText}>
      {isImage
        ? message.images.map((url, i) => (
          <img key={i} src={url} alt="图片消息" onLoad={onImageLoad} onClick={() => onPreview(url)} />
        ))
        : <EmojiText text={message.text} emojis={emojis} />}
    </div>
  )
}

function CardBody({ card, timeText, onImageLoad, onOpenFile }: {
  card: ChatCard
  timeText: string
  onImageLoad: () => void
  onOpenFile: (card: ChatCard) => void
}) {
  if (card.kind === 'order') {
    return (
      <div className="cx-msg-card" title={timeText}>
        <b>{card.title}</b>
        {card.desc && <p>{card.desc}</p>}
        {/* 只显示「已付款」「已发货」这类状态；「去发货」等操作在右侧订单卡片里 */}
        {card.button?.startsWith('已') && <span className="cx-msg-card-state">{card.button}</span>}
      </div>
    )
  }
  const body = (
    <>
      {card.kind === 'item' && card.image && <img src={card.image} alt="" onLoad={onImageLoad} />}
      {card.kind === 'location' && <span className="cx-msg-card-icon"><MapPin /></span>}
      {card.kind === 'file' && <span className="cx-msg-card-icon"><FileText /></span>}
      <span className="cx-msg-card-text">
        <b>{card.title}</b>
        <span className={cn(card.kind === 'item' && 'cx-price')}>
          {card.kind === 'file' ? fileSizeText(card.fileSize) : card.desc}
        </span>
      </span>
    </>
  )
  return card.kind === 'file'
    ? <button type="button" className="cx-msg-card is-row" title={timeText} onClick={() => onOpenFile(card)}>{body}</button>
    : <a className="cx-msg-card is-row" title={timeText} href={card.url || undefined} target="_blank" rel="noreferrer">{body}</a>
}
