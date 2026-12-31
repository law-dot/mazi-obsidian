import { App, Notice, TFile, Vault } from 'obsidian'
import { t } from './i18n'
import { listFilesUnder } from './utils/vaultScope'

export type MapType = 'world' | 'country' | 'city' | 'scene' | 'custom'
export type MapPinStyle = 'pin' | 'label'

export interface MapMeta {
  /** 地图文件的 vault 路径 */
  path: string
  /** 地图文件名（不含扩展名） */
  name: string
  /** 地图显示名（mazi-map-name） */
  displayName: string
  /** 地图类型 */
  mapType: MapType
  /** 上级地图路径（空字符串=顶层） */
  parent: string
  /** 钉点数（Excalidraw 元素数量，粗略统计） */
  pinCount: number
  /** 创建时间 */
  createdAt: number
  /** 修改时间 */
  updatedAt: number
  /** 子地图（运行时拼出） */
  children: MapMeta[]
}

const MAP_FILE_EXT = '.excalidraw.md'
const MAZI_TYPE = 'map'

const MAP_TYPE_I18N: Record<MapType, string> = {
  world: 'ui.map.type.world',
  country: 'ui.map.type.country',
  city: 'ui.map.type.city',
  scene: 'ui.map.type.scene',
  custom: 'ui.map.type.custom'
}

/** 地图类型显示名按界面语言取；存储值仍是 world/country/city/scene/custom */
export const mapTypeLabel = (type: MapType): string => t(MAP_TYPE_I18N[type] || MAP_TYPE_I18N.custom)

export const MAP_TYPE_ICONS: Record<MapType, string> = {
  world: '🌍',
  country: '🏛',
  city: '🏙',
  scene: '📍',
  custom: '🗺'
}

/** 地图 Store：管理地图文件目录 + 元数据 + 和 Excalidraw 协作 */
export class MapStore {
  constructor(
    private app: App,
    private getMapRoot: () => string,
    private getSceneRoot: () => string
  ) {}

  /**
   * ExcalidrawAutomate 是第三方插件挂在 window 上的非公开接口，
   * 版本升级可能改名或移除。统一从这里读取，所有调用方必须做特性检测。
   */
  private getExcalidraw(): Record<string, any> | null {
    const w = window as unknown as {
      ExcalidrawAutomate?: Record<string, any>
    }
    const ea = w.ExcalidrawAutomate
    return ea && typeof ea === 'object' ? ea : null
  }

  /** 检测 Excalidraw 插件是否安装并暴露 API */
  isExcalidrawAvailable(): boolean {
    return !!this.getExcalidraw()
  }

  /** 扫描地图目录，返回扁平列表 */
  async scan(): Promise<MapMeta[]> {
    const root = this.getMapRoot()
    const files = listFilesUnder(this.app, root).filter(
      (f) => f.path.endsWith(MAP_FILE_EXT)
    )

    const results: MapMeta[] = []
    for (const file of files) {
      try {
        const meta = await this.parseMapFile(file)
        if (meta) results.push(meta)
      } catch {
        // 忽略损坏的文件
      }
    }
    return results.sort((a, b) => a.path.localeCompare(b.path))
  }

  /** 返回层级树（顶层 → 子地图嵌套） */
  async getTree(): Promise<MapMeta[]> {
    const flat = await this.scan()
    const byPath = new Map<string, MapMeta>()
    for (const m of flat) byPath.set(m.path, m)

    // 清空 children
    for (const m of flat) m.children = []

    const roots: MapMeta[] = []
    for (const m of flat) {
      if (m.parent && byPath.has(m.parent)) {
        byPath.get(m.parent)!.children.push(m)
      } else {
        roots.push(m)
      }
    }
    // 对子地图按路径排序
    const sortRecursive = (list: MapMeta[]) => {
      list.sort((a, b) => a.displayName.localeCompare(b.displayName))
      for (const m of list) sortRecursive(m.children)
    }
    sortRecursive(roots)
    return roots
  }

