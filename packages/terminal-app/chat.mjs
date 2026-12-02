// Each invocation sends one turn to the installed CLI. Its native session ID is
// returned to the page so the next turn resumes the same isolated history.
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

function chatArgs(command, sessionId) {
  switch (command) {
    case 'claude': return ['--print', '--output-format', 'json', ...(sessionId ? ['--resume', sessionId] : [])]
    case 'codex': return ['exec', ...(sessionId ? ['resume'] : []), '--skip-git-repo-check', '--json', ...(sessionId ? [sessionId] : []), '-']
    case 'opencode': return ['run', '--format', 'json', ...(sessionId ? ['--session', sessionId] : [])]
    default: throw new Error('未知的对话命令。')
  }
}

export async function chat(command, dist) {
  let input = ''
  for await (const chunk of process.stdin) input += chunk
  const { message, sessionId } = JSON.parse(input)
  if (typeof message !== 'string' || !message.trim()) throw new Error('请输入消息。')
  if (sessionId && !/^[a-zA-Z0-9_-]{1,100}$/.test(sessionId)) throw new Error('会话标识无效。')
  const args = chatArgs(command, sessionId)
  const child = spawn(process.execPath, [path.join(dist, 'launcher.mjs'), ...args], { stdio: 'pipe', windowsHide: true })
  let error = '', text = '', id = sessionId
  const ended = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
  child.stdin.on('error', () => {})
  child.stdin.end(message)
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', chunk => { error = (error + chunk).slice(-2048) })
  const terminalErrors = []
  for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (command === 'claude' && event.type === 'result') {
      id = event.session_id
      if (event.is_error) terminalErrors.push(event.result || event.errors?.join('\n') || 'Claude Code 请求失败。')
      else text = event.result
    }
    if (event.type === 'thread.started') id = event.thread_id
    if (event.sessionID) id = event.sessionID
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') text += event.item.text + '\n'
    if (event.type === 'text' && event.part?.text) text += event.part.text + '\n'
    if (event.type === 'turn.failed' || event.type === 'error') {
      const detail = event.error?.message || event.error?.data?.message || event.message
      if (detail) terminalErrors.push(detail)
    }
  }
  if (await ended !== 0 || !text?.trim() || !id) throw new Error(terminalErrors.at(-1) || error.trim() || 'CLI 未返回对话消息。')
  process.stdout.write(JSON.stringify({ text: text.trimEnd(), sessionId: id }))
}
