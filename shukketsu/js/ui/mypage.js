// マイページ: next events (answer select), my attendance, fees, stats, photos.
// Only my own private data is read (stats/charges/photoFixes of my memberId).
import { getMyAnswers, getMyStats, getMyCharges, getMyPhotoFixes, loadPhotoIndex, recheckSession } from '../data.js';
import { DIVISIONS, DIVISION_LABEL, STATUSES, STATUS_LABEL, TYPE_LABEL } from '../logic/labels.js';
import { todayJST, formatDay, monthLabel } from '../logic/dates.js';
import { attendanceFor } from '../logic/attendance.js';
import { myFees } from '../logic/fees.js';
import { feeLabel } from '../logic/fee-items.js';
import { statTotals } from '../logic/stats.js';
import { photosFor } from '../logic/photos.js';
import { esc, divBadge, eventBadges } from './html.js';
import { live, startLive, onLive, isOpen, timeText, saveAnswer, errorLine } from './events.js';

const PAGE = 12;
const yen = n => `${Number(n).toLocaleString('ja-JP')}円`;

// Private data, loaded per member; refreshed each time My Page opens.
const mine = {
  memberId: null,
  answers: null,  // {eventId: status}
  charges: null,  // {month: charge}
  stats: null,    // {games, legacy}
  photos: null,   // [{path, thumb, date}]
  errors: {},     // {section: true}
  shown: PAGE,
  open: null,     // index of the photo shown large
};
let loading = null;

function load(member) {
  if (mine.memberId !== member.id) {
    Object.assign(mine, { memberId: member.id, answers: null, charges: null, stats: null, photos: null, errors: {}, shown: PAGE, open: null, rechecked: false });
  }
  if (loading) return;
  const id = member.id;
  const part = (key, p) => p.then(v => {
    if (mine.memberId !== id) return;
    mine[key] = v;
    delete mine.errors[key];
  }, e => {
    console.warn(e);
    if (mine.memberId !== id) return;
    mine.errors[key] = true;
    // deleted member: the session check signs out (only once, so a denied read can't loop)
    if (e?.code === 'permission-denied' && !mine.rechecked) { mine.rechecked = true; recheckSession(); }
  }).finally(paint);
  loading = Promise.allSettled([
    part('answers', getMyAnswers(id)),
    part('charges', getMyCharges(id)),
    part('stats', getMyStats(id)),
    part('photos', Promise.all([loadPhotoIndex(), getMyPhotoFixes(id)]).then(([index, fixes]) => photosFor(member, index, fixes))),
  ]).finally(() => { loading = null; });
}

const wait = key => mine.errors[key]
  ? '<p class="muted">読みこめませんでした</p>'
  : '<p class="muted">読みこみ中…</p>';

