// 写真 (admin): pick a member -> the photos shown on his/her My Page, with ［外す］.
// Below: pick a gallery date -> photos of that day with ［この人を足す］. Saved in photoFixes.
import { listMembers, loadPhotoIndex, getMyPhotoFixes, setPhotoFix, setMemberName, UserError, MSG } from '../data.js';
import { formatDay } from '../logic/dates.js';
import { photosFor, rosterNames } from '../logic/photos.js';
import { esc, divBadge } from './html.js';

const FRESH = { gen: 0, started: false, members: null, index: null, error: false,
  memberId: '', fixes: null, fixesError: false, date: '', busy: {}, msg: '', naming: false };
const st = { ...FRESH, busy: {} };
let view = null;

export function reset() {
  Object.assign(st, FRESH, { gen: st.gen + 1, busy: {} });
  view = null;
}

function start() {
  if (st.started) return;
  st.started = true;
  const gen = st.gen;
  Promise.all([listMembers(), loadPhotoIndex()]).then(([members, index]) => {
    if (gen !== st.gen) return;
    st.members = members;
    st.index = index;
    st.date = dates()[0] ?? '';
    paint();
  }, e => { if (gen !== st.gen) return; console.warn(e); st.error = true; paint(); });
}

// distinct gallery dates, newest first
function dates() {
  return [...new Set((st.index?.photos || []).map(p => p.date).filter(Boolean))].sort().reverse();
}

function loadFixes() {
  const gen = st.gen, id = st.memberId;
  st.fixesError = false;
  return getMyPhotoFixes(id).then(f => {
    if (gen !== st.gen || id !== st.memberId) return;
    st.fixes = f || { added: [], removed: [] };
    paint();
  }, e => {
    if (gen !== st.gen || id !== st.memberId) return;
    console.warn(e);
    st.fixesError = true;
    paint();
  });
}

const thumb = p => `<img src="../${esc(p.thumb || p.path)}" alt="" loading="lazy">`;

function tile(p, act, label) {
  const busy = st.busy[p.path];
  return `<div class="fix-ph">
    <a class="ph" href="../${esc(p.path)}" target="_blank" rel="noopener" aria-label="${esc(p.date ?? '')} の写真を大きく見る">${thumb(p)}</a>
    <button type="button" class="btn-sm" data-fix="${act}" data-path="${esc(p.path)}"${busy ? ' disabled' : ''}>${label}</button>
  </div>`;
}

function memberPart(member) {
  if (st.fixesError) return '<p class="error" role="alert">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p>';
  if (!st.fixes) return '<p class="muted small">読みこみ中…</p>';
  const shown = photosFor(member, st.index, st.fixes);
  const shownSet = new Set(shown.map(p => p.path));
  const byPath = new Map((st.index.photos || []).map(p => [p.path, p]));
  const removed = (st.fixes.removed || []).map(path => byPath.get(path) || { path }).filter(p => !shownSet.has(p.path));
  const dayPhotos = (st.index.photos || []).filter(p => p.date === st.date && !shownSet.has(p.path));
  const dateSelect = dates().length
    ? `<select name="date" aria-label="ギャラリーの日付">${dates().map(d => `<option value="${esc(d)}"${d === st.date ? ' selected' : ''}>${esc(d.slice(0, 4))}年${esc(formatDay(d))}</option>`).join('')}</select>`
    : '<span class="muted">ギャラリーの写真がまだありません</span>';
  return `<p><b>${esc(member.nickname)}</b> さんのマイページに出る写真 <b>${shown.length}枚</b></p>
    ${shown.length ? `<div class="fix-grid">${shown.map(p => tile(p, 'remove', '外す')).join('')}</div>` : '<p class="muted">写真はありません</p>'}
    ${removed.length ? `<details class="fix-removed"><summary>外した写真 ${removed.length}枚</summary>
      <div class="fix-grid">${removed.map(p => tile(p, 'clear', 'もどす')).join('')}</div></details>` : ''}
    <p class="error" role="alert">${esc(st.msg)}</p>
    <h3 class="fix-h">写真を足す</h3>
    <p class="muted small">ギャラリーの日付をえらんで、この人が写っている写真を足します。</p>
    <div class="add-row">${dateSelect}</div>
    ${st.date ? (dayPhotos.length ? `<div class="fix-grid">${dayPhotos.map(p => tile(p, 'add', 'この人を足す')).join('')}</div>`
      : '<p class="muted">この日の写真は、もう全部出ています</p>') : ''}`;
}

