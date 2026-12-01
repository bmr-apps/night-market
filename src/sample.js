// 2026 별무리 야시장 — 구글 시트의 부스 10곳과 메뉴·가격.
// (시트 'ㄸㄸㄸ' … '환승포차' 탭에서 뽑은 실제 메뉴판. 학생 이름·잔액 같은 개인 정보는 넣지 않는다.)
export const SAMPLE_BOOTHS = [
  {
    name: 'ㄸㄸㄸ (타코고집)', tagline: '타코야끼 전문 부스', color: 'yellow',
    menus: [{ name: '타코야끼', price: 2500 }],
  },
  {
    name: '탕후루루 짭짭', tagline: '딸기·샤인머스캣 탕후루', color: 'coral',
    menus: [
      { name: '딸기탕후루', price: 1500 }, { name: '샤인머스캣 탕후루', price: 1500 },
      { name: '귤탕후루', price: 1000 }, { name: '통귤탕후루', price: 1000 },
      { name: '중국간식', price: 1000 },
    ],
  },
  {
    name: '크로플 참 잘하는 집', tagline: '겉바속촉 크로플', color: 'cyan',
    menus: [{ name: '크로플', price: 2500 }],
  },
  {
    name: '뭘 또 꼬치꼬치 깨물어', tagline: '닭꼬치와 세트', color: 'green',
    menus: [{ name: '닭꼬치', price: 1500 }, { name: '세트', price: 4000 }],
  },
  {
    name: '이랏샤이마세', tagline: '연어초밥', color: 'purple',
    menus: [{ name: '연어초밥', price: 2000 }],
  },
  {
    name: '버거퀸', tagline: '햄버거', color: 'coral',
    menus: [{ name: '햄버거', price: 4000 }],
  },
  {
    name: '다섯 명의 미녀들', tagline: '라떼·에이드·파르페', color: 'cyan',
    menus: [
      { name: '블루레몬에이드', price: 2000 }, { name: '딸기라떼', price: 2000 },
      { name: '초코라떼', price: 2000 }, { name: '파르페', price: 2500 },
      { name: '커피(아이스)', price: 1000 },
    ],
  },
  {
    name: '반점', tagline: '라면·짜짜로니', color: 'yellow',
    menus: [
      { name: '라면', price: 1500 }, { name: '짜짜로니', price: 1500 },
      { name: '계란', price: 500 }, { name: '음료', price: 1000 },
    ],
  },
  {
    name: '아지매 떡볶이 잘하지', tagline: '떡볶이·어묵·튀김', color: 'coral',
    menus: [
      { name: '아지매떡볶이', price: 1000 }, { name: '불닭까르보떡볶이', price: 1000 },
      { name: '어묵꼬치', price: 1000 }, { name: '고구마튀김', price: 500 },
    ],
  },
  {
    name: '환승포차', tagline: '안주와 부추전', color: 'green',
    menus: [
      { name: '버터갈릭감자튀김', price: 2500 }, { name: '콘치즈나쵸', price: 2000 },
      { name: '오징어버터구이', price: 1500 }, { name: '부추전', price: 2000 },
    ],
  },
];
