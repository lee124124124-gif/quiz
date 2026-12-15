// 선생님 화면(문제 만들기·게임 진행) 비밀번호 잠금.
//
// - 처음 비밀번호는 qwer1234. 이 비밀번호로 들어오면 바로 새 비밀번호를 정하는 창이 뜬다.
// - 비밀번호는 원문이 아니라 SHA-256(무작위 salt + 비밀번호)만 이 브라우저(localStorage)에 저장한다.
// - 한 번 맞게 입력하면 그 탭을 닫을 때까지(sessionStorage) 다시 묻지 않는다.
// 서버 없이 브라우저 안에서만 동작하는 잠금이라, 교실 PC를 학생이 잠깐 만지는 정도를 막는 용도다.
import { h, uid, storageGet, storageSet } from './util.js';

const DEFAULT_PW = 'qwer1234';
const KEY = 'gb-teacher-auth'; // { salt, hash, at }
const SESSION = 'gb-teacher-session';
const LOCK_KEY = 'gb-teacher-auth-lock'; // { fails, until }
const MAX_FAILS = 5;
const LOCK_MS = 30000;

// ── SHA-256 (crypto.subtle 은 https/localhost 에서만 되므로 직접 계산) ──
function sha256Bytes(bytes) {
  const rr = (v, n) => (v >>> n) | (v << (32 - n));
  const K = [];
  const H = [];
  const comp = {};
  for (let c = 2, n = 0; n < 64; c++) {
    if (comp[c]) continue;
    for (let i = c * c; i < 400; i += c) comp[i] = true;
    if (n < 8) H[n] = (Math.pow(c, 1 / 2) * 4294967296) | 0;
    K[n++] = (Math.pow(c, 1 / 3) * 4294967296) | 0;
  }
  const len = bytes.length;
  const total = Math.ceil((len + 9) / 64) * 64;
  const m = new Uint8Array(total);
  m.set(bytes);
  m[len] = 0x80;
  const bits = len * 8;
  m[total - 4] = (bits >>> 24) & 255;
  m[total - 3] = (bits >>> 16) & 255;
  m[total - 2] = (bits >>> 8) & 255;
  m[total - 1] = bits & 255;
  m[total - 5] = Math.floor(bits / 4294967296) & 255;
  const w = new Int32Array(64);
  const hh = H.slice();
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = (m[off + i * 4] << 24) | (m[off + i * 4 + 1] << 16) | (m[off + i * 4 + 2] << 8) | m[off + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, k] = hh;
    for (let i = 0; i < 64; i++) {
      const t1 = (k + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    hh[0] = (hh[0] + a) | 0;
    hh[1] = (hh[1] + b) | 0;
    hh[2] = (hh[2] + c) | 0;
    hh[3] = (hh[3] + d) | 0;
    hh[4] = (hh[4] + e) | 0;
    hh[5] = (hh[5] + f) | 0;
    hh[6] = (hh[6] + g) | 0;
    hh[7] = (hh[7] + k) | 0;
  }
  return hh.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}
export function sha256(text) {
  return sha256Bytes(new TextEncoder().encode(String(text)));
}

// ── 비밀번호 저장/확인 ─────────────────────────────────
export function isDefaultPassword() {
  const rec = storageGet(KEY, null);
  return !rec || !rec.hash;
}

export function checkPassword(pw) {
  const rec = storageGet(KEY, null);
  if (!rec || !rec.hash) return pw === DEFAULT_PW;
  return sha256(rec.salt + pw) === rec.hash;
}

function savePassword(pw) {
  const salt = uid(16);
  return storageSet(KEY, { salt, hash: sha256(salt + pw), at: Date.now() });
}

export function isUnlocked() {
  try {
    return sessionStorage.getItem(SESSION) === '1';
  } catch {
    return false;
  }
}
function unlock() {
  try {
    sessionStorage.setItem(SESSION, '1');
  } catch {
    /* 무시 */
  }
}
export function lockTeacher() {
  try {
    sessionStorage.removeItem(SESSION);
  } catch {
    /* 무시 */
  }
}

/** 새 비밀번호가 쓸 만한지. 문제가 있으면 안내 문구, 괜찮으면 '' */
function validateNew(pw, pw2) {
  if (pw.length < 4) return '새 비밀번호는 4글자 이상으로 정해 주세요.';
  if (pw.length > 40) return '새 비밀번호가 너무 길어요 (40글자까지).';
  if (/\s/.test(pw)) return '비밀번호에 띄어쓰기는 쓸 수 없어요.';
  if (pw === DEFAULT_PW) return '처음 비밀번호와 다른 비밀번호로 정해 주세요.';
  if (pw !== pw2) return '새 비밀번호 확인이 서로 달라요.';
  return '';
}

// ── 화면 ───────────────────────────────────────────────
function pwInput(placeholder, autocomplete) {
  const input = h('input', { type: 'password', placeholder, autocomplete, maxlength: 40, class: 'auth-input' });
  const eye = h('button', {
    type: 'button',
    class: 'auth-eye',
    title: '비밀번호 보기',
    onclick: () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      input.focus();
    },
  }, '👁');
  return { input, row: h('div', { class: 'auth-field' }, input, eye) };
}

