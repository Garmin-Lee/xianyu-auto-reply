/**
 * 左右两栏的分界线：鼠标移上去变成可拖动的样子，拖动调宽度，双击恢复默认，宽度记在本机
 */
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'

type Column = 'side' | 'tools'
type Widths = Partial<Record<Column, number>>

const STORAGE_KEY = 'xy-chat-widths'
const LIMITS: Record<Column, [min: number, max: number]> = { side: [220, 520], tools: [260, 600] }
/** 拖动时给中间的聊天留的最小宽度 */
const CHAT_MIN = 360

const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, value)))

function readWidths(): Widths {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    const widths: Widths = {}
    for (const key of Object.keys(LIMITS) as Column[]) {
      if (Number.isFinite(saved?.[key])) widths[key] = clamp(saved[key], ...LIMITS[key])
    }
    return widths
  } catch {
    return {}
  }
}

export function useColumnWidths() {
  const bodyRef = useRef<HTMLDivElement>(null)
  const [widths, setWidths] = useState<Widths>(readWidths)

  const save = (next: Widths) => {
    setWidths(next)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
  const columnOf = (column: Column) => bodyRef.current?.querySelector<HTMLElement>(`.cx-${column}`)

  const resizerProps = (column: Column) => ({
    /** 当前宽度，以及在不挤没聊天区的前提下最多能拖到多宽 */
    measure: () => {
      const width = columnOf(column)?.offsetWidth || 0
      const chat = bodyRef.current?.querySelector<HTMLElement>('.cx-chat')?.offsetWidth || 0
      const [min, max] = LIMITS[column]
      return { width, min, max: Math.max(min, Math.min(max, width + chat - CHAT_MIN)) }
    },
    direction: column === 'side' ? 1 : -1,
    // 拖动过程中直接改样式，松手再存，避免整个聊天页跟着重绘
    onPreview: (width: number) => bodyRef.current?.style.setProperty(`--cx-${column}-w`, `${width}px`),
    onCommit: (width: number) => save({ ...widths, [column]: width }),
    onReset: () => {
      const next = { ...widths }
      delete next[column]
      bodyRef.current?.style.removeProperty(`--cx-${column}-w`)
      save(next)
    },
  })

  const bodyStyle = Object.fromEntries(
    Object.entries(widths).map(([column, width]) => [`--cx-${column}-w`, `${width}px`]),
  ) as CSSProperties

  return { bodyRef, bodyStyle, resizerProps }
}

interface ColumnResizerProps {
  label: string
  measure: () => { width: number; min: number; max: number }
  /** 往右拖是变宽（1）还是变窄（-1） */
  direction: number
  onPreview: (width: number) => void
  onCommit: (width: number) => void
  onReset: () => void
}

export function ColumnResizer({ label, measure, direction, onPreview, onCommit, onReset }: ColumnResizerProps) {
  const dragRef = useRef<{ x: number; width: number; min: number; max: number; next: number } | null>(null)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const size = measure()
    dragRef.current = { x: e.clientX, ...size, next: size.width }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    drag.next = clamp(drag.width + (e.clientX - drag.x) * direction, drag.min, drag.max)
    onPreview(drag.next)
  }
  const onPointerUp = () => {
    const drag = dragRef.current
    dragRef.current = null
    if (drag && drag.next !== drag.width) onCommit(drag.next)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const { width, min, max } = measure()
    onCommit(clamp(width + (e.key === 'ArrowRight' ? 16 : -16) * direction, min, max))
  }

  return (
    <div
      className="cx-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  )
}
