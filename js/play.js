// 학생 화면: 닉네임/캐릭터 만들기 → 교사 방에 접속 → O/X 구역으로 이동해 문제 풀기.
import { GameView } from './gameview.js';
import { AvatarEditor } from './avatar-editor.js';
import { ClientNet, NET_KIND, NET_RATE } from './net.js';
import { Sound } from './sound.js';
import { PROTOCOL, WORLD } from './config.js';
import { $, h, uid, sanitizeName, normalizeCode, storageGet, storageSet, toast, isTouchDevice, fontsReady, keepScreenAwake } from './util.js';
import { updateQBanner, showMsg, hideMsg, updateZoneChip, rankedStudents, renderBoard, decodeRoster, EMOTES } from './hud.js';

const params = new URLSearchParams(location.search);
let code = normalizeCode(params.get('room') || params.get('code') || '');
const profile = storageGet('gb-profile', {}) || {};
const sound = new Sound(storageGet('gb-student-sound', false));

let editor = null;
let view = null;
let net = null;
let myId = null;
let roster = [];
let state = { ph: 'boot' };
let prevKey = null;
let prevMode = 'main';
let finalSent = -1;
let lastSend = 0;
let lastSent = null;
let lastEmote = 0;
let lastTickSec = -1;
let connected = false;

const els = {
  qb: { box: $('#qbanner'), num: $('#qb-num'), pts: $('#qb-pts'), text: $('#qb-text'), timer: $('#qb-timer'), bar: $('#qb-bar'), sec: $('#qb-sec') },
  msg: $('#msg'),
  zone: $('#zone-chip'),
};

// ── 입장 화면 ───────────────────────────────────────────
function initJoin() {
  if (code) $('#join-code').textContent = code;
  else {
    $('#join-code').textContent = '?';
    $('#code-box').classList.remove('hidden');
  }
  $('#nick').value = profile.name || '';
  editor = new AvatarEditor($('#avatar-box'), { avatar: profile.av });
  $('#enter').addEventListener('click', enter);
  $('#nick').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') enter();
  });
  $('#code-input').addEventListener('input', (e) => {
    e.target.value = normalizeCode(e.target.value);
  });
  setTimeout(() => (code ? $('#nick') : $('#code-input')).focus(), 100);
  // 이 방에 이미 들어왔던 기기(새로고침 등)는 같은 캐릭터로 바로 다시 들어간다
  if (code && profile.name && storageGet('gb-pid-' + code, null)) {
    joinStatus('이전에 들어왔던 방이에요. 다시 입장하는 중...');
    setTimeout(enter, 300);
  }
}

function joinStatus(msg, err = false) {
  const s = $('#join-status');
  s.textContent = msg;
  s.classList.toggle('err', err);
}

let entering = false;
async function enter() {
  if (entering) return;
  if (!code) {
    const c = normalizeCode($('#code-input').value);
    if (c.length < 4) {
      joinStatus('선생님이 알려준 방 코드를 입력하세요.', true);
      $('#code-input').focus();
      return;
    }
    code = c;
    history.replaceState(null, '', '?room=' + code);
  }
  const name = sanitizeName($('#nick').value);
  if (!name) {
    joinStatus('닉네임을 입력하세요.', true);
    $('#nick').focus();
    return;
  }
  entering = true;
  const av = editor.value;
  storageSet('gb-profile', { name, av });
  let pid = storageGet('gb-pid-' + code, null);
  if (!pid) {
    pid = uid(16);
    storageSet('gb-pid-' + code, pid);
  }
  $('#enter').disabled = true;
  joinStatus('입장하는 중...');
  await fontsReady(1500);
  editor.dispose();
  editor = null;
  $('#join').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  if (isTouchDevice()) document.body.classList.add('touch');
  startGame(name, av, pid);
}

