import { App, Modal, Notice, TFile } from 'obsidian'
import type MaziPlugin from '../main'
import type { ChapterMeta } from '../chapterMetaStore'
import {
  applyLinks,
  buildLiteralMap,
  scanChapter,
  splitFrontmatter,
  type ChapterLinkScan,
  type LinkOccurrence,
  type LinkTarget
} from '../utils/linkScanner'

const KIND_LABELS: Record<LinkTarget['kind'], string> = {
  character: '角色',
  scene: '场景',
  item: '物品',
  dictionary: '词条'
}

/** 扫描正文，把已登记的主名/别称批量转成链接 */
export class LinkScanModal extends Modal {
  private scans: ChapterLinkScan[] = []
  private metaByPath = new Map<string, ChapterMeta>()
  private selected = new Set<string>()
  private bodyEl!: HTMLElement
  private summaryEl!: HTMLElement
  private convertBtn!: HTMLButtonElement

  constructor(app: App, private plugin: MaziPlugin) {
    super(app)
  }

  async onOpen(): Promise<void> {
    const { contentEl, titleEl } = this
    titleEl.setText('🔍 扫描并转链接')
    contentEl.empty()
    contentEl.style.width = 'min(680px, 92vw)'
    contentEl.style.maxWidth = '100%'

    const hint = contentEl.createDiv({
      text: '只匹配已建立的角色、场景、物品、词条的主名和别称。转换后正文会写成链接，之后修改文档名会自动同步。'
    })
    hint.style.cssText =
      'margin-bottom:12px;color:var(--text-muted);font-size:12px;line-height:1.6;'

    const alwaysUpdateLinks = (this.app.vault as any).getConfig?.(
      'alwaysUpdateLinks'
    )
    if (alwaysUpdateLinks === false) {
      const warn = contentEl.createDiv({
        text: '⚠ Obsidian 的「自动更新内部链接」未开启。转成链接后，修改文件名不会自动同步正文，请先到 设置 → 文件与链接 里打开。'
      })
      warn.style.cssText =
        'margin-bottom:12px;padding:10px 12px;background:rgba(230,170,80,0.12);border:1px solid rgba(230,170,80,0.35);border-radius:6px;font-size:12px;line-height:1.6;'
    }

    const loading = contentEl.createDiv({ text: '正在扫描全部章节…' })
    loading.style.cssText =
      'padding:20px;text-align:center;color:var(--text-muted);font-size:13px;'

    this.bodyEl = contentEl.createDiv()
    this.bodyEl.style.cssText =
      'max-height:52vh;overflow-y:auto;margin-top:8px;padding-right:4px;'

    const footer = contentEl.createDiv()
    footer.style.cssText =
      'display:flex;align-items:center;gap:8px;margin-top:14px;border-top:1px solid var(--background-modifier-border);padding-top:12px;'
    this.summaryEl = footer.createDiv()
    this.summaryEl.style.cssText =
      'flex:1;font-size:12px;color:var(--text-muted);'

    const cancel = footer.createEl('button', { text: '取消' })
    cancel.addEventListener('click', () => this.close())

    this.convertBtn = footer.createEl('button', {
      text: '转换并写入',
      cls: 'mod-cta'
    })
    this.convertBtn.disabled = true
    this.convertBtn.addEventListener('click', () => {
      void this.convert()
    })

    try {
      await this.scanAll()
      loading.remove()
      this.render()
    } catch (err) {
      loading.setText(`扫描失败：${(err as Error).message}`)
    }
  }

  private async scanAll(): Promise<void> {
    const metas = await this.plugin.chapterMetaStore.scan()
    this.metaByPath = new Map(metas.map((meta) => [meta.file.path, meta]))

    const targets = await this.collectTargets()
    const literalMap = buildLiteralMap(targets)

    for (const meta of metas) {
      let raw = ''
      try {
        raw = await this.app.vault.read(meta.file)
      } catch {
        continue
      }
      const { body } = splitFrontmatter(raw)
      const scan = scanChapter(meta.file, meta.chapter, body, literalMap)
      if (scan.occurrences.length === 0) continue

      this.scans.push(scan)
      for (const occurrence of scan.occurrences) {
        if (occurrence.confident) {
          this.selected.add(this.keyOf(scan.file.path, occurrence))
        }
      }
    }
  }

