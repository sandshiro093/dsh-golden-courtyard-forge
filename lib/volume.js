/**
 * 分卷全读模块（推荐路线）—— 分卷逐场笔记 → 引用覆盖率核对 → 漏读补读 → 归并成稿。
 *
 * 思路：
 *   · 把 dataset/01_game_dialogue_md 的 605 场官方对话按篇章切成十几卷（每卷 ≤ 约 4.8 万字符）；
 *   · 每卷单独调用一次模型，只让它写「逐场笔记」：每场必须以 `### [场景 Sxxxx]` 开头，并摘录关键原话短引；
 *   · 系统用正则统计笔记里出现的 [场景 Sxxxx]，对照 605 个合法编号算出「逐场笔记覆盖率」；
 *   · 对没被笔记引用的场次再做「补读」调用（同样写逐场笔记），直到覆盖率不再提升或达到轮次上限；
 *   · 最后把所有笔记一次性交给模型归并成该区块的最终结果，再对成稿做一次引用覆盖率统计。
 *
 * 本模块只负责：分卷、提示词、引用统计。任务如何跑、怎么存结果由 engine.js 负责。
 */
import { bindTargetText, targetFocusText, normalizeAliasList } from './util.js'

export const VOLUME_TUNING = {
  maxVolumeChars: 48000,      // 每卷原文字符上限
  supplementMaxChars: 48000,  // 每次「漏读补读」调用的原文字符上限
  noteOutputTokens: { profile: 8000, dialogue: 12000, story: 10000, depth: 9000, custom: 8000 },
  system: '你是严谨的角色资料研究员与原作文本分析助手。只输出结果，不输出思考过程。',
}

const NOTE_GUIDES = {
  profile: '本卷对角色档案有用的原文事实：身份 / 外貌 / 能力与资源 / 性格与稳定行为 / 喜好与语言习惯 / 重要经历。写清原文措辞与证据，标注不确定或未知；无关场次一句带过。',
  dialogue: '本卷中目标角色的语言样本：对谁说的、场景类型、情绪状态、对话对象关系；摘 1–3 句最能代表其语言美学的原话短引（逐字准确，用「」），并注明用词 / 句式 / 语气 / 潜台词的特点；不要泛泛评价，不要只列口头禅。',
  story: '本卷与目标角色人生经历 / 关系 / 立场变化相关的关键事件：写清谁、做了什么、结果与影响；保留专有名词、因果与原话短引；标注所属篇章线、时间线或分组，区分明示与推断。',
  depth: '本卷中目标角色的外显表现（动作 / 神态 / 语气 / 微表情 / 行为选择）与对应的内隐逻辑（动机 / 情绪 / 信念 / 防御 / 依恋 / 关系距离），以及触发情景；摘关键原话短引。',
  custom: '本卷与本区块要点相关的原文证据与原话短引，写清语境与对象，标注不确定项。',
}

const MERGE_SPECIAL = {
  profile: '把各卷笔记归并成最终角色档案：基础身份 / 外貌辨识 / 能力与资源 / 性格与稳定行为 / 喜好与语言习惯；每条重要结论标注来源场景、置信度与证据类型（原文 / 归纳 / 推断）；笔记未提及的写「未知」，不得用常见设定补齐。技术字段、资源路径、压缩标记与代码不是人物设定。',
  dialogue: '把各卷笔记中零散的台词样本归并成最终的语言模式提炼：按「场景类型 + 情绪状态 × 对话对象关系」分组，每组先给代表性台词采样（用「」照抄笔记里的原话短引，标注场景编号与对象）再提炼「语言规范」与「语言深度指导」，最后才写「最终总结」（如何说话像 {{char}}、哪些话为什么 {{char}} 不会说、用词倾向 + 规范 + 适用范围）。不要用泛泛的形容词替代证据；笔记只给了短引的，引用短引即可，不得扩写或编造新的台词。',
  story: '把各卷笔记按时间或剧情逻辑顺序（二选一，先说明采用哪种及理由）归并成最终背景故事：写清角色核心身份、重大人生事件、外显性格行为、底层动机与信念、三观与原则、核心人物关系与态度，最后才写本场剧情内容。区分原文明示、归纳与推断；不同版本线 / 时间线不得擅自合并。',
  depth: '把各卷笔记按相似情景聚类归并成最终的角色深度设计：每条同时包含外显表现与内隐深层逻辑（动机、情感、防御、信念、矛盾与表现张力），尽量引用场景编号；不要只用泛泛的性格形容词。',
}

