import { App, TFile } from 'obsidian'
import { getLanguage, t } from './i18n'
import { SerialQueue } from './utils/serialQueue'
import {
  isMaziBlockCorrupt,
  warnMaziCorrupt,
  warnMaziSaveBlocked
} from './utils/maziBlock'

/** 12 个固定节拍的中文标题和默认描述（Blake Snyder 的 beat sheet） */
export const BEAT_DEFINITIONS: BeatDef[] = [
  // 第一幕（约占 25% 字数）
  { id: 'opening', name: '开场画面', act: 1, defaultDesc: '展示主角的初始生活状态、世界观、日常节奏' },
  { id: 'theme', name: '主题陈述', act: 1, defaultDesc: '某个人物（常不是主角）说出或暗示故事要讲什么道理' },
  { id: 'setup', name: '铺垫', act: 1, defaultDesc: '展示主角的缺陷、需求、想要的东西；介绍主要配角和反派' },
  { id: 'catalyst', name: '催化剂', act: 1, defaultDesc: '突发事件打破平静，给主角一个外在目标' },
  { id: 'debate', name: '争执', act: 1, defaultDesc: '主角犹豫要不要接受挑战，内心挣扎' },
  { id: 'break-into-2', name: '进入第二幕', act: 1, defaultDesc: '主角主动做出选择，跨入新世界，踏上旅程' },
  // 第二幕 A（约占 25% 字数）
  { id: 'b-story', name: 'B 故事', act: 2, defaultDesc: '爱情/友谊/师徒线出现，映照主题，给主角成长的镜子' },
  { id: 'fun-games', name: '趣味与游戏', act: 2, defaultDesc: '预告片时刻！酷炫场面、试炼、初尝甜头' },
  // 中点
  { id: 'midpoint', name: '中点', act: 2, defaultDesc: '虚假胜利或虚假失败，信息反转，主角身份升级' },
  // 第二幕 B（约占 25% 字数）
  { id: 'bad-guys', name: '敌人逼近', act: 2, defaultDesc: '反派或内部压力升级，主角团队分裂或受挫' },
  { id: 'all-is-lost', name: '一切尽失', act: 2, defaultDesc: '最低谷，失去最重要的东西，死亡气息出现' },
  { id: 'dark-night', name: '灵魂黑夜', act: 2, defaultDesc: '主角绝望反思，悟出真正需要什么' },
  // 第三幕（约占 25% 字数）
  { id: 'break-into-3', name: '进入第三幕', act: 3, defaultDesc: 'A 故事 + B 故事融合，主角带着领悟重新出发' },
  { id: 'finale', name: '终场', act: 3, defaultDesc: '最终对决，旧自我死亡新自我诞生，新世界展示' }
]

export const ACT_NAMES: Record<number, string> = {
  1: '第一幕 · 建置（约 25%）',
  2: '第二幕 · 对抗（约 50%）',
  3: '第三幕 · 解决（约 25%）'
}

export interface BeatDef {
  id: string
  name: string
  act: number
  defaultDesc: string
}

/** 按当前界面语言返回 14 个节拍名与默认描述；id/act 是数据契约，不随语言变化 */
export function beatDefs(): BeatDef[] {
  return BEAT_DEFINITIONS.map((d) => ({
    ...d,
    name: t(`ui.beat.name.${d.id}`),
    defaultDesc: t(`ui.beat.defaultDesc.${d.id}`)
  }))
}

/** 按当前界面语言返回三幕标题 */
export function actNames(): Record<number, string> {
  return {
    1: t('ui.beat.act.1'),
    2: t('ui.beat.act.2'),
    3: t('ui.beat.act.3')
  }
}

/**
 * 英文界面下把「从未修改过的中文默认描述」显示为英文默认描述；
 * 用户自定义文本原样显示，绝不回写文件。
 */
export function displayBeatDescription(entry: BeatEntry, def: BeatDef): string {
  const raw = entry.description || ''
  const zhDefault = BEAT_DEFINITIONS.find((d) => d.id === entry.id)?.defaultDesc.trim()
  if (getLanguage() === 'en' && raw.trim() === zhDefault) return def.defaultDesc
  return raw
}

export interface BeatEntry {
  id: string // 和 BeatDef.id 对应
  description: string
  chapterPath?: string
  chapterName?: string
  notes: string
}

const BLOCK_RE = /```mazi-beats\s*\n([\s\S]*?)\n```/

export class BeatSheetStore {
  private readonly queue = new SerialQueue()

  constructor(private app: App, private getFilePathFn: () => string) {}

  /** 串行执行「读-改-写」事务，避免并发写入互相覆盖 */
  private transact<T>(job: () => Promise<T>): Promise<T> {
    return this.queue.run(job)
  }

  private getFilePath(): string {
    return this.getFilePathFn() || '小说/故事节拍.md'
  }

  private async ensureFile(): Promise<TFile> {
    const path = this.getFilePath()
    const existing = this.app.vault.getAbstractFileByPath(path)
    if (existing instanceof TFile) return existing
    const dir = path.split('/').slice(0, -1).join('/')
    if (dir && !this.app.vault.getAbstractFileByPath(dir)) {
      await this.app.vault.createFolder(dir).catch(() => {})
    }
    const initial = `# ${t('ui.beat.fileTitle')}\n\n${t('ui.beat.fileIntro')}\n\n\`\`\`mazi-beats\n${JSON.stringify(this.template(), null, 2)}\n\`\`\`\n`
    return await this.app.vault.create(path, initial)
  }

  private template(): BeatEntry[] {
    return beatDefs().map((d) => ({
      id: d.id,
      description: d.defaultDesc,
      chapterPath: undefined,
      chapterName: undefined,
      notes: ''
    }))
  }

  async load(): Promise<BeatEntry[]> {
    const file = this.app.vault.getAbstractFileByPath(this.getFilePath())
    if (!(file instanceof TFile)) return this.template()
    const text = await this.app.vault.read(file)
    const m = text.match(BLOCK_RE)
    if (!m) return this.template()
    try {
      const arr: BeatEntry[] = JSON.parse(m[1])
      // 用模板补全缺失项
      const map = new Map(arr.map((e) => [e.id, e]))
      return beatDefs().map((def) => map.get(def.id) ?? {
        id: def.id,
        description: def.defaultDesc,
        notes: ''
      })
    } catch (err) {
      warnMaziCorrupt(t('ui.beat.fileTitle'), err)
      return this.template()
    }
  }

  private async persist(entries: BeatEntry[]): Promise<void> {
    const file = await this.ensureFile()
    const text = await this.app.vault.read(file)
    if (isMaziBlockCorrupt(text, BLOCK_RE)) {
      warnMaziSaveBlocked(t('ui.beat.fileTitle'))
      return
    }
    const json = JSON.stringify(entries, null, 2)
    const block = `\`\`\`mazi-beats\n${json}\n\`\`\``
    const newText = BLOCK_RE.test(text)
      ? text.replace(BLOCK_RE, block)
      : `${text.trim()}\n\n${block}\n`
    await this.app.vault.modify(file, newText)
  }

  /** 外部直接调用 save 也排队，避免与事务交错 */
  save(entries: BeatEntry[]): Promise<void> {
    return this.transact(() => this.persist(entries))
  }

  update(id: string, patch: Partial<BeatEntry>): Promise<void> {
    return this.transact(async () => {
      const entries = await this.load()
      const idx = entries.findIndex((e) => e.id === id)
      if (idx < 0) return
      entries[idx] = { ...entries[idx], ...patch, id }
      await this.persist(entries)
    })
  }
}
