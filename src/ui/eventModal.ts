import { App, Modal, Notice, Setting } from 'obsidian'
import type MaziPlugin from '../main'
import type { EventDraft, EventEntry } from '../eventStore'

export class EventModal extends Modal {
  constructor(
    app: App,
    private plugin: MaziPlugin,
    private existing: EventEntry | null,
    private onDone?: () => void
  ) {
    super(app)
    this.titleEl.setText(existing ? '编辑事件' : '新建事件')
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
      .setName('事件名')
      .addText((text) =>
        text
          .setValue(this.draft.name)
          .setPlaceholder('如：主角拜师入门')
          .onChange((v) => (this.draft.name = v))
      )

    new Setting(contentEl)
      .setName('时间标签')
      .setDesc('如「第一卷 · 第3章」「天启元年 · 春」「第7天」')
      .addText((text) =>
        text
          .setValue(this.draft.date)
          .setPlaceholder('第一卷 · 第3章')
          .onChange((v) => (this.draft.date = v))
      )

    const row1 = contentEl.createDiv()
    row1.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '12px' })
    row1.addClass('mazi-v-display', 'mazi-v-gap')
    const setA = new Setting(row1).setName('排序').setDesc('同时间标签内的顺序')
    setA.addText((t) => {
      t.inputEl.type = 'number'
      t.inputEl.setCssProps({ '--mazi-width': '80px' })
      t.inputEl.addClass('mazi-v-width')
      t.setValue(String(this.draft.order))
      t.onChange((v) => (this.draft.order = Number(v) || 999))
    })
    const setB = new Setting(row1).setName('状态')
    setB.addDropdown((dd) => {
      dd.addOption('已发生', '已发生')
      dd.addOption('进行中', '进行中')
      dd.addOption('未开始', '未开始')
      dd.setValue(this.draft.status)
      dd.onChange((v) => (this.draft.status = v as EventDraft['status']))
    })

    new Setting(contentEl)
      .setName('发生地点')
      .addText((text) =>
        text
          .setValue(this.draft.location)
          .setPlaceholder('如：青冥宗 · 演武场')
          .onChange((v) => (this.draft.location = v))
      )

    new Setting(contentEl)
      .setName('涉及人物')
      .setDesc('逗号或空格分隔')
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
      .setName('简介')
      .addTextArea((ta) => {
        ta.setValue(this.draft.summary)
        ta.setPlaceholder('简要描述这个事件')
        ta.onChange((v) => (this.draft.summary = v))
        ta.inputEl.rows = 3
      })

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
      new Notice('事件名不能为空')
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
      new Notice(`保存失败：${(err as Error).message}`)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
