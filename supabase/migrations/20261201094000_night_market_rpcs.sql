-- 별무리 야시장 — 결제·충전·취소·관리 함수(RPC)
-- · 돈이 움직이는 일은 전부 여기(서버)에서 한다. 브라우저는 표를 직접 고칠 수 없다.
-- · 결제는 참여자 행을 `for update` 로 잠그고 잔액을 확인한 뒤 차감한다.
--     동시에 두 부스에서 같은 사람을 결제해도 한 건씩 차례로 처리되어 잔액이 -가 되지 않는다.
--     (게다가 participants.balance 에 check (balance >= 0) 이 걸려 있어 DB 가 마지막으로 막아 준다)
-- · 모든 함수는 security definer + `set search_path = ''` 이고, 맨 앞에서 bmr.uid() 기준 권한을 확인한다.

-- ---------------------------------------------------------------- 권한 도우미
create or replace function night_market.is_bmr_staff() returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((select bmr.is_staff()), false);
exception when others then
  return false;
end $$;

-- 이 앱의 관리자: ① BMR APPS 관리자 ② 이 앱 관리자 명부(이메일 또는 계정)
create or replace function night_market.is_admin() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_platform boolean := false;
begin
  if v_uid is null then return false; end if;
  begin
    v_platform := coalesce((select bmr.is_admin()), false);
  exception when others then
    v_platform := false;
  end;
  if v_platform then return true; end if;
  return exists (
    select 1 from night_market.staff_members s
    where s.role = 'admin'
      and (s.user_id = v_uid or (v_mail is not null and lower(btrim(s.email)) = v_mail))
  );
end $$;

-- 이 앱의 교사·운영자 명부에 있는 사람(부스 담당 학생 제외) — 충전소를 쓸 수 있다.
create or replace function night_market.is_staff_member() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
begin
  if v_uid is null then return false; end if;
  if night_market.is_admin() then return true; end if;
  return exists (
    select 1 from night_market.staff_members s
    where s.user_id = v_uid or (v_mail is not null and lower(btrim(s.email)) = v_mail)
  );
end $$;

