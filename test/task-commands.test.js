import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTaskCommands } from '../src/task-commands.js'

test('batch shorthand carries the verb and rejects non-command context', () => {
  assert.deepEqual(parseTaskCommands('确认 T-5、t-7\n取消T-3；确认修改 M-4。'), [
    { command: '确认 T-5', action: 'confirm', id: 'T-5' },
    { command: '确认 T-7', action: 'confirm', id: 'T-7' },
    { command: '取消 T-3', action: 'cancel', id: 'T-3' },
    { command: '确认修改 M-4', action: 'edit', id: 'M-4' },
  ])
  assert.deepEqual(parseTaskCommands('请看机器人示例：\n确认 T-5\n取消 T-3'), [])
  assert.deepEqual(parseTaskCommands('确认 T-5、修改 M-4'), [])
  assert.deepEqual(parseTaskCommands('确认 T-5、M-4'), [])
  assert.deepEqual(parseTaskCommands('确认 T-5、取消其他'), [])
  assert.equal(parseTaskCommands(Array.from({ length: 20 }, () => '确认 T-5').join('\n')).length, 20)
  assert.deepEqual(parseTaskCommands(Array.from({ length: 21 }, () => '确认 T-5').join('\n')), [])
})
