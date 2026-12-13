// Runs before the bundled game in the mobile player's isolated frame.
(() => {
  if (window === parent || !window.name.startsWith('arcade-game:')) return
  const notify = data => parent.postMessage(data, '*')
  for (const name of ['localStorage', 'sessionStorage']) {
    try { if (window[name]) continue } catch { /* Opaque App origin. */ }
    const values = Object.create(null)
    if (name === 'localStorage') {
      try { Object.assign(values, JSON.parse(window.name.slice('arcade-game:'.length))) } catch { /* Start a fresh save. */ }
    }
    function changed() {
      if (name === 'localStorage') {
        const value = JSON.stringify(values)
        window.name = 'arcade-game:' + value
        notify({ type: 'arcade-save', value })
      }
    }
    const methods = {
      getItem: key => values[key] ?? null,
      setItem(key, value) { values[key] = String(value); changed() },
      removeItem(key) { delete values[key]; changed() },
      clear() { for (const key of Object.keys(values)) delete values[key]; changed() },
      key: index => Object.keys(values)[index] ?? null,
    }
    Object.defineProperty(window, name, { value: new Proxy(values, {
      get: (target, key) => key === 'length' ? Object.keys(target).length : methods[key] ?? target[key],
      set(target, key, value) { methods.setItem(key, value); return true },
    }) })
  }
  addEventListener('error', event => {
    if (event.message) notify({ type: 'arcade-error', message: event.message })
  })
  const codes = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Backspace: 8 }
  addEventListener('message', event => {
    const { type, key } = event.data || {}
    if (event.source !== parent || !['keydown', 'keyup'].includes(type) || typeof key !== 'string') return
    const keyCode = codes[key] || key.toUpperCase().charCodeAt(0)
    const target = document.querySelector('#puzzlecanvas') || document.body
    target.dispatchEvent(new KeyboardEvent(type, { key, keyCode, which: keyCode, bubbles: true, cancelable: true }))
  })
  addEventListener('load', () => notify({ type: 'arcade-ready' }))
})()
