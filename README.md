# 별무리 야시장 · 개발 안내

BMR APPS 의 **별무리 야시장** 앱입니다. 부스 메뉴판, 부스별 선결제 POS, 충전소, 실시간 통계를 한 화면에서 씁니다.

## 이 앱이 하는 일

| 화면 | 누가 | 무엇을 |
|---|---|---|
| 메뉴판 | 누구나(로그인 없이) | 부스 10곳의 메뉴·가격·품절, 오늘의 총 매출·주문 수. **학생 이름·잔액은 보이지 않음** |
| 부스 POS | 그 부스 담당 · 관리자 | 참여자 검색(초성·학년·교사·일반) → 메뉴 담기 → **선결제**, 최근 결제 취소(전액 환불) |
| 메뉴 관리 | 부스 담당(학생) | 자기 부스 메뉴 추가·수정·품절·사진·삭제 (다른 부스 메뉴는 보이지도 않고 서버가 막습니다) |
| 충전소 | 운영 교사 · 관리자 | 참여자 검색/현장 등록 → 현금·계좌이체로 충전, 최근 충전 취소 |
| 내 지갑 | 로그인한 학생·교사 | 본인 잔액과 충전·구매 내역 (관리자가 등록한 내 학교 이메일로 연결) |
| 통계·관리 | 관리자 | **종합 대시보드**(정산 KPI·운영 상태·부스 매출 순위·학년별 현황·인기 메뉴·정산 자료 내려받기·야시장 마감), 참여자별 현황·회원 추가·수정·삭제·CSV, 부스·메뉴 관리, 운영자 지정, 명단 일괄 등록, 시트 부스 불러오기, 초기화 |

### 돈에 관한 규칙 (중요)

- **잔액이 모자라면 결제되지 않습니다.** 화면에서 버튼을 잠글 뿐 아니라 DB 함수가 막고,
  `night_market.participants.balance` 에 `check (balance >= 0)` 이 걸려 있어 마이너스 잔액은 저장 자체가 안 됩니다.
- 결제·충전·취소는 모두 `supabase/migrations/` 의 RPC(`process_payment`, `process_charge`, `cancel_order`, `cancel_charge`)로만 합니다.
  브라우저는 표를 직접 고칠 수 없습니다(RLS 정책 없음 + 쓰기 권한 없음).
- 결제는 참여자 행을 `for update` 로 잠근 뒤 잔액을 확인하고 차감합니다 — 같은 사람이 두 부스에서 동시에 결제해도 한 건씩 처리됩니다.
- 가격은 언제나 DB 의 메뉴 가격을 씁니다(브라우저가 보낸 금액을 믿지 않음).
- 주문·충전 기록은 지우지 않고 `canceled` 로 남깁니다(이력 보존).

### 권한

| 역할 | 정해지는 법 |
|---|---|
| 관리자 | BMR APPS 관리자(`bmr.is_admin()`), 또는 `night_market.staff_members` 의 `admin` 행(이메일/계정) |
| 운영 교사 | `staff_members` 의 `operator` 행 — 충전소 사용 가능 |
| 부스 담당 | `night_market.booth_staff` 의 그 부스 행 — 그 부스 POS·메뉴만 |
| 학생 | 위에 없으면 본인 지갑만 |

- 이메일만 등록해 두면 그 계정이 처음 로그인할 때 `bind_my_account()` 가 계정 아이디를 붙입니다.
- 관리자가 한 명도 없을 때는 학교 계정(`@bmrschool.org`)이나 BMR APPS 승인 개발자가 `claim_admin()` 으로 첫 관리자가 됩니다.

### 참여자 구분 — 학생 · 교사 · 일반

| 구분 | `participants.kind` | `grade` | 화면 배지 |
|---|---|---|---|
| 학생 | `student` | 필수(1~12) | `10학년` |
| 교사 | `teacher` | 없음 | `교사` |
| 일반(학부모·외부인·졸업생) | `general` | 없음 | `일반` |

- DB가 짝을 강제합니다: `check ((grade is null) = (kind <> 'student'))`.
- 학년이 없으면 같은 이름이라도 교사·일반을 따로 등록할 수 있습니다 —
  중복 기준(유니크 인덱스)이 `(학년, 이름, 구분)` 입니다.
- 현장 등록(POS·충전소): `10김이삭` 처럼 학년을 붙이면 그 학년 학생, 이름만 넣면 **교사로 등록 / 일반으로 등록 / 학년 골라 학생으로 등록** 중에 고릅니다.
  `교사 김선생` · `일반 홍길동` 처럼 구분을 붙여도 됩니다.
- 명단 일괄 등록(`import_participants`): 줄마다 `교사 김선생` · `교사/김선생` · `일반 홍길동` · `일반/홍길동` 을 읽고,
  구분 열(`김선생,교사`)도 읽습니다. 구분을 안 적은 줄은 화면에서 고른 기본 구분(교사/일반)으로 들어갑니다.
  · 한 번에 붙여넣은 줄 가운데 **같은 이메일이 두 번** 나오면(형제·학부모 메일 등) 뒤 줄은 메일만 비우고
    사람은 그대로 등록합니다(`email_skipped`). 예전에는 unique 오류로 **배치 전체가 되돌려져** 아무도 등록되지 않았습니다.
  · 첫 충전 금액이 100만원을 넘으면 100만원으로 맞추고 `capped` 로 몇 명인지 돌려줍니다
    (예전에는 `charges` 한도(check) 위반으로 배치가 통째로 실패했습니다).
  · 이름이 비었거나 30자를 넘는 줄만 건너뛰고 나머지는 그대로 등록합니다.
- 예전에 학년 없이 `student` 로 들어가 있던 줄은 지금까지 '교직원'으로 보이던 줄이라 `teacher` 로 옮겼습니다.
  [통계·관리 → 참여자] 의 이메일 칸을 눌러 구분을 바로잡을 수 있습니다.

### 회원 추가·수정·삭제 — [통계·관리 → 참여자]

- **추가**: 카드 오른쪽 위 **회원 추가** → 이름·구분(학생/교사/일반)·학년·내 지갑 이메일(선택)을 적습니다.
  `add_participant` 를 부르고, 같은 이름·구분이 이미 있으면 새로 만들지 않고
  `created: false` 로 돌려줘 화면이 *이미 명단에 있습니다 — [수정]에서 고치세요* 라고 알려 줍니다.
  이메일은 형식을 먼저 확인하고(`BAD_EMAIL`), 다른 회원이 쓰는 이메일이면 `EMAIL_TAKEN`/`DUPLICATE` 로 거절합니다
  (예전에는 형식이 틀린 이메일도 저장되고, 남의 이메일은 조용히 무시됐습니다).
- **수정**: 표의 각 줄 **[수정]** 단추 → 이름·구분·학년·지갑 이메일을 고칩니다(`admin_update_participant`, 관리자만).
  예전처럼 **내 지갑 이메일 칸**을 눌러도 같은 창이 열리고, 이메일을 비우면 연결이 해제됩니다.
