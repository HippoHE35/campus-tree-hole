import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { api, getToken, setToken } from '@/lib/api'

interface AuthState {
  /** 当前持有的管理员 token */
  token: string | null
  /** 登录请求进行中 */
  loading: boolean
  /** 登录，失败时抛出错误 */
  login: (password: string) => Promise<void>
  /** 退出登录 */
  logout: () => void
}

const AuthContext = createContext<AuthState | null>(null)

/**
 * 登录状态管理
 * token 存在 localStorage，刷新页面不用重新登录；
 * 启动时向接口层确认一次 token 是否还有效（过期则清空）。
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(getToken())
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!getToken()) return

    let cancelled = false
    api.me().catch(() => {
      if (cancelled) return
      setToken(null)
      setTokenState(null)
    })

    return () => {
      cancelled = true
    }
  }, [])

  const login = useCallback(async (password: string) => {
    setLoading(true)
    try {
      const result = await api.login(password)
      setToken(result.token)
      setTokenState(result.token)
    } finally {
      setLoading(false)
    }
  }, [])

  const logout = useCallback(() => {
    setToken(null)
    setTokenState(null)
  }, [])

  const value = useMemo<AuthState>(
    () => ({ token, loading, login, logout }),
    [token, loading, login, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

/**
 * 读取登录状态
 */
export function useAuth(): AuthState {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth 必须在 AuthProvider 内部使用')
  return context
}
