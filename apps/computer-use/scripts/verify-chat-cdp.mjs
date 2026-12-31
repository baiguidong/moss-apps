// Opt-in: sends real model requests and operates the system Calculator.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const option = key => process.argv.find(v => v.startsWith('--' + key + '='))?.slice(key.length + 3);
if (!process.argv.includes('--real-model') || !option('core') || !option('port') || !option('output')) {
  throw Error('Pass --real-model --core=PATH --port=PORT --output=PATH to use the configured text model and the system Calculator.');
}
const core = path.resolve(option('core')), ui = path.join(core, 'ui');
const require = createRequire(path.join(ui, 'package.json'));
const { chromium } = require('playwright-core');
const output = path.resolve(option('output'));
const home = path.resolve(option('home') || path.join(os.homedir(), '.moss'));
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const version = (await read(path.join(home, 'apps/moss.computer-use/current.json'))).version;
const settings = await read(path.join(home, 'settings.json'));
const model = option('model') || settings.models.text.model;
const port = Number(option('port'));
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const turns = [];
let browser, page, sessionId, started;

async function transcript() {
  const sessions = path.join(home, 'sessions');
  const rows = [];
  if (!sessionId) {
    sessionId = await page.evaluate(async ({ title, started }) => (await window.agentDesktop.listSessions())
      .find(x => x.title === title && x.createdAt >= started)?.id, { title: turns[0].prompt, started });
  }
  if (!sessionId) return [];
  const engine = path.join(sessions, sessionId, 'runtime/engine');
  for (const file of await fs.readdir(engine).catch(() => [])) {
    if (!file.endsWith('.jsonl')) continue;
    const data = await fs.readFile(path.join(engine, file), 'utf8');
    for (const line of data.split('\n')) {
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch { /* Incomplete append. */ }
    }
  }
  return rows;
}

