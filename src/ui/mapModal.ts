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
      warn.style.cssText =
        'padding:10px 12px;margin-bottom:12px;background:var(--background-modifier-warning);border-radius:6px;font-size:12px;'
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
    typeDesc.style.cssText = 'margin-bottom:4px;font-weight:500;'
    const typeHint = contentEl.createDiv({
      cls: 'setting-item-description',
      text: '决定地图的层级定位，帮助组织地图树。'
    })
    typeHint.style.cssText = 'margin-bottom:12px;color:var(--text-muted);font-size:12px;'

    const typeOptions = contentEl.createDiv()
    typeOptions.style.cssText =
      'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;'

    const types: MapType[] = ['world', 'country', 'city', 'scene', 'custom']
    const initialSelected = this.initialType || 'custom'
    for (const t of types) {
      const chip = typeOptions.createDiv({
        cls: `mazi-type-chip${t === initialSelected ? ' selected' : ''}`,
        text: `${MAP_TYPE_ICONS[t]} ${MAP_TYPE_LABELS[t]}`
      })
      chip.style.cssText =
        'padding:6px 12px;border-radius:16px;border:1px solid var(--background-modifier-border);cursor:pointer;font-size:13px;background:var(--background-secondary);transition:all 0.15s;'
      if (t === initialSelected) {
        chip.style.borderColor = 'var(--interactive-accent)'
        chip.style.color = 'var(--interactive-accent)'
      }
      chip.addEventListener('click', () => {
        this.mapType = t
        typeOptions
          .querySelectorAll('.mazi-type-chip')
          .forEach((el) => {
            ;(el as HTMLElement).style.borderColor =
              'var(--background-modifier-border)'
            ;(el as HTMLElement).style.color = 'var(--text-normal)'
          })
        chip.style.borderColor = 'var(--interactive-accent)'
        chip.style.color = 'var(--interactive-accent)'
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
    openRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin:12px 0;'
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
    btnRow.style.cssText =
      'display:flex;justify-content:flex-end;gap:8px;margin-top:16px;'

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
    typeOptions.style.cssText =
      'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;'
    const types: MapType[] = ['world', 'country', 'city', 'scene', 'custom']
    for (const t of types) {
      const chip = typeOptions.createDiv({
        text: `${MAP_TYPE_ICONS[t]} ${MAP_TYPE_LABELS[t]}`
      })
      chip.style.cssText =
        'padding:6px 12px;border-radius:16px;border:1px solid var(--background-modifier-border);cursor:pointer;font-size:13px;background:var(--background-secondary);'
      if (t === newType) {
        chip.style.borderColor = 'var(--interactive-accent)'
        chip.style.color = 'var(--interactive-accent)'
      }
      chip.addEventListener('click', () => {
        newType = t
        typeOptions
          .querySelectorAll(':scope > div')
          .forEach((el, i) => {
            chip.style.borderColor = 'var(--background-modifier-border)'
            ;(chip as HTMLElement).style.color = 'var(--text-normal)'
          })
        chip.style.borderColor = 'var(--interactive-accent)'
        chip.style.color = 'var(--interactive-accent)'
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
    btnRow.style.cssText =
      'display:flex;justify-content:flex-end;gap:8px;margin-top:16px;'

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
    intro.style.cssText =
      'margin-bottom:16px;color:var(--text-muted);font-size:13px;'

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
      empty.style.cssText =
        'padding:16px;background:var(--background-secondary);border-radius:6px;line-height:1.6;'
      const closeBtn = contentEl.createEl('button', { text: '知道了' })
      closeBtn.style.marginTop = '16px'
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
        dropdown.selectEl.style.minWidth = '220px'
      })

    const styleLabel = contentEl.createDiv({ text: '钉点样式' })
    styleLabel.style.cssText = 'font-weight:500;margin:16px 0 8px;'
    const styleRow = contentEl.createDiv()
    styleRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;'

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
      btn.style.cssText =
        'padding:8px 12px;border-radius:6px;border:1px solid var(--background-modifier-border);cursor:pointer;font-size:13px;'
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
    hint.style.cssText =
      'margin-top:14px;padding:10px 12px;background:var(--background-secondary);border-radius:6px;color:var(--text-muted);font-size:12px;line-height:1.6;'

    const btnRow = contentEl.createDiv()
    btnRow.style.cssText =
      'display:flex;justify-content:flex-end;gap:8px;margin-top:18px;'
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
