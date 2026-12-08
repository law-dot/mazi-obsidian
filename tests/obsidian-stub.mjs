/** 测试用的 obsidian 运行时替身：纯函数测试不触碰这些类，仅需可 import。 */
export class Notice {
  constructor(_msg, _timeout) {}
  static show(_msg, _timeout) {}
  hide() {}
}
export class App {}
export class TFile {}
export class TFolder {}
export class TAbstractFile {}
export function normalizePath(p) { return String(p || '') }
export function base64ToArrayBuffer(_b64) { return new ArrayBuffer(0) }
export function stringToPath(s) { return String(s || '') }
export async function requestUrl(_opts) { throw new Error('测试环境不发起真实请求') }
