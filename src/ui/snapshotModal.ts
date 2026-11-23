import { App, Modal, Notice, TFile } from 'obsidian'
import type MaziPlugin from '../main'
import { diffLines, diffStats, diffTruncated } from '../utils/diff'
import type { SnapshotMeta } from '../snapshotStore'

export class SnapshotModal extends Modal {
  private listEl!: HTMLElement
  private diffEl!: HTMLElement
  private selected: SnapshotMeta | null = null

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private file: TFile
  ) {
    super(app)
    this.titleEl.setText(`历史版本 · ${file.basename}`)
  }

  async onOpen(): Promise<void> {
    const { contentEl, modalEl } = this
    contentEl.empty()
    modalEl.style.width = '80vw'
    modalEl.style.maxWidth = '1100px'
    modalEl.style.height = '80vh'
    contentEl.style.cssText = 'display:flex;flex-direction:column;height:100%;gap:10px;'

    // 顶部信息
    const info = contentEl.createDiv()
    info.style.cssText = 'font-size:12px;color:var(--text-muted);'
    info.textContent = `章节路径：${this.file.path}`

    // 主体：左列表 + 右 diff
    const body = contentEl.createDiv()
    body.style.cssText = 'display:flex;flex:1;min-height:0;gap:12px;'

    // 左：快照列表
    const left = body.createDiv()
    left.style.cssText =
      'flex:0 0 280px;display:flex;flex-direction:column;border:1px solid var(--background-modifier-border);border-radius:6px;overflow:hidden;'
    const leftHeader = left.createDiv()
    leftHeader.textContent = '快照列表'
    leftHeader.style.cssText =
      'padding:10px 12px;font-weight:600;font-size:13px;background:var(--background-secondary);border-bottom:1px solid var(--background-modifier-border);'
    this.listEl = left.createDiv()
    this.listEl.style.cssText = 'flex:1;overflow:auto;'

    // 右：diff 视图
    const right = body.createDiv()
    right.style.cssText =
      'flex:1;display:flex;flex-direction:column;border:1px solid var(--background-modifier-border);border-radius:6px;overflow:hidden;'
    const rightHeader = right.createDiv()
    rightHeader.textContent = '与当前版本对比'
    rightHeader.style.cssText =
      'padding:10px 12px;font-weight:600;font-size:13px;background:var(--background-secondary);border-bottom:1px solid var(--background-modifier-border);'
    this.diffEl = right.createDiv()
    this.diffEl.style.cssText = 'flex:1;overflow:auto;font-family:var(--font-monospace);font-size:12px;'

    // 底部按钮
    const footer = contentEl.createDiv()
    footer.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:8px;border-top:1px solid var(--background-modifier-border);'

    const hintEl = footer.createDiv()
    hintEl.style.cssText = 'font-size:12px;color:var(--text-faint);'
    hintEl.textContent = '每章最多保留 20 个快照'

    const btnGroup = footer.createDiv()
    btnGroup.style.cssText = 'display:flex;gap:8px;'

    const deleteBtn = btnGroup.createEl('button', { text: '删除选中' })
    deleteBtn.addEventListener('click', () => void this.onDelete())

    const restoreBtn = btnGroup.createEl('button', { text: '恢复到此版本' })
    restoreBtn.className = 'mod-cta'
    restoreBtn.addEventListener('click', () => void this.onRestore())

    await this.refresh()
  }

  private async refresh(): Promise<void> {
    const store = this.plugin.snapshotStore!
    const list = await store.list(this.file.path)
    this.listEl.empty()

    if (list.length === 0) {
      this.listEl.createDiv({
        text: '暂无快照。修改并保存章节后会自动记录。'
      }).style.cssText = 'padding:20px;text-align:center;color:var(--text-faint);font-size:12px;'
      this.diffEl.empty()
      return
    }

    for (const meta of list) {
      const row = this.listEl.createDiv()
      const isSelected = this.selected?.path === meta.path
      row.style.cssText = `padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--background-modifier-border);font-size:12px;${
        isSelected ? 'background:var(--interactive-accent);color:var(--text-on-accent);' : ''
      }`
      const time = row.createDiv()
      time.textContent = this.formatTime(meta.ts)
      time.style.cssText = 'font-weight:500;'
      const detail = row.createDiv()
      detail.textContent = `${meta.size} 字节`
      detail.style.cssText = 'font-size:11px;opacity:0.7;margin-top:2px;'

      row.addEventListener('click', () => {
        this.selected = meta
        void this.refresh()
        void this.renderDiff(meta)
      })
    }

    // 默认选中第一个
    if (!this.selected && list.length > 0) {
      this.selected = list[0]
      await this.renderDiff(list[0])
    }
  }

  private async renderDiff(meta: SnapshotMeta): Promise<void> {
    this.diffEl.empty()
    const store = this.plugin.snapshotStore!
    const [oldText, newText] = await Promise.all([
      store.read(meta.path),
      this.app.vault.read(this.file)
    ])

    if (oldText === newText) {
      this.diffEl.createDiv({
        text: '✓ 与当前版本完全一致'
      }).style.cssText = 'padding:20px;text-align:center;color:var(--text-success);'
      return
    }

    const diff = diffLines(oldText, newText)
    const { added, removed } = diffStats(diff)

    const summary = this.diffEl.createDiv()
    summary.style.cssText =
      'padding:8px 12px;background:var(--background-secondary);font-size:11px;color:var(--text-muted);border-bottom:1px solid var(--background-modifier-border);'
    const addedEl = summary.createEl('span', { text: `+${added} 行` })
    addedEl.style.color = 'var(--text-success)'
    summary.createEl('span', { text: ' · ' })
    const removedEl = summary.createEl('span', { text: `-${removed} 行` })
    removedEl.style.color = 'var(--text-error)'

    // 超大差异已退化为整段替换，逐行对比没有意义，明确提示用户
    if (diffTruncated(oldText, newText)) {
      const notice = this.diffEl.createDiv({
        text: '⚠️ 两个版本差异过大，为保证响应速度仅显示统计，未逐行比对。'
      })
      notice.style.cssText =
        'padding:10px 12px;background:var(--background-modifier-warning);color:var(--text-warning);font-size:12px;'
      return
    }

    const linesEl = this.diffEl.createDiv()
    linesEl.style.cssText = 'padding:4px 0;'

    for (const line of diff) {
      const row = linesEl.createDiv()
      row.style.cssText =
        'padding:1px 12px;white-space:pre-wrap;word-break:break-all;line-height:1.5;'
      if (line.op === 'add') {
        row.style.background = 'rgba(46,160,67,0.15)'
        row.style.color = 'var(--text-success)'
        row.textContent = `+ ${line.text}`
      } else if (line.op === 'del') {
        row.style.background = 'rgba(248,81,73,0.12)'
        row.style.color = 'var(--text-error)'
        row.textContent = `- ${line.text}`
      } else {
        row.style.color = 'var(--text-faint)'
        row.textContent = `  ${line.text}`
      }
    }
  }

  private async onDelete(): Promise<void> {
    if (!this.selected) {
      new Notice('请先选中一个快照')
      return
    }
    const ok = confirm(`确定删除 ${this.formatTime(this.selected.ts)} 的快照吗？`)
    if (!ok) return
    await this.plugin.snapshotStore!.remove(this.selected.path)
    new Notice('已删除')
    this.selected = null
    this.diffEl.empty()
    await this.refresh()
  }

  private async onRestore(): Promise<void> {
    if (!this.selected) {
      new Notice('请先选中一个快照')
      return
    }
    const ok = confirm(
      `确定恢复到 ${this.formatTime(this.selected.ts)} 的版本吗？\n\n当前内容会被覆盖。建议先保存当前版本（再点一次快照）。`
    )
    if (!ok) return
    // 恢复前给当前版本打一次快照（保险）
    await this.plugin.snapshotStore!.snapshot(this.file)
    await this.plugin.snapshotStore!.restore(this.file, this.selected.path)
    new Notice('已恢复')
    this.close()
  }

  private formatTime(ts: number): string {
    const d = new Date(ts)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
