// 催促 (admin): per-division reminder text to copy into LINE.
import { watchEvents, watchAnswers, listMembers } from '../data.js';
import { DIVISIONS, DIVISION_LABEL, eventDivisions } from '../logic/labels.js';
import { todayJST } from '../logic/dates.js';
import { reminderText } from '../logic/reminder.js';
import { SITE_URL } from '../config.js';
import { esc, showToast, copyText } from './html.js';

const st = { gen: 0, started: false, events: null, members: null, error: null, division: null, answers: null, answersError: false, answersKey: '' };
let unsubEvents = null;
let unsubAnswers = null;
let view = null;

export function reset() {
  st.gen++;
  unsubEvents?.(); unsubAnswers?.();
  unsubEvents = unsubAnswers = null;
  Object.assign(st, { started: false, events: null, members: null, error: null, division: null, answers: null, answersError: false, answersKey: '' });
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
  const chips = DIVISIONS.map(d => `<button type="button" class="chip div-${d}" data-div="${d}" aria-pressed="${st.division === d}">${esc(DIVISION_LABEL[d])}</button>`).join('');
  let body = '<p class="muted small">部門をえらぶと、未回答・未定の人の文章が出ます</p>';
  if (st.division) {
    if (st.answersError) body = '<p class="error" role="alert">回答を読みこめませんでした</p>';
    else if (!st.events || !st.members || !st.answers) body = '<p class="muted small">読みこみ中…</p>';
    else {
      const text = reminderText(st.division, st.events, st.members, st.answers, todayJST(), SITE_URL);
      body = text === null ? '<p class="muted">今は催促する人はいません</p>'
        : `<textarea class="remind-text" readonly aria-label="催促の文章">${esc(text)}</textarea>
           <button type="button" class="btn" data-act="copy">コピー</button>`;
    }
  }
  return `${head}<div class="chips" role="group" aria-label="部門">${chips}</div>${body}</section>`;
}

function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'a-remind' || !view.state.session) return;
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
  root.querySelector('[data-act="copy"]')?.addEventListener('click', () => copy(root));
}

export function bind(root, state) {
  view = { root, state };
  wire();
}
