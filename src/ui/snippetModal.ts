import { App, Modal, Notice, Setting, TFile } from 'obsidian'
import type MaziPlugin from '../main'

/** 常用语补全库管理：查看、添加、删除 */
export class SnippetManagerModal extends Modal {
  private listEl!: HTMLElement
  private items: string[] = []

  constructor(app: App, private plugin: MaziPlugin) {
    super(app)
  }

  async onOpen(): Promise<void> {
    const { contentEl, titleEl } = this
    titleEl.setText('💬 常用语补全')
    contentEl.empty()
    contentEl.setCssProps({ '--mazi-min-width': '560px' })
    contentEl.addClass('mazi-v-min-width')

    const hint = contentEl.createDiv({
      text: '在正文里选中文字，右键「加入补全」也能添加。之后输入前两个字，就会出现在补全候选里。'
    })
    hint.setCssProps({ '--mazi-margin-bottom': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '12px', '--mazi-line-height': '1.6' })
    hint.addClass('mazi-v-margin-bottom', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-line-height')

    new Setting(contentEl)
      .setName('添加常用语')
      .setDesc('可以是一句口头禅、一段固定描写或常用转折句。')
      .addText((text) => {
        text.setPlaceholder('输入完整内容')
        text.inputEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            void this.addFromInput(text.inputEl)
          }
        })
        text.inputEl.dataset.maziSnippetInput = '1'
      })
      .addButton((button) =>
        button.setButtonText('添加').onClick(() => {
          const input = contentEl.querySelector<HTMLInputElement>(
            'input[data-mazi-snippet-input="1"]'
          )
          if (input) void this.addFromInput(input)
        })
      )

    this.listEl = contentEl.createDiv()
    this.listEl.setCssProps({ '--mazi-margin-top': '12px' })
    this.listEl.addClass('mazi-v-margin-top')

    const footer = contentEl.createDiv()
    footer.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'space-between', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-margin-top': '16px' })
    footer.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-top')
    const openFile = footer.createEl('button', { text: '打开补全库文件' })
    openFile.addEventListener('click', () => {
      void this.openSnippetFile()
    })
    const close = footer.createEl('button', { text: '关闭', cls: 'mod-cta' })
    close.addEventListener('click', () => this.close())

    await this.reload()
  }

  private async reload(): Promise<void> {
    try {
      this.items = await this.plugin.snippetStore.load()
    } catch (err) {
      this.items = []
      new Notice(`读取常用语失败：${(err as Error).message}`)
    }
    this.renderList()
  }

  private renderList(): void {
    this.listEl.empty()

    if (this.items.length === 0) {
      const empty = this.listEl.createDiv({
        text: '还没有常用语。选中正文文字后右键「加入补全」，或在上方输入后点「添加」。'
      })
      empty.setCssProps({ '--mazi-padding': '16px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '12px', '--mazi-line-height': '1.6' })
      empty.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-line-height')
      return
    }

    for (const item of this.items) {
      const row = this.listEl.createDiv()
      row.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'flex-start', '--mazi-gap': '8px', '--mazi-padding': '8px 10px', '--mazi-border-radius': '6px', '--mazi-background': 'var(--background-secondary)', '--mazi-margin-bottom': '6px' })
      row.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-background', 'mazi-v-margin-bottom')

      const text = row.createDiv({ text: item })
      text.setCssProps({ '--mazi-flex': '1', '--mazi-min-width': '0', '--mazi-font-size': '13px', '--mazi-line-height': '1.6', '--mazi-word-break': 'break-word' })
      text.addClass('mazi-v-flex', 'mazi-v-min-width', 'mazi-v-font-size', 'mazi-v-line-height', 'mazi-v-word-break')

      const remove = row.createEl('button', { text: '删除' })
      remove.setCssProps({ '--mazi-flex-shrink': '0', '--mazi-padding': '2px 8px', '--mazi-font-size': '12px', '--mazi-border-radius': '4px' })
      remove.addClass('mazi-v-flex-shrink', 'mazi-v-padding', 'mazi-v-font-size', 'mazi-v-border-radius')
      remove.addEventListener('click', () => {
        void this.remove(item)
      })
    }
  }

  private async addFromInput(input: HTMLInputElement): Promise<void> {
    const value = input.value.trim()
    if (!value) {
      new Notice('请输入要添加的内容')
      return
    }
    const added = await this.plugin.snippetStore.add(value)
    input.value = ''
    new Notice(added ? '已加入补全' : '这条常用语已存在')
    this.plugin.refreshCompletionIndex()
    await this.reload()
  }

  private async remove(item: string): Promise<void> {
    await this.plugin.snippetStore.remove(item)
    this.plugin.refreshCompletionIndex()
    await this.reload()
  }

  private async openSnippetFile(): Promise<void> {
    const path = this.plugin.snippetStore.path()
    let file = this.app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) {
      file = await this.plugin.snippetStore.ensureExists()
      new Notice(`已创建补全库文件：${path}`)
    }
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
