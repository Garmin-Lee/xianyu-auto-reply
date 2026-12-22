/**
 * 通用确认弹窗组件
 *
 * 用于替代系统自带的 confirm 弹窗，提供更好的视觉效果
 * message 支持传入 ReactNode，以展示多行/多色等富文本内容
 */
import { motion, AnimatePresence } from 'framer-motion'
import { Loader2, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/utils/cn'

export interface ConfirmModalProps {
  isOpen: boolean
  title?: string
  message: ReactNode
  confirmText?: string
  cancelText?: string
  type?: 'warning' | 'danger' | 'info'
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmModal({
  isOpen,
  title = '确认操作',
  message,
  confirmText = '确定',
  cancelText = '取消',
  type = 'warning',
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const confirmBtnClass = {
    warning: 'btn-ios-primary',
    danger: 'btn-ios-danger',
    info: 'btn-ios-primary',
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center">
          {/* 遮罩层（按规范禁止点击遮罩关闭，仅可通过按钮关闭） */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/40"
          />

          {/* 弹窗内容 */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className={cn(
              'relative w-full max-w-sm mx-4',
              'bg-white dark:bg-slate-800 rounded-3xl shadow-2xl'
            )}
          >
            {/* 关闭按钮 */}
            <button
              onClick={onCancel}
              className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            {/* 内容 */}
            <div className="p-6 pb-5">
              <h3 className="mb-2 pr-8 text-lg font-semibold text-slate-900 dark:text-white">
                {title}
              </h3>
              <div className="text-sm leading-6 text-slate-600 dark:text-slate-300">
                {message}
              </div>
            </div>

            {/* 按钮 */}
            <div className="flex justify-end gap-2 px-6 pb-6">
              <button
                onClick={onCancel}
                disabled={loading}
                className="btn-ios-secondary"
              >
                {cancelText}
              </button>
              <button
                onClick={onConfirm}
                disabled={loading}
                className={confirmBtnClass[type]}
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                {confirmText}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