// ── 게임 시작 ───────────────────────────────────────────
function startGame(name, av, pid) {
  view = new GameView({ canvas: $('#world'), joystick: $('#joystick'), jumpButton: $('#btn-jump'), punchButton: $('#btn-punch'), onKey, sound });
  const S = WORLD.spawn;
  view.createMe({ id: -1, avatar: av, name, x: S.minX + Math.random() * (S.maxX - S.minX), z: S.minZ + Math.random() * (S.maxZ - S.minZ), score: 0 });
  view.setScreen({ ph: 'boot' });
  view.onFrame = frame;
  // 클릭/탭 → 팔 휘두르기를 다른 친구 화면에도 보여 준다
  view.onAction = () => net?.send({ t: 'a' });
  keepScreenAwake();
  // 휴대폰에서 다른 앱을 갔다 오면 연결이 끊겨 있을 수 있으니 바로 다시 연결
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && net && !net.connected && !net.stopped) net.scheduleRetry(0);
  });
  $('#my-name').textContent = name;
  setupButtons();
  showConn('선생님 화면에 연결하는 중...', '');
  net = new ClientNet(code, {
    onOpen: () => net.send({ t: 'hello', v: PROTOCOL, pid, name, av }),
    onMessage,
    onClose: () => {
      connected = false;
      $('#conn-dot').className = 'conn-dot bad';
    },
    onStatus,
  });
  net.connect();
  startHeartbeat();
  $('#world').focus();
}

/**
 * "아직 여기 있어요" 신호. 화면 그리기(requestAnimationFrame)는 창이 뒤로 가면 멈추므로
 * 그것과 상관없이 Worker 타이머로 2초마다 보낸다. 이게 없으면 정답 공개처럼 가만히 있는 동안
 * 선생님 화면에서 끊긴 것으로 보일 수 있다.
 */
function startHeartbeat() {
  const beat = () => {
    if (!net || !net.connected || myId == null) return;
    const now = performance.now();
    if (now - lastSend < 1500) return;
    lastSend = now;
    net.send({ t: 'h' });
  };
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},2000);'], { type: 'text/javascript' })));
    w.onmessage = beat;
  } catch {
    setInterval(beat, 2000);
  }
}

function setupButtons() {
  const box = $('#emotes');
  EMOTES.forEach((e, i) => box.append(h('button', { type: 'button', title: `감정표현 (${i + 1})`, onclick: () => doEmote(e) }, e)));
  $('#btn-cam').addEventListener('click', () => {
    view.controls.setMode('follow');
    view.controls.resetBehind();
  });
  const sb = $('#btn-sound');
  const paint = () => (sb.textContent = sound.enabled ? '🔊' : '🔇');
  paint();
  sb.addEventListener('click', () => {
    sound.setEnabled(!sound.enabled);
    storageSet('gb-student-sound', sound.enabled);
    paint();
    if (sound.enabled) sound.pop();
  });
  $('#board-toggle').addEventListener('click', (e) => {
    const b = $('#board');
    b.classList.toggle('collapsed');
    e.target.textContent = b.classList.contains('collapsed') ? '펼치기' : '접기';
  });
  $('#final-close').addEventListener('click', () => $('#final').classList.add('hidden'));
  // 휴대폰 전체 화면 (지원하는 브라우저만. 아이폰 사파리는 지원하지 않음)
  const root = document.documentElement;
  const reqFs = root.requestFullscreen || root.webkitRequestFullscreen;
  if (reqFs && isTouchDevice()) {
    const fb = $('#btn-full');
    fb.classList.remove('hidden');
    fb.addEventListener('click', () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      try {
        if (fsEl) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        else reqFs.call(root);
      } catch {
        /* 무시 */
      }
    });
  }
  // 버튼을 누른 뒤 포커스가 남아 있으면 스페이스(점프)가 그 버튼을 또 누르므로 바로 풀어 준다
  $('#hud').addEventListener('click', (e) => e.target.closest('button')?.blur());
}

function onKey(e) {
  const m = /^Digit([1-6])$/.exec(e.code);
  if (m) doEmote(EMOTES[Number(m[1]) - 1]);
}

function doEmote(e) {
  const now = performance.now();
  if (now - lastEmote < 900 || myId == null) return;
  lastEmote = now;
  view.emote(myId, e);
  net?.send({ t: 'e', e });
}

// ── 연결 상태 ───────────────────────────────────────────
function showConn(msg, sub = '', spinner = true) {
  $('#conn').classList.remove('hidden');
  $('#conn-msg').textContent = msg;
  $('#conn-sub').textContent = sub;
  $('#conn .spinner').classList.toggle('hidden', !spinner);
}
function hideConn() {
  $('#conn').classList.add('hidden');
}

