import { DailySettingError } from './daily.js'
import { TaskEditError } from './store.js'

export const endpoint = 'dsh-personal-tasks'

export function installPanelApi(ctx, getStore, daily, editTask, getCapabilities) {
  ctx.connection.fetch.register({
    path: `/api/${endpoint}`,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';', 1)[0] !== 'application/json') {
        return new Response('Expected JSON', { status: 415 })
      }
      const body = await request.text()
      if (body.length > 24000) return new Response('Request too large', { status: 413 })
      let message
      try { message = JSON.parse(body) }
      catch { return new Response('Invalid JSON', { status: 400 }) }
      if (message?.type !== 'client-request' || message.method !== endpoint || typeof message.rpcId !== 'string') {
        return new Response('Invalid request', { status: 400 })
      }
      let result
      try {
        const { method, payload } = message.payload
        let value
        if (method === 'capabilities.list') {
          value = getCapabilities()
        } else {
          const store = getStore()
          switch (method) {
            case 'tasks.list': value = store.list({ status: payload.status, offset: payload.offset, limit: 25 }); break
            case 'tasks.edit': value = await editTask(store, payload); break
            case 'settings.get': value = store.getSettings(); break
            case 'settings.set': value = store.saveSettings(payload); break
            case 'daily.get': value = await daily.get(store); break
            case 'daily.set': value = await daily.set(store, payload); break
            default: throw new Error('未知的事项页面操作。')
          }
        }
        result = { ok: true, value }
      } catch (error) {
        console.warn('[dsh-personal-tasks] panel request failed:', error.name)
        const message = error instanceof DailySettingError || error instanceof TaskEditError ? error.message
          : '无法读取或保存，请检查事项工作区和输入后重试。'
        result = { ok: false, error: { code: 'personal-tasks/request', details: {}, message } }
      }
      return Response.json({ type: 'server-response', rpcId: message.rpcId, result })
    },
  })
}
