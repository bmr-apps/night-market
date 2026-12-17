// 정산 자료 내려받기 — 통합 리포트와 개별 CSV 의 줄(rows)을 만든다.
// · 화면(src/views/admin.js)은 이 결과를 downloadCsv 로 넘기기만 한다.
// · 서버(recent_orders / recent_charges)는 한 번에 100건까지만 주므로, 여기서 offset 을 끝까지 밀어
//   그 시즌의 모든 주문·충전을 빠짐없이 모은다(tests/report.test.mjs 가 이 부분을 시험한다).

export const EXPORT_PAGE = 100;   // 서버가 받는 최대 건수
export const MAX_ROWS = 20000;    // 무한 반복을 막는 안전선

export const SETTLEMENT_KINDS = [
  { key: 'report', label: '통합 정산 리포트 (한 파일)' },
  { key: 'booths', label: '부스·메뉴 매출' },
  { key: 'orders', label: '전체 주문 내역' },
  { key: 'charges', label: '전체 충전 내역' },
  { key: 'participants', label: '참여자 현황' },
];

const num = (v) => Number(v || 0);
const METHOD_WORD = { cash: '현금', transfer: '계좌이체', card: '카드', other: '기타' };

// 2026-12-17 09:31 (Asia/Seoul) — 엑셀이 날짜로 알아보기 쉬운 모양
const STAMP = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul',
});
export function stamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getFullYear() <= 1971) return '';
  const p = {};
  for (const part of STAMP.formatToParts(d)) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

function dayStamp(d = new Date()) {
  const p = {};
  for (const part of STAMP.formatToParts(d)) p[part.type] = part.value;
  return `${p.year}${p.month}${p.day}`;
}

// 구분(학년·교사·일반) — 참여자 한 명의 묶음 이름
export function personGroup(person) {
  if (!person) return { key: 'general', label: '일반', order: 90 };
  if (person.grade) return { key: `g${person.grade}`, label: `${person.grade}학년`, order: Number(person.grade) };
  const kind = person.kind === 'general' || person.kind === 'guest' ? '일반' : '교사';
  return { key: kind === '일반' ? 'general' : 'teacher', label: kind, order: kind === '교사' ? 90 : 91 };
}

export function personKindLabel(person) {
  return personGroup(person).label;
}

// 학년·구분별 집계 — 인원 / 충전 / 사용 / 잔액 / 주문
export function groupStats(participants = []) {
  const map = new Map();
  for (const p of participants || []) {
    const g = personGroup(p);
    if (!map.has(g.key)) map.set(g.key, { key: g.key, label: g.label, order: g.order, people: 0, charged: 0, spent: 0, balance: 0, orders: 0 });
    const row = map.get(g.key);
    row.people += 1;
    row.charged += num(p.charged);
    row.spent += num(p.spent);
    row.balance += num(p.balance);
    row.orders += num(p.orders);
  }
  return Array.from(map.values()).sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'ko'));
}

// 부스별 매출 — 매출 내림차순, 비중(%)
export function boothRanking(boothSales = []) {
  const list = (boothSales || []).map((b) => ({
    id: b.id, name: b.name, open: Boolean(b.open), color: b.color,
    revenue: num(b.revenue), orders: num(b.orders), menus: num(b.menus),
  })).sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name, 'ko'));
  const total = list.reduce((s, b) => s + b.revenue, 0);
  return { list: list.map((b) => ({ ...b, share: total ? (b.revenue / total) * 100 : 0 })), total };
}

// 인기 메뉴 — 판매 수량 기준(같으면 매출 기준), 판 적 없는 메뉴는 뺀다
export function topMenus(menuSales = [], limit = 10) {
  return (menuSales || [])
    .map((m) => ({ booth: m.booth, name: m.name, price: num(m.price), qty: num(m.qty), revenue: num(m.revenue), sold_out: Boolean(m.sold_out) }))
    .filter((m) => m.qty > 0)
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue || a.name.localeCompare(b.name, 'ko'))
    .slice(0, limit);
}

