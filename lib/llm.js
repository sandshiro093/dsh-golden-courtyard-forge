/** LLM 调用封装：完全走宿主 ctx.get('llm')，不直接持有任何密钥。 */

function firstStr(...vals) {
  for (const v of vals) if (typeof v === 'string' && v.trim()) return v.trim()
  return ''
}

export function pickProviderId(p) { return firstStr(p?.provider, p?.route, p?.id, p?.name, p?.key) }
export function pickModelId(m) { return firstStr(m?.id, m?.model, m?.name) }

/** 推理强度（思考预算）档位，顺序与 DSH / pi-ai 的 canonical 顺序一致：越靠前思考越少。 */
export const REASONING_EFFORT_IDS = Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

/** 归一化用户设置：'auto'（自动选最低档）或具体档位；空 / 非法值回退 auto。 */
export function normalizeReasoningEffort(value) {
  const s = String(value ?? '').trim().toLowerCase()
  if (!s || s === 'auto' || s === 'default') return 'auto'
  return /^[a-z0-9_-]{1,24}$/.test(s) ? s : 'auto'
}

/** 读取模型声明的推理档位（llm.resolveModelInfo → reasoning.efforts）。读不到返回 null，不影响模型列表。 */
async function modelReasoningInfo(llm, provider, id) {
  if (!llm || typeof llm.resolveModelInfo !== 'function') return null
  try {
    const info = await llm.resolveModelInfo(provider, id)
    const r = info?.reasoning
    if (!r || !Array.isArray(r.efforts) || !r.efforts.length) return null
    const efforts = r.efforts.map(e => ({ id: String(e?.id ?? '').trim().toLowerCase(), name: String(e?.name ?? e?.id ?? '') })).filter(e => e.id)
    if (!efforts.length) return null
    return { efforts, defaultEffort: r.defaultEffort ? String(r.defaultEffort).toLowerCase() : null }
  } catch { return null }
}

/**
 * 根据模型声明的推理档位与用户偏好选出本次调用用的 reasoningEffort。
 * - 'auto'：选最低可用档（支持 off → off；否则如 low），把预算留给正文。
 * - 显式档位：模型支持就用；不支持时回退到最低档并在 note 中说明。
 * - 模型未声明推理档位：不传 reasoningEffort（沿用服务端默认）。
 */
export function pickReasoningEffort(info, preference = 'auto') {
  const requested = normalizeReasoningEffort(preference)
  const r = info?.reasoning ?? info
  const raw = Array.isArray(r?.efforts) ? r.efforts : (Array.isArray(r) ? r : [])
  const supported = []
  for (const e of raw) {
    const id = String(typeof e === 'string' ? e : (e?.id ?? '')).trim().toLowerCase()
    if (id && !supported.some(x => x.id === id)) supported.push({ id, name: String(e?.name || id) })
  }
  const ids = supported.map(e => e.id)
  if (!ids.length) {
    return { requested, effort: null, supported: [], fallback: false, note: requested === 'auto' ? '' : `所选推理强度「${requested}」无法应用：该模型未声明推理强度，沿用服务端默认` }
  }
  if (requested !== 'auto' && ids.includes(requested)) return { requested, effort: requested, supported: ids, fallback: false, note: '' }
  const rank = (id) => { const i = REASONING_EFFORT_IDS.indexOf(id); return i < 0 ? REASONING_EFFORT_IDS.length : i }
  const effort = ids.slice().sort((a, b) => rank(a) - rank(b))[0]
  const fallback = requested !== 'auto'
  return {
    requested, effort, supported: ids, fallback,
    note: fallback ? `所选推理强度「${requested}」不受该模型支持（可用：${ids.join(' / ')}），已改用最低档「${effort}」` : '',
  }
}

