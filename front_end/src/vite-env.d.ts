/// <reference types="vite/client" />

/**
 * 声明项目用到的环境变量类型
 * 只有 VITE_ 前缀的变量会被注入到浏览器端代码里
 */
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_ANON_KEY: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
