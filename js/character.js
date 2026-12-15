// 블록 캐릭터. 마인크래프트 비율(머리 8, 몸 12, 팔다리 12 픽셀, 1픽셀 = 1/16 블록).
// 모든 텍스처는 8x8, 8x12 같은 아주 작은 캔버스에 직접 그린다.
import * as THREE from '../vendor/three.module.js';
import { mulberry32, hashStr, FONT } from './util.js';
import { blobShadowTexture } from './textures.js';

const PX = 1 / 16;

export const SKINS = [0xf8d9bd, 0xefc39b, 0xdca577, 0xbb8257, 0x8e5c3c, 0x5e3b26];
export const HAIR_COLORS = [0x2a1c14, 0x5b3a22, 0x93602f, 0xe2b04a, 0xf1ead4, 0xd8463f, 0x3f74d9, 0x8b4ad9, 0x36b779, 0xf28cbc];
export const SHIRTS = [0x2f6fde, 0xe23b3b, 0x2fb653, 0xf2c230, 0x9b4de0, 0xff8a2a, 0x18b7c9, 0xf25fa8, 0x353b46, 0xf4f4f4];
export const PANTS = [0x2b3a67, 0x3a3a3a, 0x6b4a2b, 0x2f7d3a, 0x7a1f2b, 0x5e6573, 0x1d6fa3, 0xdad2bf];
export const HAIR_STYLES = ['짧은 머리', '앞머리', '긴 머리', '삐죽 머리', '까까머리', '양갈래'];
export const FACES = ['기본', '웃음', '선글라스', '반짝 눈', '윙크'];
export const HATS = ['없음', '야구모자', '비니', '파티모자', '토끼 귀', '헤드폰', '왕관', '꽃'];

const KEYS = { s: SKINS.length, hs: HAIR_STYLES.length, hc: HAIR_COLORS.length, f: FACES.length, sh: SHIRTS.length, p: PANTS.length, h: HATS.length };

export function normalizeAvatar(a) {
  const out = {};
  for (const [k, n] of Object.entries(KEYS)) {
    const v = Number(a && a[k]);
    out[k] = Number.isInteger(v) && v >= 0 && v < n ? v : 0;
  }
  return out;
}

export function randomAvatar(rng = Math.random) {
  const pick = (n) => Math.floor(rng() * n);
  return {
    s: pick(SKINS.length),
    hs: pick(HAIR_STYLES.length),
    hc: pick(HAIR_COLORS.length),
    f: pick(FACES.length),
    sh: pick(SHIRTS.length),
    p: pick(PANTS.length),
    h: rng() < 0.45 ? 0 : 1 + pick(HATS.length - 1),
  };
}

// ── 작은 픽셀 캔버스 ─────────────────────────────────────────────────
function shade(hex, f) {
  let r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
  if (f >= 0) { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  else { r *= 1 + f; g *= 1 + f; b *= 1 + f; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}
function pixTex(w, h, fn, rng, noise = 0.05) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = fn(x, y);
      if (v == null) continue;
      g.fillStyle = shade(v, (rng() * 2 - 1) * noise);
      g.fillRect(x, y, 1, 1);
    }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}
function mirrorX(fn, w) {
  return (x, y) => fn(w - 1 - x, y);
}

// 머리 모양별 "머리카락인가?" 판정. side는 x=0이 얼굴 쪽.
const HAIR = [
  { // 짧은 머리
    front: (x, y) => y <= 1 || (y === 2 && (x === 0 || x === 7)),
    side: (x, y) => y <= 2 || (y <= 4 && x >= 4) || (y === 3 && x >= 3),
    back: (x, y) => y <= 5,
  },
  { // 앞머리
    front: (x, y) => y <= 2 || (y === 3 && (x <= 1 || x >= 6)),
    side: (x, y) => y <= 3 || (y <= 5 && x >= 3),
    back: (x, y) => y <= 6,
  },
  { // 긴 머리
    front: (x, y) => y <= 1 || x === 0 || x === 7 || (y === 2 && (x <= 2 || x >= 5)),
    side: (x, y) => !(x <= 2 && y >= 3 && y <= 6) || y === 7,
    back: () => true,
  },
  { // 삐죽 머리
    front: (x, y) => y <= 1 || (y === 2 && x % 3 === 0),
    side: (x, y) => y <= 2 || (y <= 4 && x >= 4),
    back: (x, y) => y <= 5,
  },
  { // 까까머리
    front: (x, y) => y === 0,
    side: (x, y) => y <= 1 || (y === 2 && x >= 5),
    back: (x, y) => y <= 3,
  },
  { // 양갈래
    front: (x, y) => y <= 1 || (y === 2 && x !== 3 && x !== 4) || ((x === 0 || x === 7) && y <= 5),
    side: (x, y) => y <= 3 || (y <= 6 && x >= 3),
    back: (x, y) => y <= 6,
  },
];