  private async collectTargets(): Promise<LinkTarget[]> {
    const targets: LinkTarget[] = []

    const add = (
      kind: LinkTarget['kind'],
      name: string,
      fileBase: string,
      aliases: string[]
    ) => {
      const main = (name || '').trim()
      if (main.length < 2) return
      targets.push({
        kind,
        name: main,
        literal: main,
        insert: this.buildLink(fileBase, main)
      })
      for (const raw of aliases || []) {
        const alias = raw.trim()
        if (alias.length < 2 || alias === main) continue
        targets.push({
          kind,
          name: main,
          literal: alias,
          insert: this.buildLink(fileBase, alias)
        })
      }
    }

    for (const character of this.plugin.store.list()) {
      add('character', character.name, character.file.basename, character.aliases)
    }
    for (const scene of await this.plugin.sceneStore.scan()) {
      add('scene', scene.name, scene.file.basename, scene.aliases)
    }
    for (const item of await this.plugin.itemStore.scan()) {
      add('item', item.name, item.file.basename, item.aliases)
    }
    for (const entry of await this.plugin.dictionaryStore.scan()) {
      add('dictionary', entry.name, entry.file.basename, entry.aliases)
    }

    return targets
  }

  private buildLink(fileBase: string, display: string): string {
    return fileBase === display ? `[[${fileBase}]]` : `[[${fileBase}|${display}]]`
  }

  private keyOf(path: string, occurrence: LinkOccurrence): string {
    const target = occurrence.target
    return `${path}|${target.kind}|${target.name}|${target.literal}`
  }

  private render(): void {
    this.bodyEl.empty()

    if (this.scans.length === 0) {
      const empty = this.bodyEl.createDiv({
        text: '没有发现可转换的名称。请先建立角色/场景/物品卡片，或在卡片里登记别称。'
      })
      empty.style.cssText =
        'padding:24px;background:var(--background-secondary);border-radius:6px;color:var(--text-muted);font-size:13px;line-height:1.6;'
      this.updateSummary()
      return
    }

    for (const scan of this.scans) {
      const group = this.bodyEl.createDiv()
      group.style.cssText =
        'margin-bottom:10px;border:1px solid var(--background-modifier-border);border-radius:6px;overflow:hidden;'

      const header = group.createDiv()
      header.style.cssText =
        'display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--background-secondary);'

      const chapterBox = header.createEl('input', { type: 'checkbox' })
      const chapterKeys = scan.occurrences.map((occurrence) =>
        this.keyOf(scan.file.path, occurrence)
      )
      chapterBox.checked = chapterKeys.every((key) => this.selected.has(key))
      chapterBox.addEventListener('change', () => {
        if (chapterBox.checked) {
          chapterKeys.forEach((key) => this.selected.add(key))
        } else {
          chapterKeys.forEach((key) => this.selected.delete(key))
        }
        this.render()
      })

      const chapterName = header.createDiv({ text: scan.chapter })
      chapterName.style.cssText =
        'flex:1;min-width:0;font-size:13px;font-weight:600;overflow-wrap:anywhere;'

      const count = header.createDiv({
        text: `${scan.occurrences.length} 个名称`
      })
      count.style.cssText = 'font-size:11px;color:var(--text-muted);'

      for (const occurrence of scan.occurrences) {
        this.renderOccurrence(group, scan.file, occurrence)
      }
    }

    this.updateSummary()
  }

