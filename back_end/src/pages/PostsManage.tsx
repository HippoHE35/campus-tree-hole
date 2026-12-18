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
  SegmentedControl,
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

/** 树洞状态筛选 */
type StatusFilter = 'active' | 'deleted' | 'all'

/** 状态筛选项 */
const STATUS_OPTIONS = [
  { label: '在用', value: 'active' },
  { label: '已删除', value: 'deleted' },
  { label: '全部', value: 'all' },
]

/**
 * 树洞管理：查看 / 搜索 / 删除 / 恢复
 * ------------------------------------------------------------------
 * 「已删除」指的是**软删除**：前台看不见，但内容还在库里，后台可以恢复。
 * 这是前台用户删除自己的树洞时走的路径（7 天保留期内可自行恢复）。
 *
 * 后台默认执行的是**物理删除** —— 那是内容审核动作，违规帖要立刻消失。
 */
export default function PostsManage() {
  const [data, setData] = useState<Paged<AdminPost> | null>(null)
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<StatusFilter>('active')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 本地记录最后一次成功拉到数据的时刻，用来显示「最后刷新」 */
  const [loadedAt, setLoadedAt] = useState<number | null>(null)

  const [target, setTarget] = useState<AdminPost | null>(null)
  const [opened, { open, close }] = useDisclosure(false)
  const [deleting, setDeleting] = useState(false)
  /** 当前正在恢复的帖子 ID，用于只给那一行加 loading */
  const [restoringId, setRestoringId] = useState<string | null>(null)

  const load = useCallback(async (targetPage: number, kw: string, st: StatusFilter) => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.posts(targetPage, PAGE_SIZE, kw, st)
      setData(result)
      setLoadedAt(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(page, search, status)
  }, [load, page, search, status])

  /** 打开删除确认弹窗 */
  const confirmDelete = (post: AdminPost) => {
    setTarget(post)
    open()
  }

  /**
   * 执行删除
   * @param mode 'soft' = 仅隐藏（可恢复）；'hard' = 彻底删除，不可恢复
   */
  const handleDelete = async (mode: 'soft' | 'hard') => {
    if (!target) return
    setDeleting(true)
    try {
      await api.deletePost(target.id, mode === 'soft')
      close()
      // 删掉当前页最后一条时回退一页
      const remain = (data?.items.length ?? 1) - 1
      if (remain === 0 && page > 1) setPage(page - 1)
      else void load(page, search, status)
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  /** 恢复一条被软删除的树洞 */
  const handleRestore = async (post: AdminPost) => {
    setRestoringId(post.id)
    setError(null)
    try {
      await api.restorePost(post.id)
      await load(page, search, status)
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复失败')
    } finally {
      setRestoringId(null)
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={3}>树洞管理</Title>
          <Text size="sm" c="dimmed">
            共 {data?.total ?? 0} 条
            {status === 'active' ? ' · 彻底删除会连同其评论与举报一并清除' : ''}
            {status === 'deleted' ? ' · 这些是已被软删除、但仍可恢复的树洞' : ''}
            {loadedAt ? ` · 最后刷新 ${new Date(loadedAt).toLocaleTimeString('zh-CN')}` : ''}
          </Text>
        </div>

        <Group gap="xs">
          <SegmentedControl
            size="xs"
            value={status}
            onChange={(value) => {
              setStatus(value as StatusFilter)
              setPage(1)
            }}
            data={STATUS_OPTIONS}
          />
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
            w={200}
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
            onClick={() => void load(page, search, status)}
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
            <Table.ScrollContainer minWidth={820}>
              <Table verticalSpacing="sm" striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>正文</Table.Th>
                    <Table.Th>配图</Table.Th>
                    <Table.Th>举报数</Table.Th>
                    <Table.Th>发布时间</Table.Th>
                    <Table.Th>状态</Table.Th>
                    <Table.Th style={{ width: 110 }}>操作</Table.Th>
                  </Table.Tr>
                </Table.Thead>

                <Table.Tbody>
                  {(data?.items ?? []).map((post) => {
                    const isDeleted = Boolean(post.deletedAt)
                    return (
                      <Table.Tr key={post.id} opacity={isDeleted ? 0.6 : 1}>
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
                          {isDeleted ? (
                            <Badge color="gray" variant="light">
                              已删除
                            </Badge>
                          ) : (
                            <Badge color="teal" variant="light">
                              在用
                            </Badge>
                          )}
                        </Table.Td>

                        <Table.Td>
                          <Group gap={4} wrap="nowrap">
                            {isDeleted ? (
                              <>
                                <Tooltip label="恢复这条树洞" withArrow>
                                  <ActionIcon
                                    variant="light"
                                    color="teal"
                                    loading={restoringId === post.id}
                                    onClick={() => void handleRestore(post)}
                                    aria-label="恢复"
                                  >
                                    ↩
                                  </ActionIcon>
                                </Tooltip>
                                <Tooltip label="彻底删除（不可恢复）" withArrow>
                                  <ActionIcon
                                    variant="subtle"
                                    color="red"
                                    onClick={() => confirmDelete(post)}
                                    aria-label="彻底删除"
                                  >
                                    🗑
                                  </ActionIcon>
                                </Tooltip>
                              </>
                            ) : (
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
                            )}
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    )
                  })}

                  {(data?.items.length ?? 0) === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={6}>
                        <Text size="sm" c="dimmed" ta="center" py="xl">
                          {status === 'deleted' ? '没有被软删除的树洞' : '没有匹配的树洞'}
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
            这条树洞有两种处理方式，选择哪一种都会记入操作日志。
          </Text>
          <Text size="xs" c="dimmed" className="cell-clamp">
            {target?.content}
          </Text>

          <Stack gap={6}>
            <Text size="xs" c="dimmed">
              <b>仅隐藏（可恢复）</b>：前台看不见这条树洞，内容仍保留在数据库里，随时可以在后台恢复。适用于误删。
            </Text>
            <Text size="xs" c="dimmed">
              <b>彻底删除（不可恢复）</b>：内容从数据库中物理移除，其下的评论与举报记录一并清除。适用于违规内容。
            </Text>
          </Stack>

          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              取消
            </Button>
            <Button
              color="yellow"
              variant="light"
              onClick={() => void handleDelete('soft')}
              loading={deleting}
            >
              仅隐藏
            </Button>
            <Button color="red" onClick={() => void handleDelete('hard')} loading={deleting}>
              彻底删除
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  )
}
