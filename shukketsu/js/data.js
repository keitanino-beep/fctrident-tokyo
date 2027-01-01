// All Firestore / Auth reads and writes. The rules (firestore.rules) check the exact
// batch shapes below — change them together.
import { auth, db, fbAuth, fbStore } from './firebase.js';
import { validateNickname, nicknameKey, hiddenEmail, validatePassword, newResetCode } from './logic/auth-util.js';
import { DIVISIONS, eventDivisions } from './logic/labels.js';
import { todayJST, answerDeadline, yearOf } from './logic/dates.js';
import { buildCharges } from './logic/fees.js';
import { FEE_KEYS } from './logic/fee-items.js';
import { gameDivision } from './logic/stats.js';

const {
  doc, getDoc, getDocs, setDoc, deleteDoc, collection, collectionGroup, query, where, onSnapshot, writeBatch,
  serverTimestamp, Timestamp, runTransaction, updateDoc, arrayUnion, arrayRemove, deleteField,
} = fbStore;
const { onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, deleteUser } = fbAuth;

// An error whose message can be shown to the player as is.
export class UserError extends Error {}

export const MSG = {
  nameTaken: '名前が使われています',
  badLogin: 'ニックネームかパスワードがちがいます',
  badCode: 'コードがちがうか、期限が切れています',
  codeFormat: 'コードは8ケタの数字です',
  noDivision: '部門を1つ以上えらんでください',
  badNumber: '背番号は0〜999の数字で入れてください',
  network: 'インターネットにつながっていません。もう一度ためしてください',
  tooMany: 'しばらく待ってから、もう一度ためしてください',
  failed: 'うまくいきませんでした。もう一度ためしてください',
  monthExists: 'この月はもう作ってあります',
  badMonth: '月は 2027-01 のように入れてください',
  badAmount: '金額は0〜100000の数字で入れてください',
  noAmount: '金額を1つ以上入れてください',
  memberGone: 'この人は、もう削除されています',
  notSelf: '自分自身は削除できません',
};

function authError(e) {
  switch (e?.code) {
    case 'auth/weak-password': return new UserError(validatePassword(''));
    case 'auth/network-request-failed': return new UserError(MSG.network);
    case 'auth/too-many-requests': return new UserError(MSG.tooMany);
    case 'auth/invalid-credential': case 'auth/wrong-password':
    case 'auth/user-not-found': case 'auth/invalid-email': case 'auth/user-disabled':
      return new UserError(MSG.badLogin);
    default: return e;
  }
}

const normName = s => String(s ?? '').normalize('NFKC').trim();

// ---------------- session ----------------
// While register/reset is between "auth user created" and "batch committed", the
// member doc does not exist yet; the session watcher must not sign that user out.
let suspended = 0;
let evalSeq = 0;
const watchers = new Set();

// loadSession result when uids/{uid} does not exist (yet).
const NO_MAPPING = Symbol('no uids mapping');

async function loadSession(user) {
  const u = await getDoc(doc(db, 'uids', user.uid));
  // A pending (uncommitted) uids doc — e.g. another tab's register / reset batch seen
  // through the shared cache — is not a mapping yet.
  if (!u.exists() || u.metadata.hasPendingWrites) return NO_MAPPING;
  const memberId = u.data().memberId;
  let m;
  try {
    m = await getDoc(doc(db, 'members', memberId));
  } catch (e) {
    // members read is denied when member.uid != auth.uid (replaced by a reset)
    if (e?.code === 'permission-denied') return null;
    throw e;
  }
  if (!m.exists() || m.data().uid !== user.uid) return null;
  const a = await getDoc(doc(db, 'admins', memberId)); // admin rights are per member (survive a reset)
  return { member: { id: memberId, ...m.data() }, isAdmin: a.exists() };
}

