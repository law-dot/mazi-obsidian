import { Notice, TFile } from 'obsidian'
import type MaziPlugin from '../main'
import { t } from '../i18n'
import { isVolumeOutlinePath } from './volumeOutline'

/**
 * 底部状态栏「本章上下文」常驻条。
 * 写作时无需切到首页，就能就近看到当前章节登记的角色 / 场景 / 物品 / POV，
 * 点一下直接打开对应笔记。只用标准 Obsidian API，不碰编辑器底层。
 */
export class WritingContextBar {
  private el: HTMLElement
  private timer: number | null = null

  constructor(private plugin: MaziPlugin) {
    this.el = plugin.addStatusBarItem()
    this.el.addClass('mazi-context-bar')
  }

  /** 开关状态：未初始化项目 / 显式关闭时隐藏 */
  private enabled(): boolean {
    const s = this.plugin.data.settings
    return s.writingContextBar !== false && s.projectInitialized === true
  }

  /** 供 main.ts 在 file-open / active-leaf-change / 元数据变更时调用 */
  schedule(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      this.timer = null
      void this.update()
    }, 180)
  }

  async update(): Promise<void> {
    if (!this.enabled()) {
      this.el.setCssProps({ '--mazi-display': 'none' })
      this.el.addClass('mazi-v-display')
      return
    }

    const file = this.currentChapterFile()
    if (!file) {
      this.renderIdle()
      return
    }

    const fm =
      this.plugin.app.metadataCache.getFileCache(file)?.frontmatter || {}
    const read = (zh: string, en: string): string[] => {
      const v = fm[zh] ?? fm[en]
      if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean)
      if (typeof v === 'string' && v.trim())
        return v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
      return []
    }
    const characters = read('出场角色', 'characters')
    const scenes = read('涉及场景', 'scenes')
    const items = read('涉及物品', 'items')
    const pov = String(fm['视角'] ?? fm['pov'] ?? '').trim()

    this.render(file.basename, { characters, scenes, items, pov })
  }

  /** 当前章节：光标所在文件在章节根下则用之，否则退回最近章节 */
  private currentChapterFile(): TFile | null {
    const app = this.plugin.app
    const root = this.plugin.chapterRootPath()
    const active = app.workspace.getActiveFile()
    if (
      active &&
      active.extension === 'md' &&
      active.path.startsWith(`${root}/`) &&
      !isVolumeOutlinePath(active.path, root)
    ) {
      return active
    }
    const last = this.plugin.data.lastChapterPath
    if (last) {
      const f = app.vault.getAbstractFileByPath(last)
      if (f instanceof TFile) return f
    }
    return null
  }

  private renderIdle(): void {
    this.el.empty()
    this.el.removeClass('mazi-v-display')
    this.el.createSpan({
      cls: 'mazi-context-idle',
      text: t('m.ctx.idle')
    })
  }

  private render(
    chapterName: string,
    data: {
      characters: string[]
      scenes: string[]
      items: string[]
      pov: string
    }
  ): void {
    this.el.empty()
    this.el.removeClass('mazi-v-display')
    this.el.createSpan({ cls: 'mazi-context-label', text: t('m.ctx.label') })

    const any =
      data.characters.length ||
      data.scenes.length ||
      data.items.length ||
      data.pov
    if (!any) {
      this.el.createSpan({
        cls: 'mazi-context-empty',
        text: t('m.ctx.empty', { name: chapterName })
      })
      return
    }

    if (data.pov) this.chip('👁', data.pov, 'character')
    for (const name of data.characters) this.chip('👤', name, 'character')
    for (const name of data.scenes) this.chip('🏞', name, 'scene')
    for (const name of data.items) this.chip('💎', name, 'item')
  }

  private chip(
    icon: string,
    name: string,
    kind: 'character' | 'scene' | 'item'
  ): void {
    const chip = this.el.createEl('button', {
      cls: `mazi-context-chip mazi-context-${kind}`,
      attr: { type: 'button' }
    })
    chip.createSpan({ cls: 'mazi-context-chip-icon', text: icon })
    chip.createSpan({ text: name })
    chip.title = t('m.ctx.openNote', { name })
    chip.addEventListener('click', (ev) => {
      ev.preventDefault()
      void this.openEntity(name, kind)
    })
  }

  private async openEntity(
    name: string,
    kind: 'character' | 'scene' | 'item'
  ): Promise<void> {
    const p = this.plugin
    let file: TFile | undefined

    if (kind === 'character') {
      file = p.store.list().find((c) => c.name === name)?.file
    } else if (kind === 'scene') {
      file = (await p.sceneStore.scan()).find((e) => e.name === name)?.file
    } else if (kind === 'item') {
      file = (await p.itemStore.scan()).find((e) => e.name === name)?.file
    }

    if (file) {
      void p.app.workspace.getLeaf(false).openFile(file)
      return
    }
    // 角色退而求其次打开卡片；其余给轻提示
    if (kind === 'character') {
      const c = p.store.list().find((x) => x.name === name)
      if (c) {
        p.openCharacter(c)
        return
      }
    }
    new Notice(t('m.ctx.notFound', { name }))
  }

  destroy(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    this.el.remove()
  }
}
