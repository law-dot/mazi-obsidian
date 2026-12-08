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

type OutlineField = 'summary' | 'plot' | 'foreshadow'
const FIELDS: { key: OutlineField; label: string }[] = [
  { key: 'summary', label: '概要' },
  { key: 'plot', label: '情节' },
  { key: 'foreshadow', label: '伏笔' }
]

interface ChapterUiState {
  result: ChapterOutlineExtractResult
  choices: Record<OutlineField, FieldChoice>
  written: boolean
  error: string
}

const FIELD_LABEL: Record<FieldChoice, string> = {
  keep: '保留原有',
  ai: '采用 AI',
  clear: '清空'
}

export class ChapterOutlineExtractModal extends Modal {
  private states: ChapterUiState[] = []
  private listEl!: HTMLElement
  private footerEl!: HTMLElement
  private confirmBtn!: HTMLButtonElement
  private statusEl!: HTMLElement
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
    modalEl.style.width = '860px'
    modalEl.style.maxWidth = '94vw'
    titleEl.setText('✦ AI 提取章节大纲')

    const head = contentEl.createDiv({ cls: 'mazi-ai-outline-head' })
    head.createDiv({
      text: `范围：${this.scopeLabel} · ${this.states.length} 章`
    })
    head.createDiv({
      cls: 'mazi-ai-outline-hint',
      text: '逐段比对「原有 / AI 提取」，为每段选择处理方式。状态字段不在提取范围，保持原样。确认后才会写回各卷大纲。'
    })

    const tools = contentEl.createDiv({ cls: 'mazi-ai-outline-tools' })
    const allAi = tools.createEl('button', { text: '全部采用 AI' })
    allAi.addEventListener('click', () => this.setAll('ai'))
    const allKeep = tools.createEl('button', { text: '全部保留原有' })
    allKeep.addEventListener('click', () => this.setAll('keep'))
    const allClear = tools.createEl('button', { text: '全部清空三段' })
    allClear.addEventListener('click', () => this.setAll('clear'))

    this.listEl = contentEl.createDiv({ cls: 'mazi-ai-outline-list' })
    this.renderList()

    this.footerEl = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    this.statusEl = this.footerEl.createDiv({ cls: 'mazi-ai-outline-status' })
    const cancel = this.footerEl.createEl('button', { text: '取消' })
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
    this.updateConfirmButton()
  }

  private updateConfirmButton(): void {
    if (this.busy || this.finished) return
    const selected = this.states.filter((s) => s.result.extracted).length
    this.confirmBtn.textContent = `确认并写入（${selected} 章）`
    this.confirmBtn.disabled = selected === 0
  }

  private renderList(): void {
    this.listEl.empty()
    if (this.states.length === 0) {
      this.listEl.createDiv({ cls: 'mazi-ai-extract-empty', text: '没有可确认的章节。' })
      return
    }
    for (const st of this.states) {
      const block = this.listEl.createDiv({ cls: 'mazi-ai-outline-chapter' })
      const title = block.createDiv({ cls: 'mazi-ai-outline-chapter-title' })
      title.textContent = st.result.chapter.chapter
      if (st.result.error) {
        block.createDiv({ cls: 'mazi-ai-outline-error', text: `✕ 提取失败：${st.result.error}` })
        continue
      }
      if (st.written) {
        block.createDiv({ cls: 'mazi-ai-outline-ok', text: '✓ 已写入' })
        continue
      }
      if (st.error) {
        block.createDiv({ cls: 'mazi-ai-outline-error', text: `✕ 写入失败：${st.error}（可重新点确认重试）` })
      }
      if (st.result.truncated) {
        block.createDiv({ cls: 'mazi-ai-outline-warn', text: '⚠ 本章正文过长，提取时已截断，请核对结果' })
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
          })
        }
        const compare = row.createDiv({ cls: 'mazi-ai-outline-compare' })
        const existing = (st.result.existing?.[key] || '').trim()
        const picked = (st.result.extracted?.[key] || '').trim()
        const colOld = compare.createDiv({ cls: 'mazi-ai-outline-col' })
        colOld.createEl('div', { cls: 'mazi-ai-outline-col-label', text: '原有' })
        colOld.createEl('div', {
          cls: 'mazi-ai-outline-col-body' + (st.choices[key] === 'keep' ? ' is-chosen' : ''),
          text: existing || '（空）'
        })
        const colAi = compare.createDiv({ cls: 'mazi-ai-outline-col' })
        colAi.createEl('div', { cls: 'mazi-ai-outline-col-label', text: 'AI 提取' })
        colAi.createEl('div', {
          cls: 'mazi-ai-outline-col-body' + (st.choices[key] === 'ai' ? ' is-chosen' : ''),
          text: picked || '（空）'
        })
      }
    }
  }

  private async confirm(): Promise<void> {
    if (this.busy || this.finished) return
    const targets = this.states.filter((s) => s.result.extracted && !s.written)
    if (targets.length === 0) return
    this.busy = true
    this.confirmBtn.disabled = true
    this.statusEl.textContent = `正在写入 0/${targets.length} 章…`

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
      this.statusEl.textContent = `正在写入 ${wrote + failed}/${targets.length} 章…`
      this.renderList()
    }

    this.busy = false
    this.finished = failed === 0
    this.plugin.refreshViews()
    const parts = [`已写入 ${wrote} 章`]
    if (failed) parts.push(`${failed} 章失败（可再次点确认重试）`)
    this.statusEl.textContent = parts.join(' · ')
    this.confirmBtn.textContent = this.finished ? '完成' : `重试（${failed} 章）`
    this.confirmBtn.disabled = this.finished
    if (wrote > 0) new Notice(`章节大纲已写入 ${wrote} 章`)
  }
}
