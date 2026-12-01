-- 별무리 야시장 — 시즌(회차) 운영
-- · 야시장은 학기마다(또는 회차마다) 새로 열린다. 지난 시즌의 장부는 그대로 보관하고,
--   지금 열려 있는 시즌의 부스·참여자·충전·주문만 메뉴판·POS·충전소·내 지갑에 나오게 한다.
-- · 실서버에 이미 들어 있는 부스 10곳·메뉴·참여자·충전·주문은 단 1건도 잃지 않도록
--   이 파일에서 기본 1호 시즌('2026-2학기 야시장')을 만들어 기존 행을 전부 그 시즌에 붙인다.
-- · 이미 적용한 마이그레이션 파일은 고치지 않는다(새 파일에서만 바꾼다).
--
-- 읽기/쓰기 규칙
--   · 열려 있는 시즌은 언제나 하나. seasons(is_active) 부분 유니크 인덱스로 DB가 막는다.
--   · 지난 시즌(status = 'archived')은 읽기 전용 — 통계·CSV로만 본다. 돈이 움직이는 함수는
--     assert_season_writable() 로 막는다.
--   · staff_members(관리자·운영 교사)는 전역이라 매 시즌 다시 등록하지 않아도 된다.
--     부스 담당(booth_staff)은 부스에 속하므로 부스를 복사할 때 함께 복사된다.

-- ---------------------------------------------------------------- 1. 시즌 표
create table if not exists night_market.seasons (
  id         bigint generated always as identity primary key,
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  is_active  boolean not null default false,
  status     text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  closed_at  timestamptz
);
-- 열려 있는 시즌은 동시에 최대 하나
create unique index if not exists seasons_active_key
  on night_market.seasons (is_active) where is_active;
create index if not exists seasons_created_idx on night_market.seasons (created_at desc, id desc);

alter table night_market.seasons enable row level security;
-- 시즌 목록은 화면이 함수(admin_list_seasons·market_summary)로만 읽는다(표 직접 접근은 막는다).
revoke all on night_market.seasons from anon, authenticated;

-- 첫 시즌: 지금까지의 모든 데이터가 들어갈 기본 시즌
insert into night_market.seasons (name, is_active, status)
select '2026-2학기 야시장', true, 'active'
where not exists (select 1 from night_market.seasons);

-- ---------------------------------------------------------------- 2. 시즌 연결(기존 데이터 보존)
-- 2-1. 부스
alter table night_market.booths add column if not exists season_id bigint references night_market.seasons(id) on delete restrict;
update night_market.booths set season_id = (select s.id from night_market.seasons s where s.is_active)
  where season_id is null;
alter table night_market.booths alter column season_id set not null;
create index if not exists booths_season_idx on night_market.booths (season_id, sort, id);

-- 2-2. 참여자
alter table night_market.participants add column if not exists season_id bigint references night_market.seasons(id) on delete restrict;
update night_market.participants set season_id = (select s.id from night_market.seasons s where s.is_active)
  where season_id is null;
alter table night_market.participants alter column season_id set not null;
create index if not exists participants_season_idx on night_market.participants (season_id, grade, name);

-- 2-3. 충전(참여자의 시즌을 따른다)
alter table night_market.charges add column if not exists season_id bigint references night_market.seasons(id) on delete restrict;
update night_market.charges c set season_id = p.season_id
  from night_market.participants p where p.id = c.participant_id and c.season_id is null;
update night_market.charges set season_id = (select s.id from night_market.seasons s where s.is_active)
  where season_id is null;
alter table night_market.charges alter column season_id set not null;
create index if not exists charges_season_idx on night_market.charges (season_id, created_at desc);

-- 2-4. 주문(부스의 시즌을 따른다)
alter table night_market.orders add column if not exists season_id bigint references night_market.seasons(id) on delete restrict;
update night_market.orders o set season_id = b.season_id
  from night_market.booths b where b.id = o.booth_id and o.season_id is null;
update night_market.orders set season_id = (select s.id from night_market.seasons s where s.is_active)
  where season_id is null;
alter table night_market.orders alter column season_id set not null;
create index if not exists orders_season_idx on night_market.orders (season_id, created_at desc);

-- 2-5. 부스 담당(부스의 시즌을 따른다)
alter table night_market.booth_staff add column if not exists season_id bigint references night_market.seasons(id) on delete restrict;
update night_market.booth_staff bs set season_id = b.season_id
  from night_market.booths b where b.id = bs.booth_id and bs.season_id is null;
update night_market.booth_staff set season_id = (select s.id from night_market.seasons s where s.is_active)
  where season_id is null;
alter table night_market.booth_staff alter column season_id set not null;
create index if not exists booth_staff_season_idx on night_market.booth_staff (season_id, booth_id);

-- ---------------------------------------------------------------- 3. 중복 기준을 시즌 안으로
-- 같은 회원(같은 이름·같은 이메일·같은 계정)이 다음 시즌에 다시 참여할 수 있어야 한다.
drop index if exists night_market.participants_name_key;
create unique index if not exists participants_name_key
  on night_market.participants (
    season_id,
    coalesce(grade, 0),
    lower(btrim(name)),
    (case when grade is null then kind else 'student' end)
  );

drop index if exists night_market.participants_email_key;
create unique index if not exists participants_email_key
  on night_market.participants (season_id, lower(btrim(email))) where email is not null;

drop index if exists night_market.participants_user_key;
create unique index if not exists participants_user_key
  on night_market.participants (season_id, user_id) where user_id is not null;

drop index if exists night_market.booths_name_key;
create unique index if not exists booths_name_key
  on night_market.booths (season_id, lower(btrim(name)));

-- menus_name_key (booth_id, 이름)는 부스가 이미 시즌 안이므로 그대로 둔다.

-- ---------------------------------------------------------------- 4. 시즌 도우미
-- 지금 열려 있는 시즌. 없으면 null(첫 설치 직후에도 이 파일이 시즌을 만들어 두므로 정상 상태에서는 항상 값이 있다).
create or replace function night_market.active_season_id() returns bigint
language sql stable security definer set search_path = '' as $$
  select s.id from night_market.seasons s where s.is_active order by s.id limit 1
$$;

-- 이 시즌이 지금 열려 있는 시즌인가
create or replace function night_market.season_writable(p_season_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from night_market.seasons s where s.id = p_season_id and s.is_active
  )
$$;

-- 지난 시즌은 읽기 전용 — 돈·명단·부스를 바꾸는 함수는 맨 앞에서 이걸 부른다.
create or replace function night_market.assert_season_writable(p_season_id bigint) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_season_id is null or not exists (
    select 1 from night_market.seasons s where s.id = p_season_id and s.is_active
  ) then
    raise exception '보관된 시즌은 읽기 전용입니다. 지금 열려 있는 시즌에서만 바꿀 수 있습니다.'
      using errcode = '42501', hint = 'ARCHIVED_SEASON';
  end if;
end $$;

-- ---------------------------------------------------------------- 5. 공개 메뉴판은 열린 시즌만
-- (지난 시즌의 부스·메뉴는 메뉴판·POS 에 나오지 않는다. 관리자 통계는 함수로 지난 시즌도 본다)
drop policy if exists booths_public_read on night_market.booths;
create policy booths_public_read on night_market.booths for select to anon, authenticated
  using (season_id = night_market.active_season_id());

drop policy if exists menus_public_read on night_market.menus;
create policy menus_public_read on night_market.menus for select to anon, authenticated
  using (exists (
    select 1 from night_market.booths b
    where b.id = night_market.menus.booth_id and b.season_id = night_market.active_season_id()
  ));

