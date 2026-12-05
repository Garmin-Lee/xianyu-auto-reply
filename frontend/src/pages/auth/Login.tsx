/**
 * 登录页（单管理员版）：只有管理员账号 + 密码登录，
 * 没有注册、忘记密码、邮箱验证码登录和演示账号。
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { User, Lock, Eye, EyeOff } from 'lucide-react'
import { AuthNavbar } from '@/components/common/AuthNavbar'
import { login } from '@/api/auth'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { ButtonLoading } from '@/components/common/Loading'
import { GeetestCaptcha, type GeetestResult } from '@/components/common/GeetestCaptcha'
import { LoginBrandingPanel, LoginMobileBranding } from './LoginBranding'
import { useLoginPageSettings } from './useLoginPageSettings'

export function Login() {
  const navigate = useNavigate()
  const { setAuth, isAuthenticated } = useAuthStore()
  const { addToast } = useUIStore()

  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const { loginCaptchaEnabled, loginBranding } = useLoginPageSettings(isAuthenticated)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  // 极验滑动验证码状态（系统设置里开启「登录滑块验证」时才显示）
  const [geetestResult, setGeetestResult] = useState<GeetestResult | null>(null)
  const [geetestKey, setGeetestKey] = useState(0)

  const resetGeetest = () => {
    setGeetestResult(null)
    setGeetestKey((k) => k + 1)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username || !password) {
      addToast({ type: 'error', message: '请输入用户名和密码' })
      return
    }
    if (loginCaptchaEnabled === true && !geetestResult) {
      addToast({ type: 'error', message: '请完成滑动验证' })
      return
    }

    setLoading(true)
    try {
      const result = await login({
        username,
        password,
        geetest_challenge: geetestResult?.challenge,
        geetest_validate: geetestResult?.validate,
        geetest_seccode: geetestResult?.seccode,
      })

      if (result.success && result.token && result.refresh_token) {
        setAuth(result.token, result.refresh_token, {
          user_id: result.user_id!,
          username: result.username!,
          is_admin: result.is_admin!,
          account_limit: result.account_limit,
        })
        addToast({ type: 'success', message: result.message ?? '登录成功' })
        navigate('/dashboard')
      } else {
        addToast({ type: 'error', message: result.message || '登录失败' })
        resetGeetest()
      }
    } catch {
      addToast({ type: 'error', message: '登录失败，请检查网络连接' })
      resetGeetest()
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-900 transition-colors duration-200">
      <AuthNavbar systemName={loginBranding['login.system_name']} />

      <div className="flex-1 flex pt-14">
        <LoginBrandingPanel settings={loginBranding} />
        <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="w-full max-w-md"
          >
            <LoginMobileBranding settings={loginBranding} />
            <div className="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-5 sm:p-8">
              <div className="mb-6">
                <h2 className="text-xl vben-card-title text-slate-900 dark:text-white">管理员登录</h2>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3 sm:space-y-4">
                <div className="input-group">
                  <label className="input-label">用户名</label>
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="请输入用户名"
                      autoComplete="username"
                      className="input-ios pl-9"
                    />
                  </div>
                </div>
                <div className="input-group">
                  <label className="input-label">密码</label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="请输入密码"
                      autoComplete="current-password"
                      className="input-ios pl-9 pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? '隐藏密码' : '显示密码'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {loginCaptchaEnabled === true && (
                  <div className="input-group">
                    <label className="input-label">滑动验证</label>
                    <GeetestCaptcha
                      key={geetestKey}
                      onSuccess={setGeetestResult}
                      onError={(err) => addToast({ type: 'error', message: err })}
                      disabled={loading}
                    />
                  </div>
                )}

                <button type="submit" disabled={loading} className="w-full btn-ios-primary">
                  {loading ? <ButtonLoading /> : '登 录'}
                </button>
              </form>
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  )
}
