import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { OWNER_ID, rememberMyPost } from '@/lib/owner'
import { supabase } from '@/lib/supabaseClient'
import { formatFullTime } from '@/utils/time'

/**
 * 「找回之前发过的树洞」
 * ------------------------------------------------------------------
 * 为什么需要这个：
 *   树洞是匿名的，归属只记在这台设备的浏览器里。
 *   所以会出现两种「明明是我发的，列表里却没有」的情况：
 *     1) 发帖的时候还没有这个功能（或者归属表还没建好），没被记下来
 *     2) 换了设备 / 清了缓存，本机记录没了
 *
 * 两种找法：
 *   · 按内容找 —— 输入你还记得的关键词（片段、正文里的词），
 *     在最近一段时间的树洞里搜，勾选后「认领」回自己名下。
 *   · 按链接找 —— 粘贴那条树洞详情页的地址，直接收进来。
 *
 * ⚠️ 认领不是「谁都能删别人的帖子」：
 *   数据库那边有校验（post_is_unclaimed）——
 *   一条帖子只能被认领一次，已经属于别人的帖子认领不动。
 *   数据库脚本还没跑的时候，认领会先记在这台设备上，
 *   等归属表建好之后这里会自动补登记上去。
 */

/** 搜索结果里的一条帖子 */
interface Candidate {
  id: string
  content: string
  image_url: string | null
  created_at: string
}

/** 一次最多用几个关键词（多了容易搜出一堆不相关的） */
const MAX_KEYWORDS = 3

/** 一次最多返回多少条 */
const MAX_RESULTS = 60

