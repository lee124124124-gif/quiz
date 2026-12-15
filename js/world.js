// 3D 월드: 잔디 섬 위의 O/X 경기장, 정면 전광판, 황금종, 나무, 구름, 시상대.
import * as THREE from '../vendor/three.module.js';
import { WORLD, PODIUM, PODIUM_SIZE } from './config.js';
import { mulberry32, isTouchDevice } from './util.js';
import { PixelBuf, BLOCK, TILE, blockTexture, stripTexture, canvasTexture, skyTexture, numberBlockTexture } from './textures.js';
import { ScreenDisplay } from './screen.js';
import { Effects } from './effects.js';

const O_CENTER = { x: -9, z: -2 };
const X_CENTER = { x: 9, z: -2 };

export class World {
  constructor(canvas) {
    const mobile = isTouchDevice();
    this.mobile = mobile;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.scene = new THREE.Scene();
    this.scene.background = skyTexture();
    this.scene.fog = new THREE.Fog(0xcdeeff, 80, 260);
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 600);
    this.camera.position.set(0, 8, 26);

    const hemi = new THREE.HemisphereLight(0xdff1ff, 0x5b7a3a, 2.2);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4dd, 2.0);
    sun.position.set(30, 60, 40);
    this.scene.add(sun);

    this.animated = [];
    // 카메라가 뚫고 들어가면 안 되는 상자들 (나무, 전광판, 큰 글자)
    const S = WORLD.screen;
    this.blockers = [
      { min: [-13.4, 1.6, S.z - 1.2], max: [13.4, S.y + S.h + 1.3, S.z + 0.2] },
      { min: [-24, 5, S.z + 1.3], max: [-17, 13.5, S.z + 2.7] },
      { min: [17, 5, S.z + 1.3], max: [24, 13.5, S.z + 2.7] },
    ];
    this.buildIsland();
    this.buildWater();
    this.buildScreen();
    this.buildBell();
    this.buildLetters();
    this.buildTrees();
    this.buildClouds();
    this.buildSun();
    this.buildFarIslands();
    this.buildZoneGlow();
    this.buildPodium();
    this.effects = new Effects(this.scene);

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const c = this.renderer.domElement;
    const w = c.clientWidth || window.innerWidth;
    const h = c.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 세로 화면(휴대폰)에서는 시야를 넓혀서 전광판이 잘리지 않게
    this.camera.fov = this.camera.aspect < 1 ? 78 : 60;
    this.camera.updateProjectionMatrix();
  }

  // ── 섬과 바닥 ───────────────────────────────────────────
  blockAt(bx, bz) {
    // 블록 중심의 월드 좌표
    const x = bx + 0.5;
    const z = bz + 0.5;
    const Z = WORLD.zone;
    const inZ = z > Z.minZ && z < Z.maxZ;
    if (inZ && x > -Z.line && x < Z.line) return 'gold';
    if (inZ && x <= -Z.line && x > -Z.halfW) {
      const d = Math.hypot(x - O_CENTER.x, z - O_CENTER.z);
      return d > 4.2 && d < 6.9 ? 'woolWhite' : 'woolBlue';
    }
    if (inZ && x >= Z.line && x < Z.halfW) {
      const dx = x - X_CENTER.x;
      const dz = z - X_CENTER.z;
      const inBox = Math.abs(dx) < 6.4 && Math.abs(dz) < 6.4;
      return inBox && (Math.abs(dx - dz) < 1.3 || Math.abs(dx + dz) < 1.3) ? 'woolWhite' : 'woolRed';
    }
    // 경기장 테두리
    const ring = (z > Z.minZ - 1 && z < Z.maxZ + 1 && x > -Z.halfW - 1 && x < Z.halfW + 1);
    if (ring) return 'stoneBrick';
    // 출발선 (체크무늬)
    if (z > WORLD.startLine.z0 && z < WORLD.startLine.z1 + 0.01 && Math.abs(x) < Z.halfW + 1) return (bx + bz) % 2 ? 'black' : 'white';
    // 전광판 앞 돌길
    if (z < Z.minZ - 1 && z > WORLD.screen.z - 2 && Math.abs(x) < 14) return 'stone';
    return null;
  }

  buildIsland() {
    const I = WORLD.island;
    const wBlocks = I.maxX - I.minX;
    const dBlocks = I.maxZ - I.minZ;
    const buf = new PixelBuf(wBlocks * TILE, dBlocks * TILE);
    const rng = mulberry32(42);
    for (let j = 0; j < dBlocks; j++) {
      for (let i = 0; i < wBlocks; i++) {
        const bx = I.minX + i;
        const bz = I.minZ + j;
        const type = this.blockAt(bx, bz);
        const ox = i * TILE;
        const oy = j * TILE;
        if (type === 'woolBlue' || type === 'woolRed') BLOCK[type](buf, ox, oy, rng, (i + j) % 2 === 0);
        else if (type) BLOCK[type](buf, ox, oy, rng);
        else if (rng() < 0.05) BLOCK.grassFlower(buf, ox, oy, rng);
        else BLOCK.grass(buf, ox, oy, rng);
      }
    }
    const topTex = canvasTexture(buf.flush(), { anisotropy: this.maxAniso });
    const sideX = stripTexture(dBlocks, ['grassSide', 'dirt', 'dirt', 'dirt'], 5);
    const sideZ = stripTexture(wBlocks, ['grassSide', 'dirt', 'dirt', 'dirt'], 6);
    const dirt = blockTexture('dirt');
    const geo = new THREE.BoxGeometry(wBlocks, 4, dBlocks);
    const mats = [
      new THREE.MeshLambertMaterial({ map: sideX }),
      new THREE.MeshLambertMaterial({ map: sideX }),
      new THREE.MeshLambertMaterial({ map: topTex }),
      new THREE.MeshLambertMaterial({ map: dirt }),
      new THREE.MeshLambertMaterial({ map: sideZ }),
      new THREE.MeshLambertMaterial({ map: sideZ }),
    ];
    const island = new THREE.Mesh(geo, mats);
    island.position.set((I.minX + I.maxX) / 2, -2, (I.minZ + I.maxZ) / 2);
    this.scene.add(island);
  }

  buildWater() {
    const tex = blockTexture('water', [150, 150], 11);
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 600),
      new THREE.MeshLambertMaterial({ map: tex, transparent: true, opacity: 0.9 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -1.15;
    this.scene.add(water);
    this.waterTex = tex;
  }

  // ── 전광판 ─────────────────────────────────────────────
  buildScreen() {
    const S = WORLD.screen;
    const fw = S.w + 2;
    const fh = S.h + 2;
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(fw, fh, 1),
      new THREE.MeshLambertMaterial({ map: blockTexture('obsidian', [fw, fh]) }),
    );
    frame.position.set(0, S.y + S.h / 2, S.z - 0.5);
    this.scene.add(frame);
    // 금테
    const goldMat = new THREE.MeshLambertMaterial({ map: blockTexture('gold') });
    const goldGeoH = new THREE.BoxGeometry(fw + 0.4, 0.5, 1.3);
    const goldGeoV = new THREE.BoxGeometry(0.5, fh + 0.4, 1.3);
    for (const y of [S.y - 1, S.y + S.h + 1]) {
      const m = new THREE.Mesh(goldGeoH, goldMat);
      m.position.set(0, y, S.z - 0.5);
      this.scene.add(m);
    }
    for (const x of [-fw / 2, fw / 2]) {
      const m = new THREE.Mesh(goldGeoV, goldMat);
      m.position.set(x, S.y + S.h / 2, S.z - 0.5);
      this.scene.add(m);
    }
    // 기둥
    const stone = new THREE.MeshLambertMaterial({ map: blockTexture('stoneBrick', [2, 2]) });
    for (const x of [-9, 9]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(2, S.y - 1, 2), stone);
      p.position.set(x, (S.y - 1) / 2, S.z - 0.5);
      this.scene.add(p);
    }
    // 화면 모서리 조명 블록
    const glowMat = new THREE.MeshLambertMaterial({ map: blockTexture('glow'), emissive: 0xffc94d, emissiveIntensity: 0.6 });
    for (const [x, y] of [[-fw / 2, S.y - 1], [fw / 2, S.y - 1], [-fw / 2, S.y + S.h + 1], [fw / 2, S.y + S.h + 1]]) {
      const g = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.5), glowMat);
      g.position.set(x, y, S.z - 0.5);
      this.scene.add(g);
    }
    // 화면
    this.screen = new ScreenDisplay();
    this.screen.texture.anisotropy = this.maxAniso;
    const scr = new THREE.Mesh(
      new THREE.PlaneGeometry(S.w, S.h),
      new THREE.MeshBasicMaterial({ map: this.screen.texture, toneMapped: false }),
    );
    scr.position.set(0, S.y + S.h / 2, S.z + 0.02);
    this.scene.add(scr);
    this.screenMesh = scr;
  }

  // ── 황금종 (전광판 위) ────────────────────────────────
  buildBell() {
    const S = WORLD.screen;
    const cube = 0.5;
    const profile = [1.0, 1.4, 1.8, 2.0, 2.1, 2.3, 2.6, 3.0];
    const pos = [];
    profile.forEach((r, layer) => {
      const y = -layer * cube;
      const n = Math.floor(r / cube);
      for (let i = -n; i <= n; i++)
        for (let k = -n; k <= n; k++) {
          const x = i * cube;
          const z = k * cube;
          const d = Math.hypot(x, z);
          if (d <= r && (layer === 0 || d > r - cube * 1.2)) pos.push([x, y, z]);
        }
    });
    const gold = new THREE.MeshLambertMaterial({ map: blockTexture('gold'), emissive: 0x6b4a00, emissiveIntensity: 0.35 });
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(cube, cube, cube), gold, pos.length);
    const m = new THREE.Matrix4();
    pos.forEach((p, i) => inst.setMatrixAt(i, m.makeTranslation(p[0], p[1], p[2])));
    const bell = new THREE.Group();
    bell.add(inst);
    // 손잡이와 추
    const knob = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), gold);
    knob.position.y = 0.6;
    bell.add(knob);
    const clapper = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), new THREE.MeshLambertMaterial({ color: 0x8a6a10 }));
    clapper.position.y = -profile.length * cube - 0.1;
    bell.add(clapper);
    const pivot = new THREE.Group();
    pivot.position.set(0, S.y + S.h + 6.2, S.z - 0.5);
    bell.position.y = -0.6;
    pivot.add(bell);
    this.scene.add(pivot);
    // 걸이 막대
    const bar = new THREE.Mesh(new THREE.BoxGeometry(8, 0.6, 0.6), new THREE.MeshLambertMaterial({ map: blockTexture('logSide') }));
    bar.position.set(0, S.y + S.h + 6.6, S.z - 0.5);
    this.scene.add(bar);
    for (const x of [-4, 4]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.2, 0.6), bar.material);
      post.position.set(x, S.y + S.h + 4.1, S.z - 0.5);
      this.scene.add(post);
    }
    this.bell = pivot;
    this.bellSwing = 0;
  }

  ringBell(strength = 1) {
    this.bellSwing = Math.max(this.bellSwing, strength);
  }

  // ── 양옆의 거대한 O / X 블록 글자 ─────────────────────
  buildLetters() {
    const O = ['.OOOOO.', 'OO...OO', 'O.....O', 'O.....O', 'O.....O', 'OO...OO', '.OOOOO.'];
    const X = ['X.....X', 'XX...XX', '.XX.XX.', '..XXX..', '.XX.XX.', 'XX...XX', 'X.....X'];
    const make = (rows, texName, x) => {
      const cells = [];
      rows.forEach((r, y) => [...r].forEach((ch, xx) => ch !== '.' && cells.push([xx - 3, 3 - y])));
      const mat = new THREE.MeshLambertMaterial({ map: blockTexture(texName), emissive: texName === 'woolBlue' ? 0x0a2a66 : 0x5a0a0a, emissiveIntensity: 0.5 });
      const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, cells.length);
      const m = new THREE.Matrix4();
      cells.forEach(([cx, cy], i) => inst.setMatrixAt(i, m.makeTranslation(cx, cy, 0)));
      const g = new THREE.Group();
      g.add(inst);
      g.position.set(x, 9, WORLD.screen.z + 2);
      this.scene.add(g);
      return g;
    };
    this.letterO = make(O, 'woolBlue', -20.5);
    this.letterX = make(X, 'woolRed', 20.5);
  }

  // ── 나무 ───────────────────────────────────────────────
  buildTrees() {
    const rng = mulberry32(99);
    const spots = [];
    for (let z = -17; z <= 20; z += 4.5) {
      spots.push([-26.5 + rng() * 1.2, z + rng() * 1.5]);
      spots.push([26.2 - rng() * 1.2, z + rng() * 1.5]);
    }
    // 출발선 뒤(학생 카메라가 있는 쪽)에는 나무를 두지 않아 시야를 가리지 않게 한다
    spots.push([-17, -17.8], [17, -17.8], [-22, -18.5], [22, -18.5]);
    const logs = [];
    const leaves = [];
    for (const [tx, tz] of spots) {
      const x = Math.round(tx) + 0.5;
      const z = Math.round(tz) + 0.5;
      const hgt = 4 + Math.floor(rng() * 2);
      this.blockers.push({ min: [x - 2.6, -1, z - 2.6], max: [x + 2.6, hgt + 2.2, z + 2.6] });
      for (let y = 0; y < hgt; y++) logs.push([x, y + 0.5, z]);
      for (let y = hgt - 2; y <= hgt + 1; y++) {
        const r = y >= hgt ? 1 : 2;
        for (let dx = -r; dx <= r; dx++)
          for (let dz = -r; dz <= r; dz++) {
            if (dx === 0 && dz === 0 && y < hgt) continue;
            if (r === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2 && rng() < 0.7) continue;
            if (y === hgt + 1 && Math.abs(dx) + Math.abs(dz) > 1) continue;
            leaves.push([x + dx, y + 0.5, z + dz]);
          }
      }
    }
    const logMat = [
      new THREE.MeshLambertMaterial({ map: blockTexture('logSide') }),
      new THREE.MeshLambertMaterial({ map: blockTexture('logSide') }),
      new THREE.MeshLambertMaterial({ map: blockTexture('logTop') }),
      new THREE.MeshLambertMaterial({ map: blockTexture('logTop') }),
      new THREE.MeshLambertMaterial({ map: blockTexture('logSide') }),
      new THREE.MeshLambertMaterial({ map: blockTexture('logSide') }),
    ];
    this.instanced(logs, logMat);
    this.instanced(leaves, new THREE.MeshLambertMaterial({ map: blockTexture('leaves') }));
  }

  instanced(list, mat, size = 1) {
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), mat, list.length);
    const m = new THREE.Matrix4();
    list.forEach((p, i) => inst.setMatrixAt(i, m.makeTranslation(p[0], p[1], p[2])));
    this.scene.add(inst);
    return inst;
  }

  // ── 하늘 장식 ──────────────────────────────────────────
  buildClouds() {
    const rng = mulberry32(5);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.35, transparent: true, opacity: 0.92 });
    this.clouds = [];
    for (let i = 0; i < 14; i++) {
      const g = new THREE.Group();
      const parts = 2 + Math.floor(rng() * 4);
      for (let k = 0; k < parts; k++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(6 + rng() * 10, 1.6, 4 + rng() * 6), mat);
        b.position.set(rng() * 10 - 5, 0, rng() * 8 - 4);
        g.add(b);
      }
      g.position.set(rng() * 300 - 150, 38 + rng() * 14, rng() * 260 - 170);
      this.scene.add(g);
      this.clouds.push(g);
    }
  }

  buildSun() {
    const sun = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 26),
      new THREE.MeshBasicMaterial({ color: 0xfff6b0, fog: false }),
    );
    sun.position.set(110, 140, -260);
    sun.lookAt(0, 0, 0);
    this.scene.add(sun);
  }

  buildFarIslands() {
    const rng = mulberry32(17);
    const grass = new THREE.MeshLambertMaterial({ map: blockTexture('grass', [6, 6]) });
    const side = new THREE.MeshLambertMaterial({ map: blockTexture('grassSide', [6, 2]) });
    const mats = [side, side, grass, side, side, side];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + rng() * 0.4;
      const r = 120 + rng() * 60;
      const w = 10 + Math.floor(rng() * 14);
      const hgt = 2 + Math.floor(rng() * 8);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, w * (0.6 + rng() * 0.6)), mats);
      m.position.set(Math.cos(a) * r, -1.2 + hgt / 2, Math.sin(a) * r);
      this.scene.add(m);
    }
  }

  // ── 정답 구역 반짝임 / 어둡게 ─────────────────────────
  buildZoneGlow() {
    const Z = WORLD.zone;
    const w = Z.halfW - Z.line;
    const d = Z.maxZ - Z.minZ;
    const mk = (x, color, blending) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, d),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.04, (Z.minZ + Z.maxZ) / 2);
      m.renderOrder = 2;
      m.visible = false;
      this.scene.add(m);
      return m;
    };
    const cx = (Z.line + Z.halfW) / 2;
    this.glow = {
      O: { lit: mk(-cx, 0xffd84a, THREE.AdditiveBlending), dim: mk(-cx, 0x000000, THREE.NormalBlending) },
      X: { lit: mk(cx, 0xffd84a, THREE.AdditiveBlending), dim: mk(cx, 0x000000, THREE.NormalBlending) },
    };
    this.glowAnswer = null;
  }

  /** answer = 'O' | 'X' | null(끄기) */
  setZoneHighlight(answer) {
    this.glowAnswer = answer;
    for (const k of ['O', 'X']) {
      this.glow[k].lit.visible = answer === k;
      this.glow[k].dim.visible = !!answer && answer !== k;
      this.glow[k].dim.material.opacity = 0.42;
    }
  }

  // ── 시상대 ─────────────────────────────────────────────
  buildPodium() {
    this.podium = new THREE.Group();
    this.beams = [];
    const texNames = { 1: 'gold', 2: 'silver', 3: 'bronze' };
    for (const p of PODIUM) {
      const side = new THREE.MeshLambertMaterial({ map: blockTexture(texNames[p.rank]) });
      const front = new THREE.MeshLambertMaterial({ map: numberBlockTexture(p.rank, texNames[p.rank]) });
      const m = new THREE.Mesh(new THREE.BoxGeometry(PODIUM_SIZE, p.h, PODIUM_SIZE), [side, side, side, side, front, side]);
      m.position.set(p.x, p.h / 2, WORLD.podiumZ);
      this.podium.add(m);
      // 위에서 내려오는 스포트라이트
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 1.5, 13, 20, 1, true),
        new THREE.MeshBasicMaterial({
          color: p.rank === 1 ? 0xffe27a : 0xffffff,
          transparent: true,
          opacity: 0.14,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
        }),
      );
      beam.position.set(p.x, p.h + 6.5, WORLD.podiumZ);
      beam.renderOrder = 3;
      this.podium.add(beam);
      this.beams.push(beam);
    }
    this.podium.visible = false;
    this.scene.add(this.podium);
  }

  showPodium(v) {
    this.podium.visible = v;
  }

  update(dt, t, now) {
    for (const c of this.clouds) {
      c.position.x += dt * 1.5;
      if (c.position.x > 170) c.position.x = -170;
    }
    this.waterTex.offset.x = (t * 0.02) % 1;
    this.letterO.position.y = 9 + Math.sin(t * 1.3) * 0.5;
    this.letterX.position.y = 9 + Math.sin(t * 1.3 + 1.5) * 0.5;
    this.letterO.rotation.y = Math.sin(t * 0.7) * 0.25;
    this.letterX.rotation.y = -Math.sin(t * 0.7) * 0.25;
    // 종 흔들기
    if (this.bellSwing > 0.001) {
      this.bell.rotation.z = Math.sin(t * 9) * 0.35 * this.bellSwing;
      this.bellSwing *= Math.exp(-dt * 0.9);
    } else this.bell.rotation.z = 0;
    if (this.podium.visible) {
      this.beams.forEach((b, i) => {
        b.material.opacity = 0.1 + 0.07 * (0.5 + 0.5 * Math.sin(t * 3 + i * 2));
      });
    }
    if (this.glowAnswer) {
      const g = this.glow[this.glowAnswer].lit;
      g.material.opacity = 0.08 + 0.14 * (0.5 + 0.5 * Math.sin(t * 6));
    }
    this.screen.update(now);
    this.effects.update(dt);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
