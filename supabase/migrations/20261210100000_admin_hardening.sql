-- 별무리 야시장 — 관리자 기능 전수 점검에서 나온 구멍을 막는다.
--
-- 1) 명단 일괄 등록(import_participants)
--    · 한 배치에 같은 이메일이 두 번 나오면(형제·학부모 메일 등) 지금까지는 unique 위반으로
--      **배치 전체가 되돌려져** 영어 오류만 보였다. 이제는 그 줄의 이메일만 비우고 사람은 등록한다.
--    · 충전 금액이 charges 의 한도(1,000,000원)를 넘으면 check 위반으로 배치가 통째로 실패했다.
--      이제는 100만원으로 맞추고 몇 명을 조정했는지 돌려준다.
--    · 예상 밖 중복(동시 등록 등)도 그 줄만 건너뛰고 나머지를 살린다.
-- 2) 부스·메뉴 저장(save_booth / save_menu)
--    · 같은 이름을 저장하면 영어 unique 오류가 그대로 화면에 떴다. 한국어 안내로 바꾼다.
-- 3) 시트 부스 불러오기(seed_booths)
--    · 들어온 부스에 color 가 없으면 not-null 위반으로 실패했다(coalesce 누락). 기본 색을 쓴다.
-- 4) 관리자 권한(save_staff / save_staff_from_participant / remove_staff / claim_admin)
--    · 마지막 관리자를 운영 교사로 내리거나 명부에서 빼면 앱을 관리할 사람이 사라지고,
--      그 뒤 claim_admin 은 같은 이메일 행과 부딪혀(unique) 되살리지도 못했다 → 영구 잠금.
--      이제 마지막 관리자는 내릴 수 없고, 관리자가 0명이면 claim_admin 이 기존 행을 관리자로 올린다.
--    · 본인 확인은 계정 아이디뿐 아니라 이메일로도 한다(아직 로그인 전인 내 행 보호).
--
-- 이미 적용한 파일은 고치지 않는다(새 파일에서만 바꾼다).

-- ---------------------------------------------------------------- 1. 명단 일괄 등록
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
  v_capped boolean;
  v_part night_market.participants%rowtype;
  v_added int := 0;
  v_teacher int := 0;
  v_general int := 0;
  v_student int := 0;
  v_skipped int := 0;
  v_email_set int := 0;
  v_email_skipped int := 0;
  v_charged int := 0;
  v_capped_count int := 0;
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
    -- 첫 충전은 charges.amount 한도(1,000,000원) 안으로 맞춘다(넘으면 배치가 통째로 실패하던 자리)
    v_capped := v_amount > 1000000;
    if v_capped then v_amount := 1000000; end if;
    v_mail := nullif(lower(btrim(coalesce(v_row->>'email', ''))), '');
    if v_mail is not null and position('@' in v_mail) < 2 then v_mail := null; end if;

    if v_grade is not null then
      v_kind := 'student';
    else
      v_kind := coalesce(v_kind, v_default);
      if v_kind = 'student' then v_kind := v_default; end if;
    end if;
    if char_length(v_name) = 0 or char_length(v_name) > 30 then continue; end if;

    -- 이메일 하나에는 지갑 하나. 이 시즌에서 이미 누가 쓰는 이메일이면 그 사람만 메일 없이 넣는다.
    if v_mail is not null and exists (
      select 1 from night_market.participants q
       where q.season_id = v_season and lower(btrim(coalesce(q.email, ''))) = v_mail
    ) then
      v_mail := null;
      v_email_skipped := v_email_skipped + 1;
    end if;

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

    begin
      insert into night_market.participants (season_id, name, grade, kind, email, created_by)
      values (v_season, v_name, v_grade, v_kind, v_mail, v_uid) returning * into v_part;
    exception when unique_violation then
      -- 같은 줄이 이미 들어갔거나(동시 등록), 이름·이메일이 겹친다 — 이 줄만 건너뛴다
      v_skipped := v_skipped + 1;
      continue;
    end;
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
      if v_capped then v_capped_count := v_capped_count + 1; end if;
    end if;
  end loop;

  return jsonb_build_object('added', v_added, 'skipped', v_skipped,
    'teachers', v_teacher, 'general', v_general, 'students', v_student,
    'email_set', v_email_set, 'email_skipped', v_email_skipped,
    'charged', v_charged, 'charged_amount', v_total_charged, 'capped', v_capped_count);
end $$;