// ── 서버에서 끝까지 받아 오기 ──────────────────────────────
async function collect(fetchPage, onPage) {
  const out = [];
  for (let offset = 0; offset < MAX_ROWS; offset += EXPORT_PAGE) {
    const page = await fetchPage(EXPORT_PAGE, offset);
    const rows = Array.isArray(page) ? page : [];
    out.push(...rows);
    if (onPage) onPage(out.length);
    if (rows.length < EXPORT_PAGE) break;
  }
  return out;
}

export function fetchAllOrders(api, seasonId = null, { onPage } = {}) {
  return collect((limit, offset) => api.recentOrders(null, limit, offset, seasonId ?? null), onPage);
}

export function fetchAllCharges(api, seasonId = null, { onPage } = {}) {
  return collect((limit, offset) => api.recentCharges(limit, offset, seasonId ?? null), onPage);
}

// ── 리포트 조각 ────────────────────────────────────────────
function summaryRows(overview) {
  const t = overview?.totals || {};
  const booths = overview?.booth_sales || [];
  const open = booths.filter((b) => b.open).length;
  const diff = num(t.diff);
  return [
    ['[정산 요약]'],
    ['항목', '값'],
    ['총 충전', num(t.charged)],
    ['총 사용', num(t.spent)],
    ['남은 잔액 합', num(t.balance)],
    ['정합성 차액 (충전−사용−잔액)', diff],
    ['정합성', diff === 0 ? '확인(차액 0원)' : '확인 필요'],
    ['결제 주문', num(t.orders)],
    ['취소 주문', num(t.canceled_orders)],
    ['참여자', num(t.participants)],
    ['잔액이 남은 사람', num(t.with_money)],
    ['부스 (열림/전체)', `${open}/${booths.length}`],
  ];
}

function groupRows(overview) {
  const stats = groupStats(overview?.participants);
  const total = stats.reduce((acc, g) => ({
    people: acc.people + g.people, charged: acc.charged + g.charged, spent: acc.spent + g.spent,
    balance: acc.balance + g.balance, orders: acc.orders + g.orders,
  }), { people: 0, charged: 0, spent: 0, balance: 0, orders: 0 });
  return [
    ['[구분·학년별 현황]'],
    ['구분', '인원', '총 충전', '총 사용', '남은 잔액', '주문'],
    ...stats.map((g) => [g.label, g.people, g.charged, g.spent, g.balance, g.orders]),
    ['합계', total.people, total.charged, total.spent, total.balance, total.orders],
  ];
}

function boothRows(overview) {
  const { list, total } = boothRanking(overview?.booth_sales);
  return [
    ['[부스별 매출]'],
    ['순위', '부스', '상태', '매출', '비중(%)', '주문', '메뉴 수'],
    ...list.map((b, i) => [i + 1, b.name, b.open ? '영업 중' : '마감', b.revenue,
      total ? Math.round((b.revenue / total) * 1000) / 10 : 0, b.orders, b.menus]),
    ['합계', `${list.length}곳`, '', total, '100', list.reduce((s, b) => s + b.orders, 0), ''],
  ];
}

function menuRows(overview) {
  const menus = (overview?.menu_sales || []).slice();
  return [
    ['[메뉴별 판매]'],
    ['부스', '메뉴', '가격', '판매 수량', '매출', '품절'],
    ...menus.map((m) => [m.booth, m.name, num(m.price), num(m.qty), num(m.revenue), m.sold_out ? '품절' : '']),
  ];
}

function participantRows(overview) {
  const people = overview?.participants || [];
  const sum = people.reduce((s, p) => ({
    charged: s.charged + num(p.charged), spent: s.spent + num(p.spent), balance: s.balance + num(p.balance), orders: s.orders + num(p.orders),
  }), { charged: 0, spent: 0, balance: 0, orders: 0 });
  return [
    ['[참여자 현황]'],
    ['구분', '이름', '내 지갑 이메일', '총 충전', '총 사용', '잔액', '주문', '최근 이용'],
    ...people.map((p) => [personKindLabel(p), p.name, p.email || '', num(p.charged), num(p.spent), num(p.balance), num(p.orders), stamp(p.last_at)]),
    ['합계', `${people.length}명`, '', sum.charged, sum.spent, sum.balance, sum.orders, ''],
  ];
}

