/**
 * 极速直读模块（最省最快路线）—— 不依赖旧的分块 → 归并 → 终审流水线。
 *
 * 思路：
 *   · 背景故事（story）：把已清洗的完整剧情对话（dataset/01_game_dialogue_md，605 场，约 54 万字符）
 *     一次性放进 1M 上下文的模型里直读，单次调用成稿（约 32 万 tokens，费用不到 $0.1）。
 *   · 原作对话语言模式（dialogue）/ 角色深度设计（depth）/ 角色信息（profile）：
 *     按 篇章 / 英桀分组 / 对话伙伴 分层抽样 12–20% 的代表性场景（带场景编号），各单次调用成稿。
 *   · 每个区块 1 次模型调用，不做分块归并、不做质量终审；引用改用「[场景 Sxxxx]」编号。
 *
 * 本模块只负责：解析对话 Markdown → 分层抽样 → 组装直读提示词。任务如何跑、怎么存结果由 engine.js 负责。
 */
import fs from 'node:fs'
import path from 'node:path'
import { isDir, bindTargetText, targetFocusText, normalizeAliasList } from './util.js'

export const FAST_TUNING = {
  dialogueBudget: 120000,   // 对话语言模式抽样字符预算
  depthBudget: 90000,       // 角色深度设计抽样字符预算
  profileBudget: 60000,     // 角色信息提炼（仅在极速重跑 profile 时用）
  storyMaxChars: 900000,    // 背景故事整本直读上限（605 场约 54 万）
  outputTokens: { profile: 10000, dialogue: 20000, story: 18000, depth: 16000, custom: 12000 },
  system: '你是严谨的角色资料研究员与原作文本分析助手。只输出结果，不输出思考过程。',
}

const ELYSIA_RE = /^(爱莉希雅|爱莉|Elysia)$/

function normalizeTitle(s) {
  return String(s || '').replace(/\.md$/i, '').replace(/^\d{2}_/, '').trim()
}

function measureScene(s) {
  const text = s.lines.join('\n').trim()
  s.text = text
  s.chars = text.length
  let ely = 0, elyChars = 0
  const spk = new Map(), others = {}
  for (const line of s.lines) {
    const t = line.trim()
    if (!t) continue
    const m = t.match(/^([^\s：:]{1,16})：(.*)$/)
    if (!m) continue
    const name = m[1], body = m[2]
    if (name === '选项' || name === 'CG') continue
    const cur = spk.get(name) || { lines: 0, chars: 0 }
    cur.lines++; cur.chars += body.length
    spk.set(name, cur)
    if (ELYSIA_RE.test(name)) { ely++; elyChars += body.length }
    else others[name] = (others[name] || 0) + 1
  }
  s.elysiaLines = ely
  s.elysiaChars = elyChars
  s.elysiaMentions = (text.match(/爱莉希雅|妖精爱莉/g) || []).length
  s.speakerStats = spk
  s.speakers = [...spk.keys()]
  s.speakerCount = spk.size
  s.partner = Object.entries(others).sort((a, b) => b[1] - a[1])[0]?.[0] || '（独白 / 旁白）'
}

/** 通用（不写死角色名）的目标角色场景统计：台词行数/台词字数（说话人精确匹配，含全部别名）与正文出现次数（含全部别名）。 */
export function targetStatsFor(s, target, aliases = []) {
  const name = String(target || '').trim()
  if (!name || !s) return { lines: 0, chars: 0, mentions: 0 }
  const names = [name, ...normalizeAliasList(name, aliases)]
  let lines = 0, chars = 0, mentions = 0
  for (const nm of names) {
    const hit = (s.speakerStats && s.speakerStats.get(nm)) || { lines: 0, chars: 0 }
    lines += hit.lines || 0
    chars += hit.chars || 0
    mentions += String(s.text || '').split(nm).length - 1
  }
  return { lines, chars, mentions }
}

