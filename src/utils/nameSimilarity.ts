/**
 * 名称相似度检测——用于「无感引导」里的相似人名轻提示。
 * 长篇写作里一字之差的名字（苏晚/苏梅、江振邦/苏振邦）最容易误导读者，
 * 这里在保存角色时自动比对，发现疑似混淆就提示，由用户决定是否忽略。
 */

export interface SimilarNameHit {
  name: string
  distance: number
}

/** 经典 Levenshtein 编辑距离。中文按字符（UTF-16 码元）计算，对 BMP 汉字准确。 */
export function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m

  let prev = new Array<number>(n + 1)
  let curr = new Array<number>(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j

  for (let i = 1; i <= m; i++) {
    curr[0] = i
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return prev[n]
}

/**
 * 在候选名字（含别称）里找与 target 容易混淆的。
 * 判定：编辑距离 ≤ 1，或距离 ≤ 2 且首字或尾字相同（能命中三字名差两字但共享首尾的情况）。
 * 完全相同的名字跳过（那是重名，交给重名校验）。
 */
export function findSimilarNames(
  target: string,
  candidates: Array<{ name: string; aliases?: string[] }>
): SimilarNameHit[] {
  const t = (target || '').trim()
  if (t.length < 2) return []

  const hits: SimilarNameHit[] = []
  const seen = new Set<string>()

  for (const candidate of candidates) {
    const labels = [candidate.name, ...(candidate.aliases ?? [])]
      .map((s) => (s || '').trim())
      .filter((s) => s.length >= 2)

    for (const label of labels) {
      if (label === t) continue // 重名不归这里管
      if (seen.has(label)) continue
      seen.add(label)

      const d = levenshtein(t, label)
      const confusing =
        d <= 1 ||
        (d <= 2 &&
          (t[0] === label[0] || t[t.length - 1] === label[label.length - 1]))
      if (confusing) hits.push({ name: label, distance: d })
    }
  }

  return hits.sort((a, b) => a.distance - b.distance)
}