-- ---------------------------------------------------------------- 6. 충전 · 결제 (열린 시즌만)
create or replace function night_market.process_charge(
  p_participant_id bigint,
  p_amount integer,
  p_method text default 'cash',
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_part night_market.participants%rowtype;
  v_balance int;
  v_id bigint;
  v_method text := coalesce(nullif(btrim(p_method), ''), 'cash');
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_staff_member() then
    raise exception '충전은 운영 교사만 할 수 있습니다.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then
    raise exception '충전 금액이 올바르지 않습니다.' using hint = 'BAD_AMOUNT';
  end if;
  if v_method not in ('cash', 'transfer', 'card', 'other') then v_method := 'other'; end if;

  select * into v_part from night_market.participants p where p.id = p_participant_id for update;
  if not found then raise exception '참여자를 찾을 수 없습니다.'; end if;
  perform night_market.assert_season_writable(v_part.season_id);

  v_balance := v_part.balance + p_amount;
  update night_market.participants set balance = v_balance where id = v_part.id;

  insert into night_market.charges (season_id, participant_id, amount, method, note, balance_after, created_by)
  values (v_part.season_id, v_part.id, p_amount, v_method, nullif(left(btrim(coalesce(p_note, '')), 200), ''), v_balance, v_uid)
  returning id into v_id;

  return jsonb_build_object(
    'charge_id', v_id, 'participant_id', v_part.id, 'name', v_part.name, 'grade', v_part.grade,
    'amount', p_amount, 'balance', v_balance, 'method', v_method
  );
end $$;

create or replace function night_market.cancel_charge(
  p_charge_id bigint,
  p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_ch  night_market.charges%rowtype;
  v_part night_market.participants%rowtype;
  v_balance int;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_staff_member() then
    raise exception '충전 취소는 운영 교사만 할 수 있습니다.' using errcode = '42501';
  end if;

  select * into v_ch from night_market.charges c where c.id = p_charge_id for update;
  if not found then raise exception '충전 기록을 찾을 수 없습니다.'; end if;
  perform night_market.assert_season_writable(v_ch.season_id);
  if v_ch.status <> 'active' then raise exception '이미 취소된 충전입니다.' using hint = 'ALREADY_CANCELED'; end if;

  select * into v_part from night_market.participants p where p.id = v_ch.participant_id for update;
  if not found then raise exception '참여자를 찾을 수 없습니다.'; end if;
  if v_part.balance < v_ch.amount then
    raise exception '이미 사용한 금액이라 취소할 수 없습니다. (현재 잔액 %원 · 충전 %원)', v_part.balance, v_ch.amount
      using hint = 'INSUFFICIENT_FOR_CANCEL';
  end if;

  v_balance := v_part.balance - v_ch.amount;
  update night_market.participants set balance = v_balance where id = v_part.id;
  update night_market.charges
    set status = 'canceled', canceled_at = now(), canceled_by = v_uid,
        cancel_reason = nullif(left(btrim(coalesce(p_reason, '')), 200), '')
    where id = v_ch.id;

  return jsonb_build_object(
    'charge_id', v_ch.id, 'participant_id', v_part.id, 'name', v_part.name,
    'amount', v_ch.amount, 'balance', v_balance
  );
end $$;

create or replace function night_market.process_payment(
  p_booth_id bigint,
  p_participant_id bigint,
  p_items jsonb,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := night_market.current_uid();
  v_part   night_market.participants%rowtype;
  v_menu   night_market.menus%rowtype;
  v_item   jsonb;
  v_qty    int;
  v_total  int := 0;
  v_order  bigint;
  v_balance int;
  v_lines  jsonb := '[]'::jsonb;
  v_season bigint;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if p_booth_id is null then raise exception '부스를 먼저 골라 주세요.'; end if;
  if not night_market.is_operator(p_booth_id) then
    raise exception '이 부스의 결제 권한이 없습니다.' using errcode = '42501';
  end if;
  if not exists (select 1 from night_market.booths b where b.id = p_booth_id and b.open) then
    raise exception '지금은 주문을 받지 않는 부스입니다.' using hint = 'BOOTH_CLOSED';
  end if;
  select b.season_id into v_season from night_market.booths b where b.id = p_booth_id;
  perform night_market.assert_season_writable(v_season);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '담은 메뉴가 없습니다.' using hint = 'EMPTY_CART';
  end if;

  -- 참여자 행을 잠근다. 이 잠금이 동시 결제를 한 줄로 세워 잔액을 지킨다.
  select * into v_part from night_market.participants p where p.id = p_participant_id for update;
  if not found then raise exception '참여자를 찾을 수 없습니다.' using hint = 'NO_PARTICIPANT'; end if;
  if v_part.season_id <> v_season then
    raise exception '이 지갑은 지금 시즌 명단에 없습니다. 참여자 명단을 새로고침해 주세요.' using hint = 'WRONG_SEASON';
  end if;

  -- 가격은 언제나 서버(DB) 값을 쓴다. 브라우저가 보낸 금액은 믿지 않는다.
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item->>'qty')::int, 0);
    if v_qty < 1 or v_qty > 99 then raise exception '수량이 올바르지 않습니다.' using hint = 'BAD_QTY'; end if;
    select * into v_menu from night_market.menus m where m.id = (v_item->>'menu_id')::bigint;
    if not found then raise exception '메뉴를 찾을 수 없습니다.' using hint = 'NO_MENU'; end if;
    if v_menu.booth_id <> p_booth_id then raise exception '다른 부스의 메뉴가 섞였습니다.' using hint = 'WRONG_BOOTH'; end if;
    if v_menu.sold_out then raise exception '% 은(는) 품절입니다.', v_menu.name using hint = 'SOLD_OUT'; end if;
    v_total := v_total + v_menu.price * v_qty;
  end loop;

  if v_part.balance < v_total then
    raise exception '잔액이 부족합니다. 보유 %원 · 필요 %원 (%원 부족)',
      to_char(v_part.balance, 'FM999,999,999'), to_char(v_total, 'FM999,999,999'), to_char(v_total - v_part.balance, 'FM999,999,999')
      using errcode = 'P0001', hint = 'INSUFFICIENT';
  end if;

  v_balance := v_part.balance - v_total;

  insert into night_market.orders (season_id, booth_id, participant_id, total, balance_after, note, created_by)
  values (v_season, p_booth_id, v_part.id, v_total, v_balance, nullif(left(btrim(coalesce(p_note, '')), 200), ''), v_uid)
  returning id into v_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_menu from night_market.menus m where m.id = (v_item->>'menu_id')::bigint;
    v_qty := (v_item->>'qty')::int;
    insert into night_market.order_items (order_id, menu_id, menu_name, unit_price, qty, line_total)
    values (v_order, v_menu.id, v_menu.name, v_menu.price, v_qty, v_menu.price * v_qty);
    v_lines := v_lines || jsonb_build_object(
      'menu_name', v_menu.name, 'unit_price', v_menu.price, 'qty', v_qty, 'line_total', v_menu.price * v_qty);
  end loop;

  update night_market.participants set balance = v_balance where id = v_part.id;

  return jsonb_build_object(
    'order_id', v_order, 'booth_id', p_booth_id, 'participant_id', v_part.id,
    'name', v_part.name, 'grade', v_part.grade,
    'total', v_total, 'balance', v_balance, 'items', v_lines
  );
end $$;

create or replace function night_market.cancel_order(
  p_order_id bigint,
  p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_ord  night_market.orders%rowtype;
  v_part night_market.participants%rowtype;
  v_balance int;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;

  select * into v_ord from night_market.orders o where o.id = p_order_id for update;
  if not found then raise exception '주문을 찾을 수 없습니다.'; end if;
  if not night_market.is_operator(v_ord.booth_id) then
    raise exception '이 주문을 취소할 권한이 없습니다.' using errcode = '42501';
  end if;
  perform night_market.assert_season_writable(v_ord.season_id);
  if v_ord.status <> 'paid' then raise exception '이미 취소된 주문입니다.' using hint = 'ALREADY_CANCELED'; end if;

  select * into v_part from night_market.participants p where p.id = v_ord.participant_id for update;
  if not found then raise exception '참여자를 찾을 수 없습니다.'; end if;

  v_balance := v_part.balance + v_ord.total;
  update night_market.participants set balance = v_balance where id = v_part.id;
  update night_market.orders
    set status = 'canceled', canceled_at = now(), canceled_by = v_uid,
        cancel_reason = nullif(left(btrim(coalesce(p_reason, '')), 200), '')
    where id = v_ord.id;

  return jsonb_build_object(
    'order_id', v_ord.id, 'booth_id', v_ord.booth_id, 'participant_id', v_part.id,
    'name', v_part.name, 'total', v_ord.total, 'balance', v_balance
  );
end $$;

-- ---------------------------------------------------------------- 7. 참여자 (열린 시즌 명단)
create or replace function night_market.add_participant(
  p_name text,
  p_grade integer default null,
  p_kind text default 'student',
  p_email text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_season bigint := night_market.active_season_id();
  v_name text := btrim(coalesce(p_name, ''));
  v_grade smallint;
  v_kind text;
  v_mail text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_row  night_market.participants%rowtype;
  v_created boolean := false;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_any_operator() then
    raise exception '참여자를 등록할 권한이 없습니다.' using errcode = '42501';
  end if;
  if v_season is null then raise exception '열려 있는 시즌이 없습니다.' using hint = 'NO_SEASON'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 30 then
    raise exception '이름을 1~30자로 적어 주세요.' using hint = 'BAD_NAME';
  end if;

  -- 구분 정리: 학년이 있으면 학생, 없으면 교사·일반 (예전 guest 는 일반)
  v_kind := case
    when lower(btrim(coalesce(p_kind, 'student'))) in ('teacher', '교사', 'staff', '교직원') then 'teacher'
    when lower(btrim(coalesce(p_kind, 'student'))) in ('general', 'guest', '일반', '학부모') then 'general'
    else 'student'
  end;
  if p_grade is null then
    if v_kind = 'student' then v_kind := 'teacher'; end if;  -- 학년 없이 온 예전 호출은 교사로
    v_grade := null;
  else
    if p_grade < 1 or p_grade > 12 then
      raise exception '학년은 1~12 사이로 적어 주세요.' using hint = 'BAD_GRADE';
    end if;
    v_kind := 'student';
    v_grade := p_grade::smallint;
  end if;

  select * into v_row from night_market.participants p
    where p.season_id = v_season
      and coalesce(p.grade, 0) = coalesce(v_grade, 0)
      and lower(btrim(p.name)) = lower(v_name)
      and (v_grade is not null or p.kind = v_kind)
    order by p.id
    limit 1;
  if found then
    -- 이미 있는 사람: 이메일을 새로 받았다면 비어 있을 때만 채운다
    if v_mail is not null and v_row.email is null then
      begin
        update night_market.participants set email = v_mail where id = v_row.id returning * into v_row;
      exception when unique_violation then
        null;  -- 다른 사람에게 등록된 이메일이면 그대로 둔다
      end;
    end if;
    return jsonb_build_object('created', false,
      'participant', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'grade', v_row.grade,
        'kind', v_row.kind, 'email', v_row.email, 'balance', v_row.balance));
  end if;

  insert into night_market.participants (season_id, name, grade, kind, email, created_by)
  values (v_season, v_name, v_grade, v_kind, v_mail, v_uid)
  returning * into v_row;
  v_created := true;

  return jsonb_build_object('created', v_created,
    'participant', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'grade', v_row.grade,
      'kind', v_row.kind, 'email', v_row.email, 'balance', v_row.balance));
end $$;

drop function if exists night_market.import_participants(jsonb, text);
create or replace function night_market.import_participants(
  p_rows jsonb,
  p_default_kind text default 'teacher'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_season bigint := night_market.active_season_id();
  v_default text := case
    when lower(btrim(coalesce(p_default_kind, 'teacher'))) in ('general', 'guest', '일반', '학부모') then 'general'
    else 'teacher'
  end;
  v_row jsonb;
  v_name text;
  v_kind text;
  v_grade smallint;
  v_mail text;
  v_amount int;
  v_part night_market.participants%rowtype;
  v_added int := 0;
  v_teacher int := 0;
  v_general int := 0;
  v_student int := 0;
  v_skipped int := 0;
  v_email_set int := 0;
  v_email_skipped int := 0;
  v_charged int := 0;
  v_total_charged bigint := 0;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_staff_member() then
    raise exception '명단 등록은 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if v_season is null then raise exception '열려 있는 시즌이 없습니다.' using hint = 'NO_SEASON'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception '등록할 명단이 없습니다.' using hint = 'EMPTY';
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_name := btrim(coalesce(v_row->>'name', ''));
    v_kind := case
      when lower(btrim(coalesce(v_row->>'kind', ''))) in ('teacher', '교사', 'staff', '교직원', '선생') then 'teacher'
      when lower(btrim(coalesce(v_row->>'kind', ''))) in ('general', 'guest', '일반', '학부모', '외부') then 'general'
      when lower(btrim(coalesce(v_row->>'kind', ''))) in ('student', '학생') then 'student'
      else null
    end;
    v_grade := case when (v_row->>'grade') ~ '^[0-9]{1,2}$' then ((v_row->>'grade')::int)::smallint else null end;
    if v_grade is not null and (v_grade < 1 or v_grade > 12) then v_grade := null; end if;
    v_amount := case when (v_row->>'amount') ~ '^[0-9]{1,7}$' then (v_row->>'amount')::int else 0 end;
    v_mail := nullif(lower(btrim(coalesce(v_row->>'email', ''))), '');
    if v_mail is not null and position('@' in v_mail) < 2 then v_mail := null; end if;

    if v_grade is not null then
      v_kind := 'student';
    else
      v_kind := coalesce(v_kind, v_default);
      if v_kind = 'student' then v_kind := v_default; end if;
    end if;
    if char_length(v_name) = 0 or char_length(v_name) > 30 then continue; end if;

    select * into v_part from night_market.participants p
      where p.season_id = v_season
        and coalesce(p.grade, 0) = coalesce(v_grade, 0)
        and lower(btrim(p.name)) = lower(v_name)
        and (v_grade is not null or p.kind = v_kind)
      order by p.id
      limit 1;
    if found then
      v_skipped := v_skipped + 1;
      if v_mail is not null and v_part.email is null then
        begin
          update night_market.participants set email = v_mail where id = v_part.id;
          v_email_set := v_email_set + 1;
        exception when unique_violation then
          v_email_skipped := v_email_skipped + 1;
        end;
      end if;
      continue;
    end if;

    insert into night_market.participants (season_id, name, grade, kind, email, created_by)
    values (v_season, v_name, v_grade, v_kind, v_mail, v_uid) returning * into v_part;
    v_added := v_added + 1;
    if v_kind = 'teacher' then v_teacher := v_teacher + 1;
    elsif v_kind = 'general' then v_general := v_general + 1;
    else v_student := v_student + 1;
    end if;
    if v_mail is not null then v_email_set := v_email_set + 1; end if;

    if v_amount > 0 then
      insert into night_market.charges (season_id, participant_id, amount, method, note, balance_after, created_by)
      values (v_season, v_part.id, v_amount, 'cash', coalesce(nullif(btrim(v_row->>'note'), ''), '명단 불러오기'), v_amount, v_uid);
      update night_market.participants set balance = balance + v_amount where id = v_part.id;
      v_charged := v_charged + 1;
      v_total_charged := v_total_charged + v_amount;
    end if;
  end loop;

  return jsonb_build_object('added', v_added, 'skipped', v_skipped,
    'teachers', v_teacher, 'general', v_general, 'students', v_student,
    'email_set', v_email_set, 'email_skipped', v_email_skipped,
    'charged', v_charged, 'charged_amount', v_total_charged);
end $$;

create or replace function night_market.admin_update_participant(
  p_id bigint,
  p_name text default null,
  p_grade integer default null,
  p_kind text default null,
  p_email text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  night_market.participants%rowtype;
  v_name text;
  v_grade smallint;
  v_kind text;
  v_mail text;
begin
  if night_market.current_uid() is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_admin() then
    raise exception '참여자 정보 수정은 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;

  select * into v_row from night_market.participants p where p.id = p_id for update;
  if not found then raise exception '참여자를 찾을 수 없습니다.'; end if;
  perform night_market.assert_season_writable(v_row.season_id);

  v_name := coalesce(nullif(btrim(coalesce(p_name, '')), ''), v_row.name);
  if char_length(v_name) < 1 or char_length(v_name) > 30 then
    raise exception '이름을 1~30자로 적어 주세요.' using hint = 'BAD_NAME';
  end if;

  if p_kind is null then
    v_kind := v_row.kind;
    v_grade := case when p_grade is null then v_row.grade else p_grade::smallint end;
    if v_grade is not null then
      v_kind := 'student';
    elsif v_kind = 'student' then
      v_kind := 'teacher';
    end if;
  else
    v_kind := case
      when lower(btrim(p_kind)) in ('teacher', '교사', 'staff', '교직원') then 'teacher'
      when lower(btrim(p_kind)) in ('general', 'guest', '일반', '학부모') then 'general'
      when lower(btrim(p_kind)) in ('student', '학생') then 'student'
      else null
    end;
    if v_kind is null then raise exception '구분은 학생·교사·일반 중에서 골라 주세요.' using hint = 'BAD_KIND'; end if;
    if v_kind = 'student' then
      v_grade := case when p_grade between 1 and 12 then p_grade::smallint else v_row.grade end;
      if v_grade is null then raise exception '학생은 학년을 골라 주세요.' using hint = 'NEED_GRADE'; end if;
    else
      v_grade := null;
    end if;
  end if;

  -- 이메일: 안 보내면 그대로, 빈 글자면 연결 해제, 값이 있으면 형식 확인
  if p_email is null then
    v_mail := v_row.email;
  else
    v_mail := nullif(lower(btrim(p_email)), '');
    if v_mail is not null and (position('@' in v_mail) < 2 or position('.' in v_mail) < 3) then
      raise exception '이메일 주소를 정확히 적어 주세요.' using hint = 'BAD_EMAIL';
    end if;
  end if;

  begin
    update night_market.participants
      set name = v_name, grade = v_grade, kind = v_kind, email = v_mail
      where id = v_row.id returning * into v_row;
  exception when unique_violation then
    raise exception '같은 이름(구분)이나 같은 이메일이 이미 있습니다. 값을 다르게 해 주세요.' using hint = 'DUPLICATE';
  end;

  return jsonb_build_object('ok', true, 'participant', jsonb_build_object(
    'id', v_row.id, 'name', v_row.name, 'grade', v_row.grade, 'kind', v_row.kind,
    'email', v_row.email, 'balance', v_row.balance));
end $$;

-- ---------------------------------------------------------------- 8. 부스·메뉴 (열린 시즌만)
create or replace function night_market.save_booth(
  p_id bigint default null,
  p_name text default null,
  p_tagline text default null,
  p_color text default 'cyan',
  p_open boolean default true,
  p_sort integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row night_market.booths%rowtype;
  v_color text := case when coalesce(p_color, 'cyan') in ('cyan', 'yellow', 'green', 'coral', 'purple') then p_color else 'cyan' end;
  v_season bigint;
begin
  if not night_market.is_admin() then
    raise exception '부스 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) < 1 then raise exception '부스 이름을 적어 주세요.'; end if;

  if p_id is null then
    v_season := night_market.active_season_id();
    if v_season is null then raise exception '열려 있는 시즌이 없습니다.' using hint = 'NO_SEASON'; end if;
    insert into night_market.booths (season_id, name, tagline, color, open, sort)
    values (v_season, btrim(p_name), nullif(btrim(coalesce(p_tagline, '')), ''), v_color, coalesce(p_open, true),
            coalesce(p_sort, (select coalesce(max(sort), 0) + 10 from night_market.booths where season_id = v_season)))
    returning * into v_row;
  else
    select season_id into v_season from night_market.booths b where b.id = p_id;
    if not found then raise exception '부스를 찾을 수 없습니다.'; end if;
    perform night_market.assert_season_writable(v_season);
    update night_market.booths
      set name = btrim(p_name),
          tagline = nullif(btrim(coalesce(p_tagline, '')), ''),
          color = v_color,
          open = coalesce(p_open, open),
          sort = coalesce(p_sort, sort)
      where id = p_id
      returning * into v_row;
    if not found then raise exception '부스를 찾을 수 없습니다.'; end if;
  end if;
  return to_jsonb(v_row);
end $$;

drop function if exists night_market.save_menu(bigint, bigint, text, integer, boolean, integer, text);
create or replace function night_market.save_menu(
  p_id bigint default null,
  p_booth_id bigint default null,
  p_name text default null,
  p_price integer default null,
  p_sold_out boolean default false,
  p_sort integer default null,
  p_image_url text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row night_market.menus%rowtype;
  v_booth bigint := p_booth_id;
  v_url text;
  v_season bigint;
begin
  if p_id is not null then
    select booth_id into v_booth from night_market.menus m where m.id = p_id;
    if not found then raise exception '메뉴를 찾을 수 없습니다.'; end if;
  end if;
  if v_booth is null then raise exception '부스를 골라 주세요.'; end if;
  select season_id into v_season from night_market.booths b where b.id = v_booth;
  if not found then raise exception '부스를 찾을 수 없습니다.'; end if;

  if not night_market.is_admin() and not night_market.is_operator(v_booth) then
    raise exception '이 부스의 메뉴를 고칠 권한이 없습니다.' using errcode = '42501';
  end if;
  perform night_market.assert_season_writable(v_season);
  if p_id is null and (char_length(btrim(coalesce(p_name, ''))) < 1 or p_price is null or p_price <= 0) then
    raise exception '메뉴 이름과 가격을 적어 주세요.';
  end if;
  if p_price is not null and (p_price <= 0 or p_price > 100000) then raise exception '가격이 올바르지 않습니다.'; end if;

  -- 사진 주소: 안 보내면 그대로, 빈 글자면 지운다
  v_url := nullif(btrim(coalesce(p_image_url, '')), '');

  if p_id is null then
    insert into night_market.menus (booth_id, name, price, sold_out, sort, image_url)
    values (v_booth, btrim(p_name), p_price, coalesce(p_sold_out, false),
            coalesce(p_sort, (select coalesce(max(sort), 0) + 10 from night_market.menus where booth_id = v_booth)),
            v_url)
    returning * into v_row;
  else
    update night_market.menus
      set name = coalesce(nullif(btrim(coalesce(p_name, '')), ''), name),
          price = coalesce(p_price, price),
          sold_out = coalesce(p_sold_out, sold_out),
          sort = coalesce(p_sort, sort),
          image_url = case when p_image_url is null then image_url else v_url end
      where id = p_id
      returning * into v_row;
  end if;
  return to_jsonb(v_row);
end $$;

create or replace function night_market.set_sold_out(p_menu_id bigint, p_sold_out boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row night_market.menus%rowtype;
  v_season bigint;
begin
  select * into v_row from night_market.menus m where m.id = p_menu_id;
  if not found then raise exception '메뉴를 찾을 수 없습니다.'; end if;
  if not night_market.is_admin() and not night_market.is_operator(v_row.booth_id) then
    raise exception '이 부스의 메뉴를 고칠 권한이 없습니다.' using errcode = '42501';
  end if;
  select season_id into v_season from night_market.booths b where b.id = v_row.booth_id;
  perform night_market.assert_season_writable(v_season);
  update night_market.menus set sold_out = coalesce(p_sold_out, false) where id = p_menu_id returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function night_market.delete_menu(p_menu_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_booth bigint;
  v_season bigint;
begin
  select booth_id into v_booth from night_market.menus m where m.id = p_menu_id;
  if not found then raise exception '메뉴를 찾을 수 없습니다.'; end if;
  if not night_market.is_admin() then
    raise exception '메뉴 삭제는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  select season_id into v_season from night_market.booths b where b.id = v_booth;
  perform night_market.assert_season_writable(v_season);
  delete from night_market.menus where id = p_menu_id;
  return jsonb_build_object('ok', true, 'menu_id', p_menu_id);
end $$;

create or replace function night_market.delete_booth(p_booth_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_season bigint;
begin
  if not night_market.is_admin() then
    raise exception '부스 삭제는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  select season_id into v_season from night_market.booths b where b.id = p_booth_id;
  if not found then raise exception '부스를 찾을 수 없습니다.'; end if;
  perform night_market.assert_season_writable(v_season);
  if exists (select 1 from night_market.orders o where o.booth_id = p_booth_id) then
    raise exception '이미 주문 기록이 있는 부스는 지울 수 없습니다. 대신 마감(주문 중지)으로 두세요.';
  end if;
  delete from night_market.booths where id = p_booth_id;
  return jsonb_build_object('ok', true, 'booth_id', p_booth_id);
end $$;

create or replace function night_market.seed_booths(p_booths jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_season bigint := night_market.active_season_id();
  v_b jsonb;
  v_m jsonb;
  v_booth bigint;
  v_booth_row night_market.booths%rowtype;
  v_menus int := 0;
  v_booths int := 0;
  v_idx int := 0;
begin
  if not night_market.is_admin() then
    raise exception '관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if v_season is null then raise exception '열려 있는 시즌이 없습니다.' using hint = 'NO_SEASON'; end if;
  if p_booths is null or jsonb_typeof(p_booths) <> 'array' then raise exception '부스 목록이 없습니다.'; end if;

  for v_b in select * from jsonb_array_elements(p_booths) loop
    v_idx := v_idx + 1;
    select * into v_booth_row from night_market.booths b
      where b.season_id = v_season and lower(btrim(b.name)) = lower(btrim(v_b->>'name'));
    if found then
      v_booth := v_booth_row.id;
    else
      insert into night_market.booths (season_id, name, tagline, color, open, sort)
      values (v_season, btrim(v_b->>'name'), nullif(btrim(coalesce(v_b->>'tagline', '')), ''),
              case when coalesce(v_b->>'color', 'cyan') in ('cyan','yellow','green','coral','purple') then v_b->>'color' else 'cyan' end,
              true, v_idx * 10)
      returning id into v_booth;
      v_booths := v_booths + 1;
    end if;

    for v_m in select * from jsonb_array_elements(coalesce(v_b->'menus', '[]'::jsonb)) loop
      if (v_m->>'price') !~ '^[0-9]{1,6}$' then continue; end if;
      if exists (select 1 from night_market.menus mm
                 where mm.booth_id = v_booth and lower(btrim(mm.name)) = lower(btrim(coalesce(v_m->>'name', '')))) then
        continue;
      end if;
      insert into night_market.menus (booth_id, name, price, sort)
      values (v_booth, btrim(v_m->>'name'), (v_m->>'price')::int, v_menus * 10 + 10);
      v_menus := v_menus + 1;
    end loop;
  end loop;

  return jsonb_build_object('booths', v_booths, 'menus', v_menus, 'season_id', v_season);
end $$;

-- ---------------------------------------------------------------- 9. 운영자 · 부스 담당
create or replace function night_market.save_booth_staff(
  p_booth_id bigint,
  p_email text,
  p_name text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_mail text := lower(btrim(coalesce(p_email, '')));
  v_row night_market.booth_staff%rowtype;
  v_season bigint;
begin
  if not night_market.is_admin() then
    raise exception '부스 담당자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if position('@' in v_mail) < 2 then raise exception '이메일을 정확히 적어 주세요.'; end if;
  select season_id into v_season from night_market.booths b where b.id = p_booth_id;
  if not found then raise exception '부스를 찾을 수 없습니다.'; end if;
  perform night_market.assert_season_writable(v_season);

  insert into night_market.booth_staff (season_id, booth_id, email, name)
  values (v_season, p_booth_id, v_mail, nullif(btrim(coalesce(p_name, '')), ''))
  on conflict (booth_id, lower(btrim(email))) do update
    set name = coalesce(excluded.name, night_market.booth_staff.name)
  returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function night_market.member_for_staff(
  p_participant_id bigint,
  p_email text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_part night_market.participants%rowtype;
  v_mail text;
  v_email_added boolean := false;
begin
  if not night_market.is_admin() then
    raise exception '운영자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;

  select * into v_part from night_market.participants p where p.id = p_participant_id for update;
  if not found then
    raise exception '등록된 회원을 찾을 수 없습니다. 참여자 명단을 새로고침해 주세요.' using hint = 'NOT_FOUND';
  end if;
  perform night_market.assert_season_writable(v_part.season_id);

  v_mail := nullif(lower(btrim(coalesce(p_email, ''))), '');
  if v_mail is null then v_mail := nullif(lower(btrim(coalesce(v_part.email, ''))), ''); end if;
  if v_mail is null then
    raise exception '이 회원에게는 등록된 이메일이 없습니다. 학교 이메일을 함께 적어 주세요.' using hint = 'NEED_EMAIL';
  end if;
  if position('@' in v_mail) < 2 then
    raise exception '이메일을 정확히 적어 주세요.' using hint = 'BAD_EMAIL';
  end if;

  if v_part.email is null then
    -- 회원의 지갑 이메일이 비어 있으면 함께 채운다. 다른 회원이 쓰는 이메일이면 거절.
    -- (이메일 중복은 시즌 안에서만 따진다 — 지난 시즌의 같은 이메일은 상관없다)
    if exists (select 1 from night_market.participants q
                where q.season_id = v_part.season_id
                  and q.id <> v_part.id
                  and lower(btrim(coalesce(q.email, ''))) = v_mail) then
      raise exception '그 이메일은 다른 회원의 내 지갑 이메일로 이미 등록되어 있습니다.' using hint = 'EMAIL_TAKEN';
    end if;
    update night_market.participants set email = v_mail where id = v_part.id;
    v_part.email := v_mail;
    v_email_added := true;
  elsif lower(btrim(v_part.email)) <> v_mail then
    raise exception '이 회원에게는 이미 다른 이메일(%)이 등록되어 있습니다.', v_part.email using hint = 'EMAIL_CONFLICT';
  end if;

  return jsonb_build_object(
    'id', v_part.id, 'name', v_part.name, 'kind', v_part.kind, 'grade', v_part.grade,
    'email', v_mail, 'user_id', v_part.user_id, 'email_added', v_email_added
  );
end $$;

create or replace function night_market.save_booth_staff_from_participant(
  p_booth_id bigint,
  p_participant_id bigint,
  p_email text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member jsonb;
  v_row night_market.booth_staff%rowtype;
  v_season bigint;
begin
  if not night_market.is_admin() then
    raise exception '부스 담당자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  select season_id into v_season from night_market.booths b where b.id = p_booth_id;
  if not found then
    raise exception '부스를 찾을 수 없습니다.';
  end if;
  perform night_market.assert_season_writable(v_season);

  v_member := night_market.member_for_staff(p_participant_id, p_email);

  insert into night_market.booth_staff (season_id, booth_id, email, name, user_id)
  values (v_season, p_booth_id, v_member->>'email', nullif(btrim(coalesce(v_member->>'name', '')), ''),
          nullif(v_member->>'user_id', '')::uuid)
  on conflict (booth_id, lower(btrim(email))) do update
    set name = coalesce(night_market.booth_staff.name, excluded.name),
        user_id = coalesce(night_market.booth_staff.user_id, excluded.user_id)
  returning * into v_row;

  return jsonb_build_object('ok', true, 'member', v_member, 'booth_staff', to_jsonb(v_row),
    'email_added', coalesce((v_member->>'email_added')::boolean, false));
end $$;

-- ---------------------------------------------------------------- 10. 초기화 (열린 시즌만)
create or replace function night_market.reset_event(p_confirm text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_season bigint := night_market.active_season_id();
begin
  if not night_market.is_admin() then
    raise exception '행사 초기화는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if btrim(coalesce(p_confirm, '')) <> '초기화' then
    raise exception '확인 문구가 맞지 않습니다. "초기화"를 그대로 적어 주세요.' using hint = 'BAD_CONFIRM';
  end if;
  if v_season is null then raise exception '열려 있는 시즌이 없습니다.' using hint = 'NO_SEASON'; end if;
  delete from night_market.order_items
    where order_id in (select o.id from night_market.orders o where o.season_id = v_season);
  delete from night_market.orders where season_id = v_season;
  delete from night_market.charges where season_id = v_season;
  delete from night_market.participants where season_id = v_season;
  return jsonb_build_object('ok', true, 'season_id', v_season);
end $$;

-- ---------------------------------------------------------------- 11. 읽기 (열린 시즌)
create or replace function night_market.market_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
  v_season bigint := night_market.active_season_id();
  v_name text;
begin
  select s.name into v_name from night_market.seasons s where s.id = v_season;
  select jsonb_build_object(
    'title', (select e.title from night_market.event_settings e where e.id),
    'note', (select e.note from night_market.event_settings e where e.id),
    'season', jsonb_build_object('id', v_season, 'name', v_name, 'active', true),
    'sales', coalesce((select sum(o.total) from night_market.orders o
                        where o.status = 'paid' and o.season_id = v_season), 0),
    'orders', coalesce((select count(*) from night_market.orders o
                         where o.status = 'paid' and o.season_id = v_season), 0),
    'items', coalesce((select sum(oi.qty) from night_market.order_items oi
                        join night_market.orders o on o.id = oi.order_id
                        where o.status = 'paid' and o.season_id = v_season), 0),
    'booths', coalesce((select jsonb_agg(jsonb_build_object(
          'id', t.id, 'name', t.name, 'open', t.open, 'sales', t.sales, 'orders', t.orders))
        from (
          select b.id, b.name, b.open, b.sort,
            coalesce(sum(o.total) filter (where o.status = 'paid'), 0) as sales,
            count(o.id) filter (where o.status = 'paid') as orders
          from night_market.booths b
          left join night_market.orders o on o.booth_id = b.id and o.season_id = v_season
          where b.season_id = v_season
          group by b.id, b.name, b.open, b.sort
          order by sales desc, b.sort
        ) t), '[]'::jsonb)
  ) into v;
  return v;
end $$;

create or replace function night_market.me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_season bigint := night_market.active_season_id();
  v_part night_market.participants%rowtype;
  v_booths jsonb;
  v_name text;
begin
  if v_uid is null then return jsonb_build_object('signed_in', false); end if;
  select s.name into v_name from night_market.seasons s where s.id = v_season;

  select * into v_part from night_market.participants p
    where p.season_id = v_season
      and (p.user_id = v_uid
        or (v_mail is not null and lower(btrim(coalesce(p.email, ''))) = v_mail))
    order by (p.user_id = v_uid) desc, p.id
    limit 1;

  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.sort, b.id), '[]'::jsonb)
    into v_booths
    from night_market.booths b
    where b.season_id = v_season and night_market.is_operator(b.id);

  return jsonb_build_object(
    'signed_in', true,
    'uid', v_uid,
    'email', v_mail,
    'season', jsonb_build_object('id', v_season, 'name', v_name),
    'is_admin', night_market.is_admin(),
    'is_staff', night_market.is_staff_member(),
    'is_operator', night_market.is_any_operator(),
    'bootstrap_needed', (select count(*) = 0 from night_market.staff_members s where s.role = 'admin'),
    'my_booths', v_booths,
    'participant', case when v_part.id is null then null else jsonb_build_object(
        'id', v_part.id, 'name', v_part.name, 'grade', v_part.grade, 'kind', v_part.kind,
        'balance', v_part.balance, 'linked', (v_part.user_id = v_uid)) end
  );
end $$;

create or replace function night_market.roster() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_season bigint := night_market.active_season_id();
begin
  if not night_market.is_any_operator() then
    raise exception '참여자 명단은 부스 담당·운영 교사만 볼 수 있습니다.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'grade', p.grade,
      'kind', p.kind, 'balance', p.balance)
      order by coalesce(p.grade, case p.kind when 'teacher' then 90 else 91 end), p.name)
    from night_market.participants p
    where p.season_id = v_season
  ), '[]'::jsonb);
end $$;

-- 관리 화면에서 지난 시즌 사람의 이력도 볼 수 있다(읽기 전용).
create or replace function night_market.participant_history(p_participant_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_part night_market.participants%rowtype;
begin
  if not night_market.is_any_operator() then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  select * into v_part from night_market.participants p where p.id = p_participant_id;
  if not found then raise exception '참여자를 찾을 수 없습니다.'; end if;
  return jsonb_build_object(
    'participant', jsonb_build_object('id', v_part.id, 'name', v_part.name, 'grade', v_part.grade,
      'balance', v_part.balance, 'kind', v_part.kind),
    'charges', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'amount', c.amount, 'method', c.method, 'note', c.note, 'status', c.status,
        'balance_after', c.balance_after, 'created_at', c.created_at, 'canceled_at', c.canceled_at,
        'cancel_reason', c.cancel_reason) order by c.created_at desc)
      from night_market.charges c where c.participant_id = p_participant_id and c.created_at > now() - interval '400 days'), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'booth', b.name, 'total', o.total, 'status', o.status, 'created_at', o.created_at,
        'canceled_at', o.canceled_at, 'items', coalesce((select jsonb_agg(jsonb_build_object(
            'menu_name', oi.menu_name, 'qty', oi.qty, 'line_total', oi.line_total))
          from night_market.order_items oi where oi.order_id = o.id), '[]'::jsonb)) order by o.created_at desc)
      from night_market.orders o join night_market.booths b on b.id = o.booth_id
      where o.participant_id = p_participant_id and o.created_at > now() - interval '400 days'), '[]'::jsonb)
  );
end $$;

-- 시즌별 최근 충전(내부 도우미 — 화면에는 recent_charges 로만 나간다)
create or replace function night_market.recent_charges_of(p_season_id bigint, p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'participant_id', x.participant_id, 'name', x.name, 'grade', x.grade, 'kind', x.kind,
      'amount', x.amount, 'method', x.method, 'note', x.note, 'status', x.status,
      'balance_after', x.balance_after, 'created_at', x.created_at, 'canceled_at', x.canceled_at) order by x.created_at desc)
    from (
      select c.id, c.participant_id, p.name, p.grade, p.kind, c.amount, c.method, c.note, c.status,
             c.balance_after, c.created_at, c.canceled_at
      from night_market.charges c join night_market.participants p on p.id = c.participant_id
      where c.season_id = p_season_id
      order by c.created_at desc
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
    ) x), '[]'::jsonb);