/** 目标角色之外台词最多的说话人（抽样时用于鼓励覆盖不同的对话伙伴）。 */
function partnerFor(s, target, aliases = []) {
  const self = new Set([String(target || '').trim(), ...normalizeAliasList(target, aliases)].map((x) => x.toLowerCase()))
  let best = '', bestN = 0
  const m = s.speakerStats || new Map()
  for (const [name, v] of m) {
    if (self.has(String(name || '').trim().toLowerCase())) continue
    if (v.lines > bestN) { bestN = v.lines; best = name }
  }
  return best || '（独白 / 旁白）'
}

/**
 * 解析 dataset/01_game_dialogue_md 下 14 个对话 Markdown：返回按剧情顺序（文件名顺序，文件内场景顺序）排列的场景数组。
 * 返回项：{id:'S0001', index, file, fileTitle, group, sceneNo, lines, text, chars, elysiaLines, elysiaChars,
 *         elysiaMentions, speakers, speakerCount, partner}
 */
export function parseDialogueScenes(datasetDir) {
  const dir = path.join(datasetDir, '01_game_dialogue_md')
  if (!isDir(dir)) return []
  const files = fs.readdirSync(dir).filter(f => /\.md$/i.test(f) && !/^(00_|99_)/.test(f)).sort()
  const scenes = []
  for (const file of files) {
    let raw = ''
    try { raw = fs.readFileSync(path.join(dir, file), 'utf8') } catch { continue }
    raw = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    const lines = raw.split('\n')
    let title = ''
    let group = ''
    let cur = null
    const flush = () => {
      if (!cur) return
      const hasContent = cur.lines.some(l => l.trim())
      if (hasContent) scenes.push(cur)
      cur = null
    }
    for (const line of lines) {
      const s = line.trim()
      if (!s) { if (cur) cur.lines.push(''); continue }
      if (!title) { title = s; continue }
      const g = s.match(/^【(.+?)】$/)
      if (g) { flush(); group = g[1]; continue }
      const sc = s.match(/^场景\s*(\d+)\s*$/)
      if (sc) {
        flush()
        cur = { file, fileTitle: normalizeTitle(title), group: group || normalizeTitle(title), sceneNo: Number(sc[1]), rawGroup: group, lines: [] }
        continue
      }
      if (cur) cur.lines.push(line)
    }
    flush()
  }
  scenes.forEach((s, i) => { s.index = i + 1; s.id = 'S' + String(i + 1).padStart(4, '0'); measureScene(s) })
  return scenes
}

function sceneScore(s, kind, st) {
  let v = st.lines * 10 + Math.min(st.chars, 1500) / 20 + Math.min(s.speakerCount, 7) * 6 + Math.min(s.chars, 3200) / 120
  if (kind === 'depth') {
    const drama = (s.text.match(/[！？]|不要|为什么|对不起|谢谢|害怕|死|告别|约定|喜欢|爱|哭|笑|再见|永远|忘记|记住|秘密|愿望|相信|回来|答应/g) || []).length
    v += Math.min(drama, 45) * 3 + (s.speakerCount > 1 ? 16 : 0) + Math.min(st.mentions, 10)
  }
  if (kind === 'profile') v += Math.min(s.chars, 4000) / 60 + (st.lines > 0 ? 8 : 0)
  if (kind === 'dialogue') v += Math.min(st.lines, 25) * 2
  return v
}

/**
 * 分层抽样：以「篇章 :: 分组（ER 的 13 英桀，主线 / 活动按文件）」为层，按原始字符量分配配额；
 * 层内先照顾不同的对话伙伴、再按场景得分（爱莉希雅台词量、内容长度、情绪词等）挑选；最后按剧情顺序输出。
 */
