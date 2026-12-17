// 부스 POS — 참여자 찾기 → 메뉴 담기 → 선결제(잔액 부족하면 결제 불가)
import { S, canPos, canManageMenus, defaultBoothId, loadRoster, loadPosRecent, loadSummary, cartTotal, cartItems, cartCount, hydrateThumbs } from '../app.js';
import { api } from '../api.js';
import { esc, won, num, kindLabel, kindBadge, shortKind, matchesName, busy, toast, openModal, when, gradesIn, parsePersonInput, existsIn, addPanelHtml } from '../ui.js';

let rootEl = null;
let query = '';
let gradeFilter = 0;   // 0 = 전체, 숫자 = 그 학년, 'teacher' | 'general'
let lastReceipt = null;
let loadingMore = false;

function person(list, id) {
  return list?.find((p) => p.id === id) || null;
}

function onRootClick(e) {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'clear-cart') { S.posCart.clear(); paint(); return; }
  if (act === 'unpick') { S.posPicked = null; query = ''; paint(); return; }
  if (act === 'history') { showHistory(); return; }
  if (act === 'more-recent') { loadMoreRecent(); return; }
  if (act === 'menu-manage') { window.dispatchEvent(new CustomEvent('nm:go', { detail: 'boothmenu' })); return; }
  if (act === 'reload') { reloadAll(); return; }
  const cancel = e.target.closest('[data-cancel]');
  if (cancel) cancelOrder(Number(cancel.dataset.cancel));
}

export function render(root) {
  if (rootEl !== root) rootEl = root;
  paint();
}

