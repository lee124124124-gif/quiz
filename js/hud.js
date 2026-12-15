// 교사/학생 화면이 함께 쓰는 HUD(화면 위 글자 패널) 도우미.
import { h, computeRanks, medal } from './util.js';

export const EMOTES = ['👋', '😂', '😎', '🔥', '💯', '❤️'];

/** 문제 배너: 문제 번호, 문제, 남은 시간 막대 */
export function updateQBanner(els, s, now) {
  const show = ['intro', 'question', 'judging'].includes(s.ph) && s.q;
  els.box.classList.toggle('hidden', !show);
  if (!show) return;
  const mode = s.mode || 'main';
  els.num.textContent = mode === 'practice' ? `🎯 연습 문제 ${s.qi + 1} / ${s.total}` : mode === 'tie' ? '⚔ 동점 결정전' : `문제 ${s.qi + 1} / ${s.total}`;
  els.pts.textContent = mode === 'practice' ? '점수 없음' : mode === 'tie' ? (s.tie?.names || []).join(' vs ') : `★ ${s.q.pts}점`;
  let rem = 0;
  if (s.paused) rem = s.pausedRemain ?? 0;
  else if (s.endsAt) rem = Math.max(0, s.endsAt - now);
  if (s.ph === 'intro') {
    const label = mode === 'practice' ? `연습 문제 ${s.qi + 1}` : mode === 'tie' ? '동점 결정전' : `문제 ${s.qi + 1}`;
    els.text.textContent = `${label} 준비! ${Math.max(1, Math.ceil(rem / 1000))}`;
    els.timer.classList.add('hidden');
  } else if (s.ph === 'judging') {
    els.text.textContent = s.q.text;
    els.timer.classList.remove('hidden');
    els.bar.style.width = '0%';
    els.sec.textContent = '정답은...?';
  } else {
    els.text.textContent = s.q.text;
    els.timer.classList.remove('hidden');
    const total = Math.max(1, s.q.time * 1000);
    const frac = Math.max(0, Math.min(1, rem / total));
    els.bar.style.width = (frac * 100).toFixed(1) + '%';
    const sec = Math.ceil(rem / 1000);
    els.bar.classList.toggle('urgent', sec <= 5);
    els.sec.textContent = s.paused ? '⏸ 잠시 멈춤' : `${sec}초`;
  }
}

let msgTimer = 0;
/** 화면 가운데 큰 알림 (kind: good | bad | info | gold) */
export function showMsg(el, title, sub = '', kind = 'info', ms = 2600) {
  clearTimeout(msgTimer);
  el.className = 'msg-banner ' + kind;
  el.textContent = title;
  if (sub) el.append(h('small', {}, sub));
  // 애니메이션 다시 재생
  void el.offsetWidth;
  if (ms > 0) msgTimer = setTimeout(() => el.classList.add('hidden'), ms);
}
export function hideMsg(el) {
  clearTimeout(msgTimer);
  el.classList.add('hidden');
}

export function updateZoneChip(el, zone, visible) {
  if (!visible) {
    el.textContent = '';
    return;
  }
  el.className = 'zone-chip ' + (zone || '');
  el.textContent = zone === 'O' ? '⭕ 지금 O 구역' : zone === 'X' ? '❌ 지금 X 구역' : '구역 밖 (선택 안 함)';
}

/** roster 배열 → 학생만 순위 매긴 목록 */
export function rankedStudents(roster) {
  return computeRanks(roster.filter((p) => !p.t).map((p) => ({ ...p, score: p.sc, correct: p.c || 0, tb: p.tb || 0 })));
}

/** 오른쪽 작은 순위표: 상위 max명 + (내가 밖이면) 나 */
export function renderBoard(listEl, ranked, myId, max = 5) {
  listEl.textContent = '';
  const top = ranked.slice(0, max);
  const meIdx = ranked.findIndex((p) => p.id === myId);
  const row = (p) =>
    h('li', { class: p.id === myId ? 'me' : '' },
      h('span', { class: 'r' }, medal(p.rank) || p.rank),
      h('span', { class: 'n' }, p.name + (p.on ? '' : ' 💤')),
      h('span', {}, `${p.score}`));
  top.forEach((p) => listEl.append(row(p)));
  if (meIdx >= max) {
    if (meIdx > max) listEl.append(h('li', { class: 'gap' }, '⋯'));
    listEl.append(row(ranked[meIdx]));
  }
  if (!ranked.length) listEl.append(h('li', { class: 'gap' }, '아직 아무도 없어요'));
}

export function decodeRoster(l) {
  return (l || []).map((a) => ({ id: a[0], name: a[1], av: a[2], sc: a[3], on: !!a[4], t: !!a[5], c: a[6] || 0, tb: a[7] || 0 }));
}
export function encodeRoster(list) {
  return list.map((p) => [p.id, p.name, p.av, p.sc, p.on ? 1 : 0, p.t ? 1 : 0, p.c || 0, p.tb || 0]);
}
