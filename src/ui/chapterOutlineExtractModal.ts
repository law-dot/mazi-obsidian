/**
 * AI 提取章节大纲候选确认弹窗（v1.21.0）。
 *
 * 逐章逐段并排显示「原有 / AI 提取」，作者逐段选择保留 / 采用 AI / 清空；
 * 确认后串行写回卷大纲（writeChapterOutlineToVolume）。不提前关闭、逐条回执、失败可重试。
 * 状态字段不在提取范围，始终保持原有值。
 */
import { Modal, Notice } from 'obsidian'
import type MaziPlugin from '../main'
import type { ChapterOutlineData } from '../utils/chapterOutlineBlock'
import { writeChapterOutlineToVolume } from '../utils/volumeOutline'
import {
  buildOutlineFromChoices,
  type ChapterOutlineExtractResult,
  type FieldChoice
} from '../aiChapterOutlineExtractor'
import { t } from '../i18n'

type OutlineField = 'summary' | 'plot' | 'foreshadow'
const FIELDS: { key: OutlineField; label: string }[] = [
  { key: 'summary', label: t('ui.outline.summary') },
  { key: 'plot', label: t('ui.outline.plot') },
  { key: 'foreshadow', label: t('ui.outline.foreshadow') }
]

interface ChapterUiState {
  result: ChapterOutlineExtractResult
  choices: Record<OutlineField, FieldChoice>
  written: boolean
  error: string
}

const FIELD_LABEL: Record<FieldChoice, string> = {
  keep: t('ui.outlineExtract.keep'),
  ai: t('ui.outlineExtract.useAi'),
  clear: t('common.clearAll')
}

export class ChapterOutlineExtractModal extends Modal {
  private states: ChapterUiState[] = []
  private listEl!: HTMLElement
  private footerEl!: HTMLElement
  private confirmBtn!: HTMLButtonElement
  private statusEl!: HTMLElement
  /** 顶部三个「全部…」快捷按钮，按当前整体策略高亮 */
  private allButtons: { choice: FieldChoice; el: HTMLButtonElement }[] = []
  private busy = false
  private finished = false
  private scopeLabel: string

  constructor(
    private plugin: MaziPlugin,
    results: ChapterOutlineExtractResult[],
    scope: string
  ) {
    super(plugin.app)
    this.scopeLabel = scope
    for (const result of results) {
      const ok = !!result.extracted
      this.states.push({
        result,
        // 默认策略：原有为空→采用 AI；已有内容→保留原有（绝不默认覆盖作者成果）
        choices: {
          summary: ok && !(result.existing?.summary || '').trim() ? 'ai' : 'keep',
          plot: ok && !(result.existing?.plot || '').trim() || (result.existing?.plot || '').trim() === '-' ? 'ai' : 'keep',
          foreshadow: ok && !(result.existing?.foreshadow || '').trim() || (result.existing?.foreshadow || '').trim() === '-' ? 'ai' : 'keep'
        },
        written: false,
        error: ''
      })
    }
  }

  onOpen(): void {
    const { contentEl, titleEl, modalEl } = this
    contentEl.addClass('mazi-ai-outline-extract')
    modalEl.setCssProps({ '--mazi-width': '860px' })
    modalEl.addClass('mazi-v-width')
    modalEl.setCssProps({ '--mazi-max-width': '94vw' })
    modalEl.addClass('mazi-v-max-width')
    titleEl.setText(t('ui.outlineExtract.title'))

    const head = contentEl.createDiv({ cls: 'mazi-ai-outline-head' })
    head.createDiv({
      text: t('ui.outlineExtract.scope', { scope: this.scopeLabel, n: this.states.length })
    })
    head.createDiv({
      cls: 'mazi-ai-outline-hint',
      text: t('ui.outlineExtract.intro')
    })

    const tools = contentEl.createDiv({ cls: 'mazi-ai-outline-tools' })
    for (const [choice, label] of [
      ['ai', t('ui.outlineExtract.allAi')],
      ['keep', t('ui.outlineExtract.allKeep')],
      ['clear', t('ui.outlineExtract.allClear')]
    ] as [FieldChoice, string][]) {
      const btn = tools.createEl('button', { text: label })
      btn.addEventListener('click', () => this.setAll(choice))
      this.allButtons.push({ choice, el: btn })
    }
    this.syncAllButtons()

    this.listEl = contentEl.createDiv({ cls: 'mazi-ai-outline-list' })
    this.renderList()

    this.footerEl = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    this.statusEl = this.footerEl.createDiv({ cls: 'mazi-ai-outline-status' })
    const cancel = this.footerEl.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    this.confirmBtn = this.footerEl.createEl('button', { cls: 'mod-cta' })
    this.confirmBtn.addEventListener('click', () => void this.confirm())
    this.updateConfirmButton()
  }

  private setAll(choice: FieldChoice): void {
    if (this.busy || this.finished) return
    for (const st of this.states) {
      if (!st.result.extracted) continue
      for (const f of FIELDS) st.choices[f.key] = choice
    }
    this.renderList()
    this.syncAllButtons()
    this.updateConfirmButton()
  }

  /** 顶部快捷按钮反映当前整体策略：所有可提取章的三段都统一为同一值时，高亮对应按钮 */
  private syncAllButtons(): void {
    const active = this.states.filter((s) => s.result.extracted)
    let unified: FieldChoice | null = null
    if (active.length > 0) {
      const first = active[0].choices[FIELDS[0].key]
      const allSame = active.every((st) => FIELDS.every((f) => st.choices[f.key] === first))
      if (allSame) unified = first
    }
    for (const { choice, el } of this.allButtons) {
      el.classList.toggle('is-active', unified === choice)
    }
  }

