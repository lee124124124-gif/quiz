// 교사 화면: 게임 방(서버 역할)을 열고, 문제 진행·채점·순위·시상식을 맡는다.
// 학생들의 위치는 각 학생 화면이 보내 주고, 정답 판정은 여기서 한다.
//
// 진행 라운드
//   - 본 게임(main): 문제 세트의 문제들. 점수가 쌓인다.
//   - 연습(practice): 대기실에서 "🎯 연습 문제" → 무작위 사칙연산 2문제. 점수 없음.
//   - 동점 결정전(tie): 모든 문제가 끝난 뒤 1~3위에 공동 등수가 있으면 동점자끼리만 푼다.
//     맞힌 학생은 tb(결정전 점수)가 1 올라 같은 점수 안에서 앞 순위가 된다. 점수는 그대로.
import { GameView } from './gameview.js';
import { AvatarEditor } from './avatar-editor.js';
import { HostNet, NET_KIND, NET_RATE } from './net.js';
import { Sound } from './sound.js';
import { PROTOCOL, WORLD, PODIUM, PUBLIC_URL, HOST_DEFAULT_SETTINGS, zoneAt } from './config.js';
import { $, $$, h, sanitizeName, storageGet, storageSet, storageDel, toast, fontsReady, medal, downloadText, nowStamp, clamp, isTouchDevice, keepScreenAwake } from './util.js';
import { normalizeAvatar } from './character.js';
import { getQuiz, isPlayable } from './storage.js';
import { updateQBanner, showMsg, hideMsg, encodeRoster, rankedStudents, EMOTES } from './hud.js';
import { qrCanvas } from './screen.js';
import { requireTeacher } from './auth.js';

const params = new URLSearchParams(location.search);
const quiz = getQuiz(params.get('quiz'));
const SESSION_KEY = 'gb-host-session';
const settings = { ...HOST_DEFAULT_SETTINGS, ...storageGet('gb-host-settings', {}) };
const sound = new Sound(settings.sound);

let qs = [];
let tbs = []; // 미리 만들어 둔 동점자 결정 문제
let editor = null;
let view = null;
let net = null;
let hostState = { ph: 'boot' };
let rosterDirty = false;
let lastRosterSent = 0;
let lastSave = 0;
let lastPanel = 0;
let lastTickSec = -1;
let lastFullSnap = 0;
let lastSnap = 0;
let pendingSession = null;
let tieDialogOpen = false;

const G = {
  code: null,
  joinUrl: '',
  teacher: { name: '선생님', av: null },
  phase: 'lobby',
  qi: -1, // 본 게임 문제 번호
  sub: null, // 연습/결정전 라운드 { mode, i, list, ids?, names?, rank? }
  endsAt: 0,
  paused: false,
  pausedRemain: 0,
  players: new Map(), // pid → 학생
  byId: new Map(),
  byConn: new Map(),
  nextId: 1,
  banned: new Set(),
  reveal: null,
  podium: [],
  history: [],
  tieSkip: false, // "그냥 공동 순위로 발표"를 골랐는지
  usedTb: new Set(),
};

const els = {
  qb: { box: $('#qbanner'), num: $('#qb-num'), pts: $('#qb-pts'), text: $('#qb-text'), timer: $('#qb-timer'), bar: $('#qb-bar'), sec: $('#qb-sec') },
  msg: $('#msg'),
};

const r2 = (v) => Math.round((v || 0) * 100) / 100;
const curQ = () => (G.sub ? G.sub.list[G.sub.i] : G.qi >= 0 ? qs[G.qi] : null);
const curIdx = () => (G.sub ? G.sub.i : G.qi);
const curTotal = () => (G.sub ? G.sub.list.length : qs.length);
const mainLast = () => G.qi >= qs.length - 1;
const isActive = (P, now) => P.online || now - (P.lastSeen || 0) < 5000;

// ── 준비 화면 ───────────────────────────────────────────
function fatal(msg) {
  $('#setup').classList.add('hidden');
  $('#fatal').classList.remove('hidden');
  $('#fatal-msg').textContent = msg;
}

function init() {
  if (!quiz) return fatal('문제 세트를 찾을 수 없어요. 문제 화면에서 "게임 방 열기"를 다시 눌러 주세요.');
  const clean = (q) => ({ text: q.text.trim(), answer: q.answer, points: q.points, time: q.time, exp: (q.exp || '').trim() });
  qs = quiz.questions.filter(isPlayable).map(clean);
  tbs = (quiz.tiebreakers || []).filter(isPlayable).map(clean);
  if (!qs.length) return fatal('정답까지 입력된 문제가 없어요. 문제 화면에서 문제를 먼저 만들어 주세요.');
  $('#net-kind').textContent = NET_KIND === 'cloud'
    ? '🌐 연결 방식: Firebase (학교 와이파이용)'
    : '🔗 연결 방식: 기기끼리 직접 연결(P2P) — 학교 와이파이에서는 막힐 수 있어요';
  $('#quiz-info').textContent = `📚 ${quiz.title} · ${qs.length}문제` + (tbs.length ? ` · 결정 문제 ${tbs.length}개` : '');
  $('#back-link').href = 'teacher.html?quiz=' + encodeURIComponent(quiz.id);

  const tp = storageGet('gb-teacher-profile', {}) || {};
  $('#t-name').value = tp.name || '선생님';
  editor = new AvatarEditor($('#avatar-box'), { avatar: tp.av || { s: 1, hs: 0, hc: 0, f: 1, sh: 8, p: 1, h: 6 } });

  $('#set-interim').checked = settings.interim;
  $('#set-reset').checked = settings.resetPos;
  $('#set-auto').checked = settings.autoNext;
  $('#set-sound').checked = settings.sound;
  $('#set-music').checked = settings.music;

  const sess = storageGet(SESSION_KEY, null);
  if (sess && sess.quizId === quiz.id && Date.now() - (sess.savedAt || 0) < 6 * 3600 * 1000 && sess.players?.length) {
    pendingSession = sess;
    const where = sess.phase === 'final' ? '최종 결과까지' : sess.qi >= 0 ? `${sess.qi + 1}번 문제까지` : '시작 전';
    $('#resume-text').textContent = `진행 중이던 게임이 있어요 (방 코드 ${sess.code}, 참가자 ${sess.players.length}명, ${where}). 같은 방 코드로 이어서 하면 학생들이 점수 그대로 자동으로 다시 들어와요.`;
    $('#resume').classList.remove('hidden');
    $('#resume-yes').addEventListener('click', () => openRoom(pendingSession));
    $('#resume-no').addEventListener('click', () => {
      storageDel(SESSION_KEY);
      pendingSession = null;
      $('#resume').classList.add('hidden');
    });
  }
  $('#open-room').addEventListener('click', () => openRoom(null));
}

