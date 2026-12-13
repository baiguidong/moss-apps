const arrows = [['←', 'ArrowLeft'], ['↑', 'ArrowUp'], ['↓', 'ArrowDown'], ['→', 'ArrowRight']]
const pads = {
  pacman: [['开始 / 暂停', ' '], ...arrows],
  tetris: [['开始', ' '], ['←', 'ArrowLeft'], ['旋转', 'ArrowUp'], ['下落', 'ArrowDown'], ['→', 'ArrowRight']],
  astray: arrows,
  frogger: [['暂停 / 继续', 'Enter'], ...arrows],
  pong: [['单人', '1'], ['双人', '2'], ['左拍 ↑', 'q'], ['左拍 ↓', 'a'], ['右拍 ↑', 'p'], ['右拍 ↓', 'l']],
  invaders: [['←', 'ArrowLeft'], ['开始 / 发射', ' '], ['→', 'ArrowRight']],
  solo: [...'123456789'].map(n => [n, n]).concat([['清除', 'Backspace']]),
}

export const touchHints = {
  '2048': '在棋盘上滑动，合并相同的数字。',
  pacman: '点开始，用方向按钮穿过迷宫、吃掉豆子。',
  tetris: '点开始，用下方按钮移动、旋转或加速下落。',
  snake: '点 Play Game，用屏幕方向键控制小蛇。',
  duck: '点飞过的鸭子射击，点画面里的暂停或静音控制。',
  skifree: '在雪坡上滑动，控制滑雪方向。',
  clumsy: '点画面开始，再轻点屏幕振翅。',
  hexgl: '点 Start 和操作说明。按住右半屏加速，在左半屏拖动转向。',
  astray: '按住方向按钮倾斜迷宫，把小球送到出口。',
  pong: '选择单人或双人，用下方按钮控制对应的球拍。',
  invaders: '点发射开始，用左右按钮移动，按住发射持续射击。',
  frogger: '轻点方向按钮跳跃，穿过车流和河道。',
  solo: '先点一个空格，再点下方数字填入。',
  net: '轻点方块旋转线路，把中心电源连到所有端点。',
  pattern: '轻点方格涂黑，长按标记空白。',
}

export function prefersMobilePlayer() {
  return matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod|MossAndroid/i.test(navigator.userAgent)
}

export function createMobilePlayer(games, storage) {
  const player = document.querySelector('#player')
  const library = document.querySelector('#library')
  const stage = document.querySelector('#stage')
  const pad = document.querySelector('#pad')
  const back = document.querySelector('#back')
  const message = document.querySelector('#loading')
  const retry = document.querySelector('#retry')
  const saves = new Map()
  const pendingWrites = new Map()
  let active, frame, controller, trigger, scrollY
  function sendKey(type, key) {
    frame?.contentWindow?.postMessage({ type, key }, '*')
  }
  function renderPad(game) {
    pad.replaceChildren()
    for (const [label, key] of pads[game.id] || []) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.addEventListener('pointerdown', event => {
        event.preventDefault()
        button.setPointerCapture(event.pointerId)
        sendKey('keydown', key)
      })
      button.onlostpointercapture = () => sendKey('keyup', key)
      button.onclick = event => {
        if (event.detail === 0) {
          sendKey('keydown', key)
          sendKey('keyup', key)
        }
      }
      pad.append(button)
    }
  }
  function clear() {
    controller?.abort()
    frame?.remove()
    frame = null
    active = null
  }
  async function show(game) {
    clear()
    active = game
    controller = new AbortController()
    const { signal } = controller
    library.hidden = true
    player.hidden = false
    document.querySelector('#playing').textContent = game.name
    retry.hidden = true
    message.hidden = false
    message.textContent = '正在载入游戏…'
    renderPad(game)
    back.focus({ preventScroll: true })
    try {
      const url = new URL('games/' + game.id + '.html', location.href)
      const next = document.createElement('iframe')
      next.title = game.name
      next.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals')
      const loadHtml = async () => {
        if (url.protocol === 'file:') {
          next.src = url.href
          return
        }
        const response = await fetch(url, { signal })
        if (!response.ok) throw new Error('读取游戏失败（' + response.status + '）')
        const html = await response.text()
        // Moss prepends its App bridge to HTML responses. Only the game belongs in this frame.
        const start = html.search(/<!doctype html>/i)
        if (start < 0) throw new Error('游戏文件格式无效')
        next.srcdoc = html.slice(start)
      }
      const saveKey = 'mobile-save-' + game.id
      const [saved] = await Promise.all([
        saves.has(saveKey) ? saves.get(saveKey) : Promise.resolve().then(() => storage?.getItem(saveKey)).catch(() => null),
        loadHtml(),
      ])
      if (signal.aborted) return
      next.name = 'arcade-game:' + (saved || '{}')
      frame = next
      stage.append(next)
    } catch (error) {
      if (!signal.aborted) {
        message.textContent = error.message
        retry.hidden = false
      }
    }
  }
  addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow) return
    if (event.data?.type === 'arcade-ready' && retry.hidden) message.hidden = true
    if (event.data?.type === 'arcade-error') {
      message.hidden = false
      message.textContent = '游戏未能正常运行。' + event.data.message
      retry.hidden = false
    }
    if (event.data?.type === 'arcade-save' && typeof event.data.value === 'string') {
      const key = 'mobile-save-' + active.id
      const value = event.data.value
      saves.set(key, value)
      const write = (pendingWrites.get(key) || Promise.resolve()).then(() => {
        if (saves.get(key) === value) return storage?.setItem(key, value)
      }).catch(() => {})
      pendingWrites.set(key, write)
    }
  })
  function close() {
    clear()
    player.hidden = true
    library.hidden = false
    window.scrollTo(0, scrollY)
    trigger?.focus({ preventScroll: true })
  }
  function open(game, link) {
    trigger = link
    scrollY = window.scrollY
    history.pushState({ arcadeGame: game.id }, '')
    void show(game)
  }
  addEventListener('popstate', event => {
    const game = games.find(item => item.id === event.state?.arcadeGame)
    if (game) void show(game)
    else if (active) close()
  })
  back.onclick = () => history.back()
  retry.onclick = () => { if (active) void show(active) }
  return open
}
