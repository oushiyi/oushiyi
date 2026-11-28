import { randomUUID } from 'node:crypto'
import { createIterationRunner } from './iteration-runner.js'
import { askIterationModel, iterationModelRoute } from './iteration-model.js'

const navigation = { confirm: '确认需求', decline: '不做需求', retry: '重试开发' }
export const iterationActions = ['propose', 'confirm', 'decline', 'offer', 'choose', 'retry', 'get', 'list']

function validateOptions(input) {
  if (!Array.isArray(input) || ![2, 3].includes(input.length)) throw new Error('请提供 2–3 个可选方案。')
  const options = input.map(({ name, approach, tradeoff }) => Object.fromEntries(
    Object.entries({ name, approach, tradeoff }).map(([key, value]) => {
      if (typeof value !== 'string' || !value.trim() || value.length > 350) throw new Error('方案需包含名称、实现方式和取舍。')
      return [key, value.trim()]
    }),
  ))
  if (new Set(options.map(option => option.name)).size !== options.length) throw new Error('请选择不同的方案名称。')
  return options
}

export function installIteration(ctx, config, workspace, run = createIterationRunner(ctx, config, workspace)) {
  const enabled = Boolean(config.reminderSessionId && config.iterationRepository && config.iterationDirectory)
  const route = iterationModelRoute(config.iterationModel)
  const controller = new AbortController()
  let job

  function isOwner(session) {
    return enabled && session.id === config.reminderSessionId
  }

  function start(items, item, agent) {
    const current = (async () => {
      const { ok, result } = await run(item, agent, controller.signal).catch(() => ({ ok: false, result: '开发进程失败，可重试。' }))
      items.advance(item.id, ok ? 'tested' : 'failed', { result })
      if (!controller.signal.aborted) {
        agent.followup({
          id: `message-${randomUUID()}`, role: 'user', source: { kind: 'personal-task-iteration' },
          content: [{ type: 'text', text: `需求 ${item.id} 的后台开发已结束。调用 personal_iteration（action=get，id=${item.id}）核对结果，用两三句向用户汇报。只查询。` }],
        })
      }
    })().catch(error => console.warn('[dsh-personal-tasks] iteration:', error.name)).finally(() => {
      if (job === current) job = undefined
    })
    job = current
  }

  return {
    enabled, isOwner, route,
    async dispose() { controller.abort(); await job },
    async consult(question, turn, agent, signal) {
      if (!isOwner(agent.session) || !turn?.userText || turn.scheduled) throw new Error('插件咨询仅接受已配置会话中的直接提问。')
      return { answer: await askIterationModel(ctx, route, 'consult', question, signal), model: route.model }
    },
    async execute(items, args, turn, agent, signal) {
      controller.signal.throwIfAborted()
      if (!isOwner(agent.session)) throw new Error('需求迭代仅在已配置的助手会话中可用。')
      const { action, id, requirement, options, selection } = args
      if (action === 'get') return { items: [items.get(id)] }
      if (action === 'list') return { items: items.list() }
      if (!turn || turn.scheduled || !turn.userText) throw new Error('需求迭代需要用户在本轮直接发消息。')
      if (action === 'propose') return { items: [items.propose(requirement)] }
      const key = id?.toUpperCase()
      const typed = turn.userText.replace(/\s+/g, ' ').toUpperCase()
      if (action === 'offer') {
        const current = items.get(key)
        if (current.status !== 'confirmed') throw new Error('当前需求不在此操作对应的阶段，请先查询状态。')
        let proposed = options
        if (route) {
          const answer = await askIterationModel(ctx, route, 'options', current.requirement, signal)
          try { proposed = JSON.parse(answer.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')) }
          catch { throw new Error('插件开发模型返回的方案格式无效，可以再次请求生成。') }
        }
        return { items: [items.advance(key, 'offer', { options: validateOptions(proposed) })] }
      }
      if (action !== 'choose' && !Object.hasOwn(navigation, action)) throw new Error('未知的需求操作。')
      const expected = action === 'choose' ? `选择方案 ${key} ${selection}` : `${navigation[action]} ${key}`
      if (typed !== expected) throw new Error(`请让用户单独发送「${expected}」。`)
      if (action === 'confirm' || action === 'decline') return { items: [items.advance(key, action)] }
      if (job) throw new Error('已有需求正在开发，请等它完成。')
      const prior = items.get(key)
      if (action === 'choose' && (!Number.isInteger(selection) || selection < 1 || selection > prior.options.length)) {
        throw new Error('请选择已列出的方案编号。')
      }
      const item = items.advance(key, action, { selected: action === 'choose' ? selection : prior.selected, result: '' })
      start(items, item, agent)
      return { items: [item] }
    },
  }
}
