/**
 * 黄金庭院工坊 · 最小冒烟测试（不需要数据集、不需要 DSH、不调用模型）
 * 运行：node tests/smoke.mjs   （Node.js >= 20）
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { datasetSpecMarkdown, datasetSummaryText, detectDataset, pendingDetection } from '../lib/scan.js'
import { DEFAULT_BLOCKS, DEFAULT_OPTIONS, cleanString, blockPrompt, auditPrompt } from '../lib/pro.js'
import { buildVolumes, citedSceneIds, packMissingScenes, buildVolumeNotePrompt, buildSupplementPrompt, buildMergePrompt } from '../lib/volume.js'
import { FAST_TUNING, targetStatsFor, parseDialogueScenes, pickFastScenes, buildFastPrompt } from '../lib/fast.js'
import { callLLM, callLLMWithRetry, parseJsonLoose, normalizeReasoningEffort, pickReasoningEffort, resolveRouteReasoning, listModelCatalog } from '../lib/llm.js'
import * as engine from '../lib/engine.js'
import { organizeForVolume } from '../lib/dialogue_md.js'
import { normalizeAliasList, targetFocusText, parseAliasSuggestion } from '../lib/util.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'))

let pass = 0, fail = 0
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? '  :: ' + extra : '')) }
  else { fail++; console.log('FAIL ' + name + (extra ? '  :: ' + extra : '')) }
}

// 1) 包与引擎基本一致
check('package name', pkg.name === 'dsh-golden-courtyard-forge')
check('engine exports present', typeof engine.createEngine === 'function' && typeof engine.apply === 'function' && Array.isArray(engine.inject))
check('package.json valid JSON / license', pkg.license === 'MIT' && pkg.private !== true)

// 2) 四区块默认值（调校版：profile 7 / dialogue 3 / story 7 / depth 7）
const ids = DEFAULT_BLOCKS.map(b => b.id)
check('4 default blocks', DEFAULT_BLOCKS.length === 4 && ids.join(',') === 'profile,dialogue,story,depth')
check('default blocks enabled', DEFAULT_BLOCKS.every(b => b.enabled !== false))
check('default block point counts', DEFAULT_BLOCKS.map(b => (b.points || []).length).join(',') === '7,3,7,7')
check('default blocks bind {{char}}', DEFAULT_BLOCKS.some(b => (b.points || []).join('').includes('{{char}}')))
check('default profile core/aesthetic points match current block content', DEFAULT_BLOCKS.find(b => b.id === 'profile').points[4].startsWith('角色核心：') && DEFAULT_BLOCKS.find(b => b.id === 'profile').points[5].startsWith('角色美学：'))

// 3) 数据集整理说明
const spec = datasetSpecMarkdown()
check('dataset spec is text', typeof spec === 'string' && spec.length > 200)
check('dataset spec contains canonical dirs', spec.includes('01_对话') && spec.includes('02_设定') && spec.includes('03_其他'))

// 4) 清洗：围栏/脚本/空行/JSON 容错
check('clean removes fence', !cleanString('```json\n{"a":1}\n```').includes('```'))
check('cleanString returns string', typeof cleanString('hello world') === 'string')
check('parseJsonLoose handles noise', parseJsonLoose('前言 {"a":1,"b":[2,3]} 后记')?.a === 1)

// 4b) callLLM：模型返回 finish 错误对象/普通对象时的可读错误与正常文本路径
const fakeLLM = (chunks) => ({ get: (name) => name === 'llm' ? { stream: async function* () { for (const c of chunks) yield c } } : undefined })
const callFake = async (chunks) => {
  try {
    return { ok: true, value: await callLLM(fakeLLM(chunks), { provider: 'minimax', model: 'MiniMax-M3.1-Flash' }, { system: 's', user: 'u', label: '测试', timeoutMs: 1000 }) }
  } catch (error) {
    return { ok: false, message: error.message }
  }
}
const authFail = await callFake([{ type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: '401 invalid api key' } } }])
check('callLLM surfaces finish error code and message', authFail.ok === false && authFail.message.includes('AUTH') && authFail.message.includes('401 invalid api key') && !authFail.message.includes('[object Object]'), authFail.message)
const objectFinish = await callFake([{ type: 'finish', reason: { kind: 'max-tokens', detail: 'limit' } }])
check('callLLM serializes non-error object finish reason', objectFinish.ok === false && objectFinish.message.includes('"kind":"max-tokens"') && !objectFinish.message.includes('[object Object]'), objectFinish.message)
const textOk = await callFake([{ type: 'text-delta', text: '你好' }, { type: 'finish', reason: { kind: 'stop' } }])
check('callLLM still collects text deltas and finish reason', textOk.ok === true && textOk.value.text === '你好' && textOk.value.finishReason?.kind === 'stop', JSON.stringify(textOk.value))

// 4c) 输出预算自适应 / 瞬时失败重试 / 立即失败 / 取消（全部脚本化，不访问网络）
const scriptedLLM = (script) => {
  const calls = []
  const ctx = { get: (name) => name === 'llm' ? { stream: (options) => { const i = calls.length; calls.push(options); const entry = script[Math.min(i, script.length - 1)]; return (async function* () { for (const c of entry) yield c })() } } : undefined }
  return { ctx, calls }
}
const rawCall = async (chunks, extra = {}) => {
  const h = scriptedLLM([chunks])
  try { return { ok: true, value: await callLLM(h.ctx, { provider: 'x', model: 'y' }, { system: 's', user: 'u', label: '测试', timeoutMs: 1000, ...extra }) } }
  catch (e) { return { ok: false, error: e } }
}
const reasoningOnly = await rawCall([{ type: 'reasoning-delta', text: '我先想想' }, { type: 'usage', usage: { inputTokens: 10, outputTokens: 8000 } }, { type: 'finish', reason: { kind: 'max-tokens' } }], { maxTokens: 8000 })
check('callLLM drops reasoning-only output and diagnoses empty max-tokens', reasoningOnly.ok === false && reasoningOnly.error.code === 'EMPTY_MAX_TOKENS' && reasoningOnly.error.reasoningChars === 4 && reasoningOnly.error.maxTokens === 8000 && reasoningOnly.error.message.includes('仅收到思考内容') && reasoningOnly.error.message.includes('8000 tokens'), reasoningOnly.error?.message || '')
const partialError = await rawCall([{ type: 'text-delta', text: '半' }, { type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER', message: 'boom' } } }])
check('callLLM rejects partial text on error finish', partialError.ok === false && partialError.error.code === 'LLM_FINISH_ERROR' && partialError.error.textChars === 1 && partialError.error.message.includes('不完整正文'), partialError.error?.message || '')
const partialAborted = await rawCall([{ type: 'text-delta', text: '半' }, { type: 'finish', reason: { kind: 'aborted' } }])
check('callLLM rejects partial text on aborted finish', partialAborted.ok === false && partialAborted.error.code === 'LLM_ABORTED' && partialAborted.error.textChars === 1, partialAborted.error?.message || '')

const retryRoute = { provider: 'x', model: 'y' }
const h1 = scriptedLLM([
  [{ type: 'reasoning-delta', text: '思考ing' }, { type: 'finish', reason: { kind: 'max-tokens' } }],
  [{ type: 'text-delta', text: '完成' }, { type: 'finish', reason: { kind: 'stop' } }],
])
const infos1 = []
const r1 = await callLLMWithRetry(h1.ctx, retryRoute, { system: 's', user: 'u', label: '升级', maxTokens: 8000, retries: 0, wait: async () => {}, onRetry: (i) => infos1.push(i) })
check('empty max-tokens doubles output budget and retries the call', r1.text === '完成' && h1.calls.length === 2 && h1.calls[0].maxTokens === 8000 && h1.calls[1].maxTokens === 16000 && infos1.length === 1 && infos1[0].kind === 'escalate' && infos1[0].nextBudget === 16000 && r1.budgetEscalations === 1 && r1.attempts === 2 && r1.maxTokens === 16000, JSON.stringify({ budgets: h1.calls.map(c => c.maxTokens), infos: infos1.map(i => i.kind) }))

const h2 = scriptedLLM([
  [{ type: 'text-delta', text: '半截旧正文' }, { type: 'finish', reason: { kind: 'max-tokens' } }],
  [{ type: 'reasoning-delta', text: '再想' }, { type: 'text-delta', text: '完整新正文' }, { type: 'finish', reason: { kind: 'stop' } }],
])
const infos2 = []
const r2 = await callLLMWithRetry(h2.ctx, retryRoute, { system: 's', user: 'u', label: '截断', maxTokens: 8000, retries: 0, wait: async () => {}, onRetry: (i) => infos2.push(i) })
check('truncated (max-tokens with text) is discarded and retried with a larger budget', r2.text === '完整新正文' && r2.truncated === false && h2.calls.map(c => c.maxTokens).join(',') === '8000,16000' && infos2.some(i => i.kind === 'escalate' && i.message.includes('正文可能被截断')), JSON.stringify({ budgets: h2.calls.map(c => c.maxTokens), text: r2.text }))

const h3 = scriptedLLM([[{ type: 'text-delta', text: '到上限的正文' }, { type: 'finish', reason: { kind: 'max-tokens' } }]])
const infos3 = []
const r3 = await callLLMWithRetry(h3.ctx, retryRoute, { system: 's', user: 'u', label: '封顶', maxTokens: 8000, maxTokensCap: 32000, retries: 0, wait: async () => {}, onRetry: (i) => infos3.push(i) })
check('budget escalation stops at cap and reports truncated result', r3.text === '到上限的正文' && r3.truncated === true && r3.maxTokens === 32000 && h3.calls.map(c => c.maxTokens).join(',') === '8000,16000,32000' && infos3.map(i => i.kind).join(',') === 'escalate,escalate,truncated', JSON.stringify({ budgets: h3.calls.map(c => c.maxTokens), infos: infos3.map(i => i.kind) }))

const h4 = scriptedLLM([
  [{ type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: '429 rate limited' } } }],
  [{ type: 'text-delta', text: '恢复后的正文' }, { type: 'finish', reason: { kind: 'stop' } }],
])
const infos4 = []; const waits4 = []
const r4 = await callLLMWithRetry(h4.ctx, retryRoute, { system: 's', user: 'u', label: '重试', maxTokens: 8000, retries: 2, wait: async (ms) => { waits4.push(ms) }, onRetry: (i) => infos4.push(i) })
check('transient error is retried with exponential backoff and succeeds', r4.text === '恢复后的正文' && r4.attempts === 2 && h4.calls.length === 2 && waits4.join(',') === '1500' && infos4.length === 1 && infos4[0].kind === 'retry' && infos4[0].attempt === 1 && infos4[0].delayMs === 1500 && infos4[0].message.includes('RATE_LIMIT'), JSON.stringify({ waits: waits4, infos: infos4.map(i => i.message) }))

const h5 = scriptedLLM([[{ type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: '429 rate limited' } } }]])
const infos5 = []; let e5 = null
try { await callLLMWithRetry(h5.ctx, retryRoute, { system: 's', user: 'u', label: '重试耗尽', retries: 2, wait: async () => {}, onRetry: (i) => infos5.push(i) }) } catch (e) { e5 = e }
check('exhausted retries rethrow the last readable error', e5 && e5.code === 'LLM_FINISH_ERROR' && e5.failureCode === 'RATE_LIMIT' && e5.retryable === false && h5.calls.length === 3 && infos5.length === 2 && e5.message.includes('429 rate limited'), e5?.message || '')

const h6 = scriptedLLM([[{ type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: '401 invalid api key' } } }]])
const infos6 = []; let e6 = null
try { await callLLMWithRetry(h6.ctx, retryRoute, { system: 's', user: 'u', label: '认证失败', retries: 3, wait: async () => {}, onRetry: (i) => infos6.push(i) }) } catch (e) { e6 = e }
check('auth failure is not retried', e6 && e6.failureCode === 'AUTH' && e6.retryable === false && h6.calls.length === 1 && infos6.length === 0 && e6.message.includes('AUTH'), e6?.message || '')

const abortedController = new AbortController(); abortedController.abort()
const h7 = scriptedLLM([[{ type: 'text-delta', text: '不应出现' }, { type: 'finish', reason: { kind: 'stop' } }]])
let e7 = null
try { await callLLMWithRetry(h7.ctx, retryRoute, { system: 's', user: 'u', signal: abortedController.signal, retries: 3, wait: async () => {} }) } catch (e) { e7 = e }
check('pre-aborted signal stops before any model call or retry', e7 && e7.name === 'AbortError' && h7.calls.length === 0, e7?.name || '')

// 5) 分卷全读：切卷不跨文件 / 引用覆盖核对
const mk = (n, file, chars = 100) => ({ id: 'S' + String(n).padStart(4, '0'), no: n, file, fileTitle: file, file: file, group: 'g', sceneNo: n, chars, text: 'x' })
const scenes = [mk(1, 'a.md'), mk(2, 'a.md'), mk(3, 'a.md'), mk(4, 'b.md')]
const vols = buildVolumes(scenes, 150)
check('buildVolumes splits by budget and file', vols.length >= 3 && vols.every(v => v.scenes.length > 0 && v.scenes.every(s => s.file === v.file)), vols.map(v => v.scenes.map(s => s.id).join('+')).join(' | '))
check('buildVolumes numbering', vols.every((v, i) => v.no === i + 1) && vols[0].first === 'S0001')
const ids3 = citedSceneIds('笔记：[场景 S0001] 和 [场景 S0002] 重复 [场景 S0001] 以及非法 S9999 [场景 S0003]', ['S0001', 'S0002', 'S0003'])
check('citedSceneIds valid-only set', ids3 instanceof Set && ids3.size === 3 && ids3.has('S0001') && !ids3.has('S9999'))
const missing = packMissingScenes(scenes.filter(s => !ids3.has(s.id)), 1000)
check('packMissingScenes returns array', Array.isArray(missing) || Array.isArray(missing.scenes))

// 6) 极速抽样与目标角色统计
check('FAST_TUNING defined', typeof FAST_TUNING === 'object' && FAST_TUNING !== null)
const st = targetStatsFor({ text: '爱莉希雅：你好\n芽衣：你好', lines: 2, chars: 15 }, '爱莉希雅')
check('targetStatsFor counts mentions', st && (st.mentions >= 1 || st.lines >= 1), JSON.stringify(st))

// 7) 大目录扫描：worker 线程执行（不阻塞主线程）、fileList 截断、总量上限提示
const pd = pendingDetection(path.join(here, 'dataset'))
check('pendingDetection placeholder', pd.pending === true && pd.kind === 'pending' && pd.exists === false && pd.fileList.length === 0 && pd.notes.length === 1 && pd.overTotalLimit === false)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'courtyard-scan-'))
try {
  for (let i = 0; i < 305; i++) fs.writeFileSync(path.join(tmpDir, 'line_' + String(i).padStart(3, '0') + '.txt'), 'NPC：hello ' + i + '\n')
  const detDirect = detectDataset(tmpDir, { mode: 'loose', maxTotalBytes: 10 })
  check('detectDataset caps fileList at 300', detDirect.fileList.length === 300 && detDirect.fileListTotal === 305 && detDirect.files === 305, `list=${detDirect.fileList.length}, total=${detDirect.fileListTotal}`)
  check('detectDataset notes over-limit', (detDirect.notes || []).some(n => n.includes('语料库总量上限')))
  check('detectDataset flags overTotalLimit', detDirect.overTotalLimit === true && datasetSummaryText(detDirect).includes('超过语料库总量上限'))
  const wdet = await new Promise((resolve) => {
    const w = new Worker(new URL('../lib/detect-worker.js', import.meta.url), { workerData: { dir: tmpDir, mode: 'loose', maxTotalBytes: 10 } })
    w.once('message', (m) => resolve(m))
    w.once('error', (e) => resolve({ ok: false, error: String(e?.message ?? e) }))
  })
  check('worker thread detects dataset', wdet && wdet.ok === true && wdet.det && wdet.det.files === 305 && wdet.det.fileList.length === 300 && wdet.det.kind === 'loose', wdet && wdet.error ? wdet.error : '')
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
}

// 8) 自动整理成「可分卷全读」的对话 Markdown（不调用模型；原始文件不变）
const wsAuto = fs.mkdtempSync(path.join(os.tmpdir(), 'courtyard-autovol-'))
try {
  const srcA = path.join(wsAuto, 'sourceA')
  fs.mkdirSync(path.join(srcA, '01_对话'), { recursive: true })
  fs.mkdirSync(path.join(srcA, '02_设定'), { recursive: true })
  const rawDialogue = '昔涟：愿你不虚此行。\n苏：这是属于我们的故事。\n'
  fs.writeFileSync(path.join(srcA, '01_对话', '开场对话.txt'), rawDialogue)
  fs.writeFileSync(path.join(srcA, '02_设定', '设定.md'), '# 设定\n昔涟是故事的主角。\n')
  const outA = path.join(wsAuto, 'volume_ready_probe')
  const orgA = organizeForVolume(srcA, outA)
  check('organizeForVolume generates parser-ready md', orgA.ok === true && orgA.mdFiles.length === 1 && orgA.scenes > 0 && fs.existsSync(path.join(outA, '01_game_dialogue_md', orgA.mdFiles[0])), orgA.error || '')
  const scA = parseDialogueScenes(outA)
  const volA = buildVolumes(scA, 48000)
  check('auto-organized md is readable by volume parser', scA.length === orgA.scenes && scA[0].text.includes('昔涟：愿你不虚此行') && volA.length >= 1)
  check('organizeForVolume copies other docs and leaves source untouched', fs.existsSync(path.join(outA, '02_设定', '设定.md')) && fs.readFileSync(path.join(srcA, '01_对话', '开场对话.txt'), 'utf8') === rawDialogue && !fs.existsSync(path.join(srcA, '01_game_dialogue_md')))
  check('organizeForVolume rejects target inside source', organizeForVolume(srcA, path.join(srcA, 'nested_out')).ok === false)

  const fakeCtx = { get() { return undefined }, effect() {}, tools: { register() {} } }
  const eng = engine.createEngine(fakeCtx, { workspaceDir: wsAuto })
  const cfgA = await eng.apiConfig({ dir: srcA })
  check('engine apiConfig sets dataset dir', cfgA.ok === true && cfgA.state.datasetDir === srcA && cfgA.state.volume.available === false && cfgA.state.volume.ready.usable === false)
  const auto = eng.apiOrganizeVolume()
  check('engine apiOrganizeVolume auto-organizes current dataset', auto.ok === true && auto.mdFiles.length === 1 && auto.scenes > 0 && auto.organizedDir === path.join(wsAuto, 'courtyard_forge', 'volume_ready'), auto.error || '')
  const svA = eng.apiState()
  check('state volume becomes available from auto-ready dir (read-only)', svA.datasetDir === srcA && svA.volume.available === true && svA.volume.usingReady === true && svA.volume.scenes === auto.scenes && svA.volume.volumesCount >= 1 && svA.volume.ready.usable === true && svA.volume.mdDir === auto.dialogueDir)
  check('state fast becomes available from auto-ready dir', svA.fast.available === true && svA.fast.usingReady === true && svA.fast.scenes === auto.scenes)

  const srcB = path.join(wsAuto, 'sourceB')
  fs.mkdirSync(path.join(srcB, '01_对话'), { recursive: true })
  fs.writeFileSync(path.join(srcB, '01_对话', '另一份.txt'), '昔涟：另一段故事。\n')
  const cfgB = await eng.apiConfig({ dir: srcB })
  check('switching dataset invalidates stale auto-ready output', cfgB.state.datasetDir === srcB && cfgB.state.volume.available === false && cfgB.state.volume.ready.usable === false && cfgB.state.volume.ready.exists === true)
  const cfgA2 = await eng.apiConfig({ dir: srcA })
  check('switching back reuses auto-ready output for its own source', cfgA2.state.volume.available === true && cfgA2.state.volume.usingReady === true && cfgA2.state.volume.scenes === auto.scenes)
  const auto2 = eng.apiOrganizeVolume()
  check('apiOrganizeVolume is repeatable (replaces its own output)', auto2.ok === true && auto2.scenes === auto.scenes && fs.readFileSync(path.join(srcA, '01_对话', '开场对话.txt'), 'utf8') === rawDialogue)

  // 9) 结果来源（provenance）：旧角色 / 旧对话源的结果不能阻塞当前提炼对象
  await eng.apiConfig({ targetChar: '爱莉希雅' })
  eng.apiResult({ id: 'profile', action: 'save', text: '# 爱莉希雅 · 角色档案\n旧角色结果' })
  let stProv = eng.apiState()
  check('legacy result without provenance counts for its own target', stProv.volume.withResult.includes('profile') && stProv.volume.pending.includes('dialogue') && stProv.volume.stale.length === 0)
  await eng.apiConfig({ targetChar: '昔涟' })
  stProv = eng.apiState()
  check('legacy result for another target is stale and pending', stProv.volume.pending.includes('profile') && !stProv.volume.withResult.includes('profile') && stProv.volume.stale.some(x => x.id === 'profile' && x.reason.includes('爱莉希雅')) && stProv.fast.stale.some(x => x.id === 'profile'))
  for (const id of ['profile', 'dialogue', 'story', 'depth']) eng.apiResult({ id, action: 'save', text: `# 昔涟 · ${id}\n旧版结果` })
  stProv = eng.apiState()
  check('legacy results headed by current target count as current', stProv.volume.pending.length === 0 && stProv.volume.withResult.length === 4 && stProv.volume.stale.length === 0)
  await eng.apiConfig({ provider: 'test', model: 'test-model' })
  const rv = await eng.apiVolume({})
  check('volume signals needRerun when every enabled block has a current result', rv.ok === false && rv.needRerun === true && Array.isArray(rv.rerunBlocks) && rv.rerunBlocks.length === 4 && String(rv.error || '').includes('重跑'), rv.error || '')
  const rf = await eng.apiFast({})
  check('fast signals needRerun when every enabled block has a current result', rf.ok === false && rf.needRerun === true && Array.isArray(rf.rerunBlocks) && rf.rerunBlocks.length === 4, rf.error || '')
  // 写入带来源记录的结果（等价于一次真实的对话模式提炼），验证匹配与失效
  const rfile = path.join(wsAuto, 'courtyard_forge', 'results.json')
  const saved = JSON.parse(fs.readFileSync(rfile, 'utf8'))
  const mdDir = stProv.volume.mdDir
  const mdNames = fs.readdirSync(mdDir).filter(f => /\.md$/i.test(f) && !/^(00_|99_)/.test(f)).sort()
  const mdSig = mdDir + '|' + mdNames.map(f => { const stt = fs.statSync(path.join(mdDir, f)); return f + ':' + stt.size + ':' + stt.mtimeMs }).join(',')
  saved.provenance = { story: { targetChar: '昔涟', sourceKind: 'dialogue', sourceKey: mdSig, mdDir, mode: 'volume', runId: 'test_run', at: new Date().toISOString() } }
  fs.writeFileSync(rfile, JSON.stringify(saved, null, 2))
  const engP = engine.createEngine(fakeCtx, { workspaceDir: wsAuto })
  let stP = engP.apiState()
  check('provenance for current target + current dialogue source counts as current', stP.volume.withResult.includes('story') && stP.volume.pending.length === 0 && stP.volume.stale.length === 0)
  saved.provenance.story.targetChar = '凯文'
  fs.writeFileSync(rfile, JSON.stringify(saved, null, 2))
  stP = engine.createEngine(fakeCtx, { workspaceDir: wsAuto }).apiState()
  check('provenance for another target is stale', stP.volume.stale.some(x => x.id === 'story' && x.reason.includes('凯文')) && stP.volume.pending.includes('story'))
  saved.provenance.story.targetChar = '昔涟'; saved.provenance.story.sourceKey = mdSig + '|changed'
  fs.writeFileSync(rfile, JSON.stringify(saved, null, 2))
  stP = engine.createEngine(fakeCtx, { workspaceDir: wsAuto }).apiState()
  check('provenance for changed dialogue source is stale', stP.volume.stale.some(x => x.id === 'story' && x.reason.includes('对话源')) && stP.volume.pending.includes('story'))
  saved.provenance.story.sourceKey = mdSig
  fs.writeFileSync(rfile, JSON.stringify(saved, null, 2))
  const engBack = engine.createEngine(fakeCtx, { workspaceDir: wsAuto })
  check('restored matching provenance counts as current again', engBack.apiState().volume.withResult.includes('story'))
  // 版本快照保留 provenance；恢复旧版本时来源随之恢复；清空结果时一并清除
  engBack.apiResult({ id: 'story', action: 'save', text: '# 昔涟 · story\n新版结果' })
  let diskAfter = JSON.parse(fs.readFileSync(rfile, 'utf8'))
  check('result version snapshots keep provenance; manual save keeps provenance', (diskAfter.versions.story || []).some(v => v.provenance && v.provenance.sourceKey === mdSig && v.provenance.targetChar === '昔涟') && diskAfter.provenance.story && diskAfter.provenance.story.sourceKey === mdSig)
  await engBack.apiConfig({ targetChar: '凯文' })
  engBack.apiResult({ id: 'story', action: 'restore', index: 0 })
  let stBack = engBack.apiState()
  check('restoring a version restores its provenance (still stale for another target)', stBack.volume.stale.some(x => x.id === 'story' && x.reason.includes('昔涟') && x.reason.includes('凯文')))
  await engBack.apiConfig({ targetChar: '昔涟' })
  stBack = engBack.apiState()
  check('restored result becomes current again for its own target', stBack.volume.withResult.includes('story') && !stBack.volume.stale.some(x => x.id === 'story'))
  engBack.apiResult({ id: 'story', action: 'clear' })
  stBack = engBack.apiState()
  check('clearing a result also clears its provenance', !stBack.results.story && !stBack.resultProvenance.story && stBack.volume.pending.includes('story'))
  engBack.apiResult({ scope: 'all', action: 'clear-all' })
  stBack = engBack.apiState()
  check('clear-all clears both results and provenance', Object.keys(stBack.results).length === 0 && Object.keys(stBack.resultProvenance).length === 0)

  // 10) 导入本地语料：始终绑定所选目录，不再改成工作区里的 organized 副本
  const impS = await engBack.apiImport({ dir: srcA, mode: 'structured' })
  check('import structured dir binds the chosen source path', impS.ok === true && impS.imported === 2 && path.resolve(impS.datasetDir) === path.resolve(srcA) && impS.detectMode === 'structured' && impS.modeSwitched === false, JSON.stringify({ ok: impS.ok, error: impS.error, dir: impS.datasetDir, imported: impS.imported }))
  const looseSrc = path.join(wsAuto, 'looseImport', '昔涟_官方文本_新')
  fs.mkdirSync(path.join(looseSrc, '昔涟_官方文本', '01_对话'), { recursive: true })
  fs.writeFileSync(path.join(looseSrc, '昔涟_官方文本', '01_对话', '新对话.txt'), '昔涟：这是新导入的目录。\n苏：嗯。\n')
  const impL = await engBack.apiImport({ dir: looseSrc, mode: 'structured' })
  let stImp = engBack.apiState()
  check('import loose dir while structured: keeps chosen path, switches to loose, no organized copy', impL.ok === true && impL.modeSwitched === true && impL.detectMode === 'loose' && path.resolve(impL.datasetDir) === path.resolve(looseSrc) && path.resolve(stImp.datasetDir) === path.resolve(looseSrc) && stImp.detectMode === 'loose' && impL.imported === 1 && !fs.existsSync(path.join(wsAuto, 'courtyard_forge', 'organized')), JSON.stringify({ ok: impL.ok, error: impL.error, mode: impL.detectMode, dir: impL.datasetDir }))
  const autoL = engBack.apiOrganizeVolume()
  stImp = engBack.apiState()
  check('volume auto-organize follows the newly imported loose dir', autoL.ok === true && autoL.scenes >= 1 && path.resolve(autoL.sourceDir) === path.resolve(looseSrc) && stImp.volume.available === true && stImp.volume.scenes === autoL.scenes && stImp.volume.mdDir === autoL.dialogueDir && path.resolve(stImp.datasetDir) === path.resolve(looseSrc), JSON.stringify({ ok: autoL.ok, error: autoL.error, sourceDir: autoL.sourceDir, scenes: autoL.scenes }))
  const impBad = await engBack.apiImport({ dir: path.join(wsAuto, 'no-such-dir'), mode: 'loose' })
  check('failed import leaves the previous dataset dir untouched', impBad.ok === false && path.resolve(engBack.apiState().datasetDir) === path.resolve(looseSrc))
  const impS2 = await engBack.apiImport({ dir: srcA, mode: 'structured' })
  stImp = engBack.apiState()
  check('re-importing another local dir updates datasetDir and invalidates the old ready output', impS2.ok === true && path.resolve(stImp.datasetDir) === path.resolve(srcA) && stImp.detectMode === 'structured' && stImp.volume.available === false && stImp.volume.ready.usable === false, JSON.stringify({ ok: impS2.ok, error: impS2.error, dir: stImp.datasetDir, avail: stImp.volume.available }))
} finally {
  try { fs.rmSync(wsAuto, { recursive: true, force: true }) } catch {}
}

// 11) 分卷全读端到端（脚本化模型）：空正文 max-tokens → 自动提高输出预算 → 继续完成，不再一次失败就整任务中断
const wsRun = fs.mkdtempSync(path.join(os.tmpdir(), 'courtyard-llmrun-'))
try {
  const srcRun = path.join(wsRun, 'dataset')
  fs.mkdirSync(path.join(srcRun, '01_对话'), { recursive: true })
  fs.mkdirSync(path.join(srcRun, '02_设定'), { recursive: true })
  fs.writeFileSync(path.join(srcRun, '01_对话', '开场对话.txt'), '昔涟：愿你不虚此行。\n苏：这是属于我们的故事。\n')
  fs.writeFileSync(path.join(srcRun, '02_设定', '设定.md'), '# 设定\n昔涟是故事的主角。\n')
  const refs = Array.from({ length: 20 }, (_, i) => `[场景 S${String(i + 1).padStart(4, '0')}] 记录`).join('\n')
  const streamedOptions = []
  const runCtx = {
    get(name) {
      if (name !== 'llm') return undefined
      return {
        stream(options) {
          streamedOptions.push({ maxTokens: options.maxTokens, reasoningEffort: options.reasoningEffort, prompt: options.messages?.[0]?.content?.[0]?.text || '' })
          const n = streamedOptions.length
          return (async function* () {
            if (n === 1) { yield { type: 'reasoning-delta', text: '先思考很久' }; yield { type: 'finish', reason: { kind: 'max-tokens' } }; return }
            if (n === 2) { yield { type: 'reasoning-delta', text: '整理逐场笔记' }; yield { type: 'text-delta', text: '逐场笔记：\n' + refs }; yield { type: 'finish', reason: { kind: 'stop' } }; return }
            yield { type: 'text-delta', text: '# 昔涟 · 角色档案\n' + refs }; yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
        async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'medium', name: 'Medium' }, { id: 'low', name: 'Low' }], defaultEffort: 'medium' } } },
      }
    },
    effect() {},
    tools: { register() {} },
  }
  const engRun = engine.createEngine(runCtx, { workspaceDir: wsRun })
  await engRun.apiConfig({ dir: srcRun, targetChar: '昔涟', provider: 'test', model: 'test-model', runMode: 'volume', retries: 1, maxTokens: 6000, temperature: 0.2 })
  const startRun = await engRun.apiVolume({ blocks: ['profile'] })
  let runState = engRun.apiState()
  for (let i = 0; i < 200 && runState.job && ['running', 'pending'].includes(runState.job.status); i++) {
    await new Promise(r => setTimeout(r, 100))
    runState = engRun.apiState()
  }
  const jobEnd = runState.job
  if (jobEnd && ['running', 'pending'].includes(jobEnd.status)) { try { engRun.apiCancel() } catch {} }
  check('volume job recovers from empty max-tokens via budget escalation and completes', startRun.ok === true && jobEnd?.status === 'done' && streamedOptions.length === 3 && streamedOptions.map(x => x.maxTokens).join(',') === '8000,16000,10000' && String(runState.results?.profile || '').includes('[场景 S0001]') && (jobEnd.logs || []).some(l => String(l).includes('输出预算升级')) && runState.volume?.withResult?.includes('profile'), JSON.stringify({ ok: startRun.ok, startError: startRun.error, status: jobEnd?.status, error: jobEnd?.error, budgets: streamedOptions.map(x => x.maxTokens), logs: (jobEnd?.logs || []).slice(-6) }))
  check('engine auto applies the lowest declared reasoning effort to model calls', streamedOptions.every(x => x.reasoningEffort === 'low') && (jobEnd.logs || []).some(l => String(l).includes('已应用「low」')), JSON.stringify({ efforts: streamedOptions.map(x => x.reasoningEffort), logs: (jobEnd?.logs || []).slice(0, 2) }))
  const cfgReason = await engRun.apiConfig({ reasoningEffort: 'medium' })
  check('apiConfig persists reasoningEffort in state.settings', cfgReason.ok === true && engRun.apiState().settings?.reasoningEffort === 'medium', JSON.stringify(engRun.apiState().settings || {}))
  await engRun.apiConfig({ reasoningEffort: 'not a valid value' })
  check('invalid reasoningEffort falls back to auto', engRun.apiState().settings?.reasoningEffort === 'auto')

  // 12) 重新开始：把旧结果归档到版本历史、清空当前结果，并从第 1 卷重跑全部启用区块
  const restartBefore = streamedOptions.length
  const restartStart = await engRun.apiVolume({ restart: true })
  const restartedId = restartStart.job && restartStart.job.id
  let rsRestart = engRun.apiState()
  for (let i = 0; i < 200 && restartStart.ok && restartedId; i++) {
    const jj = rsRestart.job
    if (jj && jj.id === restartedId && !['running', 'pending'].includes(jj.status)) break
    await new Promise(r => setTimeout(r, 100))
    rsRestart = engRun.apiState()
  }
  const restartJob = rsRestart.job || {}
  const restartFiles = JSON.parse(fs.readFileSync(path.join(wsRun, 'courtyard_forge', 'results.json'), 'utf8'))
  check('volume restart ignores existing results, reruns every enabled block from scratch and overwrites them', restartStart.ok === true && !!restartedId && restartedId !== startRun.job?.id && restartJob.id === restartedId && restartJob.status === 'done' && restartJob.blocks?.join(',') === 'profile,dialogue,story,depth' && streamedOptions.length === restartBefore + 8 && ['profile', 'dialogue', 'story', 'depth'].every(id => String(rsRestart.results?.[id] || '').includes('[场景 S0001]')), JSON.stringify({ ok: restartStart.ok, startError: restartStart.error, id: restartedId, status: restartJob.status, error: restartJob.error, blocks: restartJob.blocks, added: streamedOptions.length - restartBefore }))
  check('restart archives old results in version history with a restart reason and logs it', (restartFiles.versions?.profile || []).some(v => String(v.reason || '').includes('重新开始') && String(v.content || '').includes('[场景 S0001]')) && (restartJob.logs || []).some(l => String(l).includes('重新开始：已把 1 个区块的旧结果存入版本历史')), JSON.stringify({ versions: (restartFiles.versions?.profile || []).map(v => v.reason), logs: (restartJob.logs || []).filter(l => String(l).includes('重新开始')) }))
  check('tool schema exposes restart as a boolean option', engRun.toolDef().parameters?.properties?.restart?.type === 'boolean')
  const fastBefore = streamedOptions.length
  const fastRestart = await engRun.apiFast({ restart: true })
  const fastRestartId = fastRestart.job && fastRestart.job.id
  let rsFastRestart = engRun.apiState()
  for (let i = 0; i < 200 && fastRestart.ok && fastRestartId; i++) {
    const jj = rsFastRestart.job
    if (jj && jj.id === fastRestartId && !['running', 'pending'].includes(jj.status)) break
    await new Promise(r => setTimeout(r, 100))
    rsFastRestart = engRun.apiState()
  }
  check('fast restart also reruns every enabled block from scratch', fastRestart.ok === true && !!fastRestartId && rsFastRestart.job?.id === fastRestartId && rsFastRestart.job?.status === 'done' && rsFastRestart.job?.blocks?.length === 4 && streamedOptions.length === fastBefore + 4, JSON.stringify({ ok: fastRestart.ok, startError: fastRestart.error, status: rsFastRestart.job?.status, error: rsFastRestart.job?.error, added: streamedOptions.length - fastBefore }))
} finally {
  try { fs.rmSync(wsRun, { recursive: true, force: true }) } catch {}
}

// 10) 推理强度（思考预算）：归一化 / 选择 / 模型能力 / 下发
check('normalizeReasoningEffort accepts auto + canonical efforts and rejects garbage', normalizeReasoningEffort('AUTO') === 'auto' && normalizeReasoningEffort('') === 'auto' && normalizeReasoningEffort('off') === 'off' && normalizeReasoningEffort('HIGH') === 'high' && normalizeReasoningEffort('not a valid value') === 'auto')
const rInfo = { reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }, { id: 'off', name: 'Off' }], defaultEffort: 'low' } }
const pickAuto = pickReasoningEffort(rInfo, 'auto')
check('pickReasoningEffort auto chooses the lowest declared effort (off)', pickAuto.effort === 'off' && pickAuto.fallback === false && pickAuto.requested === 'auto' && pickAuto.supported.join(',') === 'high,low,off')
const pickLow = pickReasoningEffort(rInfo, 'low')
check('pickReasoningEffort honors an explicit supported effort', pickLow.effort === 'low' && pickLow.fallback === false && pickLow.note === '')
const pickBad = pickReasoningEffort(rInfo, 'max')
check('pickReasoningEffort falls back to the lowest effort when unsupported (with note)', pickBad.effort === 'off' && pickBad.fallback === true && pickBad.note.includes('max') && pickBad.note.includes('off'))
const pickNone = pickReasoningEffort(null, 'auto')
const pickNoneExplicit = pickReasoningEffort({}, 'low')
check('pickReasoningEffort leaves the field unset when the model declares no efforts', pickNone.effort === null && pickNone.note === '' && pickNoneExplicit.effort === null && pickNoneExplicit.note.includes('未声明'))
const rCtx = {
  get(name) {
    if (name !== 'llm') return undefined
    return {
      stream() { return null },
      async listProviders() { return [{ provider: 'minimax', displayName: 'minimax' }, { provider: 'plain', displayName: 'Plain' }] },
      async listModels(provider) {
        if (provider === 'minimax') return [{ id: 'MiniMax-M3.1-Flash', name: 'M3.1 Flash', contextWindow: 1000000 }, { id: 'MiniMax-M2.7', name: 'M2.7', contextWindow: 204800 }]
        return [{ id: 'plain-model', name: 'plain-model' }]
      },
      async resolveModelInfo(provider, id) {
        if (id === 'MiniMax-M3.1-Flash') return { reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } }
        if (id === 'MiniMax-M2.7') return { reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }], defaultEffort: 'off' } }
        throw new Error('no model info')
      },
    }
  },
}
const rCatalog = await listModelCatalog(rCtx)
const mFlash = rCatalog.providers.find(p => p.provider === 'minimax')?.models?.find(m => m.id === 'MiniMax-M3.1-Flash')
const mPlain = rCatalog.providers.find(p => p.provider === 'plain')?.models?.find(m => m.id === 'plain-model')
check('listModelCatalog exposes declared reasoning efforts without breaking plain models', rCatalog.ok === true && mFlash?.reasoning?.efforts?.map(e => e.id).join(',') === 'off,low,high' && mFlash?.reasoning?.defaultEffort === 'low' && mPlain?.reasoning === null, JSON.stringify({ providers: rCatalog.providers }))
const rrAuto = await resolveRouteReasoning(rCtx, { provider: 'minimax', model: 'MiniMax-M3.1-Flash' }, 'auto')
const rrHigh = await resolveRouteReasoning(rCtx, { provider: 'minimax', model: 'MiniMax-M3.1-Flash' }, 'high')
const rrUnsupported = await resolveRouteReasoning(rCtx, { provider: 'minimax', model: 'MiniMax-M3.1-Flash' }, 'max')
const rrPlain = await resolveRouteReasoning(rCtx, { provider: 'plain', model: 'plain-model' }, 'auto')
const rrNoCtx = await resolveRouteReasoning({ get() { return undefined } }, { provider: 'x', model: 'y' }, 'auto')
check('resolveRouteReasoning applies auto/explicit/fallback/unsupported cleanly', rrAuto.effort === 'off' && rrHigh.effort === 'high' && rrUnsupported.effort === 'off' && rrUnsupported.fallback === true && rrPlain.effort === null && rrNoCtx.effort === null)
const streamOpts = []
const sCtx = { get(n) { return n === 'llm' ? { stream(opts) { streamOpts.push(opts); return (async function* () { yield { type: 'text-delta', text: 'ok' }; yield { type: 'finish', reason: { kind: 'stop' } } })() } } : undefined } }
await callLLM(sCtx, { provider: 'p', model: 'm', reasoningEffort: 'off' }, { system: 's', user: 'u', maxTokens: 100 })
await callLLM(sCtx, { provider: 'p', model: 'm', reasoningEffort: 'auto' }, { system: 's', user: 'u', maxTokens: 100 })
await callLLM(sCtx, { provider: 'p', model: 'm' }, { system: 's', user: 'u', maxTokens: 100 })
check('callLLM passes explicit/route reasoningEffort to llm.stream and never forwards auto', streamOpts[0].reasoningEffort === 'off' && !('reasoningEffort' in streamOpts[1]) && !('reasoningEffort' in streamOpts[2]))

// 12) 角色其他称呼（别名）：规范化 / 模型建议解析 / 匹配 / 抽样 / 提示词 / 引擎保存
const normAliases = normalizeAliasList('昔涟', ['迷迷', ' 德缪歌 ', '昔涟', '迷迷', '"昔涟"', 'MIMI', 'mimi', '   ', '这是一个超过十二个字长度的称呼会被截断'])
const manyAliases = normalizeAliasList('本名', Array.from({ length: 20 }, (_, i) => '别称' + i))
check('normalizeAliasList trims, dedupes case-insensitively, drops canonical name, caps 12 items x 12 chars', normAliases[0] === '迷迷' && normAliases[1] === '德缪歌' && normAliases[2] === 'MIMI' && normAliases.every(x => x !== '昔涟' && x.length <= 12) && manyAliases.length === 12, JSON.stringify(normAliases))
const suggested = parseAliasSuggestion('好的，候选如下：\n```json\n["德缪歌", "迷迷", "迷迷"]\n```')
const suggested2 = parseAliasSuggestion('别名列表：\n{"aliases":["德缪歌","Cyrene"]}')
check('parseAliasSuggestion reads JSON arrays / {"aliases":[...]} from model replies', suggested.join(',') === '德缪歌,迷迷,迷迷' && suggested2.join(',') === '德缪歌,Cyrene', JSON.stringify(suggested))
const focusWithAlias = targetFocusText('昔涟', ['迷迷', '德缪歌'])
check('targetFocusText adds a merge-attribution rule for aliases', focusWithAlias.includes('同一角色的其他称呼 / 别名：迷迷、德缪歌') && focusWithAlias.includes('不要当作无关他人') && targetFocusText('', ['迷迷']) === '')
const statAlias = targetStatsFor({ speakerStats: new Map([['德缪歌', { lines: 2, chars: 10 }], ['迷迷', { lines: 1, chars: 5 }]]), text: '昔涟：德缪歌与迷迷' }, '昔涟', ['德缪歌', '迷迷'])
const statNoAlias = targetStatsFor({ speakerStats: new Map([['德缪歌', { lines: 2, chars: 10 }], ['迷迷', { lines: 1, chars: 5 }]]), text: '昔涟：德缪歌与迷迷' }, '昔涟')
check('targetStatsFor counts alias speakers and mentions', statAlias.lines === 3 && statAlias.chars === 15 && statAlias.mentions === 3 && statNoAlias.lines === 0 && statNoAlias.mentions === 1, JSON.stringify({ statAlias, statNoAlias }))
const wsAlias = fs.mkdtempSync(path.join(os.tmpdir(), 'courtyard-alias-'))
try {
  const aliasDataset = path.join(wsAlias, 'dataset')
  fs.mkdirSync(path.join(aliasDataset, '01_game_dialogue_md'), { recursive: true })
  fs.writeFileSync(path.join(aliasDataset, '01_game_dialogue_md', '01_记忆.md'), ['记忆的碎片', '【往世乐土】', '场景 1', '德缪歌：我会记得你。', '迷迷：不要害怕。', '路人：你好。', '', '场景 2', '路人：今天天气不错。'].join('\n'))
  const aScenes = parseDialogueScenes(aliasDataset)
  const pickNo = pickFastScenes(aScenes, 'dialogue', 4000, '昔涟')
  const pickWith = pickFastScenes(aScenes, 'dialogue', 4000, '昔涟', ['迷迷', '德缪歌'])
  check('pickFastScenes includes scenes spoken by aliases (dialogue sampling)', aScenes.length === 2 && pickNo.pool === 0 && pickWith.pool === 1 && pickWith.picked.length === 1 && pickWith.aliases.join(',') === '迷迷,德缪歌', JSON.stringify({ aScenes: aScenes.length, pickNo: pickNo.pool, pickWith: pickWith.pool, aliases: pickWith.aliases }))
  const profBlock = DEFAULT_BLOCKS.find(b => b.id === 'profile')
  const fPrompt = buildFastPrompt(profBlock, pickWith.picked, { kind: 'profile', targetChar: '昔涟', targetAliases: ['迷迷', '德缪歌'] })
  const bPrompt = blockPrompt(profBlock, 'merge', 1, 1, { targetChar: '昔涟', targetAliases: ['迷迷', '德缪歌'] })
  const aPrompt = auditPrompt('# 候选', { targetChar: '昔涟', targetAliases: ['迷迷', '德缪歌'] })
  const vNote = buildVolumeNotePrompt(profBlock, { vol: { no: 1, title: '记忆的碎片', scenes: [aScenes[0]], chars: aScenes[0].chars }, totalVols: 1, totalScenes: 2, targetChar: '昔涟', targetAliases: ['迷迷', '德缪歌'] })
  const vSupp = buildSupplementPrompt(profBlock, { scenes: [aScenes[0]], round: 1, part: 1, parts: 1, totalScenes: 2, targetChar: '昔涟', targetAliases: ['迷迷', '德缪歌'] })
  const vMerge = buildMergePrompt(profBlock, { kind: 'profile', notes: [], totalScenes: 2, totalChars: 500, coverage: {}, targetChar: '昔涟', targetAliases: ['迷迷', '德缪歌'] })
  const aliasRule = '同一角色的其他称呼 / 别名：迷迷、德缪歌'
  check('fast / chunk / audit / volume note / supplement prompts all carry alias attribution rules', fPrompt.user.includes(aliasRule) && bPrompt.includes(aliasRule) && aPrompt.includes('已知 昔涟 的其他称呼 / 别名：迷迷、德缪歌') && JSON.stringify(vNote).includes(aliasRule) && JSON.stringify(vSupp).includes(aliasRule))
  check('volume merge prompt carries alias attribution rules', JSON.stringify(vMerge).includes('原文里也可能以 迷迷、德缪歌 等称呼出现'))
  const aliasCtx = { get() { return undefined }, effect() {}, tools: { register() {} } }
  const engAlias = engine.createEngine(aliasCtx, { workspaceDir: wsAlias })
  const ac1 = await engAlias.apiConfig({ dir: aliasDataset, mode: 'loose', targetChar: '昔涟', targetAliases: ['迷迷', '德缪歌', '昔涟', '迷迷'] })
  let ast = engAlias.apiState()
  check('apiConfig saves normalized targetAliases and volumeInfo counts alias-matched scenes', ac1.ok === true && ast.settings.targetChar === '昔涟' && ast.settings.targetAliases.join(',') === '迷迷,德缪歌' && ast.aliasMap['昔涟'].join(',') === '迷迷,德缪歌' && ast.volume.targetMatched === 1, JSON.stringify({ ok: ac1.ok, error: ac1.error, aliases: ast.settings.targetAliases, map: ast.aliasMap, matched: ast.volume.targetMatched, avail: ast.volume.available }))
  await engAlias.apiConfig({ targetAliases: ['德缪歌'] })
  ast = engAlias.apiState()
  check('apiConfig without targetChar updates aliases of the current target', ast.settings.targetChar === '昔涟' && ast.settings.targetAliases.join(',') === '德缪歌')
  const engAlias2 = engine.createEngine(aliasCtx, { workspaceDir: wsAlias })
  let ast2 = engAlias2.apiState()
  check('saved aliases survive an engine reload (persisted in state.json)', ast2.settings.targetAliases.join(',') === '德缪歌' && ast2.volume.targetMatched === 1)
  await engAlias2.apiConfig({ targetAliases: [] })
  ast2 = engAlias2.apiState()
  check('clearing targetAliases removes alias-based scene matches', ast2.settings.targetAliases.length === 0 && ast2.volume.targetMatched === 0)
} finally {
  try { fs.rmSync(wsAlias, { recursive: true, force: true }) } catch {}
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
