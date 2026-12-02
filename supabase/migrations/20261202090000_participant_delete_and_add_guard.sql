-- 별무리 야시장 — 회원(참여자) 추가·수정·삭제
-- · 통계·관리 > 참여자 현황에서 회원을 한 명씩 추가하고, 고치고, 지울 수 있게 한다.
-- · 삭제는 관리자만, 지금 열려 있는 시즌에서만 된다(보관된 시즌은 읽기 전용).
-- · 충전·주문은 participants 를 on delete cascade 로 따라오므로, 지우기 전에
--   몇 건이 함께 사라지는지·잔액이 얼마인지를 admin_participant_usage 로 먼저 알려 준다.
-- · 회원 추가(add_participant)에 이메일 형식 검사와 중복 안내를 더한다
--   (예전에는 형식이 틀린 이메일도 그대로 저장되고, 남의 이메일이면 조용히 무시됐다).
-- · 이미 적용한 마이그레이션 파일은 고치지 않는다(새 파일에서만 바꾼다).

-- ---------------------------------------------------------------- 1. 회원 추가 (이메일 검사 보강)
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

  -- 이메일: 적었다면 형식을 확인한다(내 지갑 연결에 쓰이는 값이라 오타를 그대로 두지 않는다)
  if v_mail is not null and (position('@' in v_mail) < 2 or position('.' in v_mail) < 3) then
    raise exception '이메일 주소를 정확히 적어 주세요.' using hint = 'BAD_EMAIL';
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
    -- 이미 있는 사람: 이메일을 새로 받았다면 비어 있을 때만 채운다.
    -- 그 이메일이 다른 회원의 것이면 조용히 넘기지 않고 알려 준다(연결이 엉뚱한 사람에게 가지 않게).
    if v_mail is not null and v_row.email is null then
      begin
        update night_market.participants set email = v_mail where id = v_row.id returning * into v_row;
      exception when unique_violation then
        raise exception '그 이메일은 다른 회원의 내 지갑 이메일로 이미 등록되어 있습니다.' using hint = 'EMAIL_TAKEN';
      end;
    end if;
    return jsonb_build_object('created', false,
      'participant', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'grade', v_row.grade,
        'kind', v_row.kind, 'email', v_row.email, 'balance', v_row.balance));
  end if;

  begin
    insert into night_market.participants (season_id, name, grade, kind, email, created_by)
    values (v_season, v_name, v_grade, v_kind, v_mail, v_uid)
    returning * into v_row;
  exception when unique_violation then
    raise exception '같은 이름(구분)이나 같은 이메일이 이미 있습니다. 값을 다르게 해 주세요.' using hint = 'DUPLICATE';
  end;
  v_created := true;

  return jsonb_build_object('created', v_created,
    'participant', jsonb_build_object('id', v_row.id, 'name', v_row.name, 'grade', v_row.grade,
      'kind', v_row.kind, 'email', v_row.email, 'balance', v_row.balance));
end $$;

-- ---------------------------------------------------------------- 2. 삭제 전 확인용 요약(읽기)
-- 지우면 함께 사라지는 충전·주문 건수와 잔액을 미리 돌려준다. 화면은 이 숫자로 경고한다.
create or replace function night_market.admin_participant_usage(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_row night_market.participants%rowtype;
begin
  if night_market.current_uid() is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_admin() then
    raise exception '참여자 이력은 관리자만 볼 수 있습니다.' using errcode = '42501';
  end if;

  select * into v_row from night_market.participants p where p.id = p_id;
  if not found then
    raise exception '참여자를 찾을 수 없습니다. 명단을 새로고침해 주세요.' using hint = 'NOT_FOUND';
  end if;

  return jsonb_build_object(
    'participant_id', v_row.id,
    'name', v_row.name,
    'grade', v_row.grade,
    'kind', v_row.kind,
    'balance', v_row.balance,
    'charges', (select count(*) from night_market.charges c where c.participant_id = v_row.id),
    'orders', (select count(*) from night_market.orders o where o.participant_id = v_row.id),
    -- 이 사람이 운영자·부스 담당으로도 등록되어 있는지(삭제해도 그 권한은 남는다 — 화면에서 알려 준다)
    'staff', (select count(*) from night_market.staff_members s
               where s.user_id = v_row.user_id
                  or (v_row.email is not null and lower(btrim(s.email)) = lower(btrim(v_row.email)))),
    'booth_staff', (select count(*) from night_market.booth_staff bs
               where bs.user_id = v_row.user_id
                  or (v_row.email is not null and lower(btrim(bs.email)) = lower(btrim(v_row.email)))),
    'writable', night_market.season_writable(v_row.season_id)
  );
end $$;

-- ---------------------------------------------------------------- 3. 회원 삭제 (관리자)
-- 충전·주문 기록은 on delete cascade 로 함께 지워진다. 그래서 지우기 전에 admin_participant_usage 로
-- 몇 건이 사라지는지 확인하고, 화면에서 명확히 경고한 뒤에만 부른다.
-- 지운 뒤에도 그 사람의 운영자·부스 담당 등록은 지우지 않는다(권한은 운영자 탭에서 따로 뺀다).
create or replace function night_market.admin_delete_participant(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row night_market.participants%rowtype;
  v_charges int;
  v_orders int;
begin
  if night_market.current_uid() is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_admin() then
    raise exception '참여자 삭제는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;

  select * into v_row from night_market.participants p where p.id = p_id for update;
  if not found then
    raise exception '참여자를 찾을 수 없습니다. 명단을 새로고침해 주세요.' using hint = 'NOT_FOUND';
  end if;
  perform night_market.assert_season_writable(v_row.season_id);

  select count(*) into v_charges from night_market.charges c where c.participant_id = v_row.id;
  select count(*) into v_orders from night_market.orders o where o.participant_id = v_row.id;

  delete from night_market.participants where id = v_row.id;

  return jsonb_build_object(
    'ok', true,
    'participant_id', v_row.id,
    'name', v_row.name,
    'grade', v_row.grade,
    'kind', v_row.kind,
    'balance', v_row.balance,
    'deleted_charges', v_charges,
    'deleted_orders', v_orders
  );
end $$;

-- ---------------------------------------------------------------- 4. 권한(실행)
-- 새로 만든 함수는 기본이 '누구나 실행'이라 반드시 막는다. add_participant 는 다시 만든 함수라
-- 예전에 준 실행 권한이 그대로 남지만, 헷갈리지 않게 여기서 한 번 더 맞춘다.
revoke all on function night_market.admin_participant_usage(bigint) from public;
revoke all on function night_market.admin_delete_participant(bigint) from public;

do $$
begin
  begin execute 'revoke all on function night_market.admin_participant_usage(bigint) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_delete_participant(bigint) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.add_participant(text, integer, text, text) from anon'; exception when undefined_object then null; end;
end $$;

grant execute on function night_market.admin_participant_usage(bigint) to authenticated;
grant execute on function night_market.admin_delete_participant(bigint) to authenticated;
grant execute on function night_market.add_participant(text, integer, text, text) to authenticated;
