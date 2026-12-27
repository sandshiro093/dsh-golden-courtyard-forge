import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const TEXT_EXT = new Set(['.md', '.txt', '.jsonl', '.json', '.csv', '.tsv', '.yaml', '.yml', '.html', '.htm', '.srt', '.log'])
export const SKIP_DIRS = new Set(['node_modules', '.git', '.elysia-forge', 'elysia_forge', 'courtyard_forge', '.courtyard-forge', '__pycache__', '.cache', '.vscode', 'dist', 'build', '.dsh'])

export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); return dir }
export function exists(p) { try { fs.accessSync(p); return true } catch { return false } }
export function isDir(p) { try { return fs.statSync(p).isDirectory() } catch { return false } }
export function isFile(p) { try { return fs.statSync(p).isFile() } catch { return false } }

export function readText(p, maxBytes = 64 * 1024 * 1024) {
  try {
    const st = fs.statSync(p)
    if (!st.isFile() || st.size > maxBytes) return ''
    return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')
  } catch { return '' }
}

export function walkFiles(root, opts = {}) {
  const out = []
  const skip = opts.skip ?? SKIP_DIRS
  const maxDepth = opts.maxDepth ?? 8
  const visit = (dir, depth) => {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (skip.has(e.name)) continue
        if (depth < maxDepth) visit(path.join(dir, e.name), depth + 1)
      } else if (e.isFile()) out.push(path.join(dir, e.name))
    }
  }
  visit(path.resolve(root), 0)
  return out
}

export function rel(dir, file) { return path.relative(dir, file).split(path.sep).join('/') }
export function clip(s, n) { s = String(s ?? ''); return s.length <= n ? s : s.slice(0, n) + '\n…（已截断）' }
export function nowIso() { return new Date().toISOString() }
export function pad2(n) { return String(n).padStart(2, '0') }
export function tsLabel(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
}
export function fmtBytes(n) {
  n = Number(n) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}
export function shortId(s, len = 10) { return crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, len) }
export function randomHex(bytes = 4) { return crypto.randomBytes(bytes).toString('hex') }

