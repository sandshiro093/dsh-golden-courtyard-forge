/**
 * 移植自用户提供的《角色资料提炼工作台_Pro.html》的清洗 / 解析 / 分块 / 提示词逻辑（服务端版本）。
 * 这里的常量与行为与 Pro 单页保持一致，便于导出结构与提示词对齐。
 */
import path from 'node:path'
import { bindTargetText, targetFocusText, normalizeAliasList } from './util.js'

export const EXCL_DEFAULT = 'guid,uuid,checksum,hash,filepath,file_path,assetpath,asset_path,texture,atlas,sprite,audiofile,voicefile,filename,debug,debugid,localizationkey,internalid,script,sourcecode,bytecode,shader,serializedversion,m_script,m_editorclassidentifier,m_correspondingsourceobject,m_prefabinstance,m_prefabasset,m_gameobject,m_objecthideflags,m_editorhideflags,m_transformparent,m_rootorder,fileid,pathid'

export const DEFAULT_OPTIONS = {
  fences: true,
  scripts: true,
  comments: true,
  codeLines: true,
  inline: true,
  dedupe: true,
  numbers: true,
  short: false,
  excludeKeys: EXCL_DEFAULT,
  includeKeys: '',
}

export const DEFAULT_BLOCKS = [
  {
    id: 'profile',
    name: '角色信息提炼',
    enabled: true,
    desc: '从原始资料、元数据和剧情文本中识别提炼角色信息。不要把技术字段误当成人物设定；区分原文明示、跨资料归纳、推断与未知。',
    points: [
      '基础身份：姓名、称号（称呼）、年龄与性别、表达、种族、身份、职业、阵营、社会定位；保留原文的专有称谓',
      '外貌辨识：肤色发色、瞳色、身高、体态、服饰、标志物，以及声音、动作习惯等可复现的外显特征；没有证据的写“未知”',
      '能力与资源：技能、武器、装备、特殊能力、权限、经济与社会资源，及其限制、弱点与边界',
      '性格与稳定行为：用反复出现的选择、反应、习惯、行为事实来支撑，不要堆砌形容词',
      '角色核心：角色展现的人格与灵魂，角色内核，角色核心张力，人格底线、价值偏好',
      '角色美学：角色气质神韵（一句话总结）、角色的美学设计，标志性元素/标志性动作，内在、气质',
      '喜好与厌恶、习惯、口癖、语言习惯、小秘密',
    ],
  },
  {
    id: 'dialogue',
    name: '原作对话语言模式',
    enabled: true,
    desc: '通过原作大量台词，按归纳相同的「场景类型 + 情绪状态」对不同的对话对象（归纳为亲密的战友、同行的伙伴、友人、亲人、敌人 / 敌对阵营、伴侣、陌生人……等，按原文实际关系归纳，不预设）做具代表性、高质量的采样，进行语言模式提炼。每个组先给出采样，再提炼；不要用泛泛的形容词替代证据。',
    points: [
      '语言规范：角色专属特点、语言风格、角色美学的用词、词汇倾向、句式结构、节奏、修辞、语言逻辑、语言情感',
      '语言深度指导：语言承载的深层含义、话语目的、情感遮掩或释放、语言张力、逻辑张力与深度、不同关系的对应变化',
      '最终总结（必须在前面分组提炼完成后才写）：内容要点可考虑“如何说话像 {{char}}”“哪些话为什么 {{char}} 不会说”，再加角色美学的用词倾向 、 规范 、范围',
    ],
  },
  {
    id: 'story',
    name: '背景故事提取',
    enabled: true,
    desc: '按时间或剧情逻辑顺序（二选一，选最适合角色资料的；先说明采用哪种及理由）提炼角色背景故事，后处理为保留最大程度的原文且适当精简。',
    points: [
      '角色核心身份（1 句话）',
      '重大人生事件（按时间 / 逻辑顺序，只列关键节点；时间不明或属于不同版本线时明确标注）',
      '外显的性格行为表现（角色在事件中如何行动、说话、反应）',
      '底层行为动机与核心信念（区分原文明示与归纳）',
      '角色的价值观、世界观、人生观，以及处理自身、他人、冲突、规则、所处世界事物的原则',
      '核心人物关系与对应态度',
      '最后才开始本场剧情内容：与长期背景分开，写清当前剧情进度、已发生的事、未解决事项，。只压缩重复和枝节，不新增事件，需保留原文关键事件、专有名词、因果链、原作措辞',
    ],
  },
  {
    id: 'depth',
    name: '角色深度设计',
    enabled: true,
    desc: '按归纳相似的情景提取角色设计要点，每条必须同时包含外显表现与内隐深层逻辑，用于把静态设定变成可执行的角色指导。',
    points: [
      '情景聚类：触发条件、关系对象、环境压力、角色目标、当时情绪、冲突类型',
      '外显的角色表现：动作、神态、语气、微表情、行为选择、身体反应、停顿、回避、靠近或保持距离',
      '内隐的深层行为逻辑：角色性格、角色情感、动机、情感需求、恐惧、防御机制、矛盾、依恋、核心信念',
      '角色情感与表现张力：言行与真实情绪是否一致，克制 / 反差 / 试探 / 回避 / 伪装 / 爆发从何而来',
      '互动的动态逻辑：不同关系对象之间的差异，信任、敌意、亲密度如何改变同一情景下的表现',
      '边界与反例：哪些行为不符合此角色，角色在什么条件下会变化或失控',
      '转化为可执行的{{char}}角色指导：如何观察、如何判断、{{char}}如何选择行动与表达，避免模板化',
    ],
  },
]

