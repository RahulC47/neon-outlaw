// All sound is synthesized with WebAudio: engine, siren, effects and a
// procedural synthwave "radio" loop. No audio files are shipped.
let ctx = null;
let master, sfxBus, musicBus, noiseBuf;
let engine = null;
let siren = null;
export let muted = false;

export function initAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);
  sfxBus = ctx.createGain();
  sfxBus.connect(master);
  musicBus = ctx.createGain();
  musicBus.gain.value = 0.22;
  musicBus.connect(master);

  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  // Engine: two detuned oscillators through a lowpass
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
  o1.type = 'sawtooth';
  o2.type = 'square';
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  const g = ctx.createGain();
  g.gain.value = 0;
  o1.connect(filter);
  o2.connect(filter);
  filter.connect(g).connect(sfxBus);
  o1.start();
  o2.start();
  engine = { o1, o2, filter, g };

  // Siren: square wave swept by a slow triangle LFO
  const so = ctx.createOscillator();
  so.type = 'square';
  so.frequency.value = 900;
  const lfo = ctx.createOscillator();
  lfo.type = 'triangle';
  lfo.frequency.value = 0.45;
  const depth = ctx.createGain();
  depth.gain.value = 320;
  lfo.connect(depth).connect(so.frequency);
  const sf = ctx.createBiquadFilter();
  sf.type = 'lowpass';
  sf.frequency.value = 1800;
  const sg = ctx.createGain();
  sg.gain.value = 0;
  so.connect(sf).connect(sg).connect(sfxBus);
  so.start();
  lfo.start();
  siren = { g: sg };
}

export function setMuted(v) {
  muted = v;
  if (master) master.gain.value = v ? 0 : 0.5;
}

export function setEngine(speed, active) {
  if (!engine) return;
  const t = ctx.currentTime;
  const f = 45 + speed * 2.4;
  engine.o1.frequency.setTargetAtTime(f, t, 0.08);
  engine.o2.frequency.setTargetAtTime(f * 0.501, t, 0.08);
  engine.filter.frequency.setTargetAtTime(260 + speed * 22, t, 0.08);
  engine.g.gain.setTargetAtTime(active ? 0.05 : 0, t, 0.15);
}

export function setSiren(level) {
  if (siren) siren.g.gain.setTargetAtTime(level * 0.05, ctx.currentTime, 0.2);
}

function tone(freq, dur, type = 'sine', vol = 0.3, slide = 0, when = 0, bus = sfxBus) {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(bus);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise(dur, vol = 0.3, freq = 1200, when = 0, bus = sfxBus, type = 'lowpass') {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(bus);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

export const sfx = {
  crash: (power) => { noise(0.35, Math.min(0.6, 0.12 + power * 0.015), 900); tone(70, 0.25, 'square', 0.15, -30); },
  thud: () => tone(110, 0.15, 'square', 0.2, -50),
  horn: () => { tone(392, 0.35, 'square', 0.12); tone(330, 0.35, 'square', 0.12); },
  cash: () => [988, 1319, 1568].forEach((f, i) => tone(f, 0.18, 'triangle', 0.25, 0, i * 0.07)),
  star: () => { tone(880, 0.12, 'square', 0.15); tone(660, 0.18, 'square', 0.15, 0, 0.12); },
  evaded: () => [523, 659, 784].forEach((f, i) => tone(f, 0.2, 'triangle', 0.22, 0, i * 0.09)),
  check: () => tone(1046, 0.15, 'triangle', 0.25, 200),
  fail: () => [392, 311, 262].forEach((f, i) => tone(f, 0.25, 'sawtooth', 0.15, 0, i * 0.14)),
  boom: () => { noise(1.4, 0.8, 500); tone(60, 0.8, 'sine', 0.5, -35); },
  down: () => [440, 349, 262, 196].forEach((f, i) => tone(f, 0.35, 'triangle', 0.25, 0, i * 0.18)),
  door: () => { noise(0.08, 0.25, 2500); tone(180, 0.08, 'square', 0.12, 0, 0.05); },
};

// ---------- Radio: a tiny step sequencer ----------
const BPM = 104;
const STEP = 60 / BPM / 4;
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
let radioTimer = null, nextTime = 0, step = 0;
export let radioOn = false;

function playStep(s, when) {
  const bar = Math.floor(s / 16) % 4;
  const k = s % 16;
  const chord = CHORDS[bar];
  const offset = when - ctx.currentTime;
  if (k % 2 === 0) tone(midi(chord[0] - 24 + (k % 4 === 2 ? 12 : 0)), STEP * 1.8, 'sawtooth', 0.18, 0, offset, musicBus);
  tone(midi(chord[k % 3] + 12 + (k % 8 >= 4 ? 12 : 0)), STEP * 0.9, 'triangle', 0.07, 0, offset, musicBus);
  if (k % 4 === 0) tone(120, 0.18, 'sine', 0.5, -80, offset, musicBus);
  if (k % 4 === 2) noise(0.04, 0.08, 7000, offset, musicBus, 'highpass');
  if (k === 4 || k === 12) noise(0.16, 0.18, 1800, offset, musicBus, 'bandpass');
}

export function setRadio(on) {
  if (!ctx || on === radioOn) return;
  radioOn = on;
  if (on) {
    nextTime = ctx.currentTime + 0.05;
    radioTimer = setInterval(() => {
      while (nextTime < ctx.currentTime + 0.2) {
        playStep(step++, nextTime);
        nextTime += STEP;
      }
    }, 60);
  } else {
    clearInterval(radioTimer);
    radioTimer = null;
  }
}
