// 캐릭터 꾸미기 화면: 왼쪽 3D 미리보기(끌어서 돌리기) + 오른쪽 선택지.
import * as THREE from '../vendor/three.module.js';
import { Character, SKINS, HAIR_COLORS, SHIRTS, PANTS, HAIR_STYLES, FACES, HATS, normalizeAvatar, randomAvatar } from './character.js';
import { h } from './util.js';

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

const ROWS = [
  { label: '피부', key: 's', colors: SKINS },
  { label: '머리 모양', key: 'hs', names: HAIR_STYLES },
  { label: '머리 색', key: 'hc', colors: HAIR_COLORS },
  { label: '얼굴', key: 'f', names: FACES },
  { label: '윗옷', key: 'sh', colors: SHIRTS },
  { label: '바지', key: 'p', colors: PANTS },
  { label: '모자·장식', key: 'h', names: HATS },
];

export class AvatarEditor {
  constructor(container, { avatar, onChange } = {}) {
    this.av = normalizeAvatar(avatar || randomAvatar());
    this.onChange = onChange;
    this.char = null;
    this.alive = true;
    this.spin = 0.5;
    this.dragging = false;

    const canvas = h('canvas', { class: 'av-canvas' });
    const rand = h('button', { class: 'btn small', type: 'button', onclick: () => this.randomize() }, '🎲 랜덤');
    this.optBox = h('div', { class: 'av-options' });
    this.root = h('div', { class: 'av-editor' }, h('div', { class: 'av-preview' }, canvas, h('div', { class: 'av-hint' }, '끌어서 돌려보기'), rand), this.optBox);
    container.append(this.root);
    this.buildOptions();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    this.camera.position.set(0, 1.35, 5.2);
    this.camera.lookAt(0, 1.08, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x88aa66, 2.4));
    const d = new THREE.DirectionalLight(0xffffff, 1.6);
    d.position.set(2, 4, 5);
    this.scene.add(d);
    // 받침대 블록
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.3, 1.6), new THREE.MeshLambertMaterial({ color: 0x62b443 }));
    base.position.y = -0.15;
    this.scene.add(base);

    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        /* 무시 */
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging || !this.char) return;
      this.char.group.rotation.y += (e.clientX - this.lastX) * 0.012;
      this.lastX = e.clientX;
    });
    const up = () => (this.dragging = false);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);

    this.rebuild();
    this.last = performance.now();
    this.tick = this.tick.bind(this);
    requestAnimationFrame(this.tick);
  }

  buildOptions() {
    this.optBox.textContent = '';
    for (const row of ROWS) {
      const items = (row.colors || row.names).map((v, i) => {
        const sel = this.av[row.key] === i;
        if (row.colors)
          return h('button', {
            type: 'button',
            class: 'swatch' + (sel ? ' sel' : ''),
            style: { background: hex(v) },
            title: row.label + ' ' + (i + 1),
            'aria-label': row.label + ' ' + (i + 1),
            onclick: () => this.set(row.key, i),
          });
        return h('button', { type: 'button', class: 'opt' + (sel ? ' sel' : ''), onclick: () => this.set(row.key, i) }, v);
      });
      this.optBox.append(h('div', { class: 'av-row' }, h('div', { class: 'av-label' }, row.label), h('div', { class: 'av-items' }, items)));
    }
  }

  set(key, i) {
    this.av = { ...this.av, [key]: i };
    this.buildOptions();
    this.rebuild();
  }

  randomize() {
    this.av = randomAvatar();
    this.buildOptions();
    this.rebuild();
  }

  get value() {
    return { ...this.av };
  }

  rebuild() {
    const rot = this.char ? this.char.group.rotation.y : 0.5;
    if (this.char) this.char.dispose();
    this.char = new Character(this.av, { name: '' });
    this.char.tag.visible = false;
    this.char.group.rotation.y = rot;
    this.scene.add(this.char.group);
    this.char.setPose('wave');
    this.waveUntil = performance.now() + 1200;
    this.onChange?.(this.value);
  }

  tick() {
    if (!this.alive) return;
    requestAnimationFrame(this.tick);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const c = this.renderer.domElement;
    const w = c.clientWidth;
    const hh = c.clientHeight;
    if (!w || !hh) return;
    if (c.width !== Math.round(w * this.renderer.getPixelRatio())) {
      this.renderer.setSize(w, hh, false);
      this.camera.aspect = w / hh;
      this.camera.updateProjectionMatrix();
    }
    if (this.char) {
      if (!this.dragging) this.char.group.rotation.y += dt * 0.6;
      if (now > this.waveUntil) this.char.setPose('idle');
      this.char.update(dt, now / 1000, 0, false, now);
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.alive = false;
    this.char?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.root.remove();
  }
}