export function pickFastScenes(scenes, kind = 'dialogue', budget = FAST_TUNING.dialogueBudget, target = '', aliases = []) {
  const name = String(target || '').trim()
  const aliasList = normalizeAliasList(name, aliases)
  if (!name) return { picked: [], chars: 0, pool: 0, groups: 0, totalGroups: 0, budget, totalChars: 0, target: '', aliases: [] }
  const statOf = new Map(); for (const s of scenes) statOf.set(s.id, targetStatsFor(s, name, aliasList))
  const pool = scenes.filter((s) => {
    const st = statOf.get(s.id)
    return kind === 'dialogue' ? st.lines > 0 : (st.lines > 0 || st.mentions > 0)
  })
  if (!pool.length) return { picked: [], chars: 0, pool: 0, groups: 0, totalGroups: 0, budget, totalChars: 0, target: name, aliases: aliasList }
  const partnerOf = new Map(); for (const s of pool) partnerOf.set(s.id, partnerFor(s, name, aliasList))
  const groups = new Map()
  for (const s of pool) {
    const key = s.file + ' :: ' + s.group
    let g = groups.get(key)
    if (!g) { g = { key, scenes: [], chars: 0, sumScore: 0 }; groups.set(key, g) }
    g.scenes.push(s); g.chars += s.chars; g.sumScore += sceneScore(s, kind, statOf.get(s.id))
  }
  const totalPoolChars = [...groups.values()].reduce((a, g) => a + g.chars, 0)
  const quota = new Map()
  for (const g of groups.values()) {
    const avgLen = Math.max(400, g.chars / g.scenes.length)
    quota.set(g.key, Math.max(1, Math.round((budget * (g.chars / totalPoolChars)) / avgLen)))
  }
  const picked = []
  const chosenIds = new Set()
  const partnerSeen = new Map()
  let chars = 0
  let progress = true
  while (progress) {
    progress = false
    for (const g of groups.values()) {
      const got = picked.filter(s => (s.file + ' :: ' + s.group) === g.key).length
      if (got >= quota.get(g.key)) continue
      let best = null, bestScore = -Infinity
      for (const s of g.scenes) {
        if (chosenIds.has(s.id)) continue
        if (chars + s.chars > budget * 1.08) continue
        const partner = partnerOf.get(s.id) || s.partner
        const pKey = g.key + ' :: ' + partner
        const bonus = partnerSeen.get(pKey) ? 0 : 22
        const sc = sceneScore(s, kind, statOf.get(s.id)) + bonus
        if (sc > bestScore) { bestScore = sc; best = s }
      }
      if (!best) continue
      picked.push(best); chosenIds.add(best.id); chars += best.chars
      const pKey = g.key + ' :: ' + (partnerOf.get(best.id) || best.partner)
      partnerSeen.set(pKey, (partnerSeen.get(pKey) || 0) + 1)
      progress = true
    }
  }
  picked.sort((a, b) => a.index - b.index)
  return { picked, chars, pool: pool.length, groups: groups.size, totalGroups: groups.size, budget, totalChars: totalPoolChars, target: name, aliases: aliasList }
}

function pointsText(b) {
  return (b.points || []).map((p, i) => `${i + 1}. ${p}`).join('\n')
}

const FAST_SPECIAL = {
  profile: '本区块只依据输入材料提炼角色事实；技术字段、资源路径、压缩标记与代码不是人物设定。任何未提及的设定写“未知”，不得用常见设定补齐；同一事实跨场出现可合并，但保留各自场景编号。',
  dialogue: '本区块基于代表性抽样场景来归纳。先按「场景类型 + 情绪状态」和「对话对象关系」分组列出代表性原文采样（标注场景编号），再提炼语言规范与语言深度指导，最后才写最终总结；不要用泛泛的形容词替代原文证据。',
  story: '本区块按时间或剧情逻辑顺序提炼（先说明采用哪一种及理由）。区分原文明示、归纳与推断；不同版本线、翻译差异、同名角色不得擅自合并。最后才写本场剧情内容。',
  depth: '本区块按相似情景聚类，每条必须同时包含外显表现与内隐深层逻辑；不要用泛泛的性格形容词，要写清触发条件、行为选择与表现张力，并尽量引用场景编号。',
}

