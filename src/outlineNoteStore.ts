import { t } from './i18n'
import { App, normalizePath, TFile, TFolder } from 'obsidian'
import { SerialQueue } from './utils/serialQueue'
import {
  OutlineNoteLine,
  makeOutlineBlockId,
  parseOutlineNote,
  reorderLinesByRootIds,
  serializeOutlineNote
} from './utils/outlineNoteModel'
import { listFilesUnder } from './utils/vaultScope'

/**
 * 大纲笔记数据层：每篇笔记是一个普通 md 文件，集中放在「大纲目录/大纲笔记/」下。
 * 正文的列表树是唯一真源——用户直接在 Obsidian 里改文字/缩进都能被解析。
 * 所有"读→改→写"走串行队列，避免视图防抖保存与手动保存互相覆盖。
 */
export class OutlineNoteStore {
  private queue = new SerialQueue()

  constructor(
    private app: App,
    /** 返回大纲笔记目录的 vault 路径（由 plugin 注入，读取设置） */
    private getDirPath: () => string
  ) {}

  dirPath(): string {
    return this.getDirPath()
  }

  private async ensureDir(): Promise<TFolder> {
    const path = normalizePath(this.getDirPath())
    const existing = this.app.vault.getAbstractFileByPath(path)
    if (existing instanceof TFolder) return existing
    if (existing) throw new Error(t('m.outlineNote.dirOccupied', { path }))
    const parts = path.split('/').filter(Boolean)
    let cur = ''
    for (const part of parts) {
      const next = cur ? `${cur}/${part}` : part
      const obj = this.app.vault.getAbstractFileByPath(next)
      if (obj instanceof TFolder) {
        cur = next
      } else if (!obj) {
        cur = (await this.app.vault.createFolder(next)).path
      } else {
        throw new Error(t('m.outlineNote.pathOccupied', { path: next }))
      }
    }
    const folder = this.app.vault.getAbstractFileByPath(cur)
    if (!(folder instanceof TFolder)) throw new Error(t('m.outlineNote.createFailed'))
    return folder
  }

  /** 列出全部大纲笔记（目录下 .md），按文件名排序 */
  async listNotes(): Promise<TFile[]> {
    const path = normalizePath(this.getDirPath())
    const folder = this.app.vault.getAbstractFileByPath(path)
    if (!(folder instanceof TFolder)) return []
    return folder.children
      .filter((f): f is TFile => f instanceof TFile && f.extension === 'md')
      .sort((a, b) => a.basename.localeCompare(b.basename, 'zh-CN'))
  }

  /** 是否存在路径冲突 */
  exists(name: string): boolean {
    const path = normalizePath(`${this.getDirPath()}/${name.replace(/\.md$/i, '')}.md`)
    return !!this.app.vault.getAbstractFileByPath(path)
  }

  /** 新建笔记；给一行根块作起点，避免打开是空白无从下手 */
  async createNote(title: string): Promise<TFile> {
    return this.queue.run(async () => {
      const folder = await this.ensureDir()
      let name = (title || '').trim() || t('ui.outlineNote.defaultTitle')
      let path = normalizePath(`${folder.path}/${name}.md`)
      let i = 2
      while (this.app.vault.getAbstractFileByPath(path)) {
        path = normalizePath(`${folder.path}/${name} ${i}.md`)
        i += 1
      }
      const initial: OutlineNoteLine[] = [
        { id: makeOutlineBlockId(), text: name, depth: 0, chapterLink: null }
      ]
      return await this.app.vault.create(path, serializeOutlineNote(initial))
    })
  }

  /** 读取一行不排队（供视图加载）；写操作才走队列 */
  async readLines(file: TFile): Promise<OutlineNoteLine[]> {
    return parseOutlineNote(await this.app.vault.read(file))
  }

