// Game screen: five holes a day, one swing each, then the round report.
import * as C from "./core.js";
import { sfx, isMuted, setMuted } from "./audio.js";
import { Course, RANK_COL } from "./course.js";

const $ = (s, r = document) => r.querySelector(s);
const cap = (w) => w[0].toUpperCase() + w.slice(1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const ORD = (n) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
const DEMO = { start: "king", target: "queen", baseRank: 1, maxPlus: 1 };
// Swings that loop behind the title screen. Each one holes out in the engine (checked with tools/engine.py).
const TITLE_DEMOS = [
  { start: "king", minus: "man", plus: "woman", target: "queen", baseRank: 1 },
  { start: "paris", minus: "france", plus: "japan", target: "tokyo", baseRank: 15 },
  { start: "summer", minus: "hot", plus: "cold", target: "winter", baseRank: 1 },
  { start: "rome", minus: "italy", plus: "germany", target: "berlin", baseRank: 26 },
  { start: "uncle", minus: "man", plus: "woman", target: "aunt", baseRank: 8 },
  { start: "london", minus: "england", plus: "spain", target: "madrid", baseRank: 127 },
].map((d) => ({ ...d, maxPlus: 1 }));
const HOLES = 5;
const CLOCK_MS = 30000;
const PRACTICE_PER_DAY = 1;
const PRACTICE_HOLES = [0, 2, 4]; // which holes of the chosen day a practice round uses
const CLOCK_LEN = 2 * Math.PI * 19; // ring circumference (r = 19)

const TEMPLATE = `
  <div class="screen" id="screen">
    <canvas id="course" class="course" aria-label="The golf hole. Your swing is drawn as two shots and a roll."></canvas>
    <section class="title" id="title" hidden></section>
    <header class="hud" id="hud">
      <button type="button" class="iconbtn" id="b-menu" aria-label="Menu"><span class="burger"></span></button>
      <div class="panel"><span class="k">Hole</span><b id="hole"></b></div>
      <div class="pipwrap"><ol class="pips" id="pips"></ol><span class="k" id="pipcap"></span></div>
      <div class="panel right"><span class="k">Points</span><b id="total">0</b></div>
      <button type="button" class="iconbtn" id="b-sound" aria-label="Sound"></button>
    </header>
    <section class="card intro" id="intro" aria-live="polite"></section>
    <section class="card result" id="result" hidden aria-live="polite"></section>
    <div class="bottom" id="bottom">
      <form class="swingbar" id="form" autocomplete="off">
        <span class="clock" id="clock" role="timer" aria-label="Seconds left">
          <svg viewBox="0 0 44 44" aria-hidden="true"><circle class="c-bg" cx="22" cy="22" r="19"/><circle class="c-fg" id="clock-fg" cx="22" cy="22" r="19"/></svg>
          <b id="clock-n">30</b></span>
        <span class="grp"><span class="w w-start" id="eq-start"></span>
          <span class="op op-minus" aria-hidden="true">−</span>
          <label class="blank minus"><span class="sr">Feature to take away</span>
            <input id="in-minus" maxlength="16" spellcheck="false" autocapitalize="off" placeholder="take away"></label></span>
        <span class="grp"><span class="op op-plus" aria-hidden="true">+</span>
          <label class="blank plus"><span class="sr">Feature to add</span>
            <input id="in-plus" maxlength="16" spellcheck="false" autocapitalize="off" placeholder="add"></label></span>
        <span class="grp"><span class="op" aria-hidden="true">=</span>
          <span class="w w-target" id="eq-target"></span></span>
        <button class="try" id="go" type="submit">Swing</button>
      </form>
      <p class="error" id="error" role="alert"></p>
      <div class="caddie" id="caddie"></div>
    </div>
  </div>
  <section class="below">
    <div class="sum-strip" id="strip"></div>
  </section>
  <div class="final" id="final" hidden></div>
  <dialog id="dlg"><button class="close" id="dlg-x" aria-label="Close">×</button><div id="dlg-body"></div></dialog>`;

// The front page appears as soon as the small files (word list, puzzles) arrive; the word map keeps
// downloading behind it, and the Play button fills up like a progress bar until it's ready.
export async function boot() {
  const app = $("#app");
  app.innerHTML = `<div class="loading"><p class="wordmark"><span class="flagmark" aria-hidden="true"></span>Plumo</p>
    <p>Mowing the fairway</p></div>`;
  let meta;
  try {
    meta = await C.loadMeta();
  } catch {
    app.innerHTML = `<div class="loading"><p>Plumo didn't load. Check your connection and reload the page.</p></div>`;
    return;
  }
  app.innerHTML = TEMPLATE;
  const game = new Game(meta.puzzles);
  game.start(C.loadEngine(meta.words, (p) => game.loadProgress(p)));
}

class Game {
  constructor(puzzles) {
    this.engine = null; // arrives when the word map has downloaded
    this.data = puzzles;
    this.save = C.loadSave();
    this.today = C.todayId(this.data.launch);
    this.busy = false;
  }

  // ---------- setup ----------

  async start(enginePromise) {
    this.map = new Course($("#course"), $("#strip"), { engine: null, sfx });
    this.ready = enginePromise.then((engine) => {
      this.engine = engine;
      this.map.engine = engine;
      if (this.onTitle) { this.titleButtons(); this.titleLoop(); }
    }, () => {
      this.loadFailed = true;
      this.titleButtons();
    });
    this.soundLabel();
    $("#form").addEventListener("submit", (e) => this.submit(e));
    $("#b-menu").onclick = () => this.showMenu();
    $("#b-sound").onclick = () => { setMuted(!isMuted()); this.soundLabel(); sfx.tap(); };
    $("#dlg-x").onclick = () => $("#dlg").close();
    $("#dlg").addEventListener("click", (e) => { if (e.target.id === "dlg") $("#dlg").close(); });
    for (const id of ["in-minus", "in-plus"]) {
      $(`#${id}`).addEventListener("input", (e) => { this.error(""); this.fitBlank(e.target); });
    }
    new ResizeObserver(() => this.insets()).observe($("#screen"));

    const practice = +new URLSearchParams(location.search).get("practice");
    // ?practice=N plays day N as practice, but it still counts toward the daily practice limit
    this.showTitle();
    if (practice >= 1 && this.practiceLeft()) {
      await this.ready;
      if (!this.engine || !this.onTitle) return;
      this.leaveTitle();
      this.practiceLog().played.push(practice);
      C.writeSave(this.save);
      this.begin(practice, true);
    }
  }

  // ---------- title screen ----------

  showTitle() {
    if (this.busy) return;
    this.stopClock();
    this.onTitle = true;
    $("#dlg").open && $("#dlg").close();
    $("#final").hidden = true;
    $(".below").hidden = true;
    $("#screen").hidden = false;
    $("#screen").classList.add("on-title");
    const d = this.save.days[this.today];
    const sig = C.roundFor(this.data, this.today).holes.map((h) => `${h.start}>${h.target}`).join(",");
    const done = d && d.sig === sig ? d.holes.filter(Boolean).length : 0;
    const st = this.save.stats;
    const streak = st.lastDay >= this.today - 1 ? st.streak || 0 : 0;
    this.goLabel = done === 0 ? "Play today's round" : done < HOLES ? `Continue · hole ${done + 1}` : "See today's card";
    const t = $("#title");
    t.hidden = false;
    t.innerHTML = `
      <div class="t-head">
        <h1 class="t-mark" aria-label="Plumo"><span class="t-w">Plu</span><span class="t-s">mo</span></h1>
        <p class="t-tag">One plus <span class="t-dot"></span> one minus</p>
        <p class="t-rules">5 holes <i></i> one swing each <i></i> rarer words score more</p>
      </div>
      <div class="t-foot">
        <button type="button" class="t-go" id="t-go"><span class="t-ball" aria-hidden="true"></span><span id="t-go-text"></span></button>
        <div class="t-meta">
          <span class="t-day">Round #${this.today}${streak ? ` <span class="t-dot"></span> Streak ${streak}` : ""}${done ? ` <span class="t-dot"></span> ${done}/${HOLES} played` : ""}</span>
          <span class="t-links">
            <button type="button" class="t-link" id="t-help">How to play</button>
            <button type="button" class="t-link" id="t-practice"${this.practiceLeft() ? "" : " disabled"}>${this.practiceLabel(false)}</button>
            <button type="button" class="t-link" id="t-stats">Stats</button>
          </span>
        </div>
      </div>`;
    $("#t-go").onclick = () => { if (this.engine) this.teeOff(); };
    $("#t-help").onclick = () => { sfx.tap(); this.showHelp(); };
    $("#t-stats").onclick = () => { sfx.tap(); this.showStats(); };
    $("#t-practice").onclick = () => {
      if (!this.engine || !this.practiceLeft()) return;
      this.leaveTitle(); sfx.pop(); this.practiceRound();
    };
    this.titleButtons();
    if (this.engine) this.titleLoop();
  }

  // While the word map downloads, the main button fills up like a progress bar; then it becomes Play.
  titleButtons() {
    const go = $("#t-go");
    if (!this.onTitle || !go) return;
    const ready = !!this.engine;
    go.disabled = !ready;
    go.classList.toggle("is-loading", !ready);
    go.style.setProperty("--p", ready ? 1 : this.loadP || 0);
    $("#t-go-text").textContent = ready ? this.goLabel
      : this.loadFailed ? "Couldn't load. Reload the page"
      : `Loading ${Math.round((this.loadP || 0) * 100)}%`;
    $("#t-practice").disabled = !ready || !this.practiceLeft();
  }

  loadProgress(p) {
    this.loadP = p;
    this.titleButtons();
  }

  leaveTitle() {
    this.onTitle = false;
    this.titleRun = (this.titleRun || 0) + 1;
    this.map.sfx = sfx;
    this.map.calm = false;
    $("#screen").classList.remove("on-title");
    $("#title").hidden = true;
  }

  async teeOff() {
    sfx.pop();
    this.leaveTitle();
    this.begin(this.today);
    if (!this.save.seenIntro && !this.day.holes.some(Boolean)) {
      this.save.seenIntro = true;
      C.writeSave(this.save);
      await this.demo();
    }
  }

  // A silent practice swing plays on a loop behind the title.
  async titleLoop() {
    const run = (this.titleRun = (this.titleRun || 0) + 1);
    const live = () => this.onTitle && run === this.titleRun;
    const quiet = new Proxy({}, { get: () => () => {} });
    for (let k = Math.floor(Math.random() * TITLE_DEMOS.length); live(); k++) {
      const d = TITLE_DEMOS[k % TITLE_DEMOS.length];
      this.map.sfx = quiet;
      this.map.calm = true;
      this.map.setPuzzle(d);
      this.insets();
      await sleep(1700);
      if (!live()) return;
      await this.map.play(C.playAttempt(this.engine, d, d.minus, d.plus), 0);
      await sleep(2600);
    }
  }

  // Practice: PRACTICE_PER_DAY short rounds a day, each from a different other day.
  practiceLog() {
    const p = this.save.practice;
    return p && p.day === this.today ? p : (this.save.practice = { day: this.today, played: [] });
  }

  practiceLeft() {
    return Math.max(0, PRACTICE_PER_DAY - this.practiceLog().played.length);
  }

  practiceLabel(long) {
    if (!this.practiceLeft()) return "Practice done today";
    return long ? `Play a practice round (${PRACTICE_HOLES.length} holes)` : "Practice";
  }

  practiceRound() {
    if (!this.practiceLeft()) return;
    const log = this.practiceLog(), days = this.data.days.length;
    const slot = (n) => (n - 1) % days;
    const taken = new Set([slot(this.today), ...log.played.map(slot)]);
    const free = [...Array(days).keys()].map((k) => k + 1).filter((n) => !taken.has(slot(n)));
    const n = free.length ? free[Math.floor(Math.random() * free.length)] : 1 + Math.floor(Math.random() * days);
    log.played.push(n);
    C.writeSave(this.save);
    this.begin(n, true);
    window.scrollTo(0, 0);
  }

  // Start (or resume) the round for day n.
  begin(n, practice = false) {
    this.n = n;
    this.practice = practice;
    this.round = C.roundFor(this.data, n);
    // Practice is a short round: holes 1, 3 and 5 of that day (one gentle, two harder). The computer
    // field's curve is for 5-hole totals, so a practice round has none.
    if (practice) this.round = { ...this.round, holes: PRACTICE_HOLES.map((k) => this.round.holes[k]), field: null };
    this.nh = this.round.holes.length;
    // A saved day remembers which puzzles it was played on; if the puzzle set changed, start that day fresh.
    const sig = this.round.holes.map((h) => `${h.start}>${h.target}`).join(",");
    const fresh = { holes: Array(this.nh).fill(null), hints: [], sig };
    if (!practice && this.save.days[n]?.sig !== sig) this.save.days[n] = fresh;
    this.day = practice ? fresh : this.save.days[n];
    $("#final").hidden = true;
    $("#screen").hidden = false;
    $(".below").hidden = false;
    const next = this.day.holes.findIndex((h) => !h);
    if (next < 0) return this.showFinal(false);
    this.showHole(next);
  }

  showHole(i) {
    this.i = i;
    const p = (this.puzzle = this.round.holes[i]);
    this.banned = C.bannedWords(this.engine, p);
    this.map.setPuzzle(p);
    $("#eq-start").textContent = p.start;
    $("#eq-target").textContent = p.target;
    for (const id of ["#in-minus", "#in-plus"]) { $(id).value = ""; $(id).disabled = false; this.fitBlank($(id)); }
    $("#form").classList.remove("locked", "busy");
    $("#go").textContent = "Swing";
    this.error("");
    $("#result").hidden = true;
    $("#bottom").hidden = false;
    const intro = $("#intro");
    intro.hidden = false;
    intro.innerHTML = `
      <p class="eyebrow">${this.practice ? "Practice round, hole" : "Hole"} ${i + 1} of ${this.nh}${i >= (this.practice ? 1 : 2) ? ` <span class="tough">harder</span>` : ""}</p>
      <div class="prow">
        <h1 class="prompt">Turn <span class="w-start">${esc(p.start)}</span> into <span class="w-target">${esc(p.target)}</span></h1>
        <div class="hints" id="hints"></div>
      </div>`;
    this.renderHints();
    intro.classList.remove("show");
    void intro.offsetWidth;
    intro.classList.add("show");
    this.renderHud();
    this.renderCaddie();
    this.insets();
    if (!this.demoing) this.startClock();
    setTimeout(() => $("#in-minus").focus(), 300);
  }

  insets() {
    const scr = $("#screen").getBoundingClientRect();
    if (this.onTitle) {
      const head = $(".t-head")?.getBoundingClientRect(), foot = $(".t-foot")?.getBoundingClientRect();
      // extra room below: the fairway and green are drawn wider than the points the camera frames
      // and extra room above, since the ball's arcs rise above the course
      if (head && foot) this.map.setInsets(head.bottom - scr.top + 50, scr.bottom - foot.top + 60);
      return;
    }
    const hud = $("#hud").getBoundingClientRect();
    const intro = $("#intro");
    const top = (intro.hidden ? hud.bottom : intro.getBoundingClientRect().bottom) - scr.top;
    const bottom = scr.bottom - $("#bottom").getBoundingClientRect().top;
    this.map.setInsets(top, bottom);
  }

  renderHud() {
    $("#hole").innerHTML = `${this.i + 1}<small>/${this.nh}</small>`;
    $("#total").textContent = C.roundTotal(this.day.holes);
    $("#pipcap").textContent = this.practice ? "Practice" : `Day ${this.n}`;
    $("#pips").innerHTML = this.day.holes.map((h, k) =>
      `<li class="${h ? "done" : k === this.i ? "now" : ""}" style="${h ? `--c:${RANK_COL[h.tier]}` : ""}" title="${h ? C.RANKS[h.tier].name : `Hole ${k + 1}`}"></li>`).join("");
  }

  // Hint level for this hole: 0 none, 1 feature shown (free), 2 example shown (costs HINT_COST).
  // Older saves stored `true` for the example.
  hintLevel() {
    const v = this.day.hints[this.i];
    return v === true ? 2 : v || 0;
  }

  hintCost() {
    const lvl = this.hintLevel();
    return (lvl >= 1 ? C.FEATURE_COST : 0) + (lvl >= 2 ? C.HINT_COST : 0);
  }

  renderHints() {
    const p = this.puzzle, ex = p.example, lvl = this.hintLevel();
    const used = !!this.day.holes[this.i];
    $("#hints").innerHTML = lvl === 0
      ? `<button type="button" class="hintbtn cost" id="b-hint">Hint <b>−${C.FEATURE_COST}</b></button>`
      : `<p class="h-feat"><span class="k">Hint</span> ${esc(p.label)}</p>
         ${lvl === 2
           ? `<p class="h-ex"><span class="k">Example</span> ${esc(ex.start)} − ${esc(ex.minus)} + ${esc(ex.plus)} = ${esc(ex.result)}</p>`
           : used ? "" : `<button type="button" class="hintbtn cost" id="b-ex">Example <b>−${C.HINT_COST}</b></button>`}`;
    const bump = (lvl) => {
      this.day.hints[this.i] = lvl;
      if (!this.practice) C.writeSave(this.save);
      sfx.pop();
      this.renderHints();
      this.insets();
    };
    $("#b-hint")?.addEventListener("click", () => bump(1));
    $("#b-ex")?.addEventListener("click", () => bump(2));
  }

  renderCaddie() {
    const b = this.banned;
    const all = [...b.forms, ...b.family, ...b.close];
    $("#caddie").innerHTML = `
      <p class="banned"><span class="k">Not allowed</span> ${all.map((w) => `<s data-w="${esc(w)}">${esc(w)}</s>`).join(" ")}</p>`;
  }

  fitBlank(input) {
    input.style.width = input.value.length > 6 ? `${input.value.length * 0.55 + 1.4}em` : "";
  }

  soundLabel() {
    const cone = `<path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>`;
    const waves = `<path d="M15.5 9a4 4 0 0 1 0 6M18.5 6a8 8 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`;
    const cross = `<path d="M16 9.5l5 5M21 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`;
    $("#b-sound").innerHTML = `<svg class="spk" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">${cone}${isMuted() ? cross : waves}</svg>`;
    $("#b-sound").setAttribute("aria-label", isMuted() ? "Sound is off" : "Sound is on");
  }

  error(msg) {
    $("#error").textContent = msg;
  }

  // ---------- one swing ----------

  async submit(e) {
    e.preventDefault();
    if (this.busy) return;
    if (this.day.holes[this.i]) return this.next();
    const minus = C.cleanWord($("#in-minus").value);
    const plus = C.cleanWord($("#in-plus").value);
    const ban = C.banReason(this.engine, this.puzzle, minus, plus);
    if (ban) {
      sfx.buzz();
      this.error(C.BAN_TEXT[ban.code](ban.word || "", ban.other));
      const field = ban.code === "empty" ? (!minus ? "#in-minus" : "#in-plus") : ban.word === plus && plus !== minus ? "#in-plus" : "#in-minus";
      this.wiggle($(field).parentElement);
      $(field).focus();
      const s = ban.word && $(`#caddie s[data-w="${CSS.escape(ban.word)}"]`);
      if (s) { s.classList.remove("flag"); void s.offsetWidth; s.classList.add("flag"); }
      return;
    }
    this.error("");
    return this.swing(minus, plus);
  }

  async swing(minus, plus) {
    this.stopClock();
    this.busy = true;
    $("#form").classList.add("busy");
    $("#intro").classList.remove("show");
    setTimeout(() => { $("#intro").hidden = true; this.insets(); }, 250);
    const a = C.playAttempt(this.engine, this.puzzle, minus, plus);
    await this.map.play(a, 0);
    const { vectors, near, sim, gap, ...saved } = a;
    saved.hintCost = this.hintCost();
    this.finishHole(saved);
  }

  // ---------- shot clock: 30 seconds a hole ----------

  startClock() {
    this.stopClock();
    // Real time: switching tabs to look something up doesn't stop the clock.
    const c = (this.clock = { end: performance.now() + CLOCK_MS, left: CLOCK_MS, sec: 0 });
    c.timer = setInterval(() => {
      c.left = c.end - performance.now();
      this.drawClock();
      if (c.left <= 0) { this.stopClock(); this.timeUp(); }
    }, 100);
    this.drawClock();
  }

  stopClock() {
    if (this.clock) clearInterval(this.clock.timer);
    this.clock = null;
    $("#screen").classList.remove("hurry", "panic");
  }

  drawClock() {
    const c = this.clock;
    if (!c) return;
    const left = Math.max(0, c.left), sec = Math.ceil(left / 1000);
    $("#clock-fg").style.strokeDashoffset = (CLOCK_LEN * (1 - left / CLOCK_MS)).toFixed(1);
    if (sec === c.sec) return;
    c.sec = sec;
    $("#clock-n").textContent = sec;
    $("#screen").classList.toggle("hurry", sec <= 10);
    $("#screen").classList.toggle("panic", sec <= 5);
    if (sec <= 10 && sec > 0) {
      sfx.clock(sec <= 3);
      const k = $("#clock");
      k.classList.remove("beat");
      void k.offsetWidth;
      k.classList.add("beat");
    }
  }

  // Time ran out: swing with what's typed if it's a legal swing, otherwise the hole scores 0.
  timeUp() {
    if (this.busy || this.day.holes[this.i]) return;
    const minus = C.cleanWord($("#in-minus").value), plus = C.cleanWord($("#in-plus").value);
    if (!C.banReason(this.engine, this.puzzle, minus, plus)) return this.swing(minus, plus);
    this.error("");
    $("#intro").classList.remove("show");
    $("#intro").hidden = true;
    this.finishHole({
      minus: "", plus: "", result: "", rank: this.puzzle.baseRank, score: 0, tier: 0, points: 0,
      timeout: true, hintCost: this.hintCost(),
    });
    sfx.timeup();
  }

  async finishHole(saved) {
    this.day.holes[this.i] = saved;
    if (!this.practice) C.writeSave(this.save);
    $("#form").classList.remove("busy");
    $("#form").classList.add("locked");
    for (const id of ["#in-minus", "#in-plus"]) $(id).disabled = true;
    this.busy = false;
    this.renderHud();
    this.countUp($("#total"), C.roundTotal(this.day.holes) - C.holePoints(saved), C.roundTotal(this.day.holes));
    await sleep(300);
    this.showResult(saved);
  }

  countUp(el, from, to) {
    const t0 = performance.now();
    const step = (now) => {
      const q = Math.min(1, (now - t0) / 700);
      el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - q, 3)));
      if (q < 1) requestAnimationFrame(step);
    };
    el.textContent = from;
    requestAnimationFrame(step);
    setTimeout(() => (el.textContent = to), 900); // in case frames are paused
  }

  showResult(h) {
    const p = this.puzzle, r = C.RANKS[h.tier], last = this.i === this.nh - 1;
    const pts = C.holePoints(h);
    const solved = h.score === 100;
    const why = solved && r.bonus ? ` <span class="dot"></span> <span class="why">+${r.bonus} for uncommon words</span>` : "";
    const cost = h.hintCost ?? (h.hint ? C.HINT_COST : 0);
    const fee = cost ? ` (−${cost} hints)` : "";
    // The track: where the target started (left), the hole (right), and where this swing left it.
    // Same log scale as the score, so the ball sits at score %.
    const back = !solved && h.rank >= p.baseRank;
    const x = solved ? 1 : p.baseRank <= 1 || back ? 0 : Math.min(1, Math.log(p.baseRank / h.rank) / Math.log(p.baseRank));
    const track = `
      <div class="trk${back ? " back" : ""}${solved ? " sunk" : ""}" style="--x:${x.toFixed(3)}">
        <p class="trk-cap">How close ${esc(p.target)} is</p>
        <div class="trk-line"><i class="trk-fill"></i><span class="trk-flag"></span>
          <span class="trk-ball" data-r="${solved ? "in the hole" : back ? `fell to ${ORD(h.rank)}` : ORD(h.rank)}"></span></div>
        <div class="trk-lab"><span>started ${ORD(p.baseRank)}</span><span>1st</span></div>
      </div>`;
    const ours = h.minus === p.answer.minus && h.plus === p.answer.plus;
    const card = $("#result");
    card.innerHTML = `
      <p class="rank" style="--c:${h.timeout ? "var(--minus)" : RANK_COL[h.tier]}">${h.timeout ? "Out of time" : esc(r.name)}</p>
      ${h.timeout ? `<p class="made"><span class="k">The shot clock ran out before a legal swing.</span></p>` : `
      <p class="made"><span class="k">${esc(p.start)} − ${esc(h.minus)} + ${esc(h.plus)} =</span>
        ${esc(solved ? p.target : h.result)}</p>`}
      <p class="pts">+${pts} points${fee}${why}</p>
      ${h.timeout ? "" : track}
      ${ours ? "" : `<p class="pro"><span class="k">Answer</span> ${esc(p.start)} − ${esc(p.answer.minus)} + ${esc(p.answer.plus)} = ${esc(p.target)}</p>`}
      <button type="button" class="big-btn" id="b-next">${last ? "See your round" : "Next hole"}</button>`;
    card.hidden = false;
    $("#bottom").hidden = true;
    card.classList.remove("show");
    void card.offsetWidth;
    card.classList.add("show");
    $("#b-next").onclick = () => this.next();
    $("#b-next").focus();
    $("#go").textContent = last ? "See your round" : "Next hole";
  }

  next() {
    sfx.pop();
    if (this.i < this.nh - 1) return this.showHole(this.i + 1);
    if (!this.practice) C.recordRound(this.save, this.n, C.roundTotal(this.day.holes));
    C.writeSave(this.save);
    this.showFinal(true);
  }

  wiggle(node) {
    node.classList.remove("wiggle");
    void node.offsetWidth;
    node.classList.add("wiggle");
  }

  async demo() {
    this.stopClock();
    this.demoing = true;
    this.busy = true;
    $("#form").classList.add("busy");
    const intro = $("#intro"), keep = intro.innerHTML;
    intro.innerHTML = `<p class="eyebrow">Practice swing</p>
      <h1 class="prompt">king − man + woman = <span class="w-target">queen</span></h1>
      <p class="sub">Take a feature out, put one in. The ball rolls to the nearest word.</p>`;
    this.map.setPuzzle(DEMO);
    this.insets();
    await sleep(2000);
    await this.map.play(C.playAttempt(this.engine, DEMO, "man", "woman"), 0);
    await sleep(900);
    intro.innerHTML = keep;
    this.map.setPuzzle(this.puzzle);
    $("#form").classList.remove("busy");
    this.busy = false;
    this.demoing = false;
    if (!this.onTitle && !this.day.holes[this.i]) this.startClock();
    $("#in-minus").focus();
  }

  // ---------- the round report ----------

  showFinal(fresh) {
    const holes = this.day.holes, total = C.roundTotal(holes), field = this.round.field;
    const beat = field ? C.beatShare(field, total) : null;
    const url = location.origin + location.pathname;
    const text = C.shareText(this.n, holes, total, beat, url, this.practice);
    this.stopClock();
    $("#screen").hidden = true;
    $(".below").hidden = true;
    const f = $("#final");
    f.hidden = false;
    f.innerHTML = `
      <div class="report">
        <header class="r-head">
          <p class="wordmark"><span class="flagmark" aria-hidden="true"></span>Plumo</p>
          <p class="k">${this.practice ? `Practice round (day ${this.n})` : `Day ${this.n} complete`}</p>
        </header>
        <p class="r-total"><b id="r-total">${total}</b> <span>points</span></p>
        ${field ? `${this.curve(field, total)}
        <p class="r-verdict">${esc(C.verdictFor(total))}</p>
        <p class="r-beat">Better than <b>${Math.round(beat * 100)}%</b> of ${field.n.toLocaleString("en")} computer players on this round</p>` : ""}
        <h2 class="k">Round log</h2>
        ${this.log(holes)}
        <ol class="r-holes">${holes.map((h, k) => {
          const p = this.round.holes[k];
          return `<li><span class="rk" style="--c:${RANK_COL[h.tier]}">${esc(C.RANKS[h.tier].name)}</span>
            <span class="ln">${h.timeout ? `${esc(p.start)}: <b>out of time</b>` : `${esc(p.start)} − ${esc(h.minus)} + ${esc(h.plus)} = <b>${esc(h.score === 100 ? p.target : h.result)}</b>`}</span>
            <span class="pt">${C.holePoints(h)}</span>
            <span class="pro">Target: ${esc(p.target)}. One answer that works: − ${esc(p.answer.minus)} + ${esc(p.answer.plus)}.</span></li>`;
        }).join("")}</ol>
        <p class="r-actions">
          <button type="button" class="big-btn" id="b-share">Copy result</button>
          <button type="button" class="ghost" id="b-practice"${this.practiceLeft() ? "" : " disabled"}>${this.practiceLabel(true)}</button>
          <button type="button" class="ghost" id="b-home">Home</button>
        </p>
        ${this.practice ? "" : `<p class="k">Next round in <b id="cd"></b></p>`}
      </div>`;
    if (fresh) this.countUp($("#r-total"), 0, total);
    $("#b-share").onclick = async (ev) => {
      sfx.pop();
      try {
        if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); ev.target.textContent = "Copied"; }
      } catch { /* share sheet closed */ }
    };
    $("#b-practice").onclick = () => this.practiceRound();
    $("#b-home").onclick = () => { sfx.tap(); window.scrollTo(0, 0); this.showTitle(); };
    const cd = $("#cd");
    if (cd) {
      const tick = () => {
        if (!document.body.contains(cd)) return;
        const ms = C.msToMidnight(), z = (x) => String(x).padStart(2, "0");
        cd.textContent = `${z(Math.floor(ms / 3.6e6))}:${z(Math.floor((ms % 3.6e6) / 6e4))}:${z(Math.floor((ms % 6e4) / 1000))}`;
        setTimeout(tick, 1000);
      };
      tick();
    }
    if (fresh) sfx.win();
  }

  // Score curve of the computer field, with you marked on it.
  curve(field, total) {
    const W = 560, H = 150, max = 750;
    const counts = field.counts.map((_, i, a) => ((a[i - 1] || 0) + 2 * a[i] + (a[i + 1] || 0)) / 4);
    const top = Math.max(...counts) || 1;
    const x = (v) => (v / max) * W, y = (c) => H - 10 - (c / top) * (H - 30);
    const pts = counts.map((c, i) => `${x(i * field.bin + field.bin / 2).toFixed(1)},${y(c).toFixed(1)}`);
    const you = Math.min(max, total);
    const ticks = [0, 150, 300, 450, 600, 750].map((v) => `<text x="${x(v)}" y="${H + 12}" text-anchor="middle">${v}</text>`).join("");
    return `<svg class="r-curve" viewBox="-10 0 ${W + 20} ${H + 18}" role="img" aria-label="Score curve of the computer players, with your total marked">
      <path d="M0,${H - 10} L${pts.join(" L")} L${W},${H - 10} Z" class="area"/>
      <path d="M${pts.join(" L")}" class="line"/>
      <line x1="0" x2="${W}" y1="${H - 10}" y2="${H - 10}" class="base"/>
      <line x1="${x(you)}" x2="${x(you)}" y1="14" y2="${H - 10}" class="you"/>
      <circle cx="${x(you)}" cy="14" r="5" class="you-dot"/>
      <text x="${x(you) + 10}" y="18" class="you-t">YOU</text>
      ${ticks}
    </svg>`;
  }

  // One stem per hole: the higher the ball, the better the swing. Ticks show the field average.
  log(holes) {
    const W = 560, H = 160, col = W / holes.length;
    const y = (v) => H - 20 - (Math.min(150, v) / 150) * (H - 40);
    const parts = holes.map((h, k) => {
      const cx = col * k + col / 2, pts = C.holePoints(h), avg = this.round.holes[k].avg;
      return `<line x1="${cx}" x2="${cx}" y1="${H - 20}" y2="${y(pts)}" class="stem" style="stroke:${RANK_COL[h.tier]}"/>
        <line x1="${cx - 16}" x2="${cx + 16}" y1="${y(avg)}" y2="${y(avg)}" class="avg"/>
        <circle cx="${cx}" cy="${y(pts)}" r="8" class="ball" style="stroke:${RANK_COL[h.tier]}"/>
        <text x="${cx}" y="${y(pts) - 14}" text-anchor="middle" class="v">${pts}</text>
        <text x="${cx}" y="${H - 4}" text-anchor="middle">${k + 1}</text>`;
    }).join("");
    return `<svg class="r-log" viewBox="0 0 ${W} ${H}" role="img" aria-label="Points for each hole">
      <line x1="0" x2="${W}" y1="${H - 20}" y2="${H - 20}" class="base"/>${parts}</svg>
      <p class="legend"><span class="avg-key"></span> computer players' average on that hole</p>`;
  }

  // ---------- dialogs ----------

  dialog(html) {
    $("#dlg-body").innerHTML = html;
    if (!$("#dlg").open) $("#dlg").showModal();
  }

  showMenu() {
    this.dialog(`
      <h2>Plumo</h2>
      <p class="menu">
        <button type="button" class="ghost" id="m-home">Home</button>
        <button type="button" class="ghost" id="m-help">How to play</button>
        <button type="button" class="ghost" id="m-stats">Stats</button>
        <button type="button" class="ghost" id="m-demo">Watch a practice swing</button>
      </p>`);
    $("#m-home").onclick = () => { $("#dlg").close(); this.showTitle(); };
    $("#m-help").onclick = () => this.showHelp();
    $("#m-stats").onclick = () => this.showStats();
    $("#m-demo").onclick = () => { $("#dlg").close(); if (!this.busy && !this.day.holes[this.i]) this.demo(); };
  }

  showHelp() {
    this.dialog(`
      <h2>How to play</h2>
      <p class="big">king − man + woman = queen</p>
      <ul class="rules">
        <li>Take one word away, add one word, and land on the target.</li>
        <li>5 holes a day. One swing each. 30 seconds.</li>
        <li>Closer means more points. In the hole is 100, more with rare words.</li>
        <li>No using the start word, the target, or words just like them.</li>
        <li>Stuck? Hint −${C.FEATURE_COST}, Example −${C.HINT_COST}.</li>
      </ul>`);
  }

  showStats() {
    const s = this.save.stats;
    this.dialog(`
      <h2>Your stats</h2>
      <dl class="stats">
        <div><dt>Rounds</dt><dd>${s.played || 0}</dd></div>
        <div><dt>Average</dt><dd>${s.played ? Math.round(s.total / s.played) : 0}</dd></div>
        <div><dt>Best round</dt><dd>${s.best || 0}</dd></div>
        <div><dt>Streak</dt><dd>${s.streak || 0}</dd></div>
        <div><dt>Best streak</dt><dd>${s.bestStreak || 0}</dd></div>
      </dl>`);
  }
}
