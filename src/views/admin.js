// 통계 & 관리 — 종합 대시보드, 정산 자료 내려받기, 정산 요약, 참여자, 부스·메뉴, 매출, 운영자, 도구
import { S, canAdmin, loadOverview, loadSeasons, loadMarket, pickAdminSeason, loadBoard, loadSummary, loadRoster, resetEventState } from '../app.js';
import { api } from '../api.js';
import { SAMPLE_BOOTHS } from '../sample.js';
import { participantDraft, deleteWarning } from '../participant.js';
import { openMenuForm, deleteMenuFlow, showError, menuListHtml } from '../menu-editor.js';
import {
  boothRanking, topMenus, groupStats, settlementRows, kindRows, fileName,
  fetchAllOrders, fetchAllCharges, SETTLEMENT_KINDS,
} from '../report.js';
import {
  esc, won, num, kindLabel, kindBadge, toast, busy, openModal, closeModal, confirmAction, downloadCsv,
  when, parseAmount, matchesName, gradesIn, personKind, shortKind,
} from '../ui.js';

let rootEl = null;
let q = '';
let grade = 0;   // 0 = 전체, 숫자 = 그 학년, 'teacher' | 'general'
let readOnly = false;   // 보관된 시즌을 보고 있는가
let moreOrders = null;    // 최근 주문에 더 오래된 건이 남아 있는지 (null = 아직 모름)
let moreCharges = null;   // 최근 충전에 더 오래된 건이 남아 있는지
const ORDER_PAGE = 30;
const CHARGE_PAGE = 20;

const SECTIONS = [
  ['dashboard', '종합'],
  ['people', '참여자'],
  ['booths', '부스·메뉴'],
  ['sales', '매출'],
  ['staff', '운영자'],
  ['seasons', '시즌'],
  ['tools', '도구'],
];

// 보관된 시즌에서는 조회·CSV만 — 고칠 수 있는 탭은 숨긴다.
const READONLY_SECTIONS = ['dashboard', 'people', 'sales', 'seasons'];

export function render(root) {
  rootEl = root;
  if (!canAdmin()) {
    rootEl.innerHTML = `<div class="empty"><b>관리자만 볼 수 있습니다</b>이 앱의 관리자 명부에 이메일이 등록되면 열립니다.</div>`;
    return;
  }
  if (!S.overview || !S.seasons) {
    rootEl.innerHTML = '<p class="smalltext muted">통계를 불러오는 중…</p>';
    Promise.all([loadSeasons(true), loadOverview(true), loadMarket()]).then(paint).catch((err) => {
      rootEl.innerHTML = `<div class="empty"><b>통계를 불러오지 못했습니다</b>${esc(err.message)}</div>`;
    });
    return;
  }
  paint();
}

async function refresh() {
  moreOrders = null;
  moreCharges = null;
  await Promise.all([loadSeasons(true), loadOverview(true), loadMarket(), loadBoard(), loadSummary(), loadRoster(true).catch(() => {})]);
  paint();
}

function onRootClick(e) {
  const go = e.target.closest('[data-sec]')?.dataset.sec;
  if (go) { S.adminSection = go; paint(); return; }
  if (e.target.closest('[data-refresh]')) { busy(e.target.closest('[data-refresh]'), refresh); return; }
  const seasonView = e.target.closest('[data-season-view]');
  if (seasonView) { viewSeason(Number(seasonView.dataset.seasonView)).catch((err) => toast(err.message, 'bad')); return; }
  const seasonOpen = e.target.closest('[data-season-open]');
  if (seasonOpen) { openSeason(Number(seasonOpen.dataset.seasonOpen), seasonOpen); return; }
  const csv = e.target.closest('[data-csv]');
  if (csv) { exportParticipants(); return; }
  const dl = e.target.closest('[data-download]');
  if (dl) { downloadSettlement(dl.dataset.download, dl); return; }
  const market = e.target.closest('[data-market-open]');
  if (market) { toggleMarket(market.dataset.marketOpen === '1', market); return; }
  const addPerson = e.target.closest('[data-add-participant]');
  if (addPerson) { participantNewForm(addPerson); return; }
  const edit = e.target.closest('[data-menu-edit]');
  if (edit) { openMenuForm({ menuId: Number(edit.dataset.menuEdit), onSaved: refresh }); return; }
  const sold = e.target.closest('[data-sold]');
  if (sold) { toggleSoldOut(Number(sold.dataset.sold), sold.dataset.next === '1', sold); return; }
  const del = e.target.closest('[data-menu-del]');
  if (del) { deleteMenuFlow(Number(del.dataset.menuDel), { onDone: refresh, trigger: del }); return; }
  const boothEdit = e.target.closest('[data-booth-edit]');
  if (boothEdit) { boothForm(Number(boothEdit.dataset.boothEdit)); return; }
  const hist = e.target.closest('[data-history]');
  if (hist && !e.target.closest('[data-email-edit], [data-edit-participant], [data-del-participant]')) {
    showHistory(Number(hist.dataset.history)); return;
  }
  const cancelOrder = e.target.closest('[data-cancel-order]');
  if (cancelOrder) { cancelOrderById(Number(cancelOrder.dataset.cancelOrder)); return; }
  const cancelCharge = e.target.closest('[data-cancel-charge]');
  if (cancelCharge) { cancelChargeById(Number(cancelCharge.dataset.cancelCharge)); return; }
  const moreOrd = e.target.closest('[data-more-orders]');
  if (moreOrd) { loadMoreOrders(moreOrd); return; }
  const moreChg = e.target.closest('[data-more-charges]');
  if (moreChg) { loadMoreCharges(moreChg); return; }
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
  const season = o.season || { name: '지금 시즌' };
  readOnly = season.is_active === false;
  const sections = readOnly ? SECTIONS.filter(([k]) => READONLY_SECTIONS.includes(k)) : SECTIONS;
  if (!sections.some(([k]) => k === S.adminSection)) S.adminSection = 'dashboard';
  const section = S.adminSection;

  rootEl.innerHTML = `<div class="stack">
    <div class="row between">
      <div class="section-title"><h1>통계 &amp; 관리</h1><span class="muted">${esc(season.name)} · 돈은 여기서만 움직입니다</span></div>
      <button type="button" class="btn small ghost" data-refresh>새로고침</button>
    </div>

    ${seasonBar(season)}

    ${section === 'dashboard' ? '' : `<section class="kpis" aria-label="정산 요약">
      <div class="kpi cyan"><div class="label">총 충전</div><div class="value num">${won(t.charged)}</div></div>
      <div class="kpi yellow"><div class="label">총 사용</div><div class="value num">${won(t.spent)}</div></div>
      <div class="kpi green"><div class="label">남은 잔액 합</div><div class="value num">${won(t.balance)}</div></div>
      <div class="kpi coral"><div class="label">주문</div><div class="value num">${num(t.orders)}건</div></div>
    </section>`}

    <div class="row between">
      <div class="row">
        <span class="badge ${diff === 0 ? 'green' : 'coral'}">${diff === 0 ? '정합성 확인 · 차액 0원' : `차액 ${won(diff)} · 확인 필요`}</span>
        <span class="tiny muted">총 충전 − 총 사용 = 남은 잔액 합 (${num(t.participants)}명 · 잔액 있는 사람 ${num(t.with_money)}명 · 취소된 주문 ${num(t.canceled_orders)}건)</span>
      </div>
      <div class="seg" role="tablist" aria-label="관리 항목">
        ${sections.map(([k, label]) => `<button type="button" role="tab" data-sec="${k}" aria-pressed="${section === k}">${label}</button>`).join('')}
      </div>
    </div>

    ${section === 'dashboard' ? dashboardSection(o) : ''}
    ${section === 'people' ? peopleSection(o) : ''}
    ${section === 'booths' ? boothsSection() : ''}
    ${section === 'sales' ? salesSection(o) : ''}
    ${section === 'staff' ? staffSection(o) : ''}
    ${section === 'seasons' ? seasonsSection(o) : ''}
    ${section === 'tools' ? toolsSection() : ''}
  </div>`;

  paintPeopleFilter();
  paintStaffLists();
  bind();
}

// ── 종합 대시보드 ───────────────────────────────────────
// 한 화면에서 야시장 결산을 마무리한다: 핵심 KPI · 운영 상태(마감/재개 · 정산 자료) · 부스 순위 · 학년별 현황 · 인기 메뉴
function marketStatus(o) {
  const list = o.booth_sales || [];
  const open = list.filter((b) => b.open).length;
  const total = list.length;
  return {
    total, open, closed: total - open,
    isClosed: total > 0 && open === 0,
    // 마감 시각은 ‘지금 시즌’의 기록이다 — 보관된 시즌을 볼 때는 쓰지 않는다.
    closedAt: readOnly ? null : (S.market?.closed_at || null),
    closedBy: readOnly ? '' : (S.market?.closed_by || ''),
  };
}

