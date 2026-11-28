import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../src/index.js'
import { openTaskStore } from '../src/store.js'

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
  let observe
  let dispose
  apply({
    tools: { register: definition => tools.set(definition.name, definition) },
    workingDirectory: { get: session => session.directory },
    on: (_event, handler) => { observe = handler },
    effect: install => { dispose = install() },
  }, { workspace })
  t.after(() => {
    dispose()
    rmSync(workspace, { recursive: true })
  })

  const session = { directory: workspace }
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
  assert.equal((await call('change', change)).task.status, 'open')
  emit('turn/end')
  assert.equal((await call('list', {})).tasks.length, 1)
  await assert.rejects(call('change', change), /单独发送/)
})