-- ---------------------------------------------------------------- 2. 부스 저장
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
    begin
      insert into night_market.booths (season_id, name, tagline, color, open, sort)
      values (v_season, btrim(p_name), nullif(btrim(coalesce(p_tagline, '')), ''), v_color, coalesce(p_open, true),
              coalesce(p_sort, (select coalesce(max(sort), 0) + 10 from night_market.booths where season_id = v_season)))
      returning * into v_row;
    exception when unique_violation then
      raise exception '같은 이름의 부스가 이미 있습니다. 이름을 다르게 적어 주세요.' using hint = 'DUPLICATE';
    end;
  else
    select season_id into v_season from night_market.booths b where b.id = p_id;
    if not found then raise exception '부스를 찾을 수 없습니다.'; end if;
    perform night_market.assert_season_writable(v_season);
    begin
      update night_market.booths
        set name = btrim(p_name),
            tagline = nullif(btrim(coalesce(p_tagline, '')), ''),
            color = v_color,
            open = coalesce(p_open, open),
            sort = coalesce(p_sort, sort)
        where id = p_id
        returning * into v_row;
    exception when unique_violation then
      raise exception '같은 이름의 부스가 이미 있습니다. 이름을 다르게 적어 주세요.' using hint = 'DUPLICATE';
    end;
    if not found then raise exception '부스를 찾을 수 없습니다.'; end if;
  end if;
  return to_jsonb(v_row);
end $$;

-- ---------------------------------------------------------------- 3. 메뉴 저장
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
    begin
      insert into night_market.menus (booth_id, name, price, sold_out, sort, image_url)
      values (v_booth, btrim(p_name), p_price, coalesce(p_sold_out, false),
              coalesce(p_sort, (select coalesce(max(sort), 0) + 10 from night_market.menus where booth_id = v_booth)),
              v_url)
      returning * into v_row;
    exception when unique_violation then
      raise exception '이 부스에 같은 이름의 메뉴가 이미 있습니다. 이름을 다르게 적어 주세요.' using hint = 'DUPLICATE';
    end;
  else
    begin
      update night_market.menus
        set name = coalesce(nullif(btrim(coalesce(p_name, '')), ''), name),
            price = coalesce(p_price, price),
            sold_out = coalesce(p_sold_out, sold_out),
            sort = coalesce(p_sort, sort),
            image_url = case when p_image_url is null then image_url else v_url end
        where id = p_id
        returning * into v_row;
    exception when unique_violation then
      raise exception '이 부스에 같은 이름의 메뉴가 이미 있습니다. 이름을 다르게 적어 주세요.' using hint = 'DUPLICATE';
    end;
  end if;
  return to_jsonb(v_row);
end $$;