/* ---------- 小工具 ---------- */

export function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x([0-9a-fA-F]+);/g, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)) } catch { return '' } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)) } catch { return '' } })
}

export function splitList(s) {
  return String(s ?? '').split(/[,，;；\n]+/).map(x => x.trim().toLowerCase()).filter(Boolean)
}

export function matchesKey(p, list) {
  if (!list || !list.length) return false
  const s = String(p ?? '').toLowerCase()
  const parts = s.split(/[.=:\[\]\/\s]+/).filter(Boolean)
  for (const k of list) {
    if (!k) continue
    if (parts.includes(k)) return true
    if (k.length >= 3 && s.includes(k)) return true
  }
  return false
}

export function normalizeOptions(options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options }
  for (const k of ['fences', 'scripts', 'comments', 'codeLines', 'inline', 'dedupe', 'numbers', 'short']) o[k] = o[k] !== false
  o.excludeKeys = o.excludeKeys == null ? '' : String(o.excludeKeys)
  o.includeKeys = o.includeKeys == null ? '' : String(o.includeKeys)
  return o
}

/* ---------- 清洗 ---------- */

export function cleanString(input, opts = DEFAULT_OPTIONS) {
  const o = normalizeOptions(opts)
  let s = String(input ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '')
  s = s.replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
  if (o.fences) {
    s = s.replace(/```[\s\S]*?```/g, ' ').replace(/~~~[\s\S]*?~~~/g, ' ')
      .replace(/<(pre|code)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/\[code\][\s\S]*?\[\/code\]/gi, ' ')
  }
  if (o.scripts) {
    s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  }
  if (o.comments) {
    s = s.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/^\s*\/\/.*$/gm, ' ').replace(/^\s*#(?:TODO|region|endregion).*$/gim, ' ')
  }
  s = s.replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote|table|ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  if (o.inline) s = s.replace(/`+/g, '')
  s = decodeEntities(s)
  return s.split('\n').map(l => l.trim()).filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function looksLikeCode(line) {
  const s = String(line ?? '').trim()
  if (s.length < 12) return false
  if (/^[=~\-_*#.·\s]{6,}$/.test(s)) return false /* ===== 之类的分隔线不是代码 */
  if (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b/.test(s)) return true
  if (/^(?:const|let|var|class|public|private|protected|namespace|using|import|export|return)\b/.test(s)) return true
  if (/^(?:if|for|while|switch|catch|else\s+if)\s*[\(\{]/.test(s)) return true
  if (/^try\s*\{/.test(s)) return true
  if (/^<\/?[a-zA-Z][\w:-]*(\s[^>]*)?>/.test(s)) return true
  if (/^[\s\{\}\[\]\(\);,]+$/.test(s)) return true
  if (/^#(?:include|pragma|define|ifndef|endif)\b/.test(s)) return true
  if (/^package\s+[\w.]+;/.test(s)) return true
  if (/=>|(?:^|[^=!])===(?!=)|(?:^|[^!])!==(?!=)/.test(s)) return true
  if (/console\.log\s*\(/.test(s)) return true
  if (/^[A-Za-z_$][\w$]*\s*=\s*(?:async\s+)?(?:function|new|require\s*\()/.test(s)) return true
  const special = (s.match(/[{}\[\];=<>()$]/g) || []).length
  const kw = (s.match(/\b(?:function|return|var|let|const|public|private|class|namespace|import|export|new|async|await|this|void|null|undefined)\b/g) || []).length
  return special / s.length > 0.23 && kw >= 2
}

export function cleanSegmentsFromText(text, source, opts = DEFAULT_OPTIONS) {
  const o = normalizeOptions(opts)
  let s = cleanString(text, o)
  if (o.codeLines) s = s.split('\n').filter(l => !looksLikeCode(l)).join('\n')
  const paras = s.split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
  return paras.map((p, i) => ({
    text: p,
    source: paras.length > 1 ? `${source} | 段落 ${i + 1}` : String(source || 'text'),
    kind: 'text',
  }))
}

/* ---------- 结构化解析 ---------- */

export function flattenJson(value, pathStr, out, depth = 0) {
  if (value === null || value === undefined || depth > 30) return
  if (typeof value === 'string') {
    if (!value.trim()) return
    const t = value.trim()
    if (depth < 8 && ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']')))) {
      try {
        const nested = JSON.parse(t)
        if (nested && typeof nested === 'object') { flattenJson(nested, `${pathStr} [嵌套JSON]`.trim(), out, depth + 1); return }
      } catch { /* 普通文本 */ }
    }
    out.push({ text: value, source: pathStr || 'JSON value', kind: 'json' })
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    out.push({ text: String(value), source: pathStr || 'JSON value', kind: 'scalar', numeric: typeof value === 'number' })
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => flattenJson(v, `${pathStr}[${i}]`, out, depth + 1))
  } else if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) flattenJson(v, pathStr ? `${pathStr}.${k}` : k, out, depth + 1)
  }
}

export function parseCsv(text, delim = ',') {
  const rows = []
  let row = [], cur = '', inQ = false
  const s = String(text ?? '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inQ) {
      if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++ } else inQ = false }
      else cur += ch
    } else if (ch === '"') inQ = true
    else if (ch === delim) { row.push(cur); cur = '' }
    else if (ch === '\n') { row.push(cur); cur = ''; rows.push(row); row = [] }
    else if (ch === '\r') { /* skip */ }
    else cur += ch
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows.filter(r => r.some(c => c.trim() !== ''))
}

export function parseYamlLike(text, source) {
  const out = []
  const lines = String(text ?? '').replace(/\r/g, '').split('\n')
  const push = (txt, p, kind, a, b) => {
    const s = String(txt ?? '').trim()
    if (s) out.push({ text: s, source: `${source} | ${p || 'yaml'} | 行 ${a}${b && b !== a ? '-' + b : ''}`, kind: kind || 'yaml' })
  }
  const stack = []
  let i = 0
  while (i < lines.length) {
    const raw = lines[i]
    if (!raw.trim() || /^\s*#/.test(raw) || raw.trim() === '---') { i++; continue }
    const indent = raw.length - raw.trimStart().length
    const t = raw.trim()
    while (stack.length && indent <= stack[stack.length - 1].indent) stack.pop()
    const parent = stack.length ? stack[stack.length - 1].keyPath : ''
    if (t === '-' || t.startsWith('- ')) {
      const rest = t === '-' ? '' : t.slice(2).trim()
      if (!rest) { stack.push({ indent, keyPath: parent ? `${parent}[]` : '[]' }); i++; continue }
      const kv = rest.match(/^([A-Za-z0-9_\u4e00-\u9fff.\-]+)\s*:\s*(.*)$/)
      if (kv && kv[1].length <= 40) {
        const p = `${parent ? parent + '.' : ''}${kv[1]}`
        if (kv[2].trim()) push(kv[2].replace(/^["']|["']$/g, ''), p, 'yaml', i + 1)
        else stack.push({ indent, keyPath: p })
        i++; continue
      }
      push(rest.replace(/^["']|["']$/g, ''), parent ? `${parent}[]` : '[]', 'yaml', i + 1)
      i++; continue
    }
    const m = t.match(/^([^:#][^:]*?)\s*:\s*(.*)$/)
    if (!m) { push(t, parent || 'yaml', 'yaml', i + 1); i++; continue }
    const key = m[1].trim().replace(/^["']|["']$/g, '')
    const rest = m[2].trim()
    const full = parent ? `${parent}.${key}` : key
    if (/^[|>][+-]?\d*$/.test(rest)) {
      const folded = rest[0] === '>'
      const start = i + 1
      i++
      const buf = []
      let baseIndent = null
      while (i < lines.length) {
        const l = lines[i]
        if (!l.trim()) { buf.push(''); i++; continue }
        const ind = l.length - l.trimStart().length
        if (ind <= indent) break
        if (baseIndent === null) baseIndent = ind
        buf.push(l.slice(Math.min(baseIndent, ind)))
        i++
      }
      const txt = folded ? buf.join(' ').replace(/\s+/g, ' ').trim() : buf.join('\n').trim()
      push(txt, full, 'yaml-block', start, i)
      continue
    }
    if (!rest) { stack.push({ indent, keyPath: full }); i++; continue }
    push(rest.replace(/^["']|["']$/g, ''), full, 'yaml', i + 1)
    i++
  }
  return out
}

export function parseIniLike(text, source) {
  const out = []
  let section = ''
  const lines = String(text ?? '').replace(/\r/g, '').split('\n')
  lines.forEach((raw, i) => {
    const t = raw.trim()
    if (!t || /^[;#]/.test(t)) return
    const sec = t.match(/^\[\[?([^\]]+)\]\]?$/)
    if (sec) { section = sec[1].trim(); return }
    const m = t.match(/^([^=:]+?)\s*[=:]\s*(.*)$/)
    if (!m) return
    const key = m[1].trim()
    let val = m[2].trim()
    if (!val) return
    if (/^".*"$/.test(val)) { try { val = JSON.parse(val) } catch { val = val.slice(1, -1) } }
    const p = section ? `${section}.${key}` : key
    out.push({ text: val, source: `${source} | ${p} | 行 ${i + 1}`, kind: 'config' })
  })
  return out
}

export function parsePo(text, source) {
  const out = []
  const blocks = String(text ?? '').replace(/\r/g, '').split(/\n\s*\n/)
  let idx = 0
  for (const b of blocks) {
    const get = (tag) => {
      const re = new RegExp(`^${tag}\\s+("(?:[^"\\\\]|\\\\.)*"(?:\\s*\\n"(?:[^"\\\\]|\\\\.)*")*)`, 'm')
      const m = b.match(re)
      if (!m) return ''
      try { return m[1].split(/\n/).map(x => JSON.parse(x.trim())).join('') } catch { return m[1].replace(/^"|"$/g, '') }
    }
    const id = get('msgid'), str = get('msgstr')
    if (!id && !str) continue
    idx++
    out.push({ text: `原文：${id}\n译文：${str}`, source: `${source} | ${id.slice(0, 30) || 'block ' + idx}`, kind: 'po' })
  }
  return out
}

export function parseXml(text, source) {
  try {
    const s = String(text ?? '').replace(/<\?[\s\S]*?\?>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    const out = []
    const stack = []
    const re = /<[^>]+>/g
    let last = 0, m
    while ((m = re.exec(s))) {
      const between = s.slice(last, m.index)
      last = re.lastIndex
      const t = decodeEntities(between).replace(/\s+/g, ' ').trim()
      if (t && stack.length) out.push({ text: t, source: `${source} | ${stack.join('.')}`, kind: 'xml' })
      const tag = m[0]
      if (/^<[!?]/.test(tag)) continue
      if (/^<\//.test(tag)) { stack.pop(); continue }
      const nameM = tag.match(/^<([A-Za-z_][\w:.\-]*)/)
      if (!nameM) continue
      if (/\/\s*>$/.test(tag)) continue
      stack.push(nameM[1])
    }
    return out.length ? out : null
  } catch { return null }
}

export function parseCsvRecords(text, source, delim, opts) {
  const rows = parseCsv(text, delim)
  if (rows.length < 2) return cleanSegmentsFromText(text, source, opts)
  const headers = rows[0].map(h => h.trim())
  const exclude = splitList(opts.excludeKeys), include = splitList(opts.includeKeys)
  const out = []
  for (let ri = 1; ri < rows.length; ri++) {
    const row = rows[ri]
    const fields = []
    headers.forEach((h, ci) => {
      const name = h || `列${ci + 1}`
      if (matchesKey(name, exclude)) return
      const v = (row[ci] ?? '').trim()
      if (v) fields.push({ name, v })
    })
    if (!fields.length) continue
    if (include.length && !fields.some(f => matchesKey(f.name, include))) continue
    const body = fields.map(f => `${f.name}: ${f.v}`).join('\n')
    out.push({ text: body, source: `${source} | 记录 ${ri + 1} | 字段 ${fields.map(f => f.name).join(', ')}`, kind: 'table-row' })
  }
  return out
}

/* ---------- 宽松 JSON / 脚本字符串 ---------- */

export function removeJsonComments(src) {
  let out = '', i = 0, quote = null
  while (i < src.length) {
    const ch = src[i]
    if (quote) {
      out += ch
      if (ch === '\\') { out += src[i + 1] ?? ''; i += 2; continue }
      if (ch === quote) quote = null
      i++; continue
    }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; i++; continue }
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (ch === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue }
    out += ch; i++
  }
  return out
}

export function convertSingleQuotedJsonStrings(src) {
  let out = '', i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === '"') {
      out += ch; i++
      while (i < src.length) {
        const c = src[i]; out += c; i++
        if (c === '\\') { if (i < src.length) { out += src[i]; i++ } }
        else if (c === '"') break
      }
      continue
    }
    if (ch === "'") {
      let s = ''; i++
      while (i < src.length) {
        const c = src[i]
        if (c === '\\') {
          const n = src[i + 1]; i += 2
          if (n === undefined) break
          if (n === 'n') s += '\n'; else if (n === 't') s += '\t'; else if (n === 'r') s += '\r'
          else if (n === 'b') s += '\b'; else if (n === 'f') s += '\f'; else if (n === 'u') { const h = src.slice(i, i + 4); if (/^[0-9a-fA-F]{4}$/.test(h)) { s += String.fromCharCode(parseInt(h, 16)); i += 4 } else s += 'u' }
          else s += n
          continue
        }
        if (c === "'") { i++; break }
        s += c; i++
      }
      out += JSON.stringify(s); continue
    }
    out += ch; i++
  }
  return out
}

export function parseLooseJson(src) {
  try {
    let s = String(src ?? '').replace(/^\uFEFF/, '').trim()
    s = s.replace(/^\s*(?:var|let|const)\s+[\w$]+\s*=\s*/, '')
      .replace(/^\s*(?:module\.exports|window\.[\w$]+|exports\.[\w$]+)\s*=\s*/, '')
      .replace(/^\s*export\s+default\s+/, '')
    s = s.replace(/;\s*$/, '')
    s = removeJsonComments(s)
    s = convertSingleQuotedJsonStrings(s)
    s = s.replace(/([{,]\s*)([A-Za-z_$][\w$.\-]*)(\s*:)/g, '$1"$2"$3')
    s = s.replace(/,(\s*[}\]])/g, '$1')
    s = s.replace(/\b(?:undefined|NaN|Infinity)\b/g, 'null')
    return JSON.parse(s)
  } catch { return null }
}

export function extractScriptStrings(text, source) {
  const out = []
  const lines = String(text ?? '').split('\n')
  lines.forEach((line, li) => {
    const re = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g
    let m
    while ((m = re.exec(line))) {
      const raw = m[1] ?? m[2] ?? m[3] ?? ''
      if (raw.length < 7) continue
      if (!/[A-Za-z\u4e00-\u9fff]/.test(raw)) continue
      if (/^(?:https?:|www\.|assets\/|res\/|data\/|images?\/|audio\/|localization\/|\/\/)/i.test(raw)) continue
      if (/\.(?:png|jpg|jpeg|webp|gif|ogg|mp3|wav|bank|prefab|asset|mat|json|cs|js|ts|atlas|bin|acb|awb)\b/i.test(raw) && !/\s/.test(raw)) continue
      let t = raw.replace(/\\n/g, '\n').replace(/\\r/g, '').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, '\\')
      if (looksLikeCode(t)) continue
      if (!t.trim()) continue
      out.push({ text: t, source: `${source} | 字符串字面量 | 行 ${li + 1}`, kind: 'script-string' })
    }
  })
  return out
}

export function looksLikeJsonPayload(text) {
  const t = String(text ?? '').trim()
  if (!((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']')))) return false
  try { const j = JSON.parse(t); return j && typeof j === 'object' } catch { return false }
}

export function parseOneFile(doc, opts = DEFAULT_OPTIONS) {
  const name = doc.name
  const text = String(doc.raw ?? '')
  const ext = path.extname(name).toLowerCase()
  const safeFlatten = (j, base) => { const out = []; flattenJson(j, base, out); return out }
  if (['.json', '.json5', '.jsonc'].includes(ext) || ext === '') {
    if (ext === '') {
      const c0 = cleanString(text, opts)
      if (!looksLikeJsonPayload(c0)) return cleanSegmentsFromText(text, name, opts)
    }
    try { const out = safeFlatten(JSON.parse(text), name); if (out.length) return out } catch { /* 继续 */ }
    const loose = parseLooseJson(text); if (loose) { const out = safeFlatten(loose, name); if (out.length) return out }
    const pairs = []
    const re = /"([^"\\]{2,120})"\s*:\s*"((?:[^"\\]|\\.){10,})"/g
    let m
    while ((m = re.exec(text))) {
      let v = m[2]; try { v = JSON.parse('"' + m[2] + '"') } catch { /* keep */ }
      pairs.push({ text: v, source: `${name} | 正则回退 | 字段 ${m[1]}`, kind: 'json-fallback' })
    }
    if (pairs.length) return pairs
    return cleanSegmentsFromText(text, name, opts)
  }
  if (ext === '.jsonl' || ext === '.ndjson') {
    const out = []
    text.split(/\r?\n/).forEach((line, li) => {
      const t = line.trim(); if (!t) return
      try { flattenJson(JSON.parse(t), `${name} | [行 ${li + 1}]`, out) }
      catch { cleanSegmentsFromText(t, `${name} | 行 ${li + 1}`, opts).forEach(r => out.push(r)) }
    })
    return out
  }
  if (ext === '.xml') return parseXml(text, name) || cleanSegmentsFromText(text, name, opts)
  if (ext === '.csv') return parseCsvRecords(text, name, ',', opts)
  if (ext === '.tsv') return parseCsvRecords(text, name, '\t', opts)
  if (['.yaml', '.yml', '.asset'].includes(ext)) return parseYamlLike(text, name)
  if (['.ini', '.toml', '.cfg', '.properties', '.strings', '.tres', '.tscn'].includes(ext)) return parseIniLike(text, name)
  if (ext === '.po') return parsePo(text, name)
  if (['.js', '.lua', '.cs', '.py', '.gd', '.rpy'].includes(ext)) return extractScriptStrings(cleanString(text, opts), name)
  const content = cleanString(text, opts)
  if (ext === '.html' || ext === '.htm') return cleanSegmentsFromText(text, name, opts)
  if (looksLikeJsonPayload(content)) {
    try { const out = safeFlatten(JSON.parse(content), name); if (out.length) return out } catch { /* 继续 */ }
  }
  return cleanSegmentsFromText(text, name, opts)
}

/* ---------- 归集与去重 ---------- */

export function buildRecords(docs, options = {}) {
  const opts = normalizeOptions(options)
  const excluded = splitList(opts.excludeKeys), included = splitList(opts.includeKeys)
  const records = []
  const stats = { parsedFiles: docs.length, before: 0, ignored: 0, dupes: 0, after: 0, chars: 0 }
  /* 清洗报告：只记录“每类丢了多少条 + 少量样例”，避免把海量来源/原文注入页面 */
  const removed = {}
  const REMOVE_LABELS = { empty: '清洗后为空', excludedKey: '按排除字段丢弃', notIncluded: '未命中保留字段', short: '过短片段（<8 字）', numeric: '纯数字', code: '代码 / 脚本行', dedupe: '重复片段（去重）' }
  const note = (kind, r, text) => {
    let b = removed[kind]
    if (!b) b = removed[kind] = { kind, label: REMOVE_LABELS[kind] || kind, count: 0, samples: [] }
    b.count++
    if (b.samples.length < 3) {
      const raw = String(text != null ? text : (r.text != null ? r.text : (r.source != null ? r.source : ''))).replace(/\s+/g, ' ').trim()
      b.samples.push({ text: raw.slice(0, 90), source: String(r.source || '').slice(0, 70) })
    }
  }
  for (const d of docs) {
    let parsed = []
    try { parsed = parseOneFile(d, opts) } catch { parsed = [] }
    for (const r of parsed) {
      stats.before++
      if (excluded.length && matchesKey(r.source, excluded)) { stats.ignored++; note('excludedKey', r); continue }
      if (included.length && !matchesKey(r.source, included)) { stats.ignored++; note('notIncluded', r); continue }
      let t = cleanString(r.text, opts)
      if (opts.codeLines) t = t.split('\n').filter(l => !looksLikeCode(l)).join('\n')
      t = t.trim()
      r.text = t
      if (!t) { stats.ignored++; note('empty', r); continue }
      const tail = String(r.source || '').split('|').map(x => x.trim()).pop() || ''
      const last = tail.split(/[ .\[\]\/]+/).filter(Boolean).pop() || ''
      const semanticShort = /^(?:name|m_name|displayname|charactername|nickname|title|text|dialogue|content|label|speaker|alias|shortname)$/i.test(last)
      if (!opts.short && t.replace(/\s/g, '').length < 8 && !semanticShort) { stats.ignored++; note('short', r); continue }
      if ((r.numeric || /^-?\d+(\.\d+)?$/.test(t)) && !opts.numbers) { stats.ignored++; note('numeric', r); continue }
      if (opts.codeLines && looksLikeCode(t)) { stats.ignored++; note('code', r); continue }
      r.text = t
      if (!r.source) r.source = d.name
      records.push(r)
    }
  }
  const seen = new Map(), final = []
  for (const r of records) {
    const key = r.text.toLowerCase().replace(/\s+/g, ' ').trim()
    if (opts.dedupe) {
      const prior = seen.get(key)
      if (prior) { stats.dupes++; note('dedupe', r); if (!prior.sources.includes(r.source)) prior.sources.push(r.source); continue }
    }
    r.sources = [r.source]
    seen.set(key, r)
    final.push(r)
  }
  final.forEach((r, i) => { r.id = 'SRC-' + String(i + 1).padStart(5, '0'); stats.chars += r.text.length })
  stats.after = final.length
  stats.removed = Object.values(removed).sort((a, b) => b.count - a.count)
  return { records: final, stats }
}

export function sourceLabel(r) {
  /* 去重后一个片段可能有成千上万个“另见”来源；提示里只保留少量来源，避免分块前缀被“另见”列表撑爆 */
  const s = Array.isArray(r.sources) ? r.sources : []
  if (s.length > 1) return `${s[0]} 等 ${s.length} 处`
  return r.source || ''
}

export function sizeAndChunks(records, size = 12000, overlap = 300) {
  const max = Math.max(2000, Number(size) || 12000)
  const ov = Math.min(max - 1, Math.max(0, overlap == null ? 300 : Number(overlap) || 0))
  const pieces = []
  for (const r of records) {
    const prefix = `[证据：${r.id} | 来源：${sourceLabel(r)}]\n`
    const body = r.text || ''
    const room = max - prefix.length
    if (room < 200) { pieces.push({ prefix: prefix.slice(0, 200), body: body.slice(0, max - 200) }); continue }
    if (body.length <= room) { pieces.push({ prefix, body }); continue }
    const step = Math.max(1, room - ov)
    for (let start = 0; start < body.length; start += step) {
      pieces.push({ prefix, body: body.slice(start, start + room) })
      if (start + room >= body.length) break
    }
  }
  const chunks = []
  let cur = ''
  for (const p of pieces) {
    const blockLen = p.prefix.length + p.body.length + 2
    if (cur && cur.length + blockLen > max) {
      chunks.push(cur)
      const budget = Math.max(0, max - blockLen)
      const tail = budget > 0 && ov > 0 ? cur.slice(-Math.min(ov, budget)) : ''
      cur = tail ? tail + '\n' : ''
    }
    cur += p.prefix + p.body + '\n\n'
  }
  if (cur.trim()) chunks.push(cur)
  return chunks.map(c => c.trim()).filter(Boolean)
}

/* ---------- 提示词（与 Pro 对齐） ---------- */

const SPECIAL = {
  profile: '本区块先通读当前分块，再提炼角色事实；技术字段、代码、资源路径、压缩标记不是人物设定。任何未提及的设定写“未知”，不得用常见设定补齐；同一事实跨文件出现可合并，但保留各自证据编号。',
  dialogue: '本区块只针对当前分块内能代表角色、能用于扮演的台词采样，不要只列高频口癖；多人对话只摘录角色本人的台词并简述上下文。语言规范、语言深度指导、最终总结必须建立在列出的采样之上。',
  story: '本区块按时间或剧情逻辑顺序提炼，先说明采用哪一种及理由。区分原文明示、归纳与推断；不同版本线、翻译差异、同名角色不得擅自合并。最后才写本场剧情内容。',
  depth: '本区块按相似情景聚类，每条必须同时包含外显表现与内隐深层逻辑；不要把泛泛的性格形容词当作分析，要写清触发条件、行为选择与表现张力。',
}

function pointsText(b) {
  return (b.points || []).map((p, i) => `${i + 1}. ${p}`).join('\n')
}

export function blockPrompt(b, stage = 'extract', index = 1, total = 1, opts = {}) {
  const target = String(opts.targetChar || '').trim()
  const aliases = normalizeAliasList(target, opts.targetAliases || opts.aliases || [])
  const T = (s) => bindTargetText(s, target)
  const stageText = stage === 'merge'
    ? '跨文件 / 分块归并：把多份候选结果合并、去重、消除矛盾并提升概括度。不能丢失关键证据与差异。'
    : '分块候选提炼：只从当前这一个分块中尽量完整地提取，不做无根据的跨分块猜测。'
  const special = SPECIAL[b.id] || (b.desc || '')
  return [
    '你是严谨的角色资料研究员与原作文本分析助手。任务区块：' + b.name,
    '',
    ...(target ? [targetFocusText(target, aliases), ''] : []),
    '【总指令】',
    T(b.desc || ''),
    '',
    '【必须逐项覆盖】',
    T(pointsText(b)),
    '',
    '【本阶段】' + stageText,
    '【当前分块】' + index + '/' + total,
    '【本区块特别要求】',
    T(special),
    '',
    '【硬性质量约束】',
    '1. 只依据输入中的材料作答；每条重要结论用「[SRC-xxxxx]」引用证据编号，并写出来源路径。',
    '2. 明确区分原文明示、跨资料归纳与推断，并标注置信度（高 / 中 / 低）。',
    '3. 遇到同名角色、时间线差异、版本差异、翻译差异时不要擅自合并，列出来源并说明差异。',
    '4. 互相矛盾的材料须并列呈现，说明矛盾在哪里。',
    '5. 不要编造原文没有的事件、台词、关系或数据；没有信息的项写“未知 / 未提及”。',
    '6. 不要输出任何代码、JSON 结构或与任务无关的说明。',
    '7. 最终用清晰、结构化的 Markdown 输出。',
    '',
    '请直接输出结果，不要输出思考过程。',
  ].join('\n')
}

export const AUDIT_SYSTEM = [
  '你是严谨的结果质量审核编辑。你现在只能看到候选最终结果，不能访问原始文件，所以不得声称已经逐条核验原文。请检查：',
  '1. 是否逐项覆盖了所有任务要求，有没有漏项；',
  '2. 是否区分了原文明示、归纳与推断，置信度是否乱用；',
  '3. 是否出现空泛形容词堆砌、模板化套话、重复或自相矛盾；',
  '4. 引用编号和来源路径是否保留完整；',
  '5. 同类信息的表达是否统一。',
  '',
  '请在不丢失有价值证据的前提下给出修订后的完整结果，并在最后附一个简短的“复核说明”小节（只写你改正了什么、仍存疑什么）。不要输出思考过程。',
].join('\n')

export function auditPrompt(candidate, opts = {}) {
  const target = String(opts.targetChar || '').trim()
  const aliasList = normalizeAliasList(target, opts.targetAliases || opts.aliases || [])
  const aliasHook = aliasList.length
    ? `已知 ${target} 的其他称呼 / 别名：${aliasList.join('、')}；以这些称呼出现、属于同一角色的事迹、台词、关系与评价应归到 ${target} 名下并保留称呼与语境差异，不要误判为无关他人或删除（原文明确说明是无关同名个体的除外）。`
    : ''
  const focus = target
    ? `【提炼对象】${target}。复审时只保留以 ${target} 为中心的内容：如果其他角色的属性、经历、能力、台词被写成 ${target} 本人的设定，或者整段与 ${target} 无关，请删除或改写为「某角色对 ${target} 的……」。同时检查任务要点里的角色指代是否都围绕 ${target}；若 ${target} 自己的信息确有缺失，请标明「原文未提及/样本未覆盖」，不得用别人的信息补上。${aliasHook}\n\n`
    : ''
  return focus + '【候选最终结果】\n' + candidate
}

export function reduceNodeHeader(i, j) {
  return `【归并节点 ${i}.${j}】\n`
}

export function chunkPartialHeader(i) {
  return `### 分块 ${i} 候选结果\n`
}
