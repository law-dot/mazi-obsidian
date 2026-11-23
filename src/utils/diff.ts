export type DiffOp = 'same' | 'add' | 'del'

export interface DiffLine {
  op: DiffOp
  text: string
}

/**
 * 触发降级的规模上限：中间段行数乘积超过该值时，不再做 LCS，
 * 直接整段替换为「全删 + 全增」，保证时间/内存都是 O(n + m)。
 * 两个各一万行、差异巨大的版本其乘积达 1e8，会被这里拦下。
 */
const MAX_MIDDLE_CELLS = 4_000_000

/**
 * 行级 diff。
 *
 * 实现要点（替代原来的 O(m×n) 全矩阵 LCS）：
 * 1. 先裁掉公共前缀与公共后缀——实际章节改动往往只集中在中间一小段，
 *    这一步能把绝大多数情况压到几十行以内。
 * 2. 中间段用 Hirschberg LCS：只保留两行 DP，空间 O(min(m,n))，
 *    不再是 (m+1)×(n+1) 的矩阵。
 * 3. 中间段规模超过上限时降级为整段替换，避免病态输入拖垮主线程。
 */
/** 裁掉公共前后缀后的中间段，diffLines 与 diffTruncated 共用，保证阈值口径一致 */
function middleSegments(oldText: string, newText: string): [string[], string[]] {
  const a = oldText === '' ? [] : oldText.split('\n')
  const b = newText === '' ? [] : newText.split('\n')

  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++

  let endA = a.length
  let endB = b.length
  while (endA > pre && endB > pre && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  return [a.slice(pre, endA), b.slice(pre, endB)]
}

/** 两个文本的差异是否超出逐行比对上限（超限时 diffLines 会退化为整段替换） */
export function diffTruncated(oldText: string, newText: string): boolean {
  const [a, b] = middleSegments(oldText, newText)
  return a.length * b.length > MAX_MIDDLE_CELLS
}

export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText === '' ? [] : oldText.split('\n')
  const b = newText === '' ? [] : newText.split('\n')

  // 1) 裁公共前缀
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++

  // 2) 裁公共后缀（不与前缀重叠）
  let endA = a.length
  let endB = b.length
  while (endA > pre && endB > pre && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const out: DiffLine[] = []
  for (let i = 0; i < pre; i++) out.push({ op: 'same', text: a[i] })

  const midA = a.slice(pre, endA)
  const midB = b.slice(pre, endB)
  appendMiddleDiff(midA, midB, out)

  for (let i = endA; i < a.length; i++) out.push({ op: 'same', text: a[i] })
  return out
}

function appendMiddleDiff(a: string[], b: string[], out: DiffLine[]): void {
  const n = a.length
  const m = b.length

  if (n === 0) {
    for (const text of b) out.push({ op: 'add', text })
    return
  }
  if (m === 0) {
    for (const text of a) out.push({ op: 'del', text })
    return
  }

  // 3) 规模守卫：超大中间段直接整段替换
  if (n * m > MAX_MIDDLE_CELLS) {
    for (const text of a) out.push({ op: 'del', text })
    for (const text of b) out.push({ op: 'add', text })
    return
  }

  hirschberg(a, 0, n, b, 0, m, out)
}

/** DP 单行：row[i] = LCS(x[0..i-1], y)，只保留两行，空间 O(x.length) */
function lcsLengthRow(x: string[], y: string[]): Int32Array {
  let prev = new Int32Array(x.length + 1)
  let cur = new Int32Array(x.length + 1)
  for (let j = 1; j <= y.length; j++) {
    const yj = y[j - 1]
    cur[0] = 0
    for (let i = 1; i <= x.length; i++) {
      cur[i] = x[i - 1] === yj ? prev[i - 1] + 1 : Math.max(prev[i], cur[i - 1])
    }
    const swap = prev
    prev = cur
    cur = swap
  }
  return prev
}

/** Hirschberg 分治求 LCS 编辑脚本，追加到 out */
function hirschberg(
  a: string[], aLo: number, aHi: number,
  b: string[], bLo: number, bHi: number,
  out: DiffLine[]
): void {
  const n = aHi - aLo

  if (n === 0) {
    for (let j = bLo; j < bHi; j++) out.push({ op: 'add', text: b[j] })
    return
  }

  if (n === 1) {
    const line = a[aLo]
    let matched = -1
    for (let j = bLo; j < bHi; j++) {
      if (b[j] === line) { matched = j; break }
    }
    if (matched >= 0) {
      for (let j = bLo; j < matched; j++) out.push({ op: 'add', text: b[j] })
      out.push({ op: 'same', text: line })
      for (let j = matched + 1; j < bHi; j++) out.push({ op: 'add', text: b[j] })
    } else {
      out.push({ op: 'del', text: line })
      for (let j = bLo; j < bHi; j++) out.push({ op: 'add', text: b[j] })
    }
    return
  }

  const mid = aLo + Math.floor(n / 2)
  const leftA = a.slice(aLo, mid)
  const rightA = a.slice(mid, aHi)
  const bSlice = b.slice(bLo, bHi)
  const m = bSlice.length

  // leftL[j] = LCS(b[0..j-1], leftA)
  const leftL = lcsLengthRow(bSlice, leftA)
  // 把右半段与 b 都反过来：rightL[i] = LCS(revB[0..i-1], reverse(rightA))
  const revRightA = rightA.slice().reverse()
  const revB = bSlice.slice().reverse()
  const rightL = lcsLengthRow(revB, revRightA)

  let bestJ = 0
  let best = -1
  for (let j = 0; j <= m; j++) {
    const val = leftL[j] + rightL[m - j]
    if (val > best) { best = val; bestJ = j }
  }

  const split = bLo + bestJ
  hirschberg(a, aLo, mid, b, bLo, split, out)
  hirschberg(a, mid, aHi, b, split, bHi, out)
}

/** 统计 diff 结果 */
export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const l of lines) {
    if (l.op === 'add') added++
    else if (l.op === 'del') removed++
  }
  return { added, removed }
}
