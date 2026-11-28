import { execFile } from 'node:child_process'
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const script = fileURLToPath(new URL('./windows-ocr.ps1', import.meta.url))
const supported = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.tif', '.tiff', '.gif'])

export async function extractImage(root, filename, signal) {
  if (process.platform !== 'win32') throw new Error('本机 OCR 需要 Windows。请使用支持图片输入的模型。')
  const image = await realpath(resolve(root, filename))
  const subpath = relative(root, image)
  const parts = subpath.split(sep)
  const relativeImage = parts[0] === '.dsh-im' && parts[1] === 'inbound' ? parts.slice(2) : parts
  if (!subpath || isAbsolute(subpath) || relativeImage.some(part => part.startsWith('.')) ||
      !supported.has(extname(image).toLowerCase())) {
    throw new Error('请选择事项工作区里的受支持图片。')
  }
  const info = await stat(image)
  if (!info.isFile() || info.size > 20 * 1024 * 1024) throw new Error('图片必须是普通文件且不超过 20 MB。')
  try {
    const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const command = (await readFile(script, 'utf8')).replace(/^\uFEFF/, '')
    const { stdout } = await execute(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], {
      env: { ...process.env, DSH_PERSONAL_TASKS_OCR_IMAGE: image },
      windowsHide: true, timeout: 20000, maxBuffer: 256 * 1024, signal,
    })
    return { text: stdout.trim().slice(0, 12000), truncated: stdout.trim().length > 12000 }
  } catch (error) {
    signal?.throwIfAborted()
    throw new Error('Windows 无法识别这张图片。请发送清晰的 JPG 或 PNG。', { cause: error })
  }
}
