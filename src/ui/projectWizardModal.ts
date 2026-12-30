import { App, Modal, Notice, Setting, type TextComponent, type ToggleComponent } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'
import {
  DEFAULT_PROJECT_ROOT,
  isSafeProjectRoot,
  normalizeVaultPath,
  type ProjectMode
} from '../project'
import type { WizardValues } from '../projectService'

const num = (v: string, fallback: number): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 初始化项目向导：一次收集规划信息并建齐全部项目目录。
 * 已初始化过的项目再次打开时只改规划信息，不会改动任何路径设置。
 */
export class ProjectWizardModal extends Modal {
  private values: WizardValues
  private errorEl!: HTMLElement
  private nameInput?: TextComponent
  private exampleToggle?: ToggleComponent
  /** 用户是否手动改过项目名 / 示例开关——改过则切换模式时不再自动覆盖 */
  private nameTouched = false
  private exampleTouched = false

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private defaultMode?: ProjectMode
  ) {
    super(app)
    const s = plugin.data.settings
    const initialized = s.projectInitialized === true
    const mode: ProjectMode =
      defaultMode || (s.projectMode === 'formal' ? 'formal' : 'trial')
    const formal = mode === 'formal'
    this.values = {
      // 体验模式 / 修改规划：预填示例项目名；正式模式：留空让用户填自己的项目名。
      // 已初始化项目走「修改规划」，无论什么模式都保留当前名字。
      projectName: initialized
        ? s.projectName || t('s.ph.projectName')
        : formal
          ? ''
          : t('s.ph.projectName'),
      projectRoot: normalizeVaultPath(s.projectRoot || '') || DEFAULT_PROJECT_ROOT,
      totalWordGoal: Math.max(0, num(String(s.totalWordGoal ?? 300000), 300000)),
      plannedChapters: Math.max(0, num(String(s.plannedChapters ?? 100), 100)),
      dailyGoal: Math.max(1, num(String(s.dailyGoal ?? 1000), 1000)),
      projectStartDate: s.projectStartDate || today(),
      projectMode: mode,
      // 正式模式默认不生成示例，建一个干净的空库；体验模式默认生成整套示例。
      // （示例生成本身幂等：修改规划时已存在的文件会跳过，不会重复铺）
      generateExample: !formal
    }
    this.titleEl.setText(initialized ? t('ui.wizard.modify') : t('ui.wizard.init'))
    this.modalEl.addClass('mazi-wizard-modal')
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    const initialized = this.plugin.data.settings.projectInitialized === true

    contentEl.createEl('p', {
      cls: 'mazi-wizard-lead',
      text: initialized
        ? t('ui.wizard.modifyDesc')
        : this.values.projectMode === 'formal'
          ? t('ui.wizard.formalDesc')
          : t('ui.wizard.trialDesc')
    })

    new Setting(contentEl)
      .setName(t('ui.wizard.name'))
      .setDesc(t('ui.wizard.nameDesc'))
      .addText((inputCtl) => {
        this.nameInput = inputCtl
        inputCtl.setPlaceholder(t('ui.wizard.namePhFormal'))
          .setValue(this.values.projectName)
          .onChange((v) => {
            this.values.projectName = v.trim()
            if (v.trim()) this.nameTouched = true
          })
      })

    const rootSetting = new Setting(contentEl)
      .setName(t('ui.wizard.root'))
      .setDesc(
        initialized
          ? t('ui.wizard.rootLocked')
          : t('ui.wizard.rootDesc')
      )
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_PROJECT_ROOT)
          .setValue(this.values.projectRoot)
          .setDisabled(initialized)
          .onChange((v) => (this.values.projectRoot = v.trim()))
      )
    if (initialized) rootSetting.settingEl.addClass('is-disabled')

    new Setting(contentEl)
      .setName(t('s.goal.total.name'))
      .setDesc(t('ui.wizard.totalDesc'))
      .addText((t) => {
        t.inputEl.type = 'number'
        t.inputEl.min = '0'
        t.setPlaceholder('300000')
          .setValue(String(this.values.totalWordGoal))
          .onChange((v) => (this.values.totalWordGoal = Math.max(0, Math.round(num(v, 300000)))))
      })

    new Setting(contentEl)
      .setName(t('s.goal.chapters.name'))
      .setDesc(t('ui.wizard.chaptersDesc'))
      .addText((t) => {
        t.inputEl.type = 'number'
        t.inputEl.min = '0'
        t.setPlaceholder('100')
          .setValue(String(this.values.plannedChapters))
          .onChange((v) => (this.values.plannedChapters = Math.max(0, Math.round(num(v, 100)))))
      })

    new Setting(contentEl)
      .setName(t('s.dailyGoal.name'))
      .setDesc(t('ui.wizard.dailyDesc'))
      .addText((t) => {
        t.inputEl.type = 'number'
        t.inputEl.min = '1'
        t.setPlaceholder('1000')
          .setValue(String(this.values.dailyGoal))
          .onChange((v) => (this.values.dailyGoal = Math.max(1, Math.round(num(v, 1000)))))
      })

    new Setting(contentEl)
      .setName(t('s.startDate.name'))
      .setDesc(t('ui.wizard.startDesc'))
      .addText((t) =>
        t
          .setPlaceholder('2026-01-01')
          .setValue(this.values.projectStartDate)
          .onChange((v) => (this.values.projectStartDate = v.trim()))
      )

    new Setting(contentEl)
      .setName(t('s.mode.name'))
      .setDesc(
        t('ui.wizard.modeDesc')
      )
      .addDropdown((d) =>
        d
          .addOption('trial', t('ui.wizard.modeTrial'))
          .addOption('formal', t('s.mode.formal'))
          .setValue(this.values.projectMode)
          .onChange((v) => {
            this.values.projectMode = v as ProjectMode
            const formal = v === 'formal'
            const isModify = this.plugin.data.settings.projectInitialized === true
            // 切换模式时联动：正式→清空项目名+关示例；体验→填示例项目+开示例。
            // 用户手动改过的字段不覆盖；「修改规划」时保留已有项目名，不清空。
            if (!this.nameTouched && this.nameInput && !isModify) {
              const nextName = formal ? '' : t('s.ph.projectName')
              this.values.projectName = nextName
              this.nameInput.setValue(nextName)
            }
            if (!this.exampleTouched && this.exampleToggle) {
              this.values.generateExample = !formal
              this.exampleToggle.setValue(!formal)
            }
            // 同步项目名提示文案
            if (this.nameInput) {
              this.nameInput.setPlaceholder(formal ? t('ui.wizard.namePhFormal') : t('ui.wizard.namePhTrial'))
            }
          })
      )

    new Setting(contentEl)
      .setName(t('ui.wizard.example'))
      .setDesc(
        t('ui.wizard.exampleDesc1') +
        t('ui.wizard.exampleDesc2')
      )
      .addToggle((t) => {
        this.exampleToggle = t
        t.setValue(this.values.generateExample !== false).onChange((v) => {
          this.values.generateExample = v
          this.exampleTouched = true
        })
      })

    this.errorEl = contentEl.createDiv({ cls: 'mazi-wizard-error' })

    const row = contentEl.createDiv({ cls: 'mazi-wizard-actions' })
    row.createEl('button', { text: t('common.cancel') }).addEventListener('click', () => this.close())
    const ok = row.createEl('button', {
      cls: 'mod-cta',
      text: initialized ? t('ui.wizard.savePlan') : t('ui.wizard.create')
    })
    ok.addEventListener('click', () => this.submit())
  }

  private submit(): void {
    const v = this.values
    if (!v.projectName) return this.fail(t('ui.wizard.errName'))
    if (!isSafeProjectRoot(v.projectRoot)) {
      return this.fail(t('ui.wizard.errRoot'))
    }
    if (v.projectStartDate && !/^\d{4}-\d{2}-\d{2}$/.test(v.projectStartDate)) {
      return this.fail(t('ui.wizard.errDate'))
    }
    if (!Number.isFinite(v.totalWordGoal) || !Number.isFinite(v.plannedChapters)) {
      return this.fail(t('ui.wizard.errNumbers'))
    }
    this.close()
    new Notice(t('ui.wizard.creating'))
    void this.plugin.projectService.initialize(v)
  }

  private fail(message: string): void {
    this.errorEl.textContent = message
    new Notice(message, 6000)
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
