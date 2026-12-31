import { App, Modal, Notice, Setting } from 'obsidian'
import { t } from '../i18n'
import { categoryLabel } from '../utils/categoryLabels'
import type { DictionaryDraft, DictionaryEntry } from '../dictionaryStore'
import type MaziPlugin from '../main'

export class DictionaryModal extends Modal {
  constructor(
    app: App,
    private plugin: MaziPlugin,
    private existing: DictionaryEntry | null,
    private onDone?: (filePath: string) => void
  ) {
    super(app)
    this.titleEl.setText(existing ? t('ui.dict.edit') : t('ui.dict.new'))
  }

  private draft: DictionaryDraft = this.existing
    ? {
        name: this.existing.name,
        category: this.existing.category,
        tags: [...this.existing.tags],
        parent: this.existing.parent,
        relatedCharacters: [...this.existing.relatedCharacters],
        summary: this.existing.summary,
        aliases: [...this.existing.aliases]
      }
    : {
        name: '',
        category: '门派',
        tags: [],
        parent: '',
        relatedCharacters: [],
        summary: '',
        aliases: []
      }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.setCssProps({ '--mazi-min-width': '460px' })
    contentEl.addClass('mazi-v-min-width')

    new Setting(contentEl)
      .setName(t('ui.dict.name'))
      .addText((text) =>
        text
          .setValue(this.draft.name)
          .setPlaceholder(t('ui.dict.namePh'))
          .onChange((v) => (this.draft.name = v))
      )

    new Setting(contentEl)
      .setName(t('common.aliases'))
      .setDesc(t('ui.dict.aliasesDesc'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.dict.aliasesPh'))
          .setValue(this.draft.aliases.join(', '))
          .onChange((v) => {
            this.draft.aliases = v
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean)
          })
      )

    const cats = this.plugin.dictionaryStore?.categories || []
    new Setting(contentEl)
      .setName(t('common.category'))
      .addDropdown((dd) => {
        for (const c of cats) dd.addOption(c, categoryLabel('dictionary', c))
        dd.setValue(this.draft.category || '其他')
        dd.onChange((v) => (this.draft.category = v))
      })

    new Setting(contentEl)
      .setName(t('ui.dict.parent'))
      .setDesc(t('ui.dict.parentDesc'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.dict.parentPh'))
          .setValue(this.draft.parent)
          .onChange((v) => (this.draft.parent = v))
      )

    new Setting(contentEl)
      .setName(t('common.tags'))
      .setDesc(t('common.commaOrSpace'))
      .addText((text) =>
        text
          .setValue(this.draft.tags.join(', '))
          .onChange((v) =>
            (this.draft.tags = v
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean))
          )
      )

    new Setting(contentEl)
      .setName(t('common.relatedCharacters'))
      .setDesc(t('common.commaOrSpace'))
      .addText((text) =>
        text
          .setValue(this.draft.relatedCharacters.join(', '))
          .onChange((v) =>
            (this.draft.relatedCharacters = v
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean))
          )
      )

    new Setting(contentEl)
      .setName(t('common.oneLineIntro'))
      .addTextArea((ta) =>
        ta
          .setValue(this.draft.summary)
          .setPlaceholder(t('ui.dict.summaryPh'))
          .onChange((v) => (this.draft.summary = v))
          .inputEl.rows = 2
      )

    const btnRow = contentEl.createDiv({ cls: 'mazi-btn-row' })
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '12px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    btnRow
      .createEl('button', { text: t('common.cancel') })
      .addEventListener('click', () => this.close())
    const saveBtn = btnRow.createEl('button', { text: this.existing ? t('common.save') : t('common.create') })
    saveBtn.className = 'mod-cta'
    saveBtn.addEventListener('click', () => this.doSave())
  }

  async doSave(): Promise<void> {
    if (!this.draft.name.trim()) {
      new Notice(t('ui.dict.nameRequired'))
      return
    }
    try {
      const store = this.plugin.dictionaryStore!
      let filePath = ''
      if (this.existing) {
        const file = await store.update(this.existing, this.draft)
        filePath = file.path
      } else {
        const file = await store.create(this.draft)
        filePath = file.path
      }
      this.onDone?.(filePath)
      this.close()
    } catch (err) {
      new Notice(t('common.err.save', { msg: (err as Error).message }))
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