-- 부스 하나의 담당자(결제·메뉴 관리) 인지
create or replace function night_market.is_operator(p_booth bigint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
begin
  if v_uid is null or p_booth is null then return false; end if;
  if night_market.is_admin() then return true; end if;
  return exists (
    select 1 from night_market.booth_staff bs
    where bs.booth_id = p_booth
      and (bs.user_id = v_uid or (v_mail is not null and lower(btrim(bs.email)) = v_mail))
  );
end $$;

-- 부스 하나라도 맡고 있는지(참여자 검색·명단 조회용)
create or replace function night_market.is_any_operator() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
begin
  if v_uid is null then return false; end if;
  if night_market.is_staff_member() then return true; end if;
  return exists (
    select 1 from night_market.booth_staff bs
    where bs.user_id = v_uid or (v_mail is not null and lower(btrim(bs.email)) = v_mail)
  );
end $$;

-- 첫 관리자 등록: 이 앱에 관리자가 한 명도 없을 때, BMR APPS 승인 개발자만 본인을 관리자로 올릴 수 있다.
create or replace function night_market.claim_admin(p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
begin
  if v_uid is null or v_mail is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if exists (select 1 from night_market.staff_members s where s.role = 'admin') then
    raise exception '이미 관리자가 있습니다. 기존 관리자에게 권한을 요청해 주세요.' using errcode = '42501';
  end if;
  -- 처음 한 번은 학교 계정(@bmrschool.org)이나 BMR APPS 승인 개발자만 관리자가 될 수 있다.
  if not (night_market.is_bmr_staff() or v_mail like '%@bmrschool.org') then
    raise exception '첫 관리자는 학교 계정(@bmrschool.org)이나 BMR APPS 승인 개발자만 등록할 수 있습니다.' using errcode = '42501';
  end if;
  insert into night_market.staff_members (email, name, role, user_id)
  values (v_mail, nullif(btrim(coalesce(p_name, '')), ''), 'admin', v_uid);
  return jsonb_build_object('ok', true, 'email', v_mail);
end $$;

-- 로그인할 때 한 번: 이메일로 미리 등록해 둔 운영자·부스 담당 줄에 내 계정 아이디를 붙인다.
create or replace function night_market.bind_my_account() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_staff int := 0;
  v_booth int := 0;
begin
  if v_uid is null or v_mail is null then return jsonb_build_object('staff', 0, 'booths', 0); end if;
  update night_market.staff_members s set user_id = v_uid
    where s.user_id is null and lower(btrim(s.email)) = v_mail;
  get diagnostics v_staff = row_count;
  update night_market.booth_staff b set user_id = v_uid
    where b.user_id is null and lower(btrim(b.email)) = v_mail;
  get diagnostics v_booth = row_count;
  return jsonb_build_object('staff', v_staff, 'booths', v_booth);
end $$;

-- ---------------------------------------------------------------- 충전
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

  v_balance := v_part.balance + p_amount;
  update night_market.participants set balance = v_balance where id = v_part.id;

  insert into night_market.charges (participant_id, amount, method, note, balance_after, created_by)
  values (v_part.id, p_amount, v_method, nullif(left(btrim(coalesce(p_note, '')), 200), ''), v_balance, v_uid)
  returning id into v_id;

  return jsonb_build_object(
    'charge_id', v_id, 'participant_id', v_part.id, 'name', v_part.name, 'grade', v_part.grade,
    'amount', p_amount, 'balance', v_balance, 'method', v_method
  );
end $$;

-- 충전 취소: 그 돈이 아직 남아 있을 때(현재 잔액 >= 충전액)만 되돌린다.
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
  if v_ch.status <> 'active' then raise exception '이미 취소된 충전입니다.' using hint = 'ALREADY_CANCELED'; end if;

  select * into v_part from night_market.participants p where p.id = v_ch.participant_id for update;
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

-- ---------------------------------------------------------------- 결제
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
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if p_booth_id is null then raise exception '부스를 먼저 골라 주세요.'; end if;
  if not night_market.is_operator(p_booth_id) then
    raise exception '이 부스의 결제 권한이 없습니다.' using errcode = '42501';
  end if;
  if not exists (select 1 from night_market.booths b where b.id = p_booth_id and b.open) then
    raise exception '지금은 주문을 받지 않는 부스입니다.' using hint = 'BOOTH_CLOSED';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '담은 메뉴가 없습니다.' using hint = 'EMPTY_CART';
  end if;

  -- 참여자 행을 잠근다. 이 잠금이 동시 결제를 한 줄로 세워 잔액을 지킨다.
  select * into v_part from night_market.participants p where p.id = p_participant_id for update;
  if not found then raise exception '참여자를 찾을 수 없습니다.' using hint = 'NO_PARTICIPANT'; end if;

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

  insert into night_market.orders (booth_id, participant_id, total, balance_after, note, created_by)
  values (p_booth_id, v_part.id, v_total, v_balance, nullif(left(btrim(coalesce(p_note, '')), 200), ''), v_uid)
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

-- 주문 취소(전액 환불): 결제했던 사람의 잔액을 그대로 되돌린다.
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

-- ---------------------------------------------------------------- 참여자
create or replace function night_market.add_participant(
  p_name text,
  p_grade integer default null,
  p_kind text default 'student',
  p_email text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_grade smallint := case when p_grade is null then null else p_grade::smallint end;
  v_kind text := case when coalesce(p_kind, 'student') in ('student', 'teacher', 'guest') then p_kind else 'student' end;
  v_row  night_market.participants%rowtype;
  v_created boolean := false;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_any_operator() then
    raise exception '참여자를 등록할 권한이 없습니다.' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 30 then
    raise exception '이름을 1~30자로 적어 주세요.' using hint = 'BAD_NAME';
  end if;

  select * into v_row from night_market.participants p
    where coalesce(p.grade, 0) = coalesce(v_grade, 0) and lower(btrim(p.name)) = lower(v_name);
  if found then
    return jsonb_build_object('created', false,
      'participant', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'grade', v_row.grade,
        'kind', v_row.kind, 'balance', v_row.balance));
  end if;

  insert into night_market.participants (name, grade, kind, email, created_by)
  values (v_name, v_grade, v_kind, nullif(lower(btrim(coalesce(p_email, ''))), ''), v_uid)
  returning * into v_row;
  v_created := true;

  return jsonb_build_object('created', v_created,
    'participant', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'grade', v_row.grade,
      'kind', v_row.kind, 'balance', v_row.balance));
end $$;

-- 참여자 명단 일괄 등록. p_rows = [{"name":"김이삭","grade":10,"amount":10000,"note":"현금"}, …]
create or replace function night_market.import_participants(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_row jsonb;
  v_name text;
  v_grade smallint;
  v_amount int;
  v_part night_market.participants%rowtype;
  v_added int := 0;
  v_skipped int := 0;
  v_charged int := 0;
  v_total_charged bigint := 0;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_staff_member() then
    raise exception '명단 등록은 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception '등록할 명단이 없습니다.' using hint = 'EMPTY';
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_name := btrim(coalesce(v_row->>'name', ''));
    v_grade := case when (v_row->>'grade') ~ '^[0-9]{1,2}$' then ((v_row->>'grade')::int)::smallint else null end;
    v_amount := case when (v_row->>'amount') ~ '^[0-9]{1,7}$' then (v_row->>'amount')::int else 0 end;
    if char_length(v_name) = 0 or char_length(v_name) > 30 then continue; end if;

    select * into v_part from night_market.participants p
      where coalesce(p.grade, 0) = coalesce(v_grade, 0) and lower(btrim(p.name)) = lower(v_name);
    if found then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into night_market.participants (name, grade, kind, created_by)
    values (v_name, v_grade, 'student', v_uid) returning * into v_part;
    v_added := v_added + 1;

    if v_amount > 0 then
      insert into night_market.charges (participant_id, amount, method, note, balance_after, created_by)
      values (v_part.id, v_amount, 'cash', coalesce(nullif(btrim(v_row->>'note'), ''), '명단 불러오기'), v_amount, v_uid);
      update night_market.participants set balance = balance + v_amount where id = v_part.id;
      v_charged := v_charged + 1;
      v_total_charged := v_total_charged + v_amount;
    end if;
  end loop;

  return jsonb_build_object('added', v_added, 'skipped', v_skipped,
    'charged', v_charged, 'charged_amount', v_total_charged);
end $$;

-- ---------------------------------------------------------------- 부스·메뉴 관리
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
  v_uid uuid := night_market.current_uid();
  v_row night_market.booths%rowtype;
  v_color text := case when coalesce(p_color, 'cyan') in ('cyan', 'yellow', 'green', 'coral', 'purple') then p_color else 'cyan' end;
begin
  if not night_market.is_admin() then
    raise exception '부스 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) < 1 then raise exception '부스 이름을 적어 주세요.'; end if;

  if p_id is null then
    insert into night_market.booths (name, tagline, color, open, sort)
    values (btrim(p_name), nullif(btrim(coalesce(p_tagline, '')), ''), v_color, coalesce(p_open, true),
            coalesce(p_sort, (select coalesce(max(sort), 0) + 10 from night_market.booths)))
    returning * into v_row;
  else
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

create or replace function night_market.save_menu(
  p_id bigint default null,
  p_booth_id bigint default null,
  p_name text default null,
  p_price integer default null,
  p_sold_out boolean default false,
  p_sort integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row night_market.menus%rowtype;
  v_booth bigint := p_booth_id;
begin
  if p_id is not null then
    select booth_id into v_booth from night_market.menus m where m.id = p_id;
    if not found then raise exception '메뉴를 찾을 수 없습니다.'; end if;
  end if;
  if not night_market.is_admin() and not night_market.is_operator(v_booth) then
    raise exception '이 부스의 메뉴를 고칠 권한이 없습니다.' using errcode = '42501';
  end if;
  if p_id is null and v_booth is null then raise exception '부스를 골라 주세요.'; end if;
  if p_id is null and (char_length(btrim(coalesce(p_name, ''))) < 1 or p_price is null or p_price <= 0) then
    raise exception '메뉴 이름과 가격을 적어 주세요.';
  end if;
  if p_price is not null and (p_price <= 0 or p_price > 100000) then raise exception '가격이 올바르지 않습니다.'; end if;

  if p_id is null then
    insert into night_market.menus (booth_id, name, price, sold_out, sort)
    values (v_booth, btrim(p_name), p_price, coalesce(p_sold_out, false),
            coalesce(p_sort, (select coalesce(max(sort), 0) + 10 from night_market.menus where booth_id = v_booth)))
    returning * into v_row;
  else
    update night_market.menus
      set name = coalesce(nullif(btrim(coalesce(p_name, '')), ''), name),
          price = coalesce(p_price, price),
          sold_out = coalesce(p_sold_out, sold_out),
          sort = coalesce(p_sort, sort)
      where id = p_id
      returning * into v_row;
  end if;
  return to_jsonb(v_row);
end $$;

create or replace function night_market.set_sold_out(p_menu_id bigint, p_sold_out boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row night_market.menus%rowtype;
begin
  select * into v_row from night_market.menus m where m.id = p_menu_id;
  if not found then raise exception '메뉴를 찾을 수 없습니다.'; end if;
  if not night_market.is_admin() and not night_market.is_operator(v_row.booth_id) then
    raise exception '이 부스의 메뉴를 고칠 권한이 없습니다.' using errcode = '42501';
  end if;
  update night_market.menus set sold_out = coalesce(p_sold_out, false) where id = p_menu_id returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function night_market.delete_menu(p_menu_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_booth bigint;
begin
  select booth_id into v_booth from night_market.menus m where m.id = p_menu_id;
  if not found then raise exception '메뉴를 찾을 수 없습니다.'; end if;
  if not night_market.is_admin() then
    raise exception '메뉴 삭제는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  delete from night_market.menus where id = p_menu_id;
  return jsonb_build_object('ok', true, 'menu_id', p_menu_id);
end $$;

create or replace function night_market.delete_booth(p_booth_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not night_market.is_admin() then
    raise exception '부스 삭제는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if exists (select 1 from night_market.orders o where o.booth_id = p_booth_id) then
    raise exception '이미 주문 기록이 있는 부스는 지울 수 없습니다. 대신 마감(주문 중지)으로 두세요.';
  end if;
  delete from night_market.booths where id = p_booth_id;
  return jsonb_build_object('ok', true, 'booth_id', p_booth_id);
end $$;

-- 부스·메뉴 한꺼번에 넣기(시트에서 뽑은 기본 부스 10개). 이미 있는 이름은 건너뛴다.
create or replace function night_market.seed_booths(p_booths jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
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
  if p_booths is null or jsonb_typeof(p_booths) <> 'array' then raise exception '부스 목록이 없습니다.'; end if;

  for v_b in select * from jsonb_array_elements(p_booths) loop
    v_idx := v_idx + 1;
    select * into v_booth_row from night_market.booths b where lower(btrim(b.name)) = lower(btrim(v_b->>'name'));
    if found then
      v_booth := v_booth_row.id;
    else
      insert into night_market.booths (name, tagline, color, open, sort)
      values (btrim(v_b->>'name'), nullif(btrim(coalesce(v_b->>'tagline', '')), ''),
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

  return jsonb_build_object('booths', v_booths, 'menus', v_menus);
end $$;

-- ---------------------------------------------------------------- 운영자 지정
create or replace function night_market.save_staff(
  p_email text,
  p_name text default null,
  p_role text default 'operator'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_mail text := lower(btrim(coalesce(p_email, '')));
  v_row night_market.staff_members%rowtype;
begin
  if not night_market.is_admin() then
    raise exception '운영자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if position('@' in v_mail) < 2 then raise exception '이메일을 정확히 적어 주세요.'; end if;
  if coalesce(p_role, 'operator') not in ('admin', 'operator') then raise exception '권한 값이 올바르지 않습니다.'; end if;

  insert into night_market.staff_members (email, name, role)
  values (v_mail, nullif(btrim(coalesce(p_name, '')), ''), p_role)
  on conflict (lower(btrim(email))) do update
    set name = coalesce(excluded.name, night_market.staff_members.name), role = excluded.role
  returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function night_market.remove_staff(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not night_market.is_admin() then
    raise exception '운영자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if exists (select 1 from night_market.staff_members s where s.id = p_id and s.user_id = night_market.current_uid()) then
    raise exception '본인 권한은 스스로 뺄 수 없습니다.';
  end if;
  delete from night_market.staff_members where id = p_id;
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

create or replace function night_market.save_booth_staff(
  p_booth_id bigint,
  p_email text,
  p_name text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_mail text := lower(btrim(coalesce(p_email, '')));
  v_row night_market.booth_staff%rowtype;
begin
  if not night_market.is_admin() then
    raise exception '부스 담당자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if position('@' in v_mail) < 2 then raise exception '이메일을 정확히 적어 주세요.'; end if;
  if not exists (select 1 from night_market.booths b where b.id = p_booth_id) then raise exception '부스를 찾을 수 없습니다.'; end if;

  insert into night_market.booth_staff (booth_id, email, name) values (p_booth_id, v_mail, nullif(btrim(coalesce(p_name, '')), ''))
  on conflict (booth_id, lower(btrim(email))) do update set name = coalesce(excluded.name, night_market.booth_staff.name)
  returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function night_market.remove_booth_staff(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not night_market.is_admin() then
    raise exception '부스 담당자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  delete from night_market.booth_staff where id = p_id;
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

-- ---------------------------------------------------------------- 행사 초기화
-- 충전·주문·참여자만 지운다. 부스·메뉴·운영자는 남긴다. 확인 문구를 그대로 받아야 실행된다.
create or replace function night_market.reset_event(p_confirm text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not night_market.is_admin() then
    raise exception '행사 초기화는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if btrim(coalesce(p_confirm, '')) <> '초기화' then
    raise exception '확인 문구가 맞지 않습니다. "초기화"를 그대로 적어 주세요.' using hint = 'BAD_CONFIRM';
  end if;
  delete from night_market.order_items;
  delete from night_market.orders;
  delete from night_market.charges;
  delete from night_market.participants;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- 읽기(공개)
-- 로그인하지 않아도 보이는 야시장 요약: 총 매출·주문 수·부스 순위만. 개인 이름·잔액은 넣지 않는다.
create or replace function night_market.market_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
    'title', (select s.title from night_market.event_settings s where s.id),
    'note', (select s.note from night_market.event_settings s where s.id),
    'sales', coalesce((select sum(o.total) from night_market.orders o where o.status = 'paid'), 0),
    'orders', coalesce((select count(*) from night_market.orders o where o.status = 'paid'), 0),
    'items', coalesce((select sum(oi.qty) from night_market.order_items oi
                        join night_market.orders o on o.id = oi.order_id where o.status = 'paid'), 0),
    'booths', coalesce((select jsonb_agg(jsonb_build_object(
          'id', t.id, 'name', t.name, 'open', t.open, 'sales', t.sales, 'orders', t.orders))
        from (
          select b.id, b.name, b.open, b.sort,
            coalesce(sum(o.total) filter (where o.status = 'paid'), 0) as sales,
            count(o.id) filter (where o.status = 'paid') as orders
          from night_market.booths b
          left join night_market.orders o on o.booth_id = b.id
          group by b.id, b.name, b.open, b.sort
          order by sales desc, b.sort
        ) t), '[]'::jsonb)
  ) into v;
  return v;
end $$;

-- ---------------------------------------------------------------- 읽기(로그인)
create or replace function night_market.me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_part night_market.participants%rowtype;
  v_booths jsonb;
begin
  if v_uid is null then return jsonb_build_object('signed_in', false); end if;

  select * into v_part from night_market.participants p
    where p.user_id = v_uid
       or (p.user_id is null and v_mail is not null and lower(btrim(coalesce(p.email, ''))) = v_mail)
    limit 1;

  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.sort, b.id), '[]'::jsonb)
    into v_booths
    from night_market.booths b
    where night_market.is_operator(b.id);

  return jsonb_build_object(
    'signed_in', true,
    'uid', v_uid,
    'email', v_mail,
    'is_admin', night_market.is_admin(),
    'is_staff', night_market.is_staff_member(),
    'is_operator', night_market.is_any_operator(),
    'my_booths', v_booths,
    'participant', case when v_part.id is null then null else jsonb_build_object(
        'id', v_part.id, 'name', v_part.name, 'grade', v_part.grade, 'kind', v_part.kind,
        'balance', v_part.balance, 'linked', (v_part.user_id = v_uid)) end
  );
end $$;

-- POS용 참여자 명단(부스 담당·운영 교사만)
create or replace function night_market.roster() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not night_market.is_any_operator() then
    raise exception '참여자 명단은 부스 담당·운영 교사만 볼 수 있습니다.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'grade', p.grade,
      'kind', p.kind, 'balance', p.balance) order by coalesce(p.grade, 99), p.name)
    from night_market.participants p
  ), '[]'::jsonb);
end $$;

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
      from night_market.charges c where c.participant_id = p_participant_id and c.created_at > now() - interval '14 days'), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'booth', b.name, 'total', o.total, 'status', o.status, 'created_at', o.created_at,
        'canceled_at', o.canceled_at, 'items', coalesce((select jsonb_agg(jsonb_build_object(
            'menu_name', oi.menu_name, 'qty', oi.qty, 'line_total', oi.line_total))
          from night_market.order_items oi where oi.order_id = o.id), '[]'::jsonb)) order by o.created_at desc)
      from night_market.orders o join night_market.booths b on b.id = o.booth_id
      where o.participant_id = p_participant_id and o.created_at > now() - interval '14 days'), '[]'::jsonb)
  );
