import { ItemView, Notice, TFile, WorkspaceLeaf } from 'obsidian'
import { t } from '../i18n'
import { aiCtx } from '../i18n/aiPrompts'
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
  error: t('v.cons.error'),
  warning: t('v.cons.warning'),
  info: t('v.cons.info')
}

const ISSUE_TYPE_I18N: Record<string, string> = {
  '出场角色未登记': 'm.check.type.unregisteredCharacter',
  '场景未登记': 'm.check.type.unregisteredScene',
  '物品未登记': 'm.check.type.unregisteredItem',
  '伏笔超期未回收': 'm.check.type.foreshadowOverdue',
  '章节缺 POV': 'm.check.type.missingPov',
  '章节缺出场角色': 'm.check.type.missingCharacters',
  '空章节': 'm.check.type.emptyChapter',
  '角色命名不一致': 'm.check.type.charNameMismatch',
  '物品命名不一致': 'm.check.type.itemNameMismatch',
  '物品缺能力边界': 'm.check.type.itemMissingBoundary',
  '角色状态冲突': 'm.check.type.charStateConflict',
  '物品改变未记录': 'm.itemScan.type'
}
const issueTypeLabel = (type: string): string => t(ISSUE_TYPE_I18N[type] || type)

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
    return t('v.label.consistency')
  }
  getIcon(): string {
    return 'shield-alert'
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement
    root.empty()
    ;(root.parentElement as HTMLElement).setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%' })
    ;(root.parentElement as HTMLElement).addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height')
    root.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-direction': 'column', '--mazi-height': '100%', '--mazi-padding': '0' })
    root.addClass('mazi-v-display', 'mazi-v-flex-direction', 'mazi-v-height', 'mazi-v-padding')

    // 工具栏
    const toolbar = root.createDiv()
    toolbar.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)' })
    toolbar.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-border-bottom')

    const title = toolbar.createDiv()
    title.textContent = t('v.cons.title')
    title.setCssProps({ '--mazi-font-weight': '600', '--mazi-font-size': '15px', '--mazi-flex': '1' })
    title.addClass('mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-flex')

    this.statusEl = toolbar.createDiv()
    this.statusEl.setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-muted)' })
    this.statusEl.addClass('mazi-v-font-size', 'mazi-v-color')

    const scanBtn = toolbar.createEl('button', { text: t('v.cons.rescan') })
    scanBtn.className = 'mod-cta'
    scanBtn.setCssProps({ '--mazi-padding': '4px 12px', '--mazi-font-size': '13px' })
    scanBtn.addClass('mazi-v-padding', 'mazi-v-font-size')
    scanBtn.addEventListener('click', () => void this.runScan())

    // v1.7.0：AI 语义分析按钮（与确定性检查分开）
    this.aiBtn = toolbar.createEl('button', { text: t('v.cons.aiAnalyze') })
    this.aiBtn.setCssProps({ '--mazi-padding': '4px 12px', '--mazi-font-size': '13px' })
    this.aiBtn.addClass('mazi-v-padding', 'mazi-v-font-size')
    this.aiBtn.title =
      t('v.cons.aiAnalyzeDesc')
    this.aiBtn.addEventListener('click', () => void this.runAiAnalysis())

    // 主体
    this.bodyEl = root.createDiv()
    this.bodyEl.setCssProps({ '--mazi-flex': '1', '--mazi-min-height': '0', '--mazi-overflow': 'auto', '--mazi-padding': '12px' })
    this.bodyEl.addClass('mazi-v-flex', 'mazi-v-min-height', 'mazi-v-overflow', 'mazi-v-padding')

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
    this.bodyEl.createDiv({ cls: 'mazi-v-padding mazi-v-text-align mazi-v-color', text: t('v.cons.scanning') }).setCssProps({ '--mazi-padding': '24px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)' })
    this.statusEl.textContent = t('v.cons.scanning')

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
      this.bodyEl.createDiv({ cls: 'mazi-v-padding mazi-v-color',
        text: t('v.cons.scanFailed', { msg: (err as Error).message })
      }).setCssProps({ '--mazi-padding': '24px', '--mazi-color': 'var(--text-error)' })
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
      new Notice(t('v.ai.enableFirst'))
      return
    }
    if (!s.aiBaseUrl.trim() || !s.aiModel.trim()) {
      new Notice(t('v.ai.endpointFirst'))
      return
    }
    const key = this.app.secretStorage.getSecret(s.aiSecretName || 'mazi-ai-key') ?? ''
    if (!key) {
      new Notice(t('v.ai.keyFirst'))
      return
    }

    this.aiAnalyzing = true
    if (this.aiBtn) {
      this.aiBtn.disabled = true
      this.aiBtn.textContent = t('v.cons.analyzingIcon')
    }
    this.bodyEl.empty()
    this.bodyEl.createDiv({ cls: 'mazi-v-padding mazi-v-text-align mazi-v-color',
      text: t('v.cons.analyzingDesc')
    }).setCssProps({ '--mazi-padding': '24px', '--mazi-text-align': 'center', '--mazi-color': 'var(--text-muted)' })
    this.statusEl.textContent = t('v.cons.analyzing')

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
          ? t('v.cons.aiDoneIssues', { n: result.issues.length, folder: this.reportFolder() })
          : t('v.cons.aiDoneClean', { folder: this.reportFolder() })
      )
    } catch (err) {
      this.bodyEl.empty()
      this.bodyEl.createDiv({ cls: 'mazi-v-padding mazi-v-color',
        text: t('v.cons.aiFailed', { msg: (err as Error).message })
      }).setCssProps({ '--mazi-padding': '24px', '--mazi-color': 'var(--text-error)' })
      console.error('[mazi] AI 一致性分析失败', err)
    } finally {
      this.aiAnalyzing = false
      if (this.aiBtn) {
        this.aiBtn.disabled = false
        this.aiBtn.textContent = t('v.cons.aiAnalyze')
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
        `# ${aiCtx('reportTitle', { time: now.toLocaleString('zh-CN') })}`,
        '',
        aiCtx('reportDisclaimer'),
        aiCtx('reportModel', { model: s.aiModel || aiCtx('reportUnrecorded'), chars: contextChars }),
        ''
      ]
      if (!issues.length) {
        lines.push(aiCtx('reportNoIssues'), '')
      } else {
        const byType = new Map<string, Issue[]>()
        for (const issue of issues) {
          if (!byType.has(issue.type)) byType.set(issue.type, [])
          byType.get(issue.type)!.push(issue)
        }
        for (const [type, group] of byType) {
          lines.push(aiCtx('reportIssueGroup', { type, n: group.length }), '')
          for (const issue of group) {
            lines.push(`- **[${SEVERITY_LABEL[issue.severity]}]** ${issue.message}`)
            if (issue.filePath) lines.push(aiCtx('reportLocation') + issue.filePath)
            if (issue.detail) lines.push(aiCtx('reportEvidence') + issue.detail)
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
      new Notice(t('v.cons.reportFailed', { msg: (err as Error).message }))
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
    const aiPart = this.aiIssues === null ? '' : t('v.cons.aiPart', { n: this.aiIssues.length })
    this.statusEl.textContent =
      t('v.cons.status', { errors: errCount, warnings: warnCount, infos: infoCount, aiPart, time: timeStr })

    // === 确定性检查区块 ===
    this.bodyEl.createDiv({ cls: 'mazi-v-font-size mazi-v-font-weight mazi-v-color mazi-v-margin',
      text: t('v.cons.structural')
    }).setCssProps({ '--mazi-font-size': '12px', '--mazi-font-weight': '600', '--mazi-color': 'var(--text-muted)', '--mazi-margin': '2px 0 8px' })

    if (this.deterministicIssues.length === 0) {
      this.bodyEl.createDiv({ cls: 'mazi-v-padding mazi-v-margin-bottom mazi-v-color mazi-v-font-size mazi-v-background mazi-v-border-radius',
        text: t('v.cons.structuralOk')
      }).setCssProps({ '--mazi-padding': '12px', '--mazi-margin-bottom': '18px', '--mazi-color': 'var(--text-success)', '--mazi-font-size': '13px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px' })
    } else {
      this.renderIssueGroup(this.deterministicIssues)
      this.bodyEl.createDiv({ cls: 'mazi-v-height' }).setCssProps({ '--mazi-height': '18px' })
    }

    // === AI 语义分析区块 ===
    const aiHeader = this.bodyEl.createDiv()
    aiHeader.setCssProps({ '--mazi-font-size': '12px', '--mazi-font-weight': '600', '--mazi-color': 'var(--text-muted)', '--mazi-margin': '2px 0 8px', '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px' })
    aiHeader.addClass('mazi-v-font-size', 'mazi-v-font-weight', 'mazi-v-color', 'mazi-v-margin', 'mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap')
    aiHeader.createSpan({ text: t('v.cons.aiSection') })
    const reportLink = aiHeader.createSpan({ text: t('v.cons.reportDir', { dir: this.reportFolder() }) })
    reportLink.setCssProps({ '--mazi-font-size': '11px', '--mazi-font-weight': '400', '--mazi-color': 'var(--text-faint)', '--mazi-margin-left': 'auto' })
    reportLink.addClass('mazi-v-font-size', 'mazi-v-font-weight', 'mazi-v-color', 'mazi-v-margin-left')

    if (this.aiIssues === null) {
      this.bodyEl.createDiv({ cls: 'mazi-v-padding mazi-v-color mazi-v-font-size mazi-v-background mazi-v-border-radius',
        text: t('v.cons.aiNotRun')
      }).setCssProps({ '--mazi-padding': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px' })
    } else if (this.aiIssues.length === 0) {
      this.bodyEl.createDiv({ cls: 'mazi-v-padding mazi-v-color mazi-v-font-size mazi-v-background mazi-v-border-radius',
        text: t('v.cons.aiOk')
      }).setCssProps({ '--mazi-padding': '12px', '--mazi-color': 'var(--text-success)', '--mazi-font-size': '13px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px' })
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
      section.setCssProps({ '--mazi-margin-bottom': '14px' })
      section.addClass('mazi-v-margin-bottom')

      const header = section.createDiv()
      header.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-padding': '8px 12px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px 6px 0 0', '--mazi-font-weight': '600', '--mazi-font-size': '13px', '--mazi-border': '1px solid var(--background-modifier-border)' })
      header.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-font-weight', 'mazi-v-font-size', 'mazi-v-border')
      if (ai) {
        header.createEl('span', { cls: 'mazi-v-font-size mazi-v-color', text: '✦' }).setCssProps({ '--mazi-font-size': '12px', '--mazi-color': 'var(--text-accent)' })
      }
      const sevLabel = header.createEl('span', { text: SEVERITY_LABEL[this.maxSeverity(group)] })
      sevLabel.setCssProps({ '--mazi-font-size': '12px' })
      sevLabel.addClass('mazi-v-font-size')
      header.createEl('span', { cls: 'mazi-v-flex', text: issueTypeLabel(type) }).setCssProps({ '--mazi-flex': '1' })
      header.createEl('span', { cls: 'mazi-v-font-size mazi-v-color mazi-v-font-weight',
        text: t('v.common.itemsCountPlain', { n: group.length })
      }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-muted)', '--mazi-font-weight': '400' })

      const list = section.createDiv()
      list.setCssProps({ '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-border-top': 'none', '--mazi-border-radius': '0 0 6px 6px', '--mazi-overflow': 'hidden' })
      list.addClass('mazi-v-border', 'mazi-v-border-top', 'mazi-v-border-radius', 'mazi-v-overflow')

      for (const issue of group) {
        const row = list.createDiv()
        row.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-border-bottom': '1px solid var(--background-modifier-border)', '--mazi-font-size': '13px', '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px' })
        row.addClass('mazi-v-padding', 'mazi-v-border-bottom', 'mazi-v-font-size', 'mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap')
        if (issue.filePath) {
          row.setCssProps({ '--mazi-cursor': 'pointer' })
          row.addClass('mazi-v-cursor')
          row.addEventListener('mouseenter', () => {
            row.setCssProps({ '--mazi-background': 'var(--background-modifier-hover)' })
            row.addClass('mazi-v-background')
          })
          row.addEventListener('mouseleave', () => {
            row.removeClass('mazi-v-background')
          })
          row.addEventListener('click', () => void this.openFile(issue.filePath!))
        }

        const text = row.createDiv()
        text.setCssProps({ '--mazi-flex': '1' })
        text.addClass('mazi-v-flex')
        text.createDiv({ text: issue.message })
        if (issue.detail) {
          text.createDiv({ cls: 'mazi-v-font-size mazi-v-color mazi-v-margin-top mazi-v-white-space', text: issue.detail }).setCssProps({ '--mazi-font-size': '11px', '--mazi-color': 'var(--text-faint)', '--mazi-margin-top': '2px', '--mazi-white-space': 'pre-wrap' })
        }
        if (issue.filePath) {
          const arrow = row.createDiv({ text: '→' })
          arrow.setCssProps({ '--mazi-color': 'var(--text-faint)', '--mazi-font-size': '12px' })
          arrow.addClass('mazi-v-color', 'mazi-v-font-size')
        }
      }
      const rows = list.querySelectorAll(':scope > div')
      if (rows.length > 0) {
        (rows[rows.length - 1] as HTMLElement).setCssProps({ '--mazi-border-bottom': 'none' })
        ;(rows[rows.length - 1] as HTMLElement).addClass('mazi-v-border-bottom')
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
      new Notice(t('v.cons.fileMissing', { path: rawPath }))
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