function setupStatus(msg, err = false) {
  const s = $('#setup-status');
  s.textContent = msg;
  s.classList.toggle('err', err);
}

async function openRoom(sess) {
  const name = sanitizeName($('#t-name').value) || '선생님';
  const av = editor.value;
  storageSet('gb-teacher-profile', { name, av });
  settings.interim = $('#set-interim').checked;
  settings.resetPos = $('#set-reset').checked;
  settings.autoNext = $('#set-auto').checked;
  settings.sound = $('#set-sound').checked;
  settings.music = $('#set-music').checked;
  storageSet('gb-host-settings', settings);
  sound.setEnabled(settings.sound);

  $('#open-room').disabled = true;
  $('#resume-yes').disabled = true;
  setupStatus('방을 여는 중... (인터넷 연결 필요)');
  await fontsReady();
  net = new HostNet({ onMessage, onClose, onStatus: netStatus });
  let code;
  try {
    code = await net.start(sess?.code);
  } catch (e) {
    setupStatus(`방을 열지 못했어요. 인터넷 연결을 확인한 뒤 다시 눌러 주세요. (${e.type || e.message || e})`, true);
    $('#open-room').disabled = false;
    $('#resume-yes').disabled = false;
    return;
  }
  if (sess && code !== sess.code) toast(`이전 방 코드를 쓸 수 없어서 새 코드(${code})로 열었어요. 학생들은 새 QR로 다시 들어와야 해요.`, 6000, 'warn');
  G.code = code;
  G.teacher = { name, av };
  if (sess) restore(sess);
  else storageDel(SESSION_KEY);

  editor.dispose();
  editor = null;
  $('#setup').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  if (isTouchDevice()) document.body.classList.add('touch');
  keepScreenAwake();

  view = new GameView({ canvas: $('#world'), joystick: $('#joystick'), jumpButton: $('#btn-jump'), punchButton: $('#btn-punch'), onKey, sound });
  view.createMe({ id: 0, avatar: av, name, teacher: true, x: 0, z: -11.4 });
  view.me.ry = 0;
  view.onFrame = frame;
  view.onAction = () => net.broadcast({ t: 'a', id: 0 });
  G.joinUrl = joinUrl(code);
  setupHud();
  if (settings.music) sound.startMusic();
  rosterDirty = true;
  broadcastPhase();
  enterLocal(G.phase);
  updateHud();
  startTicker();
  window.addEventListener('beforeunload', (e) => {
    saveSession();
    if (G.players.size && G.phase !== 'final') {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  window.addEventListener('pagehide', saveSession);
  $('#world').focus();
}

function joinUrl(code) {
  const u = PUBLIC_URL ? new URL('play.html', PUBLIC_URL) : new URL('play.html', location.href);
  u.search = '?room=' + code;
  u.hash = '';
  return u.href;
}

function restore(sess) {
  G.nextId = sess.nextId || 1;
  G.history = sess.history || [];
  G.banned = new Set(sess.banned || []);
  let k = 0;
  for (const p of sess.players || []) {
    const sp = spawnPos(k++);
    const P = { ...p, tb: p.tb || 0, baseName: p.baseName || p.name, answers: p.answers || [], online: false, cid: null, x: sp.x, y: 0, z: sp.z, ry: Math.PI, lastSeen: 0 };
    G.players.set(P.pid, P);
    G.byId.set(P.id, P);
    G.nextId = Math.max(G.nextId, P.id + 1);
  }
  if (sess.phase === 'final' || sess.qi >= qs.length) {
    G.qi = qs.length - 1;
    G.phase = 'ranking';
  } else if (sess.qi >= 0) {
    G.qi = G.history[sess.qi] ? sess.qi : sess.qi - 1;
    G.phase = G.qi >= 0 ? 'ranking' : 'lobby';
  }
  toast('이전 게임을 불러왔어요. 학생 화면이 자동으로 다시 연결돼요.', 4000, 'ok');
}

function saveSession() {
  if (!G.code || G.ended) return;
  // 연습 중이면 대기실, 결정전 중이면 "모든 문제 끝" 상태로 저장 (다시 열면 거기서 이어 감)
  const phase = G.sub ? (G.sub.mode === 'practice' ? 'lobby' : 'ranking') : G.phase;
  storageSet(SESSION_KEY, {
    quizId: quiz.id,
    code: G.code,
    savedAt: Date.now(),
    phase,
    qi: G.qi,
    nextId: G.nextId,
    history: G.history,
    banned: [...G.banned],
    players: [...G.players.values()].map((p) => ({ id: p.id, pid: p.pid, name: p.name, baseName: p.baseName, av: p.av, score: p.score, correct: p.correct, tb: p.tb || 0, answers: p.answers })),
  });
}

// ── 네트워크 ───────────────────────────────────────────
function netStatus(s) {
  const dot = $('#net-dot');
  if (s === 'online') dot.className = 'conn-dot on';
  else if (s === 'reconnecting') dot.className = 'conn-dot bad';
  else if (s.startsWith('error:')) {
    dot.className = 'conn-dot bad';
    console.warn('net', s);
  }
}

function onMessage(cid, m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'hello') return hello(cid, m);
  const P = G.byConn.get(cid);
  if (!P) return;
  const now = performance.now();
  P.lastSeen = now;
  if (!P.online) {
    P.online = true;
    rosterDirty = true;
  }
  if (m.t === 'm' || m.t === 'f') {
    setPos(P, m);
  } else if (m.t === 'e') {
    if (EMOTES.includes(m.e) && now - (P.lastEmote || 0) > 700) {
      P.lastEmote = now;
      net.broadcast({ t: 'e', id: P.id, e: m.e }, cid);
      view.emote(P.id, m.e);
    }
  } else if (m.t === 'a') {
    // 팔 휘두르기 (모양만, 게임에는 영향 없음)
    if (now - (P.lastAct || 0) > 200) {
      P.lastAct = now;
      net.broadcast({ t: 'a', id: P.id }, cid);
      view.swingOf(P.id);
    }
  }
}

function setPos(P, m) {
  const num = (v, a, b) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, a, b) : null);
  const W = WORLD.walk;
  const x = num(m.x, W.minX, W.maxX);
  const z = num(m.z, W.minZ, W.maxZ);
  if (x == null || z == null) return;
  P.x = x;
  P.z = z;
  P.y = num(m.y, 0, 10) ?? 0;
  P.ry = num(m.ry, -100, 100) ?? 0;
}

function uniqueName(name, self) {
  const taken = (s) => s === G.teacher.name || [...G.players.values()].some((p) => p !== self && p.name === s);
  let n = name;
  let k = 2;
  while (taken(n)) n = Array.from(name).slice(0, 8).join('') + k++;
  return n;
}