end $$;

create or replace function night_market.recent_charges(p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not night_market.is_staff_member() then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  return night_market.recent_charges_of(night_market.active_season_id(), p_limit);
end $$;

create or replace function night_market.recent_orders_of(p_season_id bigint, p_booth_id bigint default null, p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'booth_id', x.booth_id, 'booth', x.booth, 'name', x.name, 'grade', x.grade, 'kind', x.kind,
      'total', x.total, 'status', x.status, 'created_at', x.created_at, 'canceled_at', x.canceled_at,
      'items', x.items) order by x.created_at desc)
    from (
      select o.id, o.booth_id, b.name as booth, p.name, p.grade, p.kind, o.total, o.status, o.created_at, o.canceled_at,
        coalesce((select jsonb_agg(jsonb_build_object('menu_name', oi.menu_name, 'qty', oi.qty, 'line_total', oi.line_total))
                  from night_market.order_items oi where oi.order_id = o.id), '[]'::jsonb) as items
      from night_market.orders o
      join night_market.booths b on b.id = o.booth_id
      join night_market.participants p on p.id = o.participant_id
      where o.season_id = p_season_id
        and (p_booth_id is null or o.booth_id = p_booth_id)
      order by o.created_at desc
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
    ) x), '[]'::jsonb);
end $$;

