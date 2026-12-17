-- 야시장 마감 — 부스 전체를 한 번에 마감/재개
-- · 행사가 끝난 뒤 관리자가 [통계·관리 → 종합]에서 [야시장 마감]을 누르면
--   지금 시즌의 모든 부스가 open = false 가 되어 POS 결제가 서버에서 막힌다(process_payment 가 BOOTH_CLOSED 로 거절).
-- · 마감은 장부를 건드리지 않는다. 충전·주문·참여자·부스·메뉴 행은 그대로 남고, [영업 재개]로 되돌릴 수 있다.
-- · 재개할 때 '마감 전에 문을 닫아 둔 부스'까지 함께 열리지 않도록, 마감 순간 열려 있던 부스 id 를 따로 적어 둔다.
--   (마감 시각도 이 표에 남겨 종합 대시보드에 보여 준다.)
-- · 시즌 자체(seasons.is_active)는 건드리지 않는다. 열려 있는 시즌이 하나도 없으면
--   active_season_id() 가 null 이 되어 메뉴판·관리 화면·통계가 모두 멈추기 때문에, 마감은 '영업 마감'으로만 둔다.
--   시즌 보관은 이미 있는 [시즌 → 새 시즌 열기]가 맡는다.
-- 데이터는 만들기만 하고 고치지 않는다(기존 행 변경·삭제 없음).

-- ---------------------------------------------------------------- 1. 마감 기록 표
create table if not exists night_market.market_closures (
  season_id      bigint primary key references night_market.seasons(id) on delete cascade,
  closed_at      timestamptz not null default now(),
  closed_by      uuid,
  open_booth_ids bigint[] not null default '{}'
);
alter table night_market.market_closures enable row level security;
-- 화면은 함수로만 읽고 쓴다(표 직접 접근은 막는다).
revoke all on night_market.market_closures from anon, authenticated;

-- ---------------------------------------------------------------- 2. 일괄 마감 / 재개
create or replace function night_market.admin_set_market_open(p_open boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := night_market.current_uid();
  v_season bigint := night_market.active_season_id();
  v_ids    bigint[];
  v_total  int;
  v_open   int;
  v_changed int := 0;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '28000'; end if;
  if not night_market.is_admin() then
    raise exception '야시장 마감은 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
  if v_season is null then
    raise exception '열려 있는 시즌이 없습니다.' using hint = 'NO_SEASON';
  end if;
  if p_open is null then
    raise exception '마감인지 재개인지 알 수 없습니다.' using hint = 'BAD_ARG';
  end if;

  if p_open then
    -- 재개: 마감 순간 열려 있던 부스만 다시 연다. 그 전에 이미 닫아 둔 부스는 그대로 둔다.
    select c.open_booth_ids into v_ids
      from night_market.market_closures c where c.season_id = v_season;
    if v_ids is null or cardinality(v_ids) = 0 then
      -- 마감 기록이 없거나(또는 마감 순간 문을 연 부스가 없거나) → 관리자가 고른 '모두 열기'로 본다.
      update night_market.booths set open = true
        where season_id = v_season and not open;
    else
      update night_market.booths set open = true
        where season_id = v_season and id = any(v_ids);
    end if;
    get diagnostics v_changed = row_count;
    delete from night_market.market_closures where season_id = v_season;
  else
    -- 마감: 지금 열려 있는 부스 id 를 적어 두고 전부 닫는다.
    select coalesce(array_agg(b.id order by b.sort, b.id), '{}'::bigint[]) into v_ids
      from night_market.booths b where b.season_id = v_season and b.open;
    insert into night_market.market_closures (season_id, closed_at, closed_by, open_booth_ids)
    values (v_season, now(), v_uid, v_ids)
    on conflict (season_id) do update
      set closed_at = now(), closed_by = excluded.closed_by, open_booth_ids = excluded.open_booth_ids;
    update night_market.booths set open = false
      where season_id = v_season and open;
    get diagnostics v_changed = row_count;
  end if;

  select count(*), count(*) filter (where b.open) into v_total, v_open
    from night_market.booths b where b.season_id = v_season;

  return jsonb_build_object(
    'ok', true, 'season_id', v_season, 'changed', v_changed,
    'total', v_total, 'open', v_open, 'closed', v_total - v_open,
    'is_closed', (v_total > 0 and v_open = 0)
  );
end $$;

-- ---------------------------------------------------------------- 3. 지금 상태(마감 시각 포함)
create or replace function night_market.admin_market_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_season bigint := night_market.active_season_id();
  v_total  int;
  v_open   int;
  v_closed_at timestamptz;
  v_name   text;
begin
  if not night_market.is_admin() then
    raise exception '관리자만 볼 수 있습니다.' using errcode = '42501';
  end if;
  if v_season is null then
    return jsonb_build_object('season_id', null, 'total', 0, 'open', 0, 'closed', 0, 'is_closed', false);
  end if;
  select count(*), count(*) filter (where b.open) into v_total, v_open
    from night_market.booths b where b.season_id = v_season;
  select c.closed_at, nullif(btrim(coalesce(s.name, '')), '')
    into v_closed_at, v_name
    from night_market.market_closures c
    left join night_market.staff_members s on s.user_id = c.closed_by
    where c.season_id = v_season;
  -- 마감 기록이 없으면 closed_at 은 null (화면은 시각 없이 '마감'만 보여 준다)
  return jsonb_build_object(
    'season_id', v_season, 'total', v_total, 'open', v_open, 'closed', v_total - v_open,
    'is_closed', (v_total > 0 and v_open = 0),
    'closed_at', v_closed_at, 'closed_by', v_name
  );
end $$;

-- ---------------------------------------------------------------- 4. 실행 권한
revoke all on function night_market.admin_set_market_open(boolean) from public;
revoke all on function night_market.admin_market_state() from public;
do $$
begin
  begin execute 'revoke all on function night_market.admin_set_market_open(boolean) from anon'; exception when undefined_object then null; end;
  begin execute 'revoke all on function night_market.admin_market_state() from anon'; exception when undefined_object then null; end;
end $$;
grant execute on function night_market.admin_set_market_open(boolean) to authenticated;
grant execute on function night_market.admin_market_state() to authenticated;
