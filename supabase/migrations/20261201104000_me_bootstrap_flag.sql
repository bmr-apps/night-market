-- me() 에 '아직 관리자가 없다' 표시를 더한다.
--   화면은 이 값이 true 이고 내가 관리자가 아니면 [이 계정을 관리자로] 단추를 보여 준다
--   (BMR APPS 관리자·학교 계정이 첫 관리자가 되는 길). 이미 적용한 함수는 고치지 않고 새로 만든다.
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
    'bootstrap_needed', (select count(*) = 0 from night_market.staff_members s where s.role = 'admin'),
    'my_booths', v_booths,
    'participant', case when v_part.id is null then null else jsonb_build_object(
        'id', v_part.id, 'name', v_part.name, 'grade', v_part.grade, 'kind', v_part.kind,
        'balance', v_part.balance, 'linked', (v_part.user_id = v_uid)) end
  );
end $$;
revoke all on function night_market.me() from public;
grant execute on function night_market.me() to authenticated, anon;
