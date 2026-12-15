// 문서에서 뽑아낸 글 줄들을 O/X 문제 목록으로 바꾼다.
//
// 알아듣는 형식 (섞여 있어도 됨):
//   1. 문제 내용 (O)              ← 끝에 괄호 정답
//   2) 문제 내용 → X              ← 화살표 정답
//   Q3. 문제 내용                 ← 다음 줄에 "정답: O", "해설: ..."
//   [10점] [20초]                 ← 문제별 점수/제한시간
//   표: 번호 | 문제 | 정답 | 점수 | 시간 | 해설   (한글·워드 표, 엑셀 복사 붙여넣기)
//   맨 끝 정답표: "정답" 다음에 "1.O 2.X 3-O ..." 또는 줄마다 "1. O 해설..."

const ANS_WORDS = 'true|false|TRUE|FALSE|True|False|맞음|틀림|맞다|틀리다|아니오|아니요|거짓|참|예|O|X|o|x|○|◯|⭕|〇|×|✕|✖|❌|╳|T|F';
const SYM = 'O|X|o|x|○|◯|⭕|〇|×|✕|✖|❌|╳';
const STRICT = 'O|X|○|◯|⭕|×|❌';
const NOT_WORD = '(?![A-Za-z0-9가-힣])';

const O_SET = new Set(['o', '○', '◯', '⭕', '〇', '참', '맞음', '맞다', 't', 'true', '예']);
const X_SET = new Set(['x', '×', '✕', '✖', '❌', '╳', '거짓', '틀림', '틀리다', 'f', 'false', '아니오', '아니요']);

export function toOX(tok) {
  const t = String(tok || '').trim().toLowerCase();
  if (O_SET.has(t)) return 'O';
  if (X_SET.has(t)) return 'X';
  return null;
}