/** 通过宿主 llm.resolveModelInfo 读取当前路由的推理能力并选出 reasoningEffort（失败不阻塞提炼）。 */
export async function resolveRouteReasoning(ctx, route, preference = 'auto') {
  const requested = normalizeReasoningEffort(preference)
  const empty = { requested, effort: null, supported: [], fallback: false, note: '' }
  const llm = ctx?.get?.('llm')
  if (!llm || typeof llm.resolveModelInfo !== 'function') return empty
  try {
    const info = await llm.resolveModelInfo(route.provider, route.model)
    return pickReasoningEffort(info, requested)
  } catch (e) {
    return { ...empty, note: requested !== 'auto' ? `读取模型推理强度失败（${String(e?.message ?? e).slice(0, 160)}），沿用服务端默认` : '' }
  }
}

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
        const reasoning = await modelReasoningInfo(llm, provider, id)
        list.push({ id, name: String(m?.name ?? id), context: m?.contextWindow ?? m?.contextLength ?? null, reasoning })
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

/** 把 finish reason 转成可读文本（error 保留 failure.code / message）。 */
export function describeFinish(reason) {
  if (!reason) return ''
  if (typeof reason === 'string') return reason
  if (reason.kind === 'error' && reason.failure) {
    const { code, message } = reason.failure
    return [reason.kind, code, message].filter(Boolean).join(': ')
  }
  try { return JSON.stringify(reason).slice(0, 400) } catch { return String(reason) }
}

function finishKindOf(reason) {
  if (!reason) return ''
  return typeof reason === 'string' ? reason : String(reason.kind || '')
}

function llmError(message, props = {}) {
  const e = new Error(message)
  for (const [k, v] of Object.entries(props)) e[k] = v
  return e
}

function abortError() {
  const e = new Error('aborted')
  e.name = 'AbortError'
  return e
}

/**
 * 流式调用模型，返回 { text, finishReason, finishKind, ms, reasoningChars, usage, truncated }。
 * 只拼接 text-delta 作为正文；同时统计 reasoning-delta / usage 供诊断（绝不把思考内容当正文）。
 * finish kind 为 error / aborted 时即使已收到部分正文也抛错；空正文的 max-tokens 抛 code='EMPTY_MAX_TOKENS'。
 */
export async function callLLM(ctx, route, { system, user, maxTokens = 4000, temperature, signal, onDelta, timeoutMs = 300000, label = '', reasoningEffort }) {
  const llm = ctx?.get?.('llm')
  if (!llm || typeof llm.stream !== 'function') throw new Error('LLM 服务不可用')
  if (!route?.provider || !route?.model) throw new Error('未选择模型（provider/model 为空）')
  const messages = [{ role: 'user', content: [{ type: 'text', text: user }] }]
  const options = { provider: route.provider, model: route.model, messages, system, maxTokens }
  if (temperature !== undefined) options.temperature = temperature
  // 推理强度（思考预算）：由 engine 解析后挂在 route.reasoningEffort；显式传入优先。'auto' 不应原样发给宿主。
  let effort = String(reasoningEffort ?? route?.reasoningEffort ?? '').trim().toLowerCase()
  if (effort === 'auto' || effort === 'default') effort = ''
  if (effort) options.reasoningEffort = effort
  // 组合外部取消与单次超时
  let combined = signal
  try {
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  } catch { /* 老运行时没有 AbortSignal.any：仅靠外部 signal */ }
  if (combined) options.signal = combined

  let text = ''
  let reasoningChars = 0
  let usage = null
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
    } else if (type === 'reasoning-delta' && typeof chunk.text === 'string') {
      reasoningChars += chunk.text.length
    } else if (type === 'usage' && chunk.usage) {
      usage = chunk.usage
    } else if (type === 'finish') {
      finishReason = chunk.reason ?? chunk.finishReason ?? null
    } else if (type === 'error' || type === 'stream-error') {
      streamError = chunk
    }
  }
  const ms = Date.now() - t0
  const finishKind = finishKindOf(finishReason)
  const finish = describeFinish(finishReason)
  const failureCode = finishKind === 'error' ? String(finishReason?.failure?.code || '') : ''
  const diag = { finishKind, finish, ms, reasoningChars, usage, maxTokens, reasoningEffort: effort || null, textChars: text.length, failureCode }
  if (streamError) {
    throw llmError(`模型流返回错误${label ? '（' + label + '）' : ''}：${JSON.stringify(streamError).slice(0, 400)}`, { ...diag, code: 'STREAM_ERROR', retryable: true })
  }
  const base = `模型没有返回文本${label ? '（' + label + '）' : ''}`
  const footer = finish ? `（finish: ${finish}，耗时 ${ms}ms）` : ''
  if (finishKind === 'error' || finishKind === 'aborted') {
    const partial = text.trim() ? `，已收到 ${text.length} 字符不完整正文` : ''
    throw llmError(`模型调用${finishKind === 'aborted' ? '被中断' : '返回错误'}${label ? '（' + label + '）' : ''}${partial}${finish ? `（finish: ${finish}，耗时 ${ms}ms）` : `（耗时 ${ms}ms）`}`, { ...diag, code: finishKind === 'aborted' ? 'LLM_ABORTED' : 'LLM_FINISH_ERROR', retryable: finishKind === 'aborted' ? true : undefined })
  }
  if (!text.trim()) {
    const detail = finishKind === 'max-tokens'
      ? `：输出上限 ${maxTokens} tokens 已耗尽，未产出正文${reasoningChars ? `（仅收到思考内容 ${reasoningChars} 字符，已丢弃）` : ''}`
      : ''
    throw llmError(`${base}${detail}${footer}`, { ...diag, code: finishKind === 'max-tokens' ? 'EMPTY_MAX_TOKENS' : 'EMPTY_TEXT', retryable: true })
  }
  return { text, finishReason, finishKind, ms, reasoningChars, usage, truncated: finishKind === 'max-tokens' }
}

