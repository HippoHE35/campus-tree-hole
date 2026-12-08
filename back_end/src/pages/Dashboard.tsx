import { useEffect, useState } from 'react'
import { AreaChart } from '@mantine/charts'
import { Alert, Card, Group, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core'
import { StatCard } from '@/components/StatCard'
import { api } from '@/lib/api'
import type { Overview } from '@/lib/types'

/**
 * 数据看板
 */
export default function Dashboard() {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true

    api
      .overview(7)
      .then((result) => {
        if (alive) setData(result)
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '加载失败')
      })

    return () => {
      alive = false
    }
  }, [])

  if (error) {
    return (
      <Alert color="red" title="看板加载失败" radius="md">
        {error}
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

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={3}>数据看板</Title>
          <Text size="sm" c="dimmed">
            校园树洞的运营概览
          </Text>
        </div>
        <Text size="xs" c="dimmed">
          更新于 {new Date(data.generatedAt).toLocaleString('zh-CN')}
        </Text>
      </Group>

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
