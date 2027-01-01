// 会費 (admin): make a month, see who paid, toggle paid, edit amounts, copy the unpaid list.
import { listFeeMonths, listMembers, watchCharges, createFeeMonth, togglePaid, setChargeItem, UserError, MSG } from '../data.js';
import { DIVISIONS } from '../logic/labels.js';
import { FEE_KEYS, DEPOSIT_KEYS, feeDivision, feeKind, feeLabel } from '../logic/fee-items.js';
import { todayJST, monthLabel } from '../logic/dates.js';
import { unpaidText } from '../logic/fees.js';
import { esc, divBadge, showToast, copyText } from './html.js';

const MAX = 100000;
const yen = n => `${Number(n).toLocaleString('ja-JP')}円`;
const FRESH = { gen: 0, started: false, months: null, members: null, error: null, month: null, charges: null, chargesError: false,
  creating: false, createError: '', actionError: '', editing: null, editError: '', busy: false };
const st = { ...FRESH };
let unsubCharges = null;
let chargesMonth = null;
let view = null;

export function reset() {
  const gen = st.gen + 1;
  unsubCharges?.();
  unsubCharges = null;
  chargesMonth = null;
  Object.assign(st, FRESH, { gen });
  view = null;
}

function loadMonths(select) {
  const gen = st.gen;
  return listFeeMonths().then(ms => {
    if (gen !== st.gen) return;
    st.months = ms;
    st.error = null;
    if (select) st.month = select;
    else if (!ms.some(m => m.month === st.month)) st.month = ms[0]?.month ?? null;
    syncCharges();
    paint();
  }, e => { if (gen !== st.gen) return; console.warn(e); st.error = true; paint(); });
}

function start() {
  if (st.started) return;
  st.started = true;
  const gen = st.gen;
  loadMonths();
  listMembers().then(ms => { if (gen === st.gen) { st.members = ms; paint(); } },
    e => { if (gen !== st.gen) return; console.warn(e); st.error = true; paint(); });
}

// listen to the charges of the chosen month (resubscribe only when the month changes)
function syncCharges() {
  if (chargesMonth === st.month) return;
  unsubCharges?.();
  unsubCharges = null;
  chargesMonth = st.month;
  st.charges = null;
  st.chargesError = false;
  st.editing = null;
  st.actionError = '';
  if (!st.month) return;
  const month = st.month;
  unsubCharges = watchCharges(month, charges => { if (chargesMonth === month) { st.charges = charges; paint(); } },
    e => { if (chargesMonth !== month) return; console.warn(e); st.chargesError = true; paint(); });
}

const nameOf = id => st.members.find(m => m.id === id)?.nickname;

function unpaidCount() {
  let n = 0;
  for (const c of Object.values(st.charges)) for (const d of FEE_KEYS) { const it = c.items?.[d]; if (it && it.amount > 0 && !it.paid) n++; }
  return n;
}

function amountInputs(prefix, values) {
  const group = (title, keys) => `<h4>${title}</h4>${keys.map(d => `<label>${divBadge(feeDivision(d))}
      <input name="${prefix}${d}" inputmode="numeric" autocomplete="off" placeholder="なし" aria-label="${esc(feeLabel(d))}の金額" value="${esc(values[d] ?? '')}"></label>`).join('')}`;
  return group('月会費', DIVISIONS) + group('頭金（ある月だけ）', DEPOSIT_KEYS);
}

function createForm() {
  if (!st.creating) return '';
  return `<form class="ev-form fee-create" data-form="create" novalidate>
    <h3>月を作る</h3>
    <label>月 <input type="month" name="month" value="${esc(todayJST().slice(0, 7))}" required></label>
    <p class="muted small">部門ごとの金額（円）。空らんのところは、なしになります。</p>
    <div class="fee-amounts">${amountInputs('a-', {})}</div>
    <p class="error" role="alert">${esc(st.createError)}</p>
    <div class="btn-row"><button class="btn" type="submit"${st.busy ? ' disabled' : ''}>作る</button>
      <button class="btn-sm" type="button" data-act="cancel-create">やめる</button></div>
  </form>`;
}

