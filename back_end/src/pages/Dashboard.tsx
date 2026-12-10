import { useCallback, useEffect, useState } from 'react'
import { AreaChart } from '@mantine/charts'
import { Alert, Button, Card, Group, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core'
import { StatCard } from '@/components/StatCard'
import { api } from '@/lib/api'
import type { Overview } from '@/lib/types'

/** 自动刷新间隔（毫秒）：30 秒一次 */
const REFRESH_MS = 30_000

/** 把「距今多久」说成人话 */
function formatAgo(from: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - from) / 1000))
  if (seconds < 5) return '刚刚'
  if (seconds < 60) return `${seconds} 秒前`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.round(hours / 24)} 天前`
}

/**
 * 数据看板
 * ------------------------------------------------------------------
 * 关于「更新于」：
 *   这个时间戳是**接口层生成这次数据快照的时刻**（后端返回的 generatedAt），
 *   不是「某条数据最后变化的时间」，也不是「页面打开的时间」。
 *
 * 为什么之前看着不实时：
 *   早期版本只在组件挂载时取一次数（useEffect 依赖数组为空），
 *   页面再开着多久都不会再取 —— 别人发了新帖子，看板上的数字纹丝不动，
 *   而右上角那个「更新于」还是打开那一刻的时间，看着就更像数据卡住了。
 *
 * 现在：
 *   · 每 30 秒自动重新取一次数
 *   · 页面切到后台时暂停轮询，切回来立刻补一次（避免无谓请求）
 *   · 右上角有手动刷新按钮
 *   · 自动刷新失败不清空看板，只在角落提示一条警告
 */
export default function Dashboard() {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [warn, setWarn] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  /** 每秒走一格，用来把「N 秒前」显示成实时滚动的 */
  const [now, setNow] = useState(() => Date.now())

  /**
   * 取一次看板数据
   * @param silent 静默刷新（自动轮询用）：不出加载态，失败也不清空已有数据
   */
  const load = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true)
    try {
      const result = await api.overview(7)
      setData(result)
      setError(null)
      setWarn(null)
    } catch (err) {
      const message = err instanceof Error ? err.message : '加载失败'
      if (silent) {
        // 已经有数据了，只是这次没刷上：保留旧数据，只提示一句
        setWarn(`自动刷新失败：${message}`)
      } else {
        setError(message)
      }
    } finally {
      if (!silent) setRefreshing(false)
    }
  }, [])

  /* 首次加载 + 每 30 秒自动刷新 */
  useEffect(() => {
    void load()

    const timer = setInterval(() => {
      // 页面在后台时没必要轮询
      if (document.visibilityState === 'visible') void load(true)
    }, REFRESH_MS)

    return () => clearInterval(timer)
  }, [load])

  /* 页面从后台切回前台：立刻补一次，用户不用等下一个 30 秒 */
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void load(true)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [load])

  /* 秒级心跳，只用来刷新「N 秒前」 */
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  if (error) {
    return (
      <Alert color="red" title="看板加载失败" radius="md">
        {error}
        <Button size="xs" variant="light" mt="sm" onClick={() => void load()}>
          重试
        </Button>
      </Alert>
    )
  }

  if (!data) {
    return (
      <Stack gap="lg">
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} height={104} radius="md" animate />
          ))}
        </SimpleGrid>
        <Skeleton height={320} radius="md" animate />
      </Stack>
    )
  }

  const snapshotAt = new Date(data.generatedAt).getTime()

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={3}>数据看板</Title>
          <Text size="sm" c="dimmed">
            校园树洞的运营概览
          </Text>
        </div>
        <Group gap="sm" align="center">
          <Text size="xs" c="dimmed" ta="right">
            数据快照于 {new Date(data.generatedAt).toLocaleString('zh-CN')}
            <br />
            {formatAgo(snapshotAt, now)}刷新 · 每 30 秒自动更新
          </Text>
          <Button
            size="xs"
            variant="light"
            loading={refreshing}
            onClick={() => void load()}
          >
            立即刷新
          </Button>
        </Group>
      </Group>

      {warn && (
        <Alert color="yellow" title="数据可能不是最新的" radius="md">
          {warn}
          <Button size="xs" variant="light" mt="sm" onClick={() => void load()}>
            重试
          </Button>
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
        <StatCard label="树洞总数" value={data.totals.posts} icon="🌳" color="sage" />
        <StatCard label="评论总数" value={data.totals.comments} icon="💬" color="harbor" />
        <StatCard label="举报总数" value={data.totals.reports} icon="🚩" color="orange" />
        <StatCard
          label="待处理举报"
          value={data.totals.openReports}
          icon="⏳"
          color="red"
          hint={data.totals.openReports > 0 ? '需要尽快处理' : '暂无待办'}
        />
      </SimpleGrid>

      <Card withBorder shadow="sm" padding="lg" radius="md">
        <Group justify="space-between" mb="md">
          <Text fw={600}>近 7 天趋势</Text>
          <Text size="xs" c="dimmed">
            每日新增树洞与评论
          </Text>
        </Group>

        <AreaChart
          h={280}
          data={data.trend}
          dataKey="date"
          series={[
            { name: 'posts', label: '树洞', color: 'sage.6' },
            { name: 'comments', label: '评论', color: 'harbor.6' },
          ]}
          curveType="linear"
          withLegend
          withDots={false}
        />
      </Card>
    </Stack>
  )
}
