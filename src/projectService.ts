import { Notice, TFile, TFolder } from 'obsidian'
import type MaziPlugin from './main'
import {
  buildProjectPaths,
  DEFAULT_PROJECT_ROOT,
  DEFAULT_SYSTEM_DIR,
  isSafeProjectRoot,
  normalizeVaultPath,
  resetTargetPaths,
  systemFilePaths,
  systemReadmeContent,
  systemReadmePath,
  readmeDocVersion,
  isGeneratedReadme,
  LEGACY_README_TITLE_RE,
  SYSTEM_README_NAME,
  SYSTEM_README_NAME_EN,
  SYSTEM_README_VERSION,
  SYSTEM_FILE_KEYS,
  PROJECT_FOLDER_KEYS,
  type ProjectMode
} from './project'
import { VIEW_TYPE_HOME } from './views/homeView'
import { generateExampleContent, guideIntroContent } from './exampleContent'
import { listFilesUnder } from './utils/vaultScope'
import { getLanguage, t } from './i18n'

export interface WizardValues {
  projectName: string
  projectRoot: string
  totalWordGoal: number
  plannedChapters: number
  dailyGoal: number
  projectStartDate: string
  projectMode: ProjectMode
  /** 是否自动铺入演示示例（虚构作品《青岚记》），默认 true */
  generateExample?: boolean
}

export interface ResetSummary {
  chapters: number
  words: number
  volumes: number
  snapshotFiles: number
  recycleFiles: number
  systemFiles: number
  folders: number
  paths: string[]
  /** 需要输入项目名二次确认 */
  risky: boolean
}

/** 项目级动作：初始化、系统数据整理、清空重置。UI 只负责收集与确认。 */
export class ProjectService {
  constructor(private readonly plugin: MaziPlugin) {}

  private get app() {
    return this.plugin.app
  }

  /** 逐级创建目录：Obsidian 的 createFolder 不会自动建父级 */
  private async ensureFolder(path: string): Promise<void> {
    const target = normalizeVaultPath(path)
    if (!target) return
    const parts = target.split('/')
    let current = ''
    for (const part of parts) {
      current = current ? `${current}/${part}` : part
      if (!this.app.vault.getAbstractFileByPath(current)) {
        try {
          await this.app.vault.createFolder(current)
        } catch (err) {
          // 并发创建同一目录时可能已存在，重新检查后再抛出
          if (!this.app.vault.getAbstractFileByPath(current)) throw err
        }
      }
    }
  }

  /**
   * 把已经在旧位置的系统数据文件移动到新的系统数据目录。
   * 用 vault.rename（移动而非复制/删除），数据不丢、链接可被 Obsidian 更新。
   */
  private async moveSystemFiles(
    nextPaths: Record<string, string>
  ): Promise<number> {
    let moved = 0
    for (const key of SYSTEM_FILE_KEYS) {
      const next = normalizeVaultPath(nextPaths[key] ?? '')
      const old = normalizeVaultPath(
        String(this.plugin.data.settings[key] ?? '')
      )
      if (!next || !old || old === next) continue
      const file = this.app.vault.getAbstractFileByPath(old)
      if (!(file instanceof TFile)) continue
      if (this.app.vault.getAbstractFileByPath(next)) continue
      const dir = next.slice(0, next.lastIndexOf('/'))
      if (dir) await this.ensureFolder(dir)
      try {
        // 优先走 FileManager：它会同步更新库内 [[链接]]，
        // 避免旧路径被引用时（如雪花 Canvas）留下断链
        const fm = this.app.fileManager as
          | { renameFile?: (f: TFile, newPath: string) => Promise<void> }
          | undefined
        if (typeof fm?.renameFile === 'function') {
          await fm.renameFile(file, next)
        } else {
          await this.app.vault.rename(file, next)
        }
        moved++
      } catch (err) {
        console.warn(`[mazi] 系统数据文件迁移失败：${old} → ${next}`, err)
      }
    }
    return moved
  }