function dialog({ title, sub, solid }) {
  const back = h('div', { class: 'modal-back auth-back' + (solid ? ' solid' : '') });
  const err = h('p', { class: 'auth-err', role: 'alert' });
  const body = h('div', { class: 'auth-body' });
  const foot = h('div', { class: 'auth-foot' });
  const box = h('form', { class: 'panel auth-box', onsubmit: (e) => e.preventDefault() },
    h('h3', {}, title), sub ? h('p', { class: 'auth-sub' }, sub) : '', body, err, foot);
  back.append(box);
  document.body.append(back);
  return {
    back, box, body, foot,
    error(msg) {
      err.textContent = msg;
      box.classList.remove('shake');
      void box.offsetWidth;
      if (msg) box.classList.add('shake');
    },
    close() {
      back.remove();
    },
  };
}

function lockedFor() {
  const st = storageGet(LOCK_KEY, null);
  return st && st.until > Date.now() ? st.until - Date.now() : 0;
}

/**
 * 비밀번호 입력 창.
 * @param {{solid?: boolean, cancelable?: boolean, onCancel?: () => void}} opt
 * @returns {Promise<boolean>} 맞으면 true, 취소하면 false
 */
export function askPassword(opt = {}) {
  return new Promise((resolve) => {
    const d = dialog({ title: '🔒 선생님 비밀번호', sub: '문제 만들기와 게임 진행은 선생님만 들어갈 수 있어요.', solid: opt.solid });
    const { input, row } = pwInput('비밀번호', 'current-password');
    const ok = h('button', { type: 'submit', class: 'btn primary' }, '들어가기');
    d.body.append(row, h('p', { class: 'auth-hint' }, '비밀번호를 잊었다면: 이 브라우저의 사이트 데이터를 지우면 처음 비밀번호로 돌아가지만, 저장된 문제 세트도 함께 지워져요. (문제는 미리 "백업 저장" 해 두세요)'));
    if (opt.cancelable) {
      d.foot.append(h('button', { type: 'button', class: 'btn small', onclick: () => { d.close(); resolve(false); } }, '취소'));
    } else if (opt.backHref) {
      d.foot.append(h('a', { class: 'btn small', href: opt.backHref }, '← 처음 화면'));
    }
    d.foot.append(ok);
    let timer = 0;
    const refreshLock = () => {
      const left = lockedFor();
      ok.disabled = left > 0;
      input.disabled = left > 0;
      if (left > 0) {
        d.error(`비밀번호를 여러 번 틀렸어요. ${Math.ceil(left / 1000)}초 뒤에 다시 입력할 수 있어요.`);
        clearTimeout(timer);
        timer = setTimeout(refreshLock, 1000);
      } else if (input.disabled === false && ok.dataset.wasLocked) {
        d.error('');
        delete ok.dataset.wasLocked;
        input.focus();
      }
      if (left > 0) ok.dataset.wasLocked = '1';
    };
    d.box.addEventListener('submit', () => {
      if (lockedFor()) return refreshLock();
      if (!input.value) {
        d.error('비밀번호를 입력해 주세요.');
        input.focus();
        return;
      }
      if (checkPassword(input.value)) {
        storageSet(LOCK_KEY, null);
        unlock();
        clearTimeout(timer);
        d.close();
        resolve(true);
        return;
      }
      const st = storageGet(LOCK_KEY, null) || { fails: 0, until: 0 };
      st.fails = (st.fails || 0) + 1;
      if (st.fails >= MAX_FAILS) {
        st.fails = 0;
        st.until = Date.now() + LOCK_MS;
      }
      storageSet(LOCK_KEY, st);
      input.value = '';
      input.focus();
      if (lockedFor()) refreshLock();
      else d.error(`비밀번호가 맞지 않아요. (${st.fails}/${MAX_FAILS})`);
    });
    refreshLock();
    setTimeout(() => input.focus(), 50);
  });
}

