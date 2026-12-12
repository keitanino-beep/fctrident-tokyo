// Attendance rates and ranking. Pure, no Firebase.
import { DIVISIONS } from './labels.js';

const rateOf = (joined, total) => (total === 0 ? null : joined / total);

function divisionCount(member, division, events, answers, today) {
  const since = member.divisionsSince && member.divisionsSince[division];
  let joined = 0;
  let total = 0;
  for (const e of events) {
    if (e.division !== division) continue;
    if (!(e.date < today)) continue;
    if (since && e.date < since) continue;
    total++;
    if (answers && answers[e.id] && answers[e.id][member.id] === 'join') joined++;
  }
  return { joined, total, rate: rateOf(joined, total) };
}

export function attendanceFor(member, events, answers, today) {
  const byDivision = {};
  let joined = 0;
  let total = 0;
  for (const d of DIVISIONS) {
    if (!(member.divisions || []).includes(d)) continue;
    const c = divisionCount(member, d, events, answers, today);
    byDivision[d] = c;
    joined += c.joined;
    total += c.total;
  }
  return { byDivision, all: { joined, total, rate: rateOf(joined, total) } };
}

export function ranking(division, members, events, answers, today) {
  const rows = members
    .filter((m) => (m.divisions || []).includes(division))
    .map((m) => {
      const c = divisionCount(m, division, events, answers, today);
      return { memberId: m.id, nickname: m.nickname, joined: c.joined, total: c.total, rate: c.rate };
    });
  rows.sort((a, b) => {
    if ((a.rate === null) !== (b.rate === null)) return a.rate === null ? 1 : -1;
    if (a.rate !== b.rate) return b.rate - a.rate;
    if (a.joined !== b.joined) return b.joined - a.joined;
    return a.nickname < b.nickname ? -1 : a.nickname > b.nickname ? 1 : 0;
  });
  return rows;
}
