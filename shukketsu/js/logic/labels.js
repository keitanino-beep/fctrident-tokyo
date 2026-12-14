export const DIVISIONS = ['sosaichi', 'soccer', 'student'];
export const DIVISION_LABEL = { sosaichi: 'ソサイチ', soccer: 'サッカー', student: '学生' };
export const TYPE_LABEL = { match: '試合', practice: '練習', other: 'その他' };
export const STATUSES = ['join', 'absent', 'undecided', 'dayof'];
export const STATUS_LABEL = { join: '参加', absent: '不参加', undecided: '未定', dayof: '当日判断' };

// Divisions of an event, in DIVISIONS order. Events since 2026-12-15 have `divisions`
// (one or more); older ones have a single `division`.
export function eventDivisions(e) {
  const list = Array.isArray(e?.divisions) ? e.divisions : e?.division ? [e.division] : [];
  return DIVISIONS.filter((d) => list.includes(d));
}