  /** 初始化项目：建齐目录、集中系统数据、写规划字段、打开首页 */
  async initialize(values: WizardValues): Promise<void> {
    const root = normalizeVaultPath(values.projectRoot) || DEFAULT_PROJECT_ROOT
    if (!isSafeProjectRoot(root)) {
      new Notice(t('m.ps.invalidRoot'))
      return
    }

    const settings = this.plugin.data.settings
    const isFirst = settings.projectInitialized !== true
    // 仅首次初始化用当前界面语言生成目录模板；二次初始化下方会剔除所有路径键，不改写既有目录
    const paths = buildProjectPaths(root, DEFAULT_SYSTEM_DIR, getLanguage())

    // 已初始化过的项目再次运行向导：只更新规划信息并补齐缺失目录，
    // 绝不改写路径设置，避免用户自定义目录或已有笔记与新配置脱节。
    if (!isFirst) {
      if (settings.systemRoot) paths.systemRoot = settings.systemRoot
      for (const key of SYSTEM_FILE_KEYS) delete (paths as Record<string, unknown>)[key]
      // 目录键统一取自权威清单（含素材目录），避免手抄漏项导致二次初始化改写路径。
      // systemRoot 已在上面保留为用户的自定义值，这里一并从待写入路径里剔除。
      for (const key of [...PROJECT_FOLDER_KEYS, 'projectRoot' as const]) {
        delete (paths as Record<string, unknown>)[key]
      }
    }

    // 首次初始化：把旧位置的 10 个系统数据文件整体搬进系统目录
    const moved = isFirst
      ? await this.moveSystemFiles(paths as Record<string, string>)
      : 0

    for (const dir of Object.values(paths)) {
      if (typeof dir === 'string' && dir && !dir.endsWith('.md') && !dir.endsWith('.canvas')) {
        await this.ensureFolder(dir)
      }
    }

    const sysRoot = normalizeVaultPath(String(paths.systemRoot || settings.systemRoot || ''))

    Object.assign(settings, paths, {
      projectName: values.projectName.trim() || t('m.ps.projectNameDefault'),
      totalWordGoal: Math.max(0, Math.round(values.totalWordGoal)),
      plannedChapters: Math.max(0, Math.round(values.plannedChapters)),
      dailyGoal: Math.max(1, Math.round(values.dailyGoal)),
      projectStartDate: /^\d{4}-\d{2}-\d{2}$/.test(values.projectStartDate)
        ? values.projectStartDate
        : '',
      projectMode: values.projectMode,
      projectInitialized: true
    })
    // 英文界面的新项目把字数 frontmatter 键设为 wordCount；读取层兼容老的「字数」
    if (getLanguage() === 'en' && settings.wordCountField === '字数') {
      settings.wordCountField = 'wordCount'
    }
    this.plugin.data.projectStartAuto = values.projectStartDate || ''
    if (isFirst) this.plugin.data.lastChapterPath = ''
    await this.plugin.savePluginData()

    // 自动铺一套演示示例（虚构作品《青岚记》），用于引导用户熟悉各面板。
    // 幂等：已存在的文件跳过，不覆盖用户内容；reset 后再初始化会完整重建。
    let exampleNote = ''
    const wantExample = values.generateExample !== false
    if (wantExample) {
      try {
        const result = await generateExampleContent(this.app, settings, getLanguage())
        // 示例创建 / 删除了章节文件，统计缓存需要重算
        this.plugin.chapterStats.invalidate()
        if (result.created > 0) {
          exampleNote = t('m.ps.exampleGenerated', { created: result.created, chapters: result.chapters, words: result.words })
        }
      } catch (err) {
        console.warn('[mazi] 生成演示示例失败', err)
        new Notice(t('m.ps.exampleFailed'), 6000)
      }
    }

    // 生成唯一的「示例导览.md」（导览 + 手册）：有示例就附导览段，没有就只写手册。
    // 放在示例生成之后，确保导览能反映真实落地情况。
    await this.writeSystemReadme(false, wantExample)
    // 清掉旧版本留在系统数据目录的「说明.md」，避免两份文档并存
    await this.cleanupLegacyReadme()

    this.plugin.refreshExplorerBadges()
    this.plugin.applySystemFolderVisibility()
    this.plugin.refreshWritingStatsViews()
    await this.plugin.activateView(VIEW_TYPE_HOME)

    const extra = moved > 0 ? t('m.ps.movedSystem', { moved, sysRoot }) : ''
    new Notice(t('m.ps.ready', { name: settings.projectName, extra, exampleNote }), 6000)
  }

  /** 手动整理：把分散在系统目录之外的系统数据文件收拢到 systemRoot */
  async organizeSystemFiles(): Promise<number> {
    const settings = this.plugin.data.settings
    const sysRoot = normalizeVaultPath(settings.systemRoot || '')
    if (!sysRoot) {
      new Notice(t('m.ps.noSystemRoot'))
      return 0
    }
    await this.ensureFolder(sysRoot)
    const next: Record<string, string> = {}
    for (const key of SYSTEM_FILE_KEYS) {
      const old = normalizeVaultPath(String(settings[key] ?? ''))
      const base = old.slice(old.lastIndexOf('/') + 1) || `${key}.md`
      next[key] = `${sysRoot}/${base}`
    }
    const moved = await this.moveSystemFiles(next)
    for (const key of SYSTEM_FILE_KEYS) {
      (settings as unknown as Record<string, string>)[key] = next[key]
    }
    await this.plugin.savePluginData()
    this.plugin.refreshExplorerBadges()
    return moved
  }

