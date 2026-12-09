import {
  App,
  FuzzySuggestModal,
  Modal,
  normalizePath,
  Notice,
  setIcon,
  Setting,
  TFile
} from 'obsidian'
import type MaziPlugin from '../main'
import { WEIGHT_OPTIONS, type Character, type CharacterDraft, type Relation } from '../types'
import { EMPTY_DRAFT } from '../types'
import { findSimilarNames } from '../utils/nameSimilarity'
import { listFilesUnder } from '../utils/vaultScope'
import { TextPromptModal } from './textPromptModal'
import {
  dismissNamePair,
  dismissTerm,
  guidanceEnabled,
  isNamePairDismissed,
  isTermDismissed,
  showGuidanceNotice
} from '../utils/guidance'

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|svg|bmp)$/i

/** v1.15.2：职业下拉哨兵值。职业选项只列库内已用过的，未用过的一律走「＋ 自定义…」 */
const CUSTOM_OCCUPATION = '__custom__'

/** 从库内图片中挑一张作为头像；素材目录内的图片排在最前 */
export class ImagePickerModal extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private onPick: (file: TFile) => void,
    private assetFolder = '',
    private rootPath = ''
  ) {
    super(app)
    this.setPlaceholder('搜索图片文件名…')
  }

  getItems(): TFile[] {
    const images = listFilesUnder(this.app, this.rootPath).filter((file) =>
      IMAGE_EXT.test(file.path)
    )
    const asset = this.assetFolder.replace(/^\/+|\/+$/g, '')
    if (!asset) return images
    // 素材目录（含其子目录）内的图片优先，其余保持原顺序
    return [
      ...images.filter((f) => f.path === asset || f.path.startsWith(asset + '/')),
      ...images.filter((f) => f.path !== asset && !f.path.startsWith(asset + '/'))
    ]
  }

  getItemText(file: TFile): string {
    return file.path
  }

  onChooseItem(file: TFile): void {
    this.onPick(file)
  }
}

/**
 * 角色面板：新建与编辑共用。
 * 保存后只写 frontmatter，正文保持用户自己的写法。
 */
