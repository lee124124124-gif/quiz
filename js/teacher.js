// 문제 만들기 화면: 문제 세트 관리, 파일 가져오기(미리보기), 직접 편집.
import { listQuizzes, getQuiz, saveQuiz, deleteQuiz, newQuiz, newQuestion, sanitizeQuiz, isPlayable, clampInt, contentText } from './storage.js';
import { extractLines } from './importers.js';
import { parseQuestions } from './parser.js';
import { $, h, toast, debounce, downloadText, storageGet, storageSet } from './util.js';
import { requireTeacher, promptChangeIfDefault, changePasswordDialog, lockTeacher, isDefaultPassword } from './auth.js';
import { QuizSync, SYNC_ON } from './cloud-sync.js';

let quizzes = [];
let cur = null;
let curText = ''; // 마지막으로 저장(또는 불러온) 내용. 이 탭에서 정말 고쳤을 때만 저장하기 위해 비교한다
let sync = null; // 여러 PC에서 같은 문제 보기 (구글 로그인)

// ── 불러오기 / 저장 ─────────────────────────────────────
function load(selectId) {
  quizzes = listQuizzes();
  if (!quizzes.length) {
    const q = newQuiz();
    saveQuiz(q);
    quizzes = [q];
  }
  const id = selectId || new URLSearchParams(location.search).get('quiz') || storageGet('gb-last-quiz', null);
  openQuiz(getQuiz(id) || getQuiz(quizzes[0].id));
  renderAll();
  sync?.touch();
}

function openQuiz(quiz) {
  cur = quiz;
  if (!Array.isArray(cur.tiebreakers)) cur.tiebreakers = [];
  curText = contentText(cur);
  storageSet('gb-last-quiz', cur.id);
}

/** 다른 PC나 다른 탭에서 문제가 바뀌었을 때 화면을 맞춘다 */
function refresh() {
  if (!cur) return;
  const stored = getQuiz(cur.id);
  if (!stored) {
    cur = null;
    load(null);
    return;
  }
  quizzes = listQuizzes();
  if (contentText(stored) === curText) {
    renderList();
    return;
  }
  const y = window.scrollY;
  openQuiz(stored);
  renderAll();
  window.scrollTo(0, y);
}
window.addEventListener('storage', (e) => {
  if (e.key === 'gb-quizzes-v1') refresh();
});

const saveSoon = debounce(saveNow, 400);
function saveNow() {
  if (!cur) return;
  const text = contentText(cur);
  if (text === curText) return; // 고친 것이 없으면 다른 탭·다른 PC에서 바뀐 내용을 덮어쓰지 않는다
  if (!saveQuiz(cur)) toast('저장 공간이 부족해서 저장하지 못했어요.', 4000, 'warn');
  curText = text;
  sync?.touch();
  const i = quizzes.findIndex((q) => q.id === cur.id);
  if (i >= 0) quizzes[i] = JSON.parse(JSON.stringify(cur));
  renderList();
}
window.addEventListener('beforeunload', saveNow);

function select(id) {
  saveNow();
  openQuiz(getQuiz(id));
  history.replaceState(null, '', '?quiz=' + encodeURIComponent(id));
  renderAll();
}

// ── 화면 그리기 ─────────────────────────────────────────
function renderAll() {
  renderList();
  $('#quiz-title').value = cur.title;
  $('#def-points').value = cur.defaultPoints;
  $('#def-time').value = cur.defaultTime;
  renderQuestions();
  renderTiebreakers();
}