function paint() {
  if (!rootEl) return;
  if (!canPos()) {
    rootEl.innerHTML = `<div class="empty"><b>부스 담당자만 쓸 수 있는 화면입니다</b>
      부스 담당자로 지정되면 이곳에서 결제할 수 있습니다. 관리자에게 요청해 주세요.</div>`;
    return;
  }
  const boothId = defaultBoothId();
  S.posBoothId = boothId;
  const booth = S.board.find((b) => b.id === boothId);
  const mine = new Set((S.me?.my_booths || []).map((b) => b.id));
  const picked = person(S.roster, S.posPicked?.id) || null;
  S.posPicked = picked;
  const total = cartTotal();
  const balance = picked?.balance ?? 0;
  const short = total - balance;
  const allClosed = S.board.length > 0 && S.board.every((b) => !b.open);

  rootEl.innerHTML = `<div class="stack">
    ${allClosed ? `<div class="notice warn" role="status"><b>야시장 영업이 마감되었습니다.</b>
      지금은 어떤 부스에서도 결제할 수 없습니다. 잔액·주문 내역은 [통계·관리]에서 그대로 볼 수 있습니다.</div>` : ''}
    <section class="card tight">
      <div class="row between">
        <div class="row grow">
          <label class="field">
            <span class="label">부스</span>
            <select id="pos-booth">${S.board.map((b) => `<option value="${b.id}" ${b.id === boothId ? 'selected' : ''}>${esc(b.name)}${mine.has(b.id) ? ' · 내 부스' : ''}${b.open ? '' : ' (마감)'}</option>`).join('')}</select>
          </label>
          ${booth ? (booth.open ? '<span class="badge green">영업 중</span>' : '<span class="badge coral">마감 — 주문 불가</span>') : ''}
        </div>
        <div class="row">
          <span class="chip soft">오늘 ${booth ? num((S.summary?.booths || []).find((b) => b.id === boothId)?.orders || 0) : 0}건</span>
          <button type="button" class="btn small ghost" data-act="reload">새로고침</button>
        </div>
      </div>
    </section>

    <div class="pos-grid">
      <div class="stack">
        <section class="card" aria-label="참여자 찾기">
          <div class="card-head"><h2 class="grow">1. 누구에게 파나요?</h2>
            <span class="chip soft">${S.roster ? num(S.roster.length) : 0}명</span></div>
          ${picked ? pickedCard(picked) : `
            <div class="search-box">
              <span class="mag" aria-hidden="true">
                <svg viewBox="0 0 20 20" width="18" height="18"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="#121212" stroke-width="2"/><path d="M12.8 12.8 17 17" stroke="#121212" stroke-width="2"/></svg>
              </span>
              <input type="search" id="pos-q" placeholder="이름 · 초성 · 학년 (예: 김이삭, ㄱㅇㅅ, 10김, 교사 김)" autocomplete="off" value="${esc(query)}" aria-label="참여자 검색">
            </div>
            <div class="row result-filters" id="pos-grades"></div>
            <div class="results" id="pos-results" role="listbox" aria-label="찾은 참여자"></div>
          `}
        </section>

        <section class="card" aria-label="메뉴">
          <div class="card-head"><h2 class="grow">2. 메뉴 담기</h2>
            ${canManageMenus() ? '<button type="button" class="btn tiny" data-act="menu-manage">메뉴 관리</button>' : ''}
            ${booth ? `<span class="chip ${esc(booth.color)}">${esc(booth.name)}</span>` : ''}</div>
          ${booth?.menus?.length ? `<div class="menu-tiles">${booth.menus.map((m) => `
            <button type="button" class="tile" data-menu="${m.id}" ${m.sold_out || !booth.open ? 'disabled' : ''}>
              ${m.image_url || m.has_image ? `<span class="thumb tile-thumb">${m.image_url ? `<img src="${esc(m.image_url)}" alt="" loading="lazy">` : `<img data-thumb="${m.id}" alt="" loading="lazy">`}</span>` : ''}
              <span class="tn">${esc(m.name)}</span>
              <span class="tp">${won(m.price)}</span>
              ${m.sold_out ? '<span class="badge-out">품절</span>' : ''}
            </button>`).join('')}</div>`
            : `<div class="empty"><b>이 부스에 메뉴가 없습니다</b>${canManageMenus() ? '위 [메뉴 관리]에서 이 부스 메뉴를 추가해 주세요.' : '관리자에게 메뉴 등록을 요청해 주세요.'}</div>`}
        </section>
      </div>

      <div class="stack">
        <section class="cart" aria-label="장바구니와 결제">
          <div class="cart-head"><span class="grow">3. 확인하고 결제</span>${cartCount() ? `<span class="chip yellow">${cartCount()}개</span>` : ''}</div>
          <div class="cart-lines">
            ${S.posCart.size ? Array.from(S.posCart.values()).map((line) => `
              <div class="cart-line" data-line="${line.menu.id}">
                <div><div class="lname">${esc(line.menu.name)}</div><div class="lsub">${won(line.menu.price)} × ${line.qty}</div></div>
                <div class="stepper">
                  <button type="button" data-step="-1" data-id="${line.menu.id}" aria-label="${esc(line.menu.name)} 하나 빼기">−</button>
                  <span class="q">${line.qty}</span>
                  <button type="button" data-step="1" data-id="${line.menu.id}" aria-label="${esc(line.menu.name)} 하나 더">+</button>
                </div>
                <div class="lt num">${won(line.menu.price * line.qty)}</div>
              </div>`).join('')
              : `<p class="smalltext muted">왼쪽 메뉴를 눌러 담으세요.</p>`}
          </div>
          <div class="cart-total">
            <div class="line big"><span>합계</span><span class="num">${won(total)}</span></div>
            ${picked ? `<div class="line"><span>${esc(picked.name)} 잔액</span><span class="num">${won(balance)}</span></div>
              <div class="line ${short > 0 ? 'warn' : ''}"><span>결제 후 잔액</span><span class="num">${won(balance - total)}</span></div>` : ''}
          </div>
          <div class="cart-actions">
            ${short > 0 ? `<div class="short-note">잔액이 ${won(short)} 부족합니다. 충전소에서 충전한 뒤 다시 결제해 주세요.</div>` : ''}
            <button type="button" class="btn green big wide" id="pay-btn" ${(!picked || !S.posCart.size || !booth?.open || short > 0) ? 'disabled' : ''}>
              ${total ? `${won(total)} 선결제` : '메뉴를 담아 주세요'}
            </button>
            ${S.posCart.size ? '<button type="button" class="btn ghost wide" data-act="clear-cart">장바구니 비우기</button>' : ''}
            ${lastReceipt ? `<div class="notice"><b>방금 결제</b> · ${esc(lastReceipt.name)} ${won(lastReceipt.total)} → 남은 잔액 ${won(lastReceipt.balance)} <span class="tiny muted">(${when(lastReceipt.at)})</span></div>` : ''}
          </div>
        </section>

        <section class="card flat" aria-label="최근 결제">
          <div class="card-head"><h2 class="grow">최근 결제</h2><span class="tiny muted">잘못 눌렀으면 바로 취소하세요</span></div>
          ${S.posRecent?.length ? `<div class="log">${S.posRecent.map((o) => `
            <div class="log-item ${o.status === 'canceled' ? 'canceled' : ''}">
              <div class="lt">
                <b>${esc(o.name)} <span class="badge ${kindBadge(o)}">${esc(kindLabel(o))}</span></b>
                <span class="sub">${esc((o.items || []).map((i) => `${i.menu_name}×${i.qty}`).join(' · ')) || '—'} · ${when(o.created_at)}</span>
              </div>
              <div class="amt num">${won(o.total)}</div>
              ${o.status === 'paid' ? `<button type="button" class="btn tiny danger" data-cancel="${o.id}">취소</button>` : '<span class="badge">취소됨</span>'}
            </div>`).join('')}</div>
            <div class="more-row">
              <span class="tiny muted">최근 ${num(S.posRecent.length)}건 보는 중</span>
              ${S.posRecentMore
                ? '<button type="button" class="btn small" data-act="more-recent">오래된 주문 더 보기</button>'
                : (S.posRecent.length > 15 ? '<span class="tiny muted">모든 주문을 불러왔습니다</span>' : '')}
            </div>`
            : '<p class="smalltext muted">아직 결제 내역이 없습니다.</p>'}
        </section>
      </div>
    </div>
  </div>`;

  // ── 검색 결과·학년 칩은 따로 갱신(입력 중 커서가 튀지 않게)
  paintGrades();
  paintResults();
  bind();
  hydrateThumbs(rootEl);
}

