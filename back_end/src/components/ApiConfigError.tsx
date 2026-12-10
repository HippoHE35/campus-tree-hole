import { Alert, Button, Card, Code, Container, Stack, Text, Title } from '@mantine/core'

/**
 * 接口地址未配置时的引导页
 * ------------------------------------------------------------------
 * 线上部署如果忘了配 VITE_API_BASE，请求会打到本站点的 /api/ 路径，
 * 被 SPA 回退规则接管后返回首页 HTML。这里提前拦下来，
 * 直接告诉使用者该去哪个页面配什么变量，而不是让它永远转圈。
 */
export function ApiConfigError() {
  return (
    <Container size="sm" py={80}>
      <Stack gap="lg">
        <Title order={2}>后台接口地址没配好</Title>

        <Alert color="orange" title="需要配置一个环境变量" radius="md">
          当前部署没有设置 <Code>VITE_API_BASE</Code>，后台无法连接接口层与数据库。
        </Alert>

        <Card withBorder shadow="sm" radius="md" padding="lg">
          <Stack gap="sm">
            <Text size="sm" fw={600}>
              修复步骤
            </Text>
            <Text size="sm" c="dimmed">
              1. 打开 Cloudflare 控制台 → Workers &amp; Pages → 找到本项目
            </Text>
            <Text size="sm" c="dimmed">
              2. 进入 Settings → Environment variables
            </Text>
            <Text size="sm" c="dimmed">
              3. 添加变量 <Code>VITE_API_BASE</Code>，值填接口层（Pages Functions）的地址，例如
            </Text>
            <Code block>https://campus-tree-hole-api.pages.dev</Code>
            <Text size="sm" c="dimmed">
              4. Production 和 Preview 都勾上 → Save and Deploy（会重新构建）
            </Text>
            <Text size="sm" c="dimmed">
              5. 注意不要填 <Code>xxx.workers.dev</Code>：该域名在国内被 DNS 污染 +
              SNI 封禁，无法访问，接口层必须用 <Code>xxx.pages.dev</Code>
            </Text>
          </Stack>
        </Card>

        <Button component="a" href="/login" variant="light" w="fit-content">
          去登录页看看
        </Button>
      </Stack>
    </Container>
  )
}
