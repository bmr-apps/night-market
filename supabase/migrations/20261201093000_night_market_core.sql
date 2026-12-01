-- 별무리 야시장 — 핵심 표(참여자·부스·메뉴·충전·주문·운영자)와 RLS
-- · 모든 객체는 night_market 스키마 안에만 만든다.
-- · 정책·함수에서는 auth.uid() 대신 bmr.uid() 를 쓴다(개발자 DB 계정은 auth 스키마 권한이 없음).
-- · 이 앱의 가장 중요한 규칙: **잔액이 모자라면 결제가 되지 않는다.**
--   → 참여자 표에 `check (balance >= 0)` 을 걸어 DB 차원에서 마이너스 잔액을 원천 차단하고,
--     결제·취소는 모두 night_market.process_payment / cancel_order 같은 함수 안에서
--     참여자 행을 `for update` 로 잠근 뒤 계산한다(동시에 두 부스에서 결제해도 잔액이 음수가 되지 않음).
-- · 돈이 움직이는 표(charges·orders)는 고치지 않고 '취소' 상태로 남겨 이력을 보존한다.

-- night_market 스키마는 BMR APPS 허브가 이 앱 몫으로 이미 만들어 두었다.
-- (개발자 계정에는 DB 의 CREATE 권한이 없어 create schema 는 쓰지 않는다)

-- ---------------------------------------------------------------- 로그인 사람 도우미
-- 플랫폼 표준 bmr.uid()/bmr.email() 을 쓰되, security definer 함수의 소유 계정처럼
-- bmr.* 를 실행할 수 없는 자리에서는 요청 토큰(request.jwt.claims)으로 한 번 더 시도한다.
create or replace function night_market.current_uid() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid;
  claims text;
  sub text;
begin
  begin
    uid := (select bmr.uid());
  exception when others then
    uid := null;
  end;
  if uid is null then
    begin
      claims := current_setting('request.jwt.claims', true);
      sub := (claims::jsonb) ->> 'sub';
      if sub is not null and sub <> '' then uid := sub::uuid; end if;
    exception when others then
      uid := null;
    end;
  end if;
  return uid;
end $$;

create or replace function night_market.current_email() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  mail text;
  claims text;
begin
  begin
    mail := (select bmr.email());
  exception when others then
    mail := null;
  end;
  if mail is null or mail = '' then
    begin
      claims := current_setting('request.jwt.claims', true);
      mail := (claims::jsonb) ->> 'email';
    exception when others then
      mail := null;
    end;
  end if;
  return nullif(lower(btrim(coalesce(mail, ''))), '');
end $$;

-- ---------------------------------------------------------------- 참여자(지갑)
create table if not exists night_market.participants (
  id          bigint generated always as identity primary key,
  name        text not null check (char_length(btrim(name)) between 1 and 30),
  grade       smallint check (grade between 1 and 12),
  kind        text not null default 'student' check (kind in ('student', 'teacher', 'guest')),
  email       text,
  user_id     uuid,                              -- 로그인 계정과 이어진 경우
  balance     integer not null default 0 check (balance >= 0),  -- ★ 마이너스 잔액 원천 차단
  note        text,
  created_at  timestamptz not null default now(),
  created_by  uuid
);
-- 같은 학년에 같은 이름은 한 명만 (학년이 다르면 동명이인 허용, 학년 없음은 0으로 묶어 비교)
create unique index if not exists participants_name_key
  on night_market.participants (coalesce(grade, 0), lower(btrim(name)));
create unique index if not exists participants_user_key
  on night_market.participants (user_id) where user_id is not null;
create index if not exists participants_grade_idx on night_market.participants (grade, name);

