// 별무리 야시장 — DB 함수 시험 (PGlite: 진짜 PostgreSQL 을 메모리에서 돌린다)
// · supabase/migrations/*.sql 을 실제 순서대로 적용한 뒤, 회원 추가·수정·삭제를 함수로만 시험한다.
// · 로그인은 request.jwt.claims(sub·email)로 흉내 낸다 — 실제 앱과 같은 경로(bmr.uid()/bmr.email()).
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
const OUTSIDER = { uid: '33333333-3333-4333-8333-333333333333', email: 'outsider@example.com' };

let db;

// JSONB 결과는 PGlite 판에 따라 문자열로 올 수도 있어 둘 다 받는다.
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

async function scalar(sql, params = []) {
  const { rows } = await as(DEV, sql, params);
  return Object.values(rows[0])[0];
}

before(async () => {
  db = new PGlite();
  // 실제 플랫폼이 만들어 두는 것들: 역할 두 개, night_market 스키마, bmr.* 도우미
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
  assert.ok(files.length >= 10, '마이그레이션 파일을 찾지 못했습니다.');
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8');
    try {
      await db.exec(sql);
    } catch (err) {
      throw new Error(`${file} 적용 실패: ${err.message}`);
    }
  }

  // 첫 관리자(개발자) 등록 — 실제 화면의 '첫 관리자 등록'과 같은 함수
  const claimed = await rpc(DEV, 'claim_admin', ['개발자']);
  assert.equal(json(claimed).ok, true, '첫 관리자 등록에 실패했습니다.');
});

after(async () => {
  await db?.close();
});

test('회원 추가 — 새 회원은 created: true 로 만들어진다', async () => {
  const res = await rpc(DEV, 'add_participant', ['김이삭', 10, 'student', 'Kim@bmrschool.org']);
  assert.equal(res.created, true);
  assert.equal(res.participant.name, '김이삭');
  assert.equal(res.participant.grade, 10);
  assert.equal(res.participant.kind, 'student');
  assert.equal(res.participant.email, 'kim@bmrschool.org', '이메일은 소문자로 정리되어 저장됩니다.');
  assert.equal(res.participant.balance, 0);

  const count = await scalar("select count(*)::int from night_market.participants where lower(name) = '김이삭'");
  assert.equal(count, 1);
});

test('회원 추가 — 같은 이름·구분이면 새로 만들지 않고 기존 회원을 돌려준다(created: false)', async () => {
  const again = await rpc(DEV, 'add_participant', ['김이삭', 10, 'student', null]);
  assert.equal(again.created, false);
  const first = await scalar(`select id from night_market.participants where lower(name) = '김이삭'`);
  assert.equal(String(again.participant.id), String(first));
});

test('회원 추가 — 이메일 형식이 틀리면 BAD_EMAIL 로 막는다', async () => {
  await expectError(DEV, 'add_participant', ['오타맨', 10, 'student', 'kim@@bmr'], '이메일 주소를 정확히');
  const count = await scalar("select count(*)::int from night_market.participants where lower(name) = '오타맨'");
  assert.equal(count, 0, '형식이 틀린 이메일이면 회원도 만들어지지 않습니다.');
});

test('회원 추가 — 다른 회원이 쓰는 이메일이면 조용히 넘기지 않고 알려 준다', async () => {
  // 새 사람에게 남의 이메일
  await expectError(DEV, 'add_participant', ['박나림', 11, 'student', 'kim@bmrschool.org'], '이미 있습니다');
  // 이메일이 없는 기존 회원에게 남의 이메일을 붙이려 해도 막는다
  await rpc(DEV, 'add_participant', ['이메일없음', null, 'teacher', null]);
  await expectError(DEV, 'add_participant', ['이메일없음', null, 'teacher', 'kim@bmrschool.org'], '다른 회원의 내 지갑 이메일');
  const mail = await scalar(`select email from night_market.participants where lower(name) = '이메일없음'`);
  assert.equal(mail, null, '막혔을 때는 이메일이 붙지 않습니다.');
});

