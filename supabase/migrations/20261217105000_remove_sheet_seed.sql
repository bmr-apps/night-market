-- 이전 야시장(구글 시트) 부스 불러오기 기능 제거 — 시드 RPC 삭제
-- · 앱 화면·샘플 데이터와 함께 seed_booths(p_booths jsonb) 함수를 내린다.
-- · 행사 데이터(booths, menus, participants, orders, charges, seasons)는 건드리지 않는다.
-- · 이 함수를 부르던 화면은 같은 배포에서 사라졌으므로 남은 호출자는 없다.
drop function if exists night_market.seed_booths(jsonb);
