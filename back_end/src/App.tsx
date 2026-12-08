import { Navigate, Route, Routes } from 'react-router-dom'
import { AdminLayout } from '@/components/AdminLayout'
import { RequireAuth } from '@/components/RequireAuth'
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
 */
export default function App() {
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
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
