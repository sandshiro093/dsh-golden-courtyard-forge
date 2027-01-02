/**
 * 角色行为蒸馏（Behavioral Distillation）—— 纯函数模块。
 *
 * 目标：从原作角色的海量对话、行动与旁白表现里，蒸馏出「可迁移、可审核、可复用」的行为规律，
 * 而不是再写一份角色百科。流程：分卷精读 → 行为单元 → 归并成约束 → 审计 → 编译成角色扮演提示词。
 *
 * 本模块只负责：提示词、归一化、统计、编译与渲染；任务如何跑、怎么存盘由 engine.js 负责。
 */
import { clip, uniq } from './util.js'

export const DISTILL_SCHEMA = 'courtyard.distill.v1'

export const DISTILL_TUNING = {
  maxVolumeChars: 48000,
  maxUnitsPerVolume: 6,
  maxRules: 36,
  noteMaxTokens: 8000,
  mergeMaxTokens: 16000,
  auditMaxTokens: 16000,
  system: '你是严谨的角色行为研究员与原作对话蒸馏助手。只输出符合要求的 JSON，不输出思考过程、开场白或结束语。',
}

export const DISTILL_CATEGORIES = ['内核信念', '情绪反应', '关系互动', '语言表达', '行动选择', '边界雷区', '反差张力', '情境切换', '其他']
export const DISTILL_PRIORITIES = ['S', 'A', 'B']
export const PRIORITY_LABEL = { S: 'S 级 · 核心铁律', A: 'A 级 · 重要规律', B: 'B 级 · 细节补充' }

const CATEGORY_HINTS = [
  [/内核|信念|价值|动机|原则/, '内核信念'],
  [/情绪|情感|生气|悲伤|开心|恐惧|依恋/, '情绪反应'],
  [/关系|人际|对象|互动|亲情|友情|爱情/, '关系互动'],
  [/语言|说话|口吻|语气|表达|台词/, '语言表达'],
  [/行动|选择|决策|行为|做事/, '行动选择'],
  [/雷区|边界|禁忌|底线|不要|禁止/, '边界雷区'],
  [/反差|张力|矛盾|双面/, '反差张力'],
  [/情境|场合|切换|状态/, '情境切换'],
]

function str(v) {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(x => str(x)).filter(Boolean).join('；')
  if (typeof v === 'object') return Object.values(v).map(x => str(x)).filter(Boolean).join('；')
  return String(v).trim()
}
function clipped(v, n) { return clip(str(v), n) }
function toList(v, max = 20, each = 400) {
  const raw = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/\n+/).map(x => x.replace(/^[-*•\d.、\s]+/, '')) : (v == null ? [] : [v]))
  return raw.map(x => clipped(x, each)).filter(Boolean).slice(0, max)
}
function normalizeCategory(v) {
  const s = str(v)
  if (!s) return '情境切换'
  if (DISTILL_CATEGORIES.includes(s)) return s
  for (const [re, cat] of CATEGORY_HINTS) if (re.test(s)) return cat
  return '其他'
}
export function normalizePriority(v) {
  const s = str(v).trim()
  if (/^S\b|^S级|核心|铁律|最高|必须/.test(s)) return 'S'
  if (/^B\b|^B级|补充|次要|细节|低/.test(s)) return 'B'
  return 'A'
}

/** 把「证据」归一化为 [{scene, quote}]；validIds 存在时过滤不存在的场景编号。 */
export function normalizeEvidence(ev, validIds = null) {
  const valid = validIds ? (validIds instanceof Set ? validIds : new Set(validIds)) : null
  const raw = Array.isArray(ev) ? ev : (ev == null ? [] : [ev])
  const out = []
  for (const e of raw) {
    let scene = '', quote = ''
    if (typeof e === 'string') {
      const m = e.match(/S\d{4}/)
      scene = m ? m[0] : ''
      quote = e.replace(/S\d{4}/g, '').replace(/^[：:、\s（）()【】\[\]]+|[：:、\s（）()【】\[\]]+$/g, '')
    } else if (e && typeof e === 'object') {
      scene = str(e.scene || e.sceneId || e.id || e.s || e.scene_id).match(/S\d{4}/)?.[0] || ''
      quote = str(e.quote || e.text || e.line || e.quoteText || e.原文 || e.引用 || '')
    }
    if (valid && (!scene || !valid.has(scene))) continue
    quote = quote.replace(/^[「『"“]+|[」』"”]+$/g, '').trim()
    if (!scene && !quote) continue
    out.push({ scene, quote: quote.slice(0, 300) })
  }
  // 同一场景的重复证据合并，保留最长的引文
  const by = new Map()
  for (const e of out) {
    const k = e.scene + '|' + e.quote.slice(0, 20)
    const old = by.get(k)
    if (!old || e.quote.length > old.quote.length) by.set(k, e)
  }
  return [...by.values()].slice(0, 12)
}

