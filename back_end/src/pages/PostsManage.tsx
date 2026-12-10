import { useCallback, useEffect, useState } from 'react'
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Pagination,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { api } from '@/lib/api'
import type { AdminPost, Paged } from '@/lib/types'

/** 每页条数 */
const PAGE_SIZE = 10

/**
 * 树洞管理：查看 / 搜索 / 删除
 */
export default function PostsManage() {
  const [data, setData] = useState<Paged<AdminPost> | null>(null)
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 本地记录最后一次成功拉到数据的时刻，用来显示「最后刷新」 */
  const [loadedAt, setLoadedAt] = useState<number | null>(null)

  const [target, setTarget] = useState<AdminPost | null>(null)
  const [opened, { open, close }] = useDisclosure(false)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async (targetPage: number, kw: string) => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.posts(targetPage, PAGE_SIZE, kw)
      setData(result)
      setLoadedAt(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(page, search)
  }, [load, page, search])

  /** 打开删除确认弹窗 */
  const confirmDelete = (post: AdminPost) => {
    setTarget(post)
    open()
  }

  /** 确认删除 */
  const handleDelete = async () => {
    if (!target) return
    setDeleting(true)
    try {
      await api.deletePost(target.id)
      close()
      // 删掉当前页最后一条时回退一页
      const remain = (data?.items.length ?? 1) - 1
      if (remain === 0 && page > 1) setPage(page - 1)
      else void load(page, search)
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={3}>树洞管理</Title>
          <Text size="sm" c="dimmed">
            共 {data?.total ?? 0} 条 · 删除后其评论与举报会一并清除
            {loadedAt ? ` · 最后刷新 ${new Date(loadedAt).toLocaleTimeString('zh-CN')}` : ''}
          </Text>
        </div>

        <Group gap="xs">
          <TextInput
            placeholder="搜索正文关键词"
            value={keyword}
            onChange={(event) => setKeyword(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                setPage(1)
                setSearch(keyword.trim())
              }
            }}
            w={220}
          />
          <Button
            onClick={() => {
              setPage(1)
              setSearch(keyword.trim())
            }}
          >
            搜索
          </Button>
          <Button
            variant="default"
            loading={loading}
            onClick={() => void load(page, search)}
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
            <Table.ScrollContainer minWidth={780}>
              <Table verticalSpacing="sm" striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>正文</Table.Th>
                    <Table.Th>配图</Table.Th>
                    <Table.Th>举报数</Table.Th>
                    <Table.Th>发布时间</Table.Th>
                    <Table.Th style={{ width: 70 }}>操作</Table.Th>
                  </Table.Tr>
                </Table.Thead>

                <Table.Tbody>
                  {(data?.items ?? []).map((post) => (
                    <Table.Tr key={post.id}>
                      <Table.Td maw={380}>
                        <Text size="sm" className="cell-clamp">
                          {post.content}
                        </Text>
                        <Text size="xs" c="dimmed" mt={4}>
                          ID：{post.id.slice(0, 8)}
                        </Text>
                      </Table.Td>

                      <Table.Td>
                        {post.imageUrl ? (
                          <img
                            src={post.imageUrl}
                            alt="配图"
                            style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 8 }}
                          />
                        ) : (
                          <Text size="xs" c="dimmed">
                            无
                          </Text>
                        )}
                      </Table.Td>

                      <Table.Td>
                        {post.reportCount > 0 ? (
                          <Badge color="red" variant="light">
                            {post.reportCount}
                          </Badge>
                        ) : (
                          <Text size="xs" c="dimmed">
                            0
                          </Text>
                        )}
                      </Table.Td>

                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {new Date(post.createdAt).toLocaleString('zh-CN')}
                        </Text>
                      </Table.Td>

                      <Table.Td>
                        <Tooltip label="删除这条树洞" withArrow>
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            onClick={() => confirmDelete(post)}
                            aria-label="删除"
                          >
                            🗑
                          </ActionIcon>
                        </Tooltip>
                      </Table.Td>
                    </Table.Tr>
                  ))}

                  {(data?.items.length ?? 0) === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={5}>
                        <Text size="sm" c="dimmed" ta="center" py="xl">
                          没有匹配的树洞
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

      <Modal opened={opened} onClose={close} title="确认删除" centered radius="md">
        <Stack gap="md">
          <Text size="sm">
            确定要删除这条树洞吗？该帖下的评论与举报记录会一并删除，且无法恢复。
          </Text>
          <Text size="xs" c="dimmed" className="cell-clamp">
            {target?.content}
          </Text>

          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              取消
            </Button>
            <Button color="red" onClick={() => void handleDelete()} loading={deleting}>
              确认删除
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  )
}
