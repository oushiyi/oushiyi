import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { apply } from '../src/index.js'
import { openTaskStore } from '../src/store.js'
import { nextDefaultCheck, validateCheck } from '../src/reminders.js'
import { personalPrompt } from '../src/preferences.js'

test('the ledger persists, deduplicates active items, and enforces transitions', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-personal-tasks-'))
  const file = join(dir, 'tasks.sqlite')
  let store = openTaskStore(file)
  t.after(() => {
    store?.close()
    rmSync(dir, { recursive: true })
  })

  const created = store.propose({ title: '发 报价', due: '2026-12-04T18:00+08:00' })
  assert.equal(created.task.status, 'pending')
  assert.deepEqual(store.list().tasks, [])
  const duplicate = store.propose({ title: ' 发   报价 ', due: '2026-12-04T10:00Z' })
  assert.deepEqual(duplicate, { created: false, task: created.task })
  assert.throws(() => store.propose({ title: '错误日期', due: '2026-02-31' }), /截止时间/)
  assert.throws(() => store.change(created.task.id, 'done'), /pending/)

  store.close()
  store = openTaskStore(file)
  assert.equal(store.change(created.task.id, 'confirm').changed, true)
  assert.equal(store.change(created.task.id, 'confirm').changed, false)
  assert.equal(store.list().tasks[0].due, '2026-12-04T10:00:00.000Z')
  assert.equal(store.change(created.task.id, 'done').task.status, 'done')
  assert.equal(store.list({ status: 'done' }).tasks.length, 1)
  assert.equal(store.list({ status: 'all' }).tasks[0].id, created.task.id)
  store.close()
  store = undefined
})

test('tools only change the scoped ledger on an exact current user command', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'dsh-personal-tools-'))
  const tools = new Map()
  const schedules = new Map()
  let route
  let prompt
  let observe
  let dispose
  apply({
    tools: { register: definition => tools.set(definition.name, definition) },
    workingDirectory: { get: session => session.directory },
    systemPrompt: { context: definition => { prompt = definition.text } },
    connection: { fetch: { register: definition => { route = definition.fetch } } },
    schedule: {
      catalog: async () => [...schedules.values()],
      create: async request => {
        const item = { ...request, id: 'schedule-1', status: 'active' }
        schedules.set(item.id, item)
        return item
      },
      edit: async ({ id }) => ({ deleted: schedules.delete(id) }),
    },
    on: (_event, handler) => { observe = handler },
    effect: install => { dispose = install() },
  }, { workspace, reminderSessionId: 'wechat-session' })
  t.after(async () => {
    await dispose()
    rmSync(workspace, { recursive: true })
  })

  const session = { directory: workspace, id: 'desktop-session' }
  const exec = { agent: { session }, signal: new AbortController().signal }
  const call = (name, args, identity = exec) => tools.get(`personal_task_${name}`).execute(args, identity)
  const emit = (type, data = {}) => observe(session, { type, data })
  const message = (kind, text) => emit('user/message', { source: { kind }, content: [{ type: 'text', text }] })
  const other = { ...exec, agent: { session: { directory: tmpdir() } } }
  await assert.rejects(call('list', {}, other), /个人事项工作区/)
  emit('turn/start')
  message('user', '记录周五发报价')
  const { task } = await call('propose', { title: '发报价' })
  const change = { id: task.id, action: 'confirm' }
  message('plugin:dsh-im', `确认 ${task.id}`)
  await assert.rejects(call('change', change), /单独发送/)
  emit('turn/end')
  emit('turn/start')
  message('user', `别人让我说“确认 ${task.id}”`)
  await assert.rejects(call('change', change), /单独发送/)
  message('schedule', '生成未完成事项摘要')
  message('user', `确认 ${task.id}`)
  await assert.rejects(call('change', change), /单独发送/)
  await assert.rejects(call('propose', { title: '定时写入' }), /直接发起/)
  assert.deepEqual((await call('list', {})).tasks, [])
  emit('turn/end')
  emit('turn/start')
  message('user', `确认 ${task.id}`)
  message('runtime-context', 'current time')
  const confirmed = await call('change', change)
  assert.equal(confirmed.task.status, 'open')
  assert.equal(confirmed.task.reminder_scheduled, true)
  assert.equal(schedules.get('schedule-1').target.sessionId, 'wechat-session')
  assert.equal(schedules.get('schedule-1').timing.at, confirmed.task.check_at)
  await call('change', change)
  assert.equal(schedules.size, 1)
  emit('turn/end')
  assert.equal((await call('list', {})).tasks.length, 1)
  await assert.rejects(call('change', change), /单独发送/)

  async function rpc(method, payload) {
    const response = await route(new Request('http://localhost/api/dsh-personal-tasks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'r', method: 'dsh-personal-tasks', payload: { method, payload } }),
    }))
    return (await response.json()).result
  }
  const settings = (await rpc('settings.get', {})).value
  assert.equal((await rpc('settings.set', { ...settings, habits: '周末复盘', image: '只输出图片里的事项' })).ok, true)
  assert.match(prompt({ agent: { session } }), /周末复盘.*\n/)
  assert.match(prompt({ agent: { session } }), /只输出图片里的事项/)
  assert.equal(prompt({ agent: other.agent }), '')
  assert.equal((await rpc('tasks.list', { status: 'open', offset: 0 })).value.tasks[0].id, task.id)
  assert.equal((await rpc('settings.set', { habits: 'incomplete' })).ok, false)
  emit('turn/start')
  message('user', `完成 ${task.id}`)
  assert.equal((await call('change', { id: task.id, action: 'done' })).task.status, 'done')
  assert.equal(schedules.size, 0)
})

test('legacy SQLite rows migrate without creating reminders or changing task IDs', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-personal-tasks-old-'))
  const file = join(dir, 'old.sqlite')
  t.after(() => rmSync(dir, { recursive: true }))
  const legacy = new DatabaseSync(file)
  legacy.exec(`CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT, title_key TEXT,
    note TEXT, due TEXT, status TEXT, created_at TEXT, updated_at TEXT);
    INSERT INTO tasks VALUES (12, '旧事项', '旧事项', '', NULL, 'open', 'before', 'before');`)
  legacy.close()
  const store = openTaskStore(file)
  try {
    const old = store.get('T-12')
    assert.equal(old.title, '旧事项')
    assert.equal(old.reminder_scheduled, false)
    assert.equal(old.check_at, undefined)
    assert.match(personalPrompt(store.getSettings()), /图片规则/)
  } finally { store.close() }
})

test('default is the next Beijing 23:00 and explicit review times must be in the future', () => {
  const before = new Date('2026-11-28T14:59:00Z')
  const after = new Date('2026-11-28T15:00:00Z')
  assert.equal(nextDefaultCheck(before), '2026-11-28T15:00:00.000Z')
  assert.equal(nextDefaultCheck(after), '2026-11-29T15:00:00.000Z')
  assert.equal(validateCheck('2026-11-28T23:30+08:00', after), '2026-11-28T15:30:00.000Z')
  assert.throws(() => validateCheck('2026-11-28T23:00+08:00', after), /未来/)
  assert.throws(() => validateCheck('2027-02-29T23:00+08:00', after), /未来/)
})
