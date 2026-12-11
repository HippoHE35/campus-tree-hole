import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { DeletePostButton } from '@/components/DeletePostButton'
import { PageHeader } from '@/components/PageHeader'
import { ErrorState } from '@/components/States'
import { loadMyPostIds } from '@/lib/owner'
import { supabase } from '@/lib/supabaseClient'
import type { Post } from '@/types'
import { toPost } from '@/utils/mappers'
import { formatFullTime } from '@/utils/time'

/**
 * 我的树洞
 * ------------------------------------------------------------------
 * 集中列出「这台设备上发过的树洞」，可以逐条删除。
 *
 * 数据从哪来（两条路，先试哪条通哪条）：
 *   1) 数据库的 post_owners 表 —— 这张表的 RLS 只允许读到自己那条记录，
 *      所以查出来的必然全是自己的。数据库升级完成后的正常路径。
 *   2) 本机记录（localStorage）—— 归属表还没建时的降级路径。
 *      至少保证「自己发的帖子自己能管」这件事一直成立。
 *
 * ⚠️ 为什么清缓存 / 换浏览器后这里会空：
 *   身份串存在 localStorage 里，没了就没法证明那些帖子是自己发的，
 *   也就不能删。这是匿名产品的固有代价，不是功能坏了。
 */
export default function MyPosts() {
  const navigate = useNavigate()

  const [posts, setPosts] = useState<Post[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    // 第一步：拿自己的帖子 id 列表
    const { data: owners, error: ownersError } = await supabase
      .from('post_owners')
      .select('post_id')

    // 归属表还没建 → 退回本机记录
    const useLocal = Boolean(ownersError)
    const ids = useLocal
      ? loadMyPostIds()
      : (owners || []).map((row) => row.post_id)

    if (ids.length === 0) {
      setPosts([])
      setLoading(false)
      return
    }

    // 第二步：取正文，按时间倒序
    const { data: rows, error: postsError } = await supabase
      .from('posts')
      .select('id, content, image_url, created_at')
      .in('id', ids)
      .order('created_at', { ascending: false })

    if (postsError) {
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
  const handleDeleted = useCallback(
    (postId: string) => {
      setPosts((list) => list.filter((item) => item.id !== postId))
    },
    [],
  )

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
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-2xl bg-paper-raise/70"
              />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : posts.length === 0 ? (
          <div className="rounded-2xl bg-paper-card px-5 py-10 text-center shadow-card ring-1 ring-black/[0.04]">
            <p className="text-sm text-ink-soft">这里还没有你的树洞</p>
            <p className="mt-2 text-xs leading-5 text-ink-faint">
              在广场点右下角的 ➕ 写一条，发完就会出现在这里。
              <br />
              之后想删掉，也在这里删。
            </p>
            <p className="mt-3 text-[11px] leading-5 text-ink-faint/80">
              只会显示「在这台设备上发过」的帖子，换设备或清缓存后就不再归你管了。
            </p>
            <button
              type="button"
              onClick={() => navigate('/create')}
              className="mt-5 rounded-2xl bg-sage px-6 py-2.5 text-sm font-medium text-white shadow-glow transition active:scale-[0.98]"
            >
              去写一条
            </button>
          </div>
        ) : (
          <ul className="space-y-3">
            {posts.map((post) => (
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
                      className="mt-3 w-full rounded-xl bg-paper-raise object-cover"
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
        )}
      </main>
    </div>
  )
}
