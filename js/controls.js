// 입력과 카메라.
// - 방향키/WASD로 이동(카메라가 바라보는 방향 기준), 스페이스 점프
// - 화면을 끌어서 360도 회전, 휠/두 손가락으로 확대·축소
// - 터치 기기는 왼쪽 아래 가상 조이스틱 + 점프 버튼
import * as THREE from '../vendor/three.module.js';
import { clamp, damp, isTypingTarget } from './util.js';
import { WORLD } from './config.js';

const MOVE_KEYS = {
  ArrowUp: 'f', KeyW: 'f',
  ArrowDown: 'b', KeyS: 'b',
  ArrowLeft: 'l', KeyA: 'l',
  ArrowRight: 'r', KeyD: 'r',
};

export const CAM_PRESETS = {
  follow: { dist: 10, pitch: 0.24 },
  overview: { target: [0, 0, -3], dist: 46, pitch: 0.95, yaw: 0 },
  screen: { target: [0, WORLD.screen.y + WORLD.screen.h / 2, WORLD.screen.z], dist: 21, pitch: 0.06, yaw: 0 },
  podium: { target: [0, 5.5, WORLD.podiumZ], dist: 17, pitch: 0.25, yaw: 0 },
};

/** 선분(o → o+d)이 상자 b에 처음 닿는 비율 t (0~1). 시작점이 상자 안이거나 안 닿으면 1. */
function rayBox(o, d, b) {
  let tmin = 0;
  let tmax = 1;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-9) {
      if (o[a] < b.min[a] || o[a] > b.max[a]) return 1;
    } else {
      let t1 = (b.min[a] - o[a]) / d[a];
      let t2 = (b.max[a] - o[a]) / d[a];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return 1;
    }
  }
  return tmin > 0 ? tmin : 1;
}

