/* 黄金庭院工坊 · 角色资料提炼工作台 Pro（服务端版前端，纯原生 JS） */
(() => {
  'use strict'
  const $ = (id) => document.getElementById(id)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const fmt = (n) => { n = Number(n) || 0; if (Math.abs(n) >= 1e8) return (n / 1e8).toFixed(2) + ' 亿'; if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(2) + ' 万'; return n.toLocaleString('zh-CN') }
  const fmtBytes = (n) => { n = Number(n) || 0; if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB'; if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'; return n + ' B' }
  const fmtTime = (t) => { if (!t) return ''; const d = new Date(t); if (isNaN(d.getTime())) return String(t); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }

  let S = null
  let tab = 'ingest'
  let catalog = null
  let catalogLoading = false
  let blocksLocal = null
  let dirty = new Set()
  let localResults = {}
  let pendingRender = false
  let pollHandle = null
  let pollBusy = false
  let toastTimer = null
  let busy = false
  let autoOrganizing = false
  let aliasBusy = false
  let aliasDraft = null
  let aliasNote = ''
  let pvLayer = null          // 预览浮层容器（挂在 body 下，不受 #main 重绘影响）
  let pvZ = 60                // 预览窗口层级递增
  let pvOpen = []             // 当前打开的预览窗口 [{el,dir,file,content,title}]
  let diffHTML = {}           // blockId -> html
  let exportSel = null        // last export runId
  let exportOpen = {}         // key(outDir) -> 是否展开历史导出记录（未设置时默认展开最新一条）
  let distillResult = null    // ⑦ 蒸馏结果全文（/api/distill/result）
  let distillResultLoading = false
  let distillEdit = false
  let distillExportDir = ''

  /* ------------------------------ 基础请求 ------------------------------ */

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' })
    const t = await r.text()
    try { return JSON.parse(t) } catch { return { ok: false, error: '响应不是 JSON：' + t.slice(0, 160) } }
  }
  async function postJSON(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-courtyard-forge': '1' }, body: JSON.stringify(body || {}) })
    const t = await r.text()
    try { return JSON.parse(t) } catch { return { ok: false, error: '响应不是 JSON：' + t.slice(0, 160) } }
  }
  function toast(msg) {
    const el = $('toast'); if (!el) return
    el.textContent = String(msg)
    el.classList.add('show')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => el.classList.remove('show'), 3800)
  }
  function setState(st, opts = {}) {
    if (!st || !st.ok) return
    S = st
    if (opts.resetBlocks || !blocksLocal) blocksLocal = st.blocks ? JSON.parse(JSON.stringify(st.blocks)) : null
    localResults = Object.assign({}, st.results || {})
  }
  function sig(st) {
    return [st.job ? st.job.status : '', st.job ? st.job.runId : '', st.job ? st.job.percent : '', st.job ? st.job.stage : '',
      st.lastRun ? st.lastRun.runId : '', st.recordsTotal, st.recordsChars, st.chunks ? st.chunks.count : 0, st.corpus ? st.corpus.count : 0,
      st.lastOutputs ? st.lastOutputs.generatedAt : '', Object.keys(st.results || {}).length, JSON.stringify(st.resultsInfo || {}),
      (st.exportHistory || []).map((e) => e.runId + '@' + e.generatedAt + ':' + (e.files || []).length).join(','),
      st.detection ? st.detection.isOrganized : '', st.detection ? st.detection.kind : '', st.detection ? st.detection.ready : '', st.detectMode, st.datasetDir, st.settings ? st.settings.provider : '', st.settings ? st.settings.model : '',
      st.settings ? st.settings.runMode : '', st.settings ? st.settings.reasoningEffort : '', st.settings ? (st.settings.targetChar || '') + '/' + ((st.settings.targetAliases) || []).join(',') : '',
st.volume ? [st.volume.volumesCount, st.volume.estCalls, st.volume.targetMatched, (st.volume.volumes || []).length].join('/') : '',
      st.volume ? ['V', st.volume.available ? 1 : 0, st.volume.usingReady ? 1 : 0, st.volume.mdDir || '', (st.volume.ready && st.volume.ready.usable) ? 1 : 0].join('/') : 'V/0',
      st.fast ? ['F', st.fast.available ? 1 : 0, st.fast.usingReady ? 1 : 0, st.fast.scenes || 0].join('/') : 'F/0',
      st.volumeReport ? JSON.stringify([st.volumeReport.runId, (st.volumeReport.blocks || []).map((c) => [c.block, c.noteCovered, c.finalNoteCovered, c.finalCovered, c.supplementCalls])]) : '',
      st.job ? (st.job.kind || '') : '', st.summary, JSON.stringify(st.versions || {}),
      st.distill ? ['D', st.distill.job ? [st.distill.job.status, st.distill.job.percent, st.distill.job.stage, st.distill.job.calls ? st.distill.job.calls.done + '/' + st.distill.job.calls.total : '', (st.distill.job.volumes || []).map((v) => v.status).join('')].join('/') : '', st.distill.hasResult ? 1 : 0, st.distill.result ? st.distill.result.updatedAt : '', st.distill.config ? JSON.stringify(st.distill.config) : '', st.distill.targetChar || '', st.distill.targetMatched || 0, st.distill.volumesCount || 0].join('~') : 'D'].join('|')
  }
  function statusPill(job) {
    if (!job) return { t: '空闲', c: '' }
    if (job.status === 'running') return { t: '提炼中 ' + (job.percent || 0) + '%', c: 'pink' }
    if (job.status === 'done') return { t: '上次提炼完成', c: 'ok' }
    if (job.status === 'error') return { t: '上次提炼出错', c: 'bad' }
    if (job.status === 'cancelled') return { t: '上次提炼已停止', c: 'warn' }
    return { t: String(job.status || ''), c: '' }
  }

  /* ------------------------------ 总渲染 ------------------------------ */

  function render() {
    if (!S) return
    document.querySelectorAll('#nav button[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab))
    const sp = (S.distill && S.distill.job && S.distill.job.status === 'running') ? distillStatusPill(S.distill.job) : statusPill(S.job)
    const ts = $('topStatus'); if (ts) { ts.textContent = sp.t; ts.className = 'pill ' + sp.c }
    const nf = $('navFoot')
    if (nf) nf.innerHTML = `独立端口 <a href="${esc(S.webUrl || '#')}" target="_blank" rel="noopener">${esc((S.webUrl || '').replace(/^https?:\/\//, ''))}</a><br>${esc(S.site || '')} v${esc(S.version || '')} · 127.0.0.1`
    const m = $('main')
    if (tab === 'ingest') { m.innerHTML = viewIngest(); bindIngest() }
    else if (tab === 'clean') { m.innerHTML = viewClean(); bindClean() }
    else if (tab === 'blocks') { m.innerHTML = viewBlocks(); bindBlocks() }
    else if (tab === 'run') { m.innerHTML = viewRun(); bindRun(); updateRunDynamic(); ensureCatalog(false) }
    else if (tab === 'results') { m.innerHTML = viewResults(); bindResults() }
    else if (tab === 'export') { m.innerHTML = viewExport(); bindExport() }
    else if (tab === 'distill') { m.innerHTML = viewDistill(); bindDistill(); updateDistillDynamic(); ensureCatalog(false) }
  }

  /* ------------------------------ ① 语料 ------------------------------ */

  function ingestStatus(d, modeId) {
    if (d && d.pending) return { cls: 'warn', label: '⏳ 正在扫描目录…' }
    if (d && d.overTotalLimit) return { cls: 'bad', label: '✗ 文本合计超过 64MB 上限 · 需精简或分批' }
    if (!d || !d.exists) return { cls: 'bad', label: '✗ 目录不存在' }
    if (d.kind === 'empty' || !d.textFiles) return { cls: 'warn', label: '⚠ 没有可读取的文本文件' }
    if (modeId === 'loose' && (d.kind === 'loose' || d.ready)) return { cls: 'ok', label: '✓ 散装目录 · 可直接导入' }
    if (d.isStructured || d.kind === 'structured') return { cls: 'ok', label: '✓ 规范目录 · 可直接导入' }
    return { cls: 'warn', label: '⚠ 未按规范整理' }
  }

  function viewIngest() {
    const d = S.detection || {}
    const modeId = S.detectMode === 'structured' ? 'structured' : 'loose'
    const mi = ingestStatus(d, modeId)
    const cats = d.categories || []
    const files = (S.corpus && S.corpus.files) || []
    const dirFiles = d.fileList || []
    const loose = modeId === 'loose'
    const modeHint = loose
      ? '左边 · 散装目录：不用整理。不管子文件夹怎么放，递归读取整个文件夹里所有文本文件（json / txt / md / jsonl / csv / html …），直接导入语料。'
      : '右边 · 规范目录：认根目录下的 <b>01_对话</b>、<b>02_设定</b>、<b>03_其他</b>（最多三个分类文件夹）和 <b>README.md</b>，也兼容旧版编号目录。没按规范？点「整理成规范目录」自动复制一份（不动原文件），或者切回左边直接导入。'
    return `<section>
      <h2>① 语料 <span class="sub">官方文本数据集 → 清洗 → 提炼</span></h2>
      <div class="card">
        <div class="cardHead"><h3>数据集识别</h3><span class="pill ${mi.cls}">${esc(mi.label)}</span></div>
        <div class="modeSwitchWrap">
          <button type="button" class="modeBtn ${loose ? 'on' : ''}" data-mode="loose"><b>📦 散装目录</b><small>一堆文本文件直接丢进文件夹 · 直接导入</small></button>
          <button type="button" class="modeBtn ${!loose ? 'on' : ''}" data-mode="structured"><b>🗂 规范目录</b><small>按整理说明分好类（AI 或人工整理）· 导入</small></button>
          <span class="modeThumb ${loose ? '' : 'right'}" aria-hidden="true"></span>
        </div>
        <p class="hint">${modeHint}</p>
        <div class="row">
          <input id="datasetDir" class="grow mono" value="${esc(S.datasetDir || '')}" placeholder="数据集目录的绝对路径">
          <button id="bPickDataset" class="btn">📁 打开目录</button>
          <button id="bScan" class="btn">扫描识别</button>
          <button id="bOrganize" class="btn">${loose ? '整理成规范目录（可选）' : '整理成规范目录'}</button>
          <button id="bImport" class="btn primary">导入到语料库</button>
        </div>
        <p class="summary">${esc(S.summary || '')}</p>
        ${loose ? (d.pending
          ? `<div class="dirFiles"><div class="dirFilesHead">⏳ 正在扫描目录…</div><p class="empty">正在统计文件数量与文本大小，大目录首次扫描需要几十秒；期间界面可以正常操作，完成后会自动刷新。</p></div>`
          : `<div class="dirFiles">
          <div class="dirFilesHead">📁 目录内的所有文件 <span class="sub">（递归所有子文件夹；文本 <b>${esc(fmt(d.textFiles || 0))}</b> 个，合计 ${esc(fmt(d.files || 0))} 个文件 · ${esc(fmtBytes(d.bytes || 0))}${d.fileListTotal > dirFiles.length ? '；列表显示前 ' + dirFiles.length + ' 个' : ''}）</span></div>
          ${dirFiles.length ? `<div class="fileList">${dirFiles.slice(0, 300).map((f) => `<span class="fileItem mono">${esc(f)}</span>`).join('')}${d.fileListTotal > Math.min(300, dirFiles.length) ? `<span class="sub">… 还有 ${esc(fmt(d.fileListTotal - Math.min(300, dirFiles.length)))} 个文件</span>` : ''}</div>` : '<p class="empty">这个目录里没有可读取的文本文件。</p>'}
        </div>`) : ''}
        ${cats.length ? `<div class="chips">${cats.map((c) => `<span class="chip">${esc(c.label || c.id || '')} <b>${esc(fmt(c.files || 0))}</b> 个文件${c.chars ? ' · ' + esc(fmt(c.chars)) + ' 字' : ''}</span>`).join('')}</div>` : ''}
      </div>
      <div class="card">
        <div class="cardHead"><h3>📄 数据集整理说明</h3><span class="sub">规范越简单越好：三个文件夹 + 一个 README.md</span></div>
        <p class="hint">可以把这份说明直接发给别人或其他模型，让它照着整理数据。散装目录不需要整理也能识别；规范目录按这份说明来即可。</p>
        <div class="row">
          <button id="bSpecDownload" class="btn">下载 数据集整理说明.md</button>
          <button id="bSpecCopy" class="btn">复制说明全文</button>
          <a class="btn" href="/api/spec.md" target="_blank" rel="noopener">在新标签打开</a>
        </div>
        <details class="specBox"><summary>展开预览「数据集整理说明.md」</summary><pre class="specPre">${esc(S.spec || '')}</pre></details>
      </div>
      <div class="card">
        <div class="cardHead"><h3>上传文件</h3><span class="sub">txt / md / json / jsonl / csv / html 等文本；单文件 ≤ 30 MB，语料库总量 ≤ 64 MB</span></div>
        <div class="row"><input id="upFiles" type="file" multiple class="grow"><button id="bUpload" class="btn">上传并加入语料</button><button id="bClear" class="btn danger">清空语料库</button></div>
      </div>
      <div class="card">
        <div class="cardHead"><h3>当前语料库</h3><span class="pill">${esc(fmt(S.corpus ? S.corpus.count : 0))} 个文件 · ${esc(fmtBytes(S.corpus ? S.corpus.bytes : 0))}</span></div>
        ${files.length ? `<div class="fileList">${files.map((f) => `<span class="fileItem">${esc(f)}</span>`).join('')}${(S.corpus.count > files.length) ? `<span class="sub">… 等 ${esc(S.corpus.count)} 个文件</span>` : ''}</div>` : `<p class="empty">语料库为空。点「导入到语料库」自动载入数据集目录，或上传文件。</p>`}
        <p class="hint">清洗后保留 <b>${esc(fmt(S.recordsTotal))}</b> 条片段 · <b>${esc(fmt(S.recordsChars))}</b> 字符 · 分块 <b>${esc(fmt(S.chunks ? S.chunks.count : 0))}</b> 块。下一步到「② 清洗」调整规则。</p>
      </div>
    </section>`
  }

  function bindIngest() {
    const kindToast = (scan) => {
      if (scan && scan.pending) return '仍在扫描目录…请稍候'
      if (!scan || !scan.exists) return '该目录不存在'
      if (scan.kind === 'empty' || !scan.textFiles) return '该目录里没有可读取的文本文件'
      if (scan.overTotalLimit) return '⚠ 已识别目录，但文本合计超过 64MB 上限：直接导入会被拒绝，请精简数据集或分批导入'
      if (scan.kind === 'loose') return '已识别：散装目录 · 可直接导入'
      if (scan.isStructured || scan.kind === 'structured') return '已识别：规范目录 · 可直接导入'
      return '已识别：目录存在，但未按规范整理（可点「整理成规范目录」，或切到散装目录直接导入）'
    }
    document.querySelectorAll('.modeBtn[data-mode]').forEach((b) => {
      b.onclick = async () => {
        const mode = b.dataset.mode === 'structured' ? 'structured' : 'loose'
        if (S && S.detectMode === mode) return
        const dir = $('datasetDir') ? $('datasetDir').value.trim() : ''
        const btns = Array.from(document.querySelectorAll('.modeBtn[data-mode]')); btns.forEach((x) => { x.disabled = true })
        toast('⏳ 正在重新识别数据集目录…（扫描在后台线程进行，界面可继续操作）')
        let r
        try { r = await postJSON('/api/config', { dir, detectMode: mode }) } catch (e) { r = { ok: false, error: String(e?.message ?? e) } } finally { btns.forEach((x) => { x.disabled = false }) }
        if (!r.ok) return toast('❌ ' + (r.error || ''))
        setState(r.state, { resetBlocks: false })
        toast(mode === 'loose' ? '已切到：散装目录（直接读取文件夹内所有文本文件）' : '已切到：规范目录（按整理说明识别）')
        render()
      }
    })
    $('bScan').onclick = async () => {
      const dir = $('datasetDir').value.trim()
      const btn = $('bScan'); const label = btn.textContent
      btn.disabled = true; btn.textContent = '⏳ 正在扫描…'
      toast('⏳ 正在扫描目录…（扫描在后台线程进行，界面可继续操作）')
      let r
      try { r = await postJSON('/api/config', { dir, detectMode: S.detectMode }) } catch (e) { r = { ok: false, error: String(e?.message ?? e) } } finally { if ($('bScan')) { $('bScan').disabled = false; $('bScan').textContent = label } }
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      const scan = r.state.detection || {}
      setState(r.state, { resetBlocks: false })
      toast(kindToast(scan))
      render()
    }
    $('bOrganize').onclick = async () => {
      const dir = $('datasetDir').value.trim()
      const r = await postJSON('/api/organize', { dir, mode: 'structured' })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state)
      toast(r.alreadyOrganized ? '该数据集已经是规范目录，无需重复整理' : `已整理成规范目录：复制 ${r.copied} 个文件，跳过 ${r.skipped} 个（原文件未动），已切到「规范目录」`)
      render()
    }
    $('bImport').onclick = async () => {
      const dir = $('datasetDir').value.trim()
      toast('正在导入语料库…')
      const r = await postJSON('/api/import', { dir, mode: S.detectMode })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state)
      toast(`已导入语料库：${r.imported} 个文件（${r.detectMode === 'structured' ? '规范目录' : '散装目录'}）${r.modeSwitched ? '；所选目录未按规范整理，已保持该路径并切到「散装目录」识别' : ''}；清洗后保留 ${S.recordsTotal} 条片段`)
      render()
    }
    if ($('bPickDataset')) $('bPickDataset').onclick = () => {
      const curDir = $('datasetDir') ? $('datasetDir').value.trim() : ''
      const start = curDir || S.workspaceDir || (S.settings && S.settings.exportsRoot) || ''
      openDirPicker(start, {
        inputId: 'datasetDir',
        title: '选择数据集文件夹',
        hint: '进入存有数据文件的文件夹后点右侧按钮；选好后可再点「扫描识别」确认，或直接点「导入到语料库」。',
        quick: 'dataset',
        confirmText: '✓ 选择此文件夹',
        onPick: (p) => toast('已选择数据集目录：' + p + ' — 点「扫描识别」确认，或直接点「导入到语料库」'),
      })
    }
    const specText = () => (S && S.spec) ? S.spec : ''
    const bSpecDownload = $('bSpecDownload')
    if (bSpecDownload) bSpecDownload.onclick = () => {
      const blob = new Blob([specText()], { type: 'text/markdown;charset=utf-8' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = (S && S.specFilename) || '数据集整理说明.md'
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 4000)
      toast('已下载：' + ((S && S.specFilename) || '数据集整理说明.md'))
    }
    const bSpecCopy = $('bSpecCopy')
    if (bSpecCopy) bSpecCopy.onclick = async () => {
      try { await navigator.clipboard.writeText(specText()); toast('已复制说明全文，可以直接贴给其他模型') } catch (e) { toast('复制失败，请展开预览手动选择复制') }
    }
    $('bUpload').onclick = async () => {
      const inp = $('upFiles'); const fl = Array.from(inp.files || [])
      if (!fl.length) return toast('请先选择文件')
      if (busy) return
      busy = true
      try {
        const files = []
        for (const f of fl) {
          if (f.size > 30 * 1024 * 1024) { toast('跳过过大文件：' + f.name); continue }
          const raw = await f.text()
          files.push({ name: f.name, raw })
        }
        if (!files.length) return
        const r = await postJSON('/api/ingest', { files })
        if (!r.ok) return toast('❌ ' + (r.error || ''))
        setState(r.state)
        toast(`已加入语料库：${files.length} 个文件`)
        render()
      } catch (e) { toast('❌ 上传失败：' + (e && e.message ? e.message : e)) } finally { busy = false }
    }
    $('bClear').onclick = async () => {
      if (!confirm('确定清空语料库吗？已导入的原始语料会被移除，导出结果与提炼结果不受影响。')) return
      const r = await postJSON('/api/corpus/clear', {})
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state)
      toast('语料库已清空')
      render()
    }
  }

  /* ------------------------------ ② 清洗 ------------------------------ */

  function viewClean() {
    const o = S.options || {}
    const st = S.stats || {}
    const removed = st.removed || []
    const cb = (k, label, desc) => `<label class="check"><input type="checkbox" id="opt-${k}" ${o[k] !== false ? 'checked' : ''}><span>${esc(label)}${desc ? ` <small>${esc(desc)}</small>` : ''}</span></label>`
    return `<section>
      <h2>② 清洗 <span class="sub">规则会立即重新解析当前语料并更新统计、分块</span></h2>
      <div class="card">
        <div class="cardHead"><h3>清洗选项</h3><span class="pill">${S.stats ? '清洗完成' : '尚未清洗'}</span></div>
        <div class="grid2">
          ${cb('fences', '去掉代码围栏', '``` / ~~~ 以及 pre / code 块')}
          ${cb('scripts', '去掉 script / style', 'HTML 嵌入脚本与样式')}
          ${cb('comments', '去掉注释', '<!-- -->  /* */  //  # 行')}
          ${cb('codeLines', '过滤代码行', '函数、赋值、标签行')}
          ${cb('inline', '去掉行内反引号', '')}
          ${cb('dedupe', '去重', '按空白归并后小写文本')}
          ${cb('numbers', '保留纯数字', '可能误删数值设定')}
          ${cb('short', '保留短文本标签', '少于 8 字的短字段')}
        </div>
        <hr class="sep">
        <div class="grid2">
          <div class="field"><label>按字段路径排除（每行或逗号分隔）</label><textarea id="excludeKeys" rows="4" class="mono">${esc(o.excludeKeys || '')}</textarea></div>
          <div class="field"><label>仅保留字段路径（留空 = 不限制；每行或逗号分隔）</label><input id="includeKeys" class="mono" value="${esc(o.includeKeys || '')}"><div class="hint">匹配片段来源 / JSON 字段路径，例如：角色名、台词、简介、cv。支持用 / 表示层级或子串。</div></div>
        </div>
        <div class="row" style="margin-top:10px"><button id="bApplyClean" class="btn primary">应用并重新清洗</button><button id="bResetClean" class="btn">恢复默认选项</button></div>
      </div>
      <div class="card">
        <div class="cardHead"><h3>清洗统计</h3><span class="pill pink">保留 ${esc(fmt(S.recordsTotal))} 条 · ${esc(fmt(S.recordsChars))} 字符</span></div>
        <div class="chips">
          <span class="chip">解析文件 <b>${esc(fmt(st.parsedFiles || 0))}</b></span>
          <span class="chip">解析前片段 <b>${esc(fmt(st.before || 0))}</b></span>
          <span class="chip">过滤 <b>${esc(fmt(st.ignored || 0))}</b></span>
          <span class="chip">去重 <b>${esc(fmt(st.dupes || 0))}</b></span>
          <span class="chip">入库 <b>${esc(fmt(st.after || 0))}</b></span>
          <span class="chip">清洗后字符 <b>${esc(fmt(st.chars || 0))}</b></span>
          <span class="chip">分块 <b>${esc(fmt(S.chunks ? S.chunks.count : 0))}</b></span>
        </div>
      </div>
      <div class="card">
        <div class="cardHead"><h3>本次清洗掉了什么</h3><span class="sub">按丢弃原因汇总；每类最多列 3 个被丢弃的样例（截取前 90 字）</span></div>
        ${removed.length ? `<div class="rmvList">${removed.map((x) => `<div class="rmv"><div class="rmvHead"><span class="chip pink">${esc(x.label || x.kind)} <b>${esc(fmt(x.count))}</b> 条</span><span class="sub">${esc(x.kind)}</span></div>${(x.samples && x.samples.length) ? `<div class="rmvRows">${x.samples.map((s) => `<div class="rmvRow"><span class="rmvTxt">${esc(s.text || '(空)')}</span><span class="rmvSrc">${esc(s.source || '')}</span></div>`).join('')}</div>` : '<div class="hint">（无样例）</div>'}</div>`).join('')}</div>` : `<p class="empty">${S.stats ? '本次没有丢弃任何片段。' : '尚未导入语料。请先到「① 语料」导入数据集。'}</p>`}
      </div>
    </section>`
  }

  function collectCleanOpts() {
    const keys = ['fences', 'scripts', 'comments', 'codeLines', 'inline', 'dedupe', 'numbers', 'short']
    const options = {}
    for (const k of keys) options[k] = $('opt-' + k).checked
    options.excludeKeys = $('excludeKeys').value
    options.includeKeys = $('includeKeys').value
    return options
  }

  function bindClean() {
    $('bApplyClean').onclick = async () => {
      toast('正在重新清洗…')
      const r = await postJSON('/api/config', { options: collectCleanOpts() })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state, { resetBlocks: true })
      render()
      toast(`已重新清洗：保留 ${fmt(S.recordsTotal)} 条 · ${fmt(S.chunks.count)} 块`)
    }
    $('bResetClean').onclick = async () => {
      const d = S.defaults && S.defaults.options
      if (!d) return toast('缺少默认值')
      const r = await postJSON('/api/config', { options: d })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state, { resetBlocks: true })
      render(); toast('已恢复默认清洗选项')
    }
  }

  /* ------------------------------ ③ 区块 ------------------------------ */

  function blocksDiffer() { return JSON.stringify(blocksLocal) !== JSON.stringify((S && S.blocks) || []) }

  function viewBlocks() {
    const bl = blocksLocal || []
    const head = `<section>
      <h2>③ 区块 <span class="sub">四个默认区块（角色信息 / 对话语言 / 背景故事 / 角色深度）+ 自定义区块；每个区块独立提炼一次</span></h2>
      <div class="card">
        <div class="cardHead"><h3>提示词区块</h3><span class="sub">勾选 = 本次参与提炼；要点可自由增删改；可导入 Markdown 模板</span></div>
        <div class="hint">这里是 Pro 版默认的四段式提炼框架：对话语言模式的「最终总结」要求已放在对应的第 7 条要点里（模型会先完成前面的分组采样与规范/深度分析，再做总结）；背景故事的「本场剧情内容」已放在该区块最后一条要点，符合先背景后剧情的顺序要求。要点里的 <b>{{char}}</b> 指「提炼对象」——它的具体名字在 <b>④ 运行</b> 页顶部的「提炼对象（角色名）」里填写，保存后所有区块只围绕该角色提取。</div>
      </div>`
    const cards = bl.map((b, bi) => `
      <div class="card blockCard ${b.enabled ? '' : 'off'}" data-bi="${bi}">
        <div class="bHead">
          <label class="check"><input type="checkbox" class="b-en" ${b.enabled ? 'checked' : ''}><span class="sub">启用</span></label>
          <input class="bName grow" value="${esc(b.name)}" data-k="name" placeholder="区块名称">
          <button class="btn small b-del danger" title="删除该区块">删除</button>
        </div>
        <div class="field"><label>区块说明（给模型的区块任务描述）</label><textarea class="b-desc" rows="3">${esc(b.desc || '')}</textarea></div>
        <div class="lbl" style="margin-top:8px">要点（每条是一个必须覆盖的提炼要求；模型输出纯文本）</div>
        <div class="points">
          ${(b.points || []).map((p, pi) => `<div class="ptRow"><span class="ptNo">${pi + 1}</span><textarea class="b-point" rows="2">${esc(p)}</textarea><button class="btn small b-delpoint" title="删除该要点">✕</button></div>`).join('')}
        </div>
        <div class="row" style="margin-top:8px"><button class="btn small b-addpoint">＋ 添加要点</button><span class="spacer"></span><span class="sub">id：${esc(b.id)}</span></div>
      </div>`).join('')
    const foot = `<div class="card">
        <div class="row">
          <button id="bAddBlock" class="btn">＋ 添加自定义区块</button>
          <span class="spacer"></span>
          <button id="bResetBlocks" class="btn">恢复默认区块</button>
          <button id="bSaveBlocks" class="btn primary">保存区块</button>
        </div>
        <div class="hint">修改仅在点击「保存区块」后写入服务端；保存后「④ 运行」才会使用新内容。</div>
      </div>
    </section>`
    return head + cards + foot
  }

  function syncBlocksFromDom() {
    const bl = blocksLocal || []
    document.querySelectorAll('.blockCard').forEach((c) => {
      const bi = +c.dataset.bi; if (!bl[bi]) return
      c.querySelectorAll('.b-point').forEach((t, pi) => { if (bl[bi].points[pi] !== undefined) bl[bi].points[pi] = t.value })
    })
  }

  function bindBlocks() {
    document.querySelectorAll('.blockCard').forEach((c) => {
      const bi = +c.dataset.bi
      c.querySelector('.b-en').onchange = (e) => { blocksLocal[bi].enabled = e.target.checked; c.classList.toggle('off', !e.target.checked) }
      c.querySelector('.bName').oninput = (e) => { blocksLocal[bi].name = e.target.value }
      c.querySelector('.b-desc').oninput = (e) => { blocksLocal[bi].desc = e.target.value }
      c.querySelectorAll('.b-point').forEach((t, pi) => { t.oninput = () => { blocksLocal[bi].points[pi] = t.value } })
      c.querySelectorAll('.b-delpoint').forEach((btn, pi) => { btn.onclick = () => { syncBlocksFromDom(); blocksLocal[bi].points.splice(pi, 1); render() } })
      c.querySelector('.b-addpoint').onclick = () => { syncBlocksFromDom(); (blocksLocal[bi].points = blocksLocal[bi].points || []).push(''); render() }
      c.querySelector('.b-del').onclick = () => {
        if (!confirm(`删除区块「${blocksLocal[bi].name}」？（保存后生效，可用「恢复默认区块」找回默认四个）`)) return
        syncBlocksFromDom(); blocksLocal.splice(bi, 1); render()
      }
    })
    $('bAddBlock').onclick = () => { syncBlocksFromDom(); blocksLocal.push({ id: 'custom_' + Date.now().toString(36), name: '自定义区块', enabled: true, desc: '', points: [''] }); render() }
    $('bResetBlocks').onclick = async () => {
      if (!confirm('恢复默认四个区块？当前区块编辑将被覆盖（需保存生效）。')) return
      const r = await postJSON('/api/config', { resetBlocks: true })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state, { resetBlocks: true }); render(); toast('已恢复默认区块')
    }
    $('bSaveBlocks').onclick = async () => {
      syncBlocksFromDom()
      const clean = blocksLocal.map((b) => ({ id: b.id, name: String(b.name || '').trim() || '未命名区块', enabled: !!b.enabled, desc: String(b.desc || ''), points: (b.points || []).map((p) => String(p || '').trim()).filter(Boolean) }))
      const r = await postJSON('/api/config', { blocks: clean })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      blocksLocal = null; setState(r.state, { resetBlocks: true }); render(); toast('区块已保存')
    }
  }

  /* ------------------------------ ④ 运行 ------------------------------ */

  async function ensureCatalog(force) {
    if (catalogLoading) return
    if (catalog && !force) return
    catalogLoading = true
    try { catalog = await getJSON('/api/models' + (force ? '?force=1' : '')) } finally { catalogLoading = false }
    if ((tab === 'run' || tab === 'distill') && S) { const y = window.scrollY; render(); window.scrollTo(0, y) }
  }

  function modelOptions() {
    const st = S.settings || {}
    const cur = (st.provider && st.model) ? st.provider + '::' + st.model : ''
    let opts = `<option value="">（自动选择默认模型）</option>`
    const provs = (catalog && catalog.providers) || []
    for (const p of provs) {
      const ms = p.models || []
      if (!ms.length) continue
      opts += `<optgroup label="${esc((p.title || p.provider) + (p.api ? ' · ' + p.api : ''))}">`
      const seen = new Set()
      for (const m of ms) { if (seen.has(m.id)) continue; seen.add(m.id); const v = p.provider + '::' + m.id; opts += `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(m.name && m.name !== m.id ? m.name + '  ·  ' + m.id : m.id)}</option>` }
      opts += '</optgroup>'
    }
    return opts
  }

  function selectedModelEntry(st = (S && S.settings) || {}) {
    if (!st.provider || !st.model) return null
    const p = ((catalog && catalog.providers) || []).find((x) => x.provider === st.provider)
    return ((p && p.models) || []).find((x) => x.id === st.model) || null
  }

  function reasoningLabel(id) {
    return ({ auto: '自动 · 选最低可用档（省思考）', off: 'off · 关闭思考', minimal: 'minimal · 最少', low: 'low · 低', medium: 'medium · 中', high: 'high · 高', xhigh: 'xhigh · 很高', max: 'max · 最高' })[id] || id
  }

  function reasoningOptions(st = (S && S.settings) || {}) {
    const info = selectedModelEntry(st) && selectedModelEntry(st).reasoning
    const cur = st.reasoningEffort || 'auto'
    let opts = `<option value="auto" ${cur === 'auto' ? 'selected' : ''}>${esc(reasoningLabel('auto'))}</option>`
    const ids = (info && Array.isArray(info.efforts) && info.efforts.length) ? info.efforts.map((e) => e.id) : ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
    for (const id of ids) opts += `<option value="${esc(id)}" ${cur === id ? 'selected' : ''}>${esc(reasoningLabel(id))}${info && info.defaultEffort === id ? ' · 模型默认' : ''}</option>`
    return opts
  }

  function reasoningHint(st = (S && S.settings) || {}) {
    const m = selectedModelEntry(st)
    const info = m && m.reasoning
    if (!m) return '选择模型后可查看它支持的推理强度；推理 token 会计入输出上限，自动档会选该模型声明的最低档，避免把预算耗在思考上。'
    if (!info || !Array.isArray(info.efforts) || !info.efforts.length) return '当前模型未声明可选推理强度：自动档不额外指定，沿用服务端默认（若服务端默认深度思考，可能较慢）。'
    const canOff = info.efforts.some((e) => e.id === 'off')
    return `当前模型支持：${info.efforts.map((e) => e.id).join(' / ')}${info.defaultEffort ? '（模型默认 ' + info.defaultEffort + '）' : ''}。自动档 = 最低档${canOff ? '（即 off，关闭思考）' : ''}；推理 token 计入输出上限。实际应用的档位会写进下方运行日志。`
  }

  function viewRun() {
    const st = S.settings || {}
    const chunks = S.chunks || { count: 0, estimatedCalls: 0 }
    const enBlocks = (S.blocks || []).filter((b) => b.enabled).length
    const j = S.job
    const running = !!(j && j.status === 'running')
    const hist = (S.runHistory || []).slice(-8).reverse()
    const fast = S.fast || null
    const vol = S.volume || null
    const volReady = (vol && vol.ready) || {}
    const runMode = ['volume', 'fast', 'chunk'].includes(st.runMode) ? st.runMode : 'volume'
    const volOk = !!(vol && vol.available)
    const bName = (id) => ((S.blocks || []).find((b) => b.id === id) || {}).name || id
    const fastAvail = !!(fast && fast.available)
    const smp = (k) => (fast && fast.samples && fast.samples[k]) ? fast.samples[k] : null
    const tc = (st.targetChar || '').trim()
    const savedAliases = Array.isArray(st.targetAliases) ? st.targetAliases : []
    const aliasValue = aliasDraft !== null ? aliasDraft : savedAliases.join('、')
    const aliasHintText = aliasNote || (aliasBusy ? '正在联网检索并请模型联想其他称呼…' : '同一角色在剧情中的化名、身份名、昵称（例如昔涟的「迷迷」「德缪歌」）都可以填在这里：分卷全读的说话人 / 正文命中、极速抽样都会把它们算作该角色。可以由模型联网联想生成候选，再手动修改并保存；保存后重新提炼才会生效。最多 12 个、每个不超过 12 个字。')
    const targetCard = `<div class="card">
        <div class="cardHead"><h3>🎯 提炼对象（角色名）</h3><span class="pill ${tc ? 'ok' : 'warn'}">${tc ? '当前：' + esc(tc) : '未填写'}</span></div>
        <div class="row">
          <input id="fTargetChar" class="grow" style="max-width:320px" value="${esc(st.targetChar || '')}" placeholder="例如：爱莉希雅" maxlength="60">
          <button id="bSaveTarget" class="btn">保存提炼对象</button>
          <span class="spacer"></span>
          <span class="sub">${fastAvail ? `对话中匹配到 ${esc(fast.targetMatched || 0)} / ${esc(fast.scenes)} 场（本名${savedAliases.length ? ' + 其他称呼' : ''}的说话或正文提及）` : ''}</span>
        </div>
        <div class="row" style="margin-top:8px">
          <input id="fTargetAliases" class="grow" style="max-width:520px" value="${esc(aliasValue)}" placeholder="其他称呼（可选），用顿号或逗号分隔，例如：迷迷、德缪歌" maxlength="400">
          <button id="bGenAliases" class="btn" ${aliasBusy ? 'disabled' : ''}>${aliasBusy ? '⏳ 联网联想中…' : '🌐 联网联想其他称呼'}</button>
          <button id="bSaveAliases" class="btn">保存其他称呼</button>
        </div>
        <p class="hint" id="aliasesHint">${esc(aliasHintText)}</p>
        <p class="hint">所有区块要点里的 <b>{{char}}</b> 都会替换成上面的本名；「其他称呼」不参与替换，只用于在对话里把同一角色的不同名字（化名 / 身份名 / 昵称）也算作命中。各区块只以该角色为中心提取：其他角色的设定、经历、能力、台词只能作为「与 ${tc ? esc(tc) : '该角色'} 的关系 / 对方的态度 / 对其影响」的证据并注明归属，绝不能写成该角色本人的；与 ${tc ? esc(tc) : '该角色'} 无关的他人内容直接省略。极速模式的抽样也按这个名字重新计算（换名字后抽样场数与字数会变）。保存后，导出名与世界书关键词如果仍是默认/跟随状态，会一并改成新角色名；如为空则拒绝开始提炼。</p>
      </div>`
    const modeCard = `<div class="card modeCard">
        <div class="cardHead"><h3>🧭 提炼方式（三选一）</h3><span class="pill ${runMode === 'volume' ? 'ok' : (runMode === 'fast' ? 'pink' : 'warn')}">${runMode === 'volume' ? '当前：分卷全读（推荐 · 默认）' : runMode === 'fast' ? '当前：取样提取（极速）' : '当前：全量提取（不推荐）'}</span></div>
        <div class="modeList">
          <label class="modeOpt ${runMode === 'volume' ? 'on' : ''}"><input type="radio" name="runMode" value="volume" ${runMode === 'volume' ? 'checked' : ''} ${running ? 'disabled' : ''}><div class="modeBody"><div class="modeName">🧩 分卷全读 <span class="pill ok">推荐 · 默认</span></div><div class="modeDesc">${volOk ? `把 ${esc(fmt(vol.scenes))} 场对话按篇切成 ${esc(String(vol.volumesCount))} 卷（每卷 ≤ ${esc(String(Math.round((vol.maxVolumeChars || 48000) / 1000)))} 千字符），每卷让模型逐场写一条证据笔记（每场以 <span class="mono">[场景 Sxxxx]</span> 编号开头）→ 系统核对「引用覆盖率」→ 对没被任何笔记引用的场次做漏读补读（最多 4 轮）→ 全部笔记 1 次归并成稿。四个区块都可用；每个区块约 ${esc(String(vol.callsPerBlock))} 次调用（${esc(String(vol.volumesCount))} 卷笔记 + 1 次归并），待提炼区块合计约 ${esc(String(vol.estCalls))} 次（不含漏读补读）。` : '需要可分卷全读的对话 Markdown（<span class="mono">01_game_dialogue_md</span>），当前数据集还没整理。点下方「自动整理成分卷 Markdown」，或直接点「开始提炼」开始前自动整理。'}</div></div></label>
          <label class="modeOpt ${runMode === 'fast' ? 'on' : ''} ${fastAvail ? '' : 'disabled'}"><input type="radio" name="runMode" value="fast" ${runMode === 'fast' ? 'checked' : ''} ${(running || !fastAvail) ? 'disabled' : ''}><div class="modeBody"><div class="modeName">⚡ 取样提取（极速）</div><div class="modeDesc">${fastAvail ? `原来的极速模式：背景故事整本直读全部 ${esc(fmt(fast.scenes))} 场对话（1 次调用）；原作对话语言模式 / 角色深度设计 / 角色信息分层抽样（如对话语言模式抽 ${smp('dialogue') ? esc(smp('dialogue').scenes) : '—'} 场 / ${smp('dialogue') ? esc(smp('dialogue').chars) : 0} 字符）；每区块仅 1 次调用，最快最省；代价是抽样覆盖有限，可能漏掉没被抽中的场次。` : '极速模式需要对话 Markdown：先在下方自动整理成分卷 Markdown，或直接开始分卷全读（会自动整理）。'}</div></div></label>
          <label class="modeOpt ${runMode === 'chunk' ? 'on' : ''}"><input type="radio" name="runMode" value="chunk" ${runMode === 'chunk' ? 'checked' : ''} ${running ? 'disabled' : ''}><div class="modeBody"><div class="modeName">🧱 全量提取（分块）</div><div class="modeDesc">原来的普通模式：把语料切成 ${esc(fmt(chunks.count))} 个块逐块提炼 → 分层归并 → 可选终审；覆盖最细，但调用最多（预计约 ${esc(fmt(chunks.estimatedCalls || 0))} 次），时间和费用极高，不推荐。</div></div></label>
        </div>
        ${!volOk ? `<div class="autoVolBox">
          <div class="row">
            <button id="bAutoVolume" class="btn primary" ${(running || autoOrganizing) ? 'disabled' : ''}>${autoOrganizing ? '⏳ 正在自动整理…' : '🛠 自动整理成分卷 Markdown'}</button>
            <span class="sub">${volReady.usable ? '' : (volReady.exists ? '上次自动整理的是另一个数据集目录，需要为当前目录重新整理。' : '当前数据集还没有自动整理过。')}只读取原始文本，不改动任何原始文件，不调用模型。</span>
          </div>
          <p class="hint">分卷全读（和取样提取）读取的是数据集目录里的 <span class="mono">01_game_dialogue_md</span>。点上面的按钮会把当前数据集（<span class="mono">${esc(S.datasetDir || volReady.sourceDir || '')}</span>）里的对话分组、角色语音、短信、关键词候选等官方文本，自动整理成可分卷全读的场景 Markdown，输出到 <span class="mono">${esc(volReady.dir || 'courtyard_forge/volume_ready')}</span> 下的 <span class="mono">01_game_dialogue_md</span>，同时把设定 / 其他资料原样复制到 02_设定、03_其他。<b>也可以直接点「✦ 开始提炼」：会在开始前自动整理，然后接着运行分卷全读。</b></p>
        </div>` : ''}
        ${volOk ? `<p class="hint">可分卷对话 Markdown：<span class="mono">${esc(vol.mdDir || '')}</span>${vol.usingReady ? `（由「黄金庭院工坊」自动整理生成；原始数据集未改动${volReady.sourceSubdir ? `；实际整理来源 <span class="mono">${esc(volReady.sourceSubdir)}</span>` : ''}）` : '（数据集目录里已有的 01_game_dialogue_md）'}</p>` : ''}
        <div class="row" style="margin-top:8px">
          <label class="check"><input type="checkbox" id="modeRedoAll" ${running ? 'disabled' : ''}><span>重跑全部启用区块（覆盖已有结果；旧结果自动存版本）</span></label>
          <span class="spacer"></span>
          <span class="sub">待提炼：${(vol && vol.pending ? vol.pending : []).map((id) => esc(bName(id))).join('、') || '无'} · 已有结果：${(vol && vol.withResult ? vol.withResult : []).map((id) => esc(bName(id))).join('、') || '无'}</span>
        </div>
        ${(vol && Array.isArray(vol.stale) && vol.stale.length) ? `<p class="hint" style="color:#f0a35e">⚠ 以下区块已有旧结果，但不属于当前提炼对象「${esc(tc || st.targetChar || '')}」/ 当前对话源，已计入「待提炼」；开始时会重新提炼，并自动把旧结果存入版本历史：${vol.stale.map((s) => `<b>${esc(bName(s.id))}</b>（${esc(s.reason || '来源已过期')}）`).join('；')}</p>` : ''}
        <p class="hint">选好方式后点下方「✦ 开始提炼」：只跳过「已有当前提炼对象结果」的区块；已有结果是其他角色或旧对话源生成的，会自动视为待提炼并在重跑前自动保存旧版本。三个选项随时可切换（运行中不可切换）。分卷全读的覆盖率（逐场笔记覆盖 → 补读后覆盖 → 成稿引用覆盖）会显示在 <b>⑤ 结果</b> 页。</p>
      </div>`
    return `<section>
      <h2>④ 运行 <span class="sub">选提炼方式 → 设模型与参数 → 启动提炼（推荐默认：分卷全读 → 引用覆盖率核对 → 补读 → 归并成稿）</span></h2>
      ${targetCard}
      ${modeCard}
      <div class="card">
        <div class="cardHead"><h3>模型</h3><span class="pill">${esc(st.provider ? st.provider + ' / ' + st.model : '未固定（自动选择）')}</span></div>
        <div class="row">
          <select id="modelSel" class="grow">${modelOptions()}</select>
          <button id="bReloadModels" class="btn">刷新模型列表</button>
        </div>
        ${catalog && catalog.ok === false ? `<p class="hint">模型目录读取失败：${esc(catalog.error || '')}</p>` : ''}
        ${!catalog ? `<p class="hint">正在读取模型目录…</p>` : `<p class="hint">共 ${(catalog.providers || []).length} 个 provider。修改模型后会立即保存到服务端配置。</p>`}
      </div>
      <div class="card">
        <div class="cardHead"><h3>参数</h3><span class="sub">与 Pro 版相同的默认值</span></div>
        <div class="grid3">
          <div class="field"><label>分块大小（字符）</label><input id="pChunk" type="number" min="2000" max="80000" step="1000" value="${esc(st.chunkSize || 12000)}"></div>
          <div class="field"><label>分块重叠（字符）</label><input id="pOverlap" type="number" min="0" max="4000" step="100" value="${esc(st.overlap ?? 300)}"></div>
          <div class="field"><label>最大输出 tokens</label><input id="pMaxTokens" type="number" min="512" max="32000" step="512" value="${esc(st.maxTokens || 6000)}"></div>
          <div class="field"><label>温度 temperature</label><input id="pTemp" type="number" min="0" max="2" step="0.05" value="${esc(st.temperature ?? 0.25)}"></div>
          <div class="field"><label>失败重试次数</label><select id="pRetries">${[0, 1, 2, 3].map((n) => `<option value="${n}" ${Number(st.retries) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
          <div class="field"><label>推理强度（思考预算）</label><select id="pReasoning">${reasoningOptions(st)}</select></div>
          <div class="field"><label>终审</label><label class="check"><input type="checkbox" id="pAudit" ${st.auditPass ? 'checked' : ''}><span>启用终审（额外 1 次调用 / 区块）</span></label></div>
        </div>
        <p class="hint" id="reasoningHint">${esc(reasoningHint(st))}</p>
        <div class="row" style="margin-top:10px"><button id="bSaveCfg" class="btn">保存参数</button><span class="spacer"></span><span class="sub">语料 ${esc(fmt(S.recordsTotal))} 条 · ${esc(fmt(chunks.count))} 个分块 · ${enBlocks} 个启用区块 · 预计模型调用约 ${esc(fmt(chunks.estimatedCalls || 0))} 次</span></div>
      </div>
      <div class="card">
        <div class="cardHead"><h3>提炼任务</h3><span id="jobState" class="pill ${statusPill(j).c}">${esc(statusPill(j).t)}</span></div>
        <div class="barWrap"><div id="barFill" class="barFill" style="width:${j ? (j.status === 'done' ? 100 : (j.percent || 0)) : 0}%"></div></div>
        <p id="progressText" class="summary" style="margin:8px 0 8px"></p>
        <div id="runLog" class="log">${esc((j && j.logs ? j.logs : []).join('\n'))}</div>
        <div class="row" style="margin-top:10px">
          <button id="bExtract" class="btn primary" ${running ? 'disabled' : ''}>✦ 开始提炼（按所选方式）</button>
          <button id="bRestart" class="btn" ${running ? 'disabled' : ''}>↻ 重新开始（覆盖已有结果，从头开始）</button>
          <button id="bCancel" class="btn danger" ${running ? '' : 'disabled'}>停止任务</button>
          <span class="spacer"></span>
          ${blocksDiffer() ? `<button id="bSaveRunBlocks" class="btn">保存区块编辑</button>` : ''}
          <button id="bGotoResults" class="btn ghost">查看结果 →</button>
        </div>
        <p class="hint">点击「开始提炼」前会自动保存上方参数。若启用区块数 × 分块数的预计调用超过 24 次，会二次确认。「重新开始」会先清空全部启用区块的当前结果（旧结果自动存入版本历史），再从头重新提炼，不跳过任何已完成区块。提炼只读取本次语料库（与数据集目录解耦）。</p>
        ${S.lastRun ? `<p class="hint">上次运行：<span class="mono">${esc(S.lastRun.runId || '')}</span> · ${esc(S.lastRun.status || '')} · ${esc(S.lastRun.model || '')} · ${esc(fmtTime(S.lastRun.time))} · ${Array.isArray(S.lastRun.blocks) ? S.lastRun.blocks.length : (S.lastRun.blocks || 0)} 个区块 · ${S.lastRun.chunks || 0} 个分块</p>` : ''}
      </div>
      ${hist.length ? `<div class="card">
        <div class="cardHead"><h3>最近运行</h3><span class="sub">最多显示最近 8 条</span></div>
        <div class="runHist">${hist.map((h) => `<div class="rh"><b>${esc(h.status || '')}</b><span class="mono">${esc(h.runId || '')}</span><span>${esc(h.model || '')}</span><span>${esc(fmtTime(h.time))}</span><span>${Array.isArray(h.blocks) ? h.blocks.length : (h.blocks || 0)} 区块</span></div>`).join('')}</div>
      </div>` : ''}
    </section>`
  }

  function collectRunCfg() {
    const sel = $('modelSel') ? $('modelSel').value : ''
    const cfg = {}
    if (sel) { const i = sel.indexOf('::'); cfg.provider = sel.slice(0, i); cfg.model = sel.slice(i + 2) }
    cfg.chunkSize = Number($('pChunk').value) || 12000
    cfg.overlap = Number($('pOverlap').value) || 0
    cfg.maxTokens = Number($('pMaxTokens').value) || 6000
    cfg.temperature = Number($('pTemp').value) || 0
    cfg.retries = Number($('pRetries').value) || 0
    if ($('pReasoning')) cfg.reasoningEffort = $('pReasoning').value || 'auto'
    cfg.auditPass = $('pAudit').checked
    if ($('fTargetChar')) cfg.targetChar = $('fTargetChar').value.trim()
    const rsel = document.querySelector('input[name="runMode"]:checked')
    if (rsel) cfg.runMode = rsel.value
    return cfg
  }

  function updateRunDynamic() {
    if (!S) return
    const j = S.job
    const sp = statusPill(j)
    const ts = $('topStatus'); if (ts) { ts.textContent = sp.t; ts.className = 'pill ' + sp.c }
    if (tab !== 'run') return
    const fill = $('barFill'), pt = $('progressText'), lg = $('runLog'), js = $('jobState'), pb = $('bExtract'), cb = $('bCancel')
    if (fill) fill.style.width = (j ? (j.status === 'done' ? 100 : (j.percent || 0)) : 0) + '%'
    if (pt) pt.textContent = j ? `${j.status === 'running' ? '提炼中' : j.status === 'done' ? '已完成' : j.status === 'cancelled' ? '已停止' : j.status === 'error' ? '出错' : j.status} · ${j.stage || ''}${j.calls ? ` · 模型调用 ${j.calls.done}/${j.calls.total}` : ''}${j.status === 'running' ? ` · ${j.percent || 0}%` : ''}${j.error ? ' · ' + j.error : ''}` : '尚无任务'
    if (js) { js.textContent = sp.t; js.className = 'pill ' + sp.c }
    if (lg) { const logs = (j && j.logs) ? j.logs : []; const txt = logs.join('\n'); if (lg.textContent !== txt) { lg.textContent = txt; lg.scrollTop = lg.scrollHeight } }
    const running = !!(j && j.status === 'running')
    if (pb) pb.disabled = running
    const br = $('bRestart'); if (br) br.disabled = running
    document.querySelectorAll('input[name="runMode"]').forEach((el) => { el.disabled = running || (el.value === 'fast' && !(S.fast && S.fast.available)) })
    const mr = $('modeRedoAll'); if (mr) mr.disabled = running
    const ab = $('bAutoVolume'); if (ab) ab.disabled = running || autoOrganizing
    if (cb) cb.disabled = !running
    const se = $('saveRunBlocks'); if (se) se.style.display = blocksDiffer() ? '' : 'none'
  }

  function bindRun() {
    if ($('modelSel')) $('modelSel').onchange = async (e) => {
      const v = e.target.value; if (!v) { return }
      const i = v.indexOf('::')
      const r = await postJSON('/api/config', { provider: v.slice(0, i), model: v.slice(i + 2) })
      if (r.ok) { const keep = blocksLocal; setState(r.state); blocksLocal = keep; render(); toast('模型已设为 ' + v.slice(i + 2)) } else toast('❌ ' + (r.error || ''))
    }
    if ($('bReloadModels')) $('bReloadModels').onclick = () => { catalog = null; ensureCatalog(true) }
    if ($('bSaveCfg')) $('bSaveCfg').onclick = async () => {
      const r = await postJSON('/api/config', collectRunCfg())
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      const keep = blocksLocal; setState(r.state); blocksLocal = keep
      toast('参数已保存'); render()
    }
    if ($('bSaveTarget')) $('bSaveTarget').onclick = async () => {
      const v = $('fTargetChar') ? $('fTargetChar').value.trim() : ''
      const rawA = $('fTargetAliases') ? $('fTargetAliases').value : ''
      const listA = rawA.split(/[,，、;；\n]+/).map((x) => x.trim()).filter(Boolean)
      const r = await postJSON('/api/config', { targetChar: v, targetAliases: listA })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state)
      aliasDraft = null; aliasNote = ''
      toast(v ? '提炼对象已保存：' + v : '已清空提炼对象（填写后才能开始提炼）')
      render()
    }
    if ($('fTargetAliases')) $('fTargetAliases').oninput = (e) => { aliasDraft = e.target.value; aliasNote = '' }
    if ($('bGenAliases')) $('bGenAliases').onclick = async () => {
      if (aliasBusy) return
      const target = $('fTargetChar') ? $('fTargetChar').value.trim() : ''
      if (!target) return toast('请先填写提炼对象（角色名）')
      aliasBusy = true; render()
      try {
        if (target !== ((S.settings || {}).targetChar || '')) {
          const r0 = await postJSON('/api/config', { targetChar: target })
          if (!r0.ok) return toast('❌ ' + (r0.error || ''))
          setState(r0.state); aliasDraft = null
        }
        toast('🌐 正在联网检索并请模型联想其他称呼…')
        const r = await postJSON('/api/aliases/generate', { targetChar: target })
        if (!r || !r.ok) return toast('❌ ' + ((r && r.error) || '联想失败'))
        aliasDraft = (r.aliases || []).join('、')
        const wn = (r.web && r.web.note) || ''
        aliasNote = '候选已生成，请检查后修改并点「保存其他称呼」；未保存不会生效。' + (wn ? ' ' + wn : '')
        toast('已生成 ' + (r.aliases || []).length + ' 个候选其他称呼' + (r.web && r.web.ok ? '（已联网参考）' : '（联网无结果，按模型知识）') + '，请核对后保存')
      } catch (e) { toast('❌ ' + ((e && e.message) || e)) } finally { aliasBusy = false; render() }
    }
    if ($('bSaveAliases')) $('bSaveAliases').onclick = async () => {
      const target = $('fTargetChar') ? $('fTargetChar').value.trim() : ((S.settings || {}).targetChar || '')
      if (!target) return toast('请先填写提炼对象（角色名）')
      const raw = $('fTargetAliases') ? $('fTargetAliases').value : ''
      const list = raw.split(/[,，、;；\n]+/).map((x) => x.trim()).filter(Boolean)
      const r = await postJSON('/api/config', { targetChar: target, targetAliases: list })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state); aliasDraft = null; aliasNote = ''
      const saved = (r.state && r.state.settings && r.state.settings.targetAliases) || []
      toast('其他称呼已保存：' + (saved.join('、') || '（无）') + '；重新提炼后按新称呼匹配')
      render()
    }
    document.querySelectorAll('input[name="runMode"]').forEach((el) => { el.onchange = async () => {
      if (!el.checked) return
      const r = await postJSON('/api/config', { runMode: el.value })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      setState(r.state); render(); toast('提炼方式已切换为：' + (el.value === 'volume' ? '分卷全读（推荐）' : el.value === 'fast' ? '取样提取（极速）' : '全量提取（分块）'))
    } })
    const runExtraction = async (restart) => {
      if (busy) return
      busy = true
      try {
        if (blocksDiffer()) { toast('有未保存的区块编辑，先用「保存区块」保存'); return }
        const rsel = document.querySelector('input[name="runMode"]:checked')
        const mode = rsel ? rsel.value : 'volume'
        if (restart) {
          const enabled = (S.blocks || []).filter((b) => b.enabled)
          if (!enabled.length) { toast('没有启用的提炼区块'); return }
          const have = enabled.filter((b) => String((S.results || {})[b.id] || '').trim()).length
          if (!confirm(`确定要重新开始吗？\n\n将从头重新提炼全部 ${enabled.length} 个启用区块（分卷全读从第 1 卷开始，不跳过任何区块）。${have ? `现有 ${have} 个区块的结果会被覆盖，旧结果会自动存入版本历史。` : '（当前没有会被覆盖的旧结果）'}\n\n如果中途停止，未完成区块下次会从头重来。`)) return
        }
        const s = await postJSON('/api/config', collectRunCfg())
        if (!s.ok) return toast('❌ ' + (s.error || ''))
        setState(s.state)
        const path = mode === 'volume' ? '/api/volume' : (mode === 'fast' ? '/api/fast' : '/api/extract')
        const body = ($('modeRedoAll') && $('modeRedoAll').checked) ? { blocks: (S.blocks || []).filter((b) => b.enabled).map((b) => b.id) } : {}
        if (restart) body.restart = true
        const runWithConfirm = async (payload) => {
          let r = await postJSON(path, payload)
          if (r && r.needRerun) {
            if (!confirm(r.error || '启用的区块都已有当前结果。要重跑全部启用区块吗？旧结果会自动存版本。')) return null
            payload = Object.assign({}, payload, { blocks: r.rerunBlocks || (S.blocks || []).filter((b) => b.enabled).map((b) => b.id) })
            r = await postJSON(path, payload)
          }
          if (r && r.needConfirm) {
            if (!confirm(r.error || '预计调用次数较多，确定继续？')) return null
            r = await postJSON(path, Object.assign({}, payload, { confirm: true }))
          }
          return r
        }
        const r = await runWithConfirm(body)
        if (!r) { busy = false; render(); return }
        if (!r.ok) { toast('❌ ' + (r.error || '')); render(); return }
        setState(r.state); render(); toast((restart ? '↻ 已重新开始：' : '') + (mode === 'volume' ? '🧩 分卷全读' : mode === 'fast' ? '⚡ 取样提取' : '🧱 全量提取') + (restart ? '（旧结果已存入版本历史）' : '任务已开始')); scrollLogBottom()
      } catch (e) { toast('❌ ' + (e && e.message ? e.message : e)) } finally { busy = false }
    }
    if ($('bExtract')) $('bExtract').onclick = () => runExtraction(false)
    if ($('bRestart')) $('bRestart').onclick = () => runExtraction(true)
    if ($('bAutoVolume')) $('bAutoVolume').onclick = async () => {
      if (autoOrganizing || busy) return
      autoOrganizing = true
      render()
      try {
        toast('⏳ 正在自动整理成分卷 Markdown…（只读原始文本，不调用模型）')
        const r = await postJSON('/api/organize-volume', {})
        if (!r || !r.ok) { toast('❌ ' + ((r && r.error) || '自动整理失败')); return }
        if (r.state) setState(r.state)
        toast(`✅ 已自动整理：${(r.mdFiles || []).length} 个对话 Markdown / ${fmt(r.scenes)} 场 / 约 ${fmt(r.chars)} 字符；原始数据集未改动`)
      } catch (e) { toast('❌ ' + (e && e.message ? e.message : e)) }
      finally { autoOrganizing = false; render() }
    }
    if ($('bCancel')) $('bCancel').onclick = async () => {
      const r = await postJSON('/api/cancel', {})
      if (r.state) setState(r.state)
      toast(r.message || (r.ok ? '已请求停止' : '当前没有正在运行的任务')); updateRunDynamic()
    }
    if ($('bGotoResults')) $('bGotoResults').onclick = () => setTab('results')
    if ($('bSaveRunBlocks')) $('bSaveRunBlocks').onclick = saveBlocksFromLocal
  }
  function scrollLogBottom() { const lg = $('runLog'); if (lg) lg.scrollTop = lg.scrollHeight }

  async function saveBlocksFromLocal() {
    const clean = blocksLocal.map((b) => ({ id: b.id, name: String(b.name || '').trim() || '未命名区块', enabled: !!b.enabled, desc: String(b.desc || ''), points: (b.points || []).map((p) => String(p || '').trim()).filter(Boolean) }))
    const r = await postJSON('/api/config', { blocks: clean })
    if (!r.ok) return toast('❌ ' + (r.error || ''))
    blocksLocal = null; setState(r.state, { resetBlocks: true }); toast('区块已保存'); render()
  }

  /* ------------------------------ ⑦ 角色行为蒸馏 ------------------------------ */

  async function loadDistillResult() {
    if (distillResultLoading) return
    distillResultLoading = true
    try {
      const r = await getJSON('/api/distill/result')
      distillResult = (r && r.ok) ? (r.result || null) : null
    } catch (e) { distillResult = null }
    finally { distillResultLoading = false }
  }

  function distillStatusPill(j) {
    if (!j) return { t: '空闲', c: '' }
    if (j.status === 'running') return { t: '蒸馏中 ' + (j.percent || 0) + '%', c: 'pink' }
    if (j.status === 'done') return { t: '上次蒸馏完成', c: 'ok' }
    if (j.status === 'error') return { t: '上次蒸馏出错', c: 'bad' }
    if (j.status === 'cancelled') return { t: '上次蒸馏已停止', c: 'warn' }
    return { t: String(j.status || ''), c: '' }
  }

  function distillProgressText(j) {
    if (!j) return '尚无蒸馏任务'
    const st = j.status === 'running' ? '蒸馏中' : j.status === 'done' ? '已完成' : j.status === 'cancelled' ? '已停止' : j.status === 'error' ? '出错' : j.status
    return `${st} · ${j.stage || ''}${j.calls ? ` · 模型调用 ${j.calls.done}/${j.calls.total}` : ''}${j.status === 'running' ? ` · ${j.percent || 0}%` : ''}${j.error ? ' · ' + j.error : ''}`
  }

  function distillPseudoSettings(cfg) {
    const c = cfg || (S && S.distill && S.distill.config) || {}
    const s = (S && S.settings) || {}
    return { provider: c.provider || s.provider || '', model: c.model || s.model || '', reasoningEffort: c.reasoningEffort || 'auto' }
  }

  function distillModelOptions() {
    const cfg = (S.distill && S.distill.config) || {}
    const cur = (cfg.provider && cfg.model) ? cfg.provider + '::' + cfg.model : ''
    let opts = `<option value="">（沿用 ④ 运行页所选模型）</option>`
    const provs = (catalog && catalog.providers) || []
    for (const p of provs) {
      const ms = p.models || []
      if (!ms.length) continue
      opts += `<optgroup label="${esc((p.title || p.provider) + (p.api ? ' · ' + p.api : ''))}">`
      const seen = new Set()
      for (const m of ms) { if (seen.has(m.id)) continue; seen.add(m.id); const v = p.provider + '::' + m.id; opts += `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(m.name && m.name !== m.id ? m.name + '  ·  ' + m.id : m.id)}</option>` }
      opts += '</optgroup>'
    }
    return opts
  }

  function distillList(items) {
    const arr = Array.isArray(items) ? items.filter(Boolean) : []
    if (!arr.length) return ''
    return '<ul class="dList">' + arr.map((x) => `<li>${esc(x)}</li>`).join('') + '</ul>'
  }

  function distillVolumesHTML(vols) {
    const arr = Array.isArray(vols) ? vols : []
    if (!arr.length) return '<span class="sub">尚无分卷数据</span>'
    return arr.map((v) => {
      const cls = v.status === 'done' ? 'ok' : v.status === 'running' ? 'pink' : v.status === 'error' ? 'bad' : v.status === 'cancelled' ? 'warn' : ''
      const label = { pending: '等待', running: '精读中', done: '✓ 完成', error: '失败', cancelled: '已停止' }[v.status] || v.status || '等待'
      return `<span class="chip ${cls}" title="${esc(v.id || '')} · ${esc(String(v.scenes ?? ''))} 场 · ${esc(fmt(v.chars || 0))} 字符"><b>${esc(v.id || '')}</b> ${esc(label)}${v.scenes ? ' · ' + esc(String(v.scenes)) + ' 场' : ''}</span>`
    }).join('')
  }

  function distillRuleHTML(r) {
    const p = ['S', 'A', 'B'].includes(r.priority) ? r.priority : 'B'
    const ev = Array.isArray(r.evidence) ? r.evidence : []
    const line = (label, val) => val ? `<div class="ruleLine"><span class="ruleLabel">${label}</span><span>${esc(val)}</span></div>` : ''
    return `<div class="ruleItem">
      <div class="ruleHead"><span class="pill prio${p}">${p}</span><b>${esc(r.id || '')} · ${esc(r.title || '')}</b><span class="chip">${esc(r.category || '其他')}</span><span class="spacer"></span><span class="sub">${r.confidence === 'explicit' ? '原文明示' : '归纳推断'}</span></div>
      <div class="ruleBody">
        ${line('情境', r.when)}
        ${line('会怎样做', r.do)}
        ${line('不会做', r.avoid)}
        ${line('为什么', r.why)}
        ${line('例外/边界', r.exceptions)}
        ${ev.length ? `<div class="ruleLine"><span class="ruleLabel">证据</span><span>${ev.map((s) => `<span class="mono">[场景 ${esc(s)}]</span>`).join(' ')}</span></div>` : ''}
      </div>
    </div>`
  }

  function distillResultBody(r) {
    const core = r.core || {}
    const rules = Array.isArray(r.rules) ? r.rules : []
    const voice = r.voice || {}
    const stats = r.stats || {}
    const meta = r.meta || {}
    const states = Array.isArray(r.states) ? r.states : []
    const rels = Array.isArray(r.relationships) ? r.relationships : []
    const ooc = Array.isArray(r.oocRisks) ? r.oocRisks : []
    const audit = Array.isArray(r.auditNotes) ? r.auditNotes : []
    const samples = Array.isArray(voice.sampleLines) ? voice.sampleLines : []
    const vline = (label, val) => val ? `<div class="ruleLine"><span class="ruleLabel">${label}</span><span>${esc(val)}</span></div>` : ''
    const statChip = (t) => `<span class="chip">${t}</span>`
    const coreChips = [
      statChip(`<b>${rules.length}</b> 条规则`),
      statChip(`S ${stats.rulesS || 0} · A ${stats.rulesA || 0} · B ${stats.rulesB || 0}`),
      statChip(`场景覆盖 <b>${esc(String(stats.sceneCoverage ?? '—'))}%</b>${stats.totalScenes ? `（${stats.evidenceScenes || 0}/${stats.totalScenes}）` : ''}`),
      statChip(`引文核验 <b>${stats.quoteRate == null ? '—' : esc(String(stats.quoteRate)) + '%'}</b>${stats.quotesChecked ? `（${stats.quotesVerified || 0}/${stats.quotesChecked}）` : ''}`),
      statChip(`行为单元 <b>${stats.totalUnits || 0}</b> 条 · 明示 ${stats.unitsExplicit || 0} / 推断 ${stats.unitsInferred || 0}`),
      statChip(`本次精读 <b>${meta.volumesRun || '—'}</b> / ${meta.volumesTotal || '—'} 卷`),
    ].join('')
    return `
      <div class="chips">${coreChips}</div>
      ${meta.partial ? `<p class="hint" style="color:#f0a35e">⚠ 这是部分试跑结果（只精读了 ${esc(String(meta.volumesRun || 0))} / ${esc(String(meta.volumesTotal || 0))} 卷），不能当作全量结论；点上方「开始全量蒸馏」生成完整版。</p>` : ''}
      <p class="hint">模型：${esc([meta.provider, meta.model].filter(Boolean).join(' / ') || '未知')}${meta.reasoningEffort ? ' · 推理 ' + esc(meta.reasoningEffort) : ''} · 运行 <span class="mono">${esc(meta.runId || '')}</span>${meta.finishedAt ? ' · ' + esc(fmtTime(meta.finishedAt)) : ''}</p>
      <div class="dSec"><h4>一句话内核</h4><div class="dCoreLine">${esc(core.oneLine || '（空）')}</div>${core.essence ? `<div class="dCoreText">${esc(core.essence)}</div>` : ''}</div>
      ${(core.worldview && core.worldview.length) || (core.motivations && core.motivations.length) || (core.fears && core.fears.length) || (core.contradictions && core.contradictions.length) || core.change ? `<div class="dSec"><h4>核心画像</h4>
        ${core.worldview && core.worldview.length ? `<div class="ruleLine"><span class="ruleLabel">价值排序</span><div class="grow">${distillList(core.worldview)}</div></div>` : ''}
        ${core.motivations && core.motivations.length ? `<div class="ruleLine"><span class="ruleLabel">核心动机</span><div class="grow">${distillList(core.motivations)}</div></div>` : ''}
        ${core.fears && core.fears.length ? `<div class="ruleLine"><span class="ruleLabel">核心恐惧</span><div class="grow">${distillList(core.fears)}</div></div>` : ''}
        ${core.contradictions && core.contradictions.length ? `<div class="ruleLine"><span class="ruleLabel">矛盾张力</span><div class="grow">${distillList(core.contradictions)}</div></div>` : ''}
        ${core.change ? `<div class="ruleLine"><span class="ruleLabel">阶段变化</span><span>${esc(core.change)}</span></div>` : ''}
      </div>` : ''}
      <div class="dSec"><h4>行为规则 · ${rules.length} 条</h4>${rules.length ? rules.map(distillRuleHTML).join('') : '<p class="empty">没有规则。</p>'}</div>
      <div class="dSec"><h4>语言与口吻</h4>
        ${vline('总览', voice.summary)}${vline('语气', voice.tone)}${vline('句式', voice.sentenceStyle)}${vline('用词', voice.diction)}${vline('称呼', voice.address)}${vline('幽默', voice.humor)}${vline('情绪表达', voice.emotion)}
        ${samples.length ? `<div class="ruleLine"><span class="ruleLabel">示例台词</span><div class="grow">${samples.map((s) => `<div class="dQuote">${s.scene ? `<span class="mono">[场景 ${esc(s.scene)}]</span> ` : ''}${esc(s.quote || '')}${s.note ? `<div class="sub">${esc(s.note)}</div>` : ''}</div>`).join('')}</div></div>` : ''}
        ${voice.avoid && voice.avoid.length ? `<div class="ruleLine"><span class="ruleLabel">避免说法</span><div class="grow">${distillList(voice.avoid)}</div></div>` : ''}
        ${!voice.summary && !voice.tone && !voice.sentenceStyle && !voice.diction && !voice.address && !voice.humor && !voice.emotion && !samples.length && !(voice.avoid && voice.avoid.length) ? '<p class="empty">没有语言分析。</p>' : ''}
      </div>
      ${states.length ? `<div class="dSec"><h4>情绪与状态切换</h4>${states.map((s) => `<div class="ruleItem"><div class="ruleHead"><b>${esc(s.state)}</b>${s.trigger ? `<span class="sub">触发：${esc(s.trigger)}</span>` : ''}</div><div class="ruleBody">${esc(s.expression)}</div></div>`).join('')}</div>` : ''}
      ${rels.length ? `<div class="dSec"><h4>关系互动模式</h4>${rels.map((x) => `<div class="ruleItem"><div class="ruleHead"><b>${esc(x.person)}</b>${x.attitude ? `<span class="sub">${esc(x.attitude)}</span>` : ''}</div><div class="ruleBody">${esc(x.pattern || '')}</div></div>`).join('')}</div>` : ''}
      ${ooc.length ? `<div class="dSec"><h4>OOC 雷区</h4>${distillList(ooc)}</div>` : ''}
      ${audit.length ? `<div class="dSec"><h4>审计备注</h4>${distillList(audit)}</div>` : ''}
    `
  }

  function viewDistill() {
    const d = S.distill || {}
    const cfg = d.config || {}
    const j = d.job || null
    const running = !!(j && j.status === 'running')
    const mainRunning = !!(S.job && S.job.status === 'running')
    const lock = (running || mainRunning) ? 'disabled' : ''
    const pseudo = distillPseudoSettings(cfg)
    const route = d.route || {}
    const avail = !!d.available
    const target = d.targetChar || ''
    const targetAliases = Array.isArray(d.targetAliases) ? d.targetAliases : []
    const volsCount = Number(d.volumesCount) || 0
    const estCalls = volsCount + 1 + (cfg.auditPass !== false ? 1 : 0)
    const jp = distillStatusPill(j)
    const pct = j ? (j.status === 'done' ? 100 : (j.percent || 0)) : 0
    const volList = (j && Array.isArray(j.volumes) && j.volumes.length) ? j.volumes : (Array.isArray(d.volumes) ? d.volumes.map((v) => ({ id: v.id, scenes: v.scenes, chars: v.chars, status: 'pending' })) : [])
    const r = distillResult
    const resMeta = (r && r.meta) || (d.result && d.result.meta) || {}
    return `<section>
      <h2>⑦ 角色行为蒸馏 <span class="sub">不是设定百科：从原作对话提炼「在什么情境下，会怎样做、怎么说、为什么」的可执行行为规律</span></h2>
      <div class="card">
        <div class="cardHead"><h3>🧬 这是什么</h3><span class="pill ${d.hasResult ? 'ok' : ''}">${d.hasResult ? '已有蒸馏结果' : '尚无蒸馏结果'}</span></div>
        <p class="summary">角色资料卡回答「她是谁」，行为蒸馏回答「她在具体情境下会怎么做」。系统按篇把角色相关对话切卷 → 每卷逐场精读写行为笔记 → 汇总归并成带优先级的规则 → 独立审计修订 → 导出可直接粘贴给角色扮演模型的行为提示词。</p>
        <div class="chips">
          <span class="chip">角色 <b>${esc(target || '未填写')}</b></span>
          ${targetAliases.length ? `<span class="chip">其他称呼 <b>${esc(targetAliases.join('、'))}</b></span>` : ''}
          <span class="chip">匹配场景 <b>${esc(fmt(d.targetMatched || 0))}</b> / ${esc(fmt(d.scenes || 0))} 场</span>
          <span class="chip">分卷 <b>${esc(String(volsCount))}</b> 卷 · 每卷约 ≤ ${esc(String(cfg.maxVolumeChars || 48000))} 字符</span>
          <span class="chip">全量预计 <b>${esc(String(estCalls))}</b> 次调用（${esc(String(volsCount))} 卷精读 + 1 归并${cfg.auditPass !== false ? ' + 1 审计' : ''}）</span>
        </div>
        <p class="hint">与 ①–⑥ 的四区块资料提炼互相独立，<b>不会修改那些结果</b>。${avail ? `当前可分卷对话：<span class="mono">${esc(d.mdDir || '')}</span>` : '当前还没有可分卷对话 Markdown：开始蒸馏时会自动整理（只读取原始文本，不改动原始文件）。'}</p>
        ${!target ? `<p class="hint" style="color:#f0a35e">⚠ 还没有设置提炼对象。请先到 ④ 运行页填写角色名和其他称呼并保存。</p>` : ''}
        ${mainRunning ? `<p class="hint" style="color:#f0a35e">⚠ ④ 运行页有提炼任务正在运行，蒸馏需要等它结束后才能开始。</p>` : ''}
        <div class="row" style="margin-top:8px"><button id="bGotoRunTarget" class="btn small">去 ④ 设置提炼对象 / 其他称呼 →</button></div>
      </div>
      <div class="card">
        <div class="cardHead"><h3>模型与参数</h3><span class="pill">${route.provider ? esc(route.provider + ' / ' + route.model) : '自动选择'}</span></div>
        <div class="grid3">
          <div class="field"><label>模型（留空 = 沿用 ④ 运行页）</label><select id="dModel" ${running ? 'disabled' : ''}>${distillModelOptions()}</select></div>
          <div class="field"><label>推理强度（思考预算）</label><select id="dReasoning" ${running ? 'disabled' : ''}>${reasoningOptions(pseudo)}</select></div>
          <div class="field"><label>每卷最多字符数（6000–200000）</label><input id="dMaxChars" type="number" min="6000" max="200000" step="1000" value="${esc(cfg.maxVolumeChars || 48000)}" ${running ? 'disabled' : ''}></div>
        </div>
        <p class="hint" id="dReasoningHint">${esc(reasoningHint(pseudo))}</p>
        <div class="field" style="margin-top:8px"><label>本次侧重（可选，会加进每卷精读提示；例如「重点观察她谈到轮回与爱意时的语气变化」）</label><textarea id="dFocus" rows="2" maxlength="3000" placeholder="可不填。填写后模型会更留意这些方面，但不会忽略其他行为证据。" ${running ? 'disabled' : ''}>${esc(cfg.focus || '')}</textarea></div>
        <div class="row" style="margin-top:8px"><label class="check"><input type="checkbox" id="dAudit" ${cfg.auditPass !== false ? 'checked' : ''} ${running ? 'disabled' : ''}><span>独立审计（额外 1 次调用：对照证据审查规则、删过度推断、补漏）</span></label><span class="spacer"></span><span class="sub">${avail ? `匹配到角色场景 ${esc(fmt(d.targetMatched || 0))} / ${esc(fmt(d.scenes || 0))} 场` : ''}</span></div>
        <div class="row" style="margin-top:8px"><button id="bDistillSaveCfg" class="btn" ${running ? 'disabled' : ''}>保存蒸馏参数</button><span class="spacer"></span><span class="sub">参数与 ④ 运行页的模型/推理设置相互独立；这里留空模型则实时沿用 ④ 当前模型。</span></div>
        <p class="hint">推理 token 计入输出上限，选最高档会更慢但分析更充分。修改「每卷最多字符数」后，实际分卷与预计调用以开始运行时的切分为准。</p>
      </div>
      <div class="card">
        <div class="cardHead"><h3>蒸馏任务</h3><span id="dJobState" class="pill ${jp.c}">${esc(jp.t)}</span></div>
        <div class="barWrap"><div id="dBarFill" class="barFill" style="width:${pct}%"></div></div>
        <p id="dProgressText" class="summary">${esc(distillProgressText(j))}</p>
        <div id="dVolumes" class="chips">${distillVolumesHTML(volList)}</div>
        <div id="dRunLog" class="log" style="margin-top:8px">${esc((j && j.logs ? j.logs : []).join('\n'))}</div>
        <div class="row" style="margin-top:10px">
          <button id="bDistillRun" class="btn primary" ${(running || mainRunning) ? 'disabled' : ''}>✦ 开始全量蒸馏</button>
          <button id="bDistillTrial" class="btn" ${(running || mainRunning) ? 'disabled' : ''}>试跑第 1 卷</button>
          <button id="bDistillCancel" class="btn danger" ${running ? '' : 'disabled'}>停止蒸馏</button>
          <span class="spacer"></span>
          ${d.hasResult ? '<span class="sub">结果会自动保存并导出</span>' : ''}
        </div>
        <p class="hint">「试跑第 1 卷」只精读第 1 卷并归并 / 审计（约 3 次调用），结果标记为「部分试跑」，会覆盖当前蒸馏结果（旧结果自动快照）。正式全量会重读全部卷并覆盖试跑结果。全量预计调用超过 24 次时会二次确认。</p>
        ${d.hasResult && resMeta.partial ? `<p class="hint" style="color:#f0a35e">⚠ 当前保存的是试跑结果（只跑了 ${esc(String(resMeta.volumesRun || 0))} / ${esc(String(resMeta.volumesTotal || 0))} 卷），不是全量。点「开始全量蒸馏」生成完整版。</p>` : ''}
      </div>
      ${d.hasResult ? `<div class="card">
        <div class="cardHead"><h3>🧬 蒸馏结果</h3><span class="pill ok">${esc((r && r.targetChar) || target)}${resMeta.partial ? ' · 试跑' : ' · 全量'}</span><span class="sub">更新于 ${esc(fmtTime((r && r.updatedAt) || (d.result && d.result.updatedAt)))}</span></div>
        ${r ? `<div id="distillResultBody">${distillResultBody(r)}</div>` : `<p class="empty">正在读取蒸馏结果… <button id="bDistillReloadResult" class="btn small">重新读取</button></p>`}
        ${r ? `<div class="row" style="margin-top:12px">
          <button id="bDistillCopyCore" class="btn">复制精简行为提示词</button>
          <button id="bDistillCopyFull" class="btn">复制完整行为提示词</button>
          <button id="bDistillEdit" class="btn small">${distillEdit ? '收起 JSON 编辑' : '编辑 JSON'}</button>
          <span class="spacer"></span><span class="sub">提示词：精简 ${esc(fmt(resMeta.promptChars ? resMeta.promptChars.core : 0))} 字符 · 完整 ${esc(fmt(resMeta.promptChars ? resMeta.promptChars.full : 0))} 字符</span>
        </div>` : ''}
        ${distillEdit && r ? `<div style="margin-top:10px"><textarea id="dEditJson" rows="20" spellcheck="false" class="mono">${esc(JSON.stringify(r, null, 2))}</textarea><div class="row" style="margin-top:8px"><button id="bDistillSaveJson" class="btn primary small">保存编辑</button><button id="bDistillCancelJson" class="btn small">取消</button><span class="sub">保存前会自动快照旧结果；规则统计按当前证据清单重新计算。</span></div></div>` : ''}
        <div class="row" style="margin-top:12px;border-top:1px dashed var(--line);padding-top:10px">
          <input id="dOutDir" class="grow mono" value="${esc(distillExportDir || resMeta.exportDir || '')}" placeholder="导出文件夹路径（留空使用默认导出位置）">
          <button id="bDistillExport" class="btn primary" ${running ? 'disabled' : ''}>导出全部文件</button>
          <button id="bDistillReveal" class="btn" ${running ? 'disabled' : ''}>📁 打开导出目录</button>
        </div>
        <p class="hint">已导出 ${Array.isArray(resMeta.exportFiles) ? resMeta.exportFiles.length : 0} 个文件到 <span class="mono">${esc(resMeta.exportDir || '（尚未导出）')}</span>。导出包包含精简 / 完整行为提示词、行为规则 Markdown、完整 JSON 与证据清单，可直接把精简版粘贴给角色扮演模型。</p>
        ${Array.isArray(resMeta.exportFiles) && resMeta.exportFiles.length ? `<div class="chips">${resMeta.exportFiles.map((f) => `<span class="chip" title="${esc(String(f.chars || ''))} 字符">${esc(f.file || '')}</span>`).join('')}</div>` : ''}
      </div>` : ''}
    </section>`
  }

  function collectDistillCfg() {
    const cfg = {}
    const sel = $('dModel') ? $('dModel').value : ''
    if (sel) { const i = sel.indexOf('::'); cfg.provider = sel.slice(0, i); cfg.model = sel.slice(i + 2) }
    else { cfg.provider = ''; cfg.model = '' }
    if ($('dReasoning')) cfg.reasoningEffort = $('dReasoning').value || 'auto'
    cfg.maxVolumeChars = Number($('dMaxChars').value) || 48000
    cfg.auditPass = $('dAudit').checked
    cfg.focus = $('dFocus').value.trim()
    return cfg
  }

  async function saveDistillCfg() {
    const r = await postJSON('/api/distill/config', collectDistillCfg())
    if (!r || !r.ok) { toast('❌ ' + ((r && r.error) || '保存蒸馏参数失败')); return false }
    setState(r.state)
    return true
  }

  function updateDistillDynamic() {
    if (!S || tab !== 'distill') return
    const d = S.distill || {}
    const j = d.job || null
    const running = !!(j && j.status === 'running')
    const pct = j ? (j.status === 'done' ? 100 : (j.percent || 0)) : 0
    const fill = $('dBarFill'); if (fill) fill.style.width = pct + '%'
    const pt = $('dProgressText'); if (pt) pt.textContent = distillProgressText(j)
    const js = $('dJobState'); if (js) { const sp = distillStatusPill(j); js.textContent = sp.t; js.className = 'pill ' + sp.c }
    const lg = $('dRunLog'); if (lg) { const txt = (j && j.logs ? j.logs : []).join('\n'); if (lg.textContent !== txt) { lg.textContent = txt; lg.scrollTop = lg.scrollHeight } }
    const vw = $('dVolumes')
    if (vw && j && Array.isArray(j.volumes)) { const sig = j.volumes.map((v) => v.status).join(','); if (vw.dataset.sig !== sig) { vw.dataset.sig = sig; vw.innerHTML = distillVolumesHTML(j.volumes) } }
    const br = $('bDistillRun'); if (br) br.disabled = running || !!(S.job && S.job.status === 'running')
    const bt = $('bDistillTrial'); if (bt) bt.disabled = running || !!(S.job && S.job.status === 'running')
    const bc = $('bDistillCancel'); if (bc) bc.disabled = !running
  }

  function bindDistill() {
    if ($('bGotoRunTarget')) $('bGotoRunTarget').onclick = () => setTab('run')
    if ($('dModel')) $('dModel').onchange = async () => {
      const ok = await saveDistillCfg()
      if (ok) { toast('蒸馏模型已保存'); render() }
    }
    if ($('bDistillSaveCfg')) $('bDistillSaveCfg').onclick = async () => {
      const ok = await saveDistillCfg()
      if (ok) { toast('蒸馏参数已保存'); render() }
    }
    const runDistill = async (trial) => {
      if (busy) return
      if (!trial && !(S.distill && S.distill.targetChar)) { toast('请先设置提炼对象（角色名）'); return }
      if (trial && !confirm('试跑只精读第 1 卷（约 3 次调用），生成的是「部分试跑」结果，会覆盖当前蒸馏结果（旧结果自动快照）。继续？')) return
      busy = true
      try {
        if (!(await saveDistillCfg())) return
        const payload = trial ? { limitVolumes: 1 } : {}
        let r = await postJSON('/api/distill', payload)
        if (r && r.needConfirm) {
          if (!confirm(r.error || '预计调用次数较多，确定继续？')) return
          r = await postJSON('/api/distill', Object.assign({}, payload, { confirm: true }))
        }
        if (!r || !r.ok) { toast('❌ ' + ((r && r.error) || '启动蒸馏失败')); return }
        if (r.state) setState(r.state)
        else { const st = await getJSON('/api/state'); if (st && st.ok) setState(st) }
        toast(trial ? '🧪 试跑第 1 卷已开始' : '🧬 角色行为蒸馏已开始')
        render()
      } catch (e) { toast('❌ ' + ((e && e.message) || e)) }
      finally { busy = false }
    }
    if ($('bDistillRun')) $('bDistillRun').onclick = () => runDistill(false)
    if ($('bDistillTrial')) $('bDistillTrial').onclick = () => runDistill(true)
    if ($('bDistillCancel')) $('bDistillCancel').onclick = async () => {
      const r = await postJSON('/api/distill/cancel', {})
      if (r && r.state) setState(r.state)
      toast((r && r.message) || (r && r.ok ? '已请求停止蒸馏' : '当前没有正在运行的蒸馏任务'))
      render()
    }
    if ($('bDistillReloadResult')) $('bDistillReloadResult').onclick = async () => { await loadDistillResult(); render() }
    const copyPrompt = async (variant) => {
      try {
        const r = await getJSON('/api/distill/prompt?variant=' + variant)
        if (!r || !r.ok) return toast('❌ ' + ((r && r.error) || '读取提示词失败'))
        await navigator.clipboard.writeText(r.text || '')
        toast(`已复制${variant === 'core' ? '精简' : '完整'}行为提示词（${fmt((r.text || '').length)} 字符）`)
      } catch (e) { toast('❌ 复制失败：' + ((e && e.message) || e)) }
    }
    if ($('bDistillCopyCore')) $('bDistillCopyCore').onclick = () => copyPrompt('core')
    if ($('bDistillCopyFull')) $('bDistillCopyFull').onclick = () => copyPrompt('full')
    if ($('bDistillEdit')) $('bDistillEdit').onclick = async () => {
      distillEdit = !distillEdit
      if (distillEdit && !distillResult) await loadDistillResult()
      render()
    }
    if ($('bDistillCancelJson')) $('bDistillCancelJson').onclick = () => { distillEdit = false; render() }
    if ($('bDistillSaveJson')) $('bDistillSaveJson').onclick = async () => {
      const raw = $('dEditJson') ? $('dEditJson').value : ''
      let parsed
      try { parsed = JSON.parse(raw) } catch (e) { return toast('❌ JSON 解析失败：' + ((e && e.message) || e)) }
      const r = await postJSON('/api/distill/save', { result: parsed })
      if (!r || !r.ok) return toast('❌ ' + ((r && r.error) || '保存蒸馏结果失败'))
      if (r.result) distillResult = r.result
      if (r.state) setState(r.state)
      distillEdit = false
      toast('蒸馏结果已保存（旧结果已自动快照）')
      render()
    }
    if ($('bDistillExport')) $('bDistillExport').onclick = async () => {
      const outDir = $('dOutDir') ? $('dOutDir').value.trim() : ''
      const r = await postJSON('/api/distill/export', { outDir })
      if (!r || !r.ok) return toast('❌ ' + ((r && r.error) || '导出失败'))
      distillExportDir = r.outDir || ''
      if (r.state) setState(r.state)
      await loadDistillResult()
      toast(`已导出 ${r.files ? r.files.length : 0} 个文件 → ${r.outDir}`)
      render()
    }
    if ($('bDistillReveal')) $('bDistillReveal').onclick = async () => {
      const outDir = $('dOutDir') ? $('dOutDir').value.trim() : ''
      const r = await postJSON('/api/distill/reveal', { outDir })
      toast(r && r.ok ? '已在资源管理器中打开导出目录' : '❌ ' + ((r && r.error) || '打开目录失败'))
    }
  }

  /* ------------------------------ ⑤ 结果 ------------------------------ */

  function viewResults() {
    const bl = S.blocks || []
    const res = S.results || {}
    const out = S.lastOutputs
    const runId = (S.lastRun && S.lastRun.runId) || (out && out.runId) || ''
    return `<section>
      <h2>⑤ 结果 <span class="sub">每个区块独立成文；可直接编辑、保存版本、对比与恢复</span></h2>
      <div class="card">
        <div class="cardHead"><h3>提炼文本</h3><span class="pill ${runId ? 'ok' : ''}">${runId ? '最近运行 ' + esc(runId) : '尚无提炼结果'}</span></div>
        <p class="hint">文本为模型按该区块提示词生成的纯文本。每次保存 / 清空 / 恢复前都会自动留存一份版本（每区块最多 30 份）。${S.job && S.job.status === 'running' ? ' 当前有任务在运行，完成后结果会自动出现。' : ''}</p>
        <div class="row"><span class="spacer"></span><button id="bExportJump" class="btn ghost" ${Object.keys(res).some((k) => (res[k] || '').trim()) ? '' : 'disabled'}>前往导出 →</button></div>
      </div>
      ${(() => {
        const vr = S.volumeReport
        if (!vr || !Array.isArray(vr.blocks) || !vr.blocks.length) return ''
        const pctCls = (p) => (Number(p) >= 98 ? 'ok' : (Number(p) >= 85 ? '' : 'warn'))
        return `<div class="card covCard">
          <div class="cardHead"><h3>📊 分卷全读 · 引用覆盖率核对</h3><span class="pill">${esc(vr.createdAt ? fmtTime(vr.createdAt) : '')}${vr.runId ? ' · ' + esc(vr.runId) : ''}</span></div>
          <p class="hint">对象：<b>${esc(vr.targetChar || '')}</b> · 对话全集 ${esc(fmt(vr.totalScenes))} 场 / ${esc(fmt(vr.totalChars))} 字符 · 共 ${esc(String((vr.volumes || []).length))} 卷。统计口径：只认模型输出中形如 <span class="mono">[场景 Sxxxx]</span> 的合法场景编号（S0001–S0605），同一场被引用多次只计 1 场；这个数字是「模型笔记/成稿引用了多少场原文」，不是「写得多好」。</p>
          ${vr.blocks.map((c) => {
            const total = c.totalScenes || vr.totalScenes || 0
            const missing = c.stillMissing || []
            return `<div class="covRow">
              <div class="covHead"><b>${esc(c.blockName || c.block)}</b><span class="spacer"></span><span class="sub">用时 ${(Number(c.elapsedMs || 0) / 60000).toFixed(1)} 分钟 · 笔记 ${esc(String(c.noteCount || 0))} 份 / ${esc(fmt(c.notesChars || 0))} 字符 · 成稿 ${esc(fmt(c.resultChars || 0))} 字符</span></div>
              <div class="covChain">
                <span class="pill ${pctCls(c.noteCoveragePct)}">逐场笔记 ${esc(String(c.noteCovered ?? '—'))}/${esc(String(total))} · ${esc(String(c.noteCoveragePct ?? '—'))}%</span>
                <span class="sub">→ 补读 ${esc(String(c.supplementCalls || 0))} 次 / ${esc(String(c.supplementScenes || 0))} 场 →</span>
                <span class="pill ${pctCls(c.finalNoteCoveragePct)}">笔记覆盖 ${esc(String(c.finalNoteCovered ?? '—'))}/${esc(String(total))} · ${esc(String(c.finalNoteCoveragePct ?? '—'))}%</span>
                <span class="sub">→ 归并成稿 →</span>
                <span class="pill ${pctCls(c.finalCoveragePct)}">成稿引用 ${esc(String(c.finalCovered ?? '—'))}/${esc(String(total))} · ${esc(String(c.finalCoveragePct ?? '—'))}%</span>
              </div>
              <div class="sub">成稿未覆盖 ${esc(String(c.finalMissing || 0))} 场${missing.length ? ' · 逐场笔记仍未覆盖：' + esc(missing.slice(0, 30).join('、')) + (missing.length > 30 ? ` …（共 ${missing.length} 场）` : '') : ' · 逐场笔记已覆盖全部场次'}</div>
            </div>`
          }).join('')}
        </div>`
      })()}
      ${(() => {
        const stages = (S.stages || [])
        if (!stages.length) return ''
        return `<div class="card">
          <div class="cardHead"><h3>阶段保存（中途成果）</h3><span class="pill warn">${stages.length} 份</span></div>
          <p class="hint">手动停止时留下的分块候选结果：尚未分层归并、未经审核，单独存放，不会覆盖上面的正式结果。</p>
          ${stages.map((s) => `<div class="stageRow">
            <span class="pill ok">${esc(s.blockName || s.blockId)}</span>
            <span class="sub">已完成 ${esc(String(s.chunksDone))}/${esc(String(s.chunksTotal))} 块 · ${esc(fmt(s.chars))} 字符 · ${esc(fmtTime(s.savedAt))} · <span class="mono">${esc(s.runId || '')}</span></span>
            <span class="spacer"></span>
            <a class="btn small" href="/api/stage?file=${encodeURIComponent(s.file)}" target="_blank" rel="noopener">查看</a>
            <a class="btn small" href="/api/stage?file=${encodeURIComponent(s.file)}&download=1">下载</a>
          </div>`).join('')}
        </div>`
      })()}
      ${bl.map((b) => {
        const text = (dirty.has(b.id) && localResults[b.id] !== undefined) ? localResults[b.id] : (res[b.id] || localResults[b.id] || '')
        const vs = (S.versions || {})[b.id] || []
        const cur = text.length
        return `<div class="card resCard" data-id="${esc(b.id)}">
          <div class="rHead"><span class="rTitle">${esc(b.name)}</span><span class="pill ${text.trim() ? 'ok' : ''}">${text.trim() ? '已生成' : '待提炼'}</span><span class="pill">${esc(fmt(cur))} 字符</span><span class="spacer"></span>${dirty.has(b.id) ? '<span class="pill warn">有未保存修改</span>' : ''}</div>
          <textarea id="res-text-${esc(b.id)}" spellcheck="false" placeholder="该区块的提炼结果会显示在这里…">${esc(text)}</textarea>
          <div class="row" style="margin-top:8px">
            <button class="btn primary r-save small" data-id="${esc(b.id)}">保存修改</button>
            <button class="btn small r-snap" data-id="${esc(b.id)}">手动快照</button>
            <button class="btn small r-copy" data-id="${esc(b.id)}">复制全文</button>
            <button class="btn small r-clear danger" data-id="${esc(b.id)}">清空</button>
            <span class="spacer"></span>
            <span class="sub">${vs.length} 个历史版本</span>
            ${vs.length ? `<select id="ver-${esc(b.id)}" style="width:auto;max-width:290px">${vs.map((v) => `<option value="${v.index}">${esc(fmtTime(v.time))} · ${esc(v.reason || '')} · ${esc(fmt(v.chars))} 字</option>`).join('')}</select><button class="btn small r-diff" data-id="${esc(b.id)}">对比</button><button class="btn small r-restore" data-id="${esc(b.id)}">恢复</button>` : ''}
          </div>
          <div id="diff-${esc(b.id)}" class="diffBox" style="display:none"></div>
        </div>`
      }).join('')}
    </section>`
  }

  function applyResultState(r, id) {
    if (!r.ok) { toast('❌ ' + (r.error || '')); return false }
    dirty.delete(id); diffHTML[id] = ''; localResults[id] = undefined
    const keepBlocks = blocksLocal
    setState(r.state); blocksLocal = keepBlocks
    localResults = Object.assign({}, r.state.results || {})
    return true
  }

  function bindResults() {
    const bl = S.blocks || []
    bl.forEach((b) => {
      const id = b.id
      const ta = $('res-text-' + id)
      if (ta) ta.oninput = () => { dirty.add(id); localResults[id] = ta.value; const p = ta.closest('.rHead'); if (p) { const w = p.querySelector('.pill.warn'); if (!w) { const s = p.querySelector('.spacer'); if (s) s.insertAdjacentHTML('afterend', '<span class="pill warn">有未保存修改</span>') } } }
      const save = document.querySelector(`.r-save[data-id="${id}"]`)
      if (save) save.onclick = async () => {
        const t = ta ? ta.value : ''
        const r = await postJSON('/api/result', { id, action: 'save', text: t })
        if (!applyResultState(r, id)) return
        render(); toast('已保存「' + b.name + '」')
      }
      const snap = document.querySelector(`.r-snap[data-id="${id}"]`)
      if (snap) snap.onclick = async () => { const r = await postJSON('/api/result', { id, action: 'snapshot', reason: '手动快照' }); if (!applyResultState(r, id)) return; const k = blocksLocal; setState(r.state); blocksLocal = k; render(); toast('已保存快照') }
      const cp = document.querySelector(`.r-copy[data-id="${id}"]`)
      if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(ta ? ta.value : ''); toast('已复制到剪贴板') } catch { toast('复制失败：请手动全选复制') } }
      const clr = document.querySelector(`.r-clear[data-id="${id}"]`)
      if (clr) clr.onclick = async () => { if (!confirm('清空该区块的当前结果？（清空前自动留版本）')) return; const r = await postJSON('/api/result', { id, action: 'clear' }); if (!applyResultState(r, id)) return; render(); toast('已清空') }
      const rstr = document.querySelector(`.r-restore[data-id="${id}"]`)
      if (rstr) rstr.onclick = async () => { const sel = $('ver-' + id); const idx = Number(sel ? sel.value : 0); if (!confirm('恢复所选历史版本为当前结果？（恢复前自动快照当前内容）')) return; const r = await postJSON('/api/result', { id, action: 'restore', index: idx }); if (!applyResultState(r, id)) return; render(); toast('已恢复历史版本') }
      const df = document.querySelector(`.r-diff[data-id="${id}"]`)
      if (df) df.onclick = async () => {
        const sel = $('ver-' + id); const idx = Number(sel ? sel.value : 0)
        const r = await getJSON('/api/version?id=' + encodeURIComponent(id) + '&index=' + idx)
        if (!r.ok) return toast('❌ ' + (r.error || ''))
        const cur = ta ? ta.value : ''
        const box = $('diff-' + id); if (!box) return
        box.innerHTML = buildDiff(r.content, cur); box.style.display = 'block'
      }
    })
    if ($('bExportJump')) $('bExportJump').onclick = () => setTab('export')
  }

  function buildDiff(a, b) {
    const A = String(a || '').split('\n'), B = String(b || '').split('\n')
    let html = '<span class="dHead">—— 历史版本 → 当前文本（+ 为当前新增，− 为版本独有）——</span>'
    if (A.length * B.length > 260000) {
      html += A.map((l) => `<span class="dDel">− ${esc(l)}</span>`).join('') + B.map((l) => `<span class="dAdd">+ ${esc(l)}</span>`).join('')
      return html
    }
    const dp = new Array(A.length + 1)
    for (let i = 0; i <= A.length; i++) dp[i] = new Uint32Array(B.length + 1)
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i][j] = (A[i] === B[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    let i = 0, j = 0; const out = []
    while (i < A.length && j < B.length) {
      if (A[i] === B[j]) { out.push(`<span class="dSame">  ${esc(A[i])}</span>`); i++; j++ }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push(`<span class="dDel">− ${esc(A[i])}</span>`); i++ }
      else { out.push(`<span class="dAdd">+ ${esc(B[j])}</span>`); j++ }
    }
    while (i < A.length) { out.push(`<span class="dDel">− ${esc(A[i])}</span>`); i++ }
    while (j < B.length) { out.push(`<span class="dAdd">+ ${esc(B[j])}</span>`); j++ }
    return html + out.join('')
  }

  /* ------------------------------ ⑥ 导出 ------------------------------ */

  function viewExport() {
    const fm = S.formatMeta || {}
    const sel = S.formats || []
    const st = S.settings || {}
    const j = S.job
    const out = S.lastOutputs
    const hist = Array.isArray(S.exportHistory) ? S.exportHistory : []
    const latestKey = hist[0] ? hist[0].id : ''
    const posNames = ['0 · 角色定义前', '1 · 角色定义后', '2 · 作者注释前', '3 · 作者注释后', '4 · @D 角色深度（按深度注入）', '5 · @D 示例消息前', '6 · @D 示例消息后', "7 · @D 到 Author's Note（Outlet）"]
    const roleNames = ['system', 'user', 'assistant']
    const allFmtKeys = ['md', 'worldbook', 'card', 'full', 'evidence']
    const fmtChoices = [
      { value: 'all', label: '全部格式（推荐）：4 份分区 Markdown + 世界书 + 角色卡 + 全量数据 + 证据清单' },
      { value: 'md', label: '四个分区 Markdown（每个分区一份独立 .md，共 4 份）' },
      { value: 'worldbook', label: 'SillyTavern 世界书 JSON' },
      { value: 'card', label: 'SillyTavern 角色卡 V2 JSON' },
      { value: 'full', label: '全量数据 JSON（含任务规则与设置）' },
      { value: 'evidence', label: '证据清单 JSON（清洗后片段）' },
    ]
    const selKey = (sel.length === allFmtKeys.length && allFmtKeys.every((k) => sel.includes(k))) ? 'all' : sel.join(',')
    if (selKey && selKey !== 'all' && !fmtChoices.some((c) => c.value === selKey)) fmtChoices.push({ value: selKey, label: '当前组合：' + sel.map((k) => (fm[k] && fm[k].label) || k).join(' + ') })
    const kindClass = (k) => k === '极速提炼' ? 'pink' : (k === '分块提炼' ? '' : 'ok')
    const histHtml = hist.length ? `<div class="expList">${hist.map((e) => {
      const open = exportOpen[e.id] !== undefined ? !!exportOpen[e.id] : (e.id === latestKey)
      const fmts = (e.formats || []).map((k) => `<span class="pill">${esc((fm[k] && fm[k].label) || k)}</span>`).join(' ')
      return `<div class="expRec ${open ? 'open' : ''}" data-exp="${esc(e.id)}">
        <div class="expHead" data-exp-toggle="${esc(e.id)}" title="点击展开 / 收起该导出目录的文件">
          <span class="expTime mono">${esc(fmtTime(e.generatedAt))}</span>
          <span class="pill ${kindClass(e.kindLabel)}">${esc(e.kindLabel || '导出')}</span>
          ${e.custom ? '<span class="pill ok">自定义目录</span>' : ''}
          <b class="mono expRun">${esc(e.runId)}</b>
          <span class="sub expBrief">${esc(e.exportName || '')} · ${e.files.length} 个文件 · ${esc(fmtBytes(e.totalBytes))}${e.counts && e.counts.chars ? ' · ' + esc(fmt(e.counts.chars)) + ' 字' : ''}${e.route ? ' · ' + esc(e.route) : ''}</span>
          <span class="spacer"></span>
          <button class="btn small expReveal" data-exp="${esc(e.id)}" title="在资源管理器中打开该导出目录">📁 打开目录</button>
          <button class="btn small expToggle" data-exp-toggle="${esc(e.id)}">${open ? '收起 ▴' : '展开文件 ▾'}</button>
        </div>
        ${open ? `<div class="expBody">
          <div class="expPath"><span class="sub">目录</span><code class="mono">${esc(e.outDir)}</code><button class="btn small expCopyPath" data-key="${esc(e.id)}">复制路径</button></div>
          ${(e.formats || []).length ? `<div class="expFmts"><span class="sub">格式</span>${fmts}</div>` : ''}
          <div class="outFiles">${e.files.map((f) => `<div class="outFile" data-file="${esc(f.file)}" data-key="${esc(e.id)}"><span class="ofTitle">${esc(f.title || f.kind || '')}</span><span class="ofName">${esc(f.file)}</span><span class="ofMeta">${esc(fmt(f.chars || 0))} 字 · ${esc(fmtBytes(f.bytes || 0))}</span>${f.exists === false ? '<span class="pill bad">文件缺失</span>' : ''}<span class="btn small">预览</span></div>`).join('')}</div>
        </div>` : ''}
      </div>`
    }).join('')}</div>` : `<p class="empty">还没有导出记录。完成一次提炼会自动导出，或在上方手动点「导出（按所选格式）」。</p>`
    return `<section>
      <h2>⑥ 导出 <span class="sub">纯文本 MD · SillyTavern 世界书 JSON · SillyTavern 角色卡 V2 JSON · 全量数据 · 证据清单</span></h2>
      <div class="card">
        <div class="cardHead"><h3>导出格式</h3><span class="sub">下拉选择要导出的格式</span></div>
        <div class="row">
          <select id="fmtSel" class="grow" style="max-width:640px">${fmtChoices.map((c) => `<option value="${esc(c.value)}" ${c.value === selKey ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
          <span class="sub">分区 Markdown 会把四个分区各存成一份独立 .md（文件名带 01_…04_ 序号）；世界书 / 角色卡里四个分区是 4 个条目</span>
        </div>
        <div class="row" style="margin-top:10px">
          <input id="exName" class="grow mono" style="max-width:260px" value="${esc(st.exportName || '爱莉希雅')}" placeholder="导出名称 / 角色名">
          <span class="sub">用于文件名与世界书 / 角色卡 / 全量数据中的名称</span>
        </div>
      </div>
      <div class="card">
        <div class="cardHead"><h3>SillyTavern 世界书设置</h3><span class="sub">仅在选择 worldbook / card / 全部格式时生效；会写入全量数据的 worldbook_options</span></div>
        <div class="grid3">
          <div class="field"><label>注入位置 position</label><select id="wiPosition">${posNames.map((n, i) => `<option value="${i}" ${Number(st.wiPosition) === i ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
          <div class="field"><label>深度 depth（position=4 时）</label><input id="wiDepth" type="number" min="0" max="20" value="${esc(st.wiDepth ?? 4)}"></div>
          <div class="field"><label>角色 role（position=4 时）</label><select id="wiRole">${roleNames.map((n) => `<option value="${n}" ${st.wiRole === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
          <div class="field"><label>插入顺序 order（每条区块递增）</label><input id="wiOrder" type="number" value="${esc(st.wiOrder ?? 100)}"></div>
          <div class="field"><label>关键词 keys（逗号分隔；留空=常驻条目）</label><input id="wiKeys" class="mono" value="${esc(st.wiKeys || '')}"></div>
          <div class="field"><label>Outlet 名称（position=7 时）</label><input id="wiOutlet" class="mono" value="${esc(st.wiOutlet || '')}"></div>
        </div>
        <p class="hint">默认：position=1（角色定义后）· order=100 起 · keys=爱莉希雅。若 keys 为空则条目 constant=true、selective=false（常驻注入）；有关键词时 constant=false、selective=true。</p>
      </div>
      <div class="card">
        <div class="cardHead"><h3>执行导出</h3><span class="pill ${hist.length ? 'ok' : ''}">${hist.length ? '最近导出 ' + esc(hist[0].runId || '') : '尚无导出'}</span><span class="spacer"></span><button id="bExportNow" class="btn primary" ${!Object.keys(S.results || {}).some((k) => (S.results[k] || '').trim()) ? 'disabled' : ''}>导出（按所选格式）</button></div>
        <div class="row" style="margin-bottom:10px">
          <label class="sub" style="flex:none">导出位置</label>
          <input id="exDir" class="grow mono" value="${esc(st.exportDir || '')}" placeholder="留空 = 默认 courtyard_forge/exports/&lt;runId&gt;/">
          <button id="bPickExDir" class="btn small">📁 选择文件夹…</button>
          <button id="bResetExDir" class="btn small" title="恢复为默认导出位置（courtyard_forge/exports/&lt;runId&gt;/）">恢复默认</button>
        </div>
        <p class="hint">留空或「恢复默认」= 保存到独立数据目录的 exports/&lt;runId&gt;/；填了文件夹（可点「选择文件夹…」浏览）后，导出文件直接放在该文件夹里（manifest.json 也在其中），也会照样出现在下方「历史导出记录」并标「自定义目录」。相对路径相对工作目录解析。</p>
        <div class="row"><button id="bSaveExpCfg" class="btn small">保存导出设置</button><span class="sub">保存 / 导出都会记住上面的导出位置与所选格式。</span></div>
      </div>
      <div class="card">
        <div class="cardHead"><h3>历史导出记录</h3><span class="pill">${hist.length} 条</span><span class="spacer"></span><button id="bOpenExportsRoot" class="btn small">📁 打开导出总目录</button></div>
        <p class="hint">按导出时间倒序排列，每次导出都会留档。点击记录条展开该目录的文件列表；点文件行「预览」会弹出独立的预览窗口（固定在当前视野内，可同时开多个、拖标题栏移动，点 ✕ 或按 Esc 关闭），也可下载；点「📁 打开目录」会在系统文件管理器中直接打开该导出目录，「复制路径」可把目录路径拷到剪贴板。</p>
        ${histHtml}
      </div>
    </section>`
  }

  function collectExportCfg() {
    const allFmtKeys = ['md', 'worldbook', 'card', 'full', 'evidence']
    const selVal = ($('fmtSel') && $('fmtSel').value) || 'all'
    return {
      exportName: $('exName').value.trim() || '爱莉希雅',
      exportDir: $('exDir') ? $('exDir').value.trim() : '',
      formats: selVal === 'all' ? allFmtKeys.slice() : selVal.split(',').filter(Boolean),
      wiPosition: Number($('wiPosition').value), wiDepth: Number($('wiDepth').value), wiRole: $('wiRole').value,
      wiOrder: Number($('wiOrder').value), wiKeys: $('wiKeys').value, wiOutlet: $('wiOutlet').value,
    }
  }

  /* 文件夹选择器：弹窗浏览本机文件夹（GET /api/fs 列目录，POST /api/mkdir 新建子文件夹）。
     opts 可选：{ inputId:'填入的输入框', title, hint, quick:'dataset', confirmText, onPick(p) }
     默认行为 = ⑥ 导出页的「导出位置」（填入 #exDir）；① 语料页的「打开目录」复用它（填入 #datasetDir）。 */
  function openDirPicker(startPath, opts) {
    opts = opts || {}
    const inputId = opts.inputId || 'exDir'
    const isDataset = opts.quick === 'dataset'
    const old = $('dirPickMask'); if (old) old.remove()
    const mask = document.createElement('div')
    mask.id = 'dirPickMask'; mask.className = 'dirPickMask'
    const quickBtns = isDataset
      ? `<span class="sub">快捷：</span><button class="btn small" data-dp="work">工作目录</button><button class="btn small" data-dp="home">用户主目录</button><button class="btn small" data-dp="pc">💻 此电脑</button><button class="btn small" data-dp="cur">当前填写路径</button>`
      : `<span class="sub">快捷：</span><button class="btn small" data-dp="exroot">默认导出目录</button><button class="btn small" data-dp="work">工作目录</button><button class="btn small" data-dp="home">用户主目录</button><button class="btn small" data-dp="pc">💻 此电脑</button>`
    mask.innerHTML = `<div class="dirPickBox">
      <div class="cardHead"><h3>${esc(opts.title || '选择导出文件夹')}</h3><span class="spacer"></span><button class="btn small" id="dpClose">✕ 关闭</button></div>
      <div class="row"><button class="btn small" id="dpUp">↑ 上一级</button><input id="dpInput" class="grow mono" placeholder="输入文件夹路径后按 Enter 跳转"><button class="btn small" id="dpGo">前往</button></div>
      <div class="row" style="margin-top:8px">${quickBtns}</div>
      <div class="dirPickPath mono" id="dpPath">读取中…</div>
      <div class="dirPickList" id="dpList"></div>
      <div class="row" style="margin-top:8px"><input id="dpNewName" placeholder="在此新建子文件夹，名字…"><button class="btn small" id="dpNew">＋ 新建文件夹</button></div>
      <div class="row" style="margin-top:10px"><span class="sub">${esc(opts.hint || '进入要导出的文件夹后点右侧按钮；导出的文件会直接放在这个文件夹里。')}</span><span class="spacer"></span><button class="btn primary" id="dpPick">${esc(opts.confirmText || '✓ 选择此文件夹')}</button></div>
    </div>`
    document.body.appendChild(mask)
    let cur = { ok: false, path: '', parent: '', dirs: [] }
    const close = () => mask.remove()
    const show = (j) => {
      if (!j || !j.ok) { $('dpPath').textContent = '❌ ' + ((j && j.error) || '读取文件夹失败'); return }
      cur = j
      $('dpPath').textContent = j.path || '此电脑（选择磁盘）'
      $('dpInput').value = j.path || ''
      $('dpUp').disabled = !j.parent
      $('dpPick').disabled = !j.path
      $('dpNew').disabled = !j.path
      const list = $('dpList')
      list.innerHTML = (j.dirs && j.dirs.length)
        ? j.dirs.map((d) => `<div class="dirPickRow" data-dp-path="${esc(d.path)}"><span class="dirPickIcon">${j.drives ? '💽' : '📁'}</span><span class="mono">${esc((j.drives ? d.path : d.name).replace(/\\$/, ''))}</span></div>`).join('')
        : '<div class="sub" style="padding:12px 4px">（这个文件夹里没有子文件夹）</div>'
      list.querySelectorAll('.dirPickRow').forEach((row) => { row.onclick = () => load(row.dataset.dpPath) })
    }
    const load = async (p) => {
      const j = await getJSON('/api/fs?path=' + encodeURIComponent(p || ''))
      if (j && j.ok) show(j); else { $('dpPath').textContent = '❌ ' + ((j && j.error) || '读取文件夹失败') }
    }
    const quick = (kind) => {
      const st = S.settings || {}
      if (kind === 'exroot') return load(st.exportsRoot || '')
      if (kind === 'work') return load(S.workspaceDir || '')
      if (kind === 'home') return load(osHomeHint || '')
      if (kind === 'pc') return load(pcPath || '')
      if (kind === 'cur') { const inp = $(inputId); return load((inp && inp.value.trim()) || S.workspaceDir || osHomeHint || '') }
    }
    let osHomeHint = '', pcPath = ''
    mask.querySelectorAll('[data-dp]').forEach((b) => { b.onclick = () => quick(b.dataset.dp) })
    $('dpUp').onclick = () => { if (cur.parent) load(cur.parent) }
    $('dpGo').onclick = () => load($('dpInput').value.trim())
    $('dpInput').onkeydown = (ev) => { if (ev.key === 'Enter') load($('dpInput').value.trim()) }
    $('dpNew').onclick = async () => {
      const nm = ($('dpNewName').value || '').trim()
      if (!cur.path) return toast('请先进入要新建文件夹的位置')
      if (!nm) return toast('请先填写新文件夹名字')
      const r = await postJSON('/api/mkdir', { parent: cur.path, name: nm })
      if (!r.ok) return toast('❌ ' + (r.error || '新建文件夹失败'))
      $('dpNewName').value = ''
      load(r.path)
    }
    $('dpPick').onclick = () => {
      if (!cur.path) return
      const inp = $(inputId); if (inp) inp.value = cur.path
      close()
      if (typeof opts.onPick === 'function') opts.onPick(cur.path)
      else toast('已选择导出文件夹：' + cur.path + '（保存或导出后生效）')
    }
    $('dpClose').onclick = close
    mask.onclick = (ev) => { if (ev.target === mask) close() }
    ;(async () => {
      // 首次打开：优先用输入框里已有的路径；否则导出位置从默认导出目录、数据集从工作目录开始
      const st = S.settings || {}
      let p = String(startPath || '').trim()
      if (!p) p = isDataset ? (S.workspaceDir || '') : (st.exportsRoot || '')
      const j = await getJSON('/api/fs?path=' + encodeURIComponent(p))
      if (j && j.ok) { osHomeHint = j.home || ''; pcPath = j.drives ? j.path || '__drives__' : ''; show(j) }
      else if (p) { const fb = isDataset ? (S.workspaceDir || '') : (st.exportsRoot || ''); const j2 = await getJSON('/api/fs?path=' + encodeURIComponent(fb)); if (j2 && j2.ok) { osHomeHint = j2.home || ''; show(j2) } else show(j) }
      else show(j)
    })()
  }

  /* 导出文件预览窗口：点一次预览开一个独立浮层窗口（挂在 body 上、固定视口位置，不受页面滚动 / 重绘影响；
     可同时开多个、拖标题栏移动，点 ✕ 或按 Esc 关闭）。 */
  function pvLayerEl() {
    if (!pvLayer || !document.body.contains(pvLayer)) {
      pvLayer = document.createElement('div')
      pvLayer.id = 'pvLayer'; pvLayer.className = 'pvLayer'
      document.body.appendChild(pvLayer)
    }
    return pvLayer
  }
  function closePreviewWin(w) {
    const i = pvOpen.indexOf(w); if (i >= 0) pvOpen.splice(i, 1)
    if (w && w.el && w.el.parentNode) w.el.parentNode.removeChild(w.el)
  }
  async function openPreviewWin(dir, file) {
    const layer = pvLayerEl()
    const n = pvOpen.length
    const offset = (n % 6) * 26
    const vw = window.innerWidth, vh = window.innerHeight
    const width = Math.max(320, Math.min(1040, vw - 32))
    const height = Math.max(280, Math.min(820, Math.round(vh * 0.82)))
    const left = Math.max(8, Math.round((vw - width) / 2) + offset)
    const top = Math.max(8, Math.min(Math.round(vh * 0.07) + offset, Math.max(8, vh - height - 8)))
    const win = document.createElement('div')
    win.className = 'pvWin'
    win.style.width = width + 'px'; win.style.height = height + 'px'
    win.style.left = left + 'px'; win.style.top = top + 'px'
    win.style.zIndex = String(++pvZ)
    win.innerHTML = `<div class="pvBar">
        <span class="pvBadge">预览</span>
        <b class="pvTitle mono"></b>
        <span class="pvMeta"></span>
        <span class="spacer"></span>
        <button class="btn small pvCopy">复制全文</button>
        <button class="btn small pvDl">下载</button>
        <button class="btn small pvClose" title="关闭预览（Esc）">✕</button>
      </div>
      <div class="pvBody"><pre class="pvPre">读取中…</pre></div>
      <div class="pvFoot">仅预览前 200,000 字符；完整内容请点「下载」。可拖标题栏移动 · 点 ✕ 或按 Esc 关闭。</div>`
    layer.appendChild(win)
    const w = { el: win, dir, file, content: '', title: '' }
    pvOpen.push(w)
    const q = (sel) => win.querySelector(sel)
    const pre = q('.pvPre'), titleEl = q('.pvTitle'), metaEl = q('.pvMeta')
    titleEl.textContent = file
    titleEl.title = file
    win.addEventListener('mousedown', () => { win.style.zIndex = String(++pvZ) })
    q('.pvClose').onclick = () => closePreviewWin(w)
    q('.pvCopy').onclick = async () => {
      if (!w.content) return toast('内容还在读取中…')
      try { await navigator.clipboard.writeText(w.content); toast('已复制全文') } catch { toast('复制失败') }
    }
    q('.pvDl').onclick = () => {
      if (!w.content) return toast('内容还在读取中…')
      const blob = new Blob([w.content], { type: 'text/plain;charset=utf-8' })
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = w.file || 'preview.txt'
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    }
    const bar = q('.pvBar')
    bar.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0 || (ev.target.closest && ev.target.closest('button'))) return
      ev.preventDefault()
      const r0 = win.getBoundingClientRect(), sx = ev.clientX, sy = ev.clientY
      win.classList.add('dragging')
      const mv = (e2) => {
        const maxL = Math.max(0, window.innerWidth - win.offsetWidth), maxT = Math.max(0, window.innerHeight - win.offsetHeight)
        win.style.left = Math.max(0, Math.min(maxL, r0.left + e2.clientX - sx)) + 'px'
        win.style.top = Math.max(0, Math.min(maxT, r0.top + e2.clientY - sy)) + 'px'
      }
      const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); win.classList.remove('dragging') }
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
    })
    bar.ondblclick = (ev) => { if (ev.target.closest && ev.target.closest('button')) return; win.style.top = Math.max(8, Math.round(vh * 0.07)) + 'px'; win.style.left = Math.max(8, Math.round((vw - width) / 2)) + 'px' }
    try {
      const r = await getJSON('/api/output?dir=' + encodeURIComponent(dir) + '&file=' + encodeURIComponent(file))
      if (!r.ok) { pre.textContent = '❌ ' + (r.error || '读取文件失败'); pre.classList.add('err'); return }
      w.content = r.content || ''; w.file = r.file || file; w.title = r.title || ''
      titleEl.textContent = w.file; titleEl.title = w.file
      metaEl.textContent = (w.title ? w.title + ' · ' : '') + fmt(w.content.length) + ' 字符'
      pre.textContent = w.content.slice(0, 200000)
    } catch (e) { pre.textContent = '❌ 读取失败：' + (e && e.message ? e.message : e); pre.classList.add('err') }
  }
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && pvOpen.length && !$('dirPickMask')) { ev.preventDefault(); closePreviewWin(pvOpen[pvOpen.length - 1]) }
  })

  function bindExport() {
    $('bSaveExpCfg').onclick = async () => {
      const r = await postJSON('/api/config', collectExportCfg())
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      const keep = blocksLocal; setState(r.state); blocksLocal = keep; render(); toast('导出设置已保存')
    }
    $('bExportNow').onclick = async () => {
      const cfg = collectExportCfg()
      if (!cfg.formats.length) return toast('请选择导出格式')
      const s = await postJSON('/api/config', cfg)
      if (!s.ok) return toast('❌ ' + (s.error || ''))
      const keep = blocksLocal; setState(s.state); blocksLocal = keep
      toast('正在导出…')
      const r = await postJSON('/api/export', { formats: cfg.formats, outDir: cfg.exportDir })
      if (!r.ok) return toast('❌ ' + (r.error || ''))
      exportSel = r.outDir; exportOpen[r.outDir] = true
      const st = await getJSON('/api/state'); if (st && st.ok) setState(st)
      render(); toast(`已导出 ${r.outputs && r.outputs.files ? r.outputs.files.length : 0} 个文件 → ${r.outDir}`)
    }
    if ($('bPickExDir')) $('bPickExDir').onclick = () => openDirPicker($('exDir') ? $('exDir').value.trim() : '')
    if ($('bResetExDir')) $('bResetExDir').onclick = () => { const inp = $('exDir'); if (inp) inp.value = ''; toast('已恢复默认导出位置（保存导出设置或直接导出后生效）') }
    if ($('bOpenExportsRoot')) $('bOpenExportsRoot').onclick = async () => {
      const r = await postJSON('/api/reveal', {})
      toast(r.ok ? '已打开导出总目录' : '❌ ' + (r.error || ''))
    }
    const toggleExp = (rid) => {
      const latest = (S.exportHistory && S.exportHistory[0] && S.exportHistory[0].id) || ''
      const cur = exportOpen[rid] !== undefined ? !!exportOpen[rid] : (rid === latest)
      exportOpen[rid] = !cur
      exportSel = rid
      render()
    }
    document.querySelectorAll('.expHead').forEach((el) => {
      el.onclick = (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest('.expReveal')) return
        toggleExp(el.dataset.expToggle)
      }
    })
    document.querySelectorAll('.expToggle').forEach((el) => {
      el.onclick = (ev) => {
        if (ev && ev.stopPropagation) ev.stopPropagation()
        toggleExp(el.dataset.expToggle)
      }
    })
    document.querySelectorAll('.expReveal').forEach((el) => {
      el.onclick = async (ev) => {
        if (ev && ev.stopPropagation) ev.stopPropagation()
        const rid = el.dataset.exp
        const r = await postJSON('/api/reveal', { dir: rid })
        toast(r.ok ? '已在资源管理器中打开该导出目录' : '❌ ' + (r.error || ''))
      }
    })
    document.querySelectorAll('.expCopyPath').forEach((el) => {
      el.onclick = async (ev) => {
        if (ev && ev.stopPropagation) ev.stopPropagation()
        const e = (S.exportHistory || []).find((x) => x.id === el.dataset.key)
        if (!e) return
        try { await navigator.clipboard.writeText(e.outDir); toast('已复制目录路径') } catch { toast('复制失败') }
      }
    })
    document.querySelectorAll('.outFile').forEach((el) => {
      el.onclick = () => openPreviewWin(el.dataset.key || '', el.dataset.file || '')
    })
  }

  /* ------------------------------ 标签切换 / 轮询 ------------------------------ */

  async function setTab(t) {
    tab = t
    try {
      const st = await getJSON('/api/state')
      if (st && st.ok) setState(st)
    } catch (e) {}
    if (t === 'distill') {
      distillEdit = false
      await loadDistillResult()
      ensureCatalog(false)
    }
    render()
    window.scrollTo(0, 0)
  }

  function startPolling() {
    if (pollHandle) return
    pollHandle = setInterval(async () => {
      if (document.hidden || pollBusy || !S) return
      pollBusy = true
      try {
        const st = await getJSON('/api/state')
        if (!st || !st.ok) return
        const prev = sig(S), next = sig(st)
        if (next === prev) { if (tab === 'run') updateRunDynamic(); return }
        if (tab === 'run') {
          const wasStatus = S.job ? S.job.status : ''
          setState(st)
          const nowStatus = S.job ? S.job.status : ''
          const active = document.activeElement
          const typing = active && active.closest && active.closest('#main') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)
          if (wasStatus !== nowStatus || !typing) render(); else updateRunDynamic()
          return
        }
        if (tab === 'results' && dirty.size) { setState(st); pendingRender = true; updateTopStatusOnly(); return }
        if (tab === 'results' || tab === 'export' || tab === 'ingest' || tab === 'clean') { setState(st, { resetBlocks: true }); render(); return }
        if (tab === 'distill') {
          const prevResultAt = (S.distill && S.distill.result && S.distill.result.updatedAt) || ''
          const wasStatus = (S.distill && S.distill.job && S.distill.job.status) || ''
          setState(st)
          const nowResultAt = (st.distill && st.distill.result && st.distill.result.updatedAt) || ''
          if (nowResultAt && nowResultAt !== prevResultAt) await loadDistillResult()
          const nowStatus = (st.distill && st.distill.job && st.distill.job.status) || ''
          const active = document.activeElement
          const typing = active && active.closest && active.closest('#main') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)
          if (wasStatus !== nowStatus || !typing) render(); else updateDistillDynamic()
          return
        }
        setState(st)
      } catch (e) { /* 忽略瞬时网络错误 */ } finally { pollBusy = false }
    }, 1500)
  }

  function updateTopStatusOnly() {
    if (!S) return
    const sp = statusPill(S.job)
    const ts = $('topStatus'); if (ts) { ts.textContent = sp.t; ts.className = 'pill ' + sp.c }
  }

  async function boot() {
    document.querySelectorAll('#nav button[data-tab]').forEach((b) => { b.onclick = () => setTab(b.dataset.tab) })
    $('btnRefresh').onclick = async () => {
      const st = await getJSON('/api/state'); if (st && st.ok) { setState(st, { resetBlocks: tab !== 'blocks' }); render(); toast('已刷新') }
      if (tab === 'run' || tab === 'distill') { catalog = null; ensureCatalog(true) }
      if (tab === 'distill') { await loadDistillResult(); render() }
    }
    $('btnOpenBrowser').onclick = () => { if (S && S.webUrl) window.open(S.webUrl, '_blank', 'noopener') }
    try {
      const st = await getJSON('/api/state')
      if (st && st.ok) { setState(st); render() } else { $('main').innerHTML = `<div class="loading">无法连接服务端：${esc(st && st.error || '')}</div>` }
    } catch (e) { $('main').innerHTML = `<div class="loading">无法连接服务端：${esc(e && e.message ? e.message : e)}</div>` }
    startPolling()
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()
})()