function onStatus(s, detail) {
  const dot = $('#conn-dot');
  switch (s) {
    case 'open':
      dot.className = 'conn-dot on';
      break;
    case 'connecting':
      if (!connected) showConn('선생님 화면에 연결하는 중...', '');
      break;
    case 'no-room':
      showConn('방을 찾을 수 없어요 😥', `방 코드 "${code}"가 맞는지, 선생님이 방을 열었는지 확인하세요. 자동으로 계속 다시 시도하고 있어요.`);
      break;
    case 'host-missing':
      showConn('선생님 화면과 연결이 끊겼어요', '선생님 화면이 다시 열리면 점수 그대로 자동으로 이어져요.');
      break;
    case 'slow':
      showConn('연결이 오래 걸리고 있어요', (NET_KIND === 'cloud'
        ? '자동으로 계속 다시 시도하고 있어요. 인터넷이 되는지, 선생님 화면이 켜져 있는지 확인해 주세요.'
        : '학교 네트워크가 P2P 연결을 막고 있을 수 있어요. 잠시 기다리거나, 와이파이 대신 휴대폰 데이터로 바꿔 보세요.') + (detail > 1 ? ` (${detail}번째 재시도)` : ''));
      break;
    case 'network':
      showConn('인터넷 연결을 확인하는 중...', '');
      break;
    case 'reconnecting':
      dot.className = 'conn-dot bad';
      showConn('다시 연결하는 중...', '');
      break;
    case 'fatal':
      showConn('시작할 수 없어요', String(detail || ''), false);
      break;
    default:
      break;
  }
}

// ── 메시지 처리 ─────────────────────────────────────────
function onMessage(m) {
  switch (m.t) {
    case 'welcome':
      myId = m.id;
      connected = true;
      view.setMyId(m.id);
      if (m.name) {
        $('#my-name').textContent = m.name;
        view.me.char.setTag(m.name, m.sc ?? 0);
      }
      if (m.pos) view.teleportMe(m.pos.x, m.pos.z, 0, Math.PI);
      hideConn();
      $('#conn-dot').className = 'conn-dot on';
      toast(m.back ? '다시 연결됐어요! 점수는 그대로예요 👍' : '입장 완료! 선생님이 시작할 때까지 자유롭게 돌아다녀요 🎮', 3000, 'ok');
      sound.join();
      break;
    case 'r':
      roster = decodeRoster(m.l);
      view.setRoster(roster);
      updateBoard();
      if (state.ph === 'lobby') view.setScreen({ ...state, count: onlineCount() });
      break;
    case 's':
      view.applySnapshot(m.p);
      break;
    case 'g':
      onPhase(m);
      break;
    case 'tp':
      view.setPinned(null);
      view.teleportMe(m.x, m.z, m.y || 0, m.ry ?? Math.PI);
      if (m.pin) view.setPinned({ x: m.x, y: m.y || 0, z: m.z, ry: m.ry ?? 0 });
      if (m.face) view.controls.resetBehind();
      sendMove(true);
      break;
    case 'e':
      if (m.id !== myId) view.emote(m.id, m.e);
      break;
    case 'a':
      if (m.id !== myId) view.swingOf(m.id);
      break;
    case 'kick':
      net.stop();
      connected = false;
      showConn(m.reason || '선생님이 연결을 끊었어요.', '', false);
      break;
    case 'end':
      net.stop();
      connected = false;
      showConn('선생님이 게임 방을 닫았어요.', '참여해 줘서 고마워요! 👏', false);
      break;
    default:
      break;
  }
}

function onlineCount() {
  return roster.filter((p) => p.on && !p.t).length;
}

function updateBoard() {
  const ranked = rankedStudents(roster);
  renderBoard($('#board-list'), ranked, myId, 5);
  const me = ranked.find((p) => p.id === myId);
  $('#my-score').textContent = me ? me.score : 0;
  $('#my-rank').textContent = me ? `${me.rank}위 / ${ranked.length}명` : '-';
  $('#player-count').textContent = `👥 ${onlineCount()}명`;
}

