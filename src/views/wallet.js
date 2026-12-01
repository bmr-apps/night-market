// 내 지갑 — 학생·교사 본인의 잔액과 충전·구매 내역
import { S, loadWallet, canPos, canCharge } from '../app.js';
import { api } from '../api.js';
import { esc, won, gradeLabel, toast, when, busy } from '../ui.js';

let rootEl = null;

export function render(root) {
  rootEl = root;
  paint();
}

function paint() {
  const me = S.me;
  const w = S.wallet;
  if (!me?.signed_in) {
    rootEl.innerHTML = `<div class="empty"><b>로그인하면 내 잔액과 내역을 볼 수 있습니다</b>
      <p class="smalltext muted">위의 ‘구글로 로그인’을 눌러 주세요. 이름·잔액 목록은 다른 사람에게 보이지 않습니다.</p></div>`;
    return;
  }
  if (!w) { rootEl.innerHTML = '<p class="smalltext muted">불러오는 중…</p>'; return; }

  const p = w.participant;
  rootEl.innerHTML = `<div class="stack">
    <div class="row between">
      <div class="section-title"><h1>내 지갑</h1><span class="muted">${esc(me.email || '')}</span></div>
      <div class="row">
        ${canPos() ? '<button type="button" class="btn small" data-go="pos">부스 POS</button>' : ''}
        ${canCharge() ? '<button type="button" class="btn small" data-go="charge">충전소</button>' : ''}
        <button type="button" class="btn small ghost" data-refresh>새로고침</button>
      </div>
    </div>

    ${p ? `
      <section class="picked">
        <div class="who-line">
          <span class="badge ${p.grade ? 'cyan' : 'purple'}">${esc(gradeLabel(p.grade))}</span>
          <span class="name">${esc(p.name)}</span>
          ${p.linked ? '' : '<span class="chip soft">이름으로 연결됨</span>'}
        </div>
        <div><div class="label">지금 쓸 수 있는 금액</div>
          <div class="balance num ${p.balance === 0 ? 'zero' : ''}">${won(p.balance)}</div></div>
        <p class="smalltext">부스에서 결제하면 바로 줄어듭니다. 충전은 충전소(운영 교사)에서 합니다.</p>
      </section>

      <div class="two-col">
        <section class="card" aria-label="충전 내역">
          <div class="card-head"><h2 class="grow">충전 내역</h2><span class="tiny muted">최근 14일</span></div>
          ${w.charges.length ? `<div class="log">${w.charges.map((c) => `<div class="log-item ${c.status === 'canceled' ? 'canceled' : ''}">
            <div class="lt"><b>${won(c.amount)}</b><span class="sub">${when(c.created_at)}</span></div>
            <span class="amt num">${c.status === 'canceled' ? '취소' : '충전'}</span></div>`).join('')}</div>`
            : '<p class="smalltext muted">충전 내역이 없습니다.</p>'}
        </section>
        <section class="card" aria-label="구매 내역">
          <div class="card-head"><h2 class="grow">구매 내역</h2><span class="tiny muted">최근 14일</span></div>
          ${w.orders.length ? `<div class="log">${w.orders.map((o) => `<div class="log-item ${o.status === 'canceled' ? 'canceled' : ''}">
            <div class="lt"><b>${esc(o.booth)}</b><span class="sub">${when(o.created_at)}</span></div>
            <span class="amt num">${won(o.total)}</span></div>`).join('')}</div>`
            : '<p class="smalltext muted">구매 내역이 없습니다.</p>'}
        </section>
      </div>`
      : `<section class="card">
          <div class="card-head"><h2>명단에서 내 이름 찾기</h2></div>
          <p class="smalltext muted">야시장 명단에 있는 내 이름을 한 번만 연결하면 잔액이 보입니다. 이름이 없으면 충전소에서 등록을 부탁해 주세요.</p>
          <div class="row" role="group" aria-label="내 정보 입력">
            <label class="field grow"><span class="label">학년</span>
              <select id="link-grade">
                <option value="">교직원·학년 없음</option>
                ${[10, 11, 12].map((g) => `<option value="${g}">${g}학년</option>`).join('')}
              </select></label>
            <label class="field grow"><span class="label">이름</span>
              <input type="text" id="link-name" placeholder="예: 김이삭" maxlength="30"></label>
            <button type="button" class="btn primary" id="link-go">내 지갑 연결</button>
          </div>
        </section>`}
  </div>`;

  document.getElementById('link-go')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const name = document.getElementById('link-name').value.trim();
    const grade = document.getElementById('link-grade').value;
    if (!name) { toast('이름을 적어 주세요.', 'bad'); return; }
    try {
      await api.linkWallet(name, grade ? Number(grade) : null);
      await loadWallet();
      paint();
      toast('내 지갑을 연결했습니다.', 'good');
    } catch (err) { toast(err.message, 'bad'); }
  }));

  rootEl.querySelector('[data-refresh]')?.addEventListener('click', async () => {
    await loadWallet();
    paint();
    toast('새로 불러왔습니다.');
  });
  rootEl.querySelectorAll('[data-go]').forEach((btn) => btn.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('nm:go', { detail: btn.dataset.go }));
  }));
}
