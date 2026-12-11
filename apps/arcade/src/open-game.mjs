// Desktop denies ordinary popups from embedded Apps. Its HTML preview opens an
// isolated BrowserWindow and accepts files in this App's private data directory.
export async function openDesktopGame(client, game, url) {
  const key = 'game-' + game.id + '-' + game.digest
  const preview = path => client.host.request('moss.local-files/v1', 'preview', { path })
  const cached = await client.storage.getItem(key)
  if (cached) {
    try {
      await preview(cached)
      return
    } catch (error) {
      if (error.code !== 'APP_NOT_FOUND') throw error
    }
  }

  const response = await fetch(url)
  if (!response.ok) throw new Error('无法读取随包游戏文件')
  const blob = await response.blob()
  const chunkSize = 192 * 1024
  const transferId = crypto.randomUUID()
  let path
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const chunk = blob.slice(offset, offset + chunkSize)
    const bytes = new Uint8Array(await chunk.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
    }
    const result = await client.host.request('moss.platform/v1', 'file.materialize', {
      fileName: game.id + '.html', transferId, offset,
      dataBase64: btoa(binary),
      complete: offset + chunk.size === blob.size,
    })
    path = result.path
  }
  if (!path) throw new Error('游戏文件未准备完成')
  await client.storage.setItem(key, path)
  await preview(path)
}