create or replace function night_market.recent_orders(p_booth_id bigint default null, p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_booth_id is not null and not night_market.is_operator(p_booth_id) then
    raise exception '이 부스의 주문을 볼 권한이 없습니다.' using errcode = '42501';
  end if;
  if p_booth_id is null and not night_market.is_admin() then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  return night_market.recent_orders_of(night_market.active_season_id(), p_booth_id, p_limit);
end $$;

create or replace function night_market.my_wallet() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_season bigint := night_market.active_season_id();
  v_part night_market.participants%rowtype;
  v_name text;
begin
  if v_uid is null then return jsonb_build_object('signed_in', false); end if;
  select s.name into v_name from night_market.seasons s where s.id = v_season;
  -- 계정 아이디로 이어진 지갑 → 없으면 관리자가 등록한 이메일로 찾는다 (지금 열린 시즌 안에서만)
  select * into v_part from night_market.participants p
    where p.season_id = v_season
      and ((p.user_id = v_uid)
        or (v_mail is not null and lower(btrim(coalesce(p.email, ''))) = v_mail))
    order by (p.user_id = v_uid) desc, p.id
    limit 1;
  if not found then
    return jsonb_build_object('signed_in', true, 'participant', null, 'email', v_mail,
      'season', jsonb_build_object('id', v_season, 'name', v_name));
  end if;
  return jsonb_build_object(
    'signed_in', true, 'email', v_mail,
    'season', jsonb_build_object('id', v_season, 'name', v_name),
    'participant', jsonb_build_object('id', v_part.id, 'name', v_part.name, 'grade', v_part.grade,
      'kind', v_part.kind, 'balance', v_part.balance, 'linked', (v_part.user_id = v_uid or v_mail is not null)),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'amount', c.amount, 'method', c.method,
        'status', c.status, 'created_at', c.created_at) order by c.created_at desc)
      from night_market.charges c where c.participant_id = v_part.id and c.created_at > now() - interval '400 days'), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'booth', b.name, 'total', o.total,
        'status', o.status, 'created_at', o.created_at) order by o.created_at desc)
      from night_market.orders o join night_market.booths b on b.id = o.booth_id
      where o.participant_id = v_part.id and o.created_at > now() - interval '400 days'), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------- 12. 관리 화면(시즌 골라 보기)
