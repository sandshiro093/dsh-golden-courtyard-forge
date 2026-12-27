/**
 * 分卷全读 · 对话 Markdown 自动整理
 *
 * 分卷全读（volume）与极速直读（fast）读取的都不是原始 JSONL，而是
 * `<数据集>/01_game_dialogue_md/*.md`：每场以 `场景 N` 开头、每行 `说话人：正文`。
 * 本模块把数据集里的对话/台词/语音/短信等文本**在本地**整理成这种 Markdown（不调用任何模型），
 * 输出到独立目录（如 `<home>/volume_ready`），原始数据集一个字节都不改。
 * 若数据集中本来就带有规范目录（例如 `cyrene_database/dataset/昔涟_官方文本/01_对话`），
 * 自动选中那个规范子目录作为整理来源（避免把原始解包数据/备份副本一起灌进分卷）。
 *
 * 只做格式整理：清理游戏内联样式标签、压缩换行与空白、给无说话人的行补 `旁白：`；
 * 不摘要、不改写、不翻译原文。
 */
import fs from 'node:fs'
import path from 'node:path'
import { ensureDir, exists, isDir, readText, writeJson, writeText, walkFiles, rel, nowIso, fmtBytes, pad2, safeFileStem, shortId, TEXT_EXT } from './util.js'
import { categoryFromRelPath, categoryFromDirName, categoryForFile } from './scan.js'
import { parseDialogueScenes } from './fast.js'

export const DIALOGUE_MD_DIRNAME = '01_game_dialogue_md'
const DEST_DIR = {
  dialogue: '01_对话',
  character: '02_设定', lore: '02_设定', news: '02_设定',
  social: '03_其他', video: '03_其他', other: '03_其他',
}
const MAX_DIALOGUE_FILE_BYTES = 48 * 1024 * 1024

/* ------------------------------ 文本清理 ------------------------------ */