function hello(cid, m) {
  const pid = typeof m.pid === 'string' ? m.pid.slice(0, 40) : '';
  if (!pid) return;
  if (m.v !== PROTOCOL) {
    net.send(cid, { t: 'kick', reason: '앱 버전이 달라요. 새로고침(F5) 후 다시 접속해 주세요.' });
    return;
  }
  if (G.banned.has(pid)) {
    net.send(cid, { t: 'kick', reason: '선생님이 이 기기의 참가를 막았어요.' });
    setTimeout(() => net.drop(cid), 400);
    return;
  }
  const av = normalizeAvatar(m.av);
  const name = sanitizeName(m.name) || '학생';
  let P = G.players.get(pid);
  const back = !!P;
  if (P) {
    if (P.cid && P.cid !== cid) {
      const old = P.cid;
      net.send(old, { t: 'kick', reason: '다른 창(또는 기기)에서 다시 접속해서 이 창은 연결을 끊었어요.' });
      G.byConn.delete(old);
      setTimeout(() => net.drop(old), 300);
    }
    P.av = av;
    if (name !== P.baseName) {
      P.baseName = name;
      P.name = uniqueName(name, P);
    }
  } else {
    const id = G.nextId++;
    const sp = spawnPos(G.players.size);
    P = { id, pid, baseName: name, name: '', av, score: 0, correct: 0, tb: 0, answers: [], x: sp.x, y: 0, z: sp.z, ry: Math.PI };
    P.name = uniqueName(name, P);
    G.players.set(pid, P);
    G.byId.set(id, P);
  }
  P.cid = cid;
  P.online = true;
  P.lastSeen = performance.now();
  G.byConn.set(cid, P);
  net.send(cid, { t: 'welcome', id: P.id, name: P.name, sc: P.score, back, pos: { x: P.x, z: P.z }, title: quiz.title, total: qs.length });
  net.send(cid, { t: 'r', l: encodeRoster(rosterList()) });
  net.send(cid, phaseMsg());
  if (G.phase === 'final') {
    const i = G.podium.indexOf(P.id);
    if (i >= 0) sendPodiumTp(P, i);
  }
  rosterDirty = true;
  if (back) toast(`🔄 ${P.name} 다시 연결`, 1500);
  else {
    sound.join();
    toast(`👋 ${P.name} 입장!`, 1800);
  }
}

function onClose(cid) {
  const P = G.byConn.get(cid);
  G.byConn.delete(cid);
  if (P && P.cid === cid) {
    P.cid = null;
    P.online = false;
    rosterDirty = true;
  }
}

function kick(P) {
  if (!confirm(`"${P.name}" 학생을 내보낼까요?\n(이 기기는 이번 게임에 다시 들어올 수 없어요)`)) return;
  G.banned.add(P.pid);
  if (P.cid) {
    net.send(P.cid, { t: 'kick', reason: '선생님이 게임에서 내보냈어요.' });
    const c = P.cid;
    setTimeout(() => net.drop(c), 300);
    G.byConn.delete(c);
  }
  G.players.delete(P.pid);
  G.byId.delete(P.id);
  rosterDirty = true;
  saveSession();
}

function rosterList() {
  const list = [{ id: 0, name: G.teacher.name, av: G.teacher.av, sc: 0, on: true, t: true, c: 0, tb: 0 }];
  for (const P of G.players.values()) list.push({ id: P.id, name: P.name, av: P.av, sc: P.score, on: P.online, t: false, c: P.correct, tb: P.tb || 0 });
  return list;
}

function onlineCount() {
  let n = 0;
  for (const P of G.players.values()) if (P.online) n++;
  return n;
}

// ── 주기 실행 (탭이 뒤로 가도 멈추지 않게 Worker 타이머 사용) ─────
function startTicker() {
  const run = () => {
    try {
      tick();
    } catch (e) {
      console.error(e);
    }
  };
  try {
    const src = 'setInterval(function(){postMessage(0)},100);';
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    w.onmessage = run;
  } catch {
    setInterval(run, 100);
  }
}

/** 위치 알리기: 움직인 캐릭터만 보내고, 가끔(NET_RATE.full) 한 번은 전체를 보낸다 */
function sendSnapshot(now) {
  const full = now - lastFullSnap > NET_RATE.full;
  if (full) lastFullSnap = now;
  const snap = [];
  const add = (id, x, y, z, ry, holder) => {
    const e = [id, r2(x), r2(y), r2(z), r2(ry)];
    const key = e.join(',');
    if (full || holder.snapKey !== key) snap.push(e);
    holder.snapKey = key;
  };
  const me = view.me;
  add(0, me.x, me.y, me.z, me.ry, me);
  for (const P of G.players.values()) if (P.online) add(P.id, P.x, P.y, P.z, P.ry, P);
  if (snap.length) {
    net.broadcast({ t: 's', p: snap });
    view.applySnapshot(snap);
  }
}

function tick() {
  const now = performance.now();
  // 끊김 판정: 30초 넘게 아무 신호가 없고 연결도 죽었을 때.
  // (학생 창이 잠깐 뒤로 가 있어도 연결이 살아 있으면 90초까지는 참가 중으로 본다)
  for (const P of G.players.values()) {
    if (!P.online) continue;
    const quiet = now - (P.lastSeen || 0);
    const connAlive = P.cid ? net.alive(P.cid) : false;
    if ((quiet > 30000 && !connAlive) || quiet > 90000) {
      P.online = false;
      rosterDirty = true;
    }
  }
  if (!G.paused && G.endsAt && now >= G.endsAt) onTimer();

  if (now - lastSnap >= NET_RATE.snap) {
    lastSnap = now;
    sendSnapshot(now);
  }

  if (rosterDirty && now - lastRosterSent > 300) {
    rosterDirty = false;
    lastRosterSent = now;
    const list = rosterList();
    net.broadcast({ t: 'r', l: encodeRoster(list) });
    view.setRoster(list);
    $('#count-chip').textContent = onlineCount();
    if (G.phase === 'lobby') applyLocal(phaseMsg());
    lastPanel = 0;
  }
  if (now - lastPanel > 500) {
    lastPanel = now;
    updatePlayersPanel();
    updateLiveCounts();
  }
  if (now - lastSave > 5000) {
    lastSave = now;
    saveSession();
  }
}