-- p_season_id 를 넘기면 그 시즌(보관된 지난 시즌 포함)의 통계·참여자·부스·매출을 돌려주고,
-- 생략하면 지금 열려 있는 시즌을 돌려준다. 읽기 전용 시즌도 그대로 조회된다.
drop function if exists night_market.admin_overview();
create or replace function night_market.admin_overview(p_season_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_season bigint := coalesce(p_season_id, night_market.active_season_id());
  v_row night_market.seasons%rowtype;
  v_charged bigint;
  v_spent bigint;
  v_balance bigint;
  v_orders int;
  v_canceled_orders int;
  v_parts int;
  v_with_money int;
begin
  if not night_market.is_admin() then
    raise exception '관리자만 볼 수 있습니다.' using errcode = '42501';
  end if;
  select * into v_row from night_market.seasons s where s.id = v_season;
  if not found then
    raise exception '시즌을 찾을 수 없습니다.' using hint = 'NO_SEASON';
  end if;

  select coalesce(sum(c.amount), 0) into v_charged
    from night_market.charges c where c.status = 'active' and c.season_id = v_season;
  select coalesce(sum(o.total), 0), count(*) into v_spent, v_orders
    from night_market.orders o where o.status = 'paid' and o.season_id = v_season;
  select count(*) into v_canceled_orders
    from night_market.orders o where o.status = 'canceled' and o.season_id = v_season;
  select coalesce(sum(p.balance), 0), count(*), count(*) filter (where p.balance > 0)
    into v_balance, v_parts, v_with_money
    from night_market.participants p where p.season_id = v_season;

  return jsonb_build_object(
    'season', jsonb_build_object(
      'id', v_row.id, 'name', v_row.name, 'is_active', v_row.is_active, 'status', v_row.status,
      'created_at', v_row.created_at, 'closed_at', v_row.closed_at, 'read_only', not v_row.is_active),
    'totals', jsonb_build_object(
      'charged', v_charged, 'spent', v_spent, 'balance', v_balance,
      'diff', v_charged - v_spent - v_balance,
      'orders', v_orders, 'canceled_orders', v_canceled_orders,
      'participants', v_parts, 'with_money', v_with_money
    ),
    'participants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'grade', t.grade, 'kind', t.kind, 'email', t.email, 'balance', t.balance,
        'charged', t.charged, 'spent', t.spent, 'orders', t.orders, 'last_at', t.last_at
      ) order by coalesce(t.grade, case t.kind when 'teacher' then 90 else 91 end), t.name)
      from (
        select p.id, p.name, p.grade, p.kind, p.email, p.balance,
          coalesce((select sum(c.amount) from night_market.charges c where c.participant_id = p.id and c.status = 'active'), 0) as charged,
          coalesce((select sum(o.total) from night_market.orders o where o.participant_id = p.id and o.status = 'paid'), 0) as spent,
          (select count(*) from night_market.orders o where o.participant_id = p.id and o.status = 'paid') as orders,
          greatest(
            coalesce((select max(c.created_at) from night_market.charges c where c.participant_id = p.id), 'epoch'::timestamptz),
            coalesce((select max(o.created_at) from night_market.orders o where o.participant_id = p.id), 'epoch'::timestamptz)
          ) as last_at
        from night_market.participants p
        where p.season_id = v_season
      ) t), '[]'::jsonb),
    'booth_sales', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.name, 'open', b.open, 'color', b.color,
        'revenue', coalesce(s.revenue, 0), 'orders', coalesce(s.orders, 0),
        'menus', (select count(*) from night_market.menus m where m.booth_id = b.id))
        order by coalesce(s.revenue, 0) desc, b.sort)
      from night_market.booths b
      left join (
        select o.booth_id, sum(o.total) as revenue, count(*) as orders
        from night_market.orders o where o.status = 'paid' and o.season_id = v_season group by o.booth_id
      ) s on s.booth_id = b.id
      where b.season_id = v_season), '[]'::jsonb),
    'menu_sales', coalesce((
      select jsonb_agg(jsonb_build_object(
        'booth', x.booth, 'name', x.menu_name, 'qty', x.qty, 'revenue', x.revenue, 'price', x.price,
        'sold_out', x.sold_out) order by x.revenue desc)
      from (
        select b.name as booth, m.name as menu_name, m.price, m.sold_out,
               coalesce(sum(oi.qty) filter (where o.id is not null), 0) as qty,
               coalesce(sum(oi.line_total) filter (where o.id is not null), 0) as revenue
        from night_market.menus m
        join night_market.booths b on b.id = m.booth_id
        left join night_market.order_items oi on oi.menu_id = m.id
        left join night_market.orders o on o.id = oi.order_id and o.status = 'paid' and o.season_id = v_season
        where b.season_id = v_season
        group by b.name, m.name, m.price, m.sold_out, b.sort, m.sort
      ) x), '[]'::jsonb),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'email', s.email, 'name', s.name,
        'role', s.role, 'linked', (s.user_id is not null)) order by s.role, s.email)
      from night_market.staff_members s), '[]'::jsonb),
    'booth_staff', coalesce((select jsonb_agg(jsonb_build_object('id', bs.id, 'booth_id', bs.booth_id,
        'booth', b.name, 'email', bs.email, 'name', bs.name, 'linked', (bs.user_id is not null)) order by b.sort, bs.email)
      from night_market.booth_staff bs join night_market.booths b on b.id = bs.booth_id
      where b.season_id = v_season), '[]'::jsonb),
    'recent_charges', night_market.recent_charges_of(v_season, 20),
    'recent_orders', night_market.recent_orders_of(v_season, null, 30)
  );
