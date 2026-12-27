import fs from 'node:fs'
import path from 'node:path'
import { TEXT_EXT, SKIP_DIRS, ensureDir, exists, isDir, readText, walkFiles, rel, writeJson, writeText, nowIso, fmtBytes } from './util.js'

/**
 * 数据集识别：两种模式，一个按钮开关
 *   loose      散装目录 —— 整个文件夹（递归所有子文件夹）里的文本文件直接可用，不需要任何结构；
 *                          按路径/文件名/内容做的分类只用于统计。人把文件一股脑丢进来就行。
 *   structured 规范目录 —— 按「黄金庭院工坊 · 数据集整理说明」的简单结构识别：
 *                          01_对话 / 02_设定 / 03_其他（至多三个分类文件夹） + 根目录 README.md。
 *                          也兼容旧版 01_game_dialogue … 07_youtube_official_jp 目录与清单。
 */

/** 分类：对话台词 / 角色资料 / 背景设定 / 官方资讯 / 社区帖子 / 视频信息 / 其他 */
export const CATEGORY_LABELS = {
  dialogue: '游戏内对话/台词',
  character: '角色资料',
  lore: '背景设定/设定集',
  news: '官网资讯/公告',
  social: '米游社官方帖子',
  video: '官方视频信息',
  other: '其他文本',
}
export const CATEGORY_ORDER = ['dialogue', 'character', 'lore', 'news', 'social', 'video', 'other']

/** 简化后的规范目录：三个文件夹就够（越简单越好，没有的内容就不建） */
export const SPEC_GROUPS = [
  { dir: '01_对话', cat: 'dialogue', label: '对话 / 台词', desc: '剧情全文、游戏台词、官方对话' },
  { dir: '02_设定', cat: 'lore', label: '设定 / 资料', desc: '角色档案、背景故事、世界观、官方资讯与公告' },
  { dir: '03_其他', cat: 'other', label: '其他', desc: '官方视频简介、社区帖子、其他官方文本（可选）' },
]
const SPEC_GROUP_BY_DIR = new Map(SPEC_GROUPS.map((g) => [g.dir, g]))
/** 细分类别 → 规范目录（整理时使用；character / lore / news 同属「设定 · 资料」） */
const DEST_DIR = {
  dialogue: '01_对话',
  character: '02_设定', lore: '02_设定', news: '02_设定',
  social: '03_其他', video: '03_其他', other: '03_其他',
}
/** 规范目录的「裸名字」也认（不带编号前缀） */
const SPEC_NAME_CATS = {
  '01_对话': 'dialogue', '对话': 'dialogue', '对话文本': 'dialogue',
  '02_设定': 'lore', '设定': 'lore', '设定集': 'lore', '资料': 'lore',
  '03_其他': 'other', '其他': 'other', '其它': 'other',
}

/** 旧版规范目录（已整理的数据集仍可被「规范目录」模式识别，无需重整理） */
export const CANON_DIRS = [
  ['01_game_dialogue', 'dialogue'],
  ['01_game_dialogue_md', 'dialogue'],
  ['02_game_character', 'character'],
  ['03_game_lore', 'lore'],
  ['04_official_site', 'news'],
  ['05_miyoushe_official', 'social'],
  ['06_bilibili_official', 'video'],
  ['07_youtube_official_jp', 'video'],
]
const CANON_MAP = new Map(CANON_DIRS)

