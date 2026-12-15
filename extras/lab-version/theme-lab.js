// Version 2: "Potion Lab" — boil a meaning off, pour a meaning in, and watch the brew change colour.
// The brew's colour IS the score: the closer you get, the more it matches the target vial.
import { hash01 } from "./core.js";

const U = (w) => w.toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NS = "http://www.w3.org/2000/svg";
const LEVEL = { base: 0, low: 18, high: -14 };
const BOTTLE_REST = [548, 196], BOTTLE_POUR = [334, 58];

// Tween an SVG transform attribute (CSS transforms fight with SVG attributes, so we do it by hand).
function tween(ms, fn, ease = (t) => 1 - Math.pow(1 - t, 3)) {
  return new Promise((done) => {
    const t0 = performance.now();
    // setTimeout, not requestAnimationFrame: keeps going even if frames are throttled.
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      fn(ease(k));
      if (k < 1) setTimeout(step, 16);
      else done();
    };
    step();
  });
}
const backOut = (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);

function hues(p) {
  const hs = Math.round(hash01(p.start) * 360);
  const ht = Math.round((hs + 140 + hash01(p.target) * 80) % 360);
  return { hs, ht };
}
function lerpHue(a, b, t) {
  const d = ((b - a + 540) % 360) - 180;
  return (a + d * t + 360) % 360;
}
export function brewColor(p, score) {
  const { hs, ht } = hues(p), t = score / 100;
  return `hsl(${lerpHue(hs, ht, t).toFixed(0)} ${(22 + 63 * t).toFixed(0)}% ${(40 + 15 * t).toFixed(0)}%)`;
}
const startColor = (p) => `hsl(${hues(p).hs} 70% 55%)`;
const targetColor = (p) => `hsl(${hues(p).ht} 85% 55%)`;
const wordColor = (w) => `hsl(${Math.round(hash01(w + "!") * 360)} 75% 58%)`;