- **삭제**: 표의 각 줄 **[삭제]** 단추(수정 창 안에도 있음). 지우기 전에 `admin_participant_usage` 로
  **충전·주문 건수와 잔액**을 서버에서 받아, *충전 N건·주문 M건이 함께 삭제되고 정산 수치가 바뀝니다* 라고
  숫자로 경고한 뒤 확인을 받습니다. 충전·주문은 `on delete cascade` 라 함께 지워지고,
  그 사람이 운영자·부스 담당이면 **그 권한은 남는다**는 것도 함께 알려 줍니다(운영자 탭에서 따로 뺍니다).
  삭제는 `admin_delete_participant`(관리자만)이며 로그인 → `is_admin()` → `assert_season_writable()` 순서로 확인합니다.
- **보관된 시즌**에서는 추가·수정·삭제 단추가 나오지 않고, 함수도 `ARCHIVED_SEASON` 으로 거절합니다(조회·CSV만).
- 표의 줄을 누르면 여전히 그 사람의 충전·구매 이력이 열립니다(단추 클릭은 `stopPropagation` 으로 분리).

### 내 지갑 연결은 관리자가 합니다

- 참여자에게 **학교 이메일**을 등록하면(`admin_update_participant`), 그 이메일로 로그인한 계정의 [내 지갑]에 그 사람의 잔액·내역이 보입니다.
  이메일 하나에는 지갑 하나만 붙습니다(부분 유니크 인덱스 `participants_email_key`).
- 본인이 이름을 골라 연결하는 옛 방식(`link_my_wallet`)은 막았습니다 — 부르면 '운영 교사에게 요청하세요' 안내만 돌려줍니다.
- [통계·관리 → 참여자] 표의 **내 지갑 이메일** 칸에서 등록·수정·해제할 수 있고, CSV 에도 함께 나갑니다.
  명단 일괄 등록에서도 줄마다 이메일을 함께 넣을 수 있습니다(`김이삭,kim@bmrschool.org`).

### 운영자·부스 담당자는 등록된 회원에서 고릅니다

- [통계·관리 → 운영자] 에서 **등록된 회원**(참여자 명단)을 이름·초성·구분(학년/교사/일반)으로 찾아 고르고,
  권한(운영 교사/관리자)만 골라 추가합니다. 이름은 회원 명단의 이름을 그대로 씁니다.
- 이메일이 이미 등록된 회원은 단추 한 번으로 끝나고, 그 회원이 이미 운영자면 단추가 **권한 바꾸기**로 바뀝니다.
- 이메일이 없는 회원은 그 줄에서 **이메일 넣고 추가**를 누르면 칸이 열립니다. 적은 이메일은
  `save_staff_from_participant` / `save_booth_staff_from_participant` 한 번 호출로 **참여자 명단의 내 지갑 이메일과 운영자 등록을 함께** 처리합니다(둘 중 하나만 되는 일이 없음).
  이미 다른 회원이 쓰는 이메일이면 거절하고, 참여자 명단의 이메일도 바꾸지 않습니다.
- 같은 방식으로 **부스 담당자**도 회원에서 고릅니다(부스마다 따로). 이미 그 부스 담당이면 `이 부스 담당` 배지가 붙습니다.
- 명단에 없는 사람(외부 강사 등)은 각 카드의 **명단에 없는 사람은 이메일로 직접 추가**를 열어 예전처럼 이메일로 넣습니다.
- **마지막 관리자는 내릴 수 없습니다.** 앱 관리자가 한 명뿐일 때 그 사람을 운영 교사로 내리거나(save_staff·
  save_staff_from_participant) 명부에서 빼면(remove_staff) `LAST_ADMIN` 으로 막습니다 — 관리자가 0명이 되면
  아무도 앱을 관리할 수 없기 때문입니다. 권한을 넘길 때는 **새 관리자를 먼저 등록**하고 나서 내리세요.
  본인 줄은 계정 아이디뿐 아니라 **이메일로도** 알아보고 보호합니다(아직 로그인 전이라 계정이 비어 있어도).
- 관리자가 0명이 된 상태라면 `claim_admin` 이 내 이메일의 기존 운영 교사 줄을 **관리자로 올려** 되살립니다
  (예전에는 같은 이메일 행과 부딪혀 unique 오류로 되살릴 수 없었습니다).

### 시즌(회차) — 학기마다 새로 열고, 지난 시즌은 보관

- 야시장은 학기(회차)마다 새로 엽니다. `night_market.seasons` 가 시즌 목록이고,
  `booths`·`participants`·`charges`·`orders`·`booth_staff` 가 `season_id` 로 시즌에 속합니다.
- **열려 있는 시즌은 언제나 하나** — 부분 유니크 인덱스 `seasons_active_key` 가 DB 에서 막습니다.
- **지난 시즌은 읽기 전용** — 충전·결제·취소·명단 수정·부스/메뉴 수정 함수는 맨 앞에서
  `assert_season_writable()` 로 거절합니다(`hint = 'ARCHIVED_SEASON'`). 조회와 CSV 만 됩니다.
- 관리자 함수: `admin_list_seasons`(시즌별 참여자·충전·사용·주문 요약), `admin_overview(p_season_id)`
  (지난 시즌 통계·명단·매출), `admin_create_season(이름, 회원 복사, 부스 복사, 메뉴·사진 복사)`,
  `admin_switch_season`, `admin_rename_season`.
- 새 시즌을 열면 지금 시즌은 `archived + is_active=false + closed_at=now()` 로 내려가고,
  회원 명단은 **잔액 0원**으로 복사됩니다(이메일·계정 포함, 충전·주문은 복사하지 않음).
  부스 틀을 고르면 메뉴·사진·부스 담당자까지 함께 복사됩니다.
- 이름·이메일·계정 중복 기준이 **시즌 안**으로 좁혀져(`participants_name_key`·`participants_email_key`·
  `participants_user_key`, `booths_name_key`) 같은 회원이 다음 시즌에 다시 참여할 수 있습니다.
- `staff_members`(관리자·운영 교사)는 **전역**이라 매 시즌 다시 등록하지 않아도 됩니다.
- 화면: 상단에 지금 시즌 이름, [통계·관리] 상단에 시즌 드롭다운·`보관된 시즌 조회 중 (읽기 전용)` 배지,
  [통계·관리 → 시즌] 에 이름 수정·새 시즌 열기·시즌 목록이 있습니다.
  `행사 초기화`(reset_event)는 **지금 열린 시즌만** 지우고 지난 시즌 장부는 남깁니다.

### 종합 대시보드 · 정산 자료 · 야시장 마감 — [통계·관리 → 종합]