/** 文件名/目录名 → 类别的关键词（宽松；只在用户没有明确写规范文件夹名时兜底） */
const CATEGORY_NAME_RULES = [
  [/dialogue|dialog|对话|台词|剧情|剧本|script|scenes?|故事文本|话本/i, 'dialogue'],
  [/character|char_|characters|角色|人物|档案|profil|avatar|brief|persona/i, 'character'],
  [/lore|设定|背景|world|memory|追忆|英桀|history|事件|时间线|传说|encyclopedia|wiki(?!.*(news|公告))/i, 'lore'],
  [/news|公告|新闻|版本|更新|notice|announce|资讯|情报|官方动态|全站公告/i, 'news'],
  [/miyoushe|米游社|post|动态|帖子|bbs|微博|social|community|account/i, 'social'],
  [/bilibili|youtube|video|视频/i, 'video'],
]
/** 明确写出的常用文件夹名（优先于正则） */
const EXPLICIT_DIR_CATS = {
  '对话': 'dialogue', '台词': 'dialogue', '剧情': 'dialogue', '对白': 'dialogue', '语音': 'dialogue', '对话文本': 'dialogue',
  'dialogue': 'dialogue', 'dialog': 'dialogue', 'dialogues': 'dialogue', 'script': 'dialogue', 'scripts': 'dialogue', 'scenes': 'dialogue',
  '设定': 'lore', '设定集': 'lore', '资料': 'lore', '背景': 'lore', '背景故事': 'lore', '世界观': 'lore', 'lore': 'lore', 'lorebook': 'lore',
  '角色': 'character', '角色资料': 'character', '角色档案': 'character', '人物': 'character', '档案': 'character', 'character': 'character', 'characters': 'character', 'profiles': 'character',
  '资讯': 'news', '公告': 'news', '新闻': 'news', '资讯公告': 'news', 'news': 'news', 'notices': 'news', 'announcements': 'news',
  '社区': 'social', '帖子': 'social', '动态': 'social', '社区帖子': 'social', 'social': 'social', 'posts': 'social',
  '视频': 'video', '视频信息': 'video', 'video': 'video', 'videos': 'video',
  '其他': 'other', '其它': 'other', '杂项': 'other', 'other': 'other', 'misc': 'other', 'others': 'other',
}

/** 识别模式元数据（会下发到前端） */
export const DETECT_MODES = {
  loose: {
    id: 'loose', label: '散装目录', tagline: '直接把一堆文本文件丢进文件夹',
    hint: '散装目录：不管文件夹里怎么摆，所有子文件夹里的文本文件（.md / .txt / .json / .jsonl / .csv / .html 等）都会被递归读取并直接导入，不需要任何整理。分类只用于统计。根目录的 README.md 视为说明，不进入语料。',
  },
  structured: {
    id: 'structured', label: '规范目录', tagline: '按整理说明分类放好（AI / 人工整理）',
    hint: '规范目录：根目录下有 01_对话 / 02_设定 / 03_其他（或旧版 01_game_dialogue… 分类目录）或说明性质的 README.md，即视为按规范整理、可直接导入。不符合时可点「整理成规范目录」（复制到独立目录，原始文件不动），或把开关拨回左边「散装目录」直接导入。把「整理说明.md」发给其他模型或人照着做即可。',
  },
}

/**
 * 还没拿到识别结果时的占位对象：真正的扫描在 worker 线程里进行，
 * stateView 不等它，先用这个占位让页面显示「正在扫描」并保持可操作。
 */
export function pendingDetection(inputDir, mode = 'loose', note = '正在扫描目录…（大目录需要一些时间，界面仍可正常操作，扫描完成后自动刷新）') {
  const md = mode === 'structured' ? 'structured' : 'loose'
  const dir = path.resolve(String(inputDir || ''))
  return {
    dir, mode: md, pending: true, exists: false, isDir: false,
    kind: 'pending', ready: false, isStructured: false, isOrganized: false,
    overTotalLimit: false,
    files: 0, textFiles: 0, bytes: 0, chars: 0,
    categories: [], signals: [], topLevel: [], topFiles: [], fileList: [], fileListTotal: 0,
    recognizedDirs: [], notes: [note], checkedAt: nowIso(),
  }
}

export function categoryFromDirName(name) {
  const raw = String(name || '').trim()
  const canon = CANON_MAP.get(raw)
  if (canon) return canon
  const n = raw.replace(/^\d+[_\-\s]*/, '')
  if (!n) return null
  if (SPEC_NAME_CATS[n]) return SPEC_NAME_CATS[n]
  const low = n.toLowerCase()
  if (EXPLICIT_DIR_CATS[low]) return EXPLICIT_DIR_CATS[low]
  for (const [re, cat] of CATEGORY_NAME_RULES) if (re.test(n)) return cat
  return null
}

export function categoryFromRelPath(relPath) {
  const parts = String(relPath || '').split('/')
  for (const part of parts.slice(0, -1)) {
    const c = categoryFromDirName(part)
    if (c) return c
  }
  return null
}

