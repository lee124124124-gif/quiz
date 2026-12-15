// 선생님 계정: 비밀번호 하나로 여러 PC를 잇는다.
// 화면에는 비밀번호 칸만 보이지만, 뒤에서는 이 사이트의 선생님 계정(주소는 고정)에 그 비밀번호로 로그인한다.
// 비밀번호가 맞는지는 Firebase 서버가 확인하고, 여러 번 틀리면 서버가 잠시 막는다.
/* global firebase */
import { FIREBASE_URL, FIREBASE_AUTH } from './config.js';
import { hashText, storageGet, storageSet, storageDel } from './util.js';

export const ACCOUNT_ON = !!(FIREBASE_URL && FIREBASE_AUTH.apiKey);
const EMAIL = `teacher@${FIREBASE_AUTH.projectId}.firebaseapp.com`;
const LINKED = 'gb-linked'; // 이 PC가 선생님 계정에 이어진 적이 있는지
const TIMEOUT = 9000;

// 입력한 글자 그대로가 아니라 해시를 비밀번호로 보낸다 (짧은 비밀번호·한글도 문제없게)
const secret = (pw) => hashText('goldenbell:' + pw);

export function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(src));
    document.head.append(s);
  });
}

let ready = null;
/** Firebase 로그인 준비. 로그인은 이 탭을 닫을 때까지만 유지한다 (비밀번호 잠금과 같은 기간) */
export function loadAuth() {
  if (!ready) {
    ready = (async () => {
      if (!window.firebase) await loadScript('vendor/firebase-app-compat.js');
      if (!window.firebase.auth) await loadScript('vendor/firebase-auth-compat.js');
      const fb = window.firebase;
      if (!fb.apps.length) fb.initializeApp({ ...FIREBASE_AUTH, databaseURL: FIREBASE_URL });
      const auth = fb.auth();
      await auth.setPersistence('session');
      return auth;
    })();
    ready.catch(() => (ready = null));
  }
  return ready;
}

export const isTeacher = (user) => !!user && user.email === EMAIL;
export const isLinked = () => storageGet(LINKED, false) === true;
export const unlink = () => storageDel(LINKED);

/**
 * 서버에 한 번 물어본다.
 * @returns {Promise<'ok'|'wrong'|'taken'|'busy'|'off'|'offline'>}
 *   wrong: 비밀번호가 다르거나 아직 계정이 없음, taken: 이미 다른 비밀번호로 만든 계정이 있음,
 *   busy: 너무 많이 틀려서 서버가 잠시 막음, off: 콘솔에서 기능을 켜지 않음, offline: 인터넷 안 됨
 */
async function ask(fn) {
  if (!ACCOUNT_ON) return 'off';
  let timer;
  try {
    await Promise.race([
      loadAuth().then(fn),
      new Promise((_, no) => (timer = setTimeout(() => no({ code: 'timeout' }), TIMEOUT))),
    ]);
    storageSet(LINKED, true);
    return 'ok';
  } catch (e) {
    const c = String(e.code || '');
    if (/invalid-credential|invalid-login|wrong-password|user-not-found/.test(c)) return 'wrong';
    if (c.includes('email-already-in-use')) return 'taken';
    if (c.includes('too-many-requests')) return 'busy';
    if (/operation-not-allowed|configuration-not-found|admin-restricted/.test(c)) return 'off';
    return 'offline';
  } finally {
    clearTimeout(timer);
  }
}

export const signIn = (pw) => ask((a) => a.signInWithEmailAndPassword(EMAIL, secret(pw)));
const create = (pw) => ask((a) => a.createUserWithEmailAndPassword(EMAIL, secret(pw)));

/** 이 비밀번호의 계정이 있으면 들어가고, 선생님 계정이 아직 없으면 이 비밀번호로 만든다 */
export async function enter(pw) {
  const r = await signIn(pw);
  return r === 'wrong' ? create(pw) : r;
}

/** 계정 비밀번호 바꾸기. 최근에 확인한 로그인이 필요해서 지금 비밀번호로 한 번 더 들어간 뒤 바꾼다 */
export async function changeSecret(oldPw, newPw) {
  const r = await signIn(oldPw);
  if (r !== 'ok') return r;
  return ask((a) => a.currentUser.updatePassword(secret(newPw)));
}

export async function signOutAccount() {
  const a = await loadAuth();
  await a.signOut();
}