end $$;

create or replace function night_market.recent_charges(p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not night_market.is_staff_member() then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'participant_id', x.participant_id, 'name', x.name, 'grade', x.grade,
      'amount', x.amount, 'method', x.method, 'note', x.note, 'status', x.status,
      'balance_after', x.balance_after, 'created_at', x.created_at, 'canceled_at', x.canceled_at) order by x.created_at desc)
    from (
      select c.id, c.participant_id, p.name, p.grade, c.amount, c.method, c.note, c.status,
             c.balance_after, c.created_at, c.canceled_at
      from night_market.charges c join night_market.participants p on p.id = c.participant_id
      order by c.created_at desc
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
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'booth_id', x.booth_id, 'booth', x.booth, 'name', x.name, 'grade', x.grade,
      'total', x.total, 'status', x.status, 'created_at', x.created_at, 'canceled_at', x.canceled_at,
      'items', x.items) order by x.created_at desc)
    from (
      select o.id, o.booth_id, b.name as booth, p.name, p.grade, o.total, o.status, o.created_at, o.canceled_at,
        coalesce((select jsonb_agg(jsonb_build_object('menu_name', oi.menu_name, 'qty', oi.qty, 'line_total', oi.line_total))
                  from night_market.order_items oi where oi.order_id = o.id), '[]'::jsonb) as items
      from night_market.orders o
      join night_market.booths b on b.id = o.booth_id
      join night_market.participants p on p.id = o.participant_id
      where p_booth_id is null or o.booth_id = p_booth_id
      order by o.created_at desc
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
    ) x), '[]'::jsonb);
