/**
 * 角色行为蒸馏 · 纯函数测试（不需要数据集、不需要模型）
 * 运行：node tests/distill.test.mjs
 */
import { normalizeVolumeNote, normalizeDistillDraft, normalizeEvidence, normalizePriority, distillStats, compileDistillPrompt, compileDistillRulesMarkdown, buildDistillVolumePrompt, buildDistillMergePrompt, buildDistillAuditPrompt, renderBehaviorUnitsJsonl, renderDistillReport, quoteMatchesScene, cleanForMatch } from '../lib/distill.js'

let pass = 0, fail = 0
const check = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name) } else { fail++; console.log('FAIL ' + name + (extra ? '  :: ' + extra : '')) } }

const scenes = [
  { id: 'S0001', fileTitle: '第一篇', group: '', sceneNo: 1, chars: 30, text: '昔涟：别害怕，迷迷会记得你的名字。\n路人：你是谁？\n昔涟：一个爱做梦的人罢了。' },
  { id: 'S0002', fileTitle: '第一篇', group: '', sceneNo: 2, chars: 20, text: '昔涟背过身，把花藏进袖子里，笑着说：「才没有。」' },
]
const valid = new Set(scenes.map(s => s.id))

const vnote = normalizeVolumeNote({
  units: [
    { category: '情绪反应', title: '用玩笑遮住在意', when: '被看穿心思时', does: '先否认，再把话题引向对方', why: '害怕期待落空', boundary: '涉及承诺时不再笑', evidence: [{ scene: 'S0002', quote: '背过身，把花藏进袖子里' }, { scene: 'S9999', quote: '伪造' }], confidence: 'explicit' },
    { category: '瞎写类别', title: '无证据也保留', when: '某时', does: '某行为', confidence: '猜测' },
    { title: '空表现应丢弃', when: '某时' },
  ],
  voiceSamples: [{ scene: 'S0001', quote: '一个爱做梦的人罢了', feature: '轻描淡写地自谦' }, { scene: 'S9999', quote: '无效场景' }],
  relations: [{ person: '路人', attitude: '友善', pattern: '先安抚再回答' }],
  arc: ['从回避到坦诚'],
}, { volId: 'V01', volNo: 1, title: '第1卷', validIds: valid, sceneIds: ['S0001', 'S0002'] })
check('volume note keeps valid units', vnote.units.length === 2 && vnote.units[0].id === 'V01-U1' && vnote.units[1].id === 'V01-U2')
check('volume note filters invalid evidence scene', vnote.units[0].evidence.length === 1 && vnote.units[0].evidence[0].scene === 'S0002')
check('volume note maps category', vnote.units[1].category === '其他' && vnote.units[0].category === '情绪反应')
check('volume note keeps explicit/inferred', vnote.units[0].confidence === 'explicit' && vnote.units[1].confidence === 'inferred')
check('volume note filters voice sample scenes', vnote.voiceSamples.length === 1 && vnote.relations.length === 1 && vnote.arc.length === 1)
check('volume note caps units', normalizeVolumeNote({ units: Array.from({ length: 10 }, (_, i) => ({ title: 'T' + i, does: '行为' + i })) }, { volId: 'V01', maxUnits: 3 }).units.length === 3)

check('priority normalization', normalizePriority('核心铁律') === 'S' && normalizePriority('B') === 'B' && normalizePriority('重要') === 'A')
check('evidence string accepted', normalizeEvidence('S0001：引文', valid).length === 1)

const draft = normalizeDistillDraft({
  targetChar: '昔涟',
  core: { oneLine: '以梦为名的守望者', essence: '她记得所有名字。', worldview: ['爱不是占有'], motivations: ['被记住'], fears: ['被遗忘'], contradictions: ['戏谑又郑重'], change: '更坦率' },
  rules: [
    { category: '情绪反应', priority: '核心', title: '被看穿时先否认', when: '被说中心事', do: '笑着否认并转移话题', avoid: '立刻承认', why: '怕期待落空', exceptions: '涉及承诺时不再笑', evidence: ['S0002', 'S9999'], confidence: '原文' },
    { category: '关系互动', priority: '重要', title: '记住对方名字', when: '初次相识', do: '重复对方的名字', evidence: 'S0001' },
    { priority: '补充', title: '被看穿时先否认', when: '被说中心事', do: '笑着否认并转移话题', evidence: ['S0002'] },
    { title: '缺 do 的规则', when: 'x' },
  ],
  voice: { summary: '温柔而轻巧', tone: '轻柔', sampleLines: [{ scene: 'S0001', quote: '一个爱做梦的人罢了', note: '自谦' }, { scene: 'S0001', quote: '背过身，把花藏进袖子里', note: '场景张冠李戴的引文' }, { scene: 'S9999', quote: '无效' }], avoid: ['不要长篇说教'] },
  states: [{ state: '被夸', trigger: '被真诚夸奖', expression: '先愣一下，然后笑着岔开' }, { state: '无表现' }],
  relationships: [{ person: '路人', attitude: '友善', pattern: '安抚' }],
  oocRisks: ['不要写成全知圣母'],
  auditNotes: ['核对了引文'],
}, { targetChar: '昔涟', validIds: valid })
check('draft keeps core', draft.core.oneLine === '以梦为名的守望者' && draft.core.contradictions[0] === '戏谑又郑重' && draft.targetChar === '昔涟')
check('draft normalizes rules and priorities', draft.rules.length === 2 && draft.rules[0].id === 'R01' && draft.rules[0].priority === 'S' && draft.rules[1].priority === 'A')
check('draft filters invalid evidence and dedups rules', draft.rules[0].evidence.join(',') === 'S0002' && draft.rules[1].evidence.join(',') === 'S0001')
check('draft voice/state normalization', draft.voice.sampleLines.length === 2 && draft.voice.avoid[0] === '不要长篇说教' && draft.states.length === 1 && draft.states[0].state === '被夸')
check('draft keeps relationships/ooc/audit', draft.relationships.length === 1 && draft.oocRisks.length === 1 && draft.auditNotes.length === 1)
check('draft accepts string JSON', normalizeDistillDraft(JSON.stringify({ core: { oneLine: 'x' }, rules: [] })).core.oneLine === 'x')
check('draft survives garbage', normalizeDistillDraft('not json').rules.length === 0 && normalizeDistillDraft(null).schema === 'courtyard.distill.v1')
check('draft caps rules', normalizeDistillDraft({ rules: Array.from({ length: 50 }, (_, i) => ({ title: '规则' + i, do: '表现' + i })) }, { maxRules: 36 }).rules.length === 36)

