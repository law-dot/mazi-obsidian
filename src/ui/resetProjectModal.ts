import { App, Modal, Notice, Setting } from 'obsidian'
import { t } from '../i18n'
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
    this.titleEl.setText(t('s.reset.name'))
    this.modalEl.addClass('mazi-reset-modal')
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.createEl('div', {
      cls: 'mazi-reset-loading',
      text: t('ui.reset.counting')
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
          text: t('ui.reset.statFailed', { msg: (err as Error).message })
        })
      })
  }

  private render(s: ResetSummary): void {
    const { contentEl } = this
    contentEl.empty()

    const danger = contentEl.createDiv({ cls: 'mazi-reset-danger' })
    danger.createEl('strong', {
      text: t('ui.reset.warning')
    })
    danger.createEl('div', {
      text:
        t('ui.reset.desc1') +
        t('ui.reset.desc2')
    })

    const list = contentEl.createDiv({ cls: 'mazi-reset-summary' })
    const add = (label: string, value: string): void => {
      const row = list.createDiv({ cls: 'mazi-reset-summary-row' })
      row.createSpan({ text: label })
      row.createEl('strong', { text: value })
    }
    add(t('ui.reset.chapters'), t('common.chapterCount', { n: s.chapters }))
    add(t('ui.reset.words'), t('common.wordCount', { n: s.words.toLocaleString() }))
    add(t('ui.reset.volumes'), t('ui.reset.volumesFolders', { volumes: s.volumes, folders: s.folders }))
    add(t('ui.reset.snapshots'), t('ui.reset.files', { n: s.snapshotFiles }))
    add(t('ui.reset.recycle'), t('ui.reset.files', { n: s.recycleFiles }))
    add(t('ui.reset.system'), t('ui.reset.items', { n: s.systemFiles }))
    add(t('ui.wizard.root'), this.plugin.data.settings.projectRoot || '小说')

    const details = contentEl.createEl('details', { cls: 'mazi-reset-paths' })
    details.createEl('summary', {
      text: t('ui.reset.viewPaths', { n: s.paths.length })
    })
    const ul = details.createEl('ul')
    for (const p of s.paths) ul.createEl('li', { text: p })

    if (s.paths.length === 0) {
      contentEl.createEl('div', {
        cls: 'mazi-reset-danger',
        text: t('ui.reset.noPaths')
      })
      this.footer(null)
      return
    }

    if (s.risky) {
      const name = this.plugin.data.settings.projectName || t('m.ps.projectNameDefault')
      new Setting(contentEl)
        .setName(t('ui.reset.confirmName'))
        .setDesc(t('ui.reset.confirmDesc', { name }))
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
    row.createEl('button', { text: t('common.cancel') }).addEventListener('click', () => this.close())
    const ok = row.createEl('button', {
      cls: 'mod-cta mod-warning',
      text: t('ui.reset.confirmBtn')
    })
    if (!s) {
      ok.disabled = true
      return
    }
    ok.addEventListener('click', () => {
      if (s.risky) {
        const expected = this.plugin.data.settings.projectName || t('m.ps.projectNameDefault')
        if ((this.confirmInput?.value ?? '').trim() !== expected.trim()) {
          this.errorEl.textContent = t('ui.reset.nameMismatch', { name: expected })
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
          new Notice(t('ui.reset.clearFailed', { msg: (err as Error).message }), 10000)
        })
    })
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
