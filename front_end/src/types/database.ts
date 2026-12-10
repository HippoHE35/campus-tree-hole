/**
 * Supabase 数据库类型定义
 * ------------------------------------------------------------------
 * 与 back_end_api/supabase/schema.sql 一一对应。
 * 正式项目可以用 `npx supabase gen types typescript --project-id <id>` 自动生成，
 * 这里手写一份是为了让前端在编译期就能拿到 posts / comments / reports 的字段类型。
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export interface Database {
  public: {
    Tables: {
      /** 树洞帖子 */
      posts: {
        Row: {
          id: string
          content: string
          image_url: string | null
          created_at: string
        }
        Insert: {
          id?: string
          content: string
          image_url?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          content?: string
          image_url?: string | null
          created_at?: string
        }
        Relationships: []
      }
      /** 评论 */
      comments: {
        Row: {
          id: string
          post_id: string
          content: string
          created_at: string
        }
        Insert: {
          id?: string
          post_id: string
          content: string
          created_at?: string
        }
        Update: {
          id?: string
          post_id?: string
          content?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'comments_post_id_fkey'
            columns: ['post_id']
            isOneToOne: false
            referencedRelation: 'posts'
            referencedColumns: ['id']
          },
        ]
      }
      /** 举报 */
      reports: {
        Row: {
          id: string
          post_id: string
          reason: string
          created_at: string
          /** 处理状态：open 待处理 / handled 已处理 / rejected 已驳回 */
          status: string
          /** 处理时间，未处理时为 null */
          handled_at: string | null
          /** 处理人，未处理时为 null */
          handled_by: string | null
        }
        Insert: {
          id?: string
          post_id: string
          reason: string
          created_at?: string
          status?: string
          handled_at?: string | null
          handled_by?: string | null
        }
        Update: {
          id?: string
          post_id?: string
          reason?: string
          created_at?: string
          status?: string
          handled_at?: string | null
          handled_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'reports_post_id_fkey'
            columns: ['post_id']
            isOneToOne: false
            referencedRelation: 'posts'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Views: { [_ in never]: never }
    Functions: { [_ in never]: never }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}
