import { App, Modal, Notice, Setting, TFile } from 'obsidian'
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
    this.titleEl.setText(`章节大纲 · ${file.basename}`)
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
    this.wordCount = Number(fm['字数'] ?? fm.wordCount ?? 0) || 0

    // 顶部说明：让用户明白数据存在哪
    const tip = contentEl.createDiv()
    tip.style.cssText =
      'padding:9px 12px;margin-bottom:14px;border-radius:6px;' +
      'background:var(--background-secondary);border:1px solid var(--background-modifier-border);' +
      'color:var(--text-muted);font-size:12px;line-height:1.6;'
    tip.textContent =
      '这里填写的内容保存在本卷的「大纲.md」里，整卷章节的设定集中记录、方便通看；章节正文里只有正文，不会被设定干扰，导出成书也不会带上这些内容。'

    const openVolume = new Setting(contentEl)
      .setName('本卷大纲')
      .setDesc('打开本卷的「大纲.md」，通看整卷所有章节的设定')
      .setClass('mazi-wide-setting')
      .addButton((btn) => {
        btn.setButtonText('打开本卷大纲').onClick(() => {
          void (async () => {
            try {
              const outline = await openVolumeOutline(this.app, this.file)
              this.close()
              await this.app.workspace.getLeaf(false).openFile(outline)
            } catch (err) {
              new Notice(`打开失败：${(err as Error).message}`)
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

    addArea('概要', '卡片上显示的一句话概括', 'summary', '一句话概括这一章')
    addArea('情节', '本章的关键事件，一行一条', 'plot', '- 事件一\n- 事件二')
    addArea('伏笔', '本章埋下或回收的伏笔，一行一条', 'foreshadow', '- 伏笔一')

    new Setting(contentEl)
      .setName('状态')
      .setDesc('可在卡片上右键快速切换')
      .addDropdown((drop) => {
        OUTLINE_STATUSES.forEach((s) => drop.addOption(s, s))
        drop.setValue(this.draft.status).onChange((v) => (this.draft.status = v))
      })

    // 字数只读展示
    const wcRow = new Setting(contentEl)
      .setName('字数')
      .setDesc('由正文自动统计，无需填写')
    wcRow.controlEl.createSpan({
      text: `${this.wordCount.toLocaleString()} 字`,
      cls: 'mazi-outline-wordcount-readonly'
    })

    const footer = contentEl.createDiv({ cls: 'mazi-modal-footer' })
    footer.createDiv({ cls: 'mazi-footer-spacer' })
    footer.createEl('button', { text: '取消' }).addEventListener('click', () => this.close())
    const save = footer.createEl('button', { text: '保存', cls: 'mod-cta' })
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
      new Notice('已保存到本卷大纲')
      this.onDone?.()
      this.close()
    } catch (err) {
      new Notice(`保存失败：${(err as Error).message}`)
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