/** 去游戏内联样式标签（<color=…>、<s>、<br> 等）、反转义常见实体、压缩所有空白为单空格 */
export function cleanDialogueText(input) {
  return String(input ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]{1,120}>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 说话人：不能含冒号/空白/换行（分卷读数按 `^([^\s：:]{1,16})：(.*)$` 识别说话人） */
function cleanSpeakerName(input) {
  return String(input ?? '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/[:：]/g, '')
    .replace(/[\s\u3000]+/g, '')
    .trim()
}

function cleanGroupName(input) {
  return String(input ?? '')
    .replace(/[\r\n\u0000-\u001f]+/g, ' ')
    .replace(/[【】]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90) || '未分组'
}

function speakerLine(label, text) {
  const body = cleanDialogueText(text)
  if (!body) return ''
  const name = cleanSpeakerName(label) || '旁白'
  return `${name}：${body}`
}

/** 把完整台词行切成场景：控制每场的行数与字符数，短记录不会被拆成几百个微场景 */
function toScenes(group, lines, { maxLines = 30, maxChars = 1200 } = {}) {
  const out = []
  let cur = [], chars = 0
  const flush = () => {
    if (cur.length) out.push({ group: cleanGroupName(group), lines: cur })
    cur = []; chars = 0
  }
  for (const line of lines) {
    if (!line) continue
    if (cur.length && (cur.length >= maxLines || chars + line.length > maxChars)) flush()
    cur.push(line); chars += line.length + 1
  }
  flush()
  return out
}

const textKeys = ['text', 'content', 'sentence', 'message', 'utterance', 'dialogue_text', 'body']
const speakerKeys = ['speaker_label', 'speaker_name', 'speaker', 'character_name', 'char_name', 'sender_name', 'role', 'name']

function pickText(rec) {
  if (!rec || typeof rec !== 'object') return ''
  for (const k of textKeys) {
    const v = rec[k]
    if (typeof v === 'string' && v.trim()) return v
  }
  return ''
}

function pickSpeaker(rec) {
  if (!rec || typeof rec !== 'object') return ''
  for (const k of speakerKeys) {
    const v = rec[k]
    if (typeof v === 'string' && v.trim()) return v
  }
  return ''
}

function dialogueArray(rec) {
  if (!rec || typeof rec !== 'object') return null
  for (const k of ['dialogues', 'dialogue', 'dialogue_list', 'messages', 'lines']) {
    const v = rec[k]
    if (Array.isArray(v) && v.some(x => x && typeof x === 'object')) return v
  }
  return null
}

/* ------------------------------ 解析源文件 ------------------------------ */

function parseJsonLike(raw, ext, stem) {
  const t = raw.replace(/^\uFEFF/, '').trim()
  if (!t) return null
  if (ext === '.json') {
    try {
      const j = JSON.parse(t)
      if (Array.isArray(j)) return j.filter(x => x && typeof x === 'object')
      if (j && typeof j === 'object') {
        for (const k of ['records', 'data', 'dialogues', 'items', 'messages']) {
          if (Array.isArray(j[k]) && j[k].some(x => x && typeof x === 'object')) return j[k].filter(x => x && typeof x === 'object')
        }
        return [j]
      }
    } catch { /* 当作普通文本 */ }
    return null
  }
  if (ext === '.jsonl' || ext === '.ndjson') {
    const lines = t.split(/\r?\n/).filter(l => l.trim())
    if (!lines.length) return null
    const arr = []; let ok = 0
    for (const line of lines) {
      try { const v = JSON.parse(line); if (v && typeof v === 'object') { arr.push(v); ok++ } } catch { /* 非 JSON 行 */ }
    }
    return ok && ok / lines.length > 0.5 ? arr : null
  }
  if (ext === '.txt' || ext === '.md') {
    // 有些用户把 JSONL 存成 .txt：整段都是 JSON 对象行时也识别
    if (/^\s*\{.*\}\s*$/m.test(t.slice(0, 500))) {
      return parseJsonLike(t, '.jsonl', stem)
    }
  }
  return null
}

function baseStem(p) { return path.basename(String(p || '')).replace(/\.[^.]+$/, '') }

/* ------------------------------ 各类结构 → 场景 ------------------------------ */

function convertDialogueGroups(records, meta) {
  const isMain = records.some(r => r.main_mission_name || r.main_mission_id != null)
  const isCtx = !isMain && records.some(r => r.context_group_id != null)
  const scenes = []
  records.forEach((rec, i) => {
    const arr = dialogueArray(rec)
    if (!arr) return
    let group
    if (isMain) group = rec.main_mission_name || ('主线任务 ' + (rec.main_mission_id ?? (i + 1)))
    else if (isCtx) group = `剧情组 ${rec.context_group_id ?? (i + 1)} · ${baseStem(rec.source_file) || '官方剧情配置'}`
    else {
      group = rec.title || rec.name || rec.scene_name || rec.chapter_name || rec.source_file || rec.main_mission_name || rec.context_group_id || rec.scene_id || rec.group || `第 ${i + 1} 组`
      if (typeof group === 'object') group = JSON.stringify(group)
    }
    const lines = []
    for (const d of arr) {
      if (!d || typeof d !== 'object') continue
      let sp = pickSpeaker(d)
      const tx = pickText(d)
      if (!tx) continue
      // 官方数据里空说话人 = 旁白/无署名行
      const line = speakerLine(sp || '旁白', tx)
      if (line) lines.push(line)
    }
    if (!lines.length) return
    scenes.push(...toScenes(group, lines, { maxLines: isMain ? 60 : 30, maxChars: isMain ? 3200 : 1400 }))
  })
  if (!scenes.length) return null
  const priority = isMain ? 10 : (isCtx ? 20 : 70)
  const title = isMain ? '主线任务对白 · 按任务分组' : (isCtx ? '官方剧情配置 · 分组上下文' : `${meta.stem} · 分组对话`)
  return { scenes, priority, title, format: isMain ? 'main-dialogues' : (isCtx ? 'context-dialogues' : 'grouped-dialogues') }
}

function smsSpeaker(rec) {
  const code = String(rec.sender_code ?? rec.sender_type ?? '').trim()
  const low = code.toLowerCase()
  if (rec.sender_label && typeof rec.sender_label === 'object') {
    // 形如 {"Hash": 2446171018929661000}：哈希不是可读名字，按发送方代码推断
    if (low === 'npc') return String(rec.contact_name || '对方')
    if (low === 'system') return '系统'
    if (low.startsWith('player')) return '主角/玩家选项'
    return String(rec.contact_name || '系统')
  }
  if (low === 'npc') return String(rec.contact_name || '对方')
  if (low === 'system') return '系统'
  if (low === 'player') return '主角/玩家选项'
  if (low === 'playerauto') return '主角/玩家选项'
  const lab = pickSpeaker(rec)
  if (lab) return lab
  if (typeof rec.sender_label === 'string' && rec.sender_label.trim()) return rec.sender_label
  return code || '系统'
}

function smsPlaceholder(rec, text) {
  if (text) return text
  const it = String(rec.item_type || rec.type || '').toLowerCase()
  if (it === 'sticker') return '［表情］'
  if (it === 'image' || it === 'img' || it === 'picture') return '［图片］'
  if (it === 'voice' || it === 'audio') return '［语音］'
  if (it === 'video') return '［视频］'
  return ''
}

function convertSms(records, meta) {
  // 只有手机短信记录才走这里（台词/语音记录也可能带 text，不能误当短信）
  const looksSms = records.some(r => r && r.sender_code != null && (r.contact_name != null || r.group_id != null || r.item_type != null))
  if (!looksSms) return null
  const groups = new Map()
  let order = 0
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue
    const label = rec.contact_name || rec.contact || '手机短信'
    const gid = rec.group_id ?? rec.conversation_id ?? rec.session_id ?? rec.section_id ?? 'default'
    const key = `${rec.contact_id ?? ''}::${gid}`
    if (!groups.has(key)) groups.set(key, { label: `${label} · 会话 ${gid}`, items: [] })
    const g = groups.get(key)
    const text = smsPlaceholder(rec, pickText(rec))
    if (!text) continue
    const line = speakerLine(smsSpeaker(rec), text)
    if (!line) continue
    const ord = rec.traversal_order ?? rec.order ?? rec.sort ?? rec.message_id ?? null
    g.items.push({ line, ord: ord != null && Number.isFinite(Number(ord)) ? Number(ord) : (order++ + 1e12), i: order++ })
  }
  const scenes = []
  for (const g of groups.values()) {
    if (!g.items.length) continue
    const sorted = g.items.slice().sort((a, b) => (a.ord - b.ord) || (a.i - b.i))
    scenes.push(...toScenes(g.label, sorted.map(x => x.line), { maxLines: 36, maxChars: 1400 }))
  }
  if (!scenes.length) return null
  return { scenes, priority: 50, title: '手机短信 · 按会话分组', format: 'sms' }
}

function convertVoice(records, meta) {
  // 只有语音记录才走这里（手机短信等普通记录也有 text 字段，不能误当语音）
  // 语音独有 avatar_id（角色语音）或 speaker_avatar_id（其他角色语音）；普通台词记录也可能带 voice_id，不能只凭 voice_id 判断
  const looksVoice = records.some(r => r && (r.avatar_id != null || r.speaker_avatar_id != null))
  if (!looksVoice) return null
  const isOther = /其他角色|他人/.test(meta.stem)
  const m = meta.stem.match(/^(?:角色语音|语音)[_\-·]([^_·]+)/)
  const inferred = m ? m[1] : ''
  const lines = []
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue
    const tx = pickText(rec)
    if (!tx) continue
    const sp = pickSpeaker(rec) || (isOther ? '旁白' : inferred || '旁白')
    const line = speakerLine(sp, tx)
    if (line) lines.push(line)
  }
  if (!lines.length) return null
  const scenes = toScenes(isOther ? '其他角色语音 · 提及关键词候选' : '角色语音 · 按原文顺序', lines, { maxLines: 12, maxChars: 900 })
  if (!scenes.length) return null
  return { scenes, priority: isOther ? 45 : 40, title: isOther ? '其他角色语音 · 提及关键词候选' : '角色语音', format: 'voice' }
}

