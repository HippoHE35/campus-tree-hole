import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { DeletePostButton } from '@/components/DeletePostButton'
import { PageHeader } from '@/components/PageHeader'
import { ErrorState } from '@/components/States'
import { OWNER_ID, loadMyPostIds, rememberMyPost } from '@/lib/owner'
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
 * 「导入」入口解决的是这两种情况：
 *   · 帖子发在带这个功能上线之前，没被记进本机记录
 *   · 换了设备 / 清了缓存，本机记录没了
 * 粘贴自己的帖子链接即可把它收进来；归属表存在时会顺便在库里登记归属，
 * 这样即便以后数据库权限收紧了，这条也仍然归你管。
 */

/** 允许导入的时间范围（毫秒）：7 天 */
const IMPORT_WINDOW = 7 * 24 * 60 * 60 * 1000

export default function MyPosts() {
  const navigate = useNavigate()

  const [posts, setPosts] = useState<Post[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  /** 导入相关 */
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importBusy, setImportBusy] = useState(false)
  const [importMsg, setImportMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    // 第一步：拿自己的帖子 id 列表
    // 两个来源取并集，而不是二选一：
    //   · 归属表里有 → 数据库认的
    //   · 本机记录里有 → 归属表还没建时发的，或者导入进来的
    // 少取一个都会让某些帖子从列表里凭空消失。
    const { data: owners, error: ownersError } = await supabase
      .from('post_owners')
      .select('post_id')

    const dbIds = ownersError ? [] : (owners || []).map((row) => row.post_id)
    const ids = [...new Set([...dbIds, ...loadMyPostIds()])]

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
  const handleDeleted = useCallback((postId: string) => {
    setPosts((list) => list.filter((item) => item.id !== postId))
  }, [])

  /** 从输入框里抠出帖子 id（兼容整条链接、只给 id、两种都行） */
  const extractPostId = (raw: string): string | null => {
    const text = raw.trim()
    if (!text) return null

    // 整条链接：https://campus-tree-hole.pages.dev/post/<id>
    const fromUrl = text.match(/\/post\/([0-9a-f-]{36})/i)
    if (fromUrl) return fromUrl[1]

    // 只给了 id
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) {
      return text
    }

    return null
  }

  /** 导入一条帖子 */
  const handleImport = async () => {
    if (importBusy) return

    const postId = extractPostId(importText)
    if (!postId) {
      setImportMsg('没认出帖子链接，把详情页的完整地址贴进来就行')
      return
    }

    setImportBusy(true)
    setImportMsg(null)

    // 先确认这条帖子确实存在
    const { data: rows, error: queryError } = await supabase
      .from('posts')
      .select('id, content, image_url, created_at')
      .eq('id', postId)
      .maybeSingle()

    if (queryError) {
      setImportMsg('查不到这条帖子，链接是不是贴错了')
      setImportBusy(false)
      return
    }
    if (!rows) {
      setImportMsg('查不到这条帖子，可能已经被删掉了')
      setImportBusy(false)
      return
    }

    // 只收最近 7 天的，防止拿别人的帖子链接来认领
    const age = Date.now() - new Date(rows.created_at).getTime()
    if (age > IMPORT_WINDOW) {
      setImportMsg('只能收最近 7 天发的帖子')
      setImportBusy(false)
      return
    }

    // 本机记录一份
    rememberMyPost(postId)

    // 归属表存在时，在库里也登记一条归属，
    // 这样以后数据库权限收紧了，这条仍然归你管
    const { error: ownerError } = await supabase
      .from('post_owners')
      .insert({ post_id: postId, owner_id: OWNER_ID })

    if (ownerError) {
      const duplicated = /duplicate key|already exists|23505/i.test(ownerError.message)
      setImportMsg(
        duplicated
          ? '这条已经在归属记录里了，已经收进「我的树洞」'
          : '已加入「我的树洞」（归属登记失败，等数据库升级后需要重新导入一次）',
      )
    } else {
      setImportMsg('已加入「我的树洞」')
    }

    setImportText('')
    setImportBusy(false)
    await load()
  }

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
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-paper-raise/70" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <>
            {posts.length > 0 ? (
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
            ) : (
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
            )}

            {/* 导入入口：把之前发的、或者换了设备之后认不出来的帖子收进来 */}
            <div className="mt-4 rounded-2xl bg-paper-card p-4 shadow-card ring-1 ring-black/[0.04]">
              {importOpen ? (
                <>
                  <p className="text-[13px] font-medium text-ink-soft">
                    把之前发的树洞收进来
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-ink-faint">
                    打开那条树洞的详情页，把地址栏里的链接贴进来。
                  </p>
                  <input
                    value={importText}
                    onChange={(event) => setImportText(event.target.value)}
                    placeholder="https://campus-tree-hole.pages.dev/post/..."
                    className="mt-2.5 w-full rounded-xl bg-paper-soft/60 px-3.5 py-2.5 text-xs text-ink outline-none ring-1 ring-black/[0.06] transition placeholder:text-ink-faint/70 focus:ring-sage/40"
                  />
                  {importMsg ? (
                    <p className="mt-2 text-[11px] leading-5 text-sage-deep">{importMsg}</p>
                  ) : null}
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setImportOpen(false)
                        setImportMsg(null)
                        setImportText('')
                      }}
                      className="h-10 flex-1 rounded-xl bg-paper-raise text-[13px] font-medium text-ink-soft transition active:scale-[0.98]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleImport()}
                      disabled={importBusy}
                      className="h-10 flex-1 rounded-xl bg-sage text-[13px] font-medium text-white transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint"
                    >
                      {importBusy ? '收集中' : '收进来'}
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="w-full text-left text-[12px] text-ink-faint underline decoration-ink-faint/40 underline-offset-2 transition hover:text-ink-soft"
                >
                  之前发的树洞不在这儿？把它收进来
                </button>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
