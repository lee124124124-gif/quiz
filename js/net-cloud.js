// 통신 계층 (Firebase Realtime Database 중계).
// 학교 와이파이처럼 기기끼리 직접 연결(P2P)이 막힌 곳에서도 되도록, 모든 메시지를 Firebase를 거쳐 주고받는다.
// 일반 웹사이트와 같은 HTTPS(443) 통로를 쓰고, WebSocket이 막히면 SDK가 알아서 일반 요청(롱폴링)으로 바꾼다.
// net.js 의 P2P 버전과 같은 모양(HostNet / ClientNet)이라 host.js, play.js 는 어느 쪽인지 몰라도 된다.
//
// 저장 구조 (방이 끝나면 통째로 지워진다). 값은 모두 문자열이다.
//   rooms/{방코드}/h              선생님 화면이 방을 열 때마다 새로 만드는 번호(sid). 없으면 방이 없는 것
//   rooms/{방코드}/s              가장 최근 위치 모음  "번호|JSON"  (덮어쓰기)
//   rooms/{방코드}/b/{0..31}      선생님 → 모두  "번호|JSON 배열"  (32칸을 돌려 가며 덮어쓰기)
//   rooms/{방코드}/d/{cid}/{키}   선생님 → 학생 한 명 (받으면 학생이 지움)
//   rooms/{방코드}/u/{cid}/j      학생이 들어옴 (들어간 방의 sid)
//   rooms/{방코드}/u/{cid}/m      학생의 최근 위치  "번호|JSON"  (덮어쓰기)
//   rooms/{방코드}/u/{cid}/q/{키} 학생 → 선생님 나머지 메시지 (받으면 선생님이 지움)
/* global firebase */
import { FIREBASE_URL } from './config.js';
import { randomCode, uid } from './util.js';

const RING = 32;
const URL_OK = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(firebaseio\.com|firebasedatabase\.app)$/i;
const URL_LOCAL = /^http:\/\/localhost:\d+\/?\?ns=[a-z0-9-]+$/i; // 개발용 로컬 서버

function fail(type, message) {
  const e = new Error(message);
  e.type = type;
  return e;
}

const loading = new Map();
function loadScript(src) {
  if (!loading.has(src)) {
    loading.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => {
        loading.delete(src);
        reject(fail('load', `${src} 파일을 불러오지 못했어요`));
      };
      document.head.append(s);
    }));
  }
  return loading.get(src);
}

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const url = String(FIREBASE_URL || '').trim().replace(/\/+$/, '');
      if (!URL_OK.test(url) && !URL_LOCAL.test(url)) throw fail('config', 'js/config.js 의 FIREBASE_URL 주소가 올바르지 않아요');
      // 비밀번호 확인(account.js)이 먼저 불러 놓았으면 그대로 쓴다
      if (!window.firebase) await loadScript('vendor/firebase-app-compat.js');
      if (!window.firebase.database) await loadScript('vendor/firebase-database-compat.js');
      const fb = window.firebase;
      const app = fb.apps.length ? fb.app() : fb.initializeApp({ databaseURL: url });
      return app.database();
    })();
    dbPromise.catch(() => (dbPromise = null));
  }
  return dbPromise;
}

const isDenied = (e) => /permission.denied/i.test(String((e && (e.code || e.message)) || e));
const DENIED_MSG = 'Firebase 규칙이 아직 적용되지 않았어요 (firebase-rules.json 내용을 콘솔의 "규칙" 탭에 붙여 넣고 게시해 주세요)';
const quiet = () => {};

/** "번호|내용" → [번호, 내용] */
function split(v) {
  if (typeof v !== 'string') return null;
  const i = v.indexOf('|');
  const n = i > 0 ? Number(v.slice(0, i)) : NaN;
  return Number.isFinite(n) ? [n, v.slice(i + 1)] : null;
}