check('quote match strips punctuation/whitespace', quoteMatchesScene('背过身，把花藏进袖子里', scenes[1].text) === true)
check('quote match handles ellipsis segments', quoteMatchesScene('别害怕……会记得你的名字', scenes[0].text) === true)
check('quote match rejects fabrication', quoteMatchesScene('这是原文没有的话', scenes[0].text) === false)
check('cleanForMatch drops punctuation', cleanForMatch('「才没有。」') === '才没有')

const stats = distillStats(draft, [vnote], scenes)
check('stats units and rules', stats.totalUnits === 2 && stats.rules === 2 && stats.rulesS === 1 && stats.rulesA === 1 && stats.rulesB === 0)
check('stats evidence coverage', stats.evidenceScenes === 2 && stats.totalScenes === 2 && stats.sceneCoverage === 100)
check('stats quote verification', stats.quotesChecked === 3 && stats.quotesVerified === 2 && stats.quoteRate === 66.7, JSON.stringify(stats))
check('stats voice samples counted', stats.voiceSamples === 2 && stats.auditNotes === 1)

const full = compileDistillPrompt({ ...draft, stats }, { variant: 'full' })
const core = compileDistillPrompt({ ...draft, stats }, { variant: 'core' })
check('full prompt contains core/rules/voice/evidence', full.includes('以梦为名的守望者') && full.includes('被看穿时先否认') && full.includes('S0002') && full.includes('扮演总则') && full.includes('你就是昔涟'))
check('core prompt is shorter and compact', core.includes('精简版') && core.includes('被看穿时先否认') && !core.includes('原文依据') && core.length < full.length)
check('prompt ends with becoming action', full.trim().endsWith('完全成为昔涟。'))
check('rules markdown readable', compileDistillRulesMarkdown({ ...draft, stats }).includes('S 级 · 核心铁律') && compileDistillRulesMarkdown(draft).includes('原文依据'))
const jsonl = renderBehaviorUnitsJsonl([vnote])
check('behavior units jsonl one line per unit', jsonl.trim().split('\n').length === 2 && JSON.parse(jsonl.split('\n')[0]).id === 'V01-U1')
const report = renderDistillReport({ ...draft, stats }, [vnote], stats, { runId: 'run1', provider: 'tavotavo', model: 'm', partial: true, volumesRun: 1, durationMs: 5000, calls: 2 })
check('report includes stats/method/partial marker', report.includes('角色行为蒸馏报告') && report.includes('试跑') && report.includes('逐卷概览') && report.includes(stats.quoteRate + '%'))

const volPrompt = buildDistillVolumePrompt({ targetChar: '昔涟', targetAliases: ['迷迷'], vol: { id: 'V01', no: 1, title: '第 1 卷', scenes, chars: 50 }, totalVols: 2, focus: '重点看她被夸时的反应' })
check('volume prompt includes source, alias, json schema, focus', volPrompt.includes('[场景 S0001]') && volPrompt.includes('迷迷') && volPrompt.includes('"units"') && volPrompt.includes('重点看她被夸时的反应') && volPrompt.includes('第 1 / 2 卷'))
check('volume prompt interpolates the target character (no raw template placeholder)', volPrompt.includes('在什么情境下，昔涟会注意到什么') && volPrompt.includes('"does": "昔涟的可观察表现') && !volPrompt.includes('${char}'))
const mergePrompt = buildDistillMergePrompt({ targetChar: '昔涟', notes: [vnote], stats, focus: '语言' })
check('merge prompt includes notes and rules schema', mergePrompt.includes('V01-U1') && mergePrompt.includes('"voice"') && mergePrompt.includes('语言') && mergePrompt.includes('【输出格式'))
const auditPrompt = buildDistillAuditPrompt({ targetChar: '昔涟', draft, notes: [vnote] })
check('audit prompt includes draft and checklist', auditPrompt.includes('审核清单') && auditPrompt.includes('以梦为名的守望者') && auditPrompt.includes('V01-U1'))
check('volume prompt with empty scenes safe', typeof buildDistillVolumePrompt({ targetChar: 'A' }) === 'string')

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
