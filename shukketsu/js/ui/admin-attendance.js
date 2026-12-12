// 出席率 (admin): per-division ranking of join count / eligible events / %.
import { watchEvents, watchAnswers, listMembers } from '../data.js';
import { DIVISIONS, DIVISION_LABEL } from '../logic/labels.js';
import { todayJST } from '../logic/dates.js';
import { ranking, attendanceFor } from '../logic/attendance.js';
import { esc } from './html.js';

const st = { gen: 0, started: false, events: null, members: null, error: null, division: 'sosaichi', answers: null, answersError: false, answersKey: null };
let unsubEvents = null;
let unsubAnswers = null;
let view = null;

export function reset() {
  st.gen++;
  unsubEvents?.(); unsubAnswers?.();
  unsubEvents = unsubAnswers = null;
  Object.assign(st, { started: false, events: null, members: null, error: null, division: 'sosaichi', answers: null, answersError: false, answersKey: null });
  view = null;
}

function start() {
  if (st.started) return;
  st.started = true;
  unsubEvents = watchEvents('all', events => { st.events = events; st.error = null; syncAnswers(); paint(); },
    e => { console.warn(e); st.error = true; paint(); });
  const gen = ++st.gen;
  listMembers().then(ms => { if (gen === st.gen) { st.members = ms; paint(); } }, e => { if (gen !== st.gen) return; console.warn(e); st.error = true; paint(); });
}

// answers of every past event (all divisions: the 全部門 column needs them)
function syncAnswers() {
  if (!st.events) return;
  const today = todayJST();
  const ids = st.events.filter(e => e.date < today).map(e => e.id);
  const key = ids.join(',');
  if (key === st.answersKey) return;
  unsubAnswers?.();
  st.answersKey = key;
  st.answers = null;
  st.answersError = false;
  if (!ids.length) { st.answers = {}; unsubAnswers = null; return; }
  unsubAnswers = watchAnswers(ids, (map, { complete }) => { if (st.answersKey === key && complete) { st.answers = { ...map }; paint(); } },
    e => { console.warn(e); st.answersError = true; paint(); });
}

const pct = r => (r === null ? '—' : `${Math.round(r * 100)}%`);

export function render() {
  start();
  const head = '<section class="card"><h2>出席率</h2>';
  if (st.error) return `${head}<p class="error" role="alert">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p></section>`;
  const sel = `<label>部門 <select data-k="div" aria-label="部門">${DIVISIONS.map(d =>
    `<option value="${d}"${d === st.division ? ' selected' : ''}>${esc(DIVISION_LABEL[d])}</option>`).join('')}</select></label>`;
  let body;
  if (st.answersError) body = '<p class="error" role="alert">回答を読みこめませんでした</p>';
  else if (!st.events || !st.members || !st.answers) body = '<p class="muted small">読みこみ中…</p>';
  else {
    const today = todayJST();
    const rows = ranking(st.division, st.members, st.events, st.answers, today);
    const byId = Object.fromEntries(st.members.map(m => [m.id, m]));
    const multi = rows.some(r => (byId[r.memberId].divisions || []).length >= 2);
    const tr = rows.map(r => {
      let all = '';
      if (multi) {
        const m = byId[r.memberId];
        if ((m.divisions || []).length >= 2) {
          const a = attendanceFor(m, st.events, st.answers, today).all;
          all = `${a.joined}/${a.total}（${pct(a.rate)}）`;
        }
      }
      return `<tr><td>${esc(r.nickname)}</td><td>${r.joined}</td><td>${r.total}</td><td>${pct(r.rate)}</td>${multi ? `<td>${esc(all)}</td>` : ''}</tr>`;
    }).join('');
    body = rows.length ? `<div class="table-wrap"><table class="rank"><thead><tr><th scope="col">ニックネーム</th><th scope="col">参加回数</th><th scope="col">対象</th><th scope="col">%</th>${multi ? '<th scope="col">全部門</th>' : ''}</tr></thead><tbody>${tr}</tbody></table></div>`
      : '<p class="muted">この部門のメンバーはいません</p>';
  }
  return `${head}${sel}${body}</section>`;
}

function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'a-attendance' || !view.state.session) return;
  view.root.innerHTML = render();
  wire();
}

function wire() {
  view.root.querySelector('[data-k="div"]')?.addEventListener('change', e => { st.division = e.target.value; paint(); });
}

export function bind(root, state) {
  view = { root, state };
  wire();
}
