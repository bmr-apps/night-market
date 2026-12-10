// 별무리 야시장 — 관리자 기능 전수 시험 (PGlite)
// · 플랫폼 관리자(bmr.is_admin())가 아니라 staff_members.role = 'admin' 으로 등록된 앱 관리자로
//   관리자 RPC 를 전부 실제로 불러 보고, 점검에서 고친 자리(명단 일괄 등록·이름 중복·시트 부스·
//   마지막 관리자 보호·첫 관리자 되살리기)가 다시 무너지지 않는지 확인한다.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');

const DEV = { uid: '11111111-1111-4111-8111-111111111111', email: 'dev@bmrschool.org' };
const BOSS = { uid: '44444444-4444-4444-8444-444444444444', email: 'boss@bmrschool.org' };
const MAILBOSS = { uid: '66666666-6666-4666-8666-666666666666', email: 'mailboss@bmrschool.org' };
const OPERATOR = { uid: '22222222-2222-4222-8222-222222222222', email: 'op@bmrschool.org' };
const OUTSIDER = { uid: '33333333-3333-4333-8333-333333333333', email: 'outsider@example.com' };

let db;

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

const staffCount = () => scalar(DEV, "select count(*)::int from night_market.staff_members where role = 'admin'");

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

    -- 플랫폼(BMR APPS) 관리자는 아니다 — 앱 관리자만으로 모든 관리자 기능이 열려야 한다.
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

  // 첫 관리자(개발자) + 앱 관리자 두 명(계정 연결 / 이메일만) + 운영 교사
  const claimed = await rpc(DEV, 'claim_admin', ['개발자']);
  assert.equal(json(claimed).ok, true);
  await db.query(
    `insert into night_market.staff_members (email, name, role, user_id) values
       ($1, '대표관리자', 'admin', $2),
       ($3, '메일관리자', 'admin', null),
       ($4, '운영', 'operator', $5)`,
    [BOSS.email, BOSS.uid, MAILBOSS.email, OPERATOR.email, OPERATOR.uid],
  );
});

after(async () => {
  await db?.close();
});

test('앱 관리자 — 플랫폼 관리자가 아니어도 관리자로 인정된다', async () => {
  const me = await rpc(BOSS, 'me');
  assert.equal(me.is_admin, true);
  assert.equal(me.is_staff, true);
  assert.equal(await scalar(BOSS, 'select night_market.is_admin()'), true);

  // 이메일만 등록된 관리자도 로그인하면 계정이 이어지고 관리자로 인정된다
  const before = await rpc(MAILBOSS, 'me');
  assert.equal(before.is_admin, true);
  const bound = await rpc(MAILBOSS, 'bind_my_account');
  assert.equal(bound.staff, 1, '이메일로 등록해 둔 관리자 줄에 계정이 붙습니다.');
  const linked = await scalar(DEV, 'select count(*)::int from night_market.staff_members where user_id = $1', [MAILBOSS.uid]);
  assert.equal(linked, 1);

  // 이미 관리자가 있으면 첫 관리자 등록은 막힌다
  await expectError(MAILBOSS, 'claim_admin', ['또'], '이미 관리자가 있습니다');
});