function dashboardSection(o) {
  const t = o.totals || {};
  const season = o.season || {};
  const status = marketStatus(o);
  const diff = Number(t.diff || 0);
  const { list, total: revenueTotal } = boothRanking(o.booth_sales);
  const groups = groupStats(o.participants);
  const menus = topMenus(o.menu_sales, 10);
  const people = o.participants || [];
  const sum = groups.reduce((acc, g) => ({
    people: acc.people + g.people, charged: acc.charged + g.charged, spent: acc.spent + g.spent,
    balance: acc.balance + g.balance, orders: acc.orders + g.orders,
  }), { people: 0, charged: 0, spent: 0, balance: 0, orders: 0 });

  return `<div class="stack">
    <section class="card dash-status ${status.isClosed ? 'is-closed' : ''}" aria-label="야시장 운영 상태">
      <div class="card-head">
        <h2 class="grow">야시장 운영 상태</h2>
        <span class="badge ${readOnly ? 'soft' : 'green'}">${readOnly ? '보관된 시즌' : '현재 시즌'}</span>
        <span class="badge ${status.isClosed ? 'coral' : 'green'}">${status.isClosed ? '영업 마감' : (status.total ? '영업 중' : '부스 없음')}</span>
      </div>
      <div class="dash-stats">
        <div class="dstat"><span class="label">열린 부스</span><b class="num">${num(status.open)}<span class="den"> / ${num(status.total)}</span></b></div>
        <div class="dstat"><span class="label">마감된 부스</span><b class="num">${num(status.closed)}<span class="den"> 곳</span></b></div>
        <div class="dstat wide"><span class="label">시즌</span><b class="name">${esc(season.name || '')}</b><span class="tiny muted">${esc(seasonRange(season))}</span></div>
        ${status.isClosed
          ? `<div class="dstat wide"><span class="label">마감 시각</span><b class="num">${status.closedAt ? esc(when(status.closedAt)) : '기록 없음'}</b><span class="tiny muted">${esc(status.closedBy || '')}</span></div>`
          : ''}
      </div>

      <div class="dash-actions">
        <button type="button" class="btn primary" data-download="report">정산 자료 내려받기</button>
        ${readOnly
          ? '<span class="badge soft">보관된 시즌 — 자료만 내려받을 수 있습니다</span>'
          : (status.isClosed
            ? '<button type="button" class="btn green" data-market-open="1">영업 재개</button>'
            : `<button type="button" class="btn danger" data-market-open="0">야시장 마감</button>`)}
      </div>
      <p class="tiny muted">${status.isClosed
        ? '지금은 모든 부스가 마감되어 POS 결제가 막혀 있습니다. 장부(충전·주문·잔액)는 그대로 남아 있고, [영업 재개]로 되돌릴 수 있습니다.'
        : '[야시장 마감]을 누르면 모든 부스가 주문을 받지 않습니다(POS 결제 차단). 장부는 그대로 남고 언제든 되돌릴 수 있습니다.'}</p>
    </section>

    <section class="dash-kpis" aria-label="정산 KPI">
      <div class="kpi cyan"><div class="label">총 충전</div><div class="value num">${won(t.charged)}</div></div>
      <div class="kpi yellow"><div class="label">총 사용</div><div class="value num">${won(t.spent)}</div></div>
      <div class="kpi green"><div class="label">남은 잔액 합</div><div class="value num">${won(t.balance)}</div></div>
      <div class="kpi"><div class="label">결제 주문</div><div class="value num">${num(t.orders)}건</div></div>
      <div class="kpi"><div class="label">취소 주문</div><div class="value num">${num(t.canceled_orders)}건</div></div>
      <div class="kpi ${diff === 0 ? 'green' : 'coral'}"><div class="label">정합성 차액</div><div class="value num">${diff === 0 ? '0원' : won(diff)}</div></div>
    </section>

    <div class="two-col">
      <section class="card" aria-label="부스별 매출 순위">
        <div class="card-head"><h2 class="grow">부스별 매출 순위</h2><span class="tiny muted">취소 주문 제외 · 매출 순</span></div>
        ${list.length ? `<ol class="rank">${list.map((b, i) => `<li class="rank-row">
          <span class="rank-no">${i + 1}</span>
          <span class="rank-name"><b>${esc(b.name)}</b>
            <span class="tiny muted">${num(b.orders)}건 · ${b.open ? '영업 중' : '마감'}</span></span>
          <span class="rank-amt num">${won(b.revenue)}</span>
          <span class="rank-share num">${b.share.toFixed(1)}%</span>
          <progress class="rank-bar" max="${revenueTotal || 1}" value="${b.revenue}" aria-label="${esc(b.name)} 매출 비중 ${b.share.toFixed(1)}%"></progress>
        </li>`).join('')}</ol>`
          : '<div class="empty"><b>부스가 없습니다</b>‘부스·메뉴’ 탭에서 부스를 만들면 여기에 매출이 쌓입니다.</div>'}
        ${list.length ? `<p class="tiny muted">매출 합계 ${won(revenueTotal)}</p>` : ''}
      </section>

      <section class="card" aria-label="인기 메뉴">
        <div class="card-head"><h2 class="grow">인기 메뉴 TOP 10</h2><span class="tiny muted">판매 수량 순</span></div>
        ${menus.length ? `<ol class="rank compact">${menus.map((m, i) => `<li class="rank-row">
          <span class="rank-no">${i + 1}</span>
          <span class="rank-name"><b>${esc(m.name)}</b><span class="tiny muted">${esc(m.booth)}</span></span>
          <span class="rank-amt num">${num(m.qty)}개</span>
          <span class="rank-share num">${won(m.revenue)}</span>
          <progress class="rank-bar" max="${menus[0].qty || 1}" value="${m.qty}" aria-label="${esc(m.name)} 판매 ${num(m.qty)}개"></progress>
        </li>`).join('')}</ol>`
          : '<div class="empty"><b>아직 판매 기록이 없습니다</b>POS에서 결제가 들어오면 인기 메뉴가 채워집니다.</div>'}
      </section>
    </div>

    <section class="card" aria-label="학년·구분별 현황">
      <div class="card-head"><h2 class="grow">학년·구분별 현황</h2><span class="tiny muted">학생은 학년별, 교사·일반은 따로</span></div>
      <div class="table-wrap"><table class="dash-table"><thead><tr>
        <th>구분</th><th class="num">인원</th><th class="num">총 충전</th><th class="num">총 사용</th><th class="num">남은 잔액</th><th class="num">주문</th>
      </tr></thead><tbody>${groups.length ? groups.map((g) => `<tr>
        <td><b>${esc(g.label)}</b></td><td class="num">${num(g.people)}</td>
        <td class="num">${won(g.charged)}</td><td class="num">${won(g.spent)}</td>
        <td class="num">${won(g.balance)}</td><td class="num">${num(g.orders)}</td>
      </tr>`).join('') : '<tr><td colspan="6" class="muted">참여자가 없습니다.</td></tr>'}</tbody>
        <tfoot><tr><td>합계 ${num(people.length)}명</td><td class="num">${num(sum.people)}</td>
          <td class="num">${won(sum.charged)}</td><td class="num">${won(sum.spent)}</td>
          <td class="num">${won(sum.balance)}</td><td class="num">${num(sum.orders)}</td></tr></tfoot></table></div>
    </section>

    <section class="card flat" aria-label="정산 자료">
      <div class="card-head"><h2 class="grow">정산 자료 (CSV · 엑셀)</h2><span class="tiny muted">모든 주문·충전을 끝까지 모아 담습니다</span></div>
      <p class="smalltext muted">통합 리포트 한 파일에 <b>정산 요약 · 구분/학년별 집계 · 부스별 매출 · 메뉴별 판매 · 참여자 현황 · 전체 주문 내역 · 전체 충전 내역</b>이 모두 들어갑니다. 엑셀에서 바로 열립니다(UTF-8).</p>
      <div class="row">
        <button type="button" class="btn primary" data-download="report">통합 정산 리포트 내려받기</button>
        ${SETTLEMENT_KINDS.filter((k) => k.key !== 'report')
          .map((k) => `<button type="button" class="btn small" data-download="${k.key}">${k.label}</button>`).join('')}
      </div>
    </section>
  </div>`;
}

// 시즌 고르기 상단 줄 — 지난 시즌을 골라 매출·참여자·CSV 를 그대로 본다.
function seasonBar(season) {
  const list = S.seasons || [];
  const opts = list.map((s) => `<option value="${s.id}" ${Number(s.id) === Number(season.id) ? 'selected' : ''}>${esc(s.name)}${s.is_active ? ' — 지금 시즌' : ' (보관)'}</option>`).join('');
  return `<div class="season-bar ${readOnly ? 'readonly' : ''}">
    <span class="badge ${readOnly ? 'soft' : 'green'}">${readOnly ? '보관됨' : '현재 시즌'}</span>
    <label class="field inline"><span class="label">시즌</span>
      <select id="season-pick" aria-label="통계를 볼 시즌">${opts}</select></label>
    <b class="smalltext grow">${esc(season.name)}</b>
    ${readOnly
      ? '<span class="badge coral">보관된 시즌 조회 중 (읽기 전용)</span><button type="button" class="btn small" data-season-current>지금 시즌으로</button>'
      : `<span class="tiny muted">${esc(seasonRange(season))}</span>`}
  </div>`;
}

