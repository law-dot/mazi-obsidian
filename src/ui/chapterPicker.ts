import { FuzzySuggestModal, TFile } from 'obsidian'
import { t } from '../i18n'
import type { ChapterMeta } from '../chapterMetaStore'
import { isVolumeOutlinePath } from '../utils/volumeOutline'
import { isAiChatPath } from '../utils/aiChatPath'
import { listFilesUnder } from '../utils/vaultScope'

/** 从真实章节中挑一个（标记伏笔完成章节时用） */
export class ChapterPickerModal extends FuzzySuggestModal<TFile> {
  private onPick: (file: TFile) => void
  /** 由插件注入「是否真实正文」判定；未注入时退回仅排除卷大纲 */
  private isChapterPath?: (path: string) => boolean

  constructor(
    app: ChapterPickerModal['app'],
    onPick: (file: TFile) => void,
    isChapterPath?: (path: string) => boolean,
    private rootPath = ''
  ) {
    super(app)
    this.onPick = onPick
    this.isChapterPath = isChapterPath
    this.setPlaceholder(t('ui.picker.searchChapter'))
  }

  getItems(): TFile[] {
    return listFilesUnder(this.app, this.rootPath, { markdownOnly: true }).filter((f) =>
      isAiChatPath(f.path)
        ? false
        : this.isChapterPath
          ? this.isChapterPath(f.path)
          : !isVolumeOutlinePath(f.path)
    )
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
    this.setPlaceholder(t('ui.picker.searchChapterOrVolume'))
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
