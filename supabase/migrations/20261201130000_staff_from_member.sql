-- 별무리 야시장 — 운영자·부스 담당자를 '등록된 회원'에서 골라 추가하기
-- · 화면(통계·관리 → 운영자)이 회원 명단(night_market.participants)에서 사람을 고르면
--   그 회원의 이름·이메일로 운영자(staff_members)·부스 담당자(booth_staff)를 만든다.
-- · 회원에게 아직 이메일이 없으면, 함께 적어 준 학교 이메일을 **참여자 명단에도 같이** 저장한다.
--   (운영자만 등록되고 지갑 이메일은 비어 있는 어중간한 상태를 만들지 않는다 — 한 트랜잭션 안에서 처리)
-- · 이메일 하나에는 지갑 하나(participants_email_key)만 붙는다. 다른 회원이 쓰는 이메일이면 막는다.

-- ---------------------------------------------------------------- 회원 → (이름, 이메일, 계정)
-- 관리자만 부를 수 있다. 회원 행을 잠그고(for update) 이메일을 확정한 뒤 그 값을 돌려준다.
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
    if exists (select 1 from night_market.participants q
                where q.id <> v_part.id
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

-- ---------------------------------------------------------------- 관리자 · 운영 교사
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
begin
  if not night_market.is_admin() then
    raise exception '운영자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if v_role not in ('admin', 'operator') then
    raise exception '권한 값이 올바르지 않습니다.';
  end if;

  v_member := night_market.member_for_staff(p_participant_id, p_email);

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

-- ---------------------------------------------------------------- 부스 담당자
create or replace function night_market.save_booth_staff_from_participant(
  p_booth_id bigint,
  p_participant_id bigint,
  p_email text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member jsonb;
  v_row night_market.booth_staff%rowtype;
begin
  if not night_market.is_admin() then
    raise exception '부스 담당자 관리는 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if not exists (select 1 from night_market.booths b where b.id = p_booth_id) then
    raise exception '부스를 찾을 수 없습니다.';
  end if;

  v_member := night_market.member_for_staff(p_participant_id, p_email);

  insert into night_market.booth_staff (booth_id, email, name, user_id)
  values (p_booth_id, v_member->>'email', nullif(btrim(coalesce(v_member->>'name', '')), ''),
          nullif(v_member->>'user_id', '')::uuid)
  on conflict (booth_id, lower(btrim(email))) do update
    set name = coalesce(night_market.booth_staff.name, excluded.name),
        user_id = coalesce(night_market.booth_staff.user_id, excluded.user_id)
  returning * into v_row;

  return jsonb_build_object('ok', true, 'member', v_member, 'booth_staff', to_jsonb(v_row),
    'email_added', coalesce((v_member->>'email_added')::boolean, false));
end $$;

-- ---------------------------------------------------------------- 권한(실행)
-- 새 함수는 기본으로 public 실행 권한이 붙으므로, 회원 도우미는 아무도 못 부르게 하고
-- 저장 함수는 로그인한 사람에게만 연다(관리자 확인은 함수 안에서 한다).
revoke all on function night_market.member_for_staff(bigint, text) from public;
do $$
begin
  begin execute 'revoke all on function night_market.member_for_staff(bigint, text) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.member_for_staff(bigint, text) from authenticated'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.save_staff_from_participant(bigint, text, text) from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.save_staff_from_participant(bigint, text, text) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.save_booth_staff_from_participant(bigint, bigint, text) from public'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.save_booth_staff_from_participant(bigint, bigint, text) from anon'; exception when undefined_object then null; end;
end $$;
grant execute on function night_market.save_staff_from_participant(bigint, text, text) to authenticated;
grant execute on function night_market.save_booth_staff_from_participant(bigint, bigint, text) to authenticated;
