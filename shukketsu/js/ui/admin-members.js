// メンバー (admin): list, change divisions / numbers, delete, issue a password reset code.
import { listMembers, updateMember, deleteMember, issueResetCode, UserError, MSG } from '../data.js';
import { DIVISIONS, DIVISION_LABEL } from '../logic/labels.js';
import { todayJST, formatDay } from '../logic/dates.js';
import { esc, divBadge, showToast, copyText } from './html.js';

const TIME_FMT = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false });
const FRESH = { gen: 0, started: false, members: null, error: false, editing: null, editError: '',
  confirmDel: null, code: null, msg: {}, busy: false };
const st = { ...FRESH, msg: {} };
let view = null;

export function reset() {
  Object.assign(st, FRESH, { gen: st.gen + 1, msg: {} });
  view = null;
}

function load() {
  const gen = st.gen;
  return listMembers().then(ms => {
    if (gen !== st.gen) return;
    st.members = ms;
    st.error = false;
    paint();
  }, e => { if (gen !== st.gen) return; console.warn(e); st.error = true; paint(); });
}

function start() {
  if (st.started) return;
  st.started = true;
  load();
}

// registration date in JST, e.g. '2026/12/11'
const regDate = m => {
  const t = m.createdAt?.toDate?.();
  return t ? todayJST(t).replaceAll('-', '/') : '—';
};

// Date -> '12/13(日) 15:04' (JST)
const expiryText = d => `${formatDay(todayJST(d))} ${TIME_FMT.format(d)}`;

function chips(m) {
  const divs = DIVISIONS.filter(d => (m.divisions || []).includes(d));
  return divs.map(d => {
    const n = m.numbers?.[d];
    return `${divBadge(d)}${n != null ? ` <b class="num-no">${esc(n)}番</b>` : ''}`;
  }).join(' ');
}

function editor(m) {
  const rows = DIVISIONS.map(d => {
    const on = (m.divisions || []).includes(d);
    return `<div class="div-row">
      <label class="check div-${d}"><input type="checkbox" name="div" value="${d}"${on ? ' checked' : ''}> <span>${esc(DIVISION_LABEL[d])}</span></label>
      <label class="num">背番号
        <input type="text" name="num-${d}" inputmode="numeric" maxlength="3" autocomplete="off" placeholder="なし" value="${esc(on ? m.numbers?.[d] ?? '' : '')}"${on ? '' : ' disabled'}>
      </label></div>`;
  }).join('');
  return `<form class="form ev-form mem-edit" data-form="edit" data-member="${esc(m.id)}" novalidate>
    <h3>${esc(m.nickname)} の部門・背番号</h3>
    ${rows}
    <p class="muted small">新しく入れた部門は、今日から出席率を数えます。</p>
    <p class="error" role="alert">${esc(st.editError)}</p>
    <div class="btn-row"><button class="btn" type="submit"${st.busy ? ' disabled' : ''}>保存</button>
      <button class="btn-sm" type="button" data-act="cancel-edit">やめる</button></div>
  </form>`;
}

function codeBox(m) {
  if (st.code?.memberId !== m.id) return '';
  return `<div class="code-box" role="status">
    <p>${esc(m.nickname)} さんの再設定コード</p>
    <p class="code">${esc(st.code.code)}</p>
    <p class="small">期限：${esc(expiryText(st.code.expiresAt))} まで（1回だけ使えます）<br>
      このコードは今しか出ません。LINE で本人に送ってください。</p>
    <div class="btn-row"><button type="button" class="btn" data-act="copy-code">コピー</button>
      <button type="button" class="btn-sm" data-act="close-code">とじる</button></div>
  </div>`;
}

function confirmBox(m) {
  if (st.confirmDel !== m.id) return '';
  return `<div class="confirm" role="alert"><p>「${esc(m.nickname)}」さんを削除しますか？<br>
      回答・成績・会費・写真の直しも消えます。もとにもどせません。</p>
    <div class="btn-row"><button type="button" class="btn danger" data-act="del-yes" data-member="${esc(m.id)}"${st.busy ? ' disabled' : ''}>削除する</button>
      <button type="button" class="btn-sm" data-act="del-no">やめる</button></div></div>`;
}

function row(m, me) {
  const self = m.id === me;
  return `<li class="mem-row">
    <div class="mem-name">${esc(m.nickname)}${self ? ' <span class="muted small">（あなた）</span>' : ''}</div>
    <div class="mem-divs">${chips(m)}</div>
    <div class="muted small">登録日 ${esc(regDate(m))}</div>
    <div class="ev-acts">
      <button type="button" class="btn-sm" data-edit="${esc(m.id)}">部門・背番号を直す</button>
      <button type="button" class="btn-sm" data-code="${esc(m.id)}"${st.busy ? ' disabled' : ''}>再設定コードを出す</button>
      ${self ? '' : `<button type="button" class="btn-sm" data-del="${esc(m.id)}">削除</button>`}
    </div>
    <p class="error" role="alert">${esc(st.msg[m.id] ?? '')}</p>
    ${st.editing === m.id ? editor(m) : ''}${codeBox(m)}${confirmBox(m)}
  </li>`;
}

