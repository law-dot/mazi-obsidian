import { App, Modal, normalizePath, Notice, Setting, TFile } from 'obsidian'
import type MaziPlugin from '../main'
import type { ItemDraft, ItemEntry } from '../sceneItemStore'
import { clampItemHeat } from '../sceneItemStore'
import {
  ItemEvent,
  makeItemEventId,
  normalizeEvents
} from '../utils/itemTimeline'
import { ImagePickerModal } from './characterModal'

/** 分类回退色：仅当用户未设置标记色（color 为空）时用于头像/卡片 */
const CAT_COLORS: Record<string, string> = {
  武器: '#E8684A',
  防具: '#5D7092',
  功法: '#945FB9',
  丹药: '#5AD8A6',
  信物: '#F6BD16',
  法宝: '#36CFC9',
  灵石: '#F6BD16',
  其他: '#999999'
}

export const ITEM_DEFAULT_COLOR = '#5B8FF9'

/** v1.17.0：物品弹窗整套 UI 对齐角色卡——标记色强调 + 热度 + 标签 + 折叠更多资料 */
export class ItemModal extends Modal {
  private draft: ItemDraft
  private avatarEl!: HTMLElement

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private existing: ItemEntry | null,
    private onDone?: () => void
  ) {
    super(app)
    this.titleEl.setText(existing ? this.draftName(existing) : '新建物品')
    this.draft = existing
      ? {
          name: existing.name,
          category: existing.category,
          owner: existing.owner,
          appearance: existing.appearance,
          ability: existing.ability,
          relatedCharacters: [...existing.relatedCharacters],
          summary: existing.summary,
          aliases: [...existing.aliases],
          avatar: existing.avatar || '',
          color: existing.color || '',
          heat: clampItemHeat(existing.heat),
          tags: [...(existing.tags || [])],
          boundary: existing.boundary || '',
          events: normalizeEvents(existing.events || [])
        }
      : {
          name: '',
          category: '其他',
          owner: '',
          appearance: '',
          ability: '',
          relatedCharacters: [],
          summary: '',
          aliases: [],
          avatar: '',
          color: '',
          heat: 0,
          tags: [],
          boundary: '',
          events: []
        }
  }

  private draftName(entry: ItemEntry): string { return entry.name || '物品' }

  /**
   * v1.20.0：填写提醒——列出 AI 一致性分析所需但尚未填写的基础数据。
   * 软提示：随输入实时刷新、可折叠，不强制、不拦截保存。
   */
  private renderAiChecklist(parent: HTMLElement): void {
    const box = parent.createDiv({ cls: 'mazi-ai-checklist' })
    box.createEl('div', {
      cls: 'mazi-ai-checklist-title',
      text: '✦ AI 分析资料检查'
    })
    const list = box.createEl('div', { cls: 'mazi-ai-checklist-items' })

    const refresh = (): void => {
      list.empty()
      const checks: { label: string; ok: boolean; hint: string }[] = [
        {
          label: '别称',
          ok: this.draft.aliases.length > 0,
          hint: '正文用不同叫法指代它时，AI 才能认出是同一件'
        },
        {
          label: '能力/效果',
          ok: !!(this.draft.ability || '').trim(),
          hint: 'AI 据此判断道具功能是否被正确描写'
        },
        {
          label: '能力边界/代价',
          ok: !!(this.draft.boundary || '').trim(),
          hint: '防战力崩坏：写明做不到什么、用了要付什么代价'
        },
        {
          label: '轨迹记录',
          ok: this.draft.events.length > 0,
          hint: 'AI 扫描正文里的易手/性状改变，与轨迹比对找遗漏'
        }
      ]
      const missing = checks.filter((c) => !c.ok)
      if (missing.length === 0) {
        list.createEl('span', {
          cls: 'mazi-ai-checklist-ok',
          text: '✓ 基础资料齐全，AI 可以完整分析这件物品'
        })
        return
      }
      for (const m of missing) {
        const row = list.createEl('div', { cls: 'mazi-ai-checklist-item' })
        row.createEl('span', { cls: 'mazi-ai-checklist-dot', text: '○' })
        row.createEl('span', { cls: 'mazi-ai-checklist-label', text: m.label })
        row.createEl('span', { cls: 'mazi-ai-checklist-hint', text: m.hint })
      }
    }
    refresh()
    this.aiChecklistRefresh = refresh
  }

  /** 供各输入项 onChange 调用，实时刷新资料检查 */
  private aiChecklistRefresh: (() => void) | null = null

  /** 当前生效的强调色：用户标记色优先，否则按分类回退 */
  private accentColor(): string {
    return (this.draft.color || '').trim() || CAT_COLORS[this.draft.category] || ITEM_DEFAULT_COLOR
  }

  onOpen(): void {
    const { contentEl, titleEl } = this
    contentEl.empty()
    contentEl.addClass('mazi-character-modal')

    // 与角色弹窗一致的圆形头像头部（强调色由标记色/分类色驱动）
    this.renderHeader(contentEl)

    // v1.20.0：AI 分析所需基础资料的软提醒
    this.renderAiChecklist(contentEl)

    new Setting(contentEl)
      .setName('物品名')
      .addText((text) =>
        text
          .setValue(this.draft.name)
          .setPlaceholder('如：青云剑')
          .onChange((v) => {
            this.draft.name = v
            titleEl.setText(this.existing ? v || '物品' : '新建物品')
          })
      )

    new Setting(contentEl)
      .setName('别称')
      .setDesc('正文里指代这个物品的其他叫法，逗号分隔。只有登记过的别称才会被自动识别并转成链接。')
      .addText((text) =>
        text
          .setPlaceholder('如：青锋, 青云古剑')
          .setValue(this.draft.aliases.join(', '))
          .onChange((v) => {
            this.draft.aliases = v
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean)
            this.aiChecklistRefresh?.()
          })
      )

    const cats = this.plugin.itemStore?.categories || []
    new Setting(contentEl)
      .setName('分类')
      .setDesc('用于筛选与默认强调色；设置标记色后以标记色为准')
      .addDropdown((dd) => {
        for (const c of cats) dd.addOption(c, c)
        dd.setValue(this.draft.category || '其他')
        dd.onChange((v) => {
          this.draft.category = v
          this.updateAvatarPreview()
        })
      })

    new Setting(contentEl)
      .setName('持有者')
      .addText((text) =>
        text
          .setValue(this.draft.owner)
          .setPlaceholder('如：沈砚')
          .onChange((v) => (this.draft.owner = v))
      )

    // v1.17.0：标记色（强调色）——与角色卡的「标记色」同口径，驱动头像与卡片
    new Setting(contentEl)
      .setName('标记色')
      .setDesc('物品卡头像与卡片的强调色。留空则按分类使用默认颜色。')
      .addColorPicker((picker) =>
        picker.setValue(this.accentColor()).onChange((value) => {
          this.draft.color = value
          this.updateAvatarPreview()
        })
      )

    this.renderHeatSetting(contentEl)

    new Setting(contentEl)
      .setName('标签')
      .addText((text) =>
        text
          .setPlaceholder('逗号分隔，如：随身, 信物, 前朝遗物')
          .setValue(this.draft.tags.join(', '))
          .onChange((v) => {
            this.draft.tags = v
              .split(/[,，、]/)
              .map((s) => s.trim())
              .filter(Boolean)
          })
      )

    new Setting(contentEl)
      .setName('一句话简介')
      .setClass('mazi-wide-setting')
      .addTextArea((ta) => {
        ta.inputEl.addClass('mazi-auto-grow')
        this.attachAutoGrow(ta.inputEl)
        ta.setValue(this.draft.summary)
        ta.setPlaceholder('卡片上显示的短描述')
        ta.onChange((v) => (this.draft.summary = v))
      })

    // v1.18.0：流转与状态轨迹事件流
    this.renderTimelineSection(contentEl)

    // v1.17.0：折叠的补充资料，对齐角色卡「更多资料」区
    const dossier = contentEl.createEl('details', { cls: 'mazi-guidance-details' })
    dossier.createEl('summary', {
      cls: 'mazi-guidance-summary',
      text: '更多资料 · 外观 / 能力效果 / 能力边界 / 关联角色（选填）'
    })
    dossier.createDiv({
      cls: 'mazi-guidance-subhint',
      text: '这些内容在物品卡的展开区与数据库里查看，可留空。'
    })
    const longField = (name: string, desc: string, placeholder: string, key: 'appearance' | 'ability' | 'boundary'): void => {
      new Setting(dossier)
        .setName(name)
        .setDesc(desc)
        .setClass('mazi-wide-setting')
        .addTextArea((ta) => {
          ta.inputEl.addClass('mazi-auto-grow')
          this.attachAutoGrow(ta.inputEl)
          ta.setPlaceholder(placeholder)
          ta.setValue(this.draft[key])
          ta.onChange((v) => {
            this.draft[key] = v
            this.aiChecklistRefresh?.()
          })
        })
    }
    longField('外观', '颜色、材质、纹饰等', '颜色、材质、纹饰等', 'appearance')
    longField('能力/效果', '有什么用？能做什么？', '有什么用？能做什么？', 'ability')
    longField(
      '能力边界 / 使用代价',
      'v1.19.0：这件东西「做不到什么」或「用了要付出什么代价」。AI 一致性分析会据此核对正文有没有越界，防战力崩坏。',
      '如：不能主动伤人；每用一次折损三年寿元；只能在月夜生效',
      'boundary'
    )
    new Setting(dossier)
      .setName('关联角色')
      .setDesc('逗号或空格分隔')
      .addText((text) =>
        text
          .setValue(this.draft.relatedCharacters.join(', '))
          .onChange((v) =>
            (this.draft.relatedCharacters = v
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean))
          )
      )

    // 与角色弹窗一致的底部操作区（编辑态多一个「打开笔记」）
    this.renderFooter(contentEl)
  }

  private renderHeader(parent: HTMLElement): void {
    const header = parent.createDiv({ cls: 'mazi-char-header' })
    const avatar = header.createDiv({ cls: 'mazi-char-avatar' })
    this.avatarEl = avatar
    this.updateAvatarPreview()

    const right = header.createDiv({ cls: 'mazi-char-avatar-actions' })
    const pick = right.createEl('button', { text: '选择头像' })
    pick.addEventListener('click', () => {
      new ImagePickerModal(
        this.app,
        (file) => {
          this.draft.avatar = file.path
          this.updateAvatarPreview()
        },
        this.plugin.data.settings.assetFolder,
        this.plugin.data.settings.projectRoot
      ).open()
    })
    if (this.draft.avatar) {
      const clear = right.createEl('button', { text: '清除' })
      clear.addEventListener('click', () => {
        this.draft.avatar = ''
        this.updateAvatarPreview()
      })
    }
  }

  private updateAvatarPreview(): void {
    this.avatarEl.empty()
    const src = this.avatarSrc(this.draft.avatar)
    if (src) {
      const img = this.avatarEl.createEl('img', { attr: { src, alt: this.draft.name } })
      img.setCssProps({ '--mazi-object-position': 'center top' })
      img.addClass('mazi-v-object-position')
    } else {
      this.avatarEl.setText((this.draft.name || '?').slice(0, 1))
      this.avatarEl.style.setProperty('--mazi-avatar-color', this.accentColor())
    }
  }

  /** v1.17.0：热度星级 1–5，再点当前星清零（与角色卡一致） */
  private renderHeatSetting(parent: HTMLElement): void {
    const setting = new Setting(parent)
      .setName('热度')
      .setDesc('物品重要性，1–5 颗星。卡片右上角以黄星显示。')
    const wrap = setting.controlEl.createDiv({ cls: 'mazi-heat-picker' })
    const rerender = (): void => {
      wrap.empty()
      for (let n = 1; n <= 5; n++) {
        const filled = n <= this.draft.heat
        const star = wrap.createEl('button', {
          cls: `mazi-heat-star${filled ? ' is-on' : ''}`,
          text: '★'
        })
        star.setAttribute('aria-label', `${n} 星`)
        star.addEventListener('click', () => {
          this.draft.heat = this.draft.heat === n ? 0 : n
          rerender()
        })
      }
      if (this.draft.heat > 0) {
        const clear = wrap.createEl('button', { cls: 'mazi-chip', text: '清除' })
        clear.addEventListener('click', () => {
          this.draft.heat = 0
          rerender()
        })
      }
    }
    rerender()
  }

  /** v1.18.0：流转/状态轨迹编辑区——事件列表可增删改，章节锚点可选章节 */
  private renderTimelineSection(parent: HTMLElement): void {
    const wrap = parent.createDiv({ cls: 'mazi-timeline-editor' })
    const head = wrap.createDiv({ cls: 'mazi-timeline-editor-head' })
    head.createEl('span', { cls: 'mazi-timeline-editor-title', text: '流转与状态轨迹' })
    head.createEl('span', {
      cls: 'mazi-timeline-editor-hint',
      text: '记录这件物品在故事里的易手与状态变化，卡片会显示最新快照'
    })

    const list = wrap.createDiv({ cls: 'mazi-timeline-list' })
    const rerender = (): void => {
      list.empty()
      this.aiChecklistRefresh?.()
      if (this.draft.events.length === 0) {
        list.createEl('div', {
          cls: 'mazi-timeline-empty',
          text: '还没有轨迹事件。点「＋ 添加事件」记第一笔。'
        })
      }
      this.draft.events.forEach((ev, idx) => {
        const row = list.createDiv({ cls: `mazi-timeline-row type-${ev.type}` })
        const no = row.createEl('span', { cls: 'mazi-timeline-no', text: `${idx + 1}` })

        const mid = row.createDiv({ cls: 'mazi-timeline-fields' })
        const typeSel = mid.createEl('select', { cls: 'dropdown mazi-timeline-type' })
        typeSel.createEl('option', { value: 'transfer', text: '流转（谁→谁）' })
        typeSel.createEl('option', { value: 'state', text: '状态（完好→损坏…）' })
        typeSel.value = ev.type
        typeSel.addEventListener('change', () => {
          this.draft.events[idx].type = typeSel.value === 'state' ? 'state' : 'transfer'
          rerender()
        })

        const pair = mid.createDiv({ cls: 'mazi-timeline-pair' })
        const from = pair.createEl('input', {
          cls: 'mazi-timeline-input',
          attr: { type: 'text', placeholder: ev.type === 'transfer' ? '原持有者' : '原状态' }
        })
        from.value = ev.from
        from.addEventListener('input', () => (this.draft.events[idx].from = from.value))
        pair.createEl('span', { cls: 'mazi-timeline-arrow', text: '→' })
        const to = pair.createEl('input', {
          cls: 'mazi-timeline-input',
          attr: { type: 'text', placeholder: ev.type === 'transfer' ? '新持有者' : '新状态' }
        })
        to.value = ev.to
        to.addEventListener('input', () => (this.draft.events[idx].to = to.value))

        const reason = mid.createEl('input', {
          cls: 'mazi-timeline-input mazi-timeline-reason',
          attr: { type: 'text', placeholder: '原因/说明（选填），如：雨夜赠予、被夺走、断为两截' }
        })
        reason.value = ev.reason
        reason.addEventListener('input', () => (this.draft.events[idx].reason = reason.value))

        const chapter = mid.createEl('input', {
          cls: 'mazi-timeline-input mazi-timeline-chapter',
          attr: { type: 'text', placeholder: '章节锚点（选填），如：003-第三章-雨夜' }
        })
        chapter.value = ev.chapter
        chapter.addEventListener('input', () => (this.draft.events[idx].chapter = chapter.value))

        const ops = row.createDiv({ cls: 'mazi-timeline-ops' })
        const up = ops.createEl('button', { text: '↑' })
        up.setAttribute('aria-label', '上移')
        up.disabled = idx === 0
        up.addEventListener('click', () => {
          const arr = this.draft.events
          ;[arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]]
          rerender()
        })
        const down = ops.createEl('button', { text: '↓' })
        down.setAttribute('aria-label', '下移')
        down.disabled = idx === this.draft.events.length - 1
        down.addEventListener('click', () => {
          const arr = this.draft.events
          ;[arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]]
          rerender()
        })
        const del = ops.createEl('button', { cls: 'mod-warning', text: '✕' })
        del.setAttribute('aria-label', '删除事件')
        del.addEventListener('click', () => {
          this.draft.events.splice(idx, 1)
          rerender()
        })
      })
    }
    rerender()

    const add = wrap.createEl('button', { cls: 'mazi-timeline-add', text: '＋ 添加事件' })
    add.addEventListener('click', () => {
      const ev: ItemEvent = {
        id: makeItemEventId(),
        type: this.draft.events.length ? this.draft.events[this.draft.events.length - 1].type : 'transfer',
        chapter: '',
        from: this.draft.events.length ? this.draft.events[this.draft.events.length - 1].to : this.draft.owner,
        to: '',
        reason: ''
      }
      this.draft.events.push(ev)
      rerender()
    })
  }

  private avatarSrc(raw: string): string | null {
    const clean = (raw || '').replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim()
    if (!clean) return null
    const direct = this.app.vault.getAbstractFileByPath(normalizePath(clean))
    const file =
      direct instanceof TFile
        ? direct
        : this.app.metadataCache.getFirstLinkpathDest(clean, this.existing?.file.path ?? '')
    return file instanceof TFile ? this.app.vault.getResourcePath(file) : null
  }

  /** 多行输入框：自动换行 + 高度随内容增长 */
  private attachAutoGrow(area: HTMLTextAreaElement): void {
    const resize = () => {
      area.setCssProps({ '--mazi-height': 'auto' })
      area.addClass('mazi-v-height')
      area.style.height = `${area.scrollHeight}px`
    }
    area.addEventListener('input', resize)
    requestAnimationFrame(resize)
  }

  private renderFooter(parent: HTMLElement): void {
    const footer = parent.createDiv({ cls: 'mazi-modal-footer' })

    if (this.existing) {
      const open = footer.createEl('button', { text: '打开笔记' })
      open.addEventListener('click', () => {
        void this.app.workspace.getLeaf(false).openFile(this.existing!.file)
        this.close()
      })
    }

    const spacer = footer.createDiv({ cls: 'mazi-footer-spacer' })
    spacer.setAttribute('aria-hidden', 'true')
    footer.createEl('button', { text: '取消' }).addEventListener('click', () => this.close())
    footer
      .createEl('button', { cls: 'mod-cta', text: this.existing ? '保存' : '创建' })
      .addEventListener('click', () => void this.doSave())
  }

  async doSave(): Promise<void> {
    if (!this.draft.name.trim()) {
      new Notice('物品名不能为空')
      return
    }
    try {
      const store = this.plugin.itemStore!
      if (this.existing) {
        await store.update(this.existing, this.draft)
      } else {
        await store.create(this.draft)
      }
      this.plugin.refreshViews()
      this.onDone?.()
      this.close()
    } catch (err) {
      new Notice(`保存失败：${(err as Error).message}`)
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