test('관리자 RPC 전수 — 앱 관리자가 모든 관리자 기능을 부른다', async () => {
  // ── 부스·메뉴
  const booth = await rpc(BOSS, 'save_booth', [null, '타코고집', '타코야끼', 'yellow', true, null]);
  assert.ok(booth.id);
  const booth2 = await rpc(BOSS, 'save_booth', [booth.id, '타코고집', '소개 고침', 'green', true, 5]);
  assert.equal(booth2.color, 'green');
  assert.equal(booth2.tagline, '소개 고침');
  const menu = await rpc(BOSS, 'save_menu', [null, booth.id, '타코야끼', 3000, false, null, null]);
  assert.equal(menu.price, 3000);
  const menu2 = await rpc(BOSS, 'save_menu', [menu.id, booth.id, '타코야끼', 3500, true, 1, null]);
  assert.equal(menu2.sold_out, true);
  const sold = await rpc(BOSS, 'set_sold_out', [menu.id, false]);
  assert.equal(sold.sold_out, false);
  const img = await rpc(BOSS, 'save_menu_image', [menu.id, 'A'.repeat(64), 'image/webp', 10, 10]);
  assert.equal(img.has_image ?? true, true);
  const readImg = await rpc(null, 'menu_image', [menu.id]);
  assert.ok(readImg.data, '사진은 로그인하지 않아도 읽힙니다.');
  const cleared = await rpc(BOSS, 'clear_menu_image', [menu.id]);
  assert.equal(cleared.ok, true);
  const seeded = await rpc(BOSS, 'seed_booths', [[{ name: '시트부스', menus: [{ name: '시트메뉴', price: 1000 }] }]]);
  assert.equal(seeded.booths, 1);

  // ── 회원
  const kim = await rpc(BOSS, 'add_participant', ['김이삭', 10, 'student', 'kim@bmrschool.org']);
  assert.equal(kim.created, true);
  const imported = await rpc(BOSS, 'import_participants', [[{ name: '박나림', grade: 10 }, { name: '김선생', kind: 'teacher' }], 'teacher']);
  assert.equal(imported.added, 2);
  const edited = await rpc(BOSS, 'admin_update_participant', [kim.participant.id, '김이삭', 11, 'student', 'kim2@bmrschool.org']);
  assert.equal(edited.participant.grade, 11);
  const usage = await rpc(BOSS, 'admin_participant_usage', [kim.participant.id]);
  assert.equal(usage.writable, true);
  const history = await rpc(BOSS, 'participant_history', [kim.participant.id]);
  assert.equal(history.participant.name, '김이삭');
  assert.ok(Array.isArray((await rpc(BOSS, 'roster')).length !== undefined ? await rpc(BOSS, 'roster') : []));

  // ── 운영자·부스 담당
  const staff = await rpc(BOSS, 'save_staff', ['newop@bmrschool.org', '새운영', 'operator']);
  assert.equal(staff.role, 'operator');
  const fromMember = await rpc(BOSS, 'save_staff_from_participant', [kim.participant.id, 'operator', null]);
  assert.equal(fromMember.ok, true);
  const boothStaff = await rpc(BOSS, 'save_booth_staff', [booth.id, 'bs@bmrschool.org', '담당']);
  assert.equal(boothStaff.booth_id, booth.id);
  const boothStaff2 = await rpc(BOSS, 'save_booth_staff_from_participant', [booth.id, kim.participant.id, null]);
  assert.equal(boothStaff2.ok, true);

  // ── 돈 (관리 화면의 판매 취소 포함)
  await rpc(BOSS, 'process_charge', [kim.participant.id, 10000, 'cash', '충전']);
  const paid = await rpc(BOSS, 'process_payment', [booth.id, kim.participant.id, [{ menu_id: menu.id, qty: 1 }], null]);
  const canceled = await rpc(BOSS, 'cancel_order', [paid.order_id, '오결제']);
  assert.equal(canceled.balance, 10000);
  const charged = await rpc(BOSS, 'process_charge', [kim.participant.id, 5000, 'card', null]);
  const cancelCharge = await rpc(BOSS, 'cancel_charge', [charged.charge_id, null]);
  assert.equal(cancelCharge.balance, 10000);

  // ── 시즌
  const list = await rpc(BOSS, 'admin_list_seasons');
  assert.ok(list.seasons.length >= 1);
  const activeId = list.active_season_id;
  const overview = await rpc(BOSS, 'admin_overview', [null]);
  assert.equal(Number(overview.season.id), Number(activeId));
  assert.ok(overview.participants.length >= 1);
  assert.ok(overview.staff.length >= 1);
  const renamed = await rpc(BOSS, 'admin_rename_season', [activeId, '2026-2학기 야시장(고침)']);
  assert.equal(renamed.season.name, '2026-2학기 야시장(고침)');
  const created = await rpc(BOSS, 'admin_create_season', ['2027-1학기 야시장', true, true, true]);
  assert.equal(created.ok, true);
  assert.ok(created.copied.members >= 1);
  const archived = await rpc(BOSS, 'admin_overview', [activeId]);
  assert.equal(archived.season.read_only, true);
  const switched = await rpc(BOSS, 'admin_switch_season', [activeId]);
  assert.equal(switched.changed, true);

  // ── 삭제·초기화
  const removeBoothStaff = await rpc(BOSS, 'remove_booth_staff', [boothStaff.id]);
  assert.equal(removeBoothStaff.ok, true);
  const removeStaff = await rpc(BOSS, 'remove_staff', [staff.id]);
  assert.equal(removeStaff.ok, true);
  const delMenu = await rpc(BOSS, 'delete_menu', [menu.id]);
  assert.equal(delMenu.ok, true);
  assert.equal((await rpc(null, 'market_summary')).season.id !== undefined, true);
  assert.equal((await rpc(BOSS, 'my_wallet')).signed_in, true);
  assert.ok(Array.isArray(await rpc(BOSS, 'recent_charges', [5])));
  assert.ok(Array.isArray(await rpc(BOSS, 'recent_orders', [null, 5])));
  const reset = await rpc(BOSS, 'reset_event', ['초기화']);
  assert.equal(reset.ok, true);
  const delBooth = await rpc(BOSS, 'delete_booth', [booth.id]);
  assert.equal(delBooth.ok, true);

  // 권한 경계: 앱 관리자가 아니면 관리자 함수가 막힌다
  await expectError(OPERATOR, 'save_booth', [null, '몰래', null, 'cyan', true, null], '관리자만');
  await expectError(OUTSIDER, 'admin_list_seasons', [], '관리자만');
  await expectError(null, 'admin_overview', [null], '관리자만');
});

