import { App, FuzzySuggestModal, TFolder } from 'obsidian'
import { t } from '../i18n'
import { TextPromptModal } from './textPromptModal'

/**
 * P6c：章节卡「展开为章节」时选择目标卷。
 * 只列正文根目录下的直接子文件夹（=卷），与章节树的口径一致。
 *
 * 提供 onCreateVolume 回调时，弹窗底部会出现「＋ 新建卷…」入口，
 * 长篇分卷时无需退出到章节树先建卷，避免流程被打断。
 */
export class PickVolumeForChapterModal extends FuzzySuggestModal<TFolder> {
  constructor(
    app: App,
    private volumes: TFolder[],
    private onSubmit: (volume: TFolder) => void,
    /** 提供该回调后，弹窗内可直接新建卷；返回新卷文件夹（失败返回 null） */
    private onCreateVolume?: (title: string) => Promise<TFolder | null>
  ) {
    super(app)
    this.setPlaceholder(t('ui.snowPicker.ph'))
  }

  onOpen(): void {
    super.onOpen()
    if (!this.onCreateVolume) return
    const bar = this.modalEl.createDiv({ cls: 'mazi-volume-create-bar' })
    const btn = bar.createEl('button', {
      cls: 'mazi-volume-create-btn',
      text: t('ui.snowPicker.newVolume')
    })
    btn.setAttribute('title', t('ui.snowPicker.newVolumeDesc'))
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      new TextPromptModal(this.app, {
        title: t('ui.snowPicker.newVolumeTitle'),
        label: t('ui.snowPicker.volumeName'),
        placeholder: t('ui.snowPicker.volumeNamePh'),
        submitText: t('ui.snowPicker.createAndUse'),
        // 允许空卷名：只按序号生成 001-第一卷
        validate: () => null,
        onSubmit: (title) => {
          void (async () => {
            const folder = await this.onCreateVolume!(title.trim())
            if (!folder) return
            this.close()
            this.onSubmit(folder)
          })()
        }
      }).open()
    })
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
