import { FuzzySuggestModal, TFile } from 'obsidian'
import type { ChapterMeta } from '../chapterMetaStore'
import { isVolumeOutlinePath } from '../utils/volumeOutline'

/** 从库内 Markdown 文件中挑一个（标记伏笔完成章节时用） */
export class ChapterPickerModal extends FuzzySuggestModal<TFile> {
  private onPick: (file: TFile) => void

  constructor(app: ChapterPickerModal['app'], onPick: (file: TFile) => void) {
    super(app)
    this.onPick = onPick
    this.setPlaceholder('搜索章节…')
  }

  getItems(): TFile[] {
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => !isVolumeOutlinePath(f.path))
  }

  getItemText(file: TFile): string {
    return file.path
  }

  onChooseItem(file: TFile): void {
    this.onPick(file)
  }
}

/** 从已建立的章节列表里挑一章（关联章节用）；显示「卷 / 章」，回传章节文件名 */
export class ChapterSelectModal extends FuzzySuggestModal<ChapterMeta> {
  constructor(
    app: ChapterSelectModal['app'],
    private chapters: ChapterMeta[],
    private exclude: Set<string>,
    private onPick: (chapter: ChapterMeta) => void
  ) {
    super(app)
    this.setPlaceholder('搜索章节名或卷名…')
  }

  getItems(): ChapterMeta[] {
    return this.chapters.filter((m) => !this.exclude.has(m.chapter))
  }

  getItemText(meta: ChapterMeta): string {
    return `${meta.volume} / ${meta.chapter}`
  }

  onChooseItem(meta: ChapterMeta): void {
    this.onPick(meta)
  }
}
