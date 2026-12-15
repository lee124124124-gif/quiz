// 교사 화면과 학생 화면이 함께 쓰는 3D 게임 화면.
// 내 캐릭터 이동(물리), 다른 캐릭터 보간, 카메라, 효과를 담당한다.
// 네트워크/게임 규칙은 모르고, host.js / play.js 가 메서드를 불러 상태를 알려준다.
import * as THREE from '../vendor/three.module.js';
import { World } from './world.js';
import { Controls } from './controls.js';
import { Character } from './character.js';
import { WORLD, PODIUM, PODIUM_SIZE, zoneAt, PLAYER_SPEED, TEACHER_SPEED, JUMP_SPEED, GRAVITY } from './config.js';
import { clamp, damp, lerpAngle, medal, computeRanks } from './util.js';

export class GameView {
  constructor({ canvas, joystick, jumpButton, punchButton, onKey, sound }) {
    this.world = new World(canvas);
    this.controls = new Controls(canvas, { joystick, jumpButton, punchButton, onKey });
    this.controls.blockers = this.world.blockers;
    this.controls.onTap = () => this.attack();
    this.onAction = null;
    this.nextAttack = 0;
    this.sound = sound;
    this.others = new Map();
    this.me = null;
    this.frozen = false;
    this.pinned = null;
    this.fly = false;
    this.clock = performance.now();
    this.t = 0;
    this.onFrame = null;
    this.fireworksUntil = 0;
    this.nextFirework = 0;
    this.podiumIds = [];
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ── 내 캐릭터 ───────────────────────────────────────────
  createMe({ id, avatar, name, teacher = false, x = 0, z = 14, score = null }) {
    if (this.me) this.me.char.dispose();
    const char = new Character(avatar, { name, teacher, me: true, score: teacher ? null : score });
    this.world.scene.add(char.group);
    this.me = { id, char, x, y: 0, z, ry: Math.PI, vy: 0, onGround: true, teacher, speed: 0, avatar, name };
    char.group.position.set(x, 0, z);
    char.group.rotation.y = Math.PI;
    this.controls.target.set(x, 1.7, z);
    this.controls.camPos.set(x, 6, z + 12);
    return this.me;
  }

  setMyId(id) {
    if (this.me) this.me.id = id;
  }

  teleportMe(x, z, y = 0, ry = Math.PI) {
    if (!this.me) return;
    Object.assign(this.me, { x, z, y, ry, vy: 0 });
  }

  setFrozen(v) {
    this.frozen = !!v;
  }

  setPinned(p) {
    this.pinned = p;
    if (p && this.me) Object.assign(this.me, { x: p.x, y: p.y, z: p.z, ry: p.ry ?? 0, vy: 0 });
  }

  myState() {
    const m = this.me;
    if (!m) return null;
    return { x: m.x, y: m.y, z: m.z, ry: m.ry };
  }

  myZone() {
    return this.me ? zoneAt(this.me.x, this.me.z) : null;
  }

  colliders() {
    if (!this.world.podium.visible) return [];
    const h = PODIUM_SIZE / 2;
    return PODIUM.map((p) => ({ minX: p.x - h, maxX: p.x + h, minZ: WORLD.podiumZ - h, maxZ: WORLD.podiumZ + h, top: p.h }));
  }

  updateMe(dt) {
    const m = this.me;
    const c = this.controls;
    if (this.pinned) {
      const p = this.pinned;
      m.x = p.x;
      m.y = p.y;
      m.z = p.z;
      m.ry = p.ry ?? 0;
      m.speed = 0;
      c.consumeJump();
    } else {
      const mv = this.frozen ? { x: 0, z: 0 } : c.moveVector();
      const spd = m.teacher ? TEACHER_SPEED : PLAYER_SPEED;
      const vx = mv.x * spd;
      const vz = mv.z * spd;
      m.x += vx * dt;
      m.z += vz * dt;
      const B = m.teacher
        ? { minX: -40, maxX: 40, minZ: -30, maxZ: 40 }
        : WORLD.walk;
      m.x = clamp(m.x, B.minX, B.maxX);
      m.z = clamp(m.z, B.minZ, B.maxZ);

      // 다른 학생과 겹치지 않게 살짝 밀어내기
      if (!m.teacher) {
        for (const o of this.others.values()) {
          if (!o.char.group.visible || o.teacher) continue;
          const dx = m.x - o.x;
          const dz = m.z - o.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.001 && d < 0.75 && Math.abs(m.y - o.y) < 1.5) {
            const push = (0.75 - d) * Math.min(1, dt * 8);
            m.x += (dx / d) * push;
            m.z += (dz / d) * push;
          }
        }
      }

      // 시상대 같은 블록에 막히거나 올라서기
      let ground = 0;
      for (const b of this.colliders()) {
        const r = 0.3;
        if (m.x > b.minX - r && m.x < b.maxX + r && m.z > b.minZ - r && m.z < b.maxZ + r) {
          if (m.y >= b.top - 0.15) ground = Math.max(ground, b.top);
          else {
            const pens = [
              [m.x - (b.minX - r), 'x', b.minX - r],
              [b.maxX + r - m.x, 'x', b.maxX + r],
              [m.z - (b.minZ - r), 'z', b.minZ - r],
              [b.maxZ + r - m.z, 'z', b.maxZ + r],
            ].sort((a, b2) => a[0] - b2[0]);
            m[pens[0][1]] = pens[0][2];
          }
        }
      }

      if (this.fly && m.teacher) {
        const up = (c.flyUp ? 1 : 0) - (c.flyDown ? 1 : 0);
        m.y = clamp(m.y + up * 9 * dt, ground, 45);
        m.vy = 0;
        m.onGround = m.y <= ground + 0.01;
        c.consumeJump();
      } else {
        if (c.consumeJump() && m.onGround && !this.frozen) {
          m.vy = JUMP_SPEED;
          this.sound?.jump();
        }
        m.vy -= GRAVITY * dt;
        m.y += m.vy * dt;
        if (m.y <= ground) {
          m.y = ground;
          m.vy = 0;
          m.onGround = true;
        } else m.onGround = false;
      }
      const sp = Math.hypot(vx, vz);
      if (sp > 0.1) m.ry = lerpAngle(m.ry, Math.atan2(vx, vz), 1 - Math.exp(-dt * 14));
      m.speed = sp;
    }
    const g = m.char.group;
    g.position.set(m.x, m.y, m.z);
    g.rotation.y = m.ry;
    m.char.update(dt, this.t, m.speed, !m.onGround && !this.pinned, performance.now());
  }

