import { Notice } from 'obsidian'
import type MaziPlugin from '../main'

/**
 * 「无感引导」的公共能力：
 * - 轻提示 Notice：几秒后自动淡出，可点「不再提示」永久忽略，绝不阻断写作。
 * - 忽略状态持久化：存进插件 data.json，按库隔离。
 */

/** 把两个名字归一化成稳定的 key（排序后拼接），用于记录"已忽略的相似对"。 */
export function pairKey(a: string, b: string): string {
  return [a, b]
    .map((s) => (s || '').trim())
    .sort()
    .join('|')
}

export function isNamePairDismissed(plugin: MaziPlugin, a: string, b: string): boolean {
  return plugin.data.guidance.dismissedNamePairs.includes(pairKey(a, b))
}

export async function dismissNamePair(plugin: MaziPlugin, a: string, b: string): Promise<void> {
  const key = pairKey(a, b)
  if (!plugin.data.guidance.dismissedNamePairs.includes(key)) {
    plugin.data.guidance.dismissedNamePairs.push(key)
    await plugin.savePluginData()
  }
}

export function isTermDismissed(plugin: MaziPlugin, id: string): boolean {
  return plugin.data.guidance.dismissedTerms.includes(id)
}

export async function dismissTerm(plugin: MaziPlugin, id: string): Promise<void> {
  if (!plugin.data.guidance.dismissedTerms.includes(id)) {
    plugin.data.guidance.dismissedTerms.push(id)
    await plugin.savePluginData()
  }
}

/** 全局开关是否允许弹轻提示。关闭时只保留折叠的选填字段，不弹任何东西。 */
export function guidanceEnabled(plugin: MaziPlugin): boolean {
  return plugin.data.settings.guidanceHints !== false
}

/**
 * 弹一条轻提示：默认 7 秒后自动消失；可附带一个可点动作（如「不再提示」）。
 * 不抢焦点、不阻塞输入——用户继续写，它自己淡出。
 */
export function showGuidanceNotice(
  message: string,
  opts: { actionText?: string; onAction?: () => void; timeout?: number } = {}
): Notice {
  const timeout = opts.timeout ?? 7000
  const notice = new Notice('', timeout)
  const el = notice.noticeEl
  el.empty()
  el.addClass('mazi-guidance-notice')
  el.appendText(message)

  if (opts.actionText && opts.onAction) {
    el.appendText('  ')
    const link = el.createEl('a', {
      cls: 'mazi-hint-link',
      text: opts.actionText
    })
    link.addEventListener('click', (ev) => {
      ev.preventDefault()
      opts.onAction?.()
      notice.hide()
    })
  }
  return notice
}