function pickedCard(p) {
  return `<div class="picked">
    <div class="who-line">
      <span class="badge ${kindBadge(p)}">${esc(kindLabel(p))}</span>
      <span class="name">${esc(p.name)}</span>
      <button type="button" class="btn small switch-btn" data-act="unpick" aria-label="다른 참여자 찾기">다른 사람 선택</button>
    </div>
    <div>
      <div class="label">현재 잔액</div>
      <div class="balance num ${p.balance === 0 ? 'zero' : ''}">${won(p.balance)}</div>
    </div>
    <div class="row">
      <button type="button" class="btn small" data-act="history">충전·구매 이력</button>
      ${p.balance === 0 ? '<span class="tiny">잔액이 0원입니다. 충전소에서 충전해 주세요.</span>' : ''}
    </div>
  </div>`;
}

function paintGrades() {
  const box = document.getElementById('pos-grades');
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

function filtered() {
  const list = S.roster || [];
  return list.filter((p) => {
    if (gradeFilter === 'teacher' || gradeFilter === 'general') {
      if (p.grade) return false;
      if ((p.kind === 'general' ? 'general' : 'teacher') !== gradeFilter) return false;
    } else if (gradeFilter && p.grade !== gradeFilter) return false;
    return matchesName(p.name, query) || String(p.grade || '') === String(query).trim();
  });
}

function paintResults() {
  const box = document.getElementById('pos-results');
  if (!box) return;
  if (!S.roster) { box.innerHTML = '<p class="smalltext muted">명단을 불러오는 중…</p>'; return; }
  const list = filtered().slice(0, 8);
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
  box.innerHTML = `${list.length ? list.map((p) => `
      <button type="button" class="item" role="option" data-pick="${p.id}">
        <span class="gr">${esc(shortKind(p))}</span>
        <span class="nm">${esc(p.name)}</span>
        <span class="bal ${p.balance === 0 ? 'muted' : ''}">${won(p.balance)}</span>
      </button>`).join('')
    : `<div class="item no-match">${query ? '명단에 그 이름이 없습니다' : '이름을 입력하세요'}</div>`}
    ${addPanelHtml({ name: parsed.name, choices, grades, selectId: 'pos-add-grade' })}`;
}

function bind() {
  document.getElementById('pos-booth')?.addEventListener('change', async (e) => {
    S.posBoothId = Number(e.target.value);
    S.posCart.clear();
    S.posPicked = null;
    lastReceipt = null;
    await loadPosRecent(S.posBoothId, { reset: true }).catch(() => { S.posRecent = null; S.posRecentMore = false; });
    paint();
  });

  const q = document.getElementById('pos-q');
  q?.addEventListener('input', (e) => { query = e.target.value; paintResults(); });
  q?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = document.querySelector('#pos-results [data-pick]');
      if (first) first.click();
    }
  });

  document.getElementById('pos-grades')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    const v = btn.dataset.filter;
    gradeFilter = (v === 'teacher' || v === 'general') ? v : Number(v);
    paintGrades();
    paintResults();
  });

  document.getElementById('pos-results')?.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      S.posPicked = person(S.roster, Number(pick.dataset.pick));
      paint();
      return;
    }
    const add = e.target.closest('[data-add-name]');
    if (!add) return;
    const name = add.dataset.addName;
    const kind = add.dataset.addKind;
    let grade = add.dataset.addGrade ? Number(add.dataset.addGrade) : null;
    if (kind === 'student' && !grade) {
      grade = Number(document.getElementById('pos-add-grade')?.value || 0) || null;
      if (!grade) { toast('학년을 골라 주세요.', 'bad'); return; }
    }
    try {
      const res = await api.addParticipant(name, grade, kind);
      await loadRoster(true);
      S.posPicked = person(S.roster, res.participant.id);
      query = '';
      const label = kind === 'teacher' ? '교사로' : kind === 'general' ? '일반으로' : `${grade}학년 학생으로`;
      toast(res.created ? `${name} 님을 ${label} 등록했습니다.` : '이미 명단에 있어 그 사람을 골랐습니다.', res.created ? 'good' : '');
      paint();
    } catch (err) { toast(err.message, 'bad'); }
  });

  rootEl.querySelector('.menu-tiles')?.addEventListener('click', (e) => {
    const tile = e.target.closest('[data-menu]');
    if (!tile || tile.disabled) return;
    const booth = S.board.find((b) => b.id === S.posBoothId);
    const menu = booth?.menus.find((m) => m.id === Number(tile.dataset.menu));
    if (!menu) return;
    const line = S.posCart.get(menu.id);
    if (line) { if (line.qty < 99) line.qty += 1; }
    else S.posCart.set(menu.id, { menu, qty: 1 });
    paint();
  });

  rootEl.querySelector('.cart-lines')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-step]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const line = S.posCart.get(id);
    if (!line) return;
    line.qty += Number(btn.dataset.step);
    if (line.qty < 1) S.posCart.delete(id);
    paint();
  });

  document.getElementById('pay-btn')?.addEventListener('click', (e) => doPay(e.currentTarget));

  rootEl.removeEventListener('click', onRootClick);
  rootEl.addEventListener('click', onRootClick);
}