  // ── 다른 캐릭터 ─────────────────────────────────────────
  /** list: [{id, name, av, sc, on, t, c}] */
  setRoster(list) {
    const myId = this.me?.id;
    const seen = new Set();
    const ranked = computeRanks(list.filter((p) => !p.t).map((p) => ({ id: p.id, score: p.sc, correct: p.c || 0, tb: p.tb || 0 })));
    const rankOf = new Map(ranked.map((r) => [r.id, r.rank]));
    for (const p of list) {
      const badge = p.sc > 0 ? medal(rankOf.get(p.id)) : '';
      if (p.id === myId) {
        if (this.me) this.me.char.setTag(p.name, p.t ? null : p.sc, badge);
        continue;
      }
      seen.add(p.id);
      let o = this.others.get(p.id);
      const avKey = JSON.stringify(p.av);
      if (o && o.avKey !== avKey) {
        o.char.dispose();
        this.others.delete(p.id);
        o = null;
      }
      if (!o) {
        const char = new Character(p.av, { name: p.name, teacher: !!p.t, score: p.t ? null : p.sc });
        this.world.scene.add(char.group);
        o = { id: p.id, char, avKey, x: 0, y: 0, z: 14, ry: Math.PI, tx: 0, ty: 0, tz: 14, tr: Math.PI, speed: 0, has: false, teacher: !!p.t };
        char.group.visible = false;
        this.others.set(p.id, o);
      }
      o.online = !!p.on;
      o.char.setTag(p.name, p.t ? null : p.sc, badge);
      if (!p.on) o.char.group.visible = false;
    }
    for (const [id, o] of this.others) {
      if (!seen.has(id)) {
        o.char.dispose();
        this.others.delete(id);
      }
    }
  }

