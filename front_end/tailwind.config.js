/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // 纸感底色：带一点绿的米白，清新但不刺眼
        paper: {
          DEFAULT: '#F5F8F6',
          soft: '#EDF2EF',
          card: '#FFFFFF',
          raise: '#E9EFEB',
        },
        // 正文墨色：偏绿灰的深色，比纯黑柔和
        ink: {
          DEFAULT: '#2F3E37',
          soft: '#687A70',
          faint: '#7E8E86',
        },
        // 主色：鼠尾草绿
        sage: {
          DEFAULT: '#57A183',
          soft: '#93C9B3',
          deep: '#3E8168',
        },
        // 辅色：雾霭蓝
        harbor: {
          DEFAULT: '#7BA8C6',
          soft: '#A8CBE0',
          deep: '#4F819F',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        // 树洞内容用衬线体，像信笺
        serif: ['"Songti SC"', '"Noto Serif SC"', 'Georgia', '"Times New Roman"', 'serif'],
      },
      borderRadius: {
        '4xl': '2rem',
      },
      boxShadow: {
        // 浅色底上的阴影要轻，靠层次而不是对比
        card: '0 2px 10px -2px rgba(47, 62, 55, 0.08), 0 1px 2px rgba(47, 62, 55, 0.04)',
        lift: '0 10px 30px -12px rgba(47, 62, 55, 0.18)',
        glow: '0 0 0 1px rgba(87, 161, 131, 0.16), 0 8px 22px -12px rgba(87, 161, 131, 0.45)',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'pop-in': {
          '0%': { opacity: '0', transform: 'scale(0.92)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.4s ease-out both',
        'pop-in': 'pop-in 0.3s cubic-bezier(0.34, 1.56, 0.64, 1) both',
      },
    },
  },
  plugins: [],
}
