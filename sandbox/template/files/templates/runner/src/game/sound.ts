import { blip, engineTone, isMuted, noise, Sequencer, setMuted, sfx } from "../kit";
import { THEME } from "./theme";

/**
 * Music and sound effects (all synthesized: no files). The music plays the
 * theme's sections in order and loops; coin pickups climb in pitch while a
 * streak lasts.
 */
export class Sound {
  private music: Sequencer | null = null;
  private section = 0;
  private barsLeft = 0;
  private coinStreak = 0;
  private lastCoin = 0;
  private jet: ReturnType<typeof engineTone> | null = null;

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

  coin() {
    const now = performance.now();
    this.coinStreak = now - this.lastCoin < 450 ? this.coinStreak + 1 : 0;
    this.lastCoin = now;
    sfx.coin(this.coinStreak % 12);
  }

  whoosh() {
    noise(0.09, 0.035, 2400);
  }

  jump() {
    sfx.jump();
  }

  roll() {
    noise(0.16, 0.05, 700);
  }

  land() {
    sfx.land();
  }

  stumble() {
    sfx.hit();
  }

  crash() {
    sfx.explode();
    setTimeout(() => sfx.lose(), 250);
  }

  powerup() {
    sfx.powerup();
  }

  boardBreak() {
    blip(240, 0.25, "sawtooth", 0.06, 0.4);
    noise(0.2, 0.08, 1400);
  }

  click() {
    sfx.click();
  }

  reward() {
    sfx.win();
  }

  jetpack(on: boolean) {
    if (on && !this.jet) {
      this.jet = engineTone(70);
      this.jet.setSpeed(0.8);
    } else if (!on && this.jet) {
      this.jet.stop();
      this.jet = null;
    }
  }

  get muted() {
    return isMuted();
  }

  toggleMute() {
    setMuted(!isMuted());
    return isMuted();
  }
}