- 첫 탭이 **종합**입니다. 총 충전·총 사용·남은 잔액·주문·취소·정합성 차액, 열린/마감 부스 수, 시즌 상태,
  부스별 매출 순위(비중 막대), 학년·구분별 현황표, 인기 메뉴 TOP 10 을 한 화면에서 봅니다.
- **정산 자료 내려받기** — `src/report.js` 가 CSV 줄을 만들고 `downloadCsv` 가 UTF-8 BOM 을 붙여 저장합니다(엑셀에서 바로 열림).
  - 통합 리포트 한 파일에 정산 요약 / 구분·학년별 현황 / 부스별 매출 / 메뉴별 판매 / 참여자 현황 /
    전체 주문 내역 / 전체 충전 내역이 모두 들어갑니다. 개별 CSV(부스·메뉴, 주문, 충전, 참여자)도 받을 수 있습니다.
  - `recent_orders`·`recent_charges` 는 한 번에 100건까지만 주므로, `fetchAllOrders`·`fetchAllCharges` 가
    `offset` 을 끝까지 밀어 **그 시즌의 모든 주문·충전**을 모읍니다(보관된 시즌은 `p_season_id` 로 조회).
- **야시장 마감** — `admin_set_market_open(false)` 이 지금 시즌의 모든 부스를 `open=false` 로 바꿉니다.
  POS 결제는 서버(`process_payment`)가 `BOOTH_CLOSED` 로 거절하고, 상단 배지·메뉴판·POS 에 마감 안내가 뜹니다.
  **장부(충전·주문·잔액·참여자)는 그대로**이고 `admin_set_market_open(true)`(영업 재개)로 되돌립니다.
  마감 순간 열려 있던 부스 id 는 `night_market.market_closures` 에 적어 두어, 재개할 때
  *마감 전에 이미 닫아 둔 부스*까지 함께 열리지 않습니다. 마감 시각·마감한 사람은 `admin_market_state` 로 읽습니다.
  - 시즌 자체(`seasons.is_active`)는 건드리지 않습니다. 열린 시즌이 하나도 없으면 메뉴판·통계가 멈추기 때문입니다.
    시즌 보관은 [통계·관리 → 시즌 → 새 시즌 열기]가 맡습니다.

### 부스·메뉴 — [통계·관리 → 부스·메뉴]

- 저장은 `save_booth` · `save_menu`(관리자, 부스 담당은 그 부스 메뉴만). 같은 시즌 안에서 부스 이름,
  부스 하나 안에서 메뉴 이름은 겹칠 수 없습니다(`booths_name_key`·`menus_name_key`).
  겹치면 예전에는 영어 제약 오류가 그대로 떴는데, 지금은 *같은 이름의 부스/메뉴가 이미 있습니다* 라고 알려 줍니다.
- 부스 담당자(학생)는 [메뉴 관리] 탭에서 **자기 부스 메뉴만** 추가·수정·품절·사진·삭제합니다(서버 `save_menu`·`set_sold_out`·`save_menu_image`·`clear_menu_image`·`delete_menu` 가 `is_operator(그 부스)` 를 봅니다).
  **다른 부스 메뉴는 추가·수정·삭제 모두 막힙니다** — 권한은 언제나 그 메뉴가 속한 부스로만 봅니다.
- 메뉴 삭제 확인은 브라우저 기본 `confirm` 이 아니라 앱 확인 창을 씁니다(아이폰 홈화면 앱에서 기본 창이 뜨지 않음).
  실패하면 이유가 창 안에 남습니다(토스트만 떴다 사라지지 않음). 지운 메뉴의 지난 주문 기록은 그대로 남습니다(`order_items.menu_id` 만 비워짐).
- 부스 삭제는 확인 창을 거칩니다. 주문 기록이 있으면 지울 수 없고 `마감`으로 둬야 합니다.
- **시트 부스 불러오기**(`seed_booths`)는 `color` 를 안 보낸 부스도 기본 색(하늘색)으로 넣습니다
  (예전에는 not-null 위반으로 실패). 이미 있는 부스·메뉴는 건너뜁니다.

### 메뉴 사진

- `menus.image_url`(밖의 사진 주소) 과 `night_market.menu_images`(DB에 저장한 사진) 두 가지를 씁니다.
- 스토리지 버킷 `night-market` 는 비공개이고 공개 정책은 개발자 계정으로 바꿀 수 없어서,
  화면에서 사진을 **480px 안·WebP(안 되면 JPEG)·200KB 이하**로 줄여 DB에 넣고
  공개 함수 `menu_image(menu_id)` 로 내려 줍니다 → 로그인하지 않은 손님도 메뉴판에서 사진을 봅니다(서명 주소 만료 없음).
- 올리기·지우기는 관리자와 그 부스 담당자만: `save_menu_image` / `clear_menu_image`.
- 사진이 없는 메뉴는 아무 자리도 차지하지 않습니다. 사진은 화면에 들어올 때만 받습니다(IntersectionObserver).

## 한눈에 보기