  /**
   * 生成 / 升级「示例导览.md」（导览 + 使用手册合一的唯一用户文档，位于项目根目录）。
   * force=false：不存在则创建；只升级插件自己生成的旧版本文档，用户手写笔记与最新版一律不动。
   * force=true：强制覆盖（会丢掉用户写在本篇里的批注，由 UI 明确提示）。
   * withGuide=null（默认）：自动检测示例章节是否存在，存在才附上导览段。
   */
  async writeSystemReadme(
    force = false,
    withGuide: boolean | null = null
  ): Promise<'created' | 'updated' | 'skipped'> {
    const settings = this.plugin.data.settings
    const lang = getLanguage()
    const path = systemReadmePath(settings, lang)
    if (!path) {
      new Notice(t('m.ps.noProjectRoot'))
      return 'skipped'
    }
    await this.ensureFolder(path.slice(0, path.lastIndexOf('/')))
    const version =
      (this.plugin as unknown as { manifest?: { version?: string } }).manifest
        ?.version || ''
    // 有示例章节就附上导览段（路径跟随当前配置），否则只写通用手册。
    const hasExample =
      withGuide !== null
        ? withGuide
        : listFilesUnder(this.app, this.plugin.chapterRootPath(), {
            markdownOnly: true
          }).some((f) => /雨夜来客|The Rainy Night Visitor/.test(f.name))
    const guideIntro = hasExample ? guideIntroContent(settings, lang) : ''
    const content = systemReadmeContent(version, guideIntro, lang)
    const existing = this.app.vault.getAbstractFileByPath(path)

    // 界面语言与旧文档语言不同时，把插件自己生成的旧名文档迁移到当前语言文件名；
    // 只迁有 mazi-type 标记或旧导览标题的文件，绝不碰用户手写笔记。
    let otherGuide: TFile | null = null
    if (!(existing instanceof TFile)) {
      const otherPath = systemReadmePath(settings, lang === 'en' ? 'zh' : 'en')
      const candidate = otherPath
        ? this.app.vault.getAbstractFileByPath(otherPath)
        : null
      if (candidate instanceof TFile) {
        let old = ''
        try {
          old = await this.app.vault.read(candidate)
        } catch {
          old = ''
        }
        if (isGeneratedReadme(old) || LEGACY_README_TITLE_RE.test(old)) {
          otherGuide = candidate
        }
      }
    }

    if (existing instanceof TFile) {
      if (!force) {
        let old = ''
        try {
          old = await this.app.vault.read(existing)
        } catch {
          old = ''
        }
        // 旧版本的文档没有 mazi-type 标记，但有固定的导览标题；
        // 把它也识别为插件文档，否则 reset 后重建时它会被当成用户笔记而跳过，
        // 导致合并后的说明永远写不进去。
        const legacyGuide = LEGACY_README_TITLE_RE.test(old)
        if (
          (!isGeneratedReadme(old) && !legacyGuide) ||
          readmeDocVersion(old) >= SYSTEM_README_VERSION
        ) {
          return 'skipped'
        }
      }
      await this.app.vault.modify(existing, content)
      return 'updated'
    }
    if (existing) return 'skipped'
    await this.app.vault.create(path, content)
    if (otherGuide) {
      try {
        await this.app.fileManager.trashFile(otherGuide)
      } catch {
        try {
          await this.app.vault.delete(otherGuide)
        } catch {
          /* 迁移失败不影响新文档 */
        }
      }
    }
    return 'created'
  }