const SCENE = `
<svg viewBox="0 0 640 360" class="lab-svg" role="img" aria-label="Potion lab">
  <defs>
    <clipPath id="flaskClip"><path d="M298,62 L298,150 L208,312 Q200,328 220,328 L420,328 Q440,328 432,312 L342,150 L342,62 Z"/></clipPath>
    <linearGradient id="glass" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".25" stop-color="#fff" stop-opacity=".08"/><stop offset="1" stop-color="#fff" stop-opacity=".18"/></linearGradient>
    <radialGradient id="glow"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  </defs>

  <!-- shelf + target vial -->
  <rect x="470" y="112" width="160" height="10" rx="4" class="wood"/>
  <g id="target-vial" transform="translate(548 22)">
    <rect x="-6" y="-4" width="40" height="10" rx="3" class="cork"/>
    <path d="M0,6 L0,74 Q0,90 14,90 Q28,90 28,74 L28,6 Z" class="tube-glass"/>
    <path id="tv-liquid" d="M2,30 L2,74 Q2,88 14,88 Q26,88 26,74 L26,30 Z"/>
    <text x="14" y="-12" class="vial-label" text-anchor="middle" id="tv-text"></text>
  </g>

  <!-- purity meter -->
  <g id="meter" transform="translate(34 62)">
    <text x="12" y="-12" text-anchor="middle" class="meter-cap">PURITY</text>
    <rect x="0" y="0" width="24" height="230" rx="12" class="meter-bg"/>
    <rect id="meter-fill" x="3" y="227" width="18" height="0" rx="9"/>
    <text id="meter-txt" x="12" y="252" text-anchor="middle" class="meter-txt">0%</text>
  </g>

  <!-- test-tube rack: one tube per try -->
  <g id="rack" transform="translate(84 268)">
    <rect x="-8" y="30" width="136" height="12" rx="4" class="wood"/>
    ${[0, 1, 2, 3, 4].map((i) => `
      <g transform="translate(${i * 26} 0)" class="rack-tube" id="rt-${i}">
        <path d="M0,0 L0,36 Q0,46 9,46 Q18,46 18,36 L18,0 Z" class="tube-glass"/>
        <path class="rt-liquid" d="M2,14 L2,36 Q2,44 9,44 Q16,44 16,36 L16,14 Z"/>
        <text x="9" y="-6" text-anchor="middle" class="rt-txt"></text>
      </g>`).join("")}
  </g>

  <!-- table -->
  <rect x="0" y="344" width="640" height="16" class="table"/>

  <!-- burner -->
  <g id="burner" transform="translate(320 344)">
    <g id="flame"><path d="M-14,-6 Q-8,-34 0,-40 Q8,-34 14,-6 Z" class="flame-o"/><path d="M-7,-6 Q-3,-24 0,-28 Q3,-24 7,-6 Z" class="flame-i"/></g>
    <rect x="-22" y="-8" width="44" height="10" rx="3" class="burner"/>
  </g>

  <!-- flask -->
  <g id="flask">
    <circle id="flask-glow" cx="320" cy="250" r="150" fill="url(#glow)" opacity="0"/>
    <g clip-path="url(#flaskClip)">
      <rect x="180" y="40" width="280" height="300" class="flask-back"/>
      <g id="liquid">
        <path id="liq" d="M120,212 q20,-8 40,0 t40,0 t40,0 t40,0 t40,0 t40,0 t40,0 t40,0 t40,0 t40,0 V360 H120 Z"/>
        <circle id="swirl" cx="320" cy="270" r="0"/>
        <g id="bubbles">${Array.from({ length: 14 }, (_, i) =>
          `<circle cx="${220 + ((i * 53) % 200)}" cy="${300 + (i % 4) * 6}" r="${3 + (i % 3) * 2}" style="--d:${(i % 7) * 0.13}s"/>`).join("")}</g>
      </g>
    </g>
    <path d="M298,62 L298,150 L208,312 Q200,328 220,328 L420,328 Q440,328 432,312 L342,150 L342,62 Z" class="flask-glass"/>
    <rect x="290" y="52" width="60" height="12" rx="5" class="flask-rim"/>
    <g id="sticker" transform="translate(320 272)">
      <rect x="-62" y="-18" width="124" height="36" rx="10" class="sticker"/>
      <text id="sticker-txt" y="6" text-anchor="middle" class="sticker-txt"></text>
    </g>
  </g>

  <!-- vapour (minus word boiling off) -->
  <g id="vapor" opacity="0">
    <path d="M-50,10 q-18,-26 8,-34 q6,-26 36,-18 q20,-20 42,0 q28,-4 26,22 q18,16 -6,30 q-10,12 -30,6 q-20,14 -40,2 q-30,4 -36,-8 Z" class="cloud"/>
    <text id="vapor-txt" y="4" text-anchor="middle" class="cloud-txt"></text>
  </g>

  <!-- bottle (plus word) -->
  <g id="bottle-pos" transform="translate(548 196)">
    <g id="bottle">
      <rect x="-10" y="-14" width="20" height="10" rx="3" class="cork"/>
      <path d="M-8,-4 L-8,18 Q-34,30 -34,60 L-34,122 Q-34,134 -22,134 L22,134 Q34,134 34,122 L34,60 Q34,30 8,18 L8,-4 Z" class="bottle-glass"/>
      <path id="bottle-liq" d="M-31,62 L-31,121 Q-31,131 -21,131 L21,131 Q31,131 31,121 L31,62 Z"/>
      <rect x="-28" y="78" width="56" height="30" rx="6" class="bottle-label"/>
      <text id="bottle-txt" y="98" text-anchor="middle" class="bottle-txt">?</text>
    </g>
  </g>
  <rect id="stream" x="314" y="66" width="12" height="0" rx="6"/>

  <g id="sparks"></g>
  <text id="stamp" x="320" y="120" text-anchor="middle" class="stamp" opacity="0">PERFECT BREW!</text>
</svg>`;

class LabTheme {
  id = "lab";
  goLabel = "MIX ⚗️";
  goalArrow = "⟶";
  otherHref = "vector.html";
  otherLabel = "📐";
  loadingText = "Stocking the lab with 60,000 words…";
  tierNames = ["Murky", "Cloudy", "Glowing", "Almost pure", "Perfect brew!"];
  winTitle = "Perfect brew! ⚗️";
  boardName = "lab";

  wordHTML(word, role, engine) {
    const n = (engine.index.get(word) ?? 0) + 1;
    return `<span class="el el-${role}"><small>${n}</small><b>${word[0].toUpperCase()}${word[1] || ""}</b><em>${U(word)}</em></span>`;
  }

  mount(stage, ctx) {
    this.engine = ctx.engine;
    this.sfx = ctx.sfx;
    stage.innerHTML = SCENE;
    this.svg = stage.querySelector("svg");
    this.q = (id) => this.svg.querySelector("#" + id);
  }

