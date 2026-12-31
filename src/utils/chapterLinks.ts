import { t } from '../i18n'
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
  section.setCssProps({ '--mazi-margin-top': '6px', '--mazi-border-top': '1px dashed var(--background-modifier-border)', '--mazi-padding-top': '5px' })
  section.addClass('mazi-v-margin-top', 'mazi-v-border-top', 'mazi-v-padding-top')

  const header = section.createEl('div', {
    text: `${icon} ${t('ui.chapterLinks.header', { n: chapters.length })}`
  })
  header.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-bottom': '3px' })
  header.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-bottom')

  const list = section.createDiv()
  list.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-gap': '2px' })
  list.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-gap')

  for (const ch of chapters.slice(0, maxShow)) {
    const link = list.createEl('a', {
      text: `${ch.volume} / ${ch.chapter}`,
      attr: { href: '#' }
    })
    link.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-accent)', '--mazi-text-decoration': 'none', '--mazi-cursor': 'pointer' })
    link.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-text-decoration', 'mazi-v-cursor')
    link.addEventListener('click', (e) => {
      e.stopPropagation()
      e.preventDefault()
      app.workspace.openLinkText(ch.file.path, '', false)
    })
    link.addEventListener('mouseenter', () => {
      link.setCssProps({ '--mazi-text-decoration': 'underline' })
      link.addClass('mazi-v-text-decoration')
    })
    link.addEventListener('mouseleave', () => {
      link.setCssProps({ '--mazi-text-decoration': 'none' })
      link.addClass('mazi-v-text-decoration')
    })
  }

  if (chapters.length > maxShow) {
    const more = section.createEl('div', {
      text: t('ui.chapterLinks.more', { n: chapters.length - maxShow })
    })
    more.setCssProps({ '--mazi-font-size': '10px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '2px' })
    more.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top')
  }
}
