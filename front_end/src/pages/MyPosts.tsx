import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { DeletePostButton } from '@/components/DeletePostButton'
import { PageHeader } from '@/components/PageHeader'
import { RecoverPostsPanel } from '@/components/RecoverPostsPanel'
import { ErrorState } from '@/components/States'
import { OWNER_ID, loadMyPostRecords } from '@/lib/owner'
import { restorePost } from '@/lib/postActions'
import { queryPostsByIds } from '@/lib/postQueries'
import { supabase } from '@/lib/supabaseClient'
import type { Post } from '@/types'
import { toPost } from '@/utils/mappers'
import { formatFullTime } from '@/utils/time'

/**
 * 我的树洞
 * ------------------------------------------------------------------
 * 集中列出「这台设备上发过的树洞」，可以逐条删除。
 *
 * 数据从哪来（三个来源取并集，少一个都会让某些帖子凭空消失）：
 *   1) 数据库的 post_owners 表 —— 这张表的 RLS 只允许读到自己那条记录，
 *      所以查出来的必然全是自己的。数据库升级完成后的正常路径。
 *   2) 本机档案（localStorage）—— 归属表还没建时发的，
 *      或者从别的设备「找回」之后登记进来的。
 *   3) 上面两者的 id 拿去 posts 表里取正文，按时间倒序。
 *
 * 删除是**软删除**：帖子从广场消失，但数据还在，
 * 7 天内可以在下面的「最近删除」里恢复。
 *
 * 「找回来」入口（RecoverPostsPanel）解决的是这两种情况：
 *   · 帖子发在带这个功能上线之前，没被记进本机档案
 *   · 换了设备 / 清了缓存，本机档案没了
 * 可以按正文关键词搜出来勾选认领，也可以直接粘贴帖子链接收进来。
 */

/** 本机档案最多补登记多少条（防止一次刷太多请求） */
const MAX_BACKFILL = 20

/** 软删除的保留期（天）—— 与数据库的 post_can_restore 保持一致 */
const RESTORE_WINDOW_DAYS = 7