// Real name -> past seasons' photos (their numbers belong to that season, not to today's)
function namePart(member) {
  const taken = new Map(st.members.filter(m => m.name && m.id !== member.id).map(m => [m.name, m.nickname]));
  const names = rosterNames(st.index.rosters);
  if (member.name && !names.includes(member.name)) names.push(member.name);
  return `<label class="small">2026年のメンバー表の名前
      <select name="realname"${st.naming ? ' disabled' : ''}>
        <option value="">まだえらんでいません</option>
        ${names.map(n => `<option value="${esc(n)}"${n === member.name ? ' selected' : ''}${taken.has(n) ? ' disabled' : ''}>${esc(n)}${taken.has(n) ? `（${esc(taken.get(n))}さん）` : ''}</option>`).join('')}
      </select></label>
    <p class="muted small">2026年の写真は、この名前の人が2026年につけていた背番号で出します。今の背番号を変えても、写真は変わりません。</p>`;
}

export function render() {
  start();
  const head = '<section class="card admin-photos"><h2>写真</h2>';
  if (st.error) return `${head}<p class="error" role="alert">読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p></section>`;
  if (!st.members) return `${head}<p class="muted small">読みこみ中…</p></section>`;
  const member = st.members.find(m => m.id === st.memberId);
  const select = `<select name="member" aria-label="選手">
      <option value="">選手をえらぶ…</option>
      ${st.members.map(m => `<option value="${esc(m.id)}"${m.id === st.memberId ? ' selected' : ''}>${esc(m.nickname)}</option>`).join('')}</select>`;
  const nums = member ? (member.divisions || []).map(d => `${divBadge(d)} ${member.numbers?.[d] != null ? `${esc(member.numbers[d])}番` : '番号なし'}`).join('　') : '';
  return `${head}<p class="muted small">自動で出した写真を、ここで直せます。2026年の写真は名前で、2027年からの写真は背番号で出します。</p>
    <div class="add-row">${select}</div>
    ${member ? `<p class="small">${nums}</p>${namePart(member)}${memberPart(member)}` : unnamedPart()}</section>`;
}

function unnamedPart() {
  const list = st.members.filter(m => !m.name && (m.divisions || []).includes('sosaichi'));
  return list.length ? `<p class="small">2026年の名前をまだえらんでいない人（ソサイチ）：${list.map(m => esc(m.nickname)).join('、')}</p>` : '';
}

function paint() {
  if (!view || !view.root.isConnected || view.state.tab !== 'a-photos' || !view.state.session) return;
  const open = view.root.querySelector('.fix-removed')?.open;
  view.root.innerHTML = render();
  if (open) { const d = view.root.querySelector('.fix-removed'); if (d) d.open = true; }
  wire();
}

async function fix(path, action) {
  const gen = st.gen, id = st.memberId;
  st.busy[path] = true; st.msg = ''; paint();
  try {
    await setPhotoFix(id, path, action);
    if (gen !== st.gen || id !== st.memberId) return;
    delete st.busy[path];
    await loadFixes();
  } catch (e) {
    if (gen !== st.gen || id !== st.memberId) return;
    console.warn(e);
    delete st.busy[path];
    st.msg = e instanceof UserError ? e.message : MSG.failed;
    paint();
  }
}

async function saveName(name) {
  const gen = st.gen, id = st.memberId;
  st.naming = true; st.msg = ''; paint();
  try {
    await setMemberName(id, name);
    if (gen !== st.gen) return;
    const m = st.members.find(x => x.id === id);
    if (m) m.name = name;
  } catch (e) {
    if (gen !== st.gen) return;
    console.warn(e);
    st.msg = e instanceof UserError ? e.message : MSG.failed;
  }
  st.naming = false;
  paint();
}

function wire() {
  const { root } = view;
  root.querySelector('[name="member"]')?.addEventListener('change', e => {
    st.memberId = e.target.value; st.fixes = null; st.busy = {}; st.msg = '';
    if (st.memberId) loadFixes();
    paint();
  });
  root.querySelector('[name="realname"]')?.addEventListener('change', e => saveName(e.target.value));
  root.querySelector('[name="date"]')?.addEventListener('change', e => { st.date = e.target.value; paint(); });
  for (const b of root.querySelectorAll('[data-fix]')) b.addEventListener('click', () => fix(b.dataset.path, b.dataset.fix));
}

export function bind(root, state) {
  view = { root, state };
  wire();
  if (st.members) refreshMembers(); // the members tab may have changed numbers or deleted someone
}

function refreshMembers() {
  const gen = st.gen;
  listMembers().then(ms => {
    if (gen !== st.gen) return;
    st.members = ms;
    if (!ms.some(m => m.id === st.memberId)) { st.memberId = ''; st.fixes = null; }
    paint();
  }, e => console.warn(e));
}