function seasonRange(season) {
  const from = season.created_at ? when(season.created_at) : '';
  const to = season.closed_at ? when(season.closed_at) : '지금까지';
  return from ? `${from} ~ ${to}` : to;
}

// 시즌 목록·이름 수정·새 시즌 열기
function seasonsSection(o) {
  const season = o.season || {};
  const list = S.seasons || [];
  const active = list.find((s) => s.is_active);
  return `<div class="stack">
    <section class="card">
      <div class="card-head"><h2 class="grow">시즌 목록</h2><span class="tiny muted">지난 시즌은 보관(읽기 전용)으로 남습니다</span></div>
      <div class="table-wrap table-scroll"><table><thead><tr>
        <th>시즌</th><th>상태</th><th class="num">참여자</th><th class="num">충전</th><th class="num">사용</th><th class="num">주문</th><th></th>
      </tr></thead><tbody>${list.map((s) => `<tr class="${s.is_active ? '' : 'muted-row'}">
        <td><b>${esc(s.name)}</b><div class="tiny muted">${esc(seasonRange(s))}</div></td>
        <td>${s.is_active ? '<span class="badge green">현재</span>' : '<span class="badge">보관</span>'}</td>
        <td class="num">${num(s.participants)}</td>
        <td class="num">${won(s.charged)}</td>
        <td class="num">${won(s.spent)}</td>
        <td class="num">${num(s.orders)}</td>
        <td class="num nowrap">${Number(s.id) === Number(season.id) ? '<span class="badge soft">보는 중</span>' : `<button type="button" class="btn tiny" data-season-view="${s.id}">보기</button>`}
          ${s.is_active ? '' : `<button type="button" class="btn tiny primary" data-season-open="${s.id}">이 시즌 열기</button>`}</td>
      </tr>`).join('')}</tbody></table></div>
      <p class="tiny muted">‘보기’는 그 시즌의 매출·참여자·CSV 를 읽기 전용으로 봅니다. ‘이 시즌 열기’는 그 시즌을 다시 열어 충전·결제를 할 수 있게 하고, 지금 시즌은 보관으로 내립니다.</p>
    </section>

    <div class="two-col">
    <section class="card">
      <div class="card-head"><h2 class="grow">이름 수정</h2></div>
      <p class="smalltext muted">지금 보고 있는 <b>${esc(season.name || '')}</b> 시즌의 이름을 바꿉니다.</p>
      <div class="row">
        <label class="field grow"><span class="label">시즌 이름</span>
          <input type="text" id="season-rename" maxlength="40" value="${esc(season.name || '')}"></label>
        <button type="button" class="btn" id="season-rename-go">저장</button>
      </div>
    </section>

    ${readOnly ? '' : `<section class="card">
      <div class="card-head"><h2 class="grow">새 시즌 열기</h2><span class="tiny muted">지금 시즌은 보관으로</span></div>
      <p class="smalltext muted">새 학기(회차) 야시장을 열 때 씁니다. 지금 시즌의 장부는 그대로 보관되고, 새 시즌은 <b>빈 장부</b>로 시작합니다.</p>
      <label class="field"><span class="label">새 시즌 이름</span>
        <input type="text" id="season-name" maxlength="40" placeholder="예: 2027-1학기 야시장" value="${esc(suggestSeasonName(list))}"></label>
      <label class="row smalltext"><input type="checkbox" id="season-copy-members" checked> 기존 회원 명단(지갑 이메일 포함) 가져오기 · <b>잔액 0원</b></label>
      <label class="row smalltext"><input type="checkbox" id="season-copy-booths"> 기존 부스·메뉴 틀 가져오기 <span class="tiny muted">(부스 담당자 포함)</span></label>
      <label class="row smalltext"><input type="checkbox" id="season-copy-menus" disabled> 메뉴 사진까지 가져오기 <span class="tiny muted">(부스 틀을 고르면 켤 수 있습니다)</span></label>
      <div class="row"><button type="button" class="btn primary" id="season-create">새 시즌 시작</button></div>
      <p class="tiny muted">시작하면 지금 시즌(${esc(active?.name || '')})은 바로 보관(읽기 전용)으로 내려갑니다. 이 화면은 새 시즌으로 바뀝니다.</p>
    </section>`}
    </div>
  </div>`;
}

function suggestSeasonName(list) {
  const last = String(list[0]?.name || '');
  const m = last.match(/(\d{4})\D*([12])\s*학기/);
  if (m) {
    const y = Number(m[1]);
    return Number(m[2]) === 1 ? `${y}-2학기 야시장` : `${y + 1}-1학기 야시장`;
  }
  return '';
}

async function viewSeason(id) {
  moreOrders = null;
  moreCharges = null;
  await pickAdminSeason(id);
  paint();
}