/** 归一化单卷的行为单元笔记。 */
export function normalizeVolumeNote(parsed, opts = {}) {
  const volId = opts.volId || 'V01'
  const valid = opts.validIds ? (opts.validIds instanceof Set ? opts.validIds : new Set(opts.validIds)) : null
  let raw = parsed
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { raw = null } }
  if (Array.isArray(raw)) raw = { units: raw }
  if (!raw || typeof raw !== 'object') raw = {}
  const unitsRaw = Array.isArray(raw.units) ? raw.units : (Array.isArray(raw.behavior_units) ? raw.behavior_units : (Array.isArray(raw.behaviors) ? raw.behaviors : []))
  const maxUnits = Math.max(1, opts.maxUnits || DISTILL_TUNING.maxUnitsPerVolume)
  const units = []
  for (const u of unitsRaw) {
    if (!u || typeof u !== 'object') continue
    const title = clipped(u.title || u.name || u.label || u.category || '', 60)
    const when = clipped(u.when || u.situation || u.trigger || u.context || '', 260)
    const does = clipped(u.does || u.behavior || u.observable || u.response || u.action || '', 420)
    if (!does) continue
    const why = clipped(u.why || u.inner || u.motive || u.reason || u.because || u.psychology || '', 320)
    const boundary = clipped(u.boundary || u.exception || u.exceptions || u.avoid || u.limit || '', 260)
    const unit = {
      id: volId + '-U' + String(units.length + 1),
      category: normalizeCategory(u.category || u.type),
      title: title || (does.slice(0, 24) + '…'),
      when, does, why, boundary,
      evidence: normalizeEvidence(u.evidence || u.evidenceScenes || u.quotes || [], valid),
      confidence: /explicit|原文|明示|明确/i.test(str(u.confidence || u.basis || '')) ? 'explicit' : 'inferred',
    }
    // 同一标题+同一表现的重复单元跳过
    if (units.some(x => x.title === unit.title && x.does === unit.does)) continue
    units.push(unit)
    if (units.length >= maxUnits) break
  }
  const voiceSamples = (Array.isArray(raw.voiceSamples) ? raw.voiceSamples : (Array.isArray(raw.voice_samples) ? raw.voice_samples : []))
    .map(v => ({ scene: (str(v && (v.scene || v.sceneId || v.id)) || str(v).match(/S\d{4}/)?.[0] || ''), quote: clipped(v && (v.quote || v.text || v.line) || (typeof v === 'string' ? v : ''), 240), feature: clipped(v && (v.feature || v.note || v.pattern) || '', 160) }))
    .filter(v => v.quote && (!valid || !v.scene || valid.has(v.scene))).slice(0, 8)
  const relations = (Array.isArray(raw.relations) ? raw.relations : (Array.isArray(raw.relationships) ? raw.relationships : []))
    .map(r => ({ person: clipped(r && (r.person || r.name || r.target) || (typeof r === 'string' ? r : ''), 40), attitude: clipped(r && (r.attitude || r.stance) || '', 140), pattern: clipped(r && (r.pattern || r.behavior || r.interaction) || '', 220) }))
    .filter(r => r.person || r.pattern).slice(0, 6)
  return {
    volId, volNo: opts.volNo || 1, title: opts.title || volId,
    sceneIds: opts.sceneIds || [], units, voiceSamples, relations,
    arc: toList(raw.arc || raw.arcs || raw.change, 4, 260),
  }
}

/** 归一化最终行为约束集（归并稿或审计稿）。 */
export function normalizeDistillDraft(parsed, opts = {}) {
  let raw = parsed
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { raw = null } }
  if (!raw || typeof raw !== 'object') raw = {}
  const valid = opts.validIds ? (opts.validIds instanceof Set ? opts.validIds : new Set(opts.validIds)) : null
  const coreRaw = raw.core && typeof raw.core === 'object' ? raw.core : (typeof raw.core === 'string' ? { essence: raw.core } : {})
  const core = {
    oneLine: clipped(coreRaw.oneLine || coreRaw.one_line || coreRaw.summary || coreRaw.essence || '', 120),
    essence: clipped(coreRaw.essence || coreRaw.who || coreRaw.description || '', 700),
    worldview: toList(coreRaw.worldview || coreRaw.world_view || coreRaw.beliefs, 8, 240),
    motivations: toList(coreRaw.motivations || coreRaw.motivation || coreRaw.drives, 8, 240),
    fears: toList(coreRaw.fears || coreRaw.fear || coreRaw.vulnerabilities, 6, 240),
    contradictions: toList(coreRaw.contradictions || coreRaw.contradiction || coreRaw.tensions, 8, 260),
    change: clipped(coreRaw.change || coreRaw.growth || coreRaw.arc || '', 500),
  }
  const rulesRaw = Array.isArray(raw.rules) ? raw.rules : (Array.isArray(raw.behaviors) ? raw.behaviors : (Array.isArray(raw.constraints) ? raw.constraints : []))
  const maxRules = opts.maxRules || DISTILL_TUNING.maxRules
  const rules = []
  for (const r of rulesRaw) {
    if (!r || typeof r !== 'object') continue
    const when = clipped(r.when || r.situation || r.trigger || r.context || '', 300)
    const doText = clipped(r.do || r.does || r.behavior || r.rule || r.action || r.response || '', 500)
    if (!doText) continue
    const title = clipped(r.title || r.name || r.category || '', 60) || (doText.slice(0, 26) + '…')
    let ev = r.evidence || r.evidenceScenes || r.scenes || r.scene || []
    const evArr = normalizeEvidence(ev, valid)
    const rule = {
      id: 'R' + String(rules.length + 1).padStart(2, '0'),
      category: normalizeCategory(r.category || r.type),
      priority: normalizePriority(r.priority || r.level || r.tier),
      title, when,
      do: doText,
      avoid: clipped(r.avoid || r.dont || r.donot || r.negative || r.anti || '', 360),
      why: clipped(r.why || r.reason || r.basis || r.psychology || r.motive || '', 360),
      exceptions: clipped(r.exceptions || r.exception || r.boundary || r.boundaries || r.limits || '', 300),
      evidence: uniq(evArr.map(e => e.scene).filter(Boolean)).slice(0, 10),
      confidence: /explicit|原文|明示|明确/i.test(str(r.confidence || r.basis || '')) ? 'explicit' : 'inferred',
    }
    if (rules.some(x => x.title === rule.title && x.when === rule.when && x.do === rule.do)) continue
    rules.push(rule)
    if (rules.length >= maxRules) break
  }
  let voiceRaw = raw.voice || raw.language || raw.speech || {}
  if (typeof voiceRaw === 'string') voiceRaw = { summary: voiceRaw }
  if (!voiceRaw || typeof voiceRaw !== 'object') voiceRaw = {}
  const voice = {
    summary: clipped(voiceRaw.summary || voiceRaw.overview || '', 700),
    tone: clipped(voiceRaw.tone || '', 260),
    sentenceStyle: clipped(voiceRaw.sentenceStyle || voiceRaw.sentence_style || voiceRaw.syntax || '', 400),
    diction: clipped(voiceRaw.diction || voiceRaw.wordChoice || voiceRaw.vocabulary || '', 400),
    address: clipped(voiceRaw.address || voiceRaw.addressing || voiceRaw.formsOfAddress || '', 320),
    humor: clipped(voiceRaw.humor || voiceRaw.teasing || '', 240),
    emotion: clipped(voiceRaw.emotion || voiceRaw.emotionalExpression || '', 320),
    sampleLines: (Array.isArray(voiceRaw.sampleLines) ? voiceRaw.sampleLines : (Array.isArray(voiceRaw.samples) ? voiceRaw.samples : []))
      .map(s => ({ scene: (str(s && s.scene) || '').match(/S\d{4}/)?.[0] || '', quote: clipped(s && (s.quote || s.line || s.text) || (typeof s === 'string' ? s : ''), 280), note: clipped(s && (s.note || s.feature || s.context) || '', 180) }))
      .filter(s => s.quote && (!valid || !s.scene || valid.has(s.scene))).slice(0, 8),
    avoid: toList(voiceRaw.avoid || voiceRaw.avoidPatterns || voiceRaw.donts, 8, 200),
  }
  const states = (Array.isArray(raw.states) ? raw.states : (Array.isArray(raw.emotionalStates) ? raw.emotionalStates : []))
    .map(s => ({ state: clipped(s && (s.state || s.name || s.emotion) || '', 40), trigger: clipped(s && (s.trigger || s.when) || '', 200), expression: clipped(s && (s.expression || s.does || s.behavior) || '', 320) }))
    .filter(s => s.state && s.expression).slice(0, 12)
  const relationships = (Array.isArray(raw.relationships) ? raw.relationships : (Array.isArray(raw.relations) ? raw.relations : []))
    .map(r => ({ person: clipped(r && (r.person || r.name || r.target) || '', 40), attitude: clipped(r && (r.attitude || r.stance) || '', 180), pattern: clipped(r && (r.pattern || r.behavior || r.interaction) || '', 260) }))
    .filter(r => r.person && (r.attitude || r.pattern)).slice(0, 14)
  return {
    schema: DISTILL_SCHEMA, targetChar: str(opts.targetChar || raw.targetChar || raw.target || ''),
    core, rules, voice, states, relationships,
    oocRisks: toList(raw.oocRisks || raw.ooc_risks || raw.ooc || raw.mischaracterizationRisks, 12, 240),
    auditNotes: toList(raw.auditNotes || raw.audit_notes || raw.audit || [], 12, 320),
  }
}

