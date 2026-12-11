import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { Script } from 'node:vm'

test('every library entry has a standalone HTML with inline scripts and attribution', async () => {
  const src = new URL('../src/', import.meta.url)
  const catalog = JSON.parse(await readFile(new URL('catalog.json', src), 'utf8'))
  const expected = catalog.map(game => game.id + '.html').sort()
  assert.deepEqual(await readdir(new URL('games/', src)).then(names => names.sort()), expected)
  for (const name of expected) {
    const html = await readFile(new URL('games/' + name, src), 'utf8')
    assert.match(html, /id="game-notices"/, name)
    for (const [, attributes, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      assert.doesNotMatch(attributes, /\bsrc\s*=/i, name)
      if (!attributes.includes('text/plain')) new Script(code, { filename: name })
    }
  }
})
