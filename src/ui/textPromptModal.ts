import { App, Modal, Setting } from 'obsidian'

export interface TextPromptOptions {
  title: string
  /** 输入框占位符 */
  placeholder?: string
  /** 默认值 */
  defaultValue?: string
  /** 输入类型：text / number */
  inputType?: 'text' | 'number'
  /** 字段标签（显示在输入框上方）。留空则不显示 */
  label?: string
  /** 提交按钮文字，默认「确定」 */
  submitText?: string
  /** 校验：返回错误信息字符串则拦截提交，返回 null 通过 */
  validate?: (value: string) => string | null
  onSubmit: (value: string) => void
}

/**
 * 通用文本输入弹窗 —— 替代 window.prompt()。
 * Obsidian 桌面端（Electron）禁用了 window.prompt，必须用 Modal。
 */
export class TextPromptModal extends Modal {
  private value = ''
  private errorEl!: HTMLElement
  private inputEl!: HTMLInputElement

  constructor(app: App, private opts: TextPromptOptions) {
    super(app)
    this.value = opts.defaultValue ?? ''
    this.titleEl.setText(opts.title)
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.style.minWidth = '360px'

    const setting = new Setting(contentEl)
    if (this.opts.label) setting.setName(this.opts.label)
    setting.addText((text) => {
      this.inputEl = text.inputEl
      text.inputEl.type = this.opts.inputType || 'text'
      text.inputEl.style.width = '100%'
      text
        .setPlaceholder(this.opts.placeholder || '')
        .setValue(this.value)
        .onChange((v) => (this.value = v))
      text.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          this.submit()
        }
      })
      // 自动聚焦 + 全选
      setTimeout(() => {
        text.inputEl.focus()
        text.inputEl.select()
      }, 50)
    })

    this.errorEl = contentEl.createDiv()
    this.errorEl.style.cssText =
      'color:var(--text-error);font-size:12px;min-height:16px;margin-top:4px;'

    const btnRow = contentEl.createDiv()
    btnRow.style.cssText =
      'display:flex;justify-content:flex-end;gap:8px;margin-top:12px;'
    btnRow
      .createEl('button', { text: '取消' })
      .addEventListener('click', () => this.close())
    const okBtn = btnRow.createEl('button', {
      text: this.opts.submitText || '确定'
    })
    okBtn.className = 'mod-cta'
    okBtn.addEventListener('click', () => this.submit())
  }

  private submit(): void {
    const v = this.value.trim()
    if (this.opts.validate) {
      const err = this.opts.validate(v)
      if (err) {
        this.errorEl.textContent = err
        this.inputEl.focus()
        return
      }
    } else if (!v) {
      this.errorEl.textContent = '请输入内容'
      this.inputEl.focus()
      return
    }
    this.opts.onSubmit(v)
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
