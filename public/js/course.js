// The course: each puzzle is a golf hole, drawn smooth and lit.
// Tee = the start word, pin = the target word. The word you take away is your first shot,
// the word you add is the second; then the ball rolls to the nearest real word.
// If that word is the target, the ball drops in the hole.
//
// The geometry is real, seen from the side of the 300-number space:
//   left to right = progress from the start word toward the target (exact);
//   up and down   = distance off that straight line (halved to fit).
// Whether a swing is drawn above or below the fairway alternates and means nothing.
import { hash01, RANKS } from "./core.js";

const N_DIMS = 16;
const Y_SQUASH = 0.5;
const FONT = '"Barlow", system-ui, sans-serif';
const DISPLAY = '"Barlow Condensed", "Barlow", system-ui, sans-serif';
const C = {
  rough: "#2e7a39", fringe: "#3f9543", fairway: "#5db64e",
  green: "#86d763", greenHi: "#9be477", sand: "#f0d89b", sandLo: "#cfb06a",
  waterLo: "#2b78b9", leafLo: "#1d5429", leaf: "#2c7337", leafHi: "#4b9a48",
  cup: "#0d1f15", pole: "#f5f1e4", flag: "#ff4b3e", minus: "#ff6052", plus: "#4fc8ff",
  ink: "#10291b", cream: "#fff5d9", gold: "#ffd447",
};
export const RANK_COL = ["#a7b5ab", "#d9b27a", "#9be477", "#ffd447", "#ff9a3d", "#4fc8ff", "#ffd447", "#ff7ae0"];
const CONFETTI = [C.gold, C.flag, C.plus, C.cream, "#b48cff", "#9be477"];

// one swing, in ms
const T1 = [300, 1150], B1 = [1150, 1350], T2 = [1350, 2200], B2 = [2200, 2380];
const TR = [2380, 3200], TS = [3200, 3450], POP = [3450, 4300], T_END = 4300;
const FLY = 1900; // the opening flyover

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const ph = (el, r) => clamp01((el - r[0]) / (r[1] - r[0]));

function rng(seed) {
  let s = Math.floor(seed * 2 ** 31) || 1;
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909)) >>> 0) / 2 ** 32;
}