const clean = value => String(value ?? '').replace(/[\u200e\u200f,\s，]/g, '').replaceAll('*', '×');
async function runTurn(prompt, expression, answer) {
  const composer = page.locator('textarea:visible').first();
  assert.equal(await composer.inputValue(), '', 'Refusing to replace a draft');
  if (sessionId) {
    const pane = page.locator('[class*="@container/chat-pane"]').last();
    assert.ok((await pane.innerText()).includes(turns.at(-1).prompt), 'Chat switched before follow-up');
  }
  await composer.fill(prompt);
  const send = page.getByRole('button', { name: '发送', exact: true });
  await send.waitFor();
  const start = Date.now();
  started ??= start;
  const turn = { prompt, calls: [], passed: false, textChars: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0 };
  turns.push(turn);
  await send.click();
  const seen = new Set(), responses = new Set();
  let last, final, firstAction, lastAction, screen = [], image;
  while (Date.now() - start < 180000) {
    await delay(100);
    for (const row of await transcript()) {
      const time = Date.parse(row.timestamp) - start;
      if (time < 0 || !row.message || seen.has(row.uuid)) continue;
      seen.add(row.uuid);
      const blocks = row.message.content;
      if (!Array.isArray(blocks)) continue;
      const { usage, id } = row.message;
      if (usage && row.type === 'assistant' && !responses.has(id) && blocks.some(b => b.type === 'tool_use' || b.type === 'text')) {
        responses.add(id);
        turn.inputTokens += usage.input_tokens || 0;
        turn.cachedTokens += usage.cache_read_input_tokens || 0;
        turn.outputTokens += usage.output_tokens || 0;
      }
      for (const block of blocks) {
        if (block.type === 'tool_use') {
          const request = block.input?.request;
          last = { tool: block.name, action: request?.action || block.name, at: time };
          turn.calls.push(last);
          console.log('+' + time, last.action);
        }
        if (block.type === 'tool_result' && last) {
          last.until = time;
          if (block.is_error) last.error = true;
          const action = ['click_sequence', 'continue_clicks', 'click', 'batch', 'type_text', 'press_key'].includes(last.action);
          if (action && !last.error) { firstAction ??= last.at; lastAction = time; screen = []; image = undefined; delete turn.displayMs; }
          if (!Array.isArray(block.content)) continue;
          for (const part of block.content) {
            if (part.type === 'image' && lastAction) image = part.source;
            if (part.type !== 'text') continue;
            turn.textChars += part.text.length;
            let state;
            try { state = JSON.parse(part.text); } catch { continue; }
            if (state.moss) last.elapsed = state.moss.elapsed_ms;
            if (state.clicked) last.clicked = state.clicked;
            if (state.stopped_at) last.stopped = [state.stopped_at, state.reason];
            if (lastAction && state.snapshot_id) {
              screen = (state.observations || []).map(x => typeof x === 'string' ? x : x.value ?? x.label);
              if (state.tree) screen.push(...state.tree.split('\n'));
              for (const x of state.elements || []) if (x.value != null) screen.push(x.value);
              const matching = [expression, answer].every(value => screen.some(line => clean(line) === clean(value)));
              if (matching) {
                turn.displayMs ??= time;
                turn.imageDimensions = state.image;
                turn.pixelInputBlocked = state.screenshot_frame_valid === false;
              }
            }
          }
        }
        if (row.type === 'assistant' && block.type === 'text') {
          final = block.text;
          turn.model = row.message.model;
          turn.replyMs = time;
        }
      }
    }
    if (final && await send.isVisible()) break;
  }
  turn.finishedMs = Date.now() - start;
  turn.actionsMs = lastAction && lastAction - firstAction;
  turn.reply = final?.slice(0, 240);
  if (image?.data) {
    const file = 'calculator-' + turns.length + (image.media_type === 'image/jpeg' ? '.jpg' : '.png');
    await fs.writeFile(path.join(output, file), Buffer.from(image.data, 'base64'));
    turn.screenshot = file;
  }
  const reply = page.locator('[class*="@container/chat-pane"]').last();
  if (await reply.isVisible()) await reply.screenshot({ path: path.join(output, 'chat-' + turns.length + '.png'), scale: 'css' });
  const delivered = turn.calls.flatMap(call => call.clicked || []);
  const expectedDigits = expression.replace(/\D/g, '');
  const digitLabels = delivered.filter(name => /^\d$/.test(name));
  turn.passed = Boolean(turn.model === model && turn.displayMs && image?.data && clean(final).includes(answer)
    && turn.calls.every(c => ['ToolSearch', 'computer_use'].includes(c.tool))
    && (!digitLabels.length || digitLabels.join('') === expectedDigits)
    && delivered.length === expression.length + 2 && !turn.calls.some(c => c.error || c.stopped));
  console.log(JSON.stringify(turn));
  assert.ok(turn.passed, 'Missing real action, screen evidence, matching model or answer');
}

try {
  await fs.mkdir(output, { recursive: true });
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
  for (const candidate of browser.contexts().flatMap(c => c.pages())) {
    if (candidate.url().includes('moss-self-test')) continue;
    if (await candidate.evaluate(() => Boolean(window.agentDesktop?.listSessions))) {
      page = candidate;
      break;
    }
  }
  assert.ok(page, 'Connect to the normal desktop window');
  page.setDefaultTimeout(30000);
  assert.ok(await page.evaluate(async () => !(await window.agentDesktop.listSessions()).some(s => s.busy || s.running)
    && !document.querySelector('[role="dialog"]') && !document.querySelector('textarea')?.value),
  'Desktop is busy or has an unsent draft');
  await page.getByRole('button', { name: '新会话', exact: true }).click();
  const composer = page.locator('textarea:visible').first();
  await composer.waitFor();
  assert.equal(await composer.inputValue(), '', 'Refusing to replace an existing draft');
  console.log('Moss', version, model, settings.effortLevel, 'CDP ready');
  await runTurn('使用电脑操控，打开计算器，计算 123*238等于多少', '123×238', '29274');
  if (!process.argv.includes('--single')) {
    await runTurn('计算 345*234', '345×234', '80730');
    await runTurn('计算 2345*12345', '2345×12345', '28949025');
    assert.ok(turns.slice(1).every(t => t.calls.length === 1 && t.calls[0].action === 'continue_clicks'),
      'Each follow-up should complete in one call');
  }
} finally {
  await fs.writeFile(path.join(output, 'timings.json'), JSON.stringify({ version,
    platform: process.platform, model, effort: settings.effortLevel, turns }, null, 2) + '\n');
  await browser?.close();
}
