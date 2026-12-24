/**
 * Sound without asset files: feedback blips, a looping step sequencer for
 * music, and an engine tone. Browsers only allow audio after a user
 * gesture, so the context starts (or resumes) on the first key/click/tap.
 * Press M to mute (remembered in localStorage).
 */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
function storedMute(): boolean {
  try {
    return globalThis.localStorage?.getItem("gs-muted") === "1";
  } catch {
    return false;
  }
}

let muted = storedMute();

export function audioContext(): AudioContext | null {
  if (!ctx && typeof AudioContext !== "undefined") {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
  }
  if (ctx?.state === "suspended") void ctx.resume();
  return ctx;
}

function out(): AudioNode | null {
  audioContext();
  return master;
}

if (typeof window !== "undefined") {
  const unlock = () => audioContext();
  window.addEventListener("pointerdown", unlock, { once: true });
  window.addEventListener("keydown", (e) => {
    unlock();
    if (e.code === "KeyM") setMuted(!muted);
  });
}

function rememberMute(value: boolean) {
  try {
    globalThis.localStorage?.setItem("gs-muted", value ? "1" : "0");
    return true;
  } catch {
    return false;
  }
}

export function setMuted(value: boolean) {
  muted = value;
  rememberMute(value);
  if (master) master.gain.value = value ? 0 : 1;
}

export function isMuted() {
  return muted;
}

/** One synth note with a pitch sweep. */
export function blip(frequency = 660, duration = 0.12, type: OscillatorType = "square", volume = 0.08, sweep = 1.6) {
  const audio = audioContext();
  const dest = out();
  if (!audio || !dest) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, audio.currentTime);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, frequency * sweep), audio.currentTime + duration);
  gain.gain.setValueAtTime(volume, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + duration);
  osc.connect(gain).connect(dest);
  osc.start();
  osc.stop(audio.currentTime + duration);
}

/** Short filtered noise (explosions, hits, snare). */
export function noise(duration = 0.2, volume = 0.12, filter = 1200) {
  const audio = audioContext();
  const dest = out();
  if (!audio || !dest) return;
  const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * duration), audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = audio.createBufferSource();
  src.buffer = buffer;
  const lp = audio.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = filter;
  const gain = audio.createGain();
  gain.gain.value = volume;
  src.connect(lp).connect(gain).connect(dest);
  src.start();
}

/** Ready-made feedback sounds. `vary` adds slight pitch variety so repeats don't grate. */
const vary = (f: number) => f * (0.94 + Math.random() * 0.12);
export const sfx = {
  pickup: () => blip(vary(880), 0.1, "triangle"),
  coin: (step = 0) => blip(660 * Math.pow(2, (step % 12) / 12), 0.09, "square", 0.05, 1.5),
  jump: () => blip(vary(440), 0.15, "square", 0.05),
  land: () => noise(0.08, 0.06, 500),
  shoot: () => blip(vary(1200), 0.07, "sawtooth", 0.04, 0.4),
  hit: () => {
    blip(vary(160), 0.18, "sawtooth", 0.07, 0.5);
    noise(0.1, 0.05, 900);
  },
  explode: () => noise(0.45, 0.16, 700),
  powerup: () => [440, 554, 659, 880].forEach((f, i) => setTimeout(() => blip(f, 0.1, "triangle", 0.06), i * 55)),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => blip(f, 0.16, "triangle"), i * 90)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => setTimeout(() => blip(f, 0.2, "sawtooth", 0.05, 0.9), i * 120)),
  click: () => blip(1000, 0.03, "square", 0.03, 1),
};

/**
 * Looping music from step patterns (16 steps per bar). Uses the audio clock,
 * so rhythm games can read `sequencer.time()` and `beatAt()` for judging.
 *
 *   const music = new Sequencer(118, { kick: "x...x...x...x...", hat: "..x...x...x...x.", bass: [36, 0, 36, 0, 39, ...] });
 *   music.start(); music.onStep = (step) => pulse();
 */