end $$;

-- 학생 본인 지갑: 내 계정에 이어진 참여자 + 충전·구매 이력
create or replace function night_market.my_wallet() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_part night_market.participants%rowtype;
begin
  if v_uid is null then return jsonb_build_object('signed_in', false); end if;
  select * into v_part from night_market.participants p
    where p.user_id = v_uid
       or (p.user_id is null and v_mail is not null and lower(btrim(coalesce(p.email, ''))) = v_mail)
    limit 1;
  if not found then
    return jsonb_build_object('signed_in', true, 'participant', null, 'email', v_mail);
  end if;
  return jsonb_build_object(
    'signed_in', true, 'email', v_mail,
    'participant', jsonb_build_object('id', v_part.id, 'name', v_part.name, 'grade', v_part.grade,
      'balance', v_part.balance, 'linked', (v_part.user_id = v_uid)),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'amount', c.amount, 'method', c.method,
        'status', c.status, 'created_at', c.created_at) order by c.created_at desc)
      from night_market.charges c where c.participant_id = v_part.id and c.created_at > now() - interval '14 days'), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'booth', b.name, 'total', o.total,
        'status', o.status, 'created_at', o.created_at) order by o.created_at desc)
      from night_market.orders o join night_market.booths b on b.id = o.booth_id
      where o.participant_id = v_part.id and o.created_at > now() - interval '14 days'), '[]'::jsonb)
  );
