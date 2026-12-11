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
      /**
       * 帖子归属表
       * ------------------------------------------------------------------
       * 记录「哪条帖子是谁发的」，用于「只能删自己发的帖子」这个权限判定。
       *
       * 为什么不把 owner_id 放在 posts 表里：
       *   posts 的读取是公开的（树洞本来就是公开广场），
       *   归属信息放在那儿等于把「谁发的」直接公开，
       *   任何人都能抄走这个值去构造请求删别人的帖子。
       *   单独一张表并只允许本人读取，就把这个值藏起来了。
       *
       * RLS：只有本人能读到自己那条记录
       */
      post_owners: {
        Row: {
          post_id: string
          owner_id: string
        }
        Insert: {
          post_id: string
          owner_id: string
        }
        Update: {
          post_id?: string
          owner_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'post_owners_post_id_fkey'
            columns: ['post_id']
            isOneToOne: true
            referencedRelation: 'posts'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Views: { [_ in never]: never }
    Functions: {
      /**
       * 发帖：一次请求同时写 posts 和 post_owners
       * ------------------------------------------------------------------
       * 拆成两次请求的话，中间失败会留下「帖子发出去了但没人认领」的孤儿帖，
       * 谁都删不掉。函数里两条 insert 在同一个事务里，要么都成要么都回滚。
       *
       * 身份从请求头 x-owner-id 取（函数内部校验，不信任调用方传参）。
       */
      create_post: {
        Args: {
          p_content: string
          p_image_url?: string | null
        }
        Returns: string
      }
    }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}
