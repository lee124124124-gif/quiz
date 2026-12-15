// 선생님 화면(문제 만들기·게임 진행) 비밀번호 잠금.
//
// - 처음 비밀번호는 qwer1234. 이 비밀번호로 들어오면 바로 새 비밀번호를 정하는 창이 뜬다.
// - 정한 비밀번호를 다른 PC에서 입력하면 같은 선생님 계정(account.js)으로 이어져 문제가 똑같이 나온다.
// - 이 PC에는 원문이 아니라 SHA-256(무작위 salt + 비밀번호)만 저장해서, 인터넷이 안 될 때도 확인할 수 있다.
// - 한 번 맞게 입력하면 그 탭을 닫을 때까지(sessionStorage) 다시 묻지 않는다.
import { h, uid, storageGet, storageSet, hashText as sha256 } from './util.js';
import { ACCOUNT_ON, signIn, enter, changeSecret, isLinked } from './account.js';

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

/** 이 PC의 비밀번호를 처음 상태로 (문제를 지우고 나갈 때) */
export function forgetPassword() {
  storageSet(KEY, null);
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
  if (pw.length < 6) return '새 비밀번호는 6글자 이상으로 정해 주세요.';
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

const CHANGED_MSG = '다른 PC에서 비밀번호를 바꿨어요. 새 비밀번호를 입력해 주세요.';
const BUSY_MSG = '비밀번호를 너무 여러 번 틀려서 서버가 잠시 막았어요. 몇 분 뒤에 다시 해 주세요.';

/**
 * 입력한 비밀번호가 맞는지. 이 PC의 비밀번호이거나 선생님 계정(다른 PC에서 정한 것)의 비밀번호면 통과.
 * 계정 비밀번호면 이 PC의 비밀번호도 같게 맞춰 둔다. 인터넷이 안 되면 이 PC의 비밀번호로만 확인한다.
 */
async function verify(pw) {
  const local = checkPassword(pw);
  if (!ACCOUNT_ON || pw === DEFAULT_PW) return { ok: local };
  // 로그인 전부터 이 PC에 있던 문제를 묻지 않고 올려도 되는지 (다른 비밀번호를 쓰던 PC면 다른 선생님 것일 수 있다)
  const trust = local || isDefaultPassword();
  const r = local ? await enter(pw) : await signIn(pw);
  if (r === 'ok') {
    if (!local) savePassword(pw);
    setTrust(trust);
    return { ok: true };
  }
  if (r === 'taken' && isLinked()) return { ok: false, msg: CHANGED_MSG };
  if (local) return { ok: true }; // 서버에 못 물어봤거나, 이 PC만 따로 쓰는 비밀번호
  if (r === 'busy') return { ok: false, msg: BUSY_MSG };
  if (r === 'offline' && isDefaultPassword()) return { ok: false, msg: '인터넷에 연결되지 않아 비밀번호를 확인하지 못했어요.' };
  return { ok: false };
}

function setTrust(v) {
  try {
    sessionStorage.setItem('gb-trust', v ? '1' : '0');
  } catch {
    /* 무시 */
  }
}
/** 이 PC에 있던 문제를 묻지 않고 계정에 올려도 되는지 */
export function trustLocal() {
  try {
    return sessionStorage.getItem('gb-trust') === '1';
  } catch {
    return false;
  }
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
    if (isDefaultPassword()) {
      d.body.append(h('p', { class: 'auth-hint first' }, ACCOUNT_ON
        ? '이 컴퓨터에서는 처음이에요. 다른 PC에서 정한 비밀번호를 입력하면 그 문제들이 그대로 나와요. 아직 정한 적이 없으면 처음 비밀번호를 입력하세요.'
        : '이 컴퓨터에서는 처음이에요. 처음 비밀번호로 들어가 주세요.'));
    }
    d.body.append(row);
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
    let checking = false;
    d.box.addEventListener('submit', async () => {
      if (checking) return;
      if (lockedFor()) return refreshLock();
      if (!input.value) {
        d.error('비밀번호를 입력해 주세요.');
        input.focus();
        return;
      }
      checking = true;
      ok.disabled = true;
      ok.textContent = '확인하는 중…';
      const r = await verify(input.value);
      checking = false;
      ok.disabled = false;
      ok.textContent = '들어가기';
      if (r.ok) {
        storageSet(LOCK_KEY, null);
        unlock();
        clearTimeout(timer);
        d.close();
        resolve(true);
        return;
      }
      if (r.msg) {
        d.error(r.msg);
        input.value = '';
        input.focus();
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
 * 비밀번호 정하기/바꾸기/잇기 창.
 * @param {{mode?: 'first'|'change'|'link'}} opt
 *   first: 처음 비밀번호로 막 들어옴 → 새로 정하거나, 다른 PC에서 정한 것을 입력
 *   change: 바꾸기,  link: 이 PC를 다른 PC와 잇기 (다른 PC에서 쓰는 비밀번호 입력)
 * @returns {Promise<boolean>} 끝까지 했으면 true
 */
export function passwordDialog({ mode = 'change' } = {}) {
  return new Promise((resolve) => {
    const T = {
      first: ['🔑 새 비밀번호를 정해 주세요', '처음 비밀번호로 들어오셨어요. 학생들이 들어오지 못하도록 선생님만 아는 비밀번호로 바꿔 주세요.', '정하기'],
      change: ['🔑 비밀번호 바꾸기', '', '바꾸기'],
      link: ['☁ 다른 PC와 잇기', '다른 PC에서 쓰는 비밀번호를 입력하면 그 문제들이 여기에도 나와요. 앞으로 이 PC에서도 그 비밀번호를 써요.', '잇기'],
    }[mode];
    const d = dialog({ title: T[0], sub: T[1] });
    const cur = pwInput('지금 비밀번호', 'current-password');
    const n1 = pwInput(mode === 'link' ? '다른 PC에서 쓰는 비밀번호' : '새 비밀번호 (6글자 이상)', mode === 'link' ? 'current-password' : 'new-password');
    const n2 = pwInput('새 비밀번호 한 번 더', 'new-password');
    if (mode === 'first' && ACCOUNT_ON) d.body.append(h('div', { class: 'auth-tip' }, '💡 다른 PC에서 이미 비밀번호를 정했다면, 아래에 그 비밀번호를 똑같이 두 번 입력하세요. 그 문제들이 그대로 나와요.'));
    if (mode === 'change') d.body.append(h('label', { class: 'auth-label' }, '지금 비밀번호'), cur.row);
    d.body.append(h('label', { class: 'auth-label' }, mode === 'link' ? '비밀번호' : '새 비밀번호'), n1.row);
    if (mode !== 'link') d.body.append(h('label', { class: 'auth-label' }, '새 비밀번호 확인'), n2.row);
    const done = (v) => {
      d.close();
      resolve(v);
    };
    const ok = h('button', { type: 'submit', class: 'btn primary' }, T[2]);
    const alone = h('button', { type: 'button', class: 'btn small hidden', onclick: () => savePassword(n1.input.value) && done(true) }, '이 PC에서만 따로 쓰기');
    d.foot.append(h('button', { type: 'button', class: 'btn small', onclick: () => done(false) }, mode === 'first' ? '나중에 바꾸기' : '취소'), alone, ok);
    const bad = (msg, input) => {
      d.error(msg);
      input.focus();
    };

    let busy = false;
    d.box.addEventListener('submit', async () => {
      if (busy) return;
      const pw = n1.input.value;
      alone.classList.add('hidden');
      if (mode === 'change' && !checkPassword(cur.input.value)) {
        cur.input.value = '';
        return bad('지금 비밀번호가 맞지 않아요.', cur.input);
      }
      const msg = mode === 'link' ? (pw ? '' : '비밀번호를 입력해 주세요.') : validateNew(pw, n2.input.value);
      if (msg) return bad(msg, pw === n2.input.value || mode === 'link' ? n1.input : n2.input);
      busy = true;
      ok.disabled = true;
      ok.textContent = '확인하는 중…';
      const err = await apply(mode, cur.input.value, pw);
      busy = false;
      ok.disabled = false;
      ok.textContent = T[2];
      if (!err) return done(true);
      if (err.alone) alone.classList.remove('hidden');
      return bad(err.msg, err.old ? cur.input : n1.input);
    });
    setTimeout(() => (mode === 'change' ? cur.input : n1.input).focus(), 50);
  });
}

/** 비밀번호를 계정과 이 PC에 적용한다. 잘 됐으면 null, 아니면 안내 */
async function apply(mode, oldPw, pw) {
  const trust = mode !== 'link' || isDefaultPassword() || checkPassword(pw);
  const save = () => (savePassword(pw) ? null : { msg: '브라우저 저장 공간에 저장하지 못했어요.' });
  if (!ACCOUNT_ON) return save();
  if (mode === 'change' && isLinked()) {
    // 이어진 PC끼리는 비밀번호가 늘 같아야 하므로, 서버에서 바뀌었을 때만 이 PC 것도 바꾼다
    const r = await changeSecret(oldPw, pw);
    if (r === 'ok') return save();
    if (r === 'wrong') return { msg: CHANGED_MSG + ' (🔒 잠그기를 누른 뒤 새 비밀번호로 들어오세요)', old: true };
    if (r === 'busy') return { msg: BUSY_MSG };
    return { msg: '인터넷에 연결돼 있을 때 바꿀 수 있어요. (다른 PC의 비밀번호도 함께 바뀌기 때문이에요)' };
  }
  // 잇기에서는 잘못 친 비밀번호로 새 계정이 생기지 않게, 이 PC에서 쓰던 비밀번호일 때만 새로 만든다
  const r = mode === 'link' && !checkPassword(pw) ? await signIn(pw) : await enter(pw);
  if (r === 'ok') {
    setTrust(trust);
    return save();
  }
  if (r === 'busy') return { msg: BUSY_MSG };
  if (mode === 'link') {
    if (r === 'taken' || r === 'wrong') return { msg: '다른 PC에서 쓰는 비밀번호와 달라요. 다시 확인해 주세요.' };
    return { msg: r === 'off' ? 'Firebase 콘솔에서 이메일/비밀번호 로그인을 아직 켜지 않았어요.' : '인터넷에 연결되지 않았어요. 잠시 뒤 다시 해 주세요.' };
  }
  if (r === 'taken') return { msg: '다른 PC에서 이미 정한 비밀번호가 있어요. 문제를 같이 보려면 그 비밀번호를 입력하세요.', alone: true };
  return save(); // 인터넷이 안 되거나 기능이 꺼져 있으면 이 PC에만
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
  return passwordDialog({ mode: 'first' });
}