// ── 동점자 결정 문제 ────────────────────────────────────
function renderTiebreakers(focusIndex = -1) {
  const box = $('#tb-list');
  box.textContent = '';
  if (!cur.tiebreakers.length) box.append(h('div', { class: 'empty-q' }, '아직 없어요. 필요하면 "+ 결정 문제 추가"를 눌러 주세요.'));
  cur.tiebreakers.forEach((q, i) => {
    const card = h('div', { class: 'q-item' + (isPlayable(q) ? '' : ' bad') });
    const mark = () => card.classList.toggle('bad', !isPlayable(q));
    const ta = h('textarea', { rows: 2, placeholder: '결정 문제 (예: 1시간은 3600초이다.)', maxlength: 500 });
    ta.value = q.text;
    ta.addEventListener('input', () => {
      q.text = ta.value;
      mark();
      saveSoon();
    });
    const oBtn = h('button', { type: 'button', class: 'o' + (q.answer === 'O' ? ' sel' : '') }, 'O');
    const xBtn = h('button', { type: 'button', class: 'x' + (q.answer === 'X' ? ' sel' : '') }, 'X');
    const setAns = (a) => {
      q.answer = q.answer === a ? null : a;
      oBtn.classList.toggle('sel', q.answer === 'O');
      xBtn.classList.toggle('sel', q.answer === 'X');
      mark();
      saveSoon();
    };
    oBtn.addEventListener('click', () => setAns('O'));
    xBtn.addEventListener('click', () => setAns('X'));
    const tm = h('input', { type: 'number', min: 3, max: 300 });
    tm.value = q.time;
    tm.addEventListener('change', () => {
      q.time = clampInt(tm.value, 3, 300, 15);
      tm.value = q.time;
      saveSoon();
    });
    const exp = h('textarea', { class: 'exp', rows: 1, placeholder: '해설 (선택)', maxlength: 500 });
    exp.value = q.exp || '';
    exp.addEventListener('input', () => {
      q.exp = exp.value;
      saveSoon();
    });
    card.append(
      h('div', { class: 'q-num', style: { background: '#b91c1c', color: '#fff' } }, '⚔'),
      h('div', { class: 'q-body' }, ta, h('div', { class: 'q-opts' }, h('span', {}, '정답'), h('span', { class: 'ox' }, oBtn, xBtn), h('label', {}, '시간(초)', tm)), exp),
      h('div', { class: 'q-tools' }, h('button', {
        type: 'button', title: '삭제', onclick: () => {
          if (q.text.trim() && !confirm('이 결정 문제를 지울까요?')) return;
          cur.tiebreakers.splice(i, 1);
          saveSoon();
          renderTiebreakers();
        },
      }, '🗑')),
    );
    box.append(card);
  });
  if (focusIndex >= 0) box.querySelectorAll('.q-item textarea:not(.exp)')[focusIndex]?.focus();
}

function renderList() {
  const ul = $('#quiz-list');
  ul.textContent = '';
  for (const q of quizzes) {
    ul.append(
      h('li', {},
        h('button', { type: 'button', class: q.id === cur.id ? 'sel' : '', onclick: () => select(q.id) },
          q.title || '(제목 없음)',
          h('span', { class: 'meta' }, `${q.questions.length}문제 · ${new Date(q.updatedAt || Date.now()).toLocaleDateString('ko-KR')}`))),
    );
  }
}