test('회원 추가 — 학년이 1~12 밖이면 BAD_GRADE', async () => {
  await expectError(DEV, 'add_participant', ['학년밖', 13, 'student', null], '학년은 1~12');
});

test('회원 추가 — 권한: 운영 교사는 되고, 명단 밖 사람은 안 된다', async () => {
  await db.query(`insert into night_market.staff_members (email, name, role, user_id) values ($1, '운영', 'operator', $2)`,
    [OPERATOR.email, OPERATOR.uid]);
  const ok = await rpc(OPERATOR, 'add_participant', ['운영이', null, 'teacher', null]);
  assert.equal(ok.created, true);
  assert.equal(ok.participant.kind, 'teacher');

  await expectError(OUTSIDER, 'add_participant', ['몰래', 10, 'student', null], '권한이 없습니다');
  await expectError(null, 'add_participant', ['몰래', 10, 'student', null], '로그인이 필요합니다');
});

test('회원 수정 — 관리자는 이름·구분·학년·이메일을 고친다', async () => {
  const id = await scalar(`select id from night_market.participants where lower(name) = '김 이삭' or lower(name) = '김이삭'`);
  const res = await rpc(DEV, 'admin_update_participant', [id, '김이삭', 12, 'student', 'new@bmrschool.org']);
  assert.equal(res.ok, true);
  assert.equal(res.participant.grade, 12);
  assert.equal(res.participant.email, 'new@bmrschool.org');

  // 이메일 빈 글자 = 연결 해제
  const cleared = await rpc(DEV, 'admin_update_participant', [id, '김이삭', 12, 'student', '']);
  assert.equal(cleared.participant.email, null);

  // 남의 이메일로 바꾸면 거절
  await rpc(DEV, 'add_participant', ['박나림', 11, 'student', 'park@bmrschool.org']);
  await expectError(DEV, 'admin_update_participant', [id, '김이삭', 12, 'student', 'park@bmrschool.org'], '이미 있습니다');

  // 관리자가 아니면 막힌다
  await expectError(OPERATOR, 'admin_update_participant', [id, '몰래', null, 'teacher', null], '관리자만');
});

test('삭제 전 요약 — 충전·주문 건수와 잔액을 돌려준다', async () => {
  // 결제를 만들기 위한 부스·메뉴(시드 데이터와 이름이 겹치지 않게 시험용 이름을 쓴다)
  const booth = await rpc(DEV, 'save_booth', [null, '시험부스', '시험용', 'cyan', true, null]);
  const menu = await rpc(DEV, 'save_menu', [null, booth.id, '시험메뉴', 2500, false, null, null]);

  const kim = await scalar(`select id from night_market.participants where lower(name) = '김이삭'`);
  await rpc(DEV, 'process_charge', [kim, 10000, 'cash', '첫 충전']);
  await rpc(DEV, 'process_payment', [booth.id, kim, [{ menu_id: menu.id, qty: 1 }], null]);

  const usage = await rpc(DEV, 'admin_participant_usage', [kim]);
  assert.equal(usage.name, '김이삭');
  assert.equal(usage.charges, 1);
  assert.equal(usage.orders, 1);
  assert.equal(usage.balance, 7500);
  assert.equal(usage.writable, true);

  await expectError(OPERATOR, 'admin_participant_usage', [kim], '관리자만');
});

test('회원 삭제 — 이력이 없는 회원은 장부를 건드리지 않고 지운다', async () => {
  const made = await rpc(DEV, 'add_participant', ['이력없음', 9, 'student', null]);
  const id = made.participant.id;

  const usage = await rpc(DEV, 'admin_participant_usage', [id]);
  assert.equal(usage.charges, 0);
  assert.equal(usage.orders, 0);
  assert.equal(usage.balance, 0);

  const res = await rpc(DEV, 'admin_delete_participant', [id]);
  assert.equal(res.ok, true);
  assert.equal(res.deleted_charges, 0);
  assert.equal(res.deleted_orders, 0);

  const left = await scalar('select count(*)::int from night_market.participants where id = $1', [id]);
  assert.equal(left, 0);
  await expectError(DEV, 'admin_delete_participant', [id], '찾을 수 없습니다');
});

