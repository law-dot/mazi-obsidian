import { App, Modal, Setting } from 'obsidian'
import { t } from '../i18n'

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
    contentEl.setCssProps({ '--mazi-min-width': '360px' })
    contentEl.addClass('mazi-v-min-width')

    const setting = new Setting(contentEl)
    if (this.opts.label) setting.setName(this.opts.label)
    setting.addText((text) => {
      this.inputEl = text.inputEl
      text.inputEl.type = this.opts.inputType || 'text'
      text.inputEl.setCssProps({ '--mazi-width': '100%' })
      text.inputEl.addClass('mazi-v-width')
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
    this.errorEl.setCssProps({ '--mazi-color': 'var(--text-error)', '--mazi-font-size': '12px', '--mazi-min-height': '16px', '--mazi-margin-top': '4px' })
    this.errorEl.addClass('mazi-v-color', 'mazi-v-font-size', 'mazi-v-min-height', 'mazi-v-margin-top')

    const btnRow = contentEl.createDiv()
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '12px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    btnRow
      .createEl('button', { text: t('common.cancel') })
      .addEventListener('click', () => this.close())
    const okBtn = btnRow.createEl('button', {
      text: this.opts.submitText || t('common.confirm')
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
      this.errorEl.textContent = t('common.inputRequired')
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
