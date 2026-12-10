// 별무리 야시장 — 부스 담당자(학생)의 메뉴 관리 권한 시험 (PGlite)
// · 담당자는 **자기 부스** 메뉴만 추가·수정·품절·사진·삭제할 수 있어야 한다.
// · 다른 부스 메뉴는 어떤 인자 조합으로도 막혀야 한다.
// · 관리자는 어느 부스든 지울 수 있고, 지난 시즌은 누구도 고칠 수 없다.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');

const ADMIN = { uid: '44444444-4444-4444-8444-444444444444', email: 'admin@bmrschool.org' };
const OP = { uid: '22222222-2222-4222-8222-222222222222', email: 'booth1@bmrschool.org' };
const OP2 = { uid: '77777777-7777-4777-8777-777777777777', email: 'booth2@bmrschool.org' };
const STUDENT = { uid: '33333333-3333-4333-8333-333333333333', email: 'student@bmrschool.org' };

let db;
let boothA;
let boothB;

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

async function as(who, sql, params = []) {
  const claims = who ? JSON.stringify({ sub: who.uid, email: who.email }) : '';
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims]);
  return db.query(sql, params);
}

async function rpc(who, name, ...args) {
  const params = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  const placeholders = params.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await as(who, `select night_market.${name}(${placeholders}) as r`, params);
  return json(rows[0].r);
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

async function scalar(who, sql, params = []) {
  const { rows } = await as(who, sql, params);
  return Object.values(rows[0])[0];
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
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8');
    try {
      await db.exec(sql);
    } catch (err) {
      throw new Error(`${file} 적용 실패: ${err.message}`);
    }
  }

  // 앱 관리자 한 명 + 부스 두 곳 + 부스 담당자(계정 연결 / 이메일만) + 권한 없는 학생
  await db.query(
    `insert into night_market.staff_members (email, name, role, user_id) values ($1, '앱관리자', 'admin', $2)`,
    [ADMIN.email, ADMIN.uid],
  );
  boothA = await rpc(ADMIN, 'save_booth', [null, '시험부스A', '담당자 있음', 'cyan', true, null]);
  boothB = await rpc(ADMIN, 'save_booth', [null, '시험부스B', '남의 부스', 'yellow', true, null]);
  await db.query(
    `insert into night_market.booth_staff (season_id, booth_id, email, name, user_id)
     values (night_market.active_season_id(), $1, $2, '담당A', $3)`,
    [boothA.id, OP.email, OP.uid],
  );
  await db.query(
    `insert into night_market.booth_staff (season_id, booth_id, email, name)
     values (night_market.active_season_id(), $1, $2, '담당B')`,
    [boothB.id, OP2.email],
  );
});

after(async () => {
  await db?.close();
});

test('부스 담당자 — 자기 부스 메뉴를 추가·수정·품절·사진·삭제할 수 있다', async () => {
  assert.equal(await scalar(OP, 'select night_market.is_operator($1)', [boothA.id]), true);

  // 추가
  const menu = await rpc(OP, 'save_menu', [null, boothA.id, '담당자메뉴', 2000, false, null, null]);
  assert.ok(menu.id, '담당자가 자기 부스에 메뉴를 넣습니다.');
  assert.equal(menu.booth_id, boothA.id);

  // 수정(이름·가격)
  const edited = await rpc(OP, 'save_menu', [menu.id, boothA.id, '담당자메뉴(고침)', 2500, false, null, null]);
  assert.equal(edited.name, '담당자메뉴(고침)');
  assert.equal(edited.price, 2500);

  // 품절
  const sold = await rpc(OP, 'set_sold_out', [menu.id, true]);
  assert.equal(sold.sold_out, true);

  // 사진 (저장 · 읽기 · 지우기)
  const img = await rpc(OP, 'save_menu_image', [menu.id, 'A'.repeat(64), 'image/webp', 10, 10]);
  assert.equal(img.ok, true);
  assert.equal(await scalar(OP, 'select has_image from night_market.menus where id = $1', [menu.id]), true);
  await rpc(OP, 'clear_menu_image', [menu.id]);
  assert.equal(await scalar(OP, 'select has_image from night_market.menus where id = $1', [menu.id]), false);

  // 삭제 — 예전에는 관리자만 가능했다
  const del = await rpc(OP, 'delete_menu', [menu.id]);
  assert.equal(del.ok, true);
  assert.equal(del.booth_id, boothA.id);
  assert.equal(await scalar(OP, 'select count(*)::int from night_market.menus where id = $1', [menu.id]), 0);
});