export default function MyPosts() {
  const navigate = useNavigate()

  const [posts, setPosts] = useState<Post[]>([])
  const [myPostIds, setMyPostIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  /** 恢复操作的状态 */
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    // 本机档案：id + 正文摘要 + 发布时间
    const localRecords = loadMyPostRecords()
    const localIds = localRecords.map((record) => record.id)

    // 第一步：拿自己的帖子 id 列表
    // 两个来源取并集，而不是二选一：
    //   · 归属表里有 → 数据库认的
    //   · 本机档案里有 → 归属表还没建时发的，或者找回之后登记进来的
    const { data: owners, error: ownersError } = await supabase
      .from('post_owners')
      .select('post_id')

    const dbIds = ownersError ? [] : (owners || []).map((row) => row.post_id)
    const ids = [...new Set([...dbIds, ...localIds])]

    setMyPostIds(ids)

    // 本机档案里有、但归属表里还没有的，悄悄补登记一次。
    // 场景：发帖的时候归属表还没建好，帖子只记在了本机；
    //       等数据库升级之后，这些帖子就能在库里认到主人了。
    if (!ownersError) {
      const dbIdSet = new Set(dbIds)
      const missing = localRecords
        .filter((record) => !dbIdSet.has(record.id))
        .slice(0, MAX_BACKFILL)

      if (missing.length > 0) {
        void Promise.all(
          missing.map((record) =>
            supabase
              .from('post_owners')
              .insert({ post_id: record.id, owner_id: OWNER_ID })
              .then(undefined, () => undefined),
          ),
        )
      }
    }

    if (ids.length === 0) {
      setPosts([])
      setLoading(false)
      return
    }

    // 第二步：取正文，按时间倒序
    // deleted_at 一并取出来 —— 软删除的帖子本人仍然看得见（好恢复）
    // 查询走 postQueries：数据库还没升级（没有 deleted_at 列）时自动降级
    const { data: rows, error: postsError } = await queryPostsByIds(ids)

    if (postsError) {
      // 数据库读不到帖子时，至少还能把本机档案里的内容显示出来
      // （本机档案里存了正文摘要，够看清是哪一条）
      const fallback: Post[] = localRecords
        .filter((record) => record.content)
        .map((record) => ({
          id: record.id,
          content: record.content,
          imageUrl: null,
          createdAt: record.createdAt,
          deletedAt: null,
        }))

      if (fallback.length > 0) {
        setPosts(fallback)
        setLoading(false)
        return
      }

      setError(
        /could not find the table|schema cache|PGRST205/i.test(postsError.message)
          ? '树洞功能还没准备好，请稍后再试'
          : postsError.message,
      )
      setLoading(false)
      return
    }

    setPosts((rows || []).map(toPost))
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  /** 删掉一条后从列表里移除 */
  const handleDeleted = useCallback((postId: string) => {
    setPosts((list) => list.filter((item) => item.id !== postId))
    setMyPostIds((list) => list.filter((id) => id !== postId))
  }, [])

  /** 恢复一条被软删除的树洞 */
  const handleRestore = useCallback(
    async (postId: string) => {
      if (restoringId) return
      setRestoringId(postId)
      setRestoreMsg(null)

      try {
        await restorePost(postId)
        setRestoreMsg('已经恢复，这条树洞重新回到广场了')
        await load()
      } catch (err) {
        setRestoreMsg(err instanceof Error ? err.message : '恢复失败，请重试')
      } finally {
        setRestoringId(null)
      }
    },
    [load, restoringId],
  )

  /** 分成「还在的」和「最近删除的」两段 */
  const active = posts.filter((post) => !post.deletedAt)
  const removed = posts.filter((post) => post.deletedAt)

  return (
    <div className="min-h-dvh pb-24">
      <PageHeader
        title="我的树洞"
        right={
          <Link
            to="/"
            className="rounded-full bg-paper-raise px-3.5 py-1.5 text-sm font-medium text-ink-soft transition active:scale-95"
          >
            回广场
          </Link>
        }
      />

      <main className="mx-auto max-w-md px-3 pt-3">
        {/* 列表区：加载中 / 出错 / 空 / 有内容，四选一 */}
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-paper-raise/70" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : active.length > 0 ? (
          <ul className="space-y-3">
            {active.map((post) => (
              <li
                key={post.id}
                className="rounded-2xl bg-paper-card p-4 shadow-card ring-1 ring-black/[0.04]"
              >
                <Link to={`/post/${post.id}`} className="block">
                  <p className="whitespace-pre-wrap break-words font-serif text-[15px] leading-7 text-ink/90">
                    {post.content}
                  </p>

                  {post.imageUrl ? (
                    <img
                      src={post.imageUrl}
                      alt="帖子配图"
                      width={600}
                      height={450}
                      className="mt-3 aspect-[4/3] w-full rounded-xl bg-paper-raise object-cover"
                    />
                  ) : null}
                </Link>

                <div className="mt-3 flex items-center justify-between gap-3 border-t border-black/[0.05] pt-2.5">
                  <p className="text-[11px] text-ink-faint">
                    {formatFullTime(post.createdAt)}
                  </p>
                  <DeletePostButton
                    postId={post.id}
                    onDeleted={() => handleDeleted(post.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-2xl bg-paper-card px-5 py-10 text-center shadow-card ring-1 ring-black/[0.04]">
            <p className="text-sm text-ink-soft">这里还没有你的树洞</p>
            <p className="mt-2 text-xs leading-5 text-ink-faint">
              在广场点右下角的 ➕ 写一条，发完就会出现在这里。
              <br />
              之后想删掉，也在这里删。
            </p>
            <p className="mt-3 text-[11px] leading-5 text-ink-faint/80">
              之前发过但认不出来了？用下面的「找回来」按关键词搜，或者粘贴帖子链接。
            </p>
            <button
              type="button"
              onClick={() => navigate('/create')}
              className="mt-5 rounded-2xl bg-sage px-6 py-2.5 text-sm font-medium text-white shadow-glow transition active:scale-[0.98]"
            >
              去写一条
            </button>
          </div>
        )}

        {/* 最近删除：软删除的树洞躺在这儿，7 天内可以恢复 */}
        {removed.length > 0 ? (
          <section className="mt-6">
            <h2 className="mb-2 px-1 text-[13px] font-medium text-ink-soft">
              最近删除
              <span className="ml-1.5 text-[11px] font-normal text-ink-faint">
                {RESTORE_WINDOW_DAYS} 天内可以恢复
              </span>
            </h2>

            {restoreMsg ? (
              <p className="mb-2 px-1 text-[11px] leading-5 text-sage-deep">{restoreMsg}</p>
            ) : null}

            <ul className="space-y-2">
              {removed.map((post) => (
                <li
                  key={post.id}
                  className="rounded-2xl bg-paper-raise/50 p-4 ring-1 ring-black/[0.04]"
                >
                  <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-ink-faint line-through decoration-black/20">
                    {post.content}
                  </p>

                  <div className="mt-2.5 flex items-center justify-between gap-3">
                    <p className="text-[11px] text-ink-faint/80">
                      {formatFullTime(post.deletedAt || post.createdAt)} 删除
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleRestore(post.id)}
                      disabled={restoringId === post.id}
                      className="rounded-full bg-sage/12 px-3 py-1 text-[11px] font-medium text-sage-deep transition active:scale-[0.98] disabled:opacity-50"
                    >
                      {restoringId === post.id ? '恢复中' : '恢复'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/*
          找回入口：把之前发的、或者换了设备之后认不出来的帖子收回来。

          ⚠️ 这个面板必须一直挂载，不能放进上面那个条件分支里：
             认领成功后会触发一次列表刷新，刷新期间列表区会切成骨架屏；
             如果面板跟着被卸载，它的内部状态（当前是哪个 tab、
             搜出来的结果、认领回执）就全丢了 —— 用户会看到
             「我明明点了认领，怎么什么都没发生」。
        */}
        <RecoverPostsPanel myPostIds={myPostIds} onRecovered={() => void load()} />
      </main>
    </div>
  )
}
