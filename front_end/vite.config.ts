import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

// Vite 配置：React 18 + 路径别名 @ -> src
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: true, // 允许局域网内手机真机调试
    // 用 8100 而不是 8000：8000/5000/4000 已被「公司企业官网」作业占用，避免端口冲突
    port: 8100,
    // 这些目录会被外部程序锁文件（无头浏览器、写日志等），
    // 一旦被文件监听器盯上，Vite 会抛 EBUSY 直接崩掉整个 dev server
    watch: {
      ignored: ['**/.edge-profile/**', '**/.edge-probe/**', '**/screenshots/**'],
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
})
