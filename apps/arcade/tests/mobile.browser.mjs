import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium, webkit, devices } from '@playwright/test'

const ui = new URL('../dist/ui/', import.meta.url)
const games = JSON.parse(await readFile(new URL('../src/catalog.json', import.meta.url)))
const failures = []
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname
  if (pathname === '/') {
    res.setHeader('Content-Type', 'text/html')
    res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{margin:0}iframe{width:100vw;height:100dvh;border:0;display:block}</style><iframe title="Moss" sandbox="allow-scripts allow-forms allow-modals" src="/index.html"></iframe>')
    return
  }
  if (pathname !== '/index.html' && !games.some(game => pathname === '/games/' + game.id + '.html')) {
    res.writeHead(404).end()
    return
  }
  // The web host serves App HTML from an opaque origin and prepends its bridge.
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': '*',
    'Content-Security-Policy': "sandbox allow-scripts allow-forms allow-modals; frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
  })
  const bridge = '<script>window.mossApp={storage:{getItem:k=>null,setItem:()=>{}},host:{request:()=>{throw Error("unexpected file preview")}}}</script>'
  res.end(bridge + await readFile(new URL(pathname.slice(1), ui), 'utf8'))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const useWebKit = process.env.MOBILE_ENGINE === 'webkit'
const browser = useWebKit ? await webkit.launch() : await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: false,
})

async function play(game, child, hub) {
  const button = name => hub.getByRole('button', { name, exact: true })
  const board = child.locator('#puzzlecanvas')
  if (await board.count()) {
    await child.waitForFunction(() => typeof get_save_file === 'function')
    await child.locator('#new').tap()
    if (game.id === 'solo') {
      const box = await board.boundingBox()
      for (let i = 0; i < 81 && await child.locator('#undo').isDisabled(); i++) {
        await board.tap({position:{x:box.width*((i%9+1)/10),y:box.height*((Math.floor(i/9)+1)/10)}})
        await button('1').tap()
      }
      assert.ok(await child.locator('#undo').isEnabled())
    }
  } else if (game.id === 'pacman') {
    await child.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (text === 'SCORE') window.drewMazeScore = true
        return draw.call(this, text, ...args)
      }
    })
    await button('开始 / 暂停').tap()
    await child.waitForFunction(() => window.drewMazeScore)
  } else if (game.id === 'tetris') {
    const board = child.locator('#canvas')
    assert.ok((await board.boundingBox()).width > 150)
    await button('开始').tap()
    await child.locator('#start').waitFor({state:'hidden'})
    await button('旋转').tap()
  } else if (game.id === 'proxx') {
    await child.getByRole('button', {name:'Start'}).tap()
    const hidden = child.getByRole('grid').getByRole('button',{name:'hidden',exact:true})
    await hidden.first().waitFor({state:'attached'})
    const count = await hidden.count()
    await hidden.first().tap({ force:true })
    await child.waitForFunction(n => document.querySelectorAll('[role="gridcell"] button[aria-label="hidden"]').length < n, count)
  } else if (game.id === 'frogger') {
    await child.waitForFunction(() => Frogger.Character?.getTop() > 0)
    const top = await child.evaluate(() => Frogger.Character.getTop())
    await button('↑').tap()
    await child.waitForFunction(y => Frogger.Character.getTop() !== y, top)
  } else if (game.id === 'solitaire') {
    await child.locator('#stock .card').first().waitFor()
    await child.locator('#stock').tap()
    await child.locator('#waste .card').first().waitFor()
  } else if (game.id === 'chess') {
    const rows = child.locator('.p4wn-board tr')
    await rows.nth(6).locator('td').nth(4).tap()
    await rows.nth(4).locator('td').nth(4).tap()
    await child.waitForFunction(() => game.board_state.moveno >= 2)
  } else if (game.id === 'mines') {
    await child.locator('#minesFlagMode').tap()
    await child.locator('.mcell').first().tap()
    assert.equal(await child.locator('.mcell.flag').count(), 1)
  } else if (game.id === 'breakout') {
    await child.locator('#breakoutCv').tap()
    await child.waitForFunction(() => BRK.started)
  } else if (game.id === 'gomoku') {
    await child.locator('#gomokuCv').tap()
    await child.waitForFunction(() => GMK.history.length >= 1)
  } else if (game.id === 'pong') {
    await button('单人').tap()
    await child.waitForFunction(() => pong.playing)
  } else if (game.id === 'invaders') {
    await button('开始 / 发射').tap()
    await child.waitForFunction(() => game.currentState() instanceof LevelIntroState)
  } else if (game.id === 'clumsy') {
    await child.waitForFunction(() => me.state.isCurrent(me.state.MENU))
    await child.locator('canvas').tap()
    await child.waitForFunction(() => me.state.isCurrent(me.state.PLAY))
  } else if (game.id === 'snake') {
    await child.getByText('Play Game',{exact:true}).tap()
    await child.locator('#snake-gamepad button').first().tap()
  } else if (game.id === 'hexgl') {
    await child.locator('#start').tap()
    await child.locator('#step-2').tap()
    await child.waitForFunction(() => window.hexGL?.components?.shipControls?.active, null, {timeout:30000})
  } else if (game.id === '2048') {
    await child.locator('.tile').first().waitFor()
  } else {
    await child.locator('canvas').first().waitFor()
  }
}