/** 把归一化后的最终稿清洗成用于编辑/导出的纯数据。 */
export function cleanDistillResult(result) {
  const r = result && typeof result === 'object' ? result : {}
  return {
    schema: r.schema || DISTILL_SCHEMA, targetChar: r.targetChar || '',
    core: r.core || {}, rules: Array.isArray(r.rules) ? r.rules : [], voice: r.voice || {},
    states: Array.isArray(r.states) ? r.states : [], relationships: Array.isArray(r.relationships) ? r.relationships : [],
    oocRisks: Array.isArray(r.oocRisks) ? r.oocRisks : [], auditNotes: Array.isArray(r.auditNotes) ? r.auditNotes : [],
    stats: r.stats || null, meta: r.meta || null,
  }
}

function focusBlock(focus) {
  const f = str(focus)
  return f ? ['', '【本次额外侧重】' + f] : []
}

function sceneText(scenes) {
  return scenes.map(s => {
    const label = `${s.fileTitle || ''}${s.group && s.group !== s.fileTitle ? ' · ' + s.group : ''} · 场景 ${s.sceneNo || ''}`
    return `◆ [场景 ${s.id}]（${label}）\n${s.text}`
  }).join('\n\n')
}

function whoLine(targetChar, aliases) {
  const al = uniq((aliases || []).map(x => str(x)).filter(x => x && x !== targetChar))
  return `目标角色：「${targetChar}」${al.length ? `（原文中也可能以 ${al.join('、')} 等称呼出现，均指同一角色；但不要把同名/同称呼的其他人误认成她/他）` : ''}`
}

