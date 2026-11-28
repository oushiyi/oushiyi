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
  assert.throws(() => store.change(created.task.id, 'finish'), /待处理/)
  assert.equal(store.change(created.task.id, 'start').task.status, 'in_progress')
  assert.equal(store.list().tasks[0].status, 'in_progress')
  const completed = store.change(created.task.id, 'done').task
  assert.equal(completed.status, 'review')
  assert.ok(completed.work_completed_at)
  assert.deepEqual(store.list().tasks, [])
  assert.equal(store.propose({ title: '发 报价', due: '2026-12-04T18:00+08:00' }).created, false)
  const ended = store.change(created.task.id, 'finish').task
  assert.equal(ended.status, 'done')
  assert.ok(ended.reviewed_at)
  assert.equal(store.list({ status: 'done' }).tasks.length, 1)
  assert.equal(store.list({ status: 'all' }).tasks[0].id, created.task.id)
  store.close()
  store = undefined
})

test('tools only change the scoped ledger on an exact current user command', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'dsh-personal-tools-'))
  const tools = new Map()
  const schedules = new Map()
  let nextScheduleId = 1
  let failScheduleUpdate = false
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
        const item = { ...request, ...scheduleRecord(request.timing), id: `schedule-${nextScheduleId++}`, status: 'active' }
        schedules.set(item.id, item)
        return item
      },
      view: async ({ id }) => schedules.get(id) ?? { code: 'schedule_not_found' },
      edit: async ({ id, action, patch }) => {
        if (action === 'delete') return { deleted: schedules.delete(id) }
        if (failScheduleUpdate) throw new Error('injected scheduler failure')
        const item = { ...schedules.get(id), ...patch, ...scheduleRecord(patch.timing) }
        if (patch.active !== undefined) item.status = patch.active ? 'active' : 'paused'
        schedules.set(id, item)
        return item
      },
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
  const { capabilities } = await call('capabilities', {})
  assert.deepEqual((await rpc('capabilities.list', {})).value, capabilities)
  assert.equal(capabilities.find(item => item.id === 'daily').available, true)
  assert.equal(capabilities.find(item => item.id === 'iteration').available, false)
  assert.ok(capabilities.flatMap(item => item.tools).every(name => tools.has(name)))
  assert.match(prompt({ agent: { session } }), /功能|能力清单/)
  assert.match(prompt({ agent: { session } }), /personal_task_capabilities/)
  assert.equal((await rpc('settings.set', { ...settings, habits: '周末复盘', image: '只输出图片里的事项' })).ok, true)
  assert.match(prompt({ agent: { session } }), /周末复盘.*\n/)
  assert.match(prompt({ agent: { session } }), /只输出图片里的事项/)
  assert.equal(prompt({ agent: other.agent }), '')
  assert.equal((await rpc('tasks.list', { status: 'open', offset: 0 })).value.tasks[0].id, task.id)
  assert.equal((await rpc('settings.set', { habits: 'incomplete' })).ok, false)
  const patch = { title: '发送新报价', note: '客户确认后发送', due: '2026-12-04', check_at: new Date(Date.now() + 86_400_000).toISOString() }
  const editPayload = { id: task.id, updated_at: confirmed.task.updated_at, patch }
  failScheduleUpdate = true
  assert.match((await rpc('tasks.edit', editPayload)).error.message, /复查提醒未能更新/)
  assert.equal((await call('get', { id: task.id })).title, task.title)
  assert.equal(schedules.get('schedule-1').scheduledAt, confirmed.task.check_at)
  failScheduleUpdate = false
  const edited = (await rpc('tasks.edit', editPayload)).value
  assert.equal(edited.title, patch.title)
  assert.equal(edited.due, patch.due)
  assert.equal(edited.status, 'open')
  assert.equal(schedules.get('schedule-1').scheduledAt, patch.check_at)
  assert.equal(schedules.size, 1)
  assert.match((await rpc('tasks.edit', editPayload)).error.message, /事项已更新/)
  emit('turn/start')
  message('user', `把 ${task.id} 的截止时间清除`)
  const preview = await call('edit', { action: 'preview', id: task.id, patch: { due: null } })
  assert.equal(preview.before.due, patch.due)
  assert.equal(preview.task.due, undefined)
  assert.equal((await call('get', { id: task.id })).due, patch.due)
  await assert.rejects(call('edit', { action: 'confirm', edit_id: preview.edit_id }), /单独发送/)
  emit('turn/end')
  emit('turn/start')
  message('schedule', `确认修改 ${preview.edit_id}`)
  await assert.rejects(call('edit', { action: 'confirm', edit_id: preview.edit_id }), /由用户直接/)
  emit('turn/end')
  emit('turn/start')
  message('user', `确认修改 ${preview.edit_id}`)
  const chatEdit = await call('edit', { action: 'confirm', edit_id: preview.edit_id })
  assert.equal(chatEdit.task.due, undefined)
  assert.equal(chatEdit.task.check_at, patch.check_at)
  assert.equal(schedules.get('schedule-1').scheduledAt, patch.check_at)
  assert.equal(schedules.size, 1)
  emit('turn/end')
  const initialDaily = (await rpc('daily.get', {})).value
  assert.deepEqual(initialDaily.morning, { enabled: false, time: '10:00', next_at: null })
  assert.deepEqual(initialDaily.evening, { enabled: false, time: '23:00', next_at: null })
  assert.equal((await rpc('daily.set', { slot: 'morning', enabled: false, time: '09:12' })).value.time, '09:12')
  assert.equal((await rpc('daily.get', {})).value.morning.time, '09:12')
  assert.equal((await rpc('daily.set', { slot: 'morning', enabled: true, time: '25:00' })).ok, false)
  const morning = { slot: 'morning', enabled: true, time: '10:00' }
  await Promise.all([rpc('daily.set', morning), rpc('daily.set', morning)]).then(results => {
    assert.ok(results.every(result => result.ok && result.value.enabled))
  })
  assert.equal(schedules.size, 2)
  assert.deepEqual(schedules.get('schedule-2').timing.daily, { time: '10:00:00', time_zone: 'Asia/Shanghai' })
  assert.match(schedules.get('schedule-2').prompt, /personal_task_digest/)
  assert.deepEqual(schedules.get('schedule-2').target, { kind: 'session', sessionId: 'wechat-session' })
  assert.deepEqual((await rpc('daily.set', { ...morning, enabled: false, time: '09:30' })).value,
    { enabled: false, time: '09:30', next_at: null })
  emit('turn/start')
  message('user', `开始 ${task.id}`)
  assert.equal((await call('change', { id: task.id, action: 'start' })).task.status, 'in_progress')
  assert.deepEqual((await call('digest', {})).phases.map(phase => phase.count), [0, 1, 0])
  emit('turn/end')
  emit('turn/start')
  message('user', `完成 ${task.id}`)
  assert.equal((await call('change', { id: task.id, action: 'done' })).task.status, 'review')
  assert.deepEqual((await call('digest', {})).phases.map(phase => phase.count), [0, 0, 1])
  assert.ok(schedules.has('schedule-1'))
  emit('turn/end')
  emit('turn/start')
  message('user', `复查通过 ${task.id}`)
  assert.equal((await call('change', { id: task.id, action: 'finish' })).task.status, 'done')
  assert.deepEqual((await call('digest', {})).phases.map(phase => phase.count), [0, 0, 0])
  assert.equal(schedules.has('schedule-1'), false)
  emit('turn/end')
  emit('turn/start')
  message('user', '登记两件批量测试事项')
  const { task: first } = await call('propose', { title: '批量测试一' })
  const { task: second } = await call('propose', { title: '批量测试二' })
  emit('turn/end')
  emit('turn/start')
  message('user', `确认 ${first.id}；取消其他`)
  await assert.rejects(call('batch', {}), /直接发送 2–20 条/)
  assert.equal((await call('get', { id: first.id })).status, 'pending')
  emit('turn/end')
  emit('turn/start')
  message('user', `确认 ${first.id}、${second.id}\n取消 T-999999\n开始 ${first.id}`)
  const batch = await call('batch', {})
  assert.deepEqual(batch.results.map(result => result.ok), [true, true, false, true])
  assert.equal(batch.results[2].command, '取消 T-999999')
  assert.equal((await call('get', { id: first.id })).status, 'in_progress')
  assert.equal((await call('get', { id: second.id })).status, 'open')
  emit('turn/end')
  emit('turn/start')
  message('user', `取消 ${first.id}、${second.id}`)
  assert.deepEqual((await call('batch', {})).results.map(result => result.task.status), ['cancelled', 'cancelled'])
  assert.equal(schedules.size, 1)
})

