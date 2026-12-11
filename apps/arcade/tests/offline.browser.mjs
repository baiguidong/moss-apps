import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const gallery = new URL('../dist/ui/index.html', import.meta.url)
const catalog = JSON.parse(await readFile(new URL('../src/catalog.json', import.meta.url)))
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})

try {
  const context = await browser.newContext({ offline: true, viewport: { width: 1024, height: 760 } })
  const failures = []
  const allowed = new Set([gallery.href])
  context.on('request', request => {
    const url = request.url()
    if (!allowed.has(url) && !url.startsWith('data:') && !url.startsWith('blob:')) {
      failures.push('Unexpected resource: ' + url.slice(0, 200))
    }
  })
  context.on('page', page => page.on('pageerror', error => failures.push(page.url() + ': ' + error.message)))

  const library = await context.newPage()
  await library.goto(gallery.href)
  assert.equal(await library.locator('.play').count(), catalog.length)
  for (const category of new Set(catalog.map(game => game.category))) {
    await library.getByRole('button', { name: category, exact: true }).click()
    assert.equal(await library.locator('article:visible').count(), catalog.filter(game => game.category === category).length)
  }
  await library.getByRole('button', { name: '全部', exact: true }).click()

  for (const game of catalog) {
    const url = new URL('games/' + game.id + '.html', gallery).href
    allowed.add(url)
    const opened = context.waitForEvent('page')
    await library.getByRole('link', { name: '在独立窗口打开' + game.name, exact: true }).click()
    const page = await opened
    try {
      await page.waitForURL(url)
      assert.equal(await page.evaluate(() => window.opener), null)
      assert.equal(library.url(), gallery.href)
      if (await page.locator('#puzzlecanvas').count()) {
        await page.waitForFunction(() => typeof get_save_file === 'function')
        assert.ok(await page.locator('#undo').isDisabled())
        if (game.id === 'fifteen') {
          const board = page.locator('#puzzlecanvas')
          for (const key of ['ArrowRight', 'ArrowLeft']) {
            await board.press(key)
            if (await page.locator('#undo').isEnabled()) break
          }
          await page.locator('#undo').click()
          assert.ok(await page.locator('#redo').isEnabled())
        }
        await page.locator('#new').click()
      } else if (game.id === '2048') {
        await page.locator('.tile').first().waitFor()
        const initial = await page.evaluate(() => localStorage.getItem('gameState'))
        for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) {
          await page.keyboard.press(key)
        }
        assert.notEqual(await page.evaluate(() => localStorage.getItem('gameState')), initial)
      } else if (game.id === 'hexgl') {
        await page.locator('#start').click()
        await page.locator('#step-2').click()
        await page.waitForFunction(() => window.hexGL?.components?.shipControls?.active)
        await page.keyboard.down('ArrowUp')
        await page.waitForFunction(() => hexGL.components.shipControls.speed > 0)
        await page.keyboard.up('ArrowUp')
      } else if (game.id === 'frogger') {
        // The frog sprite and the road background are separate images upstream.
        // Both must render when this HTML is the only file in the window.
        await page.waitForFunction(() => {
          const canvas = document.querySelector('#background-canvas')
          const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
          return data.some((value, index) => index % 4 !== 3 && value > 40)
        })
      } else if (game.id === 'chess') {
        const rows = page.locator('.p4wn-board tr')
        await rows.nth(6).locator('td').nth(4).click()
        await rows.nth(4).locator('td').nth(4).click()
        await page.waitForFunction(() => game.board_state.moveno >= 2)
      } else if (game.id === 'solitaire') {
        await page.waitForSelector('#stock .card')
        await page.locator('#stock').click()
        await page.waitForSelector('#waste .card')
      } else if (game.id === 'proxx') {
        await page.getByRole('button', { name: 'Start' }).click()
        const grid = page.getByRole('grid', { name: 'The game grid' })
        const hiddenCells = grid.getByRole('button', { name: 'hidden', exact: true })
        await hiddenCells.first().waitFor({ state: 'attached' })
        const before = await hiddenCells.count()
        await hiddenCells.first().press('Enter')
        await page.waitForFunction(before => document.querySelectorAll('[role="gridcell"] button[aria-label="hidden"]').length < before, before)
      }
      console.log('OK', game.name)
    } finally {
      await page.close()
      allowed.delete(url)
    }
  }
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
}
