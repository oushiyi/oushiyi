export const iterationStatuses = ['proposed', 'confirmed', 'choosing', 'running', 'tested', 'failed', 'declined']

const transitions = {
  confirm: { from: 'proposed', to: 'confirmed' },
  decline: { from: 'proposed', to: 'declined' },
  offer: { from: 'confirmed', to: 'choosing' },
  choose: { from: 'choosing', to: 'running' },
  retry: { from: 'failed', to: 'running' },
  tested: { from: 'running', to: 'tested' },
  failed: { from: 'running', to: 'failed' },
}

function read(row) {
  return {
    id: `R-${row.id}`, requirement: row.requirement, status: row.status,
    options: JSON.parse(row.options), selected: row.selected, result: row.result,
  }
}

export function prepareIterations(db, clock) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS iterations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, requirement TEXT NOT NULL, status TEXT NOT NULL,
      options TEXT NOT NULL DEFAULT '[]', selected INTEGER, result TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
    ) STRICT;
  `)
  const find = db.prepare('SELECT * FROM iterations WHERE id = ?')
  const recent = db.prepare('SELECT * FROM iterations ORDER BY id DESC LIMIT 8')
  const existing = db.prepare("SELECT * FROM iterations WHERE requirement = ? AND status NOT IN ('tested', 'declined') ORDER BY id DESC LIMIT 1")
  const insert = db.prepare("INSERT INTO iterations (requirement, status, updated_at) VALUES (?, 'proposed', ?) RETURNING *")
  const change = db.prepare('UPDATE iterations SET status = ?, options = ?, selected = ?, result = ?, updated_at = ? WHERE id = ? AND status = ? RETURNING *')
  const interrupt = db.prepare("UPDATE iterations SET status = 'failed', result = '开发会话已中断，可重试。', updated_at = ? WHERE status = 'running'")
  function rowFor(id) {
    const number = /^R-([1-9]\d{0,14})$/i.exec(id)?.[1]
    const row = number && find.get(Number(number))
    if (!row) throw new Error('找不到此需求，请使用 R-编号。')
    return row
  }
  return {
    interrupt() { interrupt.run(clock().toISOString()) },
    list() { return recent.all().map(read) },
    get(id) { return read(rowFor(id)) },
    propose(requirement) {
      const text = requirement.trim()
      if (!text || text.length > 800) throw new Error('需求摘要须为 1–800 字。')
      return read(existing.get(text) ?? insert.get(text, clock().toISOString()))
    },
    advance(id, action, fields = {}) {
      const row = rowFor(id)
      const state = transitions[action]
      if (row.status !== state.from) throw new Error('当前需求不在此操作对应的阶段，请先查询状态。')
      const saved = change.get(state.to, JSON.stringify(fields.options ?? JSON.parse(row.options)),
        fields.selected ?? row.selected, fields.result ?? row.result, clock().toISOString(), row.id, state.from)
      if (!saved) throw new Error('需求已更新，请重新查询。')
      return read(saved)
    },
  }
}