// DSH/pi-ai 的失败码里，这些属于配置 / 凭据 / 额度硬错误：重试不会变好，立即失败。
const NON_RETRYABLE_FAILURE_CODES = new Set([
  'ACCOUNT_QUOTA', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID', 'AUTH', 'CLIENT_UPGRADE_REQUIRED',
  'CONTEXT_WINDOW_EXCEEDED', 'INVALID_ADAPTER', 'INVALID_CATALOG', 'INVALID_CONFIG', 'INVALID_CREDENTIAL',
  'INVALID_MODEL_INFO', 'INVALID_MODEL_MAX_TOKENS', 'MISSING_CREDENTIAL', 'MODEL_UNSUPPORTED', 'NO_ADAPTER',
  'NO_CREDENTIAL_STORE', 'NO_DISCOVERY', 'REGISTRATION_DISPOSED', 'UNKNOWN_MODEL', 'UNSUPPORTED_OPTION',
])

function waitWithAbort(ms, signal) {
  if (!(ms > 0)) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const onAbort = () => { clearTimeout(timer); reject(abortError()) }
    const timer = setTimeout(() => { try { signal?.removeEventListener?.('abort', onAbort) } catch {} ; resolve() }, ms)
    try { signal?.addEventListener?.('abort', onAbort, { once: true }) } catch {}
  })
}

function labelOf(opts) { return opts?.label ? `（${opts.label}）` : '' }

/**
 * 带重试与输出预算自适应的模型调用（所有提炼模式共用）。
 * - 瞬时失败（错误流 / 被中断 / 空正文 / 限流 / 超时等）：最多重试 retries 次，1.5s → 3s → 6s… 指数退避。
 * - 输出达到上限（finish kind=max-tokens，无论空正文还是可能被截断的正文）：不消耗失败重试次数，
 *   自动把 maxTokens 翻倍（每次 ×2，直到封顶 maxTokensCap，默认 32000）再试。
 * - 用户取消（signal.aborted）或凭据/配置类硬错误：不重试，立即抛出。
 * onRetry(info) 会收到 { kind:'escalate'|'retry'|'truncated', label, attempt, retries, budget, nextBudget, delayMs, message, error }。
 * opts.wait(ms, signal) 可替换等待实现（默认 waitWithAbort，仅测试用）。
 */