async function evaluate() {
  if (suspended) return;
  const seq = ++evalSeq;
  const user = auth.currentUser;
  let session = null, error = null;
  let noMapping = false;
  if (user) {
    try { session = await loadSession(user); } catch (e) { error = e; }
    if (session === NO_MAPPING) { session = null; noMapping = true; }
  }
  if (seq !== evalSeq || suspended || user !== auth.currentUser) return; // stale
  const age = user ? Date.now() - Date.parse(user.metadata?.creationTime) : NaN;
  if (user && noMapping && !error && Math.abs(age) < FRESH_MS) {
    // A brand-new account whose register / reset batch (maybe in another tab, which
    // shares this login) has not landed yet: don't sign it out (that would sign the
    // other tab out mid-batch). Show login and pick the session up when uids/{uid} lands.
    watchPendingUid(user.uid, FRESH_MS - age);
  } else {
    stopPendingUid();
    if (user && !session && !error) {
      // deleted member, or an old account replaced by a password reset
      await signOut(auth).catch(() => {});
    }
  }
  if (error) console.error(error);
  watchMemberDoc(session);
  for (const cb of watchers) cb(session, error);
}

// An auth account younger than this without a uids doc is assumed to be mid register/reset.
const FRESH_MS = 2 * 60 * 1000;
let pendingUid = null, pendingUnsub = null, pendingTimer = null;
function stopPendingUid() {
  pendingUnsub?.();
  clearTimeout(pendingTimer);
  pendingUid = pendingUnsub = pendingTimer = null;
}
// Re-evaluate once uids/{uid} exists, or when the account is no longer fresh (then an
// account that still has no uids doc is signed out). One-shot; evaluate() re-arms it.
function watchPendingUid(uid, msLeft) {
  if (pendingUid === uid) return;
  stopPendingUid();
  pendingUid = uid;
  const fire = () => { stopPendingUid(); evaluate(); };
  pendingTimer = setTimeout(fire, Math.min(Math.max(msLeft, 1000), 2 * FRESH_MS) + 1000);
  // Wait for the server copy: a pending local write (this tab, or another tab via the
  // shared cache) is not committed yet, and loadSession's server reads would fail.
  pendingUnsub = onSnapshot(doc(db, 'uids', uid), { includeMetadataChanges: true }, s => {
    if (s.exists() && !s.metadata.hasPendingWrites) fire();
  }, e => {
    console.warn(e);
    pendingUnsub = null; // dead listener; the timer still re-checks
  });
}

// While logged in, listen to my own member doc. When the admin deletes me (or a password
// reset moves the member to a new login), re-check at once, so an open page goes to login
// even if no other listener notices.
let memberUnsub = null, memberKey = null;
function watchMemberDoc(session) {
  const key = session ? `${session.member.id}/${session.member.uid}` : null;
  if (key === memberKey) return;
  memberUnsub?.();
  memberUnsub = null;
  memberKey = key;
  if (!session) return;
  const { id, uid } = session.member;
  memberUnsub = onSnapshot(doc(db, 'members', id), s => {
    if (!s.exists() || s.data().uid !== uid) evaluate();
  }, e => {
    console.warn(e);
    memberKey = null; // the listener is dead; evaluate() starts a new one if still logged in
    evaluate();
  });
}

// Re-check the session (e.g. a listener got permission-denied because the member was
// deleted or replaced). Signs out if the member is gone; otherwise re-emits the session.
export function recheckSession() {
  return evaluate();
}

// cb({member, isAdmin} | null, error?) on every login / logout / reload.
// Emits null (and signs out) when the member doc is missing or member.uid != auth.uid.
export function watchSession(cb) {
  watchers.add(cb);
  const unsub = onAuthStateChanged(auth, () => evaluate());
  return () => { watchers.delete(cb); unsub(); };
}

async function whileSuspended(fn) {
  suspended++;
  try { return await fn(); } finally {
    suspended--;
    evaluate();
  }
}

// ---------------- login / logout ----------------
export async function login(nickname, password) {
  const key = nicknameKey(normName(nickname));
  if (!key || !password) throw new UserError(MSG.badLogin);
  const snap = await getDoc(doc(db, 'nicknames', key)).catch(e => { throw authError(e); });
  if (!snap.exists()) throw new UserError(MSG.badLogin);
  try {
    await signInWithEmailAndPassword(auth, snap.data().email, password);
  } catch (e) { throw authError(e); }
}

