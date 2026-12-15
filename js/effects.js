// 블록 파티클 효과: 폭죽, 꽃가루(컨페티), 반짝이, 점수 떠오르기 글자.
import * as THREE from '../vendor/three.module.js';
import { FONT } from './util.js';
import { roundRect } from './character.js';

const MAX = 1800;

export class Effects {
  constructor(scene) {
    this.scene = scene;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    scene.add(this.mesh);
    this.n = 0;
    const f = () => new Float32Array(MAX);
    this.p = { x: f(), y: f(), z: f(), vx: f(), vy: f(), vz: f(), life: f(), max: f(), size: f(), rot: f(), rs: f(), g: f(), drag: f(), kind: new Uint8Array(MAX) };
    this.col = [];
    for (let i = 0; i < MAX; i++) this.col.push(new THREE.Color());
    this.dummy = new THREE.Object3D();
    this.texts = [];
    this.pending = [];
  }

  spawn(x, y, z, vx, vy, vz, o = {}) {
    if (this.n >= MAX) return -1;
    const i = this.n++;
    const p = this.p;
    p.x[i] = x; p.y[i] = y; p.z[i] = z;
    p.vx[i] = vx; p.vy[i] = vy; p.vz[i] = vz;
    p.max[i] = p.life[i] = o.life ?? 1.2;
    p.size[i] = o.size ?? 0.18;
    p.rot[i] = Math.random() * 6;
    p.rs[i] = (Math.random() - 0.5) * (o.spin ?? 8);
    p.g[i] = o.g ?? 14;
    p.drag[i] = o.drag ?? 0.6;
    p.kind[i] = o.kind ?? 0;
    this.col[i].set(o.color ?? 0xffffff);
    this.mesh.setColorAt(i, this.col[i]);
    return i;
  }