  /** arr: [[id, x, y, z, ry], ...] */
  applySnapshot(arr) {
    const myId = this.me?.id;
    for (const s of arr) {
      const id = s[0];
      if (id === myId) continue;
      const o = this.others.get(id);
      if (!o) continue;
      o.tx = s[1];
      o.ty = s[2];
      o.tz = s[3];
      o.tr = s[4];
      if (!o.has || Math.hypot(o.tx - o.x, o.tz - o.z) > 8) {
        o.x = o.tx;
        o.y = o.ty;
        o.z = o.tz;
        o.ry = o.tr;
      }
      o.has = true;
      if (o.online !== false) o.char.group.visible = true;
    }
  }

  updateOthers(dt, now) {
    for (const o of this.others.values()) {
      if (!o.has) continue;
      const px = o.x;
      const pz = o.z;
      o.x = damp(o.x, o.tx, 12, dt);
      o.y = damp(o.y, o.ty, 16, dt);
      o.z = damp(o.z, o.tz, 12, dt);
      o.ry = lerpAngle(o.ry, o.tr, 1 - Math.exp(-dt * 12));
      const sp = dt > 0 ? Math.hypot(o.x - px, o.z - pz) / dt : 0;
      o.speed = damp(o.speed, sp, 10, dt);
      const g = o.char.group;
      g.position.set(o.x, o.y, o.z);
      g.rotation.y = o.ry;
      o.char.update(dt, this.t, o.speed, o.y > 0.08 && !this.podiumIds.includes(o.id), now);
    }
  }

  charOf(id) {
    if (this.me && id === this.me.id) return this.me.char;
    return this.others.get(id)?.char || null;
  }
  posOf(id) {
    if (this.me && id === this.me.id) return this.me;
    return this.others.get(id) || null;
  }

  setAllPoses(pose) {
    if (this.me) this.me.char.setPose(pose);
    for (const o of this.others.values()) o.char.setPose(pose);
  }

  emote(id, emoji) {
    this.charOf(id)?.showEmote(emoji, performance.now());
  }

  /** 내 캐릭터 공격 동작 (클릭/탭/👊). 네트워크로 알리는 건 onAction 에서 */
  attack() {
    const now = performance.now();
    if (!this.me || now < this.nextAttack) return;
    this.nextAttack = now + 280;
    this.swingOf(this.me.id);
    this.onAction?.();
  }

