// 메뉴판 / 홈 — 부스 카드, 오늘의 요약, 내 잔액
import { api } from '../api.js';
import { S, hook, canPos, loadMe, hydrateThumbs } from '../app.js';
import { esc, won, num, kindLabel, openModal, when, toast } from '../ui.js';

function star(x, y, r = 6) {
  return `<path d="M${x} ${y - r}L${x + r * 0.3} ${y - r * 0.3}L${x + r} ${y}L${x + r * 0.3} ${y + r * 0.3}L${x} ${y + r}L${x - r * 0.3} ${y + r * 0.3}L${x - r} ${y}L${x - r * 0.3} ${y - r * 0.3}Z" fill="#ffdc1a" stroke="#121212" stroke-width="2"/>`;
}

function stallArt() {
  return `<svg viewBox="0 0 320 230" role="img" aria-label="별이 뜬 밤의 야시장 포장마차 그림">
    <circle cx="262" cy="46" r="24" fill="#ffdc1a" stroke="#121212" stroke-width="3"/>
    <circle cx="252" cy="40" r="5" fill="#fff" stroke="#121212" stroke-width="1.5"/>
    ${star(40, 40, 7)}${star(96, 26, 5)}${star(150, 52, 6)}${star(206, 22, 5)}
    <rect x="22" y="96" width="10" height="96" fill="#0abbee" stroke="#121212" stroke-width="3"/>
    <rect x="288" y="96" width="10" height="96" fill="#0abbee" stroke="#121212" stroke-width="3"/>
    <polygon points="46,96 274,96 250,62 70,62" fill="#ffdc1a" stroke="#121212" stroke-width="3"/>
    <path d="M96 62v34M134 62v34M172 62v34M210 62v34" stroke="#121212" stroke-width="3"/>
    <path d="M60 96h200l-8 26H68Z" fill="#ff614a" stroke="#121212" stroke-width="3"/>
    <path d="M84 122v-26M116 122v-26M148 122v-26M180 122v-26M212 122v-26M244 122v-26" stroke="#121212" stroke-width="2"/>
    <rect x="64" y="150" width="192" height="44" fill="#fff" stroke="#121212" stroke-width="3"/>
    <rect x="64" y="150" width="192" height="12" fill="#02c245" stroke="#121212" stroke-width="3"/>
    <path d="M112 150v-14M160 150v-14M208 150v-14" stroke="#121212" stroke-width="3"/>
    <rect x="100" y="128" width="26" height="10" fill="#ff614a" stroke="#121212" stroke-width="2"/>
    <rect x="148" y="128" width="26" height="10" fill="#ff614a" stroke="#121212" stroke-width="2"/>
    <rect x="196" y="128" width="26" height="10" fill="#ff614a" stroke="#121212" stroke-width="2"/>
    <path d="M132 104c8-8-6-14 2-22M160 104c8-8-6-14 2-22M188 104c8-8-6-14 2-22" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="square"/>
    <path d="M22 192h276" stroke="#121212" stroke-width="3"/>
  </svg>`;
}

function boothCard(booth, salesMap) {
  const menus = booth.menus;
  const show = menus.slice(0, 4);
  const sales = salesMap.get(booth.id) || 0;
  return `<button type="button" class="booth c-${esc(booth.color)} ${booth.open ? '' : 'closed'}" data-booth="${booth.id}">
    <span class="booth-top">
      <span class="name">${esc(booth.name)}</span>
      <span class="flag">${booth.open ? '영업 중' : '마감'}</span>
    </span>
    <span class="booth-body">
      ${booth.tagline ? `<span class="tagline">${esc(booth.tagline)}</span>` : ''}
      ${show.length ? show.map((m) => `<span class="menu-line ${m.sold_out ? 'sold' : ''} ${(m.image_url || m.has_image) ? 'has-thumb' : ''}">
        ${m.image_url ? `<span class="thumb thumb-xs"><img src="${esc(m.image_url)}" alt="" loading="lazy"></span>` : m.has_image ? `<span class="thumb thumb-xs"><img data-thumb="${m.id}" alt="" loading="lazy"></span>` : ''}
        <span class="name">${esc(m.name)}</span>
        ${m.sold_out ? '<span class="out">품절</span>' : ''}
        <span class="dots"></span>
        <span class="price">${won(m.price)}</span>
      </span>`).join('') : '<span class="tagline">아직 메뉴가 없습니다</span>'}
      ${menus.length > show.length ? `<span class="tagline">외 ${menus.length - show.length}개</span>` : ''}
      <span class="booth-foot">
        <span>${sales ? `${won(sales)} 팔림` : '판매 전'}</span>
        <span>${menus.length}개 메뉴</span>
      </span>
    </span>
  </button>`;
}