| 항목 | 값 |
|---|---|
| 앱 주소 | https://apps.bmrschool.net/night-market/ |
| 저장소 | https://github.com/bmr-apps/night-market |
| Supabase 주소 | `https://psupfmarnyxontorftio.supabase.co` |
| 공개(publishable) 키 | `.env.example` 에 들어 있음 (브라우저에 넣어도 되는 공개 값) |
| 내 데이터베이스 스키마 | `night_market` (이 안에서는 표·뷰·함수·정책을 마음대로) |
| 내 DB 계정 | `night_market_dev` (비밀번호는 허브 [대시보드](https://apps.bmrschool.net/hub/apps) → 내 서비스 → 이 앱 → **앱 정보 → DB 접속 정보**에서 한 번 받기) |
| 파일 버킷 | `night-market` (비공개) |
| 서버 함수 | `night-market-fn` → `https://psupfmarnyxontorftio.supabase.co/functions/v1/night-market-fn/hello` |
| 함수 비밀값 이름 | `NIGHT_MARKET_` 로 시작 (예: `NIGHT_MARKET_EXAMPLE_KEY`) |
| 앱 이름·설명 | 허브에서 관리자가 고치면 새로고침만으로 반영 (`src/app-info.js` 의 `loadAppInfo()`) |

## 1. 시작하기

```bash
git clone https://github.com/bmr-apps/night-market.git
cd night-market
npm install
cp .env.example .env.local     # 그리고 DATABASE_URL 의 비밀번호 칸을 채우기
npm run dev                    # http://localhost:5173/night-market/
```

- `main` 브랜치에 올리면(push) GitHub Actions 가 빌드해서 **https://apps.bmrschool.net/night-market/** 에 자동으로 배포합니다 (1~2분).
- Vite 프로젝트라 React, Vue, Svelte 등 원하는 도구를 더해도 됩니다. `vite.config.js` 의 `base: '/night-market/'` 는 그대로 두세요.
- 지금 들어 있는 것은 준비 중 안내 페이지(`index.html`, `src/main.js`, `src/style.css`)와 연결 도우미 `src/supabase.js`, `src/app-info.js` 뿐입니다. 마음대로 지우고 바꾸셔도 됩니다.

## 2. 데이터베이스 접속

### 비밀번호 받기 (허브에서, 한 번만)

1. **https://apps.bmrschool.net/hub/apps** 에 담당자 메일로 로그인한 뒤 **내 서비스** → **별무리 야시장** 을 눌러 **앱 정보 → DB 접속 정보**를 엽니다. 허브 계정이 없으면 같은 메일로 가입하세요(관리자가 초대 메일을 보내 줄 수도 있습니다). 지금은 가입하면 확인 메일 없이 바로 로그인되지만 바뀔 수 있으니, 확인 메일이 오면 링크를 눌러 마쳐 주세요. 가입한 뒤 관리자가 **개발자**로 올려 주어야 내 서비스가 보입니다.
   담당자 메일과 허브 계정 메일이 같으면 자동으로 연결됩니다.
2. **'처음 비밀번호 받기'** 를 누르면 접속 정보와 비밀번호가 **딱 한 번** 보입니다. 서버 사본은 그 순간 지워집니다.
3. **복사**해서 바로 `.env.local` 의 `DATABASE_URL` 이나 비밀번호 관리 프로그램에 저장하세요. 창을 닫으면 다시 볼 수 없습니다.
4. 잊어버렸거나 남에게 보였다면 같은 화면의 **'새 비밀번호 발급'** 을 누르세요. 새 비밀번호가 한 번 보이고, **이전 비밀번호는 바로 못 쓰게 됩니다.**

> 비밀번호는 **저장소·채팅·메일·화면 캡처에 올리지 마세요.** `.env.local` 은 저장소에 올라가지 않게 되어 있습니다.
> 받기·새로 발급은 모두 허브에 기록됩니다(비밀번호 값은 기록하지 않음).

### 비밀번호 직접 바꾸기

내 계정으로 접속한 상태에서 바꿀 수 있습니다. **psql 의 `\password`** 를 쓰면 새 비밀번호가 암호화된 형태로만 서버에 갑니다.

```bash
psql "$DATABASE_URL"
=> \password night_market_dev
Enter new password: ********
```

또는 SQL 로: `alter role current_user password '새-비밀번호';` (이 방법은 평문이 서버로 가니 `\password` 를 권합니다.)

- 바꾸면 **예전 비밀번호를 쓰던 곳(`.env.local`, AI 도구 설정 등)이 모두 끊깁니다.** 새 비밀번호로 고쳐 주세요.
- 서버 함수 `night-market-fn` 는 따로 있는 함수 전용 계정을 써서 **영향을 받지 않습니다.**
- 길고 무작위인 비밀번호(20자 이상)를 쓰세요.

### 접속 정보

```bash
# .env.local
DATABASE_URL=postgresql://night_market_dev.psupfmarnyxontorftio:<비밀번호>@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres
```

- 사용자 이름은 `night_market_dev.psupfmarnyxontorftio` 처럼 **뒤에 프로젝트 이름이 붙은 형태**입니다 (공용 접속기 Supavisor 규칙).
- `5432` 는 일반(세션) 접속, `6543` 은 짧은 요청용(트랜잭션) 접속입니다. 개발할 때는 5432 를 쓰세요.
- 직접 주소 `db.psupfmarnyxontorftio.supabase.co:5432` (사용자 이름 `night_market_dev`)는 IPv6 전용이라 학교망에서는 안 될 수 있습니다.
- 동시에 접속할 수 있는 연결은 **5개**까지, 한 문장은 기본 **15초**까지 돕니다.

**접속 방법은 편한 것으로:**

```bash
# psql
psql "$DATABASE_URL"

# 마이그레이션: supabase/migrations/ 에 SQL 파일을 만들고 (예: 20261112093000_create_events.sql)
npm run db:migrate      # 아직 안 한 파일만 이름 순서대로 실행, 기록은 night_market._migrations 표에
```

- **AI 코딩 도구**(Cursor, Claude Code, Codex 등)에 "`.env.local` 의 DATABASE_URL 로 `night_market` 스키마에 표를 만들어 줘"라고 맡겨도 됩니다. 연결 문자열은 도구 설정에만 넣고 코드에 적지 않게 해 주세요.
- `supabase db push` 는 프로젝트 공용 기록표(`supabase_migrations`)를 써서 이 계정으로는 쓸 수 없습니다. 위의 `npm run db:migrate` 를 쓰세요.
- 내 계정은 **`night_market` 스키마 안에서만** 만들고 고칠 수 있습니다. 다른 앱 스키마, 허브 표, 로그인 사용자 표(`auth.users`)는 읽을 수도 없습니다.
- Supabase 대시보드 화면은 쓸 수 없습니다 (대시보드 권한은 프로젝트 전체에 걸려서).

## 3. 브라우저에서 데이터 쓰기 (supabase-js)

`src/supabase.js` 에 연결이 준비되어 있습니다. `db: { schema: 'night_market' }` 덕분에 `from('documents')` 는 `night_market.documents` 를 뜻합니다.

```js
import { supabase } from './supabase.js';

// 읽기
const { data, error } = await supabase.from('documents')
  .select('id, data, created_at')
  .eq('collection', 'notice')
  .order('created_at', { ascending: false });

// 쓰기 (로그인한 사람만, owner 는 자동으로 내 아이디)
await supabase.from('documents').insert({ collection: 'notice', data: { title: '연구소 소식', body: '…' } });

// 고치기·지우기 (내 문서만)
await supabase.from('documents').update({ data: { title: '고친 제목' } }).eq('id', id);
await supabase.from('documents').delete().eq('id', id);
```

## 4. JSON 문서 방식으로 시작하기

처음부터 표를 설계하지 않아도 되도록 **`night_market.documents`** 표를 하나 만들어 두었습니다.
`collection`(종류) + `data`(JSON) 구조라, 새 칸이 필요하면 JSON 에 그냥 넣으면 됩니다.

| 칸 | 뜻 |
|---|---|
| `id` | 문서 번호 (자동) |
| `collection` | 종류. 예: `notice`, `activity`, `member` |
| `data` | 내용 JSON. 예: `{ "title": "…", "date": "2026-11-12", "tags": ["연수"] }` |
| `owner` | 쓴 사람(로그인 아이디, 자동) |
| `created_at`, `updated_at` | 만든·고친 시각 (자동) |

```js
// JSON 안의 값으로 찾기
await supabase.from('documents').select('*').eq('collection', 'activity').eq('data->>status', 'open');
// 배열·객체 포함 여부
await supabase.from('documents').select('*').contains('data', { tags: ['연수'] });
// JSON 안의 값만 골라 받기
await supabase.from('documents').select('id, title:data->>title, date:data->>date');
```

```sql
-- SQL 로 볼 때
select data->>'title' as title, data->'tags' as tags from night_market.documents where collection = 'activity';
-- 자주 찾는 JSON 값이 있으면 색인을 더하세요
create index on night_market.documents ((data->>'status')) where collection = 'activity';
```

기본 규칙(정책): **누구나 읽기 · 로그인하면 내 문서 쓰기 · 내 문서만 고치기·지우기.**
앱에 맞게 바꾸거나, 정식 표를 만든 뒤 `documents` 를 지워도 됩니다.

## 5. 표를 직접 만들고 RLS 로 지키기

브라우저에서 보이는 데이터는 **표 권한 + RLS(행 보안 정책)** 로만 지켜집니다. 새 표를 만들면 이렇게 하세요.

> **`auth.uid()` 대신 `bmr.uid()` 를 쓰세요.** Supabase 문서·AI 도구는 `auth.uid()` 를 쓰지만, 개발자 DB 계정은 `auth` 스키마 권한이 없어서 `permission denied for schema auth` 오류가 납니다.
> `bmr.uid()`(로그인한 사람 아이디), `bmr.jwt()`(로그인 토큰 내용), `bmr.role()`(`anon`/`authenticated`), `bmr.email()` 은 `auth.*` 와 똑같이 동작합니다.
> AI 도구에 맡길 때도 "auth.uid() 대신 bmr.uid() 를 써 줘"라고 알려 주세요.

```sql
create table night_market.events (
  id bigint generated always as identity primary key,
  title text not null,
  starts_at timestamptz,
  owner uuid not null default bmr.uid(),
  created_at timestamptz not null default now()
);
-- (BMR APPS 가 새 표의 RLS 를 자동으로 켜 둡니다. 그래도 직접 적어 두면 확실합니다)
alter table night_market.events enable row level security;

-- ① 누구나 읽기
create policy "누구나 읽기" on night_market.events for select to anon, authenticated using (true);
-- ② 내 것만 쓰기·고치기·지우기
create policy "내 것 쓰기"   on night_market.events for insert to authenticated with check (owner = (select bmr.uid()));
create policy "내 것 고치기" on night_market.events for update to authenticated using (owner = (select bmr.uid())) with check (owner = (select bmr.uid()));
create policy "내 것 지우기" on night_market.events for delete to authenticated using (owner = (select bmr.uid()));
-- 쓰기 권한은 직접 줘야 합니다 (기본은 읽기만)
grant insert, update, delete on night_market.events to authenticated;
```

**③ 멤버 표로 '우리 앱 사람만'**

```sql
create table night_market.members (
  user_id uuid primary key,
  role text not null default 'member' check (role in ('member', 'admin'))
);
-- 정책 안에서 쓸 도우미 (security definer 라 members 표 RLS 와 무관하게 확인)
create function night_market.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from night_market.members where user_id = (select bmr.uid()))
$$;
create policy "멤버만 읽기" on night_market.events for select to authenticated using ((select night_market.is_member()));
create policy "본인 멤버 정보 보기" on night_market.members for select to authenticated using (user_id = (select bmr.uid()));
-- 첫 멤버는 SQL 로 넣기: 사용자 아이디는 앱에서 (await supabase.auth.getUser()).data.user.id 로 확인
insert into night_market.members (user_id, role) values ('<사용자 uuid>', 'admin');
```

**④ BMR APPS 에서 승인된 개발자만:** `bmr.is_staff()` (BMR APPS 관리자는 `bmr.is_admin()`)

```sql
create policy "개발자만 읽기" on night_market.events for select to authenticated using ((select bmr.is_staff()));
```

### 꼭 알아 둘 안전장치

- **RLS 자동 켜기:** 이 스키마에 새 표를 만들면 BMR APPS 가 RLS 를 자동으로 켭니다. 정책이 없으면 브라우저에서는 **아무것도 안 보이고 아무것도 못 씁니다**(안전한 쪽으로 막힘). 화면에 데이터가 안 나오면 정책부터 확인하세요.
- **기본 권한은 '읽기'만:** 새 표는 브라우저 역할(anon, authenticated)에 읽기(select)만 주어집니다. 쓰기는 위처럼 `grant insert, update, delete …` 를 직접 하세요. RLS 를 깜빡해도 '누구나 쓰기'가 되지 않게 하려는 장치입니다.
- **RLS 를 끄면(`disable row level security`) 그 표는 누구나 읽을 수 있게 됩니다.** 끄지 마세요.
- **뷰(view)** 는 자동으로 `security_invoker = true`(보는 사람 권한으로 RLS 적용)가 됩니다. 구체화 뷰는 브라우저 권한이 빠집니다.
- **`security definer` 함수**는 표 주인 권한으로 RLS 를 건너뜁니다. 위 `is_member()` 처럼 참/거짓만 돌려주는 도우미로만 쓰고, 데이터를 돌려주는 함수는 `security invoker`(기본값)로 만드세요. 함수에는 `set search_path = ''` 를 붙이세요.
- 학생 개인정보를 다룬다면 시작 전에 관리자와 꼭 상의해 주세요.

## 6. 로그인 (BMR APPS 공용 계정)

로그인은 프로젝트 전체가 함께 쓰는 Supabase Auth 입니다. 허브(https://apps.bmrschool.net)에서 가입한 계정으로 이 앱에도 로그인할 수 있고,
**누가 무엇을 볼지는 개발자가 RLS 로 정합니다** (`bmr.uid()`, `bmr.jwt()` — 아래 5장 참고).

### 구글 로그인 (켜져 있음)

관리자가 프로젝트 전체에 **구글 로그인을 켜 두었습니다.** 따로 설정할 것 없이 아래처럼 부르면 됩니다. 시작 코드의 **`src/auth.js`** 에 같은 도우미가 들어 있어요.

```html
<button id="login">구글로 로그인</button> <button id="logout" hidden>로그아웃</button> <span id="who"></span>
```

```js
import { loginWithGoogle, logout, onUserChange } from './auth.js';

document.querySelector('#login').onclick = loginWithGoogle;   // 구글 화면 → 이 앱 주소로 돌아옴
document.querySelector('#logout').onclick = logout;
onUserChange((user) => {
  document.querySelector('#who').textContent = user ? user.email : '';
  document.querySelector('#login').hidden = !!user;
  document.querySelector('#logout').hidden = !user;
});
```

- 돌아올 주소(`redirectTo`)는 **이 앱 자기 주소**입니다: 배포 `https://apps.bmrschool.net/night-market/`, 로컬 `http://localhost:5173/night-market/` (`src/auth.js` 가 알아서 고름).
- 허용된 돌아올 주소는 `https://apps.bmrschool.net/**`, `http://localhost:5173/**`, `http://localhost:3000/**` 뿐입니다. 다른 주소(다른 포트·도메인)가 필요하면 관리자에게 요청하세요. 허용 안 된 주소면 사이트 첫 화면으로 돌아갑니다.
- 카카오 등 다른 소셜 로그인은 아직 꺼져 있습니다.

### 그 밖의 로그인 코드

```js
import { supabase } from './supabase.js';

// 이메일·비밀번호 로그인 (허브와 같은 계정)
const { data, error } = await supabase.auth.signInWithPassword({ email, password });

// 지금 로그인한 사람 (서버에 확인)
const { data: { user } } = await supabase.auth.getUser();   // user?.id, user?.email

// 로그인 상태가 바뀔 때
supabase.auth.onAuthStateChange((event, session) => { /* 화면 다시 그리기 */ });

// 로그아웃
await supabase.auth.signOut({ scope: 'local' });   // 이 앱에서만. 그냥 signOut() 은 허브·다른 앱 로그인까지 모두 끊음
```

> **계정은 모든 앱이 함께 씁니다.** `auth.users` 는 BMR APPS 전체에 하나라서, 다른 앱에 가입한 사람이나 구글 계정이 있는 **누구나** 내 앱에도 로그인할 수 있습니다. 그래서 '로그인했다'만으로 권한을 주지 말고, **내 앱 멤버 표**(5-③ `night_market.members` + `is_member()`)로 이 앱 사람을 따로 관리하세요. 멤버 표는 앱마다 내 스키마에 있으므로 다른 앱과 섞이지 않습니다.
> 정책에서 로그인한 사람 아이디는 `auth.uid()` 와 같은 값인 **`bmr.uid()`** 로 씁니다 (개발자 DB 계정은 `auth` 스키마 권한이 없음).
>
> **'로그인했다' ≠ '승인된 개발자다'.** 공용 계정은 누구나 가입할 수 있습니다. 학교 사람만 쓰게 하려면 `bmr.is_staff()` 나 멤버 표(5-③④)로 막으세요.
> 권한 판단에 `user_metadata`(사용자가 직접 바꿀 수 있는 값)는 쓰지 마세요.

- 로그인 저장 칸은 앱마다 따로 둡니다(`storageKey: 'bmr-app-night-market-auth'`). 그래서 허브와 이 앱은 각각 로그인합니다.
- 비밀번호 재설정·가입 메일 같은 설정은 프로젝트 전체 설정이라 관리자에게 요청하세요.

## 7. 파일 저장 (Storage)

버킷 `night-market` 는 **비공개**이고, 기본 규칙은 **로그인한 사람은 이 버킷 파일 읽기 · 자기 폴더(`<내 아이디>/…`)에만 올리기 · 자기가 올린 파일만 바꾸기·지우기** 입니다.

```js
const { data: { user } } = await supabase.auth.getUser();
const path = `${user.id}/${Date.now()}-${file.name}`;
await supabase.storage.from('night-market').upload(path, file);                  // 올리기 (최대 10MB)
const { data } = await supabase.storage.from('night-market').createSignedUrl(path, 60 * 60); // 1시간짜리 보기 주소
await supabase.storage.from('night-market').remove([path]);                       // 지우기
```

파일 정책(공개로 열기, 다른 폴더 규칙 등)은 개발자 DB 계정으로 바꿀 수 없어서 **관리자에게 요청**하세요.

### 그룹 공용 파일 (여러 사람이 함께 쓰는 파일)

교직원·학년·동아리처럼 **여러 사람이 함께 쓰는 파일**은 앱 버킷이 아니라 공용 버킷 `bmr-files` 에 둡니다.
경로의 첫 칸이 **그룹 주소 이름**이라서, 로그인한 사람은 **자기가 속한 그룹 폴더만** 보고 올릴 수 있습니다 (그룹장은 그 그룹 파일을 지울 수도 있음).

```js
// 그룹 주소 이름은 허브 → 👥 그룹·명부 에서 확인 (예: staff, grade-10, info-club)
await supabase.storage.from('bmr-files').upload('grade-10/현장학습-안내.pdf', file);   // 우리 그룹 폴더에 올리기
const { data } = await supabase.storage.from('bmr-files').list('grade-10');            // 우리 그룹 파일 목록
const { data: url } = await supabase.storage.from('bmr-files').createSignedUrl('grade-10/현장학습-안내.pdf', 60 * 60);
```

그룹 명부(누가 그 그룹인지)는 앱이 직접 관리하지 않습니다 — 서버 함수에서 `checkHubGroups()` 로 물어보세요 (아래 8장).

## 8. 서버 함수 (Edge Function)

외부 API 호출, 비밀 키 사용, 메일 발송처럼 브라우저에서 하면 안 되는 일은 서버 함수로 합니다.
시작 함수 **`night-market-fn`** 가 이미 배포되어 있고, 코드는 `supabase/functions/night-market-fn/index.ts` 에 있습니다.

```js
import { supabase, FN_URL } from './supabase.js';
// supabase-js 로 부르기 (로그인했으면 내 토큰이 함께 갑니다)
const { data } = await supabase.functions.invoke('night-market-fn/hello', { method: 'GET' });
// 직접 부르기
const { data: { session } } = await supabase.auth.getSession();
const r = await fetch(`${FN_URL}/documents?collection=notice`, { headers: session ? { Authorization: `Bearer ${session.access_token}` } : {} });
```

시작 함수가 보여 주는 것: 부른 사람 확인(`/hello`), 앱 전용 비밀값 읽기(`NIGHT_MARKET_*`), 내 스키마 조회·저장(`/documents`, 내 DB 계정으로 접속).

**바꾸는 순서**

1. `supabase/functions/night-market-fn/index.ts` 를 고치거나, `supabase/functions/night-market-<이름>/index.ts` 로 새 함수를 만듭니다 (이름은 꼭 `night-market-` 로 시작, 끝부분은 영문 소문자·숫자를 하이픈으로 이어 20자까지, **추가 함수는 앱마다 3개까지**).
2. 저장소에 올리면 GitHub Actions 의 **서버 함수 검사·배포**가 형식을 확인합니다.
3. **이 앱의 '서버 함수 자동 배포'가 켜져 있으면, `main` 에 올릴 때(push) 검사가 통과한 뒤 바뀐 함수가 자동으로 배포됩니다** (1~2분). 새 함수 폴더는 이때 새로 만들어집니다. 꺼져 있으면 배포되지 않고 실행 Summary 에 안내가 나옵니다 — 허브 → 내 서비스 → 앱 정보 → **개발자 셀프서비스**에서 **자동 배포 켜 달라고 요청**을 누르면 관리자가 1클릭으로 승인합니다. 저장소의 Actions 탭 → 실행 → Summary 에서 함수별 버전과 `/health` 결과를 볼 수 있고, 모든 함수를 다시 배포하려면 Actions 탭에서 **서버 함수 검사·배포 → Run workflow** 를 누르세요.
   저장소에는 비밀값이 없습니다. GitHub 가 서명한 1회용 신분증(OIDC)으로 허브가 이 저장소의 `main` 인지 확인한 뒤 **이 앱 몫의 함수(`night-market-fn`, `night-market-<이름>`)만** 배포합니다.
   허브 전용 비밀값(`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL` 등)이나 다른 앱 비밀값 이름이 코드에 있으면 배포가 거부됩니다.
   안 쓰는 추가 함수는 개발자 셀프서비스의 **서버 함수 → 지우기**로 지우고, 저장소 폴더도 함께 지우세요 (폴더가 남아 있으면 다음 push 때 다시 만들어집니다).
4. 비밀값(API 키 등)은 허브 → 내 서비스 → 앱 정보 → **개발자 셀프서비스 → 함수 비밀값**에서 직접 넣습니다. 이름은 `NIGHT_MARKET_` 로 시작해야 하고(예: `NIGHT_MARKET_EXAMPLE_KEY`), 값은 **쓰기 전용**이라 저장한 뒤 다시 볼 수 없습니다(감사 기록에도 이름만). 코드에서는 `Deno.env.get('NIGHT_MARKET_…')` 로 읽습니다. `NIGHT_MARKET_DB_URL` 은 허브가 관리하는 값이라 바꿀 수 없습니다.
5. 함수 로그(콘솔 출력·요청 결과)와 내 DB 계정 로그는 같은 셀프서비스의 **로그 보기**에서 최근 1·6·24시간 범위로 봅니다. 이 앱 것만 보이고 비밀값처럼 보이는 글자는 가려지지만, 로그에 학생 개인정보·비밀값을 찍지 마세요.

> 함수는 표 주인 권한으로 접속해서 RLS 를 거치지 않습니다. 누가 무엇을 볼 수 있는지는 함수 코드에서 직접 확인하세요.
> 함수는 함수 전용 DB 계정(`night_market_fn`, 내 계정 권한을 그대로 물려받음)으로 접속해서, 내 비밀번호를 바꿔도 함수는 계속 동작합니다.

### 허브 도우미 (`lib/hub.ts`) — 메일·AI·그룹을 한 줄로

`supabase/functions/night-market-fn/lib/hub.ts` 에 바로 쓸 수 있는 도우미가 들어 있습니다. 토큰은 함수 비밀값에만 있고 브라우저로 나가지 않습니다.

```ts
import { sendHubMail, askHubAi, checkHubGroups, hubGroupMembers, healthJson } from './lib/hub.ts';

// 1) 메일 — 보내는 주소는 허브가 정합니다 (bmrapps@bmrschool.org)
await sendHubMail({ to: 'teacher@bmrschool.org', subject: '안내', text: '본문', html: '<p>본문</p>' });

// 2) AI — Gemini·OpenAI·Claude·Grok. 모델·한도는 허브 '🤖 앱 AI' 에서 정합니다
const { text, tokens } = await askHubAi({ prompt: '이 글을 세 줄로 요약해 줘', max_tokens: 512 });

// 3) 학교 그룹·명부 — '이 사람이 10학년인가?'
const me = await checkHubGroups('student@bmrschool.org', ['10학년', '정보동아리']);
if (me.asked[0]?.member) { /* 10학년이 맞음 */ }

// 4) 그룹 구성원 목록 (메일만, 최대 1,000명)
const { group, members } = await hubGroupMembers('grade-10');

// 5) /health 표준 모양 — 허브 운영 현황이 이 값을 읽습니다
return new Response(JSON.stringify(healthJson(true)), { headers: { 'Content-Type': 'application/json' } });
```

- 토큰이 없으면 `NIGHT_MARKET_MAIL_TOKEN`·`NIGHT_MARKET_AI_TOKEN` 을 허브 → 내 서비스 → 이 앱 → **개발자 셀프서비스**에서 발급하세요 (새 앱은 만들 때 자동 발급).
- `healthJson(DB연결됨)` 은 `{ ok, db, app, mail_ready, ai_hub, time }` 을 돌려줍니다. `mail_ready`·`ai_hub` 는 토큰이 있는지로 정해집니다.

### 이메일 보내기

앱이 알림·안내 메일을 보낼 때는 서버 함수에서 허브의 `hub-mail` 을 부릅니다. **보내는 주소는 허브가 정합니다** — `night-market@mail.bmrschool.net` (표시 이름만 `from_name` 으로 정할 수 있음). Resend 키는 앱이 갖지 않고, 함수 비밀값 `NIGHT_MARKET_MAIL_TOKEN` 으로 이 앱 신분만 증명합니다.

한도: **앱마다 하루 100통, 한 시간 20통, 한 통에 받는 사람 10명**. 학교 전체도 하루 100통입니다(무료 요금 한도를 나눠 씁니다). 앱이 활성 상태가 아니면 보낼 수 없습니다. 본문은 기록하지 않고, 제목·받는 사람 수·결과만 허브 감사 기록에 남습니다.

```ts
// supabase/functions/night-market-fn/index.ts  (또는 함께 둔 mail.ts)
const token = Deno.env.get('NIGHT_MARKET_MAIL_TOKEN');
const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/hub-mail`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    to: 'teacher@bmrschool.org',
    subject: '안내',
    text: '본문',
    html: '<p>본문</p>',
    from_name: '별무리 야시장',   // 선택. 기본은 앱 이름
    // reply_to: 'me@bmrschool.org',
  }),
});
const { ok, id, from, error } = await r.json();
```

시작 틀의 `supabase/functions/night-market-fn/lib/hub.ts` 에 `sendHubMail()` 이 들어 있고, 예전 파일 `mail.ts` 는 같은 것을 `sendMail()` 로 다시 내보냅니다. 토큰을 브라우저·저장소·로그에 넣지 마세요.

> 함수 비밀값은 프로젝트 공용이라, 다른 앱 함수도 이론상 `NIGHT_MARKET_MAIL_TOKEN` 을 읽을 수 있습니다. 그래도 Resend 키 자체는 암호문으로만 허브 함수가 씁니다. 학교 전체에 중요한 안내는 관리자와 상의하세요.

## 9. 관리자에게 요청할 것


개발자 계정으로는 못 하고 관리자(dev@bmrschool.org)가 해야 하는 일입니다. 허브의 앱 신청 화면이나 메일로 요청하세요. (요청할 때 비밀번호·키 값은 적지 마세요)
함수 비밀값 넣기, 새 서버 함수(`night-market-<이름>`, 3개까지), 함수·DB 로그 보기, 자동 배포 켜기 요청은 이제 **허브 → 내 서비스 → 앱 정보 → 개발자 셀프서비스**에서 직접 합니다.

| 할 일 | 이유 |
|---|---|
| 서버 함수 자동 배포 켜기 | 셀프서비스에서 **요청** → 관리자가 1클릭 승인 (켜면 push 권한으로 공용 키를 읽을 수 있어서) |
| 추가 서버 함수 3개 넘게 쓰기 | 프로젝트 전체 함수 수 한도를 나눠 씀 |
| 다른 소셜 로그인(카카오 등) 켜기, 허용된 돌아올 주소 추가, 로그인 메일 설정 (구글 로그인은 이미 켜져 있음) | 프로젝트 전체 설정 |
| 파일 버킷 정책 바꾸기, 버킷 공개로 열기 | `storage` 스키마 권한 필요 |
| 확장 기능(extension) 추가 | 프로젝트 전체에 영향 |
| 접속 수·시간 한도 조정 (비밀번호는 허브에서 직접) | 관리자 권한 |
| 실시간(Realtime) 구독 켜기 | 프로젝트 전체 설정 |

## 10. 지켜 주세요

- **비밀 키는 브라우저 코드에 넣지 않기.** `VITE_` 로 시작하는 값은 모두 공개됩니다. 공개(publishable) 키만 넣고, DB 비밀번호·service_role·secret 키·외부 API 키는 절대 넣지 마세요.
- **같은 주소를 쓰는 앱들:** 아래 '공용 주소에서 지킬 규칙'을 지켜 주세요.
- **무료 한도를 모든 앱이 나눠 씀:** DB 500MB, 파일 1GB, 서버 함수 호출 월 50만 번. 큰 파일·대량 데이터는 미리 상의해 주세요. 일주일 동안 아무도 쓰지 않으면 프로젝트가 잠시 멈출 수 있습니다.
- **학생 개인정보**는 관리자와 상의한 뒤에만 다룹니다.

## 11. 공용 주소에서 지킬 규칙

모든 앱이 `https://apps.bmrschool.net/<앱 주소>/` 처럼 **한 주소(같은 출처)** 를 함께 씁니다. 브라우저 입장에서는 한 사이트라서, 조심하지 않으면 서로의 저장값·로그인·화면을 망가뜨릴 수 있어요.

