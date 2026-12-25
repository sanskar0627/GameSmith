import "./storage";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
function storedMute(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem("gs-muted") === "1";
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

export function setMuted(value: boolean) {
  muted = value;
  try {
    localStorage.setItem("gs-muted", value ? "1" : "0");
  } catch {
  }
  if (master) master.gain.value = value ? 0 : 1;
}

export function isMuted() {
  return muted;
}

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

const vary = (f: number) => f * (0.94 + Math.random() * 0.12);

export type SfxMood = { root: number; minor: boolean; wave: OscillatorType; soft: number };

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
let mood: SfxMood = { root: 76, minor: false, wave: "square", soft: 1 };

const degree = (n: number, octave = 0) => {
  const scale = mood.minor ? MINOR : MAJOR;
  const i = ((n % 7) + 7) % 7;
  return 440 * Math.pow(2, (mood.root + scale[i]! + 12 * (octave + Math.floor(n / 7)) - 69) / 12);
};

export function sfxMood(): SfxMood {
  return { ...mood };
}

export function tuneSfx(music: { bpm: number; sections: { pattern: Pattern }[] } | null | undefined, wave?: OscillatorType): SfxMood {
  const notes = (music?.sections ?? []).flatMap((s) => [...(s.pattern.bass ?? []), ...(s.pattern.lead ?? [])]).filter((n) => n > 0);
  if (!notes.length || !music) {
    mood = { root: 76, minor: false, wave: wave ?? "square", soft: 1 };
    return sfxMood();
  }
  const bass = (music.sections[0]?.pattern.bass ?? []).filter((n) => n > 0);
  const tonic = ((bass[0] ?? Math.min(...notes)) % 12 + 12) % 12;
  const has = new Set(notes.map((n) => (((n - tonic) % 12) + 12) % 12));
  const minor = has.has(3) && !has.has(4) ? true : has.has(4) && !has.has(3) ? false : has.has(3) && has.has(8);
  const slow = music.bpm < 104;
  mood = { root: 72 + tonic, minor, wave: wave ?? (slow ? "sine" : minor ? "triangle" : "square"), soft: slow ? 0.7 : 1 };
  return sfxMood();
}

export const sfx = {
  pickup: () => blip(vary(degree(4, 1)), 0.1, "triangle", 0.08 * mood.soft),
  coin: (step = 0) => blip(degree(step % 8), 0.09, mood.wave, 0.05 * mood.soft, 1.5),
  jump: () => blip(vary(degree(0, -1)), 0.15, mood.wave, 0.05 * mood.soft),
  land: () => noise(0.08, 0.06, 500),
  shoot: () => blip(vary(1200), 0.07, "sawtooth", 0.04, 0.4),
  hit: () => {
    blip(vary(160), 0.18, "sawtooth", 0.07, 0.5);
    noise(0.1, 0.05, 900);
  },
  explode: () => noise(0.45, 0.16, 700),
  powerup: () => [0, 2, 4, 7].forEach((n, i) => setTimeout(() => blip(degree(n, -1), 0.1, "triangle", 0.06 * mood.soft), i * 55)),
  win: () => [0, 2, 4, 7].forEach((n, i) => setTimeout(() => blip(degree(n, -1), 0.16, "triangle", 0.08 * mood.soft), i * 90)),
  lose: () => [4, 2, 1, 0].forEach((n, i) => setTimeout(() => blip(degree(n, -2), 0.2, "sawtooth", 0.05, 0.9), i * 120)),
  combo: (count = 1) => blip(degree(Math.min(14, count + 2)), 0.12, "triangle", 0.06 * mood.soft, 1.25),
  click: () => blip(1000, 0.03, "square", 0.03, 1),
};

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

  time(): number {
    return ctx ? ctx.currentTime - this.startedAt : 0;
  }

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
      if (l) this.tone(t, midi(l), this.stepSeconds * 0.9, mood.wave, mood.wave === "sine" ? 0.08 : 0.05);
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
