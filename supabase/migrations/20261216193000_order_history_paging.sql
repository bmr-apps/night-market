-- 주문·충전 내역이 일정 건수를 넘어가면 더 이상 볼 수 없던 문제 수정
--   · recent_orders / recent_charges 에 p_offset(건너뛸 건수)을 더해 '더 보기'로 이어 볼 수 있게 한다.
--   · 관리 화면에서 지난 시즌을 볼 때도 이어 볼 수 있게 p_season_id 를 더한다(지금 시즌이 아니면 관리자만).
--   · 같은 시각에 여러 건이 있어도 빠지거나 겹치지 않게 id 내림차순을 두 번째 정렬 기준으로 둔다.
--   · 기존 함수는 인자를 늘리기 위해 지운 뒤 다시 만든다(기본값이 있는 인자만 더하면 두 함수가 겹쳐 부를 수 없다).
-- 데이터(주문·충전·지갑)는 건드리지 않는다.

drop function if exists night_market.recent_orders_of(bigint, bigint, integer);
drop function if exists night_market.recent_orders(bigint, integer);
drop function if exists night_market.recent_charges_of(bigint, integer);
drop function if exists night_market.recent_charges(integer);

-- 시즌별 최근 주문(내부 도우미 — 화면에는 recent_orders 로만 나간다)
create or replace function night_market.recent_orders_of(
  p_season_id bigint,
  p_booth_id bigint default null,
  p_limit integer default 20,
  p_offset integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'booth_id', x.booth_id, 'booth', x.booth, 'name', x.name, 'grade', x.grade, 'kind', x.kind,
      'total', x.total, 'status', x.status, 'created_at', x.created_at, 'canceled_at', x.canceled_at,
      'items', x.items) order by x.created_at desc, x.id desc)
    from (
      select o.id, o.booth_id, b.name as booth, p.name, p.grade, p.kind, o.total, o.status, o.created_at, o.canceled_at,
        coalesce((select jsonb_agg(jsonb_build_object('menu_name', oi.menu_name, 'qty', oi.qty, 'line_total', oi.line_total)
                   order by oi.id)
                  from night_market.order_items oi where oi.order_id = o.id), '[]'::jsonb) as items
      from night_market.orders o
      join night_market.booths b on b.id = o.booth_id
      join night_market.participants p on p.id = o.participant_id
      where o.season_id = p_season_id
        and (p_booth_id is null or o.booth_id = p_booth_id)
      order by o.created_at desc, o.id desc
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
      offset greatest(coalesce(p_offset, 0), 0)
    ) x), '[]'::jsonb);
end $$;

create or replace function night_market.recent_orders(
  p_booth_id bigint default null,
  p_limit integer default 20,
  p_offset integer default 0,
  p_season_id bigint default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_season bigint := coalesce(p_season_id, night_market.active_season_id());
begin
  if p_booth_id is not null and not night_market.is_operator(p_booth_id) then
    raise exception '이 부스의 주문을 볼 권한이 없습니다.' using errcode = '42501';
  end if;
  if p_booth_id is null and not night_market.is_admin() then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  if p_season_id is not null and v_season is distinct from night_market.active_season_id()
     and not night_market.is_admin() then
    raise exception '지난 시즌의 주문은 관리자만 볼 수 있습니다.' using errcode = '42501';
  end if;
  return night_market.recent_orders_of(v_season, p_booth_id, p_limit, p_offset);
end $$;

-- 시즌별 최근 충전(내부 도우미 — 화면에는 recent_charges 로만 나간다)
create or replace function night_market.recent_charges_of(
  p_season_id bigint,
  p_limit integer default 20,
  p_offset integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'participant_id', x.participant_id, 'name', x.name, 'grade', x.grade, 'kind', x.kind,
      'amount', x.amount, 'method', x.method, 'note', x.note, 'status', x.status,
      'balance_after', x.balance_after, 'created_at', x.created_at, 'canceled_at', x.canceled_at) order by x.created_at desc, x.id desc)
    from (
      select c.id, c.participant_id, p.name, p.grade, p.kind, c.amount, c.method, c.note, c.status,
             c.balance_after, c.created_at, c.canceled_at
      from night_market.charges c join night_market.participants p on p.id = c.participant_id
      where c.season_id = p_season_id
      order by c.created_at desc, c.id desc
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
      offset greatest(coalesce(p_offset, 0), 0)
    ) x), '[]'::jsonb);
end $$;

create or replace function night_market.recent_charges(
  p_limit integer default 20,
  p_offset integer default 0,
  p_season_id bigint default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_season bigint := coalesce(p_season_id, night_market.active_season_id());
begin
  if not night_market.is_staff_member() then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;
  if p_season_id is not null and v_season is distinct from night_market.active_season_id()
     and not night_market.is_admin() then
    raise exception '지난 시즌의 충전은 관리자만 볼 수 있습니다.' using errcode = '42501';
  end if;
  return night_market.recent_charges_of(v_season, p_limit, p_offset);
end $$;

-- 새로 만든 함수의 실행 권한 — 내부 도우미는 아무도 직접 부르지 못하게, 화면용은 로그인한 사람만.
revoke all on function night_market.recent_orders_of(bigint, bigint, integer, integer) from public;
revoke all on function night_market.recent_charges_of(bigint, integer, integer) from public;
revoke all on function night_market.recent_orders(bigint, integer, integer, bigint) from public;
revoke all on function night_market.recent_charges(integer, integer, bigint) from public;

do $$
begin
  begin execute 'revoke all on function night_market.recent_orders_of(bigint, bigint, integer, integer) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_orders_of(bigint, bigint, integer, integer) from authenticated'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_charges_of(bigint, integer, integer) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_charges_of(bigint, integer, integer) from authenticated'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_orders(bigint, integer, integer, bigint) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.recent_charges(integer, integer, bigint) from anon'; exception when undefined_object then null; end;
end $$;

grant execute on function night_market.recent_orders(bigint, integer, integer, bigint) to authenticated;
grant execute on function night_market.recent_charges(integer, integer, bigint) to authenticated;
