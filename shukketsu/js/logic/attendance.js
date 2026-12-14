// Attendance rates and ranking. Pure, no Firebase.
import { DIVISIONS, eventDivisions } from './labels.js';

const rateOf = (joined, total) => (total === 0 ? null : joined / total);

// Past events of `division` since the member joined it. Returns {counted, joined} id lists.
function divisionEvents(member, division, events, answers, today) {
  const since = member.divisionsSince && member.divisionsSince[division];
  const counted = [];
  const joined = [];
  for (const e of events) {
    if (!eventDivisions(e).includes(division)) continue;
    if (!(e.date < today)) continue;
    if (since && e.date < since) continue;
    counted.push(e.id);
    if (answers && answers[e.id] && answers[e.id][member.id] === 'join') joined.push(e.id);
  }
  return { counted, joined };
}

function divisionCount(member, division, events, answers, today) {
  const { counted, joined } = divisionEvents(member, division, events, answers, today);
  return { joined: joined.length, total: counted.length, rate: rateOf(joined.length, counted.length) };
}

// byDivision: per division. all: every counted event once (a joint event is not counted twice).
export function attendanceFor(member, events, answers, today) {
  const byDivision = {};
  const counted = new Set();
  const joined = new Set();
  for (const d of DIVISIONS) {
    if (!(member.divisions || []).includes(d)) continue;
    const r = divisionEvents(member, d, events, answers, today);
    byDivision[d] = { joined: r.joined.length, total: r.counted.length, rate: rateOf(r.joined.length, r.counted.length) };
    r.counted.forEach((id) => counted.add(id));
    r.joined.forEach((id) => joined.add(id));
  }
  return { byDivision, all: { joined: joined.size, total: counted.size, rate: rateOf(joined.size, counted.size) } };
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