export function logout() {
  return signOut(auth);
}

// ---------------- register ----------------
// numbers: {division: number} for checked divisions (optional each).
export async function register({ nickname, password, divisions, numbers = {} }) {
  const divs = DIVISIONS.filter(d => (divisions || []).includes(d));
  const err = validateNickname(nickname) || validatePassword(password) || (divs.length ? null : MSG.noDivision);
  if (err) throw new UserError(err);
  const nums = {};
  for (const d of divs) {
    const v = numbers[d];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 999) throw new UserError(MSG.badNumber);
    nums[d] = n;
  }
  const name = normName(nickname);
  const key = nicknameKey(name);
  const nickRef = doc(db, 'nicknames', key);
  if ((await getDoc(nickRef)).exists()) throw new UserError(MSG.nameTaken);

  return whileSuspended(async () => {
    if (auth.currentUser) await signOut(auth);
    const email = hiddenEmail();
    let cred;
    try { cred = await createUserWithEmailAndPassword(auth, email, password); } catch (e) { throw authError(e); }
    const uid = cred.user.uid;
    const today = todayJST();
    const b = writeBatch(db);
    b.set(nickRef, { memberId: uid, email, nickname: name });
    b.set(doc(db, 'members', uid), {
      nickname: name,
      divisions: divs,
      divisionsSince: Object.fromEntries(divs.map(d => [d, today])),
      numbers: nums,
      uid,
      createdAt: serverTimestamp(),
    });
    b.set(doc(db, 'uids', uid), { memberId: uid });
    try {
      await b.commit();
    } catch (e) {
      console.error(e);
      await deleteUser(cred.user).catch(() => signOut(auth));
      const taken = await getDoc(nickRef).then(s => s.exists()).catch(() => false);
      throw new UserError(taken ? MSG.nameTaken : MSG.failed);
    }
    // another tab may have signed this login out meanwhile (shared login)
    // (best effort: the data is saved, so a failure here just leaves the login screen)
    if (auth.currentUser?.uid !== uid) {
      await signInWithEmailAndPassword(auth, email, password).catch(e => console.warn(e));
    }
    return uid;
  });
}

// ---------------- password reset ----------------
// The admin made resets/{memberId} {code, expiresAt, claimedBy: null}. A new auth
// account claims it and takes over the member (records stay with memberId).
export async function resetPassword({ nickname, code, password }) {
  const pwErr = validatePassword(password);
  if (pwErr) throw new UserError(pwErr);
  const typed = String(code ?? '').normalize('NFKC').trim();
  if (!/^\d{8}$/.test(typed)) throw new UserError(MSG.codeFormat);
  const key = nicknameKey(normName(nickname));
  if (!key) throw new UserError(MSG.badCode);
  const nickRef = doc(db, 'nicknames', key);
  const nick = await getDoc(nickRef);
  if (!nick.exists()) throw new UserError(MSG.badCode);
  const memberId = nick.data().memberId;

  return whileSuspended(async () => {
    if (auth.currentUser) await signOut(auth);
    const email = hiddenEmail();
    let cred;
    try { cred = await createUserWithEmailAndPassword(auth, email, password); } catch (e) { throw authError(e); }
    const uid = cred.user.uid;
    const b = writeBatch(db);
    b.update(doc(db, 'resets', memberId), { claimedBy: uid, enteredCode: typed }); // never send `code`
    b.update(doc(db, 'members', memberId), { uid });
    b.update(nickRef, { email });
    b.set(doc(db, 'uids', uid), { memberId });
    try {
      await b.commit();
    } catch (e) {
      console.warn(e);
      await deleteUser(cred.user).catch(() => signOut(auth));
      throw new UserError(e?.code === 'unavailable' ? MSG.network : MSG.badCode);
    }
    // another tab may have signed this login out meanwhile (shared login)
    // (best effort: the data is saved, so a failure here just leaves the login screen)
    if (auth.currentUser?.uid !== uid) {
      await signInWithEmailAndPassword(auth, email, password).catch(e => console.warn(e));
    }
    return memberId;
  });
}