// ── 진행 단계 ───────────────────────────────────────────
function phaseMsg() {
  const now = performance.now();
  const q = curQ();
  const sub = G.sub;
  const m = { t: 'g', ph: G.phase, qi: curIdx(), total: curTotal(), title: quiz.title, paused: G.paused, mode: sub ? sub.mode : 'main' };
  if (sub && sub.mode === 'tie') m.tie = { ids: sub.ids, names: sub.names, rank: sub.rank };
  if (q && G.phase !== 'lobby' && G.phase !== 'final') m.q = { text: G.phase === 'intro' ? '' : q.text, pts: q.points, time: q.time };
  if (G.paused) m.remain = Math.round(G.pausedRemain);
  else if (G.endsAt) m.remain = Math.max(0, Math.round(G.endsAt - now));
  if (G.phase === 'reveal' && G.reveal) Object.assign(m, G.reveal);
  if (G.phase === 'ranking' || G.phase === 'final') {
    m.top = rankedStudents(rosterList()).slice(0, 10).map((p) => ({ name: p.name, score: p.score, rank: p.rank }));
    m.last = mainLast();
  }
  if (G.phase === 'final') m.podium = G.podium;
  if (G.phase === 'lobby') m.join = { url: G.joinUrl, code: G.code };
  return m;
}

function applyLocal(m) {
  hostState = { ...m, endsAt: G.paused ? 0 : G.endsAt, pausedRemain: G.paused ? G.pausedRemain : null, count: onlineCount() };
  view.setScreen(hostState);
}

function broadcastPhase() {
  const m = phaseMsg();
  net.broadcast(m);
  applyLocal(m);
}

function setPhase(ph, durMs = 0) {
  G.phase = ph;
  G.paused = false;
  G.pausedRemain = 0;
  G.endsAt = durMs ? performance.now() + durMs : 0;
  broadcastPhase();
  enterLocal(ph);
  updateHud();
  saveSession();
}

function onTimer() {
  G.endsAt = 0;
  switch (G.phase) {
    case 'intro': return startQuestion();
    case 'question': return startJudging();
    case 'judging': return judge();
    case 'reveal': return afterReveal();
    case 'ranking': return nextQuestion();
    default: return undefined;
  }
}

/** "다음" 버튼/Enter: 정답 공개 뒤에는 중간 순위를 거치지 않고 바로 다음 문제(마지막이면 최종 결과)로 */
function next() {
  switch (G.phase) {
    case 'lobby': return startGame();
    case 'intro': return startQuestion();
    case 'question': return startJudging();
    case 'reveal': return G.sub ? nextSub() : nextQuestion();
    case 'ranking': return nextQuestion();
    default: return undefined;
  }
}

function startGame() {
  for (const P of G.players.values()) {
    P.score = 0;
    P.correct = 0;
    P.tb = 0;
    P.answers = [];
  }
  G.history = [];
  G.qi = -1;
  G.podium = [];
  G.sub = null;
  G.tieSkip = false;
  G.usedTb = new Set();
  rosterDirty = true;
  nextQuestion();
}

function nextQuestion() {
  G.qi++;
  if (G.qi >= qs.length) {
    G.qi = qs.length - 1;
    startFinal();
    return;
  }
  G.reveal = null;
  if (settings.resetPos) gatherPlayers();
  setPhase('intro', 3500);
}

function startQuestion() {
  setPhase('question', curQ().time * 1000);
}

function startJudging() {
  setPhase('judging', 1800);
}

function judge() {
  const q = curQ();
  const sub = G.sub;
  const now = performance.now();
  const stats = { O: 0, X: 0, N: 0, correct: 0 };
  const res = {};
  const winners = [];
  for (const P of G.players.values()) {
    if (!isActive(P, now)) continue;
    if (sub && sub.mode === 'tie' && !sub.ids.includes(P.id)) continue; // 결정전은 동점자만
    const zone = zoneAt(P.x, P.z);
    stats[zone || 'N']++;
    const ok = zone === q.answer;
    let gained = 0;
    if (!sub) {
      P.answers[G.qi] = zone || '-';
      if (ok) {
        gained = q.points;
        P.score += gained;
        P.correct++;
      }
    } else if (sub.mode === 'tie' && ok) {
      P.tb = (P.tb || 0) + 1;
    }
    if (ok) {
      stats.correct++;
      winners.push(P.name);
    }
    res[P.id] = [zone === 'O' ? 1 : zone === 'X' ? 2 : 0, gained, ok ? 1 : 0];
  }
  if (!sub) G.history[G.qi] = { ...stats };
  if (sub && sub.mode === 'tie') sub.winners = winners;
  G.reveal = { ans: q.answer, exp: q.exp, stats, res };
  rosterDirty = true;
  const auto = settings.autoNext && !(sub && sub.mode === 'tie');
  setPhase('reveal', auto ? settings.revealSec * 1000 : 0);
}

/** 자동 진행일 때 정답 공개가 끝나면 */
function afterReveal() {
  if (G.sub) return nextSub();
  if (settings.interim) showRanking();
  else nextQuestion();
}

/** 중간 순위 보기 (선택). 전광판 순위표만 보여 주고, 시상식은 모든 문제가 끝난 뒤 한 번 */
function showRanking() {
  if (G.phase !== 'reveal' || G.sub) return;
  setPhase('ranking', settings.autoNext ? settings.rankSec * 1000 : 0);
}

// ── 연습 문제 ──────────────────────────────────────────
/** 무작위 사칙연산 O/X 2문제 (하나는 맞는 식, 하나는 틀린 식) */
function makePractice() {
  const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const ops = ['+', '-', '×', '÷'].sort(() => Math.random() - 0.5).slice(0, 2);
  const truth = Math.random() < 0.5 ? [true, false] : [false, true];
  return ops.map((op, i) => {
    let a;
    let b;
    let c;
    if (op === '+') {
      a = rnd(3, 25);
      b = rnd(2, 25);
      c = a + b;
    } else if (op === '-') {
      a = rnd(12, 40);
      b = rnd(2, a - 3);
      c = a - b;
    } else if (op === '×') {
      a = rnd(2, 9);
      b = rnd(2, 9);
      c = a * b;
    } else {
      b = rnd(2, 9);
      c = rnd(2, 9);
      a = b * c;
    }
    let shown = c;
    if (!truth[i]) {
      const off = rnd(1, 3) * (Math.random() < 0.5 ? -1 : 1);
      shown = c + off > 0 ? c + off : c + Math.abs(off);
    }
    return { text: `${a} ${op} ${b} = ${shown}`, answer: truth[i] ? 'O' : 'X', points: 0, time: 12, exp: `${a} ${op} ${b} = ${c} 이에요.` };
  });
}

function startPractice() {
  if (G.phase !== 'lobby' || G.sub) return;
  G.sub = { mode: 'practice', i: 0, list: makePractice() };
  G.reveal = null;
  gatherPlayers();
  setPhase('intro', 3500);
}

