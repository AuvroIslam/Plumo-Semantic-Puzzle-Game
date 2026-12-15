// Version 1: "Vector Arrows" — the real vector maths, drawn as arrows on a meaning map,
// plus a strip of the actual numbers being added and subtracted.
//
// Map projection: x = progress along the start→target direction, y = distance off that line
// (squashed by Y_SQUASH so the picture fits). Horizontal progress toward the target is exact;
// the arrows are the real 300-D vectors seen from the side, not decoration.

const TAU = Math.PI * 2;
const N_DIMS = 16;
const Y_SQUASH = 0.5;
const U = (w) => w.toUpperCase();
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const lerp = (a, b, t) => a + (b - a) * t;
const TIER_COL = ["#ff5a6e", "#ff9f45", "#ffd447", "#57e389", "#49d6ff"];
const C = { start: "#a98bff", target: "#ffd447", minus: "#ff5a6e", plus: "#3ee08f", ink: "#f4f5ff", muted: "#7f88c4" };

// Timeline of one attempt (ms)
const T_MINUS = [200, 1000], T_PLUS = [1000, 1800], T_SNAP = [1800, 2350], T_SCORE = [2350, 3000], T_END = 3100;

class VectorTheme {
  id = "vector";
  goLabel = "GO ➜";
  goalArrow = "⟶";
  otherHref = "lab.html";
  otherLabel = "⚗️";
  loadingText = "Loading 60,000 words of meaning…";
  tierNames = ["Way off", "Getting warmer", "Close", "So close!", "Bullseye!"];
  winTitle = "Bullseye! 🎯";
  boardName = "map";