1. **브라우저 저장소는 같은 서랍입니다.** localStorage·sessionStorage·IndexedDB·쿠키를 모든 앱이 같이 씁니다. 이름 앞에 꼭 **`night-market:`** 를 붙이세요. `src/store.js` 를 쓰면 자동으로 붙습니다.
   ```js
   import { local, session } from './store.js';
   local.set('theme', 'dark');   // 실제 이름 'night-market:theme'
   local.get('theme', 'light');
   ```
2. **`localStorage.clear()` · `sessionStorage.clear()` 쓰지 않기.** 다른 앱의 저장값과 로그인까지 다 지워집니다. `local.clear()`(내 앱 것만) 를 쓰세요.
3. **경로는 상대 경로나 `/night-market/` 로.** `'/data.json'` 처럼 `/` 로 시작하면 사이트 맨 앞(`apps.bmrschool.net/data.json`)을 가리켜 다른 앱이나 허브로 갑니다. `'./data.json'` 이나 `import.meta.env.BASE_URL + 'data.json'` 을 쓰세요. (`index.html` 의 `/src/…` 는 Vite 가 알아서 고쳐 줍니다)
4. **서비스 워커(PWA)는 범위를 `/night-market/` 로.** `navigator.serviceWorker.register('/night-market/sw.js', { scope: '/night-market/' })`. 범위가 넓으면 다른 앱의 요청까지 가로챕니다.
5. **외부 스크립트 조심.** 외부 주소에서 불러온 스크립트는 같은 주소의 **모든 앱** 저장값·로그인 정보를 읽을 수 있습니다. 가능하면 npm 으로 설치해 함께 빌드하세요. 꼭 필요하면 관리자와 상의한 뒤 `.bmr-check.json` 의 `allowScripts` 와 `vite.config.js` 의 CSP 에 함께 추가합니다.
6. **로그인·로그아웃은 앱마다.** 로그인 저장 칸은 `bmr-app-night-market-auth` 로 앱마다 따로라서 허브와 이 앱은 각각 로그인합니다. 로그아웃은 `signOut({ scope: 'local' })` (`src/auth.js` 의 `logout()`) 로 하세요. 그냥 `signOut()` 은 모든 앱·기기의 로그인을 끊습니다.
7. **무료 한도는 모두가 나눠 씁니다.** DB 500MB · 파일 1GB · 서버 함수 월 50만 번 · 데이터 전송량. 큰 파일·대량 데이터·잦은 자동 호출은 미리 상의해 주세요.