  /** 한 점에서 사방으로 튀는 블록 조각 */
  burst(x, y, z, { count = 30, colors = [0xffe14d, 0xffffff], speed = 6, up = 3, size = 0.18, life = 1.1, g = 14 } = {}) {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * 2 - 1;
      const s = speed * (0.4 + Math.random() * 0.6);
      const c = Math.sqrt(1 - e * e);
      this.spawn(x, y, z, Math.cos(a) * c * s, e * s + up, Math.sin(a) * c * s, {
        color: colors[k % colors.length],
        size: size * (0.6 + Math.random() * 0.8),
        life: life * (0.6 + Math.random() * 0.6),
        g,
      });
    }
  }

  /** 하늘에서 천천히 떨어지는 색종이 */
  confetti(cx, cz, radius = 14, count = 220, height = 16) {
    const colors = [0xff5a5a, 0xffd23f, 0x4ade80, 0x60a5fa, 0xc084fc, 0xf472b6, 0xffffff];
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      this.spawn(cx + Math.cos(a) * r, height + Math.random() * 8, cz + Math.sin(a) * r, (Math.random() - 0.5) * 1.5, -1 - Math.random() * 1.5, (Math.random() - 0.5) * 1.5, {
        color: colors[k % colors.length],
        size: 0.16 + Math.random() * 0.12,
        life: 5 + Math.random() * 3,
        g: 0.6,
        drag: 0.2,
        spin: 14,
      });
    }
  }

  /** 불꽃놀이: 위로 솟은 뒤 터짐 */
  firework(x, y, z, colors) {
    const palette = colors || [[0xff5a5a, 0xffd23f], [0x60a5fa, 0xffffff], [0x4ade80, 0xfff59d], [0xc084fc, 0xf472b6], [0xffd23f, 0xff8a2a]][Math.floor(Math.random() * 5)];
    const i = this.spawn(x, y, z, (Math.random() - 0.5) * 1.5, 16 + Math.random() * 5, (Math.random() - 0.5) * 1.5, {
      color: 0xfff3b0,
      size: 0.3,
      life: 0.9 + Math.random() * 0.4,
      g: 9,
      drag: 0,
      kind: 1,
    });
    if (i >= 0) this.p.kind[i] = 1;
    this.fwColors = this.fwColors || new Map();
    this.fwColors.set(i, palette);
  }

  /** 점수/문구가 떠오르는 글자 */
  floatText(text, pos, color = '#ffe14d', scale = 1) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const g = c.getContext('2d');
    g.font = `700 58px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 10;
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.strokeText(text, 128, 50, 240);
    g.fillStyle = color;
    g.fillText(text, 128, 50, 240);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
    spr.scale.set(2.6 * scale, 0.98 * scale, 1);
    spr.position.copy(pos);
    spr.renderOrder = 20;
    this.scene.add(spr);
    this.texts.push({ spr, t: 0, life: 1.8 });
  }

  banner(text, pos, bg = '#2563eb') {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const g = c.getContext('2d');
    g.font = `700 64px ${FONT}`;
    const w = Math.min(500, g.measureText(text).width + 50);
    g.fillStyle = bg;
    roundRect(g, (512 - w) / 2, 14, w, 100, 18);
    g.fill();
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 256, 66, 480);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    spr.scale.set(4, 1, 1);
    spr.position.copy(pos);
    this.scene.add(spr);
    this.texts.push({ spr, t: 0, life: 3, still: true });
  }

  update(dt) {
    const p = this.p;
    const d = this.dummy;
    let i = 0;
    const births = [];
    while (i < this.n) {
      p.life[i] -= dt;
      if (p.life[i] <= 0) {
        if (p.kind[i] === 1) births.push([p.x[i], p.y[i], p.z[i], this.fwColors?.get(i)]);
        this.fwColors?.delete(i);
        const last = --this.n;
        if (i !== last) this.move(last, i);
        continue;
      }
      const dr = Math.max(0, 1 - p.drag[i] * dt);
      p.vx[i] *= dr;
      p.vz[i] *= dr;
      p.vy[i] = p.vy[i] * dr - p.g[i] * dt;
      p.x[i] += p.vx[i] * dt;
      p.y[i] += p.vy[i] * dt;
      p.z[i] += p.vz[i] * dt;
      if (p.y[i] < 0.05 && p.kind[i] === 0) {
        p.y[i] = 0.05;
        p.vy[i] *= -0.3;
        p.vx[i] *= 0.6;
        p.vz[i] *= 0.6;
      }
      p.rot[i] += p.rs[i] * dt;
      const fade = Math.min(1, p.life[i] / Math.min(0.5, p.max[i] * 0.5));
      d.position.set(p.x[i], p.y[i], p.z[i]);
      d.rotation.set(p.rot[i], p.rot[i] * 0.7, 0);
      d.scale.setScalar(p.size[i] * fade);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
      i++;
    }
    for (const [x, y, z, cols] of births) {
      this.burst(x, y, z, { count: 70, colors: cols || [0xffd23f, 0xffffff], speed: 11, up: 0, size: 0.26, life: 1.6, g: 5 });
    }
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    for (let k = this.texts.length - 1; k >= 0; k--) {
      const t = this.texts[k];
      t.t += dt;
      if (!t.still) t.spr.position.y += dt * 1.3;
      const a = t.t < 0.15 ? t.t / 0.15 : Math.max(0, 1 - (t.t - t.life * 0.6) / (t.life * 0.4));
      t.spr.material.opacity = Math.min(1, a);
      if (t.t >= t.life) {
        t.spr.removeFromParent();
        t.spr.material.map.dispose();
        t.spr.material.dispose();
        this.texts.splice(k, 1);
      }
    }
  }

  move(from, to) {
    const p = this.p;
    for (const k of Object.keys(p)) p[k][to] = p[k][from];
    this.col[to].copy(this.col[from]);
    this.mesh.setColorAt(to, this.col[to]);
    if (this.fwColors?.has(from)) {
      this.fwColors.set(to, this.fwColors.get(from));
      this.fwColors.delete(from);
    }
  }

  clear() {
    this.n = 0;
    this.mesh.count = 0;
    this.fwColors?.clear();
  }
}
