import { test, expect } from 'bun:test'
import { normalizeResult } from './result.mjs'
test('compact observations keep display-only text visible without inventing clickable tokens', () => {
  const state = { snapshot_id: 's00000001', elements: [{ role: 'AXButton', label: '2', element_index: 0 }],
    observations: [{ role: 'AXStaticText', label: '345×623', value: '345×623', parent_index: 1, frame: { x: 5 } },
      { role: 'AXStaticText', value: '214,935', parent_index: 2 }] }
  const data = normalizeResult({ snapshot: { aliases: new Map() }, structuredContent: state })
  expect(JSON.parse(data.content[0].text).observations).toEqual([
    { role: 'AXStaticText', label: '345×623', parent_index: 1 }, { role: 'AXStaticText', value: '214,935', parent_index: 2 },
  ])
})
test('compact tree preserves validity warnings and suppresses only redundant messages', () => {
  const result = normalizeResult({
    snapshot: { aliases: new Map([['2','s00000001:2']]) },
    structuredContent: { elements_complete: false, screenshot_frame_valid: false, elements: [
      { element_index: 2, role: 'AXButton', label: 'Increment', enabled: false, selected: true },
    ] },
    content: [{ type: 'text', text: 'Invalidated snapshots s00000000: their element_tokens are stale.' },
      { type: 'text', text: 'Warning: target window moved' }],
  })
  expect(JSON.parse(result.content[0].text)).toEqual({
    elements_complete: false, screenshot_frame_valid: false, tree: '2 AXButton Increment disabled selected',
  })
  expect(result.content[1].text).toBe('Warning: target window moved')
})
test('compact mode removes 0.88 metadata echoes but keeps warnings', () => {
  const line = 'window_id=123 pid=44 size=230x408 elements=46 walk_ms=22 snapshot_id=s00000001 ui_tree_revision=123 capture_id=capture_abc_001\n\n(tree is in structuredContent.elements; pass tree_format "markdown" for the compact text rendering)'
  const result = normalizeResult({ snapshot: { aliases: new Map() }, structuredContent: { elements: [], window_id: 123 },
    content: [{ type: 'text', text: line }, { type: 'text', text: line + '\nWarning' }] })
  expect(result.content).toHaveLength(2)
  expect(JSON.parse(result.content[0].text).window_id).toBe('123')
  expect(result.content[1].text).toContain('Warning')
})
test('compact changes report removal and new values without repeating unchanged controls', () => {
  const rows = Array.from({ length: 8 }, (_, element_index) => ({ element_index, role: 'AXButton', label: 'Control '+element_index }))
  const baseline = { id: 's00000001', aliases: new Map(), elements: rows }
  const elements = rows.slice(0, 7).map((e,i) => i === 2 ? { ...e, value: 0 } : e)
  const out = normalizeResult({ snapshot: { aliases: new Map() }, baseline, structuredContent: { elements } })
  expect(JSON.parse(out.content[0].text)).toEqual({
    delta: { from: baseline.id, removed: [7] }, tree: '2 AXButton Control 2 =0',
  })
})
test('detailed changes include regenerated tokens and preserve the full local tree', () => {
  const row = { element_index: 0, role: 'AXButton', label: 'A button', element_token: 's00000001:0', enabled: true, parent_index: 1 }
  const elements = [{ ...row, element_token: 's00000002:0' }]
  const out = normalizeResult({ baseline: { id: 's00000001', elements: [row] }, structuredContent: { elements } })
  expect(JSON.parse(out.content[0].text).delta.tokens['0']).toBe('s00000002:0')
  expect(elements[0].label).toBe('A button')
})
test('keeps action evidence before a deduplicated post-action snapshot and image', () => {
  const state = { snapshot_id: 's00000002', elements: [{ role: 'AXButton' }] }
  const image = { type: 'image', mimeType: 'image/png', data: 'base64' }
  const result = normalizeResult({ structuredContent: { effect: 'unverifiable' }, content: [],
    observation: { structuredContent: state, content: [{ type: 'text', text: JSON.stringify(state) }, image] } })
  expect(result.content).toEqual([{ type: 'text', text: '{"effect":"unverifiable"}' },
    { type: 'text', text: JSON.stringify(state) }, image])
})
test('preserves structured AX hierarchy and image blocks without duplicate Markdown', () => {
  const element = { element_token:'s00000001:1',role:'AXSlider',enabled:false,min:0,max:100,parent_index:1,depth:2,selected:false }
  const state = { elements:[element],snapshot_id:'s00000001',tree_markdown:'- slider',truncated:true,elements_complete:false }
  const result = normalizeResult({ structuredContent:state,content:[{type:'text',text:JSON.stringify(state)},{type:'text',text:'- slider'},{type:'text',text:'Extra context'},{type:'image',mimeType:'image/png',data:'base64'}] })
  expect(result.format).toBe('moss.tool-result/v1')
  expect(result.content).toHaveLength(3)
  expect(JSON.parse(result.content[0].text)).toEqual({ elements:[element],snapshot_id:'s00000001',truncated:true,elements_complete:false })
  expect(result.content[2]).toEqual({type:'image',mimeType:'image/png',data:'base64'})
})
test('retains AX-only fallbacks and error evidence', () => {
  const state = { elements:[],tree_markdown:'- fallback',effect:'unverifiable' }
  const result = normalizeResult({structuredContent:state,content:[{type:'text',text:'- fallback'}]})
  expect(result.content).toHaveLength(1)
  expect(JSON.parse(result.content[0].text)).toEqual(state)
  const error = normalizeResult({isError:true,structuredContent:{effect:'refused'},content:[{type:'text',text:'Observe again'}]})
  expect(error.isError).toBe(true)
  expect(error.content[1].text).toBe('Observe again')
})
