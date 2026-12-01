// 통계 & 관리 — 정산 요약, 참여자, 부스·메뉴, 매출, 운영자, 도구
import { S, canAdmin, loadOverview, loadBoard, loadSummary, loadRoster, resetEventState } from '../app.js';
import { api } from '../api.js';
import { SAMPLE_BOOTHS } from '../sample.js';
import { esc, won, num, gradeLabel, toast, busy, openModal, confirmAction, downloadCsv, when, parseAmount, matchesName } from '../ui.js';

let rootEl = null;
let q = '';
let grade = 0;

const SECTIONS = [
  ['people', '참여자'],
  ['booths', '부스·메뉴'],
  ['sales', '매출'],
  ['staff', '운영자'],
  ['tools', '도구'],
];

export function render(root) {
  rootEl = root;
  if (!canAdmin()) {
    rootEl.innerHTML = `<div class="empty"><b>관리자만 볼 수 있습니다</b>이 앱의 관리자 명부에 이메일이 등록되면 열립니다.</div>`;
    return;
  }
  if (!S.overview) {
    rootEl.innerHTML = '<p class="smalltext muted">통계를 불러오는 중…</p>';
    loadOverview(true).then(paint).catch((err) => {
      rootEl.innerHTML = `<div class="empty"><b>통계를 불러오지 못했습니다</b>${esc(err.message)}</div>`;
    });
    return;
  }
  paint();
}

async function refresh() {
  await Promise.all([loadOverview(true), loadBoard(), loadSummary(), loadRoster(true).catch(() => {})]);
  paint();
}

function onRootClick(e) {
  const go = e.target.closest('[data-sec]')?.dataset.sec;
  if (go) { S.adminSection = go; paint(); return; }
  if (e.target.closest('[data-refresh]')) { busy(e.target.closest('[data-refresh]'), refresh); return; }
  const csv = e.target.closest('[data-csv]');
  if (csv) { exportParticipants(); return; }
  const edit = e.target.closest('[data-menu-edit]');
  if (edit) { menuForm(Number(edit.dataset.menuEdit)); return; }
  const sold = e.target.closest('[data-sold]');
  if (sold) { toggleSoldOut(Number(sold.dataset.sold), sold.dataset.next === '1', sold); return; }
  const del = e.target.closest('[data-menu-del]');
  if (del) { deleteMenu(Number(del.dataset.menuDel)); return; }
  const boothEdit = e.target.closest('[data-booth-edit]');
  if (boothEdit) { boothForm(Number(boothEdit.dataset.boothEdit)); return; }
  const hist = e.target.closest('[data-history]');
  if (hist) { showHistory(Number(hist.dataset.history)); return; }
  const cancelOrder = e.target.closest('[data-cancel-order]');
  if (cancelOrder) { cancelOrderById(Number(cancelOrder.dataset.cancelOrder)); return; }
  const cancelCharge = e.target.closest('[data-cancel-charge]');
  if (cancelCharge) { cancelChargeById(Number(cancelCharge.dataset.cancelCharge)); return; }
  const rmStaff = e.target.closest('[data-rm-staff]');
  if (rmStaff) { removeStaff(Number(rmStaff.dataset.rmStaff)); return; }
  const rmBoothStaff = e.target.closest('[data-rm-booth-staff]');
  if (rmBoothStaff) { removeBoothStaff(Number(rmBoothStaff.dataset.rmBoothStaff)); return; }
}