end $$;

-- 시즌 목록 + 시즌별 요약(참여자 수·총 충전·총 사용·주문 건수)
create or replace function night_market.admin_list_seasons() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not night_market.is_admin() then
    raise exception '관리자만 볼 수 있습니다.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'active_season_id', night_market.active_season_id(),
    'seasons', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'is_active', s.is_active, 'status', s.status,
        'created_at', s.created_at, 'closed_at', s.closed_at,
        'participants', coalesce(p.cnt, 0), 'with_money', coalesce(p.with_money, 0), 'balance', coalesce(p.bal, 0),
        'charged', coalesce(c.total, 0), 'spent', coalesce(o.total, 0), 'orders', coalesce(o.cnt, 0)
      ) order by s.created_at desc, s.id desc)
      from night_market.seasons s
      left join lateral (
        select count(*) as cnt, count(*) filter (where pt.balance > 0) as with_money, coalesce(sum(pt.balance), 0) as bal
        from night_market.participants pt where pt.season_id = s.id
      ) p on true
      left join lateral (
        select coalesce(sum(ch.amount), 0) as total
        from night_market.charges ch where ch.season_id = s.id and ch.status = 'active'
      ) c on true
      left join lateral (
        select coalesce(sum(od.total), 0) as total, count(*) as cnt
        from night_market.orders od where od.season_id = s.id and od.status = 'paid'
      ) o on true
    ), '[]'::jsonb)
  );