  mount(stage, ctx) {
    this.engine = ctx.engine;
    this.sfx = ctx.sfx;
    stage.innerHTML = `<canvas class="vmap" aria-label="Meaning map"></canvas>
      <div class="dna" id="dna"></div>`;
    this.cv = stage.querySelector("canvas");
    this.g = this.cv.getContext("2d");
    this.dna = stage.querySelector("#dna");
    this.stars = Array.from({ length: 80 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.3 + 0.3, p: Math.random() * TAU }));
    this.particles = [];
    this.trails = [];
    this.cur = null;
    this.view = null;
    this.flash = null;
    new ResizeObserver(() => this.resize()).observe(this.cv);
    this.resize();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.cv.clientWidth, h = this.cv.clientHeight;
    this.cv.width = w * dpr;
    this.cv.height = h * dpr;
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.W = w;
    this.H = h;
  }

  setPuzzle(p) {
    this.p = p;
    const e = this.engine;
    this.s = e.vec(p.start);
    this.t = e.vec(p.target);
    const diff = this.t.map((x, k) => x - this.s[k]);
    this.L = Math.hypot(...diff);
    this.d = diff.map((x) => x / this.L);
    this.trails = [];
    this.cur = null;
    this.view = null;
    this.particles = [];
    // The 16 dimensions that change most between start and target.
    this.dims = [...diff.keys()].sort((a, b) => Math.abs(diff[b]) - Math.abs(diff[a])).slice(0, N_DIMS);
    this.renderDNA(null, false);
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
    const sm = s.map((x, k) => x - m[k]);
    const sign = i % 2 ? -1 : 1;
    const f = (pt) => ({ x: pt.x, y: pt.y * sign });
    return { a, i, B: f(this.proj(sm)), Ctip: f(this.proj(raw)), R: f(this.proj(this.engine.vec(a.result))) };
  }

  restore(list) {
    this.trails = list.map((a, i) => this.makeTrail(a, i));
    this.cur = null;
    this.renderDNA(list.at(-1) || null, false);
  }

  reject() {
    this.cv.classList.remove("shake");
    void this.cv.offsetWidth;
    this.cv.classList.add("shake");
  }

  play(a, i) {
    return new Promise((resolve) => {
      const trail = this.makeTrail(a, i);
      this.cur = { trail, t0: performance.now(), fired: new Set(), resolve };
      this.renderDNA(a, true);
    });
  }

  // ---------- camera ----------

  targetView() {
    const pts = [{ x: 0, y: 0 }, { x: this.L, y: 0 }];
    const all = this.cur ? [...this.trails, this.cur.trail] : this.trails;
    for (const t of all) pts.push(t.B, t.Ctip, t.R);
    let minX = Math.min(...pts.map((p) => p.x)), maxX = Math.max(...pts.map((p) => p.x));
    let minY = Math.min(...pts.map((p) => p.y)), maxY = Math.max(...pts.map((p) => p.y));
    const padX = 0.25, padY = 0.22;
    minX -= padX; maxX += padX; minY -= padY; maxY += padY;
    if (maxY - minY < 0.9) { const c = (maxY + minY) / 2; minY = c - 0.45; maxY = c + 0.45; }
    const k = Math.min((this.W - 40) / (maxX - minX), (this.H - 30) / (maxY - minY));
    return { k, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }

  toS(p) {
    const v = this.view;
    return [this.W / 2 + (p.x - v.cx) * v.k, this.H / 2 - (p.y - v.cy) * v.k];
  }

  // ---------- drawing ----------

  frame(now) {
    requestAnimationFrame(this.frame);
    if (!this.p || !this.W) return;
    const g = this.g;
    const tv = this.targetView();
    this.view = this.view
      ? { k: lerp(this.view.k, tv.k, 0.14), cx: lerp(this.view.cx, tv.cx, 0.14), cy: lerp(this.view.cy, tv.cy, 0.14) }
      : tv;

    // background
    const bg = g.createRadialGradient(this.W / 2, this.H / 2, 20, this.W / 2, this.H / 2, this.W * 0.8);
    bg.addColorStop(0, "#1c2560");
    bg.addColorStop(1, "#0b1030");
    g.fillStyle = bg;
    g.fillRect(0, 0, this.W, this.H);
    g.strokeStyle = "rgba(140,160,255,0.07)";
    g.lineWidth = 1;
    const step = 32;
    for (let x = (this.W / 2) % step; x < this.W; x += step) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, this.H); g.stroke(); }
    for (let y = (this.H / 2) % step; y < this.H; y += step) { g.beginPath(); g.moveTo(0, y); g.lineTo(this.W, y); g.stroke(); }
    for (const s of this.stars) {
      g.globalAlpha = 0.35 + 0.35 * Math.sin(now / 700 + s.p);
      g.fillStyle = "#cfd6ff";
      g.beginPath(); g.arc(s.x * this.W, s.y * this.H, s.r, 0, TAU); g.fill();
    }
    g.globalAlpha = 1;

    const S = this.toS({ x: 0, y: 0 }), T = this.toS({ x: this.L, y: 0 });

    // the straight road start → target
    g.setLineDash([4, 8]);
    g.strokeStyle = "rgba(255,255,255,0.18)";
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(...S); g.lineTo(...T); g.stroke();
    g.setLineDash([]);

    // target bullseye
    const fl = this.flash && now - this.flash.t < 900 ? this.flash : null;
    for (let r = 3; r >= 1; r--) {
      const pulse = 1 + 0.05 * Math.sin(now / 400 + r);
      g.beginPath();
      g.arc(T[0], T[1], r * 15 * pulse + (fl ? (1 - (now - fl.t) / 900) * 12 * r : 0), 0, TAU);
      g.strokeStyle = fl ? fl.col : `rgba(255,212,71,${0.25 + r * 0.1})`;
      g.lineWidth = 2;
      g.stroke();
    }
    this.dot(T, 9, C.target, 18);

    // finished attempts (faded)
    this.trails.forEach((tr, idx) => this.drawTrail(tr, 1, idx === this.trails.length - 1 && !this.cur ? 0.85 : 0.32));

    // current attempt
    if (this.cur) this.drawCurrent(now);

    // start + labels on top
    this.dot(S, 10, C.start, 16);
    this.label(U(this.p.start), S[0], S[1] + 24, C.start, "#141a3a");
    this.label("🎯 " + U(this.p.target), T[0], T[1] - 66, "#1b1b1b", C.target);

    this.drawParticles();
  }

  drawTrail(tr, prog, alpha, parts = {}) {
    const g = this.g;
    const S = this.toS({ x: 0, y: 0 }), B = this.toS(tr.B), Ct = this.toS(tr.Ctip), R = this.toS(tr.R);
    const T = this.toS({ x: this.L, y: 0 });
    g.globalAlpha = alpha;
    const pm = parts.minus ?? 1, pp = parts.plus ?? 1, ps = parts.snap ?? 1, pd = parts.score ?? 1;
    if (pm > 0) {
      const e = [lerp(S[0], B[0], pm), lerp(S[1], B[1], pm)];
      this.arrow(S, e, C.minus, pm);
      if (pm > 0.3 && alpha > 0.5) this.label("− " + U(tr.a.minus), (S[0] + e[0]) / 2, (S[1] + e[1]) / 2 - 14, "#fff", C.minus, pm);
    }
    if (pp > 0) {
      const e = [lerp(B[0], Ct[0], pp), lerp(B[1], Ct[1], pp)];
      this.arrow(B, e, C.plus, pp);
      if (pp > 0.3 && alpha > 0.5) this.label("+ " + U(tr.a.plus), (B[0] + e[0]) / 2, (B[1] + e[1]) / 2 - 14, "#0d2b1c", C.plus, pp);
    }
    if (ps > 0) {
      // snap from the raw tip to the nearest real word
      const q = easeOut(ps);
      const P = [lerp(Ct[0], R[0], q), lerp(Ct[1], R[1], q)];
      g.setLineDash([3, 5]);
      g.strokeStyle = "rgba(255,255,255,0.5)";
      g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(...Ct); g.lineTo(...P); g.stroke();
      g.setLineDash([]);
      this.dot(P, 6 + 3 * q, TIER_COL[tr.a.tier], 14 * q);
    }
    if (pd > 0) {
      g.setLineDash([6, 6]);
      g.strokeStyle = TIER_COL[tr.a.tier];
      g.globalAlpha = alpha * pd * 0.8;
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(...R); g.lineTo(lerp(R[0], T[0], pd), lerp(R[1], T[1], pd)); g.stroke();
      g.setLineDash([]);
      g.globalAlpha = alpha;
      const sc = Math.round(tr.a.score * clamp01(pd * 1.2));
      const above = R[1] < T[1] ? -1 : 1;
      const txt = alpha > 0.5 ? `${U(tr.a.result)} · ${sc}%` : `${sc}%`;
      this.label(txt, R[0], R[1] + above * 22, "#111", TIER_COL[tr.a.tier], 1, true);
    }
    g.globalAlpha = 1;
  }

  drawCurrent(now) {
    const c = this.cur, el = now - c.t0;
    const ph = (r) => clamp01((el - r[0]) / (r[1] - r[0]));
    const fire = (key, at, fn) => { if (el >= at && !c.fired.has(key)) { c.fired.add(key); fn(); } };
    const tr = c.trail, a = tr.a;
    fire("m", T_MINUS[0], () => { this.sfx.minus(); this.dnaStep("minus"); });
    fire("p", T_PLUS[0], () => { this.sfx.plus(); this.dnaStep("plus"); });
    fire("s", T_SNAP[0], () => { this.sfx.snap(); this.dnaStep("mix"); });
    fire("r", T_SCORE[0], () => {
      const R = this.toS(tr.R);
      this.burst(R, TIER_COL[a.tier], a.score === 100 ? 70 : 18 + a.tier * 6);
      this.flash = { t: now, col: TIER_COL[a.tier] };
      if (a.score === 100) { this.sfx.win(); this.burst(this.toS({ x: this.L, y: 0 }), "#ffd447", 60); }
      else this.sfx.tier(a.tier);
      this.dnaStep("match");
    });
    this.drawTrail(tr, 1, 1, {
      minus: easeInOut(ph(T_MINUS)),
      plus: easeInOut(ph(T_PLUS)),
      snap: ph(T_SNAP),
      score: easeOut(ph(T_SCORE)),
    });
    if (el >= T_END) {
      this.trails.push(tr);
      this.cur = null;
      c.resolve();
    }
  }

  arrow(a, b, col, prog) {
    const g = this.g;
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (len < 2) return;
    g.save();
    g.shadowColor = col;
    g.shadowBlur = 12;
    g.strokeStyle = col;
    g.fillStyle = col;
    g.lineWidth = 4;
    g.lineCap = "round";
    g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
    const ang = Math.atan2(dy, dx), h = Math.min(16, len * 0.5);
    g.beginPath();
    g.moveTo(b[0] + Math.cos(ang) * 3, b[1] + Math.sin(ang) * 3);
    g.lineTo(b[0] - Math.cos(ang - 0.45) * h, b[1] - Math.sin(ang - 0.45) * h);
    g.lineTo(b[0] - Math.cos(ang + 0.45) * h, b[1] - Math.sin(ang + 0.45) * h);
    g.closePath();
    g.fill();
    g.restore();
  }

  dot(p, r, col, glow = 0) {
    const g = this.g;
    g.save();
    g.shadowColor = col;
    g.shadowBlur = glow;
    g.fillStyle = col;
    g.beginPath(); g.arc(p[0], p[1], r, 0, TAU); g.fill();
    g.restore();
  }

  label(text, x, y, fg, bg, alpha = 1, bold = false) {
    const g = this.g;
    g.save();
    g.globalAlpha *= alpha;
    g.font = `${bold ? 700 : 600} 13px Fredoka, Nunito, "Segoe UI", sans-serif`;
    const w = g.measureText(text).width + 16;
    x = Math.max(w / 2 + 4, Math.min(this.W - w / 2 - 4, x));
    y = Math.max(14, Math.min(this.H - 14, y));
    g.fillStyle = bg;
    g.beginPath();
    g.roundRect(x - w / 2, y - 11, w, 22, 11);
    g.fill();
    g.fillStyle = fg;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, x, y + 1);
    g.restore();
  }

  burst(p, col, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, sp = 1 + Math.random() * 4;
      this.particles.push({ x: p[0], y: p[1], vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, col, r: 1.5 + Math.random() * 2.5 });
    }
  }

  drawParticles() {
    const g = this.g;
    this.particles = this.particles.filter((q) => q.life > 0);
    for (const q of this.particles) {
      q.x += q.vx; q.y += q.vy; q.vx *= 0.96; q.vy = q.vy * 0.96 + 0.04; q.life -= 0.018;
      g.globalAlpha = Math.max(0, q.life);
      g.fillStyle = q.col;
      g.beginPath(); g.arc(q.x, q.y, q.r, 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
  }

  // ---------- the number strip ----------

  renderDNA(a, animate) {
    const p = this.p, dims = this.dims;
    const row = (cls, label, vals, extra = "") =>
      `<div class="dna-row ${cls}" ${extra}><span class="dna-lab">${label}</span>${vals
        .map((v, i) => `<i style="--v:${Math.max(-1, Math.min(1, v / 0.2)).toFixed(3)};--i:${i}" title="${v.toFixed(3)}"></i>`)
        .join("")}</div>`;
    const pick = (vec) => dims.map((k) => vec[k]);
    let html = `<div class="dna-head">Every word is secretly a list of <b>300 numbers</b>. Here are the ${N_DIMS} that change most from
      <b class="cs">${U(p.start)}</b> to <b class="ct">${U(p.target)}</b>.</div>`;
    html += row("r-start", U(p.start), pick(this.s));
    if (a) {
      const { m, p: pv, raw, v } = a.vectors;
      html += row("r-minus", "− " + U(a.minus), pick(m).map((x) => -x));
      html += row("r-plus", "+ " + U(a.plus), pick(pv));
      html += row("r-mix", "= mix", pick(raw));
      // a column "matches" if the mix moved at least halfway from start toward target there
      const hits = dims.map((k) => Math.abs(v[k] - this.t[k]) < 0.5 * Math.abs(this.s[k] - this.t[k]));
      html += `<div class="dna-row r-target">${`<span class="dna-lab">🎯 ${U(p.target)}</span>`}${dims
        .map((k, i) => `<i class="${hits[i] ? "hit" : ""}" style="--v:${Math.max(-1, Math.min(1, this.t[k] / 0.2)).toFixed(3)};--i:${i}"></i>`)
        .join("")}</div>`;
      html += `<div class="dna-foot">Your mix moved toward ${U(p.target)} on <b>${hits.filter(Boolean).length}/${N_DIMS}</b> of these numbers.</div>`;
    } else {
      html += `<div class="dna-row r-target"><span class="dna-lab">🎯 ${U(p.target)}</span>${pick(this.t)
        .map((v, i) => `<i style="--v:${Math.max(-1, Math.min(1, v / 0.2)).toFixed(3)};--i:${i}"></i>`).join("")}</div>`;
      html += `<div class="dna-foot muted">Your minus and plus words get subtracted and added here, number by number.</div>`;
    }
    this.dna.innerHTML = html;
    this.dna.classList.toggle("anim", !!animate);
    this.dna.classList.remove("s-minus", "s-plus", "s-mix", "s-match");
  }

  dnaStep(step) {
    this.dna.classList.add(`s-${step}`);
  }
}

export const theme = new VectorTheme();