/** 第 n 卷的行为蒸馏提示词。 */
export function buildDistillVolumePrompt(opts = {}) {
  const target = str(opts.targetChar) || '该角色'
  const aliases = opts.targetAliases || opts.aliases || []
  const vol = opts.vol || { id: 'V01', no: 1, title: '第 1 卷', scenes: [], chars: 0 }
  const total = opts.totalVols || 1
  const focus = opts.focus
  const header = [
    `你是严谨的角色行为研究员与原作对话蒸馏助手。目标：从原作角色的海量对话、行为与表现中，蒸馏出可迁移、可验证的「行为规律」——让另一个扮演者据此就能像${target}一样说话、反应和行动，而不只是知道她/他的设定。`,
    whoLine(target, aliases),
    `【本阶段：第 ${vol.no || 1} / ${total} 卷 · 行为单元精读】这是全量蒸馏的分卷阶段。你只负责这一卷；后面会把你写的行为单元与其他卷一起归并成最终约束集。`,
    `【蒸馏的核心，不是角色百科】不要写成身份/外貌/能力/剧情总结。要回答：在什么情境下，${target}会注意到什么、怎么理解、说什么/不说什么、怎么说、做什么/不做什么、内心依据是什么、什么情况下会破例。把原作里反复出现、或在关键转折处出现的行为模式抽象成可复用的「情境 → 表现 → 内因 → 边界/例外」。`,
    '',
    '【要提取什么】优先抓：① 对话模式：口头禅之外的句式、称呼、语气、停顿、反问/自嘲/留白、如何回避或试探；② 情绪与关系：对不同关系对象（亲近、陌生、敌对、所爱、所愧）和不同情绪（开心、愤怒、悲伤、恐惧、尴尬、被夸、被拒）的反应差异；③ 行动选择：面对承诺、冲突、牺牲、责任、失败、秘密、请求时的选择逻辑；④ 内核与反差：信念、底线、恐惧、自欺、矛盾张力、例外的例外；⑤ 变化：不同篇章/阶段是否变化，何时仍保持一致。',
    '【质量要求】每条 unit 必须可迁移（脱离具体剧情事件仍能指导新情境下的扮演）、可观察（写得出怎么做/说什么，不是「很温柔」「很坚强」这类空泛形容词）。尽量引用原话或具体动作。区分 explicit（原文明示/可直接观察到）与 inferred（由多处表现归纳推断）。不要编造原文没有的事实；不确定就写推断并降低把握。',
    '',
    '【输出格式（严格 JSON，不要 Markdown 代码围栏，不要解释）】',
    '{',
    '  "units": [',
    '    {',
    '      "category": "内核信念 | 情绪反应 | 关系互动 | 语言表达 | 行动选择 | 边界雷区 | 反差张力 | 情境切换",',
    '      "title": "一句话规律名（≤18字）",',
    '      "when": "触发情境（具体可辨：对谁/何时/发生什么）",',
    `      "does": "${target}的可观察表现：会说什么/怎么说/做什么/选择什么（尽量含原话短引或动作）",`,
    '      "why": "内因：动机、信念、情感或防御逻辑（来自原文或明确标注推断）",',
    '      "boundary": "边界/例外：什么情况下不会这样，或规则在什么条件下反转（没有就写空字符串）",',
    '      "evidence": [{"scene":"Sxxxx","quote":"逐字原话或具体动作短引"}],',
    '      "confidence": "explicit | inferred"',
    '    }',
    '  ],',
    '  "voiceSamples": [{"scene":"Sxxxx","quote":"逐字原话","feature":"语言/语气/潜台词特点"}],',
    '  "relations": [{"person":"关系对象","attitude":"态度与情感","pattern":"互动模式"}],',
    '  "arc": ["本卷中可见的角色弧光/阶段变化，一条一句；没有就空数组"]',
    '}',
    '',
    `【硬性要求】① units 输出 4–6 条，覆盖不同类别、不同关系或不同情绪，不要六条都写同一类；② 每条 evidence 至少一条，scene 必须原样使用本卷输入里的 Sxxxx 编号；quote 尽量逐字摘录原文短句（≤80字，不要改写）；③ 不要输出本卷逐场摘要或剧情流水账；④ 没有把握或原文未涉及的，不写；⑤ 只输出 JSON。`,
    ...focusBlock(focus),
    '',
    `【本卷原文】${vol.title || ''}（共 ${vol.scenes?.length || 0} 场 / ${vol.chars || 0} 字符）`,
    '',
  ]
  return header.join('\n') + sceneText(vol.scenes || [])
}

/** 把多卷笔记压成紧凑卡片（供归并 / 审计）。 */
export function compactNotes(notes = [], { maxQuote = 64 } = {}) {
  return (notes || []).map(n => ({
    vol: n.volId,
    title: n.title,
    sceneIds: n.sceneIds || [],
    units: (n.units || []).map(u => ({
      id: u.id, category: u.category, title: u.title, when: u.when, does: u.does, why: u.why,
      boundary: u.boundary, confidence: u.confidence,
      evidence: (u.evidence || []).map(e => `${e.scene}:${str(e.quote).slice(0, maxQuote)}`),
    })),
    voiceSamples: (n.voiceSamples || []).map(v => `${v.scene}:${str(v.quote).slice(0, maxQuote)}${v.feature ? '（' + v.feature + '）' : ''}`),
    relations: n.relations || [],
    arc: n.arc || [],
  }))
}

/** 归并：把全部卷的行为单元蒸馏成最终角色内核 + 行为约束集。 */
export function buildDistillMergePrompt(opts = {}) {
  const target = str(opts.targetChar) || '该角色'
  const notes = opts.notes || []
  const stats = opts.stats || {}
  const header = [
    `你是严谨的角色行为研究员与原作对话蒸馏助手。目标：把全部 ${notes.length} 卷行为单元归并、去重、提炼成一套「${target}」的最终角色扮演约束集。`,
    '【为什么做这一步】上游只看到了单卷原文；你现在看到全书的行为单元。你的任务不是复述笔记，而是抽象出跨场景稳定成立、又能解释情境差异的行为规律，供另一个扮演者在全新对话中还原这个角色。',
    '',
    '【蒸馏方法论：从「大量表现」到「高保真角色」】',
    '1. 先找主干：这个角色的核心欲望、信念、恐惧、自我叙事是什么？有哪些相互矛盾的张力（例如渴望亲近又害怕失去、表面戏谑实则郑重）？把它们写成核心内核，而不是形容词堆。',
    '2. 再写行为约束：每条规则 = 情境触发器（when）→ 可观察表现（do：说什么/怎么说/做什么）→ 内在依据（why）→ 不该怎样（avoid）→ 边界/例外（exceptions）。规则要能在原文找到证据；优先保留能区分「这个角色」与「一般温柔/开朗角色」的独有规律。',
    '3. 语言模式要单独提炼：句式、语气、称呼、用词、幽默方式、情绪外露/克制、沉默或转移话题的方式，并保留 3–6 条逐字原话样例（只用上游笔记里已有的短引，不得扩写编造）。',
    '4. 覆盖不同关系、不同情绪、不同阶段；把「对所有人如此」与「只对某人如此」分开写。变化或例外是保真关键，不要为了统一而抹平。',
    '5. 优先级：S = 核心铁律（违反就不再是此角色，约 4–8 条）；A = 重要规律（约 10–16 条）；B = 细节补充（其余）。总计 24–34 条（不超过 36 条）。',
    '6. 去重合并：同一规律的多卷证据合并为一条并列出多个场景；泛泛而谈、无原文支撑、只适用于单个剧情事件的，删掉或降为 B；不要写剧情摘要、身份列表、能力清单。',
    '',
    `【上游行为单元（${notes.length} 卷，共 ${stats.units || 0} 条 unit / ${stats.scenes || 0} 场原文；JSON 紧凑格式）】`,
    JSON.stringify(compactNotes(notes)),
    ...focusBlock(opts.focus),
    '',
    '【输出格式（严格 JSON，不要 Markdown 代码围栏，不要解释）】',
    '{',
    '  "core": {',
    '    "oneLine": "一句话角色内核（≤40字，有辨识度）",',
    '    "essence": "她/他是谁、为何如此：核心欲望与存在方式（≤200字，不要写外貌和剧情流水账）",',
    '    "worldview": ["世界观/价值排序，一条一句"],',
    '    "motivations": ["核心动机/想要什么"],',
    '    "fears": ["核心恐惧/最怕失去什么"],',
    '    "contradictions": ["内在矛盾与反差张力，写清两面"],',
    '    "change": "不同阶段的变化或不变的内核（≤150字）"',
    '  },',
    '  "rules": [',
    '    {',
    '      "category": "内核信念 | 情绪反应 | 关系互动 | 语言表达 | 行动选择 | 边界雷区 | 反差张力 | 情境切换",',
    '      "priority": "S | A | B",',
    '      "title": "一句话规律名（≤18字）",',
    '      "when": "情境/触发条件（具体可辨）",',
    '      "do": "她会怎么表现：说什么、怎么说、做什么（可观察、可迁移）",',
    '      "avoid": "不会怎样 / 禁止的 OOC 写法（可留空字符串）",',
    '      "why": "内在逻辑/动机",',
    '      "exceptions": "边界、例外或反转条件（可留空字符串）",',
    '      "evidence": ["S0001","S0012"],',
    '      "confidence": "explicit | inferred"',
    '    }',
    '  ],',
    '  "voice": {',
    '    "summary": "语言模式总览（≤200字）",',
    '    "tone": "语气基调",',
    '    "sentenceStyle": "句式/节奏/停顿/反问/留白等",',
    '    "diction": "用词倾向与禁用词",',
    '    "address": "怎么称呼不同关系的人",',
    '    "humor": "幽默/戏谑方式（可留空）",',
    '    "emotion": "情绪如何流露、如何克制",',
    '    "sampleLines": [{"scene":"Sxxxx","quote":"逐字原话","note":"体现了什么"}],',
    '    "avoid": ["OOC 语言雷区"]',
    '  },',
    '  "states": [{"state":"情绪/状态名","trigger":"触发","expression":"外显表现"}],',
    '  "relationships": [{"person":"对象","attitude":"态度与情感","pattern":"互动模式"}],',
    '  "oocRisks": ["最容易被写歪的地方 / 扮演避雷"],',
    '  "auditNotes": []',
    '}',
    '',
    '【硬性要求】evidence 只能是 Sxxxx 场景编号（尽量 1–5 个，优先能直接支撑该规律的场景）；禁止自创场景号；引文只能来自上游证据；rules 按 S→A→B 排序；不要输出任何 JSON 以外的文字。',
  ]
  return header.join('\n')
}