// 이 시간 안에 안 붙으면 다시 시도한다. 방화벽이 WebSocket을 응답 없이 막는 경우, SDK는 첫 시도가 실패한 것을
// 기억해 두었다가 다음 시도부터 일반 요청(롱폴링)으로 연결하므로, 빨리 다시 시도할수록 빨리 우회한다.
const SLOW_MS = 6000;

/** 끊긴 채로 오래 있으면 SDK의 재시도 간격(최대 5분)을 기다리지 않고 바로 다시 붙인다 */
function kick(db) {
  db.goOffline();
  db.goOnline();
}

export class CloudHostNet {
  constructor(handlers) {
    this.h = handlers;
    this.conns = new Map(); // cid → { ref }
    this.db = null;
    this.room = null;
    this.code = null;
    this.sid = null;
    this.online = false;
    this.claiming = false;
    this.destroyed = false;
    this.seq = 0;
    this.snapSeq = 0;
    this.queue = [];
    this.flushTimer = 0;
  }

  async start(preferred) {
    this.db = await openDb();
    await this.waitOnline(30000);
    let code = preferred || randomCode();
    for (let tries = 1; tries <= 10; tries++) {
      if (await this.claim(code)) {
        this.code = code;
        this.watch();
        this.h.onStatus?.('online');
        return code;
      }
      // 새로고침 직후에는 이전 화면의 방이 아직 남아 있을 수 있으니 같은 코드로 몇 번 더 시도
      if (preferred && code === preferred && tries < 5) await new Promise((r) => setTimeout(r, 2000));
      else code = randomCode();
    }
    throw fail('room', '빈 방 코드를 찾지 못했어요');
  }

  waitOnline(ms) {
    return new Promise((resolve, reject) => {
      const ref = this.db.ref('.info/connected');
      const retry = setInterval(() => kick(this.db), SLOW_MS);
      const done = (err) => {
        clearTimeout(timer);
        clearInterval(retry);
        ref.off('value', cb);
        if (err) reject(err);
        else resolve();
      };
      const timer = setTimeout(() => done(fail('network', 'Firebase 서버에 연결하지 못했어요')), ms);
      const cb = (s) => {
        if (s.val() === true) setTimeout(done, 0);
      };
      ref.on('value', cb);
    });
  }

  /** 빈 방이면 차지한다. 이미 누가 쓰고 있으면 false */
  async claim(code) {
    const room = this.db.ref('rooms/' + code);
    const sid = uid(12);
    let res;
    try {
      res = await room.child('h').transaction((cur) => (cur === null ? sid : undefined), undefined, false);
    } catch (e) {
      throw isDenied(e) ? fail('rules', DENIED_MSG) : fail('network', String(e.message || e));
    }
    if (!res.committed) return false;
    // 선생님 화면이 닫히거나 끊기면 서버가 방을 통째로 지운다
    await room.onDisconnect().remove();
    await room.set({ h: sid });
    this.room = room;
    this.sid = sid;
    return true;
  }

  watch() {
    this.online = true;
    this.listenRoom();
    let since = 0;
    this.db.ref('.info/connected').on('value', (s) => {
      if (this.destroyed) return;
      if (s.val() === true) {
        since = 0;
        // 다시 여는 도중에 또 끊겼다 붙었으면, 끝난 뒤 한 번 더 연다 (끊김 예약이 사라졌을 수 있으므로)
        if (this.claiming) this.again = true;
        else if (!this.online) this.reopen();
      } else if (this.online) {
        since = Date.now();
        this.online = false;
        this.h.onStatus?.('reconnecting');
      }
    });
    this.watchdog = setInterval(() => {
      if (!this.online && since && Date.now() - since > SLOW_MS) {
        since = Date.now();
        kick(this.db);
      }
    }, 2000);
  }