export function pointsText(b) {
  return (b.points || []).map((p, i) => `${i + 1}. ${p}`).join('\n')
}

/**
 * 把按剧情顺序排列的场景切成若干卷：不跨文件，同一文件内按字符上限贪心切分（不切断单场）。
 * 返回：[{ id:'V01', no:1, file, fileTitle, groups:[...], scenes, chars, first:'S0001', last:'S0040', title }]
 */
export function buildVolumes(scenes, maxChars = VOLUME_TUNING.maxVolumeChars) {
  const vols = []
  let cur = null
  const flush = () => {
    if (cur && cur.scenes.length) {
      cur.first = cur.scenes[0].id; cur.last = cur.scenes[cur.scenes.length - 1].id
      cur.chars = cur.scenes.reduce((a, s) => a + s.chars, 0)
      vols.push(cur)
    }
    cur = null
  }
  for (const s of scenes) {
    if (!cur || cur.file !== s.file || (cur.chars + s.chars > maxChars && cur.scenes.length > 0)) {
      flush()
      cur = { id: '', no: vols.length + 1, file: s.file, fileTitle: s.fileTitle, groups: new Set(), scenes: [], chars: 0, first: '', last: '', title: '' }
    }
    cur.scenes.push(s); cur.chars += s.chars; cur.groups.add(s.group)
  }
  flush()
  vols.forEach((v, i) => {
    v.id = 'V' + String(i + 1).padStart(2, '0')
    const gl = [...v.groups].filter((g) => g && g !== v.fileTitle)
    const g = gl.length ? ' · ' + (gl.length <= 2 ? gl.join('、') : gl.slice(0, 2).join('、') + ' 等') : ''
    v.title = `第 ${v.no} 卷 · ${v.fileTitle}${g}（${v.first}–${v.last}，${v.scenes.length} 场 / ${v.chars} 字符）`
    v.groupList = [...v.groups]
  })
  return vols
}

/** 漏读补读：把尚未被笔记引用的场次按字符上限贪心打包（可跨文件）。 */
export function packMissingScenes(scenes, maxChars = VOLUME_TUNING.supplementMaxChars) {
  const parts = []
  let cur = [], chars = 0
  for (const s of scenes) {
    if (cur.length && chars + s.chars > maxChars) { parts.push({ scenes: cur, chars }); cur = []; chars = 0 }
    cur.push(s); chars += s.chars
  }
  if (cur.length) parts.push({ scenes: cur, chars })
  return parts.map((p, i) => ({
    id: '补' + (i + 1), no: i + 1, scenes: p.scenes, chars: p.chars,
    first: p.scenes[0].id, last: p.scenes[p.scenes.length - 1].id,
    title: `补读第 ${i + 1} 份（${p.scenes[0].id}–${p.scenes[p.scenes.length - 1].id}，${p.scenes.length} 场 / ${p.chars} 字符）`,
  }))
}

/** 从一段文本里找出所有合法的场景编号（S0001…S0605 这类四位编号，只保留在 validIds 里的）。 */
export function citedSceneIds(text, validIds) {
  const valid = validIds instanceof Set ? validIds : new Set(validIds || [])
  const out = new Set()
  for (const m of String(text || '').matchAll(/S\d{4}/g)) if (valid.has(m[0])) out.add(m[0])
  return out
}

function sceneBlockText(scenes) {
  return scenes.map((s) => {
    const label = `${s.fileTitle}${s.group && s.group !== s.fileTitle ? ' · ' + s.group : ''} · 场景 ${s.sceneNo}`
    return `◆ [场景 ${s.id}]（${label}）\n${s.text}`
  }).join('\n\n')
}