function onPhase(m) {
  const now = performance.now();
  const s = {
    ...m,
    endsAt: m.remain != null && !m.paused ? now + m.remain : 0,
    pausedRemain: m.paused ? m.remain : null,
    count: onlineCount(),
  };
  const key = `${s.ph}|${s.qi}|${s.mode || 'main'}`;
  const changed = key !== prevKey;
  const from = state.ph;
  const fromMode = prevMode;
  state = s;
  view.setScreen(s);
  prevKey = key;
  prevMode = s.mode || 'main';
  if (changed) enterPhase(s, from, fromMode);
  else if (s.ph === 'question' && !s.paused && s.endsAt > now + 50 && finalSent === s.qi) {
    // 선생님이 시간을 늘려 주면 다시 움직일 수 있게
    finalSent = -1;
    view.setFrozen(false);
  }
}

function isDuelist(s) {
  return s.mode === 'tie' && (s.tie?.ids || []).includes(myId);
}

function enterPhase(s, from, fromMode) {
  if (from === 'final' && s.ph !== 'final') {
    view.endCeremony();
    view.setPinned(null);
    $('#final').classList.add('hidden');
  }
  const mode = s.mode || 'main';
  switch (s.ph) {
    case 'lobby':
      view.clearResults();
      view.setFrozen(false);
      if (fromMode === 'practice') showMsg(els.msg, '연습 끝! 👍', '곧 진짜 게임이 시작돼요. 준비됐나요?', 'gold', 3500);
      else hideMsg(els.msg);
      break;
    case 'intro':
      view.clearResults();
      view.setFrozen(false);
      if (mode === 'practice') {
        showMsg(els.msg, `🎯 연습 문제 ${s.qi + 1}`, '점수 없이 연습해요! 문제가 나오면 맞는 쪽(O 또는 X)으로 달려가요', 'gold', 3000);
      } else if (mode === 'tie') {
        if (isDuelist(s)) showMsg(els.msg, '⚔ 동점 결정전 출전!', `공동 ${s.tie.rank}위를 가려요. 맞히면 순위가 앞으로!`, 'gold', 3200);
        else showMsg(els.msg, '⚔ 동점 결정전', `${(s.tie?.names || []).join(' vs ')} — 응원해 주세요! 📣`, 'info', 3200);
      } else {
        showMsg(els.msg, `문제 ${s.qi + 1}`, `★ ${s.q?.pts ?? 0}점 · ⏱ ${s.q?.time ?? 0}초 · 문제가 나오면 O 또는 X 구역으로!`, 'gold', 2600);
      }
      sound.count();
      break;
    case 'question':
      view.setFrozen(false);
      finalSent = -1;
      lastTickSec = -1;
      hideMsg(els.msg);
      sound.go();
      break;
    case 'judging':
      view.setFrozen(true);
      sendFinal();
      showMsg(els.msg, '그만! ✋', '정답을 확인하는 중...', 'gold', 1800);
      sound.drumroll(1.6);
      break;
    case 'reveal': {
      view.setFrozen(true);
      view.showResults(s.res, s.ans);
      const r = s.res && s.res[myId];
      const ok = r && (r.length > 2 ? !!r[2] : r[1] > 0);
      if (ok) {
        const sub = mode === 'practice' ? '연습이라 점수는 없어요. 진짜 게임에서도 이렇게!' : mode === 'tie' ? '결정전에서 맞혔어요! 순위가 앞으로 가요' : `+${r[1]}점`;
        showMsg(els.msg, '정답! 🎉', sub, 'good', 3800);
        sound.correct();
        navigator.vibrate?.([60, 40, 60]);
      } else if (r && r[0]) {
        showMsg(els.msg, '아쉬워요 😢', `정답은 ${s.ans}` + (mode === 'practice' ? ' · 연습이니까 괜찮아요!' : ''), 'bad', 3800);
        sound.wrong();
        navigator.vibrate?.(200);
      } else if (r) {
        showMsg(els.msg, '선택하지 않았어요', `정답은 ${s.ans} · 다음엔 O나 X 구역에 서 있어요!`, 'bad', 3800);
        sound.wrong();
      } else {
        showMsg(els.msg, `정답은 ${s.ans}!`, '', 'info', 3000);
        sound.bell();
      }
      break;
    }
    case 'ranking': {
      // 중간 순위는 순위 알림만 (시상식은 모든 문제가 끝난 뒤)
      view.setFrozen(false);
      view.clearResults();
      const ranked = rankedStudents(roster);
      const me = ranked.find((p) => p.id === myId);
      if (me) showMsg(els.msg, `지금 ${me.rank}위!`, `${me.score}점 · ${ranked.length}명 중`, 'info', 3000);
      break;
    }
    case 'final': {
      view.setFrozen(false);
      hideMsg(els.msg);
      const podium = s.podium || [];
      view.ceremony(podium, { final: true });
      sound.fanfare();
      sound.applause(4);
      const mine = podium.indexOf(myId);
      if (mine >= 0) {
        showMsg(els.msg, `🎉 ${mine + 1}위! 시상대에 올랐어요!`, '친구들이 축하해 주고 있어요', 'gold', 2400);
        navigator.vibrate?.([80, 60, 80, 60, 160]);
      } else if (podium.length) {
        showMsg(els.msg, '🏆 최종 순위 발표!', '시상대의 친구들에게 박수 👏', 'gold', 2400);
      }
      setTimeout(showFinalCard, 2600);
      break;
    }
    default:
      break;
  }
}