  /**
   * 清理旧版本留在系统数据目录里的「说明.md」（仅删插件自己生成的，绝不碰用户手写笔记）。
   * 合并后唯一文档在项目根目录，旧的这份应移除，避免两份并存造成困惑。
   */
  async cleanupLegacyReadme(): Promise<void> {
    const settings = this.plugin.data.settings
    const sysRoot = normalizeVaultPath(String(settings.systemRoot || ''))
    // 旧手册（系统目录）与早期脚本铺在库根的旧导览，都在合并后成为冗余。
    // 只清理确由插件/脚本生成的文件（有 mazi-type 标记，或带旧导览标题），不碰用户手写笔记。
    const currentPath = systemReadmePath(settings, getLanguage())
    const legacyPaths: string[] = [SYSTEM_README_NAME, SYSTEM_README_NAME_EN]
    if (sysRoot) legacyPaths.push(`${sysRoot}/说明.md`)
    for (const legacy of legacyPaths) {
      const file = this.app.vault.getAbstractFileByPath(legacy)
      if (!(file instanceof TFile)) continue
      let content = ''
      try {
        content = await this.app.vault.read(file)
      } catch {
        continue
      }
      const legacyGuide = LEGACY_README_TITLE_RE.test(content)
      if (!isGeneratedReadme(content) && !legacyGuide) continue
      // 别误删当前语言下刚写好的合并文档（项目根那篇带 mazi-doc-version）
      if (legacy === currentPath && isGeneratedReadme(content)) continue
      try {
        await this.app.fileManager.trashFile(file)
      } catch {
        try {
          await this.app.vault.delete(file)
        } catch {
          /* 清理失败不影响主流程 */
        }
      }
    }
  }

  /** 打开使用说明：即便在文件管理器里隐藏了系统目录，也能从这里进来 */
  async openSystemReadme(): Promise<void> {
    await this.writeSystemReadme(false)
    const path = systemReadmePath(this.plugin.data.settings, getLanguage())
    const file = path ? this.app.vault.getAbstractFileByPath(path) : null
    if (!(file instanceof TFile)) {
      new Notice(t('m.ps.readmeMissing'))
      return
    }
    await this.app.workspace.getLeaf(false).openFile(file)
  }

  /** 生成重置确认所需的真实清单（只读，不删除任何东西） */
  async collectResetSummary(): Promise<ResetSummary> {
    const settings = this.plugin.data.settings
    const paths = resetTargetPaths(settings)
    const snapshotRoot = normalizeVaultPath(settings.snapshotRoot || '')
    const recycleRoot = normalizeVaultPath(settings.recycleBinRoot || '')
    const chapterRoot = this.plugin.chapterRootPath()

    const snap = await this.plugin.chapterStats.get()
    const countUnder = (dir: string): number =>
      dir ? listFilesUnder(this.app, dir).length : 0

    const chapterDir = this.app.vault.getAbstractFileByPath(chapterRoot)
    const volumes =
      chapterDir instanceof TFolder
        ? chapterDir.children.filter((c) => c instanceof TFolder).length
        : 0

    const systemFiles = systemFilePaths(settings).filter((p) =>
      this.app.vault.getAbstractFileByPath(p)
    ).length
    const folders = paths.filter(
      (p) => this.app.vault.getAbstractFileByPath(p) instanceof TFolder
    ).length

    const risky =
      settings.projectMode === 'formal' ||
      snap.words >= 10_000 ||
      snap.chapters >= 20

    return {
      chapters: snap.chapters,
      words: snap.words,
      volumes,
      snapshotFiles: countUnder(snapshotRoot),
      recycleFiles: countUnder(recycleRoot),
      systemFiles,
      folders,
      paths,
      risky
    }
  }

  /**
   * 清空项目：只删白名单路径、走系统回收站（可在操作系统回收站找回），
   * 全程绕过章节删除拦截，避免文件被移回插件回收站「删了又复活」。
   */
  async reset(): Promise<void> {
    const settings = this.plugin.data.settings
    const root = normalizeVaultPath(settings.projectRoot || DEFAULT_PROJECT_ROOT)
    if (!isSafeProjectRoot(root)) {
      throw new Error(t('m.ps.resetInvalidRoot'))
    }
    const targets = resetTargetPaths(settings)
    if (!targets.length) throw new Error(t('m.ps.resetNoTargets'))

    const removed: string[] = []
    await this.plugin.withDeleteBypass(async () => {
      for (const path of targets) {
        const obj = this.app.vault.getAbstractFileByPath(path)
        if (!obj) continue
        await this.app.vault.trash(obj, true)
        removed.push(path)
      }
    })

    // 运行态一并重置，但保留「旧快照已迁移」标记，防止重启后试用数据复活
    this.plugin.data.lastChapterPath = ''
    this.plugin.data.projectStartAuto = ''
    this.plugin.data.positions = {}
    settings.projectInitialized = false
    settings.projectMode = 'trial'
    settings.projectName = t('s.ph.projectName')
    await this.plugin.savePluginData()

    this.plugin.chapterStats.invalidate()
    this.plugin.refreshExplorerBadges()
    this.plugin.refreshWritingStatsViews()

    new Notice(
      t('m.ps.resetDone', { n: removed.length }),
      8000
    )
  }
}