export function categoryForFile(relPath, sampleText) {
  const fromPath = categoryFromRelPath(relPath) || (() => {
    const base = path.basename(relPath)
    for (const [re, cat] of CATEGORY_NAME_RULES) if (re.test(base)) return cat
    const stem = base.replace(/\.[^.]+$/, '').toLowerCase()
    if (EXPLICIT_DIR_CATS[stem]) return EXPLICIT_DIR_CATS[stem]
    return null
  })()
  if (fromPath) return fromPath
  const lines = String(sampleText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (lines.length >= 8) {
    let spoken = 0
    for (const l of lines.slice(0, 200)) if (/^[^\s：:，。！？]{1,12}[：:]\s*\S/.test(l) || /^【[^】]{1,12}】/.test(l)) spoken++
    const denom = Math.min(lines.length, 200)
    if (spoken / denom > 0.25) return 'dialogue'
  }
  const head = String(sampleText || '').slice(0, 2000)
  if (/角色名|角色档案|姓名[:：]|性别[:：]|基本信息/.test(head)) return 'character'
  if (/^#{1,3}\s*(角色|人物|世界观|设定)/m.test(head)) return 'character'
  return 'other'
}

/** 一次性统计所有文件：分类（仅统计用）+ 字节 + 字符数 */
function collectStats(dir, files) {
  const catMap = new Map()
  let chars = 0
  for (const f of files) {
    const r = rel(dir, f)
    const ext = path.extname(f).toLowerCase()
    const isText = TEXT_EXT.has(ext)
    let cat = categoryFromRelPath(r)
    if (!cat) cat = isText ? categoryForFile(r, readText(f, 96 * 1024)) : 'other'
    if (!cat) cat = 'other'
    if (!catMap.has(cat)) catMap.set(cat, { id: cat, label: CATEGORY_LABELS[cat] || '其他文本', files: 0, bytes: 0, chars: 0, example: '' })
    const s = catMap.get(cat)
    let size = 0
    try { size = fs.statSync(f).size } catch {}
    s.files++; s.bytes += size
    if (isText) {
      let len = 0
      try { len = size > 8 * 1024 * 1024 ? Math.round(size * 0.6) : fs.readFileSync(f, 'utf8').length } catch {}
      s.chars += len; chars += len
    }
    if (!s.example) s.example = r
  }
  return { categories: CATEGORY_ORDER.filter((c) => catMap.has(c)).map((c) => catMap.get(c)), chars }
}

/**
 * 自动识别（只读，不改动任何文件）。
 * @param {string} inputDir 数据集目录
 * @param {{mode?: 'loose'|'structured'}} opts 识别模式，缺省 loose（散装目录）
 */
export function detectDataset(inputDir, opts = {}) {
  const mode = opts.mode === 'structured' ? 'structured' : 'loose'
  const dir = path.resolve(String(inputDir || ''))
  const out = {
    dir, mode, exists: false, isDir: false,
    kind: 'missing',            // missing | empty | loose | structured | unstructured
    ready: false,               // 当前模式下能否直接导入
    isStructured: false, isOrganized: false, // isOrganized = 旧字段别名
    files: 0, textFiles: 0, bytes: 0, chars: 0,
    categories: [], signals: [], topLevel: [], topFiles: [], fileList: [], fileListTotal: 0,
    recognizedDirs: [], notes: [], checkedAt: nowIso(),
  }
  if (!exists(dir)) { out.notes.push('目录不存在：' + dir); return out }
  if (!isDir(dir)) { out.notes.push('不是目录：' + dir); return out }
  out.exists = true; out.isDir = true

  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch (e) { out.notes.push('无法读取目录：' + String(e?.message ?? e)); return out }
  out.topLevel = entries.filter(e => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')).map(e => e.name).sort()
  out.topFiles = entries.filter(e => e.isFile() && !e.name.startsWith('.')).map(e => e.name).sort()

  const files = walkFiles(dir)
  out.files = files.length
  // 目录可能有十万级文件：状态轮询都会带上 detection，只回传前 300 条给页面展示（fileListTotal 仍是总数）
  out.fileList = files.slice(0, 300).map(f => rel(dir, f))
  out.fileListTotal = files.length
  let bytes = 0, textBytes = 0, textFiles = 0
  for (const f of files) {
    let size = 0
    try { size = fs.statSync(f).size } catch {}
    bytes += size
    if (TEXT_EXT.has(path.extname(f).toLowerCase())) { textFiles++; textBytes += size }
  }
  out.bytes = bytes; out.textFiles = textFiles
  const maxTotalBytes = Number(opts.maxTotalBytes) || 0
  out.overTotalLimit = !!(maxTotalBytes && textBytes > maxTotalBytes)
  if (out.overTotalLimit) {
    out.notes.push(`文本文件合计 ${fmtBytes(textBytes)}，超过语料库总量上限 ${fmtBytes(maxTotalBytes)}：直接导入会被拒绝。请精简数据集（只保留对话 / 设定等正文），或分批导入。`)
  }

  const readme = out.topFiles.find(n => /^readme\.md$/i.test(n))
  const readmeText = readme ? readText(path.join(dir, readme), 200 * 1024) : ''
  const manifest = exists(path.join(dir, '.courtyard-forge', 'manifest.json')) || exists(path.join(dir, '.elysia-forge', 'manifest.json'))

  // 顶层分类文件夹：只有「规范目录名」（01_对话 / 02_设定 / 03_其他 及中文同义名）或「旧版编号目录」才算结构证据；
  // 像 “b站视频”“我的角色” 这种随手起的文件夹名不算 —— 那属于散装目录。
  const recognized = []
  for (const name of out.topLevel) {
    const isSpec = !!(SPEC_NAME_CATS[name] || SPEC_GROUP_BY_DIR.has(name))
    const isLegacy = CANON_MAP.has(name)
    if (!isSpec && !isLegacy) continue
    const cat = categoryFromDirName(name)
    if (!cat) continue
    let n = 0
    try { n = walkFiles(path.join(dir, name), { maxDepth: 3 }).length } catch {}
    recognized.push({ name, category: cat, files: n, spec: isSpec, legacy: isLegacy })
  }
  out.recognizedDirs = recognized
  const specDirs = recognized.filter(r => r.spec)
  const legacyDirs = recognized.filter(r => r.legacy)

  const freeTextFiles = files.filter(f => { const r = rel(dir, f); return TEXT_EXT.has(path.extname(f).toLowerCase()) && !r.includes('/') })
  const freeDataFiles = freeTextFiles.filter(f => !/^readme\.md$/i.test(path.basename(f)))

  const isStructured = manifest || specDirs.length >= 1 || legacyDirs.length >= 1
  out.isStructured = isStructured
  out.isOrganized = isStructured

  if (textFiles === 0) {
    out.kind = 'empty'; out.ready = false
    out.notes.push('目录里没有可读取的文本文件（支持 .md / .txt / .json / .jsonl / .csv / .tsv / .html / .yaml / .srt 等；图片、音视频、压缩包会被跳过）')
  } else if (mode === 'loose') {
    out.kind = 'loose'; out.ready = true
    out.notes.push(`散装目录：${textFiles} 个文本文件可直接导入（递归读取所有子文件夹，无需整理）`)
    if (readme) out.notes.push('根目录的 README.md 视为数据集说明，不进入语料')
  } else if (isStructured) {
    out.kind = 'structured'; out.ready = true
    out.notes.push('符合规范目录：可直接导入语料库（只读，不会改动文件）')
    if (freeDataFiles.length) out.notes.push(`根目录另有 ${freeDataFiles.length} 个散落文本文件，也会一并导入`)
  } else {
    out.kind = 'unstructured'; out.ready = false
    out.notes.push('当前按「规范目录」识别，但这个文件夹不像按规范整理的：可以点「整理成规范目录」（复制到独立目录，原始文件不动），或者把开关拨到左边「散装目录」直接导入')
    if (freeDataFiles.length) out.notes.push(`根目录有 ${freeDataFiles.length} 个散落文本文件：${out.topFiles.filter(n => !/^readme\.md$/i.test(n)).slice(0, 8).join('、')}${freeDataFiles.length > 8 ? ' …' : ''}`)
  }

  out.chars = 0
  try { const st = collectStats(dir, files); out.categories = st.categories; out.chars = st.chars } catch (e) { out.notes.push('统计文本时出错：' + String(e?.message ?? e)) }

  // 识别信号（给用户看的依据）
  const checks = []
  if (mode === 'loose') {
    checks.push(['目录存在且可读', true, dir])
    checks.push(['文本文件（递归所有子文件夹）', textFiles > 0, `${textFiles} 个文本文件 · 支持 .md .txt .json .jsonl .csv .html 等`])
    checks.push(['根目录 README.md', !!readme, readme ? '存在；视为数据集说明，不进入语料' : '没有（不影响识别）'])
    checks.push(['子文件夹', out.topLevel.length > 0, out.topLevel.length ? `${out.topLevel.length} 个：${out.topLevel.slice(0, 8).join('、')}${out.topLevel.length > 8 ? ' …' : ''}（同样会被读取）` : '无（文件都在根目录）'])
  } else {
    checks.push(['规范分类文件夹（01_对话 / 02_设定 / 03_其他）', specDirs.length >= 1, specDirs.length ? `发现 ${specDirs.length} 个：${specDirs.map(r => r.name).join('、')}` : '未发现'])
    checks.push(['旧版分类目录（01_game_dialogue / 02_game_character / …）', legacyDirs.length >= 1, legacyDirs.length ? `发现 ${legacyDirs.length} 个：${legacyDirs.map(r => r.name).join('、')}` : '无'])
    checks.push(['整理清单 .courtyard-forge/manifest.json', manifest, manifest ? '存在整理清单' : '无（不需要）'])
    checks.push(['根目录 README.md（说明文件，不参与判定）', !!readme, readme ? '存在；视为说明，不进入语料' : '无（可选）'])
  }
  out.signals = checks.map(([name, on, detail]) => ({ name, on: !!on, detail }))
  if (out.kind === 'empty' || out.kind === 'missing') out.ready = false
  return out
}

export function datasetSummaryText(det) {
  const modeLabel = det.mode === 'structured' ? '规范目录（开关右侧）' : '散装目录（开关左侧）'
  const kindLabel = det.overTotalLimit ? '⚠ 文本合计超过语料库总量上限（需精简或分批导入）'
    : det.kind === 'loose' ? '📦 散装目录 · 可直接导入'
    : det.kind === 'structured' ? '🗂 规范目录 · 可直接导入'
      : det.kind === 'unstructured' ? '⚠ 未按规范整理'
        : det.kind === 'pending' ? '⏳ 正在扫描目录…'
          : det.kind === 'empty' ? '（没有可读取的文本文件）' : '（目录不存在）'
  const lines = [
    `数据集：${det.dir}`,
    `识别模式：${modeLabel}`,
    `识别结果：${kindLabel}${det.exists ? ` · ${det.files} 个文件 · 文本 ${det.textFiles} 个 · ${fmtBytes(det.bytes)} · 约 ${Math.round(Number(det.chars) || 0).toLocaleString()} 字符` : ''}`,
  ]
  if (det.categories && det.categories.length) {
    lines.push('文本分类（仅用于统计与提示，不影响读取）：')
    for (const c of det.categories) lines.push(`  - ${c.label}：${c.files} 个文件，${fmtBytes(c.bytes)}，约 ${Math.round(c.chars).toLocaleString()} 字符`)
  }
  if (det.signals && det.signals.length) {
    lines.push('识别信号：')
    for (const s of det.signals) lines.push(`  - [${s.on ? '√' : '×'}] ${s.name} — ${s.detail}`)
  }
  for (const n of det.notes || []) lines.push('提示：' + n)
  return lines.join('\n')
}

/**
 * 把散装目录按简化规范复制成独立目录（不改原始文件）：
 *   01_对话/ · 02_设定/ · 03_其他/  + README.md
 * 已经是规范目录（含旧版规范目录 / 清单 / 说明 README）时 no-op。
 * 返回 {ok, alreadyOrganized, organizedDir, copied, skipped, manifestPath, detection, manifest}
 */
export function organizeDataset(inputDir, targetRoot) {
  const det = detectDataset(inputDir, { mode: 'structured' })
  if (det.kind === 'missing' || det.kind === 'empty') {
    return { ok: false, alreadyOrganized: false, error: det.notes.join('；') || '没有可整理的数据集', detection: det }
  }
  if (det.isStructured) {
    return { ok: true, alreadyOrganized: true, organizedDir: det.dir, copied: 0, skipped: 0, detection: det }
  }
  if (!targetRoot) throw new Error('缺少整理目标目录')
  const target = path.resolve(targetRoot)
  if (target === det.dir) throw new Error('整理目标不能与原始目录相同')
  // 仅清理我们自己的旧整理产物（有清单时），避免误删别人的目录
  const manifestPath = path.join(target, '.courtyard-forge', 'manifest.json')
  const legacyManifestPath = path.join(target, '.elysia-forge', 'manifest.json')
  if (exists(target)) {
    if (exists(manifestPath) || exists(legacyManifestPath)) fs.rmSync(target, { recursive: true, force: true })
    else if (isDir(target) && fs.readdirSync(target).length > 0) {
      // 目标目录不是我们的产物且非空：换个带时间戳的目录，避免误删
      return organizeDataset(inputDir, target + '_' + Date.now())
    }
  }
  ensureDir(target)

  const files = walkFiles(det.dir)
  const manifest = { tool: 'dsh-golden-courtyard-forge', spec: 'simple-v1', createdAt: nowIso(), sourceDir: det.dir, files: [], categories: {} }
  let copied = 0, skipped = 0
  for (const f of files) {
    const r = rel(det.dir, f)
    const ext = path.extname(f).toLowerCase()
    if (!TEXT_EXT.has(ext)) { skipped++; continue }
    if (r === 'README.md') { skipped++; continue } // 原 README 另附在生成 README 末尾
    let size = 0
    try { size = fs.statSync(f).size } catch { skipped++; continue }
    if (size > 16 * 1024 * 1024) { skipped++; continue }
    let cat = categoryFromRelPath(r)
    if (!cat) cat = categoryForFile(r, readText(f, 128 * 1024))
    if (!cat) cat = 'other'
    const dest = path.join(target, DEST_DIR[cat], r)
    ensureDir(path.dirname(dest))
    try { fs.copyFileSync(f, dest) } catch { skipped++; continue }
    let chars = 0
    try { chars = fs.readFileSync(f, 'utf8').length } catch {}
    manifest.files.push({ src: r, dest: rel(target, dest), category: cat, bytes: size, chars })
    if (!manifest.categories[cat]) manifest.categories[cat] = { label: CATEGORY_LABELS[cat], files: 0, chars: 0, bytes: 0 }
    const mc = manifest.categories[cat]; mc.files++; mc.chars += chars; mc.bytes += size
    copied++
  }
  manifest.totalFiles = copied
  manifest.totalChars = Object.values(manifest.categories).reduce((a, c) => a + c.chars, 0)
  writeJson(manifestPath, manifest)

  // 整理目录 README（同时作为「规范目录」的说明信号）
  const lines = [
    '# 角色数据集（黄金庭院工坊 · 规范目录 simple-v1）', '',
    `- 来源目录：${det.dir}`,
    `- 整理时间：${manifest.createdAt}`,
    `- 文本文件：${copied} 个 · 约 ${manifest.totalChars.toLocaleString()} 字符`,
    '- 规范结构：`01_对话/`、`02_设定/`、`03_其他/`（至多三个分类文件夹）+ 本 README.md', '',
    '## 分类目录', '',
  ]
  for (const g of SPEC_GROUPS) {
    let n = 0, ch = 0
    for (const [cat, mc] of Object.entries(manifest.categories)) if (DEST_DIR[cat] === g.dir) { n += mc.files; ch += mc.chars }
    if (n) lines.push(`- \`${g.dir}/\`（${g.label}）：${n} 个文件，约 ${ch.toLocaleString()} 字符 — ${g.desc}`)
  }
  lines.push('', '原始数据集未被修改；本目录是复制并归类后的副本。', '', '用法：在「黄金庭院工坊」① 语料页选择「规范目录」并指向本目录即可直接导入；完整的「整理说明」可在页面导出，或让 AI 用 `courtyard_forge` 工具的 `spec` 动作获取。', '')
  const srcReadme = readText(path.join(det.dir, 'README.md'), 200 * 1024)
  if (srcReadme.trim()) lines.push('---', '', '## 原始 README.md', '', srcReadme.trim(), '')
  writeText(path.join(target, 'README.md'), lines.join('\n'))

  const newDet = detectDataset(target, { mode: 'structured' })
  return { ok: true, alreadyOrganized: false, organizedDir: target, copied, skipped, manifestPath, detection: newDet, manifest }
}

/** 可导出、可直接发给其他模型 / 人的「数据集整理说明」（纯文本 Markdown） */
export function datasetSpecMarkdown() {
  return [
    '# 数据集整理说明（黄金庭院工坊 · 规范目录版）', '',
    '> 把这份说明连同原始数据发给整理数据的模型或人即可。目标：让「黄金庭院工坊」的「规范目录」识别一眼就能认出来。',
    '> 一句话：**建一个文件夹，里面放一个 README.md 和至多三个分类文件夹，把文本文件原样丢进去。不需要清单、索引、脚本或配置文件。**', '',
    '## 结构长这样', '',
    '```',
    '任意数据集文件夹名/',
    '├─ README.md        （可选，三行字：角色名、来源、包含哪些内容）',
    '├─ 01_对话/         剧情全文、游戏台词、官方对话',
    '├─ 02_设定/         角色档案、背景故事、世界观、官方资讯、公告',
    '└─ 03_其他/         官方视频简介、社区帖子、其他官方文本（没有就不建）',
    '```', '',
    '## 五条规则', '',
    '1. **一个文件夹只放一个角色（或一个主题）**；文件夹名、文件名随意。',
    '2. **按内容挑文件夹放**：剧情/台词 → `01_对话/`；角色资料/背景设定/官方资讯公告 → `02_设定/`；其余官方文本 → `03_其他/`。没有的内容就不建那个文件夹，三个分类文件夹不是必须全有。',
    '3. **文本文件原样放进去**：.txt / .md / .json / .jsonl / .csv / .tsv / .html / .yaml / .srt 等都可以。不用改名、不用合并、不用改写、不用删减；原始 JSON 直接丢进去即可。可以在分类文件夹里再嵌套子文件夹，会被递归读取。',
    '4. **根目录的 README.md 只当说明**（写清角色名、来源、范围最好），不会进入语料；其它文本文件全部进入语料。',
    '5. 图片、音频、视频、压缩包不读取，可以不放；单文件超过 30 MB 或语料总量超过 64 MB 时会被跳过，大文件请拆分。', '',
    '## 最小例子', '',
    '```',
    '爱莉希雅/',
    '├─ README.md            「爱莉希雅官方文本；来源：游戏内对话、官网、官方社区。」',
    '├─ 01_对话/',
    '│   ├─ 主线第31章.txt',
    '│   └─ 往世乐土对话.json',
    '├─ 02_设定/',
    '│   ├─ 角色档案.md',
    '│   └─ 官方公告.jsonl',
    '└─ 03_其他/',
    '    └─ 官方视频简介.txt',
    '```', '',
    '## 识别规则（程序实际怎么判断）', '',
    '- 根目录下出现 **规范分类文件夹**（`01_对话` / `02_设定` / `03_其他`，裸名 `对话` / `设定` / `其他` 也认），或旧版编号目录（`01_game_dialogue` / `02_game_character` / `03_game_lore` / `04_official_site` / `05_miyoushe_official` / `06_bilibili_official` / `07_youtube_official_jp`），或其它能按名字归类的分类文件夹（剧情、角色、背景、资讯、公告、视频、社区、帖子、记忆…），或根目录有说明性质的 `README.md`，或存在 `.courtyard-forge/manifest.json` → 判定为 **规范目录**，可直接导入。',
    '- 以上都没有 → 判定为 **未按规范整理**：可点「整理成规范目录」自动复制成上面的结构（原文件不动），或把开关拨到左边「散装目录」直接导入。',
    '- 不想分类？切成 **散装目录**：整个文件夹（含所有子文件夹）里的文本文件都会被递归读取、全部导入，不需要任何结构。根目录的 README.md 仍视为说明跳过。', '',
    '## 不要做的事', '',
    '- 不需要写 manifest / 索引 json / 元数据表 / 编号脚本，不需要按文件逐个命名。',
    '- 不要把原始文本改写成摘要或同人二创；保留原始官方措辞和来源文件名即可。',
    '- 不要把非文本大文件（图片、音频、视频、压缩包、可执行文件）混进来。', '',
  ].join('\n')
}
