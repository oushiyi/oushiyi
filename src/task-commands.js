export const phaseVerbs = { confirm: ['确认'], start: ['开始'], done: ['完成'], finish: ['复查通过', '结束'], cancel: ['取消'] }

const actions = new Map(Object.entries(phaseVerbs).flatMap(([action, verbs]) => verbs.map(verb => [verb, action])))
actions.set('确认修改', 'edit')

const maximum = 20
const pattern = /^(确认修改|复查通过|确认|开始|完成|结束|取消)\s*([TM]-[1-9]\d{0,14})$/i
const idPattern = /^[TM]-[1-9]\d{0,14}$/i

export function parseTaskCommands(text) {
  const segments = text.split(/[\r\n,，、;；。]+/).map(part => part.trim()).filter(Boolean)
  if (!segments.length || segments.length > maximum) return []
  let verb
  const commands = []
  for (const segment of segments) {
    const full = pattern.exec(segment)
    if (full) verb = full[1]
    const identifier = full?.[2] ?? segment
    if (!verb || !idPattern.test(identifier)) return []
    const id = identifier.toUpperCase()
    const action = actions.get(verb)
    if (id[0] !== (action === 'edit' ? 'M' : 'T')) return []
    commands.push({ command: `${verb} ${id}`, action, id })
  }
  return commands
}