function renderQuestions(focusIndex = -1) {
  const box = $('#q-list');
  box.textContent = '';
  if (!cur.questions.length) {
    box.append(h('div', { class: 'empty-q' }, '아직 문제가 없어요. 위에서 파일을 올리거나 "+ 문제 직접 추가"를 눌러 주세요.'));
  }
  cur.questions.forEach((q, i) => box.append(qCard(q, i)));
  updateSum();
  if (focusIndex >= 0) {
    const ta = box.querySelectorAll('.q-item textarea:not(.exp)')[focusIndex];
    if (ta) {
      ta.focus();
      ta.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
}

function qCard(q, i) {
  const card = h('div', { class: 'q-item' + (isPlayable(q) ? '' : ' bad') });
  const mark = () => {
    card.classList.toggle('bad', !isPlayable(q));
    updateSum();
  };
  const ta = h('textarea', { rows: 2, placeholder: '문제를 입력하세요 (예: 지구는 태양 주위를 돈다.)', maxlength: 500, 'aria-label': `${i + 1}번 문제` });
  ta.value = q.text;
  ta.addEventListener('input', () => {
    q.text = ta.value;
    mark();
    saveSoon();
  });
  const oBtn = h('button', { type: 'button', class: 'o' + (q.answer === 'O' ? ' sel' : ''), title: '정답 O', onclick: () => setAns('O') }, 'O');
  const xBtn = h('button', { type: 'button', class: 'x' + (q.answer === 'X' ? ' sel' : ''), title: '정답 X', onclick: () => setAns('X') }, 'X');
  function setAns(a) {
    q.answer = q.answer === a ? null : a;
    oBtn.classList.toggle('sel', q.answer === 'O');
    xBtn.classList.toggle('sel', q.answer === 'X');
    mark();
    saveSoon();
  }
  const pts = h('input', { type: 'number', min: 1, max: 1000, 'aria-label': '점수' });
  pts.value = q.points;
  pts.addEventListener('change', () => {
    q.points = clampInt(pts.value, 1, 1000, cur.defaultPoints);
    pts.value = q.points;
    saveSoon();
    updateSum();
  });
  const tm = h('input', { type: 'number', min: 3, max: 300, 'aria-label': '제한시간(초)' });
  tm.value = q.time;
  tm.addEventListener('change', () => {
    q.time = clampInt(tm.value, 3, 300, cur.defaultTime);
    tm.value = q.time;
    saveSoon();
    updateSum();
  });
  const exp = h('textarea', { class: 'exp', rows: 1, placeholder: '해설 (선택) — 정답 공개 때 화면에 보여요', maxlength: 500 });
  exp.value = q.exp || '';
  exp.addEventListener('input', () => {
    q.exp = exp.value;
    saveSoon();
  });
  const move = (d) => {
    const j = i + d;
    if (j < 0 || j >= cur.questions.length) return;
    [cur.questions[i], cur.questions[j]] = [cur.questions[j], cur.questions[i]];
    saveSoon();
    renderQuestions();
  };
  card.append(
    h('div', { class: 'q-num' }, String(i + 1)),
    h('div', { class: 'q-body' },
      ta,
      h('div', { class: 'q-opts' },
        h('span', {}, '정답'),
        h('span', { class: 'ox' }, oBtn, xBtn),
        h('label', {}, '점수', pts),
        h('label', {}, '시간(초)', tm)),
      exp),
    h('div', { class: 'q-tools' },
      h('button', { type: 'button', title: '위로', onclick: () => move(-1) }, '▲'),
      h('button', { type: 'button', title: '아래로', onclick: () => move(1) }, '▼'),
      h('button', {
        type: 'button', title: '복제', onclick: () => {
          cur.questions.splice(i + 1, 0, { ...q, id: newQuestion().id });
          saveSoon();
          renderQuestions(i + 1);
        },
      }, '⧉'),
      h('button', {
        type: 'button', title: '삭제', onclick: () => {
          if (q.text.trim() && !confirm(`${i + 1}번 문제를 지울까요?`)) return;
          cur.questions.splice(i, 1);
          saveSoon();
          renderQuestions();
        },
      }, '🗑')),
  );
  return card;
}

function updateSum() {
  const total = cur.questions.length;
  const ok = cur.questions.filter(isPlayable);
  const bad = total - ok.length;
  const pts = ok.reduce((s, q) => s + q.points, 0);
  const sec = ok.reduce((s, q) => s + q.time + 14, 0);
  const sum = $('#sum');
  sum.textContent = `문제 ${total}개 · 총 ${pts}점 · 예상 약 ${Math.max(1, Math.round(sec / 60))}분`;
  if (bad) sum.append(h('span', { class: 'warn' }, `  ⚠ 정답이 없거나 내용이 빈 문제 ${bad}개 (빨간 칸)`));
  $('#play').disabled = ok.length === 0;
}

function addQuestion() {
  cur.questions.push(newQuestion({}, { points: cur.defaultPoints, time: cur.defaultTime }));
  saveSoon();
  renderQuestions(cur.questions.length - 1);
}

// ── 파일 가져오기 ───────────────────────────────────────
async function handleFiles(files) {
  const list = [...files];
  if (!list.length) return;
  const title = $('#drop-title');
  const orig = title.textContent;
  title.textContent = '⏳ 파일을 읽는 중...';
  const all = [];
  const rawParts = [];
  let guessTitle = '';
  const names = [];
  try {
    for (const f of list) {
      if (/\.json$/i.test(f.name)) {
        await importBackup(f);
        continue;
      }
      try {
        const lines = await extractLines(f);
        const parsed = parseQuestions(lines);
        all.push(...parsed.questions);
        rawParts.push(lines.join('\n'));
        names.push(f.name);
        if (!guessTitle && parsed.title) guessTitle = parsed.title;
      } catch (e) {
        toast(`${f.name}: ${e.message || e}`, 6000, 'warn');
        console.error(e);
      }
    }
  } finally {
    title.textContent = orig;
  }
  if (names.length) openPreview({ questions: all, title: guessTitle }, rawParts.join('\n\n'), names.join(', '));
}

function openPreview(parsed, raw, source) {
  let items = parsed.questions.map((q) => ({ ...q, use: true }));
  const back = h('div', { class: 'modal-back' });
  const modal = h('div', { class: 'panel modal' });
  back.append(modal);
  const head = h('div', { class: 'modal-head' });
  const body = h('div', { class: 'modal-body' });
  const foot = h('div', { class: 'modal-foot' });
  modal.append(head, body, foot);
  const close = () => back.remove();
  back.addEventListener('click', (e) => {
    if (e.target === back) close();
  });

  const rawBox = h('textarea', { class: 'raw-box' });
  rawBox.value = raw;
  const addBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => commit(false) });
  const replaceBtn = h('button', { type: 'button', class: 'btn', onclick: () => commit(true) }, '기존 문제 모두 바꾸기');

  function draw() {
    head.textContent = '';
    head.append(h('h3', {}, items.length ? `📄 문제 ${items.length}개를 찾았어요` : '😥 문제를 찾지 못했어요'), h('span', { style: { fontSize: '.8rem', color: '#6b7280' } }, source));
    body.textContent = '';
    if (items.length) {
      const noAns = items.filter((q) => !q.answer).length;
      body.append(h('p', { style: { margin: '0 0 8px' } },
        `정답까지 찾은 문제 ${items.length - noAns}개`,
        noAns ? h('b', { style: { color: '#b91c1c' } }, ` · 정답을 못 찾은 문제 ${noAns}개 (빨간 줄: O/X를 눌러 정해 주세요)`) : ''));
      const tbody = h('tbody');
      items.forEach((q, i) => {
        const tr = h('tr', { class: q.answer ? '' : 'noans' });
        const cb = h('input', { type: 'checkbox', checked: q.use, onchange: () => { q.use = cb.checked; updateFoot(); } });
        const txt = h('input', { type: 'text', style: { width: '100%' } });
        txt.value = q.text;
        txt.addEventListener('input', () => (q.text = txt.value));
        const ox = h('span', { class: 'ox' });
        const paint = () => {
          ox.textContent = '';
          for (const a of ['O', 'X']) {
            ox.append(h('button', {
              type: 'button', class: a.toLowerCase() + (q.answer === a ? ' sel' : ''), style: { width: '38px', height: '32px', fontSize: '1rem' },
              onclick: () => { q.answer = q.answer === a ? null : a; tr.className = q.answer ? '' : 'noans'; paint(); },
            }, a));
          }
        };
        paint();
        const extra = [q.points ? `${q.points}점` : '', q.time ? `${q.time}초` : '', q.exp ? '해설 있음' : ''].filter(Boolean).join(' · ');
        tr.append(h('td', {}, cb), h('td', {}, String(i + 1)), h('td', {}, txt, extra ? h('div', { style: { fontSize: '.75rem', color: '#6b7280' } }, extra) : ''), h('td', { class: 'ans' }, ox));
        tbody.append(tr);
      });
      body.append(h('table', { class: 'preview-table' }, h('thead', {}, h('tr', {}, h('th', {}, '✓'), h('th', {}, '#'), h('th', {}, '문제'), h('th', {}, '정답'))), tbody));
    } else {
      body.append(h('p', {}, '문서에서 번호(1. 2. ...)나 정답(O/X)을 알아보지 못했어요. 아래 원문을 형식에 맞게 고친 뒤 [다시 분석]을 눌러 보세요. (❓ 형식 도움말 참고)'));
    }
    const det = h('details', { open: !items.length, style: { marginTop: '10px' } },
      h('summary', {}, '📝 원문 보기 / 고쳐서 다시 분석'),
      rawBox,
      h('div', { style: { marginTop: '6px' } }, h('button', {
        type: 'button', class: 'btn small blue', onclick: () => {
          const p = parseQuestions(rawBox.value.split('\n'));
          items = p.questions.map((q) => ({ ...q, use: true }));
          draw();
        },
      }, '🔍 다시 분석')));
    body.append(det);
    foot.textContent = '';
    foot.append(h('button', { type: 'button', class: 'btn small', onclick: close }, '취소'));
    if (items.length) foot.append(replaceBtn, addBtn);
    updateFoot();
  }
  function updateFoot() {
    const n = items.filter((q) => q.use && q.text.trim()).length;
    addBtn.textContent = `선택한 ${n}개 추가하기`;
    addBtn.disabled = !n;
    replaceBtn.disabled = !n;
  }
  function commit(replace) {
    const chosen = items.filter((q) => q.use && q.text.trim());
    if (replace && cur.questions.length && !confirm(`지금 있는 문제 ${cur.questions.length}개를 지우고 새 문제 ${chosen.length}개로 바꿀까요?`)) return;
    const qs = chosen.map((q) => newQuestion({ text: q.text.trim(), answer: q.answer, points: q.points ?? cur.defaultPoints, time: q.time ?? cur.defaultTime, exp: q.exp }, { points: cur.defaultPoints, time: cur.defaultTime }));
    if (replace) cur.questions = qs;
    else cur.questions.push(...qs);
    if (parsed.title && (!cur.title || /^새 골든벨 문제/.test(cur.title))) {
      cur.title = parsed.title;
      $('#quiz-title').value = cur.title;
    }
    saveNow();
    renderQuestions();
    close();
    const missing = qs.filter((q) => !q.answer).length;
    toast(`문제 ${qs.length}개를 넣었어요` + (missing ? ` (정답 없는 ${missing}개는 빨간 칸에서 정해 주세요)` : ''), 3500, 'ok');
  }
  draw();
  document.body.append(back);
}

