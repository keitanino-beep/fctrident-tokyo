const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const JST_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
});

// Today's date in Japan time as YYYY-MM-DD.
export function todayJST(now = new Date()) {
  const p = Object.fromEntries(JST_FMT.formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// '2026-12-19' -> '12/19(土)'
export function formatDay(date) {
  const [y, m, d] = date.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${m}/${d}(${WEEK[wd]})`;
}

// The instant the next day starts in JST (answers close then).
export function answerDeadline(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1, 0, 0, 0) - 9 * 3600 * 1000);
}

// '2027-01' -> '2027年1月'
export function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return `${y}年${m}月`;
}

export function yearOf(date) {
  return Number(date.slice(0, 4));
}
