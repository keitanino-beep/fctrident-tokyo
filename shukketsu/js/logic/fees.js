import { FEE_KEYS, feeDivision, feeLabel } from './fee-items.js';
import { monthLabel } from './dates.js';

const yen = (n) => `${Number(n).toLocaleString('ja-JP')}円`;

export function buildCharges(amounts, members) {
  const out = {};
  for (const m of members) {
    const items = {};
    for (const d of FEE_KEYS) {
      if ((m.divisions || []).includes(feeDivision(d)) && typeof amounts[d] === 'number') items[d] = { amount: amounts[d], paid: false, paidAt: null };
    }
    if (Object.keys(items).length) out[m.id] = { memberId: m.id, items };
  }
  return out;
}

export function unpaidText(month, charges, members) {
  const lines = [];
  for (const m of members) {
    const c = charges[m.id];
    if (!c) continue;
    for (const d of FEE_KEYS) {
      const it = c.items[d];
      if (it && it.amount > 0 && !it.paid) lines.push(`・${m.nickname} ${feeLabel(d)} ${yen(it.amount)}`);
    }
  }
  if (!lines.length) return null;
  return [`【${monthLabel(month)} 会費】未払いの方`, ...lines, 'よろしくお願いします！'].join('\n');
}

export function myFees(chargesByMonth) {
  const rows = Object.keys(chargesByMonth).map((month) => {
    const items = FEE_KEYS.filter((d) => chargesByMonth[month].items[d] && chargesByMonth[month].items[d].amount > 0)
      .map((d) => ({ division: d, amount: chargesByMonth[month].items[d].amount, paid: !!chargesByMonth[month].items[d].paid }));
    const due = items.filter((i) => !i.paid).reduce((n, i) => n + i.amount, 0);
    return { month, items, due, unpaid: items.some((i) => !i.paid) };
  }).filter((r) => r.items.length);
  const desc = (a, b) => b.month.localeCompare(a.month);
  return [...rows.filter((r) => r.unpaid).sort(desc), ...rows.filter((r) => !r.unpaid).sort(desc)];
}
