// 내 지갑 — 내 계정(이메일)에 이어진 지갑의 잔액과 충전·구매 내역
//   연결은 운영 교사(관리자)가 참여자에게 학교 이메일을 등록해서 한다. 본인이 이름을 골라 연결하지 않는다.
import { S, loadWallet, canPos, canCharge } from '../app.js';
import { esc, won, kindLabel, kindBadge, toast, when } from '../ui.js';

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
          <span class="badge ${kindBadge(p)}">${esc(kindLabel(p))}</span>
          <span class="name">${esc(p.name)}</span>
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
          <div class="card-head"><h2>아직 내 지갑이 연결되지 않았습니다</h2></div>
          <p class="smalltext">운영 교사(관리자)에게 학교 이메일 등록을 요청해 주세요. 등록되면 이 화면에 잔액과 내역이 보입니다.</p>
          <p class="tiny muted">지금 로그인한 이메일: <b>${esc(me.email || '—')}</b></p>
          <div class="notice warn">이름으로 직접 연결하는 기능은 없어졌습니다. 충전소에서 <b>${esc(me.email || '내 이메일')}</b> 을(를) 알려 주세요.</div>
        </section>`}
  </div>`;

  rootEl.querySelector('[data-refresh]')?.addEventListener('click', async () => {
    await loadWallet();
    paint();
    toast('새로 불러왔습니다.');
  });
  rootEl.querySelectorAll('[data-go]').forEach((btn) => btn.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('nm:go', { detail: btn.dataset.go }));
  }));
}
