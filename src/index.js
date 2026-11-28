import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { openTaskStore, parseTaskId } from './store.js'

export const name = 'dsh-personal-tasks'
export const inject = ['tools', 'workingDirectory']

const itemSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    note: { type: 'string' },
    due: { type: 'string' },
    status: { type: 'string', enum: ['pending', 'open', 'done', 'cancelled'] },
    created_at: { type: 'string' },
    updated_at: { type: 'string' },
  },
  required: ['id', 'title', 'note', 'status', 'created_at', 'updated_at'],
}

const verbs = { confirm: '确认', done: '完成', cancel: '取消' }

function objectSchema(properties, required = []) {
  return { type: 'object', additionalProperties: false, properties, required }
}

export function apply(ctx, config = {}) {
  const workspace = config.workspace ?? join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'personal-tasks')
  if (typeof workspace !== 'string' || !isAbsolute(workspace)) {
    throw new Error('personal-tasks.workspace must be an absolute path')
  }

  const activeTurns = new WeakMap()
  let store
  ctx.effect(() => () => store?.close())
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') {
      activeTurns.set(session, { userText: null, scheduled: false })
    } else if (event.type === 'turn/end') {
      activeTurns.delete(session)
    } else if (event.type === 'user/message') {
      const turn = activeTurns.get(session)
      if (!turn) return
      if (event.data.source.kind === 'schedule') turn.scheduled = true
      if (event.data.source.kind === 'user') {
        const blocks = event.data.content
        turn.userText = blocks.every(block => block.type === 'text')
          ? blocks.map(block => block.text).join('\n').trim()
          : ''
      }
    }
  })

  function register(toolName, description, input, output, run) {
    ctx.tools.register({
      name: toolName,
      description,
      parameters: input,
      output: {
        schema: output,
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const session = exec.agent.session
        const directory = ctx.workingDirectory.get(session)
        let root
        try {
          root = realpathSync(workspace)
          if (relative(root, realpathSync(directory)) !== '') root = undefined
        } catch {
          root = undefined
        }
        if (!root) throw new Error('此工具只在配置的个人事项工作区可用。请将 Harness 或 dsh-im 会话切换到该工作区。')
        store ??= openTaskStore(join(root, '.dsh-personal-tasks', 'tasks.sqlite'))
        return run(store, args, activeTurns.get(session))
      },
    })
  }

  register(
    'personal_task_propose',
    '从用户明确提出的请求中创建待确认事项。仅保存简短事项和必要备注。返回编号后请用户单独回复“确认 T-编号”。此工具不会登记正式事项。定时提醒只读取事项，用户要求设置定时任务时使用 Harness 原生 schedule_create。',
    objectSchema({
      title: { type: 'string', minLength: 1, maxLength: 200 },
      note: { type: 'string', maxLength: 1000 },
      due: { type: 'string', description: 'YYYY-MM-DD 或带时区的 ISO 8601 时间。无明确期限则省略。' },
    }, ['title']),
    objectSchema({ created: { type: 'boolean' }, task: itemSchema }, ['created', 'task']),
    (db, args, turn) => {
      if (!turn || turn.userText === null || turn.scheduled) {
        throw new Error('请由用户直接发起事项登记请求。')
      }
      return db.propose(args)
    },
  )

  register(
    'personal_task_list',
    '读取本地事项台账。默认只查已确认且未完成的事项。定时摘要用此工具查询后输出短文本，由 dsh-im 投递。截止时间以日期或 UTC 时间返回，请按用户所在时区显示。',
    objectSchema({
      status: { type: 'string', enum: ['pending', 'open', 'done', 'cancelled', 'all'] },
      limit: { type: 'integer', minimum: 1, maximum: 50 },
    }),
    objectSchema({ tasks: { type: 'array', items: itemSchema }, has_more: { type: 'boolean' } }, ['tasks', 'has_more']),
    (db, args) => db.list(args),
  )

  register(
    'personal_task_change',
    '变更事项状态。用户本轮必须单独发送对应的“确认 T-1”“完成 T-1”或“取消 T-1”。确认把待确认事项登记为未完成，完成只适用于已登记事项，取消保留记录。定时消息、转述和之前轮次的确认均不能代替本轮指令。',
    objectSchema({ id: { type: 'string', pattern: '^T-[1-9][0-9]{0,14}$' }, action: { type: 'string', enum: Object.keys(verbs) } }, ['id', 'action']),
    objectSchema({ changed: { type: 'boolean' }, task: itemSchema }, ['changed', 'task']),
    (db, { id, action }, turn) => {
      parseTaskId(id)
      const expected = `${verbs[action]} ${id}`
      if (!turn || turn.scheduled || turn.userText?.replace(/\s+/g, ' ').toUpperCase() !== expected) {
        throw new Error(`请让用户单独发送「${expected}」。`)
      }
      return db.change(id, action)
    },
  )
}
