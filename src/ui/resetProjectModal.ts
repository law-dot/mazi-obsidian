import { App, Modal, Notice, Setting } from 'obsidian'
import type MaziPlugin from '../main'
import type { ResetSummary } from '../projectService'
import { ProjectWizardModal } from './projectWizardModal'

/**
 * 试用 → 正式写作的一键重置确认。
 * 警告里给出真实清单（而不是套话），高危场景强制输入项目名；
 * 删除动作由 ProjectService 走系统回收站 + 路径白名单，这里只负责确认。
 */
export class ResetProjectModal extends Modal {
  private summary: ResetSummary | null = null
  private confirmInput: HTMLInputElement | null = null
  private errorEl!: HTMLElement

  constructor(app: App, private plugin: MaziPlugin) {
    super(app)
    this.titleEl.setText('清空项目并重新初始化')
    this.modalEl.addClass('mazi-reset-modal')
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.createEl('div', {
      cls: 'mazi-reset-loading',
      text: '正在统计项目内容…'
    })
    void this.plugin.projectService
      .collectResetSummary()
      .then((s) => {
        this.summary = s
        this.render(s)
      })
      .catch((err) => {
        contentEl.empty()
        contentEl.createEl('div', {
          cls: 'mazi-reset-danger',
          text: `统计失败，已取消清空：${(err as Error).message}`
        })
      })
  }

  private render(s: ResetSummary): void {
    const { contentEl } = this
    contentEl.empty()

    const danger = contentEl.createDiv({ cls: 'mazi-reset-danger' })
    danger.createEl('strong', {
      text: '⚠️ 此操作非常危险，可能导致不可逆的数据丢失！'
    })
    danger.createEl('div', {
      text:
        '下面的内容会被移入操作系统回收站（不是插件回收站）：正文、大纲、设定、角色、' +
        '快照、导出、历史统计与系统数据文件。项目根目录以外的文件一律不动。'
    })

    const list = contentEl.createDiv({ cls: 'mazi-reset-summary' })
    const add = (label: string, value: string): void => {
      const row = list.createDiv({ cls: 'mazi-reset-summary-row' })
      row.createSpan({ text: label })
      row.createEl('strong', { text: value })
    }
    add('正文章节', `${s.chapters} 章`)
    add('正文总字数', `${s.words.toLocaleString()} 字`)
    add('卷 / 项目文件夹', `${s.volumes} 卷 / ${s.folders} 个文件夹`)
    add('历史快照', `${s.snapshotFiles} 个文件`)
    add('回收站内容', `${s.recycleFiles} 个文件`)
    add('系统数据文件', `${s.systemFiles} 个`)
    add('项目根目录', this.plugin.data.settings.projectRoot || '小说')

    const details = contentEl.createEl('details', { cls: 'mazi-reset-paths' })
    details.createEl('summary', {
      text: `查看将被清除的 ${s.paths.length} 条路径`
    })
    const ul = details.createEl('ul')
    for (const p of s.paths) ul.createEl('li', { text: p })

    if (s.paths.length === 0) {
      contentEl.createEl('div', {
        cls: 'mazi-reset-danger',
        text: '没有找到可清除的项目路径，已取消操作。'
      })
      this.footer(null)
      return
    }

    if (s.risky) {
      const name = this.plugin.data.settings.projectName || '示例项目'
      new Setting(contentEl)
        .setName('输入项目名确认')
        .setDesc(`当前项目有较多内容或已是正式模式。请输入「${name}」以继续。`)
        .addText((t) => {
          this.confirmInput = t.inputEl
          t.setPlaceholder(name).setValue('').onChange(() => {
            this.errorEl.textContent = ''
          })
        })
    }

    this.errorEl = contentEl.createDiv({ cls: 'mazi-wizard-error' })
    this.footer(s)
  }

  private footer(s: ResetSummary | null): void {
    const row = this.contentEl.createDiv({ cls: 'mazi-wizard-actions' })
    row.createEl('button', { text: '取消' }).addEventListener('click', () => this.close())
    const ok = row.createEl('button', {
      cls: 'mod-cta mod-warning',
      text: '确认清空并重新初始化'
    })
    if (!s) {
      ok.disabled = true
      return
    }
    ok.addEventListener('click', () => {
      if (s.risky) {
        const expected = this.plugin.data.settings.projectName || '示例项目'
        if ((this.confirmInput?.value ?? '').trim() !== expected.trim()) {
          this.errorEl.textContent = `项目名不匹配，请输入「${expected}」`
          return
        }
      }
      ok.disabled = true
      this.close()
      void this.plugin.projectService
        .reset()
        .then(() => {
          // 清空后直接进入初始化向导，默认切到「正式写作」
          new ProjectWizardModal(this.app, this.plugin, 'formal').open()
        })
        .catch((err) => {
          new Notice(`清空失败，数据未改动：${(err as Error).message}`, 10000)
        })
    })
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
