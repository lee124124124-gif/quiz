// 정면의 대형 전광판. 1280x640 캔버스에 그린 뒤 3D 평면에 텍스처로 붙인다.
// 교사 화면과 학생 화면이 같은 코드로 같은 내용을 그린다.
import * as THREE from '../vendor/three.module.js';
import { FONT } from './util.js';
import { roundRect } from './character.js';

const W = 1280;
const H = 640;
const GOLD = '#ffd23f';
const BLUE = '#3b82f6';
const RED = '#ef4444';

/* global qrcode */
const qrCache = new Map();
/** qrcode-generator로 QR 모듈을 그린 캔버스 (흰 여백 포함) */
export function qrCanvas(text, px = 8) {
  const key = text + '|' + px;
  if (qrCache.has(key)) return qrCache.get(key);
  const lib = window.qrcode;
  const c = document.createElement('canvas');
  if (!lib) {
    c.width = c.height = 10;
    return c;
  }
  lib.stringToBytes = lib.stringToBytesFuncs['UTF-8'];
  const qr = lib(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 2;
  c.width = c.height = (n + quiet * 2) * px;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#111';
  for (let r = 0; r < n; r++)
    for (let col = 0; col < n; col++) if (qr.isDark(r, col)) g.fillRect((col + quiet) * px, (r + quiet) * px, px, px);
  qrCache.set(key, c);
  return c;
}

function font(size, weight = 700) {
  return `${weight} ${size}px ${FONT}`;
}

/** 한국어도 자연스럽게 줄바꿈 (띄어쓰기 우선, 너무 긴 단어는 글자 단위) */
export function wrapText(g, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    const tokens = para.split(/(\s+)/).filter((t) => t.length);
    let line = '';
    for (const tok of tokens) {
      if (g.measureText(line + tok).width <= maxW) {
        line += tok;
        continue;
      }
      if (/^\s+$/.test(tok)) {
        out.push(line);
        line = '';
        continue;
      }
      if (line.trim()) out.push(line.trimEnd());
      line = '';
      if (g.measureText(tok).width <= maxW) {
        line = tok;
      } else {
        for (const ch of Array.from(tok)) {
          if (g.measureText(line + ch).width > maxW) {
            out.push(line);
            line = ch;
          } else line += ch;
        }
      }
    }
    out.push(line.trimEnd());
  }
  while (out.length > 1 && out[out.length - 1] === '') out.pop();
  return out;
}

/** 상자 안에 들어가는 가장 큰 글자 크기를 찾는다 */
export function fitText(g, text, maxW, maxH, maxSize, minSize, weight = 700, lh = 1.3) {
  let size = maxSize;
  let lines = [];
  while (size >= minSize) {
    g.font = font(size, weight);
    lines = wrapText(g, text, maxW);
    if (lines.length * size * lh <= maxH) return { size, lines };
    size -= 2;
  }
  g.font = font(minSize, weight);
  lines = wrapText(g, text, maxW);
  const maxLines = Math.max(1, Math.floor(maxH / (minSize * lh)));
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, '…');
  }
  return { size: minSize, lines };
}

function drawLines(g, lines, cx, cy, size, lh = 1.3) {
  const total = lines.length * size * lh;
  let y = cy - total / 2 + (size * lh) / 2;
  for (const l of lines) {
    g.fillText(l, cx, y);
    y += size * lh;
  }
}

function chip(g, text, x, y, bg, fg = '#1b1b1b', size = 34, align = 'left') {
  g.font = font(size);
  const w = g.measureText(text).width + size * 1.1;
  const hgt = size * 1.6;
  const x0 = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
  g.fillStyle = 'rgba(0,0,0,0.35)';
  roundRect(g, x0 + 4, y + 6, w, hgt, 12);
  g.fill();
  g.fillStyle = bg;
  roundRect(g, x0, y, w, hgt, 12);
  g.fill();
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x0 + w / 2, y + hgt / 2 + 1);
  return w;
}

