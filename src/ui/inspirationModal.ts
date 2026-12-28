import { App, Modal, Setting } from 'obsidian'
import { t } from '../i18n'
import type { Inspiration } from '../inspirationStore'

export class InspirationModal extends Modal {
  private content = ''
  private tagsInput = ''

  constructor(
    app: App,
    private existing: Inspiration | null,
    private onDone: (data: { content: string; tags: string[] }) => void
  ) {
    super(app)
    this.titleEl.setText(existing ? t('ui.insp.edit') : t('ui.insp.new'))
    if (existing) {
      this.content = existing.content
      this.tagsInput = existing.tags.join(', ')
    }
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.setCssProps({ '--mazi-min-width': '480px' })
    contentEl.addClass('mazi-v-min-width')

    // 内容（多行）
    const label = contentEl.createDiv()
    label.setCssProps({ '--mazi-font-size': '13px', '--mazi-font-weight': '500', '--mazi-margin-bottom': '6px' })
    label.addClass('mazi-v-font-size', 'mazi-v-font-weight', 'mazi-v-margin-bottom')
    label.textContent = t('ui.insp.content')
    const ta = contentEl.createEl('textarea')
    ta.setCssProps({ '--mazi-width': '100%', '--mazi-min-height': '140px', '--mazi-padding': '8px', '--mazi-font-size': '14px', '--mazi-line-height': '1.6', '--mazi-resize': 'vertical', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--background-primary)', '--mazi-color': 'var(--text-normal)', '--mazi-font-family': 'inherit' })
    ta.addClass('mazi-v-width', 'mazi-v-min-height', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-line-height', 'mazi-v-resize', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-font-family')
    ta.placeholder = t('ui.insp.contentPh')
    ta.value = this.content
    ta.addEventListener('input', () => (this.content = ta.value))
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        this.submit()
      }
    })
    window.setTimeout(() => {
      if (ta.isConnected) ta.focus()
    }, 50)

    // 标签
    new Setting(contentEl)
      .setName(t('common.tags'))
      .setDesc(t('ui.insp.tagsDesc'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.insp.tagsPh'))
          .setValue(this.tagsInput)
          .onChange((v) => (this.tagsInput = v))
      )

    const btnRow = contentEl.createDiv()
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '12px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    btnRow
      .createEl('button', { text: t('common.cancel') })
      .addEventListener('click', () => this.close())
    const okBtn = btnRow.createEl('button', {
      text: this.existing ? t('common.save') : t('ui.charState.record')
    })
    okBtn.className = 'mod-cta'
    okBtn.addEventListener('click', () => this.submit())

    const tip = contentEl.createDiv()
    tip.setCssProps({ '--mazi-margin-top': '8px', '--mazi-font-size': '12px', '--mazi-color': 'var(--text-faint)' })
    tip.addClass('mazi-v-margin-top', 'mazi-v-font-size', 'mazi-v-color')
    tip.textContent = t('ui.insp.shortcut')
  }

  private submit(): void {
    const c = this.content.trim()
    if (!c) return
    const tags = this.tagsInput
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean)
    this.onDone({ content: c, tags })
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
