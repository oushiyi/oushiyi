const chinaOffset = 8 * 60 * 60 * 1000
const day = 24 * 60 * 60 * 1000

export function nextDefaultCheck(now = new Date()) {
  const chinaDate = new Date(now.valueOf() + chinaOffset)
  chinaDate.setUTCHours(23, 0, 0, 0)
  const candidate = chinaDate.valueOf() - chinaOffset
  return new Date(candidate > now.valueOf() ? candidate : candidate + day).toISOString()
}

export function validateCheck(value, now = new Date()) {
  const match = typeof value === 'string' && /^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value)
  const datePart = match && new Date(`${match[1]}T00:00Z`)
  const instant = match && new Date(value)
  if (!instant || !Number.isFinite(instant.valueOf()) || !Number.isFinite(datePart.valueOf()) ||
      datePart.toISOString().slice(0, 10) !== match[1] || instant <= now) {
    throw new Error('复查时间必须是带时区的未来时间。')
  }
  return instant.toISOString()
}

export function reminderRequest(id, at, sessionId) {
  return {
    title: `复查个人事项 ${id}`,
    prompt: `事项复查 ${id}（${at}）。先调用 personal_task_get 查询当前事项。若仍未完成，用一句话提醒用户处理或检查该事项，询问是否完成，并提示可回复「完成 ${id}」。已完成或已取消时不要催办。不要更改事项，也不要创建其他提醒。`,
    timing: { kind: 'at', at },
    target: { kind: 'session', sessionId },
  }
}

export async function ensureReminder(schedule, request) {
  const existing = (await schedule.catalog()).find(item => item.status === 'active' &&
    item.prompt === request.prompt && item.target.kind === 'session' &&
    item.target.sessionId === request.target.sessionId)
  return existing ?? await schedule.create(request, request.target.sessionId)
}
