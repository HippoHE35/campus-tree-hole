import { configErrorMessage } from '@/lib/supabaseClient'

/**
 * Supabase 未配置时的引导页
 * （放在 main.tsx 入口处渲染，避免整页白屏）
 */
export function ConfigError() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-paper px-8 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-sage/12 text-2xl">
        🔑
      </div>

      <h1 className="text-lg font-medium text-ink">Supabase 还没配置好</h1>
      <p className="max-w-sm text-sm leading-6 text-ink-faint">{configErrorMessage}</p>

      <pre className="w-full max-w-sm overflow-x-auto rounded-2xl bg-paper-card p-4 text-left text-[12px] leading-6 text-harbor-deep shadow-card ring-1 ring-black/[0.05]">
        {`VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=你的anon密钥`}
      </pre>
    </div>
  )
}
