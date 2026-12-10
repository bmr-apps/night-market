// 메뉴 관리 — 부스 담당자(학생)가 자기 부스 메뉴를 직접 추가·수정·품절·삭제한다.
//   · 관리자 화면([통계·관리])과 같은 편집 창(src/menu-editor.js)을 쓴다.
//   · 서버(save_menu / set_sold_out / delete_menu)가 '그 부스 담당자'만 허용하므로
//     화면에서도 내 부스만 보여 준다. 다른 부스 메뉴는 목록에 나오지 않는다.
import { S, canManageMenus, loadBoard, loadSummary, hydrateThumbs } from '../app.js';
import { api } from '../api.js';
import { esc, num, toast, busy } from '../ui.js';
import { openMenuForm, deleteMenuFlow, showError, menuListHtml } from '../menu-editor.js';

let rootEl = null;
let pickedBoothId = null;

export function render(root) {
  rootEl = root;
  paint();
}

function myBooths() {
  const mine = new Map(((S.me?.my_booths) || []).map((b) => [Number(b.id), b]));
  if (!mine.size) return [];
  const full = (S.board || []).filter((b) => mine.has(Number(b.id)));
  // 메뉴판(S.board)에 아직 없는 부스(지난 시즌 등)는 이름만이라도 보여 준다
  for (const [id, b] of mine) {
    if (!full.some((x) => Number(x.id) === id)) full.push({ id, name: b.name, open: false, color: 'cyan', menus: [] });
  }
  return full;
}

async function reload() {
  await Promise.all([loadBoard(), loadSummary().catch(() => {})]);
  paint();
}

function paint() {
  if (!rootEl) return;
  if (!canManageMenus()) {
    rootEl.innerHTML = `<div class="empty"><b>부스 담당자만 쓸 수 있는 화면입니다</b>
      관리자가 부스 담당자로 지정하면 이곳에서 그 부스 메뉴를 직접 고칠 수 있습니다.</div>`;
    return;
  }
  const booths = myBooths();
  if (!booths.length) {
    rootEl.innerHTML = `<div class="empty"><b>맡은 부스가 아직 없습니다</b>
      관리자에게 부스 담당자 등록을 요청해 주세요. (등록된 이메일로 로그인하면 자동으로 이어집니다)</div>`;
    return;
  }
  const isAdmin = Boolean(S.me?.is_admin);
  if (!booths.some((b) => Number(b.id) === Number(pickedBoothId))) pickedBoothId = booths[0].id;
  const booth = booths.find((b) => Number(b.id) === Number(pickedBoothId)) || booths[0];
  const menus = (booth.menus || []).slice().sort((a, c) => a.sort - c.sort || a.id - c.id);

  rootEl.innerHTML = `<div class="stack">
    <div class="row between">
      <div class="section-title"><h1>메뉴 관리</h1><span class="muted">${isAdmin ? '부스 메뉴를 바로 고칩니다' : '내 부스 메뉴를 직접 고칩니다'}</span></div>
      <button type="button" class="btn small ghost" data-reload>새로고침</button>
    </div>

    <section class="card tight">
      <div class="row between">
        <div class="row grow">
          ${booths.length > 1 ? `<label class="field"><span class="label">부스</span>
            <select id="bm-booth">${booths.map((b) => `<option value="${b.id}" ${Number(b.id) === Number(booth.id) ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>`
          : `<span class="chip ${esc(booth.color || 'cyan')}">${esc(booth.name)}</span>`}
          ${booth.open === false ? '<span class="badge coral">마감</span>' : '<span class="badge green">영업 중</span>'}
        </div>
        <button type="button" class="btn small primary" data-menu-add="${booth.id}">메뉴 추가</button>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><h2 class="grow">메뉴 ${num(menus.length)}개</h2>
        <span class="tiny muted">품절로 두면 손님 화면에서 팔 수 없습니다</span></div>
      ${menus.length ? menuListHtml(menus)
        : `<div class="empty"><b>아직 메뉴가 없습니다</b>[메뉴 추가]를 눌러 이름과 가격을 넣어 주세요.</div>`}
    </section>

    <p class="smalltext muted">${isAdmin ? '관리자는 모든 부스 메뉴를 고칠 수 있습니다.' : '내 부스 메뉴만 고칠 수 있습니다.'}
      가격·이름·품절·사진은 바로 손님 메뉴판에 반영됩니다.
      지난 시즌 메뉴는 고칠 수 없고, 지운 메뉴의 지난 주문 기록은 그대로 남습니다.</p>
  </div>`;

  hydrateThumbs(rootEl);
  bind(booth);
}

function bind(booth) {
  rootEl.querySelector('[data-reload]')?.addEventListener('click', (e) => busy(e.currentTarget, reload));
  rootEl.querySelector('#bm-booth')?.addEventListener('change', (e) => {
    pickedBoothId = Number(e.currentTarget.value);
    paint();
  });
  rootEl.querySelectorAll('[data-menu-add]').forEach((btn) => btn.addEventListener('click', () => {
    openMenuForm({ boothId: Number(btn.dataset.menuAdd), onSaved: reload });
  }));
  rootEl.querySelectorAll('[data-menu-edit]').forEach((btn) => btn.addEventListener('click', () => {
    openMenuForm({ menuId: Number(btn.dataset.menuEdit), onSaved: reload });
  }));
  rootEl.querySelectorAll('[data-menu-del]').forEach((btn) => btn.addEventListener('click', (e) => {
    deleteMenuFlow(Number(btn.dataset.menuDel), { onDone: reload, trigger: e.currentTarget });
  }));
  rootEl.querySelectorAll('[data-sold]').forEach((btn) => btn.addEventListener('click', (e) => {
    const next = btn.dataset.next === '1';
    busy(e.currentTarget, async () => {
      try {
        await api.setSoldOut(Number(btn.dataset.sold), next);
        await reload();
        toast(next ? '품절로 표시했습니다.' : '다시 판매합니다.', 'good');
      } catch (err) {
        showError('품절 표시를 바꾸지 못했습니다', err.message);
      }
    });
  }));
  // 부스가 마감이어도 메뉴 정리는 할 수 있게 둔다(주문만 막힘).
  if (booth && booth.open === false) rootEl.querySelector('[data-menu-add]')?.removeAttribute('disabled');
}