  /** 从 TFile 解析地图元数据 */
  private async parseMapFile(file: TFile): Promise<MapMeta | null> {
    const raw = await this.app.vault.read(file)

    // 用 metadataCache 读 frontmatter
    const cache = this.app.metadataCache.getFileCache(file)
    const fm = cache?.frontmatter ?? {}

    // 验证是我们的地图文件
    if (fm['mazi-type'] !== MAZI_TYPE) {
      // 也可能是普通 excalidraw 文件没有 mazi 标记，跳过
      return null
    }

    const displayName =
      (fm['mazi-map-name'] as string) ||
      (fm['title'] as string) ||
      file.basename.replace(/\.excalidraw$/, '')

    const mapType = (fm['mazi-map-type'] as MapType) || 'custom'
    const parent = (fm['mazi-parent'] as string) || ''

    // 粗略数钉点数：优先让 Excalidraw 读取，兼容压缩与未压缩格式
    const pinCount = await this.countExcalidrawElements(file, raw)

    return {
      path: file.path,
      name: file.basename,
      displayName,
      mapType,
      parent,
      pinCount,
      createdAt: file.stat.ctime,
      updatedAt: file.stat.mtime,
      children: []
    }
  }

  /** 读取 Excalidraw 元素数量，优先使用官方解析器 */
  private async countExcalidrawElements(
    file: TFile,
    raw: string
  ): Promise<number> {
    const ea = this.getExcalidraw()
    if (typeof ea?.getSceneFromFile === 'function') {
      try {
        const scene = await ea.getSceneFromFile(file)
        if (Array.isArray(scene?.elements)) {
          return scene.elements.filter((el: any) => !el.isDeleted).length
        }
      } catch {
        // 继续尝试直接读取正文
      }
    }

    const codeBlockMatch = raw.match(
      /```(?:json|compressed-json|%%)\n([\s\S]*?)\n```/
    )
    if (!codeBlockMatch) return 0
    try {
      const content = codeBlockMatch[1].replace(/\s/g, '')
      let jsonStr = content
      if (!content.startsWith('{')) {
        const LZ = (window as any).LZString
        if (LZ) jsonStr = LZ.decompressFromBase64(content) || content
      }
      const obj = JSON.parse(jsonStr)
      const elements = Array.isArray(obj?.elements) ? obj.elements : obj
      if (Array.isArray(elements)) {
        return elements.filter((el: any) => !el.isDeleted).length
      }
    } catch {
      /* ignore */
    }
    return 0
  }

  /** 创建新地图文件（带 mazi frontmatter），返回创建的文件路径 */
  async createMap(params: {
    name: string
    mapType: MapType
    parent?: string
    folder?: string
  }): Promise<string> {
    const ea = this.getExcalidraw()

    const mapRoot = this.getMapRoot()
    const folder = params.folder || mapRoot
    // 如果指定了 parent 但没指定 folder，自动把文件放在 parent 的同级目录
    // 这里简单处理：所有地图放 mapRoot 下，或 parent 的文件夹下
    let finalFolder = folder
    if (params.parent) {
      const parentFile = this.app.vault.getAbstractFileByPath(params.parent)
      if (parentFile) {
        // 放在 parent 文件所在目录
        finalFolder = parentFile.parent?.path || folder
      }
    }

    // 确保目录存在
    await this.ensureFolder(finalFolder)

    // 生成文件名：中文名 + .excalidraw.md
    const safeName = this.sanitizeFilename(params.name)
    const filename = `${safeName}${MAP_FILE_EXT}`
    const exactPath = `${finalFolder}/${filename}`

    // 检查是否已存在
    const existing = this.app.vault.getAbstractFileByPath(exactPath)
    if (existing) throw new Error(`地图文件已存在：${exactPath}`)

    // 优先用 Excalidraw 接口创建；接口缺失或调用失败时回退到内置模板
    if (ea && typeof ea.reset === 'function' && typeof ea.create === 'function') {
      try {
        ea.reset()
        const createdPath = await ea.create({
          filename: safeName,
          foldername: finalFolder
        })
        await this.writeMaziFrontmatter(
          createdPath,
          params.name,
          params.mapType,
          params.parent || ''
        )
        return createdPath || exactPath
      } catch (err) {
        console.warn('[mazi] Excalidraw create 失败，改用内置模板', err)
      }
    }

    await this.createEmptyMapFile(
      exactPath,
      params.name,
      params.mapType,
      params.parent || ''
    )
    return exactPath
  }

