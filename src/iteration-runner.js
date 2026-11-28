import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { iterationModelRoute } from './iteration-model.js'

const runFile = promisify(execFile)
// The Windows Harness sandbox denies the child-process test isolation used by Node.
const testCommand = process.platform === 'win32' ? 'node --test --test-isolation=none' : 'node --test'

function contains(parent, path) {
  const child = relative(parent, path)
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`))
}

async function git(cwd, signal, ...args) {
  const { stdout } = await runFile('git', args, { cwd, signal, timeout: 30000, windowsHide: true })
  return stdout.trim()
}

function changedSummary(text) {
  return text ? text.replace(/\s+/g, ' ').slice(0, 450) : ''
}

export function createIterationRunner(ctx, config, workspace) {
  const { iterationRepository, iterationDirectory } = config
  const route = iterationModelRoute(config.iterationModel)
  return async function develop(item, originatingAgent, cancellation) {
    const signal = AbortSignal.any([cancellation, AbortSignal.timeout(20 * 60 * 1000)])
    let checkout
    let worker
    let stopObserving
    let onAbort
    try {
      const sessions = ctx.get('sessionController')
      const permissions = ctx.get('permissionPresets')
      const shell = ctx.get('shell')
      const agents = ctx.get('agents')
      if (!sessions || !agents || !permissions || !shell?.sandboxMode) throw new Error('当前 Harness 缺少工作区内开发权限或沙箱。')
      if (!isAbsolute(iterationRepository ?? '') || !isAbsolute(iterationDirectory ?? '')) throw new Error('请先配置插件源码库和独立开发目录。')
      const [source, privateWorkspace] = await Promise.all([realpath(iterationRepository), realpath(workspace)])
      await mkdir(iterationDirectory, { recursive: true })
      const root = await realpath(iterationDirectory)
      if (contains(source, root) || contains(root, source) || contains(privateWorkspace, root) || contains(root, privateWorkspace) ||
          contains(source, privateWorkspace) || contains(privateWorkspace, source)) throw new Error('开发目录、插件源码和个人事项工作区须分别位于独立目录。')

      const base = await git(source, signal, 'rev-parse', '--verify', 'HEAD')
      checkout = await mkdtemp(join(root, `${item.id}-`))
      await git(root, signal, 'clone', '--no-local', '--no-tags', '--', source, checkout)
      await git(checkout, signal, 'checkout', '--detach', base)
      await git(checkout, signal, 'remote', 'remove', 'origin')

      const { sessionId } = await sessions.create({ cwd: checkout, agentPreset: 'standard' })
      worker = agents.get(sessionId)
      if (!worker) throw new Error('Harness 未能建立开发会话。')
      const preset = permissions.resolve('workspace-write')
      if (preset.sandbox !== 'workspace-write') throw new Error('开发会话必须使用 Harness 的工作区内修改权限。')
      permissions.set(worker.session, 'workspace-write')
      worker.session.append('approval/policy', { policy: 'never' })
      const model = route ?? originatingAgent.model?.current()
      if (model) worker.model.select(model)

      const specification = JSON.stringify({ requirement: item.requirement, option: item.options[item.selected - 1] })
      const text = [
        `开发需求 ${item.id} 已由用户确认并选定方案。请在当前隔离副本完成插件开发与测试。`,
        '只处理批准范围内的插件源代码和相关测试。不要读取个人台账、聊天、账号配置或其他目录，不要安装、提交、推送、发消息或更改系统权限。',
        `先检查现有实现，再编辑并运行 ${testCommand}，必要时修复失败。按修改内容和验证结果给出简短的中文总结。`,
        `已批准的需求和方案（JSON）\n${specification}`,
      ].join('\n')

      let lastAnswer = ''
      let finishReason
      stopObserving = ctx.on('session/event', (session, event) => {
        if (session !== worker.session) return
        if (event.type === 'assistant/message') {
          const answer = event.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('')
          if (answer) lastAnswer = answer
        }
        if (event.type === 'turn/end') finishReason = event.data.reason.kind
      })
      onAbort = () => worker.cancel({ kind: 'hook', reason: '个人事项开发已中止' })
      signal.addEventListener('abort', onAbort, { once: true })
      signal.throwIfAborted()
      worker.followup({ id: `message-${randomUUID()}`, role: 'user', source: { kind: 'personal-task-iteration' }, content: [{ type: 'text', text }] })
      await worker.whenIdle()
      signal.throwIfAborted()
      if (finishReason !== 'completed') throw new Error(route
        ? `开发模型 ${route.model} 未完成，请检查 Harness 中的模型权限、网络或开发会话后重试。`
        : 'Harness 开发会话未正常完成，请查看本地开发会话后重试。')

      const [changes, status] = await Promise.all([
        git(checkout, signal, 'diff', '--name-only', base),
        git(checkout, signal, 'status', '--porcelain=v1', '--untracked-files=all'),
      ])
      if (!changes && !status) throw new Error('开发副本没有代码改动，请检查需求后重试。')
      await git(checkout, signal, 'diff', '--check', base)
      const execution = await shell.execute(shell.resolve({
        command: testCommand, workdir: checkout, timeoutMs: 120000, signal,
        sandboxPolicy: { mode: 'workspace-write', workspaceRoot: checkout, sessionId },
      }))
      const test = await execution.result()
      if (test.sandbox?.mode !== 'workspace-write' || test.sandbox?.runnerFailed || test.exitCode !== 0 ||
          !/^[^\r\n]*\btests\s+[1-9]\d*\b/m.test(test.stdout.text)) {
        throw new Error('副本未通过工作区沙箱中的测试。请查看开发副本和 Harness 开发会话。')
      }
      return { ok: true, result: `${testCommand} 已通过。开发副本：${checkout}\n${changedSummary(lastAnswer)}`.trim() }
    } catch (error) {
      const known = !error.code && typeof error.message === 'string' && /[\u3400-\u9fff]/.test(error.message)
      const reason = signal.aborted ? '开发已中断或超时，可重试。' : known ? error.message : '开发环境或测试执行失败，可检查 Harness 日志后重试。'
      return { ok: false, result: checkout ? `${reason}\n开发副本：${checkout}` : reason }
    } finally {
      stopObserving?.()
      if (onAbort) signal.removeEventListener('abort', onAbort)
    }
  }
}
