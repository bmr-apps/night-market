// 앱 상태와 불러오기 — 화면(views)과 시작 파일(main.js)이 함께 쓴다.
import { api } from './api.js';

export const S = {
  me: null,
  board: [],
  summary: null,
  view: 'menu',
  roster: null,
  wallet: null,
  overview: null,
  market: null,             // 야시장 마감 상태(관리자) — 부스 열림/마감 수, 마감 시각
  posBoothId: null,
  posPicked: null,
  posCart: new Map(),
  posRecent: null,
  posRecentMore: false,   // 더 오래된 주문이 남아 있을 수 있다
  chargePicked: null,
  chargeRecent: null,
  chargeRecentMore: false,
  adminSection: 'dashboard',
  adminGrade: 0,
  adminQuery: '',
  seasons: null,           // 시즌 목록(관리자)
  activeSeasonId: null,    // 지금 열려 있는 시즌 id
  adminSeasonId: null,     // 통계·관리에서 보고 있는 시즌 (null = 지금 열려 있는 시즌)
  overviewKey: null,       // S.overview 가 어느 시즌 것인지
  images: new Map(),   // 메뉴 id → data URL (사진은 한 번만 받아 둔다)
  bootError: '',
};

export const hook = { go: () => {}, render: () => {} };

export const canAdmin = () => Boolean(S.me?.is_admin);
// 부스 담당자(학생) — 자기 부스 메뉴를 직접 관리하는 화면을 연다
export const canManageMenus = () => Boolean(S.me?.signed_in && (S.me?.my_booths || []).length);
export const canPos = () => Boolean(S.me?.signed_in && (S.me.is_admin || S.me.is_operator));
export const canCharge = () => Boolean(S.me?.signed_in && (S.me.is_admin || S.me.is_staff));

export async function loadBoard() {
  S.board = await api.board();
  return S.board;
}

export async function loadSummary() {
  try { S.summary = await api.summary(); } catch { S.summary = null; }
  return S.summary;
}

let meSeq = 0;
export async function loadMe() {
  const seq = ++meSeq;
  let result;
  try {
    result = await api.me();
  } catch (err) {
    result = { signed_in: false, error: err.message };
  }
  if (seq !== meSeq) return S.me;   // 늦게 도착한 예전 응답은 버린다
  S.me = result;
  if (S.me?.signed_in) {
    try { await api.bindAccount(); } catch { /* 권한 없음은 무시 */ }
    try { const fresh = await api.me(); if (seq === meSeq) S.me = fresh; } catch { /* 이전 값 유지 */ }
  }
  if (!canPos()) { S.posPicked = null; S.posCart.clear(); }
  if (!canCharge()) { S.chargePicked = null; }
  return S.me;
}

export async function loadRoster(force = false) {
  if (S.roster && !force) return S.roster;
  S.roster = await api.roster();
  return S.roster;
}

export async function loadWallet() {
  S.wallet = await api.wallet();
  return S.wallet;
}

export async function loadOverview(force = false) {
  const key = S.adminSeasonId == null ? 'active' : String(S.adminSeasonId);
  if (S.overview && S.overviewKey === key && !force) return S.overview;
  S.overview = await api.admin(S.adminSeasonId);
  S.overviewKey = key;
  return S.overview;
}

export async function loadMarket() {
  try { S.market = await api.marketState(); } catch { S.market = null; }
  return S.market;
}

// 시즌 목록(관리자). 보던 시즌이 사라졌으면 지금 열린 시즌으로 돌린다.
export async function loadSeasons(force = false) {
  if (S.seasons && !force) return S.seasons;
  const res = await api.seasons();
  S.seasons = res?.seasons || [];
  S.activeSeasonId = res?.active_season_id ?? null;
  if (S.adminSeasonId != null && !S.seasons.some((s) => Number(s.id) === Number(S.adminSeasonId))) {
    S.adminSeasonId = null;
    S.overviewKey = null;
  }
  return S.seasons;
}

// 통계·관리에서 보는 시즌 바꾸기 (null = 지금 열려 있는 시즌)
export async function pickAdminSeason(seasonId) {
  S.adminSeasonId = seasonId == null || Number(seasonId) === Number(S.activeSeasonId) ? null : Number(seasonId);
  S.overviewKey = null;
  S.overview = null;
  await loadOverview(true);
  return S.overview;
}

