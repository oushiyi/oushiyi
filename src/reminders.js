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
    prompt: `事项复查 ${id}（${at}）。先调用 personal_task_get 查询当前状态。台账里的 check_at 须仍等于 ${at} 才提醒。待处理或处理中时，提醒用户跟进，可回复「完成 ${id}」送复查。待复查时，提醒用户检查结果，确认后回复「复查通过 ${id}」。已结束或已取消时不要催办。回复简短，勿更改事项或新建提醒。`,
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