  /**
   * 按笔记名（basename，可带 .md / wiki 路径）找大纲笔记文件。
   * 章节 frontmatter 的「大纲块」写的是 basename，联动时用这个方法反查。
   */
  findNoteByName(name: string): TFile | null {
    const base = normalizePath(name || '')
      .split('/').pop()?.replace(/\.md$/i, '').trim()
    if (!base) return null
    const dir = normalizePath(this.getDirPath())
    const direct = this.app.vault.getAbstractFileByPath(`${dir}/${base}.md`)
    if (direct instanceof TFile) return direct
    // basename 全局唯一约定，但容忍同名的边缘情况：目录内再找一次
    const found = listFilesUnder(this.app, dir, { markdownOnly: true }).find(
      (f) => f.basename === base && f.parent?.path === dir
    )
    return found ?? null
  }

  /** 按块 ID 顺序重排块（连同子树），写回文件；旧数据零迁移 */
  async reorderLines(file: TFile, orderedRootIds: string[]): Promise<void> {
    await this.queue.run(async () => {
      const content = await this.app.vault.read(file)
      const lines = parseOutlineNote(content)
      const next = reorderLinesByRootIds(lines, orderedRootIds)
      const out = serializeOutlineNote(next)
      if (out !== content) await this.app.vault.modify(file, out)
    })
  }

  /**
   * 批量更新块的章节链接（按块 ID 定位，幂等）。
   * 章节改名后由联动调用，把块尾 `→ [[章节]]` 同步为新章节名；
   * 不改正文文字，不动未列出的块。
   */
  async updateChapterLinks(
    file: TFile,
    items: { blockId: string; chapterName: string }[]
  ): Promise<void> {
    if (items.length === 0) return
    await this.queue.run(async () => {
      const content = await this.app.vault.read(file)
      const lines = parseOutlineNote(content)
      const wanted = new Map(items.map((x) => [x.blockId, x.chapterName]))
      let changed = false
      for (const line of lines) {
        const target = wanted.get(line.id)
        if (target !== undefined && line.chapterLink !== target) {
          line.chapterLink = target
          changed = true
        }
      }
      if (changed) await this.app.vault.modify(file, serializeOutlineNote(lines))
    })
  }

  /** 保存整篇（视图编辑用）：读盘核对存在后整篇覆盖 */
  async saveLines(file: TFile, lines: OutlineNoteLine[]): Promise<void> {
    await this.queue.run(async () => {
      if (!file.parent) return
      const content = serializeOutlineNote(lines)
      const current = await this.app.vault.read(file)
      if (current !== content) await this.app.vault.modify(file, content)
    })
  }

  /**
   * 给某个块写"已转章节"标记（幂等）。传入 chapterLink 为 null 可清除标记。
   * 行列以 id 定位，不依赖数组下标，用户中途改过其它行也不会错位。
   */
  async markConverted(file: TFile, lineId: string, chapterLink: string | null): Promise<void> {
    await this.queue.run(async () => {
      const content = await this.app.vault.read(file)
      const lines = parseOutlineNote(content)
      const target = lines.find((l) => l.id === lineId)
      if (!target) throw new Error(t('m.outlineNote.blockMissing'))
      if (target.chapterLink === chapterLink) return
      target.chapterLink = chapterLink
      await this.app.vault.modify(file, serializeOutlineNote(lines))
    })
  }

  /** 重命名笔记（仅文件名，不动正文） */
  async renameNote(file: TFile, newName: string): Promise<void> {
    await this.queue.run(async () => {
      const name = (newName || '').trim()
      if (!name || name === file.basename) return
      const path = normalizePath(`${file.parent?.path ?? ''}/${name}.md`)
      if (this.app.vault.getAbstractFileByPath(path)) throw new Error(t('m.outlineNote.nameTaken'))
      await this.app.vault.rename(file, path)
    })
  }

  /** 删除笔记（移到系统回收站，交还 Obsidian） */
  async deleteNote(file: TFile): Promise<void> {
    await this.queue.run(async () => {
      await this.app.vault.delete(file)
    })
  }
}
