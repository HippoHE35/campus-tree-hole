import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AdminLayout } from '@/components/AdminLayout'
import { ApiConfigError } from '@/components/ApiConfigError'
import { RequireAuth } from '@/components/RequireAuth'
import { isApiConfigured } from '@/lib/api'
import AuditLog from '@/pages/AuditLog'
import CommentsManage from '@/pages/CommentsManage'
import Dashboard from '@/pages/Dashboard'
import Login from '@/pages/Login'
import PostsManage from '@/pages/PostsManage'
import ReportsManage from '@/pages/ReportsManage'

/**
 * 后台路由表（React Router v6）
 *   /login           管理员登录
 *   /                数据看板
 *   /posts           树洞管理
 *   /comments        评论管理
 *   /reports         举报处理
 *   /audit           操作日志（后台每一次写操作的留痕）
 */
export default function App() {
  const location = useLocation()

  // 线上没配 VITE_API_BASE 时，除了登录页外全部换成引导页
  // （登录页保留，好让用户看到接口返回的具体错误信息）
  if (!isApiConfigured && location.pathname !== '/login') {
    return <ApiConfigError />
  }

  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route
        element={
          <RequireAuth>
            <AdminLayout />
          </RequireAuth>
        }
      >
        <Route path="/" element={<Dashboard />} />
        <Route path="/posts" element={<PostsManage />} />
        <Route path="/comments" element={<CommentsManage />} />
        <Route path="/reports" element={<ReportsManage />} />
        <Route path="/audit" element={<AuditLog />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
