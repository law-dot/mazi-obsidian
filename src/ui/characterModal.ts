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
import { t } from '../i18n'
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
    this.setPlaceholder(t('ui.char.searchImage'))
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
    titleEl.setText(this.existing ? this.draft.name || t('ui.char.defaultName') : t('ui.char.new'))

    this.renderHeader(contentEl)

    new Setting(contentEl).setName(t('ui.char.name')).addText((text) =>
      text.setValue(this.draft.name).onChange((value) => {
        this.draft.name = value
        titleEl.setText(this.existing ? value || t('ui.char.defaultName') : t('ui.char.new'))
      })
    )

    new Setting(contentEl)
      .setName(t('common.aliases'))
      .setDesc(t('ui.char.aliasesDesc'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.char.aliasesPh'))
          .setValue(this.draft.aliases.join(', '))
          .onChange((value) => {
            this.draft.aliases = value
              .split(/[,，、]/)
              .map((item) => item.trim())
              .filter(Boolean)
          })
      )

    new Setting(contentEl)
      .setName(t('ui.char.gender'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.char.genderPh'))
          .setValue(this.draft.gender)
          .onChange((value) => (this.draft.gender = value))
      )

    new Setting(contentEl)
      .setName(t('ui.char.age'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.char.agePh'))
          .setValue(this.draft.age)
          .onChange((value) => (this.draft.age = value))
      )

    // v1.15.1：职业改为下拉 + 可自定义新增；「角色」（主角/配角）是独立字段，两者不混
    this.renderOccupationSetting(contentEl)
    this.renderRoleWeightSetting(contentEl)
    this.renderHeatSetting(contentEl)

    // v1.15.0：卡片常驻的扩展字段
    new Setting(contentEl)
      .setName(t('ui.char.personality'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.char.personalityPh'))
          .setValue(this.draft.personality)
          .onChange((value) => (this.draft.personality = value))
      )
    new Setting(contentEl)
      .setName(t('ui.char.ability'))
      .setDesc(t('ui.char.abilityDesc'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.char.abilityPh'))
          .setValue(this.draft.ability)
          .onChange((value) => (this.draft.ability = value))
      )
    new Setting(contentEl)
      .setName(t('ui.char.faction'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.char.factionPh'))
          .setValue(this.draft.faction)
          .onChange((value) => (this.draft.faction = value))
      )
    new Setting(contentEl)
      .setName(t('ui.char.appearance'))
      .setDesc(t('ui.char.appearanceDesc'))
      .setClass('mazi-wide-setting')
      .addTextArea((area) => {
        area.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(area.inputEl)
        area
          .setPlaceholder(t('ui.char.appearancePh'))
          .setValue(this.draft.appearance)
          .onChange((value) => (this.draft.appearance = value))
      })

    new Setting(contentEl).setName(t('common.tags')).addText((text) => {
      this.tagInput = text.inputEl
      text
        .setPlaceholder(t('ui.char.tagsPh'))
        .setValue(this.draft.tags.join(', '))
        .onChange((value) => {
          this.draft.tags = value
            .split(/[,，、]/)
            .map((item) => item.trim())
            .filter(Boolean)
        })
    })

    new Setting(contentEl)
      .setName(t('common.oneLineIntro'))
      .setClass('mazi-wide-setting')
      .addTextArea((area) => {
        area.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(area.inputEl)
        area
          .setPlaceholder(t('common.shortDescPh'))
          .setValue(this.draft.summary)
          .onChange((value) => (this.draft.summary = value))
      })

    // 无感引导样板②：人物弧线 Want / Need。选填、默认折叠，不填也能保存。
    const guidance = contentEl.createEl('details', { cls: 'mazi-guidance-details' })
    guidance.createEl('summary', {
      cls: 'mazi-guidance-summary',
      text: t('ui.char.arcTitle')
    })
    guidance.createDiv({
      cls: 'mazi-guidance-subhint',
      text: t('ui.char.arcDesc')
    })
    new Setting(guidance)
      .setName(t('ui.char.want'))
      .setDesc(t('ui.char.wantDesc'))
      .setClass('mazi-wide-setting')
      .addTextArea((area) => {
        area.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(area.inputEl)
        area.setValue(this.draft.want).onChange((value) => (this.draft.want = value))
      })
    new Setting(guidance)
      .setName(t('ui.char.need'))
      .setDesc(t('ui.char.needDesc'))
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
      text: t('ui.char.dossierTitle')
    })
    dossier.createDiv({
      cls: 'mazi-guidance-subhint',
      text: t('ui.char.dossierDesc')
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
    dossierField(t('ui.char.dossier.speech'), t('ui.char.dossier.speechDesc'), t('ui.char.dossier.speechPh'), 'voice')
    dossierField(t('ui.char.dossier.secret'), t('ui.char.dossier.secretDesc'), t('ui.char.dossier.secretPh'), 'secret')
    dossierField(t('ui.char.dossier.weakness'), t('ui.char.dossier.weaknessDesc'), t('ui.char.dossier.weaknessPh'), 'weakness')
    dossierField(t('ui.char.dossier.stance'), t('ui.char.dossier.stanceDesc'), t('ui.char.dossier.stancePh'), 'allegiance')
    dossierField(t('ui.char.dossier.token'), t('ui.char.dossier.tokenDesc'), t('ui.char.dossier.tokenPh'), 'gear')

    new Setting(contentEl).setName(t('common.color')).addColorPicker((picker) =>
      picker.setValue(this.draft.color || '#5B8FF9').onChange((value) => (this.draft.color = value))
    )

    this.renderRelations(contentEl)
    this.renderFooter(contentEl)
  }

  /** v1.15.2：职业下拉。选项 = 库内已用过的职业（去重）+ 当前值 + 「＋ 自定义…」。
   *  未标记过的职业不预置，需用户自定义输入；与「角色」是两个独立字段。 */
  private renderOccupationSetting(parent: HTMLElement): void {
    const setting = new Setting(parent)
      .setName(t('ui.char.occupation'))
      .setDesc(t('ui.char.occupationDesc'))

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
      dd.addOption('', t('common.unset'))
      for (const option of options) dd.addOption(option, option)
      dd.addOption(CUSTOM_OCCUPATION, t('common.custom'))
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
            title: t('ui.char.customOccupationTitle'),
            label: t('ui.char.customOccupationLabel'),
            placeholder: t('ui.char.customOccupationPh'),
            validate: (v) => (v ? null : t('ui.char.customOccupationRequired')),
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
      .setName(t('ui.char.defaultName'))
      .setDesc(t('ui.char.weightDesc'))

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
      summary.textContent = this.draft.weight.length ? this.draft.weight.join('、') : t('common.unsetValue')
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
      customRow.createSpan({ text: t('common.custom') })
      customRow.addEventListener('click', () => {
        panel.setCssProps({ '--mazi-display': 'none' })
        panel.addClass('mazi-v-display')
        new TextPromptModal(this.app, {
          title: t('ui.char.customWeightTitle'),
          label: t('ui.char.customWeightLabel'),
          placeholder: t('ui.char.customWeightPh'),
          validate: (v) => (v.trim() ? null : t('ui.char.customWeightRequired')),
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
      .setName(t('common.heat'))
      .setDesc(t('ui.char.heatDesc'))
    const wrap = setting.controlEl.createDiv({ cls: 'mazi-heat-picker' })
    const rerender = (): void => {
      wrap.empty()
      for (let n = 1; n <= 5; n++) {
        const filled = n <= this.draft.heat
        const star = wrap.createEl('button', {
          cls: `mazi-heat-star${filled ? ' is-on' : ''}`,
          text: '★'
        })
        star.setAttribute('aria-label', t('common.stars', { n }))
        star.addEventListener('click', () => {
          this.draft.heat = this.draft.heat === n ? 0 : n
          rerender()
        })
      }
      if (this.draft.heat > 0) {
        const clear = wrap.createEl('button', { cls: 'mazi-chip', text: t('common.clear') })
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
    const pick = right.createEl('button', { text: t('common.chooseAvatar') })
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
      const clear = right.createEl('button', { text: t('common.clear') })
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
    section.createEl('div', { cls: 'mazi-section-title', text: t('ui.char.relations') })
    section.createEl('div', {
      cls: 'mazi-section-hint',
      text: t('ui.char.relationsDesc')
    })

    this.relationsEl = section.createDiv({ cls: 'mazi-relations-list' })

    const addButton = section.createEl('button', { cls: 'mazi-add-relation', text: t('ui.char.addRelation') })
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
      this.relationsEl.createEl('div', { cls: 'mazi-empty-hint', text: t('ui.char.noRelations') })
      return
    }

    this.draft.relations.forEach((relation, index) => {
      const row = this.relationsEl.createDiv({ cls: 'mazi-relation-row' })

      const select = row.createEl('select', { cls: 'dropdown' })
      select.createEl('option', { text: t('ui.char.selectCharacter'), attr: { value: '' } })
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
        attr: { type: 'text', placeholder: t('ui.char.relationPh'), value: relation.type }
      })
      type.addEventListener('input', () => {
        relation.type = type.value
      })

      const remove = row.createEl('button', { cls: 'mazi-icon-button' })
      setIcon(remove, 'x')
      remove.setAttribute('aria-label', t('ui.char.deleteRelation'))
      remove.addEventListener('click', () => {
        this.draft.relations.splice(index, 1)
        this.renderRelationRows()
      })
    })
  }

  private renderFooter(parent: HTMLElement): void {
    const footer = parent.createDiv({ cls: 'mazi-modal-footer' })

    if (this.existing) {
      const open = footer.createEl('button', { text: t('common.openNote') })
      open.addEventListener('click', () => {
        void this.app.workspace.getLeaf(false).openFile(this.existing!.file)
        this.close()
      })
    }

    const spacer = footer.createDiv({ cls: 'mazi-footer-spacer' })
    spacer.setAttribute('aria-hidden', 'true')

    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())

    const save = footer.createEl('button', { cls: 'mod-cta', text: t('common.save') })
    save.addEventListener('click', () => void this.save())
  }

  private async save(): Promise<void> {
    if (!this.draft.name.trim()) {
      new Notice(t('ui.char.nameRequired'))
      return
    }

    try {
      let savedFile: TFile | null = null
      if (this.existing) {
        savedFile = await this.plugin.store.update(this.existing, this.draft)
      } else {
        savedFile = await this.plugin.store.create(this.draft)
      }
      new Notice(t('common.saved'))
      this.plugin.refreshViews()
      this.onDone?.()
      void this.runGuidance(savedFile)
      this.close()
    } catch (error) {
      new Notice(t('common.err.save', { msg: (error as Error).message }))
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
          t('ui.char.similarName', { name, other: hit.name }),
          {
            actionText: t('common.dismissPair'),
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
        t('ui.char.arcNotice'),
        {
          actionText: t('common.gotIt'),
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
