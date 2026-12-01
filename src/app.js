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
  posBoothId: null,
  posPicked: null,
  posCart: new Map(),
  posRecent: null,
  chargePicked: null,
  chargeRecent: null,
  adminSection: 'people',
  adminGrade: 0,
  adminQuery: '',
  bootError: '',
};

export const hook = { go: () => {}, render: () => {} };

export const canAdmin = () => Boolean(S.me?.is_admin);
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
  if (S.overview && !force) return S.overview;
  S.overview = await api.admin();
  return S.overview;
}

export async function loadPosRecent(boothId) {
  S.posRecent = await api.recentOrders(boothId, 15);
  return S.posRecent;
}

export async function loadChargeRecent() {
  S.chargeRecent = await api.recentCharges(15);
  return S.chargeRecent;
}

export function resetEventState() {
  S.roster = null;
  S.overview = null;
  S.wallet = null;
  S.posRecent = null;
  S.chargeRecent = null;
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
