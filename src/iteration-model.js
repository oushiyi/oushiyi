const instructions = {
  consult: '你负责评估 DeepSeek Harness 个人事项插件的功能和改进。只回答收到的插件问题，用简洁中文给出建议和需要核对的限制。实际代码变更需要用户另行批准。缺少源码或证据时说明需要核实，不要声称已查看或已执行。',
  options: '为 DeepSeek Harness 个人事项插件的一条已确认需求设计 2–3 个不同方案。只返回 JSON 数组，每项包含 name、approach、tradeoff 三个字符串，各项简洁、可执行并说明主要取舍。',
}

export function iterationModelRoute(config) {
  if (config === undefined) return undefined
  if (typeof config?.provider !== 'string' || !config.provider.trim() ||
      typeof config.model !== 'string' || !config.model.trim()) throw new Error('iterationModel must specify a provider and a model')
  return { provider: config.provider.trim(), model: config.model.trim() }
}

export async function askIterationModel(ctx, route, purpose, subject, cancellation) {
  const text = subject.trim()
  if (!text || text.length > 1600) throw new Error('请用 1–1600 字概括插件问题，省略个人事项和会话原文。')
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(90000)])
  const llm = ctx.get('llm')
  if (!llm) throw new Error('Harness 的模型服务暂不可用。')
  try {
    const call = await llm.prepareCall({ ...route, maxTokens: 3200 }, signal)
    const messages = [{ role: 'user', content: [{ type: 'text', text }] }]
    const blocks = new Map()
    let finish
    const request = Object.freeze({ ...call.config, system: instructions[purpose], messages, signal })
    for await (const chunk of call.stream(request)) {
      if (chunk.type === 'block-end' && chunk.block.type === 'text') blocks.set(chunk.index, chunk.block.text)
      if (chunk.type === 'finish') finish = chunk.reason
    }
    if (finish?.kind !== 'stop') {
      if (finish?.kind === 'error') throw Object.assign(new Error('Model request failed'), { code: finish.failure.code })
      throw new Error('Model did not complete the response')
    }
    const answer = [...blocks].sort(([a], [b]) => a - b).map(([, value]) => value).join('\n').trim()
    if (!answer) throw new Error('Model returned no text')
    return answer
  } catch (error) {
    cancellation.throwIfAborted()
    if (error.code === 'MISSING_CREDENTIAL') throw new Error('GPT 模型缺少凭据。请到 Harness 的「设置 → 模型」为对应的 OpenAI 提供方保存 API Key。')
    if (error.code === 'PROVIDER_NOT_FOUND' || error.code === 'MODEL_UNSUPPORTED') throw new Error('Harness 找不到已配置的插件开发模型，请检查模型提供方和模型 ID。')
    throw new Error('插件开发模型暂时无法返回结果，请检查 Harness 中的 OpenAI 凭据、模型权限和网络。')
  }
}
