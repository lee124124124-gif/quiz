// 문제 세트 저장소 (교사 브라우저의 localStorage).
// 선생님 계정에 이어져 있으면 cloud-sync.js 가 여기 내용을 서버와 맞춘다.
import { storageGet, storageSet, uid, hashText } from './util.js';
import { QUESTION_DEFAULTS } from './config.js';

const KEY = 'gb-quizzes-v1';
const SEEDED = 'gb-seeded-v1';

export function newQuestion(partial = {}, defaults = QUESTION_DEFAULTS) {
  return {
    id: uid(8),
    text: partial.text || '',
    answer: partial.answer === 'O' || partial.answer === 'X' ? partial.answer : null,
    points: clampInt(partial.points, 1, 1000, defaults.points),
    time: clampInt(partial.time, 3, 300, defaults.time),
    exp: partial.exp || '',
  };
}

export function clampInt(v, min, max, fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function newQuiz(title = '새 골든벨 문제') {
  return {
    id: uid(10),
    title,
    defaultPoints: QUESTION_DEFAULTS.points,
    defaultTime: QUESTION_DEFAULTS.time,
    questions: [],
    tiebreakers: [], // 동점자 결정 문제 (최종 순위에 공동 등수가 나왔을 때만 씀)
    updatedAt: Date.now(),
  };
}

function readAll() {
  const list = storageGet(KEY, []);
  return Array.isArray(list) ? list : [];
}

export function listQuizzes() {
  seedOnce();
  return readAll().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function getQuiz(id) {
  seedOnce();
  return readAll().find((q) => q.id === id) || null;
}

/** 저장. 내용이 그대로면 고친 날짜도 바꾸지 않는다 */
export function saveQuiz(quiz) {
  const old = readAll().find((q) => q.id === quiz.id);
  if (old && contentText(old) === contentText(quiz)) return true;
  quiz.updatedAt = Date.now();
  return putQuiz(quiz);
}

export function deleteQuiz(id) {
  removeQuiz(id);
}

// ── 다른 PC와 맞추기(cloud-sync.js)에서 쓰는 것들 ─────────
export function allQuizzes() {
  return readAll();
}

/** 고친 날짜를 건드리지 않고 그대로 넣는다 */
export function putQuiz(quiz) {
  const all = readAll();
  const i = all.findIndex((q) => q.id === quiz.id);
  if (i >= 0) all[i] = quiz;
  else all.push(quiz);
  return storageSet(KEY, all);
}

export function removeQuiz(id) {
  storageSet(KEY, readAll().filter((q) => q.id !== id));
}

/** 내용만 비교하기 위한 글 (id·날짜 제외) */
export function contentText(q) {
  return JSON.stringify([
    q.title, q.defaultPoints, q.defaultTime,
    (q.questions || []).map((x) => [x.text, x.answer, x.points, x.time, x.exp || '']),
    (q.tiebreakers || []).map((x) => [x.text, x.answer, x.time, x.exp || '']),
  ]);
}
export function contentKey(q) {
  return hashText(contentText(q));
}

/** 서버에서 받은 JSON → 문제 세트 (잘못된 자료면 null) */
export function reviveQuiz(json, id) {
  let o;
  try {
    o = JSON.parse(json);
  } catch {
    return null;
  }
  if (!o || !Array.isArray(o.questions)) return null;
  const q = newQuiz(String(o.title ?? ''));
  q.id = id;
  q.updatedAt = Number(o.updatedAt) || Date.now();
  q.defaultPoints = clampInt(o.defaultPoints, 1, 1000, QUESTION_DEFAULTS.points);
  q.defaultTime = clampInt(o.defaultTime, 3, 300, QUESTION_DEFAULTS.time);
  const conv = (x) => newQuestion({ ...x, text: String(x.text ?? ''), exp: String(x.exp ?? '') }, { points: q.defaultPoints, time: q.defaultTime });
  q.questions = o.questions.filter(Boolean).map(conv);
  q.tiebreakers = (Array.isArray(o.tiebreakers) ? o.tiebreakers : []).filter(Boolean).map(conv);
  return q;
}

export function copyQuiz(quiz, title) {
  return { ...JSON.parse(JSON.stringify(quiz)), id: uid(10), title: title.slice(0, 80) };
}

/** 아직 아무것도 쓰지 않은 새 세트 */
export function isBlank(q) {
  const none = (l) => !(l || []).some((x) => (x.text || '').trim());
  return /^새 골든벨 문제/.test(q.title || '') && none(q.questions) && none(q.tiebreakers);
}

/** 사용자가 만든 것이 아닌 세트: 빈 세트이거나 손대지 않은 예시 */
export function isThrowaway(q) {
  if (isBlank(q)) return true;
  const sample = sampleQuiz();
  const t = contentText(q);
  return t === contentText(sample) || t === contentText({ ...sample, tiebreakers: [] });
}

/** 백업 파일(JSON)에서 읽은 객체를 안전한 문제 세트로 정리 */
export function sanitizeQuiz(obj) {
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.questions)) return null;
  const q = newQuiz(String(obj.title || '가져온 문제').slice(0, 80));
  q.defaultPoints = clampInt(obj.defaultPoints, 1, 1000, QUESTION_DEFAULTS.points);
  q.defaultTime = clampInt(obj.defaultTime, 3, 300, QUESTION_DEFAULTS.time);
  q.questions = obj.questions
    .filter((x) => x && typeof x.text === 'string')
    .map((x) => newQuestion({ text: x.text.slice(0, 500), answer: x.answer, points: x.points, time: x.time, exp: String(x.exp || '').slice(0, 500) }, { points: q.defaultPoints, time: q.defaultTime }));
  q.tiebreakers = (Array.isArray(obj.tiebreakers) ? obj.tiebreakers : [])
    .filter((x) => x && typeof x.text === 'string')
    .map((x) => newQuestion({ text: x.text.slice(0, 500), answer: x.answer, points: 0, time: x.time ?? 15, exp: String(x.exp || '').slice(0, 500) }, { points: 1, time: 15 }));
  return q;
}