function nextSub() {
  const s = G.sub;
  if (!s) return;
  if (s.mode === 'practice') {
    if (s.i < s.list.length - 1) {
      s.i++;
      G.reveal = null;
      gatherPlayers();
      setPhase('intro', 3500);
    } else endPractice();
  } else endTieRound();
}

function endPractice() {
  G.sub = null;
  G.reveal = null;
  gatherPlayers();
  setPhase('lobby');
  showMsg(els.msg, '연습 끝! 👍', '이제 ▶ 게임 시작을 누르면 진짜 문제가 나와요', 'gold', 3500);
}

// ── 동점 결정전 ────────────────────────────────────────
/** 1~3위 안에서 공동 등수인 묶음(가장 높은 등수부터 하나). 없으면 null */
function findTopTie() {
  const ranked = rankedStudents(rosterList()).filter((p) => p.score > 0);
  for (const p of ranked) {
    if (p.rank > 3) break;
    const group = ranked.filter((x) => x.rank === p.rank);
    if (group.length > 1) return { rank: p.rank, score: p.score, ids: group.map((g) => g.id), names: group.map((g) => g.name) };
  }
  return null;
}

/** 모든 문제가 끝났을 때(또는 결정전이 끝났을 때): 공동 등수가 있으면 결정전을 할지 묻고, 없으면 시상식 */
function startFinal() {
  const tie = G.tieSkip ? null : findTopTie();
  if (tie) {
    openTieDialog(tie);
    return;
  }
  placeCeremony();
  setPhase('final');
}

function openTieDialog(tie) {
  if (tieDialogOpen) return;
  tieDialogOpen = true;
  const back = h('div', { class: 'modal-back' });
  const close = () => {
    tieDialogOpen = false;
    back.remove();
  };
  const choices = [];
  const list = h('div', { class: 'tie-choices' });
  const radio = (value, label, checked) => {
    const r = h('input', { type: 'radio', name: 'tieq', value, checked });
    choices.push(r);
    return h('label', { class: 'tie-choice' }, r, h('span', {}, label));
  };
  const unused = tbs.map((q, i) => ({ q, i })).filter((x) => !G.usedTb.has(x.i));
  unused.forEach(({ q, i }, k) => list.append(radio(String(i), `${q.text}  (정답 ${q.answer} · ${q.time}초)`, k === 0)));
  list.append(radio('custom', '✏ 직접 입력', !unused.length));
  const text = h('textarea', { rows: 2, placeholder: '결정 문제를 입력하세요 (예: 1시간은 3600초이다.)', maxlength: 300, class: 'tie-text' });
  let ans = null;
  const oBtn = h('button', { type: 'button', class: 'o' }, 'O');
  const xBtn = h('button', { type: 'button', class: 'x' }, 'X');
  const setAns = (a) => {
    ans = a;
    oBtn.classList.toggle('sel', a === 'O');
    xBtn.classList.toggle('sel', a === 'X');
    choices.find((c) => c.value === 'custom').checked = true;
  };
  oBtn.addEventListener('click', () => setAns('O'));
  xBtn.addEventListener('click', () => setAns('X'));
  text.addEventListener('focus', () => (choices.find((c) => c.value === 'custom').checked = true));
  const time = h('input', { type: 'number', min: 5, max: 120, value: 15, class: 'tie-time' });
  const err = h('p', { class: 'auth-err' });
  const players = tie.ids.map((id) => G.byId.get(id)).filter(Boolean);
  const offline = players.filter((P) => !P.online).map((P) => P.name);
  const box = h('div', { class: 'panel modal tie-modal' },
    h('div', { class: 'modal-head' }, h('h3', {}, `⚔ 공동 ${tie.rank}위가 ${tie.ids.length}명 있어요`)),
    h('div', { class: 'modal-body' },
      h('p', { class: 'tie-names' }, tie.names.join('  ·  '), h('small', {}, `  (${tie.score}점)`)),
      h('p', { class: 'tb-help' }, '동점자끼리만 결정 문제를 풀어요. 맞힌 학생이 앞 순위가 되고, 점수는 바뀌지 않아요. 나머지 학생은 구경하며 응원해요.'),
      offline.length ? h('p', { class: 'auth-err' }, `연결이 끊긴 학생: ${offline.join(', ')} (이 학생은 답할 수 없어요)`) : '',
      h('div', { class: 'field', style: { marginBottom: '6px' } }, '결정 문제 고르기'),
      list,
      h('div', { class: 'tie-custom' }, text, h('div', { class: 'q-opts' }, h('span', {}, '정답'), h('span', { class: 'ox' }, oBtn, xBtn), h('label', {}, '시간(초)', time))),
      err),
    h('div', { class: 'modal-foot' },
      h('button', { type: 'button', class: 'btn small', onclick: close }, '닫기'),
      h('button', {
        type: 'button', class: 'btn', onclick: () => {
          close();
          G.tieSkip = true;
          startFinal();
        },
      }, '그냥 공동 순위로 발표'),
      h('button', {
        type: 'button', class: 'btn red', onclick: () => {
          const sel = choices.find((c) => c.checked)?.value;
          let q;
          if (sel && sel !== 'custom') {
            const i = Number(sel);
            q = { ...tbs[i], points: 0 };
            G.usedTb.add(i);
          } else {
            const t = text.value.trim();
            if (!t) {
              err.textContent = '결정 문제를 입력해 주세요.';
              text.focus();
              return;
            }
            if (!ans) {
              err.textContent = '정답(O 또는 X)을 골라 주세요.';
              return;
            }
            const sec = Math.max(5, Math.min(120, Math.round(Number(time.value) || 15)));
            q = { text: t, answer: ans, points: 0, time: sec, exp: '' };
          }
          close();
          startTie(tie, q);
        },
      }, '⚔ 결정전 시작')));
  back.append(box);
  document.body.append(back);
}

function startTie(tie, q) {
  G.sub = { mode: 'tie', i: 0, list: [q], ids: tie.ids, names: tie.names, rank: tie.rank };
  G.tieSkip = false;
  G.reveal = null;
  G.podium = [];
  view.teleportMe(0, -11.4, 0, 0);
  // 동점자는 출발선 바로 뒤 가운데, 나머지는 그 뒤에서 구경
  const duel = tie.ids.map((id) => G.byId.get(id)).filter((P) => P && P.online);
  duel.forEach((P, k) => tpPlayer(P, (k - (duel.length - 1) / 2) * 2.4, 10.2));
  let k = 0;
  for (const P of G.players.values()) {
    if (tie.ids.includes(P.id) || !P.online) continue;
    const s = spawnPos(10 + k++);
    tpPlayer(P, s.x, s.z + 1.2);
  }
  setPhase('intro', 3500);
}

