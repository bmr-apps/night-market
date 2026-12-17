// 별무리 야시장 — 시작 파일. 화면 고르기, 로그인, 데이터 준비.
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './style.css';
import { applyAppInfo } from './app-info.js';
import { loginWithGoogle, logout, onUserChange } from './auth.js';
import {
  S, hook, loadMe, loadBoard, loadSummary, loadWallet, loadRoster, loadOverview, loadMarket,
  loadPosRecent, loadChargeRecent, defaultBoothId, canAdmin, canPos, canCharge, canManageMenus,
} from './app.js';
import { esc, toast } from './ui.js';
import { render as renderMenu } from './views/menu.js';
import { render as renderPos } from './views/pos.js';
import { render as renderBoothMenu } from './views/boothmenu.js';
import { render as renderCharge } from './views/charge.js';
import { render as renderWallet } from './views/wallet.js';
import { render as renderAdmin } from './views/admin.js';

const VIEWS = {
  menu: { label: '메뉴판', render: renderMenu, allow: () => true },
  pos: { label: '부스 POS', render: renderPos, allow: canPos },
  boothmenu: { label: '메뉴 관리', render: renderBoothMenu, allow: canManageMenus },
  charge: { label: '충전소', render: renderCharge, allow: canCharge },
  wallet: { label: '내 지갑', render: renderWallet, allow: () => Boolean(S.me?.signed_in) },
  admin: { label: '통계·관리', render: renderAdmin, allow: canAdmin },
};

const app = document.getElementById('app');
let prepared = null;

function allowed(view) {
  return Boolean(VIEWS[view]?.allow());
}

function renderTabs() {
  const nav = document.getElementById('tabs');
  if (!nav) return;
  const items = Object.entries(VIEWS).filter(([, v]) => v.allow());
  nav.innerHTML = items.map(([key, v]) => `<button type="button" role="tab" data-view="${key}" aria-selected="${S.view === key}">${v.label}</button>`).join('');
}

function renderWho() {
  const label = document.getElementById('who-label');
  const login = document.getElementById('login-btn');
  const out = document.getElementById('logout-btn');
  const me = S.me;
  if (!me?.signed_in) {
    label.hidden = true;
    login.hidden = false;
    out.hidden = true;
    return;
  }
  const role = me.is_admin ? '관리자' : me.is_staff ? '운영 교사' : (me.my_booths || []).length ? '부스 담당' : '학생·손님';
  label.textContent = `${(me.email || '').split('@')[0] || '로그인'} · ${role}`;
  label.className = `chip ${me.is_admin ? 'yellow' : me.is_staff ? 'cyan' : (me.my_booths || []).length ? 'green' : 'soft'}`;
  label.hidden = false;
  login.hidden = true;
  out.hidden = false;
}

// 상단에 지금 열려 있는 시즌 이름 (예: 2026-2학기 야시장) — 손님도 본다.
function renderSeasonChip() {
  const chip = document.getElementById('season-chip');
  if (!chip) return;
  const season = S.summary?.season || S.me?.season || null;
  const name = season?.name || '';
  if (!name) { chip.hidden = true; return; }
  chip.textContent = name;
  chip.title = '지금 열려 있는 야시장 시즌';
  chip.hidden = false;
  renderStatusChip();
}

// 상단 영업 상태 배지 — 마감이면 누구나 바로 보게 한다(부스 목록은 공개 요약에서).
function renderStatusChip() {
  const chip = document.getElementById('status-chip');
  if (!chip) return;
  const booths = S.summary?.booths || [];
  const total = booths.length;
  if (!total) { chip.hidden = true; return; }
  const open = booths.filter((b) => b.open).length;
  chip.className = `badge status-chip ${open === 0 ? 'coral' : 'green'}`;
  chip.textContent = open === 0 ? '영업 마감' : `영업 중 ${open}/${total}`;
  chip.title = open === 0 ? '오늘 야시장 영업이 마감되었습니다' : `부스 ${open}곳이 주문을 받고 있습니다`;
  chip.hidden = false;
}

function renderView() {
  const host = document.createElement('div');
  host.className = 'view';
  app.replaceChildren(host);
  try {
    VIEWS[S.view].render(host);
  } catch (err) {
    host.innerHTML = `<div class="empty"><b>화면을 그리지 못했습니다</b>${esc(err.message)}</div>`;
  }
  renderTabs();
  renderWho();
  renderSeasonChip();
}

async function ensure(view, force = false) {
  if (view === 'wallet') await loadWallet();
  if (view === 'pos') {
    await loadRoster(force);
    await loadPosRecent(S.posBoothId ?? defaultBoothId()).catch(() => { S.posRecent = null; });
  }
  if (view === 'boothmenu') await loadBoard();
  if (view === 'charge') {
    await loadRoster(force);
    await loadChargeRecent().catch(() => { S.chargeRecent = null; });
  }
  if (view === 'admin') { await loadOverview(force); await loadMarket(); }
}

async function go(view, { force = false } = {}) {
  const target = allowed(view) ? view : 'menu';
  S.view = target;
  try { await ensure(target, force); } catch (err) { toast(err.message, 'bad'); }
  prepared = target;
  renderView();
  app.scrollTo?.({ top: 0 });
  if (target !== 'menu') window.scrollTo({ top: 0, behavior: 'smooth' });
}

hook.go = (view) => { go(view); };
hook.render = () => renderView();

document.getElementById('tabs')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view]');
  if (btn) go(btn.dataset.view, { force: true });
});

document.getElementById('login-btn')?.addEventListener('click', () => loginWithGoogle());
document.getElementById('logout-btn')?.addEventListener('click', async () => {
  await logout();
  toast('이 앱에서 로그아웃했습니다.');
  go('menu', { force: true });
});

window.addEventListener('nm:login', () => loginWithGoogle());
window.addEventListener('nm:go', (e) => go(e.detail));
window.addEventListener('nm:season', renderSeasonChip);

onUserChange(async () => {
  await loadMe();
  if (S.view === 'wallet' && S.me?.signed_in) await loadWallet().catch(() => {});
  if (!allowed(S.view)) S.view = 'menu';
  renderView();
});

async function boot() {
  document.title = '별무리 야시장 · BMR APPS';
  applyAppInfo(' · BMR APPS').catch(() => {});
  renderTabs();
  try {
    await Promise.all([loadBoard(), loadSummary()]);
  } catch (err) {
    app.innerHTML = `<div class="empty"><b>야시장 정보를 불러오지 못했습니다</b>
      <p class="smalltext muted">${esc(err.message)}</p>
      <button type="button" class="btn" id="boot-retry">다시 시도</button></div>`;
    document.getElementById('boot-retry')?.addEventListener('click', () => location.reload());
    return;
  }
  await loadMe();
  if (S.me?.signed_in) await loadWallet().catch(() => {});
  S.posBoothId = defaultBoothId();
  try { await ensure('menu'); } catch { /* 첫 화면은 게시판만 있으면 된다 */ }
  renderView();
}

boot();

// 화면이 오래 열려 있어도 요약은 가끔 새로 (다른 부스에서 결제하면 숫자가 바뀐다)
setInterval(async () => {
  if (document.hidden) return;
  try {
    await loadSummary();
    if (S.view === 'menu') renderView();
    else renderSeasonChip();
    if (S.view === 'admin' && S.overview) { /* 관리 화면은 새로고침 버튼으로 */ }
  } catch { /* 조용히 넘어감 */ }
}, 45000);

window.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  prepared = null;
});