// 최근 결제 목록 — 처음엔 15건, '더 보기'면 그 뒤(offset)를 15건씩 이어 붙인다.
// 다시 불러올 때(reset 아님)는 지금까지 보이던 건수만큼 앞에서부터 다시 받아 목록이 줄지 않게 한다.
const RECENT_PAGE = 15;
function recentKeep(list, reset) {
  if (reset) return RECENT_PAGE;
  return Math.max(RECENT_PAGE, Math.min(list?.length || RECENT_PAGE, 100));
}

export async function loadPosRecent(boothId, { append = false, reset = false } = {}) {
  if (append && S.posRecent?.length) {
    const next = await api.recentOrders(boothId, RECENT_PAGE, S.posRecent.length);
    S.posRecent = S.posRecent.concat(next);
    S.posRecentMore = next.length >= RECENT_PAGE;
    return S.posRecent;
  }
  const keep = recentKeep(S.posRecent, reset);
  const rows = await api.recentOrders(boothId, keep, 0);
  S.posRecent = rows;
  S.posRecentMore = rows.length >= keep;
  return S.posRecent;
}

export async function loadChargeRecent({ append = false, reset = false } = {}) {
  if (append && S.chargeRecent?.length) {
    const next = await api.recentCharges(RECENT_PAGE, S.chargeRecent.length);
    S.chargeRecent = S.chargeRecent.concat(next);
    S.chargeRecentMore = next.length >= RECENT_PAGE;
    return S.chargeRecent;
  }
  const keep = recentKeep(S.chargeRecent, reset);
  const rows = await api.recentCharges(keep, 0);
  S.chargeRecent = rows;
  S.chargeRecentMore = rows.length >= keep;
  return S.chargeRecent;
}

export function resetEventState() {
  S.roster = null;
  S.overview = null;
  S.market = null;
  S.overviewKey = null;
  S.wallet = null;
  S.posRecent = null;
  S.posRecentMore = false;
  S.chargeRecent = null;
  S.chargeRecentMore = false;
  S.posPicked = null;
  S.posCart.clear();
  S.chargePicked = null;
}

export function defaultBoothId() {
  if (!S.board.length) return null;
  if (S.posBoothId && S.board.some((b) => b.id === S.posBoothId)) return S.posBoothId;
  const mine = S.me?.my_booths?.[0]?.id;
  if (mine && S.board.some((b) => b.id === mine)) return mine;
  return S.board.find((b) => b.open)?.id ?? S.board[0].id;
}

export function cartTotal() {
  let total = 0;
  for (const line of S.posCart.values()) total += line.menu.price * line.qty;
  return total;
}

export function cartItems() {
  return Array.from(S.posCart.values()).map((line) => ({ menu_id: line.menu.id, qty: line.qty }));
}

export function cartCount() {
  let n = 0;
  for (const line of S.posCart.values()) n += line.qty;
  return n;
}

// ── 메뉴 사진 ────────────────────────────────────────────
// 사진은 DB(menu_images)에 작게 저장되어 있고, 공개 함수 menu_image()로 받아 data URL 로 보여 준다.
export async function loadMenuImage(menuId) {
  if (S.images.has(menuId)) return S.images.get(menuId);
  let url = null;
  try {
    const r = await api.menuImage(menuId);
    if (r?.data) url = `data:${r.mime || 'image/webp'};base64,${r.data}`;
  } catch { url = null; }
  S.images.set(menuId, url);
  return url;
}

// 화면을 그린 뒤 사진을 채운다. 화면에 들어온 것만 받는다(스크롤하면 그때).
export function hydrateThumbs(root) {
  if (!root) return;
  const imgs = Array.from(root.querySelectorAll('img[data-thumb]')).filter((img) => !img.getAttribute('src'));
  if (!imgs.length) return;
  const fill = async (img) => {
    if (img.dataset.loaded) return;
    img.dataset.loaded = '1';
    const url = await loadMenuImage(Number(img.dataset.thumb));
    if (url) { img.src = url; img.classList.add('ready'); }
    else { const box = img.closest('.thumb'); if (box) box.remove(); else img.remove(); }
  };
  if (typeof IntersectionObserver === 'undefined') { imgs.forEach(fill); return; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      fill(e.target);
    }
  }, { rootMargin: '240px' });
  imgs.forEach((img) => io.observe(img));
}

export function forgetMenuImage(menuId) {
  S.images.delete(menuId);
}
