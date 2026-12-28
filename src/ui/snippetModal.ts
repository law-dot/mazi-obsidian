import { App, Modal, Notice, Setting, TFile } from 'obsidian'
import { t } from '../i18n'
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
    titleEl.setText(t('ui.snippet.title'))
    contentEl.empty()
    contentEl.setCssProps({ '--mazi-min-width': '560px' })
    contentEl.addClass('mazi-v-min-width')

    const hint = contentEl.createDiv({
      text: t('ui.snippet.intro')
    })
    hint.setCssProps({ '--mazi-margin-bottom': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '12px', '--mazi-line-height': '1.6' })
    hint.addClass('mazi-v-margin-bottom', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-line-height')

    new Setting(contentEl)
      .setName(t('ui.snippet.add'))
      .setDesc(t('ui.snippet.addDesc'))
      .addText((text) => {
        text.setPlaceholder(t('ui.snippet.ph'))
        text.inputEl.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            void this.addFromInput(text.inputEl)
          }
        })
        text.inputEl.dataset.maziSnippetInput = '1'
      })
      .addButton((button) =>
        button.setButtonText(t('ui.snippet.addBtn')).onClick(() => {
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
    const openFile = footer.createEl('button', { text: t('ui.snippet.openFile') })
    openFile.addEventListener('click', () => {
      void this.openSnippetFile()
    })
    const close = footer.createEl('button', { text: t('ui.snippet.close'), cls: 'mod-cta' })
    close.addEventListener('click', () => this.close())

    await this.reload()
  }

  private async reload(): Promise<void> {
    try {
      this.items = await this.plugin.snippetStore.load()
    } catch (err) {
      this.items = []
      new Notice(t('ui.snippet.loadFailed', { msg: (err as Error).message }))
    }
    this.renderList()
  }

  private renderList(): void {
    this.listEl.empty()

    if (this.items.length === 0) {
      const empty = this.listEl.createDiv({
        text: t('ui.snippet.empty')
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

      const remove = row.createEl('button', { text: t('common.delete') })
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
      new Notice(t('ui.snippet.required'))
      return
    }
    const added = await this.plugin.snippetStore.add(value)
    input.value = ''
    new Notice(added ? t('ui.snippet.added') : t('ui.snippet.duplicate'))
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
      new Notice(t('ui.snippet.createdFile', { path }))
    }
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
