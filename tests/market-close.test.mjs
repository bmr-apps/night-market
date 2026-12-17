// 별무리 야시장 — 야시장 마감(부스 전체 일괄 마감/재개) 시험 (PGlite)
// · 마감은 장부를 건드리지 않고 부스 open 만 바꿔 POS 결제를 막아야 한다.
// · 재개하면 '마감 전에 열려 있던 부스'만 다시 열리고, 원래 닫아 둔 부스는 그대로여야 한다.
// · 관리자가 아니면 마감/재개를 부를 수 없어야 한다.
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

let db;
let partId;
let boothA;   // 마감 전에 열려 있던 부스
let boothB;   // 마감 전에 열려 있던 부스
let boothC;   // 마감 전에 이미 닫아 둔 부스
let menuA;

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

async function scalar(who, sql, params = []) {
  const { rows } = await as(who, sql, params);
  return Object.values(rows[0])[0];
}

async function expectError(who, name, args, needle) {
  await assert.rejects(
    async () => { await rpc(who, name, args); },
    (err) => {
      const text = `${err.message || ''} ${err.hint || ''}`;
      assert.ok(text.includes(needle), `‘${needle}’ 가 오류에 없습니다: ${text}`);
      return true;
    },
  );
}

const openFlags = () => as(DEV, 'select id, open from night_market.booths order by id')
  .then(({ rows }) => rows.map((r) => ({ id: Number(r.id), open: r.open })));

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

  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
    } catch (err) {
      throw new Error(`${file} 적용 실패: ${err.message}`);
    }
  }

  await rpc(DEV, 'claim_admin', ['개발자']);
  await rpc(DEV, 'save_staff', [OPERATOR.email, '운영교사', 'operator']);

  // 시트에서 불러온 기본 부스 10곳은 지운다(주문이 없으므로 지울 수 있다) — 시험은 부스 3곳으로 본다.
  for (const b of (await rpc(DEV, 'admin_overview')).booth_sales || []) {
    await rpc(DEV, 'delete_booth', [b.id]);
  }

  const part = await rpc(DEV, 'add_participant', ['김이삭', 10, 'student', null]);
  partId = part.participant.id;
  await rpc(DEV, 'process_charge', [partId, 30000, 'cash', '첫 충전']);

  boothA = (await rpc(DEV, 'save_booth', [null, '타코고집', null, 'yellow', true, null])).id;
  boothB = (await rpc(DEV, 'save_booth', [null, '분식왕', null, 'cyan', true, null])).id;
  boothC = (await rpc(DEV, 'save_booth', [null, '쉬는부스', null, 'green', false, null])).id;
  menuA = (await rpc(DEV, 'save_menu', [null, boothA, '타코야끼', 3000, false, null, null])).id;
  await rpc(DEV, 'process_payment', [boothA, partId, [{ menu_id: menuA, qty: 1 }], null]);
});

after(async () => {
  await db?.close();
});

test('야시장 마감 — 모든 부스가 닫히고 POS 결제가 서버에서 막힌다', async () => {
  const before = {
    charges: await scalar(DEV, 'select count(*)::int from night_market.charges'),
    orders: await scalar(DEV, 'select count(*)::int from night_market.orders'),
    people: await scalar(DEV, 'select count(*)::int from night_market.participants'),
    balance: await scalar(DEV, 'select sum(balance)::int from night_market.participants'),
  };

  const status = await rpc(DEV, 'admin_market_state');
  assert.equal(status.total, 3);
  assert.equal(status.open, 2);
  assert.equal(status.closed, 1);
  assert.equal(status.is_closed, false);

  const res = await rpc(DEV, 'admin_set_market_open', [false]);
  assert.equal(res.ok, true);
  assert.equal(res.changed, 2, '열려 있던 부스 2곳만 바뀐다');
  assert.equal(res.total, 3);
  assert.equal(res.open, 0);
  assert.equal(res.is_closed, true);

  const flags = await openFlags();
  assert.deepEqual(flags.map((f) => f.open), [false, false, false]);

  // 마감 시각이 남는다
  const after = await rpc(DEV, 'admin_market_state');
  assert.equal(after.is_closed, true);
  assert.ok(after.closed_at, '마감 시각이 기록되어야 한다');
  assert.equal(after.closed_by, '개발자');

  // 결제는 막힌다 (서버가 거절)
  await expectError(DEV, 'process_payment', [boothA, partId, [{ menu_id: menuA, qty: 1 }], null], '주문을 받지 않는 부스');

  // 장부는 그대로다
  assert.equal(await scalar(DEV, 'select count(*)::int from night_market.charges'), before.charges);
  assert.equal(await scalar(DEV, 'select count(*)::int from night_market.orders'), before.orders);
  assert.equal(await scalar(DEV, 'select count(*)::int from night_market.participants'), before.people);
  assert.equal(await scalar(DEV, 'select sum(balance)::int from night_market.participants'), before.balance);

  // 마감 중에도 관리 화면·통계는 그대로 열린다
  const overview = await rpc(DEV, 'admin_overview');
  assert.equal(overview.totals.charged, 30000);
  assert.equal(overview.booth_sales.every((b) => b.open === false), true);
});

test('영업 재개 — 마감 전에 열려 있던 부스만 다시 열린다', async () => {
  const res = await rpc(DEV, 'admin_set_market_open', [true]);
  assert.equal(res.ok, true);
  assert.equal(res.open, 2, '원래 열려 있던 2곳');
  assert.equal(res.closed, 1, '원래 닫아 둔 1곳은 그대로');
  assert.equal(res.is_closed, false);

  const flags = await openFlags();
  assert.equal(flags.find((f) => f.id === boothA).open, true);
  assert.equal(flags.find((f) => f.id === boothB).open, true);
  assert.equal(flags.find((f) => f.id === boothC).open, false);

  // 다시 결제할 수 있다
  const paid = await rpc(DEV, 'process_payment', [boothA, partId, [{ menu_id: menuA, qty: 1 }], null]);
  assert.equal(paid.total, 3000);

  const state = await rpc(DEV, 'admin_market_state');
  assert.equal(state.is_closed, false);
  assert.equal(state.closed_at, null, '마감 기록은 지워진다');
});

test('마감 기록이 없을 때 재개는 모두 열기로 동작한다', async () => {
  await rpc(DEV, 'save_booth', [boothA, '타코고집', null, 'yellow', false, null]);
  await rpc(DEV, 'save_booth', [boothB, '분식왕', null, 'cyan', false, null]);
  assert.equal((await openFlags()).every((f) => f.open), false);
  const res = await rpc(DEV, 'admin_set_market_open', [true]);
  assert.equal(res.open, 3, '부스 3곳이 모두 열린다');
});

test('마감·재개는 관리자만 할 수 있다', async () => {
  await expectError(OPERATOR, 'admin_set_market_open', [false], '관리자만');
  await expectError(OPERATOR, 'admin_market_state', [], '관리자만');
});

test('부스가 하나도 없는 시즌은 마감으로 보지 않는다', async () => {
  // 새 시즌(빈 장부)을 열고 확인 — 부스 0곳이면 is_closed 는 false (엉뚱한 '마감' 표시 방지)
  await rpc(DEV, 'admin_create_season', ['시험용 빈 시즌', true, false, false]);
  const st = await rpc(DEV, 'admin_market_state');
  assert.equal(st.total, 0);
  assert.equal(st.is_closed, false);
});