try {
  const context = await browser.newContext({...devices[useWebKit?'iPhone 13':'Pixel 7'], viewport:{width:390,height:780}})
  context.setDefaultTimeout(6000)
  const page = await context.newPage()
  page.on('pageerror', error => failures.push(error.message))
  page.on('dialog', async dialog => { failures.push(dialog.message()); await dialog.dismiss() })
  context.on('page', () => failures.push('unexpected new window'))
  await page.goto('http://127.0.0.1:' + server.address().port)
  const hub = page.frameLocator('iframe[title=Moss]')
  for (const game of games) {
    try {
      const category = hub.getByRole('button',{name:game.category,exact:true})
      await category.tap()
      const link = hub.getByRole('link', {name:'打开'+game.name,exact:true})
      await link.tap()
      await hub.locator('#loading').waitFor({state:'hidden'})
      const element = await hub.locator('#stage iframe').elementHandle()
      const child = await element.contentFrame()
      await play(game, child, hub)
      assert.ok(await child.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow')
      if (game.id === '2048') {
        await page.setViewportSize({width:780,height:390})
        await hub.getByRole('button',{name:'返回游戏库',exact:false}).waitFor()
        await page.evaluate(() => history.back())
        await link.waitFor()
        await page.setViewportSize({width:390,height:780})
      } else await hub.locator('#back').tap()
      await link.waitFor()
      assert.equal(await category.getAttribute('aria-pressed'), 'true')
      assert.equal(await hub.locator('#stage iframe').count(), 0)
      console.log('OK', game.name)
    } catch (error) {
      failures.push(game.name + ': ' + error.message)
      console.error('FAIL', failures.at(-1))
      if (await hub.locator('#back').isVisible()) await hub.locator('#back').tap()
    }
  }
  await hub.getByRole('button', { name: '全部', exact: true }).tap()
  const launch = hub.getByRole('link', { name: '打开2048', exact: true })
  await page.route('**/games/2048.html', route => route.fulfill({
    status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, body: 'unavailable',
  }), { times: 1 })
  await launch.tap()
  await hub.getByRole('button', { name: '重试' }).tap()
  const tile = hub.frameLocator('#stage iframe').locator('.tile').first()
  await tile.waitFor()
  await tile.evaluate(() => localStorage.setItem('bestScore', '12345'))
  await hub.locator('#back').tap()
  await launch.tap()
  await tile.waitFor()
  assert.equal(await tile.evaluate(() => localStorage.getItem('bestScore')), '12345')
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
  server.close()
}
