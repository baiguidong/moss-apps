import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'

function inside(root, file) {
  const relative = path.relative(root, file)
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

export async function copyOutput(source, destination) {
  const { dir, name, ext } = path.parse(destination)
  for (let n = 0; n < 10000; n++) {
    const target = path.join(dir, name + (n ? ' (' + n + ')' : '') + ext)
    try {
      await fs.copyFile(source, target, constants.COPYFILE_EXCL)
      return target
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw new Error('目标目录同名文件过多')
}

export async function deliverOutputs({ workspace, directory, files, outputPath, signal }) {
  if (!workspace || !files.length) return []
  const root = await fs.realpath(workspace)
  const job = await fs.realpath(directory)
  const requested = outputPath ? path.resolve(root, outputPath) : root
  if (!inside(root, requested)) throw new Error('交付路径必须位于会话工作区内')
  const folder = await fs.stat(requested).then(stat => stat.isDirectory(), error => {
    if (error.code === 'ENOENT') return false
    throw error
  })
  const parent = await fs.realpath(folder ? requested : path.dirname(requested))
  if (!inside(root, parent)) throw new Error('交付目录超出会话工作区')
  const outputs = []
  for (const [index, file] of files.entries()) {
    const source = await fs.realpath(file.path)
    if (!inside(job, source) || !(await fs.stat(source)).isFile()) throw new Error('交付文件不属于当前任务')
    const name = !folder && index === 0 ? path.basename(requested) : path.basename(file.name || source)
    if (!name || name === '.' || name === '..' || /[\\/:\x00-\x1f]/.test(name)) throw new Error('交付文件名无效')
    outputs.push({ source, destination: path.join(parent, name) })
  }
  const saved = []
  try {
    for (const { source, destination } of outputs) {
      signal?.throwIfAborted()
      saved.push(await copyOutput(source, destination))
    }
    signal?.throwIfAborted()
    return saved
  } catch (error) {
    await Promise.allSettled(saved.map(file => fs.unlink(file)))
    throw error
  }
}
