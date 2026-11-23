import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { Issue, Severity } from '../consistencyChecker'

export const VIEW_TYPE_CONSISTENCY = 'mazi-consistency-view'

const SEVERITY_LABEL: Record<Severity, string> = {
  error: '🔴 错误',
  warning: '🟡 警告',
  info: '🔵 提示'
}

export class ConsistencyView extends ItemView {
  private plugin: MaziPlugin
  private bodyEl!: HTMLElement
  private statusEl!: HTMLElement
  private lastScanTime: number | null = null
  private scanning = false

  constructor(leaf: WorkspaceLeaf, plugin: MaziPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  getViewType(): string {
    return VIEW_TYPE_CONSISTENCY
  }
  getDisplayText(): string {
    return '一致性检查'
  }
  getIcon(): string {
    return 'shield-alert'
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement
    root.empty()
    ;(root.parentElement as HTMLElement).style.cssText =
      'display:flex;flex-direction:column;height:100%;'
    root.style.cssText = 'display:flex;flex-direction:column;height:100%;padding:0;'

    // 工具栏
    const toolbar = root.createDiv()
    toolbar.style.cssText =
      'display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);'

    const title = toolbar.createDiv()
    title.textContent = '🛡 一致性检查'
    title.style.cssText = 'font-weight:600;font-size:15px;flex:1;'

    this.statusEl = toolbar.createDiv()
    this.statusEl.style.cssText = 'font-size:12px;color:var(--text-muted);'

    const scanBtn = toolbar.createEl('button', { text: '↻ 重新扫描' })
    scanBtn.className = 'mod-cta'
    scanBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
    scanBtn.addEventListener('click', () => void this.runScan())

    // 主体
    this.bodyEl = root.createDiv()
    this.bodyEl.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:12px;'

    await this.runScan()
  }

  async onClose(): Promise<void> {}

  private async runScan(): Promise<void> {
    if (this.scanning) return
    this.scanning = true
    this.bodyEl.empty()
    this.bodyEl.createDiv({ text: '扫描中...' }).style.cssText =
      'padding:24px;text-align:center;color:var(--text-muted);'
    this.statusEl.textContent = '扫描中...'

    try {
      const checker = new (await import('../consistencyChecker')).ConsistencyChecker(
        this.app,
        this.plugin
      )
      const issues = await checker.scan()
      this.lastScanTime = Date.now()
      this.renderIssues(issues)
    } catch (err) {
      this.bodyEl.empty()
      this.bodyEl.createDiv({
        text: `扫描失败：${(err as Error).message}`
      }).style.cssText = 'padding:24px;color:var(--text-error);'
      console.error('[mazi] 一致性检查失败', err)
    } finally {
      this.scanning = false
    }
  }

  private renderIssues(issues: Issue[]): void {
    this.bodyEl.empty()

    // 统计
    const errCount = issues.filter((i) => i.severity === 'error').length
    const warnCount = issues.filter((i) => i.severity === 'warning').length
    const infoCount = issues.filter((i) => i.severity === 'info').length
    const timeStr = this.lastScanTime
      ? new Date(this.lastScanTime).toLocaleTimeString('zh-CN')
      : ''
    this.statusEl.textContent = `${errCount} 错误 · ${warnCount} 警告 · ${infoCount} 提示 · ${timeStr}`

    if (issues.length === 0) {
      this.bodyEl.createDiv({
        text: '✓ 未发现问题，所有数据一致性良好。'
      }).style.cssText =
        'padding:24px;text-align:center;color:var(--text-success);font-size:14px;'
      return
    }

    // 按类型分组
    const byType = new Map<string, Issue[]>()
    for (const issue of issues) {
      if (!byType.has(issue.type)) byType.set(issue.type, [])
      byType.get(issue.type)!.push(issue)
    }

    // 类型排序：error 优先
    const sortedTypes = Array.from(byType.entries()).sort((a, b) => {
      const sevA = this.maxSeverity(a[1])
      const sevB = this.maxSeverity(b[1])
      return this.severityWeight(sevB) - this.severityWeight(sevA)
    })

    for (const [type, group] of sortedTypes) {
      const sev = this.maxSeverity(group)
      const section = this.bodyEl.createDiv()
      section.style.cssText = 'margin-bottom:18px;'

      const header = section.createDiv()
      header.style.cssText =
        'display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--background-secondary);border-radius:6px 6px 0 0;font-weight:600;font-size:13px;border:1px solid var(--background-modifier-border);'

      const sevLabel = header.createEl('span', { text: SEVERITY_LABEL[sev] })
      sevLabel.style.fontSize = '12px'
      header.createEl('span', { text: type }).style.flex = '1'
      header.createEl('span', {
        text: `${group.length} 项`
      }).style.cssText = 'font-size:11px;color:var(--text-muted);font-weight:400;'

      const list = section.createDiv()
      list.style.cssText =
        'border:1px solid var(--background-modifier-border);border-top:none;border-radius:0 0 6px 6px;overflow:hidden;'

      for (const issue of group) {
        const row = list.createDiv()
        row.style.cssText =
          'padding:10px 12px;border-bottom:1px solid var(--background-modifier-border);font-size:13px;display:flex;align-items:center;gap:8px;'
        if (issue.filePath) {
          row.style.cursor = 'pointer'
          row.addEventListener('mouseenter', () => {
            row.style.background = 'var(--background-modifier-hover)'
          })
          row.addEventListener('mouseleave', () => {
            row.style.background = ''
          })
          row.addEventListener('click', () => void this.openFile(issue.filePath!))
        }

        const text = row.createDiv()
        text.style.flex = '1'
        text.createDiv({ text: issue.message })
        if (issue.detail) {
          text.createDiv({ text: issue.detail }).style.cssText =
            'font-size:11px;color:var(--text-faint);margin-top:2px;'
        }

        if (issue.filePath) {
          const arrow = row.createDiv({ text: '→' })
          arrow.style.cssText = 'color:var(--text-faint);font-size:12px;'
        }
      }
      // 移除最后一条的 border
      const rows = list.querySelectorAll(':scope > div')
      if (rows.length > 0) {
        (rows[rows.length - 1] as HTMLElement).style.borderBottom = 'none'
      }
    }
  }

  private async openFile(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) {
      new Notice(`文件不存在：${path}`)
      return
    }
    await this.app.workspace.getLeaf(true).openFile(file)
  }

  private maxSeverity(issues: Issue[]): Severity {
    if (issues.some((i) => i.severity === 'error')) return 'error'
    if (issues.some((i) => i.severity === 'warning')) return 'warning'
    return 'info'
  }

  private severityWeight(s: Severity): number {
    return s === 'error' ? 3 : s === 'warning' ? 2 : 1
  }
}
