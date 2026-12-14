import { DIVISION_LABEL, TYPE_LABEL, STATUSES, STATUS_LABEL, eventDivisions } from './labels.js';
import { formatDay } from './dates.js';

const byDateStart = (a, b) => a.date.localeCompare(b.date) || (a.start || '').localeCompare(b.start || '');

// ■1/21(木) 20:00〜 有明 THEONE 練習【合同】 ／ 備考
function eventLine(e, withNote) {
  const joint = eventDivisions(e).length > 1 ? '【合同】' : '';
  const note = withNote && e.note ? ` ／ ${e.note}` : '';
  const what = [e.place, TYPE_LABEL[e.type] ?? e.type].filter(Boolean).join(' ');
  return `■${formatDay(e.date)}${e.start ? ` ${e.start}〜` : ''} ${what}${joint}${note}`;
}

// LINE reminder text for upcoming events with pending answers, or null.
export function reminderText(division, events, members, answers, today, url) {
  const inDiv = members.filter((m) => (m.divisions || []).includes(division));
  const upcoming = events
    .filter((e) => eventDivisions(e).includes(division) && e.date >= today)
    .sort(byDateStart);
  const blocks = [];
  for (const e of upcoming) {
    const ans = (answers && answers[e.id]) || {};
    const none = inDiv.filter((m) => !ans[m.id]).map((m) => m.nickname);
    const und = inDiv.filter((m) => ans[m.id] === 'undecided').map((m) => m.nickname);
    if (!none.length && !und.length) continue;
    const lines = [eventLine(e, false)];
    if (none.length) lines.push(`未回答：${none.join('、')}`);
    if (und.length) lines.push(`未定：${und.join('、')}`);
    blocks.push(lines.join('\n'));
  }
  if (!blocks.length) return null;
  return [`【${DIVISION_LABEL[division]}】出欠の回答お願いします！`, ...blocks, `回答はこちら → ${url}`].join('\n');
}

// Order of the groups in the share text.
const SHARE_ORDER = ['join', 'dayof', 'undecided', 'absent'];

// LINE text of who is coming to the given events (this division's people only), or null.
// Every event gets 参加(n); the other groups only when someone is in them.
export function shareText(division, events, members, answers, url) {
  const inDiv = members.filter((m) => (m.divisions || []).includes(division));
  const list = events.filter((e) => eventDivisions(e).includes(division)).sort(byDateStart);
  if (!list.length) return null;
  const blocks = list.map((e) => {
    const ans = (answers && answers[e.id]) || {};
    const lines = [eventLine(e, true)];
    for (const s of SHARE_ORDER) {
      const names = inDiv.filter((m) => ans[m.id] === s).map((m) => m.nickname);
      if (s === 'join' || names.length) lines.push(`${STATUS_LABEL[s]}(${names.length})${names.length ? `：${names.join('、')}` : ''}`);
    }
    const none = inDiv.filter((m) => !STATUSES.includes(ans[m.id])).map((m) => m.nickname);
    if (none.length) lines.push(`未回答(${none.length})：${none.join('、')}`);
    return lines.join('\n');
  });
  return [`【${DIVISION_LABEL[division]}】出欠状況`, blocks.join('\n\n'), '', `回答はこちら → ${url}`].join('\n');
}