export type Pattern = { kick?: string; snare?: string; hat?: string; bass?: number[]; lead?: number[] };

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

export class Sequencer {
  onStep: ((step: number, time: number) => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private next = 0;
  private step = 0;
  private startedAt = 0;

  constructor(
    public bpm: number,
    public pattern: Pattern,
    public volume = 0.5,
  ) {}

  get stepSeconds() {
    return 60 / this.bpm / 4;
  }

  start() {
    const audio = audioContext();
    if (!audio || this.timer) return;
    this.startedAt = this.next = audio.currentTime + 0.1;
    this.step = 0;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Seconds since start on the audio clock. */
  time(): number {
    return ctx ? ctx.currentTime - this.startedAt : 0;
  }

  /** Audio time of step `n` since start. */
  stepTime(n: number): number {
    return n * this.stepSeconds;
  }

  private schedule() {
    const audio = ctx;
    const dest = master;
    if (!audio || !dest) return;
    while (this.next < audio.currentTime + 0.12) {
      const s = this.step % 16;
      const p = this.pattern;
      const t = this.next;
      if (p.kick?.[s] === "x") this.drum(t, 150, 40, 0.5, "sine");
      if (p.snare?.[s] === "x") this.hiss(t, 0.15, 0.25, 1800);
      if (p.hat?.[s] === "x") this.hiss(t, 0.04, 0.1, 8000);
      const b = p.bass?.[s % (p.bass.length || 1)];
      if (b) this.tone(t, midi(b), this.stepSeconds * 1.8, "sawtooth", 0.12);
      const l = p.lead?.[s % (p.lead.length || 1)];
      if (l) this.tone(t, midi(l), this.stepSeconds * 0.9, "square", 0.05);
      const step = this.step;
      const delay = Math.max(0, (t - audio.currentTime) * 1000);
      setTimeout(() => this.onStep?.(step, t), delay);
      this.next += this.stepSeconds;
      this.step++;
    }
  }

  private drum(t: number, from: number, to: number, vol: number, type: OscillatorType) {
    const audio = ctx!;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + 0.12);
    g.gain.setValueAtTime(vol * this.volume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(g).connect(master!);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  private hiss(t: number, dur: number, vol: number, freq: number) {
    const audio = ctx!;
    const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * dur), audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = audio.createBufferSource();
    src.buffer = buffer;
    const hp = audio.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = freq;
    const g = audio.createGain();
    g.gain.value = vol * this.volume;
    src.connect(hp).connect(g).connect(master!);
    src.start(t);
  }

  private tone(t: number, f: number, dur: number, type: OscillatorType, vol: number) {
    const audio = ctx!;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.value = f;
    g.gain.setValueAtTime(vol * this.volume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(master!);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}

/** Continuous engine/thruster hum. setSpeed(0..1) changes pitch and volume. */
export function engineTone(base = 60, type: OscillatorType = "sawtooth") {
  const audio = audioContext();
  const dest = out();
  if (!audio || !dest) return { setSpeed: (speed: number) => void speed, stop: () => {} };
  const osc = audio.createOscillator();
  const lp = audio.createBiquadFilter();
  const g = audio.createGain();
  osc.type = type;
  osc.frequency.value = base;
  lp.type = "lowpass";
  lp.frequency.value = 600;
  g.gain.value = 0;
  osc.connect(lp).connect(g).connect(dest);
  osc.start();
  return {
    setSpeed(v: number) {
      const k = Math.max(0, Math.min(1, v));
      osc.frequency.setTargetAtTime(base + k * base * 3, audio.currentTime, 0.05);
      lp.frequency.setTargetAtTime(400 + k * 1600, audio.currentTime, 0.05);
      g.gain.setTargetAtTime(0.03 + k * 0.05, audio.currentTime, 0.05);
    },
    stop() {
      g.gain.setTargetAtTime(0, audio.currentTime, 0.05);
      osc.stop(audio.currentTime + 0.3);
    },
  };
}
