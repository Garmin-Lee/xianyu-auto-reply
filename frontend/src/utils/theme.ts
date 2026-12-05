/**
 * 主题：固定主题色 #FFE60F（不再提供主题色 / 炫彩效果 / 字体等个性化设置）。
 *
 * --theme-primary-* 是填充色阶（按钮、选中态、背景），#FFE60F 很亮，
 * 所以填充色上的文字统一用 --theme-on-primary（深色），
 * 白底上的「主题色文字」统一用 --theme-primary-text（深橄榄黄，保证可读）。
 */

export type ThemeMode = 'light' | 'dark'

export const THEME_MODE_STORAGE_KEY = 'theme'

/** 主题色 #FFE60F = rgb(255 230 15) 的固定色阶 */
const PALETTE = {
  50: '255 252 231',
  100: '255 248 204',
  200: '255 242 153',
  300: '255 237 102',
  400: '255 234 56',
  500: '255 230 15',
  600: '230 205 0',
  700: '191 170 0',
  800: '128 114 0',
  900: '77 69 0',
} as const

const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif'

const setCssVariable = (name: string, value: string) => {
  document.documentElement.style.setProperty(name, value)
}

/** 写入固定主题变量。参数仅为兼容旧调用（会忽略后端保存的主题设置）。 */
export const applyThemeSettings = (_settings?: unknown): void => {
  if (typeof document === 'undefined') {
    return
  }

  const root = document.documentElement
  root.dataset.themeEffect = 'solid'
  delete root.dataset.themeColorPreset
  delete root.dataset.themeFontFamily

  for (const [shade, value] of Object.entries(PALETTE)) {
    setCssVariable(`--theme-primary-${shade}`, value)
  }
  setCssVariable('--theme-gradient-from', PALETTE[500])
  setCssVariable('--theme-gradient-via', PALETTE[400])
  setCssVariable('--theme-gradient-to', PALETTE[600])
  setCssVariable('--theme-font-family', FONT_FAMILY)
}

const getSystemPreferredThemeMode = (): ThemeMode => {
  if (typeof window === 'undefined') {
    return 'light'
  }

  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

const getStoredThemeMode = (): ThemeMode | null => {
  if (typeof window === 'undefined') {
    return null
  }

  const storedMode = window.localStorage.getItem(THEME_MODE_STORAGE_KEY)
  return storedMode === 'dark' || storedMode === 'light' ? storedMode : null
}

export const getCurrentThemeMode = (): ThemeMode => {
  if (typeof document === 'undefined') {
    return 'light'
  }

  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

export const applyThemeMode = (mode: ThemeMode): ThemeMode => {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return mode
  }

  document.documentElement.classList.toggle('dark', mode === 'dark')
  window.localStorage.setItem(THEME_MODE_STORAGE_KEY, mode)
  return mode
}

export const initializeThemeMode = (): ThemeMode => {
  const mode = getStoredThemeMode() ?? getSystemPreferredThemeMode()
  return applyThemeMode(mode)
}

export const toggleThemeMode = (): ThemeMode => {
  return applyThemeMode(getCurrentThemeMode() === 'dark' ? 'light' : 'dark')
}
