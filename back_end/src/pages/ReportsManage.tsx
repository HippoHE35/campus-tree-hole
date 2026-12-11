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
import type { AdminReport, Paged } from '@/lib/types'

/** 每页条数 */
const PAGE_SIZE = 10

/** 状态标签配色 */
const STATUS_COLOR: Record<string, string> = {
  open: 'red',
  handled: 'sage',
  rejected: 'gray',
}

const STATUS_TEXT: Record<string, string> = {
  open: '待处理',
  handled: '已处理',
  rejected: '已驳回',
}

/**
 * 举报处理
 * ------------------------------------------------------------------
 * 默认只看「待处理」：
 *   处理过的举报不该再天天挂在列表里刷存在感 ——
 *   每次刷新都冒出来一遍，看着像没处理干净。
 *   要查历史可以切到「已处理 / 已驳回」，那边还留着记录。
 */
export default function ReportsManage() {
  const [data, setData] = useState<Paged<AdminReport> | null>(null)
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('open')
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 本地记录最后一次成功拉到数据的时刻，用来显示「最后刷新」 */
  const [loadedAt, setLoadedAt] = useState<number | null>(null)

  const [target, setTarget] = useState<AdminReport | null>(null)
  const [opened, { open, close }] = useDisclosure(false)
  const [submitting, setSubmitting] = useState(false)

  /** 清除已处理记录 */
  const [clearing, setClearing] = useState(false)
  const [clearOpened, { open: openClear, close: closeClear }] = useDisclosure(false)

  const load = useCallback(
    async (targetPage: number, kw: string, filter: string, silent = false) => {
      // 静默刷新不置 loading：处理完一条之后重新拉数据时，
      // 整张表闪一下 loading 很难看，而且会让刚处理掉的那条又「出现」一下再消失
      if (!silent) setLoading(true)
      setError(null)
      try {
        const result = await api.reports(targetPage, PAGE_SIZE, filter, kw)
        setData(result)
        setLoadedAt(Date.now())
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载失败')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    void load(page, search, status)
  }, [load, page, search, status])

  /** 处理举报 */
  const handleUpdate = async (
    nextStatus: 'open' | 'handled' | 'rejected',
    removePost = false,
  ) => {
    if (!target) return
    setSubmitting(true)
    try {
      await api.updateReport(target.id, { status: nextStatus, removePost })
      close()

      // 乐观更新：先把这行从列表里拿掉，再静默拉一次数据。
      // 不这么做的话，整张表会先闪一下 loading，
      // 刚处理完的那条还会在原地停一下才消失。
      setData((prev) => {
        if (!prev) return prev
        const items = prev.items.filter((item) => item.id !== target.id)
        return {
          ...prev,
          items,
          total: Math.max(0, prev.total - 1),
        }
      })

      void load(page, search, status, true)
    } catch (err) {
      setError(err instanceof Error ? err.message : '处理失败')
    } finally {
      setSubmitting(false)
    }
  }

  /** 清除「处理过的」举报记录 */
  const handleClearProcessed = async () => {
    setClearing(true)
    try {
      await api.clearProcessedReports()
      closeClear()
      void load(page, search, status, true)
    } catch (err) {
      setError(err instanceof Error ? err.message : '清理失败')
    } finally {
      setClearing(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={3}>举报处理</Title>
          <Text size="sm" c="dimmed">
            {status === 'open'
              ? `待处理 ${data?.total ?? 0} 条`
              : `共 ${data?.total ?? 0} 条举报记录`}
            {loadedAt ? ` · 最后刷新 ${new Date(loadedAt).toLocaleTimeString('zh-CN')}` : ''}
          </Text>
        </div>

        <Group gap="xs">
          <SegmentedControl
            value={status}
            onChange={(value) => {
              setPage(1)
              setStatus(value)
            }}
            data={[
              { label: '待处理', value: 'open' },
              { label: '已处理', value: 'handled' },
              { label: '已驳回', value: 'rejected' },
              { label: '全部', value: 'all' },
            ]}
            size="xs"
          />
          <TextInput
            placeholder="搜索举报原因"
            value={keyword}
            onChange={(event) => setKeyword(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                setPage(1)
                setSearch(keyword.trim())
              }
            }}
            w={180}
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
          {/* 一键清掉处理过的记录，省得它们一直挂着 */}
          <Tooltip label="把「已处理」「已驳回」的举报记录从库里清掉" withArrow>
            <Button
              variant="default"
              color="gray"
              onClick={openClear}
              disabled={status === 'open'}
            >
              清除已处理
            </Button>
          </Tooltip>
        </Group>
      </Group>

      {error ? (
        <Alert color="red" title="出错了" radius="md">
          {error}
        </Alert>
      ) : null}

      {data?.notice ? (
        <Alert color="orange" title="需要补充数据库字段" radius="md">
          {data.notice}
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
            <Table.ScrollContainer minWidth={880}>
              <Table verticalSpacing="sm" striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>举报原因</Table.Th>
                    <Table.Th>被举报的树洞</Table.Th>
                    <Table.Th>状态</Table.Th>
                    <Table.Th>举报时间</Table.Th>
                    <Table.Th style={{ width: 70 }}>操作</Table.Th>
                  </Table.Tr>
                </Table.Thead>

                <Table.Tbody>
                  {(data?.items ?? []).map((report) => (
                    <Table.Tr key={report.id}>
                      <Table.Td maw={220}>
                        <Text size="sm" fw={500}>
                          {report.reason}
                        </Text>
                        <Text size="xs" c="dimmed" mt={2}>
                          ID：{report.id.slice(0, 8)}
                        </Text>
                      </Table.Td>

                      <Table.Td maw={320}>
                        <Text size="xs" c="dimmed" className="cell-clamp">
                          {report.postExcerpt}
                        </Text>
                      </Table.Td>

                      <Table.Td>
                        <Badge color={STATUS_COLOR[report.status] || 'gray'} variant="light">
                          {STATUS_TEXT[report.status] || report.status}
                        </Badge>
                      </Table.Td>

                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {new Date(report.createdAt).toLocaleString('zh-CN')}
                        </Text>
                      </Table.Td>

                      <Table.Td>
                        <Tooltip label="处理这条举报" withArrow>
                          <ActionIcon
                            variant="subtle"
                            color="sage"
                            onClick={() => {
                              setTarget(report)
                              open()
                            }}
                            aria-label="处理"
                          >
                            ⚙️
                          </ActionIcon>
                        </Tooltip>
                      </Table.Td>
                    </Table.Tr>
                  ))}

                  {(data?.items.length ?? 0) === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={5}>
                        <Text size="sm" c="dimmed" ta="center" py="xl">
                          没有匹配的举报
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

      <Modal opened={opened} onClose={close} title="处理举报" centered radius="md">
        <Stack gap="md">
          <div>
            <Text size="sm" fw={600}>
              举报原因：{target?.reason}
            </Text>
            <Text size="xs" c="dimmed" mt={4} className="cell-clamp">
              被举报内容：{target?.postExcerpt}
            </Text>
          </div>

          <Group grow>
            <Button
              color="sage"
              loading={submitting}
              onClick={() => void handleUpdate('handled', false)}
            >
              标记已处理
            </Button>
            <Button
              color="gray"
              loading={submitting}
              onClick={() => void handleUpdate('rejected', false)}
            >
              驳回举报
            </Button>
          </Group>

          <Button
            color="red"
            variant="light"
            loading={submitting}
            onClick={() => void handleUpdate('handled', true)}
          >
            举报成立，删除原帖
          </Button>

          <Text size="xs" c="dimmed">
            说明：只有执行「删除原帖」时才会真正删除 posts 记录；其余操作仅更新举报状态。
          </Text>
        </Stack>
      </Modal>

      {/* 清除已处理记录的二次确认 */}
      <Modal
        opened={clearOpened}
        onClose={closeClear}
        title="清除处理过的举报记录"
        centered
        radius="md"
      >
        <Stack gap="md">
          <Text size="sm">
            确认把所有「已处理」「已驳回」的举报记录从数据库里删掉？
            <br />
            <Text size="xs" c="dimmed" mt={4}>
              待处理的会保留。被举报的树洞不会被删除（那需要单独在「树洞管理」里操作）。
            </Text>
          </Text>

          <Group grow>
            <Button variant="default" onClick={closeClear} disabled={clearing}>
              再想想
            </Button>
            <Button color="red" loading={clearing} onClick={() => void handleClearProcessed()}>
              确认清除
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  )
}