const Q_START = /^\s*(?:(?:Q|q|문제|문항)\s*\.?\s*)?[[(【]?\s*(\d{1,3})\s*(?:\.(?!\d)|[)\]】:、]|번\s*[.)]?)\s*(.*)$/;
const Q_START2 = /^\s*(?:Q|q|문제|문항)\s*(\d{1,3})\s+(.*)$/;
const ANS_LABEL = new RegExp(`(?:^|[\\s\\[(<【])(?:정답|답|answer|ans)(?:은|는)?\\s*[\\])>】]?\\s*[:=\\-→]?\\s*[\\[(]?\\s*(${ANS_WORDS})${NOT_WORD}\\s*[\\])]?`, 'i');
const TRAIL = new RegExp(`(?:[\\[(【]\\s*(${SYM})\\s*[\\])】]|(?:→|=>|->|:)\\s*(${SYM})|\\s(${STRICT}))\\s*$`);
const CHOICE = new RegExp(`[\\[(]\\s*(?:O|○|⭕)\\s*(?:[,/|·ㆍ]|또는|\\s)+\\s*(?:X|×|❌)\\s*[\\])]`, 'g');
const CHOICE_TAIL = /\s(?:O|○)\s*[,/|·ㆍ]\s*(?:X|×)\s*$/;
const PTS = /[[(【]\s*(\d{1,4})\s*점\s*[\])】]|배점\s*[:]?\s*(\d{1,4})\s*점?/;
const TIME = /[[(【]\s*(\d{1,3})\s*초\s*[\])】]|(?:제한\s*)?시간\s*[:]\s*(\d{1,3})\s*초?/;
const EXP = /(?:^|\s|[[(【])(?:해설|풀이|설명)\s*(?:[\])】]\s*:?|[:)])\s*/;
const KEY_HEAD = /^[[<【(]?\s*(?:정답\s*(?:및|과)\s*해설|빠른\s*정답|정답표|정답|답안|answer\s*key|answers?)\s*[\]>】)]?\s*[:]?\s*/i;
const PAIR = new RegExp(`(\\d{1,3})\\s*(?:[.)번:\\-]|번\\s*[.)])?\\s*[\\[(]?\\s*(${ANS_WORDS})${NOT_WORD}\\s*[\\])]?`, 'g');
const KEY_LINE = new RegExp(`^(\\d{1,3})\\s*(?:[.)번:\\-]|번\\s*[.)])?\\s*[\\[(]?\\s*(${ANS_WORDS})${NOT_WORD}\\s*[\\])]?\\s*(.*)$`);
const ANS_CELL = new RegExp(`^[\\[(]?\\s*(${ANS_WORDS})\\s*[\\])]?$`);
// PDF 표처럼 "4 문제 내용 O" (번호 뒤 점 없이 공백) — 끝에 정답이 있을 때만 문제로 본다
const Q_BARE = /^\s*(\d{1,3})\s+(?=[가-힣A-Za-z'"‘“([])(.+)$/;
// 정답/해설 줄 (문제가 끝난 뒤에도 앞 문제에 붙인다)
const LABEL_LINE = /^\s*[[(<【]?\s*(?:정답|답안|답|해설|풀이|설명)(?![가-힣])|^\s*[[(<【]?\s*(?:answer|ans)\b/i;
const EXP_LINE = /^\s*[[(<【]?\s*(?:해설|풀이|설명)(?![가-힣])/;
const CHOICE_1 = new RegExp(CHOICE.source);
const BLANK_END = /[[(]\s*[)\]]\s*$/;
// 표 머리글 칸 이름
const HDR = {
  num: /^(?:번호|no\.?|#|순번|문항\s*번호)$/i,
  text: /^(?:문제|문항|질문|내용|문제\s*내용)$/,
  ans: /^(?:정답|답|답안|o\s*\/?\s*x)$/i,
  pts: /^(?:점수|배점|점)$/,
  time: /^(?:시간|제한\s*시간|(?:제한\s*)?시간\s*\(초\)|초)$/,
  exp: /^(?:해설|풀이|설명)$/,
};

function headerOf(t) {
  const cells = t.split('\t').map((s) => s.trim());
  const hd = {};
  let hits = 0;
  cells.forEach((c, i) => {
    for (const [k, re] of Object.entries(HDR)) {
      if (hd[k] == null && re.test(c)) {
        hd[k] = i;
        hits++;
        break;
      }
    }
  });
  return hits >= 2 && hd.text != null ? hd : null;
}

/** 이 줄로 문제가 끝났는가 (끝에 정답 표시, 빈 선택지, 정답 줄) */
function endsComplete(t) {
  return TRAIL.test(t) || CHOICE_1.test(t) || CHOICE_TAIL.test(t) || BLANK_END.test(t) || ANS_LABEL.test(t);
}

/** 전각 영문/숫자를 반각으로 (Ｏ→O, １→1, （→( ) */
export function normalizeLine(s) {
  return String(s)
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[　 ]/g, ' ')
    .replace(/[​﻿]/g, '')
    .replace(/\s+$/, '');
}

function pairsIn(t) {
  const out = [];
  PAIR.lastIndex = 0;
  let m;
  while ((m = PAIR.exec(t))) {
    const a = toOX(m[2]);
    if (a) out.push([Number(m[1]), a]);
  }
  return out;
}

/** 정답표(맨 끝 "정답: 1.O 2.X" 같은 부분)를 찾아 따로 떼어낸다 */
function extractKey(lines) {
  const key = new Map();
  const keep = [];
  let inKey = false;
  let lastNum = null;
  for (const line of lines) {
    const t = line.trim();
    const head = KEY_HEAD.exec(t);
    if (head && !t.includes('\t')) {
      const rest = t.slice(head[0].length);
      const ps = pairsIn(rest);
      if (!rest.trim() || ps.length) {
        inKey = true;
        ps.forEach(([n, a]) => key.set(n, { ans: a, exp: '' }));
        lastNum = null;
        continue;
      }
    }
    if (!t.includes('\t')) {
      const ps = pairsIn(t);
      PAIR.lastIndex = 0;
      const leftover = t.replace(PAIR, '').replace(/[\s,;·/|]+/g, '');
      if (ps.length >= 2 && leftover.length <= 3) {
        ps.forEach(([n, a]) => key.set(n, { ans: a, exp: '' }));
        continue;
      }
    }
    if (inKey) {
      if (!t) continue;
      const m = KEY_LINE.exec(t);
      if (m && toOX(m[2])) {
        const n = Number(m[1]);
        key.set(n, { ans: toOX(m[2]), exp: cleanExp(m[3]) });
        lastNum = n;
        continue;
      }
      if (lastNum != null && key.has(lastNum)) {
        const k = key.get(lastNum);
        k.exp = (k.exp ? k.exp + ' ' : '') + cleanExp(t);
        continue;
      }
    }
    keep.push(line);
  }
  return { lines: keep, key };
}

function cleanExp(s) {
  return String(s || '')
    .replace(/^\s*(?:해설|풀이|설명|이유)\s*[\])】]?\s*[:)]?\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clean(s) {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .replace(/[[(]\s*[)\]]\s*$/, '')
    .trim();
}

function intOr(v, fb = null) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fb;
}

/** 머리글(번호/문제/정답/점수/시간/해설)을 아는 표 한 줄 → 문제 */
function parseRowWithHeader(cells, hd) {
  const text = cells[hd.text] || '';
  if (!text || /^\d+$/.test(text)) return null;
  const ansCell = hd.ans != null ? cells[hd.ans] || '' : '';
  const am = ANS_CELL.exec(ansCell);
  const q = processBlock({ num: hd.num != null ? intOr(cells[hd.num]) : null, lines: [text.replace(Q_START, (m0, n, rest) => rest)] });
  if (am && toOX(am[1])) q.answer = toOX(am[1]);
  if (hd.pts != null && intOr(cells[hd.pts]) != null) q.points = intOr(cells[hd.pts]);
  if (hd.time != null && intOr(cells[hd.time]) != null) q.time = intOr(cells[hd.time]);
  if (hd.exp != null && cells[hd.exp]) q.exp = cleanExp(cells[hd.exp]);
  return q;
}

/** 표 한 줄(칸은 탭으로 구분) → 문제 */
function parseRow(t, hd = null) {
  const cells = t.split('\t').map((s) => s.trim());
  if (hd) {
    const q = parseRowWithHeader(cells, hd);
    if (q) return q;
  }
  const ai = cells.findIndex((c) => ANS_CELL.test(c) && toOX(ANS_CELL.exec(c)[1]));
  const isNum = (c) => /^\d{1,4}\s*(?:점|초)?$/.test(c);
  const items = cells.map((c, i) => ({ c, i })).filter((o) => o.c && o.i !== ai);
  const numCell = items.find((o) => /^\d{1,3}\s*[.)번]?$/.test(o.c) && (ai < 0 || o.i < ai));
  const texts = items.filter((o) => o !== numCell && !isNum(o.c));
  if (!texts.length) return null;
  if (ai < 0 && !numCell) return null; // 머리글 줄
  const before = texts.filter((o) => ai < 0 || o.i < ai);
  const main = (before.length ? before : texts).slice().sort((a, b) => b.c.length - a.c.length)[0];
  let points = null;
  let time = null;
  let exp = '';
  if (ai >= 0) {
    for (const o of items.filter((x) => x.i > ai && isNum(x.c))) {
      const v = intOr(o.c);
      if (/초$/.test(o.c)) time = v;
      else if (/점$/.test(o.c)) points = v;
      else if (points == null) points = v;
      else if (time == null) time = v;
    }
    const e = texts.find((o) => o.i > ai && o !== main);
    if (e) exp = cleanExp(e.c);
  }
  const q = processBlock({ num: numCell ? intOr(numCell.c) : null, lines: [main.c.replace(Q_START, (m0, n, rest) => rest)] });
  if (ai >= 0) q.answer = toOX(ANS_CELL.exec(cells[ai])[1]);
  if (points != null) q.points = points;
  if (time != null) q.time = time;
  if (exp) q.exp = exp;
  return q;
}

/** 문제 하나(여러 줄)에서 정답·점수·시간·해설을 뽑고 문제 글만 남긴다 */
function processBlock(b) {
  let text = b.lines.join('\n');
  let exp = '';
  let answer = null;
  let points = null;
  let time = null;
  const em = EXP.exec(text);
  if (em) {
    exp = cleanExp(text.slice(em.index + em[0].length));
    text = text.slice(0, em.index);
  }
  const am = ANS_LABEL.exec(text);
  if (am) {
    answer = toOX(am[1]);
    text = text.slice(0, am.index) + ' ' + text.slice(am.index + am[0].length);
  } else if (exp) {
    const am2 = ANS_LABEL.exec(exp);
    if (am2) {
      answer = toOX(am2[1]);
      exp = cleanExp(exp.slice(0, am2.index) + ' ' + exp.slice(am2.index + am2[0].length));
    }
  }
  const pm = PTS.exec(text);
  if (pm) {
    points = intOr(pm[1] ?? pm[2]);
    text = text.replace(pm[0], ' ');
  }
  const tm = TIME.exec(text);
  if (tm) {
    time = intOr(tm[1] ?? tm[2]);
    text = text.replace(tm[0], ' ');
  }
  text = text.replace(CHOICE, ' ').replace(/\s+/g, ' ').trim();
  text = text.replace(CHOICE_TAIL, '').trim();
  if (!answer) {
    const tr = TRAIL.exec(text);
    if (tr) {
      answer = toOX(tr[1] || tr[2] || tr[3]);
      text = text.slice(0, tr.index);
    }
  }
  return { num: b.num ?? null, text: clean(text), answer, points, time, exp };
}

/**
 * @param {string[]} rawLines
 * @returns {{questions: {num:number|null,text:string,answer:'O'|'X'|null,points:number|null,time:number|null,exp:string}[], title: string}}
 */
export function parseQuestions(rawLines) {
  const lines0 = rawLines.flatMap((l) => String(l ?? '').split(/\r?\n/)).map(normalizeLine);
  const { lines, key } = extractKey(lines0);
  const pre = [];
  const blocks = [];
  let cur = null;
  let numbered = 0;
  let header = null;
  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      // 빈 줄 뒤에는 정답/해설 줄만 앞 문제에 붙인다
      if (cur) cur.closed = true;
      continue;
    }
    if (t.includes('\t')) {
      const hd = headerOf(t);
      if (hd) {
        header = hd;
        cur = null;
        continue;
      }
      const row = parseRow(t, header);
      cur = null;
      if (row) {
        blocks.push({ done: row });
        numbered++;
      }
      continue;
    }
    header = null;
    let m = Q_START.exec(t) || Q_START2.exec(t);
    if (!m) {
      const b = Q_BARE.exec(t);
      if (b && TRAIL.test(b[2])) m = b;
    }
    if (m) {
      cur = { num: Number(m[1]), lines: [m[2]], closed: endsComplete(m[2]) };
      blocks.push(cur);
      numbered++;
      continue;
    }
    if (cur && (LABEL_LINE.test(t) || !cur.closed)) {
      cur.lines.push(t);
      if (!EXP_LINE.test(t) && endsComplete(t)) cur.closed = true;
      continue;
    }
    // 첫 문제 앞의 줄(제목 등)만 모아 둔다. 문제 사이의 관계없는 글은 버린다.
    if (!blocks.length) pre.push(t);
  }

  // 번호가 하나도 없으면: 한 줄 = 한 문제 ("정답:", "해설:" 줄은 앞 문제에 붙임)
  if (!numbered) {
    blocks.length = 0;
    let last = null;
    for (const t of pre) {
      if (last && (/^\s*[[(<【]?\s*(?:정답|답|해설|풀이|설명)/.test(t))) {
        last.lines.push(t);
        continue;
      }
      last = { num: null, lines: [t] };
      blocks.push(last);
    }
    pre.length = 0;
  }

  const questions = [];
  for (const b of blocks) {
    const q = b.done || processBlock(b);
    if (!q.text) {
      // 글 없이 번호+정답만 있는 줄은 정답표로 본다
      if (q.num != null && q.answer) key.set(q.num, { ans: q.answer, exp: q.exp || '' });
      continue;
    }
    questions.push(q);
  }
  for (const q of questions) {
    const k = q.num != null ? key.get(q.num) : null;
    if (k) {
      if (!q.answer) q.answer = k.ans;
      if (!q.exp && k.exp) q.exp = k.exp;
    }
  }
  const title = pre.find((t) => t.length >= 2 && t.length <= 40 && !Q_START.test(t)) || '';
  return { questions, title };
}
