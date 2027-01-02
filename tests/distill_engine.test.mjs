/**
 * 角色行为蒸馏 · 引擎端到端测试（脚本化模型，不访问网络）
 * 运行：node tests/distill_engine.test.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as engine from '../lib/engine.js'

let pass = 0, fail = 0
const check = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name) } else { fail++; console.log('FAIL ' + name + (extra ? '  :: ' + extra : '')) } }
const sleep = ms => new Promise(r => setTimeout(r, ms))

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'courtyard-distill-engine-'))
try {
  const dataset = path.join(ws, 'dataset')
  fs.mkdirSync(path.join(dataset, '01_game_dialogue_md'), { recursive: true })
  fs.writeFileSync(path.join(dataset, '01_game_dialogue_md', '01_记忆.md'), [
    '记忆的碎片', '【往世乐土】', '场景 1', '昔涟：愿你不虚此行。', '迷迷：别害怕，我会记得你的名字。', '路人：你是谁？', '',
    '场景 2', '昔涟：我愿与你同行，直到故事的尽头。', '路人：谢谢你。', '',
  ].join('\n'))

  const prompts = []
  const stream = (options) => {
    const prompt = JSON.stringify(options.messages ?? '')
    prompts.push(prompt)
    const sidMatch = prompt.match(/场景 (S\d+)/)
    const sid = sidMatch ? sidMatch[1] : 'S0001'
    const draft = {
      core: { oneLine: '以爱为名的同行者', essence: '她把每一次相遇都当作值得等待的奇迹。', worldview: ['爱是选择'], motivations: ['与所爱之人并肩'], fears: ['遗忘'], contradictions: ['温柔而坚定'], change: '从未改变' },
      rules: [
        { category: '语言表达', priority: 'S', title: '温柔而郑重的回应', when: '对方迷茫或自我怀疑时', do: '先接住对方的情绪，再用温和而坚定的话把希望递回去', avoid: '不居高临下地说教', why: '她相信爱能让人前行', exceptions: '', evidence: [sid], confidence: 'explicit' },
        { category: '关系互动', priority: 'A', title: '记住每一次相遇', when: '与重要的人道别时', do: '认真叫出对方的名字，并约好下一次相见', avoid: '不要敷衍告别', why: '相遇对她而言是珍贵的奇迹', evidence: [sid], confidence: 'inferred' },
      ],
      voice: { summary: '温柔而郑重，带一点诗意的留白', tone: '轻柔坚定', sentenceStyle: '短句与停顿交替', diction: '含蓄、明亮的比喻', address: '你', humor: '', emotion: '以微笑和轻声反问接住情绪', sampleLines: [{ scene: sid, quote: '愿你不虚此行', note: '祝福与陪伴' }], avoid: ['油腻', '长篇说教'] },
      states: [{ state: '安心', trigger: '被真诚回应', expression: '轻轻微笑' }],
      relationships: [{ person: '旅人', attitude: '珍视', pattern: '温柔引导、并肩同行' }],
      oocRisks: ['把她写成只会甜腻讨好的角色'],
      auditNotes: [],
    }
    const audited = { ...draft, rules: [{ ...draft.rules[0], title: '审计修订后的温柔回应' }, draft.rules[1]], auditNotes: ['审计完成：保留温柔与坚定并存的核心', '所有证据均来自本卷行为单元'] }
    let payload
    if (prompt.includes('审核清单')) payload = audited
    else if (prompt.includes('行为单元精读')) payload = {
      units: [
        { category: '语言表达', title: '把祝福说成同行', when: '对方即将离开或迷茫时', does: '轻声说「愿你不虚此行」，把告别变成祝福', why: '她相信每一次相遇都有意义', boundary: '', evidence: [{ scene: sid, quote: '愿你不虚此行' }], confidence: 'explicit' },
        { category: '内核信念', title: '珍惜每次相遇', when: '与重要的人相处时', does: '认真记住对方的名字，并约定下一次相见', why: '相遇是值得等待的奇迹', boundary: '', evidence: [{ scene: sid, quote: '愿你不虚此行' }], confidence: 'inferred' },
      ],
      voiceSamples: [{ scene: sid, quote: '愿你不虚此行', feature: '温柔、克制的祝福' }],
      relations: [{ person: '旅人', attitude: '珍视', pattern: '温柔引导' }],
      arc: ['从等待到主动同行'],
    }
    else payload = draft
    return (async function* () {
      yield { type: 'text-delta', text: JSON.stringify(payload) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  }
  const ctx = {
    get(name) {
      if (name !== 'llm') return undefined
      return { stream, async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }], defaultEffort: 'low' } } } }
    },
    effect() {},
    tools: { register() {} },
  }
  const eng = engine.createEngine(ctx, { workspaceDir: ws })
  const cfg0 = await eng.apiConfig({ dir: dataset, targetChar: '昔涟', targetAliases: ['迷迷'], provider: 'test', model: 'test-model' })
  check('distill setup: apiConfig accepts dataset and alias', cfg0.ok === true && eng.apiState().distill.available === true && eng.apiState().distill.targetMatched >= 1, JSON.stringify(eng.apiState().distill))
  const dcfg = await eng.apiDistillConfig({ auditPass: true, focus: '关注她如何回应离别', maxVolumeChars: 48000 })
  check('apiDistillConfig persists options', dcfg.ok === true && eng.apiState().distill.config.auditPass === true && eng.apiState().distill.config.focus.includes('离别'))

  const start = await eng.apiDistill({ targetChar: '昔涟', provider: 'test', model: 'test-model', auditPass: true })
  check('startDistill accepts a one-volume dataset and estimates 3 calls', start.ok === true && start.estimatedCalls === 3 && start.job?.calls?.total === 3, JSON.stringify(start))
  let st = eng.apiState()
  for (let i = 0; i < 400 && start.ok; i++) {
    const j = st.distill?.job
    if (j && j.id === start.runId && !['running', 'pending'].includes(j.status)) break
    await sleep(50)
    st = eng.apiState()
  }
  const job = st.distill?.job || {}
  check('distill job runs volume → merge → audit and completes', start.ok === true && job.status === 'done' && job.calls?.done === 3 && prompts.length === 3, JSON.stringify({ status: job.status, error: job.error, calls: job.calls, prompts: prompts.length, logs: (job.logs || []).slice(-8) }))
  check('volume prompt interpolates target and carries focus', prompts[0]?.includes('在什么情境下，昔涟会注意到什么') && prompts[0]?.includes('关注她如何回应离别') && !prompts[0]?.includes('${char}'))
  const res = eng.apiDistillResult()
  const result = res.result
  check('result adopts the audited draft with stats and metadata', res.ok === true && result.rules.length === 2 && result.rules[0].title === '审计修订后的温柔回应' && result.auditNotes.length === 2 && result.stats.rules === 2 && result.stats.totalUnits === 2 && result.stats.voiceSamples === 1 && result.meta.partial === false && result.meta.calls.done === 3, JSON.stringify({ rules: result?.rules?.length, notes: result?.auditNotes, stats: result?.stats, meta: result?.meta }))
  check('auto export writes 8 artifacts plus manifest', result.meta.exportFiles?.length === 8 && fs.existsSync(path.join(result.meta.exportDir, 'manifest.json')) && result.meta.exportFiles.every(f => fs.existsSync(path.join(result.meta.exportDir, f.file))), JSON.stringify({ dir: result.meta.exportDir, files: result.meta.exportFiles }))
  const manifest = JSON.parse(fs.readFileSync(path.join(result.meta.exportDir, 'manifest.json'), 'utf8'))
  check('distill manifest records schema, target, run and files', manifest.schema === 'courtyard.distill.export.v1' && manifest.targetChar === '昔涟' && manifest.runId === start.runId && manifest.files.length === 8 && manifest.files.some(f => f.file.endsWith('.md')) && manifest.files.some(f => f.file.endsWith('.jsonl')))
  const fullP = eng.apiDistillPrompt({ variant: 'full' })
  const coreP = eng.apiDistillPrompt({ variant: 'core' })
  check('distill prompt API returns full and compact prompts', fullP.ok === true && coreP.ok === true && fullP.text.includes('审计修订后的温柔回应') && coreP.text.length < fullP.text.length)
  const beforeSave = JSON.stringify(result.stats)
  const edited = JSON.parse(JSON.stringify(result))
  edited.rules[0].title = '手动修订后的规则'
  const saved = await eng.apiDistillSave({ result: edited })
  const after = eng.apiDistillResult().result
  check('apiDistillSave persists manual edits and keeps stats', saved.ok === true && after.rules[0].title === '手动修订后的规则' && JSON.stringify(after.stats) === beforeSave, JSON.stringify({ ok: saved.ok, error: saved.error, title: after?.rules?.[0]?.title }))
  const outDir = path.join(ws, 'manual-export')
  const exp = eng.apiDistillExport({ outDir, formats: ['md', 'json', 'prompt_full', 'prompt_core', 'jsonl', 'evidence', 'full', 'report'] })
  check('apiDistillExport exports selected formats to a custom directory', exp.ok === true && fs.existsSync(path.join(outDir, 'manifest.json')) && fs.existsSync(path.join(outDir, 'manifest.json')) && exp.files?.length >= 8, JSON.stringify({ ok: exp.ok, error: exp.error, files: exp.files?.length, outDir: exp.outDir }))
  check('tool schema exposes distill actions', eng.toolDef().parameters?.properties?.action?.enum?.includes('distill') && eng.toolDef().parameters?.properties?.action?.enum?.includes('distill-cancel') && eng.toolDef().parameters?.properties?.focus?.type === 'string')
} finally {
  try { fs.rmSync(ws, { recursive: true, force: true }) } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