function scheduleRecord(timing) {
  if (timing?.kind === 'at') return { kind: 'at', scheduledAt: timing.at }
  if (timing?.kind !== 'daily') return {}
  return { kind: 'daily', time: `${timing.daily.time}.000`, timeZone: timing.daily.time_zone, scheduledAt: '2026-12-01T02:00:00.000Z' }
}

test('legacy SQLite rows migrate without creating reminders or changing task IDs', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-personal-tasks-old-'))
  const file = join(dir, 'old.sqlite')
  t.after(() => rmSync(dir, { recursive: true }))
  const legacy = new DatabaseSync(file)
  legacy.exec(`CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT, title_key TEXT,
    note TEXT, due TEXT, status TEXT, created_at TEXT, updated_at TEXT);
    INSERT INTO tasks VALUES (12, '旧事项', '旧事项', '', NULL, 'open', 'before', 'before');
    INSERT INTO tasks VALUES (13, '已完成旧事项', '已完成旧事项', '', NULL, 'done', 'before', 'before');`)
  legacy.close()
  const store = openTaskStore(file)
  try {
    const old = store.get('T-12')
    assert.equal(old.title, '旧事项')
    assert.equal(old.reminder_scheduled, false)
    assert.equal(old.check_at, undefined)
    assert.equal(store.get('T-13').status, 'done')
    assert.equal(store.get('T-13').reviewed_at, undefined)
    assert.equal(store.change('T-12', 'start').task.status, 'in_progress')
    assert.equal(store.propose({ title: '新事项' }).task.id, 'T-14')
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
