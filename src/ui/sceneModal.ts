import { App, FuzzySuggestModal, Modal, normalizePath, Notice, Setting, TFile } from 'obsidian'
import type MaziPlugin from '../main'
import type { ChapterMeta } from '../chapterMetaStore'
import type { MapMeta } from '../mapStore'
import type { SceneDraft, SceneEntry } from '../sceneItemStore'
import { ImagePickerModal } from './characterModal'
import { ChapterSelectModal } from './chapterPicker'
import { t } from '../i18n'
import { categoryLabel } from '../utils/categoryLabels'

/** 从已建立的地图里挑一张（场景关联地图用），回传地图文件路径 */
class MapSelectModal extends FuzzySuggestModal<MapMeta> {
  constructor(app: MapSelectModal['app'], private maps: MapMeta[], private onPick: (map: MapMeta) => void) {
    super(app)
    this.setPlaceholder(t('ui.scene.searchMap'))
  }
  getItems(): MapMeta[] { return this.maps }
  getItemText(map: MapMeta): string { return map.displayName }
  onChooseItem(map: MapMeta): void { this.onPick(map) }
}

export class SceneModal extends Modal {
  private draft: SceneDraft
  private avatarEl!: HTMLElement
  private chapters: ChapterMeta[] = []
  private maps: MapMeta[] = []
  private chapterChipsEl!: HTMLElement
  private mapRowEl!: HTMLElement

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private existing: SceneEntry | null,
    private onDone?: () => void
  ) {
    super(app)
    this.titleEl.setText(existing ? t('ui.scene.edit') : t('ui.scene.new'))
    this.draft = existing
      ? {
          name: existing.name,
          category: existing.category,
          timeOfDay: existing.timeOfDay,
          environment: existing.environment,
          atmosphere: existing.atmosphere,
          relatedCharacters: [...existing.relatedCharacters],
          relatedChapters: [...existing.relatedChapters],
          map: existing.map || '',
          summary: existing.summary,
          aliases: [...existing.aliases],
          avatar: existing.avatar || '',
          color: existing.color || ''
        }
      : {
          name: '',
          category: '其他',
          timeOfDay: '',
          environment: '',
          atmosphere: '',
          relatedCharacters: [],
          relatedChapters: [],
          map: '',
          summary: '',
          aliases: [],
          avatar: '',
          color: ''
        }
  }

  async onOpen(): Promise<void> {
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('mazi-character-modal')

    // 已建立的章节 / 地图列表（用于下拉选择）
    try {
      this.chapters = await this.plugin.chapterMetaStore!.scan()
    } catch {
      this.chapters = []
    }
    try {
      this.maps = await this.plugin.mapStore!.listAllForPicker()
    } catch {
      this.maps = []
    }

    // 与角色弹窗一致的圆形头像头部
    this.renderHeader(contentEl)

    new Setting(contentEl)
      .setName(t('ui.scene.name'))
      .addText((text) =>
        text
          .setValue(this.draft.name)
          .setPlaceholder(t('ui.scene.namePh'))
          .onChange((v) => (this.draft.name = v))
      )

    new Setting(contentEl)
      .setName(t('common.aliases'))
      .setDesc(t('ui.scene.aliasesDesc'))
      .addText((text) =>
        text
          .setPlaceholder(t('ui.scene.aliasesPh'))
          .setValue(this.draft.aliases.join(', '))
          .onChange((v) => {
            this.draft.aliases = v
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean)
          })
      )

    const cats = this.plugin.sceneStore?.categories || []
    new Setting(contentEl)
      .setName(t('common.category'))
      .addDropdown((dd) => {
        for (const c of cats) dd.addOption(c, categoryLabel('scene', c))
        dd.setValue(this.draft.category || '其他')
        dd.onChange((v) => (this.draft.category = v))
      })

    // v1.25.0：标记色（强调色）——与角色卡/物品卡同口径，驱动头像与卡片
    new Setting(contentEl)
      .setName(t('common.color'))
      .setDesc(t('ui.scene.colorDesc'))
      .addColorPicker((picker) =>
        picker.setValue(this.accentColor()).onChange((value) => {
          this.draft.color = value
          this.updateAvatarPreview()
        })
      )

    new Setting(contentEl)
      .setName(t('ui.scene.timeOfDay'))
      .setDesc(t('ui.scene.timeDesc'))
      .addText((text) =>
        text
          .setValue(this.draft.timeOfDay)
          .setPlaceholder(t('ui.scene.timePh'))
          .onChange((v) => (this.draft.timeOfDay = v))
      )

    new Setting(contentEl)
      .setName(t('ui.scene.environment'))
      .setDesc(t('ui.scene.environmentDesc'))
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.environment)
        ta.setPlaceholder(t('ui.scene.environmentPh'))
        ta.onChange((v) => (this.draft.environment = v))
      })

    new Setting(contentEl)
      .setName(t('ui.scene.atmosphere'))
      .setDesc(t('ui.scene.atmosphereDesc'))
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.atmosphere)
        ta.setPlaceholder(t('ui.scene.atmospherePh'))
        ta.onChange((v) => (this.draft.atmosphere = v))
      })

    new Setting(contentEl)
      .setName(t('common.relatedCharacters'))
      .setDesc(t('common.commaOrSpace'))
      .addText((text) =>
        text
          .setValue(this.draft.relatedCharacters.join(', '))
          .onChange((v) =>
            (this.draft.relatedCharacters = v
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean))
          )
      )

    // 关联章节：从已建立章节里选择，避免手输章节名
    const relatedSetting = new Setting(contentEl)
      .setName(t('ui.scene.relatedChapters'))
      .setDesc(t('ui.scene.relatedChaptersDesc'))
    relatedSetting.addButton((btn) =>
      btn
        .setButtonText(t('ui.scene.pickChapters'))
        .setDisabled(this.chapters.length === 0)
        .onClick(() => {
          new ChapterSelectModal(
            this.app,
            this.chapters,
            new Set(this.draft.relatedChapters),
            (meta) => {
              if (!this.draft.relatedChapters.includes(meta.chapter)) {
                this.draft.relatedChapters.push(meta.chapter)
                this.renderChapterChips()
              }
            }
          ).open()
        })
    )
    this.chapterChipsEl = contentEl.createDiv({ cls: 'mazi-chapter-chips' })
    this.renderChapterChips()

    // 关联地图：从已建立的地图里单选
    const mapSetting = new Setting(contentEl)
      .setName(t('ui.scene.map'))
      .setDesc(t('ui.scene.mapDesc'))
    mapSetting.addButton((btn) =>
      btn
        .setButtonText(this.draft.map ? t('ui.scene.changeMap') : t('ui.scene.pickMap'))
        .setDisabled(this.maps.length === 0)
        .onClick(() => {
          new MapSelectModal(this.app, this.maps, (map) => {
            this.draft.map = map.path
            this.renderMapRow()
          }).open()
        })
    )
    this.mapRowEl = contentEl.createDiv({ cls: 'mazi-map-row' })
    this.renderMapRow()

    new Setting(contentEl)
      .setName(t('common.intro'))
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.summary)
        ta.setPlaceholder(t('ui.scene.summaryPh'))
        ta.onChange((v) => (this.draft.summary = v))
      })

    // 与角色弹窗一致的底部操作区
    this.renderFooter(contentEl)
  }

  /** 已关联地图：显示名称 + 打开 / 清除 */
  private renderMapRow(): void {
    if (!this.mapRowEl) return
    this.mapRowEl.empty()
    if (!this.draft.map) {
      this.mapRowEl.createEl('div', {
        cls: 'mazi-chapter-chips-empty',
        text: this.maps.length === 0 ? t('ui.scene.noMaps') : t('ui.scene.noMapLinked')
      })
      return
    }
    const map = this.maps.find((m) => m.path === this.draft.map)
    const name = map?.displayName || this.draft.map.split('/').pop()?.replace(/\.excalidraw\.md$/, '') || this.draft.map
    const chip = this.mapRowEl.createEl('span', { cls: 'mazi-map-chip' })
    chip.createEl('span', { text: `🗺 ${name}` })
    const open = chip.createEl('span', { cls: 'mazi-map-chip-open', text: t('common.open') })
    open.setAttribute('title', t('ui.scene.openMap'))
    open.addEventListener('click', () => {
      void this.plugin.mapStore!.openMap(this.draft.map)
    })
    const clear = chip.createEl('span', { cls: 'mazi-chapter-chip-x', text: ' ×' })
    clear.setAttribute('title', t('ui.scene.unlinkMap'))
    clear.addEventListener('click', () => {
      this.draft.map = ''
      this.renderMapRow()
    })
  }

  /** 已选章节标签，点 × 移除 */
  private renderChapterChips(): void {
    if (!this.chapterChipsEl) return
    this.chapterChipsEl.empty()
    if (this.draft.relatedChapters.length === 0) {
      this.chapterChipsEl.createEl('div', {
        cls: 'mazi-chapter-chips-empty',
        text: this.chapters.length === 0 ? t('ui.scene.noChapters') : t('ui.scene.noChaptersPicked')
      })
      return
    }
    for (const chapter of [...this.draft.relatedChapters]) {
      const chip = this.chapterChipsEl.createEl('span', { cls: 'mazi-chapter-chip' })
      chip.createEl('span', { text: chapter })
      const remove = chip.createEl('span', { cls: 'mazi-chapter-chip-x', text: ' ×' })
      remove.setAttribute('title', t('common.remove'))
      remove.addEventListener('click', () => {
        this.draft.relatedChapters = this.draft.relatedChapters.filter((c) => c !== chapter)
        this.renderChapterChips()
      })
    }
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

  /** 当前生效的强调色：用户标记色优先，否则场景默认色 */
  private accentColor(): string {
    return (this.draft.color || '').trim() || '#5D7092'
  }

  private updateAvatarPreview(): void {
    this.avatarEl.empty()
    this.avatarEl.style.setProperty('--mazi-avatar-color', this.accentColor())
    const src = this.avatarSrc(this.draft.avatar)
    if (src) {
      const img = this.avatarEl.createEl('img', { attr: { src, alt: this.draft.name } })
      img.setCssProps({ '--mazi-object-position': 'center top' })
      img.addClass('mazi-v-object-position')
    } else {
      this.avatarEl.setText((this.draft.name || '?').slice(0, 1))
    }
  }

  private avatarSrc(raw: string): string | null {
    const clean = (raw || '').replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim()
    if (!clean) return null
    const direct = this.app.vault.getAbstractFileByPath(normalizePath(clean))
    const file =
      direct instanceof TFile
        ? direct
        : this.app.metadataCache.getFirstLinkpathDest(clean, this.existing?.file.path ?? '')
    return file instanceof TFile ? this.app.vault.getResourcePath(file) : null
  }

  /** 多行输入框：自动换行 + 高度随内容增长 */
  private attachAutoGrow(area: HTMLTextAreaElement): void {
    const resize = () => {
      area.setCssProps({ '--mazi-height': 'auto' })
      area.addClass('mazi-v-height')
      area.style.height = `${area.scrollHeight}px`
    }
    area.addEventListener('input', resize)
    requestAnimationFrame(resize)
  }

  private renderFooter(parent: HTMLElement): void {
    const footer = parent.createDiv({ cls: 'mazi-modal-footer' })
    const spacer = footer.createDiv({ cls: 'mazi-footer-spacer' })
    spacer.setAttribute('aria-hidden', 'true')
    footer.createEl('button', { text: t('common.cancel') }).addEventListener('click', () => this.close())
    footer
      .createEl('button', { cls: 'mod-cta', text: this.existing ? t('common.save') : t('common.create') })
      .addEventListener('click', () => this.doSave())
  }

  async doSave(): Promise<void> {
    if (!this.draft.name.trim()) {
      new Notice(t('ui.scene.nameRequired'))
      return
    }
    try {
      const store = this.plugin.sceneStore!
      if (this.existing) {
        await store.update(this.existing, this.draft)
      } else {
        await store.create(this.draft)
      }
      this.onDone?.()
      this.close()
    } catch (err) {
      new Notice(t('common.err.save', { msg: (err as Error).message }))
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