// ---------------- members ----------------
export async function listMembers() {
  const snap = await getDocs(collection(db, 'members'));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja'));
}

// ---------------- events / answers ----------------
const byDateStart = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1
  : String(a.start ?? '') < String(b.start ?? '') ? -1 : String(a.start ?? '') > String(b.start ?? '') ? 1 : 0);

// Realtime events of the given divisions ('all' = every event), sorted by date then start.
// (Sorted here, not with orderBy, so no composite index is needed.)
// cb(events) on every change; onError(e) if the listener fails. Returns unsubscribe.
export function watchEvents(divisions, cb, onError = e => console.error(e)) {
  let q = collection(db, 'events');
  if (divisions !== 'all') {
    const divs = DIVISIONS.filter(d => (divisions || []).includes(d));
    if (!divs.length) { cb([]); return () => {}; }
    q = query(q, where('divisions', 'array-contains-any', divs));
  }
  return onSnapshot(q, snap => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort(byDateStart));
  }, onError);
}

// Realtime answers of the given events. cb(map) with map = {eventId: {memberId: status}}.
// cb(map, {complete}): complete is false until every event has delivered once (map is partial before).
// Returns one unsubscribe for all of them.
export function watchAnswers(eventIds, cb, onError = e => console.error(e)) {
  const map = Object.fromEntries(eventIds.map(id => [id, {}]));
  const got = new Set();
  const unsubs = eventIds.map(id => onSnapshot(collection(db, 'events', id, 'answers'), snap => {
    map[id] = Object.fromEntries(snap.docs.map(d => [d.id, d.data().status]));
    got.add(id);
    cb(map, { complete: got.size === eventIds.length }); // complete: every event delivered its first snapshot
  }, onError));
  return () => unsubs.forEach(u => u());
}

// The player's own answer. Rules: own division only, before event.answerUntil.
// The admin may write any member's answer at any time; then `by` = the admin's memberId.
// status null = back to 未回答 (admin only: removes the answer doc).
// A change also adds a line to events/{id}/answerLog (from -> to, null = no answer), in the
// same transaction, so the line always matches the answer it changed (the rules check that).
// Saves of the same answer run one after another, so the last pick always wins.
// Offline (or when the transaction cannot reach the server) a pick falls back to a plain
// write that the local cache queues, like before the log existed; that change gets no line.
const answerQueue = new Map();
export function setAnswer(eventId, memberId, status, by = memberId) {
  const key = eventId + '/' + memberId;
  const run = (answerQueue.get(key) ?? Promise.resolve()).catch(() => {})
    .then(() => saveAnswerNow(eventId, memberId, status, by));
  answerQueue.set(key, run);
  run.finally(() => { if (answerQueue.get(key) === run) answerQueue.delete(key); }).catch(() => {});
  return run;
}

async function saveAnswerNow(eventId, memberId, status, by) {
  const ref = doc(db, 'events', eventId, 'answers', memberId);
  const plain = () => status
    ? setDoc(ref, { memberId, status, updatedAt: serverTimestamp(), updatedBy: by })
    : deleteDoc(ref);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return plain();
  try {
    await logged(ref, eventId, memberId, status, by);
  } catch (e) {
    if (e?.code === 'unavailable') return plain();
    throw e;
  }
}

function logged(ref, eventId, memberId, status, by) {
  return runTransaction(db, async tx => {
    const cur = await tx.get(ref);
    const from = cur.exists() ? cur.data().status ?? null : null;
    const to = status || null;
    if (from === to) return;
    if (to) tx.set(ref, { memberId, status: to, updatedAt: serverTimestamp(), updatedBy: by });
    else tx.delete(ref);
    tx.set(doc(collection(db, 'events', eventId, 'answerLog')), { memberId, from, to, at: serverTimestamp(), by });
  });
}

// Admin: back to 未回答.
export function clearAnswer(eventId, memberId, by) {
  return setAnswer(eventId, memberId, null, by);
}

