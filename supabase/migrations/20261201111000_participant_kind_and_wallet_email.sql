-- 별무리 야시장 — 참여자 구분(학생·교사·일반)과 '내 지갑' 연결을 관리자가 맡는다.
--   · student : grade 가 있어야 한다(10~12학년 등). 배지 '10학년'
--   · teacher : 학년 없음. 배지 '교사'
--   · general : 학년 없음(학부모·외부인·졸업생 등). 배지 '일반'
--   · 예전 guest 값은 general 로 옮기고, 학년 없이 student 로 들어가 있던 줄은
--     지금까지 화면에 '교직원'으로 보이던 줄이므로 teacher 로 옮긴다.
--   · 학년이 없으면 같은 이름이라도 교사와 일반을 따로 등록할 수 있도록 중복 기준에 kind 를 넣는다.
--   · 내 지갑은 본인이 이름을 골라 연결하지 않는다. 관리자가 참여자에게 학교 이메일을 등록하면
--     그 이메일로 로그인한 계정에 지갑이 이어진다(참여자 이메일은 서로 겹치지 않게 막는다).
-- 이미 적용한 마이그레이션 파일은 고치지 않고 이 파일에서 함수를 새로 만든다.

-- ---------------------------------------------------------------- 1. 제약·중복 기준
alter table night_market.participants drop constraint if exists participants_kind_check;

update night_market.participants set kind = 'general' where kind = 'guest';
update night_market.participants set kind = 'teacher' where grade is null and kind = 'student';
update night_market.participants set kind = 'student' where grade is not null and kind <> 'student';

alter table night_market.participants
  add constraint participants_kind_check check (kind in ('student', 'teacher', 'general'));

-- 학년과 구분의 짝: 학년이 있으면 학생, 없으면 교사·일반
alter table night_market.participants drop constraint if exists participants_kind_grade_check;
alter table night_market.participants
  add constraint participants_kind_grade_check check ((grade is null) = (kind <> 'student'));

-- 같은 이름이라도 구분(교사/일반)이 다르면 따로 등록할 수 있다.
drop index if exists night_market.participants_name_key;
create unique index if not exists participants_name_key
  on night_market.participants (
    coalesce(grade, 0),
    lower(btrim(name)),
    (case when grade is null then kind else 'student' end)
  );

-- 이메일 하나에 지갑 하나. (예전에 같은 이메일이 여러 줄에 들어갔다면 먼저 것을 남기고 나머지는 비운다)
update night_market.participants p set email = null
  where p.email is not null
    and exists (select 1 from night_market.participants q
                 where lower(btrim(q.email)) = lower(btrim(p.email)) and q.id < p.id);
update night_market.participants set email = lower(btrim(email)) where email is not null;
create unique index if not exists participants_email_key
  on night_market.participants (lower(btrim(email))) where email is not null;

-- ---------------------------------------------------------------- 2. 참여자 등록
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
    where coalesce(p.grade, 0) = coalesce(v_grade, 0)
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

  insert into night_market.participants (name, grade, kind, email, created_by)
  values (v_name, v_grade, v_kind, v_mail, v_uid)
  returning * into v_row;
  v_created := true;

  return jsonb_build_object('created', v_created,
    'participant', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'grade', v_row.grade,
      'kind', v_row.kind, 'email', v_row.email, 'balance', v_row.balance));
end $$;

-- ---------------------------------------------------------------- 3. 명단 일괄 등록
-- p_rows = [{"name":"김이삭","grade":10,"amount":10000,"email":"a@bmrschool.org"}, {"name":"김선생","kind":"teacher"}, …]
-- 학년도 구분도 없이 온 줄은 p_default_kind(교사/일반) 로 등록한다.
drop function if exists night_market.import_participants(jsonb);
create or replace function night_market.import_participants(
  p_rows jsonb,
  p_default_kind text default 'teacher'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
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
      where coalesce(p.grade, 0) = coalesce(v_grade, 0)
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

    insert into night_market.participants (name, grade, kind, email, created_by)
    values (v_name, v_grade, v_kind, v_mail, v_uid) returning * into v_part;
    v_added := v_added + 1;
    if v_kind = 'teacher' then v_teacher := v_teacher + 1;
    elsif v_kind = 'general' then v_general := v_general + 1;
    else v_student := v_student + 1;
    end if;
    if v_mail is not null then v_email_set := v_email_set + 1; end if;

    if v_amount > 0 then
      insert into night_market.charges (participant_id, amount, method, note, balance_after, created_by)
      values (v_part.id, v_amount, 'cash', coalesce(nullif(btrim(v_row->>'note'), ''), '명단 불러오기'), v_amount, v_uid);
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

-- ---------------------------------------------------------------- 4. 참여자 정보 수정(관리자)
-- 이름·구분·학년·연결 이메일을 관리자가 고친다. 이메일을 비우면(빈 글자) 연결을 끊는다.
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

-- ---------------------------------------------------------------- 5. 내 지갑 연결은 관리자만
--   참여자 이메일을 관리자가 등록하면 그 이메일로 로그인한 계정에 지갑이 이어진다.
--   예전 화면(캐시된 앱)이 이 함수를 부르면 안내 문구만 돌려준다.
drop function if exists night_market.link_my_wallet(text, integer);
create or replace function night_market.link_my_wallet(
  p_name text,
  p_grade integer default null,
  p_kind text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  raise exception '내 지갑 연결은 운영 교사(관리자)가 합니다. 충전소에 학교 이메일 등록을 요청해 주세요.'
    using errcode = '42501', hint = 'ADMIN_ONLY';
end $$;

-- ---------------------------------------------------------------- 6. 읽기 함수에 kind·email 더하기
create or replace function night_market.roster() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not night_market.is_any_operator() then
    raise exception '참여자 명단은 부스 담당·운영 교사만 볼 수 있습니다.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'grade', p.grade,
      'kind', p.kind, 'balance', p.balance)
      order by coalesce(p.grade, case p.kind when 'teacher' then 90 else 91 end), p.name)
    from night_market.participants p
  ), '[]'::jsonb);
