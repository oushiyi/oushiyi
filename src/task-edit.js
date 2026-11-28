import { activePhases, TaskEditError } from './store.js'
import { ensureReminder, reminderRequest } from './reminders.js'

export async function saveTaskEdit(store, plan, schedule, configuredSessionId, actingSessionId) {
  const { row, changes, before } = plan
  if (!Object.keys(changes).length) return before
  if (!Object.hasOwn(activePhases, row.status) || !Object.hasOwn(changes, 'check_at')) {
    return store.saveEdit(plan, row.schedule_id)
  }

  // A manually deleted timer can be replaced. A timer belonging to a different task cannot be edited.
  const existing = row.schedule_id && await schedule.view({ id: row.schedule_id })
  const prior = existing && existing.kind === 'at' && existing.title === `复查个人事项 ${before.id}` ? existing : undefined
  const target = configuredSessionId ?? (prior?.target.kind === 'session' ? prior.target.sessionId : actingSessionId)
  if (!target) throw new TaskEditError('请先配置绑定的微信会话，或在事项工作区的会话中修改复查时间。')

  const request = reminderRequest(before.id, changes.check_at, target)
  let saved
  try {
    saved = await (prior ? schedule.edit({ id: prior.id, action: 'update', expectedUpdatedAt: prior.updatedAt ?? null,
      patch: { ...request, active: true } }) : ensureReminder(schedule, request))
  } catch {
    throw new TaskEditError('复查提醒未能更新，请检查绑定会话或复查时间后重试。')
  }
  if ('code' in saved) throw new TaskEditError('复查提醒已变更，请重新打开事项后重试。')

  try {
    return store.saveEdit(plan, saved.id)
  } catch (error) {
    try {
      const expectedUpdatedAt = saved.updatedAt ?? null
      let restore
      if (!prior) {
        restore = await schedule.edit({ id: saved.id, action: 'delete', expectedUpdatedAt })
      } else {
        const stillFuture = new Date(prior.scheduledAt) > new Date()
        const patch = { title: prior.title, prompt: prior.prompt, target: prior.target, active: stillFuture && prior.status === 'active' }
        if (stillFuture) patch.timing = { kind: 'at', at: prior.scheduledAt }
        restore = await schedule.edit({ id: saved.id, action: 'update', expectedUpdatedAt, patch })
      }
      if ('code' in restore) throw new Error(restore.code)
    } catch {
      throw new TaskEditError('事项未保存，复查提醒可能已经改动。请重新打开事项，并再次保存希望使用的复查时间。')
    }
    throw error
  }
}
