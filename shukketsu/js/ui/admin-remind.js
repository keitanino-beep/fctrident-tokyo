// 催促 (admin): per-division text to copy into LINE: 展開 (who is coming, one event or all upcoming)
// or 催促 (only the people who have not answered / are undecided).
import { watchEvents, watchAnswers, listMembers } from '../data.js';
import { DIVISIONS, DIVISION_LABEL, TYPE_LABEL, eventDivisions } from '../logic/labels.js';
import { todayJST, formatDay } from '../logic/dates.js';
import { reminderText, shareText } from '../logic/reminder.js';
import { SITE_URL } from '../config.js';
import { esc, showToast, copyText } from './html.js';

const st = { gen: 0, started: false, events: null, members: null, error: null, division: null, answers: null, answersError: false, answersKey: '', mode: 'share', target: 'all' };
let unsubEvents = null;
let unsubAnswers = null;
let view = null;

export function reset() {
  st.gen++;
  unsubEvents?.(); unsubAnswers?.();
  unsubEvents = unsubAnswers = null;
  Object.assign(st, { started: false, events: null, members: null, error: null, division: null, answers: null, answersError: false, answersKey: '', mode: 'share', target: 'all' });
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

function upcoming() {
  const today = todayJST();
  return (st.events || []).filter(e => eventDivisions(e).includes(st.division) && e.date >= today);
}

// listen to answers of the chosen division's upcoming events (resubscribe only when the set changes)
function syncAnswers() {
  if (!st.division || !st.events) return;
  const ids = upcoming().map(e => e.id);
  const key = st.division + ':' + ids.join(',');
  if (key === st.answersKey) return;
  unsubAnswers?.();
  st.answersKey = key;
  st.answers = null;
  st.answersError = false;
  if (!ids.length) { st.answers = {}; unsubAnswers = null; return; }
  unsubAnswers = watchAnswers(ids, (map, { complete }) => { if (st.answersKey === key && complete) { st.answers = { ...map }; paint(); } },
    e => { console.warn(e); st.answersError = true; paint(); });
}

export function render() {
  start();
  const head = '<section class="card"><h2>催促</h2>';
  if (st.error) return `${head}<p class="error" role="alert">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p></section>`;
  const modes = [['share', '展開（出席者）'], ['remind', '催促（未回答・未定）']].map(([m, label]) =>
    `<button type="button" class="chip" data-mode="${m}" aria-pressed="${st.mode === m}">${label}</button>`).join('');
  const chips = DIVISIONS.map(d => `<button type="button" class="chip div-${d}" data-div="${d}" aria-pressed="${st.division === d}">${esc(DIVISION_LABEL[d])}</button>`).join('');
  let body = `<p class="muted small">部門をえらぶと、${st.mode === 'share' ? '予定ごとの出席者' : '未回答・未定の人'}の文章が出ます</p>`;
  if (st.division) {
    if (st.answersError) body = '<p class="error" role="alert">回答を読みこめませんでした</p>';
    else if (!st.events || !st.members || !st.answers) body = '<p class="muted small">読みこみ中…</p>';
    else {
      const list = upcoming();
      if (st.target !== 'all' && !list.some(e => e.id === st.target)) st.target = 'all';
      const text = st.mode === 'share'
        ? shareText(st.division, st.target === 'all' ? list : list.filter(e => e.id === st.target), st.members, st.answers, SITE_URL)
        : reminderText(st.division, st.events, st.members, st.answers, todayJST(), SITE_URL);
      const pick = st.mode === 'share' && list.length ? `<label class="remind-pick">予定
          <select data-k="target">${[['all', `これからの予定すべて（${list.length}件）`],
            ...list.map(e => [e.id, `${formatDay(e.date)} ${e.start || ''} ${e.place || ''} ${TYPE_LABEL[e.type] ?? ''}${eventDivisions(e).length > 1 ? '【合同】' : ''}`])]
            .map(([v, l]) => `<option value="${esc(v)}" ${st.target === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : '';
      body = text === null
        ? `<p class="muted">${st.mode === 'share' ? 'これからの予定はありません' : '今は催促する人はいません'}</p>`
        : `${pick}<textarea class="remind-text" readonly aria-label="${st.mode === 'share' ? '展開' : '催促'}の文章">${esc(text)}</textarea>
           <button type="button" class="btn" data-act="copy">コピー</button>`;
    }
  }
  return `${head}<div class="chips" role="group" aria-label="文章の種類">${modes}</div>
    <div class="chips" role="group" aria-label="部門">${chips}</div>${body}</section>`;
}

// A repaint while the event select is open would close the phone's picker: wait until it loses focus.
let deferred = false;
function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'a-remind' || !view.state.session) return;
  const a = document.activeElement;
  if (a && a.tagName === 'SELECT' && view.root.contains(a)) { deferred = true; return; }
  deferred = false;
  view.root.innerHTML = render();
  wire();
}

async function copy(root) {
  const text = root.querySelector('.remind-text')?.value;
  if (!text) return;
  const ok = await copyText(text);
  showToast(ok ? 'コピーしました' : 'コピーできませんでした。文章を長押ししてコピーしてください');
}

function wire() {
  const { root } = view;
  for (const b of root.querySelectorAll('[data-div]')) {
    b.addEventListener('click', () => { st.division = b.dataset.div; syncAnswers(); paint(); });
  }
  for (const b of root.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => { st.mode = b.dataset.mode; paint(); });
  }
  const target = root.querySelector('[data-k="target"]');
  target?.addEventListener('change', () => { st.target = target.value; target.blur(); paint(); });
  target?.addEventListener('blur', () => { if (deferred) paint(); });
  root.querySelector('[data-act="copy"]')?.addEventListener('click', () => copy(root));
}

export function bind(root, state) {
  view = { root, state };
  wire();
}
