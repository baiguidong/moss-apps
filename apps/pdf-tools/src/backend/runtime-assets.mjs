import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const runtimeDirectory = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

function packageRoot(name) {
  try { return path.dirname(require.resolve(`${name}/package.json`)) } catch { return null }
}

const bundledPdfRoot = path.join(runtimeDirectory, 'pdf-data')
const sourcePdfRoot = packageRoot('pdfjs-dist')
export const pdfAssetRoot = fs.existsSync(path.join(bundledPdfRoot, 'cmaps')) ? bundledPdfRoot : sourcePdfRoot

const bundledOcrRoot = path.join(runtimeDirectory, 'ocr-data')
export function ocrModelPath(code) {
  const bundled = path.join(bundledOcrRoot, code, '4.0.0_best_int', `${code}.traineddata.gz`)
  if (fs.existsSync(bundled)) return bundled
  const source = packageRoot(`@tesseract.js-data/${code}`)
  if (!source) throw new Error(`缺少 OCR 语言模型：${code}`)
  return path.join(source, '4.0.0_best_int', `${code}.traineddata.gz`)
}

const bundledTesseractWorker = path.join(runtimeDirectory, 'tesseract-worker.cjs')
export const tesseractWorkerPath = fs.existsSync(bundledTesseractWorker) ? bundledTesseractWorker : undefined
