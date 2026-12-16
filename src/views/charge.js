// 충전소 — 참여자 찾기/등록 → 금액·수단 → 충전, 최근 충전 취소
import { S, canCharge, loadRoster, loadChargeRecent, loadSummary } from '../app.js';
import { api } from '../api.js';
import {
  esc, won, num, kindLabel, kindBadge, shortKind, matchesName, busy, toast, openModal,
  parseAmount, when, gradesIn, parsePersonInput, existsIn, addPanelHtml,
} from '../ui.js';

let rootEl = null;
let query = '';
let gradeFilter = 0;
let lastCharge = null;
let loadingMore = false;

function person(id) {
  return (S.roster || []).find((p) => p.id === id) || null;
}

export function render(root) {
  rootEl = root;
  paint();
}

function onRootClick(e) {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'unpick') { S.chargePicked = null; query = ''; paint(); return; }
  if (act === 'reload') { reloadAll(); return; }
  if (act === 'more-recent') { loadMoreRecent(); return; }
  const cancel = e.target.closest('[data-cancel]');
  if (cancel) cancelCharge(Number(cancel.dataset.cancel));
}

function paint() {
  if (!rootEl) return;
  if (!canCharge()) {
    rootEl.innerHTML = `<div class="empty"><b>충전은 운영 교사만 할 수 있습니다</b>관리자 명부에 이메일이 등록되면 이 화면이 열립니다.</div>`;
    return;
  }
  const picked = person(S.chargePicked?.id);
  S.chargePicked = picked;
  const amount = S.chargeAmount || 0;
  const method = S.chargeMethod || 'cash';

  rootEl.innerHTML = `<div class="stack">
    <div class="row between">
      <div class="section-title"><h1>충전소</h1><span class="muted">들어온 돈을 지갑에 넣고 기록을 남깁니다</span></div>
      <button type="button" class="btn small ghost" data-act="reload">새로고침</button>
    </div>

    <div class="two-col">
      <section class="card" aria-label="충전할 사람">
        <div class="card-head"><h2 class="grow">1. 누구에게 충전하나요?</h2><span class="chip soft">${(S.roster || []).length}명</span></div>
        ${picked ? `<div class="picked">
            <div class="who-line">
              <span class="badge ${kindBadge(picked)}">${esc(kindLabel(picked))}</span>
              <span class="name">${esc(picked.name)}</span>
              <button type="button" class="btn switch-btn" data-act="unpick" aria-label="다른 사람 선택">다른 사람 선택</button>
            </div>
            <div><div class="label">현재 잔액</div><div class="balance num ${picked.balance === 0 ? 'zero' : ''}">${won(picked.balance)}</div></div>
            <p class="smalltext muted">다른 사람에게 충전하려면 위의 <b>다른 사람 선택</b>을 누르세요.</p>
          </div>`
          : `<div class="search-box">
              <span class="mag" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="#121212" stroke-width="2"/><path d="M12.8 12.8 17 17" stroke="#121212" stroke-width="2"/></svg></span>
              <input type="search" id="ch-q" placeholder="이름 · 초성 (예: 김나현, ㄱㄴㅎ, 교사 김)" autocomplete="off" value="${esc(query)}" aria-label="충전할 참여자 검색">
            </div>
            <div class="row result-filters" id="ch-grades"></div>
            <div class="results" id="ch-results" role="listbox" aria-label="찾은 참여자"></div>`}
      </section>

      <section class="card" aria-label="충전 금액">
        <div class="card-head"><h2 class="grow">2. 얼마를 넣나요?</h2></div>
        ${picked ? `
          <div class="stack">
            <div class="quick-amounts">
              ${[1000, 5000, 10000, 20000].map((a) => `<button type="button" class="btn" data-amt="${a}">+${num(a)}</button>`).join('')}
            </div>
            <label class="field"><span class="label">금액 (원)</span>
              <input type="text" inputmode="numeric" id="ch-amount" value="${amount ? num(amount) : ''}" placeholder="예: 10,000" aria-label="충전 금액"></label>
            <div class="field"><span class="label">받은 방법</span>
              <div class="methods" role="group" aria-label="충전 수단">
                ${[['cash', '현금'], ['transfer', '계좌이체'], ['card', '카드'], ['other', '기타']].map(([k, label]) => `<button type="button" class="btn small" data-method="${k}" aria-pressed="${method === k}">${label}</button>`).join('')}
              </div>
            </div>
            <label class="field"><span class="label">메모 (선택)</span>
              <input type="text" id="ch-note" placeholder="예: 2만원 내고 1만원 충전" maxlength="60"></label>
            <button type="button" class="btn green big wide" id="ch-go" ${amount > 0 ? '' : 'disabled'}>
              ${amount > 0 ? `${won(amount)} 충전하기` : '금액을 넣어 주세요'}
            </button>
            ${lastCharge ? `<div class="notice"><b>방금 충전</b> · ${esc(lastCharge.name)} +${won(lastCharge.amount)} → 잔액 ${won(lastCharge.balance)} <span class="tiny muted">(${when(lastCharge.at)})</span></div>` : ''}
          </div>`
          : '<p class="smalltext muted">먼저 왼쪽에서 충전할 사람을 골라 주세요.</p>'}
      </section>
    </div>

    <section class="card flat" aria-label="최근 충전">
      <div class="card-head"><h2 class="grow">최근 충전</h2>
        <span class="tiny muted">취소는 그 돈이 아직 남아 있을 때만 됩니다</span></div>
      ${S.chargeRecent?.length ? `<div class="log">${S.chargeRecent.map((c) => `
        <div class="log-item ${c.status === 'canceled' ? 'canceled' : ''}">
          <div class="lt"><b>${esc(c.name)} <span class="badge ${kindBadge(c)}">${esc(kindLabel(c))}</span></b>
            <span class="sub">${esc(c.method === 'cash' ? '현금' : c.method === 'transfer' ? '계좌이체' : c.method === 'card' ? '카드' : '기타')}${c.note ? ` · ${esc(c.note)}` : ''} · ${when(c.created_at)}</span></div>
          <div class="amt num">+${won(c.amount)}</div>
          ${c.status === 'active' ? `<button type="button" class="btn tiny danger" data-cancel="${c.id}">취소</button>` : '<span class="badge">취소됨</span>'}
        </div>`).join('')}</div>
        <div class="more-row">
          <span class="tiny muted">최근 ${num(S.chargeRecent.length)}건 보는 중</span>
          ${S.chargeRecentMore
            ? '<button type="button" class="btn small" data-act="more-recent">오래된 충전 더 보기</button>'
            : (S.chargeRecent.length > 15 ? '<span class="tiny muted">모든 충전을 불러왔습니다</span>' : '')}
        </div>`
        : '<p class="smalltext muted">아직 충전 기록이 없습니다.</p>'}
    </section>
  </div>`;

  paintGrades();
  paintResults();
  bind();
}

