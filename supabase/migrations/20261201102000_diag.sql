-- 설치 점검용: 이 앱의 DB 계정이 bmr.* 도우미를 쓸 수 있는지 확인한다.
-- 개인 정보는 돌려주지 않는다(로그인 아이디·오류 문구·관리자 수만). 확인이 끝나면 다음 파일에서 지운다.
create or replace function night_market.diag() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid;
  e_uid text;
  e_admin text;
  e_staff text;
  a boolean;
  s boolean;
begin
  begin u := (select bmr.uid()); exception when others then e_uid := SQLERRM; end;
  begin a := (select bmr.is_admin()); exception when others then e_admin := SQLERRM; end;
  begin s := (select bmr.is_staff()); exception when others then e_staff := SQLERRM; end;
  return jsonb_build_object(
    'uid', u, 'uid_error', e_uid,
    'is_admin', a, 'admin_error', e_admin,
    'is_staff', s, 'staff_error', e_staff,
    'admins', (select count(*) from night_market.staff_members where role = 'admin'),
    'booths', (select count(*) from night_market.booths),
    'menus', (select count(*) from night_market.menus)
  );
end $$;
revoke all on function night_market.diag() from public;
grant execute on function night_market.diag() to anon, authenticated;
