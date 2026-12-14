import { DIVISION_LABEL, TYPE_LABEL, eventDivisions } from './labels.js';
import { formatDay } from './dates.js';

// LINE reminder text for upcoming events with pending answers, or null.
export function reminderText(division, events, members, answers, today, url) {
  const inDiv = members.filter((m) => (m.divisions || []).includes(division));
  const upcoming = events
    .filter((e) => eventDivisions(e).includes(division) && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start || '').localeCompare(b.start || ''));
  const blocks = [];
  for (const e of upcoming) {
    const ans = (answers && answers[e.id]) || {};
    const none = inDiv.filter((m) => !ans[m.id]).map((m) => m.nickname);
    const und = inDiv.filter((m) => ans[m.id] === 'undecided').map((m) => m.nickname);
    if (!none.length && !und.length) continue;
    const lines = [`■${formatDay(e.date)} ${e.place} ${TYPE_LABEL[e.type]}`];
    if (none.length) lines.push(`未回答：${none.join('、')}`);
    if (und.length) lines.push(`未定：${und.join('、')}`);
    blocks.push(lines.join('\n'));
  }
  if (!blocks.length) return null;
  return [`【${DIVISION_LABEL[division]}】出欠の回答お願いします！`, ...blocks, `回答はこちら → ${url}`].join('\n');
}