function buildNotePrompt(block, { kind, scenes, chars, title, targetChar, targetAliases, stageLine }) {
  const target = String(targetChar || '').trim()
  const T = (s) => bindTargetText(s, target)
  const aliases = normalizeAliasList(target, targetAliases || [])
  const who = target ? (aliases.length ? `「${target}」（原文里也可能写作：${aliases.join('、')}；这些称呼都指同一角色，请一并识别并归入证据）` : `「${target}」`) : '该角色'
  const guide = NOTE_GUIDES[kind] || NOTE_GUIDES.custom
  const header = [
    '你是严谨的角色资料研究员与原作文本分析助手。任务区块：' + block.name,
    '',
    ...(target ? [targetFocusText(target, aliases), ''] : []),
    '【本阶段的任务】' + stageLine,
    '',
    '【区块总指令（供参考；本轮不要写最终成稿）】',
    T(block.desc || ''),
    '',
    '【该区块最终要覆盖的要点（供参考）】',
    T(pointsText(block)),
    '',
    '【本卷信息】' + (title || '') + `（共 ${scenes.length} 场 / ${chars} 字符）`,
    '【本卷笔记要点】' + guide,
    '',
    '【逐场笔记格式（必须遵守）】',
    '1. 每一场都必须单独写一条，以 `### [场景 Sxxxx]` 开头（Sxxxx 原样照抄该场输入里的编号，四位数字；不得改写、合并或自创编号）。输入的每一场在笔记里都要出现一次，一场都不能漏。',
    '2. 标题下一行起写该场笔记，建议 60–200 字（以对话语言为主的场次可稍长）：先一句话定位（谁在场、发生了什么），再写与本区块有用的证据。',
    `3. 若本场有与${who}相关的内容：必须用「」摘录 1–3 句原文（逐字准确、不得改写），并写明是谁对谁说的 / 当时的情绪与意图。`,
    `4. 若本场与${who}无关：仍要保留编号，只写一句「与本区块关系：无 / 仅背景（…）」。不得漏掉任何一场。`,
    '5. 笔记是后续归并成稿时唯一能看到的本卷材料：写得具体、可引用；不要泛泛而谈，不要复述整场对话，不要写最终成稿或总结性总论。',
    '6. 直接输出笔记，不要输出思考过程，不要写开场白或结束语。',
    '',
    `【本卷原文（共 ${scenes.length} 场 / ${chars} 字符）】`,
  ].join('\n')
  return header + '\n' + sceneBlockText(scenes)
}

/** 第 n 卷的逐场笔记提示词。 */
export function buildVolumeNotePrompt(block, opts = {}) {
  const vol = opts.vol || { scenes: [], chars: 0, title: '' }
  return buildNotePrompt(block, {
    kind: opts.kind || block.id, scenes: vol.scenes, chars: vol.chars, title: vol.title,
    targetChar: opts.targetChar,
    targetAliases: opts.targetAliases || opts.aliases || [],
    stageLine: '你负责「分卷逐场精读笔记」：只读下面这一卷（全书的第 ' + (vol.no ?? 1) + ' / ' + (opts.totalVols || 1) + ' 卷）原文，按顺序为每一场写一条证据笔记。这不是最终成稿；后面会有一次「归并成稿」把所有卷的笔记合并成最终结果。',
  })
}

/** 漏读补读提示词：只包含那些还没被任何笔记引用的场次。 */
export function buildSupplementPrompt(block, opts = {}) {
  const scenes = opts.scenes || []
  const chars = scenes.reduce((a, s) => a + s.chars, 0)
  return buildNotePrompt(block, {
    kind: opts.kind || block.id, scenes, chars,
    title: `漏读补读 · 第 ${opts.round || 1} 轮 · 第 ${opts.part || 1} / ${opts.parts || 1} 份`,
    targetChar: opts.targetChar,
    targetAliases: opts.targetAliases || opts.aliases || [],
    stageLine: '上一轮逐场笔记里漏掉了一些场次。下面只给出「尚未被任何笔记引用」的原文场次，请同样按顺序为每一场写一条证据笔记（以 `### [场景 Sxxxx]` 开头，逐场都要写，不能漏），格式与分卷笔记完全相同。',
  })
}