end $$;

-- 새 시즌 열기: 지금 시즌은 보관(archived)으로 내리고 새 시즌을 바로 연다.
-- p_copy_members 면 회원 명단을 잔액 0원으로 복사하고(이메일·계정 포함),
-- p_copy_booths 면 부스 틀을( p_copy_menus 면 메뉴·사진까지 ) 복사한다. 부스 담당자도 함께.
create or replace function night_market.admin_create_season(
  p_name text,
  p_copy_members boolean default true,
  p_copy_booths boolean default false,
  p_copy_menus boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_from bigint := night_market.active_season_id();
  v_row night_market.seasons%rowtype;
  v_b night_market.booths%rowtype;
  v_m night_market.menus%rowtype;
  v_new_booth bigint;
  v_new_menu bigint;
  v_members int := 0;
  v_booths int := 0;
  v_menus int := 0;
  v_booth_staff int := 0;
  v_added int := 0;
begin
  if not night_market.is_admin() then
    raise exception '시즌 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    raise exception '시즌 이름을 1~40자로 적어 주세요.' using hint = 'BAD_NAME';
  end if;

  -- 지금 열려 있는 시즌을 보관으로 내린다(장부는 그대로 남는다).
  update night_market.seasons
    set is_active = false, status = 'archived', closed_at = coalesce(closed_at, now())
    where is_active;

  insert into night_market.seasons (name, is_active, status)
  values (v_name, true, 'active')
  returning * into v_row;

  if coalesce(p_copy_members, true) and v_from is not null then
    insert into night_market.participants (season_id, name, grade, kind, email, user_id, note, created_by)
    select v_row.id, p.name, p.grade, p.kind, p.email, p.user_id, p.note, v_uid
      from night_market.participants p
     where p.season_id = v_from
     order by p.id;
    get diagnostics v_members = row_count;
  end if;

  if coalesce(p_copy_booths, false) and v_from is not null then
    for v_b in select * from night_market.booths where season_id = v_from order by sort, id loop
      insert into night_market.booths (season_id, name, tagline, color, open, sort)
      values (v_row.id, v_b.name, v_b.tagline, v_b.color, v_b.open, v_b.sort)
      returning id into v_new_booth;
      v_booths := v_booths + 1;

      if coalesce(p_copy_menus, false) then
        for v_m in select * from night_market.menus where booth_id = v_b.id order by sort, id loop
          insert into night_market.menus (booth_id, name, price, sold_out, sort, image_url, has_image)
          values (v_new_booth, v_m.name, v_m.price, false, v_m.sort, v_m.image_url, v_m.has_image)
          returning id into v_new_menu;
          insert into night_market.menu_images (menu_id, mime, bytes, width, height)
          select v_new_menu, i.mime, i.bytes, i.width, i.height
            from night_market.menu_images i where i.menu_id = v_m.id
          on conflict (menu_id) do nothing;
          v_menus := v_menus + 1;
        end loop;
      end if;

      insert into night_market.booth_staff (season_id, booth_id, email, name)
      select v_row.id, v_new_booth, bs.email, bs.name
        from night_market.booth_staff bs where bs.booth_id = v_b.id
      on conflict (booth_id, lower(btrim(email))) do nothing;
      get diagnostics v_added = row_count;
      v_booth_staff := v_booth_staff + v_added;
    end loop;
  end if;

  return jsonb_build_object('ok', true,
    'season', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'is_active', true, 'status', 'active',
      'created_at', v_row.created_at, 'closed_at', null, 'read_only', false),
    'previous_season_id', v_from,
    'copied', jsonb_build_object('members', v_members, 'booths', v_booths, 'menus', v_menus,
      'booth_staff', v_booth_staff));
