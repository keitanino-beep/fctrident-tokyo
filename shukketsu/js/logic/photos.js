export function photosFor(member, index, fixes) {
  const added = new Set(fixes?.added || []);
  const removed = new Set(fixes?.removed || []);
  const out = [];
  for (const p of index?.photos || []) {
    if (removed.has(p.path)) continue;
    const n = member.numbers?.[p.division];
    const hit = n != null && (p.numbers || []).includes(n);
    if (hit || added.has(p.path)) out.push({ path: p.path, thumb: p.thumb, date: p.date });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