test('부스 담당자 — 다른 부스 메뉴는 추가·수정·삭제·사진 모두 막힌다', async () => {
  const other = await rpc(ADMIN, 'save_menu', [null, boothB.id, '남의부스메뉴', 3000, false, null, null]);
  const mine = await rpc(OP, 'save_menu', [null, boothA.id, '내부스메뉴', 1000, false, null, null]);

  // 추가: p_booth_id 를 남의 부스로
  await expectError(OP, 'save_menu', [null, boothB.id, '침입메뉴', 1000, false, null, null], '이 부스의 메뉴를 고칠 권한이 없습니다');
  assert.equal(await scalar(OP, "select count(*)::int from night_market.menus where name = '침입메뉴'"), 0);

  // 수정: p_id 를 남의 메뉴로 (p_booth_id 를 내 부스로 속여도 p_id 쪽 부스로 권한을 본다)
  await expectError(OP, 'save_menu', [other.id, boothA.id, '이름바꾸기', 9999, false, null, null], '이 부스의 메뉴를 고칠 권한이 없습니다');
  assert.equal(await scalar(OP, 'select name from night_market.menus where id = $1', [other.id]), '남의부스메뉴');
  assert.equal(await scalar(OP, 'select price from night_market.menus where id = $1', [other.id]), 3000);

  // 품절
  await expectError(OP, 'set_sold_out', [other.id, true], '이 부스의 메뉴를 고칠 권한이 없습니다');

  // 사진
  await expectError(OP, 'save_menu_image', [other.id, 'A'.repeat(64), 'image/webp', 10, 10], '이 부스의 메뉴 사진을 바꿀 권한이 없습니다');
  await expectError(OP, 'clear_menu_image', [other.id], '이 부스의 메뉴 사진을 바꿀 권한이 없습니다');

  // 삭제
  await expectError(OP, 'delete_menu', [other.id], '이 부스의 메뉴를 지울 권한이 없습니다');
  assert.equal(await scalar(OP, 'select count(*)::int from night_market.menus where id = $1', [other.id]), 1);

  // 내 메뉴는 그대로 있다(위 시험들이 내 부스에 영향을 주지 않았다)
  assert.equal(await scalar(OP, 'select count(*)::int from night_market.menus where id = $1', [mine.id]), 1);
});

test('부스 담당자 — 이메일만 등록된 담당자도 로그인하면 자기 부스 메뉴를 지울 수 있다', async () => {
  const menu = await rpc(ADMIN, 'save_menu', [null, boothB.id, '이메일담당메뉴', 4000, false, null, null]);
  // 아직 계정이 붙기 전: 이메일로만 담당자임을 알아본다
  assert.equal(await scalar(OP2, 'select night_market.is_operator($1)', [boothB.id]), true);
  const bound = await rpc(OP2, 'bind_my_account');
  assert.ok(bound.booths >= 1, '로그인하면 담당 부스가 계정에 이어집니다.');
  const del = await rpc(OP2, 'delete_menu', [menu.id]);
  assert.equal(del.ok, true);

  // 다른 부스(담당 아님)는 여전히 막힌다
  const aMenu = await rpc(ADMIN, 'save_menu', [null, boothA.id, 'A부스메뉴', 1000, false, null, null]);
  await expectError(OP2, 'delete_menu', [aMenu.id], '이 부스의 메뉴를 지울 권한이 없습니다');
});

