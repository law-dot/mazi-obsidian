/**
 * 视图导航历史。
 *
 * 目的：让用户在 19 个面板之间跳转后，能「返回上一处」，并看到来路面包屑。
 * 设计要点：
 *  - 连续激活同一视图不重复入栈（只更新上下文），避免来回点同一按钮把栈撑满；
 *  - 栈深上限 50，防止长期使用无限增长；
 *  - back() 之后不自动丢失后续条目，方便将来扩展「前进」。
 */

export interface NavEntry {
  /** 视图 type，如 'mazi-home-view' */
  type: string
  /** 中文显示名，如 '写作首页' */
  label: string
  /** 附加上下文（可选），如当前章节名 */
  context?: string
}

const MAX_DEPTH = 50

export class NavHistory {
  private stack: NavEntry[] = []
  private index = -1
  private listeners = new Set<() => void>()

  /** 订阅历史变化（返回退订函数） */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn())
  }

  /** 进入一个视图。若与当前视图相同，只更新当前条目，不新增。 */
  push(entry: NavEntry): void {
    const cur = this.current()
    if (cur && cur.type === entry.type) {
      this.stack[this.index] = { ...entry }
      this.emit()
      return
    }
    // 丢弃当前位置之后的「未来」分支
    this.stack = this.stack.slice(0, this.index + 1)
    this.stack.push({ ...entry })
    if (this.stack.length > MAX_DEPTH) {
      this.stack.shift()
    }
    this.index = this.stack.length - 1
    this.emit()
  }

  /** 后退一步，返回后退后的当前条目；已经在栈底则返回 null。 */
  back(): NavEntry | null {
    if (this.index <= 0) return null
    this.index--
    this.emit()
    return this.stack[this.index]
  }

  /** 前进一步（预留给「前进」命令）。 */
  forward(): NavEntry | null {
    if (this.index >= this.stack.length - 1) return null
    this.index++
    this.emit()
    return this.stack[this.index]
  }

  canBack(): boolean {
    return this.index > 0
  }

  canForward(): boolean {
    return this.index < this.stack.length - 1
  }

  current(): NavEntry | null {
    return this.stack[this.index] ?? null
  }

  /** 从栈底到当前的全部条目（副本）。 */
  entries(): NavEntry[] {
    return this.stack.slice(0, this.index + 1).map((e) => ({ ...e }))
  }

  /**
   * 某个视图类型的来路路径：从栈底到该类型最后一次出现的位置。
   * 基于完整栈（含「未来」条目），这样已打开但暂未激活的 tab 也有稳定的自身路径。
   */
  pathFor(type: string): NavEntry[] {
    const idx = this.lastIndexOf(type)
    return idx < 0 ? [] : this.stack.slice(0, idx + 1).map((e) => ({ ...e }))
  }

  private lastIndexOf(type: string): number {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      if (this.stack[i].type === type) return i
    }
    return -1
  }

  /**
   * 从指定视图返回它自己的上一处，并把全局指针同步到那里。
   * 让每个 tab 标题栏的返回按钮各自正确，而不仅是全局栈顶后退。
   */
  backFrom(type: string): NavEntry | null {
    const idx = this.lastIndexOf(type)
    if (idx <= 0) return null
    this.index = idx - 1
    this.emit()
    return this.stack[this.index]
  }
}
