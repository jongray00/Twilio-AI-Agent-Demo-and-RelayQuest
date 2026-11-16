// Tiny synthesized sound effects (Web Audio, no files). Quiet by design; the HUD has a mute toggle.
const SOUND_KEY = "lakeshore.game.sound";
let ctx: AudioContext | null = null;
let muted = false;

try {
  muted = typeof window !== "undefined" && window.localStorage.getItem(SOUND_KEY) === "off";
} catch {
  muted = false;
}

export function isMuted(): boolean {
  return muted;
}
export function setMuted(m: boolean): void {
  muted = m;
  try {
    window.localStorage.setItem(SOUND_KEY, m ? "off" : "on");
  } catch {
    /* preference lasts for this page view */
  }
}

function audio(): AudioContext | null {
  if (muted || typeof window === "undefined") return null;
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = "square", gain = 0.05) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + start;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  blip: () => tone(660 + Math.random() * 60, 0, 0.04, "square", 0.012),
  open: () => { tone(520, 0, 0.08, "triangle", 0.05); tone(780, 0.06, 0.1, "triangle", 0.05); },
  select: () => tone(440, 0, 0.06, "triangle", 0.04),
  correct: () => { tone(660, 0, 0.1, "triangle", 0.06); tone(990, 0.09, 0.16, "triangle", 0.06); },
  wrong: () => { tone(220, 0, 0.12, "sawtooth", 0.025); tone(180, 0.1, 0.14, "sawtooth", 0.02); },
  gate: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.18, "square", 0.035)),
  badge: () => [784, 988, 1175].forEach((f, i) => tone(f, i * 0.07, 0.14, "triangle", 0.05)),
  bump: () => tone(140, 0, 0.08, "square", 0.03),
};
