// 메뉴 편집 창 — 관리자(통계·관리 → 부스·메뉴)와 부스 담당자(메뉴 관리)가 같은 창을 쓴다.
//   · 실패는 창 안에 붉은 안내로 남긴다(토스트만 떴다 사라지면 "아무 반응 없음"으로 보인다).
//   · 삭제 확인은 브라우저 기본 confirm 대신 앱 확인창(confirmAction)을 쓴다
//     — 아이폰 홈화면 앱(standalone)에서는 기본 confirm 이 표시되지 않는다.
import { api } from './api.js';
import { S, loadMenuImage, forgetMenuImage } from './app.js';
import { esc, won, toast, openModal, confirmAction, busy } from './ui.js';

export function findMenu(menuId, board = S.board) {
  if (menuId == null) return null;
  for (const b of board || []) {
    const m = (b.menus || []).find((x) => Number(x.id) === Number(menuId));
    if (m) return m;
  }
  return null;
}

export function boothOfMenu(menuId, board = S.board) {
  if (menuId == null) return null;
  return (board || []).find((b) => (b.menus || []).some((x) => Number(x.id) === Number(menuId))) || null;
}

// 실패를 놓치지 않도록 확인 창으로 보여 준다(닫기 전까지 남아 있다).
export function showError(title, message) {
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<p class="form-error">${esc(message || '잠시 뒤 다시 시도해 주세요.')}</p>`;
  openModal({ title, body: wrap, actions: [{ label: '확인', kind: 'primary' }] });
}

// 메뉴 목록 — 관리자(부스·메뉴)와 부스 담당자(메뉴 관리)가 같은 모양을 쓴다.
//   손疕에서도 버튼이 잘리지 않도록 표 대신 줄 목록으로 그린다(버튼은 줄을 바꿔 모두 보인다).
export function menuListHtml(menus = []) {
  return `<div class="menu-list">${menus.map((m) => `<div class="mrow">
    ${m.image_url || m.has_image
      ? `<span class="thumb thumb-sm">${m.image_url ? `<img src="${esc(m.image_url)}" alt="" loading="lazy">` : `<img data-thumb="${m.id}" alt="" loading="lazy">`}</span>`
      : '<span class="thumb thumb-sm"><span class="tiny muted">—</span></span>'}
    <div class="minfo"><span class="mname">${esc(m.name)}</span>
      <span class="mprice num">${won(m.price)}</span></div>
    ${m.sold_out ? '<span class="badge coral">품절</span>' : '<span class="badge green">판매 중</span>'}
    <div class="macts">
      <button type="button" class="btn tiny" data-sold="${m.id}" data-next="${m.sold_out ? '0' : '1'}">${m.sold_out ? '품절 해제' : '품절'}</button>
      <button type="button" class="btn tiny" data-menu-edit="${m.id}">수정</button>
      <button type="button" class="btn tiny danger" data-menu-del="${m.id}">삭제</button>
    </div></div>`).join('')}</div>`;
}

// 메뉴 추가·수정 창. 저장하면 onSaved() 로 화면을 다시 그린다.
export function openMenuForm({ boothId = null, menuId = null, onSaved = async () => {} } = {}) {
  const booth = (boothId != null ? (S.board || []).find((b) => Number(b.id) === Number(boothId)) : null)
    || boothOfMenu(menuId);
  const menu = menuId != null ? findMenu(menuId) : null;
  if (!booth) {
    showError('메뉴를 열지 못했습니다', '부스를 찾지 못했습니다. 새로고침한 뒤 다시 시도해 주세요.');
    return;
  }
  const hasImg = Boolean(menu?.image_url || menu?.has_image);
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<p class="smalltext muted">${esc(booth.name)}</p>
    <p class="form-error" id="mf-error" hidden></p>
    <label class="field"><span class="label">메뉴 이름</span>
      <input type="text" id="mf-name" maxlength="40" value="${esc(menu?.name || '')}" placeholder="예: 타코야끼" autocomplete="off"></label>
    <label class="field"><span class="label">가격 (원)</span>
      <input type="number" id="mf-price" min="1" max="100000" step="100" inputmode="numeric" value="${menu?.price ?? ''}" placeholder="2500"></label>
    <label class="row smalltext"><input type="checkbox" id="mf-sold" ${menu?.sold_out ? 'checked' : ''}> 품절로 표시</label>
    <div class="field"><span class="label">메뉴 사진(선택)</span>
      <div class="img-edit">
        <div class="thumb thumb-preview" id="mf-preview-box">${hasImg ? '<img id="mf-preview" alt="">' : '<span class="tiny muted">사진 없음</span>'}</div>
        <div class="stack grow">
          <input type="file" id="mf-file" accept="image/*">
          <button type="button" class="btn tiny" id="mf-img-clear" ${hasImg ? '' : 'hidden'}>사진 없애기</button>
          <span class="tiny muted" id="mf-img-note">480px 안으로 줄여 저장합니다. (jpg·png·webp)</span>
        </div>
      </div></div>`;
  openModal({ title: menu ? '메뉴 수정' : '메뉴 추가', body: wrap, actions: [] });

  const foot = document.getElementById('modal-foot');
  foot.hidden = false;
  foot.innerHTML = '';
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'btn ghost'; cancel.textContent = '취소';
  cancel.addEventListener('click', () => { document.getElementById('modal').hidden = true; });
  const save = document.createElement('button');
  save.type = 'button'; save.className = 'btn primary'; save.textContent = '저장';
  foot.append(cancel, save);

  const errorEl = document.getElementById('mf-error');
  const previewBox = document.getElementById('mf-preview-box');
  const fileInput = document.getElementById('mf-file');
  const clearBtn = document.getElementById('mf-img-clear');
  const note = document.getElementById('mf-img-note');
  const nameInput = document.getElementById('mf-name');
  const priceInput = document.getElementById('mf-price');
  let picked = null;      // 새로 고른 사진
  let cleared = false;    // 사진 없애기 눌렀는지

  const fail = (message) => {
    errorEl.textContent = message;
    errorEl.hidden = false;
    toast(message, 'bad');
    return false;
  };

  if (menu && menu.has_image && !menu.image_url) {
    loadMenuImage(menu.id).then((url) => {
      const img = document.getElementById('mf-preview');
      if (url && img) img.src = url;
    });
  } else if (menu?.image_url) {
    const img = document.getElementById('mf-preview');
    if (img) img.src = menu.image_url;
  }

  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      note.textContent = '사진을 줄이는 중…';
      const shrunk = await shrinkImage(file);
      picked = shrunk;
      cleared = false;
      previewBox.innerHTML = `<img id="mf-preview" alt="">`;
      document.getElementById('mf-preview').src = shrunk.dataUrl;
      clearBtn.hidden = false;
      note.textContent = `${shrunk.width}×${shrunk.height} · ${Math.round(shrunk.bytes / 1024)}KB`;
    } catch (err) {
      note.textContent = '480px 안으로 줄여 저장합니다. (jpg·png·webp)';
      fail(err.message);
    }
  });

  clearBtn?.addEventListener('click', () => {
    picked = null;
    cleared = true;
    if (fileInput) fileInput.value = '';
    previewBox.innerHTML = '<span class="tiny muted">사진 없음</span>';
    clearBtn.hidden = true;
    note.textContent = '저장하면 이 메뉴의 사진이 지워집니다.';
  });

  save.addEventListener('click', () => busy(save, async () => {
    errorEl.hidden = true;
    const name = nameInput.value.trim();
    const priceText = String(priceInput.value || '').trim();
    const price = priceText === '' ? null : Number(priceText);
    if (!name) { fail('메뉴 이름을 적어 주세요.'); nameInput.focus(); return; }
    if (name.length > 40) { fail('메뉴 이름은 40자까지 쓸 수 있습니다.'); nameInput.focus(); return; }
    if (price === null || !Number.isFinite(price)) { fail('가격을 숫자로 적어 주세요.'); priceInput.focus(); return; }
    if (!Number.isInteger(price) || price < 1) { fail('가격은 1원 이상으로 적어 주세요.'); priceInput.focus(); return; }
    if (price > 100000) { fail('가격은 100,000원까지 쓸 수 있습니다.'); priceInput.focus(); return; }

    let saved;
    try {
      saved = await api.saveMenu({
        id: menu?.id ?? null,
        booth_id: booth.id,
        name,
        price,
        sold_out: document.getElementById('mf-sold').checked,
        // 사진 없애기를 눌렀으면 밖의 사진 주소(image_url)도 함께 지운다
        image_url: cleared ? '' : (menu?.image_url ?? null),
      });
    } catch (err) {
      fail(err.message);
      return;
    }

    const id = saved?.id || menu?.id;
    try {
      if (id && picked) {
        await api.saveMenuImage(id, picked.base64, picked.mime, picked.width, picked.height);
        S.images.set(id, picked.dataUrl);
      } else if (id && cleared && menu?.has_image) {
        await api.clearMenuImage(id);
        forgetMenuImage(id);
      }
    } catch (err) {
      // 메뉴는 저장됐고 사진만 실패한 경우 — 창을 닫지 않고 무엇이 남았는지 알려 준다
      fail(`메뉴는 저장했지만 사진은 저장하지 못했습니다. ${err.message}`);
      await onSaved();
      return;
    }

    document.getElementById('modal').hidden = true;
    await onSaved();
    toast(menu ? '메뉴를 저장했습니다.' : '메뉴를 추가했습니다.', 'good');
  }));
}

