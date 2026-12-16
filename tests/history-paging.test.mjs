// 별무리 야시장 — 주문·충전 내역 '더 보기'(offset) 시험 (PGlite)
// · 15건이 넘어가면 최근 목록이 거기서 끊기던 문제를 고친 뒤, 페이지를 이어 붙이면
//   빠지거나 겹치는 주문 없이 모든 주문에 닿는지 확인한다.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');

const DEV = { uid: '11111111-1111-4111-8111-111111111111', email: 'dev@bmrschool.org' };
const OPERATOR = { uid: '22222222-2222-4222-8222-222222222222', email: 'op@bmrschool.org' };
const BOOTHSTAFF = { uid: '55555555-5555-4555-8555-555555555555', email: 'booth@bmrschool.org' };

let db;
let boothId;
let season1;
let orderIds;
let chargeIds;

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

async function as(who, sql, params = []) {
  const claims = who ? JSON.stringify({ sub: who.uid, email: who.email }) : '';
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  return db.query(sql, params);
}

async function rpc(who, name, args = []) {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await as(who, `select night_market.${name}(${placeholders}) as r`, args);
  return json(rows[0].r);
}

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema if not exists night_market;
    create schema if not exists bmr;

    create or replace function bmr.claims() returns jsonb language plpgsql stable as $$
    declare c text;
    begin
      c := current_setting('request.jwt.claims', true);
      if c is null or btrim(c) = '' then return '{}'::jsonb; end if;
      return c::jsonb;
    end $$;

    create or replace function bmr.uid() returns uuid language sql stable as $$
      select nullif(bmr.claims() ->> 'sub', '')::uuid
    $$;

    create or replace function bmr.email() returns text language sql stable as $$
      select nullif(lower(btrim(coalesce(bmr.claims() ->> 'email', ''))), '')
    $$;

    create or replace function bmr.is_admin() returns boolean language sql stable as $$ select false $$;
    create or replace function bmr.is_staff() returns boolean language sql stable as $$ select false $$;
  `);

  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
    } catch (err) {
      throw new Error(`${file} 적용 실패: ${err.message}`);
    }
  }

  await rpc(DEV, 'claim_admin', ['개발자']);
  await rpc(DEV, 'save_staff', [OPERATOR.email, '운영교사', 'operator']);
  const part = await rpc(DEV, 'add_participant', ['김이삭', 10, 'student', null]);
  const booth = await rpc(DEV, 'save_booth', [null, '타코고집', null, 'yellow', true, null]);
  boothId = booth.id;
  const menu = await rpc(DEV, 'save_menu', [null, booth.id, '타코야끼', 3000, false, null, null]);
  await rpc(DEV, 'save_booth_staff', [booth.id, BOOTHSTAFF.email, '부스담당']);
  season1 = (await rpc(DEV, 'admin_list_seasons')).active_season_id;

  // 충전 25건 + 결제 40건
  await rpc(DEV, 'process_charge', [part.participant.id, 200000, 'cash', '첫 충전']);
  for (let i = 0; i < 24; i += 1) await rpc(DEV, 'process_charge', [part.participant.id, 1000, 'cash', null]);
  for (let i = 0; i < 40; i += 1) {
    await rpc(DEV, 'process_payment', [booth.id, part.participant.id, [{ menu_id: menu.id, qty: 1 }], null]);
  }

  // 같은 시각에 여러 건이 몰려도 순서가 흔들리지 않는지 보려고 시각을 모두 같게 만든다.
  await as(DEV, "update night_market.orders set created_at = '2026-12-16 10:00:00+00'");
  await as(DEV, "update night_market.charges set created_at = '2026-12-16 10:00:00+00'");

  orderIds = (await as(DEV, 'select id from night_market.orders order by id desc')).rows.map((r) => Number(r.id));
  chargeIds = (await as(DEV, 'select id from night_market.charges order by id desc')).rows.map((r) => Number(r.id));
  assert.equal(orderIds.length, 40);
  assert.equal(chargeIds.length, 25);
});

after(async () => {
  await db?.close();
});

test('주문 내역 — offset 으로 이어 붙이면 40건을 빠짐없이·겹침 없이 본다', async () => {
  const p1 = await rpc(DEV, 'recent_orders', [boothId, 15, 0]);
  const p2 = await rpc(DEV, 'recent_orders', [boothId, 15, 15]);
  const p3 = await rpc(DEV, 'recent_orders', [boothId, 15, 30]);
  const p4 = await rpc(DEV, 'recent_orders', [boothId, 15, 45]);
  assert.equal(p1.length, 15);
  assert.equal(p2.length, 15);
  assert.equal(p3.length, 10);
  assert.equal(p4.length, 0);
  const got = [...p1, ...p2, ...p3].map((o) => Number(o.id));
  assert.deepEqual(got, orderIds, '모든 주문이 순서대로 한 번씩 나와야 한다.');
  assert.equal(new Set(got).size, 40);
  // 맨 처음 주문도 품목이 함께 온다
  assert.ok(p3[p3.length - 1].items.length >= 1);
});

test('주문 내역 — 예전 화면(인자 2개·기본값)도 그대로 동작한다', async () => {
  const old = await rpc(DEV, 'recent_orders', [boothId, 15]);
  assert.equal(old.length, 15);
  assert.deepEqual(old.map((o) => Number(o.id)), orderIds.slice(0, 15));
  const def = await rpc(DEV, 'recent_orders', [boothId]);
  assert.equal(def.length, 20, '기본 20건');
  const adminAll = await rpc(DEV, 'recent_orders', [null, 30]);
  assert.equal(adminAll.length, 30);
});

test('충전 내역 — offset 으로 이어 붙이면 25건을 비어짐 없이 본다', async () => {
  const c1 = await rpc(DEV, 'recent_charges', [15, 0]);
  const c2 = await rpc(DEV, 'recent_charges', [15, 15]);
  const c3 = await rpc(DEV, 'recent_charges', [15, 30]);
  assert.equal(c1.length, 15);
  assert.equal(c2.length, 10);
  assert.equal(c3.length, 0);
  const got = [...c1, ...c2].map((c) => Number(c.id));
  assert.deepEqual(got, chargeIds);
  const old = await rpc(DEV, 'recent_charges', [15]);
  assert.equal(old.length, 15);
});

test('권한 — 부스 담당은 자기 부스 주문만 이어 보고, 전체 주문은 관리자만 본다', async () => {
  const mine = await rpc(BOOTHSTAFF, 'recent_orders', [boothId, 15, 15]);
  assert.equal(mine.length, 15, '자기 부스 주문은 offset 으로도 볼 수 있다.');
  await assert.rejects(async () => rpc(BOOTHSTAFF, 'recent_orders', [null, 15, 0]), /권한이 없습니다/);
  await assert.rejects(async () => rpc(OPERATOR, 'recent_orders', [null, 15, 15]), /권한이 없습니다/);
});

test('지난 시즌 내역 — 관리자는 이어 볼 수 있고 다른 사람은 막힌다', async () => {
  await rpc(DEV, 'admin_create_season', ['2027-1학기 야시장', false, false, false]);
  const before = await rpc(DEV, 'recent_orders', [boothId, 15, 0]);
  assert.equal(before.length, 0, '새 시즌에는 주문이 없다.');

  const oldOrders = await rpc(DEV, 'recent_orders', [null, 15, 15, season1]);
  assert.equal(oldOrders.length, 15, '관리자는 지난 시즌 주문을 이어 볼 수 있다.');
  assert.equal(Number(oldOrders[0].id), orderIds[15]);
  const oldCharges = await rpc(DEV, 'recent_charges', [15, 15, season1]);
  assert.equal(oldCharges.length, 10, '관리자는 지난 시즌 충전을 이어 볼 수 있다.');

  await assert.rejects(async () => rpc(BOOTHSTAFF, 'recent_orders', [boothId, 15, 0, season1]), /지난 시즌의 주문은 관리자만/);
  await assert.rejects(async () => rpc(OPERATOR, 'recent_charges', [15, 0, season1]), /지난 시즌의 충전은 관리자만/);
});

test('실행 권한 — 화면용만 로그인 사용자에게 열려 있고 내부 도우미는 닫혀 있다', async () => {
  const can = async (role, sig) => {
    const { rows } = await as(DEV, 'select has_function_privilege($1, $2, $3) as x', [role, sig, 'EXECUTE']);
    return rows[0].x;
  };
  const orders = 'night_market.recent_orders(bigint,integer,integer,bigint)';
  const charges = 'night_market.recent_charges(integer,integer,bigint)';
  const ordersOf = 'night_market.recent_orders_of(bigint,bigint,integer,integer)';
  const chargesOf = 'night_market.recent_charges_of(bigint,integer,integer)';
  assert.equal(await can('authenticated', orders), true);
  assert.equal(await can('authenticated', charges), true);
  assert.equal(await can('anon', orders), false);
  assert.equal(await can('anon', charges), false);
  assert.equal(await can('authenticated', ordersOf), false);
  assert.equal(await can('authenticated', chargesOf), false);
});