test('회원 삭제 — 충전·주문 기록이 있으면 함께 지우고, 그 건수를 돌려준다', async () => {
  const kim = await scalar(`select id from night_market.participants where lower(name) = '김이삭'`);
  const beforeOrders = await scalar('select count(*)::int from night_market.orders');
  const beforeCharges = await scalar('select count(*)::int from night_market.charges');
  const beforeItems = await scalar('select count(*)::int from night_market.order_items');

  const res = await rpc(DEV, 'admin_delete_participant', [kim]);
  assert.equal(res.ok, true);
  assert.equal(res.name, '김이삭');
  assert.equal(res.deleted_charges, 1);
  assert.equal(res.deleted_orders, 1);
  assert.equal(res.balance, 7500);

  // 참여자·충전·주문·주문줄이 모두 함께 사라졌다(외래키 on delete cascade)
  assert.equal(await scalar('select count(*)::int from night_market.participants where id = $1', [kim]), 0);
  assert.equal(await scalar('select count(*)::int from night_market.charges where participant_id = $1', [kim]), 0);
  assert.equal(await scalar('select count(*)::int from night_market.orders where participant_id = $1', [kim]), 0);
  assert.equal(await scalar('select count(*)::int from night_market.orders'), beforeOrders - 1);
  assert.equal(await scalar('select count(*)::int from night_market.charges'), beforeCharges - 1);
  assert.equal(await scalar('select count(*)::int from night_market.order_items'), beforeItems - 1);

  // 정산 숫자도 그만큼 줄어든다(관리 화면이 보는 값)
  const overview = await rpc(DEV, 'admin_overview', []);
  assert.equal(overview.totals.spent, 0);
  assert.equal(overview.totals.balance, 0);
  assert.equal(overview.totals.diff, 0);

  // 다른 회원은 그대로 남는다
  assert.equal(await scalar(`select count(*)::int from night_market.participants where lower(name) in ('박나림','운영이')`), 2);
  assert.equal(await scalar(`select count(*)::int from night_market.participants where lower(name) = '이메일없음'`), 1);
});

test('회원 삭제 — 권한과 없는 회원', async () => {
  const park = await scalar(`select id from night_market.participants where lower(name) = '박나림'`);
  await expectError(OPERATOR, 'admin_delete_participant', [park], '관리자만');
  await expectError(OUTSIDER, 'admin_delete_participant', [park], '관리자만');
  await expectError(null, 'admin_delete_participant', [park], '로그인이 필요합니다');
  assert.equal(await scalar('select count(*)::int from night_market.participants where id = $1', [park]), 1, '권한이 없으면 지워지지 않습니다.');
});

test('보관된 시즌 — 추가는 새 시즌에서, 지난 시즌 회원 수정·삭제는 막힌다', async () => {
  const park = await scalar(`select id from night_market.participants where lower(name) = '박나림'`);
  const made = await rpc(DEV, 'admin_create_season', ['2027-1학기 야시장', true, false, false]);
  assert.equal(made.ok, true);

  const usage = await rpc(DEV, 'admin_participant_usage', [park]);
  assert.equal(usage.writable, false, '지난 시즌 회원은 읽기 전용으로 표시됩니다.');

  await expectError(DEV, 'admin_delete_participant', [park], '보관된 시즌은 읽기 전용');
  await expectError(DEV, 'admin_update_participant', [park, '박나림', 11, 'student', null], '보관된 시즌은 읽기 전용');
  assert.equal(await scalar('select count(*)::int from night_market.participants where id = $1', [park]), 1);

  // 새 시즌에서는 같은 이름으로 다시 추가되고, 그 시즌의 회원은 지울 수 있다.
  const fresh = await rpc(DEV, 'add_participant', ['새학기생', 10, 'student', null]);
  assert.equal(fresh.created, true);
  const del = await rpc(DEV, 'admin_delete_participant', [fresh.participant.id]);
  assert.equal(del.ok, true);
});