async function openSeason(id, btn) {
  const season = (S.seasons || []).find((s) => Number(s.id) === Number(id));
  if (!season) return;
  const active = (S.seasons || []).find((s) => s.is_active);
  const ok = await confirmAction({
    title: '이 시즌 다시 열기',
    body: `<p><b>${esc(season.name)}</b> 시즌을 다시 엽니다.</p>
      <p class="smalltext muted">지금 시즌(${esc(active?.name || '')})은 보관으로 내려갑니다. 이 시즌에서는 다시 충전·결제를 할 수 있습니다.</p>`,
    okLabel: '이 시즌 열기',
  });
  if (!ok) return;
  await busy(btn, async () => {
    try {
      await api.switchSeason(id);
      S.adminSeasonId = null;
      S.overviewKey = null;
      await refresh();
      window.dispatchEvent(new CustomEvent('nm:season'));
      toast(`‘${season.name}’ 시즌을 다시 열었습니다.`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

// ── 참여자 ───────────────────────────────────────────────
function peopleSection(o) {
  return `<section class="card">
    <div class="card-head">
      <h2 class="grow">참여자별 현황</h2>
      <span class="tiny muted">${readOnly ? '보관된 시즌입니다 — 조회와 CSV 내려받기만 됩니다' : '줄의 [수정]으로 정보를 고치고 [삭제]로 명단에서 뺍니다'}</span>
      ${readOnly ? '' : '<button type="button" class="btn small primary" data-add-participant>회원 추가</button>'}
      <button type="button" class="btn small" data-csv>CSV 내려받기</button>
    </div>
    <div class="row">
      <label class="search-box grow"><input type="search" id="pp-q" placeholder="이름 · 초성으로 찾기" value="${esc(q)}" aria-label="참여자 찾기"></label>
    </div>
    <div class="row result-filters"><div id="pp-grades" class="seg" role="group" aria-label="구분 거르기"></div></div>
    <div class="table-wrap table-scroll" id="pp-table"></div>
    <p class="tiny muted">행을 누르면 그 사람의 충전·구매 이력이 열립니다. 잔액은 충전 − 사용으로 자동 계산됩니다.${readOnly ? '' : ' 삭제하면 그 사람의 충전·주문 기록도 함께 지워집니다.'}</p>
  </section>`;
}

function paintPeopleFilter() {
  const box = document.getElementById('pp-grades');
  if (box) {
    const grades = gradesIn(S.overview?.participants);
    const item = (value, label) => `<button type="button" data-pgrade="${value}" aria-pressed="${String(grade) === String(value)}">${label}</button>`;
    box.innerHTML = [item(0, '전체'), ...grades.map((g) => item(g, `${g}학년`)), item('teacher', '교사'), item('general', '일반')].join('');
  }
  paintPeopleTable();
}

function paintPeopleTable() {
  const box = document.getElementById('pp-table');
  if (!box || !S.overview) return;
  const rows = S.overview.participants.filter((p) => {
    if (grade === 'teacher' || grade === 'general') {
      if (p.grade) return false;
      if ((personKind(p) === 'general' ? 'general' : 'teacher') !== grade) return false;
    } else if (grade && p.grade !== grade) return false;
    return matchesName(p.name, q);
  });
  if (!rows.length) {
    box.innerHTML = `<div class="empty"><b>해당하는 참여자가 없습니다</b>도구 탭에서 명단을 일괄 등록할 수 있습니다.</div>`;
    return;
  }
  box.innerHTML = `<table><thead><tr>
      <th>구분</th><th>이름</th><th>내 지갑 이메일</th><th class="num">충전</th><th class="num">사용</th><th class="num">잔액</th><th class="num">주문</th><th>최근</th><th></th>
    </tr></thead><tbody>${rows.map((p) => `<tr data-history="${p.id}" tabindex="0" role="button" aria-label="${esc(p.name)} 이력 열기">
      <td><span class="badge ${kindBadge(p)}">${esc(kindLabel(p))}</span></td>
      <td><b>${esc(p.name)}</b></td>
      <td>${readOnly
        ? (p.email ? `<span class="tiny">${esc(p.email)}</span>` : '<span class="tiny muted">—</span>')
        : (p.email
          ? `<button type="button" class="btn tiny" data-email-edit="${p.id}">${esc(p.email)}</button>`
          : `<button type="button" class="btn tiny ghost" data-email-edit="${p.id}">＋ 이메일 등록</button>`)}</td>
      <td class="num">${won(p.charged)}</td>
      <td class="num">${won(p.spent)}</td>
      <td class="num"><b>${won(p.balance)}</b></td>
      <td class="num">${num(p.orders)}</td>
      <td class="tiny muted">${p.last_at && new Date(p.last_at).getFullYear() > 1971 ? when(p.last_at) : '—'}</td>
      <td class="num nowrap">${readOnly ? '' : `<button type="button" class="btn tiny" data-edit-participant="${p.id}" aria-label="${esc(p.name)} 정보 수정">수정</button>
        <button type="button" class="btn tiny danger" data-del-participant="${p.id}" aria-label="${esc(p.name)} 삭제">삭제</button>`}</td>
    </tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="3">합계 ${num(rows.length)}명</td>
      <td class="num">${won(rows.reduce((s, p) => s + Number(p.charged), 0))}</td>
      <td class="num">${won(rows.reduce((s, p) => s + Number(p.spent), 0))}</td>
      <td class="num">${won(rows.reduce((s, p) => s + Number(p.balance), 0))}</td>
      <td colspan="3"></td></tr></tfoot></table>`;
}

function exportParticipants() {
  const rows = [['구분', '이름', '내 지갑 이메일', '충전', '사용', '잔액', '주문건수', '최근이용']];
  for (const p of S.overview?.participants || []) {
    rows.push([kindLabel(p), p.name, p.email || '', p.charged, p.spent, p.balance, p.orders,
      p.last_at && new Date(p.last_at).getFullYear() > 1971 ? when(p.last_at) : '']);
  }
  downloadCsv(`별무리-야시장-참여자현황-${String(S.overview?.season?.name || '').replace(/[\\/:*?"<>|\s]+/g, '_')}.csv`, rows);
  toast('CSV 파일을 내려받았습니다.', 'good');
}

// ── 정산 자료 내려받기 ───────────────────────────────────
// recent_orders / recent_charges 는 한 번에 100건까지만 주므로 offset 을 끝까지 밀어
// 그 시즌의 모든 주문·충전을 빠짐없이 모은 뒤 CSV 로 만든다.
async function downloadSettlement(kind = 'report', btn) {
  const o = S.overview;
  if (!o) return;
  const k = SETTLEMENT_KINDS.some((x) => x.key === kind) ? kind : 'report';
  const seasonId = readOnly ? o.season.id : null;
  const needOrders = k === 'report' || k === 'orders';
  const needCharges = k === 'report' || k === 'charges';
  const label = btn?.textContent || '';
  if (btn) { btn.disabled = true; btn.textContent = '불러오는 중…'; }
  try {
    const onPage = (n) => { if (btn) btn.textContent = `불러오는 중… ${num(n)}건`; };
    const [orders, charges] = await Promise.all([
      needOrders ? fetchAllOrders(api, seasonId, { onPage }) : [],
      needCharges ? fetchAllCharges(api, seasonId, { onPage }) : [],
    ]);
    const at = new Date();
    downloadCsv(fileName(k, o.season?.name, at), kindRows(k, { overview: o, orders, charges, at }));
    const parts = [];
    if (needOrders) parts.push(`주문 ${num(orders.length)}건`);
    if (needCharges) parts.push(`충전 ${num(charges.length)}건`);
    toast(`${parts.length ? `${parts.join(' · ')} · ` : ''}CSV 파일을 내려받았습니다.`, 'good');
  } catch (err) {
    toast(`정산 자료를 만들지 못했습니다 — ${err.message}`, 'bad');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

// ── 야시장 마감 / 영업 재개 ────────────────────────────────
// 부스 전체의 open 만 바꾼다. 충전·주문·참여자·잔액은 손대지 않는다.
async function toggleMarket(open, btn) {
  const o = S.overview;
  if (!o || readOnly) return;
  const status = marketStatus(o);
  const ok = await confirmAction({
    title: open ? '영업 재개' : '야시장 마감',
    body: open
      ? `<p>부스를 다시 열어 <b>POS 결제</b>를 받을 수 있게 합니다.</p>
         <p class="smalltext muted">마감 전에 이미 닫아 두었던 부스는 그대로 둡니다. 장부는 손대지 않습니다.</p>`
      : `<p>지금 시즌의 부스 <b>${num(status.open)}곳</b>을 모두 마감합니다.</p>
         <p class="smalltext muted">학생 화면에는 곧바로 ‘마감’이 뜨고, POS 결제는 서버에서 막힙니다. 충전·주문·잔액 장부는 <b>그대로 남고</b>, [영업 재개]로 언제든 되돌릴 수 있습니다.</p>`,
    okLabel: open ? '영업 재개' : '전체 부스 마감',
    danger: !open,
  });
  if (!ok) return;
  await busy(btn, async () => {
    try {
      const res = await api.setMarketOpen(open);
      await refresh();
      window.dispatchEvent(new CustomEvent('nm:season'));
      toast(open
        ? `부스 ${num(res?.changed)}곳을 다시 열었습니다. POS 결제를 받을 수 있습니다.`
        : `부스 ${num(res?.changed)}곳을 마감했습니다. POS 결제가 막힙니다.`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

// 참여자 정보(구분·이름·학년·내 지갑 이메일) 수정 — 관리자만
function participantForm(id) {
  const p = (S.overview?.participants || []).find((x) => x.id === id);
  if (!p) return;
  const grades = Array.from(new Set([7, 8, 9, 10, 11, 12, ...gradesIn(S.overview?.participants), p.grade].filter(Boolean))).sort((a, b) => a - b);
  const kind = personKind(p);
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<p class="smalltext muted">연결 이메일을 등록하면 그 이메일로 로그인한 계정의 [내 지갑]에 이 사람의 잔액·내역이 보입니다.</p>
    <label class="field"><span class="label">이름</span>
      <input type="text" id="pf-name" maxlength="30" value="${esc(p.name)}"></label>
    <div class="row">
      <label class="field grow"><span class="label">구분</span>
        <select id="pf-kind">
          <option value="student" ${kind === 'student' ? 'selected' : ''}>학생(학년)</option>
          <option value="teacher" ${kind === 'teacher' ? 'selected' : ''}>교사</option>
          <option value="general" ${kind === 'general' ? 'selected' : ''}>일반</option>
        </select></label>
      <label class="field grow"><span class="label">학년</span>
        <select id="pf-grade" ${kind === 'student' ? '' : 'disabled'}>
          ${grades.map((g) => `<option value="${g}" ${p.grade === g ? 'selected' : ''}>${g}학년</option>`).join('')}
        </select></label>
    </div>
    <label class="field"><span class="label">내 지갑 이메일 (비우면 연결 해제)</span>
      <input type="email" id="pf-email" placeholder="student@bmrschool.org" value="${esc(p.email || '')}" autocomplete="off"></label>
    <p class="tiny muted">이메일 하나에는 지갑 하나만 연결됩니다. 다른 사람이 쓰는 이메일이면 저장되지 않습니다.</p>`;

  openModal({ title: '참여자 정보 수정', body: wrap, actions: [] });
  const foot = document.getElementById('modal-foot');
  foot.hidden = false;
  foot.innerHTML = '';
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'btn ghost'; cancel.textContent = '닫기';
  cancel.addEventListener('click', () => { document.getElementById('modal').hidden = true; });
  const save = document.createElement('button');
  save.type = 'button'; save.className = 'btn primary'; save.textContent = '저장';
  foot.append(cancel, save);
  if (!readOnly) {
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'btn danger'; del.textContent = '삭제';
    del.addEventListener('click', () => { closeModal(); deleteParticipantFlow(p.id, del); });
    foot.prepend(del);
  }

  const kindSel = document.getElementById('pf-kind');
  const gradeSel = document.getElementById('pf-grade');
  kindSel?.addEventListener('change', () => {
    gradeSel.disabled = kindSel.value !== 'student';
  });

  save.addEventListener('click', () => busy(save, async () => {
    const newKind = kindSel.value;
    const newGrade = newKind === 'student' ? Number(gradeSel.value) || null : null;
    if (newKind === 'student' && !newGrade) { toast('학년을 골라 주세요.', 'bad'); return; }
    try {
      await api.updateParticipant({
        id: p.id,
        name: document.getElementById('pf-name').value.trim() || p.name,
        kind: newKind,
        grade: newGrade,
        email: document.getElementById('pf-email').value.trim(),
      });
      document.getElementById('modal').hidden = true;
      await refresh();
      toast('참여자 정보를 저장했습니다.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));
}

// 회원 한 명 추가 — 관리자·운영 교사 모두 된다. 이미 있는 회원이면 그 사실을 알려 준다.
function participantNewForm() {
  const all = S.overview?.participants || [];
  const grades = Array.from(new Set([7, 8, 9, 10, 11, 12, ...gradesIn(all)])).sort((a, b) => a - b);
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<p class="smalltext muted">명단에 한 사람을 더합니다. 내 지갑 이메일을 적으면 그 계정으로 로그인했을 때 이 사람의 잔액·내역이 보입니다.</p>
    <label class="field"><span class="label">이름</span>
      <input type="text" id="pn-name" maxlength="30" placeholder="예: 김이삭" autocomplete="off"></label>
    <div class="row">
      <label class="field grow"><span class="label">구분</span>
        <select id="pn-kind">
          <option value="student">학생(학년)</option>
          <option value="teacher">교사</option>
          <option value="general">일반</option>
        </select></label>
      <label class="field grow"><span class="label">학년</span>
        <select id="pn-grade">
          ${grades.map((g) => `<option value="${g}" ${g === 10 ? 'selected' : ''}>${g}학년</option>`).join('')}
        </select></label>
    </div>
    <label class="field"><span class="label">내 지갑 이메일 (선택)</span>
      <input type="email" id="pn-email" placeholder="student@bmrschool.org" autocomplete="off"></label>
    <p class="tiny muted">같은 이름·구분의 회원이 이미 있으면 새로 만들지 않고 그 사실을 알려 줍니다. 이메일 하나에는 지갑 하나만 연결됩니다.</p>`;

  openModal({ title: '회원 추가', body: wrap, actions: [] });
  const foot = document.getElementById('modal-foot');
  foot.hidden = false;
  foot.innerHTML = '';
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'btn ghost'; cancel.textContent = '닫기';
  cancel.addEventListener('click', closeModal);
  const save = document.createElement('button');
  save.type = 'button'; save.className = 'btn primary'; save.textContent = '명단에 추가';
  foot.append(cancel, save);

  const kindSel = document.getElementById('pn-kind');
  const gradeSel = document.getElementById('pn-grade');
  kindSel?.addEventListener('change', () => { gradeSel.disabled = kindSel.value !== 'student'; });
  document.getElementById('pn-name')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); });

  save.addEventListener('click', () => busy(save, async () => {
    const draft = participantDraft({
      name: document.getElementById('pn-name')?.value,
      kind: kindSel?.value,
      grade: gradeSel?.value,
      email: document.getElementById('pn-email')?.value,
    });
    if (!draft.ok) { toast(draft.error, 'bad'); return; }
    const { name, kind, grade, email } = draft.payload;
    try {
      const res = await api.addParticipant(name, grade, kind, email);
      closeModal();
      await refresh();
      if (res?.created) {
        const label = kind === 'teacher' ? '교사로' : kind === 'general' ? '일반으로' : `${grade}학년 학생으로`;
        toast(`${name} 님을 ${label} 명단에 넣었습니다.`, 'good');
      } else {
        toast(`${name} 님은 이미 명단에 있습니다 — 목록의 [수정]에서 정보를 고칠 수 있습니다.`);
      }
    } catch (err) { toast(err.message, 'bad'); }
  }));
}

// 회원 삭제 — 지우기 전에 서버에서 충전·주문 건수와 잔액을 받아 숫자로 경고한다.
async function deleteParticipantFlow(id, btn) {
  await busy(btn, async () => {
    let usage;
    try {
      usage = await api.participantUsage(id);
    } catch (err) { toast(err.message, 'bad'); return; }
    if (usage?.writable === false) { toast('보관된 시즌의 회원은 지울 수 없습니다.', 'bad'); return; }
    const warn = deleteWarning(usage);
    const ok = await confirmAction({ title: warn.title, body: warn.body, okLabel: warn.okLabel, danger: warn.danger });
    if (!ok) return;
    try {
      const res = await api.deleteParticipant(id);
      await refresh();
      const gone = [];
      if (Number(res?.deleted_charges)) gone.push(`충전 ${num(res.deleted_charges)}건`);
      if (Number(res?.deleted_orders)) gone.push(`주문 ${num(res.deleted_orders)}건`);
      toast(`${res?.name || '회원'} 님을 명단에서 삭제했습니다${gone.length ? ` · ${gone.join('·')}도 함께 지움` : ''}.`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  });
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
    ${b.menus.length ? menuListHtml(b.menus)
      : '<p class="smalltext muted">메뉴가 없습니다. ‘메뉴 추가’를 눌러 주세요.</p>'}
  </div>`;
}

// ── 매출 ─────────────────────────────────────────────────
function salesSection(o) {
  const hasMoreOrders = moreOrders ?? o.recent_orders.length >= ORDER_PAGE;
  const hasMoreCharges = moreCharges ?? o.recent_charges.length >= CHARGE_PAGE;
  return `<div class="two-col">
    <section class="card">
      <div class="card-head"><h2 class="grow">부스별 매출</h2><span class="tiny muted">취소된 주문 제외</span>
        <button type="button" class="btn tiny primary" data-download="report">정산 자료 내려받기</button>
        <button type="button" class="btn tiny" data-download="booths">매출 CSV</button></div>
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
      <div class="card-head"><h2 class="grow">최근 주문</h2><span class="tiny muted">${readOnly ? '보관된 시즌 — 취소할 수 없습니다' : '취소하면 전액 환불'}</span>
        <button type="button" class="btn tiny" data-download="orders">전체 주문 CSV</button></div>
      ${o.recent_orders.length ? `<div class="table-wrap table-scroll"><table><thead><tr><th>시각</th><th>부스</th><th>사람</th><th class="num">금액</th><th></th></tr></thead>
        <tbody>${o.recent_orders.map((x) => `<tr class="${x.status === 'canceled' ? 'canceled' : ''}">
          <td class="tiny">${when(x.created_at)}</td><td class="tiny">${esc(x.booth)}</td>
          <td>${esc(x.name)} <span class="badge ${kindBadge(x)}">${esc(kindLabel(x))}</span></td>
          <td class="num">${won(x.total)}</td>
          <td class="num">${x.status === 'paid' ? (readOnly ? '' : `<button type="button" class="btn tiny danger" data-cancel-order="${x.id}">취소</button>`) : '<span class="badge">취소</span>'}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="smalltext muted">주문이 없습니다.</p>'}
      ${o.recent_orders.length ? `<div class="more-row">
        <span class="tiny muted">최근 ${num(o.recent_orders.length)}건 보는 중</span>
        ${hasMoreOrders
          ? '<button type="button" class="btn small" data-more-orders>오래된 주문 더 보기</button>'
          : (o.recent_orders.length > ORDER_PAGE ? '<span class="tiny muted">모든 주문을 불러왔습니다</span>' : '')}
      </div>` : ''}
    </section>
    <section class="card">
      <div class="card-head"><h2 class="grow">최근 충전</h2><span class="tiny muted">${readOnly ? '보관된 시즌 — 취소할 수 없습니다' : '잔액이 남아 있을 때만 취소'}</span>
        <button type="button" class="btn tiny" data-download="charges">전체 충전 CSV</button></div>
      ${o.recent_charges.length ? `<div class="table-wrap table-scroll"><table><thead><tr><th>시각</th><th>사람</th><th class="num">금액</th><th></th></tr></thead>
        <tbody>${o.recent_charges.map((c) => `<tr class="${c.status === 'canceled' ? 'canceled' : ''}">
          <td class="tiny">${when(c.created_at)}</td>
          <td>${esc(c.name)} <span class="badge ${kindBadge(c)}">${esc(kindLabel(c))}</span></td>
          <td class="num">+${won(c.amount)}</td>
          <td class="num">${c.status === 'active' ? (readOnly ? '' : `<button type="button" class="btn tiny danger" data-cancel-charge="${c.id}">취소</button>`) : '<span class="badge">취소</span>'}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="smalltext muted">충전 기록이 없습니다.</p>'}
      ${o.recent_charges.length ? `<div class="more-row">
        <span class="tiny muted">최근 ${num(o.recent_charges.length)}건 보는 중</span>
        ${hasMoreCharges
          ? '<button type="button" class="btn small" data-more-charges>오래된 충전 더 보기</button>'
          : (o.recent_charges.length > CHARGE_PAGE ? '<span class="tiny muted">모든 충전을 불러왔습니다</span>' : '')}
      </div>` : ''}
    </section>
  </div>`;
}

// ── 운영자 ───────────────────────────────────────────────
// 등록된 회원(참여자 명단)에서 사람을 골라 운영자·부스 담당자로 추가한다.
// 회원에게 이메일이 없으면 그 자리에서 학교 이메일을 함께 받아(참여자 명단에도 저장) 처리한다.
const pick = {
  st: { q: '', kind: 0, role: 'operator', mail: 0 },
  bs: { q: '', kind: 0, mail: 0 },
  boothId: null,
};

function currentBoothId() {
  if (pick.boothId && S.board.some((b) => b.id === pick.boothId)) return pick.boothId;
  return S.board[0]?.id ?? null;
}

function staffSection(o) {
  pick.boothId = currentBoothId();
  return `<div class="two-col">
    <section class="card">
      <div class="card-head"><h2 class="grow">관리자 · 운영 교사</h2><span class="tiny muted">충전소를 쓸 수 있습니다</span></div>

      <div class="member-pick">
        <div class="row between">
          <b class="smalltext">등록된 회원에서 골라 추가</b>
          <label class="field inline"><span class="label">권한</span>
            <select id="st-role" aria-label="추가할 권한">
              <option value="operator" ${pick.st.role === 'operator' ? 'selected' : ''}>운영 교사</option>
              <option value="admin" ${pick.st.role === 'admin' ? 'selected' : ''}>관리자</option>
            </select></label>
        </div>
        ${searchBoxHtml('st', '이름 · 초성 (예: 김나현, ㄱㄴㅎ, 교사 김)')}
        <div class="row result-filters" id="st-kinds"></div>
        <div class="pick-list" id="st-list" role="list" aria-label="등록된 회원"></div>
      </div>

      <button type="button" class="btn tiny ghost manual-toggle" data-manual="st" aria-expanded="false">명단에 없는 사람은 이메일로 직접 추가</button>
      <div class="manual-row" id="st-manual" hidden>
        <div class="row">
          <label class="field grow"><span class="label">이메일</span><input type="email" id="st-email" placeholder="teacher@bmrschool.org" autocomplete="off"></label>
          <label class="field grow"><span class="label">이름(선택)</span><input type="text" id="st-name" placeholder="조은길" maxlength="30"></label>
          <label class="field"><span class="label">권한</span><select id="st-role-manual"><option value="operator">운영 교사</option><option value="admin">관리자</option></select></label>
          <button type="button" class="btn primary" id="st-add">추가</button>
        </div>
        <p class="tiny muted">이메일만 등록해 두면 그 계정으로 처음 로그인할 때 자동으로 연결됩니다.</p>
      </div>

      ${o.staff.length ? `<div class="table-wrap"><table><thead><tr><th>이메일</th><th>이름</th><th>권한</th><th>연결</th><th></th></tr></thead>
        <tbody>${o.staff.map((s) => `<tr><td class="tiny">${esc(s.email)}</td><td>${esc(s.name || '—')}</td>
          <td>${s.role === 'admin' ? '<span class="badge yellow">관리자</span>' : '<span class="badge">운영 교사</span>'}</td>
          <td>${s.linked ? '<span class="badge green">로그인함</span>' : '<span class="tiny muted">첫 로그인 시 연결</span>'}</td>
          <td class="num"><button type="button" class="btn tiny danger" data-rm-staff="${s.id}">빼기</button></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="smalltext muted">아직 운영자가 없습니다. 위에서 회원을 골라 추가해 주세요.</p>'}
      <p class="tiny muted">BMR APPS 관리자는 이 목록과 상관없이 항상 관리자입니다.</p>
    </section>

    <section class="card">
      <div class="card-head"><h2 class="grow">부스 담당자</h2><span class="tiny muted">담당 부스만 POS 결제</span></div>

      <label class="field"><span class="label">부스</span>
        <select id="bs-booth">${S.board.map((b) => `<option value="${b.id}" ${currentBoothId() === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>

      <div class="member-pick">
        <div class="row between"><b class="smalltext">등록된 회원에서 골라 담당 추가</b></div>
        ${searchBoxHtml('bs', '이름 · 초성 (예: 김이삭, ㄱㅇㅅ, 10학년)')}
        <div class="row result-filters" id="bs-kinds"></div>
        <div class="pick-list" id="bs-list" role="list" aria-label="등록된 회원"></div>
      </div>

      <button type="button" class="btn tiny ghost manual-toggle" data-manual="bs" aria-expanded="false">명단에 없는 사람은 이메일로 직접 추가</button>
      <div class="manual-row" id="bs-manual" hidden>
        <div class="row">
          <label class="field grow"><span class="label">이메일</span><input type="email" id="bs-email" placeholder="student@bmrschool.org" autocomplete="off"></label>
          <label class="field grow"><span class="label">이름(선택)</span><input type="text" id="bs-name" placeholder="김이삭" maxlength="30"></label>
          <button type="button" class="btn primary" id="bs-add">추가</button>
        </div>
        <p class="tiny muted">부스 담당 학생은 그 부스의 결제·메뉴 관리만 할 수 있고, 충전소는 쓸 수 없습니다.</p>
      </div>

      ${o.booth_staff.length ? `<div class="table-wrap"><table><thead><tr><th>부스</th><th>이메일</th><th>이름</th><th>연결</th><th></th></tr></thead>
        <tbody>${o.booth_staff.map((b) => `<tr><td class="tiny">${esc(b.booth)}</td><td class="tiny">${esc(b.email)}</td>
          <td>${esc(b.name || '—')}</td>
          <td>${b.linked ? '<span class="badge green">로그인함</span>' : '<span class="tiny muted">첫 로그인 시 연결</span>'}</td>
          <td class="num"><button type="button" class="btn tiny danger" data-rm-booth-staff="${b.id}">빼기</button></td></tr>`).join('')}</tbody></table></div>`
        : `<p class="smalltext muted">${S.board.length ? '아직 부스 담당자가 없습니다. 위에서 회원을 골라 추가해 주세요.' : '부스를 먼저 만들어 주세요(부스·메뉴 탭).'}</p>`}
    </section>
  </div>`;
}

function searchBoxHtml(which, placeholder) {
  return `<div class="search-box">
    <span class="mag" aria-hidden="true"><svg viewBox="0 0 20 20" width="18" height="18"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="#121212" stroke-width="2"/><path d="M12.8 12.8 17 17" stroke="#121212" stroke-width="2"/></svg></span>
    <input type="search" id="${which}-q" placeholder="${esc(placeholder)}" value="${esc(pick[which].q)}" aria-label="등록된 회원 찾기" autocomplete="off">
  </div>`;
}

function paintStaffLists() {
  for (const which of ['st', 'bs']) { paintKindFilter(which); paintMemberRows(which); }
}

function paintKindFilter(which) {
  const box = document.getElementById(`${which}-kinds`);
  if (!box) return;
  const grades = gradesIn(S.overview?.participants);
  const item = (value, label) => `<button type="button" data-mkind="${value}" aria-pressed="${String(pick[which].kind) === String(value)}">${label}</button>`;
  box.innerHTML = `<div class="seg" role="group" aria-label="회원 구르기">${item(0, '전체')}${grades.map((g) => item(g, `${g}학년`)).join('')}${item('teacher', '교사')}${item('general', '일반')}</div>`;
}

function memberCandidates(which) {
  const state = pick[which];
  return (S.overview?.participants || []).filter((p) => {
    if (state.kind === 'teacher' || state.kind === 'general') {
      if (p.grade) return false;
      if (personKind(p) !== state.kind) return false;
    } else if (state.kind && p.grade !== state.kind) return false;
    return matchesName(p.name, state.q);
  });
}

function paintMemberRows(which) {
  const box = document.getElementById(`${which}-list`);
  if (!box || !S.overview) return;
  const people = S.overview.participants || [];
  if (!people.length) {
    box.innerHTML = '<div class="pick-empty">등록된 회원이 없습니다.<br>‘도구’ 탭에서 명단을 먼저 등록하거나 아래 <b>이메일로 직접 추가</b>를 쓰세요.</div>';
    return;
  }
  const list = memberCandidates(which);
  const shown = list.slice(0, 60);
  if (!shown.length) {
    box.innerHTML = `<div class="pick-empty">${pick[which].q.trim() || pick[which].kind ? '해당하는 회원이 없습니다.' : '회원이 없습니다.'}</div>`;
    return;
  }
  const staffEmails = new Set((S.overview.staff || []).map((s) => String(s.email || '').toLowerCase()));
  const boothId = currentBoothId();
  const boothMails = new Set((S.overview.booth_staff || [])
    .filter((b) => Number(b.booth_id) === Number(boothId))
    .map((b) => String(b.email || '').toLowerCase()));
  box.innerHTML = shown.map((p) => memberRowHtml(which, p, { staffEmails, boothMails })).join('')
    + (list.length > shown.length ? `<div class="pick-empty">… ${num(list.length - shown.length)}명 더 있습니다. 이름으로 찾아 주세요.</div>` : '');
}

function memberRowHtml(which, p, ctx) {
  const mail = String(p.email || '').trim();
  const who = `<span class="gr">${esc(shortKind(p))}</span><span class="nm">${esc(p.name)}</span>`;
  const mailEl = mail ? `<span class="mail">${esc(mail)}</span>` : '<span class="mail off">이메일 미등록</span>';

  if (pick[which].mail === p.id) {
    return `<div class="pick-row mailbox">
      <span class="gr">${esc(shortKind(p))}</span><span class="nm">${esc(p.name)}</span>${mailEl}
      <div class="mail-edit">
        <input type="email" id="${which}-mail-${p.id}" placeholder="student@bmrschool.org" aria-label="${esc(p.name)} 학교 이메일" autocomplete="off">
        <button type="button" class="btn tiny primary" data-madd-email="${p.id}">저장하고 추가</button>
        <button type="button" class="btn tiny ghost" data-mcancel="${p.id}">취소</button>
      </div>
      <p class="tiny muted">이 이메일은 참여자 명단의 <b>내 지갑 이메일</b>에도 함께 저장됩니다.</p>
    </div>`;
  }

  const already = mail
    ? (which === 'st' ? ctx.staffEmails.has(mail.toLowerCase()) : ctx.boothMails.has(mail.toLowerCase()))
    : false;
  const stateBadge = already
    ? `<span class="badge soft">${which === 'st' ? '이미 운영자' : '이 부스 담당'}</span>`
    : '';
  const label = mail
    ? (already && which === 'st' ? '권한 바꾸기' : which === 'st' ? '추가' : '담당 추가')
    : '이메일 넣고 추가';
  const attr = mail ? `data-madd="${p.id}"` : `data-mmail="${p.id}"`;
  return `<div class="pick-row">${who}${mailEl}${stateBadge}
    <span class="act"><button type="button" class="btn tiny ${already ? '' : 'primary'}" ${attr}>${label}</button></span>
  </div>`;
}

async function addFromMember(which, participantId, mail, btn) {
  const p = (S.overview?.participants || []).find((x) => x.id === participantId);
  if (!p) return;
  const boothId = currentBoothId();
  const role = which === 'st' ? (document.getElementById('st-role')?.value || pick.st.role || 'operator') : null;
  if (which === 'bs' && !boothId) { toast('부스를 먼저 골라 주세요.', 'bad'); return; }
  await busy(btn, async () => {
    try {
      const res = which === 'st'
        ? await api.saveStaffFromMember(p.id, role, mail || null)
        : await api.saveBoothStaffFromMember(boothId, p.id, mail || null);
      pick[which].mail = 0;
      pick[which].q = '';
      const boothName = S.board.find((b) => b.id === boothId)?.name || '';
      const mailNote = res?.email_added ? ' 참여자 이메일도 함께 등록했습니다.' : '';
      await refresh();
      if (which === 'st') toast(`${p.name} 님을 ${role === 'admin' ? '관리자' : '운영 교사'}로 추가했습니다.${mailNote}`, 'good');
      else toast(`${p.name} 님을 ‘${boothName}’ 부스 담당으로 추가했습니다.${mailNote}`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

function bindStaffPickers() {
  for (const which of ['st', 'bs']) {
    document.getElementById(`${which}-q`)?.addEventListener('input', (e) => {
      pick[which].q = e.target.value;
      paintMemberRows(which);
    });
    document.getElementById(`${which}-kinds`)?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mkind]');
      if (!btn) return;
      const v = btn.dataset.mkind;
      pick[which].kind = (v === 'teacher' || v === 'general') ? v : Number(v);
      paintKindFilter(which);
      paintMemberRows(which);
    });
    document.getElementById(`${which}-list`)?.addEventListener('click', (e) => {
      const add = e.target.closest('[data-madd]');
      if (add) { addFromMember(which, Number(add.dataset.madd), null, add); return; }
      const needMail = e.target.closest('[data-mmail]');
      if (needMail) {
        const id = Number(needMail.dataset.mmail);
        pick[which].mail = id;
        paintMemberRows(which);
        setTimeout(() => document.getElementById(`${which}-mail-${id}`)?.focus(), 30);
        return;
      }
      const save = e.target.closest('[data-madd-email]');
      if (save) {
        const id = Number(save.dataset.maddEmail);
        const input = document.getElementById(`${which}-mail-${id}`);
        const mail = input?.value.trim() || '';
        if (!mail.includes('@')) { toast('이메일을 정확히 적어 주세요.', 'bad'); input?.focus(); return; }
        addFromMember(which, id, mail, save);
        return;
      }
      const cancel = e.target.closest('[data-mcancel]');
      if (cancel) { pick[which].mail = 0; paintMemberRows(which); }
    });
  }
  document.getElementById('st-role')?.addEventListener('change', (e) => { pick.st.role = e.target.value; });
  document.getElementById('bs-booth')?.addEventListener('change', (e) => {
    pick.boothId = Number(e.target.value);
    paintMemberRows('bs');
  });
  document.querySelectorAll('[data-manual]').forEach((btn) => btn.addEventListener('click', () => {
    const box = document.getElementById(`${btn.dataset.manual}-manual`);
    if (!box) return;
    box.hidden = !box.hidden;
    btn.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) box.querySelector('input')?.focus();
  }));
}

// ── 도구 ─────────────────────────────────────────────────
function toolsSection() {
  return `<div class="two-col">
    <section class="card">
      <div class="card-head"><h2 class="grow">참여자 명단 일괄 등록</h2></div>
      <p class="smalltext muted">한 줄에 한 명씩. <b>10김이삭</b> 처럼 학년을 붙이면 학생, <b>교사 김선생</b> · <b>일반 홍길동</b> 처럼 구분을 붙이면 교사·일반으로 등록합니다.
        <b>교사/김선생</b>, <b>일반/홍길동</b> 도 됩니다. 금액은 <b>10김이삭,10000</b> 처럼 쉼표 뒤에(첫 충전으로 기록),
        내 지갑 이메일은 <b>김이삭,kim@bmrschool.org</b> 처럼 함께 적으면 됩니다.</p>
      <label class="field"><span class="label">명단</span>
        <textarea id="imp-rows" placeholder="10김이삭&#10;박나림,40000&#10;교사 김선생&#10;일반 홍길동,hong@bmrschool.org&#10;신정우,20000"></textarea></label>
      <div class="row">
        <label class="field"><span class="label">구분을 안 적은 줄은</span>
          <select id="imp-default-kind">
            <option value="teacher">교사로 등록</option>
            <option value="general">일반으로 등록</option>
          </select></label>
        <button type="button" class="btn primary" id="imp-go">명단 등록</button>
      </div>
      <p class="tiny muted" id="imp-preview"></p>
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
      <p class="smalltext muted">지금 열려 있는 시즌(<b>${esc((S.seasons || []).find((s) => s.is_active)?.name || '')}</b>)의 충전·주문·참여자만 지웁니다. <b>부스·메뉴·운영자는 남고, 지난 시즌 장부도 그대로</b>입니다. 되돌릴 수 없으니 행사가 끝난 뒤에만 쓰세요.</p>
      <div class="row">
        <label class="field grow"><span class="label">확인 문구로 ‘초기화’를 적어 주세요</span>
          <input type="text" id="reset-confirm" placeholder="초기화"></label>
        <button type="button" class="btn danger" id="reset-go">초기화</button>
      </div>
    </section>
  </div>`;
}

// ── 시즌 고르기 · 이름 수정 · 새 시즌 ─────────────────
function bindSeasons() {
  document.getElementById('season-pick')?.addEventListener('change', async (e) => {
    const id = Number(e.target.value);
    try { await viewSeason(Number.isFinite(id) ? id : S.activeSeasonId); }
    catch (err) { toast(err.message, 'bad'); }
  });
  rootEl.querySelector('[data-season-current]')?.addEventListener('click', async () => {
    try { await pickAdminSeason(null); paint(); } catch (err) { toast(err.message, 'bad'); }
  });
  document.getElementById('season-rename-go')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const name = (document.getElementById('season-rename')?.value || '').trim();
    if (!name) { toast('시즌 이름을 적어 주세요.', 'bad'); return; }
    try {
      await api.renameSeason(S.overview.season.id, name);
      await Promise.all([loadSeasons(true), loadSummary()]);
      await loadOverview(true);
      paint();
      window.dispatchEvent(new CustomEvent('nm:season'));
      toast('시즌 이름을 바꿨습니다.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));
  const boothsBox = document.getElementById('season-copy-booths');
  const menusBox = document.getElementById('season-copy-menus');
  boothsBox?.addEventListener('change', () => {
    if (!menusBox) return;
    menusBox.disabled = !boothsBox.checked;
    if (!boothsBox.checked) menusBox.checked = false;
  });
  document.getElementById('season-create')?.addEventListener('click', (e) => createSeasonFromForm(e.currentTarget));
}

async function createSeasonFromForm(btn) {
  const name = (document.getElementById('season-name')?.value || '').trim();
  const copyMembers = Boolean(document.getElementById('season-copy-members')?.checked);
  const copyBooths = Boolean(document.getElementById('season-copy-booths')?.checked);
  const copyMenus = copyBooths && Boolean(document.getElementById('season-copy-menus')?.checked);
  if (!name) { toast('새 시즌 이름을 적어 주세요.', 'bad'); return; }
  if (name.length > 40) { toast('시즌 이름은 40자까지입니다.', 'bad'); return; }
  const active = (S.seasons || []).find((s) => s.is_active);
  const ok = await confirmAction({
    title: '새 시즌 열기',
    body: `<p><b>${esc(name)}</b> 시즌을 시작합니다.</p>
      <p class="smalltext muted">지금 시즌(${esc(active?.name || '')})은 <b>보관(읽기 전용)</b>으로 내려갑니다. 장부는 그대로 남습니다.</p>
      <p class="smalltext muted">${copyMembers ? '회원 명단을 잔액 0원으로 복사합니다.' : '회원 명단은 복사하지 않습니다.'}${copyBooths ? ' 부스·메뉴 틀도 복사합니다.' : ''}</p>`,
    okLabel: '새 시즌 시작', okKind: 'primary',
  });
  if (!ok) return;
  await busy(btn, async () => {
    try {
      const res = await api.createSeason(name, copyMembers, copyBooths, copyMenus);
      S.adminSeasonId = null;
      S.overviewKey = null;
      S.overview = null;
      await loadSeasons(true);
      await refresh();
      window.dispatchEvent(new CustomEvent('nm:season'));
      toast(`‘${res.season.name}’ 시즌을 열었습니다${res.copied.members ? ` · 회원 ${res.copied.members}명 복사` : ''}.`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  });
}

// ── 이벤트 ───────────────────────────────────────────────
function bind() {
  document.getElementById('pp-q')?.addEventListener('input', (e) => { q = e.target.value; paintPeopleTable(); });
  document.getElementById('pp-grades')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pgrade]');
    if (!btn) return;
    const v = btn.dataset.pgrade;
    grade = (v === 'teacher' || v === 'general') ? v : Number(v);
    paintPeopleFilter();
  });
  document.getElementById('pp-table')?.addEventListener('click', (e) => {
    const mail = e.target.closest('[data-email-edit]');
    if (mail) { e.stopPropagation(); participantForm(Number(mail.dataset.emailEdit)); return; }
    const edit = e.target.closest('[data-edit-participant]');
    if (edit) { e.stopPropagation(); participantForm(Number(edit.dataset.editParticipant)); return; }
    const del = e.target.closest('[data-del-participant]');
    if (del) { e.stopPropagation(); deleteParticipantFlow(Number(del.dataset.delParticipant), del); return; }
    const row = e.target.closest('[data-history]');
    if (row) showHistory(Number(row.dataset.history));
  });

  document.getElementById('booth-add')?.addEventListener('click', () => boothForm(null));
  document.getElementById('seed-booths')?.addEventListener('click', (e) => seedBooths(e.currentTarget));
  document.getElementById('tool-seed')?.addEventListener('click', (e) => seedBooths(e.currentTarget));
  document.querySelectorAll('[data-menu-add]').forEach((btn) => btn.addEventListener('click', () =>
    openMenuForm({ boothId: Number(btn.dataset.menuAdd), onSaved: refresh })));

  document.getElementById('st-add')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const email = document.getElementById('st-email').value.trim();
    const name = document.getElementById('st-name').value.trim();
    const role = document.getElementById('st-role-manual').value;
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
    const rows = parseRows(imp.value, document.getElementById('imp-default-kind')?.value || 'teacher');
    if (!rows.length) { preview.textContent = ''; return; }
    const count = (k) => rows.filter((r) => r.kind === k).length;
    preview.textContent = `${rows.length}명 · 학생 ${count('student')} · 교사 ${count('teacher')} · 일반 ${count('general')} · 충전 합계 ${won(rows.reduce((s, r) => s + (r.amount || 0), 0))}`;
  };
  imp?.addEventListener('input', updatePreview);
  document.getElementById('imp-default-kind')?.addEventListener('change', updatePreview);
  updatePreview();
  document.getElementById('imp-go')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const defaultKind = document.getElementById('imp-default-kind')?.value || 'teacher';
    const rows = parseRows(imp.value, defaultKind);
    if (!rows.length) { toast('등록할 명단을 적어 주세요.', 'bad'); return; }
    try {
      const res = await api.importParticipants(rows, defaultKind);
      imp.value = '';
      updatePreview();
      await refresh();
      const emails = res.email_set ? ` · 이메일 ${res.email_set}건` : '';
      const mailSkip = Number(res.email_skipped) ? ` · 이메일 겹쳐 건너뜀 ${num(res.email_skipped)}건` : '';
      const capped = Number(res.capped) ? ` · 100만원으로 조정 ${num(res.capped)}명` : '';
      toast(`${res.added}명 등록(학생 ${res.students}·교사 ${res.teachers}·일반 ${res.general}) · ${res.skipped}명은 이미 있음${emails}${mailSkip} · ${res.charged}명 충전(${won(res.charged_amount)})${capped}`, 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));

  document.getElementById('reset-go')?.addEventListener('click', async (e) => {
    const text = document.getElementById('reset-confirm').value.trim();
    if (!text) { toast('확인 문구로 ‘초기화’를 적어 주세요.', 'bad'); return; }
    const ok = await confirmAction({
      title: '행사 데이터 초기화',
      body: '<p>지금 열린 시즌의 충전·주문·참여자를 <b>모두 지웁니다.</b> 부스·메뉴·운영자와 <b>지난 시즌 장부는 그대로</b> 남습니다.</p><p class="smalltext muted">되돌릴 수 없습니다.</p>',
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

  bindStaffPickers();
  bindSeasons();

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

const KIND_WORD = {
  교사: 'teacher', 교직원: 'teacher', 선생: 'teacher', 선생님: 'teacher', staff: 'teacher', teacher: 'teacher',
  일반: 'general', 학부모: 'general', 외부: 'general', 외부인: 'general', 졸업생: 'general', guest: 'general', general: 'general',
  학생: 'student', student: 'student',
};

function parseRows(text, defaultKind = 'teacher') {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const cells = splitCsvLine(line).map((c) => c.trim());
    const head = (cells[0] || '').replace(/^["']|["']$/g, '').trim();
    if (!head) continue;

    let name = head;
    let kind = null;
    let grade = null;
    let amount = 0;
    let email = null;

    // 접두어: '교사 김선생' · '교사/김선생' · '일반 홍길동'
    const kw = name.match(/^(교사|교직원|선생님|선생|일반|학부모|외부인|외부|졸업생)\s*[\/:·|\-]?\s*(.+)$/);
    if (kw && kw[2].trim()) { kind = KIND_WORD[kw[1]] || null; name = kw[2].trim(); }

    // 학년 접두어: '10김이삭'
    const m = name.match(/^(\d{1,2})\s*[.\-]?\s*(.+)$/);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) { grade = Number(m[1]); name = m[2].trim(); }
    name = name.replace(/^["']|["']$/g, '').trim();
    if (!name) continue;

    // 머리글·합계 줄은 사람이 아니다
    if (/^(학년|이름|성명|구분|합계|총|잔액|메뉴|가격)/.test(name)) continue;
    if (/^[ㅇxX\-\s]+$/.test(name)) continue;
    if (name.includes('/')) continue;

    // 나머지 칸: 구분 낱말 / 이메일 / 금액 / 학년
    for (const cell of cells.slice(1)) {
      const v = cell.replace(/^["']|["']$/g, '').trim();
      if (!v) continue;
      const w = v.replace(/\s+/g, '');
      if (KIND_WORD[w]) { kind = KIND_WORD[w]; continue; }
      if (v.includes('@')) { email = v.toLowerCase(); continue; }
      if (grade == null && /^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 12) { grade = Number(v); continue; }
      const a = parseAmount(v);
      if (a > 0 && amount === 0) amount = a;
    }

    if (grade) kind = 'student';
    if (!kind) kind = defaultKind === 'general' ? 'general' : 'teacher';
    out.push({ name, grade: grade || null, kind, email: email || null, amount: amount > 0 ? amount : null });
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
  document.getElementById('bf-del')?.addEventListener('click', async (e) => {
    const ok = await confirmAction({
      title: '이 부스 삭제',
      body: `<p><b>${esc(booth.name)}</b> 부스와 그 메뉴 ${num(booth.menus.length)}개를 지웁니다.</p><p class="smalltext muted">주문 기록이 있는 부스는 지울 수 없습니다(마감으로 두세요). 되돌릴 수 없습니다.</p>`,
      okLabel: '삭제', danger: true,
    });
    if (!ok) return;
    await busy(e.currentTarget, async () => {
      try {
        await api.deleteBooth(booth.id);
        document.getElementById('modal').hidden = true;
        await refresh();
        toast('부스를 삭제했습니다.', 'good');
      } catch (err) { toast(err.message, 'bad'); }
    });
  });
}

async function toggleSoldOut(menuId, next, btn) {
  await busy(btn, async () => {
    try { await api.setSoldOut(menuId, next); await refresh(); toast(next ? '품절로 표시했습니다.' : '다시 판매합니다.', 'good'); }
    catch (err) { showError('품절 표시를 바꾸지 못했습니다', err.message); }
  });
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

async function loadMoreOrders(btn) {
  const o = S.overview;
  if (!o) return;
  await busy(btn, async () => {
    try {
      const rows = await api.recentOrders(null, ORDER_PAGE, o.recent_orders.length, readOnly ? o.season.id : null);
      o.recent_orders = o.recent_orders.concat(rows);
      moreOrders = rows.length >= ORDER_PAGE;
      paint();
    } catch (err) { toast(err.message, 'bad'); }
  });
}

async function loadMoreCharges(btn) {
  const o = S.overview;
  if (!o) return;
  await busy(btn, async () => {
    try {
      const rows = await api.recentCharges(CHARGE_PAGE, o.recent_charges.length, readOnly ? o.season.id : null);
      o.recent_charges = o.recent_charges.concat(rows);
      moreCharges = rows.length >= CHARGE_PAGE;
      paint();
    } catch (err) { toast(err.message, 'bad'); }
  });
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
    wrap.innerHTML = `<div class="row"><span class="badge ${kindBadge(h.participant)}">${esc(kindLabel(h.participant))}</span>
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