// 메뉴 삭제 — 앱 확인창 → 성공하면 onDone(), 실패하면 이유를 창으로 보여 준다.
export async function deleteMenuFlow(menuId, { onDone = async () => {}, trigger = null } = {}) {
  const menu = findMenu(menuId);
  const name = menu?.name || '이 메뉴';
  const ok = await confirmAction({
    title: '메뉴 삭제',
    body: `<p><b>${esc(name)}</b> 메뉴를 메뉴판에서 지웁니다.</p>
      <p class="smalltext muted">지난 주문 기록은 그대로 남습니다. 되돌릴 수 없습니다.</p>`,
    okLabel: '삭제', danger: true,
  });
  if (!ok) return false;

  const run = async () => {
    try {
      await api.deleteMenu(menuId);
      forgetMenuImage(menuId);
      await onDone();
      toast('메뉴를 삭제했습니다.', 'good');
    } catch (err) {
      showError('메뉴를 삭제하지 못했습니다', err.message);
    }
  };
  if (trigger) await busy(trigger, run);
  else await run();
  return true;
}

// 사진을 480px 안으로 줄이고 WebP(안 되면 JPEG)로 바꾼다. 200KB 를 넘으면 더 줄인다.
export async function shrinkImage(file, maxSide = 480) {
  if (!file.type || !file.type.startsWith('image/')) throw new Error('사진 파일만 올릴 수 있습니다.');
  let source;
  if (typeof createImageBitmap === 'function') {
    source = await createImageBitmap(file);
  } else {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('사진을 읽지 못했습니다.')); };
      img.src = url;
    });
  }
  const sw = source.width || source.naturalWidth;
  const sh = source.height || source.naturalHeight;
  if (!sw || !sh) throw new Error('사진 크기를 알 수 없습니다.');
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  source.close?.();

  let mime = 'image/webp';
  let quality = 0.72;
  let dataUrl = canvas.toDataURL(mime, quality);
  if (!dataUrl.startsWith('data:image/webp')) { mime = 'image/jpeg'; dataUrl = canvas.toDataURL(mime, quality); }
  let base64 = dataUrl.split(',')[1] || '';
  while (base64.length * 0.75 > 150000 && quality > 0.4) {
    quality -= 0.1;
    dataUrl = canvas.toDataURL(mime, quality);
    base64 = dataUrl.split(',')[1] || '';
  }
  const bytes = Math.round(base64.length * 0.75);
  if (bytes > 200000) throw new Error('사진이 너무 큽니다. 더 작은 사진으로 올려 주세요.');
  return { dataUrl, base64, mime, width: w, height: h, bytes };
}
