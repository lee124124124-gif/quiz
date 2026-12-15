// 마인크래프트 느낌의 16x16 픽셀 블록 텍스처를 코드로 그린다(이미지 파일 없음).
import * as THREE from '../vendor/three.module.js';
import { mulberry32 } from './util.js';

export const TILE = 16;

export function rgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}
function shadeCh(c, f) {
  return f >= 0 ? c + (255 - c) * f : c * (1 + f);
}

/** ImageData에 직접 픽셀을 쓰는 버퍼 (fillRect 수십만 번보다 훨씬 빠름) */
export class PixelBuf {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.canvas = document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d');
    this.img = this.ctx.createImageData(w, h);
    this.d = this.img.data;
  }
  set(x, y, r, g, b, a = 255) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.d[i] = r;
    this.d[i + 1] = g;
    this.d[i + 2] = b;
    this.d[i + 3] = a;
  }
  setHex(x, y, hex, f = 0, a = 255) {
    const [r, g, b] = rgb(hex);
    this.set(x, y, shadeCh(r, f), shadeCh(g, f), shadeCh(b, f), a);
  }
  flush() {
    this.ctx.putImageData(this.img, 0, 0);
    return this.canvas;
  }
}

/**
 * 블록 한 칸(16x16)을 그린다.
 * fn(x, y, rng) 가 숫자를 돌려주면 밝기 보정, 정수 색(>1)을 {c:hex}로 돌려주면 그 색을 쓴다.
 */
export function paintTile(buf, ox, oy, hex, rng, opt = {}) {
  const { noise = 0.07, bevel = 0.1, size = TILE, fn = null } = opt;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let base = hex;
      let f = (rng() * 2 - 1) * noise;
      if (bevel) {
        if (x === 0 || y === 0) f += bevel * 0.55;
        else if (x === size - 1 || y === size - 1) f -= bevel;
      }
      if (fn) {
        const o = fn(x, y, rng);
        if (typeof o === 'number') f += o;
        else if (o && o.c != null) {
          base = o.c;
          if (o.f != null) f += o.f;
        }
      }
      buf.setHex(ox + x, oy + y, base, f);
    }
  }
}

export function canvasTexture(canvas, opt = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = opt.smooth ? THREE.LinearFilter : THREE.NearestFilter;
  if (opt.mip === false) {
    t.minFilter = opt.smooth ? THREE.LinearFilter : THREE.NearestFilter;
    t.generateMipmaps = false;
  } else {
    t.minFilter = THREE.LinearMipmapLinearFilter;
  }
  if (opt.repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(opt.repeat[0], opt.repeat[1]);
  }
  if (opt.anisotropy) t.anisotropy = opt.anisotropy;
  return t;
}

