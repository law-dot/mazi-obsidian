import { App, Modal, Setting } from 'obsidian'
import { t } from '../i18n'
import { beatDefs, displayBeatDescription, BeatDef, BeatEntry } from '../beatSheetStore'

export class BeatModal extends Modal {
  private descInput = ''
  private notesInput = ''
  private chapterInput = ''

  constructor(
    app: App,
    private beatDef: BeatDef,
    private beatEntry: BeatEntry,
    private chapterList: Array<{ path: string; name: string }>,
    private onDone: (patch: {
      description: string
      notes: string
      chapterPath?: string
      chapterName?: string
    }) => void
  ) {
    super(app)
    const num = beatDefs().findIndex((b) => b.id === beatDef.id) + 1
    this.titleEl.setText(`✦ #${num} ${beatDef.name}`)
    this.descInput = displayBeatDescription(beatEntry, beatDef)
    this.notesInput = beatEntry.notes || ''
    this.chapterInput = beatEntry.chapterPath || ''
  }

  onOpen(): void {
    const { contentEl, modalEl } = this
    contentEl.empty()
    modalEl.setCssProps({ '--mazi-width': '680px' })
    modalEl.addClass('mazi-v-width')
    modalEl.setCssProps({ '--mazi-max-width': '90vw' })
    modalEl.addClass('mazi-v-max-width')
    modalEl.setCssProps({ '--mazi-max-height': '85vh' })
    modalEl.addClass('mazi-v-max-height')
    modalEl.setCssProps({ '--mazi-overflow-y': 'auto' })
    modalEl.addClass('mazi-v-overflow-y')

    const beatHints: Record<string, string> = {
      'opening': t('ui.beat.opening'),
      'theme': t('ui.beat.theme'),
      'setup': t('ui.beat.setup'),
      'catalyst': t('ui.beat.catalyst'),
      'debate': t('ui.beat.debate'),
      'break-into-2': t('ui.beat.break-into-2'),
      'b-story': t('ui.beat.b-story'),
      'fun-games': t('ui.beat.fun-games'),
      'midpoint': t('ui.beat.midpoint'),
      'bad-guys': t('ui.beat.bad-guys'),
      'all-is-lost': t('ui.beat.all-is-lost'),
      'dark-night': t('ui.beat.dark-night'),
      'break-into-3': t('ui.beat.break-into-3'),
      'finale': t('ui.beat.finale')
    }

    const hint = beatHints[this.beatDef.id] ?? ''

    // 节拍描述（核心编辑区）
    const descSetting = new Setting(contentEl).setName(t('ui.beat.desc'))
    descSetting.infoEl.remove()
    const descControl = descSetting.controlEl
    descControl.setCssProps({ '--mazi-width': '100%' })
    descControl.addClass('mazi-v-width')
    const descLabel = contentEl.createDiv()
    descLabel.setCssProps({ '--mazi-font-weight': '500', '--mazi-font-size': '13px', '--mazi-margin-bottom': '4px' })
    descLabel.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-margin-bottom')
    descLabel.textContent = t('ui.beat.descPh')

    const ta = contentEl.createEl('textarea')
    ta.setCssProps({ '--mazi-width': '100%', '--mazi-min-height': '80px', '--mazi-padding': '8px', '--mazi-font-size': '13px', '--mazi-line-height': '1.6', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--background-primary)', '--mazi-color': 'var(--text-normal)', '--mazi-font-family': 'inherit', '--mazi-resize': 'vertical' })
    ta.addClass('mazi-v-width', 'mazi-v-min-height', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-line-height', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-font-family', 'mazi-v-resize')
    ta.value = this.descInput
    ta.addEventListener('input', () => (this.descInput = ta.value))

    // 永久提示行：默认节拍定义
    const defaultHint = contentEl.createDiv()
    defaultHint.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '4px', '--mazi-padding': '4px 8px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-left': '2px solid var(--interactive-accent-hover)', '--mazi-border-radius': '0 4px 4px 0', '--mazi-line-height': '1.5' })
    defaultHint.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-left', 'mazi-v-border-radius', 'mazi-v-line-height')
    defaultHint.createEl('strong', { text: t('ui.beat.typical') })
    defaultHint.createEl('span', { text: this.beatDef.defaultDesc })

    if (hint) {
      const extra = contentEl.createDiv()
      extra.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '2px', '--mazi-padding': '2px 8px', '--mazi-line-height': '1.5' })
      extra.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-padding', 'mazi-v-line-height')
      extra.createEl('strong', { text: t('ui.beat.tip') })
      extra.createEl('span', { text: hint })
    }

    // 关联章节
    const chapterNames = this.chapterList.map((c) => c.name)
    new Setting(contentEl).setName(t('ui.scene.relatedChapters')).setDesc(t('ui.beat.chapterDesc')).addText((text) => {
      text
        .setValue(this.chapterInput)
        .setPlaceholder(t('ui.beat.chapterPh'))
        .onChange((v) => {
          this.chapterInput = v
          const found = this.chapterList.find(
            (c) => c.name === v || c.path === v
          )
          if (found) {
            this.chapterInput = found.path
          }
        })
      const inputEl = text.inputEl as HTMLInputElement
      inputEl.setAttribute('list', 'beat-chapter-datalist')
      const datalist = contentEl.createEl('datalist', {
        attr: { id: 'beat-chapter-datalist' }
      })
      for (const name of chapterNames) {
        datalist.createEl('option', { attr: { value: name } })
      }
      inputEl.addEventListener('change', () => {
        const found = this.chapterList.find((c) => c.name === inputEl.value)
        if (found) this.chapterInput = found.path
      })
    })

    // 创作备注
    new Setting(contentEl).setName(t('ui.beat.note')).setDesc(t('ui.beat.noteDesc')).addTextArea(
      (ta) => {
        ta.setValue(this.notesInput)
          .onChange((v) => (this.notesInput = v))
          .setPlaceholder(t('ui.beat.optional'))
        ta.inputEl.setCssProps({ '--mazi-width': '100%', '--mazi-min-height': '80px' })
        ta.inputEl.addClass('mazi-v-width', 'mazi-v-min-height')
      }
    )

    // 按钮
    const btnRow = contentEl.createDiv()
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '12px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    btnRow.createEl('button', { text: t('common.cancel') }).addEventListener('click', () =>
      this.close()
    )
    const okBtn = btnRow.createEl('button', { text: t('common.save') })
    okBtn.className = 'mod-cta'
    okBtn.addEventListener('click', () => this.submit())
  }

  private submit(): void {
    let chapterPath: string | undefined
    let chapterName: string | undefined
    if (this.chapterInput) {
      const found = this.chapterList.find(
        (c) => c.path === this.chapterInput || c.name === this.chapterInput
      )
      if (found) {
        chapterPath = found.path
        chapterName = found.name
      }
    }
    this.onDone({
      description: this.descInput,
      notes: this.notesInput,
      chapterPath,
      chapterName
    })
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
