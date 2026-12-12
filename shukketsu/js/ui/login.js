// Login view: ログイン / 新しく登録 / パスワードを忘れた.
// Forms switch with the `hidden` attribute (no re-render), so typed text stays.
import { login, register, resetPassword, UserError, MSG } from '../data.js';
import { DIVISIONS, DIVISION_LABEL } from '../logic/labels.js';
import { esc } from './html.js';

const MODES = { login: 'ログイン', register: '新しく登録', reset: 'パスワードを忘れた' };

function divisionRows() {
  return DIVISIONS.map(d => `
    <div class="div-row">
      <label class="check div-${d}">
        <input type="checkbox" name="div" value="${d}"> <span>${esc(DIVISION_LABEL[d])}</span>
      </label>
      <label class="num">背番号
        <input type="text" name="num-${d}" inputmode="numeric" maxlength="3" autocomplete="off" disabled placeholder="なくてもOK">
      </label>
    </div>`).join('');
}

export function render(state) {
  const mode = state.loginMode || 'login';
  return `
  <div class="login">
    <div class="login-head">
      <p class="brand-big">TRIDENT</p>
      <h1>出欠</h1>
    </div>
    <div class="seg" role="tablist">
      <button type="button" role="tab" data-mode="login" aria-selected="${mode === 'login'}">${MODES.login}</button>
      <button type="button" role="tab" data-mode="register" aria-selected="${mode === 'register'}">${MODES.register}</button>
    </div>

    <form class="card form" data-form="login" novalidate ${mode === 'login' ? '' : 'hidden'}>
      <label>ニックネーム<input name="nickname" autocomplete="username" required></label>
      <label>パスワード<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="error" role="alert"></p>
      <button class="btn" type="submit">ログイン</button>
      <button class="link" type="button" data-mode="reset">パスワードを忘れた</button>
    </form>

    <form class="card form" data-form="register" novalidate ${mode === 'register' ? '' : 'hidden'}>
      <label>ニックネーム<input name="nickname" autocomplete="username" maxlength="20" required>
        <small>みんなに見える名前です（20文字まで）</small></label>
      <label>パスワード<input name="password" type="password" autocomplete="new-password" required>
        <small>6文字以上</small></label>
      <fieldset>
        <legend>部門（1つ以上。かけもちはぜんぶ）</legend>
        ${divisionRows()}
      </fieldset>
      <p class="error" role="alert"></p>
      <button class="btn" type="submit">登録する</button>
    </form>

    <form class="card form" data-form="reset" novalidate ${mode === 'reset' ? '' : 'hidden'}>
      <h2>パスワードを忘れた</h2>
      <p class="note">管理者に「再設定コード」をもらってください。コードは24時間使えます。</p>
      <label>ニックネーム<input name="nickname" autocomplete="username" required></label>
      <label>再設定コード（8ケタ）<input name="code" inputmode="numeric" maxlength="8" autocomplete="one-time-code" pattern="\\d{8}" required></label>
      <label>新しいパスワード<input name="password" type="password" autocomplete="new-password" required>
        <small>6文字以上</small></label>
      <p class="error" role="alert"></p>
      <button class="btn" type="submit">パスワードを変える</button>
      <button class="link" type="button" data-mode="login">ログインにもどる</button>
    </form>
  </div>`;
}

function showMode(root, state, mode) {
  state.loginMode = mode;
  for (const f of root.querySelectorAll('form[data-form]')) f.hidden = f.dataset.form !== mode;
  for (const t of root.querySelectorAll('.seg [data-mode]')) t.setAttribute('aria-selected', String(t.dataset.mode === mode));
  root.querySelector(`form[data-form="${mode}"] input`)?.focus();
}

function onSubmit(form, action) {
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const err = form.querySelector('.error');
    const btn = form.querySelector('button[type="submit"]');
    err.textContent = '';
    btn.disabled = true;
    try {
      await action(new FormData(form));
    } catch (e) {
      if (!(e instanceof UserError)) console.error(e);
      err.textContent = e instanceof UserError ? e.message : MSG.failed;
    } finally {
      btn.disabled = false;
    }
  });
}

export function bind(root, state) {
  for (const b of root.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => showMode(root, state, b.dataset.mode));
  }

  // number field is usable only when its division is checked
  for (const cb of root.querySelectorAll('input[name="div"]')) {
    cb.addEventListener('change', () => {
      const num = root.querySelector(`input[name="num-${cb.value}"]`);
      num.disabled = !cb.checked;
      if (!cb.checked) num.value = '';
    });
  }

  onSubmit(root.querySelector('form[data-form="login"]'), fd =>
    login(fd.get('nickname'), fd.get('password')));

  onSubmit(root.querySelector('form[data-form="register"]'), fd => {
    const divisions = fd.getAll('div');
    const numbers = {};
    for (const d of divisions) {
      const v = String(fd.get(`num-${d}`) ?? '').normalize('NFKC').trim();
      if (v !== '') {
        if (!/^\d{1,3}$/.test(v)) throw new UserError(MSG.badNumber);
        numbers[d] = Number(v);
      }
    }
    return register({ nickname: fd.get('nickname'), password: fd.get('password'), divisions, numbers });
  });

  onSubmit(root.querySelector('form[data-form="reset"]'), fd =>
    resetPassword({ nickname: fd.get('nickname'), code: fd.get('code'), password: fd.get('password') }));
}
