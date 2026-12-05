/** 登录页登录状态检查及品牌、滑块验证设置加载。 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { verifyToken, getLoginCaptchaStatus, getLoginBrandingSettings } from '@/api/auth'
import { getDefaultLoginBrandingSettings } from '@/api/settings'

export function useLoginPageSettings(isAuthenticated: boolean) {
  const navigate = useNavigate()
  const [loginCaptchaEnabled, setLoginCaptchaEnabled] = useState<boolean | null>(null)
  const [loginBranding, setLoginBranding] = useState(() => getDefaultLoginBrandingSettings())

  // 已登录则直接进入系统
  useEffect(() => {
    if (isAuthenticated) {
      navigate('/dashboard')
      return
    }

    const token = localStorage.getItem('auth_token')
    if (token) {
      verifyToken()
        .then((result) => {
          if (result.authenticated) {
            navigate('/dashboard')
          }
        })
        .catch(() => {
          localStorage.removeItem('auth_token')
        })
    }
  }, [isAuthenticated, navigate])

  useEffect(() => {
    getLoginCaptchaStatus()
      .then((result) => setLoginCaptchaEnabled(result.enabled))
      .catch(() => {})

    getLoginBrandingSettings()
      .then((result) => setLoginBranding(result))
      .catch(() => {})
  }, [])

  return { loginCaptchaEnabled, loginBranding }
}