### 자동 점검 (경고만)

push 할 때마다 GitHub Actions 의 **'공용 주소 점검'** (`.github/workflows/bmr-check.yml` → `scripts/bmr-check.mjs`) 이 위 규칙을 살펴봅니다.

- **배포를 막지 않습니다.** 경고는 실행 화면의 Summary 와 **허브 → 내 서비스 → 앱 정보 → 공용 주소 점검** 에 고치는 법과 함께 보입니다.
- 로컬에서도: `node scripts/bmr-check.mjs`
- 일부러 그렇게 쓴 줄은 그 줄 끝이나 바로 윗줄에 **`// bmr-allow: 이유`** 를 달면 건너뜁니다.
- 결과는 GitHub 가 서명한 1회용 토큰(OIDC)으로만 허브에 보내므로 저장소에 비밀값이 없습니다.
- `.bmr-check.json` 의 `"block_dangerous": true` 로 바꾸면 `clear()`·범위 없는 서비스 워커 두 규칙은 실패로 막습니다(지금은 꺼 둠).

## 폴더

```
index.html                  ← 지금은 '준비 중' 안내 페이지. 내 앱 화면으로 바꾸세요
src/supabase.js             ← Supabase 연결 (스키마 night_market)
src/main.js, src/style.css  ← 준비 중 페이지용 (지워도 됨)
src/app-info.js             ← 허브에 적힌 앱 이름·설명 읽기
src/auth.js                 ← 로그인 도우미 (구글 로그인·로그아웃·지금 사용자)
src/views/admin.js          ← 통계·관리 (종합 대시보드·정산·참여자·부스·매출·운영자·시즌·도구)
src/report.js               ← 정산 자료(CSV) 줄 만들기 + 주문·충전 전체 모으기 (화면 없이 시험됨)
tests/                      ← PGlite·순수 함수 시험 (npm test)
src/store.js                ← 브라우저 저장소 도우미 (이름 앞에 'night-market:' 자동)
scripts/bmr-check.mjs       ← 공용 주소 점검 (경고만)
.bmr-check.json             ← 점검 설정 (허용 외부 스크립트, 막는 규칙 켜기)
supabase/functions/night-market-fn/lib/hub.ts ← 허브 도우미 (메일·AI·그룹 명부·/health)
supabase/migrations/        ← 내 SQL 파일 → npm run db:migrate
supabase/functions/night-market-fn/  ← 서버 함수 (자동 배포가 켜져 있으면 main 에 올릴 때 배포)
scripts/db-migrate.mjs      ← 마이그레이션 실행 도구
.github/workflows/          ← 자동 배포(deploy.yml), 함수 검사·자동 배포(functions-check.yml), 공용 주소 점검(bmr-check.yml)
.env.example                ← .env.local 로 복사해서 쓰기
```
