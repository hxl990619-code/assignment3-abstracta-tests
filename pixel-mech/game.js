(() => {
  'use strict';

  const W = 480;
  const H = 270;
  const FLOOR = 224;
  const STEP = 1 / 60;
  const ARENA_LEFT = 28;
  const ARENA_RIGHT = 452;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.imageSmoothingEnabled = false;

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min, max) => min + Math.random() * (max - min);
  const sign = (v) => (v < 0 ? -1 : 1);
  const distance = (a, b) => Math.abs(a.x - b.x);

  function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function pixelRect(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function pixelText(text, x, y, size, color, align = 'left', weight = 'bold') {
    ctx.font = `${weight} ${size}px "Courier New", monospace`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, Math.round(x), Math.round(y));
  }

  /* ------------------------------------------------------------------ */
  /* Audio: synthesized chiptune SFX and a low-volume battle loop.       */
  /* ------------------------------------------------------------------ */

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.enabled = true;
      this.musicTimer = null;
      this.musicStep = 0;
      this.nextNoteAt = 0;
    }

    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.5 : 0;
      this.master.connect(this.ctx.destination);
    }

    setEnabled(enabled) {
      this.enabled = enabled;
      if (this.master) {
        this.master.gain.setTargetAtTime(enabled ? 0.5 : 0, this.ctx.currentTime, 0.03);
      }
      if (enabled) {
        this.init();
        this.startMusic();
      }
    }

    tone(freq, endFreq, duration, type = 'square', volume = 0.06, delay = 0) {
      if (!this.ctx || !this.enabled) return;
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    }

    noise(duration = 0.1, volume = 0.08, filterFreq = 1200, type = 'highpass') {
      if (!this.ctx || !this.enabled) return;
      const length = Math.max(1, Math.floor(this.ctx.sampleRate * duration));
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length);
      }
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = filterFreq;
      const gain = this.ctx.createGain();
      gain.gain.value = volume;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      source.start();
    }

    play(name) {
      if (!this.ctx || !this.enabled) return;
      switch (name) {
        case 'ui':
          this.tone(520, 760, 0.06, 'square', 0.035);
          break;
        case 'jump':
          this.tone(150, 310, 0.11, 'square', 0.045);
          break;
        case 'swing':
          this.noise(0.09, 0.045, 2400, 'highpass');
          this.tone(300, 130, 0.08, 'sawtooth', 0.025);
          break;
        case 'hit':
          this.noise(0.1, 0.09, 950, 'bandpass');
          this.tone(120, 50, 0.13, 'square', 0.07);
          break;
        case 'block':
          this.tone(760, 380, 0.1, 'square', 0.04);
          this.noise(0.07, 0.035, 2800, 'highpass');
          break;
        case 'charge':
          this.tone(95, 330, 0.24, 'sawtooth', 0.035);
          break;
        case 'cannon':
          this.noise(0.18, 0.1, 700, 'lowpass');
          this.tone(240, 48, 0.26, 'sawtooth', 0.075);
          break;
        case 'guardBreak':
          this.tone(580, 85, 0.32, 'square', 0.06);
          this.noise(0.2, 0.08, 1500, 'bandpass');
          break;
        case 'ko':
          this.noise(0.5, 0.11, 380, 'lowpass');
          this.tone(190, 28, 0.7, 'sawtooth', 0.09);
          break;
        case 'ready':
          this.tone(440, 440, 0.09, 'square', 0.05);
          break;
        case 'fight':
          this.tone(440, 440, 0.08, 'square', 0.05);
          this.tone(660, 660, 0.08, 'square', 0.05, 0.08);
          this.tone(880, 880, 0.18, 'square', 0.055, 0.16);
          break;
        case 'win':
          [523, 659, 784, 1046].forEach((f, i) => this.tone(f, f, 0.17, 'square', 0.045, i * 0.11));
          break;
        case 'lose':
          [330, 294, 247, 196].forEach((f, i) => this.tone(f, f * 0.94, 0.2, 'triangle', 0.045, i * 0.12));
          break;
      }
    }

    startMusic() {
      if (!this.ctx || this.musicTimer) return;
      this.musicStep = 0;
      this.nextNoteAt = this.ctx.currentTime + 0.15;
      this.musicTimer = window.setInterval(() => this.scheduleMusic(), 90);
    }

    scheduleMusic() {
      if (!this.ctx || !this.enabled) return;
      const pattern = [110, 110, 164.81, 110, 130.81, 110, 196, 164.81];
      const bass = [55, 55, 55, 65.41];
      while (this.nextNoteAt < this.ctx.currentTime + 0.22) {
        const step = this.musicStep % 16;
        const note = pattern[step % pattern.length];
        this.noteAt(note * 2, this.nextNoteAt, 0.055, step % 2 === 0 ? 0.009 : 0.0045);
        if (step % 4 === 0) {
          this.noteAt(bass[(step / 4) % bass.length], this.nextNoteAt, 0.17, 0.018, 'triangle');
        }
        if (step === 7 || step === 15) {
          this.noteAt(note * 4, this.nextNoteAt + 0.08, 0.04, 0.004);
        }
        this.musicStep += 1;
        this.nextNoteAt += 0.15;
      }
    }

    noteAt(freq, at, duration, volume, type = 'square') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(at);
      osc.stop(at + duration + 0.02);
    }
  }

  const audio = new AudioEngine();

  /* ------------------------------------------------------------------ */
  /* Keyboard input                                                      */
  /* ------------------------------------------------------------------ */

  class InputManager {
    constructor() {
      this.keys = new Set();
      this.pressed = new Set();
      this.gameKeys = new Set([
        'KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyF', 'KeyG', 'KeyJ', 'KeyK',
        'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space',
      ]);
      window.addEventListener('keydown', (event) => {
        if (this.gameKeys.has(event.code)) event.preventDefault();
        if (!event.repeat) this.pressed.add(event.code);
        this.keys.add(event.code);
      });
      window.addEventListener('keyup', (event) => {
        this.keys.delete(event.code);
      });
      window.addEventListener('blur', () => {
        this.keys.clear();
        this.pressed.clear();
      });
    }

    isDown(code) {
      return this.keys.has(code);
    }

    wasPressed(code) {
      return this.pressed.has(code);
    }

    endStep() {
      this.pressed.clear();
    }
  }

  const input = new InputManager();

  /* ------------------------------------------------------------------ */
  /* Background is painted once into an offscreen canvas, then animated  */
  /* details (lights, dust, sun sweep) are layered on every frame.       */
  /* ------------------------------------------------------------------ */

  const backdrop = document.createElement('canvas');
  backdrop.width = W;
  backdrop.height = H;

  function seeded(seed) {
    let value = seed >>> 0;
    return () => {
      value = (value * 1664525 + 1013904223) >>> 0;
      return value / 4294967296;
    };
  }

  function makeBackdrop() {
    const b = backdrop.getContext('2d');
    const random = seeded(7072026);

    const sky = [
      [0, 74, '#050713'],
      [74, 105, '#0a0a1e'],
      [105, 128, '#171030'],
      [128, 151, '#2c133f'],
      [151, 177, '#541b49'],
      [177, 218, '#25152f'],
      [218, 270, '#0b0b16'],
    ];
    sky.forEach(([y, end, color]) => {
      b.fillStyle = color;
      b.fillRect(0, y, W, end - y);
    });

    for (let i = 0; i < 84; i += 1) {
      const x = Math.floor(random() * W);
      const y = Math.floor(random() * 150);
      const bright = random() > 0.82;
      b.fillStyle = bright ? 'rgba(161, 241, 255, 0.8)' : 'rgba(116, 150, 181, 0.4)';
      b.fillRect(x, y, bright ? 2 : 1, 1);
    }

    // Pixel sun with scanline cuts.
    const sunX = 377;
    const sunY = 102;
    const sunR = 34;
    for (let y = -sunR; y <= sunR; y += 1) {
      if (y > -6 && Math.floor(y / 3) % 2 === 0) continue;
      const half = Math.floor(Math.sqrt(sunR * sunR - y * y));
      const shade = y < -10 ? '#ffcf72' : y < 12 ? '#ff9160' : '#f35f6a';
      b.fillStyle = shade;
      b.fillRect(sunX - half, sunY + y, half * 2, 1);
    }
    b.fillStyle = 'rgba(255, 192, 105, 0.15)';
    b.fillRect(sunX - 48, sunY - 48, 96, 96);

    // Distant megacity.
    const drawSkyline = (baseY, color, minH, maxH, windowColor, chance) => {
      let x = -8;
      while (x < W + 10) {
        const w = 10 + Math.floor(random() * 24);
        const h = minH + Math.floor(random() * (maxH - minH));
        b.fillStyle = color;
        b.fillRect(x, baseY - h, w, h);
        if (random() > 0.45) {
          b.fillRect(x + Math.floor(w / 2), baseY - h - 10, 2, 10);
          b.fillStyle = 'rgba(255, 91, 113, 0.8)';
          b.fillRect(x + Math.floor(w / 2), baseY - h - 11, 1, 1);
        }
        for (let wy = baseY - h + 5; wy < baseY - 4; wy += 7) {
          for (let wx = x + 3; wx < x + w - 2; wx += 5) {
            if (random() < chance) {
              b.fillStyle = windowColor;
              b.fillRect(wx, wy, 1, 2);
            }
          }
        }
        x += w + 2 + Math.floor(random() * 5);
      }
    };

    drawSkyline(206, '#111a2d', 30, 86, 'rgba(92, 191, 210, 0.34)', 0.18);
    drawSkyline(218, '#0a101d', 20, 64, 'rgba(255, 160, 86, 0.3)', 0.12);

    // Distant elevated rail.
    b.fillStyle = '#0b1322';
    b.fillRect(0, 191, W, 4);
    for (let x = 8; x < W; x += 34) {
      b.fillStyle = '#101b2d';
      b.fillRect(x, 194, 3, 24);
    }
    b.fillStyle = 'rgba(98, 242, 255, 0.5)';
    b.fillRect(0, 190, W, 1);

    // Arena slab and perspective grid.
    b.fillStyle = '#12121e';
    b.fillRect(0, 218, W, 52);
    b.fillStyle = '#1b1b2a';
    b.fillRect(0, 219, W, 2);
    b.fillStyle = 'rgba(98, 242, 255, 0.72)';
    b.fillRect(0, 218, W, 1);
    b.fillStyle = 'rgba(255, 82, 111, 0.35)';
    b.fillRect(0, 221, W, 1);

    for (let i = 0; i < 7; i += 1) {
      const y = 228 + i * i * 1.2;
      b.fillStyle = `rgba(94, 154, 176, ${0.17 - i * 0.018})`;
      b.fillRect(0, Math.floor(y), W, 1);
    }
    for (let x = -W; x <= W * 2; x += 40) {
      b.strokeStyle = 'rgba(89, 135, 156, 0.11)';
      b.lineWidth = 1;
      b.beginPath();
      b.moveTo(240, 218);
      b.lineTo(x, 270);
      b.stroke();
    }

    // Central arena ring.
    b.strokeStyle = 'rgba(255, 200, 87, 0.2)';
    b.lineWidth = 1;
    b.beginPath();
    b.ellipse(240, 244, 92, 15, 0, 0, Math.PI * 2);
    b.stroke();
    b.strokeStyle = 'rgba(98, 242, 255, 0.15)';
    b.beginPath();
    b.ellipse(240, 244, 78, 11, 0, 0, Math.PI * 2);
    b.stroke();

    // Left and right industrial pillars / barriers.
    const drawPillar = (x, flip) => {
      b.fillStyle = '#080d17';
      b.fillRect(x, 142, 34, 116);
      b.fillStyle = '#152336';
      b.fillRect(x + (flip ? 4 : 0), 142, 30, 4);
      b.fillStyle = '#0e1928';
      b.fillRect(x + 4, 150, 26, 60);
      b.fillStyle = 'rgba(98, 242, 255, 0.32)';
      b.fillRect(x + 8, 158, 2, 38);
      b.fillStyle = 'rgba(255, 82, 111, 0.32)';
      b.fillRect(x + 14, 158, 2, 38);
      b.fillStyle = '#18283a';
      for (let y = 154; y < 208; y += 10) b.fillRect(x + 20, y, 7, 3);
      b.fillStyle = '#0b1421';
      b.fillRect(x - 4, 206, 42, 18);
      b.fillStyle = 'rgba(255, 200, 87, 0.45)';
      for (let sx = x + 2; sx < x + 36; sx += 10) {
        b.fillRect(sx, 211, 5, 2);
      }
    };
    drawPillar(30, false);
    drawPillar(416, true);

    // Hanging cables.
    b.strokeStyle = 'rgba(92, 131, 152, 0.28)';
    b.lineWidth = 1;
    for (let i = 0; i < 3; i += 1) {
      b.beginPath();
      b.moveTo(0, 38 + i * 7);
      b.bezierCurveTo(140, 58 + i * 9, 310, 18 + i * 8, W, 42 + i * 7);
      b.stroke();
    }

    // Arena signage.
    b.fillStyle = 'rgba(4, 9, 17, 0.82)';
    b.fillRect(32, 92, 86, 25);
    b.strokeStyle = 'rgba(98, 242, 255, 0.3)';
    b.strokeRect(32.5, 92.5, 85, 24);
    b.font = 'bold 7px "Courier New", monospace';
    b.fillStyle = '#62f2ff';
    b.fillText('MECH DUEL', 38, 103);
    b.fillStyle = '#ffc857';
    b.fillText('SECTOR 7', 38, 112);
    b.fillStyle = 'rgba(255, 82, 111, 0.65)';
    b.fillRect(32, 92, 2, 25);

    // Foreground platform lip.
    b.fillStyle = '#070811';
    b.fillRect(0, 260, W, 10);
    b.fillStyle = 'rgba(98, 242, 255, 0.12)';
    b.fillRect(0, 260, W, 1);
  }

  makeBackdrop();

  const ambientMotes = Array.from({ length: 28 }, () => ({
    x: Math.random() * W,
    y: 110 + Math.random() * 130,
    speed: 3 + Math.random() * 9,
    drift: 2 + Math.random() * 5,
    size: Math.random() > 0.8 ? 2 : 1,
    phase: Math.random() * Math.PI * 2,
  }));

  function drawBackground(time, shakeX = 0) {
    ctx.drawImage(backdrop, Math.round(shakeX * 0.18), 0);

    // Sun bloom and a slow scanning band.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(377, 102, 3, 377, 102, 70);
    glow.addColorStop(0, 'rgba(255, 176, 99, 0.18)');
    glow.addColorStop(1, 'rgba(255, 176, 99, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(300, 25, 154, 154);
    const scanY = 82 + ((time * 7) % 28);
    ctx.fillStyle = 'rgba(255, 82, 111, 0.24)';
    ctx.fillRect(338, scanY, 78, 1);
    ctx.restore();

    // Searchlights from the arena rig.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const swing = Math.sin(time * 0.55) * 0.12;
    ctx.fillStyle = 'rgba(98, 242, 255, 0.035)';
    ctx.beginPath();
    ctx.moveTo(72, 0);
    ctx.lineTo(32, 224);
    ctx.lineTo(142, 224);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 82, 111, 0.03)';
    ctx.beginPath();
    ctx.moveTo(412, 0);
    ctx.lineTo(348 + swing * 40, 224);
    ctx.lineTo(458 + swing * 40, 224);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Arena beacons.
    const pulse = 0.45 + Math.sin(time * 3.1) * 0.18;
    ctx.fillStyle = `rgba(98, 242, 255, ${pulse})`;
    ctx.fillRect(37, 151, 3, 4);
    ctx.fillRect(443, 151, 3, 4);
    ctx.fillStyle = `rgba(255, 82, 111, ${0.35 + Math.sin(time * 2.4 + 1) * 0.18})`;
    ctx.fillRect(405, 64, 2, 2);
    ctx.fillRect(68, 84, 2, 2);

    // Drifting dust / embers.
    ambientMotes.forEach((mote) => {
      const x = (mote.x + Math.sin(time * 0.5 + mote.phase) * mote.drift + time * 2) % (W + 20) - 10;
      const y = mote.y - ((time * mote.speed + mote.phase * 17) % 130);
      const alpha = 0.12 + 0.18 * (0.5 + Math.sin(time + mote.phase) * 0.5);
      ctx.fillStyle = mote.size === 2 ? `rgba(255, 200, 87, ${alpha})` : `rgba(98, 242, 255, ${alpha * 0.8})`;
      ctx.fillRect(Math.round(x), Math.round(y), mote.size, mote.size);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Procedural pixel-art mechs                                          */
  /* ------------------------------------------------------------------ */

  const PALETTES = {
    cyan: {
      dark: '#03151d',
      deep: '#0a2b39',
      body: '#137d94',
      mid: '#27b8cd',
      light: '#75f4ff',
      hot: '#e3ffff',
      metal: '#315a68',
      metalLight: '#548798',
      trim: '#ffc857',
      glow: '98, 242, 255',
    },
    red: {
      dark: '#21060d',
      deep: '#45101e',
      body: '#a62c41',
      mid: '#e3425a',
      light: '#ff7d88',
      hot: '#ffe3de',
      metal: '#66303b',
      metalLight: '#9b515e',
      trim: '#ffc857',
      glow: '255, 82, 111',
    },
    flash: {
      dark: '#28414b',
      deep: '#a7c8cf',
      body: '#e8fdff',
      mid: '#ffffff',
      light: '#ffffff',
      hot: '#ffffff',
      metal: '#d6f4f7',
      metalLight: '#ffffff',
      trim: '#ffffff',
      glow: '255, 255, 255',
    },
  };

  function limb(x1, y1, x2, y2, width, outer, inner, highlight = null) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(Math.round(x1), Math.round(y1));
    ctx.rotate(angle);
    ctx.fillStyle = outer;
    ctx.fillRect(-2, -width / 2 - 2, Math.round(len) + 4, width + 4);
    ctx.fillStyle = inner;
    ctx.fillRect(0, -width / 2, Math.round(len), width);
    if (highlight) {
      ctx.fillStyle = highlight;
      ctx.fillRect(1, -width / 2, Math.round(len) - 1, 1);
    }
    ctx.restore();
  }

  function drawShadow(mech, time) {
    const air = clamp(mech.y - FLOOR, 0, 80);
    const scale = 1 - air / 150;
    ctx.save();
    ctx.globalAlpha = 0.34 * scale;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.ellipse(Math.round(mech.x), FLOOR + 2, 21 * scale, 4.5 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = mech.id === 0 ? '#62f2ff' : '#ff526f';
    ctx.beginPath();
    ctx.ellipse(Math.round(mech.x), FLOOR + 3, 27 * scale, 6 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawMech(mech, time) {
    const flash = mech.flash > 0 && Math.floor(mech.flash * 52) % 2 === 0;
    const pal = flash ? PALETTES.flash : mech.palette;
    const walking = mech.state === 'walk' && mech.onGround;
    const swing = walking ? Math.sin(mech.walkPhase) * 5.5 : 0;
    const frontLift = walking ? Math.max(0, Math.sin(mech.walkPhase)) * 3.5 : 0;
    const backLift = walking ? Math.max(0, -Math.sin(mech.walkPhase)) * 3.5 : 0;
    const airborne = !mech.onGround && mech.state !== 'ko';
    const tuck = airborne ? 7 : 0;
    const bob = mech.onGround && mech.state !== 'ko'
      ? Math.sin(time * 3.6 + mech.seed) * 1.1
      : 0;

    let lean = 0;
    if (mech.state === 'hit') lean = -3.5;
    if (mech.state === 'light' || mech.state === 'heavy') {
      const ratio = mech.attackTime / mech.attackDef.duration;
      lean = ratio < 0.38 ? -2 : ratio < 0.62 ? 3 : 1;
    }

    drawShadow(mech, time);

    ctx.save();
    ctx.translate(Math.round(mech.x), Math.round(mech.y + bob));
    ctx.scale(mech.facing, 1);

    if (mech.state === 'ko') {
      const fall = clamp(mech.stateTime * 3.4, 0, 1);
      ctx.translate(0, -fall * 6);
      ctx.rotate(-fall * 1.28);
      ctx.globalAlpha = 1 - clamp((mech.stateTime - 1.5) * 0.35, 0, 0.55);
    }

    // Rear arm.
    const rearSwing = walking ? -Math.sin(mech.walkPhase) * 3 : 0;
    limb(-10, -34, -14 + rearSwing * 0.4, -23, 6, pal.dark, pal.deep);
    pixelRect(-18 + rearSwing * 0.4, -25, 8, 6, pal.dark);
    pixelRect(-17 + rearSwing * 0.4, -24, 6, 4, pal.metal);

    // Backpack / thruster housing.
    pixelRect(-18, -40, 10, 17, pal.dark);
    pixelRect(-17, -39, 8, 14, pal.deep);
    pixelRect(-16, -37, 5, 2, pal.metalLight);
    pixelRect(-16, -33, 5, 2, pal.metal);
    if (airborne || mech.state === 'heavy') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const flicker = 3 + Math.random() * 3;
      ctx.fillStyle = `rgba(${pal.glow}, ${0.4 + Math.random() * 0.25})`;
      ctx.fillRect(-17, -24, 4, flicker);
      ctx.fillStyle = 'rgba(255, 200, 87, 0.5)';
      ctx.fillRect(-16, -22, 2, Math.max(1, flicker - 2));
      ctx.restore();
    }

    // Legs. The dark rear leg sells the side-view silhouette.
    const backFootX = -7 - swing - tuck * 0.8;
    const backFootY = -backLift - (airborne ? 8 : 0) - (mech.state === 'ko' ? -2 : 0);
    limb(-6, -22, -4 + (backFootX + 4) * 0.28, -12, 6, pal.dark, pal.deep);
    limb(-4 + (backFootX + 4) * 0.28, -12, backFootX + 1, backFootY + 4, 5, pal.dark, pal.metal);
    pixelRect(backFootX - 5, backFootY - 4, 13, 4, pal.dark);
    pixelRect(backFootX - 4, backFootY - 4, 11, 2, pal.deep);

    const frontFootX = 7 + swing + tuck * 0.6;
    const frontFootY = -frontLift - (airborne ? 9 : 0) - (mech.state === 'ko' ? -1 : 0);
    limb(6, -22, 5 + (frontFootX - 5) * 0.3, -12, 7, pal.dark, pal.body, pal.mid);
    limb(5 + (frontFootX - 5) * 0.3, -12, frontFootX - 1, frontFootY + 4, 6, pal.dark, pal.metal, pal.metalLight);
    pixelRect(5 + (frontFootX - 5) * 0.3 - 4, -15, 7, 6, pal.dark);
    pixelRect(5 + (frontFootX - 5) * 0.3 - 3, -14, 5, 4, pal.mid);
    pixelRect(frontFootX - 6, frontFootY - 4, 15, 4, pal.dark);
    pixelRect(frontFootX - 5, frontFootY - 4, 13, 2, pal.metalLight);
    pixelRect(frontFootX + 3, frontFootY - 3, 4, 1, pal.trim);

    // Hip and waist.
    pixelRect(-9, -25, 18, 5, pal.dark);
    pixelRect(-7, -24, 14, 3, pal.metal);

    // Torso block.
    ctx.fillStyle = pal.dark;
    ctx.beginPath();
    ctx.moveTo(-11, -42);
    ctx.lineTo(10, -42);
    ctx.lineTo(14, -35);
    ctx.lineTo(11, -24);
    ctx.lineTo(-9, -23);
    ctx.lineTo(-14, -32);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal.body;
    ctx.beginPath();
    ctx.moveTo(-9, -40);
    ctx.lineTo(8 + lean * 0.4, -40);
    ctx.lineTo(11, -34);
    ctx.lineTo(8, -26);
    ctx.lineTo(-8, -25);
    ctx.lineTo(-11, -32);
    ctx.closePath();
    ctx.fill();
    pixelRect(-9, -39, 16, 2, pal.mid);
    pixelRect(8, -35, 2, 7, pal.deep);

    // Chest armor plates and vents.
    pixelRect(-11, -33, 6, 4, pal.deep);
    pixelRect(-11, -28, 6, 2, pal.metalLight);
    pixelRect(4, -31, 6, 3, pal.deep);
    pixelRect(4, -26, 6, 2, pal.metal);
    pixelRect(-6, -38, 5, 2, pal.trim);
    pixelRect(-6, -27, 5, 2, pal.trim);

    // Reactor core.
    const corePulse = 0.72 + Math.sin(time * 5 + mech.seed) * 0.2;
    pixelRect(-2, -34, 6, 6, pal.dark);
    pixelRect(-1, -33, 4, 4, pal.light);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = `rgba(${pal.glow}, ${corePulse * 0.5})`;
    ctx.fillRect(-4, -35, 10, 8);
    ctx.restore();
    pixelRect(0, -32, 2, 2, pal.hot);

    // Shoulder pods.
    pixelRect(-17, -40, 9, 9, pal.dark);
    pixelRect(-16, -39, 7, 6, pal.metal);
    pixelRect(-15, -38, 5, 2, pal.metalLight);
    pixelRect(8, -41, 9, 10, pal.dark);
    pixelRect(9, -40, 7, 8, pal.metal);
    pixelRect(10, -39, 5, 2, pal.light);

    // Head and antenna.
    pixelRect(-4, -46, 10, 5, pal.dark);
    pixelRect(-8, -52, 15, 8, pal.dark);
    pixelRect(-7, -51, 13, 6, pal.body);
    pixelRect(-7, -50, 12, 2, pal.light);
    pixelRect(1, -47, 5, 2, pal.hot);
    pixelRect(-6, -48, 5, 1, pal.mid);
    pixelRect(-7, -53, 18, 2, pal.dark);
    pixelRect(-6, -53, 16, 1, pal.metalLight);
    pixelRect(2, -56, 1, 4, pal.metalLight);
    pixelRect(2, -57, 2, 1, pal.trim);
    if (Math.sin(time * 8 + mech.seed) > 0.2) {
      ctx.fillStyle = pal.light;
      ctx.fillRect(2, -58, 2, 1);
    }
    pixelRect(-8, -57, 3, 2, pal.trim);

    // Front arm state machine.
    const shoulderX = 11;
    const shoulderY = -35;
    let armMode = 'idle';
    if (mech.state === 'block') armMode = 'block';
    else if (mech.state === 'light') armMode = 'light';
    else if (mech.state === 'heavy') armMode = 'heavy';
    else if (mech.state === 'hit') armMode = 'hit';
    else if (mech.victory) armMode = 'victory';

    if (armMode === 'light') {
      const attackRatio = mech.attackTime / mech.attackDef.duration;
      const extend = attackRatio < 0.25 ? attackRatio * 4 : 1;
      limb(shoulderX, shoulderY, 21 + extend * 3, -32, 7, pal.dark, pal.metal, pal.metalLight);
      limb(21 + extend * 3, -32, 30 + extend * 7, -32, 8, pal.dark, pal.body, pal.mid);
      pixelRect(30 + extend * 7, -37, 9, 9, pal.dark);
      pixelRect(31 + extend * 7, -36, 7, 7, pal.metalLight);
      pixelRect(32 + extend * 7, -34, 5, 2, pal.light);
      if (attackRatio > 0.3 && attackRatio < 0.72) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(${pal.glow}, 0.78)`;
        ctx.fillRect(37 + extend * 7, -35, 16, 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.fillRect(38 + extend * 7, -34, 12, 1);
        ctx.fillStyle = `rgba(${pal.glow}, 0.2)`;
        ctx.fillRect(37 + extend * 7, -40, 18, 12);
        ctx.restore();
      }
    } else if (armMode === 'heavy') {
      const ratio = mech.attackTime / mech.attackDef.duration;
      const recoil = ratio > 0.4 && ratio < 0.55 ? -4 : 0;
      limb(shoulderX, shoulderY, 18, -35, 8, pal.dark, pal.metal, pal.metalLight);
      pixelRect(15 + recoil, -40, 13, 11, pal.dark);
      pixelRect(16 + recoil, -39, 11, 9, pal.deep);
      pixelRect(23 + recoil, -38, 11, 7, pal.dark);
      pixelRect(24 + recoil, -37, 10, 5, pal.metal);
      pixelRect(27 + recoil, -36, 7, 1, pal.metalLight);
      pixelRect(33 + recoil, -38, 4, 7, pal.dark);
      pixelRect(34 + recoil, -37, 3, 5, pal.metalLight);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const charge = ratio < 0.42 ? ratio / 0.42 : 1 - (ratio - 0.42) * 1.5;
      ctx.fillStyle = `rgba(${pal.glow}, ${0.45 + charge * 0.45})`;
      ctx.fillRect(36 + recoil, -36, 2 + charge * 3, 3);
      if (charge > 0.25) {
        ctx.fillStyle = `rgba(${pal.glow}, ${0.18 * charge})`;
        ctx.fillRect(30 + recoil, -42, 14, 14);
      }
      if (ratio > 0.42 && ratio < 0.56) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.fillRect(38, -37, 8, 5);
      }
      ctx.restore();
    } else if (armMode === 'block') {
      limb(shoulderX, shoulderY, 14, -30, 7, pal.dark, pal.metal);
      limb(14, -30, 16, -18, 7, pal.dark, pal.body, pal.mid);
      pixelRect(12, -23, 9, 8, pal.dark);
      pixelRect(13, -22, 7, 6, pal.metalLight);
    } else if (armMode === 'victory') {
      limb(shoulderX, shoulderY, 18, -45, 7, pal.dark, pal.metal, pal.metalLight);
      limb(18, -45, 20, -55, 6, pal.dark, pal.body);
      pixelRect(17, -61, 9, 9, pal.dark);
      pixelRect(18, -60, 7, 7, pal.metalLight);
      pixelRect(19, -58, 4, 2, pal.light);
    } else if (armMode === 'hit') {
      limb(shoulderX, shoulderY, 16, -27, 7, pal.dark, pal.metal);
      limb(16, -27, 13, -19, 6, pal.dark, pal.metal);
      pixelRect(10, -21, 8, 7, pal.dark);
      pixelRect(11, -20, 6, 5, pal.metalLight);
    } else {
      const armSwing = walking ? Math.sin(mech.walkPhase) * 2 : 0;
      limb(shoulderX, shoulderY, 15 + armSwing, -28, 7, pal.dark, pal.metal, pal.metalLight);
      limb(15 + armSwing, -28, 14 + armSwing, -20, 7, pal.dark, pal.body, pal.mid);
      pixelRect(10 + armSwing, -22, 9, 7, pal.dark);
      pixelRect(11 + armSwing, -21, 7, 5, pal.metalLight);
      pixelRect(12 + armSwing, -19, 4, 1, pal.light);
    }

    // Energy shield is drawn in world space after the shield arm.
    if (armMode === 'block') {
      const low = mech.guard < 30;
      const shieldGlow = low ? '255, 82, 111' : pal.glow;
      const pulse = 0.52 + Math.sin(time * 12) * 0.14;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(${shieldGlow}, ${pulse * 0.24})`;
      ctx.fillRect(18, -45, 10, 37);
      ctx.fillStyle = `rgba(${shieldGlow}, ${pulse})`;
      ctx.fillRect(17, -46, 2, 39);
      ctx.fillRect(26, -43, 2, 33);
      ctx.fillRect(19, -46, 7, 2);
      ctx.fillRect(19, -10, 7, 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillRect(20, -28, 4, 1);
      ctx.fillRect(20, -20, 4, 1);
      ctx.restore();
    }

    if (mech.state === 'ko') {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(${pal.glow}, ${0.25 + Math.random() * 0.2})`;
      ctx.fillRect(-18, -48, 30, 3);
    }

    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /* Fighter state machine                                               */
  /* ------------------------------------------------------------------ */

  const ATTACKS = {
    light: {
      type: 'light',
      duration: 0.34,
      windup: 0.075,
      active: 0.09,
      damage: 7,
      guardDrain: 16,
      hitstun: 0.22,
      knockback: 34,
    },
    heavy: {
      type: 'heavy',
      duration: 0.72,
      windup: 0.26,
      active: 0.1,
      damage: 16,
      guardDrain: 34,
      hitstun: 0.36,
      knockback: 62,
      cost: 35,
    },
  };

  const GRAVITY = 920;
  const MOVE_SPEED = 88;
  const JUMP_SPEED = 315;

  class Mech {
    constructor(options) {
      this.id = options.id;
      this.name = options.name;
      this.palette = options.palette;
      this.isAI = Boolean(options.isAI);
      this.seed = options.seed || 0;
      this.reset(options.x, options.facing);
      this.ai = this.isAI ? {
        think: 0,
        move: 0,
        block: false,
        queueLight: false,
        queueHeavy: false,
        queueJump: false,
        mode: 'approach',
      } : null;
    }

    reset(x, facing = 1) {
      this.x = x;
      this.y = FLOOR;
      this.vx = 0;
      this.vy = 0;
      this.facing = facing;
      this.onGround = true;
      this.health = 100;
      this.displayHealth = 100;
      this.energy = 100;
      this.guard = 100;
      this.guardRegenDelay = 0;
      this.state = 'idle';
      this.stateTime = 0;
      this.animTime = Math.random() * 4;
      this.walkPhase = 0;
      this.attackType = null;
      this.attackDef = null;
      this.attackTime = 0;
      this.attackHit = false;
      this.heavyFired = false;
      this.attackCooldown = 0;
      this.flash = 0;
      this.hurtDuration = 0;
      this.victory = false;
      this.dustTimer = 0;
      this.energyPulse = 0;
    }

    get hurtbox() {
      return { x: this.x - 12, y: this.y - 48, w: 24, h: 46 };
    }

    get isBusy() {
      return this.state === 'light' || this.state === 'heavy' || this.state === 'hit' || this.state === 'ko';
    }

    startAttack(type) {
      const def = ATTACKS[type];
      if (!def || this.attackCooldown > 0) return false;
      if (this.energy < (def.cost || 0)) return false;
      this.state = type;
      this.stateTime = 0;
      this.attackTime = 0;
      this.attackType = type;
      this.attackDef = def;
      this.attackHit = false;
      this.heavyFired = false;
      this.energy -= def.cost || 0;
      this.energyPulse = 0.35;
      this.vx = 0;
      if (type === 'light') {
        audio.play('swing');
      } else {
        audio.play('charge');
      }
      return true;
    }

    update(dt, playerInput, opponent, game) {
      this.animTime += dt;
      this.stateTime += dt;
      this.flash = Math.max(0, this.flash - dt);
      this.attackCooldown = Math.max(0, this.attackCooldown - dt);
      this.guardRegenDelay = Math.max(0, this.guardRegenDelay - dt);
      this.energyPulse = Math.max(0, this.energyPulse - dt);

      if (this.state === 'ko') {
        this.vy += GRAVITY * dt;
        this.y += this.vy * dt;
        this.x += this.vx * dt;
        this.vx *= 0.985;
        if (this.y >= FLOOR) {
          this.y = FLOOR;
          this.vy = 0;
          this.vx *= 0.88;
        }
        this.x = clamp(this.x, ARENA_LEFT, ARENA_RIGHT);
        return;
      }

      if (this.state !== 'block' && this.guardRegenDelay <= 0) {
        this.guard = Math.min(100, this.guard + 17 * dt);
      }
      this.energy = Math.min(100, this.energy + 11 * dt);

      if (this.state === 'hit') {
        this.vx *= Math.pow(0.02, dt);
        this.x += this.vx * dt;
        if (!this.onGround) {
          this.vy += GRAVITY * dt;
          this.y += this.vy * dt;
          if (this.y >= FLOOR) {
            this.y = FLOOR;
            this.vy = 0;
            this.onGround = true;
          }
        }
        this.x = clamp(this.x, ARENA_LEFT, ARENA_RIGHT);
        if (this.stateTime >= this.hurtDuration) {
          this.state = 'idle';
          this.stateTime = 0;
          this.vx = 0;
        }
        return;
      }

      if (opponent && !this.isBusy) {
        const dirToOpponent = opponent.x >= this.x ? 1 : -1;
        if (this.state === 'idle' || this.state === 'walk' || this.state === 'block') {
          this.facing = dirToOpponent;
        }
      }

      if (playerInput.jump && this.onGround && !this.isBusy && this.state !== 'block') {
        this.vy = -JUMP_SPEED;
        this.onGround = false;
        this.state = 'jump';
        this.stateTime = 0;
        game.spawnDust(this.x, FLOOR, this.palette);
        audio.play('jump');
      }

      if (this.onGround && playerInput.block && !this.isBusy) {
        if (this.state !== 'block') {
          this.state = 'block';
          this.stateTime = 0;
        }
        this.vx *= 0.7;
      } else if (this.state === 'block' && (!playerInput.block || !this.onGround)) {
        this.state = 'idle';
        this.stateTime = 0;
      }

      if (!this.isBusy) {
        const dir = (playerInput.right ? 1 : 0) - (playerInput.left ? 1 : 0);
        const canMove = this.state !== 'block';
        if (canMove && dir !== 0) {
          const speed = this.onGround ? MOVE_SPEED : MOVE_SPEED * 0.82;
          this.vx = dir * speed;
          if (this.onGround) {
            this.state = 'walk';
            this.walkPhase += dt * 12;
            this.dustTimer -= dt;
            if (this.dustTimer <= 0) {
              this.dustTimer = 0.14;
              game.spawnFootDust(this.x - this.facing * 5, FLOOR, this.palette);
            }
          }
        } else if (canMove) {
          this.vx *= Math.pow(0.0005, dt);
          if (this.onGround && this.state === 'walk') this.state = 'idle';
        }
      }

      if (this.onGround && !this.isBusy && this.state !== 'block') {
        if (playerInput.light) {
          this.startAttack('light');
        } else if (playerInput.heavy && this.energy >= ATTACKS.heavy.cost) {
          this.startAttack('heavy');
        }
      }

      if (this.state === 'light' || this.state === 'heavy') {
        this.attackTime += dt;
        const def = this.attackDef;
        this.vx *= Math.pow(0.0008, dt);
        if (def.type === 'light'
          && !this.attackHit
          && this.attackTime >= def.windup
          && this.attackTime <= def.windup + def.active) {
          game.resolveMelee(this, opponent);
        }
        if (def.type === 'heavy' && !this.heavyFired && this.attackTime >= def.windup) {
          this.heavyFired = true;
          game.fireProjectile(this);
        }
        if (this.attackTime >= def.duration) {
          this.state = 'idle';
          this.stateTime = 0;
          this.attackType = null;
          this.attackDef = null;
          this.attackCooldown = 0.08;
        }
      }

      if (!this.onGround) {
        this.vy += GRAVITY * dt;
        this.y += this.vy * dt;
        if (this.y >= FLOOR) {
          this.y = FLOOR;
          this.vy = 0;
          this.onGround = true;
          if (this.state === 'jump') this.state = 'idle';
          game.spawnDust(this.x, FLOOR, this.palette);
        }
      }

      this.x += this.vx * dt;
      this.x = clamp(this.x, ARENA_LEFT, ARENA_RIGHT);
    }

    receiveHit(damage, options, game) {
      if (this.state === 'ko') return 'none';
      const attacker = options.attacker;
      const away = sign(this.x - attacker.x);
      const facingAttacker = this.facing === sign(attacker.x - this.x);
      const blocking = this.state === 'block'
        && this.onGround
        && facingAttacker
        && options.blockable !== false;

      if (blocking) {
        const chip = Math.max(1, Math.round(damage * 0.18));
        this.health = Math.max(0, this.health - chip);
        this.guard = Math.max(0, this.guard - options.guardDrain);
        this.guardRegenDelay = 0.7;
        this.vx = away * options.knockback * 0.22;
        this.flash = 0.06;
        game.spawnBlockSparks(this.x + this.facing * 18, this.y - 30, this.palette);
        game.shake = Math.max(game.shake, 2.5);

        if (this.guard <= 0) {
          this.guard = 0;
          this.state = 'hit';
          this.stateTime = 0;
          this.hurtDuration = 0.9;
          this.vx = away * 42;
          this.flash = 0.2;
          game.announce('GUARD BREAK', '护盾过载', '#ff526f', 0.8, 16);
          game.spawnBurst(this.x, this.y - 30, '255, 200, 87', 18, 110);
          game.shake = Math.max(game.shake, 6);
          game.hitStop = Math.max(game.hitStop, 0.07);
          audio.play('guardBreak');
        } else {
          audio.play('block');
          game.hitStop = Math.max(game.hitStop, 0.035);
        }

        if (this.health <= 0) this.knockOut(attacker, game);
        return 'block';
      }

      this.health = Math.max(0, this.health - damage);
      this.flash = 0.15;
      this.state = 'hit';
      this.stateTime = 0;
      this.hurtDuration = options.hitstun;
      this.vx = away * options.knockback;
      this.guardRegenDelay = 0.9;
      this.victory = false;
      game.spawnHitSparks(this.x + away * -6, this.y - 32, attacker.palette);
      game.addFloater(this.x, this.y - 52, `-${damage}`, '#ffffff');
      game.shake = Math.max(game.shake, damage > 10 ? 7 : 4.5);
      game.hitStop = Math.max(game.hitStop, damage > 10 ? 0.075 : 0.045);
      audio.play('hit');

      if (this.health <= 0) this.knockOut(attacker, game);
      return 'hit';
    }

    knockOut(attacker, game) {
      if (this.state === 'ko') return;
      this.state = 'ko';
      this.stateTime = 0;
      this.attackTime = 0;
      this.attackType = null;
      this.attackDef = null;
      this.vx = sign(this.x - attacker.x) * 105;
      this.vy = -135;
      this.onGround = false;
      this.flash = 0.24;
      game.onKO(this, attacker);
    }
  }

  const EMPTY_INPUT = Object.freeze({
    left: false,
    right: false,
    jump: false,
    block: false,
    light: false,
    heavy: false,
  });

  /* ------------------------------------------------------------------ */
  /* Match controller, combat resolution and effects                     */
  /* ------------------------------------------------------------------ */

  class Game {
    constructor() {
      this.mechs = [
        new Mech({ id: 0, name: '天穹', palette: PALETTES.cyan, x: 112, facing: 1, seed: 0.4 }),
        new Mech({ id: 1, name: '赤核', palette: PALETTES.red, x: 368, facing: -1, seed: 2.2 }),
      ];
      this.mode = 'cpu';
      this.phase = 'title';
      this.round = 1;
      this.scores = [0, 0];
      this.timer = 60;
      this.introTimer = 0;
      this.roundEndTimer = 0;
      this.fightCue = false;
      this.paused = false;
      this.time = 0;
      this.hitStop = 0;
      this.shake = 0;
      this.flash = 0;
      this.particles = [];
      this.floaters = [];
      this.projectiles = [];
      this.announcement = null;
      this.matchWinner = null;
      this.onMatchEnd = null;
    }

    startMatch(mode) {
      this.mode = mode;
      this.scores = [0, 0];
      this.round = 1;
      this.matchWinner = null;
      this.mechs[0].isAI = false;
      this.mechs[0].ai = null;
      this.mechs[1].isAI = mode === 'cpu';
      this.mechs[1].ai = mode === 'cpu' ? {
        think: 0,
        move: 0,
        block: false,
        queueLight: false,
        queueHeavy: false,
        queueJump: false,
      } : null;
      this.startRound();
      audio.init();
      audio.startMusic();
    }

    startRound() {
      this.phase = 'intro';
      this.introTimer = 2.15;
      this.fightCue = false;
      this.timer = 60;
      this.roundEndTimer = 0;
      this.hitStop = 0;
      this.shake = 0;
      this.flash = 0;
      this.particles = [];
      this.floaters = [];
      this.projectiles = [];
      this.mechs[0].reset(112, 1);
      this.mechs[1].reset(368, -1);
      this.mechs.forEach((mech) => {
        mech.displayHealth = 100;
        mech.ghostHealth = 100;
        if (mech.ai) {
          mech.ai.think = 0.2;
          mech.ai.move = 0;
          mech.ai.block = false;
          mech.ai.queueLight = false;
          mech.ai.queueHeavy = false;
          mech.ai.queueJump = false;
        }
      });
      this.announce(`ROUND ${this.round}`, 'READY', '#62f2ff', 1.15, 23);
      audio.play('ready');
    }

    resetToTitle() {
      this.phase = 'title';
      this.paused = false;
      this.scores = [0, 0];
      this.round = 1;
      this.matchWinner = null;
      this.projectiles = [];
      this.particles = [];
      this.floaters = [];
      this.announcement = null;
      this.mechs[0].reset(112, 1);
      this.mechs[1].reset(368, -1);
      this.mechs[0].isAI = false;
      this.mechs[1].isAI = false;
      this.mechs[1].ai = null;
    }

    getPlayerInput(index) {
      if (index === 0) {
        return {
          left: input.isDown('KeyA'),
          right: input.isDown('KeyD'),
          jump: input.wasPressed('KeyW'),
          block: input.isDown('KeyS'),
          light: input.wasPressed('KeyF'),
          heavy: input.wasPressed('KeyG'),
        };
      }
      return {
        left: input.isDown('ArrowLeft'),
        right: input.isDown('ArrowRight'),
        jump: input.wasPressed('ArrowUp'),
        block: input.isDown('ArrowDown'),
        light: input.wasPressed('KeyJ'),
        heavy: input.wasPressed('KeyK'),
      };
    }

    getAIInput(mech, dt) {
      const target = this.mechs[1 - mech.id];
      const state = mech.ai;
      const result = {
        left: false,
        right: false,
        jump: false,
        block: false,
        light: false,
        heavy: false,
      };
      if (!state || this.phase !== 'fight') return result;

      state.think -= dt;
      const dx = target.x - mech.x;
      const gap = Math.abs(dx);
      const toward = sign(dx);
      const incoming = this.projectiles.find((shot) => {
        if (shot.owner === mech.id) return false;
        const heading = sign(shot.vx);
        return Math.abs(shot.x - mech.x) < 115
          && sign(dx) !== heading
          && shot.life > 0;
      });
      const targetAttacking = target.state === 'light' || target.state === 'heavy';

      if (state.think <= 0) {
        state.think = 0.13 + Math.random() * 0.18;
        state.block = false;
        state.move = 0;
        state.queueLight = false;
        state.queueHeavy = false;
        state.queueJump = false;

        if (incoming) {
          const roll = Math.random();
          if (roll < 0.42) {
            state.block = true;
          } else if (roll < 0.7) {
            state.queueJump = true;
          } else {
            state.move = -toward;
          }
        } else if (targetAttacking && gap < 108 && Math.random() < 0.5) {
          state.block = true;
        } else if (gap > 112) {
          state.move = toward;
          if (mech.energy >= ATTACKS.heavy.cost && Math.random() < 0.26) {
            state.queueHeavy = true;
          }
        } else if (gap > 54) {
          const roll = Math.random();
          if (roll < 0.2 && mech.energy >= ATTACKS.heavy.cost) {
            state.queueHeavy = true;
          } else if (roll < 0.43) {
            state.block = true;
          } else if (roll < 0.83) {
            state.move = toward;
          } else {
            state.move = -toward;
          }
        } else {
          const roll = Math.random();
          if (roll < 0.47) {
            state.queueLight = true;
          } else if (roll < 0.62 && mech.energy >= ATTACKS.heavy.cost) {
            state.queueHeavy = true;
          } else if (roll < 0.84) {
            state.block = true;
          } else {
            state.move = -toward;
          }
        }

        if (mech.x < ARENA_LEFT + 34) state.move = 1;
        if (mech.x > ARENA_RIGHT - 34) state.move = -1;
      }

      result.left = state.move < 0;
      result.right = state.move > 0;
      result.block = state.block;
      result.jump = state.queueJump;
      result.light = state.queueLight;
      result.heavy = state.queueHeavy;
      state.queueJump = false;
      state.queueLight = false;
      state.queueHeavy = false;
      return result;
    }

    update(dt) {
      this.time += dt;
      if (this.paused) return;

      this.flash = Math.max(0, this.flash - dt * 2.1);
      this.shake = Math.max(0, this.shake - dt * 30);
      this.updateParticles(dt);
      this.updateFloaters(dt);
      this.updateProjectileVisuals(dt);
      this.updateAnnouncement(dt);

      this.mechs.forEach((mech) => {
        mech.displayHealth = lerp(mech.displayHealth, mech.health, 1 - Math.pow(0.0025, dt));
        if (mech.ghostHealth === undefined) mech.ghostHealth = mech.health;
        if (mech.ghostHealth > mech.health) {
          mech.ghostHealth = Math.max(mech.health, mech.ghostHealth - 34 * dt);
        } else {
          mech.ghostHealth = mech.health;
        }
      });

      if (this.hitStop > 0) {
        this.hitStop -= dt;
        return;
      }

      if (this.phase === 'title') {
        this.mechs[0].update(dt, EMPTY_INPUT, this.mechs[1], this);
        this.mechs[1].update(dt, EMPTY_INPUT, this.mechs[0], this);
        this.separateMechs();
        return;
      }

      if (this.phase === 'intro') {
        this.introTimer -= dt;
        if (!this.fightCue && this.introTimer <= 0.72) {
          this.fightCue = true;
          this.announce('FIGHT!', '战斗开始', '#ffc857', 0.68, 30);
          audio.play('fight');
        }
        this.mechs[0].update(dt, EMPTY_INPUT, this.mechs[1], this);
        this.mechs[1].update(dt, EMPTY_INPUT, this.mechs[0], this);
        this.separateMechs();
        if (this.introTimer <= 0) this.phase = 'fight';
        return;
      }

      if (this.phase === 'fight') {
        this.timer = Math.max(0, this.timer - dt);
        const p1Input = this.getPlayerInput(0);
        const p2Input = this.mechs[1].isAI ? this.getAIInput(this.mechs[1], dt) : this.getPlayerInput(1);
        this.mechs[0].update(dt, p1Input, this.mechs[1], this);
        this.mechs[1].update(dt, p2Input, this.mechs[0], this);
        this.separateMechs();
        this.updateProjectiles(dt);
        if (this.phase === 'fight' && this.timer <= 0) this.endRoundByTime();
        return;
      }

      if (this.phase === 'roundEnd') {
        this.roundEndTimer -= dt;
        this.mechs[0].update(dt, EMPTY_INPUT, this.mechs[1], this);
        this.mechs[1].update(dt, EMPTY_INPUT, this.mechs[0], this);
        if (this.roundEndTimer <= 0) this.finishRound();
        return;
      }

      if (this.phase === 'matchEnd') {
        this.mechs[0].animTime += dt;
        this.mechs[1].animTime += dt;
      }
    }

    separateMechs() {
      const [a, b] = this.mechs;
      if (a.state === 'ko' || b.state === 'ko') return;
      const dx = b.x - a.x;
      const minGap = 34;
      if (Math.abs(dx) < minGap) {
        const push = (minGap - Math.abs(dx)) / 2;
        const dir = dx >= 0 ? 1 : -1;
        a.x = clamp(a.x - dir * push, ARENA_LEFT, ARENA_RIGHT);
        b.x = clamp(b.x + dir * push, ARENA_LEFT, ARENA_RIGHT);
      }
    }

    resolveMelee(attacker, target) {
      if (!target || this.phase !== 'fight' || target.state === 'ko') return;
      const def = attacker.attackDef;
      const box = {
        x: attacker.facing > 0 ? attacker.x + 10 : attacker.x - 10 - 48,
        y: attacker.y - 45,
        w: 48,
        h: 33,
      };
      if (!rectsOverlap(box, target.hurtbox)) return;
      attacker.attackHit = true;
      target.receiveHit(def.damage, {
        attacker,
        guardDrain: def.guardDrain,
        hitstun: def.hitstun,
        knockback: def.knockback,
        blockable: true,
      }, this);
      this.spawnSlash(attacker, target);
    }

    fireProjectile(mech) {
      const x = mech.x + mech.facing * 39;
      const y = mech.y - 33;
      this.projectiles.push({
        x,
        y,
        previousX: x,
        vx: mech.facing * 245,
        owner: mech.id,
        life: 1.9,
        trail: 0,
      });
      mech.vx -= mech.facing * 28;
      this.spawnMuzzle(x, y, mech.palette);
      this.shake = Math.max(this.shake, 4.5);
      audio.play('cannon');
    }

    updateProjectiles(dt) {
      for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
        const shot = this.projectiles[i];
        shot.previousX = shot.x;
        shot.x += shot.vx * dt;
        shot.life -= dt;
        const target = this.mechs[1 - shot.owner];
        const attackBox = { x: shot.x - 5, y: shot.y - 4, w: 10, h: 8 };
        const hit = target && target.state !== 'ko' && rectsOverlap(attackBox, target.hurtbox);
        if (hit) {
          target.receiveHit(ATTACKS.heavy.damage, {
            attacker: this.mechs[shot.owner],
            guardDrain: ATTACKS.heavy.guardDrain,
            hitstun: ATTACKS.heavy.hitstun,
            knockback: ATTACKS.heavy.knockback,
            blockable: true,
          }, this);
          this.spawnBurst(shot.x, shot.y, this.mechs[shot.owner].palette.glow, 15, 100);
          this.projectiles.splice(i, 1);
          continue;
        }

        for (let j = this.projectiles.length - 1; j >= 0; j -= 1) {
          if (i === j) continue;
          const other = this.projectiles[j];
          if (other.owner === shot.owner) continue;
          if (Math.abs(other.x - shot.x) < 11 && Math.abs(other.y - shot.y) < 9) {
            this.spawnBurst((other.x + shot.x) / 2, (other.y + shot.y) / 2, '255, 240, 190', 24, 135);
            audio.play('hit');
            this.shake = Math.max(this.shake, 5);
            this.projectiles.splice(Math.max(i, j), 1);
            this.projectiles.splice(Math.min(i, j), 1);
            break;
          }
        }

        if (shot.x < -20 || shot.x > W + 20 || shot.life <= 0) {
          if (shot.life <= 0) this.spawnBurst(shot.x, shot.y, this.mechs[shot.owner].palette.glow, 6, 40);
          this.projectiles.splice(i, 1);
        }
      }
    }

    updateProjectileVisuals(dt) {
      this.projectiles.forEach((shot) => {
        shot.trail -= dt;
        if (shot.trail <= 0) {
          shot.trail = 0.028;
          this.particles.push({
            type: 'spark',
            x: shot.x - sign(shot.vx) * rand(2, 8),
            y: shot.y + rand(-3, 3),
            vx: -shot.vx * rand(0.03, 0.1),
            vy: rand(-9, 9),
            life: rand(0.12, 0.26),
            maxLife: 0.26,
            size: Math.random() > 0.5 ? 2 : 1,
            color: this.mechs[shot.owner].palette.glow,
            additive: true,
            gravity: 0,
          });
        }
      });
    }

    updateParticles(dt) {
      for (let i = this.particles.length - 1; i >= 0; i -= 1) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += (p.gravity || 0) * dt;
        p.vx *= Math.pow(0.17, dt);
        if (p.type === 'ring') {
          p.radius += p.growth * dt;
        }
      }
    }

    updateFloaters(dt) {
      for (let i = this.floaters.length - 1; i >= 0; i -= 1) {
        const floater = this.floaters[i];
        floater.life -= dt;
        floater.y -= 18 * dt;
        if (floater.life <= 0) this.floaters.splice(i, 1);
      }
    }

    updateAnnouncement(dt) {
      if (!this.announcement) return;
      this.announcement.timer -= dt;
      if (this.announcement.timer <= 0) this.announcement = null;
    }

    announce(text, sub, color, duration = 1, size = 22) {
      this.announcement = { text, sub, color, timer: duration, duration, size };
    }

    addFloater(x, y, text, color) {
      this.floaters.push({ x, y, text, color, life: 0.72, maxLife: 0.72 });
    }

    spawnHitSparks(x, y, palette) {
      for (let i = 0; i < 16; i += 1) {
        const angle = rand(-Math.PI, Math.PI);
        const speed = rand(35, 150);
        this.particles.push({
          type: Math.random() > 0.72 ? 'shard' : 'spark',
          x: x + rand(-3, 3),
          y: y + rand(-4, 4),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 30,
          life: rand(0.15, 0.42),
          maxLife: 0.42,
          size: Math.random() > 0.72 ? 3 : 2,
          color: Math.random() > 0.45 ? palette.light : '255, 255, 255',
          additive: true,
          gravity: 260,
        });
      }
      this.particles.push({
        type: 'ring',
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 2,
        growth: 95,
        life: 0.19,
        maxLife: 0.19,
        color: palette.glow,
        additive: true,
      });
    }

    spawnBlockSparks(x, y, palette) {
      for (let i = 0; i < 10; i += 1) {
        const angle = rand(-Math.PI * 0.75, Math.PI * 0.75);
        this.particles.push({
          type: 'spark',
          x,
          y,
          vx: Math.cos(angle) * rand(25, 95) * -1,
          vy: Math.sin(angle) * rand(20, 95),
          life: rand(0.12, 0.3),
          maxLife: 0.3,
          size: 2,
          color: Math.random() > 0.55 ? '255, 255, 255' : palette.light,
          additive: true,
          gravity: 100,
        });
      }
      this.particles.push({
        type: 'ring',
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 3,
        growth: 70,
        life: 0.18,
        maxLife: 0.18,
        color: palette.glow,
        additive: true,
      });
    }

    spawnMuzzle(x, y, palette) {
      for (let i = 0; i < 12; i += 1) {
        this.particles.push({
          type: 'spark',
          x: x + rand(-2, 2),
          y: y + rand(-3, 3),
          vx: rand(20, 130),
          vy: rand(-50, 50),
          life: rand(0.08, 0.25),
          maxLife: 0.25,
          size: Math.random() > 0.5 ? 3 : 2,
          color: Math.random() > 0.4 ? palette.light : '255, 220, 150',
          additive: true,
          gravity: 0,
        });
      }
      this.particles.push({
        type: 'ring',
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 4,
        growth: 110,
        life: 0.2,
        maxLife: 0.2,
        color: palette.glow,
        additive: true,
      });
    }

    spawnBurst(x, y, color, count = 20, speed = 120) {
      for (let i = 0; i < count; i += 1) {
        const angle = rand(-Math.PI, Math.PI);
        const velocity = rand(speed * 0.25, speed);
        this.particles.push({
          type: Math.random() > 0.65 ? 'shard' : 'spark',
          x,
          y,
          vx: Math.cos(angle) * velocity,
          vy: Math.sin(angle) * velocity,
          life: rand(0.25, 0.75),
          maxLife: 0.75,
          size: Math.random() > 0.55 ? 3 : 2,
          color: Math.random() > 0.45 ? color : '255, 255, 255',
          additive: true,
          gravity: 210,
        });
      }
      this.particles.push({
        type: 'ring',
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 4,
        growth: 160,
        life: 0.3,
        maxLife: 0.3,
        color,
        additive: true,
      });
    }

    spawnDust(x, y, palette) {
      for (let i = 0; i < 7; i += 1) {
        this.particles.push({
          type: 'dust',
          x: x + rand(-9, 9),
          y: y - rand(0, 4),
          vx: rand(-30, 30),
          vy: rand(-18, -4),
          life: rand(0.25, 0.55),
          maxLife: 0.55,
          size: rand(1, 3),
          color: '118, 139, 156',
          additive: false,
          gravity: -15,
        });
      }
    }

    spawnFootDust(x, y, palette) {
      this.particles.push({
        type: 'dust',
        x: x + rand(-3, 3),
        y: y - 1,
        vx: rand(-14, 6),
        vy: rand(-12, -3),
        life: rand(0.15, 0.3),
        maxLife: 0.3,
        size: rand(1, 2),
        color: '104, 128, 145',
        additive: false,
        gravity: -8,
      });
    }

    spawnSlash(attacker, target) {
      const x = target.x - attacker.facing * 8;
      const y = target.y - 30;
      for (let i = 0; i < 5; i += 1) {
        this.particles.push({
          type: 'shard',
          x: x + rand(-4, 4),
          y: y + rand(-8, 8),
          vx: attacker.facing * rand(15, 55),
          vy: rand(-35, 35),
          life: rand(0.1, 0.22),
          maxLife: 0.22,
          size: 4,
          color: attacker.palette.light,
          additive: true,
          gravity: 40,
        });
      }
    }

    onKO(loser, winner) {
      if (this.phase !== 'fight') return;
      this.phase = 'roundEnd';
      this.roundEndTimer = 3.05;
      this.scores[winner.id] += 1;
      winner.victory = true;
      this.flash = 1;
      this.shake = 9;
      this.announce('K.O.', `${winner.name} 获胜`, winner.id === 0 ? '#62f2ff' : '#ff526f', 2.7, 33);
      this.spawnBurst(loser.x, loser.y - 30, loser.palette.glow, 42, 170);
      this.spawnBurst(loser.x, loser.y - 30, '255, 200, 87', 20, 110);
      audio.play('ko');
      audio.play('win');
    }

    endRoundByTime() {
      if (this.phase !== 'fight') return;
      this.phase = 'roundEnd';
      this.roundEndTimer = 2.9;
      const hp0 = this.mechs[0].health;
      const hp1 = this.mechs[1].health;
      if (hp0 === hp1) {
        this.announce('TIME UP', '平局', '#ffc857', 2.4, 27);
      } else {
        const winner = hp0 > hp1 ? this.mechs[0] : this.mechs[1];
        winner.victory = true;
        this.scores[winner.id] += 1;
        this.announce('TIME UP', `${winner.name} 获胜`, winner.id === 0 ? '#62f2ff' : '#ff526f', 2.4, 27);
        audio.play('win');
      }
    }

    finishRound() {
      const champion = this.scores[0] > this.scores[1] ? 0 : this.scores[1] > this.scores[0] ? 1 : null;
      if (this.scores[0] >= 2 || this.scores[1] >= 2 || this.round >= 3) {
        this.phase = 'matchEnd';
        this.matchWinner = champion;
        if (this.onMatchEnd) this.onMatchEnd(champion, [...this.scores], this.mode);
        return;
      }
      this.round += 1;
      this.startRound();
    }

    drawProjectiles() {
      this.projectiles.forEach((shot) => {
        const palette = this.mechs[shot.owner].palette;
        const dir = sign(shot.vx);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(${palette.glow}, 0.16)`;
        ctx.fillRect(Math.round(shot.x - 14), Math.round(shot.y - 7), 28, 14);
        ctx.fillStyle = `rgba(${palette.glow}, 0.35)`;
        ctx.fillRect(Math.round(shot.x - dir * 15), Math.round(shot.y - 3), 14, 6);
        ctx.fillStyle = `rgba(${palette.glow}, 0.7)`;
        ctx.fillRect(Math.round(shot.x - 6), Math.round(shot.y - 5), 12, 10);
        ctx.fillStyle = palette.light;
        ctx.fillRect(Math.round(shot.x - 4), Math.round(shot.y - 3), 8, 6);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(shot.x - 2), Math.round(shot.y - 2), 4, 4);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
        ctx.fillRect(Math.round(shot.x - dir * 12), Math.round(shot.y - 1), 7, 2);
        ctx.restore();

        ctx.save();
        ctx.globalAlpha = 0.14;
        ctx.fillStyle = `rgba(${palette.glow}, 0.6)`;
        ctx.beginPath();
        ctx.ellipse(shot.x, FLOOR + 2, 17, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }

    drawParticles(front) {
      this.particles.forEach((p) => {
        if (Boolean(p.additive) !== front) return;
        const alpha = clamp(p.life / p.maxLife, 0, 1);
        if (!p.additive) {
          ctx.save();
          ctx.globalAlpha = alpha * 0.32;
          ctx.fillStyle = `rgb(${p.color})`;
          ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
          ctx.restore();
          return;
        }
        if (p.type === 'ring') {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = alpha * 0.75;
          ctx.strokeStyle = `rgb(${p.color})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          return;
        }
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = alpha * 0.95;
        ctx.fillStyle = `rgb(${p.color})`;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
        if (p.type === 'shard') {
          ctx.fillRect(Math.round(p.x - p.size * 0.7), Math.round(p.y + 1), p.size + 1, 1);
        }
        ctx.restore();
      });
    }

    drawFloaters() {
      this.floaters.forEach((floater) => {
        const alpha = clamp(floater.life / floater.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = 'bold 8px "Courier New", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#071019';
        ctx.fillText(floater.text, Math.round(floater.x + 1), Math.round(floater.y + 1));
        ctx.fillStyle = floater.color;
        ctx.fillText(floater.text, Math.round(floater.x), Math.round(floater.y));
        ctx.restore();
      });
    }

    drawFighterBar(mech, x, y, width, mirror) {
      const palette = mech.palette;
      const fillX = mirror ? x + width : x;
      const align = mirror ? 'right' : 'left';
      const actualWidth = Math.max(0, width * (mech.displayHealth / 100));
      const ghostWidth = Math.max(0, width * (mech.ghostHealth / 100));
      const anchorX = mirror ? x + width : x;

      ctx.font = 'bold 8px "Courier New", monospace';
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = palette.light;
      const label = `${mirror ? 'P2' : 'P1'}  ${mech.name}${mech.isAI ? '  [CPU]' : ''}`;
      ctx.fillText(label, Math.round(fillX), Math.round(y - 7));

      // Bar housing.
      pixelRect(x - 2, y - 2, width + 4, 13, 'rgba(1, 5, 10, 0.78)');
      pixelRect(x - 1, y - 1, width + 2, 11, 'rgba(26, 45, 58, 0.7)');
      pixelRect(x, y, width, 9, '#061019');

      // Delayed damage trail.
      if (ghostWidth > 0) {
        const gx = mirror ? x + width - ghostWidth : x;
        ctx.fillStyle = 'rgba(255, 200, 87, 0.55)';
        ctx.fillRect(Math.round(gx), y, Math.round(ghostWidth), 9);
      }

      // Health fill.
      if (actualWidth > 0) {
        const hx = mirror ? x + width - actualWidth : x;
        const gradient = ctx.createLinearGradient(mirror ? x + width : x, 0, mirror ? x : x + width, 0);
        gradient.addColorStop(0, palette.body);
        gradient.addColorStop(0.65, palette.mid);
        gradient.addColorStop(1, palette.light);
        ctx.fillStyle = gradient;
        ctx.fillRect(Math.round(hx), y, Math.round(actualWidth), 9);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillRect(Math.round(hx), y, Math.round(actualWidth), 1);
        ctx.fillStyle = 'rgba(2, 12, 20, 0.25)';
        ctx.fillRect(Math.round(hx), y + 7, Math.round(actualWidth), 2);

        // Segment ticks.
        ctx.fillStyle = 'rgba(2, 10, 16, 0.45)';
        for (let i = 1; i < 10; i += 1) {
          const tickX = x + width * (i / 10);
          ctx.fillRect(Math.round(tickX), y, 1, 9);
        }
      }

      if (mech.health <= 28 && mech.state !== 'ko') {
        const pulse = 0.12 + Math.sin(this.time * 12) * 0.08;
        ctx.fillStyle = `rgba(255, 82, 111, ${pulse})`;
        ctx.fillRect(x, y, width, 9);
      }

      ctx.strokeStyle = 'rgba(196, 237, 248, 0.24)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 0.5, y - 0.5, width + 1, 10);

      // Energy and guard mini-bars.
      const barX = mirror ? x + width - 124 : x;
      pixelRect(barX - 7, y + 12, 5, 4, 'rgba(255, 200, 87, 0.65)');
      pixelRect(barX - 6, y + 12, 2, 1, '#ffe4a3');
      pixelRect(barX, y + 12, 124, 3, 'rgba(7, 17, 25, 0.8)');
      const energyWidth = 124 * (mech.energy / 100);
      const ex = mirror ? barX + 124 - energyWidth : barX;
      ctx.fillStyle = '#ffc857';
      ctx.fillRect(Math.round(ex), y + 12, Math.round(energyWidth), 3);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillRect(Math.round(ex), y + 12, Math.round(energyWidth), 1);

      const guardX = barX;
      pixelRect(guardX - 7, y + 17, 5, 3, 'rgba(120, 237, 255, 0.55)');
      pixelRect(guardX, y + 17, 124, 2, 'rgba(7, 17, 25, 0.8)');
      const guardColor = mech.guard < 30 ? '#ff526f' : '#b7f4ff';
      const guardWidth = 124 * (mech.guard / 100);
      const gx2 = mirror ? guardX + 124 - guardWidth : guardX;
      ctx.fillStyle = guardColor;
      ctx.fillRect(Math.round(gx2), y + 17, Math.round(guardWidth), 2);

      // Round win pips.
      const pipStart = mirror ? 270 : 195;
      for (let i = 0; i < 2; i += 1) {
        const px = pipStart + i * 8;
        pixelRect(px, 9, 5, 5, this.scores[mech.id] > i ? palette.light : 'rgba(118, 153, 170, 0.22)');
        pixelRect(px + 1, 10, 3, 1, this.scores[mech.id] > i ? '#ffffff' : 'rgba(2, 8, 14, 0.5)');
      }
    }

    drawHUD() {
      const shade = ctx.createLinearGradient(0, 0, 0, 62);
      shade.addColorStop(0, 'rgba(2, 6, 13, 0.86)');
      shade.addColorStop(0.7, 'rgba(2, 6, 13, 0.34)');
      shade.addColorStop(1, 'rgba(2, 6, 13, 0)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, W, 62);

      this.drawFighterBar(this.mechs[0], 16, 18, 172, false);
      this.drawFighterBar(this.mechs[1], W - 16 - 172, 18, 172, true);

      // Centre timer plate.
      pixelRect(217, 7, 46, 38, 'rgba(2, 7, 13, 0.88)');
      ctx.strokeStyle = 'rgba(98, 242, 255, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(217.5, 7.5, 45, 37);
      pixelRect(220, 10, 40, 1, 'rgba(98, 242, 255, 0.12)');
      const timerValue = Math.ceil(this.timer);
      const timerText = String(timerValue).padStart(2, '0');
      ctx.font = 'bold 21px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = timerValue <= 10 ? '#ff526f' : '#e8fcff';
      ctx.fillText(timerText, 240, 24);
      ctx.font = 'bold 6px "Courier New", monospace';
      ctx.fillStyle = '#ffc857';
      ctx.fillText(`ROUND ${this.round}`, 240, 38);
      ctx.fillStyle = 'rgba(220, 250, 255, 0.55)';
      ctx.fillText(`${this.scores[0]} : ${this.scores[1]}`, 240, 50);

      // Corner brackets.
      ctx.strokeStyle = 'rgba(98, 242, 255, 0.3)';
      ctx.beginPath();
      ctx.moveTo(10, 10);
      ctx.lineTo(10, 2);
      ctx.lineTo(18, 2);
      ctx.moveTo(W - 10, 10);
      ctx.lineTo(W - 10, 2);
      ctx.lineTo(W - 18, 2);
      ctx.stroke();
    }

    drawAnnouncement() {
      if (!this.announcement) return;
      const item = this.announcement;
      const elapsed = item.duration - item.timer;
      const fadeIn = clamp(elapsed / 0.08, 0, 1);
      const fadeOut = clamp(item.timer / 0.24, 0, 1);
      const alpha = fadeIn * fadeOut;
      const pop = 1 + Math.max(0, 0.16 - elapsed * 0.55);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(W / 2, 116);
      ctx.scale(pop, pop);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${item.size}px "Arial Black", "Courier New", monospace`;
      ctx.fillStyle = 'rgba(2, 8, 14, 0.9)';
      ctx.fillText(item.text, 3, 3);
      ctx.fillStyle = item.color;
      ctx.fillText(item.text, 0, 0);
      ctx.globalAlpha = alpha * 0.65;
      ctx.fillStyle = item.color;
      ctx.fillRect(-88, 6, 48, 1);
      ctx.fillRect(40, 6, 48, 1);

      if (item.sub) {
        ctx.globalAlpha = alpha;
        ctx.font = 'bold 8px "Microsoft YaHei", "Courier New", monospace';
        ctx.fillStyle = '#dffbff';
        ctx.fillText(item.sub, 0, item.size * 0.72 + 8);
      }
      ctx.restore();
    }

    render() {
      const shakeX = this.shake > 0 ? Math.round(rand(-this.shake, this.shake) * 0.6) : 0;
      const shakeY = this.shake > 0 ? Math.round(rand(-this.shake, this.shake) * 0.4) : 0;

      drawBackground(this.time, shakeX);

      ctx.save();
      ctx.translate(shakeX, shakeY);
      this.drawParticles(false);
      drawMech(this.mechs[0], this.time);
      drawMech(this.mechs[1], this.time);
      this.drawProjectiles();
      this.drawParticles(true);
      this.drawFloaters();
      ctx.restore();

      if (this.phase !== 'title') this.drawHUD();
      this.drawAnnouncement();

      if (this.flash > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.48, this.flash * 0.44);
        ctx.fillStyle = '#f4fdff';
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* UI wiring and main loop                                             */
  /* ------------------------------------------------------------------ */

  const game = new Game();
  const titleScreen = document.getElementById('titleScreen');
  const resultScreen = document.getElementById('resultScreen');
  const pauseScreen = document.getElementById('pauseScreen');
  const resultTitle = document.getElementById('resultTitle');
  const resultScore = document.getElementById('resultScore');
  const resultNote = document.getElementById('resultNote');
  const rematchBtn = document.getElementById('rematchBtn');
  const titleBtn = document.getElementById('titleBtn');
  const soundBtn = document.getElementById('soundBtn');
  const fullscreenBtn = document.getElementById('fullscreenBtn');

  window.pixelMechGame = game;
  window.pixelMechInput = input;

  function startGame(mode) {
    audio.init();
    audio.play('ui');
    titleScreen.classList.add('hidden');
    resultScreen.classList.add('hidden');
    pauseScreen.classList.add('hidden');
    game.paused = false;
    game.startMatch(mode);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  document.querySelectorAll('.mode-btn').forEach((button) => {
    button.addEventListener('click', () => startGame(button.dataset.mode));
  });

  game.onMatchEnd = (winner, scores, mode) => {
    resultScreen.classList.remove('hidden');
    resultTitle.classList.toggle('is-red', winner === 1);
    if (winner === null) {
      resultTitle.textContent = 'DRAW';
      resultNote.textContent = '两台机体同时停机，战场只留下余烬。';
    } else if (winner === 0) {
      resultTitle.textContent = 'P1 WINS';
      resultNote.textContent = mode === 'cpu' ? '天穹胜出，MK-II 战斗单元已下线。' : '天穹胜出，本地对战记录已写入。';
    } else {
      resultTitle.textContent = 'P2 WINS';
      resultNote.textContent = mode === 'cpu' ? 'MK-II 完成压制，天穹信号中断。' : '赤核胜出，本地对战记录已写入。';
    }
    resultScore.textContent = `${scores[0]} : ${scores[1]}`;
    audio.play(winner === 0 ? 'win' : 'lose');
  };

  rematchBtn.addEventListener('click', () => {
    resultScreen.classList.add('hidden');
    audio.play('ui');
    game.startMatch(game.mode);
  });

  titleBtn.addEventListener('click', () => {
    resultScreen.classList.add('hidden');
    titleScreen.classList.remove('hidden');
    game.resetToTitle();
    audio.play('ui');
  });

  function togglePause(force) {
    if (!['intro', 'fight', 'roundEnd'].includes(game.phase)) return;
    game.paused = typeof force === 'boolean' ? force : !game.paused;
    pauseScreen.classList.toggle('hidden', !game.paused);
    audio.play('ui');
  }

  function updateSoundLabel() {
    soundBtn.textContent = audio.enabled ? 'SOUND: ON' : 'SOUND: OFF';
    soundBtn.setAttribute('aria-pressed', String(audio.enabled));
  }

  function toggleSound() {
    audio.init();
    audio.setEnabled(!audio.enabled);
    updateSoundLabel();
    if (audio.enabled) audio.play('ui');
  }

  soundBtn.addEventListener('click', toggleSound);

  fullscreenBtn.addEventListener('click', () => {
    const cabinet = document.querySelector('.cabinet');
    if (!document.fullscreenElement) {
      if (cabinet.requestFullscreen) cabinet.requestFullscreen().catch(() => {});
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  });

  document.addEventListener('fullscreenchange', () => {
    fullscreenBtn.textContent = document.fullscreenElement ? 'EXIT FULL' : 'FULLSCREEN';
  });

  window.addEventListener('keydown', (event) => {
    if (event.code === 'Enter' && !event.repeat) {
      if (!resultScreen.classList.contains('hidden')) {
        rematchBtn.click();
      } else if (!titleScreen.classList.contains('hidden')) {
        startGame('cpu');
      }
      return;
    }
    if ((event.code === 'KeyP' || event.code === 'Escape') && !event.repeat) {
      if (['intro', 'fight', 'roundEnd'].includes(game.phase)) {
        event.preventDefault();
        togglePause();
      }
      return;
    }
    if (event.code === 'KeyM' && !event.repeat) {
      toggleSound();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) togglePause(true);
  });

  let lastTime = performance.now();
  let accumulator = 0;

  function frame(now) {
    const elapsed = Math.min(0.08, (now - lastTime) / 1000);
    lastTime = now;
    accumulator += elapsed;
    let steps = 0;
    while (accumulator >= STEP && steps < 6) {
      game.update(STEP);
      input.endStep();
      accumulator -= STEP;
      steps += 1;
    }
    if (steps === 6) accumulator = 0;
    game.render();
    requestAnimationFrame(frame);
  }

  game.render();
  requestAnimationFrame(frame);
})();
