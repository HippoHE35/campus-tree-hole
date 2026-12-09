import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import type { ReactNode } from 'react'

// 💡 注意这里：去掉了 default，改用具名导出，匹配 App.tsx 的用法
export function RequireAuth({ children }: { children: ReactNode }) {
  const { token } = useAuth()
  const location = useLocation()

  const isFakeToken = localStorage.getItem('admin_token') === 'fake-token-for-demo'

  if (!token && !isFakeToken) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  return <>{children}</>
}

// 顺便加一个 default 导出，防患于未然
export default RequireAuth
