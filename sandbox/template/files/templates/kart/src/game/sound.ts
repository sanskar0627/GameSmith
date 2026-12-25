import { blip, engineTone, isMuted, noise, Sequencer, setMuted, sfx, tuneSfx } from "../kit";
import { THEME } from "./theme";

export class Sound {
  private music: Sequencer | null = null;
  private section = 0;
  private barsLeft = 0;
  private engine: ReturnType<typeof engineTone> | null = null;
  private screech = 0;

  constructor() {
    tuneSfx(THEME.music);
  }

  combo(count: number) {
    sfx.combo(count);
  }

  startMusic() {
    const sections = THEME.music.sections;
    if (!sections.length || this.music) return;
    this.section = 0;
    this.barsLeft = sections[0]!.bars;
    this.music = new Sequencer(THEME.music.bpm, sections[0]!.pattern, THEME.music.volume);
    this.music.onStep = (step) => {
      if (step % 16 !== 15 || !this.music) return;
      if (--this.barsLeft > 0) return;
      this.section = (this.section + 1) % sections.length;
      this.barsLeft = sections[this.section]!.bars;
      this.music.pattern = sections[this.section]!.pattern;
    };
    this.music.start();
  }

  stopMusic() {
    this.music?.stop();
    this.music = null;
  }

  engineOn() {
    this.engine ??= engineTone(55);
  }

  engineOff() {
    this.engine?.stop();
    this.engine = null;
  }

  engineSpeed(ratio: number) {
    this.engine?.setSpeed(Math.max(0.05, Math.min(1, ratio)));
  }

  drift(dt: number, on: boolean) {
    if (!on) return;
    this.screech -= dt;
    if (this.screech <= 0) {
      noise(0.14, 0.025, 3200);
      this.screech = 0.12;
    }
  }

  driftLevel(level: number) {
    blip(500 + level * 180, 0.08, "triangle", 0.05, 1.3);
  }

  miniTurbo(level: number) {
    noise(0.3, 0.05 + level * 0.015, 900);
    blip(220 + level * 60, 0.25, "sawtooth", 0.04, 2.2);
  }

  pad() {
    blip(330, 0.3, "sawtooth", 0.05, 2.6);
    noise(0.25, 0.05, 1800);
  }

  wall(impact: number) {
    noise(0.18, Math.min(0.16, 0.04 + impact * 0.005), 600);
    sfx.hit();
  }

  bump() {
    noise(0.1, 0.06, 700);
  }

  countdown(final: boolean) {
    blip(final ? 880 : 440, final ? 0.45 : 0.22, "square", 0.07, 1);
  }

  lap() {
    sfx.powerup();
  }

  finalLap() {
    blip(660, 0.12, "square", 0.06, 1);
    setTimeout(() => blip(880, 0.2, "square", 0.06, 1), 140);
  }

  finish(won: boolean) {
    if (won) sfx.win();
    else sfx.lose();
  }

  click() {
    sfx.click();
  }

  get muted() {
    return isMuted();
  }

  toggleMute() {
    setMuted(!isMuted());
    return isMuted();
  }
}