function openPaste() {
  const back = h('div', { class: 'modal-back' });
  const ta = h('textarea', { class: 'raw-box', placeholder: '문제를 붙여 넣으세요.\n\n예)\n1. 물은 100℃에서 끓는다. (O)\n2. 거미는 곤충이다.\n정답: X\n\n엑셀에서 [문제 | 정답 | 점수 | 시간] 칸을 복사해서 붙여 넣어도 돼요.' });
  const close = () => back.remove();
  const modal = h('div', { class: 'panel modal' },
    h('div', { class: 'modal-head' }, h('h3', {}, '📋 텍스트 붙여넣기')),
    h('div', { class: 'modal-body' }, ta),
    h('div', { class: 'modal-foot' },
      h('button', { type: 'button', class: 'btn small', onclick: close }, '취소'),
      h('button', {
        type: 'button', class: 'btn primary', onclick: () => {
          if (!ta.value.trim()) return ta.focus();
          close();
          openPreview(parseQuestions(ta.value.split('\n')), ta.value, '붙여 넣은 글');
        },
      }, '🔍 문제 찾기')));
  back.append(modal);
  back.addEventListener('click', (e) => {
    if (e.target === back) close();
  });
  document.body.append(back);
  ta.focus();
}

const TEMPLATE = `2학기 골든벨 (첫 줄은 문제 세트 이름이 돼요)

1. 물은 1기압에서 100℃가 되면 끓는다. (O)

2. 거미는 곤충이다.
정답: X
해설: 곤충은 다리가 6개, 거미는 다리가 8개예요.

3. 빛은 소리보다 빠르다. [20점] [10초]
정답: O
해설: 그래서 번개가 먼저 보이고 천둥은 나중에 들려요.

4. 고래는 물고기(어류)이다. → X

5. 삼각형의 세 각을 더하면 180도이다.

정답
5. O
`;