test('권한 없는 사람(부스 담당 아님)은 메뉴를 고칠 수 없다', async () => {
  const menu = await rpc(ADMIN, 'save_menu', [null, boothA.id, '보호된메뉴', 1000, false, null, null]);
  await expectError(STUDENT, 'save_menu', [null, boothA.id, '몰래메뉴', 1000, false, null, null], '이 부스의 메뉴를 고칠 권한이 없습니다');
  await expectError(STUDENT, 'save_menu', [menu.id, boothA.id, '몰래고침', 1000, false, null, null], '이 부스의 메뉴를 고칠 권한이 없습니다');
  await expectError(STUDENT, 'delete_menu', [menu.id], '이 부스의 메뉴를 지울 권한이 없습니다');
  await expectError(null, 'delete_menu', [menu.id], '이 부스의 메뉴를 지울 권한이 없습니다');
  assert.equal(await scalar(ADMIN, 'select count(*)::int from night_market.menus where id = $1', [menu.id]), 1);
});

test('관리자는 어느 부스 메뉴든 지울 수 있다', async () => {
  const menu = await rpc(ADMIN, 'save_menu', [null, boothB.id, '관리자지움', 1000, false, null, null]);
  const del = await rpc(ADMIN, 'delete_menu', [menu.id]);
  assert.equal(del.ok, true);
  assert.equal(del.name, '관리자지움');
});

test('주문 기록이 있는 메뉴 — 메뉴는 지워지고 주문 합계는 그대로 남는다', async () => {
  const menu = await rpc(ADMIN, 'save_menu', [null, boothA.id, '주문된메뉴', 2500, false, null, null]);
  const part = await rpc(ADMIN, 'add_participant', ['산사람', 10, 'student', 'buyer@bmrschool.org']);
  await rpc(ADMIN, 'process_charge', [part.participant.id, 10000, 'cash', null]);
  const paid = await rpc(ADMIN, 'process_payment', [boothA.id, part.participant.id, [{ menu_id: menu.id, qty: 2 }], null]);
  assert.equal(paid.total, 5000);

  const del = await rpc(ADMIN, 'delete_menu', [menu.id]);
  assert.equal(del.ok, true);
  const order = await scalar(ADMIN, 'select total from night_market.orders where id = $1', [paid.order_id]);
  assert.equal(order, 5000, '지난 주문 합계는 그대로입니다.');
  const item = await as(ADMIN, 'select menu_id, menu_name, line_total from night_market.order_items where order_id = $1', [paid.order_id]);
  assert.equal(item.rows[0].menu_id, null, '주문 줄의 메뉴 연결만 끊깁니다.');
  assert.equal(item.rows[0].menu_name, '주문된메뉴');
  assert.equal(item.rows[0].line_total, 5000);
});

test('없는 메뉴를 지우면 한국어로 안내한다', async () => {
  await expectError(ADMIN, 'delete_menu', [999999], '메뉴를 찾을 수 없습니다');
  await expectError(OP, 'delete_menu', [999999], '메뉴를 찾을 수 없습니다');
});

test('보관된 시즌의 메뉴는 담당자도 관리자도 지울 수 없다', async () => {
  const oldMenu = await rpc(ADMIN, 'save_menu', [null, boothA.id, '지난시즌메뉴', 1000, false, null, null]);
  const created = await rpc(ADMIN, 'admin_create_season', ['다음 시즌', true, true, true]);
  assert.equal(created.ok, true);
  assert.equal(await scalar(ADMIN, 'select count(*)::int from night_market.seasons where is_active'), 1, '열린 시즌은 하나뿐입니다.');

  await expectError(ADMIN, 'delete_menu', [oldMenu.id], '보관된 시즌은 읽기 전용입니다');
  await expectError(OP, 'delete_menu', [oldMenu.id], '보관된 시즌은 읽기 전용입니다');
  assert.equal(await scalar(ADMIN, 'select count(*)::int from night_market.menus where id = $1', [oldMenu.id]), 1);
});
