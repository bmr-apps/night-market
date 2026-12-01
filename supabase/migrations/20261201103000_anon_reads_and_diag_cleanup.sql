-- 로그인하지 않은 손님도 '나'를 물어볼 수 있게 한다.
--   me()/my_wallet() 은 로그인 정보가 없으면 {signed_in:false} 만 돌려주고 아무 개인 정보도 주지 않는다.
--   (화면은 이 답을 보고 로그인 버튼과 메뉴판만 보여 준다. 막아 두면 손님 화면에서 401 오류가 콘솔에 남는다)
grant execute on function night_market.me() to anon;
grant execute on function night_market.my_wallet() to anon;

-- 설치 점검용 함수는 역할을 다했으니 지운다.
drop function if exists night_market.diag();
