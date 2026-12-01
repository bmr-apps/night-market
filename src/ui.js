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
  return grade ? `${grade}학년` : '학생';
}

// ── 참여자 구분: 학생(학년) · 교사 · 일반 ────────────────
export const KIND_TEXT = { student: '학생', teacher: '교사', general: '일반' };
const KIND_TO = { student: '학생으로', teacher: '교사로', general: '일반으로' };

export function personKind(person) {
  if (!person) return 'student';
  if (person.grade) return 'student';
  return person.kind === 'general' || person.kind === 'guest' ? 'general' : 'teacher';
}

// 배지에 쓰는 이름: '10학년' / '교사' / '일반'
export function kindLabel(person) {
  if (!person) return '';
  if (person.grade) return `${person.grade}학년`;
  return personKind(person) === 'general' ? '일반' : '교사';
}

export function kindBadge(person) {
  const k = personKind(person);
  return k === 'student' ? 'cyan' : k === 'general' ? 'yellow' : 'purple';
}

// 검색 결과 왼쪽의 짧은 표시: 학년 숫자 / '교' / '일'
export function shortKind(person) {
  if (!person) return '';
  if (person.grade) return String(person.grade);
  return personKind(person) === 'general' ? '일' : '교';
}

// 명단에 실제로 있는 학년(없으면 10·11·12학년)
export function gradesIn(list) {
  const set = new Set();
  for (const p of list || []) if (p && p.grade) set.add(Number(p.grade));
  return set.size ? Array.from(set).sort((a, b) => a - b) : [10, 11, 12];
}

// '10김이삭' · '교사 김선생' · '교사/김선생' · '일반 홍길동' 을 이름·학년·구분으로 나눈다
export function parsePersonInput(text) {
  let raw = String(text || '').trim();
  let kind = null;
  let grade = null;
  const kw = raw.match(/^(교사|교직원|선생님|선생|일반|학부모|외부인|외부|졸업생)\s*[\/:·|\-]?\s*(.+)$/);
  if (kw && kw[2].trim()) {
    kind = ['일반', '학부모', '외부인', '외부', '졸업생'].includes(kw[1]) ? 'general' : 'teacher';
    raw = kw[2].trim();
  }
  const m = raw.match(/^(\d{1,2})\s*[.\-]?\s*(.+)$/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12 && m[2].trim()) {
    grade = Number(m[1]);
    raw = m[2].trim();
  }
  return { kind, grade, name: raw };
}

// 같은 이름·구분이 이미 명단에 있는지 (없는 것만 등록 단추로 보여 준다)
export function existsIn(list, name, { grade = null, kind = null } = {}) {
  const nm = String(name || '').trim().toLowerCase();
  return (list || []).some((p) => {
    if (String(p.name || '').trim().toLowerCase() !== nm) return false;
    if (grade) return p.grade === grade;
    if (kind) return p.grade === null && personKind(p) === kind;
    return false;
  });
}

// 검색 결과 아래에 붙는 '새로 등록' 단추 묶음
export function addPanelHtml({ name, choices = [], grades = [10, 11, 12], selectId = 'add-grade' }) {
  const nm = esc(name);
  if (!nm) return '';
  if (choices.length === 1 && choices[0].kind !== 'student') {
    const c = choices[0];
    return `<button type="button" class="item" data-add-name="${nm}" data-add-kind="${c.kind}">
      <span class="gr">＋</span><span class="nm">‘${nm}’ ${KIND_TO[c.kind]} 등록</span>
      <span class="bal tiny">현장 등록</span></button>`;
  }
  const head = `<div class="add-head"><span class="gr">＋</span><b>‘${nm}’ 새로 등록</b><span class="tiny muted">구분을 골라 주세요</span></div>`;
  const quick = choices.filter((c) => c.kind !== 'student').map((c) =>
    `<button type="button" class="btn small" data-add-name="${nm}" data-add-kind="${c.kind}">${KIND_TO[c.kind]} 등록</button>`).join('');
  const student = choices.some((c) => c.kind === 'student')
    ? `<div class="add-actions">
        <select id="${selectId}" aria-label="학년">${grades.map((g) => `<option value="${g}">${g}학년</option>`).join('')}</select>
        <button type="button" class="btn small" data-add-name="${nm}" data-add-kind="student">학생으로 등록</button>
      </div>`
    : '';
  if (!quick && !student) return '';
  return `<div class="add-panel" role="group" aria-label="새 참여자 등록">${head}
    ${quick ? `<div class="add-actions">${quick}</div>` : ''}${student}</div>`;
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
  const closeBtn = root.querySelector('[data-modal-close]');
  if (closeBtn) closeBtn.onclick = () => closeModal();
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
