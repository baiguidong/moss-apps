import { isDeepStrictEqual } from 'node:util';

// A fresh token is usable only if it still describes the originally selected
// control. Do not remap by name alone or carry coordinates between frames.
function resolveTarget(elements, original) {
  if (!original?.label?.trim() || !original.role || original.enabled === false) return;
  const matches = elements.filter(row => row.label === original.label && row.role === original.role);
  if (matches.length !== 1) return;
  const current = matches[0];
  const stable = ({ element_token, screenshot_frame, ...rest }) => rest;
  if (isDeepStrictEqual(stable(current), stable(original))) return current.element_token;
}

export function windowSetChanged(before, after) {
  return !isDeepStrictEqual(before, after);
}

// Cua 0.35.4 can report a late window change only in its action summary.
const changeNotice = /(?:^|\n)(?:\u{1FA9F}|\u{1F500}) (?:Action (?:opened new window\(s\)|caused a different app to become frontmost)|After the previous action returned, (?:it opened new window\(s\)|a different app became frontmost))/u;
function windowChange(state, content) {
  if (changeNotice.test(state.summary)) return state.summary;
  const notice = content?.find(c => c.type === 'text' && changeNotice.test(c.text));
  if (notice) return notice.text;
  if (state.new_windows?.length || state.earlier_new_windows?.length) return '检测到新窗口，已停止批量操作。';
  if (state.foreground_changed || state.earlier_foreground_changed) return '前台应用发生变化，已停止批量操作。';
}

function interrupted(state) {
  return state.error || state.escalation
    || ['failed', 'refused', 'partial', 'suspected_noop'].includes(state.effect?.status ?? state.effect)
    || ['failed', 'refused', 'partial'].includes(state.delivery?.status ?? state.delivery);
}

export async function runBatch(input, initial, execute) {
  if (!Array.isArray(input.steps) || input.steps.length < 2 || input.steps.length > 5) throw new Error('批量操作需要 2 至 5 步。');
  if (!initial?.elements || initial.id !== input.snapshot_id || Date.now() - initial.time > 60_000) {
    throw new Error('批量操作需要有效且未截断的当前窗口快照。');
  }
  const originals = input.steps.map(step => {
    if (!['click', 'type_text', 'set_value'].includes(step.action)) throw new Error('不支持的批量动作。');
    const token = initial.aliases?.get(step.element_token) ?? step.element_token;
    const original = initial.elements.find(row => row.element_token === token);
    if (!resolveTarget(initial.elements, original)) throw new Error('批量操作的目标控件缺失、不可用或名称不唯一。');
    return original;
  });
  const results = [];
  let snapshot = initial;
  let observation;
  const stop = (step, reason) => ({
    isError: true, content: [], structuredContent: { results, stopped_at: step, reason, retry: '重新观察后再决定下一步，请勿重放整个批次。' },
  });
  for (const [index, step] of input.steps.entries()) {
    const token = snapshot?.elements && resolveTarget(snapshot.elements, originals[index]);
    if (!token) return stop(index + 1, '控件已变化或窗口快照不完整。');
    const last = index === input.steps.length - 1;
    const request = { action: step.action, text: step.text, value: step.value,
      app: index === 0 ? input.app : snapshot.bundleId, window_id: input.window_id,
      snapshot_id: snapshot.id, element_token: token, observe_after: last && input.observe_after === 'full' ? 'full' : 'ax' };
    try {
      const result = await execute(request);
      const state = result.structuredContent || {};
      const { summary, ...evidence } = state;
      const notice = windowChange(state, result.content)
        || (result.observation && windowSetChanged(snapshot.visibleWindows, result.observation.snapshot?.visibleWindows)
          ? '应用可见窗口已变化，已停止批量操作。' : undefined);
      const halt = result.isError || !result.observation || notice || interrupted(state);
      const record = { ...(initial.compact && state.effect && !halt ? evidence : state),
        action: step.action };
      const previous = results.at(-1);
      if (initial.compact && previous && isDeepStrictEqual(previous.result, record)) previous.steps.push(index + 1);
      else results.push({ steps: [index + 1], result: record });
      observation = result.observation;
      if (halt) {
        return stop(index + 1, notice || result.content?.find(c => c.type === 'text')?.text || state.summary || '动作或回读异常，已停止批量操作。');
      }
      snapshot = observation.snapshot;
    } catch (error) {
      if (/timeout|closed|connection/i.test(error.message)) throw error;
      return stop(index + 1, error.message);
    }
  }
  if (input.observe_after === 'diff' && observation.snapshot?.elements && Date.now() - initial.time <= 60_000) {
    observation.baseline = initial;
  }
  return { content: [], structuredContent: { results }, observation };
}