/** 이 문제가 게임에 쓸 수 있는 상태인지 */
export function isPlayable(q) {
  return !!(q && q.text && q.text.trim() && (q.answer === 'O' || q.answer === 'X'));
}

function seedOnce() {
  if (storageGet(SEEDED, false)) return;
  storageSet(SEEDED, true);
  if (readAll().length) return;
  saveQuiz(sampleQuiz());
}

function sampleQuiz() {
  const quiz = newQuiz('예시: 상식 O/X 골든벨');
  quiz.defaultTime = 15;
  const items = [
    ['물은 1기압에서 100℃가 되면 끓는다.', 'O', '1기압에서 물의 끓는점은 100℃예요.'],
    ['거미는 곤충이다.', 'X', '곤충은 다리가 6개, 거미는 다리가 8개라서 곤충이 아니에요.'],
    ['훈민정음을 만든 왕은 세종대왕이다.', 'O', '세종대왕이 1443년에 만들고 1446년에 반포했어요.'],
    ['고래는 물고기(어류)이다.', 'X', '고래는 새끼를 낳아 젖을 먹이는 포유류예요.'],
    ['빛은 소리보다 빠르다.', 'O', '그래서 번개가 먼저 보이고 천둥소리는 나중에 들려요.'],
    ['펭귄은 주로 북극에 산다.', 'X', '펭귄은 대부분 남극과 남반구에 살아요.'],
    ['삼각형의 세 각을 모두 더하면 180도이다.', 'O', '모든 삼각형의 내각의 합은 180도예요.'],
    ['1년은 언제나 365일이다.', 'X', '4년에 한 번쯤 돌아오는 윤년은 366일이에요.'],
  ];
  quiz.questions = items.map(([text, answer, exp]) => newQuestion({ text, answer, exp, points: 10, time: 15 }));
  quiz.tiebreakers = [
    ['1시간은 3600초이다.', 'O', '60분 × 60초 = 3600초예요.'],
    ['달은 지구보다 크다.', 'X', '달의 지름은 지구의 약 4분의 1이에요.'],
  ].map(([text, answer, exp]) => newQuestion({ text, answer, exp, time: 15 }));
  return quiz;
}
