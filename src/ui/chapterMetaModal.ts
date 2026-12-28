import { App, Modal, Notice, Setting, TFile } from 'obsidian'
import { t } from '../i18n'
import type MaziPlugin from '../main'

/**
 * 编辑单章元数据：出场角色 / 涉及场景 / 涉及物品 / POV 视角。
 * 通过命令面板「编辑当前章节元数据」或章节树右键调用。
 */
export class ChapterMetaModal extends Modal {
  private characters: string[] = []
  private scenes: string[] = []
  private items: string[] = []
  private pov = ''

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private file: TFile,
    private onDone?: () => void,
    /** 首次补填时显示的引导说明；普通编辑不传 */
    private hint = ''
  ) {
    super(app)
    this.titleEl.setText(t('ui.chapterMeta.title', { name: file.basename }))
  }

  async onOpen(): Promise<void> {
    const { contentEl } = this
    contentEl.empty()
    contentEl.setCssProps({ '--mazi-min-width': '480px' })
    contentEl.addClass('mazi-v-min-width')

    // 首次补填引导：告诉用户为什么弹这个窗、填了有什么用
    if (this.hint) {
      const tip = contentEl.createDiv()
      tip.textContent = this.hint
      tip.style.cssText =
        'padding:10px 12px;margin-bottom:14px;border-radius:6px;' +
        'background:var(--background-secondary);border:1px solid var(--background-modifier-border);' +
        'color:var(--text-muted);font-size:13px;line-height:1.6;'
    }

    // 读现有 frontmatter（同时兼容中文 / 英文字段）
    const fm = this.app.metadataCache.getFileCache(this.file)?.frontmatter || {}
    this.characters = asArr(fm[t('ui.chapterMeta.characters')] ?? fm.characters)
    this.scenes = asArr(fm[t('ui.chapterMeta.scenes')] ?? fm.scenes)
    this.items = asArr(fm[t('ui.chapterMeta.items')] ?? fm.items)
    this.pov = String(fm[t('ui.chapterMeta.pov')] ?? fm.pov ?? '')

    // 候选列表
    const allCharacters = this.plugin.store?.list().map((c) => c.name) || []
    const allScenes = (await this.plugin.sceneStore?.scan())?.map((s) => s.name) || []
    const allItems = (await this.plugin.itemStore?.scan())?.map((i) => i.name) || []

    // 出场角色
    const charListId = 'mazi-chars-' + Math.random().toString(36).slice(2, 6)
    new Setting(contentEl)
      .setName(t('ui.chapterMeta.characters'))
      .setDesc(t('ui.chapterMeta.charactersDesc'))
      .addText((text) => {
        text
          .setValue(this.characters.join(', '))
          .setPlaceholder(t('ui.chapterMeta.charactersPh'))
          .onChange((v) => {
            this.characters = v
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean)
          })
        text.inputEl.setAttribute('list', charListId)
      })
    const charDl = contentEl.createEl('datalist')
    charDl.id = charListId
    for (const n of allCharacters) charDl.createEl('option', { value: n })

    // POV
    const povListId = 'mazi-pov-' + Math.random().toString(36).slice(2, 6)
    new Setting(contentEl)
      .setName(t('ui.chapterMeta.povName'))
      .setDesc(t('ui.chapterMeta.povDesc'))
      .addText((text) => {
        text
          .setValue(this.pov)
          .setPlaceholder(t('ui.chapterMeta.povPh'))
          .onChange((v) => (this.pov = v))
        text.inputEl.setAttribute('list', povListId)
      })
    const povDl = contentEl.createEl('datalist')
    povDl.id = povListId
    for (const n of allCharacters) povDl.createEl('option', { value: n })

    // 涉及场景
    const sceneListId = 'mazi-scenes-' + Math.random().toString(36).slice(2, 6)
    new Setting(contentEl)
      .setName(t('ui.chapterMeta.scenes'))
      .setDesc(t('common.commaSeparated'))
      .addText((text) => {
        text
          .setValue(this.scenes.join(', '))
          .setPlaceholder(t('ui.chapterMeta.scenesPh'))
          .onChange((v) => {
            this.scenes = v
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean)
          })
        text.inputEl.setAttribute('list', sceneListId)
      })
    const sceneDl = contentEl.createEl('datalist')
    sceneDl.id = sceneListId
    for (const n of allScenes) sceneDl.createEl('option', { value: n })

    // 涉及物品
    const itemListId = 'mazi-items-' + Math.random().toString(36).slice(2, 6)
    new Setting(contentEl)
      .setName(t('ui.chapterMeta.items'))
      .setDesc(t('common.commaSeparated'))
      .addText((text) => {
        text
          .setValue(this.items.join(', '))
          .setPlaceholder(t('ui.chapterMeta.itemsPh'))
          .onChange((v) => {
            this.items = v
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean)
          })
        text.inputEl.setAttribute('list', itemListId)
      })
    const itemDl = contentEl.createEl('datalist')
    itemDl.id = itemListId
    for (const n of allItems) itemDl.createEl('option', { value: n })

    const btnRow = contentEl.createDiv()
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '12px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    btnRow
      .createEl('button', { text: t('common.cancel') })
      .addEventListener('click', () => this.close())
    const saveBtn = btnRow.createEl('button', { text: t('common.save') })
    saveBtn.className = 'mod-cta'
    saveBtn.addEventListener('click', () => this.doSave())
  }

  async doSave(): Promise<void> {
    try {
      await this.plugin.chapterMetaStore!.writeMeta(this.file, {
        characters: this.characters,
        scenes: this.scenes,
        items: this.items,
        pov: this.pov.trim()
      })
      new Notice(t('ui.chapterMeta.saved'))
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

function asArr(v: unknown): string[] {
  if (!v) return []
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean)
  if (typeof v === 'string' && v.trim())
    return v
      .split(/[,，、]/)
      .map((s) => s.trim())
      .filter(Boolean)
  return []
}
