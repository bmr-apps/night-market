// 별무리 야시장 — 정산 자료(CSV) 만드는 부분 시험 (화면 없이 도는 순수 함수)
// · 최근 목록이 30/20건에서 끊기지 않도록 offset 을 끝까지 밀어 모든 주문·충전을 모으는지
// · 통합 리포트에 요구된 구역(요약·구분/학년별·부스·메뉴·참여자·주문·충전)이 모두 들어가는지
// · 학년·구분 집계와 부스 비중·인기 메뉴 순서가 맞는지
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPORT_PAGE, groupStats, boothRanking, topMenus, settlementRows, kindRows,
  fetchAllOrders, fetchAllCharges, fileName, stamp,
} from '../src/report.js';

const people = [
  { id: 1, name: '김이삭', grade: 10, kind: 'student', charged: 20000, spent: 5000, balance: 15000, orders: 2, email: 'a@bmrschool.org' },
  { id: 2, name: '박나림', grade: 10, kind: 'student', charged: 10000, spent: 10000, balance: 0, orders: 3 },
  { id: 3, name: '신정우', grade: 11, kind: 'student', charged: 5000, spent: 0, balance: 5000, orders: 0 },
  { id: 4, name: '조은길', grade: null, kind: 'teacher', charged: 30000, spent: 3000, balance: 27000, orders: 1 },
  { id: 5, name: '홍길동', grade: null, kind: 'general', charged: 0, spent: 0, balance: 0, orders: 0 },
];

const boothSales = [
  { id: 11, name: '타코고집', open: true, revenue: 3000, orders: 3, menus: 2 },
  { id: 12, name: '분식왕', open: false, revenue: 9000, orders: 4, menus: 3 },
  { id: 13, name: '쉬는부스', open: true, revenue: 0, orders: 0, menus: 1 },
];

const menuSales = [
  { booth: '분식왕', name: '떡볶이', price: 3000, qty: 3, revenue: 9000, sold_out: false },
  { booth: '타코고집', name: '타코야끼', price: 3000, qty: 1, revenue: 3000, sold_out: false },
  { booth: '쉬는부스', name: '안 팔린 메뉴', price: 2000, qty: 0, revenue: 0, sold_out: true },
];

const overview = {
  season: { id: 1, name: '2026-2학기 야시장', is_active: true, created_at: '2026-12-01T09:00:00+09:00', closed_at: null },
  totals: { charged: 65000, spent: 18000, balance: 47000, diff: 0, orders: 6, canceled_orders: 1, participants: 5, with_money: 3 },
  participants: people,
  booth_sales: boothSales,
  menu_sales: menuSales,
  recent_orders: [],
  recent_charges: [],
};

function fakeOrders(count) {
  // 서버처럼 최신이 앞에 오는 순서(id 내림차순)로 돌려준다.
  return Array.from({ length: count }, (_, i) => {
    const id = count - i;
    return {
      id, booth_id: 11, booth: '타코고집', name: '김이삭', grade: 10, kind: 'student',
      total: 1000, status: id === 1 ? 'canceled' : 'paid',
      created_at: new Date(Date.UTC(2026, 11, 16, 1, 0, id)).toISOString(),
      canceled_at: null, items: [{ menu_name: '타코야끼', qty: 1, line_total: 1000 }],
    };
  });
}

function fakeCharges(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1, participant_id: 1, name: '김이삭', grade: 10, kind: 'student',
    amount: 5000, method: 'cash', note: null, status: 'active',
    balance_after: 5000, created_at: new Date(Date.UTC(2026, 11, 16, 1, 0, i)).toISOString(), canceled_at: null,
  }));
}

// 서버처럼 limit 상한(100)을 지키고 offset 으로만 이어 주는 가짜 api
function pagedApi(rows, kind) {
  const calls = [];
  const fetchPage = async (limit, offset, seasonId) => {
    calls.push({ limit, offset, seasonId });
    assert.ok(limit <= 100, '서버 상한 100건을 넘기지 않는다');
    return rows.slice(offset, offset + limit);
  };
  return {
    calls,
    api: {
      recentOrders: (_booth, limit, offset, seasonId) => fetchPage(limit, offset, seasonId),
      recentCharges: (limit, offset, seasonId) => fetchPage(limit, offset, seasonId),
    },
  };
}

const sectionOf = (rows, title) => rows.findIndex((r) => r[0] === title);

test('학년·구분별 집계 — 학년 오름차순, 교사·일반은 뒤에', () => {
  const groups = groupStats(people);
  assert.deepEqual(groups.map((g) => g.label), ['10학년', '11학년', '교사', '일반']);
  const g10 = groups[0];
  assert.equal(g10.people, 2);
  assert.equal(g10.charged, 30000);
  assert.equal(g10.spent, 15000);
  assert.equal(g10.balance, 15000);
  assert.equal(g10.orders, 5);
  assert.equal(groups[2].charged, 30000);
  assert.equal(groups[3].people, 1);
});

test('부스 순위 — 매출 내림차순, 비중 합 100%', () => {
  const { list, total } = boothRanking(boothSales);
  assert.equal(total, 12000);
  assert.deepEqual(list.map((b) => b.name), ['분식왕', '타코고집', '쉬는부스']);
  assert.equal(Math.round(list[0].share), 75);
  assert.equal(Math.round(list[1].share), 25);
  assert.equal(list[2].share, 0);
  assert.equal(list[0].open, false);
});