// 주문·충전은 오래된 것부터(장부 순서) 적는다.
function orderRows(orders = []) {
  const rows = orders.slice().reverse();
  const paid = rows.filter((o) => o.status !== 'canceled');
  return [
    ['[전체 주문 내역]'],
    ['번호', '일시', '부스', '참여자', '구분', '금액', '상태', '메뉴', '취소 사유'],
    ...rows.map((o) => [
      o.id, stamp(o.created_at), o.booth, o.name, personKindLabel(o), num(o.total),
      o.status === 'canceled' ? '취소' : '결제',
      (o.items || []).map((i) => `${i.menu_name}×${i.qty}`).join(' · '),
      o.canceled_at ? `${stamp(o.canceled_at)} 취소` : '',
    ]),
    ['합계', `${rows.length}건`, '', '', '', paid.reduce((s, o) => s + num(o.total), 0), `결제 ${paid.length}건 · 취소 ${rows.length - paid.length}건`, '', ''],
  ];
}

function chargeRows(charges = []) {
  const rows = charges.slice().reverse();
  const active = rows.filter((c) => c.status !== 'canceled');
  return [
    ['[전체 충전 내역]'],
    ['번호', '일시', '참여자', '구분', '금액', '수단', '메모', '상태', '처리 후 잔액'],
    ...rows.map((c) => [
      c.id, stamp(c.created_at), c.name, personKindLabel(c), num(c.amount),
      METHOD_WORD[c.method] || c.method || '', c.note || '',
      c.status === 'canceled' ? '취소' : '정상', num(c.balance_after),
    ]),
    ['합계', `${rows.length}건`, '', '', active.reduce((s, c) => s + num(c.amount), 0), '', '', `정상 ${active.length}건 · 취소 ${rows.length - active.length}건`, ''],
  ];
}

function headRows(overview, at) {
  const season = overview?.season || {};
  const from = stamp(season.created_at);
  const to = season.closed_at ? stamp(season.closed_at) : '지금까지';
  return [
    ['별무리 야시장 정산 리포트'],
    ['시즌', season.name || ''],
    ['기간', from ? `${from} ~ ${to}` : to],
    ['상태', season.is_active === false ? '보관된 시즌 (읽기 전용)' : '현재 시즌'],
    ['내려받은 시각', stamp(at || new Date().toISOString())],
    [],
  ];
}

// 통합 리포트 — 한 파일에 정산 요약부터 전체 주문·충전 내역까지
export function settlementRows({ overview, orders = [], charges = [], at } = {}) {
  return [
    ...headRows(overview, at),
    ...summaryRows(overview), [],
    ...groupRows(overview), [],
    ...boothRows(overview), [],
    ...menuRows(overview), [],
    ...participantRows(overview), [],
    ...orderRows(orders), [],
    ...chargeRows(charges),
  ];
}

// 개별 CSV
export function kindRows(kind, { overview, orders = [], charges = [], at } = {}) {
  switch (kind) {
    case 'booths': return [...headRows(overview, at), ...boothRows(overview), [], ...menuRows(overview)];
    case 'orders': return [...headRows(overview, at), ...orderRows(orders)];
    case 'charges': return [...headRows(overview, at), ...chargeRows(charges)];
    case 'participants': return [...headRows(overview, at), ...groupRows(overview), [], ...participantRows(overview)];
    default: return settlementRows({ overview, orders, charges, at });
  }
}

const KIND_FILE = {
  report: '정산리포트', booths: '부스메뉴매출', orders: '주문내역', charges: '충전내역', participants: '참여자현황',
};

export function fileName(kind, seasonName, at = new Date()) {
  const season = String(seasonName || '').replace(/[\\/:*?"<>|\s]+/g, '_') || '야시장';
  return `별무리-야시장-${KIND_FILE[kind] || '정산리포트'}-${season}-${dayStamp(at)}.csv`;
}