// Admin: realtime answer changes of one event, newest first.
// cb([{id, memberId, from, to, at: Date|null, by}])
export function watchAnswerLog(eventId, cb, onError = e => console.error(e)) {
  return onSnapshot(collection(db, 'events', eventId, 'answerLog'), snap => {
    const list = snap.docs.map(d => {
      const x = d.data({ serverTimestamps: 'estimate' });
      return { id: d.id, memberId: x.memberId, from: x.from ?? null, to: x.to ?? null, by: x.by, at: x.at?.toDate?.() ?? null };
    });
    list.sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
    cb(list);
  }, onError);
}

// All of my answers (collection-group query on my memberId) → {eventId: status}.
export async function getMyAnswers(memberId) {
  const snap = await getDocs(query(collectionGroup(db, 'answers'), where('memberId', '==', memberId)));
  return Object.fromEntries(snap.docs.map(d => [d.ref.parent.parent.id, d.data().status]));
}

// ---------------- my private data (self + admin only) ----------------
export async function getMyStats(memberId) {
  const [g, l] = await Promise.all([
    getDocs(collection(db, 'stats', memberId, 'games')),
    getDocs(collection(db, 'stats', memberId, 'legacy')),
  ]);
  return {
    games: g.docs.map(d => ({ id: d.id, ...d.data() })),
    legacy: l.docs.map(d => ({ id: d.id, year: Number(d.id), ...d.data() })),
  };
}

// {month: {memberId, items}} from fees/{month}/charges/{memberId} (collection group).
export async function getMyCharges(memberId) {
  const snap = await getDocs(query(collectionGroup(db, 'charges'), where('memberId', '==', memberId)));
  return Object.fromEntries(snap.docs.map(d => [d.ref.parent.parent.id, d.data()]));
}

// {added: [], removed: []} or null.
export async function getMyPhotoFixes(memberId) {
  const snap = await getDoc(doc(db, 'photoFixes', memberId));
  return snap.exists() ? snap.data() : null;
}

