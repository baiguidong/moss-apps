import { setTimeout as delay } from 'node:timers/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { permissions } from './permissions.mjs'
import ffi from 'koffi'
import driver from '../opensky/native.js'
import commands from '../opensky/commands.js'
import costs from '../opensky/controls/cost.js'

const { cost } = costs
const { validate } = commands

const supportedActions = new Set(['open', 'move', 'click', 'double_click', 'right_click', 'scroll', 'press', 'type', 'wait'])
const appLabels = {
  browser: 'Safari', chrome: 'Google Chrome', files: 'Finder', settings: 'System Settings',
  calendar: 'Calendar', mail: 'Mail', calculator: 'Calculator', notes: 'Notes',
  music: 'Music', camera: 'Photo Booth', spotify: 'Spotify', slack: 'Slack', textedit: 'TextEdit', notepad: 'TextEdit',
}

let displayBounds
function screenSize() {
  if (process.platform !== 'darwin') throw new Error('当前 App 只支持 macOS 桌面控制。')
  if (displayBounds) return displayBounds()
  const graphics = ffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
  const point = ffi.struct('OpenSkyPoint', { x: 'double', y: 'double' })
  const rect = ffi.struct('OpenSkyRect', { origin: point, size: point })
  const bounds = graphics.func('OpenSkyRect CGDisplayBounds(uint32_t)')
  const main = graphics.func('uint32_t CGMainDisplayID()')
  displayBounds = () => {
    const value = bounds(main())
    return { width: value.size.x, height: value.size.y }
  }
  return displayBounds()
}

function point(step) {
  if (!Number.isFinite(step.x) || !Number.isFinite(step.y)) throw new Error('桌面动作缺少有效坐标。')
  const size = screenSize()
  return { x: Math.round(size.width * step.x / 1000), y: Math.round(size.height * step.y / 1000) }
}

const folders = { desktop: 'Desktop', downloads: 'Downloads', documents: 'Documents', pictures: 'Pictures', videos: 'Movies' }
const launch = promisify(execFile)
async function openApp(name) {
  const args = Object.hasOwn(appLabels, name) ? ['-a', appLabels[name]]
    : Object.hasOwn(folders, name) ? [join(homedir(), folders[name])] : null
  if (!args) throw new Error('不支持打开此应用。')
  try {
    await launch('/usr/bin/open', args, { timeout: 8000 })
  } catch {
    throw new Error('无法打开 ' + (appLabels[name] || folders[name]) + '，请检查应用或目录是否存在。')
  }
}

function executeStep(step) {
  switch (step.action) {
    case 'open': return openApp(step.text)
    case 'move': return driver.move(point(step))
    case 'click': return driver.click(point(step), 'left', 1)
    case 'double_click': return driver.click(point(step), 'left', 2)
    case 'right_click': return driver.click(point(step), 'right', 1)
    case 'scroll': return driver.scroll(step.dy)
    case 'press': return driver.press(step.text)
    case 'type': return driver.type(step.text)
    case 'wait': return delay(Math.round(Math.max(0, Math.min(15, step.seconds || 0)) * 1000))
    default: throw new Error(`Opensky 原生适配器不支持 ${step.action}。`)
  }
}

export function createAdapter({ control, expectedBundleId }) {
  const status = () => {
    const ready = permissions(expectedBundleId)
    const error = !ready.hostIdentity ? 'Moss 宿主身份校验失败。'
      : !ready.accessibility ? '请在系统设置中允许辅助功能。'
      : !ready.screenRecording ? '请在系统设置中允许屏幕录制。' : ''
    return {
      supported: process.platform === 'darwin',
      phase: !ready.hostIdentity ? 'error' : error ? 'needs-permission' : control.settings().enabled ? 'ready' : 'disabled',
      permissions: ready,
      error,
    }
  }
  return {
    status,
    async check() { return status() },
    async requestPermissions() {},
    async stop() {},
    async finish() {},
    invalidate() {},
    async invokeTool(action, input, session, signal) {
      if (action !== 'opensky_control') throw new Error('未知 Opensky 原生动作。')
      control.assertLocal(session)
      const steps = validate(input?.steps)
      if (!input || input.confirmed !== true && steps.some(step => cost(step))) {
        throw new Error('敏感桌面动作需要用户确认。')
      }
      const state = status()
      if (state.phase !== 'ready') throw new Error(state.error || '桌面控制未开启。')
      return control.run(session, signal, async (inner, epoch) => {
        const executed = []
        for (const step of steps) {
          inner.throwIfAborted()
          control.guard(session, epoch)
          if (!supportedActions.has(step.action)) throw new Error(`Opensky 原生适配器不支持 ${step.action}。`)
          await executeStep(step)
          executed.push(step.action)
        }
        return { format: 'moss.tool-result/v1', content: [{ type: 'text', text: `已执行 ${executed.length} 个桌面动作。` }], structuredContent: { executed } }
      })
    },
  }
}
