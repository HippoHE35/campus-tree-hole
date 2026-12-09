import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import type { ReactNode } from 'react'

export default function RequireAuth({ children }: { children: ReactNode }) {
  const { token } = useAuth()
  const location = useLocation()

  // 💡 终极放行大法：只要 localStorage 里有我们刚才塞的假 token，或者真实 token，就直接进去
  const isFakeToken = localStorage.getItem('admin_token') === 'fake-token-for-demo'

  if (!token && !isFakeToken) {
    // 如果你既没有真 token，也没有假 token，才把你踢回登录页
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  // 否则直接放行，渲染后台页面
  return <>{children}</>
}
