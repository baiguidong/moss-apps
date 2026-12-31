import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module'

function smallerImage(item, state) {
  if (item.mimeType !== 'image/png' || !process.versions.electron) return item
  try {
    const { nativeImage } = createRequire(import.meta.url)('electron')
    const bytes = Buffer.from(item.data, 'base64')
    const image = nativeImage.createFromBuffer(bytes)
    const size = image.getSize()
    if (size.width !== state.screenshot_width || size.height !== state.screenshot_height) return item
    const jpeg = image.toJPEG(82)
    if (jpeg.length && jpeg.length < bytes.length) return { ...item, mimeType: 'image/jpeg', data: jpeg.toString('base64') }
  } catch { /* Preserve the original image if this host has no encoder. */ }
  return item
}

function controlLine(row) {
  const { element_index, depth, role, label, value, actions, enabled, selected, focused, min, max } = row
  const text = v => String(v).replace(/[\r\n]+/g, ' ')
  const words = [element_index, role]
  if (label) words.push(text(label))
  if (value != null && value !== label) words.push('=' + text(value))
  if (min != null || max != null) words.push('[' + (min ?? '') + '..' + (max ?? '') + ']')
  if (actions?.length) words.push(actions.join(','))
  if (enabled === false) words.push('disabled')
  if (selected) words.push('selected')
  if (focused) words.push('focused')
  return ' '.repeat(Math.max(0, Math.min(depth || 0, 40))) + words.join(' ')
}

function shortState(state, baseline) {
  const { snapshot_id, window_id, elements_complete, degraded_reason, screenshot_frame_valid, elements } = state
  const observations = state.observations?.map(row => ({
    role: row.role, label: row.label, value: row.value !== row.label ? row.value : undefined,
    parent_index: row.parent_index,
  }))
  const header = { snapshot_id, window_id: window_id == null ? undefined : String(window_id), observations, elements_complete, degraded_reason,
    moss: state.moss, app: state.app, screenshot_source: state.screenshot_source,
    truncated: state.truncated || undefined, degraded: state.degraded || undefined,
    image: state.screenshot_width ? [state.screenshot_width, state.screenshot_height] : undefined,
    screenshot_frame_valid: screenshot_frame_valid === false ? false : undefined }
  const encode = (rows, delta) => JSON.stringify({ ...header, delta, tree: rows.map(controlLine).join('\n') })
  const full = encode(elements)
  if (!baseline?.aliases) return full
  const old = new Map(baseline.elements.map(row => [row.element_index, row]))
  const changed = elements.filter(row => {
    const prior = old.get(row.element_index)
    old.delete(row.element_index)
    return !prior || controlLine(prior) !== controlLine(row) || prior.parent_index !== row.parent_index
  })
  const delta = encode(changed, { from: baseline.id, removed: [...old.keys()] })
  return delta.length < full.length ? delta : full
}

// Compare the full driver rows before compacting the model-facing response.
// The original tree stays local for validation of single-use tokens.
function compactState(state, baseline) {
  const old = new Map(baseline.elements.map(row => [row.element_index, row]))
  const tokens = {}, elements = []
  for (const row of state.elements) {
    const index = row.element_index
    const prior = old.get(index)
    old.delete(index)
    if (prior && isDeepStrictEqual({ ...prior, element_token: row.element_token }, row)) {
      tokens[index] = row.element_token
    } else elements.push(row)
  }
  const delta = { from: baseline.id, removed: [...old.keys()], tokens }
  const compact = JSON.stringify({ ...state, elements, delta })
  const full = JSON.stringify(state)
  return compact.length < full.length ? compact : full
}

function duplicatesState(text, state) {
  if (text && text === state.summary) return true
  if (typeof state.tree_markdown === 'string' && text.trim() === state.tree_markdown.trim()) return true
  try {
    const parsed = JSON.parse(text)
    const { moss, ...driverState } = state
    return isDeepStrictEqual(parsed, state) || isDeepStrictEqual(parsed, driverState)
  } catch { return false }
}

export function normalizeResult(data) {
  const state = data.structuredContent;
  const content = [];
  const compact = !!data.snapshot?.aliases
  if (state) {
    const { tree_markdown, ...structured } = state;
    const hasElements = Array.isArray(state.elements) && state.elements.length > 0;
    const text = compact ? shortState(state, data.baseline)
      : data.baseline && hasElements && !data.baseline.aliases ? compactState(structured, data.baseline)
      : JSON.stringify(hasElements ? structured : state)
    content.push({ type: 'text', text });
  }
  for (const item of data.content || []) {
    if (compact && item.type === 'text' && !data.isError && (
      /^window_id=\d+ pid=\d+ (?:size=\d+x\d+ )?elements=\d+ (?:walk_ms=\d+ )?snapshot_id=s[\da-f]+(?: ui_tree_revision=\d+)?(?: capture_id=capture_[\da-f_]+)?\n\n\(tree is in structuredContent\.elements; pass tree_format "markdown" for the compact text rendering\)$/.test(item.text)
      || /^Invalidated snapshots s[\da-f]+: their element_tokens are stale\.$/.test(item.text)
    )) continue
    if (compact && item.type === 'image') content.push(smallerImage(item, state))
    else if (item.type === 'image' || !state || data.isError || !duplicatesState(item.text, state)) content.push(item);
  }
  if (data.observation) content.push(...normalizeResult(data.observation).content)
  return { format: 'moss.tool-result/v1', content, ...(data.isError ? { isError: true } : {}) };
}
