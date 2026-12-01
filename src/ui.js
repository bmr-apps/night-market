// 화면 도우미 — 글자 안전 처리, 금액, 시간, 알림, 창, CSV
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function won(n) {
  const v = Number(n || 0);
  return `₩${v.toLocaleString('ko-KR')}`;
}

export function num(n) {
  return Number(n || 0).toLocaleString('ko-KR');
}

export function parseAmount(text) {
  const digits = String(text ?? '').replace(/[^0-9]/g, '');
  return digits ? Number(digits) : 0;
}

const TIME = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
const DAY = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Seoul' });

export function hm(iso) {
  if (!iso) return '';
  try { return TIME.format(new Date(iso)); } catch { return ''; }
}

export function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const sameDay = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeZone: 'Asia/Seoul' }).format(d)
    === new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeZone: 'Asia/Seoul' }).format(now);
  return sameDay ? hm(d) : `${DAY.format(d)} ${hm(d)}`;
}

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
export function chosung(text) {
  return Array.from(String(text || '')).map((ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) return CHO[Math.floor((code - 0xac00) / 588)];
    return ch;
  }).join('');
}

export function matchesName(name, query) {
  const q = String(query || '').trim().replace(/\s+/g, '').toLowerCase();
  if (!q) return true;
  const n = String(name || '').replace(/\s+/g, '').toLowerCase();
  if (n.includes(q)) return true;
  return chosung(n).includes(q);
}

export function gradeLabel(grade) {
  return grade ? `${grade}학년` : '교직원';
}

export function toast(message, kind = '') {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.className = `toast ${kind}`;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, kind === 'bad' ? 4200 : 2400);
}

let modalCleanup = null;
export function openModal({ title = '확인', body = '', actions = [] } = {}) {
  const root = document.getElementById('modal');
  if (!root) return;
  document.getElementById('modal-title').textContent = title;
  const bodyEl = document.getElementById('modal-body');
  bodyEl.innerHTML = '';
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.append(body);
  const foot = document.getElementById('modal-foot');
  foot.innerHTML = '';
  foot.hidden = actions.length === 0;
  for (const action of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn ${action.kind || ''}`.trim();
    b.textContent = action.label;
    b.addEventListener('click', async () => {
      try {
        const keep = await action.onClick?.();
        if (keep !== false) closeModal();
      } catch (err) {
        toast(err.message || '처리하지 못했습니다.', 'bad');
      }
    });
    foot.append(b);
  }
  root.hidden = false;
  modalCleanup = (e) => {
    if (e.type === 'keydown' && e.key !== 'Escape') return;
    if (e.type === 'click' && e.target !== root) return;
    closeModal();
  };
  root.addEventListener('click', modalCleanup);
  document.addEventListener('keydown', modalCleanup);
  setTimeout(() => bodyEl.querySelector('input, select, textarea, button')?.focus(), 30);
}

export function closeModal() {
  const root = document.getElementById('modal');
  if (!root) return;
  root.hidden = true;
  if (modalCleanup) {
    root.removeEventListener('click', modalCleanup);
    document.removeEventListener('keydown', modalCleanup);
    modalCleanup = null;
  }
}

export function confirmAction({ title = '확인', body = '', okLabel = '확인', cancelLabel = '취소', danger = false, okKind = '' } = {}) {
  return new Promise((resolve) => {
    let decided = false;
    openModal({
      title,
      body,
      actions: [
        { label: cancelLabel, kind: 'ghost', onClick: () => { decided = true; resolve(false); } },
        { label: okLabel, kind: danger ? 'danger' : okKind, onClick: () => { decided = true; resolve(true); } },
      ],
    });
    const root = document.getElementById('modal');
    const watch = setInterval(() => {
      if (root.hidden && !decided) { decided = true; clearInterval(watch); resolve(false); }
      if (decided) clearInterval(watch);
    }, 200);
  });
}

export async function busy(button, fn) {
  const target = button;
  const previous = target ? target.textContent : '';
  if (target) { target.disabled = true; target.textContent = '처리 중…'; }
  try { return await fn(); }
  finally { if (target) { target.disabled = false; target.textContent = previous; } }
}

export function downloadCsv(filename, rows) {
  const text = rows.map((row) => row.map((cell) => {
    const s = String(cell ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
  const blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function debounce(fn, wait = 120) {
  let t = 0;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
}
