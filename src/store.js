import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readPreferences, validatePreferences } from './preferences.js'
import { nextDefaultCheck, validateCheck } from './reminders.js'

const statuses = ['pending', 'open', 'done', 'cancelled']

function validDate(date) {
  const value = new Date(`${date}T00:00:00.000Z`)
  return Number.isFinite(value.valueOf()) && value.toISOString().slice(0, 10) === date
}

function normalizeDue(due) {
  if (due === undefined) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(due) && validDate(due)) return due
  if (/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(due) && validDate(due.slice(0, 10))) {
    const value = new Date(due)
    if (Number.isFinite(value.valueOf())) return value.toISOString()
  }
  throw new Error('截止时间必须是有效的 YYYY-MM-DD 或带时区的 ISO 8601 时间。')
}

function taskView(row) {
  return {
    id: `T-${row.id}`,
    title: row.title,
    note: row.note,
    ...(row.due === null ? {} : { due: row.due }),
    ...(row.check_at === null ? {} : { check_at: row.check_at }),
    reminder_scheduled: row.status === 'open' && row.schedule_id !== null,
    status: row.status,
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
    db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        title_key TEXT NOT NULL,
        note TEXT NOT NULL,
        due TEXT,
        check_at TEXT,
        check_explicit INTEGER NOT NULL DEFAULT 0,
        schedule_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending', 'open', 'done', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS tasks_active_identity
        ON tasks (title_key, COALESCE(due, '')) WHERE status IN ('pending', 'open');
      CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL) STRICT;
    `)
    db.exec('BEGIN IMMEDIATE')
    try {
      const columns = new Set(db.prepare('PRAGMA table_info(tasks)').all().map(column => column.name))
      if (!columns.has('check_at')) db.exec('ALTER TABLE tasks ADD COLUMN check_at TEXT')
      if (!columns.has('check_explicit')) db.exec('ALTER TABLE tasks ADD COLUMN check_explicit INTEGER NOT NULL DEFAULT 0')
      if (!columns.has('schedule_id')) db.exec('ALTER TABLE tasks ADD COLUMN schedule_id TEXT')
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }

    const insert = db.prepare(`
      INSERT INTO tasks (title, title_key, note, due, check_at, check_explicit, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING RETURNING *
    `)
    const findActive = db.prepare(`
      SELECT * FROM tasks WHERE title_key = ? AND due IS ? AND status IN ('pending', 'open')
    `)
    const findById = db.prepare('SELECT * FROM tasks WHERE id = ?')
    const list = db.prepare(`
      SELECT * FROM tasks WHERE (? IS NULL OR status = ?)
      ORDER BY due IS NULL, julianday(due), id DESC LIMIT ? OFFSET ?
    `)
    const transition = db.prepare(`
      UPDATE tasks SET status = ?, updated_at = ?, check_at = ?, schedule_id = ?
      WHERE id = ? AND status = ? RETURNING *
    `)
    const readSettings = db.prepare('SELECT value FROM settings WHERE id = 1')
    const writeSettings = db.prepare('INSERT INTO settings VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value')

    return {
      close: () => db.close(),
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
        title = title.trim()
        note = note.trim()
        if (!title || title.length > 200 || note.length > 1000) {
          throw new Error('事项标题须为 1–200 字，备注最多 1,000 字。')
        }
        const titleKey = title.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase()
        const normalizedDue = normalizeDue(due)
        const now = clock()
        const check = check_at === undefined ? nextDefaultCheck(now) : validateCheck(check_at, now)
        db.exec('BEGIN IMMEDIATE')
        try {
          const created = insert.get(title, titleKey, note, normalizedDue, check, Number(check_at !== undefined), now.toISOString(), now.toISOString())
          const task = taskView(created ?? findActive.get(titleKey, normalizedDue))
          db.exec('COMMIT')
          return { created: Boolean(created), task }
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      list({ status = 'open', limit = 20, offset = 0 } = {}) {
        if (![...statuses, 'all'].includes(status) || !Number.isInteger(limit) || limit < 1 || limit > 50 ||
            !Number.isSafeInteger(offset) || offset < 0) {
          throw new Error('状态无效或数量超出范围（1–50）。')
        }
        const filter = status === 'all' ? null : status
        const rows = list.all(filter, filter, limit + 1, offset)
        return { tasks: rows.slice(0, limit).map(taskView), has_more: rows.length > limit }
      },
      change(id, action, reminder) {
        const row = this.getRecord(id)
        const changes = {
          confirm: { from: ['pending'], to: 'open' },
          done: { from: ['open'], to: 'done' },
          cancel: { from: ['pending', 'open'], to: 'cancelled' },
        }
        if (!Object.hasOwn(changes, action)) throw new Error('未知的事项操作。')
        const { from, to } = changes[action]
        if (row.status === to) return { changed: false, task: taskView(row) }
        if (!from.includes(row.status)) throw new Error(`事项 ${id} 的当前状态为 ${row.status}，无法执行此操作。`)
        const updated = transition.get(to, clock().toISOString(), reminder?.check_at ?? row.check_at,
          reminder?.schedule_id ?? row.schedule_id, row.id, row.status)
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
