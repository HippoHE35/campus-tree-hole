import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import CreatePost from '@/pages/CreatePost'
import Home from '@/pages/Home'
import Layout from '@/pages/Layout'
import MyPosts from '@/pages/MyPosts'
import NotFound from '@/pages/NotFound'
import PostDetail from '@/pages/PostDetail'

/**
 * 路由表（React Router v6）
 *   /            树洞广场
 *   /create      发帖
 *   /post/:id    帖子详情
 *   /my          我的树洞（这台设备发过的帖子，可逐条删除）
 */
export const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <Home /> },
      { path: 'create', element: <CreatePost /> },
      { path: 'post/:id', element: <PostDetail /> },
      { path: 'my', element: <MyPosts /> },
      { path: '*', element: <NotFound /> },
    ],
  },
])

export default function App() {
  return (
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  )
}
