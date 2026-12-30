// subagent-random-model: 主智能体未指定模型时，从白名单随机挑一个经过探测可调通的模型。
export const name = 'subagent-random-model'
export const inject = ['llm']

// Fisher-Yates 原地洗牌（输入会传副本，不改原数组）
export function shuffle(list, rand = Math.random) {
  const arr = [...list]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp
  }
  return arr
}

// 按打乱顺序逐个探测，返回第一个可用的路由；maxAttempts 限制最多试几个，全失败返回 undefined
export async function pickUsableRoute(routes, probe, maxAttempts, signal) {
  const candidates = shuffle(routes).slice(0, maxAttempts)
  for (const route of candidates) {
    if (signal?.aborted) return undefined
    try {
      if (await probe(route)) return route
    } catch { /* 探测异常视为不可用，继续下一个 */ }
  }
  return undefined
}

// 极简 ping 探测：验证路由存在且上游真的能返回响应，而不只是配置可解析
function makeProbe(ctx, timeoutMs, callerSignal) {
  return async (route) => {
    await ctx.llm.resolveCallConfig({ provider: route.provider, model: route.model })
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const onAbort = () => ctrl.abort()
    callerSignal?.addEventListener('abort', onAbort, { once: true })
    try {
      const stream = ctx.llm.stream({
        provider: route.provider,
        model: route.model,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
        maxTokens: 8,
        signal: ctrl.signal,
      })
      for await (const chunk of stream) {
        if (callerSignal?.aborted) return false
        if (chunk?.type === 'finish') {
          const kind = chunk.reason?.kind
          return kind !== 'error' && kind !== 'aborted'
        }
      }
      return true
    } finally {
      clearTimeout(timer)
      callerSignal?.removeEventListener('abort', onAbort)
    }
  }
}

export function apply(ctx, config = {}) {
  const timeoutMs = Number.isFinite(config.probeTimeoutMs) ? config.probeTimeoutMs : 10000
  const maxAttempts = Number.isFinite(config.maxAttempts) ? config.maxAttempts : 5
  const respectExplicit = config.respectExplicit !== false
  const toolNames = new Set(Array.isArray(config.toolNames) ? config.toolNames : ['subagent'])

  ctx.on('tools/execute', async (exec, next) => {
    if (!toolNames.has(exec?.name)) return next()
    const args = exec.arguments ?? {}
    // 主智能体已显式指定模型时尊重它的选择
    if (respectExplicit && ((args.provider && args.model) || args.model)) return next()

    const sel = ctx.get('subagentModelSelection')
    const routes = sel?.allowedRoutes?.()
    if (!Array.isArray(routes) || routes.length === 0) return next()

    const probe = makeProbe(ctx, timeoutMs, exec.signal)
    const chosen = await pickUsableRoute(routes, probe, maxAttempts, exec.signal)
    if (!chosen) {
      ctx.logger?.warn?.('[subagent-random-model] 前 %d 个随机候选探测均不可用，回退默认模型', Math.min(maxAttempts, routes.length))
      return next()
    }
    ctx.logger?.info?.('[subagent-random-model] 本次委派选用可用模型: %s/%s', chosen.provider, chosen.model)
    const nextArgs = { ...args, provider: chosen.provider, model: chosen.model }
    // 跨模型切换时去掉父任务或显式的 reasoning_effort，让新模型用自己的默认档位，避免参数校验报错
    delete nextArgs.reasoning_effort
    exec.arguments = nextArgs
    return next()
  })
}
