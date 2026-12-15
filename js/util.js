// 작은 공용 도우미 함수들.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** DOM 요소를 만든다. h('div', {class:'a', onclick: fn}, '텍스트', child) */
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return e;
}

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

export function lerpAngle(a, b, t) {
  const TAU = Math.PI * 2;
  const d = ((((b - a) % TAU) + TAU + Math.PI) % TAU) - Math.PI;
  return a + d * t;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// 헷갈리는 글자(0/O, 1/I)를 뺀 방 코드용 문자
const SAFE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(n = 5) {
  let s = '';
  const buf = new Uint32Array(n);
  crypto.getRandomValues(buf);
  for (let i = 0; i < n; i++) s += SAFE[buf[i] % SAFE.length];
  return s;
}
export function normalizeCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function uid(n = 12) {
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
}

/** 닉네임 정리: 제어문자/꺾쇠 제거, 공백 정리, 글자 수 제한(이모지 포함 글자 단위). */
export function sanitizeName(s, max = 10) {
  const clean = String(s || '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(clean).slice(0, max).join('');
}

export function storageGet(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
export function storageSet(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false;
  }
}
export function storageDel(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* 무시 */
  }
}

export function debounce(fn, ms) {
  let t = 0;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

let toastBox = null;
export function toast(msg, ms = 2600, kind = '') {
  if (!toastBox) {
    toastBox = h('div', { class: 'toast-box' });
    document.body.append(toastBox);
  }
  // 학생이 한꺼번에 들어와도 알림이 화면을 덮지 않게 최대 4개만
  while (toastBox.children.length >= 4) toastBox.firstChild.remove();
  const t = h('div', { class: 'toast ' + kind }, msg);
  toastBox.append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

/**
 * 점수 순위를 매긴다. 같은 점수는 같은 등수(1, 2, 2, 4 ...).
 * tb(동점 결정전에서 맞힌 수)는 점수가 같을 때만 순위를 가른다. 점수 자체는 바뀌지 않는다.
 * 점수·tb가 같으면 맞힌 개수가 많은 순, 그다음 먼저 들어온 순으로 나열만 한다.
 */
export function computeRanks(list) {
  const sorted = [...list].sort(
    (a, b) => b.score - a.score || (b.tb || 0) - (a.tb || 0) || (b.correct || 0) - (a.correct || 0) || a.id - b.id,
  );
  let rank = 0;
  let prevS = null;
  let prevT = null;
  sorted.forEach((p, i) => {
    if (prevS === null || p.score !== prevS || (p.tb || 0) !== prevT) {
      rank = i + 1;
      prevS = p.score;
      prevT = p.tb || 0;
    }
    p.rank = rank;
  });
  return sorted;
}

/** 휴대폰 화면이 게임 중에 꺼지지 않게 (지원하는 브라우저만) */
export function keepScreenAwake() {
  if (!('wakeLock' in navigator)) return;
  const req = async () => {
    try {
      await navigator.wakeLock.request('screen');
    } catch {
      /* 배터리 절약 모드 등에서는 거절될 수 있음 */
    }
  };
  req();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') req();
  });
}

export function medal(rank) {
  return rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '';
}

export function isTypingTarget(t) {
  if (!t || !t.tagName) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

export function isTouchDevice() {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

export function downloadText(filename, text, type = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

export function nowStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

/** 폰트가 준비될 때까지(최대 ms) 기다린다. 캔버스에 글자를 그리기 전에 호출. */
export async function fontsReady(ms = 2500) {
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load('400 20px Galmuri11', '가A'),
        document.fonts.load('700 20px Galmuri11', '가A'),
      ]),
      new Promise((r) => setTimeout(r, ms)),
    ]);
  } catch {
    /* 폰트가 없으면 시스템 글꼴로 그린다 */
  }
}

export const FONT = 'Galmuri11, "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
