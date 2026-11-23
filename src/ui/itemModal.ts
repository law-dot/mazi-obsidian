import { App, Modal, normalizePath, Notice, Setting, TFile } from 'obsidian'
import type MaziPlugin from '../main'
import type { ItemDraft, ItemEntry } from '../sceneItemStore'
import { ImagePickerModal } from './characterModal'

const CAT_COLORS: Record<string, string> = {
  武器: '#E8684A',
  防具: '#5D7092',
  功法: '#945FB9',
  丹药: '#5AD8A6',
  信物: '#F6BD16',
  法宝: '#36CFC9',
  灵石: '#F6BD16',
  其他: '#999999'
}

export class ItemModal extends Modal {
  private draft: ItemDraft
  private avatarEl!: HTMLElement

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private existing: ItemEntry | null,
    private onDone?: () => void
  ) {
    super(app)
    this.titleEl.setText(existing ? '编辑物品' : '新建物品')
    this.draft = existing
      ? {
          name: existing.name,
          category: existing.category,
          owner: existing.owner,
          appearance: existing.appearance,
          ability: existing.ability,
          relatedCharacters: [...existing.relatedCharacters],
          summary: existing.summary,
          aliases: [...existing.aliases],
          avatar: existing.avatar || ''
        }
      : {
          name: '',
          category: '其他',
          owner: '',
          appearance: '',
          ability: '',
          relatedCharacters: [],
          summary: '',
          aliases: [],
          avatar: ''
        }
  }

  onOpen(): void {
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('mazi-character-modal')

    // 与角色弹窗一致的圆形头像头部
    this.renderHeader(contentEl)

    new Setting(contentEl)
      .setName('物品名')
      .addText((text) =>
        text
          .setValue(this.draft.name)
          .setPlaceholder('如：青云剑')
          .onChange((v) => (this.draft.name = v))
      )

    new Setting(contentEl)
      .setName('别称')
      .setDesc('正文里指代这个物品的其他叫法，逗号分隔。只有登记过的别称才会被自动识别并转成链接。')
      .addText((text) =>
        text
          .setPlaceholder('如：青锋, 青云古剑')
          .setValue(this.draft.aliases.join(', '))
          .onChange((v) => {
            this.draft.aliases = v
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean)
          })
      )

    const cats = this.plugin.itemStore?.categories || []
    new Setting(contentEl)
      .setName('分类')
      .addDropdown((dd) => {
        for (const c of cats) dd.addOption(c, c)
        dd.setValue(this.draft.category || '其他')
        dd.onChange((v) => {
          this.draft.category = v
          this.updateAvatarPreview()
        })
      })

    new Setting(contentEl)
      .setName('持有者')
      .addText((text) =>
        text
          .setValue(this.draft.owner)
          .setPlaceholder('如：李云飞')
          .onChange((v) => (this.draft.owner = v))
      )

    new Setting(contentEl)
      .setName('外观')
      .setDesc('颜色、材质、纹饰等')
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.appearance)
        ta.setPlaceholder('颜色、材质、纹饰等')
        ta.onChange((v) => (this.draft.appearance = v))
      })

    new Setting(contentEl)
      .setName('能力/效果')
      .setDesc('有什么用？能做什么？')
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.ability)
        ta.setPlaceholder('有什么用？能做什么？')
        ta.onChange((v) => (this.draft.ability = v))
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

    new Setting(contentEl)
      .setName('简介')
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.summary)
        ta.setPlaceholder('一句话描述这个物品')
        ta.onChange((v) => (this.draft.summary = v))
      })

    // 与角色弹窗一致的底部操作区
    this.renderFooter(contentEl)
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
        this.plugin.data.settings.assetFolder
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
      const img = this.avatarEl.createEl('img', { attr: { src, alt: this.draft.name } })
      img.style.objectPosition = 'center top'
    } else {
      this.avatarEl.setText((this.draft.name || '?').slice(0, 1))
      this.avatarEl.style.setProperty('--mazi-avatar-color', CAT_COLORS[this.draft.category] || '#999999')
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
      area.style.height = 'auto'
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
      new Notice('物品名不能为空')
      return
    }
    try {
      const store = this.plugin.itemStore!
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
