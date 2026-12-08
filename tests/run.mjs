/**
 * 零新依赖测试 runner：用项目已有的 esbuild 把 tests/core.test.ts 及其依赖
 * 打包成单个 CJS，再用 child_process 交给当前 node 执行。
 * obsidian 设为 external（测试涉及的纯函数模块只有 type-only import，会被擦除）。
 */
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(here)
const outfile = path.join(here, '.core.test.cjs')

try {
  await build({
    entryPoints: [path.join(here, 'core.test.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    alias: { obsidian: path.join(here, 'obsidian-stub.mjs') },
    logLevel: 'error'
  })
  execFileSync(process.execPath, [outfile], { stdio: 'inherit' })
} catch (err) {
  console.error('测试执行失败：', err?.message || err)
  process.exit(1)
}