/**
 * 组装极速直读提示词。
 * @param {object} block   区块对象 {id,name,desc,points}
 * @param {Array}  scenes  本次要直读的场景（story 为全集；其他为抽样）
 * @param {object} opts    { whole:boolean, kind:string, note:string }
 * @returns {{system:string,user:string,whole:boolean,kind:string,scenes:number,chars:number}}
 */
export function buildFastPrompt(block, scenes, opts = {}) {
  const kind = opts.kind || block.id
  const whole = !!opts.whole
  const target = String(opts.targetChar || '').trim()
  const aliases = normalizeAliasList(target, opts.targetAliases || opts.aliases || [])
  const T = (s) => bindTargetText(s, target)
  const who = target ? `「${target}」` : '该角色'
  const stageText = whole
    ? `整本直读：下面按剧情顺序给出官方剧情对话全集（共 ${scenes.length} 场，来自数据集的洁净对话文本，已整理为“角色：台词”形式）。未分块，也没有第二遍归并或终审——请通读全部内容后，只围绕${who}一次性直接给出该区块的最终提炼结果。`
    : `代表性抽样：下面是从全量剧情中分层抽样得到的 ${scenes.length} 场代表性场景（按剧情顺序排列，每场的场景编号在本次输入内唯一），用于替代逐块通读。请只围绕${who}完成该区块的全部要求（采样 → 分组提炼 → 最终总结）。样本里没有提供的剧情不得编造或臆测为事实；若某项在原作中确有但你手上的样本未涉及，写“样本未覆盖”。`
  const listText = scenes.map((s) => {
    const label = `${s.fileTitle}${s.group && s.group !== s.fileTitle ? ' · ' + s.group : ''} · 场景 ${s.sceneNo}`
    return `◆ [场景 ${s.id}]（${label}）\n${s.text}`
  }).join('\n\n')
  const special = T(FAST_SPECIAL[kind] || block.desc || '')
  const header = [
    '你是严谨的角色资料研究员与原作文本分析助手。任务区块：' + block.name,
    '',
    ...(target ? [targetFocusText(target, aliases), ''] : []),
    '【总指令】',
    T(block.desc || ''),
    '',
    '【必须逐项覆盖】',
    T(pointsText(block)),
    '',
    '【本阶段】' + stageText,
    '【本区块特别要求】',
    special,
    '',
    '【输入格式】每场以「◆ [场景 Sxxxx]（篇章 · 分组 · 场景 序号）」开头，其后是对话与旁白：「角色：台词」为角色台词，无角色名的行是旁白，「选项：」为玩家选项，「CG：」为画面说明。',
    '【硬性质量约束（极速版）】',
    '1. 只依据输入材料作答；每条重要结论必须用输入中标注的场景编号引用（例：[场景 S0123]），并写出来源篇章名。',
    '2. 明确区分原文明示、跨资料归纳与推断，并标注置信度（高 / 中 / 低）。',
    '3. 同名角色、时间线差异、版本差异、翻译差异不得擅自合并。',
    '4. 互相矛盾的材料须并列呈现并说明矛盾在哪里。',
    '5. 不要编造原文没有的事件、台词、关系或数据；没有信息的项写“未知 / 未提及”。',
    '6. 不要输出代码、JSON 结构或与任务无关的说明；最终用清晰、结构化的 Markdown。',
    '7. 请直接输出最终结果，不要输出思考过程；不要复述整篇输入。',
    ...(target ? [`8. 唯一提炼对象是 ${target}：其他角色的设定、经历、能力、台词只能作为「对 ${target} 的关系/态度/影响」的证据并写明归属，绝不能写成 ${target} 本人的；与 ${target} 无关的他人内容直接省略。不写任何与 ${target} 无关的他人档案。`] : []),
    '',
    '【输入原文】',
  ].join('\n')
  const user = header + '\n' + listText
  return { system: FAST_TUNING.system, user, whole, kind, scenes: scenes.length, chars: listText.length }
}