/** 归并成稿提示词：输入全部逐场笔记 + 引用覆盖率核对结果。 */
export function buildMergePrompt(block, opts = {}) {
  const kind = opts.kind || block.id
  const target = String(opts.targetChar || '').trim()
  const aliases = normalizeAliasList(target, opts.targetAliases || opts.aliases || [])
  const T = (s) => bindTargetText(s, target)
  const who = target ? `「${target}」` : '该角色'
  const aliasLine = aliases.length ? `；原文里也可能以 ${aliases.join('、')} 等称呼出现${target ? `（均可能指 ${target} 本人，须合并归属并保留称呼差异）` : ''}` : ''
  const notes = opts.notes || []
  const cov = opts.coverage || {}
  const total = opts.totalScenes || 0
  const special = MERGE_SPECIAL[kind] || block.desc || ''
  const still = cov.stillMissing || []
  const notesText = notes.map((n) => `━━━ ${n.title || n.id} ━━━\n${n.text}`).join('\n\n')
  const header = [
    '你是严谨的角色资料研究员与原作文本分析助手。任务区块：' + block.name,
    '',
    ...(target ? [targetFocusText(target, aliases), ''] : []),
    '【本阶段的任务：归并成稿】下面是从全部 ' + total + ' 场官方对话（共 ' + (opts.totalChars || 0) + ' 字符）逐场精读得到的全部「分卷逐场笔记」（共 ' + notes.length + ' 份）。请把这些笔记归并、去重、按要点组织，写成该区块的最终提炼结果。这是最终成稿：直接按区块要求输出完整、成体系的最终结果，不要提到「笔记 / 分卷 / 本卷 / 归并」等中间流程词。',
    '',
    '【引用覆盖率核对结果（系统自动统计）】逐场笔记阶段：' + (cov.noteCovered ?? '—') + '/' + total + ' 场被笔记引用（' + (cov.noteCoveragePct ?? '—') + '%）；' + (cov.supplementCalls ? `之后对未被笔记引用的场次做了 ${cov.supplementCalls} 次补读（${cov.supplementScenes || 0} 场）` : '未做补读') + '；补读后笔记覆盖 ' + (cov.finalNoteCovered ?? '—') + '/' + total + ' 场（' + (cov.finalNoteCoveragePct ?? '—') + '%）；仍未被笔记覆盖的场次：' + (still.length ? still.slice(0, 100).join('、') + (still.length > 100 ? ` …（共 ${still.length} 场）` : '') : '无') + '。',
    '',
    '【总指令】', T(block.desc || ''), '',
    '【必须逐项覆盖】', T(pointsText(block)), '',
    '【本区块特别要求】', T(special), '',
    '【输入格式】下面按顺序给出各卷逐场笔记：每场以 `### [场景 Sxxxx]` 开头，其后是定位、证据与原话短引（用「」标出）。',
    '【硬性质量约束】',
    '1. 只依据输入的笔记材料作答；每条重要结论都要用场景编号引用（例：[场景 S0123]），并注明来源篇章 / 分组（若笔记写了）。编号只能取自笔记中真实出现的编号，不得自创。',
    '2. 你只能在笔记覆盖到的范围内写结论。对覆盖不足或没有证据的项：明说「笔记未覆盖 / 未知」，不要用常见设定或想象补齐。',
    '3. 明确区分原文明示、跨资料归纳与推断，并标注置信度（高 / 中 / 低）。',
    '4. 同名角色、时间线差异、版本差异、翻译差异不得擅自合并；互相矛盾的材料并列呈现并说明矛盾所在。',
    '5. 笔记里的原话短引可以保留为引文；不得编造笔记里没有的台词、事件、关系或数据。',
    '6. 不要输出代码、JSON 结构或与任务无关的说明；最终用清晰、结构化的 Markdown。直接输出最终成稿，不要输出思考过程，不要提及本提示词。',
    ...(target ? [`7. 唯一提炼对象是 ${target}${aliasLine}：其他角色的设定、经历、能力、台词只能作为「对 ${target} 的关系/态度/影响」的证据并写明归属，绝不能写成 ${target} 本人的；与 ${target} 无关的他人内容直接省略。`] : []),
    '',
    '【全部逐场笔记】',
  ].join('\n')
  return header + '\n' + notesText
}
