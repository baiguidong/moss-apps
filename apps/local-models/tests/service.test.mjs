import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { downloadFile } from '../src/backend/download.mjs'
import { models } from '../src/backend/catalog.mjs'
import { ModelService } from '../src/backend/service.mjs'

const fixture = Buffer.from('a pinned model file')
const file = {
  name: 'model.bin', bytes: fixture.length, url: 'https://example.test/model',
  sha256: createHash('sha256').update(fixture).digest('hex'),
}

async function temporary(testContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'moss-local-model-test-'))
  testContext.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('the catalog pins the full vision pairs and the requested Whisper variants', () => {
  assert.deepEqual(models.filter(item => item.family === 'vision').map(item => item.files.length), [2, 2, 2])
  assert.ok(models.some(item => item.id === 'whisper-small'))
  assert.ok(models.some(item => item.id === 'whisper-large-v3-turbo'))
  for (const model of models) for (const item of model.files) {
    assert.match(item.sha256, /^[0-9a-f]{64}$/)
    if (model.family === 'speech') assert.match(item.url, /^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\//)
    if (model.family === 'speech') assert.match(item.urls[1], /^https:\/\/hf-mirror\.com\/ggerganov\/whisper\.cpp\//)
  }
})

test('a partial download is resumed and published only after its digest matches', async t => {
  const destination = path.join(await temporary(t), 'model.bin')
  await writeFile(destination + '.part', fixture.subarray(0, 3))
  await downloadFile(file, destination, {
    signal: new AbortController().signal,
    request(_url, options) {
      assert.equal(options.headers.Range, 'bytes=3-')
      return new Response(fixture.subarray(3), {
        status: 206, headers: { 'content-range': `bytes 3-${fixture.length - 1}/${fixture.length}` },
      })
    },
  })
  assert.deepEqual(await readFile(destination), fixture)
  await assert.rejects(readFile(destination + '.part'), { code: 'ENOENT' })
})

test('a corrupt transfer is removed and never appears ready', async t => {
  const destination = path.join(await temporary(t), 'model.bin')
  await assert.rejects(downloadFile(file, destination, {
    signal: new AbortController().signal,
    request: () => new Response(Buffer.alloc(file.bytes)),
  }), /校验失败/)
  await assert.rejects(readFile(destination), { code: 'ENOENT' })
  await assert.rejects(readFile(destination + '.part'), { code: 'ENOENT' })
})

test('a Whisper mirror is used when the official source is unreachable', async t => {
  const destination = path.join(await temporary(t), 'model.bin')
  const item = { ...file, urls: ['https://official.test/model', 'https://mirror.test/model'] }
  const requested = []
  await downloadFile(item, destination, {
    signal: new AbortController().signal,
    request: async url => {
      requested.push(url)
      if (url.startsWith('https://official')) throw new TypeError('fetch failed')
      return new Response(fixture)
    },
  })
  assert.deepEqual(requested, item.urls)
  assert.deepEqual(await readFile(destination), fixture)
})

test('Whisper and Qwen run independently and switching stops the previous model', async t => {
  const root = await temporary(t)
  const vision = {
    id: 'vision', name: 'Vision', family: 'vision',
    files: [file, { ...file, name: 'mmproj.gguf' }],
  }
  const first = { id: 'speech1', name: 'Speech 1', family: 'speech', files: [file] }
  const second = { ...first, id: 'speech2' }
  const processes = []
  const service = new ModelService(root, '/engines', {
    catalog: [vision, first, second],
    request: async url => Response.json(url.endsWith('/v1/models')
      ? { data: [{ id: vision.id }] } : { status: 'ok' }),
    startProcess(program, args, options) {
      assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1')
      const child = new EventEmitter()
      child.kill = () => queueMicrotask(() => child.emit('close', 0))
      processes.push({ program, args, options, child })
      return child
    },
  })
  await service.initialize()
  t.after(() => service.close())
  await assert.rejects(service.change('enable', first.id), /请先下载/)
  for (const model of [vision, first, second]) {
    await mkdir(service.directory(model), { recursive: true })
    for (const item of model.files) await writeFile(path.join(service.directory(model), item.name), fixture)
  }
  const started = async model => {
    await service.change('enable', model.id)
    for (let i = 0; i < 50; i++) {
      if ((await service.status()).models.some(row => row.id === model.id && row.phase === 'running')) return
      await delay(20)
    }
    assert.fail('Service did not become ready')
  }
  await started(vision)
  assert.equal(processes[0].args[processes[0].args.indexOf('--ctx-size') + 1], '8192')
  await assert.rejects(service.updateContextSize(32768), /请先停用视觉模型/)
  await service.change('disable', vision.id)
  await service.updateContextSize(32768)
  assert.equal((await service.status()).contextSize, 32768)
  await service.updateSettings({ language: 'zh', autoListen: true })
  assert.equal((await service.status()).language, 'zh')
  assert.equal((await service.status()).autoListen, true)
  await started(vision)
  assert.equal(processes.at(-1).args[processes.at(-1).args.indexOf('--ctx-size') + 1], '32768')
  await started(first)
  const previous = service.connection(first.id)
  assert.match(previous.inferenceUrl, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}\/inference$/)
  assert.ok(!previous.inferenceUrl.includes(service.connection(vision.id).apiKey))
  await assert.rejects(service.change('remove', first.id), /请先停用/)
  await started(second)
  assert.throws(() => service.connection(first.id), /尚未就绪/)
  assert.equal(service.connection(second.id).inferenceUrl, previous.inferenceUrl)
  assert.equal(service.connection(vision.id).apiKey, processes[0].options.env.LLAMA_API_KEY)
  await service.close()
  assert.ok((await service.status()).models.every(row => row.phase === 'idle'))
})

test('Opensky enables both model services while keeping their switches independent after shutdown', async t => {
  const root = await temporary(t)
  const vision = { id: 'vision', name: 'Vision', family: 'vision', files: [file, { ...file, name: 'mmproj.gguf' }] }
  const speech = { id: 'speech', name: 'Speech', family: 'speech', files: [file] }
  const processes = []
  const service = new ModelService(root, '/engines', {
    catalog: [vision, speech],
    request: async url => Response.json(url.endsWith('/v1/models') ? { data: [{ id: vision.id }] } : { status: 'ok' }),
    startProcess(_program, args) {
      const child = new EventEmitter()
      child.kill = () => queueMicrotask(() => child.emit('close', 0))
      processes.push({ args, child })
      return child
    },
  })
  await service.initialize()
  t.after(() => service.close())
  for (const model of [vision, speech]) {
    await mkdir(service.directory(model), { recursive: true })
    for (const item of model.files) await writeFile(path.join(service.directory(model), item.name), fixture)
  }
  await service.updateSettings({ openSky: true })
  assert.equal((await service.status()).openSky.enabled, true)
  assert.equal((await service.status()).openSky.ready, true)
  assert.equal(JSON.parse(await readFile(path.join(root, 'settings.json'))).openSky, true)
  await assert.rejects(service.change('disable', speech.id), /请先关闭 Opensky/)
  await service.updateSettings({ openSky: false })
  assert.equal((await service.status()).openSky.enabled, false)
  assert.equal((await service.status()).models.filter(model => model.phase === 'running').length, 2)
  await service.updateSettings({ contextSize: 8192, openSky: true })
  assert.equal((await service.updateSettings({ language: 'zh' })).openSky.ready, true)
  await service.updateSettings({ contextSize: 8192, openSky: false })
  await assert.rejects(service.command('private transcript'), /请先开启/)
  const log = await readFile(service.logFile, 'utf8')
  assert.match(log, /opensky.command.error/)
  assert.doesNotMatch(log, /private transcript/)
  assert.ok(!log.includes(service.key))
  await service.change('disable', speech.id)
  assert.equal((await service.status()).models.find(model => model.id === speech.id).phase, 'idle')
  assert.equal(processes.length, 2)
})
