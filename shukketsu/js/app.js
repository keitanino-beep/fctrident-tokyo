// App shell: state, tabs, render loop.
// Each tab view is a module with `render(state) → string` and `bind(root, state)`.
// Later tasks replace the placeholders in VIEWS with real ui modules. A view may export
// reset(), called when the logged-in member changes (drop listeners / cached data).
// Views can call `state.rerender()` and `state.setTab(name)` (no need to import app.js).
import { IS_CONFIGURED } from './config.js';
import { watchSession, logout } from './data.js';
import * as loginView from './ui/login.js';
import * as myPageView from './ui/mypage.js';
import * as eventsView from './ui/events.js';
import * as adminEventsView from './ui/admin-events.js';
import * as adminRemindView from './ui/admin-remind.js';
import * as adminAttendanceView from './ui/admin-attendance.js';
import * as adminFeesView from './ui/admin-fees.js';
import * as adminMembersView from './ui/admin-members.js';
import * as adminPhotosView from './ui/admin-photos.js';
import { esc } from './ui/html.js';

export const PLAYER_TABS = [
  { name: 'mypage', label: 'マイページ' },
  { name: 'events', label: '予定' },
];
export const ADMIN_TABS = [
  { name: 'a-events', label: '予定の管理' },
  { name: 'a-remind', label: '催促' },
  { name: 'a-attendance', label: '出席率' },
  { name: 'a-fees', label: '会費' },
  { name: 'a-members', label: 'メンバー' },
  { name: 'a-photos', label: '写真' },
];

function placeholder(title) {
  return {
    render: () => `<section class="card"><h2>${esc(title)}</h2><p class="muted">準備中</p></section>`,
    bind() {},
  };
}

export const VIEWS = {
  mypage: myPageView,
  events: eventsView,
  ...Object.fromEntries(ADMIN_TABS.map(t => [t.name, placeholder(t.label)])),
  'a-events': adminEventsView,
  'a-remind': adminRemindView,
  'a-attendance': adminAttendanceView,
  'a-fees': adminFeesView,
  'a-members': adminMembersView,
  'a-photos': adminPhotosView,
};

export const state = {
  ready: false,        // first session check done
  session: null,       // {member, isAdmin} | null
  error: null,         // session load error (network)
  tab: 'mypage',
  loginMode: 'login',
  rerender: () => render(),
  setTab: name => setTab(name),
};

const root = document.getElementById('app');
let shownLogin = false;

function allowedTabs() {
  return state.session?.isAdmin ? [...PLAYER_TABS, ...ADMIN_TABS] : PLAYER_TABS;
}

export function setTab(name) {
  const ok = allowedTabs().some(t => t.name === name);
  state.tab = ok ? name : 'mypage';
  history.replaceState(null, '', state.tab === 'mypage' ? location.pathname + location.search : `#${state.tab}`);
  render();
  window.scrollTo(0, 0);
}

function tabButtons(tabs) {
  return tabs.map(t => `<button type="button" class="tab" data-tab="${t.name}" aria-current="${t.name === state.tab ? 'page' : 'false'}">${esc(t.label)}</button>`).join('');
}

function shell() {
  const { member, isAdmin } = state.session;
  return `
  <header class="top">
    <div class="brand">TRIDENT<small>出欠</small></div>
    <div class="me"><span class="me-name">${esc(member.nickname)}</span>
      <button type="button" class="btn-sm" data-act="logout">ログアウト</button></div>
  </header>
  <nav class="tabs" aria-label="メニュー">${tabButtons(PLAYER_TABS)}</nav>
  ${isAdmin ? `<nav class="tabs admin" aria-label="管理"><span class="tabs-label">管理</span>${tabButtons(ADMIN_TABS)}</nav>` : ''}
  <main id="view"></main>`;
}

export function render() {
  if (!IS_CONFIGURED) {
    root.innerHTML = `<div class="card msg"><p>まだ準備中です。（Firebase の設定がまだです）</p></div>`;
    return;
  }
  if (!state.ready) {
    root.innerHTML = `<p class="loading">読みこみ中…</p>`;
    return;
  }
  if (state.error && !state.session) {
    root.innerHTML = `<div class="card msg"><p>読みこめませんでした。電波のよいところで、もう一度ひらいてください。</p>
      <button type="button" class="btn" data-act="reload">もう一度</button></div>`;
    root.querySelector('[data-act="reload"]').addEventListener('click', () => location.reload());
    shownLogin = false;
    return;
  }
  if (!state.session) {
    if (shownLogin) return; // keep what the player typed
    root.innerHTML = loginView.render(state);
    loginView.bind(root, state);
    shownLogin = true;
    return;
  }
  shownLogin = false;
  root.innerHTML = shell();
  root.querySelector('[data-act="logout"]').addEventListener('click', () => logout());
  for (const b of root.querySelectorAll('[data-tab]')) b.addEventListener('click', () => setTab(b.dataset.tab));
  const view = VIEWS[state.tab] || VIEWS.mypage;
  const main = root.querySelector('#view');
  main.innerHTML = view.render(state);
  view.bind(main, state);
}

function start() {
  window.__shukketsuStarted = true;
  render();
  if (!IS_CONFIGURED) return;
  watchSession((session, error) => {
    const wasIn = !!state.session;
    // another member (or logged out): views drop their listeners and cached data
    if (state.session?.member.id !== session?.member.id) {
      for (const v of Object.values(VIEWS)) v.reset?.();
    }
    state.ready = true;
    state.session = session;
    state.error = error || null;
    if (session && !wasIn) {
      const want = location.hash.slice(1);
      state.tab = allowedTabs().some(t => t.name === want) ? want : 'mypage';
    }
    if (!session) {
      state.tab = 'mypage';
      state.loginMode = 'login';
    }
    render();
  });
}

start();
