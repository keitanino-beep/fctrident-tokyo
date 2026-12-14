// 予定 tab: the player's division events, answer buttons, everyone's answers by name.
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
  Object.assign(live, { memberId: null, events: null, answers: {}, members: null, error: null, errors: {}, showPast: false });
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
function answerLines(e) {
  const ans = live.answers[e.id];
  if (!ans || !live.members) return '<p class="muted small">読みこみ中…</p>';
  const divs = eventDivisions(e);
  const people = live.members.filter(m => (m.divisions || []).some(d => divs.includes(d)));
  const groups = Object.fromEntries([...STATUSES, 'none'].map(s => [s, []]));
  for (const m of people) groups[STATUSES.includes(ans[m.id]) ? ans[m.id] : 'none'].push(m.nickname);
  const line = (label, names, cls = '') => `<li class="${cls}"><b>${esc(label)} ${names.length}</b>${
    names.length ? `：${names.map(esc).join('、')}` : ''}</li>`;
  return `<ul class="who">${STATUSES.map(s => line(STATUS_LABEL[s], groups[s], `st-${s}`)).join('')}${
    line('未回答', groups.none, 'st-none')}</ul>`;
}

function eventCard(e, me, today) {
  const mine = live.answers[e.id]?.[me.id];
  const open = isOpen(e, today);
  const info = [e.place, e.meetTime && `集合 ${e.meetTime}`, e.uniform && `ユニ：${e.uniform}`].filter(Boolean).map(esc).join(' ／ ');
  const buttons = open
    ? `<div class="answer" role="group" aria-label="あなたの回答">${STATUSES.map(s =>
      `<button type="button" class="ans ans-${s}" data-ev="${esc(e.id)}" data-st="${s}" aria-pressed="${mine === s}">${STATUS_LABEL[s]}</button>`).join('')}</div>
      ${errorLine(e)}`
    : `<p class="mine">あなた：<b>${mine ? STATUS_LABEL[mine] : '未回答'}</b></p>`;
  return `<article class="event ${eventDivClass(e)}">
    <h3>${eventBadges(e)} <span class="etype">${esc(TYPE_LABEL[e.type] ?? e.type ?? '')}</span>
      <span class="when">${e.date === today ? '<span class="today">今日</span> ' : ''}${esc(formatDay(e.date))}${timeText(e)}</span></h3>
    ${info ? `<p class="info">${info}</p>` : ''}
    ${noteLine(e)}
    ${open ? '<p class="you">あなた：</p>' : ''}${buttons}
    ${answerLines(e)}
  </article>`;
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
      ${next.length ? next.map(e => eventCard(e, me, today)).join('') : '<p class="muted">まだ予定はありません</p>'}
    </section>
    <details class="card past" ${live.showPast ? 'open' : ''}>
      <summary>過去の予定（${past.length}）</summary>
      ${live.showPast ? (past.length ? past.map(e => eventCard(e, me, today)).join('') : '<p class="muted">ありません</p>') : ''}
    </details>`;
}

function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'events' || !view.state.session) return;
  view.root.innerHTML = render(view.state);
  wire();
}
onLive(paint);

function wire() {
  const { root, state } = view;
  const me = state.session.member;
  for (const b of root.querySelectorAll('button.ans')) {
    b.addEventListener('click', () => {
      const e = live.events.find(x => x.id === b.dataset.ev);
      if (!e) return;
      saveAnswer(e, me.id, b.dataset.st);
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