async function importBackup(file) {
  try {
    const obj = JSON.parse(await file.text());
    const q = sanitizeQuiz(obj);
    if (!q) throw new Error('골든벨 백업 파일이 아니에요');
    saveQuiz(q);
    load(q.id);
    toast(`"${q.title}" 문제 세트를 불러왔어요 (${q.questions.length}문제)`, 3000, 'ok');
  } catch (e) {
    toast('백업 파일을 읽지 못했어요: ' + (e.message || e), 4000, 'warn');
  }
}

// ── 이벤트 ──────────────────────────────────────────────
function bind() {
  $('#new-quiz').addEventListener('click', () => {
    saveNow();
    const q = newQuiz();
    saveQuiz(q);
    load(q.id);
    $('#quiz-title').select();
  });
  $('#import-json').addEventListener('click', () => $('#json-file').click());
  $('#json-file').addEventListener('change', (e) => {
    if (e.target.files[0]) importBackup(e.target.files[0]);
    e.target.value = '';
  });
  $('#quiz-title').addEventListener('input', (e) => {
    cur.title = e.target.value;
    saveSoon();
  });
  $('#def-points').addEventListener('change', (e) => {
    cur.defaultPoints = clampInt(e.target.value, 1, 1000, 10);
    e.target.value = cur.defaultPoints;
    saveSoon();
  });
  $('#def-time').addEventListener('change', (e) => {
    cur.defaultTime = clampInt(e.target.value, 3, 300, 20);
    e.target.value = cur.defaultTime;
    saveSoon();
  });
  $('#apply-all').addEventListener('click', () => {
    if (!cur.questions.length) return;
    if (!confirm(`모든 문제를 ${cur.defaultPoints}점, ${cur.defaultTime}초로 바꿀까요?`)) return;
    for (const q of cur.questions) {
      q.points = cur.defaultPoints;
      q.time = cur.defaultTime;
    }
    saveSoon();
    renderQuestions();
  });
  $('#dup-quiz').addEventListener('click', () => {
    saveNow();
    const q = sanitizeQuiz(JSON.parse(JSON.stringify(cur)));
    q.title = cur.title + ' (복사본)';
    saveQuiz(q);
    load(q.id);
    toast('복제했어요', 1500, 'ok');
  });
  $('#export-json').addEventListener('click', () => {
    saveNow();
    const pick = ({ text, answer, points, time, exp }) => ({ text, answer, points, time, exp });
    const data = { app: 'goldenbell', v: 1, title: cur.title, defaultPoints: cur.defaultPoints, defaultTime: cur.defaultTime, questions: cur.questions.map(pick), tiebreakers: (cur.tiebreakers || []).map(pick) };
    const safe = (cur.title || '골든벨').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
    downloadText(`${safe}.골든벨.json`, JSON.stringify(data, null, 2), 'application/json');
  });
  $('#del-quiz').addEventListener('click', () => {
    if (!confirm(`"${cur.title}" 문제 세트를 지울까요? (되돌릴 수 없어요)` + (sync?.user ? '\n\n로그인한 다른 PC에서도 함께 지워져요.' : ''))) return;
    deleteQuiz(cur.id);
    storageSet('gb-last-quiz', null);
    cur = null;
    load(null);
  });
  $('#add-q').addEventListener('click', addQuestion);
  $('#add-q2').addEventListener('click', addQuestion);
  $('#add-tb').addEventListener('click', () => {
    cur.tiebreakers.push(newQuestion({ time: 15 }, { points: 1, time: 15 }));
    saveSoon();
    renderTiebreakers(cur.tiebreakers.length - 1);
  });

  const drop = $('#drop');
  const input = $('#file');
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') input.click();
  });
  input.addEventListener('change', () => {
    handleFiles(input.files);
    input.value = '';
  });
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    handleFiles(e.dataTransfer.files);
  });
  $('#paste-btn').addEventListener('click', openPaste);
  $('#template-btn').addEventListener('click', () => downloadText('골든벨_문제양식_예시.txt', '﻿' + TEMPLATE));
  $('#help-btn').addEventListener('click', () => $('#format-help').classList.toggle('hidden'));
  $('#play').addEventListener('click', async () => {
    saveNow();
    const ok = cur.questions.filter(isPlayable).length;
    const bad = cur.questions.length - ok;
    if (!ok) return toast('정답까지 입력된 문제가 있어야 해요.', 3000, 'warn');
    if (bad && !confirm(`정답이 없거나 내용이 빈 문제 ${bad}개는 빼고 ${ok}문제로 진행할까요?`)) return;
    await sync?.settle(1500); // 방금 고친 것을 올릴 시간을 잠깐 준다
    location.href = 'host.html?quiz=' + encodeURIComponent(cur.id);
  });
}

