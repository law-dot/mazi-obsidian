/**
 * 统一的「空状态引导卡」：新手第一次打开面板时，一眼看懂
 * 这个面板是干嘛的、第一步该做什么，并可一键开始。
 * 纯 DOM，样式走 styles.css 里的 .mazi-empty-guide。
 *
 * 引导强度随项目模式分级：
 * - 体验模式（默认）：完整引导卡——图标 + 说明 + 「第一步」+ 按钮。
 * - 正式写作：精简占位——图标 + 标题 + 一行说明 + 按钮，去掉教学味的「第一步」。
 *   通过 setEmptyGuideCompactProvider 注入模式判断，面板无需关心当前模式。
 */
import { t } from '../i18n'

export interface EmptyGuideConfig {
  /** 大图标（emoji 或文字符号） */
  icon: string
  /** 标题，如「还没有词条」 */
  title: string
  /** 大白话说明：这个面板用来做什么 */
  desc: string
  /** 第一步引导：现在该做什么（精简模式下不显示） */
  firstStep: string
  /** 可选按钮文案 + 回调（有明确新建入口的面板传入） */
  action?: { label: string; onClick: () => void }
}

/** 由 main.ts 注入：当前是否处于「正式写作」模式（精简引导） */
let compactProvider: (() => boolean) | null = null
export function setEmptyGuideCompactProvider(fn: () => boolean): void {
  compactProvider = fn
}

export function renderEmptyGuide(
  parent: HTMLElement,
  config: EmptyGuideConfig
): HTMLElement {
  const compact = compactProvider?.() === true
  const card = parent.createDiv({
    cls: compact ? 'mazi-empty-guide is-compact' : 'mazi-empty-guide'
  })

  card.createDiv({ cls: 'mazi-empty-guide-icon', text: config.icon })
  card.createDiv({ cls: 'mazi-empty-guide-title', text: config.title })

  if (compact) {
    // 精简模式：一行说明，用 firstStep 作为行动指引（比 desc 更短、更可执行），
    // 不放「第一步」标签和整段 desc，避免教学味。
    card.createDiv({ cls: 'mazi-empty-guide-desc', text: config.firstStep })
  } else {
    card.createDiv({ cls: 'mazi-empty-guide-desc', text: config.desc })
    const step = card.createDiv({ cls: 'mazi-empty-guide-step' })
    step.createEl('span', { cls: 'mazi-empty-guide-step-tag', text: t('m.guide.firstStep') })
    step.createEl('span', { text: config.firstStep })
  }

  if (config.action) {
    const btn = card.createEl('button', {
      cls: 'mod-cta mazi-empty-guide-btn',
      text: config.action.label
    })
    btn.addEventListener('click', config.action.onClick)
  }

  return card
}