// ── 블록 종류 ───────────────────────────────────────────────────────
export const BLOCK = {
  grass: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0x62b443, rng, {
      noise: 0.1,
      bevel: 0.05,
      fn: (x, y, r) => (r() < 0.06 ? 0.16 : r() < 0.06 ? -0.14 : 0),
    }),
  grassFlower: (buf, ox, oy, rng) => {
    const fx = 3 + Math.floor(rng() * 9);
    const fy = 3 + Math.floor(rng() * 9);
    const col = [0xf2e14c, 0xf26b6b, 0xffffff, 0xb07cf2][Math.floor(rng() * 4)];
    paintTile(buf, ox, oy, 0x62b443, rng, {
      noise: 0.1,
      bevel: 0.05,
      fn: (x, y) => (Math.abs(x - fx) + Math.abs(y - fy) <= 1 ? { c: col } : 0),
    });
  },
  dirt: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0x8a5a36, rng, {
      noise: 0.12,
      bevel: 0.05,
      fn: (x, y, r) => (r() < 0.08 ? -0.18 : 0),
    }),
  grassSide: (buf, ox, oy, rng) => {
    const edge = [];
    for (let x = 0; x < TILE; x++) edge[x] = 3 + (rng() < 0.45 ? 1 : 0) + (rng() < 0.2 ? 1 : 0);
    paintTile(buf, ox, oy, 0x8a5a36, rng, {
      noise: 0.12,
      bevel: 0.04,
      fn: (x, y) => (y < edge[x] ? { c: 0x62b443 } : 0),
    });
  },
  stone: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0x8c8c8c, rng, {
      noise: 0.09,
      bevel: 0.08,
      fn: (x, y, r) => (r() < 0.07 ? -0.2 : 0),
    }),
  stoneBrick: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0x8f8f8f, rng, {
      noise: 0.06,
      bevel: 0,
      fn: (x, y) => {
        if (y === 7 || y === 15) return -0.3;
        if ((y < 7 && (x === 0 || x === 8)) || (y > 7 && (x === 4 || x === 12))) return -0.3;
        return 0;
      },
    }),
  gold: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0xf3c234, rng, {
      noise: 0.05,
      bevel: 0.16,
      fn: (x, y) => ((x + y) % 7 === 0 ? 0.22 : (x * 3 + y) % 11 === 0 ? -0.08 : 0),
    }),
  quartz: (buf, ox, oy, rng) => paintTile(buf, ox, oy, 0xeeeae2, rng, { noise: 0.03, bevel: 0.08 }),
  obsidian: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0x241d3a, rng, {
      noise: 0.12,
      bevel: 0.1,
      fn: (x, y, r) => (r() < 0.05 ? 0.35 : 0),
    }),
  planks: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0xb0844f, rng, {
      noise: 0.05,
      bevel: 0,
      fn: (x, y) => (y % 4 === 3 ? -0.25 : (y < 4 && x === 5) || (y >= 4 && y < 8 && x === 12) || (y >= 8 && y < 12 && x === 2) || (y >= 12 && x === 9) ? -0.2 : 0),
    }),
  logSide: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0x6b4a2c, rng, {
      noise: 0.06,
      bevel: 0,
      fn: (x) => (x % 4 === 1 ? -0.18 : x % 5 === 3 ? 0.08 : 0),
    }),
  logTop: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0xb8945a, rng, {
      noise: 0.05,
      bevel: 0,
      fn: (x, y) => {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        if (d > 6.5) return { c: 0x6b4a2c };
        return Math.round(d) % 2 === 0 ? -0.12 : 0;
      },
    }),
  leaves: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0x3e8f33, rng, {
      noise: 0.18,
      bevel: 0,
      fn: (x, y, r) => (r() < 0.12 ? -0.35 : 0),
    }),
  woolBlue: (buf, ox, oy, rng, alt) =>
    paintTile(buf, ox, oy, alt ? 0x3f86ee : 0x4a90f5, rng, {
      noise: 0.05,
      bevel: 0.06,
      fn: (x, y) => ((x + y * 2) % 6 === 0 ? -0.05 : 0),
    }),
  woolRed: (buf, ox, oy, rng, alt) =>
    paintTile(buf, ox, oy, alt ? 0xe8484a : 0xf25557, rng, {
      noise: 0.05,
      bevel: 0.06,
      fn: (x, y) => ((x + y * 2) % 6 === 0 ? -0.05 : 0),
    }),
  woolWhite: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0xf7f7f2, rng, {
      noise: 0.03,
      bevel: 0.05,
      fn: (x, y) => ((x + y * 2) % 6 === 0 ? -0.04 : 0),
    }),
  black: (buf, ox, oy, rng) => paintTile(buf, ox, oy, 0x2b2b2b, rng, { noise: 0.06, bevel: 0.08 }),
  white: (buf, ox, oy, rng) => paintTile(buf, ox, oy, 0xf2f2f2, rng, { noise: 0.03, bevel: 0.08 }),
  glow: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0xffd66b, rng, {
      noise: 0.12,
      bevel: 0,
      fn: (x, y, r) => (r() < 0.25 ? 0.3 : r() < 0.1 ? -0.25 : 0),
    }),
  water: (buf, ox, oy, rng) =>
    paintTile(buf, ox, oy, 0x3d7fd9, rng, {
      noise: 0.04,
      bevel: 0,
      fn: (x, y) => ((x + y * 3) % 9 === 0 ? 0.12 : 0),
    }),
  silver: (buf, ox, oy, rng) => paintTile(buf, ox, oy, 0xc8d0dc, rng, { noise: 0.05, bevel: 0.15 }),
  bronze: (buf, ox, oy, rng) => paintTile(buf, ox, oy, 0xcd7f32, rng, { noise: 0.06, bevel: 0.15 }),
};

const cache = new Map();
/** 한 종류 블록 텍스처(반복 가능). repeat = [u, v] */
export function blockTexture(name, repeat = null, seed = 7) {
  const key = name + ':' + (repeat ? repeat.join('x') : '') + ':' + seed;
  if (cache.has(key)) return cache.get(key);
  const buf = new PixelBuf(TILE, TILE);
  BLOCK[name](buf, 0, 0, mulberry32(seed + name.length * 31));
  const tex = canvasTexture(buf.flush(), { repeat });
  cache.set(key, tex);
  return tex;
}

/** 블록 여러 칸짜리 텍스처 (예: 섬 옆면 = 맨 윗줄 잔디옆면 + 아래 흙) */
export function stripTexture(widthBlocks, rows, seed = 3) {
  const buf = new PixelBuf(widthBlocks * TILE, rows.length * TILE);
  const rng = mulberry32(seed);
  rows.forEach((name, r) => {
    for (let i = 0; i < widthBlocks; i++) BLOCK[name](buf, i * TILE, r * TILE, rng);
  });
  return canvasTexture(buf.flush());
}

/** 세로 하늘 그라데이션 */
export function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#5fb6ff');
  grd.addColorStop(0.55, '#a8dbff');
  grd.addColorStop(1, '#d9f1ff');
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 캐릭터 그림자로 쓰는 동그란 반투명 텍스처 */
let blobTex = null;
export function blobShadowTexture() {
  if (blobTex) return blobTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.45)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  blobTex = new THREE.CanvasTexture(c);
  return blobTex;
}

/** 픽셀 숫자(시상대 앞면용) */
export function numberBlockTexture(num, baseName) {
  const buf = new PixelBuf(TILE, TILE);
  BLOCK[baseName](buf, 0, 0, mulberry32(num * 13));
  const glyphs = {
    1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
    3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  };
  const gph = glyphs[num];
  for (let y = 0; y < 7; y++)
    for (let x = 0; x < 5; x++) if (gph[y][x] === '#') buf.setHex(5 + x, 4 + y, 0xffffff, 0);
  return canvasTexture(buf.flush());
}