async function loadMoreRecent() {
  if (loadingMore) return;
  loadingMore = true;
  try {
    await loadPosRecent(S.posBoothId, { append: true });
    paint();
  } catch (err) { toast(err.message, 'bad'); }
  finally { loadingMore = false; }
}

async function reloadAll() {
  try {
    await Promise.all([loadRoster(true), loadPosRecent(S.posBoothId), loadSummary()]);
    if (S.posPicked) S.posPicked = person(S.roster, S.posPicked.id);
    paint();
    toast('명단과 결제 내역을 새로 불러왔습니다.');
  } catch (err) { toast(err.message, 'bad'); }
}

async function doPay(btn) {
  const booth = S.board.find((b) => b.id === S.posBoothId);
  if (!booth || !S.posPicked || !S.posCart.size) return;
  const target = S.posPicked;
  const items = cartItems();
  await busy(btn, async () => {
    try {
      const res = await api.pay(booth.id, target.id, items);
      S.posCart.clear();
      lastReceipt = { ...res, at: new Date().toISOString() };
      await Promise.all([loadRoster(true), loadPosRecent(booth.id), loadSummary()]);
      S.posPicked = person(S.roster, target.id) || { ...target, balance: res.balance };
      paint();
      toast(`${res.name} · ${won(res.total)} 결제 완료 (남은 잔액 ${won(res.balance)})`, 'good');
    } catch (err) {
      toast(err.message, 'bad');
      if (err.hint === 'INSUFFICIENT') await reloadAll();
    }
  });
}