  /** 手动创建地图文件（Excalidraw 不可用时的兜底） */
  private async createEmptyMapFile(
    path: string,
    displayName: string,
    mapType: MapType,
    parent: string
  ): Promise<void> {
    const content = this.buildMapFileContent(displayName, mapType, parent)
    await this.app.vault.create(path, content)
  }

  /** 构建一个空地图文件的完整内容 */
  buildMapFileContent(
    displayName: string,
    mapType: MapType,
    parent: string
  ): string {
    const ts = Date.now()
    // Excalidraw 2.29.x 只认新格式：# Excalidraw Data + ## Drawing 的 ```json 代码块。
    // 旧格式（# Text Elements + 裸 %%JSON%%）会加载失败并降级为文本页。
    const scene = {
      type: 'excalidraw', version: 2, source: 'https://excalidraw.com', elements: [],
      appState: {
        gridSize: null, viewBackgroundColor: '#ffffff',
        currentItemStrokeColor: '#1e1e1e', currentItemBackgroundColor: 'transparent',
        currentItemFillStyle: 'hachure', currentItemStrokeWidth: 2,
        currentItemStrokeStyle: 'solid', currentItemRoughness: 1,
        currentItemOpacity: 100, currentItemFontFamily: 1, currentItemFontSize: 20,
        currentItemTextAlign: 'left', currentItemStartArrowhead: null,
        currentItemEndArrowhead: 'arrow', scrollX: 0, scrollY: 0,
        zoom: { value: 1 }, theme: 'light'
      }, files: {}
    }
    const fm = [
      '---',
      'excalidraw-plugin: parsed',
      `mazi-type: ${MAZI_TYPE}`,
      `mazi-map-name: "${displayName.replace(/"/g, '\\"')}"`,
      `mazi-map-type: ${mapType}`,
      `mazi-parent: "${parent}"`,
      `mazi-created-at: ${ts}`,
      '---',
      '',
      '# Excalidraw Data',
      '',
      '## Text Elements',
      '',
      '_该地图由码字助手创建，用 Excalidraw 打开后可以手绘。_',
      '',
      '## Drawing',
      '```json',
      JSON.stringify(scene),
      '```',
      '%%'
    ].join('\n')
    return fm
  }

  /** 写入 mazi frontmatter 到已存在的地图文件（保留已有 key，去重） */
  private async writeMaziFrontmatter(
    filePath: string,
    displayName: string,
    mapType: MapType,
    parent: string
  ): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(filePath) as TFile | null
    if (!file) return

    const raw = await this.app.vault.read(file)
    const existingFmMatch = raw.match(/^---\n([\s\S]*?)\n---\n?/)
    const existingBody = existingFmMatch
      ? raw.slice(existingFmMatch[0].length)
      : raw

    // 解析现有 frontmatter：保留 Excalidraw 自己的 excalidraw-plugin 和 tags
    let existingFm = existingFmMatch?.[1] || ''
    const keepKeys = new Set([
      'excalidraw-plugin',
      'tags',
      'excalidraw-export-transparent',
      'excalidraw-export-dark'
    ])