// Public photo index next to index.html. Paths in it are relative to the site root.
// rosters: who wore which number in past seasons (rosters.json), used by photosFor.
export async function loadPhotoIndex() {
  const [index, rosters] = await Promise.all(['photo-numbers.json', 'rosters.json'].map(async f => {
    const r = await fetch(f, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${f} ${r.status}`);
    return r.json();
  }));
  return { ...index, rosters };
}

// ---------------- admin: events / stats ----------------
const CHUNK = 450; // writes per batch (Firestore limit is 500)

// ops: [{type: 'set'|'update'|'delete', ref, data}] committed in batches of <= CHUNK, in order.
async function commitChunked(ops) {
  for (let i = 0; i < ops.length; i += CHUNK) {
    const b = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK)) {
      if (op.type === 'delete') b.delete(op.ref);
      else if (op.type === 'update') b.update(op.ref, op.data);
      else b.set(op.ref, op.data);
    }
    await b.commit();
  }
}

const EVENT_FIELDS = ['type', 'date', 'start', 'end', 'place', 'meetTime', 'uniform', 'note'];

// Create (no event.id) or update an event. event.divisions: one or more divisions (a joint
// event has several). answerUntil = the next day 00:00 JST of `date` (recomputed on every
// save, so a date change moves it). Returns the event id.
// If the divisions or date of an existing event change, its game stats follow.
export async function saveEvent(event) {
  const data = { divisions: eventDivisions({ divisions: event.divisions }) };
  if (!data.divisions.length) throw new UserError('部門をえらんでください');
  for (const k of EVENT_FIELDS) data[k] = String(event[k] ?? '').trim();
  data.answerUntil = Timestamp.fromDate(answerDeadline(data.date));
  if (!event.id) {
    const ref = doc(collection(db, 'events'));
    await setDoc(ref, { ...data, createdAt: serverTimestamp() });
    return ref.id;
  }
  const ref = doc(db, 'events', event.id);
  const before = await getDoc(ref);
  if (!before.exists()) throw new UserError('この予定は、もう削除されています');
  const old = before.data();
  // `division` is the field of events made before joint events existed
  const ops = [{ type: 'update', ref, data: { ...data, division: deleteField() } }];
  if (eventDivisions(old).join() !== data.divisions.join() || old.date !== data.date) {
    const games = await getDocs(query(collectionGroup(db, 'games'), where('eventId', '==', event.id)));
    for (const g of games.docs) {
      const m = await getDoc(doc(db, 'members', g.data().memberId));
      const division = gameDivision(data.divisions, m.exists() ? m.data().divisions : []);
      ops.push({ type: 'update', ref: g.ref, data: { division, year: yearOf(data.date) } });
    }
  }
  await commitChunked(ops);
  return event.id;
}

// Delete an event with its answers, answer log and every stats/*/games/{id}. The event doc goes last,
// so a failure part way leaves the event in place and the delete can be tried again.
export async function deleteEvent(id) {
  const [games, answers, log] = await Promise.all([
    getDocs(query(collectionGroup(db, 'games'), where('eventId', '==', id))),
    getDocs(collection(db, 'events', id, 'answers')),
    getDocs(collection(db, 'events', id, 'answerLog')),
  ]);
  await commitChunked([...games.docs, ...answers.docs, ...log.docs].map(d => ({ type: 'delete', ref: d.ref })));
  await deleteDoc(doc(db, 'events', id));
}

// {memberId: {goals, assists, taninoAwards}} of one event.
export async function getGameStats(eventId) {
  const snap = await getDocs(query(collectionGroup(db, 'games'), where('eventId', '==', eventId)));
  return Object.fromEntries(snap.docs.map(d => [d.data().memberId, d.data()]));
}

const count = v => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

// rows: [{memberId, division, goals, assists, taninoAwards}] → stats/{memberId}/games/{eventId}.
// Rows that are all zero delete the doc.
export async function saveGameStats(eventId, date, rows) {
  const year = yearOf(date);
  const ops = rows.map(r => {
    const ref = doc(db, 'stats', r.memberId, 'games', eventId);
    const goals = count(r.goals), assists = count(r.assists), taninoAwards = count(r.taninoAwards);
    return goals || assists || taninoAwards
      ? { type: 'set', ref, data: { memberId: r.memberId, eventId, division: r.division, year, goals, assists, taninoAwards } }
      : { type: 'delete', ref };
  });
  await commitChunked(ops);
}

// Goals from before this app: stats/{memberId}/legacy/{year} {memberId, year, division, goals}.
// Rows of the same member are added up. Overwrites (set), so running it again gives the
// same result. Members in clearIds that have no row lose their legacy doc of that year.
export async function saveLegacyGoals(year, rows, { division = 'sosaichi', clearIds = [] } = {}) {
  const sum = new Map();
  for (const r of rows) {
    if (!r.memberId) continue;
    sum.set(r.memberId, (sum.get(r.memberId) || 0) + count(r.goals));
  }
  const ops = [...sum].map(([memberId, goals]) => ({
    type: 'set', ref: doc(db, 'stats', memberId, 'legacy', String(year)),
    data: { memberId, year, division, goals },
  }));
  for (const id of clearIds) {
    if (!sum.has(id)) ops.push({ type: 'delete', ref: doc(db, 'stats', id, 'legacy', String(year)) });
  }
  await commitChunked(ops);
  return { members: sum.size, goals: [...sum.values()].reduce((a, b) => a + b, 0) };
}

// Admin: legacy docs of one year → {memberId: goals}.
export async function getLegacyGoals(year) {
  const snap = await getDocs(query(collectionGroup(db, 'legacy'), where('year', '==', year)));
  return Object.fromEntries(snap.docs.map(d => [d.data().memberId, d.data().goals]));
}

// Data for the 2026 import: {matches: [{date, scorers}], roster: [{num, name}]}, made from the
// site's _data/ by shukketsu-dev/make-import.mjs (_data/ itself is not published).
export async function loadImportData(year) {
  const r = await fetch(`import-${year}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`import-${year}.json ${r.status}`);
  return r.json();
}

// ---------------- admin: fees ----------------
// An item key is a division (月会費) or 'dep_' + division (頭金): see logic/fee-items.js.
// fees/{month} {month, amounts: {key: yen}, createdAt}
// fees/{month}/charges/{memberId} {memberId, month, items: {key: {amount, paid, paidAt}}}
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_FEE = 100000;
const validAmount = n => Number.isInteger(n) && n >= 0 && n <= MAX_FEE;

// Make the month and give every member the fee of each of his/her divisions.
// amounts: {key: yen}; a key left out has no fee. Fails if the month exists.
export async function createFeeMonth(month, amounts) {
  if (!MONTH_RE.test(String(month))) throw new UserError(MSG.badMonth);
  const clean = {};
  for (const d of FEE_KEYS) {
    const v = amounts?.[d];
    if (v === undefined || v === null) continue;
    if (!validAmount(v)) throw new UserError(MSG.badAmount);
    clean[d] = v;
  }
  if (!Object.keys(clean).length) throw new UserError(MSG.noAmount);
  const members = await listMembers();
  const charges = buildCharges(clean, members);
  const ref = doc(db, 'fees', month);
  await runTransaction(db, async tx => {
    if ((await tx.get(ref)).exists()) throw new UserError(MSG.monthExists);
    tx.set(ref, { month, amounts: clean, createdAt: serverTimestamp() });
    for (const c of Object.values(charges)) tx.set(doc(db, 'fees', month, 'charges', c.memberId), { ...c, month });
  });
}

// [{month, amounts}] newest month first.
export async function listFeeMonths() {
  const snap = await getDocs(collection(db, 'fees'));
  return snap.docs.map(d => ({ month: d.id, amounts: d.data().amounts || {} }))
    .sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));
}

// Realtime charges of a month: cb({memberId: charge}). Returns unsubscribe.
export function watchCharges(month, cb, onError = e => console.error(e)) {
  return onSnapshot(collection(db, 'fees', month, 'charges'), snap => {
    cb(Object.fromEntries(snap.docs.map(d => [d.id, d.data()])));
  }, onError);
}

// Flip paid of one item; paidAt = server time when paid, null when not.
export async function togglePaid(month, memberId, division) {
  const ref = doc(db, 'fees', month, 'charges', memberId);
  await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    const item = snap.exists() ? snap.data().items?.[division] : null;
    if (!item) throw new UserError('この会費は、もうありません');
    const paid = !item.paid;
    tx.update(ref, { [`items.${division}.paid`]: paid, [`items.${division}.paidAt`]: paid ? serverTimestamp() : null });
  });
}

