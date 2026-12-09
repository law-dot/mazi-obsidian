import { App, FuzzySuggestModal, Modal, normalizePath, Notice, Setting, TFile } from 'obsidian'
import type MaziPlugin from '../main'
import type { ChapterMeta } from '../chapterMetaStore'
import type { MapMeta } from '../mapStore'
import type { SceneDraft, SceneEntry } from '../sceneItemStore'
import { ImagePickerModal } from './characterModal'
import { ChapterSelectModal } from './chapterPicker'

/** 从已建立的地图里挑一张（场景关联地图用），回传地图文件路径 */
class MapSelectModal extends FuzzySuggestModal<MapMeta> {
  constructor(app: MapSelectModal['app'], private maps: MapMeta[], private onPick: (map: MapMeta) => void) {
    super(app)
    this.setPlaceholder('搜索地图名…')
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
    this.titleEl.setText(existing ? '编辑场景' : '新建场景')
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
      .setName('场景名')
      .addText((text) =>
        text
          .setValue(this.draft.name)
          .setPlaceholder('如：青冥宗 · 演武场')
          .onChange((v) => (this.draft.name = v))
      )

    new Setting(contentEl)
      .setName('别称')
      .setDesc('正文里指代这个场景的其他叫法，逗号分隔。只有登记过的别称才会被自动识别并转成链接。')
      .addText((text) =>
        text
          .setPlaceholder('如：演武场, 青冥演武台')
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
      .setName('分类')
      .addDropdown((dd) => {
        for (const c of cats) dd.addOption(c, c)
        dd.setValue(this.draft.category || '其他')
        dd.onChange((v) => (this.draft.category = v))
      })

    // v1.25.0：标记色（强调色）——与角色卡/物品卡同口径，驱动头像与卡片
    new Setting(contentEl)
      .setName('标记色')
      .setDesc('场景卡头像与卡片的强调色。留空则按分类使用默认颜色。')
      .addColorPicker((picker) =>
        picker.setValue(this.accentColor()).onChange((value) => {
          this.draft.color = value
          this.updateAvatarPreview()
        })
      )

    new Setting(contentEl)
      .setName('时段')
      .setDesc('如：清晨 / 正午 / 黄昏 / 深夜')
      .addText((text) =>
        text
          .setValue(this.draft.timeOfDay)
          .setPlaceholder('清晨')
          .onChange((v) => (this.draft.timeOfDay = v))
      )

    new Setting(contentEl)
      .setName('环境')
      .setDesc('地理/气候/布置等客观要素')
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.environment)
        ta.setPlaceholder('如：海拔三千丈，常年云雾缭绕，场中竖有十八根青铜柱')
        ta.onChange((v) => (this.draft.environment = v))
      })

    new Setting(contentEl)
      .setName('氛围')
      .setDesc('给人的主观感受：肃杀、祥和、压抑……')
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.atmosphere)
        ta.setPlaceholder('如：肃杀，剑意为风')
        ta.onChange((v) => (this.draft.atmosphere = v))
      })

    new Setting(contentEl)
      .setName('关联角色')
      .setDesc('逗号或空格分隔')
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
      .setName('关联章节')
      .setDesc('从已建立的章节中选择，可多选；不用记章节名')
    relatedSetting.addButton((btn) =>
      btn
        .setButtonText('＋ 选择章节')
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
      .setName('关联地图')
      .setDesc('从已建立的地图中选择；一个场景只关联一张地图')
    mapSetting.addButton((btn) =>
      btn
        .setButtonText(this.draft.map ? '更换地图' : '＋ 选择地图')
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
      .setName('简介')
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.summary)
        ta.setPlaceholder('一句话描述这个场景')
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
        text: this.maps.length === 0 ? '还没有地图，先去地图页建一张吧' : '尚未关联地图'
      })
      return
    }
    const map = this.maps.find((m) => m.path === this.draft.map)
    const name = map?.displayName || this.draft.map.split('/').pop()?.replace(/\.excalidraw\.md$/, '') || this.draft.map
    const chip = this.mapRowEl.createEl('span', { cls: 'mazi-map-chip' })
    chip.createEl('span', { text: `🗺 ${name}` })
    const open = chip.createEl('span', { cls: 'mazi-map-chip-open', text: '打开' })
    open.setAttribute('title', '打开这张地图')
    open.addEventListener('click', () => {
      void this.plugin.mapStore!.openMap(this.draft.map)
    })
    const clear = chip.createEl('span', { cls: 'mazi-chapter-chip-x', text: ' ×' })
    clear.setAttribute('title', '取消关联')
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
        text: this.chapters.length === 0 ? '还没有章节，先去写正文吧' : '尚未选择章节'
      })
      return
    }
    for (const chapter of [...this.draft.relatedChapters]) {
      const chip = this.chapterChipsEl.createEl('span', { cls: 'mazi-chapter-chip' })
      chip.createEl('span', { text: chapter })
      const remove = chip.createEl('span', { cls: 'mazi-chapter-chip-x', text: ' ×' })
      remove.setAttribute('title', '移除')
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
    footer.createEl('button', { text: '取消' }).addEventListener('click', () => this.close())
    footer
      .createEl('button', { cls: 'mod-cta', text: this.existing ? '保存' : '创建' })
      .addEventListener('click', () => this.doSave())
  }

  async doSave(): Promise<void> {
    if (!this.draft.name.trim()) {
      new Notice('场景名不能为空')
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
      new Notice(`保存失败：${(err as Error).message}`)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
