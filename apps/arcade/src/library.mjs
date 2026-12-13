import { createAppClient } from '@moss/app-sdk/ui'
import { openDesktopGame } from './open-game.mjs'
import { createMobilePlayer, prefersMobilePlayer, touchHints } from './mobile-player.mjs'

const games = JSON.parse(document.querySelector('#catalog').textContent)
const categories = ['全部', ...new Set(games.map(game => game.category))]
const client = window.mossApp ? createAppClient(window.mossApp) : null
const mobile = prefersMobilePlayer()
let storage = client?.storage
if (mobile && !storage) {
  try { storage = window.localStorage } catch { /* Saves stay in the player for this visit. */ }
}
const openMobileGame = mobile ? createMobilePlayer(games, storage) : null
const list = document.querySelector('#games')
const nav = document.querySelector('#categories')
const status = document.querySelector('#status')
const colors = {
  '益智': 'light-dark(#97621c,#f6be67)',
  '街机': 'light-dark(#087c78,#64dacc)',
  '竞速 / 3D': 'light-dark(#7652a3,#c5a5f4)',
  '棋盘 / 纸牌': 'light-dark(#945470,#f2a6c0)',
}

function filter(category) {
  for (const chip of nav.children) chip.setAttribute('aria-pressed', chip.textContent === category)
  let visible = 0
  for (const card of list.children) {
    card.hidden = category !== '全部' && card.dataset.category !== category
    if (!card.hidden) visible++
  }
  document.querySelector('#count').textContent = visible + ' 款游戏'
}

for (const category of categories) {
  const chip = document.createElement('button')
  chip.textContent = category
  chip.addEventListener('click', () => filter(category))
  nav.append(chip)
}

for (const game of games) {
  const card = document.querySelector('#game-card').content.firstElementChild.cloneNode(true)
  card.dataset.category = game.category
  card.style.setProperty('--accent-ink', CSS.supports('color', colors[game.category]) ? colors[game.category] : 'var(--action)')
  card.querySelector('.icon').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + game.icon + '</svg>'
  card.querySelector('h2').textContent = game.name
  card.querySelector('.edition').textContent = game.edition
  card.querySelector('.controls').textContent = (mobile && touchHints[game.id]) || game.controls
  card.querySelector('.license').textContent = game.license
  const play = card.querySelector('.play')
  play.href = 'games/' + game.id + '.html'
  play.setAttribute('aria-label', (mobile ? '打开' : '在独立窗口打开') + game.name)
  if (mobile) play.removeAttribute('target')
  play.addEventListener('click', async event => {
    event.preventDefault()
    if (openMobileGame) {
      openMobileGame(game, play)
      return
    }
    if (!client) {
      window.open(play.href, '_blank', 'popup,noopener,width=1024,height=760,resizable=yes,scrollbars=yes')
      return
    }
    if (play.hasAttribute('aria-busy')) return
    play.setAttribute('aria-busy', 'true')
    const label = play.querySelector('span')
    label.textContent = '正在打开…'
    status.textContent = ''
    try {
      await openDesktopGame(client, game, play.href)
    } catch (error) {
      status.textContent = '打开' + game.name + '失败。' + error.message
    } finally {
      label.textContent = '打开游戏'
      play.removeAttribute('aria-busy')
    }
  })
  list.append(card)
}

filter('全部')
window.addEventListener('pagehide', () => client?.dispose(), { once: true })
