// Ступень C: звуковые эффекты (WebAudio-синтез, без файлов и зависимостей).
// AudioContext создаётся лениво по первому жесту пользователя (autoplay policy):
// до жеста playSfx молча игнорируется, ошибок не бросает.
// Настройка вкл/выкл хранится в localStorage (tbs:sound: 'on' | 'off'), по умолчанию — вкл.

const STORAGE_KEY = 'tbs:sound';

let enabled = readPref();
let ctx = null;
let master = null;
let noiseBuffer = null;
const sfxLog = [];

function readPref() {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === 'off') return false;
    if (v === 'on') return true;
  } catch (err) {
    /* localStorage недоступен */
  }
  return true;
}

function writePref() {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch (err) {
    /* ignore */
  }
}

export function isSfxEnabled() {
  return enabled;
}

export function setSfxEnabled(value) {
  enabled = Boolean(value);
  writePref();
}

export function getSfxLog() {
  return sfxLog.slice();
}

export function clearSfxLog() {
  sfxLog.length = 0;
}

// Создать/возобновить AudioContext (вызывать из обработчика жеста).
export function unlockAudio() {
  try {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.25;
    master.connect(ctx.destination);
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  } catch (err) {
    ctx = null;
    master = null;
  }
}

function tone(opts) {
  if (!ctx) return;
  const { freq, to, type = 'sine', start = 0, dur = 0.12, gain = 0.5 } = opts;
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(1, freq), t0);
  if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.04);
}

// Детерминированный «белый» шум (LCG, без Math.random).
function getNoiseBuffer() {
  if (noiseBuffer || !ctx) return noiseBuffer;
  const len = Math.floor(ctx.sampleRate * 0.5);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 123456789;
  for (let i = 0; i < len; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = (seed / 4294967296) * 2 - 1;
  }
  noiseBuffer = buffer;
  return noiseBuffer;
}

function noise(opts) {
  if (!ctx) return;
  const { start = 0, dur = 0.12, gain = 0.35, freq = 800, q = 0.8, type = 'lowpass' } = opts;
  const t0 = ctx.currentTime + start;
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer();
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.05);
}

const RECIPES = {
  click: () => tone({ freq: 720, to: 520, type: 'triangle', dur: 0.05, gain: 0.3 }),
  step: () => noise({ dur: 0.045, gain: 0.13, freq: 320, type: 'lowpass' }),
  hit: () => {
    noise({ dur: 0.12, gain: 0.45, freq: 1400, type: 'bandpass', q: 0.7 });
    tone({ freq: 130, to: 70, type: 'sine', dur: 0.14, gain: 0.45 });
  },
  death: () => {
    tone({ freq: 360, to: 70, type: 'sawtooth', dur: 0.28, gain: 0.35 });
    noise({ dur: 0.22, gain: 0.22, freq: 500, type: 'lowpass' });
  },
  coin: () => {
    tone({ freq: 880, type: 'triangle', dur: 0.08, gain: 0.35 });
    tone({ freq: 1320, type: 'triangle', start: 0.08, dur: 0.12, gain: 0.35 });
  },
  build: () => {
    noise({ dur: 0.08, gain: 0.35, freq: 240, type: 'lowpass' });
    noise({ start: 0.12, dur: 0.08, gain: 0.3, freq: 220, type: 'lowpass' });
    tone({ freq: 180, to: 120, type: 'square', dur: 0.08, gain: 0.18 });
  },
  recruit: () => tone({ freq: 440, to: 660, type: 'triangle', dur: 0.14, gain: 0.35 }),
  turn_mine: () => {
    tone({ freq: 523.25, type: 'triangle', dur: 0.1, gain: 0.32 });
    tone({ freq: 659.25, type: 'triangle', start: 0.09, dur: 0.1, gain: 0.32 });
    tone({ freq: 783.99, type: 'triangle', start: 0.18, dur: 0.14, gain: 0.32 });
  },
  turn_other: () => tone({ freq: 300, to: 240, type: 'sine', dur: 0.16, gain: 0.25 }),
  battle_start: () => {
    noise({ dur: 0.08, gain: 0.4, freq: 200, type: 'lowpass' });
    tone({ freq: 96, to: 70, type: 'sine', dur: 0.22, gain: 0.45 });
    noise({ start: 0.14, dur: 0.08, gain: 0.35, freq: 180, type: 'lowpass' });
  },
  round: () => tone({ freq: 990, type: 'sine', dur: 0.16, gain: 0.22 }),
  win: () => {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => tone({ freq: f, type: 'triangle', start: i * 0.11, dur: 0.18, gain: 0.32 }));
  },
  lose: () => {
    const notes = [392, 329.63, 261.63, 196];
    notes.forEach((f, i) => tone({ freq: f, type: 'sawtooth', start: i * 0.13, dur: 0.22, gain: 0.25 }));
  },
  reject: () => tone({ freq: 150, to: 110, type: 'square', dur: 0.12, gain: 0.2 }),
  // Ступень D: выстрел стрелка и каст заклинания
  shoot: () => {
    noise({ dur: 0.06, gain: 0.3, freq: 2400, type: 'highpass', q: 0.9 });
    tone({ freq: 920, to: 380, type: 'triangle', dur: 0.12, gain: 0.28 });
  },
  spell: () => {
    tone({ freq: 320, to: 880, type: 'sawtooth', dur: 0.22, gain: 0.22 });
    tone({ freq: 660, to: 1320, type: 'sine', start: 0.06, dur: 0.22, gain: 0.2 });
    noise({ start: 0.02, dur: 0.26, gain: 0.14, freq: 1800, type: 'bandpass', q: 1.2 });
  },
  // Ступень E5: лечение — мягкий восходящий «колокольчик» и тихое шипение
  heal: () => {
    tone({ freq: 520, to: 780, type: 'sine', dur: 0.18, gain: 0.28 });
    tone({ freq: 780, to: 1040, type: 'triangle', start: 0.07, dur: 0.2, gain: 0.22 });
    noise({ start: 0.02, dur: 0.2, gain: 0.1, freq: 2600, type: 'bandpass', q: 1.4 });
  },
};

export function playSfx(name) {
  if (!enabled) return false;
  if (!ctx) return false;
  const recipe = RECIPES[name];
  if (!recipe) return false;
  try {
    recipe();
    sfxLog.push(name);
    if (sfxLog.length > 200) sfxLog.splice(0, sfxLog.length - 200);
    return true;
  } catch (err) {
    return false;
  }
}