export class CharacterModal extends Modal {
  private draft: CharacterDraft
  private relationsEl!: HTMLElement
  private avatarEl!: HTMLElement
  private tagInput!: HTMLInputElement

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private existing: Character | null,
    private onDone?: () => void
  ) {
    super(app)
    this.draft = existing ? toDraft(existing) : { ...EMPTY_DRAFT, tags: [], relations: [] }
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    contentEl.addClass('mazi-character-modal')
    titleEl.setText(this.existing ? this.draft.name || '角色' : '新建角色')

    this.renderHeader(contentEl)

    new Setting(contentEl).setName('姓名').addText((text) =>
      text.setValue(this.draft.name).onChange((value) => {
        this.draft.name = value
        titleEl.setText(this.existing ? value || '角色' : '新建角色')
      })
    )

    new Setting(contentEl)
      .setName('别称')
      .setDesc('正文里指代这个角色的其他叫法，逗号分隔。只有登记过的别称才会被自动识别并转成链接。')
      .addText((text) =>
        text
          .setPlaceholder('如：白老夫人, 老夫人')
          .setValue(this.draft.aliases.join(', '))
          .onChange((value) => {
            this.draft.aliases = value
              .split(/[,，、]/)
              .map((item) => item.trim())
              .filter(Boolean)
          })
      )

    new Setting(contentEl)
      .setName('性别')
      .addText((text) =>
        text
          .setPlaceholder('如：女')
          .setValue(this.draft.gender)
          .onChange((value) => (this.draft.gender = value))
      )

    new Setting(contentEl)
      .setName('年龄')
      .addText((text) =>
        text
          .setPlaceholder('如：21')
          .setValue(this.draft.age)
          .onChange((value) => (this.draft.age = value))
      )

    // v1.15.1：职业改为下拉 + 可自定义新增；「角色」（主角/配角）是独立字段，两者不混
    this.renderOccupationSetting(contentEl)
    this.renderRoleWeightSetting(contentEl)
    this.renderHeatSetting(contentEl)

    // v1.15.0：卡片常驻的扩展字段
    new Setting(contentEl)
      .setName('性格')
      .addText((text) =>
        text
          .setPlaceholder('如：沉稳多疑')
          .setValue(this.draft.personality)
          .onChange((value) => (this.draft.personality = value))
      )
    new Setting(contentEl)
      .setName('能力')
      .setDesc('擅长的本事，多个用顿号分隔')
      .addText((text) =>
        text
          .setPlaceholder('如：铁剑术、易容')
          .setValue(this.draft.ability)
          .onChange((value) => (this.draft.ability = value))
      )
    new Setting(contentEl)
      .setName('所属派别')
      .addText((text) =>
        text
          .setPlaceholder('如：铁剑门')
          .setValue(this.draft.faction)
          .onChange((value) => (this.draft.faction = value))
      )
    new Setting(contentEl)
      .setName('外貌特征')
      .setDesc('显著外貌或标志物，写正文时用来防止前后写崩')
      .setClass('mazi-wide-setting')
      .addTextArea((area) => {
        area.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(area.inputEl)
        area
          .setPlaceholder('如：左眉一道旧疤，常穿青布长衫')
          .setValue(this.draft.appearance)
          .onChange((value) => (this.draft.appearance = value))
      })

    new Setting(contentEl).setName('标签').addText((text) => {
      this.tagInput = text.inputEl
      text
        .setPlaceholder('用逗号分隔，如：青冥宗, 剑修')
        .setValue(this.draft.tags.join(', '))
        .onChange((value) => {
          this.draft.tags = value
            .split(/[,，、]/)
            .map((item) => item.trim())
            .filter(Boolean)
        })
    })

    new Setting(contentEl)
      .setName('一句话简介')
      .setClass('mazi-wide-setting')
      .addTextArea((area) => {
        area.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(area.inputEl)
        area
          .setPlaceholder('卡片上显示的短描述')
          .setValue(this.draft.summary)
          .onChange((value) => (this.draft.summary = value))
      })

    // 无感引导样板②：人物弧线 Want / Need。选填、默认折叠，不填也能保存。
    const guidance = contentEl.createEl('details', { cls: 'mazi-guidance-details' })
    guidance.createEl('summary', {
      cls: 'mazi-guidance-summary',
      text: '写作引导 · 人物弧线（选填）'
    })
    guidance.createDiv({
      cls: 'mazi-guidance-subhint',
      text: '填不填随你。给主角写上"想要什么 / 真正需要什么"，他就有了驱动力——这是让读者记住角色的关键。'
    })
    new Setting(guidance)
      .setName('想要什么（Want）')
      .setDesc('他外在追求的目标，比如"当上太子""报杀父之仇"。')
      .setClass('mazi-wide-setting')
      .addTextArea((area) => {
        area.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(area.inputEl)
        area.setValue(this.draft.want).onChange((value) => (this.draft.want = value))
      })
    new Setting(guidance)
      .setName('真正需要什么（Need）')
      .setDesc('他内心其实缺的东西，比如"被接纳""学会放下"。')
      .setClass('mazi-wide-setting')
      .addTextArea((area) => {
        area.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(area.inputEl)
        area.setValue(this.draft.need).onChange((value) => (this.draft.need = value))
      })

    // v1.15.0：仅存 frontmatter + 列表视图可见的补充资料，默认折叠
    const dossier = contentEl.createEl('details', { cls: 'mazi-guidance-details' })
    dossier.createEl('summary', {
      cls: 'mazi-guidance-summary',
      text: '更多资料 · 说话风格 / 秘密 / 弱点 / 立场 / 信物（选填）'
    })
    dossier.createDiv({
      cls: 'mazi-guidance-subhint',
      text: '这些内容不在卡片上显示，可在角色列表视图里查看。'
    })
    const dossierField = (
      name: string,
      desc: string,
      placeholder: string,
      key: 'voice' | 'secret' | 'weakness' | 'allegiance' | 'gear'
    ): void => {
      new Setting(dossier)
        .setName(name)
        .setDesc(desc)
        .setClass('mazi-wide-setting')
        .addTextArea((area) => {
          area.inputEl.addClass('mazi-auto-grow')
          this.attachAutoGrow(area.inputEl)
          area
            .setPlaceholder(placeholder)
            .setValue(this.draft[key])
            .onChange((value) => (this.draft[key] = value))
        })
    }
    dossierField('说话风格', '口头禅、语气、用词习惯，写对白时防千人一面', '如：说话简短，常以“嗯”开头', 'voice')
    dossierField('秘密 / 底牌', '隐藏的真相，伏笔与反转的燃料', '如：实为前朝遗孤', 'secret')
    dossierField('弱点 / 软肋', '可被击穿的点，用于制造冲突和成长', '如：惧水，因幼年溺水', 'weakness')
    dossierField('立场 / 阵营', '冲突中站在哪一边，与“所属派别”不同', '如：拥太子，暗通北境', 'allegiance')
    dossierField('兵器 / 信物', '可填 [[物品卡名]] 引用现有物品卡', '如：[[青锋剑]]', 'gear')

    new Setting(contentEl).setName('标记色').addColorPicker((picker) =>
      picker.setValue(this.draft.color || '#5B8FF9').onChange((value) => (this.draft.color = value))
    )

    this.renderRelations(contentEl)
    this.renderFooter(contentEl)
  }

  /** v1.15.2：职业下拉。选项 = 库内已用过的职业（去重）+ 当前值 + 「＋ 自定义…」。
   *  未标记过的职业不预置，需用户自定义输入；与「角色」是两个独立字段。 */
  private renderOccupationSetting(parent: HTMLElement): void {
    const setting = new Setting(parent)
      .setName('职业')
      .setDesc('谋生行当，如铁匠、丫鬟、女仆。下拉只列出已用过的职业，新职业请选「＋ 自定义…」输入；与「角色」是两个独立字段。')

    // 只收集库内已经用过的职业；未标记过的不预置，走自定义
    const used = new Set<string>()
    try {
      for (const c of this.plugin.store.list()) {
        const v = (c.role || '').trim()
        if (v) used.add(v)
      }
    } catch {
      // 扫描失败不影响表单，仍可用当前值与自定义
    }
    const options = [...used]
    if (this.draft.role.trim() && !options.includes(this.draft.role.trim())) {
      options.unshift(this.draft.role.trim())
    }

    setting.addDropdown((dd) => {
      dd.addOption('', '（未填）')
      for (const option of options) dd.addOption(option, option)
      dd.addOption(CUSTOM_OCCUPATION, '＋ 自定义…')
      dd.setValue(this.draft.role || '')

      const addAndSelect = (value: string): void => {
        const v = value.trim()
        if (!v) return
        // 动态把新职业插到「＋ 自定义…」之前，避免重复
        const selectEl = dd.selectEl
        const exists = Array.from(selectEl.options).some((o) => o.value === v)
        if (!exists) {
          const opt = document.createElement('option')
          opt.value = v
          opt.textContent = v
          const customOpt = Array.from(selectEl.options).find(
            (o) => o.value === CUSTOM_OCCUPATION
          )
          if (customOpt) selectEl.insertBefore(opt, customOpt)
        }
        this.draft.role = v
        dd.setValue(v)
      }

      dd.onChange((value) => {
        if (value === CUSTOM_OCCUPATION) {
          // 先回滚选中项，取消时不会留下「＋ 自定义…」这个非法值
          dd.setValue(this.draft.role || '')
          new TextPromptModal(this.app, {
            title: '自定义职业',
            label: '职业名称',
            placeholder: '如：机关师、仵作、盐商',
            validate: (v) => (v ? null : '职业名称不能为空'),
            onSubmit: (v) => addAndSelect(v)
          }).open()
        } else {
          this.draft.role = value
        }
      })
    })
  }

  /** v1.15.2：「角色」多选下拉——主角/配角/龙套/路人/男一/女一…叙事定位。
   *  保留多选语义（一个角色可同时是「主角」和「男一」），改为可展开下拉呈现，
   *  末尾「＋ 自定义…」允许用户自己输入角色标记。与「职业」是两个独立字段。 */
  private renderRoleWeightSetting(parent: HTMLElement): void {
    const setting = new Setting(parent)
      .setName('角色')
      .setDesc('在故事里的定位，可多选。点击展开选择，也可自定义输入；与「职业」是两个独立字段。')

    // 选项 = 预设 + 库内已有的自定义角色标记（去重）
    const options: string[] = [...WEIGHT_OPTIONS]
    try {
      for (const c of this.plugin.store.list()) {
        for (const w of c.weight || []) {
          const v = (w || '').trim()
          if (v && !options.includes(v)) options.push(v)
        }
      }
    } catch {
      // 扫描失败仍可用预设与自定义
    }
    for (const w of this.draft.weight) {
      const v = (w || '').trim()
      if (v && !options.includes(v)) options.push(v)
    }

    const wrap = setting.controlEl.createDiv({ cls: 'mazi-role-dropdown' })
    const trigger = wrap.createEl('button', {
      cls: 'mazi-role-dropdown-trigger',
      type: 'button'
    })
    const summary = trigger.createSpan({ cls: 'mazi-role-dropdown-summary' })
    trigger.createSpan({ cls: 'mazi-role-dropdown-arrow', text: '▾' })
    const panel = wrap.createDiv({ cls: 'mazi-role-dropdown-panel' })
    panel.setCssProps({ '--mazi-display': 'none' })
    panel.addClass('mazi-v-display')

    const syncSummary = (): void => {
      summary.textContent = this.draft.weight.length ? this.draft.weight.join('、') : '未填'
      trigger.toggleClass('is-placeholder', this.draft.weight.length === 0)
    }

    const renderPanel = (): void => {
      panel.empty()
      for (const option of options) {
        const active = this.draft.weight.includes(option)
        const row = panel.createDiv({ cls: `mazi-role-option${active ? ' is-active' : ''}` })
        const cb = row.createEl('input', { type: 'checkbox' }) as HTMLInputElement
        cb.checked = active
        row.createSpan({ cls: 'mazi-role-option-label', text: option })
        row.addEventListener('click', (evt) => {
          evt.preventDefault()
          if (this.draft.weight.includes(option)) {
            this.draft.weight = this.draft.weight.filter((w) => w !== option)
          } else {
            this.draft.weight = [...this.draft.weight, option]
          }
          cb.checked = this.draft.weight.includes(option)
          row.toggleClass('is-active', cb.checked)
          syncSummary()
        })
      }
      const customRow = panel.createDiv({
        cls: 'mazi-role-option mazi-role-option-custom'
      })
      customRow.createSpan({ text: '＋ 自定义…' })
      customRow.addEventListener('click', () => {
        panel.setCssProps({ '--mazi-display': 'none' })
        panel.addClass('mazi-v-display')
        new TextPromptModal(this.app, {
          title: '自定义角色标记',
          label: '角色标记',
          placeholder: '如：反派、丑角、幕后黑手',
          validate: (v) => (v.trim() ? null : '角色标记不能为空'),
          onSubmit: (v) => {
            const val = v.trim()
            if (!val) return
            if (!options.includes(val)) options.push(val)
            if (!this.draft.weight.includes(val)) {
              this.draft.weight = [...this.draft.weight, val]
            }
            syncSummary()
          }
        }).open()
      })
    }

    trigger.addEventListener('click', () => {
      if (panel.classList.contains('mazi-v-display')) {
        renderPanel()
        panel.removeClass('mazi-v-display')
      } else {
        panel.setCssProps({ '--mazi-display': 'none' })
        panel.addClass('mazi-v-display')
      }
    })
    syncSummary()
  }

  /** v1.15.0：热度星级 1–5，点击切换，再点当前星清零 */
  private renderHeatSetting(parent: HTMLElement): void {
    const setting = new Setting(parent)
      .setName('热度')
      .setDesc('角色重要性，1–5 颗星。卡片右上角以黄星显示。')
    const wrap = setting.controlEl.createDiv({ cls: 'mazi-heat-picker' })
    const rerender = (): void => {
      wrap.empty()
      for (let n = 1; n <= 5; n++) {
        const filled = n <= this.draft.heat
        const star = wrap.createEl('button', {
          cls: `mazi-heat-star${filled ? ' is-on' : ''}`,
          text: '★'
        })
        star.setAttribute('aria-label', `${n} 星`)
        star.addEventListener('click', () => {
          this.draft.heat = this.draft.heat === n ? 0 : n
          rerender()
        })
      }
      if (this.draft.heat > 0) {
        const clear = wrap.createEl('button', { cls: 'mazi-chip', text: '清除' })
        clear.addEventListener('click', () => {
          this.draft.heat = 0
          rerender()
        })
      }
    }
    rerender()
  }

  onClose(): void {
    this.contentEl.empty()
  }

  /** 多行输入框：自动换行 + 高度随内容增长（setValue 不触发 input，首帧手动撑开） */
  private attachAutoGrow(area: HTMLTextAreaElement): void {
    const resize = () => {
      area.setCssProps({ '--mazi-height': 'auto' })
      area.addClass('mazi-v-height')
      area.style.height = `${area.scrollHeight}px`
    }
    area.addEventListener('input', resize)
    requestAnimationFrame(resize)
  }

  private renderHeader(parent: HTMLElement): void {
    const header = parent.createDiv({ cls: 'mazi-char-header' })

    const avatar = header.createDiv({ cls: 'mazi-char-avatar' })
    this.avatarEl = avatar
    this.updateAvatarPreview()

    const right = header.createDiv({ cls: 'mazi-char-avatar-actions' })
    const pick = right.createEl('button', { text: '选择头像' })
    pick.addEventListener('click', () => {
      new ImagePickerModal(
        this.app,
        (file) => {
          this.draft.avatar = file.path
          this.updateAvatarPreview()
        },
        this.plugin.data.settings.assetFolder,
        this.plugin.data.settings.projectRoot
      ).open()
    })
    if (this.draft.avatar) {
      const clear = right.createEl('button', { text: '清除' })
      clear.addEventListener('click', () => {
        this.draft.avatar = ''
        this.updateAvatarPreview()
      })
    }
  }

  private updateAvatarPreview(): void {
    this.avatarEl.empty()
    const src = this.avatarSrc(this.draft.avatar)
    if (src) {
      this.avatarEl.createEl('img', { attr: { src, alt: this.draft.name } })
    } else {
      this.avatarEl.setText((this.draft.name || '?').slice(0, 1))
      this.avatarEl.style.setProperty('--mazi-avatar-color', this.draft.color || '#5B8FF9')
    }
  }

  private avatarSrc(raw: string): string | null {
    const clean = raw.replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim()
    if (!clean) return null
    const direct = this.app.vault.getAbstractFileByPath(normalizePath(clean))
    const file =
      direct instanceof TFile
        ? direct
        : this.app.metadataCache.getFirstLinkpathDest(clean, this.existing?.file.path ?? '')
    return file instanceof TFile ? this.app.vault.getResourcePath(file) : null
  }

  private renderRelations(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'mazi-relations-section' })
    section.createEl('div', { cls: 'mazi-section-title', text: '关系' })
    section.createEl('div', {
      cls: 'mazi-section-hint',
      text: '这里维护的关系会直接画到关系图谱上'
    })

    this.relationsEl = section.createDiv({ cls: 'mazi-relations-list' })

    const addButton = section.createEl('button', { cls: 'mazi-add-relation', text: '+ 添加关系' })
    addButton.addEventListener('click', () => {
      this.draft.relations.push({ target: '', type: '' })
      this.renderRelationRows()
    })

    this.renderRelationRows()
  }

  private renderRelationRows(): void {
    this.relationsEl.empty()

    const others = this.plugin.store
      .list()
      .map((item) => item.name)
      .filter((name) => name !== this.draft.name)

    if (this.draft.relations.length === 0) {
      this.relationsEl.createEl('div', { cls: 'mazi-empty-hint', text: '还没有关系' })
      return
    }

    this.draft.relations.forEach((relation, index) => {
      const row = this.relationsEl.createDiv({ cls: 'mazi-relation-row' })

      const select = row.createEl('select', { cls: 'dropdown' })
      select.createEl('option', { text: '选择角色…', attr: { value: '' } })
      const names = new Set(others)
      if (relation.target) names.add(relation.target)
      names.forEach((name) => {
        const option = select.createEl('option', { text: name, attr: { value: name } })
        if (name === relation.target) option.selected = true
      })
      select.addEventListener('change', () => {
        relation.target = select.value
      })

      const type = row.createEl('input', {
        cls: 'mazi-relation-type',
        attr: { type: 'text', placeholder: '关系，如 师徒 / 宿敌', value: relation.type }
      })
      type.addEventListener('input', () => {
        relation.type = type.value
      })

      const remove = row.createEl('button', { cls: 'mazi-icon-button' })
      setIcon(remove, 'x')
      remove.setAttribute('aria-label', '删除该关系')
      remove.addEventListener('click', () => {
        this.draft.relations.splice(index, 1)
        this.renderRelationRows()
      })
    })
  }

  private renderFooter(parent: HTMLElement): void {
    const footer = parent.createDiv({ cls: 'mazi-modal-footer' })

    if (this.existing) {
      const open = footer.createEl('button', { text: '打开笔记' })
      open.addEventListener('click', () => {
        void this.app.workspace.getLeaf(false).openFile(this.existing!.file)
        this.close()
      })
    }

    const spacer = footer.createDiv({ cls: 'mazi-footer-spacer' })
    spacer.setAttribute('aria-hidden', 'true')

    const cancel = footer.createEl('button', { text: '取消' })
    cancel.addEventListener('click', () => this.close())

    const save = footer.createEl('button', { cls: 'mod-cta', text: '保存' })
    save.addEventListener('click', () => void this.save())
  }

  private async save(): Promise<void> {
    if (!this.draft.name.trim()) {
      new Notice('请先填写姓名')
      return
    }

    try {
      let savedFile: TFile | null = null
      if (this.existing) {
        savedFile = await this.plugin.store.update(this.existing, this.draft)
      } else {
        savedFile = await this.plugin.store.create(this.draft)
      }
      new Notice('已保存')
      this.plugin.refreshViews()
      this.onDone?.()
      void this.runGuidance(savedFile)
      this.close()
    } catch (error) {
      new Notice(`保存失败：${(error as Error).message}`)
    }
  }

  /** 保存后的无感引导：相似名提示 + 人物弧线术语揭示。全部非阻断、可忽略。 */
  private async runGuidance(savedFile: TFile | null): Promise<void> {
    if (!guidanceEnabled(this.plugin)) return

    const name = this.draft.name.trim()

    // ① 相似名称轻提示：一次只提示最相似的一对，避免刷屏
    if (name.length >= 2) {
      const candidates = this.plugin.store.list().filter((c) => c.file !== savedFile)
      const hits = findSimilarNames(name, candidates)
      for (const hit of hits) {
        if (isNamePairDismissed(this.plugin, name, hit.name)) continue
        showGuidanceNotice(
          `「${name}」和已有角色「${hit.name}」只差一字，读者容易混淆。`,
          {
            actionText: '不再提示这对',
            onAction: () => {
              void dismissNamePair(this.plugin, name, hit.name)
            }
          }
        )
        break
      }
    }

    // ② 术语揭示：填了 Want/Need 后，轻轻告诉用户专业名称
    if (
      (this.draft.want.trim() || this.draft.need.trim()) &&
      !isTermDismissed(this.plugin, 'want-need')
    ) {
      showGuidanceNotice(
        '你刚填了「想要 / 需要」——这在写作里叫人物弧线：主角从"想要"走向"需要"的转变，就是读者记住他的原因。',
        {
          actionText: '知道了',
          onAction: () => {
            void dismissTerm(this.plugin, 'want-need')
          }
        }
      )
    }
  }
}

function toDraft(character: Character): CharacterDraft {
  return {
    name: character.name,
    gender: character.gender,
    age: character.age,
    role: character.role,
    tags: [...character.tags],
    avatar: character.avatar,
    color: character.color,
    summary: character.summary,
    relations: character.relations.map((relation: Relation) => ({ ...relation })),
    aliases: [...character.aliases],
    want: character.want,
    need: character.need,
    personality: character.personality,
    ability: character.ability,
    faction: character.faction,
    weight: [...character.weight],
    heat: character.heat,
    appearance: character.appearance,
    voice: character.voice,
    secret: character.secret,
    weakness: character.weakness,
    allegiance: character.allegiance,
    gear: character.gear
  }
}
