// 予定の管理 (admin): event list for all divisions, create / edit / copy / delete,
// answer override per member, match stats, and the 2026 goals import.
import {
  watchEvents, watchAnswers, watchAnswerLog, listMembers, setAnswer, clearAnswer, saveEvent, deleteEvent,
  getGameStats, saveGameStats, saveLegacyGoals, getLegacyGoals, loadImportData, UserError,
} from '../data.js';
import { DIVISIONS, DIVISION_LABEL, TYPE_LABEL, STATUSES, STATUS_LABEL, eventDivisions } from '../logic/labels.js';
import { todayJST, formatDay, yearOf } from '../logic/dates.js';
import { parseScorers, matchScorer, gameDivision } from '../logic/stats.js';
import { esc, eventBadges, eventDivClass, noteLine } from './html.js';
import { logView } from '../logic/answer-log.js';

const IMPORT_YEAR = 2026;
const TYPES = Object.keys(TYPE_LABEL);
const STAT_KEYS = [['goals', '得点'], ['assists', 'アシスト'], ['taninoAwards', '谷野賞']];
const EMPTY_EVENT = { divisions: [], type: '', date: '', start: '', end: '', place: '', meetTime: '', uniform: '', note: '' };

const st = {
  started: false,
  events: null,       // all events, sorted by date/start
  error: null,
  members: null,      // [] once loaded
  filter: 'all',
  showPast: false,
  form: null,         // {mode: 'new'|'edit'|'copy', id?, data, error, busy}
  confirmDel: null,   // eventId waiting for 削除する
  open: null,         // eventId whose answers / stats are shown
  answers: null,      // {memberId: status} of the open event
  log: null,          // answerLog lines of the open event, newest first
  stats: null,        // {memberId: {goals, assists, taninoAwards}} saved for the open event
  draft: {},          // {memberId: {goals, assists, taninoAwards}} typed, not saved yet
  added: [],          // memberIds added to the stats table with + 追加
  msg: {},            // {key: {text, ok}} inline messages
  busy: {},           // {key: true} while saving
  imp: null,          // 2026 import: {state, rows, error, saved}
};
let unsubEvents = null;
let unsubAnswers = null;
let unsubLog = null;
let view = null; // {root, state}

function failText(e) {
  if (e instanceof UserError) return e.message;
  if (e?.code === 'unavailable') return 'インターネットにつながっていません。もう一度ためしてください';
  return 'うまくいきませんでした。もう一度ためしてください';
}

function start() {
  if (st.started) return;
  st.started = true;
  unsubEvents = watchEvents('all', events => {
    st.events = events;
    st.error = null;
    if (st.open && !events.some(e => e.id === st.open)) closeEvent();
    paint();
  }, e => { console.warn(e); st.error = e; paint(); });
  loadMembers();
}

function loadMembers() {
  listMembers().then(ms => { st.members = ms; delete st.msg.members; paint(); }, e => {
    console.warn(e);
    st.msg.members = { text: 'メンバーを読みこめませんでした' };
    paint();
  });
}

export function reset() {
  unsubEvents?.();
  unsubAnswers?.();
  unsubLog?.();
  unsubEvents = unsubAnswers = unsubLog = null;
  Object.assign(st, {
    started: false, events: null, error: null, members: null, filter: 'all', showPast: false, form: null,
    confirmDel: null, open: null, answers: null, log: null, stats: null, draft: {}, added: [], msg: {}, busy: {}, imp: null,
  });
  view = null;
}

// ---------------- helpers ----------------
const memberById = id => st.members?.find(m => m.id === id);
const nameOf = id => memberById(id)?.nickname ?? '（いないメンバー）';
const byName = (a, b) => nameOf(a).localeCompare(nameOf(b), 'ja');

function eventTitle(e) {
  return [formatDay(e.date), e.place].filter(Boolean).join(' ');
}

function timeText(e) {
  return [e.start, e.end].filter(Boolean).join('〜');
}

function msgLine(key) {
  const m = st.msg[key];
  if (!m) return '';
  return `<p class="${m.ok ? 'okmsg' : 'error'}" role="${m.ok ? 'status' : 'alert'}">${esc(m.text)}</p>`;
}

