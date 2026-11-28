import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readPreferences, validatePreferences } from './preferences.js'
import { nextDefaultCheck, validateCheck } from './reminders.js'
import { prepareIterations } from './iteration-store.js'

export const activePhases = Object.freeze({
  open: '待处理', in_progress: '处理中', review: '待复查',
})
const statuses = ['pending', ...Object.keys(activePhases), 'done', 'cancelled']
const statusNames = { ...activePhases, pending: '待确认', done: '已结束', cancelled: '已取消' }
export class TaskEditError extends Error {}
const confirmedSql = "'open', 'in_progress', 'review'"
const activeSql = `'pending', ${confirmedSql}`
const taskTable = `
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, title_key TEXT NOT NULL, note TEXT NOT NULL, due TEXT,
    check_at TEXT, check_explicit INTEGER NOT NULL DEFAULT 0, schedule_id TEXT,
    status TEXT NOT NULL CHECK (status IN (${activeSql}, 'done', 'cancelled')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    work_completed_at TEXT, reviewed_at TEXT
  ) STRICT;
`

function initialize(db) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const old = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'tasks' AND type = 'table'").get()
    const columns = new Set(db.prepare('PRAGMA table_info(tasks)').all().map(column => column.name))
    if (old && !columns.has('reviewed_at')) {
      const hasSequence = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get()
      const previousSequence = hasSequence ? db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'tasks'").get()?.seq : undefined
      db.exec('ALTER TABLE tasks RENAME TO tasks_before_phases')
      db.exec(taskTable)
      db.exec(`
        INSERT INTO tasks (id, title, title_key, note, due, check_at, check_explicit, schedule_id, status, created_at, updated_at)
        SELECT id, title, title_key, note, due, ${columns.has('check_at') ? 'check_at' : 'NULL'},
          ${columns.has('check_explicit') ? 'check_explicit' : '0'}, ${columns.has('schedule_id') ? 'schedule_id' : 'NULL'},
          status, created_at, updated_at FROM tasks_before_phases;
        DROP TABLE tasks_before_phases;
      `)
      if (previousSequence !== undefined) {
        const saved = db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'tasks'").run(previousSequence)
        if (!saved.changes) db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('tasks', ?)").run(previousSequence)
      }
    } else {
      db.exec(taskTable)
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS tasks_active_identity
        ON tasks (title_key, COALESCE(due, '')) WHERE status IN (${activeSql});
      CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS daily_defaults (slot TEXT PRIMARY KEY, time TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS task_edit_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, task_id INTEGER NOT NULL,
        original_revision TEXT NOT NULL, patch TEXT NOT NULL
      ) STRICT;
    `)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function validDate(date) {
  const value = new Date(`${date}T00:00:00.000Z`)
  return Number.isFinite(value.valueOf()) && value.toISOString().slice(0, 10) === date
}

function normalizeDue(due) {
  if (due === undefined || due === null) return null
  if (typeof due !== 'string') throw new Error('截止时间必须为有效日期。')
  if (/^\d{4}-\d{2}-\d{2}$/.test(due) && validDate(due)) return due
  if (/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(due) && validDate(due.slice(0, 10))) {
    const value = new Date(due)
    if (Number.isFinite(value.valueOf())) return value.toISOString()
  }
  throw new Error('截止时间必须是有效的 YYYY-MM-DD 或带时区的 ISO 8601 时间。')
}

function taskText(title, note) {
  if (typeof title !== 'string' || typeof note !== 'string') throw new Error('标题和备注必须为文字。')
  title = title.trim()
  note = note.trim()
  if (!title || title.length > 200 || note.length > 1000) {
    throw new Error('事项标题须为 1–200 字，备注最多 1,000 字。')
  }
  return { title, note, titleKey: title.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase() }
}

function nextRevision(row, now) {
  const previous = Date.parse(row.updated_at)
  return new Date(Math.max(now.valueOf(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString()
}

function taskView(row) {
  return {
    id: `T-${row.id}`,
    title: row.title,
    note: row.note,
    ...(row.due === null ? {} : { due: row.due }),
    ...(row.check_at === null ? {} : { check_at: row.check_at }),
    reminder_scheduled: Object.hasOwn(activePhases, row.status) && row.schedule_id !== null,
    status: row.status,
    ...(row.work_completed_at === null ? {} : { work_completed_at: row.work_completed_at }),
    ...(row.reviewed_at === null ? {} : { reviewed_at: row.reviewed_at }),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function parseTaskId(id) {
  const number = /^T-([1-9]\d{0,14})$/i.exec(id)?.[1]
  if (!number) throw new Error('事项编号格式为 T-1。')
  return Number(number)
}

export function openTaskStore(file, clock = () => new Date()) {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file, { timeout: 5000 })
  try {
    initialize(db)

    const insert = db.prepare(`
      INSERT INTO tasks (title, title_key, note, due, check_at, check_explicit, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING RETURNING *
    `)
    const findActive = db.prepare(`
      SELECT * FROM tasks WHERE title_key = ? AND due IS ? AND status IN (${activeSql})
    `)
    const findById = db.prepare('SELECT * FROM tasks WHERE id = ?')
    const list = db.prepare(`
      SELECT * FROM tasks WHERE ? = 'all' OR status = ?
        OR (? = 'active' AND status IN (${confirmedSql}))
        OR (? = 'unfinished' AND status IN ('open', 'in_progress'))
      ORDER BY due IS NULL, julianday(due), id DESC LIMIT ? OFFSET ?
    `)
    const phaseCounts = db.prepare(`SELECT status, COUNT(*) AS count FROM tasks WHERE status IN (${confirmedSql}) GROUP BY status`)
    const transition = db.prepare(`
      UPDATE tasks SET status = ?, updated_at = ?, check_at = ?, schedule_id = ?, work_completed_at = ?, reviewed_at = ?
      WHERE id = ? AND status = ? RETURNING *
    `)
    const edit = db.prepare(`
      UPDATE OR IGNORE tasks SET title = ?, title_key = ?, note = ?, due = ?, check_at = ?,
        check_explicit = ?, schedule_id = ?, updated_at = ?
      WHERE id = ? AND updated_at = ? RETURNING *
    `)
    const draftInsert = db.prepare('INSERT INTO task_edit_drafts (session_id, task_id, original_revision, patch) VALUES (?, ?, ?, ?) RETURNING id')
    const draftFind = db.prepare('SELECT * FROM task_edit_drafts WHERE session_id = ? AND id = ?')
    const draftForget = db.prepare('DELETE FROM task_edit_drafts WHERE session_id = ? AND id = ?')
    const draftPrune = db.prepare('DELETE FROM task_edit_drafts WHERE session_id = ? AND id NOT IN (SELECT id FROM task_edit_drafts WHERE session_id = ? ORDER BY id DESC LIMIT 30)')
    const readSettings = db.prepare('SELECT value FROM settings WHERE id = 1')
    const writeSettings = db.prepare('INSERT INTO settings VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value')
    const readDailyTime = db.prepare('SELECT time FROM daily_defaults WHERE slot = ?')
    const writeDailyTime = db.prepare('INSERT INTO daily_defaults VALUES (?, ?) ON CONFLICT (slot) DO UPDATE SET time = excluded.time')

    return {
      close: () => db.close(),
      iterations: prepareIterations(db, clock),
      getDailyTime(slot) { return readDailyTime.get(slot)?.time },
      saveDailyTime(slot, time) { writeDailyTime.run(slot, time) },
      getSettings() {
        const saved = readSettings.get()
        return readPreferences(saved && JSON.parse(saved.value))
      },
      saveSettings(settings) {
        const value = validatePreferences(settings)
        writeSettings.run(JSON.stringify(value))
        return value
      },
      getRecord(id) {
        const row = findById.get(parseTaskId(id))
        if (!row) throw new Error(`没有找到事项 ${id}。`)
        return row
      },
      get(id) { return taskView(this.getRecord(id)) },
      propose({ title, note = '', due, check_at }) {
        const text = taskText(title, note)
        const normalizedDue = normalizeDue(due)
        const now = clock()
        const check = check_at === undefined ? nextDefaultCheck(now) : validateCheck(check_at, now)
        db.exec('BEGIN IMMEDIATE')
        try {
          const created = insert.get(text.title, text.titleKey, text.note, normalizedDue, check, Number(check_at !== undefined), now.toISOString(), now.toISOString())
          const task = taskView(created ?? findActive.get(text.titleKey, normalizedDue))
          db.exec('COMMIT')
          return { created: Boolean(created), task }
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      planEdit(id, revision, patch) {
        try {
          const row = this.getRecord(id)
          if (row.updated_at !== revision) throw new Error('此事项已更新，请重新打开编辑或生成新的修改预览。')
          const fields = ['title', 'note', 'due', 'check_at']
          if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
              !Object.keys(patch).every(key => fields.includes(key))) throw new Error('修改字段无效。')
          const text = taskText(Object.hasOwn(patch, 'title') ? patch.title : row.title,
            Object.hasOwn(patch, 'note') ? patch.note : row.note)
          const due = Object.hasOwn(patch, 'due') ? normalizeDue(patch.due) : row.due
          const next = { ...row, ...text, title_key: text.titleKey, due }
          if (Object.hasOwn(patch, 'check_at') && next.check_at !== patch.check_at) {
            if (row.status !== 'pending' && !Object.hasOwn(activePhases, row.status)) throw new Error('只有未结束、未取消的事项可以修改复查时间。')
            next.check_at = validateCheck(patch.check_at, clock())
          }
          if (row.status === 'pending' || Object.hasOwn(activePhases, row.status)) {
            const duplicate = findActive.get(next.title_key, next.due)
            if (duplicate && duplicate.id !== row.id) throw new Error(`已有相同标题和截止时间的事项 T-${duplicate.id}。`)
          }
          const changes = Object.fromEntries(fields.filter(key => row[key] !== next[key]).map(key => [key, next[key]]))
          return { row, next, changes, before: taskView(row), after: taskView(next) }
        } catch (error) {
          if (error.code) throw error
          throw new TaskEditError(error.message)
        }
      },
      saveEdit({ row, next, changes }, scheduleId) {
        const saved = edit.get(next.title, next.title_key, next.note, next.due, next.check_at,
          Object.hasOwn(changes, 'check_at') ? 1 : row.check_explicit, scheduleId,
          nextRevision(row, clock()), row.id, row.updated_at)
        if (!saved) throw new TaskEditError('事项已更新，或存在相同标题和截止时间的事项。请刷新后重试。')
        return taskView(saved)
      },
      createEditDraft(sessionId, { row, changes }) {
        const entry = draftInsert.get(sessionId, row.id, row.updated_at, JSON.stringify(changes))
        draftPrune.run(sessionId, sessionId)
        return `M-${entry.id}`
      },
      getEditDraft(sessionId, id) {
        const number = /^M-([1-9]\d{0,14})$/i.exec(id)?.[1]
        const draft = number && draftFind.get(sessionId, Number(number))
        if (!draft) throw new TaskEditError('找不到这条修改预览，请重新描述你要修改的内容。')
        return { number: draft.id, id: `T-${draft.task_id}`, revision: draft.original_revision, patch: JSON.parse(draft.patch) }
      },
      forgetEditDraft(sessionId, number) { draftForget.run(sessionId, number) },
      list({ status = 'unfinished', limit = 20, offset = 0 } = {}) {
        if (![...statuses, 'active', 'unfinished', 'all'].includes(status) || !Number.isInteger(limit) || limit < 1 || limit > 50 ||
            !Number.isSafeInteger(offset) || offset < 0) {
          throw new Error('状态无效或数量超出范围（1–50）。')
        }
        const rows = list.all(status, status, status, status, limit + 1, offset)
        return { tasks: rows.slice(0, limit).map(taskView), has_more: rows.length > limit }
      },
      digest() {
        const counts = new Map(phaseCounts.all().map(row => [row.status, row.count]))
        return Object.entries(activePhases).map(([status, label]) => ({
          label,
          count: counts.get(status) ?? 0,
          tasks: this.list({ status, limit: 6 }).tasks.map(({ id, title, due }) => ({ id, title, ...(due ? { due } : {}) })),
        }))
      },
      change(id, action, reminder) {
        const row = this.getRecord(id)
        const changes = {
          confirm: { from: ['pending'], to: 'open' },
          start: { from: ['open'], to: 'in_progress' },
          done: { from: ['open', 'in_progress'], to: 'review' },
          finish: { from: ['review'], to: 'done' },
          cancel: { from: ['pending', ...Object.keys(activePhases)], to: 'cancelled' },
        }
        if (!Object.hasOwn(changes, action)) throw new Error('未知的事项操作。')
        const { from, to } = changes[action]
        if (row.status === to) return { changed: false, task: taskView(row) }
        if (!from.includes(row.status)) throw new Error(`事项 ${id} 的当前状态为${statusNames[row.status]}（${row.status}），无法执行此操作。`)
        const now = clock()
        const updated = transition.get(to, nextRevision(row, now), reminder?.check_at ?? row.check_at,
          reminder?.schedule_id ?? row.schedule_id, action === 'done' ? now.toISOString() : row.work_completed_at,
          action === 'finish' ? now.toISOString() : row.reviewed_at, row.id, row.status)
        if (updated) return { changed: true, task: taskView(updated) }
        const current = findById.get(row.id)
        if (current?.status === to) return { changed: false, task: taskView(current) }
        throw new Error(`事项 ${id} 的状态已更新，请重新查询。`)
      },
    }
  } catch (error) {
    db.close()
    throw error
  }
}
