import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const src = new URL('src/', root)
const dest = new URL('dist/ui/', root)
const catalog = JSON.parse(await readFile(new URL('catalog.json', src), 'utf8'))
const embeddedGame = await readFile(new URL('embedded-game.js', src), 'utf8')
await mkdir(new URL('games/', dest), { recursive: true })
for (const game of catalog) {
  const path = 'games/' + game.id + '.html'
  const html = await readFile(new URL(path, src), 'utf8')
  const file = html.replace(/<meta charset="utf-8"\s*\/?>/i, meta => meta + '<script>' + embeddedGame + '</script>')
  game.digest = createHash('sha256').update(file).digest('hex')
  await writeFile(new URL(path, dest), file)
}
const build = await Bun.build({
  entrypoints: [fileURLToPath(new URL('library.mjs', src))],
  target: 'browser', format: 'iife',
})
if (!build.success) throw new AggregateError(build.logs, 'Failed to build the game library')
const styles = await readFile(new URL('library.css', src), 'utf8')
const js = await build.outputs[0].text()
const template = await readFile(new URL('index.html', src), 'utf8')
const index = template.replace('/* library styles */', () => styles)
  .replace('<script>/* library script */</script>', () =>
    '<script type="application/json" id="catalog">' + JSON.stringify(catalog).replaceAll('<', '\\u003c') + '</script>\n<script>' + js + '</script>')
await writeFile(new URL('index.html', dest), index)
const files = new Set(catalog.map(game => game.id + '.html'))
const gamesDir = new URL('games/', dest)
for (const entry of await readdir(gamesDir, { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith('.html') && !files.has(entry.name)) {
    await rm(new URL(entry.name, gamesDir))
  }
}