// While some of `parts` (keys of st) are still null: the load error if one failed, else 読みこみ中….
function pending(parts) {
  const failed = parts.find(k => !st[k] && st.msg[k]);
  return failed ? msgLine(failed) : '<p class="muted small">読みこみ中…</p>';
}

// members now in one of the event's divisions, plus anyone who already answered or has stats
function peopleOf(e) {
  const divs = eventDivisions(e);
  const ids = new Set((st.members || []).filter(m => (m.divisions || []).some(d => divs.includes(d))).map(m => m.id));
  for (const id of Object.keys(st.answers || {})) ids.add(id);
  for (const id of Object.keys(st.stats || {})) ids.add(id);
  return [...ids].sort(byName);
}

// ---------------- event form ----------------
function opt(value, label, selected) {
  return `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
}

function formView() {
  const f = st.form;
  const d = f.data;
  const title = f.mode === 'edit' ? '予定を直す' : f.mode === 'copy' ? 'コピーして作る' : '新しい予定';
  const text = (k, label, type = 'text', extra = '') => `<label>${esc(label)}
      <input type="${type}" data-f="${k}" data-k="f-${k}" value="${esc(d[k])}" ${extra}></label>`;
  return `<form class="form ev-form" novalidate>
    <h3>${esc(title)}</h3>
    <fieldset class="ev-divs"><legend>部門 <small class="muted">合同なら複数えらぶ</small></legend>
      ${DIVISIONS.map(v => `<label class="check div-${v}"><input type="checkbox" data-div="${v}" data-k="f-div-${v}" ${d.divisions.includes(v) ? 'checked' : ''}> <span>${esc(DIVISION_LABEL[v])}</span></label>`).join('')}
    </fieldset>
    <label>種類
      <select data-f="type" data-k="f-type">${opt('', 'えらぶ', !d.type)}${TYPES.map(v => opt(v, TYPE_LABEL[v], d.type === v)).join('')}</select></label>
    ${text('date', '日付', 'date')}
    <div class="row2">${text('start', '開始', 'time')}${text('end', '終了', 'time')}</div>
    ${text('place', '場所', 'text', 'maxlength="60"')}
    <div class="row2">${text('meetTime', '集合時間', 'time')}${text('uniform', 'ユニフォーム', 'text', 'maxlength="30"')}</div>
    ${text('note', '備考', 'text', 'maxlength="100"')}
    <p class="error" role="alert">${esc(f.error || '')}</p>
    <div class="btn-row">
      <button type="submit" class="btn" ${f.busy ? 'disabled' : ''}>${f.mode === 'edit' ? '保存する' : '作る'}</button>
      <button type="button" class="btn-sm" data-act="form-cancel">やめる</button>
    </div>
  </form>`;
}

function openForm(mode, e) {
  const data = { ...EMPTY_EVENT };
  if (e) for (const k of Object.keys(EMPTY_EVENT)) data[k] = e[k] ?? '';
  data.divisions = e ? eventDivisions(e) : [];
  if (mode === 'copy') data.date = '';
  if (mode === 'new' && st.filter !== 'all') data.divisions = [st.filter];
  st.form = { mode, id: mode === 'edit' ? e.id : null, data, error: '', busy: false };
  st.confirmDel = null;
  paint();
  view?.root.querySelector('.ev-form')?.scrollIntoView({ block: 'start' });
}

async function submitForm() {
  const f = st.form;
  const d = f.data;
  f.error = !d.divisions.length ? '部門をえらんでください'
    : !d.type ? '種類をえらんでください'
    : !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ? '日付を入れてください'
    : d.start && d.end && d.end < d.start ? '終了は開始よりあとにしてください'
    : '';
  if (f.error) { paint(); return; }
  f.busy = true;
  paint();
  try {
    const id = await saveEvent({ ...d, id: f.id || undefined });
    st.form = null;
    st.msg = { top: { text: f.mode === 'edit' ? '保存しました' : '予定を作りました', ok: true } };
    if (st.filter !== 'all' && !d.divisions.includes(st.filter)) st.filter = 'all';
    if (d.date < todayJST()) st.showPast = true;
    if (st.open === id) refreshStats(id);
  } catch (e) {
    console.warn(e);
    f.busy = false;
    f.error = failText(e);
  }
  paint();
}

// ---------------- open event: answers + stats ----------------
function openEvent(id) {
  if (st.open === id) { closeEvent(); paint(); return; }
  closeEvent();
  st.open = id;
  unsubAnswers = watchAnswers([id], map => {
    if (st.open !== id) return;
    st.answers = map[id];
    paint();
  }, e => { console.warn(e); st.msg.answers = { text: '回答を読みこめませんでした' }; paint(); });
  unsubLog = watchAnswerLog(id, list => {
    if (st.open !== id) return;
    st.log = list;
    paint();
  }, e => { console.warn(e); st.msg.log = { text: '変更履歴を読みこめませんでした' }; paint(); });
  refreshStats(id);
  paint();
}

function closeEvent() {
  unsubAnswers?.();
  unsubAnswers = null;
  unsubLog?.();
  unsubLog = null;
  Object.assign(st, { open: null, answers: null, log: null, stats: null, draft: {}, added: [] });
  for (const k of Object.keys(st.msg)) if (k !== 'top' && k !== 'members') delete st.msg[k];
}

function refreshStats(id) {
  getGameStats(id).then(s => {
    if (st.open !== id) return;
    st.stats = s;
    paint();
  }, e2 => { console.warn(e2); st.msg.stats = { text: '成績を読みこめませんでした' }; paint(); });
}

function answerTable(e) {
  if (!st.answers || !st.members) return `<h4>回答</h4>${pending(['answers', 'members'])}`;
  const ids = peopleOf(e);
  const counts = STATUSES.map(s => `${STATUS_LABEL[s]} ${ids.filter(id => st.answers[id] === s).length}`);
  counts.push(`未回答 ${ids.filter(id => !STATUSES.includes(st.answers[id])).length}`);
  const rows = ids.map(id => {
    const cur = STATUSES.includes(st.answers[id]) ? st.answers[id] : '';
    return `<li class="arow"><span class="aname">${esc(nameOf(id))}</span>
      <select data-ans="${esc(id)}" data-k="ans-${esc(id)}" aria-label="${esc(nameOf(id))} の回答" class="st-${cur || 'none'}" ${st.busy['ans:' + id] ? 'disabled' : ''}>
        ${opt('', '未回答', !cur)}${STATUSES.map(s => opt(s, STATUS_LABEL[s], cur === s)).join('')}
      </select>${msgLine('ans:' + id)}</li>`;
  }).join('');
  return `<h4>回答 <small class="muted">${esc(counts.join(' ／ '))}</small></h4>
    ${msgLine('answers')}
    ${ids.length ? `<ul class="plain atable">${rows}</ul>` : '<p class="muted small">この部門のメンバーはいません</p>'}`;
}

// Who changed which answer when (newest first). Only lines written since the log existed.
function logList() {
  if (!st.log || !st.members) return `<h4>変更履歴</h4>${st.msg.log ? msgLine('log') : '<p class="muted small">読みこみ中…</p>'}`;
  const rows = st.log.map(x => {
    const v = logView(x, nameOf);
    return `<li class="lrow${v.dropped ? ' dropped' : ''}"><span class="lwhen">${esc(v.when)}</span>
      <span class="lname">${esc(v.name)}</span> <span class="lchange">${esc(v.change)}</span>${v.byAdmin ? ' <small class="muted">（管理者）</small>' : ''}</li>`;
  }).join('');
  return `<h4>変更履歴 <small class="muted">${st.log.length}件</small></h4>
    ${msgLine('log')}
    ${st.log.length ? `<ul class="plain loglist">${rows}</ul>` : '<p class="muted small">まだ変更はありません</p>'}`;
}

async function changeAnswer(e, memberId, status, adminId) {
  const key = 'ans:' + memberId;
  delete st.msg[key];
  st.busy[key] = true;
  paint();
  try {
    if (status) await setAnswer(e.id, memberId, status, adminId);
    else await clearAnswer(e.id, memberId, adminId);
  } catch (err) {
    console.warn(err);
    st.msg[key] = { text: failText(err) };
  }
  delete st.busy[key];
  paint();
}

function statRows() {
  const ids = new Set(Object.keys(st.stats || {}));
  for (const [id, s] of Object.entries(st.answers || {})) if (s === 'join') ids.add(id);
  for (const id of st.added) ids.add(id);
  return [...ids].sort(byName);
}

function statValue(id, k) {
  const d = st.draft[id];
  if (d && d[k] !== undefined) return d[k];
  return st.stats?.[id]?.[k] || 0;
}

function statsTable(e) {
  if (e.type !== 'match') return '';
  if (!st.stats || !st.answers || !st.members) return `<h4>個人成績</h4>${pending(['stats', 'answers', 'members'])}`;
  const ids = statRows();
  const inRows = new Set(ids);
  const others = peopleOf(e).filter(id => !inRows.has(id));
  const rows = ids.map(id => `<tr><th scope="row">${esc(nameOf(id))}</th>${STAT_KEYS.map(([k, label]) =>
    `<td><input type="number" inputmode="numeric" min="0" max="99" step="1" data-stat="${esc(id)}" data-sk="${k}"
      data-k="st-${esc(id)}-${k}" value="${esc(statValue(id, k))}" aria-label="${esc(nameOf(id))} ${label}"></td>`).join('')}</tr>`).join('');
  return `<h4>個人成績 <small class="muted">参加の人</small></h4>
    ${msgLine('stats')}
    ${ids.length ? `<table class="stable"><thead><tr><th></th>${STAT_KEYS.map(([, l]) => `<th scope="col">${l}</th>`).join('')}</tr></thead>
      <tbody>${rows}</tbody></table>` : '<p class="muted small">「参加」の人がいません。下から追加できます</p>'}
    ${others.length ? `<div class="add-row"><select data-k="st-add" aria-label="追加する人">${opt('', '人をえらぶ', true)}${
      others.map(id => opt(id, nameOf(id), false)).join('')}</select>
      <button type="button" class="btn-sm" data-act="stat-add">＋ 追加</button></div>` : ''}
    <button type="button" class="btn" data-act="stat-save" ${st.busy.stats || !ids.length ? 'disabled' : ''}>成績を保存する</button>
    ${msgLine('statsSaved')}`;
}

async function saveStats(e) {
  const divs = eventDivisions(e);
  const rows = statRows().map(id => Object.fromEntries([['memberId', id], ['division', gameDivision(divs, memberById(id)?.divisions)],
    ...STAT_KEYS.map(([k]) => [k, statValue(id, k)])]));
  const bad = rows.some(r => STAT_KEYS.some(([k]) => {
    const n = Number(r[k] === '' ? 0 : r[k]);
    return !Number.isInteger(n) || n < 0 || n > 99;
  }));
  delete st.msg.statsSaved;
  if (bad) { st.msg.statsSaved = { text: '0〜99の数字で入れてください' }; paint(); return; }
  st.busy.stats = true;
  paint();
  try {
    await saveGameStats(e.id, e.date, rows);
    st.stats = await getGameStats(e.id);
    st.draft = {};
    st.added = [];
    st.msg.statsSaved = { text: '成績を保存しました', ok: true };
  } catch (err) {
    console.warn(err);
    st.msg.statsSaved = { text: failText(err) };
  }
  delete st.busy.stats;
  paint();
}

// ---------------- event list ----------------
function eventCard(e, today) {
  const info = [e.place, e.meetTime && `集合 ${e.meetTime}`, e.uniform && `ユニ：${e.uniform}`].filter(Boolean).map(esc).join(' ／ ');
  const isOpen = st.open === e.id;
  const del = st.confirmDel === e.id
    ? `<div class="confirm" role="alert"><p>「${esc(eventTitle(e))}」の予定を削除しますか？<br>回答と成績も消えます。もとにもどせません。</p>
        <div class="btn-row"><button type="button" class="btn danger" data-act="del-yes" data-ev="${esc(e.id)}" ${st.busy['del:' + e.id] ? 'disabled' : ''}>削除する</button>
        <button type="button" class="btn-sm" data-act="del-no">やめる</button></div>${msgLine('del:' + e.id)}</div>`
    : '';
  return `<article class="event ${eventDivClass(e)}${isOpen ? ' opened' : ''}" data-id="${esc(e.id)}">
    <h3>${eventBadges(e)} <span class="etype">${esc(TYPE_LABEL[e.type] ?? e.type ?? '')}</span>
      <span class="when">${esc(timeText(e))}</span></h3>
    ${info ? `<p class="info">${info}</p>` : ''}
    ${noteLine(e)}
    <div class="ev-acts">
      <button type="button" class="btn-sm" data-act="open" data-ev="${esc(e.id)}" aria-expanded="${isOpen}">${isOpen ? 'とじる' : e.type === 'match' ? '回答・成績' : '回答'}</button>
      <button type="button" class="btn-sm" data-act="edit" data-ev="${esc(e.id)}">直す</button>
      <button type="button" class="btn-sm" data-act="copy" data-ev="${esc(e.id)}">コピーして作る</button>
      <button type="button" class="btn-sm" data-act="del" data-ev="${esc(e.id)}">削除</button>
    </div>
    ${del}
    ${isOpen ? `<div class="ev-detail">${answerTable(e)}${logList()}${statsTable(e)}</div>` : ''}
  </article>`;
}

// Event cards under one heading per date (今日 marked).
function byDate(list, today) {
  let out = '';
  let last = null;
  for (const e of list) {
    if (e.date !== last) {
      out += `<h4 class="dhead">${e.date === today ? '<span class="today">今日</span> ' : ''}${esc(formatDay(e.date))}</h4>`;
      last = e.date;
    }
    out += eventCard(e, today);
  }
  return out;
}

function filterChips() {
  const chip = (v, label) => `<button type="button" class="chip${v === 'all' ? '' : ` div-${v}`}" data-filter="${v}" aria-pressed="${st.filter === v}">${esc(label)}</button>`;
  return `<div class="chips" role="group" aria-label="部門でしぼる">${chip('all', 'すべて')}${DIVISIONS.map(d => chip(d, DIVISION_LABEL[d])).join('')}</div>`;
}

// ---------------- 2026 import ----------------
async function loadImport() {
  st.imp = { state: 'loading' };
  paint();
  try {
    const [data, saved] = await Promise.all([
      loadImportData(IMPORT_YEAR), getLegacyGoals(IMPORT_YEAR),
      st.members ? null : listMembers().then(ms => { st.members = ms; }),
    ]);
    const totals = new Map();
    for (const m of data.matches || []) {
      if (!m.date || yearOf(m.date) !== IMPORT_YEAR) continue;
      for (const s of parseScorers(m.scorers)) totals.set(s.name, (totals.get(s.name) || 0) + s.goals);
    }
    const roster = (data.roster || []).map(p => ({ num: p.num, name: p.name }));
    const rows = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'))
      .map(([name, goals]) => ({ name, goals, memberId: matchScorer(name, st.members, roster) || '' }));
    st.imp = { state: 'ready', rows, saved };
  } catch (e) {
    console.warn(e);
    st.imp = { state: 'error' };
  }
  paint();
}

function importSummary() {
  const sum = new Map();
  for (const r of st.imp.rows) if (r.memberId) sum.set(r.memberId, (sum.get(r.memberId) || 0) + r.goals);
  return { members: sum.size, goals: [...sum.values()].reduce((a, b) => a + b, 0) };
}

function importPanel() {
  const imp = st.imp;
  let body;
  if (!imp || imp.state === 'loading') body = '<p class="loading">読みこみ中…</p>';
  else if (imp.state === 'error') {
    body = `<p class="error" role="alert">試合のデータを読みこめませんでした</p>
      <button type="button" class="btn-sm" data-act="imp-retry">もう一度</button>`;
  } else {
    const sum = importSummary();
    const savedN = Object.keys(imp.saved || {}).length;
    const ms = [...(st.members || [])].sort((a, b) => {
      const s = m => (m.divisions || []).includes('sosaichi') ? 0 : 1;
      return s(a) - s(b) || a.nickname.localeCompare(b.nickname, 'ja');
    });
    const label = m => `${m.nickname}${m.numbers?.sosaichi != null ? `（${m.numbers.sosaichi}）` : ''}`;
    body = `<p class="small muted">HPの試合結果（${IMPORT_YEAR}年）の得点者を、メンバーに入れます。だれか分からない名前は「えらばない」のままでOK（保存しません）。もう一度保存すると上書きします。</p>
      ${savedN ? `<p class="small">保存ずみ：${savedN}人・合計${Object.values(imp.saved).reduce((a, b) => a + (b || 0), 0)}点</p>` : ''}
      <ul class="plain imp">${imp.rows.map((r, i) => `<li class="irow"><span class="iname">${esc(r.name)}</span><b class="igoals">${r.goals}点</b>
        <select data-imp="${i}" data-k="imp-${i}" aria-label="${esc(r.name)} のメンバー">${opt('', 'えらばない', !r.memberId)}${
          ms.map(m => opt(m.id, label(m), r.memberId === m.id)).join('')}</select></li>`).join('')}</ul>
      <p class="imp-sum"><b>${sum.members}人・合計${sum.goals}点を保存します</b></p>
      <button type="button" class="btn" data-act="imp-save" ${st.busy.imp ? 'disabled' : ''}>保存する</button>
      ${msgLine('imp')}`;
  }
  return `<details class="card imp-panel" ${imp ? 'open' : ''}>
    <summary>${IMPORT_YEAR}年の得点を取り込む</summary>${imp ? body : ''}</details>`;
}

async function saveImport() {
  delete st.msg.imp;
  st.busy.imp = true;
  paint();
  try {
    const r = await saveLegacyGoals(IMPORT_YEAR, st.imp.rows.filter(x => x.memberId).map(x => ({ memberId: x.memberId, goals: x.goals })),
      { division: 'sosaichi', clearIds: Object.keys(st.imp.saved || {}) });
    st.imp.saved = await getLegacyGoals(IMPORT_YEAR);
    st.msg.imp = { text: `保存しました（${r.members}人・合計${r.goals}点）`, ok: true };
  } catch (e) {
    console.warn(e);
    st.msg.imp = { text: failText(e) };
  }
  delete st.busy.imp;
  paint();
}

// ---------------- view ----------------
export function render(state) {
  start();
  if (st.error && !st.events) {
    return `<section class="card"><h2>予定の管理</h2><p class="muted">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p></section>`;
  }
  if (!st.events) return `<section class="card"><h2>予定の管理</h2><p class="loading">読みこみ中…</p></section>`;
  const today = todayJST();
  const shown = st.events.filter(e => st.filter === 'all' || eventDivisions(e).includes(st.filter));
  const next = shown.filter(e => e.date >= today);
  const past = shown.filter(e => e.date < today).reverse();
  return `<section class="card admin-events">
      <h2>予定の管理</h2>
      ${filterChips()}
      ${msgLine('top')}
      ${st.form ? formView() : '<button type="button" class="btn" data-act="new">＋ 新しい予定</button>'}
      <h3 class="year">これからの予定（${next.length}）</h3>
      ${next.length ? byDate(next, today) : '<p class="muted">ありません</p>'}
    </section>
    <details class="card past" ${st.showPast ? 'open' : ''}>
      <summary>過去の予定（${past.length}）</summary>
      ${st.showPast ? (past.length ? byDate(past, today) : '<p class="muted">ありません</p>') : ''}
    </details>
    ${importPanel()}`;
}

// Re-render from state; keeps focus (and the caret) on the same input.
function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'a-events' || !view.state.session) return;
  const a = document.activeElement;
  const key = a && view.root.contains(a) ? a.dataset.k : null;
  let sel = null;
  try { sel = key && a.selectionStart != null ? [a.selectionStart, a.selectionEnd] : null; } catch { sel = null; }
  view.root.innerHTML = render(view.state);
  wire();
  if (key) {
    const el = view.root.querySelector(`[data-k="${CSS.escape(key)}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      try { if (sel) el.setSelectionRange(...sel); } catch { /* number/date inputs */ }
    }
  }
}

