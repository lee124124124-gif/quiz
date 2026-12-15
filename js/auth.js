// 선생님 화면(문제 만들기·게임 진행) 비밀번호 잠금.
//
// - 처음 비밀번호는 qwer1234. 이 비밀번호로 들어오면 바로 새 비밀번호를 정하는 창이 뜬다.
// - 비밀번호는 원문이 아니라 SHA-256(무작위 salt + 비밀번호)만 이 브라우저(localStorage)에 저장한다.
// - 한 번 맞게 입력하면 그 탭을 닫을 때까지(sessionStorage) 다시 묻지 않는다.
// 서버 없이 브라우저 안에서만 동작하는 잠금이라, 교실 PC를 학생이 잠깐 만지는 정도를 막는 용도다.
import { h, uid, storageGet, storageSet, hashText as sha256 } from './util.js';
import { FIREBASE_AUTH } from './config.js';

const DEFAULT_PW = 'qwer1234';
const KEY = 'gb-teacher-auth'; // { salt, hash, at }
const SESSION = 'gb-teacher-session';
const LOCK_KEY = 'gb-teacher-auth-lock'; // { fails, until }
const MAX_FAILS = 5;
const LOCK_MS = 30000;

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

/** 다른 PC와 비밀번호를 맞출 때(cloud-sync.js) 쓰는 저장 기록. 아직 처음 비밀번호면 null */
export function getPasswordRecord() {
  const rec = storageGet(KEY, null);
  return rec && rec.hash ? rec : null;
}
export function setPasswordRecord(rec) {
  return storageSet(KEY, { salt: String(rec.salt), hash: String(rec.hash), at: rec.at || Date.now() });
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
    if (isDefaultPassword()) d.body.append(h('p', { class: 'auth-hint first' }, '이 컴퓨터에서는 처음이에요. 처음 비밀번호로 들어가 주세요.' + (FIREBASE_AUTH.apiKey ? ' 다른 PC에서 바꾼 비밀번호는 들어간 뒤 구글 계정으로 로그인하면 똑같이 맞춰져요.' : '')));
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
 * @param {{first?: boolean, google?: () => Promise<boolean>}} opt
 *   first: 처음 비밀번호로 막 들어온 경우 (현재 비밀번호를 다시 묻지 않음)
 *   google: 구글 로그인을 하고, 계정에 쓰던 비밀번호가 있어서 맞췄으면 true
 * @returns {Promise<boolean>} 여기서 바꿨으면 true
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
    if (first && opt.google) {
      const g = h('button', { type: 'button', class: 'btn small blue', onclick: async () => {
        g.disabled = true;
        d.error('');
        try {
          if (await opt.google()) {
            d.close();
            resolve(false);
            return;
          }
        } catch (e) {
          d.error(e.message);
        }
        g.disabled = false;
      } }, '☁ 구글 계정으로 로그인');
      d.body.prepend(h('div', { class: 'auth-google' }, h('p', {}, '다른 PC에서 이미 쓰고 계셨다면 로그인만 하세요. 문제와 비밀번호가 그대로 맞춰져요.'), g));
    }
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
export async function promptChangeIfDefault(opt = {}) {
  if (!isDefaultPassword()) return false;
  return changePasswordDialog({ ...opt, first: true });
}
