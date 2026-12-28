import { App, Modal, Notice, Setting } from 'obsidian'
import type MaziPlugin from '../main'
import type { EventDraft, EventEntry } from '../eventStore'
import { t } from '../i18n'

export class EventModal extends Modal {
  constructor(
    app: App,
    private plugin: MaziPlugin,
    private existing: EventEntry | null,
    private onDone?: () => void
  ) {
    super(app)
    this.titleEl.setText(existing ? t('ui.event.edit') : t('ui.event.new'))
  }

  private draft: EventDraft = this.existing
    ? {
        name: this.existing.name,
        date: this.existing.date,
        order: this.existing.order,
        status: this.existing.status,
        location: this.existing.location,
        involved: [...this.existing.involved],
        summary: this.existing.summary,
        tags: [...this.existing.tags]
      }
    : {
        name: '',
        date: '',
        order: 1,
        status: '未开始',
        location: '',
        involved: [],
        summary: '',
        tags: []
      }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.setCssProps({ '--mazi-min-width': '480px' })
    contentEl.addClass('mazi-v-min-width')

    new Setting(contentEl)
      .setName(t('ui.event.name'))
      .addText((text) =>
        text
          .setValue(this.draft.name)
          .setPlaceholder(t('ui.event.namePh'))
          .onChange((v) => (this.draft.name = v))
      )

    new Setting(contentEl)
      .setName(t('ui.event.date'))
      .setDesc(t('ui.event.dateDesc'))
      .addText((text) =>
        text
          .setValue(this.draft.date)
          .setPlaceholder(t('ui.event.datePh'))
          .onChange((v) => (this.draft.date = v))
      )

    const row1 = contentEl.createDiv()
    row1.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '12px' })
    row1.addClass('mazi-v-display', 'mazi-v-gap')
    const setA = new Setting(row1).setName(t('ui.event.order')).setDesc(t('ui.event.orderDesc'))
    setA.addText((orderInput) => {
      orderInput.inputEl.type = 'number'
      orderInput.inputEl.setCssProps({ '--mazi-width': '80px' })
      orderInput.inputEl.addClass('mazi-v-width')
      orderInput.setValue(String(this.draft.order))
      orderInput.onChange((v) => (this.draft.order = Number(v) || 999))
    })
    const setB = new Setting(row1).setName(t('ui.event.status'))
    setB.addDropdown((dd) => {
      dd.addOption('已发生', t('ui.event.status.happened'))
      dd.addOption('进行中', t('ui.event.status.ongoing'))
      dd.addOption('未开始', t('ui.event.status.notStarted'))
      dd.setValue(this.draft.status)
      dd.onChange((v) => (this.draft.status = v as EventDraft['status']))
    })

    new Setting(contentEl)
      .setName(t('ui.event.location'))
      .addText((text) =>
        text
          .setValue(this.draft.location)
          .setPlaceholder(t('ui.scene.namePh'))
          .onChange((v) => (this.draft.location = v))
      )

    new Setting(contentEl)
      .setName(t('ui.event.involved'))
      .setDesc(t('common.commaOrSpace'))
      .addText((text) =>
        text
          .setValue(this.draft.involved.join(', '))
          .onChange((v) =>
            (this.draft.involved = v
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean))
          )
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
      .setName(t('common.intro'))
      .addTextArea((ta) => {
        ta.setValue(this.draft.summary)
        ta.setPlaceholder(t('ui.event.summaryPh'))
        ta.onChange((v) => (this.draft.summary = v))
        ta.inputEl.rows = 3
      })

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
      new Notice(t('ui.event.nameRequired'))
      return
    }
    try {
      const store = this.plugin.eventStore!
      if (this.existing) {
        await store.update(this.existing, this.draft)
      } else {
        await store.create(this.draft)
      }
      this.onDone?.()
      this.close()
    } catch (err) {
      new Notice(t('common.err.save', { msg: (err as Error).message }))
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