function endTieRound() {
  G.sub = null;
  G.reveal = null;
  startFinal();
}

// ── 시상식 ─────────────────────────────────────────────
/** 최종 순위 발표: 1~3등(0점 제외)은 시상대 위로, 나머지는 시상대를 둘러싸고 서게 한다 */
function placeCeremony() {
  const ranked = rankedStudents(rosterList());
  G.podium = ranked.filter((p) => p.score > 0).slice(0, 3).map((p) => p.id);
  if (!G.podium.length) return;
  G.podium.forEach((id, i) => sendPodiumTp(G.byId.get(id), i));
  let k = 0;
  for (const P of G.players.values()) {
    if (G.podium.includes(P.id)) continue;
    const pos = audiencePos(k++);
    Object.assign(P, { x: pos.x, z: pos.z, y: 0, ry: pos.ry });
    if (P.cid) net.send(P.cid, { t: 'tp', x: r2(pos.x), z: r2(pos.z), ry: r2(pos.ry) });
  }
}

/** 교사 화면의 최종 시상식 연출 (선생님 캐릭터는 시상대 옆에서 박수) */
function beginCeremony() {
  if (G.podium.length) {
    view.setPinned(null);
    view.fly = false;
    $('#btn-fly').classList.remove('on');
    view.teleportMe(5.8, WORLD.podiumZ + 0.6, 0, -0.5);
    sound.applause(4);
  }
  view.ceremony(G.podium, { final: true });
}

function sendPodiumTp(P, i) {
  if (!P) return;
  const slot = PODIUM.find((s) => s.rank === i + 1);
  Object.assign(P, { x: slot.x, z: WORLD.podiumZ, y: slot.h, ry: 0 });
  if (P.cid) net.send(P.cid, { t: 'tp', x: slot.x, z: WORLD.podiumZ, y: slot.h, ry: 0, pin: true });
}

function audiencePos(k) {
  let row = 0;
  let idx = k;
  let cap = 9;
  while (idx >= cap) {
    idx -= cap;
    row++;
    cap = 9 + row * 3;
  }
  const r = 6 + row * 1.9;
  // 가운데 앞자리부터 양옆으로 번갈아 채운다 (몇 명 없어도 시상대 정면에 모이게)
  const mid = (cap - 1) / 2;
  const order = [...Array(cap).keys()].sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid) || p - q);
  const a = -1.15 + (2.3 * (order[idx] + 0.5)) / cap;
  const x = Math.sin(a) * r;
  const z = WORLD.podiumZ + Math.cos(a) * r;
  return { x, z, ry: Math.atan2(-x, WORLD.podiumZ - z) };
}

function spawnPos(k) {
  const col = k % 10;
  const row = Math.floor(k / 10) % 5;
  return { x: -11.25 + col * 2.5 + (Math.random() - 0.5) * 0.4, z: 11 + row * 1.5 + (Math.random() - 0.5) * 0.3 };
}

function tpPlayer(P, x, z, ry = Math.PI) {
  Object.assign(P, { x, z, y: 0, ry });
  if (P.cid) net.send(P.cid, { t: 'tp', x: r2(x), z: r2(z), ry: r2(ry), face: true });
}

function gatherPlayers() {
  const list = [...G.players.values()].filter((P) => P.online).sort(() => Math.random() - 0.5);
  list.forEach((P, k) => {
    const s = spawnPos(k);
    tpPlayer(P, s.x, s.z);
  });
}

function playAgain() {
  if (!confirm('점수를 모두 0으로 되돌리고 같은 문제로 다시 할까요?')) return;
  $('#results').classList.add('hidden');
  for (const P of G.players.values()) {
    P.score = 0;
    P.correct = 0;
    P.tb = 0;
    P.answers = [];
  }
  G.history = [];
  G.qi = -1;
  G.podium = [];
  G.reveal = null;
  G.sub = null;
  G.tieSkip = false;
  G.usedTb = new Set();
  view.endCeremony();
  view.teleportMe(0, -11.4, 0, 0);
  gatherPlayers();
  rosterDirty = true;
  setPhase('lobby');
}

function togglePause() {
  if (!['intro', 'question'].includes(G.phase)) return;
  const now = performance.now();
  if (!G.paused) {
    G.paused = true;
    G.pausedRemain = Math.max(0, G.endsAt - now);
    G.endsAt = 0;
  } else {
    G.paused = false;
    G.endsAt = now + G.pausedRemain;
    G.pausedRemain = 0;
  }
  broadcastPhase();
  updateHud();
}

function addTime() {
  if (G.phase !== 'question') return;
  if (G.paused) G.pausedRemain += 5000;
  else G.endsAt += 5000;
  broadcastPhase();
  toast('⏱ +5초', 1200);
}

function endGame() {
  if (!confirm('게임 방을 닫을까요?\n학생들의 연결이 끊어지고, 진행 기록(이어하기)도 지워져요.\n결과가 필요하면 먼저 "결과표 → 결과 저장"을 눌러 주세요.')) return;
  net.broadcast({ t: 'end' });
  G.ended = true;
  storageDel(SESSION_KEY);
  G.players.clear();
  setTimeout(async () => {
    await net.destroy();
    location.href = 'teacher.html?quiz=' + encodeURIComponent(quiz.id);
  }, 400);
}

// ── 교사 화면 연출 ─────────────────────────────────────
function enterLocal(ph) {
  const q = curQ();
  const sub = G.sub;
  switch (ph) {
    case 'lobby':
      view.clearResults();
      view.endCeremony();
      hideMsg(els.msg);
      sound.setMusicMode('calm');
      break;
    case 'intro':
      view.endCeremony();
      view.clearResults();
      if (sub && sub.mode === 'practice') showMsg(els.msg, `🎯 연습 문제 ${sub.i + 1}`, `점수 없이 연습해요 · ⏱ ${q.time}초`, 'gold', 2600);
      else if (sub && sub.mode === 'tie') showMsg(els.msg, '⚔ 동점 결정전', `공동 ${sub.rank}위: ${sub.names.join(' vs ')}`, 'gold', 3000);
      else showMsg(els.msg, `문제 ${G.qi + 1}`, `★ ${q.points}점 · ⏱ ${q.time}초`, 'gold', 2600);
      sound.count();
      sound.setMusicMode('calm');
      break;
    case 'question':
      hideMsg(els.msg);
      sound.go();
      lastTickSec = -1;
      sound.setMusicMode('tense');
      break;
    case 'judging':
      showMsg(els.msg, '그만! ✋', '정답을 확인하는 중...', 'gold', 1800);
      sound.drumroll(1.6);
      sound.setMusicMode('calm');
      break;
    case 'reveal': {
      const r = G.reveal;
      view.showResults(r.res, r.ans);
      const total = r.stats.O + r.stats.X + r.stats.N;
      if (sub && sub.mode === 'tie') {
        const w = sub.winners || [];
        const sub2 = !w.length ? '모두 틀렸어요 — 아직 동점이에요' : w.length === sub.ids.length ? '모두 맞혔어요 — 아직 동점이에요' : `${w.join(', ')} 정답! 순위가 앞으로 가요`;
        showMsg(els.msg, `정답은 ${r.ans}!`, sub2, 'gold', 4000);
      } else {
        showMsg(els.msg, `정답은 ${r.ans}!`, `정답자 ${r.stats.correct}명 / ${total}명`, r.ans === 'O' ? 'info' : 'bad', 3500);
      }
      if (r.stats.correct) sound.correct();
      sound.bell();
      break;
    }
    case 'ranking':
      view.clearResults();
      hideMsg(els.msg);
      sound.pop();
      break;
    case 'final':
      hideMsg(els.msg);
      beginCeremony();
      sound.fanfare();
      break;
    default:
      break;
  }
}

