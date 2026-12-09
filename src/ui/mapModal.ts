import { App, Modal, Notice, Setting } from 'obsidian'
import {
  MapStore,
  MapType,
  MAP_TYPE_LABELS,
  MAP_TYPE_ICONS,
  type MapMeta,
  type MapPinStyle
} from '../mapStore'
import type MaziPlugin from '../main'

export interface MapCreateResult {
  name: string
  mapType: MapType
  parentPath: string
  openAfterCreate: boolean
}

/** 新建地图弹窗 */
export class MapCreateModal extends Modal {
  private nameInput!: HTMLInputElement
  private mapType: MapType = 'custom'
  private parentInput!: HTMLInputElement
  private sceneInput!: HTMLInputElement
  private openAfterCreate = true
  private onDone: (result: MapCreateResult | null) => void
  private maps: MapMeta[] = []

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private initialParent?: string,
    private initialType?: MapType,
    onDone?: (result: MapCreateResult | null) => void
  ) {
    super(app)
    this.onDone = onDone || (() => {})
  }

  async onOpen(): Promise<void> {
    const { contentEl, titleEl } = this
    titleEl.setText('🗺 新建地图')
    contentEl.empty()

    // 顶部提示（Excalidraw 未安装时）
    const store = this.plugin.mapStore
    if (!store.isExcalidrawAvailable()) {
      const warn = contentEl.createDiv({
        cls: 'mazi-warn-banner',
        text: '⚠ 未检测到 Excalidraw 插件。地图文件仍会创建，但无法自动打开。请到社区插件安装 "Excalidraw"。'
      })
      warn.setCssProps({ '--mazi-padding': '10px 12px', '--mazi-margin-bottom': '12px', '--mazi-background': 'var(--background-modifier-warning)', '--mazi-border-radius': '6px', '--mazi-font-size': '12px' })
      warn.addClass('mazi-v-padding', 'mazi-v-margin-bottom', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-font-size')
    }

    // 预设数据：已有的地图列表（用于 parent datalist）
    try {
      this.maps = await store.listAllForPicker()
    } catch {
      this.maps = []
    }

    // 1. 地图名称
    new Setting(contentEl)
      .setName('地图名称')
      .setDesc('比如：修仙大陆、大唐国、青冥宗')
      .addText((t) => {
        this.nameInput = t.inputEl
        t.inputEl.focus()
        t.inputEl.placeholder = '请输入地图名称'
      })

    // 2. 地图类型
    const typeDesc = contentEl.createDiv({
      cls: 'setting-item',
      text: '地图类型'
    })
    typeDesc.setCssProps({ '--mazi-margin-bottom': '4px', '--mazi-font-weight': '500' })
    typeDesc.addClass('mazi-v-margin-bottom', 'mazi-v-font-weight')
    const typeHint = contentEl.createDiv({
      cls: 'setting-item-description',
      text: '决定地图的层级定位，帮助组织地图树。'
    })
    typeHint.setCssProps({ '--mazi-margin-bottom': '12px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '12px' })
    typeHint.addClass('mazi-v-margin-bottom', 'mazi-v-color', 'mazi-v-font-size')

    const typeOptions = contentEl.createDiv()
    typeOptions.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-wrap': 'wrap', '--mazi-gap': '6px', '--mazi-margin-bottom': '12px' })
    typeOptions.addClass('mazi-v-display', 'mazi-v-flex-wrap', 'mazi-v-gap', 'mazi-v-margin-bottom')

    const types: MapType[] = ['world', 'country', 'city', 'scene', 'custom']
    const initialSelected = this.initialType || 'custom'
    for (const t of types) {
      const chip = typeOptions.createDiv({
        cls: `mazi-type-chip${t === initialSelected ? ' selected' : ''}`,
        text: `${MAP_TYPE_ICONS[t]} ${MAP_TYPE_LABELS[t]}`
      })
      chip.setCssProps({ '--mazi-padding': '6px 12px', '--mazi-border-radius': '16px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-cursor': 'pointer', '--mazi-font-size': '13px', '--mazi-background': 'var(--background-secondary)', '--mazi-transition': 'all 0.15s' })
      chip.addClass('mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-border', 'mazi-v-cursor', 'mazi-v-font-size', 'mazi-v-background', 'mazi-v-transition')
      if (t === initialSelected) {
        chip.setCssProps({ '--mazi-border-color': 'var(--interactive-accent)' })
        chip.addClass('mazi-v-border-color')
        chip.setCssProps({ '--mazi-color': 'var(--interactive-accent)' })
        chip.addClass('mazi-v-color')
      }
      chip.addEventListener('click', () => {
        this.mapType = t
        typeOptions
          .querySelectorAll('.mazi-type-chip')
          .forEach((el) => {
            ;(el as HTMLElement).setCssProps({ '--mazi-border-color': 'var(--background-modifier-border)' })
            ;(el as HTMLElement).addClass('mazi-v-border-color')
            ;(el as HTMLElement).setCssProps({ '--mazi-color': 'var(--text-normal)' })
            ;(el as HTMLElement).addClass('mazi-v-color')
          })
        chip.setCssProps({ '--mazi-border-color': 'var(--interactive-accent)' })
        chip.addClass('mazi-v-border-color')
        chip.setCssProps({ '--mazi-color': 'var(--interactive-accent)' })
        chip.addClass('mazi-v-color')
      })
    }
    this.mapType = initialSelected

    // 3. 上级地图（可选）
    if (this.maps.length > 0 || this.initialParent) {
      new Setting(contentEl)
        .setName('上级地图（可选）')
        .setDesc('关联一张已存在的地图作为"父地图"，形成层级结构。')
        .addText((t) => {
          this.parentInput = t.inputEl
          t.inputEl.placeholder = '留空=顶层地图'
          if (this.initialParent) t.setValue(this.initialParent)
          // datalist 自动补全
          const datalistId = 'mazi-map-parents'
          const datalist = document.createElement('datalist')
          datalist.id = datalistId
          for (const m of this.maps) {
            const opt = document.createElement('option')
            opt.value = m.path
            opt.textContent = `${m.displayName}（${MAP_TYPE_LABELS[m.mapType]}）`
            datalist.appendChild(opt)
          }
          t.inputEl.setAttribute('list', datalistId)
          t.inputEl.parentElement?.parentElement?.appendChild(datalist)
        })
    }

    // 4. 关联场景（可选：场景库中已有的）
    try {
      const scenes = await this.plugin.sceneStore.scan()
      if (scenes.length > 0) {
        new Setting(contentEl)
          .setName('关联起始场景（可选）')
          .setDesc('选中后可在新建地图时手动先摆上这个场景的钉点。')
          .addText((t) => {
            this.sceneInput = t.inputEl
            t.inputEl.placeholder = '场景名称，如：青冥宗'
            const datalistId = 'mazi-map-scenes'
            const datalist = document.createElement('datalist')
            datalist.id = datalistId
            for (const s of scenes) {
              const opt = document.createElement('option')
              opt.value = s.name
              datalist.appendChild(opt)
            }
            t.inputEl.setAttribute('list', datalistId)
            t.inputEl.parentElement?.parentElement?.appendChild(datalist)
          })
      }
    } catch {
      /* sceneStore 可能不存在 */
    }

    // 5. 创建后自动打开
    const openRow = contentEl.createDiv()
    openRow.setCssProps({ '--mazi-display': 'flex', '--mazi-align-items': 'center', '--mazi-gap': '8px', '--mazi-margin': '12px 0' })
    openRow.addClass('mazi-v-display', 'mazi-v-align-items', 'mazi-v-gap', 'mazi-v-margin')
    const openCb = openRow.createEl('input', {
      type: 'checkbox',
      cls: 'checkbox'
    })
    openCb.checked = true
    openCb.addEventListener('change', () => {
      this.openAfterCreate = openCb.checked
    })
    openRow.createEl('label', { text: '创建后用 Excalidraw 自动打开' })

    // 6. 按钮
    const btnRow = contentEl.createDiv()
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '16px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')

    const cancelBtn = btnRow.createEl('button', { text: '取消' })
    cancelBtn.addEventListener('click', () => {
      this.onDone(null)
      this.close()
    })

    const confirmBtn = btnRow.createEl('button', {
      text: '创建地图',
      cls: 'mod-cta'
    })
    confirmBtn.addEventListener('click', () => {
      void this.submit()
    })

    // 回车提交
    this.nameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.submit()
    })
  }

  private async submit(): Promise<void> {
    const name = this.nameInput?.value.trim()
    if (!name) {
      new Notice('请输入地图名称')
      this.nameInput?.focus()
      return
    }

    const parentPath = this.parentInput?.value.trim() || ''

    const result: MapCreateResult = {
      name,
      mapType: this.mapType,
      parentPath,
      openAfterCreate: this.openAfterCreate
    }

    this.onDone(result)
    this.close()
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** 地图编辑弹窗（改名字/类型/上级） */
export class MapEditModal extends Modal {
  constructor(
    app: App,
    private plugin: MaziPlugin,
    private meta: MapMeta,
    private onDone: () => void
  ) {
    super(app)
  }

  async onOpen(): Promise<void> {
    const { contentEl, titleEl } = this
    titleEl.setText('✏ 编辑地图')
    contentEl.empty()

    const store = this.plugin.mapStore
    const maps = await store.listAllForPicker()
    // 排除自己（不能把自己设为 parent）
    const filteredMaps = maps.filter((m) => m.path !== this.meta.path)

    let newName = this.meta.displayName
    let newType: MapType = this.meta.mapType
    let newParent = this.meta.parent

    new Setting(contentEl)
      .setName('地图名称')
      .addText((t) => {
        t.setValue(newName)
        t.inputEl.addEventListener('input', () => {
          newName = t.inputEl.value
        })
      })

    // 类型选择
    const typeOptions = contentEl.createDiv()
    typeOptions.setCssProps({ '--mazi-display': 'flex', '--mazi-flex-wrap': 'wrap', '--mazi-gap': '6px', '--mazi-margin-bottom': '12px' })
    typeOptions.addClass('mazi-v-display', 'mazi-v-flex-wrap', 'mazi-v-gap', 'mazi-v-margin-bottom')
    const types: MapType[] = ['world', 'country', 'city', 'scene', 'custom']
    for (const t of types) {
      const chip = typeOptions.createDiv({
        text: `${MAP_TYPE_ICONS[t]} ${MAP_TYPE_LABELS[t]}`
      })
      chip.setCssProps({ '--mazi-padding': '6px 12px', '--mazi-border-radius': '16px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-cursor': 'pointer', '--mazi-font-size': '13px', '--mazi-background': 'var(--background-secondary)' })
      chip.addClass('mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-border', 'mazi-v-cursor', 'mazi-v-font-size', 'mazi-v-background')
      if (t === newType) {
        chip.setCssProps({ '--mazi-border-color': 'var(--interactive-accent)' })
        chip.addClass('mazi-v-border-color')
        chip.setCssProps({ '--mazi-color': 'var(--interactive-accent)' })
        chip.addClass('mazi-v-color')
      }
      chip.addEventListener('click', () => {
        newType = t
        typeOptions
          .querySelectorAll(':scope > div')
          .forEach((el, i) => {
            chip.setCssProps({ '--mazi-border-color': 'var(--background-modifier-border)' })
            chip.addClass('mazi-v-border-color')
            ;(chip as HTMLElement).setCssProps({ '--mazi-color': 'var(--text-normal)' })
            ;(chip as HTMLElement).addClass('mazi-v-color')
          })
        chip.setCssProps({ '--mazi-border-color': 'var(--interactive-accent)' })
        chip.addClass('mazi-v-border-color')
        chip.setCssProps({ '--mazi-color': 'var(--interactive-accent)' })
        chip.addClass('mazi-v-color')
      })
    }

    new Setting(contentEl)
      .setName('上级地图')
      .setDesc('留空=顶层地图')
      .addText((t) => {
        t.setValue(newParent)
        t.inputEl.placeholder = '留空=顶层'
        const datalistId = 'mazi-map-parents-edit'
        const datalist = document.createElement('datalist')
        datalist.id = datalistId
        for (const m of filteredMaps) {
          const opt = document.createElement('option')
          opt.value = m.path
          datalist.appendChild(opt)
        }
        t.inputEl.setAttribute('list', datalistId)
        t.inputEl.parentElement?.parentElement?.appendChild(datalist)
        t.inputEl.addEventListener('input', () => {
          newParent = t.inputEl.value.trim()
        })
      })

    const btnRow = contentEl.createDiv()
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '16px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')

    const cancelBtn = btnRow.createEl('button', { text: '取消' })
    cancelBtn.addEventListener('click', () => this.close())

    const confirmBtn = btnRow.createEl('button', {
      text: '保存',
      cls: 'mod-cta'
    })
    confirmBtn.addEventListener('click', async () => {
      try {
        await store.updateMeta(this.meta.path, {
          displayName: newName,
          mapType: newType,
          parent: newParent
        })
        new Notice('已保存')
        this.onDone()
        this.close()
      } catch (err) {
        new Notice(`保存失败：${(err as Error).message}`)
      }
    })
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/** 在地图上添加可跳转到场景文件的钉点 */
export class MapPinModal extends Modal {
  private scenes: import('../sceneItemStore').SceneEntry[] = []
  private selectedScenePath = ''
  private pinStyle: MapPinStyle = 'pin'
  private busy = false

  constructor(
    app: App,
    private plugin: MaziPlugin,
    private meta: MapMeta,
    private onDone: () => void
  ) {
    super(app)
  }

  async onOpen(): Promise<void> {
    const { contentEl, titleEl } = this
    titleEl.setText('📌 关联场景')
    contentEl.empty()

    const intro = contentEl.createDiv({
      text: `在「${this.meta.displayName}」上添加一个场景钉点`
    })
    intro.setCssProps({ '--mazi-margin-bottom': '16px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '13px' })
    intro.addClass('mazi-v-margin-bottom', 'mazi-v-color', 'mazi-v-font-size')

    try {
      this.scenes = (await this.plugin.sceneStore.scan()).sort((a, b) =>
        a.name.localeCompare(b.name)
      )
    } catch (err) {
      contentEl.createDiv({ text: `场景库读取失败：${(err as Error).message}` })
      return
    }

    if (this.scenes.length === 0) {
      const empty = contentEl.createDiv({
        text: '场景库还没有场景。请先在「场景」面板新建场景，再来添加钉点。'
      })
      empty.setCssProps({ '--mazi-padding': '16px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px', '--mazi-line-height': '1.6' })
      empty.addClass('mazi-v-padding', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-line-height')
      const closeBtn = contentEl.createEl('button', { text: '知道了' })
      closeBtn.setCssProps({ '--mazi-margin-top': '16px' })
      closeBtn.addClass('mazi-v-margin-top')
      closeBtn.addEventListener('click', () => this.close())
      return
    }

    this.selectedScenePath = this.scenes[0].file.path
    new Setting(contentEl)
      .setName('选择场景')
      .setDesc('钉点会关联到这个场景文件，不需要手填场景名或路径。')
      .addDropdown((dropdown) => {
        for (const scene of this.scenes) {
          dropdown.addOption(
            scene.file.path,
            `${scene.name}（${scene.category}）`
          )
        }
        dropdown.setValue(this.selectedScenePath)
        dropdown.onChange((value) => {
          this.selectedScenePath = value
        })
        dropdown.selectEl.setCssProps({ '--mazi-min-width': '220px' })
        dropdown.selectEl.addClass('mazi-v-min-width')
      })

    const styleLabel = contentEl.createDiv({ text: '钉点样式' })
    styleLabel.setCssProps({ '--mazi-font-weight': '500', '--mazi-margin': '16px 0 8px' })
    styleLabel.addClass('mazi-v-font-weight', 'mazi-v-margin')
    const styleRow = contentEl.createDiv()
    styleRow.setCssProps({ '--mazi-display': 'flex', '--mazi-gap': '8px', '--mazi-flex-wrap': 'wrap' })
    styleRow.addClass('mazi-v-display', 'mazi-v-gap', 'mazi-v-flex-wrap')

    const styleOptions: Array<{
      value: MapPinStyle
      label: string
    }> = [
      { value: 'pin', label: '📍 圆点＋场景名' },
      { value: 'label', label: '🏷 圆角文字标签' }
    ]
    const styleButtons: HTMLButtonElement[] = []
    const refreshStyles = () => {
      styleButtons.forEach((btn, index) => {
        const selected = styleOptions[index].value === this.pinStyle
        btn.style.borderColor = selected
          ? 'var(--interactive-accent)'
          : 'var(--background-modifier-border)'
        btn.style.color = selected
          ? 'var(--interactive-accent)'
          : 'var(--text-normal)'
        btn.style.background = selected
          ? 'var(--interactive-accent-hover)'
          : 'var(--background-secondary)'
      })
    }
    for (const option of styleOptions) {
      const btn = styleRow.createEl('button', { text: option.label })
      btn.setCssProps({ '--mazi-padding': '8px 12px', '--mazi-border-radius': '6px', '--mazi-border': '1px solid var(--background-modifier-border)', '--mazi-cursor': 'pointer', '--mazi-font-size': '13px' })
      btn.addClass('mazi-v-padding', 'mazi-v-border-radius', 'mazi-v-border', 'mazi-v-cursor', 'mazi-v-font-size')
      btn.addEventListener('click', () => {
        this.pinStyle = option.value
        refreshStyles()
      })
      styleButtons.push(btn)
    }
    refreshStyles()

    const hint = contentEl.createDiv({
      text: '确认后会自动打开地图并保存钉点。钉点会放在现有内容上方，之后可在 Excalidraw 中拖动调整位置；钉点和场景名都带有场景链接。'
    })
    hint.setCssProps({ '--mazi-margin-top': '14px', '--mazi-padding': '10px 12px', '--mazi-background': 'var(--background-secondary)', '--mazi-border-radius': '6px', '--mazi-color': 'var(--text-muted)', '--mazi-font-size': '12px', '--mazi-line-height': '1.6' })
    hint.addClass('mazi-v-margin-top', 'mazi-v-padding', 'mazi-v-background', 'mazi-v-border-radius', 'mazi-v-color', 'mazi-v-font-size', 'mazi-v-line-height')

    const btnRow = contentEl.createDiv()
    btnRow.setCssProps({ '--mazi-display': 'flex', '--mazi-justify-content': 'flex-end', '--mazi-gap': '8px', '--mazi-margin-top': '18px' })
    btnRow.addClass('mazi-v-display', 'mazi-v-justify-content', 'mazi-v-gap', 'mazi-v-margin-top')
    const cancelBtn = btnRow.createEl('button', { text: '取消' })
    cancelBtn.addEventListener('click', () => this.close())
    const confirmBtn = btnRow.createEl('button', {
      text: '添加钉点',
      cls: 'mod-cta'
    })
    confirmBtn.addEventListener('click', () => {
      if (!this.busy) void this.submit(confirmBtn, cancelBtn)
    })
  }

  private async submit(
    confirmBtn: HTMLButtonElement,
    cancelBtn: HTMLButtonElement
  ): Promise<void> {
    const scene = this.scenes.find(
      (entry) => entry.file.path === this.selectedScenePath
    )
    if (!scene) {
      new Notice('请选择要关联的场景')
      return
    }

    this.busy = true
    confirmBtn.disabled = true
    cancelBtn.disabled = true
    confirmBtn.setText('正在添加…')
    try {
      await this.plugin.mapStore.addScenePin({
        mapPath: this.meta.path,
        scenePath: scene.file.path,
        sceneName: scene.name,
        style: this.pinStyle
      })
      new Notice(`已添加场景钉点：${scene.name}`)
      this.onDone()
      this.close()
    } catch (err) {
      new Notice(`添加失败：${(err as Error).message}`)
      this.busy = false
      confirmBtn.disabled = false
      cancelBtn.disabled = false
      confirmBtn.setText('添加钉点')
    }
  }

  onClose(): void {
    this.contentEl.empty()
  }
}