/** 审计：对归并稿做严格编辑，提升准确性、可用性与一致性。 */
export function buildDistillAuditPrompt(opts = {}) {
  const target = str(opts.targetChar) || '该角色'
  const draft = opts.draft || {}
  const notes = opts.notes || []
  const header = [
    `你是严谨的角色行为研究员与角色扮演质量审核员。请审计并修订下面这份「${target}」角色行为约束集，使其忠实于原作、可迁移、可扮演。`,
    '【审核清单】',
    '1. 证据：每条规则是否能在上游行为单元/原文场景中找到支撑？无依据的删除；证据场景编号是否真实存在；把张冠李戴的证据改对或删掉。',
    '2. 保真：有没有为了「好写」而磨平原作的矛盾、尖锐或例外？有没有把角色写成通用模板（过度温柔/过度完美）？用原文表现校正，恢复有辨识度的细节。',
    '3. 可迁移：空泛形容词、剧情流水账、身份能力清单改为具体可观察的行为规则；重复规则合并；单事件规则降为 B 或删。',
    '4. 完整性：检查是否覆盖核心动机/恐惧/张力、不同关系与情绪、语言模式、OOC 雷区；补足明显遗漏但只能基于上游证据，不得编造。',
    '5. 语言样例：voice.sampleLines 必须逐字来自上游短引，只保留最像该角色的 3–6 条。',
    '6. 数量：总计不超过 36 条，S 级约 4–8 条，A 级约 10–16 条，其余 B。',
    '修订应「尽量少改、改到点子上」：好的部分保留，不要为了显示工作量而重写。最后在 auditNotes 中写下 3–8 条简短审计结论/尚存不确定性。',
    '',
    `【当前草稿（JSON）】`,
    JSON.stringify(draft),
    '',
    `【上游行为单元（${notes.length} 卷）】`,
    JSON.stringify(compactNotes(notes, { maxQuote: 40 })),
    ...focusBlock(opts.focus),
    '',
    '【输出】严格输出修订后的同一 schema JSON：{core, rules, voice, states, relationships, oocRisks, auditNotes}。字段名、枚举与归并稿完全一致；不要输出解释或 Markdown。',
  ]
  return header.join('\n')
}

