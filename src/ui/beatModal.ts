import { App, Modal, Setting } from 'obsidian'
import { BEAT_DEFINITIONS, BeatDef, BeatEntry } from '../beatSheetStore'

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
    const num = BEAT_DEFINITIONS.findIndex((b) => b.id === beatDef.id) + 1
    this.titleEl.setText(`✦ #${num} ${beatDef.name}`)
    this.descInput = beatEntry.description || ''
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
      'opening': '故事的第一个画面。读者第一眼看到的是主角的"日常"还是"困境"？',
      'theme': '通常由一个配角说出，常以反问形式出现。它是主角最终要回答的问题。',
      'setup': '主角的缺陷、执念、伪装——让读者既同情又担忧的地方。',
      'catalyst': '一场车祸、一封信、一次相遇——必须在主角完全意料之外。',
      'debate': '主角说"我不能"或"我应该"，内心拉扯至少几秒。',
      'break-into-2': '主角主动做出选择，跨进新世界的那一刻。旧世界从此回不去。',
      'b-story': '常是爱情/友谊线。和 A 故事主题形成镜像——主角在 B 里学到的会用来解决 A。',
      'fun-games': '预告片时刻！把类型片的核心爽点全部打出来。让读者觉得"值了"。',
      'midpoint': '从被动挨打到主动出击的转折点。要么以为赢了（虚假胜利），要么以为输了（虚假失败）。',
      'bad-guys': '反派亮出底牌，或主角团队内部出现背叛/分裂。',
      'all-is-lost': '失去最重要的东西——爱人、信念、身份、甚至生命气息。必须有"死亡感"。',
      'dark-night': '主角躺在泥里仰望天空，终于想明白自己真正要什么。B 故事人物出现，给一盏灯。',
      'break-into-3': 'A 故事 + B 故事合二为一。主角带着领悟重新集结，主动宣战。',
      'finale': '新自我 vs 旧自我的最终对决。旧世界毁灭，新世界展示——但要留一个悬念钩子。'
    }

    const hint = beatHints[this.beatDef.id] ?? ''

    // 节拍描述（核心编辑区）
    const descSetting = new Setting(contentEl).setName('节拍描述')
    descSetting.infoEl.remove()
    const descControl = descSetting.controlEl
    descControl.setCssProps({ '--mazi-width': '100%' })
    descControl.addClass('mazi-v-width')
    const descLabel = contentEl.createDiv()
    descLabel.setCssProps({ '--mazi-font-weight': '500', '--mazi-font-size': '13px', '--mazi-margin-bottom': '4px' })
    descLabel.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-margin-bottom')
    descLabel.textContent = '这个节拍在你的故事里具体是什么？'

    const ta = contentEl.createEl('textarea')
    ta.setCssProps({ '--mazi-width': '100%', '--mazi-min-height': '80px', '--mazi-padding': '8px', '--mazi-font-size': '13px', '--mazi-line-height': '1.6', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '4px', '--mazi-background': 'var(--background-primary)', '--mazi-color': 'var(--text-normal)', '--mazi-font-family': 'inherit', '--mazi-resize': 'vertical' })
    ta.addClass('mazi-v-width', 'mazi-v-min-height', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-line-height', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-color', 'mazi-v-font-family', 'mazi-v-resize')
    ta.value = this.descInput
    ta.addEventListener('input', () => (this.descInput = ta.value))

    // 永久提示行：默认节拍定义
    const defaultHint = contentEl.createDiv()
    defaultHint.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '4px', '--mazi-padding': '4px 8px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-left': '2px solid var(--interactive-accent-hover)', '--mazi-border-radius': '0 4px 4px 0', '--mazi-line-height': '1.5' })
    defaultHint.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-left', 'mazi-v-border-radius', 'mazi-v-line-height')
    defaultHint.createEl('strong', { text: '📖 这个节拍通常：' })
    defaultHint.createEl('span', { text: this.beatDef.defaultDesc })

    if (hint) {
      const extra = contentEl.createDiv()
      extra.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-margin-top': '2px', '--mazi-padding': '2px 8px', '--mazi-line-height': '1.5' })
      extra.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-padding', 'mazi-v-line-height')
      extra.createEl('strong', { text: '💡 写作提示：' })
      extra.createEl('span', { text: hint })
    }

    // 关联章节
    const chapterNames = this.chapterList.map((c) => c.name)
    new Setting(contentEl).setName('关联章节').setDesc('这个节拍出现在哪一章？（输入章节名自动补全）').addText((text) => {
      text
        .setValue(this.chapterInput)
        .setPlaceholder('输入章节名...')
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
    new Setting(contentEl).setName('创作备注').setDesc('为什么这样设计？想达到什么效果？（写给未来的自己看）').addTextArea(
      (ta) => {
        ta.setValue(this.notesInput)
          .onChange((v) => (this.notesInput = v))
          .setPlaceholder('可选')
        ta.inputEl.setCssProps({ '--mazi-width': '100%', '--mazi-min-height': '80px' })
        ta.inputEl.addClass('mazi-v-width', 'mazi-v-min-height')
      }
    )

    // 按钮
    const btnRow = contentEl.createDiv()
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '12px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    btnRow.createEl('button', { text: '取消' }).addEventListener('click', () =>
      this.close()
    )
    const okBtn = btnRow.createEl('button', { text: '保存' })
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
