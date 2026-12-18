import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

/**
 * 弹层的焦点管理（ESC 关闭 + 焦点陷阱 + 焦点归还 + 背景锁定）
 * ------------------------------------------------------------------
 * 抽成 hook 而不是写在组件里，是因为焦点陷阱本身不短：
 *   记住打开前的焦点 → 把焦点送进弹层 → Tab 首尾循环 →
 *   拦截跑到弹层外的焦点 → 关闭时还原背景和焦点。
 * 放在组件里会让 Dialog 组件本身变得很难读。
 *
 * 几个关键选择：
 *   1. ESC 监听挂在 document 上，而不是弹层容器上：
 *      焦点在弹层里时事件本来就会冒泡到 document；
 *      但万一焦点被别的东西抢走（浏览器插件、地址栏跳回来），
 *      挂在 document 上依然能兜住 ESC。
 *   2. 焦点陷阱做两件事：Tab 首尾循环 + focusin 兜底。
 *      只有首尾循环的话，用户点过浏览器地址栏再 Tab 回来，
 *      焦点还是会掉到弹层外面去。
 *   3. 关闭时把焦点还给「打开弹层时的那一个元素」，
 *      键盘用户的当前位置才不会凭空消失（屏幕阅读器用户同理）。
 */

/** 候选可聚焦元素：能不能真的聚焦，后面还要再过滤一次 */
const FOCUSABLE_SELECTOR = 'a[href], button, input, select, textarea, [tabindex]'

/**
 * 浏览器是否支持 inert 属性
 * Chrome 102 / Safari 15.5 / Firefox 112 之后都支持。
 * 不支持的老浏览器退回到 aria-hidden（见 hideBackground）。
 */
const SUPPORTS_INERT =
  typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype

/** 容器里真正可以 Tab 到的元素：可见、没有 disabled、tabIndex >= 0 */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.hasAttribute('disabled') &&
      // getClientRects 为空 = 元素没被渲染出来（display:none / hidden）
      el.getClientRects().length > 0,
  )
}

/**
 * 把弹层之外的内容对辅助技术隐藏起来
 * ------------------------------------------------------------------
 * 选的是 inert 而不是单纯的 aria-hidden：
 *   inert 会同时挡住「读屏朗读」「键盘聚焦」「鼠标点击」三件事，
 *   而 aria-hidden 只挡朗读 —— 背景里的按钮照样能被 Tab 到。
 *   焦点陷阱只能兜住 Tab 键，兜不住读屏软件的虚拟光标。
 *
 * 唯一例外是老浏览器不认 inert（React 18 也还不把这个属性当布尔属性用），
 * 这时退回到 aria-hidden="true"，至少保证读屏不会念背景内容。
 *
 * 返回还原函数，关闭时必须调用。
 */
function hideBackground(dialog: HTMLElement): () => void {
  const restores: Array<() => void> = []

  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement)) continue
    // 弹层自己（portal 挂在 body 下面）不能被隐藏
    if (child === dialog || child.contains(dialog)) continue
    // script / style 不进无障碍树，动了也没意义
    if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE') continue

    if (SUPPORTS_INERT) {
      const hadAttribute = child.hasAttribute('inert')
      const previousValue = child.getAttribute('inert')
      // React 18 不把 inert 当布尔属性，写成 inert="" 最稳
      child.setAttribute('inert', '')
      restores.push(() => {
        if (hadAttribute) child.setAttribute('inert', previousValue ?? '')
        else child.removeAttribute('inert')
      })
    } else {
      const previousValue = child.getAttribute('aria-hidden')
      child.setAttribute('aria-hidden', 'true')
      restores.push(() => {
        if (previousValue === null) child.removeAttribute('aria-hidden')
        else child.setAttribute('aria-hidden', previousValue)
      })
    }
  }

  return () => {
    for (const restore of restores) restore()
  }
}

export interface UseDialogFocusOptions {
  /** 弹层是否打开 */
  open: boolean
  /** 关闭回调（ESC 关闭时调用） */
  onClose: () => void
  /** 弹层容器（弹层内容最外层的那个元素） */
  dialogRef: RefObject<HTMLElement>
  /** 打开时优先获得焦点的元素；不给就用弹层里第一个可聚焦元素 */
  initialFocusRef?: RefObject<HTMLElement>
}

export function useDialogFocus({
  open,
  onClose,
  dialogRef,
  initialFocusRef,
}: UseDialogFocusOptions): void {
  // onClose 一般是调用方传进来的内联箭头函数，每次渲染都是新引用。
  // 如果把它放进 effect 的依赖数组，父组件每渲染一次（用户在输入框里打字也算）
  // 弹层的 effect 都会重跑 —— 焦点被反复抢回输入框，光标也就乱了。
  // 所以这里只保存最新值，effect 只依赖 open。
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const container = dialogRef.current
    if (!container) return

    // 打开前的焦点在哪 —— 关闭之后要还回去
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null

    // 背景既不能滚动，也不能被读屏读到
    const restoreBackground = hideBackground(container)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    /**
     * 把焦点放进弹层：
     * 优先指定元素 → 弹层里第一个可聚焦元素 → 弹层容器本身
     */
    const focusInside = (preferred?: HTMLElement | null) => {
      const usable =
        preferred && container.contains(preferred) ? preferred : null
      const target = usable ?? getFocusableElements(container)[0] ?? container
      target.focus()
    }

    // 打开就把焦点送进去，屏幕阅读器才知道「弹层出现了」
    focusInside(initialFocusRef?.current ?? null)

    /** ESC 关闭 + Tab 在弹层内循环 */
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return

      const focusables = getFocusableElements(container)
      if (focusables.length === 0) {
        // 弹层里一个能聚焦的元素都没有，就别让焦点跑出去
        event.preventDefault()
        container.focus()
        return
      }

      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      const inside = active instanceof HTMLElement && container.contains(active)

      if (!inside) {
        // 焦点不知怎么跑到弹层外面去了 —— 拉回弹层里
        event.preventDefault()
        if (event.shiftKey) last.focus()
        else first.focus()
        return
      }

      // 首尾相接：Tab 到最后一个就绕回第一个，Shift+Tab 反过来
      if (event.shiftKey && active === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }

    /**
     * 兜底：焦点跑到弹层外（点遮罩、地址栏跳回来等）就拉回来
     */
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (target instanceof Node && container.contains(target)) return
      focusInside()
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('focusin', onFocusIn)

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('focusin', onFocusIn)

      // 顺序有讲究：先把背景恢复成可访问状态，再还焦点。
      // 反过来的话，触发按钮还处在 inert 里，焦点会被浏览器丢掉。
      restoreBackground()
      document.body.style.overflow = previousOverflow

      if (previous && previous !== document.body && document.contains(previous)) {
        previous.focus()
      }
    }
  }, [open])
}
