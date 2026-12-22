// 中性灰（参照 ChatGPT）：页面里写的 slate-*、gray-* 都用这一套
const neutral = {
  50: '#f7f7f7',
  100: '#f1f1f1',
  200: '#e6e6e6',
  300: '#d6d6d6',
  400: '#a3a3a3',
  500: '#737373',
  600: '#5d5d5d',
  700: '#424242',
  800: '#2f2f2f',
  900: '#212121',
  950: '#0d0d0d',
}
const cssColor = (name) => `rgb(var(--${name}) / <alpha-value>)`
const shades = (keys, value) => Object.fromEntries(keys.map((key) => [key, value]))

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      // 页面里写的 blue-* 是「主题色」的意思：填充用黄色，浅底用灰，文字和边框用墨色。
      // 颜色变量在 theme.css 里，深色模式跟着变。
      backgroundColor: {
        blue: {
          ...shades([50, 100], cssColor('ui-soft')),
          ...shades([200, 300], cssColor('ui-soft-strong')),
          ...shades([400, 500], cssColor('theme-primary-500')),
          ...shades([600, 700], cssColor('theme-primary-600')),
          ...shades([800, 900, 950], cssColor('ui-soft-strong')),
        },
      },
      textColor: { blue: shades([50, 100, 200, 300, 400, 500, 600, 700, 800, 900], cssColor('ui-ink')) },
      borderColor: {
        blue: {
          ...shades([100, 200, 300, 700, 800, 900], cssColor('ui-line')),
          ...shades([400, 500, 600], cssColor('ui-ink')),
        },
      },
      ringColor: { blue: shades([100, 200, 300, 400, 500, 600, 700, 800], 'rgb(var(--ui-ink) / .18)') },
      colors: {
        slate: neutral,
        gray: neutral,
        // 主色调 - 闲鱼黄色系
        primary: {
          50: '#fffbeb',
          100: '#fef3c7',
          200: '#fde68a',
          300: '#fcd34d',
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
          700: '#b45309',
          800: '#92400e',
          900: '#78350f',
        },
        // 闲鱼橙色点缀
        xianyu: {
          light: '#fff7ed',
          DEFAULT: '#ff6600',
          dark: '#ea580c',
        },
        // 背景色
        background: {
          DEFAULT: '#f8fafc',
          secondary: '#ffffff',
          tertiary: '#f1f5f9',
        },
        // 边框色
        border: {
          DEFAULT: '#e2e8f0',
          light: '#f1f5f9',
        },
        // 文字色
        foreground: {
          DEFAULT: '#1e293b',
          secondary: '#64748b',
          muted: '#94a3b8',
        },
      },
      borderRadius: {
        DEFAULT: '6px',
        md: '10px',
        lg: '12px',
        xl: '16px',
        '2xl': '20px',
        '3xl': '24px',
        'ios': '20px',
        'ios-lg': '24px',
        'ios-xl': '28px',
      },
      fontWeight: { bold: '600' },
      boxShadow: {
        sm: '0 0 #0000',
        DEFAULT: '0 0 #0000',
        md: '0 0 0 .5px rgb(0 0 0 / .06), 0 4px 12px rgb(0 0 0 / .05)',
        lg: '0 0 0 .5px rgb(0 0 0 / .08), 0 12px 32px rgb(0 0 0 / .1)',
        xl: '0 0 0 .5px rgb(0 0 0 / .08), 0 12px 32px rgb(0 0 0 / .12)',
        '2xl': '0 0 0 .5px rgb(0 0 0 / .08), 0 12px 32px rgb(0 0 0 / .16)',
        'ios': '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
        'ios-md': '0 8px 16px -4px rgba(0, 0, 0, 0.08), 0 4px 8px -4px rgba(0, 0, 0, 0.04)',
        'ios-lg': '0 12px 24px -6px rgba(0, 0, 0, 0.1), 0 6px 12px -6px rgba(0, 0, 0, 0.05)',
        'glass': '0 8px 32px rgba(0, 0, 0, 0.08), inset 0 1px 0 0 rgba(255, 255, 255, 0.6)',
      },
      backdropBlur: {
        'ios': '20px',
      },
      animation: {
        'fade-in': 'fadeIn 0.3s ease-out',
        'slide-up': 'slideUp 0.3s ease-out',
        'slide-down': 'slideDown 0.3s ease-out',
        'scale-in': 'scaleIn 0.2s ease-out',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        slideDown: {
          '0%': { opacity: '0', transform: 'translateY(-10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        scaleIn: {
          '0%': { opacity: '0', transform: 'scale(0.95)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
      },
    },
  },
  plugins: [],
}