function wire() {
  const { root, state } = view;
  const adminId = state.session.member.id;
  const evOf = el => st.events?.find(x => x.id === el.dataset.ev);

  for (const b of root.querySelectorAll('[data-filter]')) {
    b.addEventListener('click', () => { st.filter = b.dataset.filter; paint(); });
  }
  root.querySelector('[data-act="new"]')?.addEventListener('click', () => { delete st.msg.top; openForm('new'); });

  const form = root.querySelector('.ev-form');
  if (form) {
    for (const el of form.querySelectorAll('[data-f]')) {
      const upd = () => { st.form.data[el.dataset.f] = el.value; };
      el.addEventListener('input', upd);
      el.addEventListener('change', upd);
    }
    for (const el of form.querySelectorAll('[data-div]')) {
      el.addEventListener('change', () => {
        st.form.data.divisions = DIVISIONS.filter(v => form.querySelector(`[data-div="${v}"]`).checked);
      });
    }
    form.addEventListener('submit', ev => { ev.preventDefault(); if (!st.form.busy) submitForm(); });
    form.querySelector('[data-act="form-cancel"]').addEventListener('click', () => { st.form = null; paint(); });
  }

  for (const b of root.querySelectorAll('[data-act="open"]')) b.addEventListener('click', () => openEvent(b.dataset.ev));
  for (const b of root.querySelectorAll('[data-act="edit"]')) b.addEventListener('click', () => { delete st.msg.top; const e = evOf(b); if (e) openForm('edit', e); });
  for (const b of root.querySelectorAll('[data-act="copy"]')) b.addEventListener('click', () => { delete st.msg.top; const e = evOf(b); if (e) openForm('copy', e); });
  for (const b of root.querySelectorAll('[data-act="del"]')) b.addEventListener('click', () => { st.confirmDel = b.dataset.ev; paint(); });
  root.querySelector('[data-act="del-no"]')?.addEventListener('click', () => { st.confirmDel = null; paint(); });
  root.querySelector('[data-act="del-yes"]')?.addEventListener('click', async ev => {
    const e = evOf(ev.currentTarget);
    if (!e) return;
    const key = 'del:' + e.id;
    st.busy[key] = true;
    delete st.msg[key];
    paint();
    try {
      await deleteEvent(e.id);
      if (st.open === e.id) closeEvent();
      if (st.form?.id === e.id) st.form = null;
      st.confirmDel = null;
      st.msg.top = { text: `「${eventTitle(e)}」を削除しました`, ok: true };
    } catch (err) {
      console.warn(err);
      st.msg[key] = { text: failText(err) };
    }
    delete st.busy[key];
    paint();
  });

  const openEv = st.events?.find(x => x.id === st.open);
  for (const s of root.querySelectorAll('select[data-ans]')) {
    s.addEventListener('change', () => { if (openEv) changeAnswer(openEv, s.dataset.ans, s.value, adminId); });
  }
  for (const inp of root.querySelectorAll('input[data-stat]')) {
    inp.addEventListener('input', () => {
      (st.draft[inp.dataset.stat] ??= {})[inp.dataset.sk] = inp.value;
      delete st.msg.statsSaved;
    });
  }
  root.querySelector('[data-act="stat-add"]')?.addEventListener('click', () => {
    const id = root.querySelector('[data-k="st-add"]').value;
    if (id && !st.added.includes(id)) { st.added.push(id); paint(); }
  });
  root.querySelector('[data-act="stat-save"]')?.addEventListener('click', () => { if (openEv && !st.busy.stats) saveStats(openEv); });

  const past = root.querySelector('details.past');
  past?.addEventListener('toggle', () => {
    if (past.open === st.showPast) return;
    st.showPast = past.open;
    paint();
  });

  const imp = root.querySelector('details.imp-panel');
  imp?.addEventListener('toggle', () => {
    if (imp.open && !st.imp) loadImport();
    else if (!imp.open && st.imp && st.imp.state !== 'loading') { st.imp = null; delete st.msg.imp; paint(); }
  });
  root.querySelector('[data-act="imp-retry"]')?.addEventListener('click', () => loadImport());
  for (const s of root.querySelectorAll('select[data-imp]')) {
    s.addEventListener('change', () => { st.imp.rows[Number(s.dataset.imp)].memberId = s.value; delete st.msg.imp; paint(); });
  }
  root.querySelector('[data-act="imp-save"]')?.addEventListener('click', () => { if (!st.busy.imp) saveImport(); });
}

export function bind(root, state) {
  view = { root, state };
  if (st.members) loadMembers(); // coming back to the tab: the member list may have changed
  wire();
}
