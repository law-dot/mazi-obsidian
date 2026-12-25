/**
 * 极简界面语言层：逻辑单份，文案两张表。
 *
 * 不依赖 Obsidian 运行时，便于单元测试。语言状态由插件设置驱动，
 * 通过 setLanguage() 注入；视图只调用 t(key) 取当前语言的文案。
 *
 * 边界（勿回退）：
 * - t() 只服务「用户看得见的界面文字」，绝不用于数据契约字符串。
 * - 缺失的 key 一律回退中文，保证英文表没补全时界面不出现空白 / key 名。
 * - 带 {var} 占位时用 vars 插值，禁止在文案表里拼接变量。
 */
import { zh } from './zh'
import { en } from './en'

export type Language = 'zh' | 'en'
export type LanguagePreference = Language | 'auto'

export const TABLES: Record<Language, Record<string, string>> = { zh, en }

/** 把 Obsidian 应用语言代码（zh / zh-TW / en / ja…）归一到插件支持的语言 */
export function resolveAutoLanguage(obsidianLang: string): Language {
  return (obsidianLang || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/** 设置项 language → 实际生效语言；默认 / 'auto' 跟随 Obsidian，其余回退中文 */
export function resolveLanguagePreference(pref: unknown, obsidianLang: string): Language {
  if (pref === undefined || pref === null || pref === '' || pref === 'auto') {
    return resolveAutoLanguage(obsidianLang)
  }
  return pref === 'en' ? 'en' : 'zh'
}

let currentLanguage: Language = 'zh'

/** 插件启动时 / 用户切换时注入；非法值一律回退中文 */
export function setLanguage(lang: unknown): void {
  currentLanguage = lang === 'en' ? 'en' : 'zh'
}

export function getLanguage(): Language {
  return currentLanguage
}

/** 取当前语言文案；缺失 key 回退中文表，再缺失则回退 key 本身 */
export function t(key: string, vars?: Record<string, string | number>): string {
  const raw = TABLES[currentLanguage][key] ?? zh[key] ?? key
  if (!vars) return raw
  return raw.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name]
    return value === undefined ? match : String(value)
  })
}

/** 供测试校验两表 key 集合一致 */
export function tableKeys(lang: Language): string[] {
  return Object.keys(TABLES[lang]).sort()
}
