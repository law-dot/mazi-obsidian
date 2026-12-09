import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import type MaziPlugin from '../main'
import type { Issue, Severity } from '../consistencyChecker'
import {
  aiReportFolder, ensureFolder, reportFileName
} from '../utils/aiPaths'
import { analyzeConsistency } from '../aiConsistencyAnalyzer'
import { listFilesUnder } from '../utils/vaultScope'
import type { AiClientConfig } from '../aiClient'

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
  /** 最近一次确定性检查结果（作为 AI 分析的背景，避免重复报） */
  private deterministicIssues: Issue[] = []
  /** 最近一次 AI 语义分析结果 */
  private aiIssues: Issue[] | null = null
  private aiAnalyzing = false
  private aiBtn: HTMLButtonElement | null = null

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

    // v1.7.0：AI 语义分析按钮（与确定性检查分开）
    this.aiBtn = toolbar.createEl('button', { text: '✦ AI 分析' })
    this.aiBtn.style.cssText = 'padding:4px 12px;font-size:13px;'
    this.aiBtn.title =
      '调用 AI 检查前后矛盾、POV 跳变、伏笔未收等语义问题（只读，报告存入 AI数据/分析报告/）'
    this.aiBtn.addEventListener('click', () => void this.runAiAnalysis())

    // 主体
    this.bodyEl = root.createDiv()
    this.bodyEl.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:12px;'

    await this.runScan()
  }

  async onClose(): Promise<void> {}

  private setBusy(busy: boolean): void {
    this.scanning = busy
    if (this.aiBtn) this.aiBtn.disabled = busy || this.aiAnalyzing
  }

  private async runScan(): Promise<void> {
    if (this.scanning || this.aiAnalyzing) return
    this.setBusy(true)
    this.bodyEl.empty()
    this.bodyEl.createDiv({ text: '扫描中...' }).style.cssText =
      'padding:24px;text-align:center;color:var(--text-muted);'
    this.statusEl.textContent = '扫描中...'

    try {
      const { ConsistencyChecker } = await import('../consistencyChecker')
      const checker = new ConsistencyChecker(this.app, this.plugin)
      const issues = await checker.scan()
      this.lastScanTime = Date.now()
      this.deterministicIssues = issues
      this.aiIssues = null
      this.render()
    } catch (err) {
      this.bodyEl.empty()
      this.bodyEl.createDiv({
        text: `扫描失败：${(err as Error).message}`
      }).style.cssText = 'padding:24px;color:var(--text-error);'
      console.error('[mazi] 一致性检查失败', err)
    } finally {
      this.setBusy(false)
    }
  }

  /** v1.7.0：AI 语义分析（只读，结果留痕到 AI数据/分析报告/） */
  private async runAiAnalysis(): Promise<void> {
    if (this.aiAnalyzing || this.scanning) return
    const s = this.plugin.data.settings
    if (!s.aiEnabled) {
      new Notice('请先在设置里启用 AI 接入并配置好模型')
      return
    }
    if (!s.aiBaseUrl.trim() || !s.aiModel.trim()) {
      new Notice('请先填写 AI 接口地址与模型名')
      return
    }
    const key = this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
    if (!key) {
      new Notice('请先填写 AI API Key')
      return
    }

    this.aiAnalyzing = true
    if (this.aiBtn) {
      this.aiBtn.disabled = true
      this.aiBtn.textContent = '✦ 分析中…'
    }
    this.bodyEl.empty()
    this.bodyEl.createDiv({
      text: 'AI 正在通读库内结构并检索相关片段，请稍候…'
    }).style.cssText =
      'padding:24px;text-align:center;color:var(--text-muted);'
    this.statusEl.textContent = 'AI 分析中…'

    const config: AiClientConfig = {
      apiBaseUrl: s.aiBaseUrl,
      model: s.aiModel,
      temperature: s.aiTemperature,
      maxOutputTokens: s.aiMaxOutputTokens
    }

    try {
      const result = await analyzeConsistency(
        this.plugin, config, key, this.deterministicIssues
      )
      this.aiIssues = result.issues
      await this.saveReport(result.issues, result.contextChars)
      this.render()
      new Notice(
        result.issues.length
          ? `AI 语义分析完成：发现 ${result.issues.length} 处可疑问题，报告已存入「${this.reportFolder()}」`
          : `AI 语义分析完成：未发现明显语义问题，报告已存入「${this.reportFolder()}」`
      )
    } catch (err) {
      this.bodyEl.empty()
      this.bodyEl.createDiv({
        text: `AI 分析失败：${(err as Error).message}`
      }).style.cssText = 'padding:24px;color:var(--text-error);'
      console.error('[mazi] AI 一致性分析失败', err)
    } finally {
      this.aiAnalyzing = false
      if (this.aiBtn) {
        this.aiBtn.disabled = false
        this.aiBtn.textContent = '✦ AI 分析'
      }
    }
  }

  /** 报告目录（跟随系统数据目录） */
  private reportFolder(): string {
    return aiReportFolder((this.plugin.data.settings.systemRoot || '').trim())
  }

  /** 把 AI 分析结果写成 md 报告留痕（唯一写库动作；确定性结果不落盘） */
  private async saveReport(issues: Issue[], contextChars: number): Promise<void> {
    try {
      await ensureFolder(this.app, this.reportFolder())
      const now = new Date()
      const s = this.plugin.data.settings
      const lines: string[] = [
        '---',
        'mazi-type: ai-consistency-report',
        `created: ${now.toISOString()}`,
        `model: ${s.aiModel || ''}`,
        `issue-count: ${issues.length}`,
        '---',
        '',
        `# 一致性分析报告 · ${now.toLocaleString('zh-CN')}`,
        '',
        '> 本报告由 AI 语义分析生成，结论为推测性判断，需人工核对。',
        `> 模型：${s.aiModel || '未记录'} · 上下文字数：约 ${contextChars}`,
        ''
      ]
      if (!issues.length) {
        lines.push('未发现明显的语义层问题。', '')
      } else {
        const byType = new Map<string, Issue[]>()
        for (const issue of issues) {
          if (!byType.has(issue.type)) byType.set(issue.type, [])
          byType.get(issue.type)!.push(issue)
        }
        for (const [type, group] of byType) {
          lines.push(`## ${type}（${group.length} 项）`, '')
          for (const issue of group) {
            lines.push(`- **[${SEVERITY_LABEL[issue.severity]}]** ${issue.message}`)
            if (issue.filePath) lines.push(`  - 位置：${issue.filePath}`)
            if (issue.detail) lines.push(`  - 依据：${issue.detail}`)
          }
          lines.push('')
        }
      }
      const path = `${this.reportFolder()}/${reportFileName(now)}`
      const existing = this.app.vault.getAbstractFileByPath(path)
      if (existing instanceof TFile) {
        await this.app.vault.modify(existing, lines.join('\n'))
      } else {
        await this.app.vault.create(path, lines.join('\n'))
      }
    } catch (err) {
      console.error('[mazi] 写入分析报告失败', err)
      new Notice(`报告留痕失败：${(err as Error).message}`)
    }
  }

  /** 统一渲染：确定性结果 + AI 语义结果分区展示 */
  private render(): void {
    this.bodyEl.empty()
    const errCount = this.deterministicIssues.filter((i) => i.severity === 'error').length
    const warnCount = this.deterministicIssues.filter((i) => i.severity === 'warning').length
    const infoCount = this.deterministicIssues.filter((i) => i.severity === 'info').length
    const timeStr = this.lastScanTime
      ? new Date(this.lastScanTime).toLocaleTimeString('zh-CN')
      : ''
    const aiPart = this.aiIssues === null ? '' : ` · AI ${this.aiIssues.length} 项`
    this.statusEl.textContent =
      `${errCount} 错误 · ${warnCount} 警告 · ${infoCount} 提示${aiPart} · ${timeStr}`

    // === 确定性检查区块 ===
    this.bodyEl.createDiv({
      text: '结构检查（确定性结果）'
    }).style.cssText =
      'font-size:12px;font-weight:600;color:var(--text-muted);margin:2px 0 8px;'

    if (this.deterministicIssues.length === 0) {
      this.bodyEl.createDiv({
        text: '✓ 结构一致性良好，未发现登记/缺失类问题。'
      }).style.cssText =
        'padding:12px;margin-bottom:18px;color:var(--text-success);font-size:13px;background:var(--background-secondary);border-radius:6px;'
    } else {
      this.renderIssueGroup(this.deterministicIssues)
      this.bodyEl.createDiv().style.cssText = 'height:18px;'
    }

    // === AI 语义分析区块 ===
    const aiHeader = this.bodyEl.createDiv()
    aiHeader.style.cssText =
      'font-size:12px;font-weight:600;color:var(--text-muted);margin:2px 0 8px;display:flex;align-items:center;gap:8px;'
    aiHeader.createSpan({ text: '✦ AI 语义分析（推测性判断，需人工核对）' })
    const reportLink = aiHeader.createSpan({ text: `报告目录：${this.reportFolder()}` })
    reportLink.style.cssText =
      'font-size:11px;font-weight:400;color:var(--text-faint);margin-left:auto;'

    if (this.aiIssues === null) {
      this.bodyEl.createDiv({
        text: '尚未运行 AI 分析。点右上角「✦ AI 分析」开始（只读，报告会留痕）。'
      }).style.cssText =
        'padding:12px;color:var(--text-muted);font-size:13px;background:var(--background-secondary);border-radius:6px;'
    } else if (this.aiIssues.length === 0) {
      this.bodyEl.createDiv({
        text: '✓ AI 未发现明显的语义层问题。'
      }).style.cssText =
        'padding:12px;color:var(--text-success);font-size:13px;background:var(--background-secondary);border-radius:6px;'
    } else {
      this.renderIssueGroup(this.aiIssues, true)
    }
  }

  /** 渲染一组 Issue（按类型分组、严重度排序） */
  private renderIssueGroup(issues: Issue[], ai = false): void {
    const byType = new Map<string, Issue[]>()
    for (const issue of issues) {
      if (!byType.has(issue.type)) byType.set(issue.type, [])
      byType.get(issue.type)!.push(issue)
    }
    const sortedTypes = Array.from(byType.entries()).sort((a, b) => {
      const sevA = this.maxSeverity(a[1])
      const sevB = this.maxSeverity(b[1])
      return this.severityWeight(sevB) - this.severityWeight(sevA)
    })

    for (const [type, group] of sortedTypes) {
      const section = this.bodyEl.createDiv()
      section.style.cssText = 'margin-bottom:14px;'

      const header = section.createDiv()
      header.style.cssText =
        'display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--background-secondary);border-radius:6px 6px 0 0;font-weight:600;font-size:13px;border:1px solid var(--background-modifier-border);'
      if (ai) {
        header.createEl('span', { text: '✦' }).style.cssText =
          'font-size:12px;color:var(--text-accent);'
      }
      const sevLabel = header.createEl('span', { text: SEVERITY_LABEL[this.maxSeverity(group)] })
      sevLabel.style.fontSize = '12px'
      header.createEl('span', { text: type }).style.flex = '1'
      header.createEl('span', {
        text: `${group.length} 项`
      }).style.cssText =
        'font-size:11px;color:var(--text-muted);font-weight:400;'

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
            'font-size:11px;color:var(--text-faint);margin-top:2px;white-space:pre-wrap;'
        }
        if (issue.filePath) {
          const arrow = row.createDiv({ text: '→' })
          arrow.style.cssText = 'color:var(--text-faint);font-size:12px;'
        }
      }
      const rows = list.querySelectorAll(':scope > div')
      if (rows.length > 0) {
        (rows[rows.length - 1] as HTMLElement).style.borderBottom = 'none'
      }
    }
  }

  private async openFile(rawPath: string): Promise<void> {
    // 先按完整路径找，再按 basename 找（AI 可能只给章节名）
    let file = this.app.vault.getAbstractFileByPath(rawPath)
    if (!(file instanceof TFile) && !rawPath.includes('/')) {
      const bare = rawPath.replace(/\.md$/, '')
      const matches = listFilesUnder(
        this.app,
        this.plugin.data.settings.projectRoot || '',
        { markdownOnly: true }
      ).filter((f) => f.basename === bare)
      file = matches[0] ?? null
    }
    if (!(file instanceof TFile)) {
      new Notice(`文件不存在：${rawPath}`)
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
