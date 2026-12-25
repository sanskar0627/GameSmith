import { blip, isMuted, noise, Sequencer, setMuted, sfx, tuneSfx } from "../kit";
import { THEME } from "./theme";

export class Sound {
  private music: Sequencer | null = null;
  private section = 0;
  private barsLeft = 0;
  private coinStreak = 0;
  private lastCoin = 0;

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

  jump() {
    sfx.jump();
  }

  land(speed: number) {
    noise(0.08, Math.min(0.1, 0.03 + speed * 0.003), 500);
  }

  coin() {
    const now = performance.now();
    this.coinStreak = now - this.lastCoin < 500 ? this.coinStreak + 1 : 0;
    this.lastCoin = now;
    sfx.coin(this.coinStreak % 12);
  }

  star() {
    sfx.powerup();
    setTimeout(() => blip(1320, 0.18, "triangle", 0.05, 1.2), 120);
  }

  stomp() {
    blip(220, 0.14, "square", 0.07, 0.4);
    noise(0.1, 0.06, 900);
  }

  spring() {
    blip(300, 0.3, "sine", 0.08, 3.2);
  }

  hurt() {
    sfx.hit();
  }

  checkpoint() {
    blip(660, 0.1, "triangle", 0.06, 1);
    setTimeout(() => blip(990, 0.16, "triangle", 0.06, 1), 110);
  }

  fall() {
    blip(500, 0.6, "sine", 0.06, 0.3);
  }

  win() {
    sfx.win();
  }

  lose() {
    sfx.lose();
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