function drawO(g, cx, cy, r, color, lw) {
  g.lineWidth = lw;
  g.strokeStyle = color;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.stroke();
}
function drawX(g, cx, cy, r, color, lw) {
  g.lineWidth = lw;
  g.strokeStyle = color;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(cx - r, cy - r);
  g.lineTo(cx + r, cy + r);
  g.moveTo(cx + r, cy - r);
  g.lineTo(cx - r, cy + r);
  g.stroke();
  g.lineCap = 'butt';
}

export class ScreenDisplay {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.g = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.state = { ph: 'boot' };
    this.dirty = true;
    this.lastDraw = 0;
  }

  setState(s) {
    this.state = s;
    this.dirty = true;
  }

  /** 남은 시간(ms) */
  remain(now) {
    const s = this.state;
    if (s.paused) return s.pausedRemain ?? 0;
    if (!s.endsAt) return 0;
    return Math.max(0, s.endsAt - now);
  }

  /** 애니메이션이 필요한 화면은 10fps로, 나머지는 바뀔 때만 다시 그린다 */
  update(now) {
    const anim = ['intro', 'question', 'judging', 'final', 'boot'].includes(this.state.ph);
    if (!this.dirty && !(anim && now - this.lastDraw > 100)) return;
    this.dirty = false;
    this.lastDraw = now;
    this.draw(now);
    this.texture.needsUpdate = true;
  }

  background(g) {
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, '#0d1b4a');
    grd.addColorStop(1, '#1b2f7a');
    g.fillStyle = grd;
    g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.035)';
    for (let y = 0; y < H; y += 32) for (let x = (y / 32) % 2 ? 16 : 0; x < W; x += 32) g.fillRect(x, y, 16, 16);
    g.strokeStyle = GOLD;
    g.lineWidth = 8;
    g.strokeRect(10, 10, W - 20, H - 20);
    g.strokeStyle = 'rgba(255,210,63,0.35)';
    g.lineWidth = 2;
    g.strokeRect(24, 24, W - 48, H - 48);
  }

  header(g, s) {
    const mode = s.mode || 'main';
    if (mode === 'practice') chip(g, `🎯 연습 문제 ${s.qi + 1} / ${s.total}`, 44, 40, '#ff9f43', '#1b1b1b', 32);
    else if (mode === 'tie') chip(g, '⚔ 동점 결정전', 44, 40, RED, '#ffffff', 32);
    else if (s.total) chip(g, `문제 ${s.qi + 1} / ${s.total}`, 44, 40, GOLD, '#1b1b1b', 32);
    if (mode === 'practice') chip(g, '점수 없음', W - 44, 40, '#ffffff', '#1b1b1b', 32, 'right');
    else if (mode === 'tie') {
      g.font = font(30);
      chip(g, fitOne(g, (s.tie?.names || []).join(' vs '), 520, 30), W - 44, 40, '#ffffff', '#1b1b1b', 30, 'right');
    } else if (s.q) chip(g, `★ ${s.q.pts}점`, W - 44, 40, '#ffffff', '#1b1b1b', 32, 'right');
  }

  draw(now) {
    const g = this.g;
    const s = this.state;
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    this.background(g);
    const fn = this['draw_' + s.ph] || this.draw_boot;
    fn.call(this, g, s, now);
    if (s.paused && (s.ph === 'question' || s.ph === 'intro')) {
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff';
      g.font = font(96);
      g.textAlign = 'center';
      g.fillText('⏸ 잠시 멈춤', W / 2, H / 2);
    }
    g.restore();
  }

  draw_boot(g, s, now) {
    g.fillStyle = GOLD;
    g.font = font(110);
    g.fillText('🔔 도전! 골든벨', W / 2, H / 2 - 30);
    g.fillStyle = '#fff';
    g.font = font(40, 400);
    const dots = '.'.repeat(1 + (Math.floor(now / 400) % 3));
    g.fillText('연결하는 중' + dots, W / 2, H / 2 + 80);
  }

  draw_lobby(g, s) {
    const hasJoin = s.join && s.join.url;
    if (hasJoin) {
      const qr = qrCanvas(s.join.url, 8);
      const size = 380;
      g.fillStyle = '#fff';
      roundRect(g, 60, 150, size + 24, size + 24, 18);
      g.fill();
      g.imageSmoothingEnabled = false;
      g.drawImage(qr, 72, 162, size, size);
      g.imageSmoothingEnabled = true;
      const cx = 820;
      g.fillStyle = GOLD;
      g.font = font(92);
      g.fillText('🔔 도전! 골든벨', cx, 110);
      g.fillStyle = '#fff';
      g.font = font(40);
      g.fillText(fitOne(g, s.title || '', 720, 40), cx, 200);
      g.font = font(30, 400);
      g.fillStyle = '#cfe0ff';
      g.fillText('① 휴대폰 카메라로 왼쪽 QR 코드를 찍거나', cx, 280);
      g.fillText('② 주소창에 아래 주소를 입력하세요', cx, 325);
      g.font = font(26, 400);
      g.fillStyle = '#fff';
      g.fillText(fitOne(g, s.join.url.replace(/^https?:\/\//, ''), 760, 26), cx, 372);
      g.font = font(34);
      g.fillStyle = '#cfe0ff';
      g.fillText('방 코드', cx - 170, 462);
      g.fillStyle = GOLD;
      g.font = font(96);
      g.fillText(s.join.code, cx + 80, 462);
      chip(g, `참가자 ${s.count || 0}명`, cx, 530, '#4ade80', '#08311a', 36, 'center');
    } else {
      g.fillStyle = GOLD;
      g.font = font(110);
      g.fillText('🔔 도전! 골든벨', W / 2, 210);
      g.fillStyle = '#fff';
      g.font = font(44);
      g.fillText(fitOne(g, s.title || '', 1100, 44), W / 2, 320);
      g.font = font(36, 400);
      g.fillStyle = '#cfe0ff';
      g.fillText('선생님이 시작하면 문제가 나와요! 자유롭게 돌아다녀 보세요', W / 2, 420);
      chip(g, `참가자 ${s.count || 0}명`, W / 2, 490, '#4ade80', '#08311a', 36, 'center');
    }
  }

  draw_intro(g, s, now) {
    this.header(g, s);
    const mode = s.mode || 'main';
    g.fillStyle = mode === 'tie' ? '#ff8a8a' : mode === 'practice' ? '#ffb86b' : GOLD;
    g.font = font(mode === 'main' ? 150 : 120);
    g.fillText(mode === 'practice' ? `연습 문제 ${s.qi + 1}` : mode === 'tie' ? '⚔ 동점 결정전' : `문제 ${s.qi + 1}`, W / 2, 250);
    g.fillStyle = '#fff';
    g.font = font(44);
    let sub = `★ ${s.q?.pts ?? 0}점   ⏱ ${s.q?.time ?? 0}초`;
    if (mode === 'practice') sub = `점수 없이 움직임을 연습해요   ⏱ ${s.q?.time ?? 0}초`;
    if (mode === 'tie') sub = `공동 ${s.tie?.rank ?? 1}위: ${(s.tie?.names || []).join(' vs ')}`;
    g.fillText(fitOne(g, sub, W - 160, 44), W / 2, 380);
    const r = Math.ceil(this.remain(now) / 1000);
    if (r > 0) {
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.beginPath();
      g.arc(W / 2, 500, 62, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#fff';
      g.font = font(80);
      g.fillText(String(r), W / 2, 504);
    }
  }

  draw_question(g, s, now) {
    this.header(g, s);
    // 문제 판
    g.fillStyle = 'rgba(255,255,255,0.96)';
    roundRect(g, 50, 120, W - 100, 360, 22);
    g.fill();
    g.fillStyle = '#16213e';
    const { size, lines } = fitText(g, s.q?.text || '', W - 180, 320, 72, 28);
    g.font = font(size);
    drawLines(g, lines, W / 2, 300, size);

    // 타이머 막대
    const total = (s.q?.time || 1) * 1000;
    const rem = this.remain(now);
    const frac = Math.max(0, Math.min(1, rem / total));
    const secs = Math.ceil(rem / 1000);
    const urgent = secs <= 5;
    g.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(g, 200, 505, W - 400, 34, 17);
    g.fill();
    g.fillStyle = urgent ? RED : GOLD;
    if (frac > 0) {
      roundRect(g, 200, 505, Math.max(34, (W - 400) * frac), 34, 17);
      g.fill();
    }
    // 남은 초
    const pulse = urgent ? 1 + 0.08 * Math.sin(now / 80) : 1;
    g.fillStyle = urgent ? RED : '#ffffff';
    g.beginPath();
    g.arc(W / 2, 580, 46 * pulse, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = urgent ? '#fff' : '#16213e';
    g.font = font(52);
    g.fillText(String(secs), W / 2, 583);
    // O / X 안내
    g.font = font(34);
    g.fillStyle = '#9cc3ff';
    g.textAlign = 'left';
    g.fillText('⭕ 맞으면 왼쪽', 60, 582);
    g.textAlign = 'right';
    g.fillStyle = '#ffb3b3';
    g.fillText('틀리면 오른쪽 ❌', W - 60, 582);
    g.textAlign = 'center';
  }

  draw_judging(g, s, now) {
    this.header(g, s);
    g.fillStyle = 'rgba(255,255,255,0.15)';
    roundRect(g, 50, 120, W - 100, 200, 22);
    g.fill();
    g.fillStyle = '#e6eeff';
    const { size, lines } = fitText(g, s.q?.text || '', W - 180, 170, 48, 24, 400);
    g.font = font(size, 400);
    drawLines(g, lines, W / 2, 220, size);
    const k = 1 + 0.06 * Math.sin(now / 90);
    g.save();
    g.translate(W / 2, 460);
    g.scale(k, k);
    g.fillStyle = GOLD;
    g.font = font(110);
    g.fillText('정답은' + '.'.repeat(1 + (Math.floor(now / 250) % 3)) + '?', 0, 0);
    g.restore();
  }

  draw_reveal(g, s) {
    this.header(g, s);
    const isO = s.ans === 'O';
    const col = isO ? BLUE : RED;
    // 큰 O / X
    g.fillStyle = 'rgba(255,255,255,0.95)';
    roundRect(g, 60, 120, 400, 400, 30);
    g.fill();
    if (isO) drawO(g, 260, 320, 130, col, 46);
    else drawX(g, 260, 320, 120, col, 50);
    // 오른쪽 설명
    g.textAlign = 'left';
    g.fillStyle = col === BLUE ? '#9cc3ff' : '#ffb3b3';
    g.font = font(70);
    g.fillText(`정답은 ${s.ans}!`, 510, 175);
    g.fillStyle = '#ffffff';
    const exp = s.exp || s.q?.text || '';
    const { size, lines } = fitText(g, exp, 700, 200, 40, 22, s.exp ? 700 : 400);
    g.font = font(size, s.exp ? 700 : 400);
    let y = 260 + size / 2;
    if (!s.exp) g.fillStyle = '#cfe0ff';
    for (const l of lines) {
      g.fillText(l, 510, y);
      y += size * 1.3;
    }
    g.textAlign = 'center';
    // 통계 막대
    const st = s.stats || { O: 0, X: 0, N: 0 };
    const tot = Math.max(1, st.O + st.X + st.N);
    const bx = 510, bw = 700, by = 470;
    g.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(g, bx, by, bw, 44, 12);
    g.fill();
    let x = bx;
    for (const [k, c] of [['O', BLUE], ['X', RED], ['N', '#6b7280']]) {
      const w = (st[k] / tot) * bw;
      if (w > 0) {
        g.fillStyle = c;
        g.fillRect(x, by, w, 44);
        x += w;
      }
    }
    g.font = font(30);
    g.fillStyle = '#fff';
    g.fillText(`⭕ ${st.O}명    ❌ ${st.X}명    미선택 ${st.N}명`, bx + bw / 2, by + 80);
    chip(g, `🎉 정답자 ${st.correct ?? (isO ? st.O : st.X)}명`, 260, 548, GOLD, '#1b1b1b', 34, 'center');
  }

  draw_ranking(g, s) {
    g.fillStyle = GOLD;
    g.font = font(70);
    g.fillText(s.last ? '🏁 마지막 문제까지 끝!' : '🏅 현재 순위', W / 2, 90);
    this.rankList(g, s.top || [], 160, 10);
    if (s.total) {
      g.font = font(28, 400);
      g.fillStyle = '#cfe0ff';
      g.fillText(s.last ? '잠시 후 최종 결과를 발표합니다!' : `${s.qi + 1} / ${s.total} 문제 완료`, W / 2, H - 50);
    }
  }

  rankList(g, top, y0, max) {
    const rows = top.slice(0, max);
    const colW = 560;
    const rowH = 76;
    rows.forEach((p, i) => {
      const col = i < 5 ? 0 : 1;
      const row = i % 5;
      const x = col === 0 ? 70 : 70 + colW + 30;
      const y = y0 + row * rowH;
      g.fillStyle = i < 3 ? 'rgba(255,210,63,0.18)' : 'rgba(255,255,255,0.08)';
      roundRect(g, x, y, colW, rowH - 12, 14);
      g.fill();
      const badge = p.rank === 1 ? GOLD : p.rank === 2 ? '#c8d0dc' : p.rank === 3 ? '#cd7f32' : '#3b4a7a';
      g.fillStyle = badge;
      g.beginPath();
      g.arc(x + 38, y + (rowH - 12) / 2, 26, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = p.rank <= 3 ? '#1b1b1b' : '#fff';
      g.font = font(30);
      g.fillText(String(p.rank), x + 38, y + (rowH - 12) / 2 + 1);
      g.textAlign = 'left';
      g.fillStyle = '#fff';
      g.font = font(34);
      g.fillText(fitOne(g, p.name, 330, 34), x + 82, y + (rowH - 12) / 2 + 1);
      g.textAlign = 'right';
      g.fillStyle = GOLD;
      g.fillText(`${p.score}점`, x + colW - 22, y + (rowH - 12) / 2 + 1);
      g.textAlign = 'center';
    });
    if (!rows.length) {
      g.fillStyle = '#cfe0ff';
      g.font = font(36, 400);
      g.fillText('아직 참가자가 없어요', W / 2, y0 + 120);
    }
  }

  draw_final(g, s, now) {
    g.fillStyle = GOLD;
    const k = 1 + 0.04 * Math.sin(now / 180);
    g.save();
    g.translate(W / 2, 82);
    g.scale(k, k);
    g.font = font(76);
    g.fillText('🏆 최종 순위 🏆', 0, 0);
    g.restore();
    const top = s.top || [];
    const slots = [
      { idx: 1, x: W / 2 - 360, h: 150, c: '#c8d0dc' },
      { idx: 0, x: W / 2, h: 210, c: GOLD },
      { idx: 2, x: W / 2 + 360, h: 110, c: '#cd7f32' },
    ];
    const baseY = 470;
    for (const sl of slots) {
      // 0점은 시상대에 세우지 않는다 (3D 시상대와 같게)
      const p = top[sl.idx] && top[sl.idx].score > 0 ? top[sl.idx] : null;
      g.fillStyle = sl.c;
      roundRect(g, sl.x - 150, baseY - sl.h, 300, sl.h, 14);
      g.fill();
      g.fillStyle = '#1b1b1b';
      g.font = font(64);
      g.fillText(p ? String(p.rank) : '', sl.x, baseY - sl.h / 2 + 4);
      if (!p) continue;
      g.fillStyle = '#fff';
      g.font = font(40);
      g.fillText(fitOne(g, p.name, 300, 40), sl.x, baseY - sl.h - 70);
      g.fillStyle = GOLD;
      g.font = font(34);
      g.fillText(`${p.score}점`, sl.x, baseY - sl.h - 28);
    }
    const rest = top.slice(3, 8);
    if (rest.length) {
      g.font = font(26, 400);
      g.fillStyle = '#cfe0ff';
      g.fillText(rest.map((p) => `${p.rank}위 ${p.name} ${p.score}점`).join('   ·   '), W / 2, 530, W - 120);
    }
    g.fillStyle = '#fff';
    g.font = font(40);
    g.fillText('🎉 모두 수고했어요! 축하합니다! 🎉', W / 2, 590);
  }
}

function fitOne(g, text, maxW, size) {
  if (g.measureText(text).width <= maxW) return text;
  let t = Array.from(text);
  while (t.length > 1 && g.measureText(t.join('') + '…').width > maxW) t.pop();
  void size;
  return t.join('') + '…';
}