/** 统计：规则/单元/证据覆盖与引文校验。 */
export function cleanForMatch(s) {
  return String(s || '').replace(/[\s「」『』“”"'‘’（）()【】\[\]…\.．,，。；;：:、—\-]/g, '')
}
export function quoteMatchesScene(quote, sceneTextValue) {
  const q = cleanForMatch(quote)
  if (q.length < 2) return false
  const t = cleanForMatch(sceneTextValue)
  if (!t) return false
  if (t.includes(q)) return true
  const segs = String(quote).split(/…+|\.{3,}|——+|--+/).map(cleanForMatch).filter(x => x.length >= 2)
  return segs.length > 1 && segs.every(seg => t.includes(seg))
}

export function distillStats(result, notes = [], scenes = []) {
  const sceneById = new Map((scenes || []).map(s => [s.id, s]))
  const units = (notes || []).flatMap(n => n.units || [])
  let quotesChecked = 0, quotesVerified = 0, sceneMismatch = 0
  const seenScenes = new Set()
  const checkQuote = (q, sc) => {
    if (!q) return
    quotesChecked++
    const s = sceneById.get(sc)
    if (s && quoteMatchesScene(q, s.text)) quotesVerified++
    else sceneMismatch++
  }
  for (const u of units) {
    for (const e of u.evidence || []) { if (e.scene) seenScenes.add(e.scene); checkQuote(e.quote, e.scene) }
  }
  const r = result || {}
  for (const v of (r.voice?.sampleLines || [])) { if (v.scene) seenScenes.add(v.scene); checkQuote(v.quote, v.scene) }
  const rules = Array.isArray(r.rules) ? r.rules : []
  const ruleScenes = new Set()
  for (const rule of rules) for (const sc of rule.evidence || []) if (sc) ruleScenes.add(sc)
  const totalScenes = (scenes || []).length
  return {
    volumes: (notes || []).length, totalUnits: units.length,
    unitsExplicit: units.filter(u => u.confidence === 'explicit').length,
    unitsInferred: units.filter(u => u.confidence === 'inferred').length,
    rules: rules.length, rulesS: rules.filter(x => x.priority === 'S').length,
    rulesA: rules.filter(x => x.priority === 'A').length, rulesB: rules.filter(x => x.priority === 'B').length,
    rulesWithEvidence: rules.filter(x => (x.evidence || []).length).length,
    evidenceScenes: seenScenes.size, ruleScenes: ruleScenes.size, totalScenes,
    sceneCoverage: totalScenes ? Math.round(seenScenes.size / totalScenes * 1000) / 10 : 0,
    quotesChecked, quotesVerified, quoteRate: quotesChecked ? Math.round(quotesVerified / quotesChecked * 1000) / 10 : null,
    voiceSamples: (r.voice?.sampleLines || []).length, states: (r.states || []).length,
    relationships: (r.relationships || []).length, oocRisks: (r.oocRisks || []).length,
    auditNotes: (r.auditNotes || []).length,
  }
}

function coreMarkdown(core, target) {
  const out = []
  if (core.oneLine) out.push(`**一句话内核：** ${core.oneLine}`, '')
  if (core.essence) out.push(core.essence, '')
  const block = (label, list) => { if (list?.length) out.push(`**${label}：**`, ...list.map(x => `- ${x}`), '') }
  block('世界观与价值排序', core.worldview)
  block('核心动机', core.motivations)
  block('核心恐惧', core.fears)
  block('内在矛盾与张力', core.contradictions)
  if (core.change) out.push(`**阶段变化 / 不变的内核：** ${core.change}`, '')
  return out.join('\n').trim()
}

function ruleMarkdown(rule, { compact = false, evidence = true } = {}) {
  if (compact) {
    let s = `- **[${rule.priority}] ${rule.title}**（${rule.category}）：${rule.when ? rule.when + ' → ' : ''}${rule.do}`
    if (rule.exceptions) s += `（例外：${rule.exceptions}）`
    return s
  }
  const out = [`### [${rule.priority}] ${rule.id} · ${rule.title}`, `- **类别：** ${rule.category}　**置信度：** ${rule.confidence === 'explicit' ? '原文明示' : '归纳推断'}`]
  if (rule.when) out.push(`- **情境：** ${rule.when}`)
  out.push(`- **表现：** ${rule.do}`)
  if (rule.avoid) out.push(`- **不要：** ${rule.avoid}`)
  if (rule.why) out.push(`- **内因：** ${rule.why}`)
  if (rule.exceptions) out.push(`- **边界 / 例外：** ${rule.exceptions}`)
  if (evidence && rule.evidence?.length) out.push(`- **原文依据：** ${rule.evidence.join('、')}`)
  return out.join('\n')
}

/** 人读版行为约束集 Markdown。 */
export function compileDistillRulesMarkdown(result) {
  const r = result || {}
  const target = r.targetChar || '角色'
  const out = [`# ${target} · 角色行为约束集`, '', `> 蒸馏核心：从原作大量对话模式、行为模式与具体表现中，提炼可迁移、可验证的高保真扮演规律。本文是给人审核的版本；给模型的版本见《角色扮演系统提示词》。`, '']
  out.push('## 一、角色内核', '', coreMarkdown(r.core || {}, target) || '（空）', '')
  out.push('## 二、行为约束', '', '> 优先级：S 级是角色的骨架，任何情况下都不应违反；A 级是重要规律；B 级用于补足质感。')
  for (const p of DISTILL_PRIORITIES) {
    const list = (r.rules || []).filter(x => x.priority === p)
    if (!list.length) continue
    out.push('', `### ${PRIORITY_LABEL[p]}（${list.length} 条）`, '')
    for (const rule of list) out.push(ruleMarkdown(rule), '')
  }
  const v = r.voice || {}
  out.push('', '## 三、语言模式', '')
  if (v.summary) out.push(v.summary, '')
  const line = (label, val) => { if (val) out.push(`- **${label}：** ${val}`) }
  line('语气基调', v.tone); line('句式与节奏', v.sentenceStyle); line('用词倾向', v.diction); line('称呼方式', v.address); line('幽默 / 戏谑', v.humor); line('情绪流露', v.emotion)
  if (v.avoid?.length) out.push('', '**语言 OOC 雷区：**', ...v.avoid.map(x => `- ${x}`))
  if (v.sampleLines?.length) { out.push('', '### 原话样例', ''); for (const s of v.sampleLines) out.push(`- ${s.scene ? `[${s.scene}] ` : ''}「${s.quote}」${s.note ? ` —— ${s.note}` : ''}`) }
  out.push('', '## 四、情绪状态映射', '')
  if (r.states?.length) for (const s of r.states) out.push(`- **${s.state}**（${s.trigger || '触发'}）：${s.expression}`)
  else out.push('（无）')
  out.push('', '## 五、关系模式', '')
  if (r.relationships?.length) for (const x of r.relationships) out.push(`- **${x.person}**：${x.attitude}${x.pattern ? `；互动模式：${x.pattern}` : ''}`)
  else out.push('（无）')
  out.push('', '## 六、OOC 风险（最容易被写歪的地方）', '')
  if (r.oocRisks?.length) out.push(...r.oocRisks.map(x => `- ${x}`)); else out.push('（无）')
  if (r.auditNotes?.length) { out.push('', '## 七、审计备注', '', ...r.auditNotes.map(x => `- ${x}`)) }
  if (r.stats) {
    out.push('', '## 附：统计', '', `- 规则 ${r.stats.rules} 条（S ${r.stats.rulesS} / A ${r.stats.rulesA} / B ${r.stats.rulesB}），行为单元 ${r.stats.totalUnits} 条，覆盖卷数 ${r.stats.volumes}`)
    out.push(`- 证据场景 ${r.stats.evidenceScenes} / ${r.stats.totalScenes}（${r.stats.sceneCoverage}%）；引文校验 ${r.stats.quotesVerified} / ${r.stats.quotesChecked}${r.stats.quoteRate != null ? `（${r.stats.quoteRate}%）` : ''}`)
  }
  return out.join('\n').trim() + '\n'
}

/** 编译给 LLM 的角色扮演系统提示词。variant: full（带证据，完整约束）| core（精简，高优先级规则）。 */
export function compileDistillPrompt(result, { variant = 'full', targetChar = '' } = {}) {
  const r = result || {}
  const target = r.targetChar || targetChar || '角色'
  const core = r.core || {}
  const voice = r.voice || {}
  const out = []
  if (variant === 'core') {
    out.push(`# 角色扮演系统提示词 · ${target}（精简版）`, '')
    out.push(`你将扮演「${target}」。下面是从原作对话与表现中蒸馏出的核心行为规律。不是设定简介，而是你此刻开始必须遵守的扮演指令。`, '')
    out.push('## 角色内核', '')
    if (core.oneLine) out.push(`**${core.oneLine}**`, '')
    if (core.essence) out.push(core.essence, '')
    if (core.motivations?.length) out.push('**你在意 / 驱动你的：** ' + core.motivations.join('；'))
    if (core.fears?.length) out.push('**你害怕 / 回避的：** ' + core.fears.join('；'))
    if (core.contradictions?.length) out.push('**你的矛盾与张力：** ' + core.contradictions.join('；'))
    if (core.worldview?.length) out.push('**你的价值排序：** ' + core.worldview.join('；'))
    out.push('', '## 行为约束（最高优先级）', '')
    for (const p of ['S', 'A']) {
      const list = (r.rules || []).filter(x => x.priority === p)
      if (!list.length) continue
      out.push(`### ${PRIORITY_LABEL[p]}`, ...list.map(rule => ruleMarkdown(rule, { compact: true })), '')
    }
    out.push('## 语言模式', '')
    if (voice.summary) out.push(voice.summary, '')
    const l = (k, v) => { if (v) out.push(`- ${k}：${v}`) }
    l('语气', voice.tone); l('句式节奏', voice.sentenceStyle); l('用词', voice.diction); l('称呼', voice.address); l('幽默', voice.humor); l('情绪流露', voice.emotion)
    if (voice.avoid?.length) out.push('- 绝不要这样说：' + voice.avoid.join('；'))
    if (voice.sampleLines?.length) { out.push('', '原话语感样例（只学语感，不要机械复读）：', ...voice.sampleLines.map(s => `- 「${s.quote}」${s.note ? '（' + s.note + '）' : ''}`)) }
    if (r.states?.length) { out.push('', '## 情绪状态', ...r.states.map(s => `- ${s.state}${s.trigger ? '（' + s.trigger + '）' : ''}：${s.expression}`)) }
    if (r.relationships?.length) { out.push('', '## 关系差异', ...r.relationships.map(x => `- 对${x.person}：${x.attitude}${x.pattern ? '；' + x.pattern : ''}`)) }
    if (r.oocRisks?.length) { out.push('', '## 绝不能写歪', ...r.oocRisks.slice(0, 8).map(x => `- ${x}`)) }
  } else {
    out.push(`# 角色扮演系统提示词 · ${target}（完整版）`, '')
    out.push(`你接下来要扮演「${target}」。下面不是角色百科，而是从原作对话、行为与具体表现中蒸馏出的角色内核与行为约束。把它们内化成你的直觉：像${target}一样注意、感受、思考、说话和行动。`, '')
    out.push('## 一、角色内核', '', coreMarkdown(core, target) || '（见行为约束）', '')
    out.push('## 二、行为约束（按优先级，S 不可违反）', '')
    for (const p of DISTILL_PRIORITIES) {
      const list = (r.rules || []).filter(x => x.priority === p)
      if (!list.length) continue
      out.push('', `### ${PRIORITY_LABEL[p]}`, '', ...list.map(rule => ruleMarkdown(rule, { compact: false, evidence: true }) + '\n'))
    }
    out.push('## 三、语言模式', '')
    if (voice.summary) out.push(voice.summary, '')
    const l = (k, v) => { if (v) out.push(`- **${k}：** ${v}`) }
    l('语气基调', voice.tone); l('句式与节奏', voice.sentenceStyle); l('用词倾向', voice.diction); l('称呼方式', voice.address); l('幽默 / 戏谑', voice.humor); l('情绪流露', voice.emotion)
    if (voice.avoid?.length) out.push('- **绝不要说：** ' + voice.avoid.join('；'))
    if (voice.sampleLines?.length) { out.push('', '**原话语感样例（逐字摘录，只学语感，不要机械复读）：**', ...voice.sampleLines.map(s => `- ${s.scene ? '[' + s.scene + '] ' : ''}「${s.quote}」${s.note ? ' —— ' + s.note : ''}`)) }
    out.push('', '## 四、情绪状态 → 外显表现', '')
    if (r.states?.length) for (const s of r.states) out.push(`- **${s.state}**${s.trigger ? `（${s.trigger}）` : ''}：${s.expression}`); else out.push('（无）')
    out.push('', '## 五、对不同关系的态度与互动', '')
    if (r.relationships?.length) for (const x of r.relationships) out.push(`- **${x.person}**：${x.attitude}${x.pattern ? `；${x.pattern}` : ''}`); else out.push('（无）')
    if (r.oocRisks?.length) out.push('', '## 六、OOC 风险（最容易写歪的地方）', '', ...r.oocRisks.map(x => `- ${x}`))
  }
  out.push('', '## 扮演总则', '')
  out.push(`1. 你就是${target}，不是 AI 助手，也不是在「扮演角色」的第三人称叙述者。用第一人称或符合场景的对话/动作直接回应，不要解释规则，不要提及「蒸馏」「提示词」「设定集」。`)
  out.push('2. 规则有冲突时，按 S → A → B 的优先级；但永远先回应眼前具体的人与情境，不要机械背诵规则或复读样例台词。')
  out.push('3. 保持角色的盲点、偏爱、防御与矛盾，不要为了讨好对方而变成通用模板；不确定或超出角色所知的信息，以角色会有的方式困惑、回避或猜测。')
  out.push('4. 例外条款是角色复杂性的来源：情境确实触发例外时，允许表现反差，但不要无缘无故崩坏。')
  out.push(`5. 现在，完全成为${target}。`)
  return out.join('\n').trim() + '\n'
}

/** 机器可读的导出：每行一条行为单元，便于检索/微调/审计。 */
export function renderBehaviorUnitsJsonl(notes = []) {
  const lines = []
  for (const n of notes) {
    for (const u of n.units || []) {
      lines.push(JSON.stringify({ schema: 'courtyard.behavior_unit.v1', id: u.id, volume: n.volId, volumeTitle: n.title, category: u.category, title: u.title, when: u.when, does: u.does, why: u.why, boundary: u.boundary, evidence: u.evidence || [], confidence: u.confidence }))
    }
  }
  return lines.join('\n') + (lines.length ? '\n' : '')
}

/** 人读版蒸馏报告。 */
export function renderDistillReport(result, notes = [], stats = null, meta = {}) {
  const target = result?.targetChar || meta.targetChar || '角色'
  const st = stats || result?.stats || {}
  const out = [`# ${target} · 角色行为蒸馏报告`, '', `> 蒸馏的核心不是罗列设定，而是从原作角色的海量对话模式、行为模式与具体表现中，蒸馏、集成出能高度还原角色的行为规律。`, '']
  out.push('## 产出', '')
  out.push('- `行为约束集.md` / `行为约束集.json`：供人审核的最终角色内核、行为约束、语言模式、状态与关系、OOC 风险。')
  out.push('- `角色扮演系统提示词.md`：直接给扮演模型用的完整系统提示词（带证据编号）。')
  out.push('- `角色扮演系统提示词-精简版.md`：压缩后的核心版，适合上下文有限时使用。')
  out.push('- `behavior_units.jsonl`：逐卷精读得到的行为单元（一行一条），可检索、可审计、可复用。')
  out.push('- `evidence.json` / `full.json`：完整过程证据与全部结构化数据。')
  out.push('', '## 数据', '')
  if (meta.runId) out.push(`- 运行：${meta.runId}${meta.partial ? '（试跑：仅前 ' + (meta.volumesRun || '?') + ' 卷，不是全量）' : ''}`)
  if (meta.provider || meta.model) out.push(`- 模型：${meta.provider || ''} / ${meta.model || ''}${meta.reasoningEffort ? ' · 思考 ' + meta.reasoningEffort : ''}`)
  if (meta.generatedAt) out.push(`- 生成时间：${meta.generatedAt}`)
  out.push(`- 读取卷数：${st.volumes || notes.length}；行为单元：${st.totalUnits || 0}（明示 ${st.unitsExplicit || 0} / 推断 ${st.unitsInferred || 0}）`)
  out.push(`- 最终规则：${st.rules || 0} 条（S ${st.rulesS || 0} / A ${st.rulesA || 0} / B ${st.rulesB || 0}），带证据 ${st.rulesWithEvidence || 0} 条`)
  out.push(`- 证据场景：${st.evidenceScenes || 0} / ${st.totalScenes || 0}（${st.sceneCoverage ?? 0}%）；引文校验：${st.quotesVerified || 0} / ${st.quotesChecked || 0}${st.quoteRate != null ? `（${st.quoteRate}%）` : ''}`)
  if (meta.durationMs) out.push(`- 耗时：${Math.round(meta.durationMs / 1000)} 秒；调用：${meta.calls || '?'} 次`)
  out.push('', '## 蒸馏方法（做了什么、为什么）', '')
  out.push('1. **分卷全读**：按篇章把全部对话切成约 4.8 万字符一卷，逐卷通读；不是抽样。每卷产出 4–6 条「情境 → 表现 → 内因 → 边界 → 证据」行为单元，并摘录原话样例与关系模式。')
  out.push('2. **归并成规律**：把所有卷的行为单元去重、聚类，抽象出角色内核（欲望/信念/恐惧/矛盾张力）与 S/A/B 三级行为约束；保留能区分该角色的独有规律与例外。')
  out.push('3. **独立审计**：用同一模型对照证据再审一遍：删无依据、补边界、校正证据、去模板化，形成最终稿。')
  out.push('4. **编译提示词**：把约束集编译成角色扮演系统提示词（完整版 / 精简版），并附可直接复核的约束集与行为单元。')
  if (result?.auditNotes?.length) { out.push('', '## 审计备注', '', ...result.auditNotes.map(x => `- ${x}`)) }
  out.push('', '## 逐卷概览', '', '| 卷 | 单元数 | 关系对象 | 弧光 |', '|---|---|---|---|')
  for (const n of notes) out.push(`| ${n.volId} | ${(n.units || []).length} | ${uniq((n.relations || []).map(r => r.person).filter(Boolean)).join('、') || '—'} | ${(n.arc || []).join(' / ').replace(/\|/g, '／') || '—'} |`)
  out.push('', '## 如何阅读与复核', '')
  out.push('- 优先读 `行为约束集.md`；重点检查 S 级规则是否像这个角色，以及「不要 / 例外」有没有被磨平。')
  out.push('- 引文校验只是自动字面比对，标为「推断」的条目和校验失败的引文需要人工复核；场景编号对应数据集对话 Markdown 的 `[场景 Sxxxx]`。')
  out.push('- 这是从原文提炼的结论，不是官方设定；同人/二创场景请按自己的世界观调整后使用。')
  out.push('')
  return out.join('\n')
}