export class Controls {
  constructor(dom, opt = {}) {
    this.dom = dom;
    this.held = new Set();
    this.jumpQueued = false;
    this.flyUp = false;
    this.flyDown = false;
    this.joy = { x: 0, y: 0 };
    this.yaw = 0;
    this.pitch = CAM_PRESETS.follow.pitch;
    this.dist = CAM_PRESETS.follow.dist;
    this.mode = 'follow';
    this.target = new THREE.Vector3(0, 2, 10);
    this.camPos = new THREE.Vector3(0, 8, 26);
    this.pointers = new Map();
    this.pinchDist = 0;
    this.onKey = opt.onKey || null;
    this.enabled = true;
    this.userMoved = false;
    this.autoT = 0;

    window.addEventListener('keydown', (e) => this.keydown(e));
    window.addEventListener('keyup', (e) => this.keyup(e));
    window.addEventListener('blur', () => this.held.clear());
    dom.addEventListener('pointerdown', (e) => this.pdown(e));
    dom.addEventListener('pointermove', (e) => this.pmove(e));
    dom.addEventListener('pointerup', (e) => this.pup(e));
    dom.addEventListener('pointercancel', (e) => this.pup(e));
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.dist = clamp(this.dist * (1 + Math.sign(e.deltaY) * 0.1), 4, 70);
    }, { passive: false });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    // 클릭(끌지 않고 짧게 누르기) → 공격 동작. 휴대폰은 화면 톡 치기 또는 👊 버튼
    this.onTap = null;
    this.tapInfo = null;
    if (opt.punchButton) {
      opt.punchButton.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.onTap?.();
      });
    }

    if (opt.joystick) this.bindJoystick(opt.joystick);
    if (opt.jumpButton) {
      opt.jumpButton.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.jumpQueued = true;
        this.flyUp = true;
      });
      const up = () => (this.flyUp = false);
      opt.jumpButton.addEventListener('pointerup', up);
      opt.jumpButton.addEventListener('pointercancel', up);
      opt.jumpButton.addEventListener('pointerleave', up);
    }
  }

  keydown(e) {
    if (isTypingTarget(e.target)) return;
    const m = MOVE_KEYS[e.code];
    if (m) {
      this.held.add(m);
      e.preventDefault();
    } else if (e.code === 'Space') {
      if (!e.repeat) this.jumpQueued = true;
      this.flyUp = true;
      e.preventDefault();
    } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.flyDown = true;
    }
    if (this.onKey) this.onKey(e);
  }

  keyup(e) {
    const m = MOVE_KEYS[e.code];
    if (m) this.held.delete(m);
    if (e.code === 'Space') this.flyUp = false;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.flyDown = false;
  }

  pdown(e) {
    // 일부 기기/상황에서 포인터 캡처가 실패(예외)해도 나머지 처리는 계속되게
    try {
      this.dom.setPointerCapture?.(e.pointerId);
    } catch {
      /* 무시 */
    }
    this.dom.focus?.({ preventScroll: true });
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      // 시간은 이벤트가 생긴 시각(e.timeStamp)으로 잰다: 느린 기기에서 처리 지연이 있어도 짧은 탭으로 인식되게
      this.tapInfo = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, ok: e.pointerType !== 'mouse' || e.button === 0 };
    } else this.tapInfo = null;
    if (this.pointers.size === 2) this.pinchDist = this.pinchLen();
  }
  pmove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const ti = this.tapInfo;
    if (ti && ti.id === e.pointerId && Math.hypot(e.clientX - ti.x, e.clientY - ti.y) > 8) this.tapInfo = null;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.pointers.size === 1) {
      this.yaw -= dx * 0.0065;
      this.pitch = clamp(this.pitch + dy * 0.005, -0.05, 1.45);
      this.userMoved = true;
    } else if (this.pointers.size === 2) {
      const d = this.pinchLen();
      if (this.pinchDist > 0 && d > 0) this.dist = clamp(this.dist * (this.pinchDist / d), 4, 70);
      this.pinchDist = d;
    }
  }
  pup(e) {
    const ti = this.tapInfo;
    if (ti && ti.id === e.pointerId && e.type === 'pointerup' && ti.ok && e.timeStamp - ti.t < 400) this.onTap?.();
    this.tapInfo = null;
    this.pointers.delete(e.pointerId);
    this.pinchDist = this.pointers.size === 2 ? this.pinchLen() : 0;
  }
  pinchLen() {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  bindJoystick(el) {
    const knob = el.querySelector('.knob');
    let id = null;
    let cx = 0;
    let cy = 0;
    const R = 50;
    const set = (x, y) => {
      const d = Math.hypot(x, y);
      const k = d > R ? R / d : 1;
      x *= k;
      y *= k;
      knob.style.transform = `translate(${x}px, ${y}px)`;
      this.joy.x = x / R;
      this.joy.y = y / R;
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      id = e.pointerId;
      try {
        el.setPointerCapture(id);
      } catch {
        /* 무시 */
      }
      const r = el.getBoundingClientRect();
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
      set(e.clientX - cx, e.clientY - cy);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId === id) set(e.clientX - cx, e.clientY - cy);
    });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      set(0, 0);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /** 카메라 기준 이동 방향(월드 xz, 길이 ≤ 1) */
  moveVector() {
    if (!this.enabled) return { x: 0, z: 0 };
    let f = 0;
    let r = 0;
    if (this.held.has('f')) f += 1;
    if (this.held.has('b')) f -= 1;
    if (this.held.has('r')) r += 1;
    if (this.held.has('l')) r -= 1;
    f += -this.joy.y;
    r += this.joy.x;
    const len = Math.hypot(f, r);
    if (len > 1) {
      f /= len;
      r /= len;
    }
    if (len < 0.08) return { x: 0, z: 0 };
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    // 앞 = (-sin, -cos), 오른쪽 = (cos, -sin)
    return { x: -s * f + c * r, z: -c * f - s * r };
  }

  consumeJump() {
    const j = this.jumpQueued;
    this.jumpQueued = false;
    return j && this.enabled;
  }

  setMode(mode) {
    this.mode = mode;
    const p = CAM_PRESETS[mode];
    if (!p) return;
    if (p.yaw != null) this.yaw = p.yaw;
    this.pitch = p.pitch;
    this.dist = p.dist;
    this.userMoved = false;
    this.autoT = 0;
  }

  resetBehind() {
    this.yaw = 0;
    this.pitch = CAM_PRESETS.follow.pitch;
    this.dist = CAM_PRESETS.follow.dist;
  }

  /** 매 프레임 카메라 위치 갱신. me = {x,y,z} (follow 모드 기준점) */
  update(camera, me, dt) {
    let tx, ty, tz;
    const p = CAM_PRESETS[this.mode];
    if (this.mode === 'follow' || !p || !p.target) {
      tx = me.x;
      ty = me.y + 1.7;
      tz = me.z;
    } else {
      [tx, ty, tz] = p.target;
    }
    if (this.mode === 'podium' && !this.userMoved) {
      this.autoT += dt;
      this.yaw = Math.sin(this.autoT * 0.35) * 0.6;
    }
    this.target.x = damp(this.target.x, tx, 10, dt);
    this.target.y = damp(this.target.y, ty, 10, dt);
    this.target.z = damp(this.target.z, tz, 10, dt);
    const cp = Math.cos(this.pitch);
    const want = new THREE.Vector3(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    );
    if (want.y < 0.6) want.y = 0.6;
    // 나무·전광판 뒤로 카메라가 들어가면 그 앞으로 당겨 온다
    if (this.blockers && this.blockers.length) {
      const o = [this.target.x, this.target.y, this.target.z];
      const d = [want.x - o[0], want.y - o[1], want.z - o[2]];
      let tHit = 1;
      for (const b of this.blockers) tHit = Math.min(tHit, rayBox(o, d, b));
      if (tHit < 1) {
        const t = Math.max(0.12, tHit - 0.04);
        want.set(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t);
      }
    }
    const k = 1 - Math.exp(-dt * 12);
    this.camPos.lerp(want, k);
    camera.position.copy(this.camPos);
    // follow 모드에서는 캐릭터보다 살짝 앞(전광판 쪽)을 바라봐서 화면이 잘 보이게
    const look = this.target.clone();
    if (this.mode === 'follow') look.y += 0.9;
    camera.lookAt(look);
  }
}