function paintGrades() {
  const box = document.getElementById('ch-grades');
  if (!box) return;
  const grades = gradesIn(S.roster);
  const item = (value, label) => `<button type="button" data-filter="${value}" aria-pressed="${String(gradeFilter) === String(value)}">${label}</button>`;
  box.innerHTML = `<div class="seg" role="group" aria-label="참여자 거르기">
    ${item(0, '전체')}
    ${grades.map((g) => item(g, `${g}학년`)).join('')}
    ${item('teacher', '교사')}
    ${item('general', '일반')}
  </div>`;
}

function paintResults() {
  const box = document.getElementById('ch-results');
  if (!box) return;
  if (!S.roster) { box.innerHTML = '<p class="smalltext muted">명단을 불러오는 중…</p>'; return; }
  const list = (S.roster || []).filter((p) => {
    if (gradeFilter === 'teacher' || gradeFilter === 'general') {
      if (p.grade) return false;
      if ((p.kind === 'general' ? 'general' : 'teacher') !== gradeFilter) return false;
    } else if (gradeFilter && p.grade !== gradeFilter) return false;
    return matchesName(p.name, query);
  }).slice(0, 8);
  const parsed = parsePersonInput(query);
  const grades = gradesIn(S.roster);
  let choices = [];
  if (query.trim() && parsed.name) {
    if (parsed.grade) {
      if (!existsIn(S.roster, parsed.name, { grade: parsed.grade })) choices = [{ kind: 'student', grade: parsed.grade }];
    } else if (parsed.kind) {
      if (!existsIn(S.roster, parsed.name, { kind: parsed.kind })) choices = [{ kind: parsed.kind }];
    } else {
      choices = [{ kind: 'teacher' }, { kind: 'general' }, { kind: 'student' }]
        .filter((c) => c.kind === 'student' || !existsIn(S.roster, parsed.name, { kind: c.kind }));
    }
  }
  box.innerHTML = `${list.length ? list.map((p) => `<button type="button" class="item" data-pick="${p.id}">
      <span class="gr">${esc(shortKind(p))}</span><span class="nm">${esc(p.name)}</span>
      <span class="bal">${won(p.balance)}</span></button>`).join('')
    : `<div class="item no-match">${query ? '명단에 그 이름이 없습니다' : '이름을 입력하세요'}</div>`}
    ${addPanelHtml({ name: parsed.name, choices, grades, selectId: 'ch-add-grade' })}`;
}