end $$;

-- 시즌 전환: 보관된 시즌을 다시 열 수도 있다(그때부터 수정 가능).
create or replace function night_market.admin_switch_season(p_season_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row night_market.seasons%rowtype;
  v_current bigint := night_market.active_season_id();
begin
  if not night_market.is_admin() then
    raise exception '시즌 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  select * into v_row from night_market.seasons s where s.id = p_season_id;
  if not found then
    raise exception '시즌을 찾을 수 없습니다.' using hint = 'NO_SEASON';
  end if;
  if v_row.is_active then
    return jsonb_build_object('ok', true, 'changed', false, 'season', to_jsonb(v_row));
  end if;

  update night_market.seasons
    set is_active = false, status = 'archived', closed_at = coalesce(closed_at, now())
    where is_active;
  update night_market.seasons
    set is_active = true, status = 'active', closed_at = null
    where id = p_season_id
    returning * into v_row;

  return jsonb_build_object('ok', true, 'changed', true, 'previous_season_id', v_current,
'season', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'is_active', true, 'status', 'active',
      'created_at', v_row.created_at, 'closed_at', null, 'read_only', false));
end $$;

-- 시즌 이름 수정(지난 시즌 이름도 고칠 수 있다)
create or replace function night_market.admin_rename_season(p_season_id bigint, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_row night_market.seasons%rowtype;
begin
  if not night_market.is_admin() then
    raise exception '시즌 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    raise exception '시즌 이름을 1~40자로 적어 주세요.' using hint = 'BAD_NAME';
  end if;
  update night_market.seasons set name = v_name where id = p_season_id returning * into v_row;
  if not found then
    raise exception '시즌을 찾을 수 없습니다.' using hint = 'NO_SEASON';
  end if;
  return jsonb_build_object('ok', true, 'season', jsonb_build_object(
    'id', v_row.id, 'name', v_row.name, 'is_active', v_row.is_active, 'status', v_row.status,
    'created_at', v_row.created_at, 'closed_at', v_row.closed_at, 'read_only', not v_row.is_active));
end $$;

-- ---------------------------------------------------------------- 13. 권한(실행)
-- 새로 만들었거나 다시 만든(drop→create) 함수는 기본이 '누구나 실행'이라 반드시 막는다.
revoke all on function night_market.assert_season_writable(bigint) from public;
revoke all on function night_market.season_writable(bigint) from public;
revoke all on function night_market.recent_charges_of(bigint, integer) from public;
revoke all on function night_market.recent_orders_of(bigint, bigint, integer) from public;

do $$
begin
  begin execute 'revoke all on function night_market.assert_season_writable(bigint) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.assert_season_writable(bigint) from authenticated'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.season_writable(bigint) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.season_writable(bigint) from authenticated'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_charges_of(bigint, integer) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_charges_of(bigint, integer) from authenticated'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_orders_of(bigint, bigint, integer) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_orders_of(bigint, bigint, integer) from authenticated'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_overview(bigint) from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_overview(bigint) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.import_participants(jsonb, text) from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.import_participants(jsonb, text) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.save_menu(bigint, bigint, text, integer, boolean, integer, text) from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.save_menu(bigint, bigint, text, integer, boolean, integer, text) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_list_seasons() from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_list_seasons() from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_create_season(text, boolean, boolean, boolean) from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_create_season(text, boolean, boolean, boolean) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_switch_season(bigint) from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_switch_season(bigint) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_rename_season(bigint, text) from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_rename_season(bigint, text) from anon'; exception when undefined_object then null; end;
end $$;

-- 시즌 이름·id 는 손님 화면(상단 시즌 이름)도 알아야 하므로 공개 함수에만 실행 권한을 준다.
grant execute on function night_market.active_season_id() to anon, authenticated;

grant execute on function night_market.admin_list_seasons() to authenticated;
grant execute on function night_market.admin_create_season(text, boolean, boolean, boolean) to authenticated;
grant execute on function night_market.admin_switch_season(bigint) to authenticated;
grant execute on function night_market.admin_rename_season(bigint, text) to authenticated;
grant execute on function night_market.admin_overview(bigint) to authenticated;

-- drop→create 로 다시 만든 함수는 실행 권한을 다시 준다(예전 앱 화면도 그대로 동작).
grant execute on function night_market.import_participants(jsonb, text) to authenticated;
grant execute on function night_market.save_menu(bigint, bigint, text, integer, boolean, integer, text) to authenticated;