    // 先删掉所有 mazi-* 的旧字段，以及重复的 excalidraw-plugin/tags
    // 用 Set 去重：保留 keepKeys 里的 key 只出现一次
    const seenKeys = new Set<string>()
    const cleanLines: string[] = []
    for (const line of existingFm.split('\n')) {
      if (!line.trim()) {
        cleanLines.push(line)
        continue
      }
      const colonIdx = line.indexOf(':')
      if (colonIdx < 0) {
        // 可能是数组项（"- xxx"），保留
        cleanLines.push(line)
        continue
      }
      const key = line.slice(0, colonIdx).trim()
      if (seenKeys.has(key)) continue // 跳过重复 key
      if (key.startsWith('mazi-')) continue // 跳过旧的 mazi 字段（会重新加）
      seenKeys.add(key)
      cleanLines.push(line)
    }
    existingFm = cleanLines.join('\n').trim()

    // 构建新的 frontmatter
    const newLines: string[] = ['---']
    if (existingFm) newLines.push(existingFm)

    // 确保 excalidraw-plugin 存在
    if (!/excalidraw-plugin:\s*parsed/.test(existingFm)) {
      newLines.push('excalidraw-plugin: parsed')
    }
    // 确保 tags 里有 excalidraw
    const hasTagsLine = /^tags:\s*\[.*excalidraw.*\]/m.test(existingFm)
    if (!hasTagsLine) {
      newLines.push('tags: [excalidraw]')
    }

    newLines.push(`mazi-type: ${MAZI_TYPE}`)
    newLines.push(
      `mazi-map-name: "${displayName.replace(/"/g, '\\"')}"`
    )
    newLines.push(`mazi-map-type: ${mapType}`)
    newLines.push(`mazi-parent: "${parent}"`)
    // 保留 mazi-created-at 如果已存在
    const createdAtMatch = existingFm.match(/mazi-created-at:\s*(\d+)/)
    if (createdAtMatch) {
      newLines.push(`mazi-created-at: ${createdAtMatch[1]}`)
    } else {
      newLines.push(`mazi-created-at: ${Date.now()}`)
    }
    newLines.push('---')