export function render(state) {
  start();
  const head = '<section class="card admin-members"><h2>メンバー</h2>';
  if (st.error) return `${head}<p class="error" role="alert">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p></section>`;
  if (!st.members) return `${head}<p class="muted small">読みこみ中…</p></section>`;
  const me = state.session.member.id;
  return `${head}<p class="muted">${st.members.length}人。知らない人が登録していたら削除してください。</p>
    <ul class="plain mem-list">${st.members.map(m => row(m, me)).join('')}</ul></section>`;
}

// keep what was typed in the edit form when the list is redrawn
function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'a-members' || !view.state.session) return;
  const form = view.root.querySelector('[data-form="edit"]');
  const typed = form?.dataset.member === st.editing ? collect(form) : null;
  view.root.innerHTML = render(view.state);
  const again = view.root.querySelector('[data-form="edit"]');
  if (typed && again) {
    for (const d of DIVISIONS) {
      const cb = again.querySelector(`input[name="div"][value="${d}"]`);
      const num = again.elements[`num-${d}`];
      cb.checked = typed.divisions.includes(d);
      num.disabled = !cb.checked;
      num.value = typed.raw[d] ?? '';
    }
  }
  wire();
}

function collect(form) {
  const divisions = [...form.querySelectorAll('input[name="div"]:checked')].map(i => i.value);
  const raw = Object.fromEntries(DIVISIONS.map(d => [d, form.elements[`num-${d}`].value]));
  return { divisions, raw };
}

const failMsg = e => (e instanceof UserError ? e.message : MSG.failed);

async function submitEdit(form) {
  const id = form.dataset.member;
  const { divisions, raw } = collect(form);
  const numbers = {};
  for (const d of divisions) {
    const v = String(raw[d] ?? '').normalize('NFKC').trim();
    if (v === '') continue;
    if (!/^\d{1,3}$/.test(v)) { st.editError = MSG.badNumber; return paint(); }
    numbers[d] = Number(v);
  }
  if (!divisions.length) { st.editError = MSG.noDivision; return paint(); }
  st.busy = true; st.editError = ''; paint();
  const gen = st.gen;
  try {
    await updateMember(id, { divisions, numbers });
    if (gen !== st.gen) return;
    st.busy = false; st.editing = null;
    showToast('保存しました');
    await load();
  } catch (e) {
    if (gen !== st.gen) return;
    console.warn(e);
    st.busy = false; st.editError = failMsg(e);
    paint();
  }
}

async function doDelete(id) {
  const m = st.members.find(x => x.id === id);
  st.busy = true; st.msg = {}; paint();
  const gen = st.gen;
  try {
    await deleteMember(id);
    if (gen !== st.gen) return;
    st.busy = false; st.confirmDel = null;
    if (st.code?.memberId === id) st.code = null;
    if (st.editing === id) st.editing = null;
    showToast(`${m?.nickname ?? ''} さんを削除しました`);
    await load();
  } catch (e) {
    if (gen !== st.gen) return;
    console.warn(e);
    st.busy = false; st.msg = { [id]: failMsg(e) };
    paint();
  }
}

async function makeCode(id) {
  st.busy = true; st.msg = {}; st.code = null; paint();
  const gen = st.gen;
  try {
    const { code, expiresAt } = await issueResetCode(id);
    if (gen !== st.gen) return;
    st.busy = false; st.code = { memberId: id, code, expiresAt };
    paint();
  } catch (e) {
    if (gen !== st.gen) return;
    console.warn(e);
    st.busy = false; st.msg = { [id]: failMsg(e) };
    paint();
  }
}

function wire() {
  const { root } = view;
  const on = (sel, fn) => { for (const el of root.querySelectorAll(sel)) el.addEventListener('click', () => fn(el)); };
  on('[data-edit]', b => { st.editing = st.editing === b.dataset.edit ? null : b.dataset.edit; st.editError = ''; st.confirmDel = null; paint(); });
  on('[data-act="cancel-edit"]', () => { st.editing = null; st.editError = ''; paint(); });
  on('[data-code]', b => { if (!st.busy) makeCode(b.dataset.code); });
  on('[data-act="close-code"]', () => { st.code = null; paint(); });
  on('[data-act="copy-code"]', async () => {
    if (!st.code) return;
    const ok = await copyText(st.code.code);
    showToast(ok ? 'コピーしました' : 'コピーできませんでした。数字を長押ししてコピーしてください');
  });
  on('[data-del]', b => { st.confirmDel = b.dataset.del; st.editing = null; st.msg = {}; paint(); });
  on('[data-act="del-no"]', () => { st.confirmDel = null; paint(); });
  on('[data-act="del-yes"]', b => { if (!st.busy) doDelete(b.dataset.member); });
  const form = root.querySelector('[data-form="edit"]');
  if (form) {
    for (const cb of form.querySelectorAll('input[name="div"]')) {
      cb.addEventListener('change', () => {
        const num = form.elements[`num-${cb.value}`];
        num.disabled = !cb.checked;
        if (!cb.checked) num.value = '';
      });
    }
    form.addEventListener('submit', e => { e.preventDefault(); if (!st.busy) submitEdit(form); });
  }
}

export function bind(root, state) {
  view = { root, state };
  wire();
  if (st.members && !st.busy) load(); // pick up new registrations each time the tab opens
}