// Set (amount) or remove (null) one division's fee of a member. A new item starts unpaid;
// changing the amount keeps paid. No items left -> the charge doc is deleted; no doc yet -> created.
export async function setChargeItem(month, memberId, division, amount) {
  if (!FEE_KEYS.includes(division)) throw new Error(`bad division ${division}`);
  if (amount !== null && !validAmount(amount)) throw new UserError(MSG.badAmount);
  const ref = doc(db, 'fees', month, 'charges', memberId);
  await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    const items = { ...(snap.exists() ? snap.data().items : {}) };
    if (amount === null) delete items[division];
    else items[division] = { amount, paid: items[division]?.paid ?? false, paidAt: items[division]?.paidAt ?? null };
    if (!Object.keys(items).length) { if (snap.exists()) tx.delete(ref); }
    else tx.set(ref, { memberId, month, items });
  });
}

// ---------------- admin: members ----------------
// Divisions and numbers of a member. numbers: {division: integer 0..999 | null | ''}.
// A newly added division gets divisionsSince = today (JST); a removed one loses its
// divisionsSince and numbers keys (attendance counts again from the day it is re-added).
export async function updateMember(memberId, { divisions, numbers = {} }) {
  const divs = DIVISIONS.filter(d => (divisions || []).includes(d));
  if (!divs.length) throw new UserError(MSG.noDivision);
  const nums = {};
  for (const d of divs) {
    const v = numbers[d];
    if (v === undefined || v === null || v === '') continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 999) throw new UserError(MSG.badNumber);
    nums[d] = n;
  }
  const ref = doc(db, 'members', memberId);
  const today = todayJST();
  await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new UserError(MSG.memberGone);
    const oldSince = snap.data().divisionsSince || {};
    const since = Object.fromEntries(divs.map(d => [d, oldSince[d] || today]));
    tx.update(ref, { divisions: divs, divisionsSince: since, numbers: nums });
  });
}