-- ---------------------------------------------------------------- 4. 시트 부스 불러오기 (color 누락)
create or replace function night_market.seed_booths(p_booths jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_season bigint := night_market.active_season_id();
  v_b jsonb;
  v_m jsonb;
  v_booth bigint;
  v_booth_row night_market.booths%rowtype;
  v_color text;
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
      -- color 를 안 보낸 부스도 받는다(예전에는 null 이 그대로 들어가 not-null 위반)
      v_color := lower(btrim(coalesce(v_b->>'color', 'cyan')));
      if v_color not in ('cyan', 'yellow', 'green', 'coral', 'purple') then v_color := 'cyan'; end if;
      insert into night_market.booths (season_id, name, tagline, color, open, sort)
      values (v_season, btrim(v_b->>'name'), nullif(btrim(coalesce(v_b->>'tagline', '')), ''),
              v_color, true, v_idx * 10)
      returning id into v_booth;
      v_booths := v_booths + 1;
    end if;

    for v_m in select * from jsonb_array_elements(coalesce(v_b->'menus', '[]'::jsonb)) loop
      if (v_m->>'price') !~ '^[0-9]{1,6}$' then continue; end if;
      if char_length(btrim(coalesce(v_m->>'name', ''))) < 1 then continue; end if;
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

-- ---------------------------------------------------------------- 5. 관리자·운영 교사 저장 (마지막 관리자 보호)
create or replace function night_market.save_staff(
  p_email text,
  p_name text default null,
  p_role text default 'operator'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_mail text := lower(btrim(coalesce(p_email, '')));
  v_role text := coalesce(nullif(btrim(coalesce(p_role, '')), ''), 'operator');
  v_row night_market.staff_members%rowtype;
begin
  if not night_market.is_admin() then
    raise exception '운영자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if position('@' in v_mail) < 2 then raise exception '이메일을 정확히 적어 주세요.'; end if;
  if v_role not in ('admin', 'operator') then raise exception '권한 값이 올바르지 않습니다.'; end if;

  -- 마지막 관리자를 운영 교사로 내리면 앱을 관리할 사람이 사라진다
  if v_role <> 'admin'
     and exists (select 1 from night_market.staff_members s
                  where lower(btrim(s.email)) = v_mail and s.role = 'admin')
     and (select count(*) from night_market.staff_members s where s.role = 'admin') <= 1 then
    raise exception '마지막 관리자입니다. 다른 사람을 먼저 관리자로 등록한 뒤에 권한을 내려 주세요.' using hint = 'LAST_ADMIN';
  end if;

  insert into night_market.staff_members (email, name, role)
  values (v_mail, nullif(btrim(coalesce(p_name, '')), ''), v_role)
  on conflict (lower(btrim(email))) do update
    set name = coalesce(excluded.name, night_market.staff_members.name), role = excluded.role
  returning * into v_row;
  return to_jsonb(v_row);
end $$;

create or replace function night_market.save_staff_from_participant(
  p_participant_id bigint,
  p_role text default 'operator',
  p_email text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := coalesce(nullif(btrim(coalesce(p_role, '')), ''), 'operator');
  v_member jsonb;
  v_row night_market.staff_members%rowtype;
  v_mail text;
begin
  if not night_market.is_admin() then
    raise exception '운영자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if v_role not in ('admin', 'operator') then
    raise exception '권한 값이 올바르지 않습니다.';
  end if;

  v_member := night_market.member_for_staff(p_participant_id, p_email);
  v_mail := lower(btrim(coalesce(v_member->>'email', '')));

  -- 마지막 관리자를 운영 교사로 내리면 앱을 관리할 사람이 사라진다
  if v_role <> 'admin'
     and exists (select 1 from night_market.staff_members s
                  where lower(btrim(s.email)) = v_mail and s.role = 'admin')
     and (select count(*) from night_market.staff_members s where s.role = 'admin') <= 1 then
    raise exception '마지막 관리자입니다. 다른 사람을 먼저 관리자로 등록한 뒤에 권한을 내려 주세요.' using hint = 'LAST_ADMIN';
  end if;

  insert into night_market.staff_members (email, name, role, user_id)
  values (v_member->>'email', nullif(btrim(coalesce(v_member->>'name', '')), ''),
          v_role, nullif(v_member->>'user_id', '')::uuid)
  on conflict (lower(btrim(email))) do update
    set name = coalesce(night_market.staff_members.name, excluded.name),
        role = excluded.role,
        user_id = coalesce(night_market.staff_members.user_id, excluded.user_id)
  returning * into v_row;

  return jsonb_build_object(
    'ok', true, 'member', v_member, 'staff', to_jsonb(v_row),
    'email_added', coalesce((v_member->>'email_added')::boolean, false)
  );
end $$;

-- ---------------------------------------------------------------- 6. 운영자 빼기 (본인·마지막 관리자 보호)
create or replace function night_market.remove_staff(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_row night_market.staff_members%rowtype;
begin
  if not night_market.is_admin() then
    raise exception '운영자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  select * into v_row from night_market.staff_members s where s.id = p_id;
  if not found then raise exception '운영자 명부에서 찾을 수 없습니다. 새로고침해 주세요.'; end if;

  -- 본인 줄은 이메일로도 알아본다(아직 로그인 전이라 user_id 가 비어 있을 수 있다)
  if v_row.user_id = v_uid
     or (v_mail is not null and lower(btrim(v_row.email)) = v_mail) then
    raise exception '본인 권한은 스스로 뺄 수 없습니다. 다른 관리자에게 부탁해 주세요.';
  end if;
  if v_row.role = 'admin'
     and (select count(*) from night_market.staff_members s where s.role = 'admin') <= 1 then
    raise exception '마지막 관리자입니다. 다른 사람을 먼저 관리자로 등록한 뒤에 빼 주세요.' using hint = 'LAST_ADMIN';
  end if;

  delete from night_market.staff_members where id = p_id;
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

-- ---------------------------------------------------------------- 7. 첫 관리자 등록 (기존 행을 관리자로 올린다)
create or replace function night_market.claim_admin(p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := night_market.current_uid();
  v_mail text := night_market.current_email();
  v_row  night_market.staff_members%rowtype;
begin
  if v_uid is null or v_mail is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if exists (select 1 from night_market.staff_members s where s.role = 'admin') then
    raise exception '이미 관리자가 있습니다. 기존 관리자에게 권한을 요청해 주세요.' using errcode = '42501';
  end if;
  -- 처음 한 번은 학교 계정(@bmrschool.org)이나 BMR APPS 승인 개발자만 관리자가 될 수 있다.
  if not (night_market.is_bmr_staff() or v_mail like '%@bmrschool.org') then
    raise exception '첫 관리자는 학교 계정(@bmrschool.org)이나 BMR APPS 승인 개발자만 등록할 수 있습니다.' using errcode = '42501';
  end if;
  -- 관리자가 0명이 된 뒤 되살릴 때: 이미 운영 교사로 등록된 내 줄이 있으면 그 줄을 관리자로 올린다
  -- (예전에는 같은 이메일 행과 부딪혀 unique 오류로 되살릴 수 없었다)
  insert into night_market.staff_members (email, name, role, user_id)
  values (v_mail, nullif(btrim(coalesce(p_name, '')), ''), 'admin', v_uid)
  on conflict (lower(btrim(email))) do update
    set role = 'admin',
        user_id = coalesce(night_market.staff_members.user_id, excluded.user_id),
        name = coalesce(night_market.staff_members.name, excluded.name)
  returning * into v_row;
  return jsonb_build_object('ok', true, 'email', v_row.email, 'role', v_row.role, 'id', v_row.id);
end $$;