function convertUtterances(records, meta) {
  const isKeyword = records.some(r => r && Array.isArray(r.matched_keywords))
  const isTagHit = records.some(r => r && r.speaker_group != null)
  const lines = []
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue
    const tx = pickText(rec)
    if (!tx) continue
    const sp = pickSpeaker(rec) || '旁白'
    const line = speakerLine(sp, tx)
    if (line) lines.push(line)
  }
  if (!lines.length) return null
  let title, priority, groupLabel
  if (isTagHit) { title = '角色对话 · 说话人标签命中（按原文顺序）'; priority = 30; groupLabel = '说话人标签命中 · 按原文顺序' }
  else if (isKeyword) { title = '他人台词 · 关键词召回候选'; priority = 60; groupLabel = '关键词召回 · 按原文顺序' }
  else { title = `${meta.stem} · 对话`; priority = 70; groupLabel = meta.stem }
  const scenes = toScenes(groupLabel, lines, { maxLines: 30, maxChars: 1100 })
  if (!scenes.length) return null
  return { scenes, priority, title, format: isTagHit ? 'speaker-hits' : (isKeyword ? 'keyword-candidates' : 'utterances') }
}

function convertPlainText(raw, meta) {
  const lines = []
  for (const rawLine of raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const t = rawLine.trim()
    if (!t) continue
    // 纯文本里的说话人写法：`名字：内容` / `名字: 内容`（名字不含空白；否则整行当旁白）
    const m = t.match(/^([^\s：:]{1,16})[：:]\s*(.+)$/)
    if (m) {
      const line = speakerLine(m[1], m[2])
      if (line) lines.push(line)
    } else {
      const body = cleanDialogueText(t.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, ''))
      if (body) lines.push(speakerLine('旁白', body))
    }
  }
  if (!lines.length) return null
  const scenes = toScenes(meta.stem, lines, { maxLines: 24, maxChars: 1100 })
  if (!scenes.length) return null
  return { scenes, priority: 70, title: meta.stem, format: 'plain-text' }
}

