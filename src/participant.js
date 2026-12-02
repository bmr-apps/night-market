// 회원(참여자) 추가·삭제 화면의 판단 — 화면과 따로 두어 시험(tests)에서 그대로 확인한다.
// 화면(views/admin.js)은 여기서 만든 값으로 RPC 를 부르고 경고 창을 띄운다.
import { esc, won, num } from './ui.js';

// 회원 추가 폼의 입력을 RPC 인자로 다듬는다. 잘못된 값은 서버에 보내기 전에 막는다.
export function participantDraft({ name, kind = 'student', grade = null, email = '' } = {}) {
  const nm = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!nm) return { ok: false, error: '이름을 적어 주세요.' };
  if (nm.length > 30) return { ok: false, error: '이름은 30자까지입니다.' };

  const k = kind === 'teacher' || kind === 'general' ? kind : 'student';
  let g = null;
  if (k === 'student') {
    g = Number(grade) || 0;
    if (!g || g < 1 || g > 12) return { ok: false, error: '학년을 골라 주세요.' };
  }

  const mail = String(email ?? '').trim().toLowerCase();
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
    return { ok: false, error: '이메일 주소를 정확히 적어 주세요.' };
  }

  return { ok: true, payload: { name: nm, kind: k, grade: g, email: mail || null } };
}

// 회원을 지울 때 확인 창에 쓸 글. 함께 사라지는 충전·주문 건수와 잔액을 숫자로 보여 준다.
export function deleteWarning(usage = {}) {
  const name = String(usage.name ?? '').trim() || '이 회원';
  const kind = usage.grade ? 'student' : usage.kind === 'general' ? 'general' : 'teacher';
  const who = kind === 'student' ? `${usage.grade}학년` : kind === 'general' ? '일반' : '교사';
  const charges = Number(usage.charges) || 0;
  const orders = Number(usage.orders) || 0;
  const balance = Number(usage.balance) || 0;

  const lines = [`<p><b>${esc(name)}</b>(${esc(who)}) 님을 참여자 명단에서 삭제합니다.</p>`];
  if (charges || orders) {
    lines.push(`<p class="smalltext">충전 기록 <b>${num(charges)}건</b> · 주문 기록 <b>${num(orders)}건</b>이 함께 삭제되고, 잔액 <b>${won(balance)}</b>도 사라집니다. 총 충전·총 사용·남은 잔액 합계가 그만큼 바뀝니다.</p>`);
  } else if (balance !== 0) {
    lines.push(`<p class="smalltext">충전·주문 기록은 없지만 잔액 <b>${won(balance)}</b>가 있습니다. 지우면 남은 잔액 합계가 ${won(balance)} 줄어듭니다.</p>`);
  } else {
    lines.push('<p class="smalltext">충전·주문 기록이 없는 회원이라 장부 수치는 바뀌지 않습니다.</p>');
  }
  if (usage.staff || usage.booth_staff) {
    const parts = [];
    if (usage.staff) parts.push('운영자');
    if (usage.booth_staff) parts.push('부스 담당');
    lines.push(`<p class="smalltext muted">이 사람은 ${parts.join('·')}로도 등록되어 있습니다. 명단에서 지워도 그 권한은 남으니, 필요하면 운영자 탭에서 함께 빼 주세요.</p>`);
  }
  lines.push('<p class="smalltext muted">되돌릴 수 없습니다.</p>');
  return { title: '회원 삭제', body: lines.join(''), okLabel: '삭제', danger: true };
}
