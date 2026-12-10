-- 별무리 야시장 — 부스 담당자(학생)도 자기 부스 메뉴를 직접 관리한다
--
-- 지금까지 화면에는 부스 담당자용 메뉴 관리가 없었고, 서버도 delete_menu 만 관리자 전용이었다.
--   · save_menu / save_menu_image / clear_menu_image / set_sold_out : 이미 그 부스 담당자(is_operator) 허용
--   · delete_menu : is_admin() 만 허용 → 담당자가 자기 부스 메뉴를 지울 수 없었다(이번에 고침)
--
-- 지키는 경계
--   · 권한은 언제나 '그 메뉴가 속한 부스'로만 본다. 담당자는 **자기 부스** 메뉴만 추가·수정·삭제할 수 있고,
--     다른 부스 메뉴는 p_booth_id·p_id 를 어떻게 보내도 막힌다(is_operator 는 그 부스만 참).
--   · 지난(보관된) 시즌의 메뉴는 관리자도 담당자도 고칠 수 없다(assert_season_writable).
--   · 무결성 오류(외래키 등)는 영어 제약 메시지 대신 한국어로 안내한다.

create or replace function night_market.delete_menu(p_menu_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row night_market.menus%rowtype;
  v_season bigint;
begin
  select * into v_row from night_market.menus m where m.id = p_menu_id;
  if not found then
    raise exception '메뉴를 찾을 수 없습니다. 새로고침한 뒤 다시 시도해 주세요.' using hint = 'NOT_FOUND';
  end if;

  -- 관리자이거나, 이 메뉴가 속한 부스의 담당자
  if not night_market.is_admin() and not night_market.is_operator(v_row.booth_id) then
    raise exception '이 부스의 메뉴를 지울 권한이 없습니다.' using errcode = '42501';
  end if;

  select season_id into v_season from night_market.booths b where b.id = v_row.booth_id;
  perform night_market.assert_season_writable(v_season);

  begin
    delete from night_market.menus where id = p_menu_id;
  exception when foreign_key_violation then
    raise exception '이 메뉴로 만든 주문 기록이 남아 있어 지울 수 없습니다. 대신 품절로 표시해 주세요.'
      using hint = 'ORDER_HISTORY';
  end;

  return jsonb_build_object('ok', true, 'menu_id', p_menu_id,
                            'booth_id', v_row.booth_id, 'name', v_row.name);
end $$;

revoke all on function night_market.delete_menu(bigint) from public, anon;
grant execute on function night_market.delete_menu(bigint) to authenticated;