// ---------------- sections ----------------
function nextSection(me, today) {
  if (!live.events) return `<section class="card"><h2>次の予定</h2><p class="muted">${live.error ? '読みこめませんでした' : '読みこみ中…'}</p></section>`;
  const next = live.events.filter(e => e.date >= today).slice(0, 3);
  const rows = next.map(e => {
    const st = live.answers[e.id]?.[me.id];
    const open = isOpen(e, today);
    const select = open
      ? `<select data-ev="${esc(e.id)}" aria-label="あなたの回答">
          ${st ? '' : '<option value="" selected>未回答</option>'}
          ${STATUSES.map(s => `<option value="${s}" ${s === st ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}
        </select>`
      : `<b>${st ? STATUS_LABEL[st] : '未回答'}</b>`;
    return `<li class="next">
      <div>${eventBadges(e)} ${esc(TYPE_LABEL[e.type] ?? e.type ?? '')} ${esc(formatDay(e.date))}${timeText(e)} ${esc(e.place ?? '')}</div>
      <label class="you">あなた：${select}</label>
      ${errorLine(e)}
    </li>`;
  });
  return `<section class="card"><h2>次の予定</h2>
    ${rows.length ? `<ul class="plain">${rows.join('')}</ul>` : '<p class="muted">これからの予定はありません</p>'}
    <button type="button" class="link" data-go="events">予定をすべて見る</button>
  </section>`;
}

function attendanceSection(me, today) {
  let body;
  if (!live.events || !mine.answers) body = live.events ? wait('answers') : '<p class="muted">読みこみ中…</p>';
  else {
    const answers = {};
    for (const [eid, st] of Object.entries(mine.answers)) answers[eid] = { [me.id]: st };
    const a = attendanceFor(me, live.events, answers, today);
    body = `<ul class="plain rates">${DIVISIONS.filter(d => a.byDivision[d]).map(d => {
      const c = a.byDivision[d];
      const v = c.total === 0 ? '—' : `${Math.round(c.rate * 100)}%（${c.joined}/${c.total}）`;
      return `<li>${divBadge(d)} <b>${v}</b></li>`;
    }).join('')}</ul>
    <p class="muted small">終わった予定のうち「参加」の割合です</p>`;
  }
  return `<section class="card"><h2>出席率</h2>${body}</section>`;
}

function feesSection() {
  let body;
  if (!mine.charges) body = wait('charges');
  else {
    const rows = myFees(mine.charges);
    body = rows.length
      ? `<ul class="plain fees">${rows.map(r => `<li class="${r.unpaid ? 'unpaid' : ''}">
          <span class="month">${esc(monthLabel(r.month))}</span>
          ${r.items.map(i => `<span class="fee ${i.paid ? 'paid' : 'unpaid'}">${esc(feeLabel(i.division))} ${yen(i.amount)} ${
            i.paid ? '<span class="ok">✓ 支払いずみ</span>' : '<b class="ng">未払い</b>'}</span>`).join('')}
          ${r.due ? `<span class="fee-due">まだの合計 <b>${yen(r.due)}</b></span>` : ''}
        </li>`).join('')}</ul>`
      : '<p class="muted">まだありません</p>';
  }
  return `<section class="card"><h2>会費・頭金</h2>${body}</section>`;
}

function statsSection(today) {
  let body;
  if (!mine.stats) body = wait('stats');
  else {
    const totals = statTotals(mine.stats.games, mine.stats.legacy);
    const thisYear = Number(today.slice(0, 4));
    const years = Object.keys(totals).map(Number).sort((a, b) => (a === thisYear ? -1 : b === thisYear ? 1 : b - a));
    body = years.length
      ? years.map(y => `<h3 class="year">${y}年</h3><ul class="plain">${DIVISIONS.filter(d => totals[y][d]).map(d => {
        const t = totals[y][d];
        return `<li>${divBadge(d)} 得点 ${t.goals} ／ アシスト ${t.assists} ／ 谷野賞 ${t.taninoAwards}</li>`;
      }).join('')}</ul>`).join('')
      : '<p class="muted">まだ記録がありません</p>';
  }
  return `<section class="card"><h2>個人成績</h2>${body}</section>`;
}

function photosSection() {
  if (!mine.photos) return `<section class="card"><h2>写真</h2>${wait('photos')}</section>`;
  const list = mine.photos;
  const shown = list.slice(0, mine.shown);
  const big = mine.open != null ? list[mine.open] : null;
  return `<section class="card"><h2>写真</h2>
    <p>あなたが写っている写真 <b>${list.length}枚</b></p>
    ${list.length ? `<div class="photos">${shown.map((p, i) =>
      `<button type="button" class="ph" data-ph="${i}" aria-label="${esc(p.date ?? '')} の写真を大きく見る"><img src="../${esc(p.thumb || p.path)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
    ${list.length > shown.length ? '<button type="button" class="btn-sm more" data-act="more">もっと見る</button>' : ''}
  </section>
  ${big ? `<div class="overlay" role="dialog" aria-modal="true" aria-label="写真">
    <img src="../${esc(big.path)}" alt="">
    <div class="overlay-bar">
      <a class="btn dl" download href="../${esc(big.path)}">ダウンロード</a>
      <button type="button" class="btn-sm" data-act="close">とじる</button>
    </div>
  </div>` : ''}`;
}

// ---------------- view ----------------
export function render(state) {
  startLive(state.session.member);
  load(state.session.member);
  return body(state);
}

function body(state) {
  const me = state.session.member;
  const today = todayJST();
  return `<section class="card head">
      <h2>${esc(me.nickname)} のマイページ</h2>
      <p class="divs">${me.divisions.map(divBadge).join(' ')}</p>
    </section>
    ${nextSection(me, today)}
    ${attendanceSection(me, today)}
    ${feesSection()}
    ${statsSection(today)}
    ${photosSection()}`;
}

let view = null;

function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'mypage' || !view.state.session) return;
  view.root.innerHTML = body(view.state);
  wire();
}
onLive(paint);
document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && mine.open != null && view) { mine.open = null; paint(); }
});

function wire() {
  const { root, state } = view;
  const me = state.session.member;
  for (const sel of root.querySelectorAll('select[data-ev]')) {
    sel.addEventListener('change', () => {
      const e = live.events.find(x => x.id === sel.dataset.ev);
      if (e && sel.value) saveAnswer(e, me.id, sel.value);
    });
  }
  root.querySelector('[data-go="events"]')?.addEventListener('click', () => state.setTab('events'));
  root.querySelector('[data-act="more"]')?.addEventListener('click', () => { mine.shown += PAGE * 2; paint(); });
  for (const b of root.querySelectorAll('[data-ph]')) {
    b.addEventListener('click', () => { mine.open = Number(b.dataset.ph); paint(); });
  }
  const ov = root.querySelector('.overlay');
  if (ov) {
    const close = () => { mine.open = null; paint(); };
    ov.querySelector('[data-act="close"]').addEventListener('click', close);
    ov.addEventListener('click', ev => { if (ev.target === ov) close(); });
    ov.querySelector('[data-act="close"]').focus();
  }
}

export function bind(root, state) {
  view = { root, state };
  wire();
}

export function reset() {
  view = null;
  loading = null;
  Object.assign(mine, { memberId: null, answers: null, charges: null, stats: null, photos: null, errors: {}, shown: PAGE, open: null, rechecked: false });
}
