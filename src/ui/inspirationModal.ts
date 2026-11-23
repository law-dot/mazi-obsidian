import { App, Modal, Setting } from 'obsidian'
import type { Inspiration } from '../inspirationStore'

export class InspirationModal extends Modal {
  private content = ''
  private tagsInput = ''

  constructor(
    app: App,
    private existing: Inspiration | null,
    private onDone: (data: { content: string; tags: string[] }) => void
  ) {
    super(app)
    this.titleEl.setText(existing ? '编辑灵感' : '✨ 记录灵感')
    if (existing) {
      this.content = existing.content
      this.tagsInput = existing.tags.join(', ')
    }
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.style.minWidth = '480px'

    // 内容（多行）
    const label = contentEl.createDiv()
    label.style.cssText = 'font-size:13px;font-weight:500;margin-bottom:6px;'
    label.textContent = '灵感内容'
    const ta = contentEl.createEl('textarea')
    ta.style.cssText =
      'width:100%;min-height:140px;padding:8px;font-size:14px;line-height:1.6;resize:vertical;border:1px solid var(--background-modifier-border);border-radius:4px;background:var(--background-primary);color:var(--text-normal);font-family:inherit;'
    ta.placeholder = '一闪而过的桥段、对话、设定碎片…\n支持多行。'
    ta.value = this.content
    ta.addEventListener('input', () => (this.content = ta.value))
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        this.submit()
      }
    })
    window.setTimeout(() => {
      if (ta.isConnected) ta.focus()
    }, 50)

    // 标签
    new Setting(contentEl)
      .setName('标签')
      .setDesc('逗号分隔，可选。例：桥段, 对话, 第一卷')
      .addText((text) =>
        text
          .setPlaceholder('桥段, 对话')
          .setValue(this.tagsInput)
          .onChange((v) => (this.tagsInput = v))
      )

    const btnRow = contentEl.createDiv()
    btnRow.style.cssText =
      'display:flex;justify-content:flex-end;gap:8px;margin-top:12px;'
    btnRow
      .createEl('button', { text: '取消' })
      .addEventListener('click', () => this.close())
    const okBtn = btnRow.createEl('button', {
      text: this.existing ? '保存' : '记录'
    })
    okBtn.className = 'mod-cta'
    okBtn.addEventListener('click', () => this.submit())

    const tip = contentEl.createDiv()
    tip.style.cssText = 'margin-top:8px;font-size:12px;color:var(--text-faint);'
    tip.textContent = '💡 Cmd/Ctrl + Enter 快速提交'
  }

  private submit(): void {
    const c = this.content.trim()
    if (!c) return
    const tags = this.tagsInput
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean)
    this.onDone({ content: c, tags })
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
