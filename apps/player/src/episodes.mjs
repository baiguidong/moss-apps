export function parseEpisode(filename, folder = '', parent = '') {
  const name = filename.replace(/\.[^.]+$/, '')
  const match = /(?:s(\d{1,3})[ ._-]*e|(?:第\s*(\d{1,3})\s*季\s*)?第\s*|(?:^|[\s._-])ep[ ._-]*)(\d{1,4})(?:\s*集)?(?!\d)/i.exec(name)
  if (!match || (match[0].includes('第') && !match[0].endsWith('集'))) return
  const seasonFolder = /^(?:season[ ._-]*|s|第\s*)(\d+)(?:\s*季)?$/i.exec(folder)
  const season = Number(match[1] ?? match[2] ?? seasonFolder?.[1] ?? 1)
  const number = Number(match[3])
  const title = name.slice(0,match.index).replace(/[._\s-]+$/g,'').trim() || (seasonFolder ? parent : folder) || folder
  if (!title) return
  return { key:title.normalize('NFKC').toLowerCase().replace(/[ ._-]+/g,''), title, season, number }
}

export function seriesQueue(item, videos) {
  if (!item?.episode) return []
  return videos.filter(v => v.episode?.key === item.episode.key &&
    v.sources.some(source => item.sources.includes(source)))
    .sort((a,b) => a.episode.season-b.episode.season || a.episode.number-b.episode.number || a.name.localeCompare(b.name))
}
