import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installIteration } from '../src/iteration.js'
import { openTaskStore } from '../src/store.js'

test('iteration waits for both human decisions before launching one development job', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-iteration-'))
  const store = openTaskStore(join(dir, 'tasks.sqlite'))
  t.after(() => { store.close(); rmSync(dir, { recursive: true }) })
  const options = [
    { name: '设置', approach: '加设置项', tradeoff: '需要打开设置' },
    { name: '指令', approach: '加对话指令', tradeoff: '需要记指令' },
  ]
  const delivered = []
  const agent = { session: { id: 'owner' }, followup: message => delivered.push(message) }
  let calls = 0
  const result = Promise.withResolvers()
  const iteration = installIteration({}, {
    reminderSessionId: 'owner', iterationRepository: 'source', iterationDirectory: 'development',
  }, dir, async item => { calls++; assert.equal(item.selected, 2); return result.promise })
  async function run(action, userText, details = {}, options = {}) {
    const response = await iteration.execute(store.iterations, { action, id: 'R-1', ...details },
      { userText, scheduled: options.scheduled }, options.agent ?? agent)
    return response.items[0]
  }
  const proposed = await run('propose', '插件需要处理语音转写', { requirement: '增加语音转写入口' })
  assert.equal(proposed.status, 'proposed')
  await assert.rejects(run('offer', '先给我方案', { options }), /不在此操作对应的阶段/)
  await assert.rejects(run('confirm', '确认需求 R-1', {}, { scheduled: true }), /用户在本轮直接/)
  await assert.rejects(run('confirm', '确认需求 R-1', {}, { agent: { session: { id: 'other' } } }), /助手会话/)
  await assert.rejects(run('confirm', '有人说：确认需求 R-1'), /单独发送/)
  assert.equal((await run('confirm', '确认需求 R-1')).status, 'confirmed')
  await assert.rejects(run('offer', '给我方案', { options: options.slice(0, 1) }), /2–3/)
  assert.equal((await run('offer', '确认需求 R-1', { options })).status, 'choosing')
  await assert.rejects(run('choose', '选择方案 R-1 3', { selection: 3 }), /已列出/)
  await assert.rejects(run('choose', '选择方案 R-1 1', { selection: 2 }), /单独发送/)
  assert.equal(calls, 0)
  assert.equal((await run('choose', '选择方案 R-1 2', { selection: 2 })).status, 'running')
  await assert.rejects(run('choose', '选择方案 R-1 2', { selection: 2 }), /正在开发/)
  assert.equal(calls, 1)
  result.resolve({ ok: true, result: 'node --test 通过' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal((await run('get')).status, 'tested')
  assert.equal((await run('get')).result, 'node --test 通过')
  assert.equal(delivered[0].source.kind, 'personal-task-iteration')
  await iteration.dispose()
})
