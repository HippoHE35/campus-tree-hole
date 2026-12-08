import { Outlet } from 'react-router-dom'

/**
 * 布局壳：所有页面共用的最外层容器
 */
export default function Layout() {
  return (
    <div className="min-h-dvh bg-paper">
      <Outlet />
    </div>
  )
}
