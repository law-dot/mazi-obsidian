import type MaziPlugin from '../main'
import { TFile } from 'obsidian'
import { isVolumeOutlinePath } from './volumeOutline'

export type BeatScopeLevel = 'book' | 'volume' | 'chapter'

export interface BeatScope {
  level: BeatScopeLevel
  /** 卷名（volume/chapter 才有） */
  volume?: string
  /** 全书级或卷级的节拍文件路径 */
  beatFilePath: string
  /** 章级时的章节文件路径 */
  chapterPath?: string
  /** 章级时的章节名 */
  chapterName?: string
  /** 章节对应的卷级节拍文件路径（跨层用） */
  volumeBeatFilePath?: string
}

/** 根据当前激活文件判断层级 */
export function detectScope(plugin: MaziPlugin, activeFile: TFile | null): BeatScope {
  const chapterRoot = plugin.chapterRootPath()
  const outlineRoot = plugin.data.settings.outlineRoot || '小说/大纲'
  const bookBeatFile = plugin.data.settings.beatSheetFile || '小说/故事节拍.md'

  if (!activeFile) {
    return { level: 'book', beatFilePath: bookBeatFile }
  }
  const path = activeFile.path

  // 卷大纲.md 是设定文件，按卷级处理，不当成某一章
  if (isVolumeOutlinePath(path, chapterRoot)) {
    const rel = path.slice(chapterRoot.length + 1)
    const volume = rel.split('/')[0]
    return { level: 'volume', volume, beatFilePath: `${outlineRoot}/${volume}/节拍.md` }
  }

  // 正文目录
  if (path.startsWith(chapterRoot + '/')) {
    const rel = path.slice(chapterRoot.length + 1)
    const parts = rel.split('/')
    if (parts.length < 2) {
      return { level: 'book', beatFilePath: bookBeatFile }
    }
    const volume = parts[0]
    const volumeBeatFile = `${outlineRoot}/${volume}/节拍.md`
    if (parts.length >= 2 && path.endsWith('.md')) {
      // 章节文件 → 章级
      const chapterName = path.replace(/^.*\//, '').replace(/\.md$/i, '')
      return {
        level: 'chapter',
        volume,
        chapterPath: path,
        chapterName,
        beatFilePath: bookBeatFile,
        volumeBeatFilePath: volumeBeatFile
      }
    }
    return { level: 'volume', volume, beatFilePath: volumeBeatFile }
  }

  // 大纲目录
  if (path.startsWith(outlineRoot + '/')) {
    const rel = path.slice(outlineRoot.length + 1)
    const parts = rel.split('/')
    if (parts.length < 2) {
      return { level: 'book', beatFilePath: bookBeatFile }
    }
    const volume = parts[0]
    return { level: 'volume', volume, beatFilePath: `${outlineRoot}/${volume}/节拍.md` }
  }

  return { level: 'book', beatFilePath: bookBeatFile }
}