function bind() {
  const q = document.getElementById('ch-q');
  q?.addEventListener('input', (e) => { query = e.target.value; paintResults(); });

  document.getElementById('ch-grades')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    const v = btn.dataset.filter;
    gradeFilter = (v === 'teacher' || v === 'general') ? v : Number(v);
    paintGrades();
    paintResults();
  });

  document.getElementById('ch-results')?.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick]');
    if (pick) { S.chargePicked = { id: Number(pick.dataset.pick) }; paint(); return; }
    const add = e.target.closest('[data-add-name]');
    if (!add) return;
    const name = add.dataset.addName;
    const kind = add.dataset.addKind;
    let grade = add.dataset.addGrade ? Number(add.dataset.addGrade) : null;
    if (kind === 'student' && !grade) {
      grade = Number(document.getElementById('ch-add-grade')?.value || 0) || null;
      if (!grade) { toast('학년을 골라 주세요.', 'bad'); return; }
    }
    try {
      const res = await api.addParticipant(name, grade, kind);
      await loadRoster(true);
      S.chargePicked = { id: res.participant.id };
      query = '';
      const label = kind === 'teacher' ? '교사로' : kind === 'general' ? '일반으로' : `${grade}학년 학생으로`;
      toast(res.created ? `${name} 님을 ${label} 등록했습니다.` : '이미 명단에 있는 사람입니다.', res.created ? 'good' : '');
      paint();
    } catch (err) { toast(err.message, 'bad'); }
  });

  document.querySelectorAll('[data-amt]').forEach((btn) => btn.addEventListener('click', () => {
    S.chargeAmount = Number(btn.dataset.amt);
    paint();
  }));

  const input = document.getElementById('ch-amount');
  input?.addEventListener('input', (e) => {
    const v = parseAmount(e.target.value);
    S.chargeAmount = v > 1000000 ? 1000000 : v;
    const btn = document.getElementById('ch-go');
    if (btn) {
      btn.disabled = !(S.chargeAmount > 0);
      btn.textContent = S.chargeAmount > 0 ? `${won(S.chargeAmount)} 충전하기` : '금액을 넣어 주세요';
    }
  });

  document.querySelectorAll('[data-method]').forEach((btn) => btn.addEventListener('click', () => {
    S.chargeMethod = btn.dataset.method;
    document.querySelectorAll('[data-method]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.method === S.chargeMethod)));
  }));

  document.getElementById('ch-go')?.addEventListener('click', (e) => doCharge(e.currentTarget));

  rootEl.removeEventListener('click', onRootClick);
  rootEl.addEventListener('click', onRootClick);
}

async function doCharge(btn) {
  if (!S.chargePicked) return;
  const amount = S.chargeAmount || 0;
  if (amount <= 0) return;
  const note = document.getElementById('ch-note')?.value || '';
  const method = S.chargeMethod || 'cash';
  await busy(btn, async () => {
    try {
      const res = await api.charge(S.chargePicked.id, amount, method, note);
      lastCharge = { ...res, at: new Date().toISOString() };
      S.chargeAmount = 0;
      S.chargeMethod = 'cash';
      await Promise.all([loadRoster(true), loadChargeRecent(), loadSummary()]);
      S.chargePicked = { id: res.participant_id };
      paint();
      toast(`${res.name} +${won(res.amount)} 충전 · 잔액 ${won(res.balance)}`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

async function cancelCharge(id) {
  const row = (S.chargeRecent || []).find((c) => c.id === id);
  if (!row) return;
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<p><b>${esc(row.name)}</b> 님의 ${won(row.amount)} 충전을 취소합니다.</p>
    <p class="smalltext muted">지갑에서 ${won(row.amount)} 를 빼고 기록을 ‘취소’로 남깁니다. 그 돈을 이미 썼다면(현재 잔액이 충전액보다 적으면) 취소되지 않습니다.</p>
    <label class="field"><span class="label">사유(선택)</span><input type="text" id="cancel-reason" placeholder="예: 금액을 잘못 받음" maxlength="60"></label>`;
  openModal({ title: '충전 취소', body: wrap, actions: [] });
  const foot = document.getElementById('modal-foot');
  foot.hidden = false;
  foot.innerHTML = '';
  const no = document.createElement('button');
  no.type = 'button'; no.className = 'btn ghost'; no.textContent = '그대로 두기';
  no.addEventListener('click', () => { document.getElementById('modal').hidden = true; });
  const yes = document.createElement('button');
  yes.type = 'button'; yes.className = 'btn danger'; yes.textContent = '충전 취소';
  yes.addEventListener('click', () => busy(yes, async () => {
    try {
      const reason = document.getElementById('cancel-reason')?.value || '';
      await api.cancelCharge(id, reason);
      document.getElementById('modal').hidden = true;
      await Promise.all([loadRoster(true), loadChargeRecent(), loadSummary()]);
      paint();
      toast('충전을 취소했습니다.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));
  foot.append(no, yes);
}

async function loadMoreRecent() {
  if (loadingMore) return;
  loadingMore = true;
  try {
    await loadChargeRecent({ append: true });
    paint();
  } catch (err) { toast(err.message, 'bad'); }
  finally { loadingMore = false; }
}

async function reloadAll() {
  try {
    await Promise.all([loadRoster(true), loadChargeRecent(), loadSummary()]);
    paint();
    toast('명단과 충전 내역을 새로 불러왔습니다.');
  } catch (err) { toast(err.message, 'bad'); }
}
