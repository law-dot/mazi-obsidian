import { App, Modal } from 'obsidian'
import { t } from '../i18n'
import type { ItemEntry } from '../sceneItemStore'
import {
  currentOwner,
  currentState,
  describeEvent,
  ItemEvent,
  stateChain,
  transferChain
} from '../utils/itemTimeline'

/**
 * v1.18.0：物品轨迹时间线。
 * 只读展示一件物品的流转链、状态链与逐笔事件；章节锚点可点击跳转。
 */
export class ItemTimelineModal extends Modal {
  constructor(private appRef: App, private entry: ItemEntry) {
    super(appRef)
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    contentEl.empty()
    contentEl.addClass('mazi-timeline-modal')
    titleEl.setText(t('ui.itemTl.title', { name: this.entry.name }))

    const events = this.entry.events || []
    const head = contentEl.createDiv({ cls: 'mazi-timeline-modal-head' })
    const owner = currentOwner(events) || this.entry.owner
    if (owner) {
      const cell = head.createDiv({ cls: 'mazi-timeline-snapshot' })
      cell.createEl('span', { cls: 'mazi-timeline-snapshot-label', text: t('ui.itemTl.owner') })
      cell.createEl('span', { cls: 'mazi-timeline-snapshot-value', text: owner })
    }
    const state = currentState(events)
    if (state) {
      const cell = head.createDiv({ cls: 'mazi-timeline-snapshot' })
      cell.createEl('span', { cls: 'mazi-timeline-snapshot-label', text: t('ui.itemTl.state') })
      cell.createEl('span', { cls: 'mazi-timeline-snapshot-value', text: state })
    }

    if (events.length === 0) {
      contentEl.createEl('div', {
        cls: 'mazi-timeline-empty',
        text: t('ui.itemTl.empty')
      })
      return
    }

    // 流转链
    const owners = transferChain(events)
    if (owners.length > 1) {
      const sec = contentEl.createDiv({ cls: 'mazi-timeline-chain' })
      sec.createEl('div', { cls: 'mazi-timeline-chain-title', text: t('ui.itemTl.chain') })
      const row = sec.createDiv({ cls: 'mazi-timeline-chain-nodes' })
      owners.forEach((o, i) => {
        if (i > 0) row.createEl('span', { cls: 'mazi-timeline-chain-arrow', text: '→' })
        row.createEl('span', { cls: 'mazi-timeline-chain-node', text: o })
      })
    }

    // 状态链
    const states = stateChain(events)
    if (states.length > 1) {
      const sec = contentEl.createDiv({ cls: 'mazi-timeline-chain' })
      sec.createEl('div', { cls: 'mazi-timeline-chain-title', text: t('ui.itemTl.evolution') })
      const row = sec.createDiv({ cls: 'mazi-timeline-chain-nodes' })
      states.forEach((s, i) => {
        if (i > 0) row.createEl('span', { cls: 'mazi-timeline-chain-arrow', text: '→' })
        row.createEl('span', { cls: 'mazi-timeline-chain-node is-state', text: s })
      })
    }

    // 逐笔事件时间线
    const list = contentEl.createDiv({ cls: 'mazi-timeline-log' })
    events.forEach((ev: ItemEvent, idx) => {
      const row = list.createDiv({ cls: `mazi-timeline-log-row type-${ev.type}` })
      row.createEl('div', {
        cls: 'mazi-timeline-log-dot',
        text: ev.type === 'transfer' ? '◈' : '◆'
      })
      const body = row.createDiv({ cls: 'mazi-timeline-log-body' })
      body.createEl('div', { cls: 'mazi-timeline-log-title', text: `${idx + 1}. ${describeEvent(ev)}` })
      if (ev.reason) {
        body.createEl('div', { cls: 'mazi-timeline-log-reason', text: ev.reason })
      }
      if (ev.chapter) {
        const link = body.createEl('a', {
          cls: 'mazi-timeline-log-chapter',
          text: `📄 ${ev.chapter}`,
          attr: { href: '#' }
        })
        link.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          this.appRef.workspace.openLinkText(ev.chapter, '', false)
          this.close()
        })
      }
    })
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
