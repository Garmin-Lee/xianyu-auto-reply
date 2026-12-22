/**
 * 在线聊天工作台 - 右侧快捷短语面板
 *
 * 展示与管理可复用的快捷短语：点击即发送，支持新增/编辑/删除；
 * 表单平时收起，点「+」或编辑时才展开，保存成功后自动收起。
 * 仅负责渲染与回调透传，数据与业务逻辑由父组件 ChatNew 维护。
 */
import { useEffect, useRef, useState } from 'react'
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import type { QuickPhrase } from '@/api/chatNew'

interface QuickPhrasesPanelProps {
  /** 快捷短语列表 */
  phrases: QuickPhrase[]
  /** 消息发送中（禁止重复发送） */
  sending: boolean
  /** 正在编辑的短语ID，null 表示新增 */
  editingPhraseId: number | null
  /** 表单：标题 */
  phraseTitle: string
  /** 表单：内容 */
  phraseContent: string
  /** 保存中 */
  savingPhrase: boolean
  /** 点击短语发送内容 */
  onSend: (content: string) => void
  /** 进入编辑态 */
  onEdit: (phrase: QuickPhrase) => void
  /** 删除短语 */
  onDelete: (id: number) => void
  /** 重置表单（新增态） */
  onReset: () => void
  /** 标题输入变化 */
  onTitleChange: (value: string) => void
  /** 内容输入变化 */
  onContentChange: (value: string) => void
  /** 保存（新增或更新） */
  onSave: () => void
}

export function QuickPhrasesPanel({
  phrases,
  sending,
  editingPhraseId,
  phraseTitle,
  phraseContent,
  savingPhrase,
  onSend,
  onEdit,
  onDelete,
  onReset,
  onTitleChange,
  onContentChange,
  onSave,
}: QuickPhrasesPanelProps) {
  const [adding, setAdding] = useState(false)
  const formOpen = adding || editingPhraseId !== null
  const canSave = !!phraseTitle.trim() && !!phraseContent.trim() && !savingPhrase

  // 保存成功后父组件会清空表单，这时收起；保存失败内容还在，表单留着
  const wasSavingRef = useRef(false)
  useEffect(() => {
    if (wasSavingRef.current && !savingPhrase && !phraseTitle && !phraseContent) setAdding(false)
    wasSavingRef.current = savingPhrase
  }, [savingPhrase, phraseTitle, phraseContent])

  const closeForm = () => {
    setAdding(false)
    onReset()
  }

  return (
    <section className="cx-phrases">
      <div className="cx-group-head">
        <span>快捷短语</span>
        <button type="button" onClick={() => { onReset(); setAdding(true) }} className="cx-icon-btn" title="新增短语" aria-label="新增短语">
          <Plus />
        </button>
      </div>
      <div className="cx-list">
        {phrases.length === 0 && !formOpen ? (
          <p className="cx-empty">暂无短语</p>
        ) : phrases.map((phrase) => (
          <div key={phrase.id} className="cx-phrase">
            <button type="button" onClick={() => onSend(phrase.content)} disabled={sending} className="cx-row" title={phrase.content}>
              <span className="cx-row-text">
                <span className="cx-row-title">{phrase.title}</span>
                <span className="cx-row-sub">{phrase.content}</span>
              </span>
            </button>
            <span className="cx-phrase-actions">
              <button type="button" onClick={() => onEdit(phrase)} className="cx-icon-btn" title="编辑" aria-label={`编辑 ${phrase.title}`}><Pencil /></button>
              <button type="button" onClick={() => onDelete(phrase.id)} className="cx-icon-btn is-danger" title="删除" aria-label={`删除 ${phrase.title}`}><Trash2 /></button>
            </span>
          </div>
        ))}
      </div>
      {formOpen && (
        <div className="cx-form">
          <input value={phraseTitle} onChange={(e) => onTitleChange(e.target.value)} placeholder="名称" aria-label="短语名称" autoFocus />
          <input
            value={phraseContent}
            onChange={(e) => onContentChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) onSave() }}
            placeholder="内容"
            aria-label="短语内容"
          />
          <div className="cx-form-actions">
            <button type="button" onClick={closeForm} className="cx-btn">取消</button>
            <button type="button" onClick={onSave} disabled={!canSave} className="cx-btn is-primary">
              {savingPhrase && <Loader2 className="animate-spin" />}
              保存
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