function paint() {
  const o = S.overview;
  if (!o) return;
  const t = o.totals;
  const diff = Number(t.diff);
  const section = S.adminSection;

  rootEl.innerHTML = `<div class="stack">
    <div class="row between">
      <div class="section-title"><h1>통계 &amp; 관리</h1><span class="muted">관리자 화면 · 돈은 여기서만 움직입니다</span></div>
      <button type="button" class="btn small ghost" data-refresh>새로고침</button>
    </div>

    <section class="kpis" aria-label="정산 요약">
      <div class="kpi cyan"><div class="label">총 충전</div><div class="value num">${won(t.charged)}</div></div>
      <div class="kpi yellow"><div class="label">총 사용</div><div class="value num">${won(t.spent)}</div></div>
      <div class="kpi green"><div class="label">남은 잔액 합</div><div class="value num">${won(t.balance)}</div></div>
      <div class="kpi coral"><div class="label">주문</div><div class="value num">${num(t.orders)}건</div></div>
    </section>

    <div class="row between">
      <div class="row">
        <span class="badge ${diff === 0 ? 'green' : 'coral'}">${diff === 0 ? '정합성 확인 · 차액 0원' : `차액 ${won(diff)} · 확인 필요`}</span>
        <span class="tiny muted">총 충전 − 총 사용 = 남은 잔액 합 (${num(t.participants)}명 · 잔액 있는 사람 ${num(t.with_money)}명 · 취소된 주문 ${num(t.canceled_orders)}건)</span>
      </div>
      <div class="seg" role="tablist" aria-label="관리 항목">
        ${SECTIONS.map(([k, label]) => `<button type="button" role="tab" data-sec="${k}" aria-pressed="${section === k}">${label}</button>`).join('')}
      </div>
    </div>

    ${section === 'people' ? peopleSection(o) : ''}
    ${section === 'booths' ? boothsSection() : ''}
    ${section === 'sales' ? salesSection(o) : ''}
    ${section === 'staff' ? staffSection(o) : ''}
    ${section === 'tools' ? toolsSection() : ''}
  </div>`;

  paintPeopleFilter();
  bind();
}

// ── 참여자 ───────────────────────────────────────────────
function peopleSection(o) {
  return `<section class="card">
    <div class="card-head">
      <h2 class="grow">참여자별 현황</h2>
      <button type="button" class="btn small" data-csv>CSV 내려받기</button>
    </div>
    <div class="row">
      <label class="search-box grow"><input type="search" id="pp-q" placeholder="이름 · 초성으로 찾기" value="${esc(q)}" aria-label="참여자 찾기"></label>
      <div id="pp-grades" class="seg" role="group" aria-label="학년 거르기"></div>
    </div>
    <div class="table-wrap table-scroll" id="pp-table"></div>
    <p class="tiny muted">행을 누르면 그 사람의 충전·구매 이력이 열립니다. 잔액은 충전 − 사용으로 자동 계산됩니다.</p>
  </section>`;
}

function paintPeopleFilter() {
  const box = document.getElementById('pp-grades');
  if (box) {
    box.innerHTML = [0, 10, 11, 12].map((g) => `<button type="button" data-pgrade="${g}" aria-pressed="${grade === g}">${g ? `${g}학년` : '전체'}</button>`).join('')
      + `<button type="button" data-pgrade="staff" aria-pressed="${grade === 'staff'}">교직원</button>`;
  }
  paintPeopleTable();
}