export async function callLLMWithRetry(ctx, route, opts = {}) {
  const { signal, onRetry, retries = 0, maxTokensCap = 32000 } = opts
  const wait = typeof opts.wait === 'function' ? opts.wait : waitWithAbort
  const retriesN = Math.max(0, Math.min(10, Math.floor(Number(retries) || 0)))
  let budget = Math.max(1, Number(opts.maxTokens) || 4000)
  const cap = Math.max(budget, Number(maxTokensCap) || 32000)
  let failures = 0
  let escalations = 0
  let calls = 0
  const notify = (info) => { try { onRetry?.(info) } catch {} }
  while (true) {
    if (signal?.aborted) throw abortError()
    calls++
    let r = null
    let err = null
    try {
      r = await callLLM(ctx, route, { ...opts, retries: undefined, onRetry: undefined, maxTokens: budget })
    } catch (e) {
      err = e
    }
    if (signal?.aborted) throw abortError()
    if (!err) {
      if (r.finishKind === 'max-tokens' && budget < cap) {
        const nextBudget = Math.min(cap, budget * 2)
        escalations++
        notify({
          kind: 'escalate', label: opts.label || '', attempt: escalations, budget, nextBudget, delayMs: 1000, error: null,
          message: `模型输出达到上限${labelOf(opts)}（${budget} tokens${r.truncated ? '，正文可能被截断' : ''}${r.reasoningChars ? `，思考内容 ${r.reasoningChars} 字符` : ''}）：提高到 ${nextBudget} tokens 后重试（输出预算升级 ${escalations}）`,
        })
        budget = nextBudget
        await wait(1000, signal)
        continue
      }
      if (r.finishKind === 'max-tokens') {
        // 已封顶仍返回部分正文：保留结果，不静默假装完整；记一条提示由上层日志呈现
        notify({ kind: 'truncated', label: opts.label || '', attempt: escalations, budget, nextBudget: budget, delayMs: 0, error: null, message: `模型输出已达上限${labelOf(opts)}（${budget} tokens，已是上限）：正文可能不完整，继续使用该结果` })
      }
      return { ...r, maxTokens: budget, attempts: calls, budgetEscalations: escalations }
    }
    const kind = String(err?.finishKind || '')
    const code = String(err?.code || '')
    const failureCode = String(err?.failureCode || '')
    if (err?.name === 'AbortError') throw err
    if (NON_RETRYABLE_FAILURE_CODES.has(failureCode)) { err.retryable = false; throw err }
    // 输出上限导致空正文或截断报错：优先升级输出预算
    if (kind === 'max-tokens' && budget < cap) {
      const nextBudget = Math.min(cap, budget * 2)
      escalations++
      notify({
        kind: 'escalate', label: opts.label || '', attempt: escalations, budget, nextBudget, delayMs: 1000, error: err,
        message: `模型输出达到上限${labelOf(opts)}（${budget} tokens${err?.reasoningChars ? `，仅思考 ${err.reasoningChars} 字符` : ''}，未产出正文）：提高到 ${nextBudget} tokens 后重试（输出预算升级 ${escalations}）`,
      })
      budget = nextBudget
      await wait(1000, signal)
      continue
    }
    if (failures >= retriesN) { err.retryable = false; throw err }
    failures++
    const delayMs = Math.min(30000, 1500 * Math.pow(2, failures - 1))
    const reason = String(err?.message || err).replace(/\s+/g, ' ').slice(0, 220)
    notify({
      kind: 'retry', label: opts.label || '', attempt: failures, retries: retriesN, budget, nextBudget: budget, delayMs, error: err,
      message: `调用失败${labelOf(opts)}，${delayMs / 1000}s 后重试（${failures}/${retriesN}）：${reason}`,
    })
    await wait(delayMs, signal)
  }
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
