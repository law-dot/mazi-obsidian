import { App, Plugin, TAbstractFile } from 'obsidian'
import { t } from './i18n'
import type {
  ChapterStatsService,
  ChapterStatsSnapshot
} from './utils/chapterStats'

/**
 * 在 Obsidian 原生文件管理器里标注章节字数 / 文件夹汇总。
 *
 * 重要前提：Obsidian 没有提供文件树 DOM 的契约化 API（社区同类插件也用 duck typing），
 * 因此这里遵循「失败时静默跳过」原则：
 * - 同时支持 view.fileItems（内部映射，最可靠）与 DOM 的 data-path 兜底；
 * - 不改 DOM 结构，只写 data-mazi-words 属性，由 CSS ::after 渲染；
 * - 找不到文件树、碰到未知结构、统计异常都只跳过，绝不抛错影响插件主功能；
 * - 严格限定章节根目录及其子路径，其他库文件树原样不动。
 */

const ATTR = 'data-mazi-words'
const KIND = 'data-mazi-badge'
/** 系统数据目录节点标记：配合 body.mazi-hide-system 在文件树里隐藏 */
const SYS_ATTR = 'data-mazi-system'
const HIDE_CLASS = 'mazi-hide-system'

type BadgeKind = 'file' | 'folder'

interface ExplorerTarget {
  path: string
  el: HTMLElement
  kind: BadgeKind
}

interface ExplorerHandle {
  view: unknown
  container: HTMLElement
}

function normalizePath(path: string): string {
  return (path || '').trim().replace(/^\/+|\/+$/g, '')
}

/** 跨窗口（pop-out）元素不属于主窗口的 HTMLElement 构造器，不能用 instanceof */
function isElementLike(value: unknown): value is HTMLElement {
  return (
    !!value &&
    typeof (value as HTMLElement).setAttribute === 'function' &&
    typeof (value as HTMLElement).removeAttribute === 'function' &&
    typeof (value as HTMLElement).ownerDocument === 'object'
  )
}

function formatWords(words: number): string {
  return t('m.badge.words', { n: words.toLocaleString() })
}

export class ExplorerWordCountBadge {
  private started = false
  private disposed = false
  private timer: number | null = null
  /** key 是真正被观察的节点 */
  private readonly observers = new Map<Element, MutationObserver>()
  /** 记录见过的容器，卸载时连同 pop-out 窗口的 document 一起清理 */
  private readonly containers = new Set<HTMLElement>()

  constructor(
    private readonly app: App,
    private readonly plugin: Plugin,
    private readonly stats: ChapterStatsService,
    private readonly isEnabled: () => boolean,
    private readonly getRoot: () => string,
    /** 可选：系统数据目录路径与「隐藏系统目录」开关 */
    private readonly getSystemRoot: () => string = () => '',
    private readonly isHideEnabled: () => boolean = () => false,
    /** 点击系统数据目录文件夹时的警示回调（由插件提供 Notice） */
    private readonly onSystemFolderClick: () => void = () => {},
    /** v1.5.1：随同一个开关一并隐藏的额外根目录（如库根「AI对话」）；只隐藏、不弹系统目录警示 */
    private readonly getExtraHideRoots: () => string[] = () => []
  ) {}
  /** 已绑定警示点击的文件夹节点： WeakSet 随节点回收自动清理，不重复绑定 */
  private readonly warnedFolderNodes = new WeakSet<HTMLElement>()