export function render(root) {
  const sum = S.summary;
  const me = S.me;
  const wallet = S.wallet?.participant;
  const salesMap = new Map((sum?.booths || []).map((b) => [b.id, Number(b.sales)]));
  const openCount = S.board.filter((b) => b.open).length;
  const allClosed = S.board.length > 0 && openCount === 0;

  const walletBlock = wallet
    ? `<section class="card" aria-label="내 잔액">
        <div class="row between">
          <div>
            <div class="tiny muted">${esc(kindLabel(wallet))} · ${esc(wallet.name)}</div>
            <div class="balance num ${wallet.balance === 0 ? 'zero' : ''}">${won(wallet.balance)}</div>
            <div class="tiny muted">지금 쓸 수 있는 금액</div>
          </div>
          <button type="button" class="btn primary" data-act="wallet">내 지갑 열기</button>
        </div>
      </section>`
    : me?.signed_in
      ? `<section class="card" aria-label="내 지갑 안내">
          <div class="row between">
            <div>
              <b>아직 내 지갑이 연결되지 않았습니다.</b>
              <p class="smalltext muted">운영 교사(관리자)가 내 학교 이메일을 등록하면 잔액과 내역이 보입니다. 충전소에 요청해 주세요.</p>
            </div>
            <button type="button" class="btn" data-act="wallet">내 지갑</button>
          </div>
        </section>`
      : `<section class="card" aria-label="로그인 안내">
          <div class="row between">
            <div>
              <b>내 잔액과 구매 내역은 로그인하면 보입니다.</b>
              <p class="smalltext muted">학생 이름·잔액 목록은 공개하지 않습니다. 메뉴판과 전체 매출만 누구나 볼 수 있어요.</p>
            </div>
            <button type="button" class="btn" data-act="login">구글로 로그인</button>
          </div>
        </section>`;

  root.innerHTML = `<div class="stack">
    <section class="hero">
      <div class="hero-copy">
        <span class="eyebrow">${esc(sum?.season?.name || '2026 · 별무리 야시장')}</span>
        <h1>${esc(sum?.title || '별무리 야시장')}</h1>
        <p class="lead">${esc(sum?.note || '부스에서 메뉴를 고르고, 그 자리에서 바로 결제하세요. 잔액이 모자라면 결제되지 않습니다 — 외상 없이 깔끔하게.')}</p>
        <div class="row">
          ${canPos() ? '<button type="button" class="btn primary" data-act="go-pos">부스 POS 열기</button>' : ''}
          <button type="button" class="btn yellow" data-act="go-menu">메뉴 둘러보기</button>
          ${me?.signed_in ? '' : '<button type="button" class="btn" data-act="login">구글로 로그인</button>'}
        </div>
      </div>
      <div class="hero-art">${stallArt()}</div>
    </section>

    ${allClosed ? `<div class="notice warn" role="status">
      <b>오늘 야시장 영업이 마감되었습니다.</b> 부스 결제가 끝났고, 남은 잔액은 [내 지갑]에서 확인할 수 있습니다.
    </div>` : ''}

    <section class="kpis" aria-label="오늘의 야시장 요약">
      <div class="kpi cyan"><div class="label">오늘 판매</div><div class="value num">${won(sum?.sales || 0)}</div></div>
      <div class="kpi yellow"><div class="label">주문</div><div class="value num">${num(sum?.orders || 0)}건</div></div>
      <div class="kpi green"><div class="label">팔린 메뉴</div><div class="value num">${num(sum?.items || 0)}개</div></div>
      <div class="kpi coral"><div class="label">문 연 부스</div><div class="value num">${openCount} / ${S.board.length}</div></div>
    </section>

    ${walletBlock}
    ${(me?.signed_in && !me.is_admin && me.bootstrap_needed) ? `<section class="card" aria-label="첫 관리자 등록">
      <div class="row between">
        <div>
          <b>아직 이 앱의 관리자가 없습니다.</b>
          <p class="smalltext muted">학교 계정(@bmrschool.org)이나 BMR APPS 승인 개발자라면 지금 로그인한 계정을 첫 관리자로 등록할 수 있습니다.</p>
        </div>
        <button type="button" class="btn primary" data-act="claim-admin">이 계정을 관리자로</button>
      </div>
    </section>` : ''}

    <section>
      <div class="card-head">
        <h2 class="grow">부스 메뉴판</h2>
        ${sum?.season?.name ? `<span class="badge yellow">${esc(sum.season.name)}</span>` : ''}
        <span class="chip soft">${S.board.length}개 부스</span>
        <span class="tiny muted">부스를 누르면 메뉴 전체가 보입니다</span>
      </div>
      ${S.board.length
        ? `<div class="booth-grid">${S.board.map((b) => boothCard(b, salesMap)).join('')}</div>`
        : `<div class="empty"><b>아직 부스가 등록되지 않았습니다</b>관리자가 [통계·관리 → 부스·메뉴]에서 부스를 만들거나, 시트의 부스 10곳을 한 번에 불러올 수 있습니다.</div>`}
    </section>

    <p class="tiny muted">※ 이 화면은 야시장 안내용입니다. 학생 이름·잔액 목록은 로그인한 운영자에게만 보입니다.</p>
  </div>`;

  root.onclick = (event) => {
    const action = event.target.closest('[data-act]')?.dataset.act;
    if (action === 'login') { window.dispatchEvent(new CustomEvent('nm:login')); return; }
    if (action === 'wallet') { hook.go('wallet'); return; }
    if (action === 'go-pos') { hook.go('pos'); return; }
    if (action === 'go-menu') { document.querySelector('.booth-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (action === 'claim-admin') { claimAdmin(event.target.closest('[data-act]')); return; }
    const card = event.target.closest('[data-booth]');
    if (card) showBooth(Number(card.dataset.booth));
  };
  hydrateThumbs(root);
}

async function claimAdmin(button) {
  if (button) { button.disabled = true; button.textContent = '등록 중…'; }
  try {
    await api.claimAdmin();
    await loadMe();
    toast('관리자로 등록했습니다. [통계·관리] 탭이 열렸습니다.', 'good');
    hook.go('admin');
  } catch (err) {
    toast(err.message, 'bad');
    if (button) { button.disabled = false; button.textContent = '이 계정을 관리자로'; }
  }
}

function showBooth(id) {
  const booth = S.board.find((b) => b.id === id);
  if (!booth) return;
  const sum = S.summary?.booths?.find((b) => b.id === id);
  const rows = booth.menus.map((m) => `<tr>
      <td class="thumb-cell">${m.image_url ? `<span class="thumb thumb-sm"><img src="${esc(m.image_url)}" alt="" loading="lazy"></span>` : m.has_image ? `<span class="thumb thumb-sm"><img data-thumb="${m.id}" alt="" loading="lazy"></span>` : ''}</td>
      <td>${esc(m.name)}${m.sold_out ? ' <span class="badge coral">품절</span>' : ''}</td>
      <td class="num">${won(m.price)}</td>
    </tr>`).join('');

  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<div class="row">
      <span class="chip ${esc(booth.color)}">${booth.open ? '영업 중' : '마감'}</span>
      ${booth.tagline ? `<span class="smalltext muted">${esc(booth.tagline)}</span>` : ''}
      ${sum ? `<span class="chip soft">오늘 ${won(sum.sales)} · ${num(sum.orders)}건</span>` : ''}
    </div>
    ${rows ? `<div class="table-wrap"><table><thead><tr><th>사진</th><th>메뉴</th><th class="num">가격</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<div class="empty"><b>메뉴가 없습니다</b>담당자가 메뉴를 올리면 여기에 보입니다.</div>'}`;

  openModal({ title: booth.name, body: wrap, actions: [] });
  hydrateThumbs(wrap);

  const foot = document.getElementById('modal-foot');
  foot.hidden = false;
  foot.innerHTML = '';
  if (canPos() && (S.me?.is_admin || (S.me?.my_booths || []).some((b) => b.id === booth.id))) {
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'btn primary';
    open.textContent = '이 부스 POS 열기';
    open.addEventListener('click', () => {
      S.posBoothId = booth.id;
      document.getElementById('modal').hidden = true;
      hook.go('pos');
    });
    foot.append(open);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn ghost';
  close.textContent = '닫기';
  close.addEventListener('click', () => { document.getElementById('modal').hidden = true; });
  foot.append(close);
}
