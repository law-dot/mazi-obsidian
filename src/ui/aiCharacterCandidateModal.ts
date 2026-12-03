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
  type CharacterAction
} from '../aiCharacterExtractor'

export class AiCharacterCandidateModal extends Modal {
  private selected = new Map<string, boolean>()
  private listEl!: HTMLElement
  private confirmBtn!: HTMLButtonElement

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
    modalEl.style.width = '780px'
    modalEl.style.maxWidth = '94vw'
    titleEl.setText(`✦ AI 提取角色 · ${this.chapterName}`)

    const summary = contentEl.createDiv({ cls: 'mazi-ai-extract-summary' })
    summary.createDiv({
      text: `当前文档单章提取：${this.actions.length} 条候选；${this.skipped} 条已登记且无新信息，已自动略过。`
    })
    summary.createDiv({
      cls: 'mazi-ai-extract-hint',
      text: '允许 AI 合理推断，但推断字段会单独标出，确认写入后卡片会带「AI推断」标签；请逐条核对后再确认。本功能不写报告。'
    })

    const tools = contentEl.createDiv({ cls: 'mazi-ai-extract-tools' })
    const selectAll = tools.createEl('button', { text: '全选' })
    selectAll.addEventListener('click', () => this.setAll(true))
    const clearAll = tools.createEl('button', { text: '清空' })
    clearAll.addEventListener('click', () => this.setAll(false))

    this.listEl = contentEl.createDiv({ cls: 'mazi-ai-extract-list' })
    this.renderList()

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    const cancel = footer.createEl('button', { text: '取消' })
    cancel.addEventListener('click', () => this.close())
    this.confirmBtn = footer.createEl('button', { cls: 'mod-cta' })
    this.confirmBtn.addEventListener('click', () => void this.confirm())
    this.updateConfirmButton()
  }

  private setAll(value: boolean): void {
    for (const action of this.actions) this.selected.set(action.id, value)
    this.renderList()
    this.updateConfirmButton()
  }

  private updateConfirmButton(): void {
    const count = this.actions.filter((a) => this.selected.get(a.id)).length
    this.confirmBtn.textContent = `确认并写入（${count}）`
    this.confirmBtn.disabled = count === 0
  }

  private renderList(): void {
    this.listEl.empty()
    if (this.actions.length === 0) {
      this.listEl.createDiv({
        cls: 'mazi-ai-extract-empty',
        text: '本章没有可新建或可补充的角色候选。'
      })
      return
    }

    for (const action of this.actions) {
      const c = action.candidate
      const row = this.listEl.createDiv({ cls: 'mazi-ai-extract-row' })
      const head = row.createDiv({ cls: 'mazi-ai-extract-head' })
      const check = head.createEl('input', { attr: { type: 'checkbox' } })
      check.checked = this.selected.get(action.id) ?? false
      check.addEventListener('change', () => {
        this.selected.set(action.id, check.checked)
        this.updateConfirmButton()
      })
      head.createEl('strong', { text: c.name })
      head.createSpan({
        cls: `mazi-ai-extract-badge${action.kind === 'update' ? ' is-update' : ''}`,
        text: action.kind === 'update' ? '补充已有卡' : '新建卡'
      })
      if (action.similarTo.length) {
        head.createSpan({
          cls: 'mazi-ai-extract-badge is-warning',
          text: `疑似重复：${action.similarTo.join('、')}`
        })
      }

      const grid = row.createDiv({ cls: 'mazi-ai-extract-grid' })
      this.field(grid, '别称', c.aliases.join('、'))
      this.field(grid, '性别', c.gender)
      this.field(grid, '年龄', c.age)
      this.field(grid, '定位', c.role)
      this.field(grid, '标签', c.tags.join('、'))
      this.field(grid, '想要', c.want)
      this.field(grid, '真正需要', c.need)
      this.field(
        grid,
        '人物关系',
        c.relations.map((r) => `${r.target}（${r.type}${r.note ? `，${r.note}` : ''}）`).join('；')
      )
      this.field(grid, '一句话简介', c.summary, true)

      if (c.inferred.length) {
        row.createDiv({
          cls: 'mazi-ai-extract-inferred',
          text: `AI 推断字段：${formatInferredFields(c.inferred)}；写入时会加「AI推断」标签。`
        })
      }
      if (c.evidence) {
        row.createDiv({ cls: 'mazi-ai-extract-evidence', text: `证据：${c.evidence}` })
      }
      row.createDiv({
        cls: 'mazi-ai-extract-source',
        text: `来源章节：${c.source || this.chapterName}`
      })

      if (action.kind === 'update' && action.changes.length) {
        row.createDiv({
          cls: 'mazi-ai-extract-changes',
          text: `本次补充：${action.changes
            .map((change) => `${change.label} ${change.before} → ${change.after}`)
            .join('；')}`
        })
      }
    }
  }

  private field(parent: HTMLElement, label: string, value: string, wide = false): void {
    const cell = parent.createDiv({ cls: `mazi-ai-extract-field${wide ? ' is-wide' : ''}` })
    cell.createSpan({ cls: 'mazi-ai-extract-field-label', text: label })
    cell.createSpan({ cls: 'mazi-ai-extract-field-value', text: value || '—' })
  }

  private async confirm(): Promise<void> {
    const chosen = this.actions.filter((a) => this.selected.get(a.id))
    if (chosen.length === 0) return
    this.close()
    try {
      const result = await applyCharacterCandidates(this.plugin, chosen)
      this.plugin.refreshViews()
      const parts = [`新建 ${result.created}`, `补充 ${result.updated}`, `跳过 ${result.skipped}`]
      if (result.failed) parts.push(`失败 ${result.failed}`)
      new Notice(`AI 角色写入完成：${parts.join('、')}`)
      if (result.errors.length) {
        console.error('[mazi] AI 角色写入失败项', result.errors)
        new Notice(`有 ${result.failed} 项写入失败，详情见开发者控制台`)
      }
    } catch (err) {
      new Notice(`AI 角色写入失败：${(err as Error).message}`)
      console.error('[mazi] AI 角色写入失败', err)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
