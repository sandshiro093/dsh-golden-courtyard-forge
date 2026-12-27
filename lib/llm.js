/** LLM 调用封装：完全走宿主 ctx.get('llm')，不直接持有任何密钥。 */

function firstStr(...vals) {
  for (const v of vals) if (typeof v === 'string' && v.trim()) return v.trim()
  return ''
}

export function pickProviderId(p) { return firstStr(p?.provider, p?.route, p?.id, p?.name, p?.key) }
export function pickModelId(m) { return firstStr(m?.id, m?.model, m?.name) }

/** 列出可选模型：llm.listProviders() → listModels(provider) → 归一化 */
export async function listModelCatalog(ctx) {
  const llm = ctx?.get?.('llm')
  if (!llm || typeof llm.stream !== 'function') return { ok: false, error: 'LLM 服务不可用（ctx.get("llm") 不存在）', providers: [] }
  try {
    const rawProviders = await llm.listProviders()
    const providers = []
    for (const p of rawProviders || []) {
      const provider = pickProviderId(p)
      if (!provider) continue
      let models = []
      try { models = await llm.listModels(provider) } catch {}
      const seen = new Set()
      const list = []
      for (const m of models || []) {
        const id = pickModelId(m)
        if (!id || seen.has(id)) continue
        seen.add(id)
        list.push({ id, name: String(m?.name ?? id), context: m?.contextWindow ?? m?.contextLength ?? null })
      }
      providers.push({
        provider,
        title: String(p?.displayName ?? p?.name ?? provider),
        api: String(p?.api ?? p?.apiType ?? ''),
        models: list,
      })
    }
    return { ok: true, providers }
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e), providers: [] }
  }
}

const CHEAP_RE = /flash|mini|turbo|lite|fast|small|haiku|nano|air/i

/** 默认路由：用户上次选择 > 便宜模型（volink/deepseek）> 第一个可用 */
export function pickDefaultRoute(catalog, preferred) {
  const providers = (catalog?.providers || []).filter(p => p.models.length > 0)
  if (preferred?.provider && preferred?.model) {
    const p = providers.find(x => x.provider === preferred.provider)
    if (p && p.models.some(m => m.id === preferred.model)) return { provider: p.provider, model: preferred.model }
  }
  const p = providers.find(x => /volink/i.test(x.provider + ' ' + x.title))
    ?? providers.find(x => /deepseek/i.test(x.provider + ' ' + x.title))
    ?? providers[0]
  if (!p) return null
  const m = p.models.find(x => CHEAP_RE.test(x.id + ' ' + x.name)) ?? p.models[0]
  return { provider: p.provider, model: m.id }
}

/**
 * 流式调用模型，返回 { text, finishReason }。
 * 只在收到 text-delta 时拼接正文；finish 记录结束原因；error 抛出。
 */
export async function callLLM(ctx, route, { system, user, maxTokens = 4000, temperature, signal, onDelta, timeoutMs = 300000, label = '' }) {
  const llm = ctx?.get?.('llm')
  if (!llm || typeof llm.stream !== 'function') throw new Error('LLM 服务不可用')
  if (!route?.provider || !route?.model) throw new Error('未选择模型（provider/model 为空）')
  const messages = [{ role: 'user', content: [{ type: 'text', text: user }] }]
  const options = { provider: route.provider, model: route.model, messages, system, maxTokens }
  if (temperature !== undefined) options.temperature = temperature
  // 组合外部取消与单次超时
  let combined = signal
  try {
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  } catch { /* 老运行时没有 AbortSignal.any：仅靠外部 signal */ }
  if (combined) options.signal = combined

  let text = ''
  let finishReason = null
  const t0 = Date.now()
  let streamError = null
  const stream = llm.stream(options)
  for await (const chunk of stream) {
    if (!chunk) continue
    const type = chunk.type
    if (type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text
      if (onDelta) { try { onDelta(chunk.text) } catch {} }
    } else if (type === 'finish') {
      finishReason = chunk.reason ?? chunk.finishReason ?? null
    } else if (type === 'error' || type === 'stream-error') {
      streamError = chunk
    }
  }
  const ms = Date.now() - t0
  if (streamError) throw new Error(`模型流返回错误${label ? '（' + label + '）' : ''}：${JSON.stringify(streamError).slice(0, 400)}`)
  const describeFinish = (reason) => {
    if (!reason) return ''
    if (typeof reason === 'string') return reason
    if (reason.kind === 'error' && reason.failure) {
      const { code, message } = reason.failure
      return [reason.kind, code, message].filter(Boolean).join(': ')
    }
    try { return JSON.stringify(reason).slice(0, 400) } catch { return String(reason) }
  }
  if (!text.trim()) {
    const finish = describeFinish(finishReason)
    throw new Error(`模型没有返回文本${label ? '（' + label + '）' : ''}${finish ? `（finish: ${finish}，耗时 ${ms}ms）` : ''}`)
  }
  return { text, finishReason, ms }
}

/** 从模型回复中稳健地提取 JSON（去代码围栏、截取首尾花括号、修尾逗号） */
export function parseJsonLoose(text) {
  let t = String(text ?? '').trim()
  // 去掉 ```json ... ``` 围栏
  const fence = t.match(/```(?:json|JSON)?\s*([\s\S]*?)```/)
  if (fence && fence[1].trim()) t = fence[1].trim()
  try { return JSON.parse(t) } catch {}
  // 截取第一个 { 到最后一个 }
  const start = t.indexOf('{')
  const end = t.lastIndexOf('}')
  if (start >= 0 && end > start) {
    const s = t.slice(start, end + 1)
    try { return JSON.parse(s) } catch {}
    try { return JSON.parse(s.replace(/,\s*([}\]])/g, '$1')) } catch {}
    // 常见修复：字符串内未转义的换行
    try {
      let inStr = false, esc = false, out = ''
      for (const ch of s) {
        if (esc) { out += ch; esc = false; continue }
        if (ch === '\\') { out += ch; esc = true; continue }
        if (ch === '"') { inStr = !inStr; out += ch; continue }
        if (inStr && (ch === '\n' || ch === '\r' || ch === '\t')) { out += ch === '\t' ? '\\t' : '\\n'; continue }
        out += ch
      }
      return JSON.parse(out.replace(/,\s*([}\]])/g, '$1'))
    } catch {}
  }
  throw new Error('无法解析模型返回的 JSON（开头：' + t.slice(0, 160).replace(/\s+/g, ' ') + '）')
}
