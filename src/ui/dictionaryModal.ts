import { App, Modal, Notice, Setting } from 'obsidian'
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
    this.titleEl.setText(existing ? '编辑词条' : '新建词条')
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
      .setName('名称')
      .addText((text) =>
        text
          .setValue(this.draft.name)
          .setPlaceholder('如：青冥宗')
          .onChange((v) => (this.draft.name = v))
      )

    new Setting(contentEl)
      .setName('别称')
      .setDesc('正文里指代该词条的其他叫法，逗号分隔。只有登记过的别称才会被自动识别并转成链接。')
      .addText((text) =>
        text
          .setPlaceholder('如：青冥剑派, 青冥')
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
      .setName('分类')
      .addDropdown((dd) => {
        for (const c of cats) dd.addOption(c, c)
        dd.setValue(this.draft.category || '其他')
        dd.onChange((v) => (this.draft.category = v))
      })

    new Setting(contentEl)
      .setName('上级词条')
      .setDesc('留空表示根节点。用于组织架构图。')
      .addText((text) =>
        text
          .setPlaceholder('输入上级词条名')
          .setValue(this.draft.parent)
          .onChange((v) => (this.draft.parent = v))
      )

    new Setting(contentEl)
      .setName('标签')
      .setDesc('逗号或空格分隔')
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
      .setName('关联角色')
      .setDesc('逗号或空格分隔')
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
      .setName('一句话简介')
      .addTextArea((ta) =>
        ta
          .setValue(this.draft.summary)
          .setPlaceholder('简要描述这个词条是什么')
          .onChange((v) => (this.draft.summary = v))
          .inputEl.rows = 2
      )

    const btnRow = contentEl.createDiv({ cls: 'mazi-btn-row' })
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '12px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    btnRow
      .createEl('button', { text: '取消' })
      .addEventListener('click', () => this.close())
    const saveBtn = btnRow.createEl('button', { text: this.existing ? '保存' : '创建' })
    saveBtn.className = 'mod-cta'
    saveBtn.addEventListener('click', () => this.doSave())
  }

  async doSave(): Promise<void> {
    if (!this.draft.name.trim()) {
      new Notice('名称不能为空')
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
      new Notice(`保存失败：${(err as Error).message}`)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