export class Course {
  constructor(canvas, strip, { engine, sfx }) {
    this.engine = engine;
    this.sfx = sfx;
    this.cv = canvas;
    this.g = canvas.getContext("2d");
    this.strip = strip;
    this.insets = { top: 90, bottom: 120 };
    this.trails = [];
    this.cur = null;
    this.parts = [];
    this.pops = [];
    this.makeSprites();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  setInsets(top, bottom) {
    this.insets = { top, bottom };
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = this.cv.clientWidth;
    this.H = this.cv.clientHeight;
    this.cv.width = Math.round(this.W * dpr);
    this.cv.height = Math.round(this.H * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Grass texture and a soft cloud shadow, made once.
  makeSprites() {
    const t = document.createElement("canvas");
    t.width = t.height = 160;
    const g = t.getContext("2d"), r = rng(0.42);
    g.fillStyle = C.rough;
    g.fillRect(0, 0, 160, 160);
    for (let i = 0; i < 900; i++) {
      const x = r() * 160, y = r() * 160, l = 2 + r() * 4;
      g.strokeStyle = r() < 0.5 ? "rgba(20, 70, 30, 0.35)" : "rgba(120, 190, 100, 0.18)";
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 2, y - l); g.stroke();
    }
    this.grass = this.g.createPattern(t, "repeat");
    const c = document.createElement("canvas");
    c.width = 360; c.height = 200;
    const cg = c.getContext("2d");
    cg.filter = "blur(22px)";
    cg.fillStyle = "rgba(0, 25, 10, 1)";
    for (const [x, y, rx, ry] of [[180, 100, 110, 46], [110, 112, 70, 34], [250, 110, 80, 38]]) {
      cg.beginPath(); cg.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); cg.fill();
    }
    this.cloud = c;
  }

  setPuzzle(p) {
    this.p = p;
    this.s = this.engine.vec(p.start);
    this.t = this.engine.vec(p.target);
    const diff = this.t.map((x, k) => x - this.s[k]);
    this.L = Math.hypot(...diff);
    this.d = diff.map((x) => x / this.L);
    this.dims = [...diff.keys()].sort((a, b) => Math.abs(diff[b]) - Math.abs(diff[a])).slice(0, N_DIMS);
    this.trails = [];
    this.cur = null;
    this.parts = [];
    this.pops = [];
    this.view = null;
    this.fly0 = performance.now();
    this.sunkAt = 0;
    this.layout(hash01(p.start + ">" + p.target));
    this.renderStrip(null, false);
  }

  // Scenery, in course units: u runs tee (0) to pin (1), v is sideways (in hole lengths).
  layout(seed) {
    const r = rng(seed + 0.123);
    const side = r() < 0.5 ? -1 : 1;
    const trees = [];
    for (let i = 0; i < 26; i++) {
      const near = i < 12;
      const v = (i % 2 ? 1 : -1) * (near ? 0.2 + r() * 0.14 : 0.36 + r() * 0.5);
      trees.push({ u: -0.35 + r() * 1.7, v, r: 0.028 + r() * 0.022, sway: r() * 6 });
    }
    trees.sort((a, b) => b.v - a.v); // draw back to front
    this.deco = {
      trees,
      bunker: { u: 0.86 + r() * 0.05, v: side * 0.15 },
      pond: { u: 0.38 + r() * 0.2, v: -side * 0.2, rx: 0.12 + r() * 0.04 },
      clouds: Array.from({ length: 3 }, (_, i) => ({ x: r(), y: 0.15 + i * 0.3 + r() * 0.1, speed: 6 + r() * 6, s: 0.8 + r() * 0.7 })),
    };
    this.bird = { next: performance.now() + 3500, t0: 0, y: 0 };
  }

  proj(v) {
    let x = 0;
    for (let k = 0; k < v.length; k++) x += (v[k] - this.s[k]) * this.d[k];
    let r2 = 0;
    for (let k = 0; k < v.length; k++) {
      const r = v[k] - this.s[k] - x * this.d[k];
      r2 += r * r;
    }
    return { x, y: Math.sqrt(r2) * Y_SQUASH };
  }

  makeTrail(a, i) {
    const { s, m, raw } = a.vectors;
    const sign = i % 2 ? -1 : 1;
    const f = (pt) => ({ x: pt.x, y: pt.y * sign });
    return {
      a, i,
      B: f(this.proj(s.map((x, k) => x - m[k]))),
      C: f(this.proj(raw)),
      R: a.score === 100 ? { x: this.L, y: 0 } : f(this.proj(this.engine.vec(a.result))),
    };
  }

  restore(list) {
    this.trails = list.map((a, i) => this.makeTrail(a, i));
    this.cur = null;
    if (this.trails.some((t) => t.a.score === 100)) this.sunkAt = 1;
    this.renderStrip(list.at(-1) || null, false);
  }

  play(a, i = 0) {
    return new Promise((resolve) => {
      const cur = { trail: this.makeTrail(a, i), t0: performance.now(), fired: new Set(), resolve };
      this.cur = cur;
      this.renderStrip(a, true);
      // If animation frames are paused (background tab), still finish the swing on time.
      setTimeout(() => {
        if (this.cur !== cur) return;
        ["minus", "plus", "mix", "match"].forEach((s) => this.stripStep(s));
        if (a.score === 100) this.sunkAt = performance.now();
        this.trails.push(cur.trail);
        this.cur = null;
        resolve();
      }, T_END + 700);
    });
  }

  // ---------- the ball ----------

  // Where the ball is (in course units) and how high (0..1 of its arc) at time el.
  ball(tr, el) {
    const S = { x: 0, y: 0 }, { B, C: Cc, R } = tr;
    const mix = (a, b, q) => ({ x: lerp(a.x, b.x, q), y: lerp(a.y, b.y, q) });
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const hop = (q, n) => Math.abs(Math.sin(q * Math.PI * n)) * (1 - q) * 0.18;
    if (el < T1[0]) return { pos: S, h: 0, arc: 0 };
    if (el < T1[1]) { const q = easeInOut(ph(el, T1)); return { pos: mix(S, B, q), h: Math.sin(Math.PI * q), arc: dist(S, B) }; }
    if (el < B1[1]) return { pos: B, h: hop(ph(el, B1), 2), arc: dist(S, B) };
    if (el < T2[0]) return { pos: B, h: 0, arc: 0 };
    if (el < T2[1]) { const q = easeInOut(ph(el, T2)); return { pos: mix(B, Cc, q), h: Math.sin(Math.PI * q), arc: dist(B, Cc) }; }
    if (el < B2[1]) return { pos: Cc, h: hop(ph(el, B2), 2), arc: dist(B, Cc) };
    if (el < TR[1]) {
      // roll with a slight curl, slowing down
      const q = easeOut(ph(el, TR)), p = mix(Cc, R, q);
      const curl = Math.sin(q * Math.PI) * dist(Cc, R) * 0.12;
      const nx = -(R.y - Cc.y), ny = R.x - Cc.x, n = Math.hypot(nx, ny) || 1;
      return { pos: { x: p.x + (nx / n) * curl, y: p.y + (ny / n) * curl }, h: 0, arc: 0 };
    }
    return { pos: R, h: 0, arc: 0, done: true };
  }

  // ---------- camera ----------

  baseView() {
    const pts = [{ x: 0, y: 0 }, { x: this.L, y: 0 }];
    for (const t of this.cur ? [...this.trails, this.cur.trail] : this.trails) pts.push(t.B, t.C, t.R);
    const minX = Math.min(...pts.map((p) => p.x)) - this.L * 0.08, maxX = Math.max(...pts.map((p) => p.x)) + this.L * 0.14;
    let minY = Math.min(...pts.map((p) => p.y)), maxY = Math.max(...pts.map((p) => p.y));
    if (maxY - minY < this.L * 0.5) { const c = (maxY + minY) / 2; minY = c - this.L * 0.25; maxY = c + this.L * 0.25; }
    const padX = Math.min(90, this.W * 0.08);
    const top = this.insets.top + 40, bottom = this.insets.bottom + 30;
    const k = Math.min((this.W - 2 * padX) / (maxX - minX), Math.max(60, this.H - top - bottom) / (maxY - minY));
    return { k, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, oy: (top - bottom) / 2 };
  }

  camera(now) {
    let tv = this.baseView();
    const fly = clamp01((now - this.fly0) / FLY);
    if (fly < 1) {
      // open on the pin, then pull back to the whole hole
      const q = easeInOut(fly);
      this.view = { k: lerp(tv.k * 2.4, tv.k, q), cx: lerp(this.L, tv.cx, q), cy: lerp(0, tv.cy, q), oy: tv.oy };
      return;
    }
    if (this.cur) {
      const b = this.ball(this.cur.trail, now - this.cur.t0);
      tv = { ...tv, k: tv.k * 1.06, cx: lerp(tv.cx, b.pos.x, 0.25), cy: lerp(tv.cy, b.pos.y, 0.25) };
    }
    const v = this.view || tv, f = 0.08;
    this.view = { k: lerp(v.k, tv.k, f), cx: lerp(v.cx, tv.cx, f), cy: lerp(v.cy, tv.cy, f), oy: tv.oy };
  }

  toS(p) {
    const v = this.view;
    return [this.W / 2 + (p.x - v.cx) * v.k, this.H / 2 + v.oy - (p.y - v.cy) * v.k];
  }

  at(u, v) {
    return this.toS({ x: u * this.L, y: v * this.L });
  }

  // ---------- frame ----------

  frame(now) {
    requestAnimationFrame(this.frame);
    if (!this.p || !this.W) return;
    this.camera(now);
    const g = this.g, sec = now / 1000, unit = this.L * this.view.k;
    g.save();
    this.drawGround(g, sec, unit);
    this.drawPin(g, sec, unit, this.sunkAt > 0);
    for (const tr of this.trails) this.drawSwing(g, tr, Infinity, unit);
    if (this.cur) this.drawCurrent(g, now, unit);
    else if (!this.trails.length) this.drawBall(g, this.toS({ x: 0, y: 0 }), 0, unit);
    this.drawTrees(g, sec, unit);
    this.drawParts(g);
    this.drawBird(g, now);
    this.drawClouds(g, sec);
    this.drawLight(g);
    this.drawLabels(g, now);
    this.drawPops(g, now);
    g.restore();
  }

  drawGround(g, sec, unit) {
    const [ox, oy] = this.toS({ x: 0, y: 0 });
    // rough, with a texture that moves with the camera
    this.grass.setTransform(new DOMMatrix().translate(ox, oy).scale(Math.max(0.6, unit / 900)));
    g.fillStyle = this.grass;
    g.fillRect(0, 0, this.W, this.H);

    const { bunker, pond } = this.deco;
    // pond with ripples and glints
    const [px, py] = this.at(pond.u, pond.v), prx = pond.rx * unit, pry = prx * 0.42;
    g.fillStyle = "rgba(10, 40, 20, 0.35)";
    g.beginPath(); g.ellipse(px + 3, py + 5, prx * 1.04, pry * 1.08, 0, 0, Math.PI * 2); g.fill();
    const wg = g.createLinearGradient(px, py - pry, px, py + pry);
    wg.addColorStop(0, "#58b8ec"); wg.addColorStop(1, C.waterLo);
    g.fillStyle = wg;
    g.beginPath(); g.ellipse(px, py, prx, pry, 0, 0, Math.PI * 2); g.fill();
    g.save();
    g.beginPath(); g.ellipse(px, py, prx, pry, 0, 0, Math.PI * 2); g.clip();
    for (let i = 0; i < 3; i++) {
      const q = (sec * 0.25 + i / 3) % 1;
      g.strokeStyle = `rgba(255, 255, 255, ${0.35 * (1 - q)})`;
      g.lineWidth = 1.5;
      g.beginPath(); g.ellipse(px + Math.sin(i * 2.1) * prx * 0.4, py + Math.cos(i * 1.7) * pry * 0.3, prx * 0.5 * q, pry * 0.5 * q, 0, 0, Math.PI * 2); g.stroke();
    }
    g.fillStyle = "rgba(255, 255, 255, 0.8)";
    for (let i = 0; i < 5; i++) {
      g.globalAlpha = ((Math.sin(sec * 2.3 + i * 1.9) + 1) / 2) * 0.8;
      g.fillRect(px - prx * 0.7 + i * prx * 0.33, py - pry * 0.3 + ((i * 7) % 5) * pry * 0.12, 6, 1.5);
    }
    g.globalAlpha = 1;
    g.restore();

    // fairway: a soft-edged strip from tee to pin, mown in stripes
    const [sx, sy] = this.toS({ x: -this.L * 0.07, y: 0 }), [tx] = this.toS({ x: this.L, y: 0 });
    const hw = unit * 0.085;
    const strip = (x0, x1, w) => { g.beginPath(); g.roundRect(x0 - w, sy - w, x1 - x0 + 2 * w, 2 * w, w); };
    g.fillStyle = "rgba(10, 40, 20, 0.25)"; g.save(); g.translate(2, 4); strip(sx, tx, hw + 4); g.fill(); g.restore();
    g.fillStyle = C.fringe; strip(sx, tx, hw + 5); g.fill();
    g.fillStyle = C.fairway; strip(sx, tx, hw); g.fill();
    g.save(); strip(sx, tx, hw); g.clip();
    g.fillStyle = "rgba(255, 255, 255, 0.06)";
    const band = Math.max(14, unit * 0.05);
    for (let x = sx - hw * 2; x < tx + hw * 2; x += band * 2) {
      g.beginPath(); g.moveTo(x, sy - hw); g.lineTo(x + band, sy - hw); g.lineTo(x + band - hw * 0.6, sy + hw); g.lineTo(x - hw * 0.6, sy + hw); g.fill();
    }
    g.restore();

    // the green
    const [gx, gy] = this.toS({ x: this.L, y: 0 }), grx = unit * 0.14, gry = unit * 0.1;
    g.fillStyle = "rgba(10, 40, 20, 0.25)";
    g.beginPath(); g.ellipse(gx + 3, gy + 5, grx + 6, gry + 6, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = C.fringe;
    g.beginPath(); g.ellipse(gx, gy, grx + 6, gry + 6, 0, 0, Math.PI * 2); g.fill();
    const gg = g.createRadialGradient(gx - grx * 0.3, gy - gry * 0.4, 4, gx, gy, grx);
    gg.addColorStop(0, C.greenHi); gg.addColorStop(1, C.green);
    g.fillStyle = gg;
    g.beginPath(); g.ellipse(gx, gy, grx, gry, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(255, 255, 255, 0.12)";
    g.lineWidth = 1;
    for (let i = 1; i <= 3; i++) { g.beginPath(); g.ellipse(gx, gy, grx * i * 0.26, gry * i * 0.26, 0, 0, Math.PI * 2); g.stroke(); }

    // bunker
    const [bx, by] = this.at(bunker.u, bunker.v), br = unit * 0.075;
    g.fillStyle = C.sandLo;
    g.beginPath(); g.ellipse(bx, by + 2, br * 1.05, br * 0.5, -0.15, 0, Math.PI * 2); g.fill();
    const sg = g.createRadialGradient(bx - br * 0.3, by - br * 0.2, 2, bx, by, br);
    sg.addColorStop(0, "#fff0c4"); sg.addColorStop(1, C.sand);
    g.fillStyle = sg;
    g.beginPath(); g.ellipse(bx, by, br, br * 0.44, -0.15, 0, Math.PI * 2); g.fill();

    // tee markers
    const [ex, ey] = this.toS({ x: 0, y: 0 });
    const m = Math.max(3, unit * 0.008);
    for (const dy of [-1, 1]) {
      g.fillStyle = "rgba(0, 0, 0, 0.3)";
      g.beginPath(); g.arc(ex - unit * 0.015 + 1.5, ey + dy * unit * 0.05 + 2, m, 0, Math.PI * 2); g.fill();
      g.fillStyle = dy < 0 ? C.plus : C.minus;
      g.beginPath(); g.arc(ex - unit * 0.015, ey + dy * unit * 0.05, m, 0, Math.PI * 2); g.fill();
    }
  }

  drawPin(g, sec, unit, won) {
    const [x, y] = this.toS({ x: this.L, y: 0 });
    const cr = Math.max(5, unit * 0.014);
    g.fillStyle = C.cup;
    g.beginPath(); g.ellipse(x, y, cr * 1.3, cr * 0.8, 0, 0, Math.PI * 2); g.fill();
    const h = Math.max(44, unit * 0.13);
    g.strokeStyle = "rgba(0, 0, 0, 0.25)";
    g.lineWidth = 3;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + h * 0.45, y + h * 0.12); g.stroke();
    g.strokeStyle = C.pole;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - h); g.stroke();
    // the cloth, waving (faster once the ball is in)
    const fw = h * 0.55, fh = h * 0.32, speed = won ? 9 : 3.5;
    const wave = (q) => Math.sin(sec * speed - q * 4) * 3 * q;
    g.fillStyle = C.flag;
    g.beginPath();
    g.moveTo(x + 1, y - h);
    for (let i = 0; i <= 10; i++) { const q = i / 10; g.lineTo(x + 1 + fw * q, y - h + fh * 0.5 * q * q * 0.2 + wave(q)); }
    for (let i = 10; i >= 0; i--) { const q = i / 10; g.lineTo(x + 1 + fw * q, y - h + fh * (1 - q * 0.5) + wave(q)); }
    g.closePath();
    g.fill();
  }

  drawTrees(g, sec, unit) {
    for (const t of this.deco.trees) {
      const [x, y] = this.at(t.u, t.v);
      const r = t.r * unit;
      if (x < -r * 2 || x > this.W + r * 2 || y < -r * 2 || y > this.H + r * 2) continue;
      const sway = Math.sin(sec * 1.2 + t.sway) * r * 0.04;
      g.fillStyle = "rgba(5, 25, 12, 0.32)";
      g.beginPath(); g.ellipse(x + r * 0.45, y + r * 0.55, r * 1.05, r * 0.6, 0.3, 0, Math.PI * 2); g.fill();
      const lg = g.createRadialGradient(x - r * 0.35 + sway, y - r * 0.4, r * 0.1, x, y, r * 1.1);
      lg.addColorStop(0, C.leafHi); lg.addColorStop(0.55, C.leaf); lg.addColorStop(1, C.leafLo);
      g.fillStyle = lg;
      g.beginPath();
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2, cx = x + sway + Math.cos(a) * r * 0.45, cy = y + Math.sin(a) * r * 0.4;
        g.moveTo(cx + r * 0.62, cy);
        g.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
      }
      g.fill();
    }
  }

