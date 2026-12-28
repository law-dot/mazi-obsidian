import { App, Modal, Notice, TFile } from 'obsidian'
import { t } from '../i18n'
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
  character: t('ui.linkScan.character'),
  scene: t('ui.linkScan.scene'),
  item: t('ui.linkScan.item'),
  dictionary: t('ui.linkScan.dictionary')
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
    titleEl.setText(t('ui.linkScan.title'))
    contentEl.empty()
    contentEl.setCssProps({ '--mazi-width': 'min(680px, 92vw)' })
    contentEl.addClass('mazi-v-width')
    contentEl.setCssProps({ '--mazi-max-width': '100%' })
    contentEl.addClass('mazi-v-max-width')

    const hint = contentEl.createDiv({
      text: t('ui.linkScan.intro')
    })
    hint.setCssProps({ '--mazi-margin-bottom': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '12px', '--mazi-line-height': '1.6' })
    hint.addClass('mazi-v-margin-bottom', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-line-height')

    const alwaysUpdateLinks = (this.app.vault as any).getConfig?.(
      'alwaysUpdateLinks'
    )
    if (alwaysUpdateLinks === false) {
      const warn = contentEl.createDiv({
        text: t('ui.linkScan.autoLinksOff')
      })
      warn.setCssProps({ '--mazi-margin-bottom': '12px', '--mazi-padding': '10px 12px', '--mazi-background': 'rgba(230,170,80,0.12)', '--mazi-border': '1px solid rgba(230,170,80,0.35)', '--mazi-border-radius': '6px', '--mazi-font-size': '12px', '--mazi-line-height': '1.6' })
      warn.addClass('mazi-v-margin-bottom', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-font-size', 'mazi-v-line-height')
    }

    const loading = contentEl.createDiv({ text: t('ui.linkScan.scanning') })
    loading.setCssProps({ '--mazi-padding': '20px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px' })
    loading.addClass('mazi-v-padding', 'mazi-v-text-align', 'mazi-v-color', 'mazi-v-font-size')

    this.bodyEl = contentEl.createDiv()
    this.bodyEl.setCssProps({ '--mazi-max-height': '52vh', '--mazi-overflow-y': 'auto', '--mazi-margin-top': '8px', '--mazi-padding-right': '4px' })
    this.bodyEl.addClass('mazi-v-max-height', 'mazi-v-overflow-y', 'mazi-v-margin-top', 'mazi-v-padding-right')

    const footer = contentEl.createDiv()
    footer.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-margin-top': '14px', '--mazi-border-top': '1px solid var(--background-modifier-border)', '--mazi-padding-top': '12px' })
    footer.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin-top', 'mazi-v-border-top', 'mazi-v-padding-top')
    this.summaryEl = footer.createDiv()
    this.summaryEl.setCssProps({ '--mazi-flex': '1', '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)' })
    this.summaryEl.addClass('mazi-v-flex', 'mazi-v-font-size', 'mazi-v-color')

    const cancel = footer.createEl('button', { text: t('common.cancel') })
    cancel.addEventListener('click', () => this.close())

    this.convertBtn = footer.createEl('button', {
      text: t('ui.linkScan.convert'),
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
      loading.setText(t('ui.linkScan.scanFailed', { msg: (err as Error).message }))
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
        text: t('ui.linkScan.noNames')
      })
      empty.setCssProps({ '--mazi-padding': '24px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px', '--mazi-line-height': '1.6' })
      empty.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-line-height')
      this.updateSummary()
      return
    }

    for (const scan of this.scans) {
      const group = this.bodyEl.createDiv()
      group.setCssProps({ '--mazi-margin-bottom': '10px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '6px', '--mazi-overflow': 'hidden' })
      group.addClass('mazi-v-margin-bottom', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-overflow')

      const header = group.createDiv()
      header.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-padding': '8px 10px', '--mazi-background': 'var(--background-secondary)' })
      header.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-background')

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
      chapterName.setCssProps({ '--mazi-flex': '1', '--mazi-min-width': '0', '--mazi-font-size': '13px', '--mazi-font-weight': '600', '--mazi-overflow-wrap': 'anywhere' })
      chapterName.addClass('mazi-v-flex', 'mazi-v-min-width', 'mazi-v-font-size', 'mazi-v-font-weight', 'mazi-v-overflow-wrap')

      const count = header.createDiv({
        text: t('ui.linkScan.names', { n: scan.occurrences.length })
      })
      count.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)' })
      count.addClass('mazi-v-font-size', 'mazi-v-color')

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
    row.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'flex-start', '--mazi-gap': '8px', '--mazi-padding': '7px 10px', '--mazi-border-top': '1px solid var(--background-modifier-border)' })
    row.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-top')

    const key = this.keyOf(file.path, occurrence)
    const box = row.createEl('input', { type: 'checkbox' })
    box.checked = this.selected.has(key)
    box.addEventListener('change', () => {
      if (box.checked) this.selected.add(key)
      else this.selected.delete(key)
      this.updateSummary()
    })

    const main = row.createDiv()
    main.setCssProps({ '--mazi-flex': '1', '--mazi-min-width': '0' })
    main.addClass('mazi-v-flex', 'mazi-v-min-width')

    const line = main.createDiv()
    line.setCssProps({ '--mazi-font-size': '13px', '--mazi-line-height': '1.5' })
    line.addClass('mazi-v-font-size', 'mazi-v-line-height')

    const target = occurrence.target
    const nameText =
      target.literal === target.name
        ? target.name
        : `${target.literal} → ${target.name}`
    line.createSpan({ text: nameText })

    const tag = line.createSpan({
      text: ` ${KIND_LABELS[target.kind]}`
    })
    tag.setCssProps({ '--mazi-margin-left': '6px', '--mazi-font-size': '10px', '--mazi-color': 'var(--text-faint)', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-radius': '3px', '--mazi-padding': '0 3px' })
    tag.addClass('mazi-v-margin-left', 'mazi-v-font-size', 'mazi-v-color', 'mazi-v-border', 'mazi-v-border-radius', 'mazi-v-padding')

    const times = line.createSpan({ text: t('ui.linkScan.times', { n: occurrence.count }) })
    times.setCssProps({ '--mazi-margin-left': '4px', '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)' })
    times.addClass('mazi-v-margin-left', 'mazi-v-font-size', 'mazi-v-color')

    if (occurrence.samples.length > 0) {
      const sample = main.createDiv({ text: occurrence.samples[0] })
      sample.setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '2px', '--mazi-overflow-wrap': 'anywhere' })
      sample.addClass('mazi-v-font-size', 'mazi-v-color', 'mazi-v-margin-top', 'mazi-v-overflow-wrap')
    }
  }

  private updateSummary(): void {
    const chapterCount = new Set(
      [...this.selected].map((key) => key.split('|')[0])
    ).size
    this.summaryEl.setText(
      t('ui.linkScan.selected', { n: this.selected.size, chapters: chapterCount })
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
      new Notice(t('ui.linkScan.selectFirst'))
      return
    }

    this.convertBtn.disabled = true
    this.convertBtn.setText(t('ui.linkScan.converting'))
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
          t('ui.linkScan.chapterFailed', { chapter: scan.chapter, msg: (err as Error).message })
        )
      }
    }

    new Notice(
      t('ui.linkScan.done', { n: replacedTotal, chapters: chapterCount })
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