// ── HUD ─────────────────────────────────────────────────
function setupHud() {
  $('#title-chip').textContent = quiz.title;
  $('#code-chip').textContent = G.code;
  $('#join-code').textContent = G.code;
  $('#join-url').textContent = G.joinUrl;
  const qc = qrCanvas(G.joinUrl, 6);
  const qr = $('#qr');
  qr.width = qc.width;
  qr.height = qc.height;
  qr.getContext('2d').drawImage(qc, 0, 0);
  if (/^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname) && !PUBLIC_URL) {
    toast('지금 주소는 이 컴퓨터(또는 같은 와이파이)에서만 열려요. 학생 기기에서 열리지 않으면 Vercel 등에 배포한 주소를 쓰세요.', 7000, 'warn');
  }

  $('#copy-link').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(G.joinUrl);
      toast('링크를 복사했어요 📋', 1600, 'ok');
    } catch {
      prompt('아래 링크를 복사하세요', G.joinUrl);
    }
  });
  $('#btn-qr').addEventListener('click', () => $('#join-box').classList.toggle('hidden'));
  $('#players-toggle').addEventListener('click', (e) => {
    const p = $('#players');
    p.classList.toggle('collapsed');
    e.target.textContent = p.classList.contains('collapsed') ? '펼치기' : '접기';
  });
  const blurAfter = (fn) => (e) => {
    e.currentTarget.blur();
    fn();
  };
  $('#btn-next').addEventListener('click', blurAfter(next));
  $('#btn-practice').addEventListener('click', blurAfter(startPractice));
  $('#btn-tie').addEventListener('click', blurAfter(() => {
    const tie = findTopTie();
    if (tie) openTieDialog(tie);
  }));
  $('#btn-pause').addEventListener('click', blurAfter(togglePause));
  $('#btn-plus').addEventListener('click', blurAfter(addTime));
  $('#btn-rank').addEventListener('click', blurAfter(showRanking));
  $('#btn-end').addEventListener('click', blurAfter(endGame));
  $('#btn-results').addEventListener('click', blurAfter(showResultsPanel));
  $('#results-close').addEventListener('click', () => $('#results').classList.add('hidden'));
  $('#btn-csv').addEventListener('click', exportCsv);
  $('#btn-again').addEventListener('click', playAgain);
  $$('.cam').forEach((b) => b.addEventListener('click', blurAfter(() => setCam(b.dataset.cam))));
  $('#btn-fly').addEventListener('click', blurAfter(toggleFly));
  const sfx = $('#btn-sfx');
  const mus = $('#btn-music');
  const paint = () => {
    sfx.textContent = sound.enabled ? '🔊' : '🔇';
    mus.classList.toggle('on', sound.musicOn);
  };
  sfx.addEventListener('click', blurAfter(() => {
    sound.setEnabled(!sound.enabled);
    settings.sound = sound.enabled;
    if (sound.enabled && settings.music) sound.startMusic();
    storageSet('gb-host-settings', settings);
    paint();
  }));
  mus.addEventListener('click', blurAfter(() => {
    if (sound.musicOn) sound.stopMusic();
    else {
      if (!sound.enabled) sound.setEnabled(true);
      sound.startMusic();
    }
    settings.music = sound.musicOn;
    storageSet('gb-host-settings', settings);
    paint();
  }));
  paint();
  setCam('overview');
}

function setCam(mode) {
  view.controls.setMode(mode);
  $$('.cam').forEach((b) => b.classList.toggle('on', b.dataset.cam === mode));
}

function toggleFly() {
  view.fly = !view.fly;
  $('#btn-fly').classList.toggle('on', view.fly);
  toast(view.fly ? '🕊 날기 켬: 스페이스(점프) = 위로, 시프트 = 아래로' : '날기 끔', 1800);
}

function onKey(e) {
  if (tieDialogOpen) return;
  if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
  if (e.code === 'Enter' || e.code === 'NumpadEnter') {
    e.preventDefault();
    next();
  } else if (e.code === 'KeyP') togglePause();
  else if (e.code === 'KeyR') showRanking();
  else if (e.code === 'KeyF') toggleFly();
  else if (e.code === 'KeyC') {
    const modes = ['follow', 'overview', 'screen'];
    setCam(modes[(modes.indexOf(view.controls.mode) + 1) % modes.length]);
  } else {
    const m = /^Digit([1-6])$/.exec(e.code);
    if (m) {
      const em = EMOTES[Number(m[1]) - 1];
      view.emote(0, em);
      net.broadcast({ t: 'e', id: 0, e: em });
    }
  }
}

function phaseLabel() {
  const ph = G.phase;
  const sub = G.sub;
  if (sub && ['intro', 'question', 'judging', 'reveal'].includes(ph)) {
    const name = sub.mode === 'practice' ? `🎯 연습 ${sub.i + 1}/${sub.list.length}` : `⚔ 결정전(공동 ${sub.rank}위)`;
    return `${name} · ${{ intro: '준비', question: '진행 중', judging: '채점 중', reveal: '정답 공개' }[ph]}`;
  }
  return {
    lobby: '참가자를 기다리는 중',
    intro: `문제 ${G.qi + 1} 준비`,
    question: `문제 ${G.qi + 1} / ${qs.length} 진행 중`,
    judging: '채점 중...',
    reveal: '정답 공개',
    ranking: mainLast() ? '모든 문제 끝!' : '중간 순위',
    final: '🏆 최종 결과',
  }[ph] || '';
}

