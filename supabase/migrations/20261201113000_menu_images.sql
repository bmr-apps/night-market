-- 별무리 야시장 — 메뉴 사진
--   · 스토리지 버킷(night-market)은 비공개이고 공개 정책은 개발자 계정으로 바꿀 수 없어서,
--     사진을 DB 안(menu_images)에 작게 저장하고 menu_image() 함수로 내려 준다.
--     → 로그인하지 않은 손님도 메뉴판에서 사진을 볼 수 있고, 서명 주소 만료도 없다.
--   · 사진은 화면에서 480px 안으로 줄여 WebP(안 되면 JPEG)로 보낸다. 한 장 200KB 를 넘으면 거절한다.
--   · menus.image_url 은 밖에 있는 사진 주소를 쓸 때를 위해 남겨 둔다(화면은 image_url 이 있으면 그것을 먼저 쓴다).

alter table night_market.menus add column if not exists image_url text;
alter table night_market.menus add column if not exists has_image boolean not null default false;

create table if not exists night_market.menu_images (
  menu_id    bigint primary key references night_market.menus(id) on delete cascade,
  mime       text not null check (mime in ('image/webp', 'image/jpeg', 'image/png')),
  bytes      bytea not null check (octet_length(bytes) between 1 and 200000),
  width      integer,
  height     integer,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table night_market.menu_images enable row level security;
revoke all on night_market.menu_images from anon, authenticated;

-- ---------------------------------------------------------------- 메뉴 저장(사진 주소까지)
drop function if exists night_market.save_menu(bigint, bigint, text, integer, boolean, integer);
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

-- ---------------------------------------------------------------- 사진 저장·삭제·읽기
create or replace function night_market.save_menu_image(
  p_menu_id bigint,
  p_data text,
  p_mime text default 'image/webp',
  p_width integer default null,
  p_height integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_booth bigint;
  v_mime text := lower(btrim(coalesce(p_mime, 'image/webp')));
  v_bytes bytea;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  select booth_id into v_booth from night_market.menus m where m.id = p_menu_id;
  if not found then raise exception '메뉴를 찾을 수 없습니다.'; end if;
  if not night_market.is_admin() and not night_market.is_operator(v_booth) then
    raise exception '이 부스의 메뉴 사진을 바꿀 권한이 없습니다.' using errcode = '42501';
  end if;
  if v_mime not in ('image/webp', 'image/jpeg', 'image/png') then
    raise exception 'JPG·PNG·WebP 사진만 올릴 수 있습니다.' using hint = 'BAD_MIME';
  end if;
  if p_data is null or char_length(p_data) < 16 then
    raise exception '사진 내용이 비었습니다.' using hint = 'EMPTY_IMAGE';
  end if;

  begin
    v_bytes := decode(regexp_replace(p_data, '^data:[^,]*,', ''), 'base64');
  exception when others then
    raise exception '사진 내용을 읽지 못했습니다.' using hint = 'BAD_IMAGE';
  end;
  if octet_length(v_bytes) > 200000 then
    raise exception '사진이 너무 큽니다(200KB까지). 더 작은 사진으로 올려 주세요.' using hint = 'IMAGE_TOO_BIG';
  end if;

  insert into night_market.menu_images (menu_id, mime, bytes, width, height, updated_at, updated_by)
  values (p_menu_id, v_mime, v_bytes, p_width, p_height, now(), v_uid)
  on conflict (menu_id) do update
    set mime = excluded.mime, bytes = excluded.bytes, width = excluded.width, height = excluded.height,
        updated_at = now(), updated_by = excluded.updated_by;

  update night_market.menus set has_image = true where id = p_menu_id;
  return jsonb_build_object('ok', true, 'menu_id', p_menu_id, 'mime', v_mime, 'bytes', octet_length(v_bytes));
end $$;

create or replace function night_market.clear_menu_image(p_menu_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := night_market.current_uid();
  v_booth bigint;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  select booth_id into v_booth from night_market.menus m where m.id = p_menu_id;
  if not found then raise exception '메뉴를 찾을 수 없습니다.'; end if;
  if not night_market.is_admin() and not night_market.is_operator(v_booth) then
    raise exception '이 부스의 메뉴 사진을 바꿀 권한이 없습니다.' using errcode = '42501';
  end if;
  delete from night_market.menu_images where menu_id = p_menu_id;
  update night_market.menus set has_image = false where id = p_menu_id;
  return jsonb_build_object('ok', true, 'menu_id', p_menu_id);
end $$;

-- 메뉴판 사진은 로그인하지 않은 손님도 읽는다(메뉴판 자체가 공개).
create or replace function night_market.menu_image(p_menu_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v record;
begin
  select i.mime, encode(i.bytes, 'base64') as data, i.updated_at
    into v
    from night_market.menu_images i where i.menu_id = p_menu_id;
  if not found then return jsonb_build_object('menu_id', p_menu_id, 'data', null); end if;
  return jsonb_build_object('menu_id', p_menu_id, 'mime', v.mime, 'data', v.data, 'updated_at', v.updated_at);
end $$;

-- ---------------------------------------------------------------- 권한
revoke all on function night_market.save_menu(bigint, bigint, text, integer, boolean, integer, text) from public, anon;
grant execute on function night_market.save_menu(bigint, bigint, text, integer, boolean, integer, text) to authenticated;

revoke all on function night_market.save_menu_image(bigint, text, text, integer, integer) from public, anon;
grant execute on function night_market.save_menu_image(bigint, text, text, integer, integer) to authenticated;
revoke all on function night_market.clear_menu_image(bigint) from public, anon;
grant execute on function night_market.clear_menu_image(bigint) to authenticated;

revoke all on function night_market.menu_image(bigint) from public;
grant execute on function night_market.menu_image(bigint) to anon, authenticated;