/** 读取一个对话源文件 → 场景（未编号）+ 优先级 / 标题 / 版式 */
export function convertDialogueSource(filePath, relPath) {
  const ext = path.extname(filePath).toLowerCase()
  const stem = safeFileStem(path.basename(filePath).replace(/\.[^.]+$/, ''), 60)
  let raw = ''
  try {
    const st = fs.statSync(filePath)
    if (!st.isFile()) return { error: '不是文件' }
    if (st.size > MAX_DIALOGUE_FILE_BYTES) return { error: `文件过大（${fmtBytes(st.size)}）` }
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (e) { return { error: String(e?.message ?? e) } }
  if (!raw.trim()) return { error: '文件为空' }
  const meta = { stem, relPath }
  const records = parseJsonLike(raw, ext, stem)
  let out = null
  if (records && records.length) {
    out = convertDialogueGroups(records, meta) || convertVoice(records, meta) || convertSms(records, meta) || convertUtterances(records, meta)
    if (!out) return { error: 'JSON/JSONL 里没有识别到对话文本字段（text/content/dialogues）' }
  } else {
    out = convertPlainText(raw, meta)
    if (!out) return { error: '没有可读取的对话文本' }
  }
  const lines = out.scenes.reduce((a, s) => a + s.lines.length, 0)
  const chars = out.scenes.reduce((a, s) => a + s.lines.reduce((b, l) => b + l.length, 0), 0)
  return { ...out, stem, relPath, source: relPath, records: records ? records.length : 0, lines, chars }
}

/** 场景 → 分卷全读解析器能读的 Markdown：首行标题；`【组】`；`场景 N`；每行 `说话人：正文` */
function serializeScenes(scenes, title) {
  let n = 0, lastGroup = null
  let md = cleanGroupName(title).replace(/^【|】$/g, '') || '对话整理' // 首行：标题
  // 标题只占首行：去掉 cleanGroupName 可能带来的空格不影响解析
  md += '\n\n'
  for (const s of scenes) {
    const g = cleanGroupName(s.group)
    if (g !== lastGroup) { md += `【${g}】\n`; lastGroup = g }
    n++
    md += `场景 ${n}\n` + s.lines.join('\n') + '\n\n'
  }
  return md
}

/* ------------------------------ 对外入口 ------------------------------ */

/**
 * 把 sourceDir 的对话文本整理成可分卷全读的 Markdown 目录。
 * 输出到独立的 targetDir（不能等于 sourceDir 或在其中）；只读取 sourceDir，不改原始文件。
 * @returns {{ok:boolean,error?:string,organizedDir?:string,dialogueDir?:string,sourceDir?:string,mdFiles?:string[],sourceFiles?:number,scenes?:number,chars?:number,copied?:number,skipped?:Array<{file:string,reason:string}>,manifest?:object}}
 */
export function organizeForVolume(sourceDirInput, targetDirInput, opts = {}) {
  const sourceDir = path.resolve(String(sourceDirInput || ''))
  const targetDir = path.resolve(String(targetDirInput || ''))
  if (!isDir(sourceDir)) return { ok: false, error: '数据集目录不存在：' + sourceDir }
  if (!targetDirInput) return { ok: false, error: '没有指定整理输出目录' }
  if (targetDir === sourceDir || targetDir.startsWith(sourceDir + path.sep)) return { ok: false, error: '整理输出目录不能是数据集目录本身或它的子目录：' + targetDir }
  if (sourceDir === path.parse(sourceDir).root) return { ok: false, error: '不能直接整理磁盘根目录' }

  let allFiles = []
  try { allFiles = walkFiles(sourceDir) } catch (e) { return { ok: false, error: '读取数据集目录失败：' + String(e?.message ?? e) } }
  if (!allFiles.length) return { ok: false, error: '数据集目录里没有文件：' + sourceDir }

  // 数据集里自带规范目录时，只整理那个规范子目录（避免原始解包数据、重复备份混进来）
  let workDir = sourceDir
  let sourceSubdir = ''
  {
    const names = new Set(['01_对话', '对话', '对话文本', '01_game_dialogue', '01_game_dialogue_md'])
    const roots = new Set()
    for (const f of allFiles) {
      const segs = rel(sourceDir, f).split('/').slice(0, -1)
      for (let i = 0; i < segs.length; i++) {
        if (!names.has(segs[i])) continue
        if (i <= 3) roots.add(segs.slice(0, i).join('/'))
        break
      }
    }
    const arr = [...roots].filter(Boolean).sort((a, b) => (a.split('/').length - b.split('/').length) || (a.length - b.length) || a.localeCompare(b, 'zh'))
    if (arr[0]) {
      const cand = path.join(sourceDir, ...arr[0].split('/'))
      if (isDir(cand)) { workDir = cand; sourceSubdir = arr[0] }
    }
  }
  const workFiles = workDir === sourceDir ? allFiles : walkFiles(workDir)

  const dialogueFiles = []
  const copyItems = []
  let skippedNonText = 0
  for (const f of workFiles.sort()) {
    const ext = path.extname(f).toLowerCase()
    if (!TEXT_EXT.has(ext)) { skippedNonText++; continue }
    const r = rel(workDir, f)
    // 根目录 README 是说明文件，不进入语料；整理目录会重新生成自己的 README
    if (!r.includes('/') && /^readme\.md$/i.test(r)) continue
    let cat = categoryFromRelPath(r)
    if (!cat) {
      const base = r.split('/').pop()
      if (/dialogue|dialog|对话|台词|剧情|剧本|script|scenes?|语音|话本|短信|sms/i.test(base)) cat = 'dialogue'
    }
    if (!cat) {
      // 只对纯文本/散装 JSONL 做内容特征识别；结构化 JSON 原始配置（如游戏解包数据）不凭字段名抓进来
      if (ext === '.txt' || ext === '.md') {
        let sample = ''
        try { sample = readText(f, 64 * 1024) } catch {}
        cat = categoryForFile(r, sample) || 'other'
      } else if (ext === '.json' || ext === '.jsonl' || ext === '.ndjson') {
        let sample = ''
        try { sample = readText(f, 8 * 1024) } catch {}
        if (/"(dialogues|dialogue)"\s*:\s*\[/.test(sample) || /"speaker_label"\s*:\s*"|"sender_code"\s*:\s*"|"matched_keywords"\s*:\s*\[/.test(sample)) cat = 'dialogue'
        else cat = 'other'
      } else cat = 'other'
    }
    if (cat === 'dialogue') dialogueFiles.push({ f, r })
    else copyItems.push({ f, r, cat })
  }
  if (!dialogueFiles.length) return { ok: false, error: '没有找到对话文本：请确认数据集的 01_对话 目录（或散装目录里的对话/台词/语音/短信文件）里有可读文本。' }

  const converted = []
  const skipped = []
  for (const { f, r } of dialogueFiles) {
    let conv
    try { conv = convertDialogueSource(f, r) } catch (e) { conv = { error: String(e?.message ?? e) } }
    if (conv.error || !conv.scenes || !conv.scenes.length) { skipped.push({ file: r, reason: conv.error || '没有整理出场景' }); continue }
    converted.push(conv)
  }
  if (!converted.length) return { ok: false, error: '识别到对话文件，但都没整理出场景：' + skipped.slice(0, 3).map(s => `${s.file}（${s.reason}）`).join('、') }
  converted.sort((a, b) => (a.priority - b.priority) || String(a.relPath).localeCompare(String(b.relPath), 'zh'))

  // 只清理本工具自己的输出目录；其他非空目录一律不动
  if (exists(targetDir)) {
    const owned = exists(path.join(targetDir, '.courtyard-forge', 'volume_manifest.json'))
    let entries = []
    try { entries = fs.readdirSync(targetDir) } catch {}
    if (!owned) {
      if (entries.length) return { ok: false, error: '整理输出目录已存在且不是本工具生成的：' + targetDir + '（请先把它移走）' }
    }
    try { fs.rmSync(targetDir, { recursive: true, force: true }) } catch (e) { return { ok: false, error: '无法清理旧的整理目录：' + String(e?.message ?? e) } }
  }
  ensureDir(targetDir)
  const mdRoot = path.join(targetDir, DIALOGUE_MD_DIRNAME)
  ensureDir(mdRoot)

  const usedNames = new Set()
  const mdFiles = []
  const manifestFiles = []
  for (let i = 0; i < converted.length; i++) {
    const c = converted[i]
    let outName = `${pad2(i + 1)}_${safeFileStem(c.stem, 60)}`
    if (usedNames.has(outName)) outName += '_' + shortId(c.relPath + ':' + i, 4)
    usedNames.add(outName)
    const file = outName + '.md'
    const md = serializeScenes(c.scenes, c.title)
    writeText(path.join(mdRoot, file), md)
    mdFiles.push(file)
    manifestFiles.push({ file, source: c.relPath, title: c.title, format: c.format, priority: c.priority, scenes: c.scenes.length, lines: c.lines, chars: c.chars })
  }

  // 非对话文本（设定、资料、其他）原样复制到规范目录，保留内容不改写
  const usedDest = new Set()
  const copiedFiles = []
  for (const c of copyItems) {
    if (!TEXT_EXT.has(path.extname(c.f).toLowerCase())) { skippedNonText++; continue }
    const destDir = DEST_DIR[c.cat] || '03_其他'
    let inner = c.r
    const segs = c.r.split('/')
    if (segs.length > 1 && categoryFromDirName(segs[0]) === c.cat) inner = segs.slice(1).join('/')
    let destRel = path.posix.join(destDir, inner)
    if (usedDest.has(destRel)) destRel = path.posix.join(destDir, c.r)
    if (usedDest.has(destRel)) destRel = path.posix.join(destDir, shortId(c.r + ':' + copiedFiles.length, 6) + '_' + path.posix.basename(c.r))
    usedDest.add(destRel)
    try {
      const destAbs = path.join(targetDir, ...destRel.split('/'))
      ensureDir(path.dirname(destAbs))
      fs.copyFileSync(c.f, destAbs)
      copiedFiles.push({ file: destRel, source: c.r, category: c.cat })
    } catch (e) { skipped.push({ file: c.r, reason: '复制失败：' + String(e?.message ?? e) }) }
  }

  // 用分卷全读真正的解析器校验一遍（保证产出的 Markdown 一定能被解析）
  let parsed = []
  try { parsed = parseDialogueScenes(targetDir) } catch (e) { parsed = [] }
  const totalChars = parsed.reduce((a, s) => a + s.chars, 0)
  const expected = converted.reduce((a, c) => a + c.scenes.length, 0)
  if (!parsed.length) return { ok: false, error: '整理出的 Markdown 没有被分卷解析器识别（内部错误），请把此目录内容反馈给开发者：' + mdRoot }

  const manifest = {
    tool: 'dsh-golden-courtyard-forge', kind: 'volume-ready-dialogue-md', format: 1,
    createdAt: nowIso(), sourceDir, organizedFrom: workDir, sourceSubdir: sourceSubdir || undefined, organizedDir: targetDir, dialogueDir: mdRoot,
    summary: { sources: dialogueFiles.length, mdFiles: mdFiles.length, scenes: parsed.length, expectedScenes: expected, chars: totalChars, copied: copiedFiles.length, skippedNonText, skippedDialogue: skipped.length },
    files: manifestFiles, copiedFiles, skipped: skipped.slice(0, 200),
  }
  writeJson(path.join(targetDir, '.courtyard-forge', 'volume_manifest.json'), manifest)
  writeJson(path.join(targetDir, '.courtyard-forge', 'manifest.json'), manifest)

  const lines = [
    '# 分卷全读 · 自动整理说明',
    '',
    `- 生成时间：${manifest.createdAt}`,
    `- 原始数据集目录：\`${sourceDir}\``,
    ...(sourceSubdir ? [`- 实际整理来源：数据集内的规范目录 \`${sourceSubdir}\`（只整理这个目录：其中的对话 + 设定/其他资料；原始解包数据与重复备份不参与，避免重复灌入分卷）。`] : []),
    '- 本目录由「黄金庭院工坊」自动生成（只做格式整理，不调用模型、不改写原文）；**原始数据集没有任何修改**。',
    `- 对话共整理为 **${mdFiles.length}** 个 Markdown 文件、**${parsed.length}** 场、约 **${totalChars}** 字符（${fmtBytes(Buffer.byteLength(parsed.map(s => s.text).join('\n')))} 文本）。`,
    `- 另外原样复制了 ${copiedFiles.length} 个非对话资料文件（设定 / 其他）到 02_设定、03_其他${skipped.length ? `；有 ${skipped.length} 个对话文件未整理（见下）` : ''}。`,
    '',
    '## 格式',
    '',
    '- 每个 `.md` 文件：第一行是篇名；`【分组】` 是场景组；`场景 N` 开始一场；每行 `说话人：正文`（无署名行标为 `旁白：`）。',
    '- 游戏内联样式标签（`<color=…>`、`<s>` 等）已去除，换行与多余空白已压缩；原文措辞未改。',
    '- 分卷全读运行时会按文件名顺序给所有场景编号 `[场景 S0001]` 起，并切成每卷 ≤ 48,000 字符的卷。场景顺序 = 本目录文件名顺序。',
    '- 如果更换了原始数据集目录或原始数据内容，请回到 ④ 运行页重新点「自动整理」（会重新生成本目录）。',
    '',
    '## 对话文件',
    '',
    '| Markdown 文件 | 原始来源 | 格式 | 场数 | 字符数 |',
    '|---|---|---|---:|---:|',
    ...manifestFiles.map(f => `| ${f.file} | ${f.source.replace(/\|/g, '\\|')} | ${f.format} | ${f.scenes} | ${f.chars} |`),
    '',
    ...(skipped.length ? ['## 未整理的对话文件', '', ...skipped.slice(0, 50).map(s => `- \`${s.file}\`：${s.reason}`), ''] : []),
    '## 用法',
    '',
    '回到网页 ④ 运行页，确认「提炼方式」选中「🧩 分卷全读（推荐）」，点「✦ 开始提炼」即可；无需手工切换数据集目录。',
    '',
  ]
  writeText(path.join(targetDir, 'README.md'), lines.join('\n'))

  return {
    ok: true, organizedDir: targetDir, dialogueDir: mdRoot, sourceDir, organizedFrom: workDir, sourceSubdir,
    mdFiles, sourceFiles: dialogueFiles.length, scenes: parsed.length, chars: totalChars,
    copied: copiedFiles.length, skipped, skippedNonText, manifest,
  }
}

/** 读取整理目录的清单（不是本工具生成的返回 null） */
export function readVolumeReadyManifest(dir) {
  try {
    const p = path.join(dir, '.courtyard-forge', 'volume_manifest.json')
    if (!exists(p)) return null
    const j = JSON.parse(fs.readFileSync(p, 'utf8'))
    return j && j.kind === 'volume-ready-dialogue-md' ? j : null
  } catch { return null }
}
