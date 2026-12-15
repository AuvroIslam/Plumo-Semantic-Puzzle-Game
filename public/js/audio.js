// Tiny WebAudio synth: no sound files needed.
let ctx = null;
let muted = localStorage.getItem("wordshift.muted") === "1";

function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function tone(freq, dur = 0.12, type = "sine", vol = 0.12, when = 0, slide = 0) {
  if (muted) return;
  const a = ac(), t = a.currentTime + when;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur = 0.6, vol = 0.06, from = 1500, to = 400, when = 0) {
  if (muted) return;
  const a = ac(), t = a.currentTime + when;
  const buf = a.createBuffer(1, a.sampleRate * dur, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  src.buffer = buf;
  f.type = "bandpass";
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(a.destination);
  src.start(t);
}

const sounds = {
  tap: () => tone(700, 0.05, "triangle", 0.06),
  minus: () => tone(620, 0.4, "sawtooth", 0.05, 0, -380),
  plus: () => tone(260, 0.4, "sawtooth", 0.05, 0, 420),
  scratch: () => { noise(0.55, 0.05, 3500, 1800); noise(0.3, 0.03, 2500, 3200, 0.25); },
  pop: () => tone(900, 0.09, "square", 0.06),
  snap: () => { tone(1200, 0.05, "square", 0.05); tone(1800, 0.08, "triangle", 0.05, 0.05); },
  buzz: () => tone(130, 0.25, "square", 0.07),
  pour: () => noise(0.9, 0.07, 2200, 500),
  steam: () => noise(0.8, 0.05, 600, 3000),
  bubble: () => { for (let i = 0; i < 7; i++) tone(300 + Math.random() * 700, 0.07, "sine", 0.05, i * 0.08, 300); },
  tier: (t) => tone([196, 262, 330, 392, 523][t], 0.35, "triangle", 0.1),
  win: () => [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.3, "triangle", 0.1, i * 0.09)),
  fizzle: () => { noise(0.5, 0.05, 900, 200); tone(220, 0.4, "sine", 0.06, 0, -120); },
  tick: () => tone(1500, 0.02, "square", 0.02),
  // shot clock: a soft tick each second in the last 10, sharper in the last 3, a horn at zero
  clock: (sharp) => sharp ? tone(1760, 0.07, "square", 0.06) : tone(1180, 0.05, "triangle", 0.07),
  timeup: () => { tone(330, 0.5, "sawtooth", 0.07, 0, -140); tone(247, 0.6, "sawtooth", 0.06, 0.12, -100); },
  // golf
  swing: () => { noise(0.22, 0.07, 700, 3800); tone(1900, 0.04, "square", 0.05, 0.16); tone(950, 0.06, "triangle", 0.06, 0.17); },
  land: () => { tone(140, 0.12, "sine", 0.12, 0, -60); noise(0.12, 0.04, 900, 300); },
  roll: () => noise(0.65, 0.035, 500, 220),
  cup: () => { tone(1320, 0.08, "triangle", 0.09); tone(990, 0.1, "triangle", 0.08, 0.09); tone(660, 0.16, "sine", 0.08, 0.18); },
};

// A sound must never break the game: unknown names are silent and audio errors are swallowed.
export const sfx = new Proxy(sounds, {
  get: (o, name) => (...args) => {
    try { o[name]?.(...args); } catch { /* audio unavailable */ }
  },
});

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  localStorage.setItem("wordshift.muted", m ? "1" : "0");
}
