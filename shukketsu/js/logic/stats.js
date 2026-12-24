const strip = (s) => String(s ?? '').replace(/[\s\u3000]+/g, '');

export function statTotals(games = [], legacy = []) {
  const out = {};
  const slot = (y, d) => ((out[y] ??= {})[d] ??= { goals: 0, assists: 0, taninoAwards: 0 });
  for (const g of games) {
    const s = slot(g.year, g.division);
    s.goals += g.goals || 0;
    s.assists += g.assists || 0;
    s.taninoAwards += g.taninoAwards || 0;
  }
  for (const l of legacy) slot(l.year, l.division).goals += l.goals || 0;
  return out;
}

export function parseScorers(s) {
  if (!s || !String(s).trim()) return [];
  const res = [];
  for (const part of String(s).split('、')) {
    const t = part.replace(/\u3000/g, ' ').replace(/\s*[（(][^（()）]*[）)]\s*$/, '').trim();
    if (!t || t.startsWith('ほか')) continue;
    const m = t.match(/^(.*?)\s*([0-9０-９]+)$/);
    if (m && m[1].trim()) {
      const goals = parseInt(m[2].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)), 10);
      res.push({ name: m[1].trim(), goals });
    } else {
      res.push({ name: t, goals: 1 });
    }
  }
  return res;
}

// By the member's real name, else the nickname. Never by number: numbers change every season.
export function matchScorer(name, members) {
  const key = strip(name);
  const linked = members.filter((x) => strip(x.name) === key);
  if (linked.length) return linked.length === 1 ? linked[0].id : null;
  const hits = members.filter((x) => strip(x.nickname) === key);
  return hits.length === 1 ? hits[0].id : null;
}

// Division a member's game stats go to: the first event division the member is in,
// else the event's first division.
export function gameDivision(eventDivs, memberDivs) {
  return eventDivs.find((d) => (memberDivs || []).includes(d)) ?? eventDivs[0];
}
