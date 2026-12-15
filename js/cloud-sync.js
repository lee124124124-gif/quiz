// 여러 PC에서 같은 문제 보기: 구글 계정으로 로그인하면 문제 세트와 선생님 비밀번호를 Firebase에 맞춘다.
// 편집은 늘 이 PC(localStorage)에서 하고, 이 모듈이 뒤에서 서버와 맞춘다. 그래서 인터넷이 끊겨도 계속 쓸 수 있다.
//
// 서버 구조 (본인 계정만 읽고 쓸 수 있음 - firebase-rules.json)
//   users/{uid}/quizzes/{문제세트 id} = "판번호|JSON"   (지운 것은 "판번호|" 로 표시를 남긴다)
//   users/{uid}/pw                    = 비밀번호 해시 기록 JSON
//
// 이 PC에는 세트마다 "마지막으로 서버와 같았던 판번호(r)와 내용(k)"을 적어 둔다.
//   내용이 k와 다르면 → 이 PC에서 고쳤다.  서버 판번호가 r과 다르면 → 다른 PC에서 고쳤다.
//   둘 다면 → 겹침. 서버 것을 쓰고, 이 PC에서 고친 것은 사본으로 따로 남긴다 (아무것도 버리지 않는다).
/* global firebase */
import { FIREBASE_URL, FIREBASE_AUTH } from './config.js';
import { uid, storageGet, storageSet, storageDel } from './util.js';
import { allQuizzes, getQuiz, putQuiz, removeQuiz, reviveQuiz, copyQuiz, contentKey, isBlank, isThrowaway } from './storage.js';
import { getPasswordRecord, setPasswordRecord } from './auth.js';

export const SYNC_ON = !!(FIREBASE_URL && FIREBASE_AUTH.apiKey);

const META = 'gb-sync-v1'; // { uid, items: { id: { r, k } | { local: true } }, pwDirty }

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(src));
    document.head.append(s);
  });
}

function split(v) {
  const i = typeof v === 'string' ? v.indexOf('|') : -1;
  return i > 0 ? { r: v.slice(0, i), j: v.slice(i + 1) } : null;
}

const SIGN_IN_ERRORS = {
  'auth/popup-blocked': '브라우저가 로그인 창을 막았어요. 주소창 오른쪽의 팝업 차단 표시를 눌러 허용해 주세요.',
  'auth/unauthorized-domain': `Firebase 콘솔의 "승인된 도메인"에 ${location.hostname} 을 추가해야 해요.`,
  'auth/operation-not-allowed': 'Firebase 콘솔에서 Google 로그인을 아직 켜지 않았어요.',
  'auth/configuration-not-found': 'Firebase 콘솔에서 Authentication(로그인)을 아직 시작하지 않았어요.',
  'auth/network-request-failed': '인터넷 연결이 불안정하거나 학교망이 구글 로그인을 막고 있어요.',
};
const SILENT = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'];

export class QuizSync {
  /**
   * @param {{flush:()=>void, changed:()=>void, state:(s:object)=>void, confirmUpload:(list:object[])=>boolean, note:(msg:string, kind?:string)=>void}} hooks
   *   flush: 편집 중인 내용을 먼저 저장, changed: 문제 목록이 바뀌었으니 다시 그리기
   */
  constructor(hooks) {
    this.h = hooks;
    this.user = null;
    this.remote = null; // Map id → { r, j }
    this.busy = new Set();
    this.online = false;
    this.error = '';
    this.phase = 'loading';
    this.waiters = [];
  }

  // ── 시작 / 로그인 ─────────────────────────────────────
  async init() {
    try {
      if (!window.firebase) await loadScript('vendor/firebase-app-compat.js');
      if (!window.firebase.database) await loadScript('vendor/firebase-database-compat.js');
      if (!window.firebase.auth) await loadScript('vendor/firebase-auth-compat.js');
    } catch {
      this.set('error', '인터넷에 연결되면 새로고침해 주세요.');
      return;
    }
    const fb = window.firebase;
    if (!fb.apps.length) fb.initializeApp({ ...FIREBASE_AUTH, databaseURL: FIREBASE_URL });
    this.auth = fb.auth();
    this.auth.languageCode = 'ko';
    this.db = fb.database();
    this.db.ref('.info/connected').on('value', (s) => {
      this.online = s.val() === true;
      if (this.online) this.merge();
      this.emit();
    });
    this.auth.onAuthStateChanged((u) => (u ? this.attach(u) : this.detach()));
  }