test('인기 메뉴 — 판매 수량 순, 판 적 없는 메뉴는 빠진다', () => {
  const top = topMenus(menuSales, 10);
  assert.deepEqual(top.map((m) => m.name), ['떡볶이', '타코야끼']);
  assert.equal(top[0].qty, 3);
  assert.equal(topMenus(menuSales, 1).length, 1);
});

test('주문 250건 — offset 을 끝까지 밀어 빠짐없이 모은다', async () => {
  const rows = fakeOrders(250);
  const { api, calls } = pagedApi(rows, 'orders');
  const seen = [];
  const got = await fetchAllOrders(api, null, { onPage: (n) => seen.push(n) });
  assert.equal(got.length, 250);
  assert.deepEqual(got.map((o) => o.id), rows.map((o) => o.id));
  assert.deepEqual(calls.map((c) => c.offset), [0, EXPORT_PAGE, EXPORT_PAGE * 2]);
  assert.deepEqual(seen, [100, 200, 250]);
  assert.equal(new Set(got.map((o) => o.id)).size, 250, '겹치지 않는다');
});

test('충전 205건 — 시즌 id 를 그대로 넘겨 지난 시즌도 모은다', async () => {
  const rows = fakeCharges(205);
  const { api, calls } = pagedApi(rows, 'charges');
  const got = await fetchAllCharges(api, 7);
  assert.equal(got.length, 205);
  assert.deepEqual(calls.map((c) => c.offset), [0, 100, 200]);
  assert.equal(calls.every((c) => c.seasonId === 7), true);
});

test('통합 리포트 — 일곱 구역이 모두 들어가고 모든 주문·충전이 실린다', async () => {
  const orders = fakeOrders(250);
  const charges = fakeCharges(205);
  const at = new Date('2026-12-17T00:30:00.000Z');
  const rows = settlementRows({ overview, orders, charges, at });
  for (const title of ['[정산 요약]', '[구분·학년별 현황]', '[부스별 매출]', '[메뉴별 판매]', '[참여자 현황]', '[전체 주문 내역]', '[전체 충전 내역]']) {
    assert.ok(sectionOf(rows, title) > 0, `${title} 구역이 없습니다`);
  }
  // 구역 순서가 요약 → … → 충전 순서
  const order = ['[정산 요약]', '[구분·학년별 현황]', '[부스별 매출]', '[메뉴별 판매]', '[참여자 현황]', '[전체 주문 내역]', '[전체 충전 내역]']
    .map((t) => sectionOf(rows, t));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));

  // 주문 250건·충전 205건이 한 줄도 빠짐없이 (번호는 1부터 250/205까지)
  const start = sectionOf(rows, '[전체 주문 내역]') + 2;
  const orderIds = rows.slice(start, start + 250).map((r) => Number(r[0]));
  assert.equal(orderIds.length, 250);
  assert.deepEqual(new Set(orderIds).size, 250);
  assert.deepEqual(orderIds, [...orderIds].sort((a, b) => a - b), '장부는 오래된 것부터');

  const cStart = sectionOf(rows, '[전체 충전 내역]') + 2;
  assert.equal(rows.slice(cStart, cStart + 205).length, 205);

  // 요약 값과 합계
  const summaryStart = sectionOf(rows, '[정산 요약]');
  const chargedRow = rows.slice(summaryStart).find((r) => r[0] === '총 충전');
  assert.equal(chargedRow[1], 65000);
  const diffRow = rows.slice(summaryStart).find((r) => r[0] === '정합성');
  assert.equal(diffRow[1], '확인(차액 0원)');
  const head = rows[0];
  assert.equal(head[0], '별무리 야시장 정산 리포트');
  assert.equal(rows[1][1], '2026-2학기 야시장');
  assert.equal(stamp(at.toISOString()), '2026-12-17 09:30');
  const paid = rows.slice(start + 250).find((r) => r[0] === '합계');
  assert.equal(paid[5], 249000, '취소 1건은 합계에서 뺀다');
});

test('개별 CSV — 고른 구역만 담는다', () => {
  const orders = fakeOrders(3);
  const charges = fakeCharges(2);
  const rows = kindRows('orders', { overview, orders, charges });
  assert.ok(sectionOf(rows, '[전체 주문 내역]') > 0);
  assert.equal(sectionOf(rows, '[정산 요약]'), -1);
  assert.equal(sectionOf(rows, '[전체 충전 내역]'), -1);

  const booths = kindRows('booths', { overview });
  assert.ok(sectionOf(booths, '[부스별 매출]') > 0);
  assert.ok(sectionOf(booths, '[메뉴별 판매]') > 0);
  assert.equal(sectionOf(booths, '[참여자 현황]'), -1);

  const ppl = kindRows('participants', { overview });
  assert.ok(sectionOf(ppl, '[참여자 현황]') > 0);
  assert.ok(sectionOf(ppl, '[구분·학년별 현황]') > 0);
});

test('파일 이름 — 시즌 이름의 위험한 글자를 바꾸고 날짜를 붙인다', () => {
  const name = fileName('report', '2026-2학기 야시장', new Date('2026-12-17T01:00:00Z'));
  assert.equal(name, '별무리-야시장-정산리포트-2026-2학기_야시장-20261217.csv');
  assert.ok(!/[/\\:*?"<>|]/.test(fileName('orders', 'a/b:c', new Date('2026-01-02T01:00:00Z'))));
});