  /**
   * id 캐릭터가 팔을 휘두른다. 바로 앞에 다른 캐릭터가 있으면 '퍽' 효과와 움찔 동작만 보여 준다.
   * (위치를 밀거나 점수에 영향을 주지는 않는다)
   */
  swingOf(id) {
    const now = performance.now();
    const ch = this.charOf(id);
    const pos = this.posOf(id);
    if (!ch || !pos) return;
    ch.swing(now);
    const mine = this.me && id === this.me.id;
    const fx = Math.sin(pos.ry);
    const fz = Math.cos(pos.ry);
    let best = null;
    let bestD = 1.9;
    const check = (oid, op, och) => {
      if (oid === id || !och || !och.group.visible) return;
      const dx = op.x - pos.x;
      const dz = op.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.05 || d > bestD || Math.abs(op.y - pos.y) > 1.5) return;
      if ((dx * fx + dz * fz) / d < 0.5) return; // 앞쪽 60도 안
      best = { oid, op, och };
      bestD = d;
    };
    if (this.me) check(this.me.id, this.me, this.me.char);
    for (const o of this.others.values()) check(o.id, o, o.char);
    if (best) {
      const hitMe = this.me && best.oid === this.me.id;
      setTimeout(() => {
        best.och.flinch(performance.now());
        this.world.effects.burst(best.op.x, best.op.y + 1.3, best.op.z, { count: 10, colors: [0xffffff, 0xffe14d], speed: 3, up: 2, size: 0.12, life: 0.5, g: 6 });
        if (mine || hitMe) this.sound?.hit();
      }, 120);
    } else if (mine) this.sound?.swing();
  }

  // ── 연출 ────────────────────────────────────────────────
  setScreen(state) {
    this.world.screen.setState(state);
  }

  /** res: { id: [zone(0 없음 /1 O /2 X), 얻은 점수, 정답 여부(1/0)] }, ans: 'O'|'X' */
  showResults(res, ans) {
    const fx = this.world.effects;
    this.world.setZoneHighlight(ans);
    this.world.ringBell(1);
    for (const [idStr, r] of Object.entries(res || {})) {
      const id = Number(idStr);
      const ch = this.charOf(id);
      const pos = this.posOf(id);
      if (!ch || !pos) continue;
      const gained = r[1];
      const zone = r[0];
      // 연습 문제·동점 결정전은 점수 없이 맞았는지만 온다
      const ok = r.length > 2 ? !!r[2] : gained > 0;
      const at = new THREE.Vector3(pos.x, pos.y + 3.3, pos.z);
      if (ok) {
        ch.setPose('cheer');
        fx.burst(pos.x, pos.y + 1.2, pos.z, { count: 26, colors: [0xffd23f, 0xffffff, 0x4ade80], speed: 5, up: 4 });
        fx.floatText(gained > 0 ? `+${gained}` : '정답!', at, '#ffe14d');
      } else if (zone) {
        ch.setPose('sad');
        fx.burst(pos.x, pos.y + 1, pos.z, { count: 12, colors: [0x6b7280, 0x9ca3af], speed: 2, up: 2, size: 0.25 });
      } else {
        ch.setPose('idle');
      }
    }
  }

  clearResults() {
    this.world.setZoneHighlight(null);
    this.setAllPoses('idle');
  }

  /**
   * 순위 발표 시상식. 1~3등은 시상대 위에서 기뻐하고, 나머지는 둘러서서 축하한다.
   * @param {number[]} ids [1등 id, 2등 id, 3등 id] (0점은 빠져 있음)
   * @param {{final?: boolean}} opt 최종 발표면 폭죽과 효과를 더 길고 크게
   */
  ceremony(ids, { final = false } = {}) {
    const now = performance.now();
    if (!this.cer && this.controls.mode !== 'podium') this.cerPrevCam = this.controls.mode;
    this.cer = { ids: ids.slice(), final, start: now, until: now + (final ? 16000 : 9000), nextFx: now + 400, nextConfetti: now + 1500, poseK: -1 };
    this.cerAudience = new Map();
    this.podiumIds = ids.slice();
    this.world.setZoneHighlight(null);
    this.world.showPodium(ids.length > 0);
    if (!ids.length) {
      this.setAllPoses('idle');
      return;
    }
    this.world.ringBell(final ? 1.6 : 1);
    this.world.effects.confetti(0, WORLD.podiumZ + 3, final ? 16 : 10, final ? 320 : 170, 18);
    this.fireworksUntil = now + (final ? 14000 : 3500);
    this.updateCeremony(now);
    this.controls.setMode('podium');
  }

  finalCeremony(ids) {
    this.ceremony(ids, { final: true });
  }

  endCeremony() {
    this.cer = null;
    this.cerAudience = null;
    this.podiumIds = [];
    this.world.showPodium(false);
    this.fireworksUntil = 0;
    this.setAllPoses('idle');
    if (this.controls.mode === 'podium') {
      const back = this.cerPrevCam && this.cerPrevCam !== 'podium' ? this.cerPrevCam : 'follow';
      this.controls.setMode(back);
    }
  }

  /** 시상식 중 매 프레임: 동작 바꾸기, 축하 이모지, 반짝이, 꽃가루 */
  updateCeremony(now) {
    const c = this.cer;
    if (!c || !c.ids.length) return;
    const fx = this.world.effects;
    // 1~3등: 등수마다 다른 기쁨 동작을 번갈아 가며
    const WIN = [
      ['victory', 'dance', 'victory', 'cheer'],
      ['dance', 'cheer', 'victory', 'dance'],
      ['cheer', 'dance', 'cheer', 'wave'],
    ];
    const k = Math.floor((now - c.start) / 2600);
    if (k !== c.poseK) {
      c.poseK = k;
      c.ids.forEach((id, i) => this.charOf(id)?.setPose(WIN[i][k % 4]));
    }
    // 나머지(선생님 포함): 대부분 박수, 가끔 환호·손 흔들기
    const audience = [];
    const consider = (id, ch) => {
      if (!ch || c.ids.includes(id)) return;
      audience.push({ id, ch });
      const st = this.cerAudience.get(id);
      if (!st || now > st.until) {
        const r = Math.random();
        const pose = r < 0.65 ? 'clap' : r < 0.85 ? 'cheer' : 'wave';
        ch.setPose(pose);
        this.cerAudience.set(id, { until: now + 1400 + Math.random() * 2600 });
      }
    };
    if (this.me) consider(this.me.id, this.me.char);
    for (const o of this.others.values()) if (o.char.group.visible) consider(o.id, o.char);

    if (now > c.until) return;
    if (now > c.nextFx) {
      c.nextFx = now + 300 + Math.random() * 400;
      // 축하하는 친구 머리 위에 이모지
      const n = Math.min(audience.length, 1 + Math.floor(audience.length / 12));
      for (let i = 0; i < n; i++) {
        const a = audience[Math.floor(Math.random() * audience.length)];
        a.ch.showEmote(['👏', '🎉', '🥳', '💖', '👍', '✨', '👏'][Math.floor(Math.random() * 7)], now);
        const p = this.posOf(a.id);
        if (p) fx.burst(p.x, p.y + 2.2, p.z, { count: 6, colors: [0xff5a5a, 0xffd23f, 0x60a5fa, 0xf472b6], speed: 2.5, up: 3, size: 0.12, life: 0.8, g: 6 });
      }
      // 시상대 위 친구들 주변 반짝이
      const cols = [[0xffd23f, 0xffffff, 0xfff3a0], [0xdfe6ef, 0xffffff], [0xe39b5a, 0xffffff]];
      c.ids.forEach((id, i) => {
        const p = this.posOf(id);
        if (p) fx.burst(p.x, p.y + 1.3, p.z, { count: i === 0 ? 16 : 9, colors: cols[i], speed: 3.5, up: 3.5, size: 0.13, life: 0.9, g: 5 });
      });
    }
    if (now > c.nextConfetti) {
      c.nextConfetti = now + (c.final ? 1300 : 1800);
      fx.confetti(0, WORLD.podiumZ + 1, 7, c.final ? 70 : 45, 14);
    }
  }

  loop() {
    requestAnimationFrame(this.loop);
    const now = performance.now();
    let dt = (now - this.clock) / 1000;
    this.clock = now;
    // 느린 기기(낮은 fps)에서도 이동 속도가 크게 줄지 않도록 한 프레임 최대 0.2초까지 반영
    if (dt > 0.2) dt = 0.2;
    if (dt <= 0) return;
    this.t += dt;
    if (this.me) this.updateMe(dt);
    this.updateOthers(dt, now);
    this.updateCeremony(now);
    if (this.fireworksUntil > now && now > this.nextFirework) {
      this.nextFirework = now + 350 + Math.random() * 600;
      const x = (Math.random() - 0.5) * 40;
      const z = -14 + Math.random() * 12;
      this.world.effects.firework(x, 1, z);
      this.sound?.firework();
    }
    // 시상대 쪽을 보다가 사용자가 움직이면 다시 내 캐릭터 따라가기
    if (this.controls.mode === 'podium' && !this.pinned) {
      const mv = this.controls.moveVector();
      if (mv.x || mv.z) this.controls.setMode('follow');
    }
    const anchor = this.me || { x: 0, y: 0, z: 12 };
    this.controls.update(this.world.camera, anchor, dt);
    this.world.update(dt, this.t, now);
    this.onFrame?.(dt, now);
    this.world.render();
  }
}
