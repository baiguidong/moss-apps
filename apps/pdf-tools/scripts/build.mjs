import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { bundleNativeDependencies } from '@moss/local-tasks/build'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(path.join(root, 'package.json'))
const dist = path.join(root, 'dist')

function copyDirectory(source, destination) {
  fs.cpSync(source, destination, { recursive: true, dereference: true })
}

function packageRoot(name) {
  return path.dirname(require.resolve(`${name}/package.json`))
}

async function bundle(entry, outfile, format, external = [], plugins = []) {
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format,
    minify: true,
    sourcemap: false,
    external,
    plugins,
    ...(format === 'esm' ? {
      // Tesseract's Node worker still uses CommonJS built-in imports after
      // bundling. Provide a real Node require for those imports in ESM.
      banner: { js: "import { createRequire as __createRequire } from 'node:module'; import { dirname as __dirnameFn } from 'node:path'; import { fileURLToPath as __fileURLToPath } from 'node:url'; const __dirname = __dirnameFn(__fileURLToPath(import.meta.url)); const require = __createRequire(import.meta.url);" },
    } : {}),
    outfile,
    logLevel: 'info',
  })
}

function tesseractLstmCorePlugin() {
  return {
    name: 'tesseract-lstm-core',
    setup(build) {
      build.onLoad({ filter: /getCore\.js$/ }, args => {
        return {
          contents: fs.readFileSync(args.path, 'utf8').replaceAll(
            '[OEM.DEFAULT, OEM.LSTM_ONLY].includes(oem)',
            'oem === true || [OEM.DEFAULT, OEM.LSTM_ONLY].includes(oem)',
          ),
          loader: 'js',
        }
      })
    },
  }
}

function pruneTesseractCore() {
  const root = path.join(dist, 'backend/node_modules/tesseract.js-core')
  const keep = new Set([
    'index.js', 'package.json', 'LICENSE', 'README.md',
    'tesseract-core-lstm.js', 'tesseract-core-lstm.wasm', 'tesseract-core-lstm.wasm.js',
    'tesseract-core-simd-lstm.js', 'tesseract-core-simd-lstm.wasm', 'tesseract-core-simd-lstm.wasm.js',
  ])
  for (const entry of fs.readdirSync(root)) if (!keep.has(entry)) fs.rmSync(path.join(root, entry), { recursive: true, force: true })
}

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(path.join(dist, 'backend'), { recursive: true })

const external = ['@napi-rs/canvas', 'tesseract.js-core']
const plugins = [tesseractLstmCorePlugin()]
await bundle(path.join(root, 'node_modules/tesseract.js/src/worker-script/node/index.js'), path.join(dist, 'backend/tesseract-worker.cjs'), 'cjs', ['tesseract.js-core'], plugins)
await bundle(path.join(root, 'src/backend/main.mjs'), path.join(dist, 'backend/main.mjs'), 'esm', external, plugins)
await bundle(path.join(root, 'src/backend/worker.mjs'), path.join(dist, 'backend/worker.mjs'), 'esm', external, plugins)
await bundle(path.join(root, 'src/backend/cli.mjs'), path.join(dist, 'backend/cli.mjs'), 'esm')

await bundleNativeDependencies(root, external)
pruneTesseractCore()

const pdfjs = packageRoot('pdfjs-dist')
const pdfData = path.join(dist, 'backend/pdf-data')
for (const name of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) copyDirectory(path.join(pdfjs, name), path.join(pdfData, name))
// PDF.js starts a local worker from this sibling path in Node. The minified
// worker is self-contained, so no source map or the rest of the PDF.js tree is
// needed in the package.
fs.copyFileSync(path.join(pdfjs, 'legacy/build/pdf.worker.min.mjs'), path.join(dist, 'backend/pdf.worker.mjs'))

const ocrData = path.join(dist, 'backend/ocr-data')
for (const language of ['eng', 'chi_sim']) {
  const source = packageRoot(`@tesseract.js-data/${language}`)
  const destination = path.join(ocrData, language, '4.0.0_best_int')
  fs.mkdirSync(destination, { recursive: true })
  fs.copyFileSync(path.join(source, '4.0.0_best_int', `${language}.traineddata.gz`), path.join(destination, `${language}.traineddata.gz`))
}
