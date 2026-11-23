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
    contentEl.style.minWidth = '560px'

    const hint = contentEl.createDiv({
      text: '在正文里选中文字，右键「加入补全」也能添加。之后输入前两个字，就会出现在补全候选里。'
    })
    hint.style.cssText =
      'margin-bottom:12px;color:var(--text-muted);font-size:12px;line-height:1.6;'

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
    this.listEl.style.cssText = 'margin-top:12px;'

    const footer = contentEl.createDiv()
    footer.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:16px;'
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
      empty.style.cssText =
        'padding:16px;background:var(--background-secondary);border-radius:6px;color:var(--text-muted);font-size:12px;line-height:1.6;'
      return
    }

    for (const item of this.items) {
      const row = this.listEl.createDiv()
      row.style.cssText =
        'display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border-radius:6px;background:var(--background-secondary);margin-bottom:6px;'

      const text = row.createDiv({ text: item })
      text.style.cssText =
        'flex:1;min-width:0;font-size:13px;line-height:1.6;word-break:break-word;'

      const remove = row.createEl('button', { text: '删除' })
      remove.style.cssText =
        'flex-shrink:0;padding:2px 8px;font-size:12px;border-radius:4px;'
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
