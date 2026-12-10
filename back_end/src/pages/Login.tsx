import { useEffect, useState, type FormEvent } from 'react'
import {
  Alert,
  Button,
  Card,
  Center,
  PasswordInput,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'

/**
 * 管理员登录页
 */
export default function Login() {
  const { login, token, loading, expired } = useAuth()
  const navigate = useNavigate()

  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)

  // 已登录直接进后台
  useEffect(() => {
    if (token) navigate('/', { replace: true })
  }, [token, navigate])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()

    if (!password.trim()) {
      setError('请输入管理员口令')
      return
    }

    setError(null)
    try {
      await login(password)
      navigate('/', { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请重试')
    }
  }

  return (
    <Center mih="100vh" bg="#F5F8F6">
      <Card w={400} maw="92vw" withBorder shadow="md" radius="lg" padding="xl">
        <Stack gap="lg">
          <Stack gap={6} align="center">
            <ThemeIcon size={52} radius="xl" variant="light" color="sage">
              <span style={{ fontSize: 26 }}>🌳</span>
            </ThemeIcon>
            <Title order={3}>校园树洞 · 管理后台</Title>
            <Text size="sm" c="dimmed">
              请输入管理员口令
            </Text>
          </Stack>

          <form onSubmit={handleSubmit}>
            <Stack gap="md">
              <PasswordInput
                label="管理员口令"
                placeholder="请输入口令"
                value={password}
                onChange={(event) => setPassword(event.currentTarget.value)}
                size="md"
                autoFocus
              />

              {expired ? (
                <Alert color="orange" variant="light" title="登录状态已失效">
                  上一次会话的凭证已过期（服务端密钥可能已更新），请重新登录。
                </Alert>
              ) : null}

              {error ? (
                <Alert color="red" variant="light" title="登录失败">
                  {error}
                </Alert>
              ) : null}

              <Button type="submit" fullWidth size="md" loading={loading}>
                登录后台
              </Button>
            </Stack>
          </form>

          <Text size="xs" c="dimmed" ta="center">
            开发环境默认口令：admin123456
            <br />
            （线上请通过环境变量 ADMIN_PASSWORD_HASH 覆盖）
          </Text>
        </Stack>
      </Card>
    </Center>
  )
}
