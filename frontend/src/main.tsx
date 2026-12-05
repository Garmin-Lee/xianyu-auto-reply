import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles/globals.css'
import './styles/theme.css'

// 发版后，之前打开的旧页面会去加载已不存在的旧代码分片：自动刷新一次拿到新版本（10 秒内不重复刷新，避免死循环）。
window.addEventListener('vite:preloadError', (event) => {
  const key = 'xy_chunk_reload_at'
  const last = Number(sessionStorage.getItem(key) || 0)
  if (Date.now() - last > 10_000) {
    sessionStorage.setItem(key, String(Date.now()))
    event.preventDefault()
    window.location.reload()
  }
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
