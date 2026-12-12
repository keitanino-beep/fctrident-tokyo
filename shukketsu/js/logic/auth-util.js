export function nicknameKey(s) {
  return String(s).normalize('NFKC').trim().toLowerCase();
}

export function validateNickname(s) {
  const t = String(s ?? '').normalize('NFKC').trim();
  if (!t) return 'ニックネームを入れてください';
  if ([...t].length > 20) return 'ニックネームは20文字までです';
  if (/[\/\\]/.test(t)) return 'ニックネームに / や \\ は使えません';
  if (t === '.' || t === '..' || /^__.*__$/.test(nicknameKey(t))) return 'そのニックネームは使えません';
  return null;
}

export function validatePassword(s) {
  if (!s || String(s).length < 6) return 'パスワードは6文字以上にしてください';
  return null;
}

export function hiddenEmail() {
  return `u-${globalThis.crypto.randomUUID()}@trident.invalid`;
}

// 8 digits, leading zeros kept. Rejection sampling avoids modulo bias.
export function newResetCode() {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 100000000) * 100000000;
  do globalThis.crypto.getRandomValues(buf); while (buf[0] >= limit);
  return String(buf[0] % 100000000).padStart(8, '0');
}
