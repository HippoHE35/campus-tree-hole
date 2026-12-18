import { useEffect, useState } from 'react'
import { isLocallyMine } from '@/lib/owner'
import { queryOwnership } from '@/lib/postQueries'

/**
 * 判断某条帖子和「本机这个浏览器」的关系
 * ------------------------------------------------------------------
 * 正常路径：查数据库的 post_owners 表。
 *   - 查得到归属记录 → 是自己的帖子
 *   - 查不到         → 别人的帖子
 *
 * 这里不需要把 owner_id 传进查询条件：
 *   post_owners 表的 RLS 策略已经限定「只能读到自己那条记录」，
 *   所以别人发的帖子根本不会出现在结果里。
 *
 * ⚠️ 归属分两种，权限不一样：
 *   trusted = true  → 发帖当时这台设备就登记了（有本机档案做凭证）
 *   trusted = false → 后来「认领」来的
 *
 *   认领来的归属**只能删除，不能改写正文**。
 *   为什么：认领这件事没法验证 —— 任何人搜个关键词就能认领一条
 *   没人认领的帖子。如果认领之后就能改正文，
 *   等于给了任何人「改写别人树洞」的能力。
 *   只给删除权 + 删除是软删除（7 天可恢复），
 *   最坏后果就只是「内容暂时看不见」，不是「被别人改了」或「永久没了」。
 *
 * 降级路径：
 *   - post_owners 表还不存在 → 改用本机记录（localStorage）判断，
 *     保证「自己发的帖子自己能管」这件事在升级完成前也成立；
 *   - 表在但还没有 trusted 列（第 6 段才加）→ 只查 post_id，
 *     「是不是自己的」照样答得准，trusted 暂时按可信处理。
 */
export interface PostOwnership {
  /** 有我的归属记录（可信或不可信） */
  owned: boolean
  /** 归属可信 —— 只有可信的才能改正文 */
  trusted: boolean
  /** 归属表还没建好，走的是本机记录的降级判断 */
  degraded: boolean
}

export function usePostOwnership(postId: string | undefined): PostOwnership {
  const [ownership, setOwnership] = useState<PostOwnership>({
    owned: false,
    trusted: false,
    degraded: false,
  })

  useEffect(() => {
    if (!postId) {
      setOwnership({ owned: false, trusted: false, degraded: false })
      return
    }

    let cancelled = false

    const check = async () => {
      const { data, error, degraded } = await queryOwnership(postId)

      if (cancelled) return

      if (error) {
        // 归属表还没建 → 用本机记录兜底
        const mine = isLocallyMine(postId)
        setOwnership({ owned: mine, trusted: mine, degraded: true })
        return
      }

      setOwnership({
        owned: Boolean(data),
        // 没有 trusted 列的老库：按「有归属就是可信」处理，
        // 免得升级之前编辑功能整个不能用
        trusted: data ? (data.trusted ?? true) : false,
        degraded,
      })
    }

    void check()

    return () => {
      cancelled = true
    }
  }, [postId])

  return ownership
}
