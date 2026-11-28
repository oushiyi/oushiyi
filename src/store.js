import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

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
        status TEXT NOT NULL CHECK (status IN ('pending', 'open', 'done', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS tasks_active_identity
        ON tasks (title_key, COALESCE(due, '')) WHERE status IN ('pending', 'open');
    `)

    const insert = db.prepare(`
      INSERT INTO tasks (title, title_key, note, due, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING RETURNING *
    `)
    const findActive = db.prepare(`
      SELECT * FROM tasks WHERE title_key = ? AND due IS ? AND status IN ('pending', 'open')
    `)
    const findById = db.prepare('SELECT * FROM tasks WHERE id = ?')
    const list = db.prepare(`
      SELECT * FROM tasks WHERE (? IS NULL OR status = ?)
      ORDER BY due IS NULL, julianday(due), id DESC LIMIT ?
    `)
    const transition = db.prepare(`
      UPDATE tasks SET status = ?, updated_at = ? WHERE id = ? AND status = ? RETURNING *
    `)

    return {
      close: () => db.close(),
      propose({ title, note = '', due }) {
        title = title.trim()
        note = note.trim()
        if (!title || title.length > 200 || note.length > 1000) {
          throw new Error('事项标题须为 1–200 字，备注最多 1,000 字。')
        }
        const titleKey = title.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase()
        const normalizedDue = normalizeDue(due)
        const now = clock().toISOString()
        db.exec('BEGIN IMMEDIATE')
        try {
          const created = insert.get(title, titleKey, note, normalizedDue, now, now)
          const task = taskView(created ?? findActive.get(titleKey, normalizedDue))
          db.exec('COMMIT')
          return { created: Boolean(created), task }
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      list({ status = 'open', limit = 20 } = {}) {
        if (![...statuses, 'all'].includes(status) || !Number.isInteger(limit) || limit < 1 || limit > 50) {
          throw new Error('状态无效或数量超出范围（1–50）。')
        }
        const filter = status === 'all' ? null : status
        const rows = list.all(filter, filter, limit + 1)
        return { tasks: rows.slice(0, limit).map(taskView), has_more: rows.length > limit }
      },
      change(id, action) {
        const number = parseTaskId(id)
        const row = findById.get(number)
        if (!row) throw new Error(`没有找到事项 ${id}。`)
        const changes = {
          confirm: { from: ['pending'], to: 'open' },
          done: { from: ['open'], to: 'done' },
          cancel: { from: ['pending', 'open'], to: 'cancelled' },
        }
        if (!Object.hasOwn(changes, action)) throw new Error('未知的事项操作。')
        const { from, to } = changes[action]
        if (row.status === to) return { changed: false, task: taskView(row) }
        if (!from.includes(row.status)) throw new Error(`事项 ${id} 的当前状态为 ${row.status}，无法执行此操作。`)
        const updated = transition.get(to, clock().toISOString(), number, row.status)
        if (updated) return { changed: true, task: taskView(updated) }
        const current = findById.get(number)
        if (current?.status === to) return { changed: false, task: taskView(current) }
        throw new Error(`事项 ${id} 的状态已更新，请重新查询。`)
      },
    }
  } catch (error) {
    db.close()
    throw error
  }
}