-- ---------------------------------------------------------------- 부스
create table if not exists night_market.booths (
  id         bigint generated always as identity primary key,
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  tagline    text,
  color      text not null default 'cyan' check (color in ('cyan', 'yellow', 'green', 'coral', 'purple')),
  open       boolean not null default true,
  sort       integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists booths_name_key on night_market.booths (lower(btrim(name)));

-- ---------------------------------------------------------------- 메뉴
create table if not exists night_market.menus (
  id         bigint generated always as identity primary key,
  booth_id   bigint not null references night_market.booths(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  price      integer not null check (price > 0 and price <= 100000),
  sold_out   boolean not null default false,
  sort       integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists menus_name_key on night_market.menus (booth_id, lower(btrim(name)));
create index if not exists menus_booth_idx on night_market.menus (booth_id, sort, id);

-- ---------------------------------------------------------------- 운영자
-- 이 앱의 관리자(교사) 명부. 이메일로 먼저 등록해 두면 그 계정이 로그인할 때 자동으로 이어진다.
create table if not exists night_market.staff_members (
  id         bigint generated always as identity primary key,
  email      text not null check (position('@' in email) > 1),
  name       text,
  role       text not null default 'operator' check (role in ('admin', 'operator')),
  user_id    uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists staff_members_email_key on night_market.staff_members (lower(btrim(email)));

-- 부스 담당자. 이메일만 등록해 두고, 그 계정이 로그인하면 user_id 가 붙는다.
create table if not exists night_market.booth_staff (
  id         bigint generated always as identity primary key,
  booth_id   bigint not null references night_market.booths(id) on delete cascade,
  email      text not null check (position('@' in email) > 1),
  name       text,
  user_id    uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists booth_staff_key on night_market.booth_staff (booth_id, lower(btrim(email)));
create index if not exists booth_staff_user_idx on night_market.booth_staff (user_id);

-- ---------------------------------------------------------------- 충전(돈 넣기)
create table if not exists night_market.charges (
  id            bigint generated always as identity primary key,
  participant_id bigint not null references night_market.participants(id) on delete cascade,
  amount        integer not null check (amount > 0 and amount <= 1000000),
  method        text not null default 'cash' check (method in ('cash', 'transfer', 'card', 'other')),
  note          text,
  status        text not null default 'active' check (status in ('active', 'canceled')),
  balance_after integer not null check (balance_after >= 0),
  created_by    uuid,
  created_at    timestamptz not null default now(),
  canceled_at   timestamptz,
  canceled_by   uuid,
  cancel_reason text
);
create index if not exists charges_participant_idx on night_market.charges (participant_id, created_at desc);
create index if not exists charges_recent_idx on night_market.charges (created_at desc);

-- ---------------------------------------------------------------- 주문(결제)
create table if not exists night_market.orders (
  id             bigint generated always as identity primary key,
  booth_id       bigint not null references night_market.booths(id) on delete restrict,
  participant_id bigint not null references night_market.participants(id) on delete cascade,
  total          integer not null check (total > 0),
  status         text not null default 'paid' check (status in ('paid', 'canceled')),
  note           text,
  balance_after  integer not null check (balance_after >= 0),
  created_by     uuid,
  created_at     timestamptz not null default now(),
  canceled_at    timestamptz,
  canceled_by    uuid,
  cancel_reason  text
);
create index if not exists orders_booth_idx on night_market.orders (booth_id, created_at desc);
create index if not exists orders_participant_idx on night_market.orders (participant_id, created_at desc);

create table if not exists night_market.order_items (
  id         bigint generated always as identity primary key,
  order_id   bigint not null references night_market.orders(id) on delete cascade,
  menu_id    bigint references night_market.menus(id) on delete set null,
  menu_name  text not null,              -- 메뉴 이름·가격은 주문 당시 값을 그대로 남긴다
  unit_price integer not null check (unit_price > 0),
  qty        integer not null check (qty between 1 and 99),
  line_total integer not null check (line_total > 0)
);
create index if not exists order_items_order_idx on night_market.order_items (order_id);
create index if not exists order_items_menu_idx on night_market.order_items (menu_id);

-- ---------------------------------------------------------------- 행사 설정(한 줄짜리)
create table if not exists night_market.event_settings (
  id         boolean primary key default true check (id),
  title      text not null default '별무리 야시장',
  note       text,
  updated_at timestamptz not null default now()
);
insert into night_market.event_settings (id) values (true) on conflict (id) do nothing;

-- ---------------------------------------------------------------- RLS
alter table night_market.participants    enable row level security;
alter table night_market.booths          enable row level security;
alter table night_market.menus           enable row level security;
alter table night_market.staff_members   enable row level security;
alter table night_market.booth_staff     enable row level security;
alter table night_market.charges         enable row level security;
alter table night_market.orders          enable row level security;
alter table night_market.order_items     enable row level security;
alter table night_market.event_settings  enable row level security;

-- 메뉴판(부스·메뉴·행사 이름)은 로그인하지 않아도 볼 수 있다.
drop policy if exists booths_public_read on night_market.booths;
create policy booths_public_read on night_market.booths for select to anon, authenticated using (true);

drop policy if exists menus_public_read on night_market.menus;
create policy menus_public_read on night_market.menus for select to anon, authenticated using (true);

drop policy if exists settings_public_read on night_market.event_settings;
create policy settings_public_read on night_market.event_settings for select to anon, authenticated using (true);

-- 나머지 표(참여자·충전·주문·운영자)는 정책을 두지 않는다 = 브라우저에서 직접 읽고 쓰기 모두 막힘.
-- 이 표들은 아래 RPC(함수) 안에서 권한을 확인한 뒤에만 다룬다.

-- ---------------------------------------------------------------- 권한
do $$ begin
  execute 'grant usage on schema night_market to anon, authenticated';
exception when others then null; end $$;

grant select on night_market.booths, night_market.menus, night_market.event_settings to anon, authenticated;
revoke all on night_market.participants, night_market.staff_members, night_market.booth_staff,
  night_market.charges, night_market.orders, night_market.order_items from anon, authenticated;
-- 표는 함수(security definer)로만 다루므로 쓰기 권한을 주지 않는다.
