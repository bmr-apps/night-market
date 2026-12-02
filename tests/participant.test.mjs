// 회원 추가·삭제 화면이 쓰는 판단(입력 검사·경고 문구) 시험 — 화면 없이 그대로 돌려 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { participantDraft, deleteWarning } from '../src/participant.js';

test('회원 추가 입력 — 이름이 비면 막는다', () => {
  assert.equal(participantDraft({ name: '   ' }).ok, false);
  assert.match(participantDraft({ name: '' }).error, /이름/);
});

test('회원 추가 입력 — 이름은 앞뒤 공백을 지우고 30자까지', () => {
  const ok = participantDraft({ name: '  김이삭  ', kind: 'teacher' });
  assert.equal(ok.ok, true);
  assert.equal(ok.payload.name, '김이삭');
  const long = participantDraft({ name: '가'.repeat(31), kind: 'teacher' });
  assert.equal(long.ok, false);
});

test('회원 추가 입력 — 학생은 학년이 있어야 한다', () => {
  assert.equal(participantDraft({ name: '김이삭', kind: 'student' }).ok, false);
  assert.match(participantDraft({ name: '김이삭', kind: 'student', grade: 0 }).error, /학년/);
  const ok = participantDraft({ name: '김이삭', kind: 'student', grade: '10' });
  assert.deepEqual(ok.payload, { name: '김이삭', kind: 'student', grade: 10, email: null });
});

test('회원 추가 입력 — 교사·일반은 학년 없이 보낸다', () => {
  const teacher = participantDraft({ name: '김선생', kind: 'teacher', grade: 10 });
  assert.deepEqual(teacher.payload, { name: '김선생', kind: 'teacher', grade: null, email: null });
  const general = participantDraft({ name: '홍길동', kind: 'general' });
  assert.equal(general.payload.kind, 'general');
  assert.equal(general.payload.grade, null);
});

test('회원 추가 입력 — 이메일은 형식을 확인하고 소문자로 정리한다', () => {
  assert.equal(participantDraft({ name: '김이삭', kind: 'teacher', email: 'kim@@bmr' }).ok, false);
  assert.match(participantDraft({ name: '김이삭', kind: 'teacher', email: 'kim@bmr' }).error, /이메일/);
  const ok = participantDraft({ name: '김이삭', kind: 'teacher', email: ' Kim@BMRschool.org ' });
  assert.equal(ok.payload.email, 'kim@bmrschool.org');
});

test('삭제 경고 — 함께 사라지는 충전·주문 건수와 잔액을 숫자로 보여 준다', () => {
  const warn = deleteWarning({ name: '김이삭', grade: 10, kind: 'student', balance: 7500, charges: 2, orders: 3 });
  assert.equal(warn.title, '회원 삭제');
  assert.equal(warn.okLabel, '삭제');
  assert.equal(warn.danger, true);
  assert.match(warn.body, /김이삭/);
  assert.match(warn.body, /10학년/);
  assert.match(warn.body, /충전 기록 <b>2건<\/b>/);
  assert.match(warn.body, /주문 기록 <b>3건<\/b>/);
  assert.match(warn.body, /₩7,500/);
  assert.match(warn.body, /함께 삭제/);
  assert.match(warn.body, /되돌릴 수 없습니다/);
});

test('삭제 경고 — 이력이 없으면 장부가 바뀌지 않는다고 말한다', () => {
  const warn = deleteWarning({ name: '이력없음', grade: 9, balance: 0, charges: 0, orders: 0 });
  assert.match(warn.body, /장부 수치는 바뀌지 않습니다/);
  assert.doesNotMatch(warn.body, /함께 삭제/);
});

test('삭제 경고 — 잔액만 남은 회원은 잔액 합계가 줄어든다고 알린다', () => {
  const warn = deleteWarning({ name: '잔액만', kind: 'teacher', balance: 3000, charges: 0, orders: 0 });
  assert.match(warn.body, /잔액 <b>₩3,000<\/b>/);
  assert.match(warn.body, /남은 잔액 합계가 ₩3,000 줄어듭니다/);
});

test('삭제 경고 — 운영자·부스 담당 권한은 남는다고 알린다', () => {
  const warn = deleteWarning({ name: '겸직', kind: 'teacher', balance: 0, charges: 0, orders: 0, staff: 1, booth_staff: 2 });
  assert.match(warn.body, /운영자·부스 담당/);
  assert.match(warn.body, /권한은 남으니/);
});

test('삭제 경고 — 이름에 들어간 꺾쇠는 글자로 보여 준다(XSS 방지)', () => {
  const warn = deleteWarning({ name: '<img src=x>', kind: 'teacher' });
  assert.match(warn.body, /&lt;img src=x&gt;/);
  assert.doesNotMatch(warn.body, /<img/);
});
