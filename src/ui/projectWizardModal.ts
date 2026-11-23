import { App, Modal, Notice, Setting, type TextComponent, type ToggleComponent } from 'obsidian'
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
        ? s.projectName || '示例项目'
        : formal
          ? ''
          : '示例项目',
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
    this.titleEl.setText(initialized ? '修改项目规划' : '初始化写作项目')
    this.modalEl.addClass('mazi-wizard-modal')
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    const initialized = this.plugin.data.settings.projectInitialized === true

    contentEl.createEl('p', {
      cls: 'mazi-wizard-lead',
      text: initialized
        ? '可以更新字数规划与项目名。已建好的目录和数据不会被移动或删除。'
        : this.values.projectMode === 'formal'
          ? '正式写作：填好书名与规划，插件会按写作流程建齐全部目录，并只放一篇「示例导览」说明——不含任何示例文件，从你自己的空库开始。'
          : '体验模式：插件会建齐全部目录并铺一套虚构示例《青岚记》，方便你随意试用、熟悉每个面板。填好基本信息即可开始。'
    })

    new Setting(contentEl)
      .setName('项目名称')
      .setDesc('写作首页会显示这个项目名。正式写作请填你自己的书名。')
      .addText((t) => {
        this.nameInput = t
        t.setPlaceholder('例如：大赵王朝')
          .setValue(this.values.projectName)
          .onChange((v) => {
            this.values.projectName = v.trim()
            if (v.trim()) this.nameTouched = true
          })
      })

    const rootSetting = new Setting(contentEl)
      .setName('项目根目录')
      .setDesc(
        initialized
          ? '项目已初始化，根目录不可修改。如需更换，请先执行「清空项目并重新初始化」。'
          : '库内的文件夹名，可含层级（如「写作/第一本书」）。不能是库根目录、隐藏目录或 .obsidian。'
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
      .setName('全书总字数目标')
      .setDesc('用于写作首页的「全书规划完成度」进度条。填 0 表示不设目标。')
      .addText((t) => {
        t.inputEl.type = 'number'
        t.inputEl.min = '0'
        t.setPlaceholder('300000')
          .setValue(String(this.values.totalWordGoal))
          .onChange((v) => (this.values.totalWordGoal = Math.max(0, Math.round(num(v, 300000)))))
      })

    new Setting(contentEl)
      .setName('计划章节数')
      .setDesc('用来显示章节进度（已写 N / 计划 M 章）。填 0 表示不设计划。')
      .addText((t) => {
        t.inputEl.type = 'number'
        t.inputEl.min = '0'
        t.setPlaceholder('100')
          .setValue(String(this.values.plannedChapters))
          .onChange((v) => (this.values.plannedChapters = Math.max(0, Math.round(num(v, 100)))))
      })

    new Setting(contentEl)
      .setName('每日目标字数')
      .setDesc('首页今日进度条与热力图色阶的基准。')
      .addText((t) => {
        t.inputEl.type = 'number'
        t.inputEl.min = '1'
        t.setPlaceholder('1000')
          .setValue(String(this.values.dailyGoal))
          .onChange((v) => (this.values.dailyGoal = Math.max(1, Math.round(num(v, 1000)))))
      })

    new Setting(contentEl)
      .setName('项目开始日期')
      .setDesc('YYYY-MM-DD，留空则用今天作为第 1 天。')
      .addText((t) =>
        t
          .setPlaceholder('2026-01-01')
          .setValue(this.values.projectStartDate)
          .onChange((v) => (this.values.projectStartDate = v.trim()))
      )

    new Setting(contentEl)
      .setName('项目模式')
      .setDesc(
        '体验模式：铺一套示例供试用，首页常驻提示与「一键清空」入口，引导更主动。正式写作：建空白库、无示例文件，引导改为不打扰的轻提示，清空需要更强的二次确认。'
      )
      .addDropdown((d) =>
        d
          .addOption('trial', '体验模式（可一键清空）')
          .addOption('formal', '正式写作')
          .setValue(this.values.projectMode)
          .onChange((v) => {
            this.values.projectMode = v as ProjectMode
            const formal = v === 'formal'
            const isModify = this.plugin.data.settings.projectInitialized === true
            // 切换模式时联动：正式→清空项目名+关示例；体验→填示例项目+开示例。
            // 用户手动改过的字段不覆盖；「修改规划」时保留已有项目名，不清空。
            if (!this.nameTouched && this.nameInput && !isModify) {
              const nextName = formal ? '' : '示例项目'
              this.values.projectName = nextName
              this.nameInput.setValue(nextName)
            }
            if (!this.exampleTouched && this.exampleToggle) {
              this.values.generateExample = !formal
              this.exampleToggle.setValue(!formal)
            }
            // 同步项目名提示文案
            if (this.nameInput) {
              this.nameInput.setPlaceholder(formal ? '例如：大赵王朝' : '例如：示例项目')
            }
          })
      )

    new Setting(contentEl)
      .setName('生成演示示例')
      .setDesc(
        '写入一套虚构示例作品《青岚记》（正文、角色、设定、时间线、热力图等），帮助熟悉每个面板。' +
        '体验模式默认开启、正式写作默认关闭；已存在的文件不会覆盖，可随时手动调整。'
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
    row.createEl('button', { text: '取消' }).addEventListener('click', () => this.close())
    const ok = row.createEl('button', {
      cls: 'mod-cta',
      text: initialized ? '保存规划' : '创建项目并打开首页'
    })
    ok.addEventListener('click', () => this.submit())
  }

  private submit(): void {
    const v = this.values
    if (!v.projectName) return this.fail('请填写项目名称')
    if (!isSafeProjectRoot(v.projectRoot)) {
      return this.fail('项目根目录不合法：不能是库根、隐藏目录、.obsidian 或含 .. 的路径')
    }
    if (v.projectStartDate && !/^\d{4}-\d{2}-\d{2}$/.test(v.projectStartDate)) {
      return this.fail('开始日期请按 YYYY-MM-DD 填写，或留空')
    }
    if (!Number.isFinite(v.totalWordGoal) || !Number.isFinite(v.plannedChapters)) {
      return this.fail('字数规划请填数字')
    }
    this.close()
    new Notice('正在创建项目…')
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
