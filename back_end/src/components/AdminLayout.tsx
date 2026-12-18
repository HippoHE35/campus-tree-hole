import {
  AppShell,
  Burger,
  Button,
  Group,
  NavLink as MantineNavLink,
  Stack,
  Text,
  ThemeIcon,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { NavLink as RouterNavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'

/** 侧边栏菜单 */
const NAV_ITEMS = [
  { to: '/', label: '数据看板', icon: '📊', end: true },
  { to: '/posts', label: '树洞管理', icon: '🌳', end: false },
  { to: '/comments', label: '评论管理', icon: '💬', end: false },
  { to: '/reports', label: '举报处理', icon: '🚩', end: false },
  { to: '/audit', label: '操作日志', icon: '📝', end: false },
]

/**
 * 后台整体框架：左侧菜单 + 顶部栏 + 内容区
 */
export function AdminLayout() {
  const [opened, { toggle }] = useDisclosure()
  const { logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const handleLogout = () => {
    logout()
    navigate('/login', { replace: true })
  }

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 216, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="lg"
    >
      {/* 顶栏 */}
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="sm">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" />
            <Text fw={600} size="lg" c="ink.8">
              树洞 · 管理后台
            </Text>
          </Group>

          <Group gap="sm">
            <Button
              component="a"
              href="/"
              target="_blank"
              variant="subtle"
              color="gray"
              size="xs"
            >
              看看前台
            </Button>
            <Button variant="light" color="gray" size="xs" onClick={handleLogout}>
              退出登录
            </Button>
          </Group>
        </Group>
      </AppShell.Header>

      {/* 侧边栏 */}
      <AppShell.Navbar p="sm">
        <Stack gap={4}>
          {NAV_ITEMS.map((item) => (
            <MantineNavLink
              key={item.to}
              component={RouterNavLink}
              to={item.to}
              end={item.end}
              label={item.label}
              leftSection={<ThemeIcon variant="light" size="md">{item.icon}</ThemeIcon>}
              onClick={() => opened && toggle()}
            />
          ))}
        </Stack>

        <Text size="xs" c="dimmed" mt="auto" px="xs" pt="md">
          匿名倾诉平台 · 管理端
          <br />
          当前路径：{location.pathname}
        </Text>
      </AppShell.Navbar>

      {/* 内容区 */}
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  )
}
