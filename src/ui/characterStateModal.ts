import { App, Modal, Notice, Setting } from 'obsidian'
import type MaziPlugin from '../main'
import type { ChapterMeta } from '../chapterMetaStore'
import {
  genStateId,
  STATE_TYPES,
  type CharacterState,
  type StateType
} from '../characterStateStore'

export class CharacterStateModal extends Modal {
  constructor(
    app: App,
    private plugin: MaziPlugin,
    private existing: CharacterState | null,
    private presetCharacter: string | null,
    private onDone?: () => void
  ) {
    super(app)
    this.titleEl.setText(existing ? '编辑状态' : '记录状态')
  }

  private draft: CharacterState = this.existing
    ? { ...this.existing }
    : {
        id: genStateId(),
        character: this.presetCharacter || '',
        chapter: '',
        chapterOrder: 0,
        type: '修为',
        value: '',
        note: '',
        createdAt: new Date().toISOString()
      }

  async onOpen(): Promise<void> {
    const { contentEl } = this
    contentEl.empty()
    contentEl.setCssProps({ '--mazi-min-width': '480px' })
    contentEl.addClass('mazi-v-min-width')

    // 已建立的章节（章节与大纲同名联动，列章节即可覆盖两者）
    let chapters: ChapterMeta[] = []
    try {
      chapters = await this.plugin.chapterMetaStore!.scan()
    } catch {
      chapters = []
    }

    // 角色（datalist 自动补全）
    const characters = this.plugin.store?.list().map((c) => c.name) || []
    const dataListId = 'mazi-state-characters-' + Math.random().toString(36).slice(2, 6)
    new Setting(contentEl).setName('角色').addText((text) => {
      text
        .setValue(this.draft.character)
        .setPlaceholder('输入角色名')
        .onChange((v) => (this.draft.character = v))
      text.inputEl.setAttribute('list', dataListId)
    })
    const dl = contentEl.createEl('datalist')
    dl.id = dataListId
    for (const name of characters) {
      dl.createEl('option', { value: name })
    }

    new Setting(contentEl)
      .setName('章节')
      .setDesc('从已写章节中选择；选中后自动带出排序序号，无需手填')
      .addDropdown((dd) => {
        dd.addOption('', '（不指定章节）')
        const names = new Set<string>()
        for (const c of chapters) {
          if (names.has(c.chapter)) continue
          names.add(c.chapter)
          dd.addOption(c.chapter, `${c.volume} / ${c.chapter}`)
        }
        // 兼容旧数据：手填过、且当前列表里没有的章节值仍保留为可选项
        if (this.draft.chapter && !names.has(this.draft.chapter)) {
          dd.addOption(this.draft.chapter, this.draft.chapter)
        }
        dd.setValue(this.draft.chapter)
        dd.onChange((v) => {
          this.draft.chapter = v
          const meta = chapters.find((c) => c.chapter === v)
          if (meta) this.draft.chapterOrder = meta.order
        })
      })

    new Setting(contentEl).setName('类型').addDropdown((dd) => {
      for (const t of STATE_TYPES) dd.addOption(t, t)
      dd.setValue(this.draft.type)
      dd.onChange((v) => (this.draft.type = v as StateType))
    })

    new Setting(contentEl)
      .setName('状态值')
      .setDesc('如「突破到筑基期」「左臂骨折」「获得青云剑」「与林夕结为道侣」')
      .addText((text) =>
        text
          .setValue(this.draft.value)
          .setPlaceholder('突破到筑基期')
          .onChange((v) => (this.draft.value = v))
      )

    new Setting(contentEl)
      .setName('备注')
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.note)
        ta.setPlaceholder('可选，补充细节')
        ta.onChange((v) => (this.draft.note = v))
      })

    const btnRow = contentEl.createDiv({ cls: 'mazi-btn-row' })
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '12px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    btnRow
      .createEl('button', { text: '取消' })
      .addEventListener('click', () => this.close())
    const saveBtn = btnRow.createEl('button', {
      text: this.existing ? '保存' : '记录'
    })
    saveBtn.className = 'mod-cta'
    saveBtn.addEventListener('click', () => this.doSave())
  }

  async doSave(): Promise<void> {
    if (!this.draft.character.trim()) {
      new Notice('角色名不能为空')
      return
    }
    if (!this.draft.value.trim()) {
      new Notice('状态值不能为空')
      return
    }
    try {
      const store = this.plugin.characterStateStore!
      await store.upsert({
        ...this.draft,
        character: this.draft.character.trim(),
        chapter: this.draft.chapter.trim(),
        value: this.draft.value.trim(),
        note: this.draft.note.trim()
      })
      this.onDone?.()
      this.close()
    } catch (err) {
      new Notice(`保存失败：${(err as Error).message}`)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }

  /** 多行输入框：自动换行 + 高度随内容增长（setValue 不触发 input，首帧手动撑开） */
  private attachAutoGrow(area: HTMLTextAreaElement): void {
    const resize = () => {
      area.setCssProps({ '--mazi-height': 'auto' })
      area.addClass('mazi-v-height')
      area.style.height = `${area.scrollHeight}px`
    }
    area.addEventListener('input', resize)
    requestAnimationFrame(resize)
  }
}
