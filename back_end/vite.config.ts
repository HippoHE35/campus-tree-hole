import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

// Vite 配置：React 18 + Mantine 7 + 路径别名 @ -> src
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: true,
    // 5100：8000/5000/4000 被「公司企业官网」作业占用，8100 是手机端前台
    port: 5100,
    proxy: {
      // 后台所有数据请求都走 back_end_api，避免浏览器直连 Supabase
      '/api': {
        target: 'http://127.0.0.1:4100',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        // 把体积大的第三方库单独拆包，避免首屏加载一个巨大的 JS
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          // charts 与 mantine 有互相依赖，放同一个 chunk 避免循环引用告警
          mantine: ['@mantine/core', '@mantine/hooks', '@mantine/charts', 'recharts'],
        },
      },
    },
  },
})
