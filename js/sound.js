// 8비트 느낌 효과음과 배경음악을 WebAudio로 직접 합성 (음원 파일 없음).

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

export class Sound {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.musicOn = false;
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.musicTimer = 0;
    this.step = 0;
    this.nextTime = 0;
    this.mode = 'calm';
    const unlock = () => {
      this.ensure();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.22;
      this.musicGain.connect(this.master);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  setEnabled(v) {
    this.enabled = v;
    if (!v) this.stopMusic();
  }

  tone(freq, dur, { type = 'square', vol = 0.5, at = 0, slide = 0, dest = null } = {}) {
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(dest || this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  noise(dur, { vol = 0.3, at = 0, hp = 800 } = {}) {
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + at;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = hp;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t);
  }

  // ── 효과음 ──────────────────────────────────────────────
  join() { this.tone(NOTE(76), 0.08, { vol: 0.25 }); this.tone(NOTE(83), 0.1, { vol: 0.25, at: 0.07 }); }
  jump() { this.tone(NOTE(67), 0.12, { vol: 0.15, slide: 1.8, type: 'square' }); }
  tick(urgent) { this.tone(urgent ? NOTE(88) : NOTE(81), 0.05, { vol: urgent ? 0.3 : 0.15 }); }
  start() { [72, 76, 79, 84].forEach((n, i) => this.tone(NOTE(n), 0.12, { vol: 0.3, at: i * 0.08 })); }
  count() { this.tone(NOTE(72), 0.12, { vol: 0.3 }); }
  go() { this.tone(NOTE(84), 0.25, { vol: 0.35 }); }
  drumroll(sec = 1.6) {
    for (let t = 0; t < sec; t += 0.055) this.noise(0.05, { vol: 0.12 + (t / sec) * 0.2, at: t, hp: 1500 });
  }
  correct() {
    this.tone(NOTE(84), 0.12, { vol: 0.35 });
    this.tone(NOTE(88), 0.12, { vol: 0.35, at: 0.1 });
    this.tone(NOTE(91), 0.3, { vol: 0.35, at: 0.2 });
  }
  wrong() {
    this.tone(NOTE(55), 0.18, { vol: 0.3, type: 'sawtooth' });
    this.tone(NOTE(50), 0.35, { vol: 0.3, type: 'sawtooth', at: 0.16 });
  }
  reveal() { this.bell(); }
  bell() {
    this.tone(NOTE(88), 1.2, { vol: 0.35, type: 'triangle' });
    this.tone(NOTE(95), 0.9, { vol: 0.15, type: 'sine' });
  }
  pop() { this.tone(NOTE(90), 0.06, { vol: 0.2, type: 'triangle' }); }
  /** 허공에 팔 휘두르는 소리 */
  swing() { this.noise(0.09, { vol: 0.12, hp: 2500 }); }
  /** 퍽 */
  hit() {
    this.noise(0.07, { vol: 0.25, hp: 300 });
    this.tone(NOTE(48), 0.08, { vol: 0.25, type: 'square', slide: 0.6 });
  }
  firework() {
    this.noise(0.4, { vol: 0.25, hp: 400 });
  }
  /** 짧은 "짜잔" (중간 순위 발표) */
  tada() {
    [[72, 0], [76, 0.09], [79, 0.18]].forEach(([n, at]) => this.tone(NOTE(n), 0.1, { vol: 0.3, at }));
    this.tone(NOTE(84), 0.55, { vol: 0.35, at: 0.27 });
    this.tone(NOTE(60), 0.6, { vol: 0.2, at: 0.27, type: 'triangle' });
  }
  /** 박수 소리: 짧은 잡음을 여러 번 겹쳐서 */
  applause(sec = 3) {
    if (!this.enabled || !this.ensure()) return;
    const n = Math.floor(sec * 24);
    for (let i = 0; i < n; i++) {
      const at = 0.2 + Math.random() * sec;
      const fade = 1 - (at - 0.2) / sec;
      this.noise(0.03 + Math.random() * 0.03, { vol: (0.04 + Math.random() * 0.09) * (0.35 + 0.65 * fade), at, hp: 900 + Math.random() * 1800 });
    }
  }
  fanfare() {
    const mel = [[72, 0.15], [72, 0.15], [72, 0.15], [76, 0.45], [74, 0.15], [76, 0.15], [79, 0.7]];
    let t = 0;
    for (const [n, d] of mel) {
      this.tone(NOTE(n), d * 0.95, { vol: 0.35, at: t });
      this.tone(NOTE(n - 12), d * 0.95, { vol: 0.2, at: t, type: 'triangle' });
      t += d;
    }
    [60, 64, 67, 72].forEach((n) => this.tone(NOTE(n), 1.2, { vol: 0.15, at: t, type: 'triangle' }));
  }

  // ── 배경음악 (간단한 반복 루프) ─────────────────────────
  startMusic() {
    if (this.musicOn || !this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    this.musicOn = true;
    this.step = 0;
    this.nextTime = ctx.currentTime + 0.1;
    clearInterval(this.musicTimer);
    this.musicTimer = setInterval(() => this.schedule(), 50);
  }
  stopMusic() {
    this.musicOn = false;
    clearInterval(this.musicTimer);
  }
  setMusicMode(mode) {
    this.mode = mode;
  }
  schedule() {
    if (!this.ctx || !this.musicOn) return;
    const tense = this.mode === 'tense';
    const bpm = tense ? 150 : 118;
    const s16 = 60 / bpm / 4;
    const bass = tense ? [45, 45, 52, 45, 48, 48, 55, 48] : [48, 55, 52, 55, 53, 57, 55, 59];
    const mel = tense
      ? [69, 0, 72, 0, 69, 0, 76, 74, 72, 0, 69, 0, 67, 0, 69, 0]
      : [72, 0, 76, 79, 0, 76, 72, 0, 74, 0, 77, 81, 0, 79, 76, 74];
    while (this.nextTime < this.ctx.currentTime + 0.15) {
      const st = this.step;
      const at = this.nextTime - this.ctx.currentTime;
      if (st % 2 === 0) {
        const b = bass[Math.floor(st / 4) % bass.length];
        this.tone(NOTE(b), s16 * 1.8, { vol: 0.35, type: 'triangle', at, dest: this.musicGain });
      }
      const m = mel[st % mel.length];
      if (m && st % 32 < 28) this.tone(NOTE(m), s16 * 0.9, { vol: 0.12, type: 'square', at, dest: this.musicGain });
      if (st % 4 === 0) this.noiseHat(at);
      this.nextTime += s16;
      this.step++;
    }
  }
  noiseHat(at) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + at;
    const len = Math.floor(ctx.sampleRate * 0.03);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 6000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    src.connect(f);
    f.connect(g);
    g.connect(this.musicGain);
    src.start(t);
  }
}
