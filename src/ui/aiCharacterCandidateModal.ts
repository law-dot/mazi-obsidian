/**
 * AI 角色提取候选清单（v1.10.0）。
 *
 * 只展示 extractor 已经校验过的结构化候选；勾选确认后才调用写入链。
 * 本弹窗不写报告、不直接碰 vault，所有落库走 CharacterStore 的 SerialQueue。
 */
import { Modal, Notice } from 'obsidian'
import type MaziPlugin from '../main'
import {
  applyCharacterCandidates,
  formatInferredFields,
  type ApplyResult,
  type CharacterAction
} from '../aiCharacterExtractor'
import { t } from '../i18n'

export class AiCharacterCandidateModal extends Modal {
  private selected = new Map<string, boolean>()
  private listEl!: HTMLElement
  private confirmBtn!: HTMLButtonElement
  /** v1.10.1：写入进行中，防止重复点击；面板在写入完成前不再关闭 */
  private busy = false
  private finished = false
  private resultEl: HTMLElement | null = null

  constructor(
    private plugin: MaziPlugin,
    private chapterName: string,
    private actions: CharacterAction[],
    private skipped: number
  ) {
    super(plugin.app)
    for (const action of actions) this.selected.set(action.id, action.defaultSelected)
  }

  onOpen(): void {
    const { contentEl, titleEl, modalEl } = this
    contentEl.addClass('mazi-ai-character-extract')
    modalEl.setCssProps({ '--mazi-width': '780px' })
    modalEl.addClass('mazi-v-width')
    modalEl.setCssProps({ '--mazi-max-width': '94vw' })
    modalEl.addClass('mazi-v-max-width')
    titleEl.setText(t('ui.aiCand.title', { name: this.chapterName }))

    const summary = contentEl.createDiv({ cls: 'mazi-ai-extract-summary' })
    summary.createDiv({
      text: t('ui.aiCand.singleNoteIntro', { n: this.actions.length, skipped: this.skipped })
    })
    summary.createDiv({
      cls: 'mazi-ai-extract-hint',
      text: t('ui.aiCand.inferHint')
    })

    const tools = contentEl.createDiv({ cls: 'mazi-ai-extract-tools' })
    const selectAll = tools.createEl('button', { text: t('common.selectAll') })
    selectAll.addEventListener('click', () => this.setAll(true))
    const clearAll = tools.createEl('button', { text: t('common.clearAll') })
    clearAll.addEventListener('click', () => this.setAll(false))

    this.listEl = contentEl.createDiv({ cls: 'mazi-ai-extract-list' })
    this.renderList()

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())
    this.confirmBtn = footer.createEl('button', { cls: 'mod-cta' })
    this.confirmBtn.addEventListener('click', () => void this.confirm())
    this.updateConfirmButton()
  }

  private setAll(value: boolean): void {
    if (this.busy || this.finished) return
    for (const action of this.actions) this.selected.set(action.id, value)
    this.renderList()
    this.updateConfirmButton()
  }

  private updateConfirmButton(): void {
    if (this.busy || this.finished) return
    const count = this.actions.filter((a) => this.selected.get(a.id)).length
    this.confirmBtn.textContent = t('ui.aiCand.confirm', { n: count })
    this.confirmBtn.disabled = count === 0
  }

  private renderList(): void {
    this.listEl.empty()
    if (this.actions.length === 0) {
      this.listEl.createDiv({
        cls: 'mazi-ai-extract-empty',
        text: t('ui.aiCand.empty')
      })
      return
    }

    for (const action of this.actions) {
      const c = action.candidate
      const row = this.listEl.createDiv({ cls: 'mazi-ai-extract-row' })
      const head = row.createDiv({ cls: 'mazi-ai-extract-head' })
      const check = head.createEl('input', { attr: { type: 'checkbox' } })
      check.checked = this.selected.get(action.id) ?? false
      check.disabled = this.busy || this.finished
      check.addEventListener('change', () => {
        this.selected.set(action.id, check.checked)
        this.updateConfirmButton()
      })
      head.createEl('strong', { text: c.name })
      head.createSpan({
        cls: `mazi-ai-extract-badge${action.kind === 'update' ? ' is-update' : ''}`,
        text: action.kind === 'update' ? t('ui.aiCand.updateCard') : t('ui.aiCand.newCard')
      })
      if (action.similarTo.length) {
        head.createSpan({
          cls: 'mazi-ai-extract-badge is-warning',
          text: t('ui.aiCand.similar', { names: action.similarTo.join(t('common.listSep')) })
        })
      }

      const grid = row.createDiv({ cls: 'mazi-ai-extract-grid' })
      this.field(grid, t('common.aliases'), c.aliases.join('、'))
      this.field(grid, t('ui.char.gender'), c.gender)
      this.field(grid, t('ui.char.age'), c.age)
      this.field(grid, t('ui.aiCand.role'), c.role)
      this.field(grid, t('common.tags'), c.tags.join('、'))
      this.field(grid, t('ui.aiCand.want'), c.want)
      this.field(grid, t('ui.aiCand.need'), c.need)
      this.field(
        grid,
        t('ui.aiCand.relations'),
        c.relations.map((r) => `${r.target}（${r.type}${r.note ? `，${r.note}` : ''}）`).join('；')
      )
      this.field(grid, t('common.oneLineIntro'), c.summary, true)

      if (c.inferred.length) {
        row.createDiv({
          cls: 'mazi-ai-extract-inferred',
          text: t('ui.aiCand.inferred', { fields: formatInferredFields(c.inferred) })
        })
      }
      if (c.evidence) {
        row.createDiv({ cls: 'mazi-ai-extract-evidence', text: t('ui.aiCand.evidence', { text: c.evidence }) })
      }
      row.createDiv({
        cls: 'mazi-ai-extract-source',
        text: t('ui.aiCand.source', { name: c.source || this.chapterName })
      })

      if (action.kind === 'update' && action.changes.length) {
        row.createDiv({
          cls: 'mazi-ai-extract-changes',
          text: t('ui.aiCand.changes', { changes: action.changes
            .map((change) => `${change.label} ${change.before} → ${change.after}`)
            .join(t('common.semiSep')) })
        })
      }
    }
  }

  private field(parent: HTMLElement, label: string, value: string, wide = false): void {
    const cell = parent.createDiv({ cls: `mazi-ai-extract-field${wide ? ' is-wide' : ''}` })
    cell.createSpan({ cls: 'mazi-ai-extract-field-label', text: label })
    cell.createSpan({ cls: 'mazi-ai-extract-field-value', text: value || '—' })
  }

  /**
   * v1.10.1：不再提前 close()——之前写入一结束面板就消失，用户只能看到一句模糊的
   * Notice，写入其实已经落盘（例如三张角色卡都已生成）却被报成失败，无法核对也无法重试。
   * 现在写入中禁用按钮，完成后在面板内逐条显示回执；失败时把具体原因直接摆出来。
   */
  private async confirm(): Promise<void> {
    if (this.finished) {
      this.close()
      return
    }
    if (this.busy) return
    const chosen = this.actions.filter((a) => this.selected.get(a.id))
    if (chosen.length === 0) return

    this.busy = true
    this.confirmBtn.disabled = true
    this.confirmBtn.textContent = t('ui.aiCand.writing')
    this.listEl.querySelectorAll('input[type="checkbox"]').forEach((el) => {
      ;(el as HTMLInputElement).disabled = true
    })

    try {
      const result = await applyCharacterCandidates(this.plugin, chosen)
      // 刷新视图是事后动作，独立容错：绝不能让它把已成功的写入报成失败
      try {
        this.plugin.refreshViews()
      } catch (err) {
        console.warn('[mazi] AI 角色写入后刷新视图失败（数据已写入）', err)
      }
      this.renderResult(result)
      this.busy = false
      this.finished = true
      this.confirmBtn.disabled = false
      this.confirmBtn.textContent = t('common.done')

      const parts = [t('ui.aiCand.created', { n: result.created }), t('ui.aiCand.updated', { n: result.updated }), t('ui.aiCand.skipped', { n: result.skipped })]
      if (result.failed) parts.push(t('ui.aiCand.failed', { n: result.failed }))
      let notice = t('ui.aiCand.doneNotice', { parts: parts.join(t('common.listSep')) })
      if (result.errors.length) {
        // 直接把原因放进提示，不再让用户去开发者控制台翻
        notice += t('common.semiSep') + result.errors.slice(0, 2).join(t('common.semiSep'))
        if (result.errors.length > 2) notice += t('ui.aiCand.moreErrors', { n: result.errors.length })
        console.error('[mazi] AI 角色写入失败项', result.errors)
      }
      new Notice(notice, result.failed ? 10000 : 5000)
    } catch (err) {
      const message = err instanceof Error
        ? err.message
        : (typeof err === 'string' ? err : JSON.stringify(err ?? t('ui.aiCand.unknownError')))
      this.busy = false
      this.confirmBtn.disabled = false
      this.confirmBtn.textContent = t('ui.aiCand.retry')
      this.renderFailure(message)
      new Notice(t('ui.aiCand.writeFailed', { msg: message }), 10000)
      console.error('[mazi] AI 角色写入失败', err)
    }
  }

  /** 逐条写入回执：成功/补充/跳过/失败都可见，失败项直接附原因 */
  private renderResult(result: ApplyResult): void {
    this.listEl.empty()
    this.resultEl = this.listEl.createDiv({ cls: 'mazi-ai-extract-result' })
    this.resultEl.createDiv({
      cls: 'mazi-ai-extract-result-summary',
      text: t('ui.aiCand.result', { created: result.created, updated: result.updated, skipped: result.skipped, failed: result.failed })
    })
    const icons: Record<string, string> = {
      created: '✓', updated: '✓', skipped: '—', failed: '✗'
    }
    const labels: Record<string, string> = {
      created: t('ui.aiCand.createdStatus'), updated: t('ui.aiCand.updatedStatus'), skipped: t('ui.aiCand.skippedStatus'), failed: t('ui.aiCand.failedStatus')
    }
    for (const detail of result.details) {
      const row = this.resultEl.createDiv({
        cls: `mazi-ai-extract-result-row is-${detail.status}`
      })
      const text = `${icons[detail.status]} ${detail.name}（${detail.kind === 'new' ? t('ui.aiCand.newCard') : t('ui.aiCand.updateCard')}）— ${labels[detail.status]}`
      row.createSpan({ text })
      if (detail.error) row.createDiv({ cls: 'mazi-ai-extract-result-error', text: t('ui.aiCand.reason', { msg: detail.error }) })
    }
    this.resultEl.createDiv({
      cls: 'mazi-ai-extract-hint',
      text: t('ui.aiCand.writtenNotice')
    })
  }

  /** 整体异常：保留面板与候选项，让用户可以重试，而不是关掉面板只留一句提示 */
  private renderFailure(message: string): void {
    if (this.resultEl) this.resultEl.remove()
    this.resultEl = this.contentEl.createDiv({ cls: 'mazi-ai-extract-result is-failure' })
    this.resultEl.createDiv({
      cls: 'mazi-ai-extract-result-summary',
      text: t('ui.aiCand.errorNotice')
    })
    this.resultEl.createDiv({ cls: 'mazi-ai-extract-result-error', text: t('ui.aiCand.reason', { msg: message }) })
    const back = this.resultEl.createEl('button', { text: t('ui.aiCand.backToList') })
    back.addEventListener('click', () => {
      this.resultEl?.remove()
      this.resultEl = null
      this.renderList()
      this.updateConfirmButton()
    })
    // 把结果块挪到候选清单之前，保证错误信息一打开就能看见
    this.contentEl.insertBefore(this.resultEl, this.listEl)
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
