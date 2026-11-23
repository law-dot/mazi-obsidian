import { App, Modal, Notice, Setting } from 'obsidian'
import type MaziPlugin from '../main'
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

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.style.minWidth = '480px'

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
      .setDesc('如「第一卷 · 第30章」「第120章」')
      .addText((text) =>
        text
          .setValue(this.draft.chapter)
          .setPlaceholder('第一卷 · 第30章')
          .onChange((v) => (this.draft.chapter = v))
      )

    new Setting(contentEl)
      .setName('章节序号')
      .setDesc('用于排序的数字，越大越靠后。建议直接用章节号。')
      .addText((text) => {
        text.inputEl.type = 'number'
        text.setValue(String(this.draft.chapterOrder))
        text.onChange((v) => (this.draft.chapterOrder = Number(v) || 0))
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

    new Setting(contentEl).setName('备注').addTextArea((ta) => {
      ta.setValue(this.draft.note)
      ta.setPlaceholder('可选，补充细节')
      ta.onChange((v) => (this.draft.note = v))
      ta.inputEl.rows = 3
    })

    const btnRow = contentEl.createDiv({ cls: 'mazi-btn-row' })
    btnRow.style.cssText =
      'display:flex;justify-content:flex-end;gap:8px;margin-top:12px;'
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
}