  setPuzzle(p) {
    this.p = p;
    this.q("tv-text").textContent = "🎯 " + U(p.target);
    this.q("tv-liquid").style.fill = targetColor(p);
    this.setBrew(startColor(p), LEVEL.base);
    this.q("sticker-txt").textContent = U(p.start);
    this.setMeter(0, false);
    this.q("flask-glow").setAttribute("opacity", 0);
    this.q("stamp").setAttribute("opacity", 0);
    this.svg.classList.remove("boil", "lit", "won");
    for (let i = 0; i < 5; i++) this.setTube(i, null);
    this.preview("", "");
  }

  restore(list) {
    list.forEach((a, i) => this.setTube(i, a));
    const last = list.at(-1);
    if (last) {
      this.setBrew(brewColor(this.p, last.score), LEVEL.base);
      this.q("sticker-txt").textContent = U(last.result);
      this.setMeter(last.score, false);
      if (last.score === 100) this.win(false);
    }
  }

  preview(minus, plus) {
    this.q("bottle-txt").textContent = plus ? U(plus).slice(0, 9) : "?";
    this.q("bottle-liq").style.fill = plus ? wordColor(plus) : "#9aa";
  }

  reject() {
    const f = this.q("flask");
    f.animate([{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(0)" }],
      { duration: 300, iterations: 1 });
  }

  // ---------- pieces ----------

  setBrew(color, level) {
    this.q("liq").style.fill = color;
    this.q("bubbles").style.fill = color;
    this.q("liquid").style.transform = `translateY(${level}px)`;
  }

  setMeter(score, animate = true) {
    const h = 224 * (score / 100);
    const fill = this.q("meter-fill");
    fill.style.transition = animate ? "all .8s cubic-bezier(.2,1.2,.4,1)" : "none";
    fill.setAttribute("y", 227 - h);
    fill.setAttribute("height", h);
    fill.style.fill = this.p ? brewColor(this.p, score) : "#888";
    const txt = this.q("meter-txt");
    if (!animate) { txt.textContent = `${score}%`; return; }
    tween(800, (k) => (txt.textContent = `${Math.round(score * k)}%`), (t) => t);
  }

  setTube(i, a) {
    const g = this.q(`rt-${i}`);
    g.querySelector(".rt-liquid").style.fill = a ? brewColor(this.p, a.score) : "transparent";
    g.querySelector(".rt-txt").textContent = a ? `${a.score}` : "";
    g.classList.toggle("full", !!a);
  }

  sparkle(n, color) {
    const box = this.q("sparks");
    for (let i = 0; i < n; i++) {
      const c = document.createElementNS(NS, "circle");
      const ang = Math.random() * Math.PI * 2, dist = 60 + Math.random() * 140;
      c.setAttribute("cx", 320);
      c.setAttribute("cy", 210);
      c.setAttribute("r", 2 + Math.random() * 4);
      c.style.fill = Math.random() < 0.5 ? color : "#fff";
      box.append(c);
      c.animate([{ transform: "translate(0,0)", opacity: 1 },
        { transform: `translate(${Math.cos(ang) * dist}px, ${Math.sin(ang) * dist - 40}px)`, opacity: 0 }],
        { duration: 900 + Math.random() * 600, easing: "cubic-bezier(.1,.8,.3,1)" }).onfinish = () => c.remove();
    }
  }

  win(animate = true) {
    this.svg.classList.add("won");
    this.q("flask-glow").setAttribute("opacity", 0.55);
    const st = this.q("stamp");
    st.setAttribute("opacity", 1);
    if (animate) {
      st.animate([{ transform: "scale(2.2) rotate(-8deg)", opacity: 0 }, { transform: "scale(1) rotate(-4deg)", opacity: 1 }],
        { duration: 450, easing: "cubic-bezier(.2,1.6,.4,1)" });
      this.sparkle(60, targetColor(this.p));
    }
  }

  // ---------- one attempt ----------

  async play(a, i) {
    const p = this.p, q = this.q, sfx = this.sfx;
    this.preview(a.minus, a.plus);
    q("stamp").setAttribute("opacity", 0);
    q("flask-glow").setAttribute("opacity", 0);
    this.svg.classList.remove("won");

    // 1) Heat: the minus word boils off as vapour.
    this.svg.classList.add("lit");
    sfx.steam();
    q("vapor-txt").textContent = "− " + U(a.minus);
    q("vapor").style.fill = wordColor(a.minus);
    this.q("liquid").style.transform = `translateY(${LEVEL.low}px)`;
    q("vapor").animate([
      { transform: "translate(320px, 60px) scale(.3)", opacity: 0 },
      { transform: "translate(320px, 20px) scale(1)", opacity: 1, offset: 0.35 },
      { transform: "translate(170px, -40px) scale(1.15)", opacity: 0 },
    ], { duration: 1300, easing: "ease-out" });
    await sleep(1000);

    // 2) Pour the plus word in.
    const pos = q("bottle-pos"), bottle = q("bottle");
    const place = (x, y) => pos.setAttribute("transform", `translate(${x} ${y})`);
    const [rx, ry] = BOTTLE_REST, [px, py] = BOTTLE_POUR;
    await tween(420, (k) => place(rx + (px - rx) * k, ry + (py - ry) * k), backOut);
    await tween(300, (k) => bottle.setAttribute("transform", `rotate(${-118 * k})`));
    const stream = q("stream");
    stream.style.fill = wordColor(a.plus);
    stream.style.transition = "height .25s ease-in";
    stream.setAttribute("height", 210);
    sfx.pour();
    const swirl = q("swirl");
    swirl.style.fill = wordColor(a.plus);
    swirl.animate([{ r: 0, opacity: 0.9 }, { r: 120, opacity: 0 }], { duration: 900, easing: "ease-out" });
    this.q("liquid").style.transform = `translateY(${LEVEL.high}px)`;
    await sleep(650);
    stream.setAttribute("height", 0);
    await tween(220, (k) => bottle.setAttribute("transform", `rotate(${-118 * (1 - k)})`));
    tween(450, (k) => place(px + (rx - px) * k, py + (ry - py) * k));

    // 3) React: bubble, shake, change colour.
    this.svg.classList.add("boil");
    sfx.bubble();
    q("flask").style.transformOrigin = "320px 330px";
    q("flask").animate([
      { transform: "rotate(0deg)" }, { transform: "rotate(-2deg)" }, { transform: "rotate(2deg)" },
      { transform: "rotate(-1.5deg)" }, { transform: "rotate(0deg)" },
    ], { duration: 700, iterations: 1, easing: "ease-in-out" });
    this.setBrew(brewColor(p, a.score), LEVEL.base);
    await sleep(800);

    // 4) Result: new label, purity meter, verdict.
    this.svg.classList.remove("boil", "lit");
    const sticker = q("sticker");
    sticker.animate([{ transform: "translate(320px, 272px) scaleX(1)" }, { transform: "translate(320px, 272px) scaleX(0)" }],
      { duration: 160, fill: "forwards" }).onfinish = () => {
      q("sticker-txt").textContent = U(a.result);
      sticker.animate([{ transform: "translate(320px, 272px) scaleX(0)" }, { transform: "translate(320px, 272px) scaleX(1)" }],
        { duration: 220, fill: "forwards", easing: "cubic-bezier(.2,1.6,.4,1)" });
    };
    sfx.snap();
    this.setMeter(a.score, true);
    await sleep(350);
    if (a.score === 100) {
      sfx.win();
      this.win(true);
    } else {
      sfx.tier(a.tier);
      if (a.tier === 0) {
        sfx.fizzle();
        q("vapor-txt").textContent = "fizzle…";
        q("vapor").style.fill = "#8a8a8a";
        q("vapor").animate([{ transform: "translate(320px, 40px) scale(.4)", opacity: 0.9 }, { transform: "translate(330px, -30px) scale(1)", opacity: 0 }],
          { duration: 1000 });
      } else {
        this.sparkle(6 + a.tier * 6, brewColor(p, a.score));
      }
    }
    this.setTube(i, a);
    this.q(`rt-${i}`).animate([{ transform: `translate(${i * 26}px, -14px)` }, { transform: `translate(${i * 26}px, 0px)` }],
      { duration: 400, easing: "cubic-bezier(.2,1.6,.4,1)" });
    await sleep(700);
  }

  endArt(attempts, p) {
    const tubes = attempts.map((a, i) => `
      <g transform="translate(${i * 34 + 10} 6)">
        <path d="M0,0 L0,46 Q0,58 11,58 Q22,58 22,46 L22,0 Z" fill="rgba(255,255,255,.15)" stroke="rgba(255,255,255,.6)" stroke-width="2"/>
        <path d="M2,${58 - 52 * Math.max(0.15, a.score / 100)} L2,46 Q2,56 11,56 Q20,56 20,46 L20,${58 - 52 * Math.max(0.15, a.score / 100)} Z" fill="${brewColor(p, a.score)}"/>
      </g>`).join("");
    return `<svg viewBox="0 0 ${attempts.length * 34 + 20} 70" height="70">${tubes}</svg>`;
  }
}

export const theme = new LabTheme();