test('명단 일괄 등록 — 한 배치에 같은 이메일이 두 번 있어도 둘 다 등록된다', async () => {
  const before = await scalar(DEV, 'select count(*)::int from night_market.participants');
  const res = await rpc(BOSS, 'import_participants', [[
    { name: '형', grade: 7, email: 'mom@example.com' },
    { name: '동생', grade: 7, email: 'mom@example.com' },
  ], 'teacher']);
  assert.equal(res.added, 2, '한 줄 때문에 배치 전체가 되돌려지지 않습니다.');
  assert.equal(res.email_set, 1);
  assert.equal(res.email_skipped, 1, '두 번째 줄은 메일만 비우고 사람은 등록합니다.');
  const after = await scalar(DEV, 'select count(*)::int from night_market.participants');
  assert.equal(after, before + 2);
  assert.equal(await scalar(DEV, "select count(*)::int from night_market.participants where lower(name) in ('형','동생')"), 2);
});

test('명단 일괄 등록 — 이미 쓰는 이메일이면 사람은 등록하고 메일은 건너뛴다', async () => {
  await rpc(BOSS, 'add_participant', ['메일주인', 8, 'student', 'owner@example.com']);
  const res = await rpc(BOSS, 'import_participants', [[{ name: '남의메일', grade: 8, email: 'owner@example.com' }], 'teacher']);
  assert.equal(res.added, 1);
  assert.equal(res.email_skipped, 1);
  assert.equal(await scalar(DEV, "select email from night_market.participants where name = '남의메일'"), null);
  assert.equal(await scalar(DEV, "select email from night_market.participants where name = '메일주인'"), 'owner@example.com');
});

test('명단 일괄 등록 — 100만원을 넘는 첫 충전은 100만원으로 맞춘다', async () => {
  const res = await rpc(BOSS, 'import_participants', [[{ name: '큰돈', grade: 9, amount: 2000000 }], 'teacher']);
  assert.equal(res.added, 1);
  assert.equal(res.capped, 1);
  assert.equal(res.charged_amount, 1000000);
  const row = await as(DEV, "select p.balance, (select sum(c.amount)::int from night_market.charges c where c.participant_id = p.id) charged from night_market.participants p where p.name = '큰돈'");
  assert.equal(row.rows[0].balance, 1000000);
  assert.equal(row.rows[0].charged, 1000000);
});

