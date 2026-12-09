/**
 * 项目目录内的文件枚举。
 *
 * Obsidian 社区审核不接受「先遍历全库再过滤」的写法，即使结果被 startsWith 裁掉，
 * API 本身仍枚举了整个 vault。这里统一从已知的项目子目录向下递归，
 * 拿不到目录（路径为空 / 不是 TFolder）时返回空数组，绝不回退到全库枚举。
 *
 * 不缓存结果：调用方每次都要看到磁盘上的最新状态，与原 getFiles 行为一致。
 */
import { TFile, TFolder, type App } from 'obsidian'
import { normalizeVaultPath } from '../project'

export interface ListFilesUnderOptions {
  /** 只收 .md 文件；默认收所有 TFile（图片、canvas 等） */
  markdownOnly?: boolean
}

/** 递归收集 rootPath 目录（含子目录）下的文件；不在项目内时返回空数组 */
export function listFilesUnder(
  app: App,
  rootPath: string,
  options: ListFilesUnderOptions = {}
): TFile[] {
  const root = normalizeVaultPath(rootPath)
  if (!root) return []
  const folder = app.vault.getAbstractFileByPath(root)
  if (!(folder instanceof TFolder)) return []

  const out: TFile[] = []
  const walk = (current: TFolder): void => {
    for (const child of current.children) {
      if (child instanceof TFolder) {
        walk(child)
        continue
      }
      if (!(child instanceof TFile)) continue
      if (options.markdownOnly && child.extension !== 'md') continue
      out.push(child)
    }
  }
  walk(folder)
  return out
}