  drawBall(g, [x, y], h, unit) {
    const r = Math.max(4.5, unit * 0.011);
    const lift = h * Math.max(40, unit * 0.22);
    const sh = 1 - h * 0.5;
    g.fillStyle = `rgba(0, 0, 0, ${0.3 * sh})`;
    g.beginPath(); g.ellipse(x + 2 + h * 8, y + 2, r * sh * 1.1, r * sh * 0.55, 0, 0, Math.PI * 2); g.fill();
    const bg = g.createRadialGradient(x - r * 0.35, y - lift - r * 0.4, r * 0.1, x, y - lift, r);
    bg.addColorStop(0, "#ffffff"); bg.addColorStop(0.7, "#eef2f3"); bg.addColorStop(1, "#b9c4c8");
    g.fillStyle = bg;
    g.beginPath(); g.arc(x, y - lift, r, 0, Math.PI * 2); g.fill();
  }

  arcHeight(a, b, unit) {
    return Math.min(0.9, 0.25 + Math.hypot(b[0] - a[0], b[1] - a[1]) / unit) * Math.max(40, unit * 0.22);
  }

  // A swing drawn up to time el (Infinity = finished).
  drawSwing(g, tr, el, unit) {
    const S = this.toS({ x: 0, y: 0 }), B = this.toS(tr.B), Cc = this.toS(tr.C), R = this.toS(tr.R);
    const arc = (a, b, col, prog) => {
      if (prog <= 0) return;
      const hgt = this.arcHeight(a, b, unit);
      g.save();
      g.setLineDash([3, 6]);
      g.strokeStyle = "rgba(0, 0, 0, 0.22)";
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(...a); g.lineTo(lerp(a[0], b[0], prog), lerp(a[1], b[1], prog)); g.stroke();
      g.restore();
      g.save();
      g.shadowColor = col;
      g.shadowBlur = 12;
      g.strokeStyle = col;
      g.lineWidth = 3;
      g.lineCap = "round";
      g.beginPath();
      for (let i = 0; i <= 40; i++) {
        const q = (i / 40) * prog;
        const x = lerp(a[0], b[0], q), y = lerp(a[1], b[1], q) - Math.sin(Math.PI * q) * hgt;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
      g.restore();
    };
    const done = el === Infinity;
    arc(S, B, C.minus, done ? 1 : easeInOut(ph(el, T1)));
    arc(B, Cc, C.plus, done ? 1 : easeInOut(ph(el, T2)));
    const pr = done ? 1 : easeOut(ph(el, TR));
    if (pr > 0) {
      g.save();
      g.setLineDash([2, 5]);
      g.strokeStyle = "rgba(255, 245, 217, 0.75)";
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(...Cc); g.lineTo(lerp(Cc[0], R[0], pr), lerp(Cc[1], R[1], pr)); g.stroke();
      g.restore();
    }
    if (done && tr.a.score < 100) this.drawBall(g, R, 0, unit);
    tr.screen = { S, B, Cc, R, hB: this.arcHeight(S, B, unit), hC: this.arcHeight(B, Cc, unit) };
  }

  drawCurrent(g, now, unit) {
    const c = this.cur, el = now - c.t0, tr = c.trail, a = tr.a;
    const fire = (key, at, fn) => { if (el >= at && !c.fired.has(key)) { c.fired.add(key); fn(); } };
    const land = (pt) => { this.sfx.land(); this.puff(this.toS(pt)); };
    fire("s1", T1[0], () => { this.sfx.swing(); this.stripStep("minus"); });
    fire("l1", T1[1], () => land(tr.B));
    fire("s2", T2[0], () => { this.sfx.swing(); this.stripStep("plus"); });
    fire("l2", T2[1], () => land(tr.C));
    fire("r", TR[0], () => { this.sfx.roll(); this.stripStep("mix"); });
    fire("sink", TS[0], () => {
      if (a.score !== 100) return;
      this.sfx.cup();
      this.sunkAt = now;
      const [x, y] = this.toS({ x: this.L, y: 0 });
      if (!this.calm) this.confetti(x, y - 30);
    });
    fire("pop", POP[0], () => {
      this.stripStep("match");
      a.score === 100 ? this.sfx.win() : this.sfx.tier(Math.min(4, a.tier));
      if (this.calm) return; // title screen: no rank text over the wordmark
      const at = this.toS(tr.R);
      this.pops.push({ text: RANKS[a.tier].name, col: RANK_COL[a.tier], x: at[0], y: at[1] - 40, t0: now, big: a.score === 100 });
    });

    this.drawSwing(g, tr, el, unit);
    const b = this.ball(tr, el);
    const [x, y] = this.toS(b.pos);
    const h = b.h * Math.min(0.9, 0.25 + (b.arc * this.view.k) / unit);
    if (a.score === 100 && el >= TR[1]) {
      const q = ph(el, TS); // drop into the cup
      if (q < 1) { g.save(); g.globalAlpha = 1 - q; this.drawBall(g, [x, y + q * 4], 0, unit * (1 - q * 0.6)); g.restore(); }
    } else {
      this.drawBall(g, [x, y], h, unit);
    }
    if (el >= T_END) {
      this.trails.push(tr);
      this.cur = null;
      c.resolve();
    }
  }

  // ---------- particles, bird, clouds, light ----------

  puff([x, y]) {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2, v = 0.6 + Math.random() * 1.4;
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.5 - 0.6, g: 0.05, life: 30, r: 2 + Math.random() * 2, col: "rgba(230, 245, 200, 0.9)" });
    }
  }

  confetti(x, y) {
    for (let i = 0; i < 90; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, v = 3 + Math.random() * 7;
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 0.18, life: 100 + Math.random() * 50, w: 5 + Math.random() * 4, spin: Math.random() * 6, col: CONFETTI[i % CONFETTI.length] });
    }
  }

  drawParts(g) {
    this.parts = this.parts.filter((q) => q.life-- > 0);
    for (const q of this.parts) {
      q.x += q.vx; q.y += q.vy; q.vy += q.g; q.vx *= 0.985;
      g.globalAlpha = Math.min(1, q.life / 25);
      g.fillStyle = q.col;
      if (q.w) {
        q.spin += 0.2;
        g.save(); g.translate(q.x, q.y); g.rotate(q.spin); g.scale(Math.cos(q.spin * 1.7), 1);
        g.fillRect(-q.w / 2, -q.w / 4, q.w, q.w / 2); g.restore();
      } else {
        g.beginPath(); g.arc(q.x, q.y, q.r, 0, Math.PI * 2); g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  drawBird(g, now) {
    const b = this.bird;
    if (!b.t0 && now > b.next) { b.t0 = now; b.y = this.insets.top + 30 + Math.random() * this.H * 0.3; }
    if (!b.t0) return;
    const x = ((now - b.t0) / 1000) * 90 - 20;
    if (x > this.W + 40) { b.t0 = 0; b.next = now + 8000 + Math.random() * 10000; return; }
    const y = b.y + Math.sin(x / 60) * 8, flap = Math.sin(now / 90) * 5;
    for (const [dx, dy, s] of [[0, 0, 1], [-22, 10, 0.8]]) {
      g.strokeStyle = "rgba(16, 41, 27, 0.8)";
      g.lineWidth = 2 * s;
      g.beginPath();
      g.moveTo(x + dx - 9 * s, y + dy - flap * s);
      g.quadraticCurveTo(x + dx - 4 * s, y + dy - 2 * s, x + dx, y + dy);
      g.quadraticCurveTo(x + dx + 4 * s, y + dy - 2 * s, x + dx + 9 * s, y + dy - flap * s);
      g.stroke();
      g.fillStyle = "rgba(0, 0, 0, 0.12)";
      g.beginPath(); g.ellipse(x + dx + 40, y + dy + 70, 7 * s, 2 * s, 0, 0, Math.PI * 2); g.fill();
    }
  }

  drawClouds(g, sec) {
    for (const c of this.deco.clouds) {
      const w = this.cloud.width * c.s, h = this.cloud.height * c.s;
      const x = ((c.x * (this.W + w) + sec * c.speed) % (this.W + w)) - w;
      g.globalAlpha = 0.16;
      g.drawImage(this.cloud, x, c.y * this.H - h / 2, w, h);
    }
    g.globalAlpha = 1;
  }

  drawLight(g) {
    const sun = g.createRadialGradient(this.W * 0.15, -this.H * 0.1, 10, this.W * 0.15, -this.H * 0.1, this.W * 0.8);
    sun.addColorStop(0, "rgba(255, 240, 190, 0.22)");
    sun.addColorStop(1, "rgba(255, 240, 190, 0)");
    g.fillStyle = sun;
    g.fillRect(0, 0, this.W, this.H);
    const vig = g.createRadialGradient(this.W / 2, this.H / 2, Math.min(this.W, this.H) * 0.35, this.W / 2, this.H / 2, Math.max(this.W, this.H) * 0.75);
    vig.addColorStop(0, "rgba(5, 20, 10, 0)");
    vig.addColorStop(1, "rgba(5, 20, 10, 0.45)");
    g.fillStyle = vig;
    g.fillRect(0, 0, this.W, this.H);
  }

  // ---------- labels ----------

  tag(g, text, x, y, { bg = "rgba(16, 41, 27, 0.88)", fg = C.cream, size = 15 } = {}) {
    g.save();
    g.font = `600 ${size}px ${FONT}`;
    const w = Math.ceil(g.measureText(text).width) + 16, h = size + 10;
    x = Math.max(6, Math.min(this.W - w - 6, Math.round(x - w / 2)));
    y = Math.max(this.insets.top + 4, Math.min(this.H - this.insets.bottom - h - 4, Math.round(y - h / 2)));
    g.fillStyle = "rgba(0, 0, 0, 0.3)";
    g.beginPath(); g.roundRect(x + 2, y + 3, w, h, 4); g.fill();
    g.fillStyle = bg;
    g.beginPath(); g.roundRect(x, y, w, h, 4); g.fill();
    g.fillStyle = fg;
    g.textBaseline = "middle";
    g.fillText(text, x + 8, y + h / 2 + 1);
    g.restore();
  }

  drawLabels(g, now) {
    const p = this.p, S = this.toS({ x: 0, y: 0 }), T = this.toS({ x: this.L, y: 0 });
    const unit = this.L * this.view.k;
    this.tag(g, p.start, S[0], S[1] + 34, { bg: C.cream, fg: C.ink, size: 17 });
    this.tag(g, p.target, T[0] + 14, T[1] - Math.max(44, unit * 0.13) - 22, { bg: C.gold, fg: C.ink, size: 18 });
    const show = (tr, el) => {
      const sc = tr.screen, a = tr.a;
      if (!sc) return;
      const done = el === Infinity;
      if (this.calm) return; // title screen: just the ball, no shot labels
      if (done || ph(el, T1) > 0.35)
        this.tag(g, "− " + a.minus, (sc.S[0] + sc.B[0]) / 2, (sc.S[1] + sc.B[1]) / 2 - sc.hB - 16, { bg: C.minus, fg: "#fff" });
      if (done || ph(el, T2) > 0.35)
        this.tag(g, "+ " + a.plus, (sc.B[0] + sc.Cc[0]) / 2, (sc.B[1] + sc.Cc[1]) / 2 - sc.hC - 16, { bg: C.plus, fg: C.ink });
      if ((done || el >= TR[1]) && a.score < 100) this.tag(g, "landed on " + a.result, sc.R[0], sc.R[1] + 26, { size: 16 });
    };
    for (const tr of this.trails) show(tr, Infinity);
    if (this.cur) show(this.cur.trail, now - this.cur.t0);
  }

  drawPops(g, now) {
    this.pops = this.pops.filter((p) => now - p.t0 < 1200);
    for (const p of this.pops) {
      const e = (now - p.t0) / 1000;
      const scale = e < 0.3 ? easeOut(e / 0.3) * 1.1 : 1;
      const size = p.big ? Math.min(80, this.W / 8) : Math.min(50, this.W / 11);
      const mid = this.insets.top + (this.H - this.insets.top - this.insets.bottom) * 0.4;
      g.save();
      g.globalAlpha = 1 - clamp01((e - 0.75) / 0.4);
      g.translate(p.big ? this.W / 2 : Math.max(130, Math.min(this.W - 130, p.x)), p.big ? mid : Math.max(this.insets.top + 40, p.y - e * 26));
      g.scale(scale, scale);
      g.font = `italic 800 ${size}px ${DISPLAY}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.lineWidth = 8;
      g.lineJoin = "round";
      g.strokeStyle = C.ink;
      g.strokeText(p.text.toUpperCase(), 0, 0);
      g.shadowColor = p.col;
      g.shadowBlur = 18;
      g.fillStyle = p.col;
      g.fillText(p.text.toUpperCase(), 0, 0);
      g.restore();
    }
  }

  // ---------- the sum, number by number ----------

  renderStrip(a, animate) {
    const p = this.p, dims = this.dims;
    const cells = (vals, hits) => vals.map((v, i) => {
      const x = Math.max(-1, Math.min(1, v / 0.2));
      return `<i class="${hits?.[i] ? "hit" : ""}" style="--a:${Math.abs(x).toFixed(2)};--c:${x < 0 ? "var(--neg)" : "var(--pos)"};--i:${i}"></i>`;
    }).join("");
    const row = (cls, label, vals, hits) => `<div class="row ${cls}"><span class="lab">${label}</span>${cells(vals, hits)}</div>`;
    const pick = (vec) => dims.map((k) => vec[k]);
    let html = `<p class="cap">Behind the scenes, each word is a list of 300 numbers.
      These 16 change the most between ${p.start} and ${p.target}.</p>`;
    html += row("r-start", p.start, pick(this.s));
    if (a) {
      const { m, p: pv, raw, v } = a.vectors;
      html += row("r-minus", "− " + a.minus, pick(m).map((x) => -x));
      html += row("r-plus", "+ " + a.plus, pick(pv));
      html += row("r-mix", "= your sum", pick(raw));
      const hits = dims.map((k) => Math.abs(v[k] - this.t[k]) < 0.5 * Math.abs(this.s[k] - this.t[k]));
      html += row("r-target", p.target, pick(this.t), hits);
      html += `<p class="cap foot">Your sum moved toward ${p.target} on ${hits.filter(Boolean).length} of these 16.</p>`;
    } else {
      html += row("r-target", p.target, pick(this.t));
    }
    this.strip.innerHTML = html;
    this.strip.classList.toggle("anim", !!animate);
    this.strip.classList.remove("s-minus", "s-plus", "s-mix", "s-match");
  }

  stripStep(step) {
    this.strip.classList.add(`s-${step}`);
  }
}
