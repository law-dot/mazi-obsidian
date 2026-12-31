import { readFrontmatterWordCount } from '../utils/wordCount'
import { App, Modal, Notice, Setting, TFile } from 'obsidian'
import { t } from '../i18n'
import { OUTLINE_STATUSES } from '../utils/chapterOutlineBlock'
import {
  openVolumeOutline,
  readChapterOutlineFromVolume,
  writeChapterOutlineToVolume
} from '../utils/volumeOutline'

/**
 * 章节大纲弹窗（独立于「章节信息」弹窗）：
 * 编辑单章的概要 / 情节 / 伏笔 / 状态，数据保存在该卷的「大纲.md」里。
 * 章节正文只放正文与一条卷级路标链接，正文不再被设定内容干扰、导出也不含设定。
 * 字数由正文 frontmatter 维护，这里只读展示、不可手填。
 */
export class ChapterOutlineModal extends Modal {
  private draft = {
    summary: '',
    plot: '- ',
    foreshadow: '- ',
    status: '未开始'
  }
  private wordCount = 0

  constructor(
    app: App,
    private file: TFile,
    private onDone?: () => void
  ) {
    super(app)
    this.titleEl.setText(t('ui.outlineModal.title', { name: file.basename }))
  }

  async onOpen(): Promise<void> {
    const { contentEl } = this
    contentEl.empty()
    contentEl.addClass('mazi-chapter-outline-modal')
    // 固定宽度（比角色弹窗更大），配 maxWidth 防止窄屏溢出；固定后输入框不会随窗口抖动
    this.modalEl.setCssProps({ '--mazi-width': '760px' })
    this.modalEl.addClass('mazi-v-width')
    this.modalEl.setCssProps({ '--mazi-max-width': '94vw' })
    this.modalEl.addClass('mazi-v-max-width')

    const data = await readChapterOutlineFromVolume(this.app, this.file)
    if (data) this.draft = { ...data }
    const fm = this.app.metadataCache.getFileCache(this.file)?.frontmatter || {}
    this.wordCount = readFrontmatterWordCount(fm)

    // 顶部说明：让用户明白数据存在哪
    const tip = contentEl.createDiv()
    tip.style.cssText =
      'padding:9px 12px;margin-bottom:14px;border-radius:6px;' +
      'background:var(--background-secondary);border:1px solid var(--background-modifier-border);' +
      'color:var(--text-muted);font-size:12px;line-height:1.6;'
    tip.textContent =
      t('ui.outlineModal.storageDesc')

    const openVolume = new Setting(contentEl)
      .setName(t('ui.outlineModal.volume'))
      .setDesc(t('ui.outlineModal.volumeDesc'))
      .setClass('mazi-wide-setting')
      .addButton((btn) => {
        btn.setButtonText(t('ui.outlineModal.openVolume')).onClick(() => {
          void (async () => {
            try {
              const outline = await openVolumeOutline(this.app, this.file)
              this.close()
              await this.app.workspace.getLeaf(false).openFile(outline)
            } catch (err) {
              new Notice(t('common.err.open', { msg: (err as Error).message }))
            }
          })()
        })
      })

    const addArea = (
      name: string,
      desc: string,
      key: 'summary' | 'plot' | 'foreshadow',
      placeholder: string
    ) => {
      new Setting(contentEl)
        .setName(name)
        .setDesc(desc)
        .setClass('mazi-wide-setting')
        .addTextArea((area) => {
          area.inputEl.addClass('mazi-auto-grow')
          this.attachAutoGrow(area.inputEl)
          area
            .setPlaceholder(placeholder)
            .setValue(this.draft[key])
            .onChange((v) => (this.draft[key] = v))
        })
    }

    addArea(t('ui.outline.summary'), t('ui.outlineModal.summaryDesc'), 'summary', t('ui.outlineModal.summaryPh'))
    addArea(t('ui.outline.plot'), t('ui.outlineModal.plotDesc'), 'plot', t('ui.outlineModal.plotPh'))
    addArea(t('ui.outline.foreshadow'), t('ui.outlineModal.foreDesc'), 'foreshadow', t('ui.outlineModal.forePh'))

    new Setting(contentEl)
      .setName(t('ui.event.status'))
      .setDesc(t('ui.outlineModal.statusDesc'))
      .addDropdown((drop) => {
        OUTLINE_STATUSES.forEach((s) => drop.addOption(s, s))
        drop.setValue(this.draft.status).onChange((v) => (this.draft.status = v))
      })

    // 字数只读展示
    const wcRow = new Setting(contentEl)
      .setName(t('common.words'))
      .setDesc(t('ui.outlineModal.wordsDesc'))
    wcRow.controlEl.createSpan({
      text: t('common.wordCount', { n: this.wordCount.toLocaleString() }),
      cls: 'mazi-outline-wordcount-readonly'
    })

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    footer.createEl('button', { text: t('common.cancel') }).addEventListener('click', () => this.close())
    const save = footer.createEl('button', { text: t('common.save'), cls: 'mod-cta' })
    save.addEventListener('click', () => void this.doSave())
  }

  private async doSave(): Promise<void> {
    try {
      await writeChapterOutlineToVolume(this.app, this.file, {
        summary: this.draft.summary.trim(),
        plot: this.draft.plot.trim() || '- ',
        foreshadow: this.draft.foreshadow.trim() || '- ',
        status: this.draft.status
      })
      new Notice(t('ui.outlineModal.saved'))
      this.onDone?.()
      this.close()
    } catch (err) {
      new Notice(t('common.err.save', { msg: (err as Error).message }))
    }
  }

  private attachAutoGrow(area: HTMLTextAreaElement): void {
    const resize = () => {
      area.setCssProps({ '--mazi-height': 'auto' })
      area.addClass('mazi-v-height')
      area.style.height = `${area.scrollHeight}px`
    }
    // 输入时随内容自动增高；setValue 不触发 input，故首帧撑开已有内容，
    // 再补一次短延时兜底，避免字体/样式尚未落定时把高度算小。
    area.addEventListener('input', resize)
    requestAnimationFrame(resize)
    window.setTimeout(resize, 80)
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** 供命令/面板调用：打开某章节的大纲弹窗 */
export function openChapterOutline(
  app: App,
  file: TFile,
  onDone?: () => void
): void {
  if (!file.path.endsWith('.md')) return
  new ChapterOutlineModal(app, file, onDone).open()
}