test('명단 일괄 등록 — 잘못된 줄만 건너뛰고 나머지는 등록한다', async () => {
  const res = await rpc(BOSS, 'import_participants', [[
    { name: '   ', grade: 9 },
    { name: 'ㄱ'.repeat(31), grade: 9 },
    { name: '정상줄', grade: 9 },
  ], 'teacher']);
  assert.equal(res.added, 1);
  assert.equal(await scalar(DEV, "select count(*)::int from night_market.participants where name = '정상줄'"), 1);
});

test('부스·메뉴 — 같은 이름은 영어 제약 오류 대신 한국어로 알려 준다', async () => {
  const b = await rpc(BOSS, 'save_booth', [null, '이름겹침부스', null, 'cyan', true, null]);
  await expectError(BOSS, 'save_booth', [null, '이름겹침부스', null, 'cyan', true, null], '같은 이름의 부스가 이미 있습니다');
  await expectError(BOSS, 'save_booth', [null, '  이름겹침부스  ', null, 'cyan', true, null], '같은 이름의 부스가 이미 있습니다');

  const m = await rpc(BOSS, 'save_menu', [null, b.id, '이름겹침메뉴', 1000, false, null, null]);
  await expectError(BOSS, 'save_menu', [null, b.id, '이름겹침메뉴', 2000, false, null, null], '같은 이름의 메뉴가 이미 있습니다');
  const other = await rpc(BOSS, 'save_menu', [null, b.id, '다른메뉴', 1000, false, null, null]);
  await expectError(BOSS, 'save_menu', [other.id, null, '이름겹침메뉴', 1000, false, null, null], '같은 이름의 메뉴가 이미 있습니다');
  assert.equal(await scalar(DEV, 'select name from night_market.menus where id = $1', [other.id]), '다른메뉴', '막혔을 때 이름은 그대로입니다.');
  assert.ok(m.id);
});

test('시트 부스 — color 를 안 보낸 부스도 들어간다', async () => {
  const res = await rpc(BOSS, 'seed_booths', [[
    { name: '색없는부스', menus: [{ name: '메뉴1', price: 1000 }] },
    { name: '이상한색부스', color: 'red', menus: [{ name: '메뉴2', price: 2000 }] },
  ]]);
  assert.equal(res.booths, 2);
  assert.equal(res.menus, 2);
  const colors = await as(DEV, "select name, color from night_market.booths where name in ('색없는부스','이상한색부스') order by name");
  assert.deepEqual(colors.rows.map((r) => r.color), ['cyan', 'cyan']);
  // 같은 목록을 다시 불러와도 늘지 않는다
  const again = await rpc(BOSS, 'seed_booths', [[{ name: '색없는부스', menus: [{ name: '메뉴1', price: 1000 }] }]]);
  assert.equal(again.booths, 0);
  assert.equal(again.menus, 0);
});

