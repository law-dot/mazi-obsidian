import {
  App,
  Editor,
  EditorPosition,
  EditorSuggest,
  EditorSuggestContext,
  EditorSuggestTriggerInfo,
  Notice,
  TFile
} from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import {
  buildCompletionIndex,
  COMPLETION_META,
  type CompletionItem
} from '../utils/completionIndex'
import { isVolumeOutlinePath } from '../utils/volumeOutline'

const MAX_QUERY_LENGTH = 8
const MAX_SUGGESTIONS = 8
const SENTENCE_BREAK =
  /[\s，。！？、；：,.!?;:()[\]{}"'“”‘’《》【】（）]/

/** 正文输入补全：角色/场景/物品/词条的主名与别称，以及常用语 */
export class MaziCompletionSuggest extends EditorSuggest<CompletionItem> {
  private items: CompletionItem[] = []
  private refreshing: Promise<void> | null = null

  constructor(app: App, private plugin: MaziPlugin) {
    super(app)
    this.limit = MAX_SUGGESTIONS
  }

  async refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing
    this.refreshing = (async () => {
      try {
        this.items = await buildCompletionIndex(this.plugin)
      } catch (err) {
        console.error('[mazi] 构建补全索引失败', err)
      } finally {
        this.refreshing = null
      }
    })()
    return this.refreshing
  }

  onTrigger(
    cursor: EditorPosition,
    editor: Editor,
    file: TFile | null
  ): EditorSuggestTriggerInfo | null {
    const settings = this.plugin.data.settings
    if (settings.completionEnabled === false) return null
    if (!file) return null

    const root = this.plugin.chapterRootPath()
    if (!file.path.startsWith(`${root}/`)) return null
    // 卷「大纲.md」是设定文件，编辑时不要弹角色/术语补全
    if (isVolumeOutlinePath(file.path, root)) return null

    const fmEnd =
      this.app.metadataCache.getFileCache(file)?.frontmatterPosition?.end
        .line ?? -1
    if (cursor.line <= fmEnd) return null

    const before = editor.getLine(cursor.line).slice(0, cursor.ch)
    if (!before.trim()) return null
    // 已经在链接里，不再触发
    if (before.lastIndexOf('[[') > before.lastIndexOf(']]')) return null
    if (before.endsWith('|')) return null

    const segment = before.split(SENTENCE_BREAK).pop() || ''
    const minChars = Math.max(1, settings.completionMinChars ?? 2)
    if (segment.length < minChars) return null

    let query = ''
    const maxLength = Math.min(segment.length, MAX_QUERY_LENGTH)
    for (let length = maxLength; length >= minChars; length -= 1) {
      const suffix = segment.slice(-length)
      if (this.items.some((item) => item.trigger.startsWith(suffix))) {
        query = suffix
        break
      }
    }
    if (!query) return null

    return {
      start: { line: cursor.line, ch: cursor.ch - query.length },
      end: cursor,
      query
    }
  }

  getSuggestions(context: EditorSuggestContext): CompletionItem[] {
    const query = context.query.toLowerCase()
    return this.items
      .filter((item) => item.trigger.toLowerCase().startsWith(query))
      .sort((a, b) => {
        if (a.weight !== b.weight) return a.weight - b.weight
        if (a.trigger.length !== b.trigger.length) {
          return b.trigger.length - a.trigger.length
        }
        return a.label.localeCompare(b.label, 'zh-Hans-CN')
      })
      .slice(0, MAX_SUGGESTIONS)
  }

  renderSuggestion(item: CompletionItem, el: HTMLElement): void {
    el.empty()
    el.addClass('mazi-completion-item')

    const meta = COMPLETION_META[item.kind]
    const icon = el.createSpan({ text: meta.icon, cls: 'mazi-completion-icon' })
    icon.setCssProps({ '--mazi-margin-right': '8px', '--mazi-font-size': '15px' })
    icon.addClass('mazi-v-margin-right', 'mazi-v-font-size')

    const text = el.createDiv({ cls: 'mazi-completion-text' })
    const title = text.createDiv({ text: item.label })
    title.setCssProps({ '--mazi-font-size': '14px' })
    title.addClass('mazi-v-font-size')

    const desc = text.createDiv({
      text:
        item.kind === 'snippet'
          ? t('ui.completion.snippetHint')
          : t('ui.completion.insertLink', { text: t(`ui.completion.kind.${item.kind}`) })
    })
    desc.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)' })
    desc.addClass('mazi-v-font-size', 'mazi-v-color')
  }

  selectSuggestion(item: CompletionItem, _evt: MouseEvent | KeyboardEvent): void {
    const context = this.context
    if (!context) return
    context.editor.replaceRange(item.insert, context.start, context.end)
    this.close()

    if (item.kind === 'snippet') {
      new Notice(t('ui.completion.inserted'))
    }
  }
}