function editor(memberId) {
  const c = st.charges[memberId];
  const values = Object.fromEntries(FEE_KEYS.filter(d => c?.items?.[d]).map(d => [d, c.items[d].amount]));
  return `<form class="ev-form fee-edit" data-form="edit" data-member="${esc(memberId)}" novalidate>
    <h3>${esc(nameOf(memberId) ?? '（削除された人）')} の金額</h3>
    <p class="muted small">空らんにすると、その分を外します。</p>
    <div class="fee-amounts">${amountInputs('e-', values)}</div>
    <p class="error" role="alert">${esc(st.editError)}</p>
    <div class="btn-row"><button class="btn" type="submit"${st.busy ? ' disabled' : ''}>保存</button>
      <button class="btn-sm" type="button" data-act="cancel-edit">やめる</button></div>
  </form>`;
}

function memberRow(id) {
  const c = st.charges[id];
  const name = nameOf(id);
  const items = FEE_KEYS.filter(d => c.items?.[d]).map(d => {
    const it = c.items[d];
    return `<button type="button" class="fee-item ${it.paid ? 'paid' : 'unpaid'}" data-toggle="${esc(id)}" data-div="${d}" aria-pressed="${!!it.paid}">
      ${divBadge(feeDivision(d))} ${feeKind(d)} ${esc(yen(it.amount))} <b>${it.paid ? '✓' : '・まだ'}</b></button>`;
  }).join('');
  return `<li class="fee-row">
    <div class="fee-name">${name === undefined ? '<span class="muted">（削除された人）</span>' : esc(name)}</div>
    <div class="fee-items">${items}</div>
    <button type="button" class="btn-sm" data-edit="${esc(id)}" aria-label="金額を直す・足す">＋ 直す</button>
    ${st.editing === id ? editor(id) : ''}
  </li>`;
}

function monthBody() {
  if (st.chargesError) return '<p class="error" role="alert">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p>';
  if (!st.charges || !st.members) return '<p class="muted small">読みこみ中…</p>';
  const cur = st.months.find(m => m.month === st.month);
  const amounts = FEE_KEYS.filter(d => typeof cur?.amounts?.[d] === 'number').map(d => `${feeLabel(d)} ${yen(cur.amounts[d])}`).join(' ／ ');
  const ids = Object.keys(st.charges).sort((a, b) => (nameOf(a) ?? '￿').localeCompare(nameOf(b) ?? '￿', 'ja'));
  const text = unpaidText(st.month, st.charges, st.members);
  const n = unpaidCount();
  const without = st.members.filter(m => !st.charges[m.id]);
  const rows = ids.map(memberRow).join('');
  const addable = without.length
    ? `<div class="add-row"><select name="add-member" aria-label="会費を足す人">
        <option value="">人を足す…</option>${without.map(m => `<option value="${esc(m.id)}">${esc(m.nickname)}</option>`).join('')}</select>
        <button type="button" class="btn-sm" data-act="add-member">足す</button></div>` : '';
  const editNew = st.editing && !st.charges[st.editing] ? editor(st.editing) : '';
  return `<p class="muted">${esc(amounts)}</p>
    ${ids.length ? `<ul class="plain fee-list">${rows}</ul>` : '<p class="muted">この月の会費がついている人はいません</p>'}
    ${editNew}${addable}
    <p class="error" role="alert">${esc(st.actionError)}</p>
    <p><b>未払い ${n}件</b></p>
    ${text === null ? '<p class="muted">未払いの人はいません</p>'
      : `<textarea class="remind-text" readonly aria-label="未払い一覧の文章">${esc(text)}</textarea>
         <button type="button" class="btn" data-act="copy">未払い一覧をコピー</button>`}`;
}

export function render() {
  start();
  const head = '<section class="card admin-fees"><h2>会費・頭金</h2>';
  if (st.error) return `${head}<p class="error" role="alert">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p></section>`;
  if (!st.months) return `${head}<p class="muted small">読みこみ中…</p></section>`;
  const select = st.months.length
    ? `<select name="month-select" aria-label="月">${st.months.map(m => `<option value="${esc(m.month)}"${m.month === st.month ? ' selected' : ''}>${esc(monthLabel(m.month))}</option>`).join('')}</select>`
    : '<span class="muted">まだ月がありません</span>';
  return `${head}<div class="btn-row fee-top">${select}
      <button type="button" class="btn-sm" data-act="open-create">月を作る</button></div>
    ${createForm()}${st.month ? monthBody() : ''}</section>`;
}

// keep what was typed in the forms when the screen is redrawn by a snapshot
function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'a-fees' || !view.state.session) return;
  const typed = {};
  const sameEdit = view.root.querySelector('[data-form="edit"]')?.dataset.member === st.editing;
  for (const i of view.root.querySelectorAll('input[name], select[name="add-member"]')) typed[i.name] = i.value;
  view.root.innerHTML = render();
  for (const i of view.root.querySelectorAll('input[name], select[name="add-member"]')) {
    if (i.name in typed && !(i.name.startsWith('e-') && !sameEdit)) i.value = typed[i.name];
  }
  wire();
}