function updateHud() {
  const ph = G.phase;
  const sub = G.sub;
  $('#phase-label').textContent = phaseLabel();
  const nb = $('#btn-next');
  nb.classList.toggle('hidden', ph === 'final');
  nb.disabled = ph === 'judging';
  let revealLabel = mainLast() ? '🏆 최종 결과 발표' : '▶ 다음 문제';
  if (sub && sub.mode === 'practice') revealLabel = sub.i >= sub.list.length - 1 ? '✅ 연습 끝내기' : '▶ 다음 연습 문제';
  if (sub && sub.mode === 'tie') revealLabel = '🏆 최종 결과 발표';
  nb.textContent = {
    lobby: '▶ 게임 시작',
    intro: '⏩ 바로 문제 보이기',
    question: '⏹ 지금 마감하기',
    judging: '채점 중...',
    reveal: revealLabel,
    ranking: mainLast() ? '🏆 최종 결과 발표' : '▶ 다음 문제',
  }[ph] || '다음';
  const pausable = ph === 'intro' || ph === 'question';
  $('#btn-practice').classList.toggle('hidden', ph !== 'lobby');
  $('#btn-pause').classList.toggle('hidden', !pausable);
  $('#btn-pause').textContent = G.paused ? '▶ 계속' : '⏸ 멈춤';
  $('#btn-plus').classList.toggle('hidden', ph !== 'question');
  $('#btn-rank').classList.toggle('hidden', ph !== 'reveal' || !!sub);
  $('#btn-tie').classList.toggle('hidden', !(ph === 'final' && findTopTie()));
  $('#btn-results').classList.toggle('hidden', !(ph === 'final' || ph === 'ranking'));
  $('#live').classList.toggle('hidden', !(ph === 'question' || ph === 'judging'));
  $('#join-box').classList.toggle('hidden', ph !== 'lobby');
}

function updateLiveCounts() {
  if (!(G.phase === 'question' || G.phase === 'judging')) return;
  const c = { O: 0, X: 0, N: 0 };
  const tieIds = G.sub && G.sub.mode === 'tie' ? G.sub.ids : null;
  for (const P of G.players.values()) {
    if (!P.online || (tieIds && !tieIds.includes(P.id))) continue;
    c[zoneAt(P.x, P.z) || 'N']++;
  }
  $('#lc-o').textContent = c.O;
  $('#lc-x').textContent = c.X;
  $('#lc-n').textContent = c.N;
}

function updatePlayersPanel() {
  const ranked = rankedStudents(rosterList());
  const on = ranked.filter((p) => p.on).length;
  $('#pcount').textContent = on + (ranked.length > on ? ` (+${ranked.length - on} 끊김)` : '');
  $('#count-chip').textContent = on;
  const live = G.phase === 'question' || G.phase === 'judging';
  const tieIds = G.sub && G.sub.mode === 'tie' ? G.sub.ids : null;
  const list = $('#plist');
  list.textContent = '';
  for (const p of ranked) {
    const P = G.byId.get(p.id);
    let zoneEl = h('span', {});
    if (live && P && P.online && (!tieIds || tieIds.includes(p.id))) {
      const z = zoneAt(P.x, P.z);
      zoneEl = h('span', { class: 'z ' + (z || '') }, z || '–');
    }
    list.append(
      h('li', { class: p.on ? '' : 'off' },
        h('span', { class: 'r' }, p.score > 0 ? medal(p.rank) || p.rank : p.rank),
        h('span', { class: 'n', title: p.name }, (tieIds && tieIds.includes(p.id) ? '⚔ ' : '') + p.name + (p.on ? '' : ' 💤')),
        zoneEl,
        h('span', {}, String(p.score) + (p.tb ? `+${p.tb}` : '')),
        h('button', { class: 'kick', type: 'button', title: '내보내기', onclick: () => P && kick(P) }, '✖')),
    );
  }
  if (!ranked.length) list.append(h('li', { style: { display: 'block', textAlign: 'center', color: '#9ca3af' } }, 'QR 코드로 학생들이 들어와요'));
}

function frame(dt, now) {
  updateQBanner(els.qb, hostState, now);
  if (G.phase === 'question' && !G.paused && G.endsAt) {
    const sec = Math.ceil((G.endsAt - now) / 1000);
    if (sec !== lastTickSec && sec <= 5 && sec > 0) sound.tick(true);
    lastTickSec = sec;
  }
}

// ── 결과 ────────────────────────────────────────────────
function showResultsPanel() {
  const body = $('#results-body');
  body.textContent = '';
  for (const p of rankedStudents(rosterList())) {
    body.append(h('tr', {},
      h('td', {}, `${medal(p.rank)} ${p.rank}`),
      h('td', {}, p.name + (p.tb ? ` (결정전 ${p.tb}승)` : '')),
      h('td', { class: 'num' }, String(p.score)),
      h('td', { class: 'num' }, `${p.c} / ${qs.length}`)));
  }
  $('#results').classList.remove('hidden');
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exportCsv() {
  const ranked = rankedStudents(rosterList());
  const hasTb = ranked.some((p) => p.tb);
  const head = ['순위', '닉네임', '점수', '맞힌 문제 수', ...(hasTb ? ['동점 결정전'] : []), ...qs.map((q, i) => `${i + 1}번`)];
  const rows = ranked.map((p) => {
    const P = G.byId.get(p.id);
    return [p.rank, p.name, p.score, p.c, ...(hasTb ? [p.tb || 0] : []), ...qs.map((q, i) => {
      const a = P?.answers?.[i];
      if (a == null) return '';
      if (a === '-') return '미선택';
      return a + (a === q.answer ? '(정답)' : '(오답)');
    })];
  });
  const lead = hasTb ? ['', '', '', '', ''] : ['', '', '', ''];
  const label = (t) => ['', t, ...lead.slice(2)];
  const ansRow = [...label('정답'), ...qs.map((q) => q.answer)];
  const rateRow = [...label('정답률'), ...qs.map((q, i) => {
    const hst = G.history[i];
    const tot = hst ? hst.O + hst.X + hst.N : 0;
    return tot ? Math.round((hst.correct / tot) * 100) + '%' : '';
  })];
  const qRow = [...label('문제'), ...qs.map((q) => q.text)];
  const csv = [head, ...rows, lead, ansRow, rateRow, qRow].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const safeTitle = quiz.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
  downloadText(`골든벨결과_${safeTitle}_${nowStamp()}.csv`, '﻿' + csv, 'text/csv;charset=utf-8');
}

// 게임 진행 화면도 선생님 비밀번호를 맞혀야 열린다 (문제 화면에서 넘어오면 같은 탭이라 다시 묻지 않음)
requireTeacher().then(init);
window.__gb = { G, get view() { return view; }, next, startPractice, findTopTie, startTie, get state() { return hostState; } };
