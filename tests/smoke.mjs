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
import { DEFAULT_BLOCKS, DEFAULT_OPTIONS, cleanString } from '../lib/pro.js'
import { buildVolumes, citedSceneIds, packMissingScenes } from '../lib/volume.js'
import { FAST_TUNING, targetStatsFor } from '../lib/fast.js'
import { parseJsonLoose } from '../lib/llm.js'
import * as engine from '../lib/engine.js'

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

// 3) 数据集整理说明
const spec = datasetSpecMarkdown()
check('dataset spec is text', typeof spec === 'string' && spec.length > 200)
check('dataset spec contains canonical dirs', spec.includes('01_对话') && spec.includes('02_设定') && spec.includes('03_其他'))

// 4) 清洗：围栏/脚本/空行/JSON 容错
check('clean removes fence', !cleanString('```json\n{"a":1}\n```').includes('```'))
check('cleanString returns string', typeof cleanString('hello world') === 'string')
check('parseJsonLoose handles noise', parseJsonLoose('前言 {"a":1,"b":[2,3]} 后记')?.a === 1)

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

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
