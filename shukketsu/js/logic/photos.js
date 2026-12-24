// Which gallery photos show a member. The index has the shirt numbers seen in each photo.
// Numbers change between seasons, so a season listed in index.rosters ({year: {division:
// [{num, name}]}}) is matched by the member's real name (member.name, chosen by the admin):
// shirt number -> name that season -> member. A division without a list in such a season
// matches nobody. Other seasons are matched by the member's current number.
const strip = s => String(s ?? '').replace(/[\s\u3000]+/g, '');

function wornNumber(member, photo, rosters) {
  const season = rosters?.[String(photo.date ?? '').slice(0, 4)];
  if (!season) return member.numbers?.[photo.division];
  const name = strip(member.name);
  if (!name) return null;
  return (season[photo.division] || []).find(p => strip(p.name) === name)?.num;
}

export function photosFor(member, index, fixes) {
  const added = new Set(fixes?.added || []);
  const removed = new Set(fixes?.removed || []);
  const out = [];
  for (const p of index?.photos || []) {
    if (removed.has(p.path)) continue;
    const n = wornNumber(member, p, index.rosters);
    const hit = n != null && (p.numbers || []).includes(n);
    if (hit || added.has(p.path)) out.push({ path: p.path, thumb: p.thumb, date: p.date });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// Names the admin can choose for a member (every season's list, no duplicates).
export function rosterNames(rosters) {
  return [...new Set(Object.values(rosters || {}).flatMap(s => Object.values(s).flat()).map(p => p.name))];
}
