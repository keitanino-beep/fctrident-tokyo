// 予定 tab: the player's division events as a list (one row per event, answer in the row);
// a row opens to details and everyone's answers by name.
// Also exports the shared live store (events + answers + members) that My Page uses.
import { watchEvents, watchAnswers, setAnswer, listMembers, recheckSession } from '../data.js';
import { STATUSES, STATUS_LABEL, TYPE_LABEL, eventDivisions } from '../logic/labels.js';
import { todayJST, formatDay } from '../logic/dates.js';
import { esc, divBadge, eventBadges, eventDivClass, noteLine } from './html.js';

// ---------------- live store ----------------
// Kept while the same member is logged in; reset() when the session changes.
export const live = {
  memberId: null,
  events: null,        // [] once loaded: events of my divisions, sorted by date/start
  answers: {},         // {eventId: {memberId: status}} for watched events
  members: null,       // [] once loaded
  error: null,
  errors: {},          // {eventId: message} answer save errors
  showPast: false,
  opened: new Set(),   // eventIds whose row is opened
};
let unsubEvents = null;
const answerUnsubs = new Map(); // eventId -> unsubscribe
const listeners = new Set();

function notify() { for (const fn of listeners) fn(); }
export function onLive(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function failed(e) {
  console.warn(e);
  live.error = e;
  // a deleted (or replaced) member loses read access: let the session logic sign out
  if (e?.code === 'permission-denied') recheckSession();
  notify();
}

export function stopLive() {
  unsubEvents?.();
  unsubEvents = null;
  for (const u of answerUnsubs.values()) u();
  answerUnsubs.clear();
  Object.assign(live, { memberId: null, events: null, answers: {}, members: null, error: null, errors: {}, showPast: false, opened: new Set() });
}

export function startLive(member) {
  if (live.memberId === member.id) return;
  stopLive();
  live.memberId = member.id;
  const id = member.id;
  unsubEvents = watchEvents(member.divisions, events => {
    if (live.memberId !== id) return;
    live.events = events;
    live.error = null;
    syncAnswers();
    notify();
  }, failed);
  listMembers().then(ms => {
    if (live.memberId !== id) return;
    live.members = ms;
    notify();
  }, failed);
}

// Watch answers of upcoming events, plus past ones while 過去の予定 is open.
function syncAnswers() {
  const today = todayJST();
  const want = new Set((live.events || []).filter(e => live.showPast || e.date >= today).map(e => e.id));
  for (const [eid, u] of answerUnsubs) {
    if (!want.has(eid)) { u(); answerUnsubs.delete(eid); delete live.answers[eid]; }
  }
  for (const eid of want) {
    if (answerUnsubs.has(eid)) continue;
    answerUnsubs.set(eid, watchAnswers([eid], map => {
      live.answers[eid] = map[eid];
      notify();
    }, failed));
  }
}

// ---------------- helpers shared with My Page ----------------
export function isOpen(e, today = todayJST()) {
  if (e.date < today) return false;
  const until = e.answerUntil?.toMillis?.();
  return until == null || Date.now() < until;
}

export function timeText(e) {
  const t = [e.start, e.end].filter(Boolean).map(esc).join('〜');
  return t ? ` ${t}` : '';
}

// Save my answer. On failure an error shows under the event (live.errors); the realtime
// listener puts the previous answer back, so the old selection stays.
export async function saveAnswer(e, memberId, status) {
  if (live.errors[e.id]) { delete live.errors[e.id]; notify(); }
  try {
    await setAnswer(e.id, memberId, status);
  } catch (err) {
    console.warn(err);
    live.errors[e.id] = err?.code === 'permission-denied'
      ? 'この予定は、もう回答できません'
      : err?.code === 'unavailable' ? 'インターネットにつながっていません。もう一度ためしてください'
      : 'うまくいきませんでした。もう一度ためしてください';
    notify();
  }
}

export function errorLine(e) {
  return `<p class="error" role="alert">${esc(live.errors[e.id] || '')}</p>`;
}

// ---------------- view ----------------
// People of the event (members of any of its divisions) grouped by answer.
function groupsOf(e) {
  const ans = live.answers[e.id];
  if (!ans || !live.members) return null;
  const divs = eventDivisions(e);
  const people = live.members.filter(m => (m.divisions || []).some(d => divs.includes(d)));
  const groups = Object.fromEntries([...STATUSES, 'none'].map(s => [s, []]));
  for (const m of people) groups[STATUSES.includes(ans[m.id]) ? ans[m.id] : 'none'].push(m.nickname);
  return groups;
}

function answerLines(e) {
  const groups = groupsOf(e);
  if (!groups) return '<p class="muted small">読みこみ中…</p>';
  const line = (label, names, cls = '') => `<li class="${cls}"><b>${esc(label)} ${names.length}</b>${
    names.length ? `：${names.map(esc).join('、')}` : ''}</li>`;
  return `<ul class="who">${STATUSES.map(s => line(STATUS_LABEL[s], groups[s], `st-${s}`)).join('')}${
    line('未回答', groups.none, 'st-none')}</ul>`;
}

function countText(e) {
  const g = groupsOf(e);
  return g ? `参加${g.join.length}・未回答${g.none.length}` : '…';
}

// My answer: a select while answering is open, else the answer as text.
function myAnswer(e, me, today) {
  const raw = live.answers[e.id]?.[me.id];
  const mine = STATUSES.includes(raw) ? raw : null;
  if (!isOpen(e, today)) return `<span class="mine-fixed">${mine ? STATUS_LABEL[mine] : '未回答'}</span>`;
  // answers not loaded yet: don't show 未回答 to someone who has answered
  if (!live.answers[e.id]) return '<select disabled aria-label="読みこみ中"><option>…</option></select>';
  return `<select data-ev="${esc(e.id)}" class="st-${mine || 'none'}" aria-label="${esc(formatDay(e.date))}の あなたの回答">
    ${mine ? '' : '<option value="" selected>未回答</option>'}
    ${STATUSES.map(s => `<option value="${s}" ${s === mine ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}
  </select>`;
}

function eventRow(e, me, today) {
  const opened = live.opened.has(e.id);
  const info = [[e.start, e.end].filter(Boolean).join('〜'), e.place, e.meetTime && `集合 ${e.meetTime}`, e.uniform && `ユニ：${e.uniform}`]
    .filter(Boolean).map(esc).join(' ／ ');
  return `<article class="erow ${eventDivClass(e)}${opened ? ' opened' : ''}">
    <div class="erow-main">
      <button type="button" class="erow-open" data-open="${esc(e.id)}" aria-expanded="${opened}">
        <span class="erow-when">${e.date === today ? '<span class="today">今日</span> ' : ''}<b>${esc(formatDay(e.date))}</b> ${esc(e.start || '')}</span>
        <span class="erow-what">${eventBadges(e)} <b>${esc(TYPE_LABEL[e.type] ?? e.type ?? '')}</b> ${esc(e.place || '')}</span>
        <span class="erow-count">${esc(countText(e))} <span class="chev" aria-hidden="true">${opened ? '▾' : '▸'}</span></span>
      </button>
      <div class="erow-me"><span aria-hidden="true">あなた</span>${myAnswer(e, me, today)}</div>
    </div>
    ${errorLine(e)}
    ${opened ? `<div class="erow-detail">${info ? `<p class="info">${info}</p>` : ''}${noteLine(e)}${answerLines(e)}</div>` : ''}
  </article>`;
}

function rows(list, me, today) {
  return `<div class="elist">${list.map(e => eventRow(e, me, today)).join('')}</div>`;
}

let view = null; // {root, state}

export function render(state) {
  const me = state.session.member;
  if (live.memberId !== me.id) startLive(me);
  if (live.error && !live.events) {
    return `<section class="card"><h2>予定</h2><p class="muted">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p></section>`;
  }
  if (!live.events) return `<section class="card"><h2>予定</h2><p class="loading">読みこみ中…</p></section>`;
  const today = todayJST();
  const next = live.events.filter(e => e.date >= today);
  const past = live.events.filter(e => e.date < today).reverse();
  return `<section class="card events">
      <h2>これからの予定</h2>
      <p class="divs">${me.divisions.map(divBadge).join(' ')}</p>
      ${next.length ? rows(next, me, today) : '<p class="muted">まだ予定はありません</p>'}
    </section>
    <details class="card past" ${live.showPast ? 'open' : ''}>
      <summary>過去の予定（${past.length}）</summary>
      ${live.showPast ? (past.length ? rows(past, me, today) : '<p class="muted">ありません</p>') : ''}
    </details>`;
}

// A repaint while a select is open would close the phone's picker: wait until it loses focus.
let deferred = false;
function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'events' || !view.state.session) return;
  const a = document.activeElement;
  if (a && a.tagName === 'SELECT' && view.root.contains(a)) { deferred = true; return; }
  deferred = false;
  const focusOpen = a && view.root.contains(a) ? a.dataset.open : null;
  view.root.innerHTML = render(view.state);
  wire();
  // keep focus on the row button that was just opened / closed
  if (focusOpen) view.root.querySelector(`[data-open="${CSS.escape(focusOpen)}"]`)?.focus({ preventScroll: true });
}
onLive(paint);

function wire() {
  const { root, state } = view;
  const me = state.session.member;
  for (const sel of root.querySelectorAll('select[data-ev]')) {
    sel.addEventListener('change', () => {
      const e = live.events?.find(x => x.id === sel.dataset.ev);
      if (e && sel.value) saveAnswer(e, me.id, sel.value);
      sel.blur();
    });
    sel.addEventListener('blur', () => { if (deferred) paint(); });
  }
  for (const b of root.querySelectorAll('[data-open]')) {
    b.addEventListener('click', () => {
      const id = b.dataset.open;
      if (live.opened.has(id)) live.opened.delete(id); else live.opened.add(id);
      paint();
    });
  }
  const past = root.querySelector('details.past');
  past?.addEventListener('toggle', () => {
    if (past.open === live.showPast) return;
    live.showPast = past.open;
    syncAnswers();
    paint();
  });
}

export function bind(root, state) {
  view = { root, state };
  wire();
}

export function reset() {
  stopLive();
  view = null;
}