end $$;

-- 내 계정과 명단의 내 이름을 잇는다(처음 한 번). 이미 다른 계정에 이어져 있으면 거절.
create or replace function night_market.link_my_wallet(p_name text, p_grade integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_grade smallint := case when p_grade is null then null else p_grade::smallint end;
  v_part night_market.participants%rowtype;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if exists (select 1 from night_market.participants p where p.user_id = v_uid) then
    raise exception '이미 이 계정에 연결된 지갑이 있습니다.';
  end if;
  select * into v_part from night_market.participants p
    where lower(btrim(p.name)) = lower(v_name) and (v_grade is null or p.grade = v_grade)
    order by (p.grade is null), p.id
    limit 1;
  if not found then raise exception '명단에서 그 이름을 찾지 못했습니다. 충전소에서 확인해 주세요.' using hint = 'NOT_FOUND'; end if;
  if v_part.user_id is not null then raise exception '이미 다른 계정에 연결된 이름입니다. 충전소에 알려 주세요.' using hint = 'TAKEN'; end if;
  update night_market.participants set user_id = v_uid where id = v_part.id;
  return jsonb_build_object('ok', true, 'participant_id', v_part.id, 'name', v_part.name,
    'grade', v_part.grade, 'balance', v_part.balance);
end $$;

-- ---------------------------------------------------------------- 읽기(관리자)
create or replace function night_market.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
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

  select coalesce(sum(c.amount), 0) into v_charged from night_market.charges c where c.status = 'active';
  select coalesce(sum(o.total), 0), count(*) into v_spent, v_orders from night_market.orders o where o.status = 'paid';
  select count(*) into v_canceled_orders from night_market.orders o where o.status = 'canceled';
  select coalesce(sum(p.balance), 0), count(*), count(*) filter (where p.balance > 0)
    into v_balance, v_parts, v_with_money
    from night_market.participants p;

  return jsonb_build_object(
    'totals', jsonb_build_object(
      'charged', v_charged, 'spent', v_spent, 'balance', v_balance,
      'diff', v_charged - v_spent - v_balance,
      'orders', v_orders, 'canceled_orders', v_canceled_orders,
      'participants', v_parts, 'with_money', v_with_money
    ),
    'participants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'grade', t.grade, 'kind', t.kind, 'balance', t.balance,
        'charged', t.charged, 'spent', t.spent, 'orders', t.orders, 'last_at', t.last_at
      ) order by coalesce(t.grade, 99), t.name)
      from (
        select p.id, p.name, p.grade, p.kind, p.balance,
          coalesce((select sum(c.amount) from night_market.charges c where c.participant_id = p.id and c.status = 'active'), 0) as charged,
          coalesce((select sum(o.total) from night_market.orders o where o.participant_id = p.id and o.status = 'paid'), 0) as spent,
          (select count(*) from night_market.orders o where o.participant_id = p.id and o.status = 'paid') as orders,
          greatest(
            coalesce((select max(c.created_at) from night_market.charges c where c.participant_id = p.id), 'epoch'::timestamptz),
            coalesce((select max(o.created_at) from night_market.orders o where o.participant_id = p.id), 'epoch'::timestamptz)
          ) as last_at
        from night_market.participants p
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
        from night_market.orders o where o.status = 'paid' group by o.booth_id
      ) s on s.booth_id = b.id), '[]'::jsonb),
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
        left join night_market.orders o on o.id = oi.order_id and o.status = 'paid'
        group by b.name, m.name, m.price, m.sold_out, b.sort, m.sort
      ) x), '[]'::jsonb),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'email', s.email, 'name', s.name,
        'role', s.role, 'linked', (s.user_id is not null)) order by s.role, s.email)
      from night_market.staff_members s), '[]'::jsonb),
    'booth_staff', coalesce((select jsonb_agg(jsonb_build_object('id', bs.id, 'booth_id', bs.booth_id,
        'booth', b.name, 'email', bs.email, 'name', bs.name, 'linked', (bs.user_id is not null)) order by b.sort, bs.email)
      from night_market.booth_staff bs join night_market.booths b on b.id = bs.booth_id), '[]'::jsonb),
    'recent_charges', night_market.recent_charges(20),
    'recent_orders', night_market.recent_orders(null, 30)
  );
end $$;

-- ---------------------------------------------------------------- 권한(실행)
do $$
declare
  r record;
begin
  for r in select p.oid::regprocedure as sig
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'night_market'
  loop
    execute format('revoke all on function %s from public', r.sig);
    begin
      execute format('revoke all on function %s from anon', r.sig);
    exception when undefined_object then null;
    end;
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end $$;

-- 메뉴판 요약은 로그인하지 않은 손님도 볼 수 있다.
grant execute on function night_market.market_summary() to anon;
