// The meaning map: each try is drawn in pen on graph paper.
// Red arrow = the word taken away, green arrow = the word added, × = where the sum lands,
// then it snaps to the nearest real word and gets a red-pen grade.
//
// Projection: x = progress along the start→target direction, y = distance off that line
// (squashed to fit). Horizontal progress toward the target is exact; the arrows are the
// real 300-number vectors seen from the side.
import { hash01 } from "./core.js";

const TAU = Math.PI * 2;
const N_DIMS = 16;
const Y_SQUASH = 0.5;
const INK = { blue: "#1f3a9e", red: "#d22f2f", green: "#178048", pencil: "#6b7280", paper: "#fcfdfe", hi: "rgba(255, 226, 61, 0.65)" };
const FONT = '"Shantell Sans", "Comic Sans MS", system-ui, sans-serif';
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const T_MINUS = [150, 950], T_PLUS = [950, 1750], T_SNAP = [1750, 2250], T_GRADE = [2250, 2800], T_END = 2900;

function rng(seed) {
  let s = Math.floor(seed * 2 ** 31) || 1;
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909)) >>> 0) / 2 ** 32;
}

export class WordMap {
  constructor(stage, { engine, sfx }) {
    this.engine = engine;
    this.sfx = sfx;
    stage.insertAdjacentHTML("beforeend", `<canvas class="map" aria-label="Map of your tries"></canvas><div class="sum-strip" id="strip"></div>`);
    this.cv = stage.querySelector("canvas");
    this.g = this.cv.getContext("2d");
    this.strip = stage.querySelector("#strip");
    this.trails = [];
    this.cur = null;
    this.view = null;
    this.sparks = [];
    new ResizeObserver(() => this.resize()).observe(this.cv);
    this.resize();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = this.cv.clientWidth;
    this.H = this.cv.clientHeight;
    this.cv.width = this.W * dpr;
    this.cv.height = this.H * dpr;
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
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
    this.view = null;
    this.sparks = [];
    this.renderStrip(null, false);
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
      a, i, seed: hash01(a.minus + "/" + a.plus),
      B: f(this.proj(s.map((x, k) => x - m[k]))),
      Ctip: f(this.proj(raw)),
      R: f(this.proj(this.engine.vec(a.result))),
    };
  }

  restore(list) {
    this.trails = list.map((a, i) => this.makeTrail(a, i));
    this.cur = null;
    this.renderStrip(list.at(-1) || null, false);
  }

  play(a, i) {
    return new Promise((resolve) => {
      const cur = { trail: this.makeTrail(a, i), t0: performance.now(), fired: new Set(), resolve };
      this.cur = cur;
      this.renderStrip(a, true);
      // If animation frames are paused (background tab), still finish the try on time.
      setTimeout(() => {
        if (this.cur !== cur) return;
        this.stripStep("minus"); this.stripStep("plus"); this.stripStep("mix"); this.stripStep("match");
        this.trails.push(cur.trail);
        this.cur = null;
        resolve();
      }, T_END + 600);
    });
  }

  // ---------- camera ----------

  fit() {
    const pts = [{ x: 0, y: 0 }, { x: this.L, y: 0 }];
    for (const t of this.cur ? [...this.trails, this.cur.trail] : this.trails) pts.push(t.B, t.Ctip, t.R);
    let minX = Math.min(...pts.map((p) => p.x)) - 0.22, maxX = Math.max(...pts.map((p) => p.x)) + 0.22;
    let minY = Math.min(...pts.map((p) => p.y)) - 0.2, maxY = Math.max(...pts.map((p) => p.y)) + 0.2;
    if (maxY - minY < 0.9) { const c = (maxY + minY) / 2; minY = c - 0.45; maxY = c + 0.45; }
    const k = Math.min((this.W - 60) / (maxX - minX), (this.H - 50) / (maxY - minY));
    return { k, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }

  toS(p) {
    const v = this.view;
    return [this.W / 2 + (p.x - v.cx) * v.k, this.H / 2 - (p.y - v.cy) * v.k];
  }

  // ---------- pen primitives ----------

  // A slightly wobbly pen stroke from a to b, drawn up to `prog` (0..1).
  stroke(a, b, color, prog, seed, width = 2.6) {
    const g = this.g, r = rng(seed);
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len, bend = (r() - 0.5) * Math.min(18, len * 0.08);
    const c = [(a[0] + b[0]) / 2 + nx * bend, (a[1] + b[1]) / 2 + ny * bend];
    const at = (t) => [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]];
    g.save();
    g.strokeStyle = color;
    g.lineCap = "round";
    g.lineJoin = "round";
    for (let pass = 0; pass < 2; pass++) {
      g.lineWidth = pass ? width * 0.45 : width;
      g.globalAlpha *= pass ? 0.55 : 1;
      g.beginPath();
      const off = pass ? (r() - 0.5) * 1.6 : 0;
      for (let s = 0; s <= 28; s++) {
        const t = (s / 28) * prog, [x, y] = at(t);
        s ? g.lineTo(x + off, y + off) : g.moveTo(x + off, y + off);
      }
      g.stroke();
    }
    g.restore();
    return at(prog);
  }

  head(tip, from, color, seed) {
    const ang = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
    for (const side of [-1, 1]) {
      const a2 = ang + Math.PI + side * 0.5;
      this.stroke(tip, [tip[0] + Math.cos(a2) * 15, tip[1] + Math.sin(a2) * 15], color, 1, seed + side * 0.13, 2.6);
    }
  }

  ring(c, r, color, seed, width = 1.3, prog = 1) {
    const g = this.g, rnd = rng(seed);
    g.save();
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    const start = rnd() * TAU, wob = 0.04;
    for (let s = 0; s <= 60 * prog; s++) {
      const a = start + (s / 60) * TAU * 1.04;
      const rr = r * (1 + wob * Math.sin(a * 3 + seed * 9));
      const x = c[0] + Math.cos(a) * rr, y = c[1] + Math.sin(a) * rr * 0.92;
      s ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
    g.restore();
  }

  write(text, x, y, color, size = 17, weight = 600, align = "center") {
    const g = this.g;
    g.save();
    g.font = `${weight} ${size}px ${FONT}`;
    g.textAlign = align;
    g.textBaseline = "middle";
    const w = g.measureText(text).width;
    x = Math.max(w / 2 + 6, Math.min(this.W - w / 2 - 6, x));
    y = Math.max(size, Math.min(this.H - size, y));
    g.lineWidth = 6;
    g.strokeStyle = INK.paper;
    g.lineJoin = "round";
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
    g.restore();
    return [x, y, w];
  }

  // Write a label next to the middle of an arrow, on one side of it (side -1 = left/up, 1 = right).
  beside(text, a, b, color, side) {
    const g = this.g;
    g.font = `600 16px ${FONT}`;
    const w = g.measureText(text).width;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (Math.abs(dy) > Math.abs(dx)) this.write(text, mx + side * (w / 2 + 14), my, color, 16);
    else this.write(text, mx, my + side * 18, color, 16);
  }

  grade(score, x, y, prog = 1, small = false) {
    const [gx, gy, w] = this.write(String(score), x, y, INK.red, small ? 15 : 22, 800);
    if (prog > 0) this.ring([gx, gy], Math.max(w, 18) * 0.75 + (small ? 4 : 8), INK.red, score / 97 + 0.3, small ? 1.4 : 2, prog);
  }

  // ---------- drawing ----------

  frame(now) {
    requestAnimationFrame(this.frame);
    if (!this.p || !this.W) return;
    const g = this.g, tv = this.fit();
    this.view = this.view ? { k: lerp(this.view.k, tv.k, 0.14), cx: lerp(this.view.cx, tv.cx, 0.14), cy: lerp(this.view.cy, tv.cy, 0.14) } : tv;
    g.clearRect(0, 0, this.W, this.H);

    const S = this.toS({ x: 0, y: 0 }), T = this.toS({ x: this.L, y: 0 });
    const won = [...this.trails, this.cur?.trail].some((t) => t && t.a.score === 100 && (t !== this.cur?.trail || now - this.cur.t0 > T_GRADE[0]));

    // target: highlighter swipe and compass rings
    g.save();
    g.fillStyle = INK.hi;
    g.beginPath();
    g.ellipse(T[0], T[1] - 26, 12 + this.p.target.length * 6, 15, -0.04, 0, TAU);
    g.fill();
    g.restore();
    for (let r = 1; r <= 3; r++) this.ring(T, r * 16, "rgba(107,114,128,0.55)", r * 0.21 + 0.1, 1.1);
    g.fillStyle = INK.blue;
    g.beginPath(); g.arc(T[0], T[1], 4, 0, TAU); g.fill();
    this.write(this.p.target, T[0], T[1] - 26, INK.blue, 19, 700);
    if (won) {
      this.ring([T[0], T[1] - 26], 22 + this.p.target.length * 6, INK.red, 0.77, 2.2);
      this.ring([T[0], T[1] - 26], 26 + this.p.target.length * 6, INK.red, 0.31, 1.6);
    }

    // the straight route, in pencil
    g.save();
    g.setLineDash([2, 7]);
    g.strokeStyle = "rgba(107,114,128,0.6)";
    g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(...S); g.lineTo(...T); g.stroke();
    g.restore();

    // earlier tries, faded
    this.trails.forEach((tr, idx) => {
      const latest = idx === this.trails.length - 1 && !this.cur;
      g.globalAlpha = latest ? 1 : 0.3;
      this.drawTrail(tr, {}, latest);
      g.globalAlpha = 1;
    });
    if (this.cur) this.drawCurrent(now);

    // start word
    g.fillStyle = INK.blue;
    g.beginPath(); g.arc(S[0], S[1], 5, 0, TAU); g.fill();
    this.write(this.p.start, S[0], S[1] + 22, INK.blue, 19, 700);

    this.drawSparks();
  }

  drawTrail(tr, parts, full) {
    const S = this.toS({ x: 0, y: 0 }), B = this.toS(tr.B), Ct = this.toS(tr.Ctip), R = this.toS(tr.R), T = this.toS({ x: this.L, y: 0 });
    const pm = parts.minus ?? 1, pp = parts.plus ?? 1, ps = parts.snap ?? 1, pg = parts.grade ?? 1;
    const a = tr.a, g = this.g;
    if (pm > 0) {
      const e = this.stroke(S, B, INK.red, pm, tr.seed);
      if (pm >= 1) this.head(B, S, INK.red, tr.seed + 0.1);
      if (full && pm > 0.4) this.beside("− " + a.minus, S, e, INK.red, -1);
    }
    if (pp > 0) {
      const e = this.stroke(B, Ct, INK.green, pp, tr.seed + 0.37);
      if (pp >= 1) this.head(Ct, B, INK.green, tr.seed + 0.5);
      if (full && pp > 0.4) this.beside("+ " + a.plus, B, e, INK.green, 1);
    }
    if (ps > 0) {
      const q = easeOut(ps), P = [lerp(Ct[0], R[0], q), lerp(Ct[1], R[1], q)];
      g.save();
      g.setLineDash([2, 5]);
      g.strokeStyle = INK.pencil;
      g.lineWidth = 1.3;
      g.beginPath(); g.moveTo(...Ct); g.lineTo(...P); g.stroke();
      g.restore();
      // × marks where it lands
      const z = 6;
      this.stroke([P[0] - z, P[1] - z], [P[0] + z, P[1] + z], INK.blue, 1, tr.seed + 0.7, 2.4);
      this.stroke([P[0] + z, P[1] - z], [P[0] - z, P[1] + z], INK.blue, 1, tr.seed + 0.8, 2.4);
    }
    if (pg > 0 && a.score < 100) {
      g.save();
      g.setLineDash([1, 6]);
      g.strokeStyle = "rgba(107,114,128,0.7)";
      g.lineWidth = 1.2;
      g.globalAlpha *= pg;
      g.beginPath(); g.moveTo(...R); g.lineTo(lerp(R[0], T[0], pg), lerp(R[1], T[1], pg)); g.stroke();
      g.restore();
    }
    if (pg > 0 && a.score < 100) {
      // result word to the right of the ×, then the grade
      g.font = `600 ${full ? 17 : 14}px ${FONT}`;
      const w = g.measureText(a.result).width;
      const [wx, wy] = this.write(a.result, R[0] + 14 + w / 2, R[1], INK.blue, full ? 17 : 14, 600);
      this.grade(Math.round(a.score * clamp01(pg * 1.25)), wx + w / 2 + (full ? 30 : 20), wy, full ? pg : 0, !full);
    }
  }

  drawCurrent(now) {
    const c = this.cur, el = now - c.t0, tr = c.trail, a = tr.a;
    const ph = (r) => clamp01((el - r[0]) / (r[1] - r[0]));
    const fire = (key, at, fn) => { if (el >= at && !c.fired.has(key)) { c.fired.add(key); fn(); } };
    fire("m", T_MINUS[0], () => { this.sfx.scratch(); this.stripStep("minus"); });
    fire("p", T_PLUS[0], () => { this.sfx.scratch(); this.stripStep("plus"); });
    fire("s", T_SNAP[0], () => { this.sfx.snap(); this.stripStep("mix"); });
    fire("g", T_GRADE[0], () => {
      this.stripStep("match");
      if (a.score === 100) {
        this.sfx.win();
        const T = this.toS({ x: this.L, y: 0 });
        this.doodle(T[0], T[1] - 26);
      } else this.sfx.tier(a.tier);
    });
    this.drawTrail(tr, { minus: easeInOut(ph(T_MINUS)), plus: easeInOut(ph(T_PLUS)), snap: ph(T_SNAP), grade: easeOut(ph(T_GRADE)) }, true);
    if (el >= T_END) {
      this.trails.push(tr);
      this.cur = null;
      c.resolve();
    }
  }

  // Little pen stars around the target when it's solved.
  doodle(x, y) {
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + Math.random() * 0.3;
      this.sparks.push({ x, y, a, d: 40 + Math.random() * 30, t0: performance.now(), col: i % 3 ? INK.red : INK.blue });
    }
  }

  drawSparks() {
    const now = performance.now();
    this.sparks = this.sparks.filter((s) => now - s.t0 < 1400);
    for (const s of this.sparks) {
      const k = easeOut(clamp01((now - s.t0) / 500));
      const fade = 1 - clamp01((now - s.t0 - 900) / 500);
      const x = s.x + Math.cos(s.a) * s.d * k, y = s.y + Math.sin(s.a) * s.d * 0.8 * k;
      this.g.globalAlpha = fade;
      for (let j = 0; j < 4; j++) {
        const b = (j / 4) * Math.PI;
        this.stroke([x - Math.cos(b) * 5, y - Math.sin(b) * 5], [x + Math.cos(b) * 5, y + Math.sin(b) * 5], s.col, 1, s.a + j, 1.6);
      }
      this.g.globalAlpha = 1;
    }
  }

  // ---------- the sum, number by number ----------

  renderStrip(a, animate) {
    const p = this.p, dims = this.dims;
    const cells = (vals, hits) => vals.map((v, i) => {
      const x = Math.max(-1, Math.min(1, v / 0.2));
      return `<i class="${hits?.[i] ? "hit" : ""}" style="--a:${Math.abs(x).toFixed(2)};--c:${x < 0 ? "var(--blue)" : "var(--red)"};--i:${i}"></i>`;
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