// Real name of a member (as in rosters.json), '' = not chosen. Ties past photos and goals to the member.
export async function setMemberName(memberId, name) {
  await updateDoc(doc(db, 'members', memberId), { name: name || deleteField() });
}

// Delete a member completely: stats, charges, answers (and their answerLog lines), photoFixes, resets, nickname, and the
// member doc LAST (a failure part way leaves the member, so the delete can be tried again).
// uids/{uid} is kept: that old login can never come back (its nickname doc is gone, and the
// rules refuse a uids doc that already exists). The admin cannot delete his/her own member.
// admins/{memberId} (console-only) may stay behind: rules give admin rights only to a live
// member (isMember), so they vanish with the member doc.
export async function deleteMember(memberId) {
  const ref = doc(db, 'members', memberId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new UserError(MSG.memberGone);
  const m = snap.data();
  if (m.uid && m.uid === auth.currentUser?.uid) throw new UserError(MSG.notSelf);
  const nickRef = doc(db, 'nicknames', nicknameKey(m.nickname ?? ''));
  const [games, legacy, charges, answers, log, nick] = await Promise.all([
    getDocs(collection(db, 'stats', memberId, 'games')),
    getDocs(collection(db, 'stats', memberId, 'legacy')),
    getDocs(query(collectionGroup(db, 'charges'), where('memberId', '==', memberId))),
    getDocs(query(collectionGroup(db, 'answers'), where('memberId', '==', memberId))),
    memberLogLines(memberId),
    getDoc(nickRef),
  ]);
  const refs = [...games.docs, ...legacy.docs, ...charges.docs, ...answers.docs, ...log.docs].map(d => d.ref);
  refs.push(doc(db, 'stats', memberId), doc(db, 'photoFixes', memberId), doc(db, 'resets', memberId));
  if (nick.exists() && nick.data().memberId === memberId) refs.push(nickRef);
  await commitChunked(refs.map(r => ({ type: 'delete', ref: r })));
  await deleteDoc(ref);
}

// This member's answerLog lines in every event (one plain query per event, so no
// collection-group index is needed). Returns [{ref}].
async function memberLogLines(memberId) {
  const events = await getDocs(collection(db, 'events'));
  const parts = await Promise.all(events.docs.map(e =>
    getDocs(query(collection(db, 'events', e.id, 'answerLog'), where('memberId', '==', memberId)))));
  return { docs: parts.flatMap(p => p.docs) };
}

// New 8-digit reset code, valid 24h. set() overwrites the whole doc, so an old claim
// (claimedBy / enteredCode) is cleared. Returns {code, expiresAt: Date}.
export async function issueResetCode(memberId) {
  const code = newResetCode();
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000);
  await setDoc(doc(db, 'resets', memberId), { code, expiresAt: Timestamp.fromDate(expiresAt), claimedBy: null });
  return { code, expiresAt };
}

// ---------------- admin: photo fixes ----------------
// photoFixes/{memberId} {added: [path], removed: [path]}.
// 'add': show this photo (and not removed); 'remove': hide it (and not added); 'clear': neither.
export async function setPhotoFix(memberId, path, action) {
  const data = action === 'add' ? { added: arrayUnion(path), removed: arrayRemove(path) }
    : action === 'remove' ? { added: arrayRemove(path), removed: arrayUnion(path) }
    : action === 'clear' ? { added: arrayRemove(path), removed: arrayRemove(path) }
    : null;
  if (!data) throw new Error(`bad photo fix ${action}`);
  await setDoc(doc(db, 'photoFixes', memberId), data, { merge: true });
}