  private updateConfirmButton(): void {
    if (this.busy || this.finished) return
    const selected = this.states.filter((s) => s.result.extracted).length
    this.confirmBtn.textContent = t('ui.outlineExtract.confirm', { n: selected })
    this.confirmBtn.disabled = selected === 0
  }

  private renderList(): void {
    this.listEl.empty()
    if (this.states.length === 0) {
      this.listEl.createDiv({ cls: 'mazi-ai-extract-empty', text: t('ui.outlineExtract.empty') })
      return
    }
    for (const st of this.states) {
      const block = this.listEl.createDiv({ cls: 'mazi-ai-outline-chapter' })
      const title = block.createDiv({ cls: 'mazi-ai-outline-chapter-title' })
      title.textContent = st.result.chapter.chapter
      if (st.result.error) {
        block.createDiv({ cls: 'mazi-ai-outline-error', text: t('ui.outlineExtract.extractFailed', { msg: st.result.error }) })
        continue
      }
      if (st.written) {
        block.createDiv({ cls: 'mazi-ai-outline-ok', text: t('ui.outlineExtract.written') })
        continue
      }
      if (st.error) {
        block.createDiv({ cls: 'mazi-ai-outline-error', text: t('ui.outlineExtract.writeFailed', { msg: st.error }) })
      }
      if (st.result.truncated) {
        block.createDiv({ cls: 'mazi-ai-outline-warn', text: t('ui.outlineExtract.truncated') })
      }
      for (const { key, label } of FIELDS) {
        const row = block.createDiv({ cls: 'mazi-ai-outline-field' })
        const head = row.createDiv({ cls: 'mazi-ai-outline-field-head' })
        head.createEl('span', { cls: 'mazi-ai-outline-field-label', text: label })
        const choiceWrap = head.createDiv({ cls: 'mazi-ai-outline-choice' })
        for (const opt of ['keep', 'ai', 'clear'] as FieldChoice[]) {
          const btn = choiceWrap.createEl('button', {
            cls: `mazi-ai-outline-choice-btn${st.choices[key] === opt ? ' is-active' : ''}`,
            text: FIELD_LABEL[opt]
          })
          btn.addEventListener('click', () => {
            if (this.busy || this.finished) return
            st.choices[key] = opt
            this.renderList()
            this.syncAllButtons()
          })
        }
        const compare = row.createDiv({ cls: 'mazi-ai-outline-compare' })
        const existing = (st.result.existing?.[key] || '').trim()
        const picked = (st.result.extracted?.[key] || '').trim()
        const colOld = compare.createDiv({ cls: 'mazi-ai-outline-col' })
        colOld.createEl('div', { cls: 'mazi-ai-outline-col-label', text: t('ui.outlineExtract.original') })
        colOld.createEl('div', {
          cls: 'mazi-ai-outline-col-body' + (st.choices[key] === 'keep' ? ' is-chosen' : ''),
          text: existing || t('ui.outlineExtract.emptySection')
        })
        const colAi = compare.createDiv({ cls: 'mazi-ai-outline-col' })
        colAi.createEl('div', { cls: 'mazi-ai-outline-col-label', text: t('ui.outlineExtract.ai') })
        colAi.createEl('div', {
          cls: 'mazi-ai-outline-col-body' + (st.choices[key] === 'ai' ? ' is-chosen' : ''),
          text: picked || t('ui.outlineExtract.emptySection')
        })
      }
    }
  }

  private async confirm(): Promise<void> {
    if (this.busy) return
    // 全部成功后的「完成」按钮 = 关闭窗口（不写库、不重复确认）
    if (this.finished) {
      if (this.confirmBtn.textContent === t('common.done')) this.close()
      return
    }
    const targets = this.states.filter((s) => s.result.extracted && !s.written)
    if (targets.length === 0) return
    this.busy = true
    this.confirmBtn.disabled = true
    this.statusEl.textContent = t('ui.outlineExtract.writing0', { total: targets.length })

    let wrote = 0
    let failed = 0
    for (const st of targets) {
      try {
        const data: ChapterOutlineData = buildOutlineFromChoices(
          st.result.existing,
          st.result.extracted,
          st.choices
        )
        await writeChapterOutlineToVolume(this.plugin.app, st.result.chapter.file, data)
        st.written = true
        st.error = ''
        wrote += 1
      } catch (err) {
        st.error = err instanceof Error ? err.message : String(err)
        failed += 1
      }
      this.statusEl.textContent = t('ui.outlineExtract.writing', { done: wrote + failed, total: targets.length })
      this.renderList()
    }

    this.busy = false
    this.finished = failed === 0
    this.plugin.refreshViews()
    const parts = [t('ui.outlineExtract.wrote', { n: wrote })]
    if (failed) parts.push(t('ui.outlineExtract.failed', { n: failed }))
    this.statusEl.textContent = parts.join(' · ')
    // 全成功→「完成」可点击关闭；有失败→「重试（N 章）」继续可点重试。两者都不禁用。
    this.confirmBtn.textContent = this.finished ? t('common.done') : t('ui.outlineExtract.retry', { n: failed })
    this.confirmBtn.disabled = false
    if (wrote > 0) new Notice(t('ui.outlineExtract.notice', { n: wrote }))
  }
}
