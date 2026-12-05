/** 个人设置数据（单管理员版）：接口秘钥、重发货触发关键字、修改密码。 */
import { useState, useEffect } from 'react'
import { getUserSetting, updateUserSetting, changePassword, getSecretKey, resetSecretKey } from '@/api/settings'
import { useUIStore } from '@/store/uiStore'
import { useAuthStore } from '@/store/authStore'

const REDELIVERY_TRIGGER_KEYWORD_KEY = 'redelivery_trigger_keyword'

export function usePersonalSettingsData() {
  const { addToast } = useUIStore()
  const { isAuthenticated, token, _hasHydrated, user, clearAuth } = useAuthStore()
  const [loading, setLoading] = useState(true)

  // 接口秘钥
  const [secretKey, setSecretKey] = useState('')
  const [secretKeyLoading, setSecretKeyLoading] = useState(false)
  const [resettingSecretKey, setResettingSecretKey] = useState(false)
  const [secretKeyResetConfirmOpen, setSecretKeyResetConfirmOpen] = useState(false)

  // 重发货触发关键字
  const [redeliveryKeyword, setRedeliveryKeyword] = useState('')
  const [savingRedeliveryKeyword, setSavingRedeliveryKeyword] = useState(false)

  // 修改密码
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [changingPassword, setChangingPassword] = useState(false)

  const loadSettings = async () => {
    if (!_hasHydrated || !isAuthenticated || !token) return
    try {
      setLoading(true)
      const redeliveryResult = await getUserSetting(REDELIVERY_TRIGGER_KEYWORD_KEY)
      if (redeliveryResult.success && redeliveryResult.value !== undefined) {
        setRedeliveryKeyword(redeliveryResult.value)
      }
    } catch {
      // 读取失败不阻断页面展示
    } finally {
      setLoading(false)
    }
  }

  const loadSecretKey = async () => {
    try {
      setSecretKeyLoading(true)
      const result = await getSecretKey()
      if (result.success && result.secret_key) {
        setSecretKey(result.secret_key)
      }
    } catch {
      // 静默失败
    } finally {
      setSecretKeyLoading(false)
    }
  }

  const handleResetSecretKey = async () => {
    try {
      setResettingSecretKey(true)
      const result = await resetSecretKey()
      if (result.success) {
        addToast({ type: 'success', message: '接口秘钥已更换' })
        if (result.data?.secret_key) {
          setSecretKey(result.data.secret_key)
        } else {
          await loadSecretKey()
        }
      } else {
        addToast({ type: 'error', message: result.message || '更换失败' })
      }
    } catch {
      addToast({ type: 'error', message: '更换接口秘钥失败' })
    } finally {
      setResettingSecretKey(false)
      setSecretKeyResetConfirmOpen(false)
    }
  }

  const handleCopySecretKey = () => {
    if (!secretKey) return
    navigator.clipboard.writeText(secretKey).then(() => {
      addToast({ type: 'success', message: '接口秘钥已复制到剪贴板' })
    }).catch(() => {
      addToast({ type: 'error', message: '复制失败，请手动复制' })
    })
  }

  useEffect(() => {
    loadSettings()
    loadSecretKey()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [_hasHydrated, isAuthenticated, token])

  const handleSaveRedeliveryKeyword = async () => {
    try {
      setSavingRedeliveryKeyword(true)
      const trimmed = redeliveryKeyword.trim()
      await updateUserSetting(REDELIVERY_TRIGGER_KEYWORD_KEY, trimmed, '重发货触发关键字')
      setRedeliveryKeyword(trimmed)
      addToast({ type: 'success', message: '重发货触发关键字保存成功' })
    } catch {
      addToast({ type: 'error', message: '保存失败' })
    } finally {
      setSavingRedeliveryKeyword(false)
    }
  }

  const handleChangePassword = async () => {
    if (!currentPassword) {
      addToast({ type: 'warning', message: '请输入当前密码' })
      return
    }
    if (!newPassword) {
      addToast({ type: 'warning', message: '请输入新密码' })
      return
    }
    if (newPassword !== confirmPassword) {
      addToast({ type: 'warning', message: '两次输入的密码不一致' })
      return
    }
    if (newPassword.length < 6) {
      addToast({ type: 'warning', message: '新密码长度不能少于6位' })
      return
    }
    try {
      setChangingPassword(true)
      const result = await changePassword({ current_password: currentPassword, new_password: newPassword })
      if (result.success) {
        addToast({ type: 'success', message: '密码修改成功，即将退出登录' })
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
        setTimeout(() => {
          clearAuth()
          window.location.href = '/login'
        }, 1000)
      } else {
        addToast({ type: 'error', message: result.message || '密码修改失败' })
      }
    } catch (error: unknown) {
      const err = error as { response?: { data?: { detail?: string; message?: string } }; message?: string }
      const errorMsg = err?.response?.data?.detail || err?.response?.data?.message || err?.message || '密码修改失败'
      addToast({ type: 'error', message: errorMsg })
    } finally {
      setChangingPassword(false)
    }
  }

  return {
    loading,
    loadSettings,
    user,
    secretKey,
    secretKeyLoading,
    resettingSecretKey,
    secretKeyResetConfirmOpen,
    setSecretKeyResetConfirmOpen,
    handleResetSecretKey,
    handleCopySecretKey,
    redeliveryKeyword,
    setRedeliveryKeyword,
    savingRedeliveryKeyword,
    handleSaveRedeliveryKeyword,
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    changingPassword,
    handleChangePassword,
  }
}
