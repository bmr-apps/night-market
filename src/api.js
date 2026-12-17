// 데이터 접근 — night_market 스키마 (src/supabase.js 의 db.schema 설정)
// 돈이 움직이는 일은 전부 서버 함수(RPC)로만 한다. 화면은 표를 직접 고치지 않는다.
import { supabase } from './supabase.js';

export class AppError extends Error {
  constructor(err) {
    super(err?.message || '요청을 처리하지 못했습니다.');
    this.hint = err?.hint || '';
    this.code = err?.code || '';
    this.details = err?.details || '';
  }
}

async function call(name, args = {}) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new AppError(error);
  return data;
}

export const api = {
  // 메뉴판(부스·메뉴)은 로그인하지 않아도 읽는다.
  async board() {
    const { data, error } = await supabase
      .from('booths')
      .select('id,name,tagline,color,open,sort,menus(id,name,price,sold_out,sort,has_image,image_url)')
      .order('sort', { ascending: true });
    if (error) throw new AppError(error);
    return (data || []).map((b) => ({
      ...b,
      menus: (b.menus || []).slice().sort((a, c) => a.sort - c.sort || a.id - c.id),
    }));
  },

  summary: () => call('market_summary'),
  me: () => call('me'),
  bindAccount: () => call('bind_my_account'),
  claimAdmin: (name) => call('claim_admin', { p_name: name || null }),

  roster: () => call('roster'),
  history: (id) => call('participant_history', { p_participant_id: id }),
  // offset(건너뛸 건수)으로 '더 보기'를 이어 본다. seasonId 는 지난 시즌(관리자)을 볼 때만 넘긴다.
  recentCharges: (limit = 20, offset = 0, seasonId = null) =>
    call('recent_charges', { p_limit: limit, p_offset: offset, p_season_id: seasonId ?? null }),
  recentOrders: (boothId = null, limit = 20, offset = 0, seasonId = null) =>
    call('recent_orders', { p_booth_id: boothId, p_limit: limit, p_offset: offset, p_season_id: seasonId ?? null }),

  wallet: () => call('my_wallet'),

  // 메뉴 사진 — 로그인하지 않아도 읽는다
  menuImage: (menuId) => call('menu_image', { p_menu_id: menuId }),
  saveMenuImage: (menuId, data, mime, width, height) =>
    call('save_menu_image', { p_menu_id: menuId, p_data: data, p_mime: mime, p_width: width ?? null, p_height: height ?? null }),
  clearMenuImage: (menuId) => call('clear_menu_image', { p_menu_id: menuId }),

  charge: (participantId, amount, method, note) =>
    call('process_charge', { p_participant_id: participantId, p_amount: amount, p_method: method, p_note: note || null }),
  cancelCharge: (chargeId, reason) => call('cancel_charge', { p_charge_id: chargeId, p_reason: reason || null }),

  pay: (boothId, participantId, items, note) =>
    call('process_payment', { p_booth_id: boothId, p_participant_id: participantId, p_items: items, p_note: note || null }),
  cancelOrder: (orderId, reason) => call('cancel_order', { p_order_id: orderId, p_reason: reason || null }),

  addParticipant: (name, grade, kind = 'student', email = null) =>
    call('add_participant', { p_name: name, p_grade: grade ?? null, p_kind: kind, p_email: email }),
  importParticipants: (rows, defaultKind = 'teacher') =>
    call('import_participants', { p_rows: rows, p_default_kind: defaultKind }),

  // 관리자: 참여자 이름·구분·학년·연결 이메일 수정 (이메일 ''=연결 해제, null=그대로)
  updateParticipant: (row) => call('admin_update_participant', {
    p_id: row.id, p_name: row.name ?? null, p_grade: row.grade ?? null,
    p_kind: row.kind ?? null, p_email: row.email ?? null,
  }),

  // 관리자: 참여자 삭제 전 요약(충전·주문 건수·잔액)과 삭제
  participantUsage: (id) => call('admin_participant_usage', { p_id: id }),
  deleteParticipant: (id) => call('admin_delete_participant', { p_id: id }),

  admin: (seasonId = null) => call('admin_overview', { p_season_id: seasonId ?? null }),

  // 야시장 마감 — 지금 시즌의 부스를 한 번에 닫거나(결제 차단) 되돌린다. 장부는 그대로.
  marketState: () => call('admin_market_state'),
  setMarketOpen: (open) => call('admin_set_market_open', { p_open: Boolean(open) }),

  // 시즌(회차) — 지난 시즌은 조회·CSV만, 새 시즌은 빈 장부로 시작
  seasons: () => call('admin_list_seasons'),
  createSeason: (name, copyMembers = true, copyBooths = false, copyMenus = false) =>
    call('admin_create_season', {
      p_name: name, p_copy_members: Boolean(copyMembers),
      p_copy_booths: Boolean(copyBooths), p_copy_menus: Boolean(copyMenus),
    }),
  switchSeason: (seasonId) => call('admin_switch_season', { p_season_id: seasonId }),
  renameSeason: (seasonId, name) => call('admin_rename_season', { p_season_id: seasonId, p_name: name }),

  saveBooth: (row) => call('save_booth', {
    p_id: row.id ?? null, p_name: row.name, p_tagline: row.tagline ?? null,
    p_color: row.color || 'cyan', p_open: row.open !== false, p_sort: row.sort ?? null,
  }),
  saveMenu: (row) => call('save_menu', {
    p_id: row.id ?? null, p_booth_id: row.booth_id ?? null, p_name: row.name ?? null,
    p_price: row.price ?? null, p_sold_out: Boolean(row.sold_out), p_sort: row.sort ?? null,
    p_image_url: row.image_url ?? null,
  }),
  setSoldOut: (menuId, soldOut) => call('set_sold_out', { p_menu_id: menuId, p_sold_out: Boolean(soldOut) }),
  deleteMenu: (menuId) => call('delete_menu', { p_menu_id: menuId }),
  deleteBooth: (boothId) => call('delete_booth', { p_booth_id: boothId }),
  seedBooths: (booths) => call('seed_booths', { p_booths: booths }),

  saveStaff: (email, name, role) => call('save_staff', { p_email: email, p_name: name || null, p_role: role || 'operator' }),
  // 등록된 회원에서 골라 운영자로 (회원에게 이메일이 없으면 함께 등록한다)
  saveStaffFromMember: (participantId, role, email) =>
    call('save_staff_from_participant', { p_participant_id: participantId, p_role: role || 'operator', p_email: email || null }),
  removeStaff: (id) => call('remove_staff', { p_id: id }),
  saveBoothStaff: (boothId, email, name) => call('save_booth_staff', { p_booth_id: boothId, p_email: email, p_name: name || null }),
  saveBoothStaffFromMember: (boothId, participantId, email) =>
    call('save_booth_staff_from_participant', { p_booth_id: boothId, p_participant_id: participantId, p_email: email || null }),
  removeBoothStaff: (id) => call('remove_booth_staff', { p_id: id }),

  resetEvent: (confirmText) => call('reset_event', { p_confirm: confirmText }),
};