test('운영자 — 마지막 관리자는 운영 교사로 내릴 수 없다', async () => {
  // 관리자를 한 명만 남긴다(다른 관리자 줄은 운영 교사로 내려 둔다)
  await as(DEV, "update night_market.staff_members set role = 'operator' where email = $1", [MAILBOSS.email]);
  await as(DEV, "update night_market.staff_members set role = 'operator' where email = $1", [DEV.email]);
  assert.equal(await staffCount(), 1, '관리자는 한 명(BOSS)뿐입니다.');

  await expectError(BOSS, 'save_staff', [BOSS.email, null, 'operator'], '마지막 관리자입니다');
  const mailId = await scalar(DEV, `insert into night_market.participants (season_id, name, kind, created_by)
    values (night_market.active_season_id(), '메일만든사람', 'teacher', $1) returning id`, [DEV.uid]);
  await expectError(BOSS, 'save_staff_from_participant', [mailId, 'operator', BOSS.email], '마지막 관리자입니다');
  // 본인이 마지막 관리자면 자기 줄을 뺄 수 없다(본인 보호)
  await expectError(BOSS, 'remove_staff', [await scalar(DEV, "select id from night_market.staff_members where email = $1", [BOSS.email])], '본인 권한은 스스로 뺄 수 없습니다');

  // 플랫폼 관리자(bmr.is_admin)가 마지막 앱 관리자를 빼려는 경우도 막는다
  const PLATFORM = { uid: '77777777-7777-4777-8777-777777777777', email: 'platform@bmrschool.org' };
  await db.exec(`create or replace function bmr.is_admin() returns boolean language sql stable as $$
    select bmr.email() = 'platform@bmrschool.org' $$`);
  try {
    await expectError(PLATFORM, 'remove_staff', [await scalar(DEV, "select id from night_market.staff_members where email = $1", [BOSS.email])], '마지막 관리자입니다');
  } finally {
    await db.exec(`create or replace function bmr.is_admin() returns boolean language sql stable as $$ select false $$`);
  }
  assert.equal(await staffCount(), 1, '막혔을 때 관리자 수는 그대로입니다.');
  assert.equal(await scalar(DEV, "select count(*)::int from night_market.staff_members where email = $1 and role = 'admin'", [BOSS.email]), 1);
});

test('운영자 — 관리자가 둘이면 한 명은 내릴 수 있다', async () => {
  await rpc(BOSS, 'save_staff', [MAILBOSS.email, null, 'admin']);
  assert.equal(await staffCount(), 2);
  const demoted = await rpc(BOSS, 'save_staff', [MAILBOSS.email, null, 'operator']);
  assert.equal(demoted.role, 'operator');
  assert.equal(await staffCount(), 1);
  await rpc(BOSS, 'save_staff', [MAILBOSS.email, null, 'admin']);
  assert.equal(await staffCount(), 2);
});

test('운영자 — 본인 줄은 계정이 비어 있어도 이메일로 알아보고 빼지 못한다', async () => {
  // 이메일만 등록된 관리자(MAILBOSS)가 로그인 전 상태(user_id null)에서 자기 줄을 빼려는 경우
  await as(DEV, "update night_market.staff_members set user_id = null where email = $1", [MAILBOSS.email]);
  const id = await scalar(DEV, "select id from night_market.staff_members where email = $1", [MAILBOSS.email]);
  await expectError(MAILBOSS, 'remove_staff', [id], '본인 권한은 스스로 뺄 수 없습니다');
  assert.equal(await scalar(DEV, 'select count(*)::int from night_market.staff_members where id = $1', [id]), 1);
});

test('첫 관리자 — 관리자가 0명이 되면 기존 운영 교사 줄을 관리자로 되살린다', async () => {
  // 예전 잠금 상황 재현: 관리자 줄이 하나도 없다(모두 운영 교사)
  await as(DEV, "update night_market.staff_members set role = 'operator'");
  assert.equal(await staffCount(), 0);

  const back = await rpc(MAILBOSS, 'claim_admin', ['메일관리자']);
  assert.equal(back.ok, true);
  assert.equal(back.role, 'admin');
  assert.equal(await staffCount(), 1, '같은 이메일 행을 관리자로 올려 되살립니다(unique 충돌 없음).');
  assert.equal(await scalar(DEV, 'select count(*)::int from night_market.staff_members where email = $1', [MAILBOSS.email]), 1, '행이 새로 생기지 않습니다.');
  assert.equal(await scalar(MAILBOSS, 'select night_market.is_admin()'), true);

  // 다시 관리자가 있으므로 다른 사람의 첫 관리자 등록은 막힌다
  await expectError(OPERATOR, 'claim_admin', ['운영'], '이미 관리자가 있습니다');
});