const EYE = 0x1e2a5a;
const WHITE = 0xffffff;

function faceFn(av) {
  const skin = SKINS[av.s];
  const hair = HAIR_COLORS[av.hc];
  const mouth = 0x9a4a3a;
  const style = HAIR[av.hs];
  const pts = new Map();
  const put = (x, y, c) => pts.set(x + ',' + y, c);
  switch (av.f) {
    case 1: // 웃음
      put(1, 4, EYE); put(2, 3, EYE); put(5, 3, EYE); put(6, 4, EYE);
      put(2, 5, mouth); put(5, 5, mouth); put(3, 6, 0xc0392b); put(4, 6, 0xc0392b);
      break;
    case 2: // 선글라스
      for (let x = 0; x < 8; x++) put(x, 3, 0x111111);
      put(1, 4, 0x2b2b2b); put(2, 4, 0x111111); put(5, 4, 0x2b2b2b); put(6, 4, 0x111111);
      put(1, 3, 0x555555); put(5, 3, 0x555555);
      put(4, 6, mouth); put(5, 6, mouth);
      break;
    case 3: // 반짝 눈
      put(1, 3, WHITE); put(2, 3, EYE); put(1, 4, EYE); put(2, 4, EYE);
      put(5, 3, WHITE); put(6, 3, EYE); put(5, 4, EYE); put(6, 4, EYE);
      put(0, 5, 0xf29a9a); put(7, 5, 0xf29a9a);
      put(3, 6, mouth); put(4, 6, mouth);
      break;
    case 4: // 윙크
      put(1, 4, WHITE); put(2, 4, EYE); put(5, 4, EYE); put(6, 4, EYE);
      put(2, 6, mouth); put(3, 6, mouth); put(4, 6, mouth); put(5, 5, mouth);
      break;
    default: // 기본
      put(1, 4, WHITE); put(2, 4, EYE); put(5, 4, EYE); put(6, 4, WHITE);
      put(3, 6, mouth); put(4, 6, mouth);
  }
  return (x, y) => {
    const p = pts.get(x + ',' + y);
    const blushOnHair = p === 0xf29a9a && style.front(x, y);
    if (p != null && !blushOnHair && !(style.front(x, y) && y < 3)) return p;
    return style.front(x, y) ? hair : skin;
  };
}

// 공유 지오메트리
const GEO = {};
function geo(w, h, d) {
  const k = w + 'x' + h + 'x' + d;
  if (!GEO[k]) GEO[k] = new THREE.BoxGeometry(w * PX, h * PX, d * PX);
  return GEO[k];
}
const lambert = (opt) => new THREE.MeshLambertMaterial(opt);