// ── 여러 PC에서 같은 문제 보기 (구글 로그인) ────────────
function startSync() {
  sync = new QuizSync({
    flush: saveNow,
    changed: refresh,
    state: renderSync,
    note: (msg, kind) => toast(msg, 6000, kind),
    confirmUpload: (list) =>
      confirm(`이 PC에 있던 문제 세트 ${list.length}개를 내 계정에 올릴까요?\n\n${list.slice(0, 8).map((q) => '· ' + (q.title || '(제목 없음)')).join('\n')}${list.length > 8 ? '\n· …' : ''}\n\n[확인] 다른 PC에서도 보여요.\n[취소] 이 PC에만 남겨 둬요. (다른 선생님 것일 때)`),
  });
  $('#sync-in').addEventListener('click', () => signIn().catch((e) => toast(e.message, 7000, 'warn')));
  $('#sync-out').addEventListener('click', async () => {
    const n = sync.pending();
    if (!confirm('로그아웃할까요?\n\n계정에 저장된 문제는 이 PC에서 지워지고, 다시 로그인하면 그대로 나와요.' + (n ? `\n\n⚠ 아직 올리지 못한 문제 ${n}개는 이 PC에 남겨 둬요.` : ''))) return;
    const kept = await sync.signOut();
    toast('로그아웃했어요.' + (kept ? ` 계정에 없는 문제 ${kept}개는 이 PC에 남아 있어요.` : ''), 4000, 'ok');
  });
  $('#sync-upload').addEventListener('click', () => sync.uploadLocalOnly());
  $('#sync-off').classList.add('hidden');
  $('#sync-box').classList.remove('hidden');
  sync.init();
}