function showFinalCard() {
  if (state.ph !== 'final') return;
  const ranked = rankedStudents(roster);
  const me = ranked.find((p) => p.id === myId);
  $('#final-rank').textContent = me ? `${me.rank}위` : '-';
  $('#final-sub').textContent = `${ranked.length}명 중`;
  $('#final-score').textContent = me ? me.score : 0;
  $('#final-correct').textContent = me ? me.c : 0;
  $('#final-msg').textContent = !me
    ? '참여해 줘서 고마워요!'
    : me.rank === 1
      ? '🔔 골든벨을 울렸어요! 정말 축하해요!'
      : me.rank <= 3
        ? '🎉 시상대에 올랐어요! 축하해요!'
        : '끝까지 도전한 당신이 최고예요! 👏';
  $('#final').classList.remove('hidden');
}

// ── 매 프레임 ───────────────────────────────────────────
function frame(dt, now) {
  updateQBanner(els.qb, state, now);
  if (state.ph === 'question' && !state.paused && state.endsAt) {
    const rem = state.endsAt - now;
    const sec = Math.ceil(rem / 1000);
    if (sec !== lastTickSec && sec <= 5 && sec > 0) sound.tick(true);
    lastTickSec = sec;
    // 내 화면 기준으로 시간이 끝나면 그 자리에서 멈추고 위치를 확정해서 보낸다
    if (rem <= 0 && finalSent !== state.qi) {
      view.setFrozen(true);
      sendFinal();
    }
  }
  const zoneVisible = ['lobby', 'intro', 'question', 'judging'].includes(state.ph);
  if (zoneVisible && state.mode === 'tie' && !isDuelist(state) && state.ph !== 'lobby') {
    els.zone.className = 'zone-chip';
    els.zone.textContent = '👀 동점 결정전 응원 중';
  } else updateZoneChip(els.zone, view.myZone(), zoneVisible);
  sendMove(false, now);
}

const r2 = (v) => Math.round(v * 100) / 100;

function sendMove(force = false, now = performance.now()) {
  if (!net || !net.connected || myId == null) return;
  const p = view.myState();
  if (!p) return;
  const moved = !lastSent || Math.abs(p.x - lastSent.x) + Math.abs(p.z - lastSent.z) + Math.abs(p.y - lastSent.y) > 0.02 || Math.abs(p.ry - lastSent.ry) > 0.05;
  if (force || (moved && now - lastSend > NET_RATE.move) || now - lastSend > NET_RATE.idle) {
    lastSend = now;
    lastSent = p;
    net.send({ t: 'm', x: r2(p.x), y: r2(p.y), z: r2(p.z), ry: r2(p.ry) });
  }
}

function sendFinal() {
  if (finalSent === state.qi || !net) return;
  finalSent = state.qi;
  const p = view.myState();
  if (p) net.send({ t: 'f', qi: state.qi, x: r2(p.x), y: r2(p.y), z: r2(p.z), ry: r2(p.ry) });
}

initJoin();
// 테스트/디버그용
window.__gb = { get view() { return view; }, get state() { return state; }, get myId() { return myId; }, get roster() { return roster; } };
