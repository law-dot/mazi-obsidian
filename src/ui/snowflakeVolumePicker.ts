import { App, FuzzySuggestModal, TFolder } from 'obsidian'

/**
 * P6c：章节卡「展开为章节」时选择目标卷。
 * 只列正文根目录下的直接子文件夹（=卷），与章节树的口径一致。
 */
export class PickVolumeForChapterModal extends FuzzySuggestModal<TFolder> {
  constructor(
    app: App,
    private volumes: TFolder[],
    private onSubmit: (volume: TFolder) => void
  ) {
    super(app)
    this.setPlaceholder('选择要写入的卷，输入可筛选')
  }

  getItems(): TFolder[] {
    return this.volumes
  }

  getItemText(volume: TFolder): string {
    return volume.name
  }

  onChooseItem(volume: TFolder): void {
    this.onSubmit(volume)
  }
}
