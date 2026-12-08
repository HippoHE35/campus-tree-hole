import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

/**
 * 顶层错误边界：兜住渲染期异常，避免整页白屏
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[校园树洞] 渲染异常：', error, info)
  }

  override render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-paper px-8 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/10 text-xl">
          ⚠️
        </div>
        <p className="text-base font-medium text-ink">页面出了点问题</p>
        <p className="max-w-sm text-sm leading-6 text-ink-faint">{error.message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-1 rounded-full bg-sage px-5 py-2 text-sm font-medium text-white transition active:scale-95"
        >
          重新加载
        </button>
      </div>
    )
  }
}