    const newContent = newLines.join('\n') + '\n' + existingBody
    await this.app.vault.modify(file, newContent)
  }

  /** 修改地图元数据（不影响 Excalidraw 图形数据） */
  async updateMeta(
    filePath: string,
    updates: Partial<Pick<MapMeta, 'displayName' | 'mapType' | 'parent'>>
  ): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(filePath) as TFile | null
    if (!file) return

    const raw = await this.app.vault.read(file)
    const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n?/)
    if (!fmMatch) {
      // 没有 frontmatter，新建一个
      await this.writeMaziFrontmatter(
        filePath,
        updates.displayName || file.basename,
        updates.mapType || 'custom',
        updates.parent || ''
      )
      return
    }

    let fm = fmMatch[1]
    const setKey = (key: string, val: string) => {
      const re = new RegExp(`^${key}\\s*:.*$`, 'im')
      if (re.test(fm)) {
        fm = fm.replace(re, `${key}: ${val}`)
      } else {
        fm += `\n${key}: ${val}`
      }
    }

    if (updates.displayName !== undefined) {
      setKey(
        'mazi-map-name',
        `"${updates.displayName.replace(/"/g, '\\"')}"`
      )
    }
    if (updates.mapType !== undefined) {
      setKey('mazi-map-type', updates.mapType)
    }
    if (updates.parent !== undefined) {
      setKey('mazi-parent', `"${updates.parent}"`)
    }

    const body = raw.slice(fmMatch[0].length)
    const newContent = `---\n${fm}\n---\n${body}`
    await this.app.vault.modify(file, newContent)
  }

  /** 删除地图文件（不进回收站，就是删文件） */
  async deleteMap(filePath: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(filePath)
    if (file) await this.app.vault.delete(file)
  }

  /** 用 Excalidraw 打开地图文件；接口不可用时降级为普通笔记 */
  async openMap(filePath: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(filePath)
    if (!(file instanceof TFile)) return

    const ea = this.getExcalidraw()
    const plugin = this.getExcalidrawPlugin()

    // 1. 优先用官方 openDrawing（会自动创建 Excalidraw 视图 leaf）
    if (typeof ea?.openDrawing === 'function') {
      try {
        await ea.openDrawing(file, true)
        return
      } catch (err) {
        console.warn('[mazi] Excalidraw openDrawing 调用失败，尝试备用接口', err)
      }
    }

    // 2. 备用：Excalidraw 插件实例的 activateExcalidrawView
    if (typeof plugin?.activateExcalidrawView === 'function') {
      try {
        await plugin.activateExcalidrawView(file, true)
        return
      } catch (err) {
        console.warn('[mazi] Excalidraw activateExcalidrawView 调用失败', err)
      }
    }

    // 3. 兜底：普通方式打开。Excalidraw 插件安装后会自行接管 .excalidraw.md，
    //    延迟核对实际视图类型：若已正确进入绘图视图，不误报；仅当仍是普通笔记时才提示。
    await this.app.workspace.openLinkText(file.path, '', false)
    window.setTimeout(() => {
      const viewType = this.app.workspace.activeLeaf?.view?.getViewType?.() ?? ''
      if (!viewType.toLowerCase().includes('excalidraw')) {
        new Notice(
          '未检测到可用的 Excalidraw 接口，地图已按普通笔记打开；可在文件里手动切换为 Excalidraw 视图',
          6000
        )
      }
    }, 600)
  }

  /** 获取 Excalidraw 插件实例（同样是非公开接口，可能为空） */
  private getExcalidrawPlugin(): any {
    const ea = this.getExcalidraw()
    return ea?.plugin || null
  }

  /** 列出所有地图的扁平列表（用于 datalist 自动补全 parent） */
  async listAllForPicker(): Promise<MapMeta[]> {
    return this.scan()
  }

  /** 通过 Excalidraw 官方接口添加场景钉点并保存，保留原图和压缩格式 */
  async addScenePin(params: {
    mapPath: string
    scenePath: string
    sceneName: string
    style: MapPinStyle
  }): Promise<void> {
    const ea = this.getExcalidraw()
    if (!ea) throw new Error('请先安装并启用 Excalidraw 插件')
    // 第三方内部接口可能随版本改名：先做特性检测，给出可操作的提示而不是运行时崩溃
    const required = [
      'setView', 'reset', 'setStyle', 'addText', 'addEllipse', 'getElement'
    ]
    const missing = required.filter((m) => typeof ea[m] !== 'function')
    if (missing.length > 0) {
      throw new Error(
        `Excalidraw 接口不兼容（缺少 ${missing.join('、')}），请升级 Excalidraw 插件`
      )
    }

    const mapFile = this.app.vault.getAbstractFileByPath(params.mapPath)
    const sceneFile = this.app.vault.getAbstractFileByPath(params.scenePath)
    if (!(mapFile instanceof TFile)) throw new Error('找不到目标地图')
    if (!(sceneFile instanceof TFile)) throw new Error('找不到关联场景')

    // 已打开时不重新加载，避免影响画布里尚未保存的编辑
    let view = this.findLoadedExcalidrawView(params.mapPath)
    if (view) {
      this.app.workspace.revealLeaf(view.leaf)
    } else {
      await this.openMap(params.mapPath)
      view = await this.waitForExcalidrawView(params.mapPath)
    }
    if (!view) {
      throw new Error('地图未能以 Excalidraw 视图打开，请重试')
    }

    const previousView = ea.targetView
    try {
      ea.setView(view)
      ea.reset()
      ea.setView(view)

      const position = this.getPinPosition(view.excalidrawAPI.getSceneElements())
      const linkText = this.app.metadataCache.fileToLinktext(
        sceneFile,
        mapFile.path
      )
      const link = `[[${linkText}|${params.sceneName}]]`
      let primaryId = ''
      let textId = ''

      if (params.style === 'label') {
        ea.setStyle({
          strokeColor: '#d9480f',
          backgroundColor: '#ffe8cc',
          fillStyle: 'solid',
          strokeWidth: 1,
          roughness: 1,
          fontSize: 20,
          strokeSharpness: 'round'
        })
        textId = ea.addText(position.x, position.y, params.sceneName, {
          box: true,
          boxPadding: 10,
          boxStrokeColor: '#d9480f'
        })
        const textElement = ea.getElement(textId)
        primaryId = textElement?.containerId || textId
      } else {
        ea.setStyle({
          strokeColor: '#c92a2a',
          backgroundColor: '#fa5252',
          fillStyle: 'solid',
          strokeWidth: 2,
          roughness: 1,
          opacity: 100
        })
        primaryId = ea.addEllipse(position.x, position.y, 24, 24)
        ea.setStyle({
          strokeColor: '#1e1e1e',
          backgroundColor: 'transparent',
          fontSize: 20,
          textAlign: 'left'
        })
        textId = ea.addText(
          position.x + 34,
          position.y - 1,
          params.sceneName
        )
        if (typeof ea.addToGroup === 'function') {
          ea.addToGroup([primaryId, textId])
        }
      }

      const primaryElement = ea.getElement(primaryId)
      const textElement = ea.getElement(textId)
      if (!primaryElement || !textElement) {
        throw new Error('Excalidraw 未能创建钉点元素')
      }

      primaryElement.link = link
      primaryElement.customData = {
        ...(primaryElement.customData || {}),
        maziType: 'scene-pin',
        maziScene: sceneFile.path
      }
      textElement.link = link
      textElement.hasTextLink = true

      const added = await ea.addElementsToView(false, true, true)
      if (!added) throw new Error('钉点写入地图失败，请重试')
    } finally {
      ea.clear()
      if (previousView !== view) ea.setView(previousView || null)
    }
  }

  /** 新钉点放在现有内容上方，多个钉点自动错位，添加后可手动拖动 */
  private getPinPosition(elements: any[]): { x: number; y: number } {
    const active = elements.filter(
      (el) =>
        !el.isDeleted && Number.isFinite(el.x) && Number.isFinite(el.y)
    )
    const pinIndex = active.filter(
      (el) => el.customData?.maziType === 'scene-pin'
    ).length
    const offsetX = (pinIndex % 4) * 220
    const offsetY = Math.floor(pinIndex / 4) * 56

    if (active.length === 0) {
      return { x: 100 + offsetX, y: 100 + offsetY }
    }
    const minX = Math.min(...active.map((el) => el.x))
    const minY = Math.min(...active.map((el) => el.y))
    return { x: minX + offsetX, y: minY - 64 - offsetY }
  }

  private findLoadedExcalidrawView(filePath: string): any {
    let result: any = null
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view as any
      if (
        view?.file?.path === filePath &&
        view?._loaded &&
        view?.excalidrawAPI
      ) {
        result = view
      }
    })
    return result
  }

  private async waitForExcalidrawView(
    filePath: string,
    timeoutMs = 8000
  ): Promise<any> {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      const view = this.findLoadedExcalidrawView(filePath)
      if (view) return view
      await new Promise<void>((resolve) => window.setTimeout(resolve, 100))
    }
    return null
  }

  // ---------- 工具方法 ----------

  private async ensureFolder(path: string): Promise<void> {
    const adapter = this.app.vault.adapter
    if (await adapter.exists(path)) return
    const parts = path.split('/')
    let cur = ''
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p
      if (!(await adapter.exists(cur))) {
        await adapter.mkdir(cur).catch(() => {})
      }
    }
  }

  private sanitizeFilename(name: string): string {
    return name.replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名地图'
  }
}
