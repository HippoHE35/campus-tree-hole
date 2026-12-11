/**
 * Supabase 客户端初始化
 * ------------------------------------------------------------------
 * 全应用只在这里创建一个客户端实例，其他模块一律从本文件 import，
 * 避免多处 createClient 造成的连接数翻倍与状态不同步。
 *
 * 配置来源：front_end/.env.local（本地）或构建时的环境变量（线上）
 *   VITE_SUPABASE_URL      项目地址
 *   VITE_SUPABASE_ANON_KEY 匿名 / publishable 密钥（可公开）
 */
import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { OWNER_HEADER, OWNER_ID } from './owner'

/** 项目地址 */
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim()

/** 匿名密钥 */
export const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()

/**
 * 配置是否完整。
 * 未配置时不抛异常（避免整页白屏），由 main.tsx 渲染引导页。
 */
export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY)

/** 配置缺失时的提示文案 */
export const configErrorMessage =
  '缺少 Supabase 配置。请在 front_end/.env.local 中填写 VITE_SUPABASE_URL 与 VITE_SUPABASE_ANON_KEY，然后重启开发服务器。'

/**
 * 全局唯一的 Supabase 实例
 * 占位符是为了让模块在未配置时也能正常导入，不会产生运行时异常
 *
 * 请求头里带了本机身份串 x-owner-id：
 *   数据库的 RLS 策略靠它判断「这条帖子是不是你发的」，
 *   自己发的帖子才能删能改，别人发的动不了。
 */
export const supabase = createClient<Database>(
  SUPABASE_URL || 'https://placeholder.supabase.co',
  SUPABASE_ANON_KEY || 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        'x-application-name': 'campus-treehole',
        [OWNER_HEADER]: OWNER_ID,
      },
    },
  },
)

/** Storage 桶名：图片统一存这里 */
export const STORAGE_BUCKET = 'images'