export class Character {
  /**
   * @param {object} avatar
   * @param {{name?:string, score?:number|null, teacher?:boolean, me?:boolean}} opt
   */
  constructor(avatar, opt = {}) {
    this.av = normalizeAvatar(avatar);
    this.teacher = !!opt.teacher;
    this.isMe = !!opt.me;
    this.disposables = [];
    this.group = new THREE.Group();
    this.rig = new THREE.Group();
    this.group.add(this.rig);
    this.pose = 'idle';
    this.walk = 0;
    this.anim = { lx: 0, rx: 0, alx: 0, arx: 0, alz: 0, arz: 0, hx: 0, by: 0, ry: 0 };
    this.emoteSprite = null;
    this.emoteUntil = 0;
    this.build();
    this.name = opt.name || '';
    this.score = opt.score ?? null;
    this.rankBadge = '';
    this.makeTag();

    // 발밑 그림자
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 1.1),
      new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false }),
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.03;
    sh.renderOrder = 1;
    this.shadow = sh;
    this.group.add(sh);
    this.disposables.push(sh.geometry, sh.material);

    if (this.isMe) this.addMeMarker();
  }

  track(x) {
    this.disposables.push(x);
    return x;
  }

  mats(list) {
    return list.map((t) => this.track(lambert({ map: this.track(t) })));
  }

  build() {
    const av = this.av;
    const rng = mulberry32(hashStr(JSON.stringify(av)));
    const skin = SKINS[av.s];
    const hair = HAIR_COLORS[av.hc];
    const shirt = SHIRTS[av.sh];
    const pants = PANTS[av.p];
    const style = HAIR[av.hs];
    const shoe = 0x3b3b3b;

    // 머리
    const sideR = (x, y) => (style.side(x, y) ? hair : skin);
    const headMats = this.mats([
      pixTex(8, 8, sideR, rng), // +x (얼굴 쪽이 캔버스 왼쪽)
      pixTex(8, 8, mirrorX(sideR, 8), rng), // -x
      pixTex(8, 8, () => (av.hs === 4 ? hair : hair), rng), // 위
      pixTex(8, 8, () => skin, rng), // 아래
      pixTex(8, 8, faceFn(av), rng, 0.03), // 앞(+z)
      pixTex(8, 8, (x, y) => (style.back(x, y) ? hair : skin), rng), // 뒤
    ]);
    this.head = new THREE.Group();
    this.head.position.y = 24 * PX;
    const headMesh = new THREE.Mesh(geo(8, 8, 8), headMats);
    headMesh.position.y = 4 * PX;
    this.head.add(headMesh);
    this.rig.add(this.head);

    // 몸통
    const stripe = av.sh % 2 === 1;
    const shirtFront = (x, y) => {
      if (y === 0 && (x === 3 || x === 4)) return skin;
      if (y === 1 && (x === 3 || x === 4)) return shade2(shirt, -0.25);
      if (stripe && (y === 5 || y === 6)) return shade2(shirt, 0.35);
      if (y >= 10) return shade2(shirt, -0.12);
      return shirt;
    };
    const shirtSide = (x, y) => (stripe && (y === 5 || y === 6) ? shade2(shirt, 0.35) : y >= 10 ? shade2(shirt, -0.12) : shirt);
    const bodyMats = this.mats([
      pixTex(4, 12, shirtSide, rng),
      pixTex(4, 12, shirtSide, rng),
      pixTex(8, 4, () => shirt, rng),
      pixTex(8, 4, () => shirt, rng),
      pixTex(8, 12, shirtFront, rng),
      pixTex(8, 12, shirtSide, rng),
    ]);
    const body = new THREE.Mesh(geo(8, 12, 4), bodyMats);
    body.position.y = 18 * PX;
    this.rig.add(body);

    // 팔 (윗부분 소매 + 손)
    const armSide = (x, y) => (y < 4 ? (stripe && y === 3 ? shade2(shirt, 0.35) : shirt) : y >= 11 ? shade2(skin, -0.08) : skin);
    const armTex = pixTex(4, 12, armSide, rng);
    const armTop = pixTex(4, 4, () => shirt, rng);
    const armBot = pixTex(4, 4, () => skin, rng);
    this.disposables.push(armTex, armTop, armBot);
    const armMat = this.track(lambert({ map: armTex }));
    const armMats = [armMat, armMat, this.track(lambert({ map: armTop })), this.track(lambert({ map: armBot })), armMat, armMat];
    this.armL = new THREE.Group();
    this.armR = new THREE.Group();
    this.armL.position.set(-6 * PX, 22 * PX, 0);
    this.armR.position.set(6 * PX, 22 * PX, 0);
    for (const a of [this.armL, this.armR]) {
      const m = new THREE.Mesh(geo(4, 12, 4), armMats);
      m.position.y = -4 * PX;
      a.add(m);
      this.rig.add(a);
    }

    // 다리 (바지 + 신발)
    const legSide = (x, y) => (y >= 10 ? shoe : y === 0 ? shade2(pants, -0.15) : pants);
    const legTex = pixTex(4, 12, legSide, rng);
    const legTop = pixTex(4, 4, () => pants, rng);
    const legBot = pixTex(4, 4, () => shoe, rng);
    this.disposables.push(legTex, legTop, legBot);
    const legMat = this.track(lambert({ map: legTex }));
    const legMats = [legMat, legMat, this.track(lambert({ map: legTop })), this.track(lambert({ map: legBot })), legMat, legMat];
    this.legL = new THREE.Group();
    this.legR = new THREE.Group();
    this.legL.position.set(-2 * PX, 12 * PX, 0);
    this.legR.position.set(2 * PX, 12 * PX, 0);
    for (const l of [this.legL, this.legR]) {
      const m = new THREE.Mesh(geo(4, 12, 4), legMats);
      m.position.y = -6 * PX;
      l.add(m);
      this.rig.add(l);
    }

    this.buildHairExtras(hair, rng);
    this.buildHat(rng);
  }

  solid(hex, w, h, d, x, y, z, parent) {
    const m = new THREE.Mesh(geo(w, h, d), this.track(lambert({ color: hex })));
    m.position.set(x * PX, y * PX, z * PX);
    (parent || this.head).add(m);
    return m;
  }

  buildHairExtras(hair) {
    const hs = this.av.hs;
    if (hs === 2) {
      // 긴 머리: 뒤로 늘어진 머리카락
      this.solid(hair, 8, 6, 1, 0, -2, -4.5);
    } else if (hs === 3) {
      // 삐죽 머리: 위로 솟은 뾰족 블록
      this.solid(hair, 2, 2, 2, -2.5, 9, 1);
      this.solid(hair, 2, 3, 2, 0.5, 9.5, -0.5);
      this.solid(hair, 2, 2, 2, 2.5, 9, 1.5);
      this.solid(hair, 2, 2, 2, -0.5, 9, -2.5);
    } else if (hs === 5) {
      // 양갈래: 양쪽에 묶은 머리
      this.solid(hair, 2, 5, 2, -5, 2, -2);
      this.solid(hair, 2, 5, 2, 5, 2, -2);
      this.solid(0xf25fa8, 2, 1, 2, -5, 5, -2);
      this.solid(0xf25fa8, 2, 1, 2, 5, 5, -2);
    }
  }

  buildHat() {
    const h = this.av.h;
    const shirt = SHIRTS[this.av.sh];
    if (h === 1) {
      // 야구모자
      this.solid(shirt, 9, 2.5, 9, 0, 8.6, 0);
      this.solid(shade2n(shirt, -0.2), 8, 1, 4, 0, 7.6, 6);
    } else if (h === 2) {
      // 비니
      this.solid(0xd8463f, 9, 3, 9, 0, 8.2, 0);
      this.solid(0xf4f4f4, 9.2, 1, 9.2, 0, 6.9, 0);
      this.solid(0xf4f4f4, 2, 2, 2, 0, 10.5, 0);
    } else if (h === 3) {
      // 파티모자
      const cone = new THREE.Mesh(new THREE.ConeGeometry(3.6 * PX, 7 * PX, 4), this.track(lambert({ color: 0xf2c230 })));
      this.track(cone.geometry);
      cone.position.set(0, 11.5 * PX, 0);
      cone.rotation.y = Math.PI / 4;
      this.head.add(cone);
      this.solid(0xe23b3b, 1.6, 1.6, 1.6, 0, 15.3, 0);
    } else if (h === 4) {
      // 토끼 귀
      this.solid(0xffffff, 2, 6, 1, -2, 11, 0);
      this.solid(0xffffff, 2, 6, 1, 2, 11, 0);
      this.solid(0xf5a3c0, 1, 4, 0.4, -2, 11, 0.6);
      this.solid(0xf5a3c0, 1, 4, 0.4, 2, 11, 0.6);
    } else if (h === 5) {
      // 헤드폰
      this.solid(0x333333, 10, 1, 2, 0, 8.6, 0);
      this.solid(0x333333, 1, 3, 2, -4.6, 7, 0);
      this.solid(0x333333, 1, 3, 2, 4.6, 7, 0);
      this.solid(0xe23b3b, 1.5, 3.5, 3.5, -5, 4.5, 0);
      this.solid(0xe23b3b, 1.5, 3.5, 3.5, 5, 4.5, 0);
    } else if (h === 6) {
      // 왕관
      const gold = 0xf3c234;
      this.solid(gold, 9, 2, 9, 0, 8.4, 0);
      for (const [x, z] of [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5], [0, 3.5], [0, -3.5]])
        this.solid(gold, 1.6, 2, 1.6, x, 10.2, z);
      this.solid(0xe23b3b, 1.4, 1.4, 0.6, 0, 8.4, 4.6);
    } else if (h === 7) {
      // 꽃
      this.solid(0xf25fa8, 3, 3, 1, 3, 7.5, 3.6);
      this.solid(0xf2e14c, 1.2, 1.2, 1.2, 3, 7.5, 4);
    }
  }

  addMeMarker() {
    // 발밑 노란 링
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.78, 24),
      new THREE.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    this.group.add(ring);
    this.ring = ring;
    this.disposables.push(ring.geometry, ring.material);
  }

  // ── 이름표 ─────────────────────────────────────────────
  makeTag() {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 96;
    this.tagCanvas = c;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    this.tagTex = tex;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    spr.scale.set(2.5, 0.75, 1);
    spr.position.y = 2.55;
    spr.renderOrder = 10;
    this.tag = spr;
    this.group.add(spr);
    this.disposables.push(tex, spr.material);
    this.drawTag();
  }

  setTag(name, score, rankBadge = '') {
    if (name === this.name && score === this.score && rankBadge === this.rankBadge) return;
    this.name = name;
    this.score = score;
    this.rankBadge = rankBadge;
    this.drawTag();
  }

  drawTag() {
    const c = this.tagCanvas;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    const label = (this.teacher ? '👑 ' : this.rankBadge ? this.rankBadge + ' ' : '') + (this.name || '');
    g.font = `700 34px ${FONT}`;
    const tw = Math.min(300, g.measureText(label).width + 28);
    const x0 = (c.width - tw) / 2;
    g.fillStyle = this.teacher ? 'rgba(120,70,0,0.82)' : this.isMe ? 'rgba(20,60,160,0.82)' : 'rgba(0,0,0,0.55)';
    roundRect(g, x0, 4, tw, 46, 10);
    g.fill();
    if (this.isMe || this.teacher) {
      g.lineWidth = 3;
      g.strokeStyle = this.teacher ? '#ffd34d' : '#ffe14d';
      g.stroke();
    }
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, c.width / 2, 28, 290);
    if (this.score != null && !this.teacher) {
      g.font = `700 28px ${FONT}`;
      const s = `★ ${this.score}`;
      const sw = g.measureText(s).width + 20;
      g.fillStyle = 'rgba(0,0,0,0.5)';
      roundRect(g, (c.width - sw) / 2, 56, sw, 34, 8);
      g.fill();
      g.fillStyle = '#ffe14d';
      g.fillText(s, c.width / 2, 74);
    }
    this.tagTex.needsUpdate = true;
  }

  // ── 이모트(머리 위 말풍선) ─────────────────────────────
  showEmote(emoji, now) {
    if (!this.emoteSprite) {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      spr.scale.set(1.1, 1.1, 1);
      spr.renderOrder = 11;
      this.group.add(spr);
      this.emoteSprite = spr;
      this.emoteCanvas = c;
      this.disposables.push(tex, spr.material);
    }
    const g = this.emoteCanvas.getContext('2d');
    g.clearRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(255,255,255,0.95)';
    roundRect(g, 8, 8, 112, 96, 22);
    g.fill();
    g.beginPath();
    g.moveTo(50, 102);
    g.lineTo(64, 122);
    g.lineTo(78, 102);
    g.fill();
    g.font = `64px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(emoji, 64, 60);
    this.emoteSprite.material.map.needsUpdate = true;
    this.emoteSprite.visible = true;
    this.emoteUntil = now + 2600;
  }

  setPose(p) {
    this.pose = p || 'idle';
  }

  /** 팔 휘두르기 시작 */
  swing(nowMs) {
    this.swingAt = nowMs;
  }

  /** 맞아서 움찔 */
  flinch(nowMs) {
    this.flinchAt = nowMs;
  }

  /**
   * @param {number} dt 초
   * @param {number} t 누적 시간(초)
   * @param {number} speed 수평 이동 속도
   * @param {boolean} airborne 공중에 떠 있는지
   */
  update(dt, t, speed, airborne, nowMs) {
    const a = this.anim;
    this.walk += dt * Math.min(speed, 9) * 2.3;
    const amp = Math.min(1, speed / 4) * 0.85;
    const sw = Math.sin(this.walk) * amp;
    let lx = sw, rx = -sw, alx = -sw, arx = sw, alz = 0, arz = 0, hx = 0, by = 0, ry = 0;
    const idle = amp < 0.05;
    switch (this.pose) {
      case 'cheer':
        alx = -2.8 + Math.sin(t * 14) * 0.3;
        arx = -2.8 - Math.sin(t * 14) * 0.3;
        alz = -0.3;
        arz = 0.3;
        if (idle) by = Math.abs(Math.sin(t * 7)) * 0.28;
        break;
      case 'sad':
        hx = 0.45;
        alx = 0.15;
        arx = 0.15;
        alz = 0.06;
        arz = -0.06;
        break;
      case 'dance':
        alx = -2.6 + Math.sin(t * 8) * 0.8;
        arx = -2.6 - Math.sin(t * 8) * 0.8;
        alz = -0.4;
        arz = 0.4;
        by = Math.abs(Math.sin(t * 8)) * 0.35;
        ry = Math.sin(t * 4) * 0.5;
        lx = Math.sin(t * 8) * 0.4;
        rx = -lx;
        break;
      case 'victory': {
        // 1등 만세 점프: 두 팔을 번쩍 들고 펄쩍펄쩍 뛰며 몸을 흔든다
        const pump = Math.sin(t * 9);
        alx = -2.95 + pump * 0.35;
        arx = -2.95 - pump * 0.35;
        alz = -0.5;
        arz = 0.5;
        by = Math.abs(Math.sin(t * 4.5)) * 0.75;
        lx = by * 0.6;
        rx = by * 0.6;
        ry = Math.sin(t * 2.2) * 0.9;
        hx = -0.25;
        break;
      }
      case 'clap': {
        const c = Math.sin(t * 16) * 0.25;
        alx = -1.3;
        arx = -1.3;
        alz = 0.35 + c;
        arz = -0.35 - c;
        break;
      }
      case 'wave':
        arx = -2.7;
        arz = 0.35 + Math.sin(t * 10) * 0.35;
        break;
      default:
        if (idle) {
          alz = -0.05 - Math.sin(t * 2) * 0.03;
          arz = 0.05 + Math.sin(t * 2) * 0.03;
        }
    }
    if (airborne && this.pose === 'idle') {
      alz = -0.6;
      arz = 0.6;
      alx = -0.4;
      arx = -0.4;
    }
    const k = 1 - Math.exp(-dt * 14);
    a.lx += (lx - a.lx) * k;
    a.rx += (rx - a.rx) * k;
    a.alx += (alx - a.alx) * k;
    a.arx += (arx - a.arx) * k;
    a.alz += (alz - a.alz) * k;
    a.arz += (arz - a.arz) * k;
    a.hx += (hx - a.hx) * k;
    a.by += (by - a.by) * k;
    a.ry += (ry - a.ry) * k;
    this.legL.rotation.x = a.lx;
    this.legR.rotation.x = a.rx;
    this.armL.rotation.x = a.alx;
    this.armR.rotation.x = a.arx;
    this.armL.rotation.z = a.alz;
    this.armR.rotation.z = a.arz;
    this.head.rotation.x = a.hx;
    this.rig.position.y = a.by;
    this.rig.rotation.y = a.ry;
    this.rig.rotation.x = 0;

    // 마인크래프트처럼 오른팔을 앞으로 휘두르는 공격 동작 (0.3초)
    if (this.swingAt) {
      const p = (nowMs - this.swingAt) / 300;
      if (p >= 1 || p < 0) this.swingAt = 0;
      else {
        const s = Math.sin(p * Math.PI);
        this.armR.rotation.x = a.arx - s * 1.9;
        this.armR.rotation.z = a.arz - s * 0.45;
        this.rig.rotation.y = a.ry - s * 0.35;
      }
    }
    // 맞았을 때 움찔
    if (this.flinchAt) {
      const p = (nowMs - this.flinchAt) / 260;
      if (p >= 1 || p < 0) this.flinchAt = 0;
      else {
        const s = Math.sin(p * Math.PI);
        this.head.rotation.x = a.hx - s * 0.35;
        this.rig.rotation.x = -s * 0.18;
      }
    }

    if (this.ring) this.ring.material.opacity = 0.6 + Math.sin(t * 4) * 0.3;
    if (this.emoteSprite && this.emoteSprite.visible) {
      const left = this.emoteUntil - nowMs;
      if (left <= 0) this.emoteSprite.visible = false;
      else {
        const pop = Math.min(1, (2600 - left) / 150);
        this.emoteSprite.scale.setScalar(1.1 * pop);
        this.emoteSprite.position.y = 3.55 + Math.sin(t * 5) * 0.06;
      }
    }
  }

  dispose() {
    this.group.removeFromParent();
    for (const d of this.disposables) d.dispose?.();
    this.disposables = [];
  }
}

function shade2(hex, f) {
  let r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
  if (f >= 0) { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  else { r *= 1 + f; g *= 1 + f; b *= 1 + f; }
  return ((r | 0) << 16) | ((g | 0) << 8) | (b | 0);
}
const shade2n = shade2;

export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
