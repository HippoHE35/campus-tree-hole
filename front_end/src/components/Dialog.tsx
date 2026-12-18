import { useId, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useDialogFocus } from '@/hooks/useDialogFocus'

/**
 * 通用弹层（底部抽屉样式）
 * ------------------------------------------------------------------
 * 树洞前台的四个弹层（删除确认 / 编辑 / 删除确认 / 举报面板）长得一模一样：
 *   从底部弹出的浅色卡片 + 顶部拖拽条 + 标题 + 内容 + 底部两个按钮。
 * 把它们收进这一个组件，好处有两个：
 *   1. 无障碍行为（ESC 关闭、焦点陷阱、背景锁定、焦点归还）只写一遍，
 *      不会出现「有的弹层能 ESC 关、有的不能」的漏网情况；
 *   2. 视觉规格（纸感底色、3xl 顶部圆角、shadow-lift、fade-up 入场动画）
 *      只有一处定义，以后调样式不会漏改。
 *
 * ⚠️ 必须用 portal 挂到 body 上：
 *   弹层的祖先元素带 `animate-fade-up`，动画结束后 transform 仍然是
 *   matrix(1,0,0,1,0,0)（不是 none），而任何非 none 的 transform 都会给
 *   position: fixed 的后代建立新的包含块 —— 弹层会以卡片而不是视口为参照，
 *   位置整个跑偏。挂到 body 就彻底避开了这个问题。
 *
 * 无障碍要点：
 *   - role="dialog" + aria-modal="true" + aria-labelledby 指向标题
 *   - ESC 关闭、Tab 在弹层内循环（都在 useDialogFocus 里）
 *   - 打开时焦点进弹层，关闭时焦点还给触发它的那个元素
 *   - 弹层打开期间，背景内容对辅助技术隐藏（inert / aria-hidden）
 */

export interface DialogProps {
  /** 是否打开 */
  open: boolean
  /** 关闭回调：ESC、点遮罩、点「取消 / 再想想」都走这里 */
  onClose: () => void
  /** 标题文案，渲染成 h2，同时作为 aria-labelledby 的目标 */
  title: string
  /** 遮罩按钮的无障碍名称（读屏会念出来，鼠标用户看不到） */
  overlayLabel: string
  /** 打开时优先获得焦点的元素；不给就用弹层里第一个可聚焦元素 */
  initialFocusRef?: RefObject<HTMLElement>
  /** 标题与按钮行之间的内容 */
  children: ReactNode
  /** 底部按钮（放在统一的按钮行里，保证「取消在左、确认在右」） */
  footer?: ReactNode
}

export function Dialog({
  open,
  onClose,
  title,
  overlayLabel,
  initialFocusRef,
  children,
  footer,
}: DialogProps) {
  // 标题 id：aria-labelledby 靠它把标题和弹层关联起来，
  // 读屏打开弹层时会先念标题，屏幕阅读器用户才知道自己在哪个弹层里
  const titleId = useId()
  const sheetRef = useRef<HTMLDivElement>(null)

  // ESC 关闭、焦点陷阱、焦点归还、背景锁定都在这个 hook 里
  useDialogFocus({ open, onClose, dialogRef: sheetRef, initialFocusRef })

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end">
      {/*
        遮罩：给鼠标用户一个「点外面关掉」的退路。
        tabIndex={-1} 是有意为之 —— 遮罩只是鼠标通道，
        键盘用户有 ESC 和弹层里的取消按钮，
        没必要让遮罩占掉 Tab 的第一站（更不能让打开时的焦点停在遮罩上）。
      */}
      <button
        type="button"
        aria-label={overlayLabel}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 bg-black/30"
      />

      {/*
        弹层本体。role/aria-modal/aria-labelledby 放在这里而不是外层容器上：
        外层容器连着遮罩，放上去的话读屏会把遮罩也算成弹层的内容。
        tabIndex={-1} 是为了「弹层里一个可聚焦元素都没有」时还能把焦点停在弹层上。
      */}
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative w-full animate-fade-up rounded-t-3xl bg-paper-card px-5 pb-6 pt-5 shadow-lift outline-none"
      >
        {/* 顶部小横条（拖拽条） */}
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-black/10" />

        <h2 id={titleId} className="text-[15px] font-medium text-ink">
          {title}
        </h2>

        {children}

        {/* 按钮行：左取消 / 右确认，间距统一由这里管 */}
        {footer ? <div className="mt-4 flex gap-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  )
}