function paintPeopleTable() {
  const box = document.getElementById('pp-table');
  if (!box || !S.overview) return;
  const rows = S.overview.participants.filter((p) => {
    if (grade === 'staff') { if (p.grade) return false; }
    else if (grade && p.grade !== grade) return false;
    return matchesName(p.name, q);
  });
  if (!rows.length) {
    box.innerHTML = `<div class="empty"><b>해당하는 참여자가 없습니다</b>도구 탭에서 명단을 일괄 등록할 수 있습니다.</div>`;
    return;
  }
  box.innerHTML = `<table><thead><tr>
      <th>학년</th><th>이름</th><th class="num">충전</th><th class="num">사용</th><th class="num">잔액</th><th class="num">주문</th><th>최근</th>
    </tr></thead><tbody>${rows.map((p) => `<tr data-history="${p.id}" tabindex="0" role="button" aria-label="${esc(p.name)} 이력 열기">
      <td>${p.grade ? `${p.grade}` : '<span class="badge purple">교</span>'}</td>
      <td><b>${esc(p.name)}</b></td>
      <td class="num">${won(p.charged)}</td>
      <td class="num">${won(p.spent)}</td>
      <td class="num"><b>${won(p.balance)}</b></td>
      <td class="num">${num(p.orders)}</td>
      <td class="tiny muted">${p.last_at && new Date(p.last_at).getFullYear() > 1971 ? when(p.last_at) : '—'}</td>
    </tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="2">합계 ${num(rows.length)}명</td>
      <td class="num">${won(rows.reduce((s, p) => s + Number(p.charged), 0))}</td>
      <td class="num">${won(rows.reduce((s, p) => s + Number(p.spent), 0))}</td>
      <td class="num">${won(rows.reduce((s, p) => s + Number(p.balance), 0))}</td>
      <td colspan="2"></td></tr></tfoot></table>`;
}

function exportParticipants() {
  const rows = [['학년', '이름', '충전', '사용', '잔액', '주문건수', '최근이용']];
  for (const p of S.overview?.participants || []) {
    rows.push([p.grade || '교직원', p.name, p.charged, p.spent, p.balance, p.orders,
      p.last_at && new Date(p.last_at).getFullYear() > 1971 ? when(p.last_at) : '']);
  }
  downloadCsv('별무리-야시장-참여자현황.csv', rows);
  toast('CSV 파일을 내려받았습니다.', 'good');
}

// ── 부스·메뉴 ────────────────────────────────────────────
function boothsSection() {
  return `<section class="card">
    <div class="card-head">
      <h2 class="grow">부스 · 메뉴</h2>
      <button type="button" class="btn small primary" id="booth-add">부스 추가</button>
      <button type="button" class="btn small" id="seed-booths">시트 부스 10곳 불러오기</button>
    </div>
    <div class="stack">
      ${S.board.length ? S.board.map((b) => boothBlock(b)).join('') : '<div class="empty"><b>부스가 없습니다</b>‘시트 부스 10곳 불러오기’로 시작해 보세요.</div>'}
    </div>
  </section>`;
}

function boothBlock(b) {
  const revenue = S.overview?.booth_sales?.find((x) => x.id === b.id);
  return `<div class="tool-block">
    <div class="row between">
      <div class="row">
        <span class="chip ${esc(b.color)}">${esc(b.name)}</span>
        ${b.open ? '<span class="badge green">영업 중</span>' : '<span class="badge">마감</span>'}
        <span class="tiny muted">${b.tagline ? esc(b.tagline) : ''}</span>
      </div>
      <div class="row">
        <span class="tiny muted">${revenue ? `${won(revenue.revenue)} · ${num(revenue.orders)}건` : '판매 전'}</span>
        <button type="button" class="btn tiny" data-booth-edit="${b.id}">부스 수정</button>
        <button type="button" class="btn tiny primary" data-menu-add="${b.id}">메뉴 추가</button>
      </div>
    </div>
    ${b.menus.length ? `<div class="table-wrap"><table>
      <thead><tr><th>메뉴</th><th class="num">가격</th><th>상태</th><th></th></tr></thead>
      <tbody>${b.menus.map((m) => `<tr>
        <td>${esc(m.name)}</td>
        <td class="num">${won(m.price)}</td>
        <td>${m.sold_out ? '<span class="badge coral">품절</span>' : '<span class="badge green">판매 중</span>'}</td>
        <td class="num nowrap">
          <button type="button" class="btn tiny" data-sold="${m.id}" data-next="${m.sold_out ? '0' : '1'}">${m.sold_out ? '품절 해제' : '품절'}</button>
          <button type="button" class="btn tiny" data-menu-edit="${m.id}">수정</button>
          <button type="button" class="btn tiny danger" data-menu-del="${m.id}">삭제</button>
        </td></tr>`).join('')}</tbody></table></div>`
      : '<p class="smalltext muted">메뉴가 없습니다. ‘메뉴 추가’를 눌러 주세요.</p>'}
  </div>`;
}

// ── 매출 ─────────────────────────────────────────────────
function salesSection(o) {
  return `<div class="two-col">
    <section class="card">
      <div class="card-head"><h2 class="grow">부스별 매출</h2><span class="tiny muted">취소된 주문 제외</span></div>
      <div class="table-wrap"><table><thead><tr><th>부스</th><th class="num">매출</th><th class="num">주문</th><th class="num">메뉴</th></tr></thead>
        <tbody>${o.booth_sales.map((b) => `<tr><td>${esc(b.name)}${b.open ? '' : ' <span class="badge">마감</span>'}</td>
          <td class="num"><b>${won(b.revenue)}</b></td><td class="num">${num(b.orders)}</td><td class="num">${num(b.menus)}</td></tr>`).join('')}</tbody></table></div>
    </section>
    <section class="card">
      <div class="card-head"><h2 class="grow">메뉴별 판매</h2><span class="tiny muted">판 적 없는 메뉴 포함</span></div>
      <div class="table-wrap table-scroll"><table><thead><tr><th>부스</th><th>메뉴</th><th class="num">수량</th><th class="num">매출</th></tr></thead>
        <tbody>${o.menu_sales.map((m) => `<tr><td class="tiny">${esc(m.booth)}</td><td>${esc(m.name)}${m.sold_out ? ' <span class="badge coral">품절</span>' : ''}</td>
          <td class="num">${num(m.qty)}</td><td class="num">${won(m.revenue)}</td></tr>`).join('')}</tbody></table></div>
    </section>
    <section class="card">
      <div class="card-head"><h2 class="grow">최근 주문</h2><span class="tiny muted">취소하면 전액 환불</span></div>
      ${o.recent_orders.length ? `<div class="table-wrap table-scroll"><table><thead><tr><th>시각</th><th>부스</th><th>사람</th><th class="num">금액</th><th></th></tr></thead>
        <tbody>${o.recent_orders.map((x) => `<tr class="${x.status === 'canceled' ? 'canceled' : ''}">
          <td class="tiny">${when(x.created_at)}</td><td class="tiny">${esc(x.booth)}</td><td>${esc(x.name)}</td>
          <td class="num">${won(x.total)}</td>
          <td class="num">${x.status === 'paid' ? `<button type="button" class="btn tiny danger" data-cancel-order="${x.id}">취소</button>` : '<span class="badge">취소</span>'}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="smalltext muted">주문이 없습니다.</p>'}
    </section>
    <section class="card">
      <div class="card-head"><h2 class="grow">최근 충전</h2><span class="tiny muted">잔액이 남아 있을 때만 취소</span></div>
      ${o.recent_charges.length ? `<div class="table-wrap table-scroll"><table><thead><tr><th>시각</th><th>사람</th><th class="num">금액</th><th></th></tr></thead>
        <tbody>${o.recent_charges.map((c) => `<tr class="${c.status === 'canceled' ? 'canceled' : ''}">
          <td class="tiny">${when(c.created_at)}</td><td>${esc(c.name)}</td><td class="num">+${won(c.amount)}</td>
          <td class="num">${c.status === 'active' ? `<button type="button" class="btn tiny danger" data-cancel-charge="${c.id}">취소</button>` : '<span class="badge">취소</span>'}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="smalltext muted">충전 기록이 없습니다.</p>'}
    </section>
  </div>`;
}

// ── 운영자 ───────────────────────────────────────────────
function staffSection(o) {
  return `<div class="two-col">
    <section class="card">
      <div class="card-head"><h2 class="grow">관리자 · 운영 교사</h2><span class="tiny muted">충전소를 쓸 수 있습니다</span></div>
      <div class="row">
        <label class="field grow"><span class="label">이메일</span><input type="email" id="st-email" placeholder="teacher@bmrschool.org"></label>
        <label class="field grow"><span class="label">이름(선택)</span><input type="text" id="st-name" placeholder="조은길"></label>
        <label class="field"><span class="label">권한</span><select id="st-role"><option value="operator">운영 교사</option><option value="admin">관리자</option></select></label>
        <button type="button" class="btn primary" id="st-add">추가</button>
      </div>
      <div class="table-wrap"><table><thead><tr><th>이메일</th><th>이름</th><th>권한</th><th>연결</th><th></th></tr></thead>
        <tbody>${o.staff.map((s) => `<tr><td class="tiny">${esc(s.email)}</td><td>${esc(s.name || '—')}</td>
          <td>${s.role === 'admin' ? '<span class="badge yellow">관리자</span>' : '<span class="badge">운영 교사</span>'}</td>
          <td>${s.linked ? '<span class="badge green">로그인함</span>' : '<span class="tiny muted">첫 로그인 시 연결</span>'}</td>
          <td class="num"><button type="button" class="btn tiny danger" data-rm-staff="${s.id}">빼기</button></td></tr>`).join('')}</tbody></table></div>
      <p class="tiny muted">이메일만 등록해 두면 그 계정으로 처음 로그인할 때 자동으로 연결됩니다. BMR APPS 관리자는 이 목록과 상관없이 항상 관리자입니다.</p>
    </section>

    <section class="card">
      <div class="card-head"><h2 class="grow">부스 담당자</h2><span class="tiny muted">담당 부스만 POS 결제</span></div>
      <div class="row">
        <label class="field grow"><span class="label">부스</span><select id="bs-booth">${S.board.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>
        <label class="field grow"><span class="label">이메일</span><input type="email" id="bs-email" placeholder="student@bmrschool.org"></label>
        <label class="field grow"><span class="label">이름(선택)</span><input type="text" id="bs-name" placeholder="김이삭"></label>
        <button type="button" class="btn primary" id="bs-add">추가</button>
      </div>
      <div class="table-wrap"><table><thead><tr><th>부스</th><th>이메일</th><th>이름</th><th>연결</th><th></th></tr></thead>
        <tbody>${o.booth_staff.map((b) => `<tr><td class="tiny">${esc(b.booth)}</td><td class="tiny">${esc(b.email)}</td>
          <td>${esc(b.name || '—')}</td>
          <td>${b.linked ? '<span class="badge green">로그인함</span>' : '<span class="tiny muted">첫 로그인 시 연결</span>'}</td>
          <td class="num"><button type="button" class="btn tiny danger" data-rm-booth-staff="${b.id}">빼기</button></td></tr>`).join('')}</tbody></table></div>
      <p class="tiny muted">부스 담당 학생은 그 부스의 결제·메뉴 관리만 할 수 있고, 충전소는 쓸 수 없습니다.</p>
    </section>
  </div>`;
}

// ── 도구 ─────────────────────────────────────────────────
function toolsSection() {
  return `<div class="two-col">
    <section class="card">
      <div class="card-head"><h2 class="grow">참여자 명단 일괄 등록</h2></div>
      <p class="smalltext muted">한 줄에 한 명씩. <b>10김이삭</b> 처럼 학년을 붙이거나 이름만 적어도 됩니다.
        금액을 함께 넣으려면 <b>10김이삭,10000</b> 처럼 쉼표 뒤에 적으세요(첫 충전으로 기록).</p>
      <label class="field"><span class="label">명단</span>
        <textarea id="imp-rows" placeholder="10김이삭&#10;박나림,40000&#10;신정우,20000&#10;유순복"></textarea></label>
      <div class="row"><button type="button" class="btn primary" id="imp-go">명단 등록</button>
        <span class="tiny muted" id="imp-preview"></span></div>
    </section>

    <section class="card">
      <div class="card-head"><h2 class="grow">이전 야시장(구글 시트) 부스 불러오기</h2></div>
      <p class="smalltext muted">2026 시트의 부스 ${SAMPLE_BOOTHS.length}곳과 메뉴·가격을 그대로 넣습니다. 이미 있는 부스·메뉴는 건너뜁니다.</p>
      <div class="table-wrap"><table><thead><tr><th>부스</th><th class="num">메뉴</th><th>가격대</th></tr></thead>
        <tbody>${SAMPLE_BOOTHS.map((b) => {
          const prices = b.menus.map((m) => m.price);
          return `<tr><td>${esc(b.name)}</td><td class="num">${b.menus.length}</td>
            <td class="tiny">${won(Math.min(...prices))}~${won(Math.max(...prices))}</td></tr>`;
        }).join('')}</tbody></table></div>
      <button type="button" class="btn" id="tool-seed">부스·메뉴 불러오기</button>
    </section>

    <section class="card">
      <div class="card-head"><h2 class="grow">행사 데이터 초기화</h2></div>
      <p class="smalltext muted">충전·주문·참여자를 모두 지웁니다. <b>부스·메뉴·운영자는 남습니다.</b> 되돌릴 수 없으니 행사가 끝난 뒤에만 쓰세요.</p>
      <div class="row">
        <label class="field grow"><span class="label">확인 문구로 ‘초기화’를 적어 주세요</span>
          <input type="text" id="reset-confirm" placeholder="초기화"></label>
        <button type="button" class="btn danger" id="reset-go">초기화</button>
      </div>
    </section>
  </div>`;
}

// ── 이벤트 ───────────────────────────────────────────────
function bind() {
  document.getElementById('pp-q')?.addEventListener('input', (e) => { q = e.target.value; paintPeopleTable(); });
  document.getElementById('pp-grades')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pgrade]');
    if (!btn) return;
    grade = btn.dataset.pgrade === 'staff' ? 'staff' : Number(btn.dataset.pgrade);
    paintPeopleFilter();
  });
  document.getElementById('pp-table')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-history]');
    if (row) showHistory(Number(row.dataset.history));
  });

  document.getElementById('booth-add')?.addEventListener('click', () => boothForm(null));
  document.getElementById('seed-booths')?.addEventListener('click', (e) => seedBooths(e.currentTarget));
  document.getElementById('tool-seed')?.addEventListener('click', (e) => seedBooths(e.currentTarget));
  document.querySelectorAll('[data-menu-add]').forEach((btn) => btn.addEventListener('click', () => menuForm(null, Number(btn.dataset.menuAdd))));

  document.getElementById('st-add')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const email = document.getElementById('st-email').value.trim();
    const name = document.getElementById('st-name').value.trim();
    const role = document.getElementById('st-role').value;
    if (!email) { toast('이메일을 적어 주세요.', 'bad'); return; }
    try { await api.saveStaff(email, name, role); await refresh(); toast('운영자를 추가했습니다.', 'good'); }
    catch (err) { toast(err.message, 'bad'); }
  }));

  document.getElementById('bs-add')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const boothId = Number(document.getElementById('bs-booth').value);
    const email = document.getElementById('bs-email').value.trim();
    const name = document.getElementById('bs-name').value.trim();
    if (!boothId || !email) { toast('부스와 이메일을 확인해 주세요.', 'bad'); return; }
    try { await api.saveBoothStaff(boothId, email, name); await refresh(); toast('부스 담당자를 추가했습니다.', 'good'); }
    catch (err) { toast(err.message, 'bad'); }
  }));

  const imp = document.getElementById('imp-rows');
  const preview = document.getElementById('imp-preview');
  const updatePreview = () => {
    if (!imp || !preview) return;
    const rows = parseRows(imp.value);
    preview.textContent = rows.length ? `${rows.length}명 · 충전 합계 ${won(rows.reduce((s, r) => s + (r.amount || 0), 0))}` : '';
  };
  imp?.addEventListener('input', updatePreview);
  updatePreview();
  document.getElementById('imp-go')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const rows = parseRows(imp.value);
    if (!rows.length) { toast('등록할 명단을 적어 주세요.', 'bad'); return; }
    try {
      const res = await api.importParticipants(rows);
      imp.value = '';
      updatePreview();
      await refresh();
      toast(`${res.added}명 등록 · ${res.skipped}명은 이미 있음 · ${res.charged}명 충전(${won(res.charged_amount)})`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));

  document.getElementById('reset-go')?.addEventListener('click', async (e) => {
    const text = document.getElementById('reset-confirm').value.trim();
    if (!text) { toast('확인 문구로 ‘초기화’를 적어 주세요.', 'bad'); return; }
    const ok = await confirmAction({
      title: '행사 데이터 초기화',
      body: '<p>충전·주문·참여자를 <b>모두 지웁니다.</b> 부스·메뉴·운영자는 남습니다.</p><p class="smalltext muted">되돌릴 수 없습니다.</p>',
      okLabel: '초기화 실행', danger: true,
    });
    if (!ok) return;
    try {
      await busy(e.currentTarget, async () => {
        await api.resetEvent(text);
        resetEventState();
        await refresh();
        toast('행사 데이터를 초기화했습니다.', 'good');
      });
    } catch (err) { toast(err.message, 'bad'); }
  });

  rootEl.removeEventListener('click', onRootClick);
  rootEl.addEventListener('click', onRootClick);
}

// 쉼표로 나누되 따옴표 안의 쉼표는 글자로 본다(구글 시트에서 그대로 붙여넣은 줄)
function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; } else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === '\t') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

function parseRows(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [first, second] = splitCsvLine(line);
    const head = (first || '').trim();
    if (!head) continue;
    const m = head.match(/^(\d{1,2})\s*[.\-]?\s*(.+)$/);
    const gradeNum = m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? Number(m[1]) : null;
    const name = (m ? m[2] : head).trim().replace(/^["']|["']$/g, '');
    if (!name) continue;
    // 시트의 머리글·합계 줄은 사람이 아니다
    if (/^(학년|이름|합계|총|잔액|메뉴|가격)/.test(name) || name.includes('/')) continue;
    if (/^[ㅇxX\-\s]+$/.test(name)) continue;
    const amount = second ? parseAmount(second) : 0;
    out.push({ name, grade: gradeNum, amount: amount > 0 ? amount : undefined });
  }
  return out.slice(0, 500);
}

// ── 창(폼) ───────────────────────────────────────────────
function boothForm(id) {
  const booth = id ? S.board.find((b) => b.id === id) : null;
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<label class="field"><span class="label">부스 이름</span>
      <input type="text" id="bf-name" maxlength="40" value="${esc(booth?.name || '')}" placeholder="예: 타코고집"></label>
    <label class="field"><span class="label">한 줄 소개(선택)</span>
      <input type="text" id="bf-tagline" maxlength="60" value="${esc(booth?.tagline || '')}" placeholder="예: 타코야끼 전문"></label>
    <div class="field"><span class="label">색</span>
      <select id="bf-color">${[['cyan', '하늘색'], ['yellow', '노랑'], ['green', '초록'], ['coral', '주황'], ['purple', '보라']]
        .map(([k, label]) => `<option value="${k}" ${booth?.color === k ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
    <label class="row smalltext"><input type="checkbox" id="bf-open" ${booth ? (booth.open ? 'checked' : '') : 'checked'}> 지금 주문 받기</label>
    ${booth ? '<button type="button" class="btn danger small" id="bf-del">이 부스 삭제</button>' : ''}`;
  openModal({ title: booth ? '부스 수정' : '부스 추가', body: wrap, actions: [] });
  const foot = document.getElementById('modal-foot');
  foot.hidden = false;
  foot.innerHTML = '';
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'btn ghost'; cancel.textContent = '취소';
  cancel.addEventListener('click', () => { document.getElementById('modal').hidden = true; });
  const save = document.createElement('button');
  save.type = 'button'; save.className = 'btn primary'; save.textContent = '저장';
  save.addEventListener('click', () => busy(save, async () => {
    try {
      await api.saveBooth({
        id: booth?.id ?? null,
        name: document.getElementById('bf-name').value.trim(),
        tagline: document.getElementById('bf-tagline').value.trim(),
        color: document.getElementById('bf-color').value,
        open: document.getElementById('bf-open').checked,
      });
      document.getElementById('modal').hidden = true;
      await refresh();
      toast('부스를 저장했습니다.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));
  foot.append(cancel, save);
  document.getElementById('bf-del')?.addEventListener('click', async () => {
    try {
      await api.deleteBooth(booth.id);
      document.getElementById('modal').hidden = true;
      await refresh();
      toast('부스를 삭제했습니다.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function menuForm(menuId, boothId) {
  const booth = S.board.find((b) => b.id === boothId) || S.board.find((b) => b.menus.some((m) => m.id === menuId));
  const menu = menuId ? booth?.menus.find((m) => m.id === menuId) : null;
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<p class="smalltext muted">${esc(booth?.name || '')}</p>
    <label class="field"><span class="label">메뉴 이름</span>
      <input type="text" id="mf-name" maxlength="40" value="${esc(menu?.name || '')}" placeholder="예: 타코야끼"></label>
    <label class="field"><span class="label">가격 (원)</span>
      <input type="number" id="mf-price" min="100" max="100000" step="100" value="${menu?.price ?? ''}" placeholder="2500"></label>
    <label class="row smalltext"><input type="checkbox" id="mf-sold" ${menu?.sold_out ? 'checked' : ''}> 품절로 표시</label>`;
  openModal({ title: menu ? '메뉴 수정' : '메뉴 추가', body: wrap, actions: [] });
  const foot = document.getElementById('modal-foot');
  foot.hidden = false;
  foot.innerHTML = '';
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'btn ghost'; cancel.textContent = '취소';
  cancel.addEventListener('click', () => { document.getElementById('modal').hidden = true; });
  const save = document.createElement('button');
  save.type = 'button'; save.className = 'btn primary'; save.textContent = '저장';
  save.addEventListener('click', () => busy(save, async () => {
    try {
      await api.saveMenu({
        id: menu?.id ?? null,
        booth_id: booth?.id ?? null,
        name: document.getElementById('mf-name').value.trim(),
        price: Number(document.getElementById('mf-price').value) || null,
        sold_out: document.getElementById('mf-sold').checked,
      });
      document.getElementById('modal').hidden = true;
      await refresh();
      toast('메뉴를 저장했습니다.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));
  foot.append(cancel, save);
}

async function toggleSoldOut(menuId, next, btn) {
  await busy(btn, async () => {
    try { await api.setSoldOut(menuId, next); await refresh(); toast(next ? '품절로 표시했습니다.' : '다시 판매합니다.', 'good'); }
    catch (err) { toast(err.message, 'bad'); }
  });
}

async function deleteMenu(menuId) {
  if (!window.confirm('이 메뉴를 삭제할까요?\n지난 주문 기록은 그대로 남습니다.')) return;
  try { await api.deleteMenu(menuId); await refresh(); toast('메뉴를 삭제했습니다.', 'good'); }
  catch (err) { toast(err.message, 'bad'); }
}

async function seedBooths(btn) {
  await busy(btn, async () => {
    try {
      const res = await api.seedBooths(SAMPLE_BOOTHS);
      await refresh();
      toast(`부스 ${res.booths}곳 · 메뉴 ${res.menus}개를 불러왔습니다.`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

async function removeStaff(id) {
  if (!window.confirm('이 사람의 운영자 권한을 뺄까요?')) return;
  try { await api.removeStaff(id); await refresh(); toast('권한을 뺐습니다.', 'good'); }
  catch (err) { toast(err.message, 'bad'); }
}

async function removeBoothStaff(id) {
  if (!window.confirm('이 사람의 부스 담당을 뺄까요?')) return;
  try { await api.removeBoothStaff(id); await refresh(); toast('부스 담당을 뺐습니다.', 'good'); }
  catch (err) { toast(err.message, 'bad'); }
}

async function cancelOrderById(id) {
  const reason = window.prompt('결제를 취소하고 전액 환불합니다. 사유(선택):', '오결제');
  if (reason === null) return;
  try { await api.cancelOrder(id, reason); await refresh(); toast('결제를 취소했습니다.', 'good'); }
  catch (err) { toast(err.message, 'bad'); }
}

async function cancelChargeById(id) {
  const reason = window.prompt('충전을 취소합니다. 사유(선택):', '');
  if (reason === null) return;
  try { await api.cancelCharge(id, reason); await refresh(); toast('충전을 취소했습니다.', 'good'); }
  catch (err) { toast(err.message, 'bad'); }
}

async function showHistory(participantId) {
  try {
    const h = await api.history(participantId);
    const wrap = document.createElement('div');
    wrap.className = 'stack';
    wrap.innerHTML = `<div class="row"><span class="badge cyan">${esc(gradeLabel(h.participant.grade))}</span>
        <b>${esc(h.participant.name)}</b><span class="chip soft">잔액 ${won(h.participant.balance)}</span></div>
      <h3 class="smalltext">충전</h3>
      ${h.charges.length ? `<div class="log">${h.charges.map((c) => `<div class="log-item ${c.status === 'canceled' ? 'canceled' : ''}">
        <div class="lt"><b>${won(c.amount)}</b><span class="sub">${esc(c.method)}${c.note ? ` · ${esc(c.note)}` : ''} · ${when(c.created_at)}</span></div>
        <span class="amt num">${won(c.balance_after)}</span></div>`).join('')}</div>` : '<p class="smalltext muted">최근 14일 충전 없음</p>'}
      <h3 class="smalltext">구매</h3>
      ${h.orders.length ? `<div class="log">${h.orders.map((o) => `<div class="log-item ${o.status === 'canceled' ? 'canceled' : ''}">
        <div class="lt"><b>${esc(o.booth)}</b><span class="sub">${esc((o.items || []).map((i) => `${i.menu_name}×${i.qty}`).join(' · '))} · ${when(o.created_at)}</span></div>
        <span class="amt num">${won(o.total)}</span></div>`).join('')}</div>` : '<p class="smalltext muted">최근 14일 구매 없음</p>'}`;
    openModal({ title: '충전·구매 이력', body: wrap, actions: [{ label: '닫기', kind: 'ghost' }] });
  } catch (err) { toast(err.message, 'bad'); }
}
