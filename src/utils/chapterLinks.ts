import type { ChapterMeta } from '../chapterMetaStore'

/**
 * 渲染"出场章节"区块：列出章节列表，点击跳转。
 * 所有卡片/详情视图共用此函数。
 */
export function renderChapterLinks(
  parent: HTMLElement,
  chapters: ChapterMeta[],
  app: { workspace: { openLinkText: (path: string, source: string, newLeaf: boolean) => void } },
  options?: { maxShow?: number; icon?: string }
): void {
  if (chapters.length === 0) return

  const maxShow = options?.maxShow ?? 3
  const icon = options?.icon ?? '📜'

  const section = parent.createDiv()
  section.style.cssText = 'margin-top:6px;border-top:1px dashed var(--background-modifier-border);padding-top:5px;'

  const header = section.createEl('div', {
    text: `${icon} 出场章节（${chapters.length}）`
  })
  header.style.cssText = 'font-size:11px;color:var(--text-faint);margin-bottom:3px;'

  const list = section.createDiv()
  list.style.cssText = 'display:flex;flex-direction:column;gap:2px;'

  for (const ch of chapters.slice(0, maxShow)) {
    const link = list.createEl('a', {
      text: `${ch.volume} / ${ch.chapter}`,
      attr: { href: '#' }
    })
    link.style.cssText =
      'font-size:11px;color:var(--text-accent);text-decoration:none;cursor:pointer;'
    link.addEventListener('click', (e) => {
      e.stopPropagation()
      e.preventDefault()
      app.workspace.openLinkText(ch.file.path, '', false)
    })
    link.addEventListener('mouseenter', () => {
      link.style.textDecoration = 'underline'
    })
    link.addEventListener('mouseleave', () => {
      link.style.textDecoration = 'none'
    })
  }

  if (chapters.length > maxShow) {
    const more = section.createEl('div', {
      text: `… 还有 ${chapters.length - maxShow} 章`
    })
    more.style.cssText = 'font-size:10px;color:var(--text-faint);margin-top:2px;'
  }
}