/**
 * 비밀번호 바꾸기 창.
 * @param {{first?: boolean}} opt first: 처음 비밀번호로 막 들어온 경우 (현재 비밀번호를 다시 묻지 않음)
 * @returns {Promise<boolean>} 바꿨으면 true
 */
export function changePasswordDialog(opt = {}) {
  return new Promise((resolve) => {
    const first = !!opt.first;
    const d = dialog({
      title: first ? '🔑 새 비밀번호를 정해 주세요' : '🔑 비밀번호 바꾸기',
      sub: first ? '처음 비밀번호로 들어오셨어요. 학생들이 들어오지 못하도록 선생님만 아는 비밀번호로 바꿔 주세요.' : '',
    });
    const cur = pwInput('지금 비밀번호', 'current-password');
    const n1 = pwInput('새 비밀번호 (4글자 이상)', 'new-password');
    const n2 = pwInput('새 비밀번호 한 번 더', 'new-password');
    if (!first) d.body.append(h('label', { class: 'auth-label' }, '지금 비밀번호'), cur.row);
    d.body.append(h('label', { class: 'auth-label' }, '새 비밀번호'), n1.row, h('label', { class: 'auth-label' }, '새 비밀번호 확인'), n2.row);
    d.foot.append(
      h('button', { type: 'button', class: 'btn small', onclick: () => { d.close(); resolve(false); } }, first ? '나중에 바꾸기' : '취소'),
      h('button', { type: 'submit', class: 'btn primary' }, '바꾸기'),
    );
    d.box.addEventListener('submit', () => {
      if (!first && !checkPassword(cur.input.value)) {
        d.error('지금 비밀번호가 맞지 않아요.');
        cur.input.value = '';
        cur.input.focus();
        return;
      }
      const msg = validateNew(n1.input.value, n2.input.value);
      if (msg) {
        d.error(msg);
        (n1.input.value.length < 4 || n1.input.value === DEFAULT_PW ? n1.input : n2.input).focus();
        return;
      }
      if (!savePassword(n1.input.value)) {
        d.error('브라우저 저장 공간에 저장하지 못했어요.');
        return;
      }
      d.close();
      resolve(true);
    });
    setTimeout(() => (first ? n1.input : cur.input).focus(), 50);
  });
}

/**
 * 선생님 페이지 맨 처음에 부른다. 이미 이 탭에서 비밀번호를 맞혔으면 바로 통과,
 * 아니면 화면을 가린 채 비밀번호를 묻는다.
 */
export async function requireTeacher() {
  if (isUnlocked()) return;
  document.body.classList.add('auth-locked');
  await askPassword({ solid: true, backHref: 'index.html' });
  document.body.classList.remove('auth-locked');
}

/** 아직 처음 비밀번호(qwer1234)라면 바로 바꾸는 창을 띄운다 */
export async function promptChangeIfDefault() {
  if (!isDefaultPassword()) return false;
  return changePasswordDialog({ first: true });
}