  private renderOccurrence(
    parent: HTMLElement,
    file: TFile,
    occurrence: LinkOccurrence
  ): void {
    const row = parent.createDiv()
    row.style.cssText =
      'display:flex;align-items:flex-start;gap:8px;padding:7px 10px;border-top:1px solid var(--background-modifier-border);'

    const key = this.keyOf(file.path, occurrence)
    const box = row.createEl('input', { type: 'checkbox' })
    box.checked = this.selected.has(key)
    box.addEventListener('change', () => {
      if (box.checked) this.selected.add(key)
      else this.selected.delete(key)
      this.updateSummary()
    })

    const main = row.createDiv()
    main.style.cssText = 'flex:1;min-width:0;'

    const line = main.createDiv()
    line.style.cssText = 'font-size:13px;line-height:1.5;'

    const target = occurrence.target
    const nameText =
      target.literal === target.name
        ? target.name
        : `${target.literal} → ${target.name}`
    line.createSpan({ text: nameText })

    const tag = line.createSpan({
      text: ` ${KIND_LABELS[target.kind]}`
    })
    tag.style.cssText =
      'margin-left:6px;font-size:10px;color:var(--text-faint);border:1px solid var(--background-modifier-border);border-radius:3px;padding:0 3px;'

    const times = line.createSpan({ text: `  ${occurrence.count} 次` })
    times.style.cssText = 'margin-left:4px;font-size:11px;color:var(--text-muted);'

    if (occurrence.samples.length > 0) {
      const sample = main.createDiv({ text: occurrence.samples[0] })
      sample.style.cssText =
        'font-size:11px;color:var(--text-faint);margin-top:2px;overflow-wrap:anywhere;'
    }
  }

  private updateSummary(): void {
    const chapterCount = new Set(
      [...this.selected].map((key) => key.split('|')[0])
    ).size
    this.summaryEl.setText(
      `已选 ${this.selected.size} 处，涉及 ${chapterCount} 章`
    )
    this.convertBtn.disabled = this.selected.size === 0
  }

  private async convert(): Promise<void> {
    const byChapter = new Map<string, { scan: ChapterLinkScan; selected: LinkTarget[] }>()
    for (const scan of this.scans) {
      const picked = scan.occurrences
        .filter((occurrence) =>
          this.selected.has(this.keyOf(scan.file.path, occurrence))
        )
        .map((occurrence) => occurrence.target)
      if (picked.length > 0) {
        byChapter.set(scan.file.path, { scan, selected: picked })
      }
    }

    if (byChapter.size === 0) {
      new Notice('请先勾选要转换的名称')
      return
    }

    this.convertBtn.disabled = true
    this.convertBtn.setText('正在转换…')
    let replacedTotal = 0
    let chapterCount = 0

    for (const { scan, selected } of byChapter.values()) {
      try {
        await this.plugin.snapshotStore.snapshot(scan.file)
        const raw = await this.app.vault.read(scan.file)
        const { frontmatter, body } = splitFrontmatter(raw)
        const result = applyLinks(body, selected)
        if (result.replaced > 0) {
          await this.app.vault.modify(scan.file, frontmatter + result.body)
          replacedTotal += result.replaced
          chapterCount += 1
        }

        const meta = this.metaByPath.get(scan.file.path)
        if (meta) {
          const characters = this.unionNames(
            meta.characters,
            selected.filter((item) => item.kind === 'character')
          )
          const scenes = this.unionNames(
            meta.scenes,
            selected.filter((item) => item.kind === 'scene')
          )
          const items = this.unionNames(
            meta.items,
            selected.filter((item) => item.kind === 'item')
          )
          if (
            characters.length !== meta.characters.length ||
            scenes.length !== meta.scenes.length ||
            items.length !== meta.items.length
          ) {
            await this.plugin.chapterMetaStore.writeMeta(scan.file, {
              characters,
              scenes,
              items,
              pov: meta.pov
            })
          }
        }
      } catch (err) {
        new Notice(
          `「${scan.chapter}」转换失败：${(err as Error).message}`
        )
      }
    }

    new Notice(
      `已转换 ${replacedTotal} 处，涉及 ${chapterCount} 章。写入前已保存快照。`
    )
    this.plugin.refreshViews()
    this.close()
  }

  private unionNames(existing: string[], targets: LinkTarget[]): string[] {
    const result = [...existing]
    for (const target of targets) {
      if (!result.includes(target.name)) result.push(target.name)
    }
    return result
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
