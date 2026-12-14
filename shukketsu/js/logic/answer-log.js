import { STATUS_LABEL } from './labels.js';

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const label = (s) => (s ? STATUS_LABEL[s] ?? s : '未回答');

// "1/15(金) 22:10" in Japan time.
function jstWhen(d) {
  const j = new Date(d.getTime() + 9 * 3600 * 1000);
  const mm = String(j.getUTCMinutes()).padStart(2, '0');
  return `${j.getUTCMonth() + 1}/${j.getUTCDate()}(${WEEK[j.getUTCDay()]}) ${j.getUTCHours()}:${mm}`;
}

// One answerLog line for the admin screen.
// dropped: was 参加 and is not any more (the case the admin most wants to notice).
export function logView(entry, nameOf) {
  return {
    when: entry.at ? jstWhen(entry.at) : '送信中',
    name: nameOf(entry.memberId),
    change: `${label(entry.from)} → ${label(entry.to)}`,
    byAdmin: entry.by !== entry.memberId,
    dropped: entry.from === 'join' && entry.to !== 'join',
  };
}