async function cancelOrder(orderId) {
  const row = (S.posRecent || []).find((o) => o.id === orderId);
  if (!row) return;
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<p><b>${esc(row.name)}</b> 님의 ${won(row.total)} 결제를 취소하고 전액 되돌립니다.</p>
    <div class="tiny muted">${esc((row.items || []).map((i) => `${i.menu_name}×${i.qty}`).join(' · '))}</div>
    <label class="field"><span class="label">사유(선택)</span><input type="text" id="cancel-reason" placeholder="예: 잘못 눌렀어요" maxlength="60"></label>`;
  openModal({ title: '결제 취소', body: wrap, actions: [] });
  const foot = document.getElementById('modal-foot');
  foot.hidden = false;
  foot.innerHTML = '';
  const no = document.createElement('button');
  no.type = 'button'; no.className = 'btn ghost'; no.textContent = '그대로 두기';
  no.addEventListener('click', () => { document.getElementById('modal').hidden = true; });
  const yes = document.createElement('button');
  yes.type = 'button'; yes.className = 'btn danger'; yes.textContent = '전액 취소';
  yes.addEventListener('click', () => busy(yes, async () => {
    try {
      const reason = document.getElementById('cancel-reason')?.value || '';
      await api.cancelOrder(orderId, reason);
      document.getElementById('modal').hidden = true;
      await Promise.all([loadRoster(true), loadPosRecent(S.posBoothId), loadSummary()]);
      if (S.posPicked) S.posPicked = person(S.roster, S.posPicked.id);
      paint();
      toast('결제를 취소하고 잔액을 되돌렸습니다.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));
  foot.append(no, yes);
}

async function showHistory() {
  if (!S.posPicked) return;
  try {
    const h = await api.history(S.posPicked.id);
    const wrap = document.createElement('div');
    wrap.className = 'stack';
    wrap.innerHTML = `<div class="row"><span class="badge ${kindBadge(h.participant)}">${esc(kindLabel(h.participant))}</span>
        <b>${esc(h.participant.name)}</b><span class="chip soft">잔액 ${won(h.participant.balance)}</span></div>
      <h3 class="smalltext">충전</h3>
      ${h.charges.length ? `<div class="log">${h.charges.map((c) => `<div class="log-item ${c.status === 'canceled' ? 'canceled' : ''}">
        <div class="lt"><b>${won(c.amount)}</b><span class="sub">${esc(c.method)} ${c.note ? `· ${esc(c.note)}` : ''} · ${when(c.created_at)}</span></div>
        <span class="amt num">${won(c.balance_after)}</span></div>`).join('')}</div>` : '<p class="smalltext muted">최근 충전 없음</p>'}
      <h3 class="smalltext">구매</h3>
      ${h.orders.length ? `<div class="log">${h.orders.map((o) => `<div class="log-item ${o.status === 'canceled' ? 'canceled' : ''}">
        <div class="lt"><b>${esc(o.booth)}</b><span class="sub">${esc((o.items || []).map((i) => `${i.menu_name}×${i.qty}`).join(' · '))} · ${when(o.created_at)}</span></div>
        <span class="amt num">${won(o.total)}</span></div>`).join('')}</div>` : '<p class="smalltext muted">최근 구매 없음</p>'}`;
    openModal({ title: '충전·구매 이력 (14일)', body: wrap, actions: [{ label: '닫기', kind: 'ghost' }] });
  } catch (err) { toast(err.message, 'bad'); }
}