end $$;

create or replace function night_market.recent_charges(p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not night_market.is_staff_member() then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'participant_id', x.participant_id, 'name', x.name, 'grade', x.grade, 'kind', x.kind,
      'amount', x.amount, 'method', x.method, 'note', x.note, 'status', x.status,
      'balance_after', x.balance_after, 'created_at', x.created_at, 'canceled_at', x.canceled_at) order by x.created_at desc)
    from (
      select c.id, c.participant_id, p.name, p.grade, p.kind, c.amount, c.method, c.note, c.status,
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
      where p_booth_id is null or o.booth_id = p_booth_id
      order by o.created_at desc
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
    ) x), '[]'::jsonb);
end $$;

create or replace function night_market.my_wallet() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_part night_market.participants%rowtype;
begin
  if v_uid is null then return jsonb_build_object('signed_in', false); end if;
  -- 계정 아이디로 이어진 지갑 → 없으면 관리자가 등록한 이메일로 찾는다
  select * into v_part from night_market.participants p
    where (p.user_id = v_uid)
       or (v_mail is not null and lower(btrim(coalesce(p.email, ''))) = v_mail)
    order by (p.user_id = v_uid) desc, p.id
    limit 1;
  if not found then
    return jsonb_build_object('signed_in', true, 'participant', null, 'email', v_mail);
  end if;
  return jsonb_build_object(
    'signed_in', true, 'email', v_mail,
    'participant', jsonb_build_object('id', v_part.id, 'name', v_part.name, 'grade', v_part.grade,
      'kind', v_part.kind, 'balance', v_part.balance, 'linked', (v_part.user_id = v_uid or v_mail is not null)),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'amount', c.amount, 'method', c.method,
        'status', c.status, 'created_at', c.created_at) order by c.created_at desc)
      from night_market.charges c where c.participant_id = v_part.id and c.created_at > now() - interval '14 days'), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'booth', b.name, 'total', o.total,
        'status', o.status, 'created_at', o.created_at) order by o.created_at desc)
      from night_market.orders o join night_market.booths b on b.id = o.booth_id
      where o.participant_id = v_part.id and o.created_at > now() - interval '14 days'), '[]'::jsonb)
  );
end $$;

-- 관리 화면 참여자 목록: 학년 → 교사 → 일반, 이메일(지갑 연결) 포함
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

-- ---------------------------------------------------------------- 7. 권한
-- 새로 만들었거나 다시 만든 함수는 기본이 '누구나 실행'이라 반드시 막고 로그인 사용자에게만 준다.
revoke all on function night_market.admin_update_participant(bigint, text, integer, text, text) from public, anon;
revoke all on function night_market.import_participants(jsonb, text) from public, anon;
grant execute on function night_market.admin_update_participant(bigint, text, integer, text, text) to authenticated;
grant execute on function night_market.import_participants(jsonb, text) to authenticated;
-- 예전 앱이 부르면 '관리자에게 요청하세요' 안내를 받도록 실행 권한은 남긴다(함수 안에서 거절).
grant execute on function night_market.link_my_wallet(text, integer, text) to authenticated;

-- 손님 화면(로그인 전)도 자기 상태를 물어볼 수 있어야 401 오류가 없다.
grant execute on function night_market.me() to anon;
grant execute on function night_market.my_wallet() to anon;
grant execute on function night_market.market_summary() to anon;
