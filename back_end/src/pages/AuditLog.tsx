import { useCallback, useEffect, useState } from 'react'
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Pagination,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core'
import { api } from '@/lib/api'
import type { AdminAudit, Paged } from '@/lib/types'

/** 每页条数 */
const PAGE_SIZE = 20

/**
 * 操作动作 → 中文标签
 * ------------------------------------------------------------------
 * 后端记录的是机器可读的 action 标识（post.delete / report.update ...），
 * 直接展示给管理员不好看；这里做一次映射。
 * 映射表里没有的动作会原样显示 action —— 宁可显示英文，
 * 也不要让一条真实的后台操作「查无此项」地消失掉。
 */
const ACTION_LABELS: Record<string, { label: string; color: string }> = {
  'post.delete': { label: '删除树洞', color: 'red' },
  'post.soft_delete': { label: '隐藏树洞', color: 'yellow' },
  'post.restore': { label: '恢复树洞', color: 'teal' },
  'post.update': { label: '修改树洞正文', color: 'blue' },
  'comment.delete': { label: '删除评论', color: 'red' },
  'report.update': { label: '更新举报状态', color: 'blue' },
  'report.handle_remove_post': { label: '处理举报并删除帖子', color: 'red' },
  'report.clear_processed': { label: '清理已处理举报', color: 'gray' },
}

/**
 * 操作日志
 * ------------------------------------------------------------------
 * 站点是公开的，管理员口令一旦泄露，没有操作日志就完全查不出痕迹。
 * 后台每一次写操作（删帖、删评、改举报状态、恢复帖子）都会在这里留一条。
 *
 * 数据来自 admin_audit_log 表 —— 如果数据库还没执行第 6 段升级脚本，
 * 这张表不存在，接口会返回空列表并带 degraded 标记，这里给出明确提示。
 */
export default function AuditLog() {
  const [data, setData] = useState<Paged<AdminAudit> | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [loadedAt, setLoadedAt] = useState<number | null>(null)

  const load = useCallback(async (targetPage: number) => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.audit(targetPage, PAGE_SIZE)
      setData(result)
      setLoadedAt(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(page)
  }, [load, page])

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={3}>操作日志</Title>
          <Text size="sm" c="dimmed">
            共 {data?.total ?? 0} 条记录 · 后台的每一次写操作都会自动留痕
            {loadedAt ? ` · 最后刷新 ${new Date(loadedAt).toLocaleTimeString('zh-CN')}` : ''}
          </Text>
        </div>

        <Group gap="xs">
          <Button
            variant="default"
            loading={loading}
            onClick={() => void load(page)}
            title="重新拉取最新数据"
          >
            刷新
          </Button>
        </Group>
      </Group>

      {error ? (
        <Alert color="red" title="出错了" radius="md">
          {error}
        </Alert>
      ) : null}

      {data?.degraded ? (
        <Alert color="yellow" title="数据库还没有升级" radius="md">
          还没有找到审计日志表。请先在 Supabase 的 SQL Editor 里执行第 6 段升级脚本
          （<code>supabase/parts/6-软删除与归属信任.sql</code>），再刷新本页。
        </Alert>
      ) : null}

      <Card withBorder shadow="sm" padding="md" radius="md">
        {loading && !data ? (
          <Group justify="center" py="xl">
            <Loader size="sm" />
            <Text size="sm" c="dimmed">
              加载中…
            </Text>
          </Group>
        ) : (
          <>
            <Table.ScrollContainer minWidth={760}>
              <Table verticalSpacing="sm" striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>时间</Table.Th>
                    <Table.Th>操作</Table.Th>
                    <Table.Th>对象</Table.Th>
                    <Table.Th>详情</Table.Th>
                    <Table.Th>操作者</Table.Th>
                  </Table.Tr>
                </Table.Thead>

                <Table.Tbody>
                  {(data?.items ?? []).map((entry) => {
                    const action = ACTION_LABELS[entry.action]
                    return (
                      <Table.Tr key={entry.id}>
                        <Table.Td>
                          <Text size="xs" c="dimmed">
                            {new Date(entry.createdAt).toLocaleString('zh-CN')}
                          </Text>
                        </Table.Td>

                        <Table.Td>
                          <Badge color={action?.color ?? 'gray'} variant="light">
                            {action?.label ?? entry.action}
                          </Badge>
                        </Table.Td>

                        <Table.Td>
                          <Text size="xs" c="dimmed">
                            {entry.targetType ? (
                              <>
                                {entry.targetType}
                                {entry.targetId ? ` · ${entry.targetId.slice(0, 8)}` : ''}
                              </>
                            ) : (
                              '—'
                            )}
                          </Text>
                        </Table.Td>

                        <Table.Td>
                          <Text size="xs" c="dimmed" className="cell-clamp">
                            {Object.keys(entry.detail ?? {}).length > 0
                              ? JSON.stringify(entry.detail)
                              : '—'}
                          </Text>
                        </Table.Td>

                        <Table.Td>
                          <Text size="xs" c="dimmed">
                            {entry.actor || 'admin'}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    )
                  })}

                  {(data?.items.length ?? 0) === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={5}>
                        <Text size="sm" c="dimmed" ta="center" py="xl">
                          还没有操作记录
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : null}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>

            <Group justify="space-between" mt="md">
              <Text size="xs" c="dimmed">
                第 {page} / {totalPages} 页
              </Text>
              <Pagination value={page} onChange={setPage} total={totalPages} size="sm" />
            </Group>
          </>
        )}
      </Card>
    </Stack>
  )
}
