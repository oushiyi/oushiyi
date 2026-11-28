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

test('only plugin consultation and confirmed planning send isolated requests to the configured model', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-iteration-model-'))
  const store = openTaskStore(join(dir, 'tasks.sqlite'))
  t.after(() => { store.close(); rmSync(dir, { recursive: true }) })
  const calls = []
  const plans = [
    { name: '独立面板', approach: '加入视图', tradeoff: '入口更明显' },
    { name: '原页设置', approach: '加入设置项', tradeoff: '改动较少' },
  ]
  const route = { provider: 'openai-sol', model: 'gpt-6.2-sol' }
  const llm = {
    async prepareCall(config) {
      assert.equal(config.provider, route.provider)
      assert.equal(config.model, route.model)
      return { config, async *stream(request) {
        calls.push(request)
        const text = request.system.includes('JSON 数组') ? JSON.stringify(plans) : '建议提供明确的界面入口。'
        if (request.messages[0].content[0].text === 'credential test') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'MISSING_CREDENTIAL' } } }
          return
        }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } }
    },
  }
  const iteration = installIteration({ get: () => llm }, {
    reminderSessionId: 'owner', iterationRepository: 'source', iterationDirectory: 'development', iterationModel: route,
  }, dir)
  const agent = { session: { id: 'owner' } }
  const signal = new AbortController().signal
  const invoke = (args, userText, scheduled = false) => iteration.execute(store.iterations, args, { userText, scheduled }, agent, signal)
  const { items: [item] } = await invoke({ action: 'propose', requirement: '添加事项筛选设置' }, '个人聊天示例，不应送给开发模型')
  assert.equal(calls.length, 0)
  await assert.rejects(iteration.consult('another conversation', { userText: 'text', scheduled: true }, agent, signal), /直接提问/)
  await assert.rejects(invoke({ action: 'offer', id: item.id }, '过早生成方案'), /不在此操作/)
  const consult = await iteration.consult('筛选入口应放在哪里？', { userText: '本轮包含私事和插件需求' }, agent, signal)
  assert.equal(consult.model, route.model)
  await invoke({ action: 'confirm', id: item.id }, `确认需求 ${item.id}`)
  const reply = await invoke({ action: 'offer', id: item.id, options: [{ name: '忽略此选项' }] }, `确认需求 ${item.id}`)
  assert.deepEqual(reply.items[0].options, plans)
  assert.deepEqual(calls.map(request => request.messages), ['筛选入口应放在哪里？', '添加事项筛选设置'].map(text => [
    { role: 'user', content: [{ type: 'text', text }] },
  ]))
  await assert.rejects(iteration.consult('credential test', { userText: '检查凭据' }, agent, signal), /缺少凭据/)
  await iteration.dispose()
})
