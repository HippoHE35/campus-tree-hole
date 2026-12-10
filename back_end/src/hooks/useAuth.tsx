import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { api, ApiError, getToken, setToken, UNAUTHORIZED_EVENT } from '@/lib/api'

interface AuthState {
  /** 当前持有的管理员 token */
  token: string | null
  /** 登录请求进行中 */
  loading: boolean
  /** 上一次会话是否因令牌失效而中断（用于在登录页给出提示） */
  expired: boolean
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
  const [expired, setExpired] = useState(false)

  useEffect(() => {
    if (!getToken()) return

    let cancelled = false
    api.me().catch((err: unknown) => {
      if (cancelled) return
      // 只有接口明确说「令牌无效」（401）才清掉登录态。
      // 网络抖动、接口临时不可用不该把用户踢出去。
      if (err instanceof ApiError && err.status === 401) {
        setToken(null)
        setTokenState(null)
      }
    })

    return () => {
      cancelled = true
    }
  }, [])

  /**
   * 监听「令牌失效」广播
   * ------------------------------------------------------------------
   * 服务端换密钥 / 改口令后，浏览器里那个旧 token 立刻失效，
   * 任何接口都会返回 401。这里收到广播就清掉登录态，
   * RequireAuth 会自动把用户送回登录页，而不是让他对着一屏红框发呆。
   */
  useEffect(() => {
    const onUnauthorized = () => {
      setExpired(true)
      setTokenState(null)
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    }
  }, [])

  const login = useCallback(async (password: string) => {
    setLoading(true)
    try {
      const result = await api.login(password)
      setToken(result.token)
      setTokenState(result.token)
      setExpired(false)
    } finally {
      setLoading(false)
    }
  }, [])

  const logout = useCallback(() => {
    setToken(null)
    setTokenState(null)
    setExpired(false)
  }, [])

  const value = useMemo<AuthState>(
    () => ({ token, loading, expired, login, logout }),
    [token, loading, expired, login, logout],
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