  /** 로그인 창. 반드시 버튼을 누른 순간에 불러야 브라우저가 창을 막지 않는다 */
  async signIn() {
    if (!this.auth) throw new Error('아직 준비 중이에요. 잠시 뒤 다시 눌러 주세요.');
    const provider = new window.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await this.auth.signInWithPopup(provider);
      return true;
    } catch (e) {
      if (SILENT.includes(e.code)) return false;
      throw new Error(SIGN_IN_ERRORS[e.code] || `로그인하지 못했어요. (${e.code || e.message})`);
    }
  }

  /** 로그아웃: 계정에 저장이 끝난 문제는 이 PC에서 지운다 (공용 PC에 정답이 남지 않게) */
  async signOut() {
    this.h.flush();
    this.merge();
    await this.settle(4000);
    const meta = this.meta();
    this.off();
    let kept = 0;
    for (const q of allQuizzes()) {
      const m = meta.items[q.id];
      if (m && m.k && m.k === contentKey(q)) removeQuiz(q.id);
      else if (!isThrowaway(q)) kept++;
    }
    storageDel(META);
    await this.auth.signOut();
    this.h.changed();
    return kept;
  }

  attach(user) {
    if (this.user && this.user.uid === user.uid) return;
    this.off();
    this.user = user;
    this.remote = null;
    this.error = '';
    this.pwSeen = false;
    this.phase = 'on';
    const meta = this.meta();
    this.fresh = meta.uid !== user.uid;
    if (this.fresh) this.saveMeta({ uid: user.uid, items: {}, pwDirty: false });
    const root = this.db.ref('users/' + user.uid);
    const failed = (e) => this.set('on', /permission/i.test(String(e.code || e.message)) ? 'Firebase 규칙을 새 내용으로 다시 게시해야 해요.' : '서버에서 문제를 불러오지 못했어요.');
    this.qRef = root.child('quizzes');
    this.pRef = root.child('pw');
    this.qRef.on('value', (s) => {
      const map = new Map();
      s.forEach((c) => {
        const v = split(c.val());
        if (v) map.set(c.key, v);
      });
      this.remote = map;
      this.merge();
    }, failed);
    this.pRef.on('value', (s) => this.onPassword(s.val()), () => {});
    this.emit();
  }

  off() {
    this.qRef?.off();
    this.pRef?.off();
    this.qRef = this.pRef = null;
    clearTimeout(this.timer);
    this.user = null;
    this.remote = null;
  }

  detach() {
    this.off();
    this.set('out');
  }

  // ── 문제 맞추기 ───────────────────────────────────────
  meta() {
    const m = storageGet(META, null);
    return m && m.items ? m : { uid: null, items: {}, pwDirty: false };
  }
  saveMeta(m) {
    storageSet(META, m);
  }

  /** 이 PC에서 뭔가 저장됐다 (잠깐 모았다가 올림) */
  touch() {
    if (!this.user) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.merge(), 700);
    this.emit();
  }

  merge() {
    if (!this.user || !this.remote) return;
    this.h.flush();
    const meta = this.meta();
    if (meta.uid !== this.user.uid) return; // 다른 탭에서 로그아웃하는 중
    const items = meta.items;
    const push = [];
    let changed = false;

    if (this.fresh) {
      this.fresh = false;
      // 계정에 이미 문제가 있으면, 손대지 않은 예시/빈 세트는 치운다
      // (첫 PC라면 예시도 함께 올려서, 어느 PC에서나 목록이 똑같게 한다)
      if ([...this.remote.values()].some((v) => v.j)) {
        for (const q of allQuizzes()) {
          if (isThrowaway(q) && !this.remote.has(q.id)) {
            removeQuiz(q.id);
            changed = true;
          }
        }
      }
      // 로그인하기 전부터 이 PC에 있던 문제는 물어보고 올린다 (공용 PC면 다른 선생님 것일 수 있다)
      const mine = allQuizzes().filter((q) => !this.remote.has(q.id) && !isThrowaway(q));
      if (mine.length && !this.h.confirmUpload(mine)) {
        for (const q of allQuizzes()) if (!this.remote.has(q.id)) items[q.id] = { local: true };
      }
    }

    for (const [id, rec] of this.remote) {
      if (this.busy.has(id)) continue;
      const m = items[id];
      const local = getQuiz(id);
      const lk = local ? contentKey(local) : null;
      const dirty = local && (!m || !m.k || m.k !== lk);
      if (!rec.j) {
        // 다른 PC에서 지움
        if (local && dirty) {
          items[id] = { r: rec.r }; // 지운 뒤에 이 PC에서 고쳤으면 살린다
          push.push(id);
        } else {
          if (local) {
            removeQuiz(id);
            changed = true;
          }
          items[id] = { r: rec.r };
        }
        continue;
      }
      if (!local && m && m.k && m.r === rec.r) {
        push.push(id); // 이 PC에서 지움
        continue;
      }
      const rq = reviveQuiz(rec.j, id);
      if (!rq) continue;
      const rk = contentKey(rq);
      if (local && lk === rk) {
        items[id] = { r: rec.r, k: lk };
      } else if (dirty && m && m.r === rec.r) {
        push.push(id); // 이 PC에서만 고침
      } else {
        if (dirty) {
          const copy = copyQuiz(local, `${local.title} (이 PC에서 고친 것)`);
          putQuiz(copy);
          push.push(copy.id);
          this.h.note(`"${rq.title}"을 다른 PC에서도 고쳐서, 이 PC에서 고친 것은 사본으로 남겼어요.`, 'warn');
        }
        putQuiz(rq);
        items[id] = { r: rec.r, k: rk };
        changed = true;
      }
    }
    for (const q of allQuizzes()) {
      if (this.remote.has(q.id) || this.busy.has(q.id) || push.includes(q.id)) continue;
      if (items[q.id]?.local || isBlank(q)) continue;
      push.push(q.id);
    }
    this.saveMeta(meta);
    if (changed) this.h.changed();
    push.forEach((id) => this.push(id));
    this.emit();
  }

  /** 세트 하나를 올린다(지웠으면 삭제 표시). 그 사이 서버 것이 바뀌었으면 올리지 않고 다시 맞춘다 */
  async push(id) {
    if (this.busy.has(id) || !this.qRef) return;
    this.busy.add(id);
    const ref = this.qRef.child(id);
    const base = this.meta().items[id]?.r ?? null;
    const q = getQuiz(id);
    const k = q ? contentKey(q) : null;
    const r = uid(10);
    let wait = 0;
    try {
      const res = await ref.transaction((cur) => ((split(cur)?.r ?? null) === base ? `${r}|${q ? JSON.stringify(q) : ''}` : undefined), undefined, false);
      if (res.committed && this.user) {
        const meta = this.meta();
        meta.items[id] = k ? { r, k } : { r };
        this.saveMeta(meta);
        this.error = '';
      } else wait = 400;
    } catch (e) {
      if (/permission/i.test(String(e.code || e.message))) {
        this.error = q && JSON.stringify(q).length > 600000 ? `"${q.title}"이 너무 커서 올리지 못했어요.` : 'Firebase 규칙을 새 내용으로 다시 게시해야 해요.';
        wait = 60000;
      } else wait = 4000; // 인터넷이 끊김 등
    }
    this.busy.delete(id);
    if (wait) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.merge(), wait);
    } else this.merge();
    this.emit();
  }

  /** 로그인할 때 "이 PC에만" 두기로 한 문제 */
  localOnly() {
    const items = this.meta().items;
    return this.user ? allQuizzes().filter((q) => items[q.id]?.local && !isThrowaway(q)) : [];
  }
  uploadLocalOnly() {
    const meta = this.meta();
    for (const id of Object.keys(meta.items)) if (meta.items[id].local) delete meta.items[id];
    this.saveMeta(meta);
    this.merge();
  }

  // ── 비밀번호 맞추기 ───────────────────────────────────
  onPassword(v) {
    const meta = this.meta();
    const mine = getPasswordRecord();
    let rec = null;
    try {
      rec = v ? JSON.parse(v) : null;
    } catch {
      /* 무시 */
    }
    if (rec && rec.salt && rec.hash && !meta.pwDirty) {
      if (!mine || mine.hash !== rec.hash) {
        setPasswordRecord(rec);
        this.h.note('이 PC의 선생님 비밀번호를 다른 PC에서 쓰던 것과 똑같이 맞췄어요 🔑', 'ok');
      }
    } else if (mine && (!rec || rec.hash !== mine.hash)) this.pushPassword();
    this.pwSeen = true;
    this.wake();
  }

  /** 이 PC에서 비밀번호를 바꿨다 */
  async pushPassword() {
    const rec = getPasswordRecord();
    if (!this.pRef || !rec) return;
    this.saveMeta({ ...this.meta(), pwDirty: true });
    try {
      await this.pRef.set(JSON.stringify(rec));
      if (this.user) this.saveMeta({ ...this.meta(), pwDirty: false });
    } catch {
      /* 다음에 연결될 때 다시 */
    }
  }

  /** 로그인 직후, 계정에 저장된 비밀번호를 받아올 때까지 잠깐 기다린다 */
  passwordReady(ms = 6000) {
    return this.until(() => this.pwSeen, ms);
  }

  // ── 상태 ──────────────────────────────────────────────
  pending() {
    if (!this.user) return 0;
    const items = this.meta().items;
    let n = this.busy.size;
    for (const q of allQuizzes()) {
      const m = items[q.id];
      if (this.busy.has(q.id) || m?.local || (!m && isBlank(q))) continue;
      if (!m || m.k !== contentKey(q)) n++;
    }
    return n;
  }

  /** 올리는 중인 것이 끝날 때까지 (최대 ms) */
  settle(ms) {
    if (!this.user || !this.online || !this.remote) return Promise.resolve();
    this.merge();
    return this.until(() => !this.pending(), ms);
  }

  until(ok, ms) {
    if (ok()) return Promise.resolve();
    return new Promise((resolve) => {
      const w = { ok, done: () => { clearTimeout(t); resolve(); } };
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((x) => x !== w);
        resolve();
      }, ms);
      this.waiters.push(w);
    });
  }
  wake() {
    this.waiters = this.waiters.filter((w) => {
      if (!w.ok()) return true;
      w.done();
      return false;
    });
  }

  set(phase, error = '') {
    this.phase = phase;
    this.error = error;
    this.emit();
  }
  emit() {
    this.wake();
    this.h.state({ phase: this.phase, user: this.user, loaded: !!this.remote, online: this.online, pending: this.pending(), error: this.error, localOnly: this.localOnly().length });
  }
}
