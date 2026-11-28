window.__ModuleLoader__.load({
  id: 'dsh-personal-tasks',
  factory: require => {
    const React = require('react')
    const { createElement: h, useEffect, useRef, useState } = React
    const panelId = 'dsh-personal-tasks'
    const statuses = { active: '未结事项', open: '待处理', in_progress: '处理中', review: '待复查', done: '已结束', pending: '待确认', cancelled: '已取消', all: '全部' }
    const promptTypes = { text: '文字', image: '图片', file: '文件', voice: '语音' }
    const reminderSlots = { morning: '早间提醒', evening: '晚间提醒' }
    const time = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    const editorTime = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    const styles = `
.dpt{height:100%;overflow:auto;box-sizing:border-box;color:inherit;font:inherit;background:light-dark(#f8f9fc,#171920)}
.dpt *{box-sizing:border-box}.dpt-inner{max-width:1220px;margin:0 auto;padding:44px 40px 48px}.dpt h1{font-size:28px;line-height:1.2;font-weight:680;margin:0 0 24px;letter-spacing:-.04em}.dpt h2{font-size:17px;margin:0}.dpt p{margin:0}.dpt button,.dpt textarea{font:inherit}.dpt button{cursor:pointer;color:inherit}.dpt button:disabled{opacity:.42;cursor:default}.dpt button:focus-visible,.dpt textarea:focus-visible{outline:2px solid #6488f7;outline-offset:3px}
.dpt-tabs,.dpt-filter,.dpt-pagination,.dpt-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.dpt-toolbar{justify-content:space-between}.dpt-tabs{border-bottom:1px solid light-dark(#e2e6ee,#333642);margin-bottom:25px;gap:22px}.dpt-tab{padding:0 2px 13px;border:0;border-bottom:2px solid transparent;background:transparent;border-radius:0;opacity:.7;font-weight:550}.dpt-tab[aria-selected=true]{opacity:1;border-bottom-color:#5278ef;color:light-dark(#284bb3,#a2b7ff)}
.dpt-card{padding:20px;border:1px solid light-dark(#e2e6ee,#383c49);border-radius:13px;background:light-dark(#fff,#20232d)}.dpt-btn,.dpt-chip{border:1px solid light-dark(#dfe3ee,#424755);background:light-dark(#fff,#232631);border-radius:8px;padding:7px 12px}.dpt-chip{padding:5px 10px}.dpt-chip[aria-pressed=true]{background:light-dark(#edf1ff,#303d65);color:light-dark(#284bb3,#b2c1ff);border-color:light-dark(#cad5ff,#4c5e99);font-weight:650}.dpt-primary{background:#385bd4;border-color:#385bd4;color:white!important}.dpt-caption{opacity:.68;font-size:13px}.dpt-feedback{margin:14px 0!important;font-size:13px}.dpt-error{color:light-dark(#a12929,#f3aaaa)}
.dpt-scroll{overflow-x:auto;margin-top:18px}.dpt-table{border-collapse:collapse;width:100%;text-align:left;font-size:14px}.dpt-table th{font-size:12px;opacity:.65;font-weight:600;white-space:nowrap}.dpt-table td,.dpt-table th{padding:12px 10px;border-bottom:1px solid light-dark(#edf0f6,#363a49);vertical-align:top}.dpt-table tbody tr:last-child td{border-bottom:0}.dpt-title{font-weight:650;overflow-wrap:anywhere}.dpt-note{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px!important;max-width:54ch}.dpt-id,.dpt-date,.dpt-status{white-space:nowrap}.dpt-status{font-size:12px;border-radius:999px;padding:3px 8px;color:light-dark(#38445c,#dce3fa);background:light-dark(#eef1f7,#373e50)}.dpt-status[data-status=open]{color:light-dark(#245343,#a2dfc2);background:light-dark(#e6f4ec,#263d37)}.dpt-empty{padding:35px 10px!important;text-align:center;opacity:.7}.dpt-pagination{justify-content:flex-end;margin-top:14px}
.dpt-editor{max-width:850px;display:grid;gap:18px}.dpt-field{display:grid;gap:7px}.dpt-field label{font-weight:630}.dpt textarea{display:block;width:100%;min-height:108px;resize:vertical;border:1px solid light-dark(#dce1ed,#4b5162);border-radius:8px;background:light-dark(#f9faff,#191c25);color:inherit;padding:11px 12px;line-height:1.6}.dpt-prompt textarea{min-height:163px}.dpt-editor-actions{display:flex;align-items:center;gap:12px}.dpt-refresh{margin-left:auto}
.dpt-daily{display:grid;gap:14px;max-width:850px}.dpt-reminder{display:grid;gap:14px}.dpt-reminder-fields{display:flex;gap:14px 24px;align-items:center;flex-wrap:wrap}.dpt-reminder-fields label{display:flex;align-items:center;gap:8px}.dpt-time{border:1px solid light-dark(#dce1ed,#4b5162);border-radius:8px;background:light-dark(#f9faff,#191c25);color:inherit;padding:7px 10px;font:inherit;width:6em}.dpt-time:focus-visible{outline:2px solid #6488f7;outline-offset:3px}.dpt-status[data-status=in_progress]{color:light-dark(#254c99,#b8d1ff);background:light-dark(#e8efff,#303e65)}.dpt-status[data-status=review]{color:light-dark(#744811,#ffd28b);background:light-dark(#fff2db,#51402b)}
.dpt-dialog{width:min(94vw,560px);max-height:90vh;color:inherit;overflow:auto;margin:auto}.dpt-dialog::backdrop{background:#10172c66}.dpt-task-form{display:grid;gap:15px}.dpt-task-form textarea{min-height:75px}.dpt-task-form input{max-width:100%;min-width:0;border:1px solid light-dark(#dce1ed,#4b5162);border-radius:8px;background:light-dark(#f9faff,#191c25);color:inherit;font:inherit;padding:8px 10px}.dpt-task-form input:focus-visible{outline:2px solid #6488f7;outline-offset:3px}.dpt-task-form .dpt-field{gap:5px}.dpt-task-date-fields{display:flex;flex-wrap:wrap;gap:12px}.dpt-task-action{white-space:nowrap}
.dpt-guide{display:grid;gap:26px}.dpt-guide-group{display:grid;gap:11px}.dpt-guide-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:12px}.dpt-guide-card{display:grid;gap:7px;align-content:start;line-height:1.55}.dpt-guide-card h3{font-size:15px;margin:0}.dpt-guide-examples{display:flex;flex-wrap:wrap;gap:5px;margin:2px 0 0;padding:0;list-style:none}.dpt-guide-examples li{background:light-dark(#eef2fc,#323a4d);border-radius:5px;padding:2px 7px;font-size:12px;overflow-wrap:anywhere}
@media(max-width:680px){.dpt-inner{padding:23px 15px 28px}.dpt h1{font-size:23px}.dpt-card{padding:13px}.dpt-table td,.dpt-table th{padding:9px 6px}.dpt-table{min-width:540px}}
`

    function dateLabel(value) {
      if (!value) return '—'
      if (!value.includes('T')) return value
      const date = new Date(value)
      return Number.isNaN(date.valueOf()) ? value : time.format(date)
    }

    function chinaInputs(value) {
      if (!value || !value.includes('T')) return [value ?? '', '']
      const date = new Date(value)
      const parts = Object.fromEntries(editorTime.formatToParts(date).map(({ type, value }) => [type, value]))
      return [`${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`, `${parts.hour}:${parts.minute}`]
    }

    function TaskEditor({ task, rpc, onClose, onSave }) {
      const dialog = useRef(null)
      const [dueDate, dueTime] = chinaInputs(task.due)
      const [checkDate, checkTime] = chinaInputs(task.check_at)
      const [title, setTitle] = useState(task.title)
      const [note, setNote] = useState(task.note)
      const [date, setDate] = useState(dueDate)
      const [hour, setHour] = useState(dueTime)
      const [check, setCheck] = useState(checkDate && `${checkDate}T${checkTime}`)
      const [saving, setSaving] = useState(false)
      const [error, setError] = useState('')
      const oldCheck = checkDate && `${checkDate}T${checkTime}`
      const checkEditable = task.status !== 'done' && task.status !== 'cancelled'
      const changed = title !== task.title || note !== task.note || date !== dueDate || hour !== dueTime || check !== oldCheck
      useEffect(() => {
        const element = dialog.current
        element.showModal()
        return () => element.close()
      }, [])

      async function save(event) {
        event.preventDefault()
        const patch = {}
        if (title !== task.title) patch.title = title
        if (note !== task.note) patch.note = note
        if (date !== dueDate || hour !== dueTime) patch.due = date ? (hour ? `${date}T${hour}:00+08:00` : date) : null
        if (check !== oldCheck) patch.check_at = `${check}:00+08:00`
        setError('')
        setSaving(true)
        try {
          await rpc('tasks.edit', { id: task.id, updated_at: task.updated_at, patch })
          onSave()
        } catch (error) {
          setError(error.message)
          setSaving(false)
        }
      }

      return h('dialog', { ref: dialog, className: 'dpt-card dpt-dialog', 'aria-labelledby': 'dpt-task-edit-title',
        onCancel: event => { event.preventDefault(); if (!saving) onClose() } },
      h('form', { className: 'dpt-task-form', onSubmit: save },
        h('h2', { id: 'dpt-task-edit-title' }, `编辑事项 ${task.id}`),
        h('label', { className: 'dpt-field' }, '标题', h('input', { autoFocus: true, required: true, maxLength: 200,
          value: title, onChange: event => setTitle(event.target.value), disabled: saving })),
        h('label', { className: 'dpt-field' }, '备注', h('textarea', { maxLength: 1000, value: note,
          onChange: event => setNote(event.target.value), disabled: saving })),
        h('div', { className: 'dpt-task-date-fields' },
          h('label', { className: 'dpt-field' }, '截止日期', h('input', { type: 'date', value: date, disabled: saving,
            onChange: event => { setDate(event.target.value); if (!event.target.value) setHour('') } })),
          h('label', { className: 'dpt-field' }, '截止时间（可选）', h('input', { type: 'time', value: hour,
            disabled: saving || !date, onChange: event => setHour(event.target.value) }))),
        checkEditable && h('label', { className: 'dpt-field' }, '复查时间', h('input', { type: 'datetime-local',
          value: check, required: Boolean(oldCheck), disabled: saving, onChange: event => setCheck(event.target.value) })),
        h('p', { className: 'dpt-caption' }, '时间使用北京时间。'),
        error && h('p', { className: 'dpt-error', role: 'alert' }, error),
        h('div', { className: 'dpt-editor-actions' },
          h('button', { type: 'submit', className: 'dpt-btn dpt-primary', disabled: saving || !changed }, saving ? '保存中…' : '保存修改'),
          h('button', { type: 'button', className: 'dpt-btn', disabled: saving, onClick: onClose }, '取消'))))
    }

    function TaskList({ rpc }) {
      const [status, setStatus] = useState('active')
      const [page, setPage] = useState(0)
      const [refresh, reload] = useState(0)
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [editing, setEditing] = useState(null)
      const [feedback, setFeedback] = useState('')
      useEffect(() => {
        const abort = new AbortController()
        setData(null)
        setError('')
        rpc('tasks.list', { status, offset: page * 25 }, abort.signal).then(setData, error => {
          if (!abort.signal.aborted) setError(error.message)
        })
        return () => abort.abort()
      }, [rpc, status, page, refresh])
      const rows = data?.tasks.map(task => h('tr', { key: task.id },
        h('td', { className: 'dpt-id' }, task.id),
        h('td', null, h('div', { className: 'dpt-title' }, task.title), task.note && h('p', { className: 'dpt-note dpt-caption' }, task.note)),
        h('td', null, h('span', { className: 'dpt-status', 'data-status': task.status }, statuses[task.status]),
          task.status === 'review' && task.work_completed_at && h('div', { className: 'dpt-caption' }, `完成于 ${dateLabel(task.work_completed_at)}`),
          task.reviewed_at && h('div', { className: 'dpt-caption' }, `复查于 ${dateLabel(task.reviewed_at)}`)),
        h('td', { className: 'dpt-date', title: task.due }, dateLabel(task.due)),
        h('td', { className: 'dpt-date', title: task.check_at }, dateLabel(task.check_at),
          task.check_at && task.status === 'pending' && h('div', { className: 'dpt-caption' }, '确认后提醒')),
        h('td', { className: 'dpt-task-action' }, h('button', { className: 'dpt-btn', type: 'button', 'aria-label': `编辑 ${task.id}`,
          onClick: () => { setEditing(task); setFeedback('') } }, '编辑'))))
      return h('section', { className: 'dpt-card', 'aria-label': '事项清单' },
        h('div', { className: 'dpt-toolbar' },
          h('div', { className: 'dpt-filter', 'aria-label': '按状态筛选' }, Object.entries(statuses).map(([key, label]) =>
            h('button', { key, className: 'dpt-chip', type: 'button', 'aria-pressed': status === key, onClick: () => { setStatus(key); setPage(0) } }, label))),
          h('button', { type: 'button', className: 'dpt-btn dpt-refresh', onClick: () => reload(value => value + 1) }, '刷新')),
        error && h('p', { className: 'dpt-feedback dpt-error', role: 'alert' }, error),
        feedback && h('p', { className: 'dpt-feedback', role: 'status' }, feedback),
        h('div', { className: 'dpt-scroll' }, h('table', { className: 'dpt-table' },
          h('thead', null, h('tr', null, ['编号', '事项', '阶段', '截止时间', '复查安排 · 北京时间', '操作'].map(label => h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, rows?.length ? rows : h('tr', null,
            h('td', { className: 'dpt-empty', colSpan: 6 }, error ? '清单暂不可用' : data ? '此状态下暂无事项' : '正在读取事项…'))))),
        editing && h(TaskEditor, { key: editing.id, task: editing, rpc, onClose: () => setEditing(null), onSave: () => {
          setFeedback(`${editing.id} 已更新`)
          setEditing(null)
          reload(value => value + 1)
        } }),
        (page > 0 || data?.has_more) && h('div', { className: 'dpt-pagination' },
          h('button', { type: 'button', className: 'dpt-btn', disabled: page === 0, onClick: () => setPage(page - 1) }, '上一页'),
          h('span', { className: 'dpt-caption' }, `${page + 1}`),
          h('button', { type: 'button', className: 'dpt-btn', disabled: !data?.has_more, onClick: () => setPage(page + 1) }, '下一页')))
    }

    function SettingsEditor({ tab, rpc }) {
      const [settings, setSettings] = useState(null)
      const [draft, setDraft] = useState(null)
      const [type, setType] = useState('image')
      const [status, setStatus] = useState('')
      const [failed, setFailed] = useState(false)
      const [saving, setSaving] = useState(false)
      useEffect(() => {
        const abort = new AbortController()
        rpc('settings.get', {}, abort.signal).then(value => { setSettings(value); setDraft(value) }, error => {
          if (!abort.signal.aborted) { setFailed(true); setStatus(error.message) }
        })
        return () => abort.abort()
      }, [rpc])
      if (!draft) return h('p', { role: failed ? 'alert' : 'status' }, status || '正在读取设置…')
      function field(key, label, placeholder) {
        return h('div', { className: 'dpt-field', key },
          h('label', { htmlFor: `dpt-${key}` }, label),
          h('textarea', { id: `dpt-${key}`, maxLength: 3000, placeholder, value: draft[key], disabled: saving,
            onChange: event => { setDraft({ ...draft, [key]: event.target.value }); setStatus('') } }))
      }
      async function save(event) {
        event.preventDefault()
        setSaving(true)
        setFailed(false)
        setStatus('')
        try {
          const value = await rpc('settings.set', draft)
          setDraft(value)
          setSettings(value)
          setStatus('已保存，下次消息生效')
        } catch (error) { setFailed(true); setStatus(error.message) }
        finally { setSaving(false) }
      }
      return h('form', { className: `dpt-card dpt-editor${tab === 'prompts' ? ' dpt-prompt' : ''}`, onSubmit: save },
        tab === 'preferences' ? [
          field('preferences', '个人倾向', '例如：优先提示有明确承诺的事项，回复只给简短结论。'),
          field('habits', '个人习惯', '例如：工作日下班前跟进客户，未明确期限时先标为待确认。'),
        ] : [
          h('div', { className: 'dpt-filter', key: 'types', 'aria-label': '选择消息类型' }, Object.entries(promptTypes).map(([key, label]) =>
            h('button', { key, className: 'dpt-chip', type: 'button', 'aria-pressed': type === key, onClick: () => setType(key) }, label))),
          field(type, `${promptTypes[type]}消息提示词`, '留空时使用插件预制提示词。'),
        ],
        h('div', { className: 'dpt-editor-actions' },
          h('button', { type: 'submit', className: 'dpt-btn dpt-primary', disabled: saving || Object.keys(draft).every(key => draft[key] === settings[key]) }, saving ? '保存中…' : '保存'),
          h('p', { className: failed ? 'dpt-error' : 'dpt-caption', role: failed ? 'alert' : 'status' }, status)))
    }

    function ReminderEditor({ slot, initial, rpc }) {
      const label = reminderSlots[slot]
      const [saved, setSaved] = useState(initial)
      const [draft, setDraft] = useState(initial)
      const [saving, setSaving] = useState(false)
      const [feedback, setFeedback] = useState(null)
      const changed = saved.enabled !== draft.enabled || saved.time !== draft.time
      async function save(event) {
        event.preventDefault()
        setSaving(true)
        setFeedback(null)
        try {
          const value = await rpc('daily.set', { slot, enabled: draft.enabled, time: draft.time })
          setSaved(value)
          setDraft(value)
          setFeedback({ text: '已保存' })
        } catch (error) {
          setFeedback({ error: true, text: error.message })
        } finally {
          setSaving(false)
        }
      }
      return h('form', { className: 'dpt-card dpt-reminder', onSubmit: save, 'aria-label': label },
        h('h2', null, label),
        h('div', { className: 'dpt-reminder-fields' },
          h('label', null, h('input', { type: 'checkbox', checked: draft.enabled, disabled: saving, 'aria-label': `启用${label}`,
            onChange: event => { setDraft({ ...draft, enabled: event.target.checked }); setFeedback(null) } }), '启用'),
          h('label', null, '每天时间', h('input', { className: 'dpt-time', type: 'text', required: true, maxLength: 5, placeholder: 'HH:MM',
            pattern: '([01][0-9]|2[0-3]):[0-5][0-9]', value: draft.time, disabled: saving, 'aria-label': `${label}时间`,
            onChange: event => { setDraft({ ...draft, time: event.target.value }); setFeedback(null) } }))),
        h('p', { className: 'dpt-caption' }, saved.next_at ? `下次发送 ${dateLabel(saved.next_at)}` : '当前未启用'),
        h('div', { className: 'dpt-editor-actions' },
          h('button', { type: 'submit', className: 'dpt-btn dpt-primary', disabled: saving || !changed }, saving ? '保存中…' : `保存${label}`),
          feedback && h('p', { className: feedback.error ? 'dpt-error' : 'dpt-caption', role: feedback.error ? 'alert' : 'status' }, feedback.text)))
    }

    function DailySettings({ rpc }) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      useEffect(() => {
        const abort = new AbortController()
        rpc('daily.get', {}, abort.signal).then(setData, error => {
          if (!abort.signal.aborted) setError(error.message)
        })
        return () => abort.abort()
      }, [rpc])
      if (!data) return h('p', { role: error ? 'alert' : 'status' }, error || '正在读取提醒设置…')
      return h('section', { className: 'dpt-daily' },
        h('p', { className: 'dpt-caption' }, '每天向已绑定的微信发送待处理、处理中和待复查事项。请用北京时间，格式为 HH:MM（24 小时制）。'),
        Object.keys(reminderSlots).map(slot => h(ReminderEditor, { key: slot, slot, initial: data[slot], rpc })))
    }

    function CapabilityGuide({ rpc }) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      useEffect(() => {
        const abort = new AbortController()
        rpc('capabilities.list', {}, abort.signal).then(setData, error => {
          if (!abort.signal.aborted) setError(error.message)
        })
        return () => abort.abort()
      }, [rpc])
      if (!data) return h('p', { role: error ? 'alert' : 'status' }, error || '正在读取功能说明…')
      const categories = Map.groupBy(data, item => item.category)
      return h('div', { className: 'dpt-guide' },
        [...categories].map(([category, entries]) => h('section', { key: category, className: 'dpt-guide-group', 'aria-label': category },
          h('h2', null, category),
          h('div', { className: 'dpt-guide-grid' }, entries.map(item => h('article', { key: item.id, className: 'dpt-card dpt-guide-card' },
            h('h3', null, item.title),
            h('p', null, item.description),
            h('p', null, item.how_to),
            item.condition && h('p', { className: item.available ? 'dpt-caption' : 'dpt-error' }, item.condition),
            item.examples.length > 0 && h('ul', { className: 'dpt-guide-examples', 'aria-label': '示例' },
              item.examples.map(example => h('li', { key: example }, example)))))))))
    }

    function Panel({ rpc }) {
      const [tab, setTab] = useState('tasks')
      const tabs = { tasks: '事项清单', daily: '早晚提醒', preferences: '偏好与习惯', prompts: '消息提示词', guide: '功能说明' }
      const views = { tasks: TaskList, daily: DailySettings, preferences: SettingsEditor, prompts: SettingsEditor, guide: CapabilityGuide }
      return h('main', { className: 'dpt' }, h('div', { className: 'dpt-inner' },
        h('h1', null, '个人事项'),
        h('nav', { className: 'dpt-tabs', role: 'tablist', 'aria-label': '个人事项' }, Object.entries(tabs).map(([key, label]) =>
          h('button', { key, type: 'button', role: 'tab', className: 'dpt-tab', 'aria-selected': tab === key, onClick: () => setTab(key) }, label))),
        h('div', { role: 'tabpanel', 'aria-label': tabs[tab] }, h(views[tab], { tab, rpc }))))
    }

    function SidebarIcon({ size = 16 }) {
      return h('span', { 'aria-hidden': true, style: { width: size, fontSize: size, lineHeight: 1 } }, '☷')
    }

    function apply(ctx) {
      const rpc = async (method, payload, signal) => {
        const result = await ctx.connection.rpc.call('/api', panelId, { method, payload }, signal)
        if (!result.ok) throw new Error(result.error.message)
        return result.value
      }
      ctx.effect(() => {
        const style = document.createElement('style')
        style.textContent = styles
        document.head.append(style)
        return () => style.remove()
      })
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panelId, inject: () => ({ rpc }) }, Panel))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: panelId, order: 11, label: () => '个人事项',
      }, SidebarIcon))
    }

    return { name: panelId, inject: ['slots', 'connection'], apply }
  },
})