  listenRoom() {
    const sid = this.sid;
    const u = this.room.child('u');
    this.uRef = u;
    u.on('child_added', (s) => {
      const j = s.child('j').val();
      if (j === sid) this.accept(s.key);
      else s.ref.remove().catch(quiet); // 예전 방에 남아 있던 흔적
    }, quiet);
    u.on('child_removed', (s) => this.forget(s.key), quiet);
    // 늦게 처리된 "이전 연결 끊김"이 새로 연 방을 지워 버리면 다시 연다
    this.hRef = this.room.child('h');
    this.hRef.on('value', (s) => {
      if (this.online && !this.claiming && s.val() !== sid && this.sid === sid) this.reopen();
    }, quiet);
  }

  unlistenRoom() {
    this.uRef?.off();
    this.hRef?.off();
    for (const cid of [...this.conns.keys()]) this.forget(cid);
  }

  /** 인터넷이 끊겼다 돌아옴: 같은 코드로 방을 새로 연다. 학생들은 새 sid를 보고 자동으로 다시 들어온다 */
  async reopen() {
    if (this.claiming || this.destroyed) return;
    this.claiming = true;
    try {
      this.unlistenRoom();
      this.sid = uid(12);
      this.queue = [];
      await this.room.onDisconnect().remove();
      await this.room.set({ h: this.sid });
      this.online = true;
      this.listenRoom();
      this.h.onStatus?.('online');
    } catch (e) {
      this.online = false;
      this.again = true;
      this.h.onStatus?.('error:' + (isDenied(e) ? 'rules' : 'network'));
    } finally {
      this.claiming = false;
      if (this.again) {
        this.again = false;
        setTimeout(() => this.reopen(), 2000);
      }
    }
  }

  accept(cid) {
    if (this.conns.has(cid)) return;
    const ref = this.room.child('u/' + cid);
    this.conns.set(cid, { ref });
    // 이 번호(seq) 다음 방송부터 받으라고 알려 준다
    this.flush();
    this.room.child('d/' + cid).push(JSON.stringify({ _: 'ok', n: this.seq })).catch(quiet);
    this.h.onOpen?.(cid);
    ref.child('m').on('value', (s) => {
      const p = split(s.val());
      if (p) this.deliver(cid, p[1]);
    }, quiet);
    ref.child('q').on('child_added', (s) => {
      const v = s.val();
      s.ref.remove().catch(quiet);
      this.deliver(cid, v);
    }, quiet);
  }

  deliver(cid, json) {
    if (!this.conns.has(cid)) return;
    try {
      this.h.onMessage?.(cid, JSON.parse(json));
    } catch (e) {
      console.warn('bad message', e);
    }
  }

  forget(cid) {
    const c = this.conns.get(cid);
    if (!c) return;
    c.ref.child('m').off();
    c.ref.child('q').off();
    this.conns.delete(cid);
    this.h.onClose?.(cid);
  }

  alive(cid) {
    return this.online && this.conns.has(cid);
  }

  send(cid, msg) {
    if (!this.online || !this.conns.has(cid)) return false;
    // 앞서 쌓아 둔 방송이 있으면 먼저 내보내서 순서를 지킨다
    this.flush();
    this.room.child('d/' + cid).push(JSON.stringify(msg)).catch(quiet);
    return true;
  }

  broadcast(msg, except) {
    if (!this.online) return;
    if (msg.t === 's') {
      this.room.child('s').set(`${++this.snapSeq}|${JSON.stringify(msg.p)}`).catch(quiet);
      return;
    }
    this.queue.push(except ? { ...msg, x_: except } : msg);
    // 감정표현·팔 휘두르기는 여러 명 것을 모아 한 번에 보내 사용량을 줄인다
    if (msg.t === 'a' || msg.t === 'e') {
      if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 120);
    } else this.flush();
  }

  flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = 0;
    if (!this.queue.length || !this.online) return;
    const n = ++this.seq;
    this.room.child('b/' + (n % RING)).set(`${n}|${JSON.stringify(this.queue)}`).catch(quiet);
    this.queue = [];
  }

  drop(cid) {
    if (!this.conns.has(cid)) return;
    this.room.child('u/' + cid).remove().catch(quiet);
    this.room.child('d/' + cid).remove().catch(quiet);
    this.forget(cid);
  }

  /** 방을 닫고 서버에 남은 자료를 지운다. 지워질 때까지(최대 4초) 기다릴 수 있게 Promise를 돌려준다 */
  destroy() {
    this.destroyed = true;
    clearInterval(this.watchdog);
    clearTimeout(this.flushTimer);
    this.uRef?.off();
    this.hRef?.off();
    const gone = this.room ? this.room.remove().catch(quiet) : Promise.resolve();
    return Promise.race([gone, new Promise((r) => setTimeout(r, 4000))]);
  }
}