async function signIn() {
  const ok = await sync.signIn();
  if (ok) toast('로그인했어요. 이제 문제가 자동으로 맞춰져요 ☁', 3500, 'ok');
  return ok;
}

function renderSync(s) {
  const on = s.phase === 'on';
  $('#sync-out-box').classList.toggle('hidden', on);
  $('#sync-on-box').classList.toggle('hidden', !on);
  $('#sync-in').disabled = s.phase === 'loading' || s.phase === 'error';
  $('#sync-in').textContent = s.phase === 'loading' ? '준비 중…' : 'G  구글 계정으로 로그인';
  $('#sync-err').textContent = s.error || '';
  if (!on) return;
  $('#sync-user').textContent = s.user.email || s.user.displayName || '로그인됨';
  const st = $('#sync-state');
  const [text, cls] = s.error
    ? ['⚠ 맞추지 못함 — 문제는 이 PC에 저장돼 있어요', 'bad']
    : !s.online
      ? ['📴 인터넷 끊김 — 이 PC에 저장해 두고, 연결되면 올려요', 'wait']
      : !s.loaded
        ? ['⏳ 문제를 불러오는 중…', 'wait']
        : s.pending
          ? ['⏳ 올리는 중…', 'wait']
          : ['✅ 내 계정에 저장됨', 'ok'];
  st.textContent = text;
  st.className = 'sync-state ' + cls;
  $('#sync-local').classList.toggle('hidden', !s.localOnly);
  $('#sync-local-n').textContent = `이 PC에만 있는 문제 ${s.localOnly}개`;
}

async function start() {
  // 비밀번호를 맞혀야 문제(정답)가 화면에 그려진다
  await requireTeacher();
  bind();
  load(null);
  $('#change-pw').addEventListener('click', async () => {
    if (!(await changePasswordDialog())) return;
    sync?.pushPassword();
    toast('비밀번호를 바꿨어요 🔑', 2500, 'ok');
  });
  $('#lock-btn').addEventListener('click', async () => {
    saveNow();
    lockTeacher();
    await sync?.settle(1500);
    location.href = 'index.html';
  });
  // 처음 비밀번호(qwer1234)로 들어왔다면 바로 바꾸는 창
  if (SYNC_ON) startSync();
  const google = SYNC_ON && (async () => {
    if (!(await signIn())) return false;
    await sync.passwordReady();
    if (!isDefaultPassword()) return true;
    throw new Error('로그인됐어요. 계정에 저장된 비밀번호가 없으니 새 비밀번호를 정해 주세요.');
  });
  if (await promptChangeIfDefault({ google })) {
    sync?.pushPassword();
    toast('새 비밀번호로 바꿨어요. 다음부터는 새 비밀번호로 들어오세요 🔑', 3500, 'ok');
  }
}

start();
window.__gbTeacher = { parseQuestions, extractLines, get cur() { return cur; }, get sync() { return sync; } };
