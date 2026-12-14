// Shared HTML helpers. Always escape user text (nicknames, places, ...) with esc().
import { DIVISION_LABEL, eventDivisions } from '../logic/labels.js';

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Division badge: color + the name as text (sosaichi red, soccer yellow, student green).
export function divBadge(div) {
  return `<span class="div div-${esc(div)}">${esc(DIVISION_LABEL[div] ?? div)}</span>`;
}

// Badges of all of an event's divisions (a joint event has several).
export function eventBadges(e) {
  return eventDivisions(e).map(divBadge).join(' ');
}

// Card color class of an event: its division, or div-multi for a joint event.
export function eventDivClass(e) {
  const d = eventDivisions(e);
  return d.length === 1 ? `div-${d[0]}` : 'div-multi';
}

// 備考 line of an event card ('' when there is none).
export function noteLine(e) {
  return e.note ? `<p class="note">${esc(e.note)}</p>` : '';
}

// Short message at the bottom of the screen (for コピーしました etc.).
export function showToast(text) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, text.length); // iOS
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

// Copy text to the clipboard. Resolves true when copied. A stuck permission prompt must not
// hang the button: after 2s the fallback runs; a late success of writeText still counts.
export async function copyText(text) {
  if (!navigator.clipboard?.writeText) return fallbackCopy(text);
  const p = navigator.clipboard.writeText(text).then(() => true, () => false);
  let ok = await Promise.race([p, new Promise(r => setTimeout(() => r(null), 2000))]);
  if (ok === null) { ok = fallbackCopy(text); if (!ok) ok = await p; }
  else if (!ok) ok = fallbackCopy(text);
  return ok;
}