  start(): void {
    if (this.started || this.disposed) return
    this.started = true

    const onDataChange = (file?: TAbstractFile): void => {
      if (this.disposed) return
      if (file?.path && !this.inScope(file.path)) return
      this.stats.invalidate()
      this.schedule()
    }

    // registerEvent 由插件在 unload 时统一解绑，这里只负责 observer / timer / DOM 属性
    this.plugin.registerEvent(this.app.metadataCache.on('changed', onDataChange))
    this.plugin.registerEvent(this.app.vault.on('create', onDataChange))
    this.plugin.registerEvent(this.app.vault.on('delete', onDataChange))
    this.plugin.registerEvent(
      this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
        if (this.disposed) return
        if (!this.inScope(file.path) && !this.inScope(oldPath)) return
        this.stats.invalidate()
        this.schedule()
      })
    )
    this.plugin.registerEvent(
      this.app.workspace.on('layout-change', () => {
        if (!this.disposed) this.schedule(500)
      })
    )

    this.schedule(200)
  }

  /** 设置开关、路径变化时调用：强制重算并立即刷新（隐藏标记也在这里更新） */
  refresh(): void {
    if (this.disposed) return
    this.stats.invalidate()
    this.schedule(0)
  }

  stop(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.timer !== null) {
      window.clearTimeout(this.timer)
      this.timer = null
    }
    for (const observer of this.observers.values()) observer.disconnect()
    this.observers.clear()
    this.clearAll()
    this.containers.clear()
  }

  private inScope(path: string): boolean {
    const root = normalizePath(this.getRoot())
    return path === root || path.startsWith(`${root}/`)
  }

  private schedule(delay = 350): void {
    if (this.disposed) return
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      this.timer = null
      void this.render()
    }, delay)
  }

  /** Obsidian 1.x 的 file-explorer view 挂在 workspace leaf 上，可能是多个窗口 */
  private explorerHandles(): ExplorerHandle[] {
    const handles: ExplorerHandle[] = []
    let leaves: unknown[] = []
    try {
      leaves = this.app.workspace.getLeavesOfType('file-explorer') as unknown[]
    } catch {
      return handles
    }
    for (const leaf of leaves) {
      const view = (leaf as { view?: unknown })?.view as
        | { containerEl?: unknown }
        | undefined
      const container = (view?.containerEl ??
        (leaf as { containerEl?: unknown })?.containerEl) as unknown
      if (isElementLike(container)) handles.push({ view, container })
    }
    return handles
  }

  /**
   * 两种路径来源合并：
   * 1) view.fileItems —— Obsidian 内部 { [path]: 文件树项 } 映射，key 就是完整路径；
   *    1.12 里标题容器字段叫 selfEl，旧版本/其他实现可能叫 titleEl，逐级兼容。
   * 2) DOM 上的 [data-path] —— 官方文件树一定会在标题容器写 data-path，
   *    兼容没有该映射的版本，以及折叠重建后的新元素。
   */
  private collectTargets(handle: ExplorerHandle): ExplorerTarget[] {
    const found = new Map<HTMLElement, ExplorerTarget>()
    const items = (handle.view as { fileItems?: unknown } | undefined)?.fileItems
    if (items && typeof items === 'object') {
      for (const [path, item] of Object.entries(
        items as Record<string, unknown>
      )) {
        const rec = item as
          | {
              selfEl?: unknown
              titleEl?: unknown
              innerEl?: unknown
              el?: unknown
            }
          | undefined
        const fromSelf = isElementLike(rec?.selfEl) ? rec.selfEl : null
        const fromTitle = isElementLike(rec?.titleEl) ? rec.titleEl : null
        const fromInner = isElementLike(rec?.innerEl)
          ? (rec.innerEl as HTMLElement).parentElement
          : null
        const fromWrapper = isElementLike(rec?.el)
          ? (rec.el as HTMLElement).querySelector<HTMLElement>(
              '.nav-file-title, .nav-folder-title'
            )
          : null
        const el = fromSelf || fromTitle || fromInner || fromWrapper
        if (!isElementLike(el) || !el.isConnected) continue
        found.set(el, {
          path,
          el,
          kind: el.classList.contains('nav-folder-title') ? 'folder' : 'file'
        })
      }
    }
    try {
      handle.container
        .querySelectorAll<HTMLElement>(
          '.nav-file-title[data-path], .nav-folder-title[data-path]'
        )
        .forEach((el) => {
          const path = el.getAttribute('data-path')
          if (!path) return
          found.set(el, {
            path,
            el,
            kind: el.classList.contains('nav-folder-title') ? 'folder' : 'file'
          })
        })
    } catch {
      /* 结构未知时静默跳过，由 fileItems 结果兜底 */
    }
    return [...found.values()]
  }

  /** 折叠、虚拟滚动、pop-out 都会重建文件树 DOM；只监听 childList，不监听属性避免自激 */
  private ensureObservers(containers: HTMLElement[]): void {
    for (const container of containers) {
      this.containers.add(container)
      const target: Element =
        container.querySelector('.nav-files-container') || container
      const existing = this.observers.get(target)
      if (existing && target.isConnected) continue
      if (existing) {
        existing.disconnect()
        this.observers.delete(target)
      }
      const doc = container.ownerDocument
      const ObserverCtor =
        (doc.defaultView as unknown as { MutationObserver?: typeof MutationObserver })
          ?.MutationObserver || MutationObserver
      const observer = new ObserverCtor(() => {
        if (!this.disposed && (this.isEnabled() || this.isHideEnabled())) {
          this.schedule()
        }
      })
      observer.observe(target, { childList: true, subtree: true })
      this.observers.set(target, observer)
    }
    // 已被整体替换掉的观察节点及时解绑
    for (const [target, observer] of this.observers) {
      if (!target.isConnected) {
        observer.disconnect()
        this.observers.delete(target)
      }
    }
  }

  private async render(): Promise<void> {
    if (this.disposed) return
    const badgesOn = this.isEnabled()
    const hideOn = this.isHideEnabled()
    const systemRoot = normalizePath(this.getSystemRoot())

    let snapshot: ChapterStatsSnapshot | null = null
    if (badgesOn) {
      try {
        snapshot = await this.stats.get()
      } catch (err) {
        console.warn('[mazi] 文件树字数统计失败，本次跳过标注', err)
      }
    }
    if (this.disposed) return

    const handles = this.explorerHandles()
    this.clearAll()
    if (handles.length === 0) return
    this.ensureObservers(handles.map((h) => h.container))

    // 隐藏开关作用于每个窗口自己的 body（含 pop-out），先清再加，保证开关可回退
    for (const handle of handles) {
      try {
        handle.container.ownerDocument?.body?.classList.remove(HIDE_CLASS)
      } catch {
        /* 窗口可能已关闭 */
      }
    }
    if (hideOn) {
      for (const handle of handles) {
        try {
          handle.container.ownerDocument?.body?.classList.add(HIDE_CLASS)
        } catch {
          /* 窗口可能已关闭 */
        }
      }
    }

    const root = normalizePath(this.getRoot())
    for (const handle of handles) {
      let targets: ExplorerTarget[] = []
      try {
        targets = this.collectTargets(handle)
      } catch (err) {
        console.warn('[mazi] 读取文件树节点失败，本次跳过', err)
        continue
      }
      for (const target of targets) {
        // ① 系统数据目录 + 随开关一并隐藏的额外根目录：给整个 tree-item 打标记，由 CSS 隐藏（含子文件）
        const hideRoots = [systemRoot, ...this.getExtraHideRoots().map(normalizePath)]
          .filter(Boolean)
        if (
          hideOn &&
          target.kind === 'folder' &&
          hideRoots.includes(target.path)
        ) {
          const node = this.treeItemOf(target.el)
          if (node) node.setAttribute(SYS_ATTR, '1')
        }

        // ①-b 点击系统数据目录文件夹时弹警示（不依赖隐藏开关，绑在标题节点上）
        // 额外的 AI 对话目录不弹「系统数据勿编辑」警示，它本来就是给人看的对话记录
        if (systemRoot && target.kind === 'folder' && target.path === systemRoot) {
          const titleEl = target.el
          if (!this.warnedFolderNodes.has(titleEl)) {
            this.warnedFolderNodes.add(titleEl)
            titleEl.addEventListener('click', () => {
              if (!this.disposed) this.onSystemFolderClick()
            })
          }
        }

        // ② 章节字数标注：关闭开关时整段跳过，但仍保留上面的隐藏能力
        if (!badgesOn || !snapshot) continue
        if (!this.inScope(target.path)) continue
        let label: string | null = null
        if (target.kind === 'file') {
          if (!target.path.toLowerCase().endsWith('.md')) continue
          const words = snapshot.perFile.get(target.path)
          if (words === undefined) continue
          label = formatWords(words)
        } else {
          const stat = snapshot.folders.get(target.path)
          if (!stat || stat.chapters === 0) continue
          label = t('m.badge.chaptersWords', {
            chapters: stat.chapters,
            words: formatWords(stat.words)
          })
          if (target.path === root) {
            label = t('m.badge.totalChaptersWords', {
              chapters: stat.chapters,
              words: formatWords(stat.words)
            })
          }
        }
        target.el.setAttribute(ATTR, label)
        target.el.setAttribute(KIND, target.kind)
      }
    }
  }

  /** 从标题容器向上找到整个文件树节点；结构未知时退回标题容器本身 */
  private treeItemOf(el: HTMLElement): HTMLElement | null {
    try {
      const node = el.closest?.('.tree-item') as HTMLElement | null
      if (node && isElementLike(node)) return node
    } catch {
      /* 落到下面的兜底 */
    }
    return isElementLike(el) ? el : null
  }

  /** 移除所有注入属性；pop-out 窗口用自己的 document 查询 */
  private clearAll(): void {
    const docs = new Set<Document>([document])
    for (const container of this.containers) {
      if (container.ownerDocument) docs.add(container.ownerDocument)
    }
    for (const doc of docs) {
      try {
        doc.querySelectorAll(`[${ATTR}], [${SYS_ATTR}]`).forEach((el) => {
          el.removeAttribute(ATTR)
          el.removeAttribute(KIND)
          el.removeAttribute(SYS_ATTR)
        })
        doc.body?.classList.remove(HIDE_CLASS)
      } catch {
        /* 忽略：窗口可能已关闭 */
      }
    }
  }
}