/** 关键词里要去掉的字符：它们是 SQL 通配符或 PostgREST 的特殊符号 */
const UNSAFE_KEYWORD_CHARS = /[%_\\'"(),]/g

/** 可选的搜索时间范围（天） */
const RANGE_OPTIONS = [
  { days: 7, label: '最近 7 天' },
  { days: 30, label: '最近 30 天' },
]

interface RecoverPostsPanelProps {
  /** 已经是自己的帖子 id（这些不用再认领） */
  myPostIds: string[]
  /** 认领成功后回调（让父组件重新加载列表） */
  onRecovered: () => void
}

/**
 * 把错误分成三类，好给用户一句人话
 *  · 'table-missing' 归属表还没建 —— 只能先记在本机
 *  · 'taken'          这条已经有主人了 —— 认领不了
 *  · 'other'          其它错误
 */
function classifyClaimError(message: string): 'table-missing' | 'taken' | 'other' {
  if (/could not find the table|schema cache|PGRST205|does not exist/i.test(message)) {
    return 'table-missing'
  }
  if (/duplicate key|already exists|23505/i.test(message)) {
    return 'taken'
  }
  if (/row-level security|42501|violates row-level/i.test(message)) {
    return 'taken'
  }
  return 'other'
}

/** 把用户输入拆成关键词 */
function splitKeywords(raw: string): string[] {
  return raw
    .split(/[\s,，、;；]+/)
    .map((word) => word.replace(UNSAFE_KEYWORD_CHARS, '').trim())
    .filter(Boolean)
    .slice(0, MAX_KEYWORDS)
}

export function RecoverPostsPanel({ myPostIds, onRecovered }: RecoverPostsPanelProps) {
  const [open, setOpen] = useState(false)

  /** 'keyword' 按内容找 / 'link' 按链接找 */
  const [mode, setMode] = useState<'keyword' | 'link'>('keyword')

  /** 关键词搜索相关 */
  const [keyword, setKeyword] = useState('')
  const [days, setDays] = useState(30)
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<Candidate[]>([])
  const [searchMsg, setSearchMsg] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [claiming, setClaiming] = useState(false)

  /** 链接导入相关 */
  const [linkText, setLinkText] = useState('')
  const [linkBusy, setLinkBusy] = useState(false)
  const [linkMsg, setLinkMsg] = useState<string | null>(null)

  const mine = useMemo(() => new Set(myPostIds), [myPostIds])

  /** 搜索 */
  const handleSearch = async () => {
    if (searching) return

    const words = splitKeywords(keyword)
    if (words.length === 0) {
      setSearchMsg('先输入一个你记得的关键词')
      setResults([])
      return
    }

    setSearching(true)
    setSearchMsg(null)
    setSelected([])

    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

    try {
      // 多个关键词分别查再合并。
      // 不用 PostgREST 的 or(...) 拼接 —— 那里的逗号、括号和引号都得转义，
      // 一个没转义好就会整条查询报错，不如老老实实多发几次。
      const merged = new Map<string, Candidate>()

      for (const word of words) {
        const { data, error } = await supabase
          .from('posts')
          .select('id, content, image_url, created_at')
          .ilike('content', `%${word}%`)
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .limit(MAX_RESULTS)

        if (error) {
          setSearchMsg(`搜索失败：${error.message}`)
          setSearching(false)
          return
        }

        for (const row of data ?? []) {
          merged.set(row.id, {
            id: row.id,
            content: row.content,
            image_url: row.image_url,
            created_at: row.created_at,
          })
        }
      }

      const list = Array.from(merged.values()).sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      )

      setResults(list)
      setSearchMsg(
        list.length === 0
          ? `没搜到含「${words.join('、')}」的树洞，换个词试试`
          : `搜到 ${list.length} 条，勾选你发过的那几条`,
      )
    } finally {
      setSearching(false)
    }
  }

  /** 勾选 / 取消勾选 */
  const toggle = (postId: string) => {
    setSelected((list) =>
      list.includes(postId) ? list.filter((id) => id !== postId) : [...list, postId],
    )
  }

  /** 认领选中的帖子 */
  const handleClaim = async () => {
    if (claiming || selected.length === 0) return

    setClaiming(true)

    let claimed = 0
    let alreadyMine = 0
    let taken = 0
    let localOnly = 0
    let failed = 0

    for (const postId of selected) {
      const candidate = results.find((item) => item.id === postId)

      // 已经在自己名下 —— 只需要把本机档案补上
      if (mine.has(postId)) {
        alreadyMine += 1
        rememberMyPost(postId, candidate?.content ?? '', candidate?.created_at ?? '')
        continue
      }

      const { error } = await supabase
        .from('post_owners')
        .insert({ post_id: postId, owner_id: OWNER_ID })

      if (!error) {
        claimed += 1
        rememberMyPost(postId, candidate?.content ?? '', candidate?.created_at ?? '')
        continue
      }

      const kind = classifyClaimError(error.message)

      if (kind === 'taken') {
        // 这条已经有主人了（多半是作者在别的设备上已经认领过）
        taken += 1
        continue
      }

      if (kind === 'table-missing') {
        // 归属表还没建 —— 先记在这台设备上，等数据库升级后会自动补登记
        localOnly += 1
        rememberMyPost(postId, candidate?.content ?? '', candidate?.created_at ?? '')
        continue
      }

      failed += 1
    }

    const parts: string[] = []
    if (claimed) parts.push(`认领了 ${claimed} 条`)
    if (alreadyMine) parts.push(`${alreadyMine} 条本来就在你名下`)
    if (localOnly) parts.push(`${localOnly} 条已记在这台设备上（数据库升级后自动生效）`)
    if (taken) parts.push(`${taken} 条已经属于别人了`)
    if (failed) parts.push(`${failed} 条没成功`)

    setSearchMsg(parts.length > 0 ? parts.join('，') : '没有选中任何帖子')
    setSelected([])
    setClaiming(false)

    if (claimed > 0 || localOnly > 0) {
      onRecovered()
    }
  }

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

  /** 按链接导入一条 */
  const handleImportByLink = async () => {
    if (linkBusy) return

    const postId = extractPostId(linkText)
    if (!postId) {
      setLinkMsg('没认出帖子链接，把详情页的完整地址贴进来就行')
      return
    }

    setLinkBusy(true)
    setLinkMsg(null)

    const { data, error: queryError } = await supabase
      .from('posts')
      .select('id, content, image_url, created_at')
      .eq('id', postId)
      .maybeSingle()

    if (queryError) {
      setLinkMsg(`查不到这条帖子：${queryError.message}`)
      setLinkBusy(false)
      return
    }
    if (!data) {
      setLinkMsg('查不到这条帖子，可能已经被删掉了')
      setLinkBusy(false)
      return
    }

    // 只收最近 30 天的，防止拿别人的帖子链接来认领
    const age = Date.now() - new Date(data.created_at).getTime()
    if (age > 30 * 24 * 60 * 60 * 1000) {
      setLinkMsg('只能收最近 30 天发的帖子')
      setLinkBusy(false)
      return
    }

    // 本机记录一份
    rememberMyPost(postId, data.content, data.created_at)

    // 归属表存在时，在库里也登记一条归属
    const { error: ownerError } = await supabase
      .from('post_owners')
      .insert({ post_id: postId, owner_id: OWNER_ID })

    if (ownerError) {
      const kind = classifyClaimError(ownerError.message)
      setLinkMsg(
        kind === 'table-missing'
          ? '已收进「我的树洞」（数据库升级后会自动补登记）'
          : kind === 'taken'
            ? '这条已经属于别人了，没法收进来'
            : '已收进「我的树洞」（归属登记失败，等数据库升级后会自动补登记）',
      )
    } else {
      setLinkMsg('已收进「我的树洞」')
    }

    setLinkText('')
    setLinkBusy(false)
    onRecovered()
  }

  return (
    <div className="mt-4 rounded-2xl bg-paper-card p-4 shadow-card ring-1 ring-black/[0.04]">
      {open ? (
        <>
          {/* 两种找法的切换 */}
          <div className="flex gap-1 rounded-xl bg-paper-soft/70 p-1">
            <button
              type="button"
              onClick={() => setMode('keyword')}
              className={`flex-1 rounded-lg py-1.5 text-[12px] font-medium transition ${
                mode === 'keyword' ? 'bg-paper-card text-ink shadow-sm' : 'text-ink-faint'
              }`}
            >
              按内容找
            </button>
            <button
              type="button"
              onClick={() => setMode('link')}
              className={`flex-1 rounded-lg py-1.5 text-[12px] font-medium transition ${
                mode === 'link' ? 'bg-paper-card text-ink shadow-sm' : 'text-ink-faint'
              }`}
            >
              按链接找
            </button>
          </div>

          {mode === 'keyword' ? (
            <>
              <p className="mt-3 text-[13px] font-medium text-ink-soft">按内容找</p>
              <p className="mt-1 text-[11px] leading-5 text-ink-faint">
                输入你还记得的词（正文里的片段也行），搜出来勾选你发过的那几条。
              </p>

              <div className="mt-2.5 flex gap-2">
                <input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void handleSearch()
                  }}
                  placeholder="比如：冷 / 考试 / 烦"
                  className="min-w-0 flex-1 rounded-xl bg-paper-soft/60 px-3.5 py-2.5 text-xs text-ink outline-none ring-1 ring-black/[0.06] transition placeholder:text-ink-faint/70 focus:ring-sage/40"
                />
                <button
                  type="button"
                  onClick={() => void handleSearch()}
                  disabled={searching}
                  className="h-10 shrink-0 rounded-xl bg-sage px-4 text-[13px] font-medium text-white transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint"
                >
                  {searching ? '搜索中' : '搜索'}
                </button>
              </div>

              {/* 时间范围 */}
              <div className="mt-2 flex items-center gap-1.5">
                {RANGE_OPTIONS.map((option) => (
                  <button
                    key={option.days}
                    type="button"
                    onClick={() => setDays(option.days)}
                    className={`rounded-full px-2.5 py-1 text-[11px] transition ${
                      days === option.days
                        ? 'bg-sage/15 text-sage-deep'
                        : 'bg-paper-soft/70 text-ink-faint'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              {searchMsg ? (
                <p className="mt-2 text-[11px] leading-5 text-sage-deep">{searchMsg}</p>
              ) : null}

              {/* 搜索结果 */}
              {results.length > 0 ? (
                <>
                  <ul className="mt-3 space-y-2">
                    {results.map((item) => {
                      const alreadyMine = mine.has(item.id)
                      const checked = selected.includes(item.id)
                      return (
                        <li
                          key={item.id}
                          className="flex items-start gap-2.5 rounded-xl bg-paper-soft/50 px-3 py-2.5"
                        >
                          <input
                            type="checkbox"
                            checked={checked || alreadyMine}
                            disabled={alreadyMine}
                            onChange={() => toggle(item.id)}
                            aria-label={`选中 ${item.content.slice(0, 12)}`}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-sage"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="whitespace-pre-wrap break-words text-[12px] leading-5 text-ink/85">
                              {item.content.length > 80 ? `${item.content.slice(0, 80)}…` : item.content}
                            </p>
                            <div className="mt-1 flex items-center gap-2">
                              <span className="text-[10px] text-ink-faint">
                                {formatFullTime(item.created_at)}
                              </span>
                              {alreadyMine ? (
                                <span className="text-[10px] text-sage-deep">已经是你的</span>
                              ) : null}
                              <Link
                                to={`/post/${item.id}`}
                                className="text-[10px] text-ink-faint underline decoration-ink-faint/40 underline-offset-2 hover:text-ink-soft"
                              >
                                打开看看
                              </Link>
                            </div>
                          </div>
                        </li>
                      )
                    })}
                  </ul>

                  <button
                    type="button"
                    onClick={() => void handleClaim()}
                    disabled={claiming || selected.length === 0}
                    className="mt-3 w-full rounded-xl bg-sage py-2.5 text-[13px] font-medium text-white transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint"
                  >
                    {claiming ? '认领中' : `认领选中的（${selected.length}）`}
                  </button>
                </>
              ) : null}
            </>
          ) : (
            <>
              <p className="mt-3 text-[13px] font-medium text-ink-soft">按链接找</p>
              <p className="mt-1 text-[11px] leading-5 text-ink-faint">
                打开那条树洞的详情页，把地址栏里的链接贴进来。
              </p>
              <input
                value={linkText}
                onChange={(event) => setLinkText(event.target.value)}
                placeholder="https://campus-tree-hole.pages.dev/post/..."
                className="mt-2.5 w-full rounded-xl bg-paper-soft/60 px-3.5 py-2.5 text-xs text-ink outline-none ring-1 ring-black/[0.06] transition placeholder:text-ink-faint/70 focus:ring-sage/40"
              />
              {linkMsg ? (
                <p className="mt-2 text-[11px] leading-5 text-sage-deep">{linkMsg}</p>
              ) : null}
              <button
                type="button"
                onClick={() => void handleImportByLink()}
                disabled={linkBusy}
                className="mt-3 w-full rounded-xl bg-sage py-2.5 text-[13px] font-medium text-white transition active:scale-[0.98] disabled:bg-black/[0.06] disabled:text-ink-faint"
              >
                {linkBusy ? '收集中' : '收进来'}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              setOpen(false)
              setSearchMsg(null)
              setLinkMsg(null)
              setResults([])
              setSelected([])
            }}
            className="mt-3 w-full text-center text-[11px] text-ink-faint underline decoration-ink-faint/40 underline-offset-2 hover:text-ink-soft"
          >
            收起
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full text-left text-[12px] text-ink-faint underline decoration-ink-faint/40 underline-offset-2 transition hover:text-ink-soft"
        >
          之前发的树洞不在这儿？把它找回来
        </button>
      )}
    </div>
  )
}