export class CloudClientNet {
  constructor(code, handlers) {
    this.code = code;
    this.h = handlers;
    this.db = null;
    this.stopped = false;
    this.everConnected = false;
    this.online = false;
    this.hostSid = null;
    this.c = null; // 지금 연결 { cid, sid, u, d, open, lastN, offs }
    this.failCount = 0;
    this.moveSeq = 0;
    this.offlineSince = 0;
  }

  async connect() {
    this.stopped = false;
    this.h.onStatus?.('connecting');
    try {
      this.db = await openDb();
    } catch (e) {
      if (e.type === 'config') this.h.onStatus?.('fatal', e.message);
      else {
        this.h.onStatus?.('network');
        setTimeout(() => !this.stopped && this.connect(), 4000);
      }
      return;
    }
    if (this.stopped || this.room) return;
    this.room = this.db.ref('rooms/' + this.code);
    this.offlineSince = Date.now();
    this.db.ref('.info/connected').on('value', (s) => {
      if (this.stopped) return;
      this.online = s.val() === true;
      if (this.online) {
        this.offlineSince = 0;
        this.join();
      } else {
        if (!this.offlineSince) this.offlineSince = Date.now();
        this.close('reconnecting');
      }
    });
    // 선생님 방이 열려 있는지 계속 지켜본다 (열리면 바로 들어감)
    this.room.child('h').on('value', (s) => this.onHost(s.val()), (e) => {
      if (isDenied(e)) this.h.onStatus?.('fatal', DENIED_MSG);
    });
    this.watchdog = setInterval(() => {
      if (this.stopped || this.online || !this.offlineSince || Date.now() - this.offlineSince < SLOW_MS) return;
      this.offlineSince = Date.now();
      this.failCount++;
      // 첫 재시도는 우회 연결로 바뀌는 과정이라 조용히 하고, 그래도 안 되면 알린다
      if (this.everConnected) this.h.onStatus?.('reconnecting');
      else if (this.failCount > 1) this.h.onStatus?.('slow', this.failCount);
      kick(this.db);
    }, 2000);
  }

  onHost(sid) {
    if (this.stopped) return;
    this.hostSid = sid;
    clearTimeout(this.goneTimer);
    if (sid) {
      if (this.c && this.c.sid !== sid) this.close('reconnecting');
      this.join();
      return;
    }
    if (!this.everConnected) {
      this.h.onStatus?.('no-room', 1);
      return;
    }
    // 선생님 화면이 잠깐 끊긴 것일 수 있으니 조금 기다렸다가 알린다
    this.goneTimer = setTimeout(() => {
      if (this.stopped || this.hostSid) return;
      this.close(null);
      this.h.onStatus?.('host-missing');
    }, 3000);
  }