// '' -> null (no fee); '3000' -> 3000; anything else -> undefined (bad)
function parseAmount(raw) {
  const s = String(raw ?? '').normalize('NFKC').trim().replace(/[,，円]/g, '');
  if (s === '') return null;
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return n <= MAX ? n : undefined;
}

async function submitCreate(form) {
  const month = form.elements.month.value.trim();
  const amounts = {};
  for (const d of FEE_KEYS) {
    const v = parseAmount(form.elements[`a-${d}`].value);
    if (v === undefined) { st.createError = MSG.badAmount; return paint(); }
    if (v !== null) amounts[d] = v;
  }
  st.busy = true; st.createError = ''; paint();
  const gen = st.gen;
  try {
    await createFeeMonth(month, amounts);
    if (gen !== st.gen) return;
    st.creating = false;
    st.busy = false;
    await loadMonths(month);
    showToast(`${monthLabel(month)}の会費を作りました`);
  } catch (e) {
    if (gen !== st.gen) return;
    console.warn(e);
    st.busy = false;
    st.createError = e instanceof UserError ? e.message : MSG.failed;
    paint();
  }
}

async function submitEdit(form) {
  const memberId = form.dataset.member;
  const month = st.month;
  const before = st.charges[memberId]?.items || {};
  const changes = [];
  for (const d of FEE_KEYS) {
    const v = parseAmount(form.elements[`e-${d}`].value);
    if (v === undefined) { st.editError = MSG.badAmount; return paint(); }
    const old = before[d] ? before[d].amount : null;
    if (v !== old) changes.push([d, v]);
  }
  if (!changes.length) { st.editing = null; st.editError = ''; return paint(); }
  st.busy = true; st.editError = ''; paint();
  const gen = st.gen;
  try {
    for (const [d, v] of changes) await setChargeItem(month, memberId, d, v);
    if (gen !== st.gen) return;
    st.busy = false;
    st.editing = null;
    paint();
  } catch (e) {
    if (gen !== st.gen) return;
    console.warn(e);
    st.busy = false;
    st.editError = e instanceof UserError ? e.message : MSG.failed;
    paint();
  }
}

async function toggle(memberId, division) {
  const gen = st.gen;
  st.actionError = '';
  try { await togglePaid(st.month, memberId, division); }
  catch (e) {
    if (gen !== st.gen) return;
    console.warn(e);
    st.actionError = e instanceof UserError ? e.message : MSG.failed;
    paint();
  }
}

async function copyUnpaid(root) {
  const text = root.querySelector('.remind-text')?.value;
  if (!text) return;
  const ok = await copyText(text);
  showToast(ok ? 'コピーしました' : 'コピーできませんでした。文章を長押ししてコピーしてください');
}

function wire() {
  const { root } = view;
  const on = (sel, fn) => { for (const el of root.querySelectorAll(sel)) el.addEventListener('click', () => fn(el)); };
  root.querySelector('[name="month-select"]')?.addEventListener('change', e => {
    st.month = e.target.value; st.editing = null; syncCharges(); paint();
  });
  on('[data-act="open-create"]', () => { st.creating = !st.creating; st.createError = ''; paint(); });
  on('[data-act="cancel-create"]', () => { st.creating = false; st.createError = ''; paint(); });
  on('[data-act="cancel-edit"]', () => { st.editing = null; st.editError = ''; paint(); });
  on('[data-toggle]', b => toggle(b.dataset.toggle, b.dataset.div));
  on('[data-edit]', b => { st.editing = st.editing === b.dataset.edit ? null : b.dataset.edit; st.editError = ''; paint(); });
  on('[data-act="add-member"]', () => {
    const id = root.querySelector('[name="add-member"]').value;
    if (!id) return;
    st.editing = id; st.editError = ''; paint();
  });
  on('[data-act="copy"]', () => copyUnpaid(root));
  root.querySelector('[data-form="create"]')?.addEventListener('submit', e => { e.preventDefault(); if (!st.busy) submitCreate(e.target); });
  root.querySelector('[data-form="edit"]')?.addEventListener('submit', e => { e.preventDefault(); if (!st.busy) submitEdit(e.target); });
}

export function bind(root, state) {
  view = { root, state };
  wire();
}