export function readJson(p, fallback = null) { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return fallback } }
export function writeJson(p, v) { ensureDir(path.dirname(p)); fs.writeFileSync(p, JSON.stringify(v, null, 2), 'utf8') }
export function writeText(p, s) { ensureDir(path.dirname(p)); fs.writeFileSync(p, s, 'utf8') }
export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }
export function normalizeSpaces(s) { return String(s ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() }
export function safeFileStem(s, max = 60) {
  return String(s ?? '').replace(/[\\/:*?"<>|\r\n]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, max) || 'untitled'
}
export function uniq(arr) { return [...new Set(arr)] }
export function uniqBy(arr, keyFn) {
  const seen = new Set(); const out = []
  for (const it of arr) { const k = keyFn(it); if (seen.has(k)) continue; seen.add(k); out.push(it) }
  return out
}

/**
 * 把提示词里的「角色」占位符绑定为具体的提炼对象。
 *   {{char}} / {{charEn}} / {{char_name}} …  →  targetChar（提炼对象；缺失时保持原样）
 *   {{user}}                                 →  “用户”（读者 / 玩家）
 * 注意：只替换模板占位符，不会改动用户写的普通文字。
 */
export function bindTargetText(text, targetChar = '') {
  let s = String(text ?? '')
  const name = String(targetChar ?? '').trim()
  if (name) s = s.replace(/\{\{\s*char[_\w-]*\s*\}\}/gi, () => name)
  s = s.replace(/\{\{\s*user\s*\}\}/gi, '用户')
  return s
}

/**
 * 其他称呼 / 别名的输入规范化：接受数组或逗号 / 顿号 / 分号 / 换行分隔的字符串。
 * 去除首尾引号与多余空白、忽略大小写去重、排除提炼对象本名，最多 12 个、每个最多 12 字符。
 */
export function normalizeAliasList(canonical = '', input = []) {
  const canon = String(canonical ?? '').trim().toLowerCase()
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[\n\r,，、;；|]+/)
  const out = []
  const seen = new Set()
  for (const item of raw) {
    let s = String(item ?? '').trim().replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, '').trim().replace(/\s+/g, ' ')
    if (!s) continue
    if (s.length > 12) s = s.slice(0, 12).trim()
    const key = s.toLowerCase()
    if (!key || key === canon || seen.has(key)) continue
    seen.add(key)
    out.push(s)
    if (out.length >= 12) break
  }
  return out
}

/**
 * 提炼对象（角色名）焦点约束：所有区块都围着这个角色提取，其他角色只能作为关系/语境证据。
 * 没填角色名时返回空串（由 engine 在启动前拒绝，不走到这里）。
 */
export function targetFocusText(targetChar = '', aliases = []) {
  const T = String(targetChar ?? '').trim()
  if (!T) return ''
  const aliasList = normalizeAliasList(T, aliases)
  const aliasRule = aliasList.length
    ? [`- 同一角色的其他称呼 / 别名：${aliasList.join('、')}。原文中这些名字（说话人、正文提及、语音条目）都可能指 ${T} 本人；凡以这些称呼出现的事迹、台词、关系与评价，都属于 ${T} 这一角色的不同篇章、形态或侧面，必须合并归属并注明称呼与语境差异，不要当作无关他人——除非原文明确说明是无关的同名个体。`]
    : []
  return [
    `【提炼对象（唯一中心）：${T}】`,
    `本任务中所有「角色」「该角色」「主角」等指代都指 ${T} 一人；任务要点里的角色占位符已全部绑定为 ${T}。请把所有要点都绑定到 ${T} 一个人身上：`,
    `- 只记录 ${T} 本人的身份、经历、能力、性格、价值观、人际关系态度、语言与行为。`,
    `- 其他角色的属性、经历、能力、台词，只有在直接说明与 ${T} 的关系、对 ${T} 的态度，或 ${T} 在场/受影响的事件中才作为证据引用；并且必须写明是哪位角色说的/做的/经历的，不得把他人的事实写成 ${T} 的。`,
    `- 「原作对话语言模式」只提炼 ${T} 自己的发言与语言习惯；其他人的话只能作为上下文或对照，不得把别人的口癖、语气、口头禅、用词当作 ${T} 的。`,
    `- 「角色深度设计」只分析 ${T} 在具体情景中的外显表现与内隐逻辑；不要用其他人的行为来代表 ${T}。`,
    ...aliasRule,
    `- 若材料里出现同名或不同版本/不同载体的 ${T}，按区块要求标注来源与差异；不确定是否同一人时并列说明，不混为一人。`,
    `- 与 ${T} 无关的他人设定一律不写入；确需提及关系时写成「某角色对 ${T} 如何」。`,
  ].join('\n')
}

/**
 * 解析模型返回的「其他称呼」：优先 JSON 数组（含 ```json 代码块 / 前后有解释文字），
 * 其次 {"aliases":[...]}，再退化为逐行短名称列表。只做文本抽取，不校验真伪。
 */
export function parseAliasSuggestion(text = '') {
  let raw = String(text ?? '').trim()
  if (!raw) return []
  const fence = raw.match(/```(?:json|JSON)?\s*([\s\S]*?)```/)
  if (fence && fence[1].trim()) raw = fence[1].trim()
  const tryArr = (s) => {
    try {
      const j = JSON.parse(s)
      if (Array.isArray(j)) return j.filter(x => typeof x === 'string')
      if (j && Array.isArray(j.aliases)) return j.aliases.filter(x => typeof x === 'string')
    } catch {}
    return null
  }
  let arr = tryArr(raw)
  if (!arr) {
    const a = raw.indexOf('['), b = raw.lastIndexOf(']')
    if (a >= 0 && b > a) arr = tryArr(raw.slice(a, b + 1))
  }
  if (!arr) {
    const m = raw.match(/\{[\s\S]*\}/)
    if (m) arr = tryArr(m[0])
  }
  if (!arr) {
    arr = raw.split(/\r?\n/).map(line => line
      .replace(/^\s*(?:[-*•·]|\d+[.)、]|[（(]\d+[)）])\s*/, '')
      .replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, '')
      .replace(/[。；;，,]+$/, '')
      .trim())
      .filter(line => line && line.length <= 16 && !/[：:。；;\s]/.test(line))
  }
  return arr || []
}