  join() {
    if (this.stopped || this.c || !this.online || !this.hostSid) return;
    const cid = this.room.child('u').push().key;
    const c = { cid, sid: this.hostSid, u: this.room.child('u/' + cid), d: this.room.child('d/' + cid), open: false, lastN: 0, offs: [] };
    this.c = c;
    const on = (ref, ev, fn) => {
      ref.on(ev, fn, quiet);
      c.offs.push(() => ref.off(ev, fn));
    };
    c.u.onDisconnect().remove().catch(quiet);
    c.d.onDisconnect().remove().catch(quiet);
    on(c.d, 'child_added', (s) => {
      const v = s.val();
      s.ref.remove().catch(quiet);
      if (this.c !== c) return;
      const m = this.parse(v);
      if (!m) return;
      if (m._ === 'ok') this.opened(c, m.n, on);
      else this.h.onMessage?.(m);
    });
    c.u.set({ j: c.sid }).catch((e) => {
      if (isDenied(e)) this.h.onStatus?.('fatal', DENIED_MSG);
    });
    // 선생님 화면이 대답하지 않으면 새로 다시 들어가 본다
    c.timer = setTimeout(() => {
      if (this.c !== c || c.open) return;
      this.failCount++;
      this.h.onStatus?.('slow', this.failCount);
      this.close(null);
      this.join();
    }, 12000);
  }

  opened(c, n, on) {
    clearTimeout(c.timer);
    c.open = true;
    c.lastN = n;
    this.everConnected = true;
    this.failCount = 0;
    on(this.room.child('b'), 'value', (s) => {
      if (this.c !== c) return;
      const items = [];
      s.forEach((x) => {
        const p = split(x.val());
        if (p && p[0] > c.lastN) items.push(p);
      });
      items.sort((a, b) => a[0] - b[0]);
      for (const [k, json] of items) {
        c.lastN = k;
        for (const m of this.parse(json) || []) if (m.x_ !== c.cid) this.h.onMessage?.(m);
      }
    });
    on(this.room.child('s'), 'value', (s) => {
      const p = split(s.val());
      const list = p && this.parse(p[1]);
      if (list && this.c === c) this.h.onMessage?.({ t: 's', p: list });
    });
    // 선생님이 내보냈거나 서버가 이 연결을 정리했을 때
    on(c.u.child('j'), 'value', (s) => {
      if (this.c === c && s.val() !== c.sid) {
        this.close('reconnecting');
        setTimeout(() => this.join(), 1000);
      }
    });
    this.h.onStatus?.('open');
    this.h.onOpen?.();
  }

  parse(json) {
    try {
      return JSON.parse(json);
    } catch (e) {
      console.warn('bad message', e);
      return null;
    }
  }

  close(status) {
    const c = this.c;
    if (!c) return;
    this.c = null;
    clearTimeout(c.timer);
    c.offs.forEach((f) => f());
    if (this.online) {
      c.u.remove().catch(quiet);
      c.d.remove().catch(quiet);
    }
    if (c.open) {
      this.h.onClose?.();
      if (status && !this.stopped) this.h.onStatus?.(status);
    }
  }

  /** 휴대폰에서 다른 앱을 갔다 왔을 때 등: 기다리지 말고 바로 다시 연결 */
  scheduleRetry(ms) {
    setTimeout(() => {
      if (this.stopped || !this.db || this.connected) return;
      if (this.online) this.join();
      else kick(this.db);
    }, ms);
  }

  get connected() {
    return !!(this.c && this.c.open && this.online);
  }

  send(msg) {
    if (!this.connected) return false;
    const { u } = this.c;
    // 위치와 "아직 있어요" 신호는 최신 것만 있으면 되므로 덮어쓴다.
    // (번호를 붙이는 이유: 내용이 똑같으면 Firebase가 선생님 화면에 알려 주지 않는다)
    if (msg.t === 'm' || msg.t === 'h') u.child('m').set(`${++this.moveSeq}|${JSON.stringify(msg)}`).catch(quiet);
    else u.child('q').push(JSON.stringify(msg)).catch(quiet);
    return true;
  }

  stop() {
    this.close(null);
    this.stopped = true;
    clearInterval(this.watchdog);
    clearTimeout(this.goneTimer);
    this.room?.child('h').off();
    // 동시 접속 자리(무료 100명)를 바로 비워 준다
    setTimeout(() => this.stopped && this.db?.goOffline(), 800);
  }
}
