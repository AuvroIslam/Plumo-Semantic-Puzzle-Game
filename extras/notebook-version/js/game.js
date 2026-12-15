// Game screen: the equation, the map, the margin notes, tries, dialogs.
import * as C from "./core.js";
import { sfx, isMuted, setMuted } from "./audio.js";
import { WordMap } from "./map.js";

const $ = (s, r = document) => r.querySelector(s);
const cap = (w) => w[0].toUpperCase() + w.slice(1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const DEMO = { id: 0, start: "king", target: "queen", baseRank: 1, maxPlus: 1 };
const REMARK = ["far off", "warmer", "close", "so close", "solved"];
const ORD = (n) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

const TEMPLATE = `
  <header class="masthead">
    <a class="wordmark" href="./">Wordshift</a>
    <span class="issue" id="pid"></span>
    <nav class="links">
      <button type="button" id="b-help">How to play</button>
      <button type="button" id="b-skip">Skip puzzle</button>
      <button type="button" id="b-stats">Stats</button>
      <button type="button" id="b-sound"></button>
    </nav>
  </header>
  <div class="page">
    <aside class="margin" id="margin"></aside>
    <section class="work">
      <form class="equation" id="form" autocomplete="off">
        <span class="grp"><span class="w w-start" id="eq-start"></span>
          <span class="op op-minus" aria-hidden="true">−</span>
          <label class="blank minus"><span class="sr">Word to take away</span>
            <input id="in-minus" maxlength="16" spellcheck="false" autocapitalize="off" placeholder="take away"></label></span>
        <span class="grp"><span class="op op-plus" aria-hidden="true">+</span>
          <label class="blank plus"><span class="sr">Word to add</span>
            <input id="in-plus" maxlength="16" spellcheck="false" autocapitalize="off" placeholder="add"></label></span>
        <span class="grp"><span class="op" aria-hidden="true">=</span>
          <span class="w w-target" id="eq-target"></span></span>
        <button class="try" id="go" type="submit">Try</button>
      </form>
      <p class="status" id="status"></p>
      <p class="error" id="error" role="alert"></p>
      <p class="feedback" id="feedback" aria-live="polite"></p>
      <div class="stage" id="stage"></div>
      <ol class="tries" id="history"></ol>
    </section>
  </div>
  <dialog id="dlg"><button class="close" id="dlg-x" aria-label="Close">×</button><div id="dlg-body"></div></dialog>`;

export async function boot() {
  const app = $("#app");
  app.innerHTML = `<div class="loading"><p class="wordmark">Wordshift</p><p>Loading the dictionary</p>
    <div class="bar"><i id="load-bar"></i></div></div>`;
  let data;
  try {
    data = await C.loadGame((p) => ($("#load-bar").style.width = `${Math.round(p * 100)}%`));
  } catch {
    app.innerHTML = `<div class="loading"><p>The word list didn't load. Check your connection and reload the page.</p></div>`;
    return;
  }
  app.innerHTML = TEMPLATE;
  new Game(data).start();
}

class Game {
  constructor(data) {
    this.engine = data.engine;
    this.data = data;
    this.save = C.loadSave();
    this.count = data.puzzles.puzzles.length;
    this.busy = false;
  }

  // Unlimited play for now: puzzles run in order, a fresh game each time.
  // Nothing in progress is saved, so a reload also starts over.
  load(id) {
    this.id = ((id - 1) % this.count + this.count) % this.count + 1;
    this.save.pos = this.id;
    C.writeSave(this.save);
    this.puzzle = C.puzzleFor(this.data.puzzles, this.id);
    this.game = { attempts: [], hint: false, done: false };
    this.banned = C.bannedWords(this.engine, this.puzzle);
    const p = this.puzzle;
    $("#pid").textContent = `No. ${p.id} of ${this.count}`;
    $("#eq-start").textContent = p.start;
    $("#eq-target").textContent = p.target;
    $("#feedback").innerHTML = "";
    this.error("");
    for (const i of ["#in-minus", "#in-plus"]) { $(i).value = ""; this.fitBlank($(i)); }
    this.map.setPuzzle(p);
    this.map.restore([]);
    this.render();
  }

  next() {
    if (this.busy) return;
    if ($("#dlg").open) $("#dlg").close();
    sfx.pop();
    this.load(this.id + 1);
    $("#in-minus").focus();
  }

  async start() {
    this.soundLabel();
    this.map = new WordMap($("#stage"), { engine: this.engine, sfx });
    // Start where you left off, or at a puzzle asked for in the link (?p=7).
    const asked = +new URLSearchParams(location.search).get("p");
    this.load(asked >= 1 && asked <= this.count ? asked : this.save.pos || 1);

    $("#form").addEventListener("submit", (e) => this.submit(e));
    $("#b-help").onclick = () => this.showHelp();
    $("#b-stats").onclick = () => this.showStats();
    $("#b-skip").onclick = () => this.next();
    $("#b-sound").onclick = () => { setMuted(!isMuted()); this.soundLabel(); sfx.tap(); };
    $("#dlg-x").onclick = () => $("#dlg").close();
    $("#dlg").addEventListener("click", (e) => { if (e.target.id === "dlg") $("#dlg").close(); });
    for (const id of ["in-minus", "in-plus"]) {
      $(`#${id}`).addEventListener("input", (e) => { this.error(""); this.fitBlank(e.target); });
    }

    if (!this.save.seenIntro) {
      this.save.seenIntro = true;
      C.writeSave(this.save);
      await this.demo();
    }
    $("#in-minus").focus();
  }

  hydrate(a) {
    return { ...a, vectors: this.engine.combine(this.puzzle.start, a.minus, a.plus) };
  }

  // Blanks grow with the word, like writing on a line.
  fitBlank(input) {
    input.style.width = input.value.length > 5 ? `${input.value.length * 0.62 + 1.2}em` : "";
  }

  soundLabel() {
    $("#b-sound").textContent = isMuted() ? "Sound off" : "Sound on";
  }

  error(msg) {
    $("#error").textContent = msg;
  }

  // ---------- playing ----------

  async submit(e) {
    e.preventDefault();
    if (this.busy) return;
    if (this.game.done) return this.next();
    const minus = C.cleanWord($("#in-minus").value);
    const plus = C.cleanWord($("#in-plus").value);
    const ban = C.banReason(this.engine, this.puzzle, minus, plus);
    if (ban) {
      sfx.buzz();
      this.error(C.BAN_TEXT[ban.code](ban.word || ""));
      const field = ban.code === "empty" ? (!minus ? "#in-minus" : "#in-plus") : ban.word === plus && plus !== minus ? "#in-plus" : "#in-minus";
      this.wiggle($(field).parentElement);
      $(field).focus();
      if (["too_close", "target", "start"].includes(ban.code)) this.flagBanned(ban.word);
      return;
    }
    this.error("");
    this.busy = true;
    $("#form").classList.add("busy");
    $("#feedback").innerHTML = "";
    const a = C.playAttempt(this.engine, this.puzzle, minus, plus);
    await this.map.play(a, this.game.attempts.length);
    const { vectors, ...saved } = a;
    this.game.attempts.push(saved);
    if (a.score === 100 || this.game.attempts.length >= C.MAX_ATTEMPTS) {
      this.game.done = true;
      C.recordGame(this.save, this.game);
      this.save.pos = this.id + 1; // a reload goes on to the next puzzle
    }
    C.writeSave(this.save);
    this.feedback(a);
    this.render();
    for (const id of ["#in-minus", "#in-plus"]) { $(id).value = ""; this.fitBlank($(id)); }
    $("#form").classList.remove("busy");
    this.busy = false;
    if (this.game.done) {
      await sleep(a.score === 100 ? 1400 : 800);
      this.showEnd();
    } else {
      $("#in-minus").focus();
    }
  }

  async demo() {
    this.busy = true;
    $("#form").classList.add("busy");
    const note = document.createElement("p");
    note.className = "demo-note";
    note.textContent = "Here's how it works: king − man + woman lands on queen.";
    $("#stage").prepend(note);
    this.map.setPuzzle(DEMO);
    this.map.restore([]);
    await sleep(700);
    await this.map.play(C.playAttempt(this.engine, DEMO, "man", "woman"), 0);
    await sleep(1600);
    note.remove();
    this.map.setPuzzle(this.puzzle);
    this.map.restore(this.game.attempts.map((x) => this.hydrate(x)));
    $("#form").classList.remove("busy");
    this.busy = false;
    if (!this.game.done) $("#in-minus").focus();
  }

  feedback(a) {
    const p = this.puzzle;
    const text = a.score === 100
      ? `You made ${p.target}.` + (a.rivals?.length
        ? ` <span class="small">(${a.rivals.map(esc).join(" and ")} ${a.rivals.length === 1 ? "was" : "were"} just as close, so it counts.)</span>`
        : "")
      : `You made <b>${esc(a.result)}</b>. ${esc(cap(p.target))} is the ${ORD(a.rank)} closest word to it.`;
    $("#feedback").innerHTML = `<span class="grade t${a.tier}">${a.score}</span><span>${text} <em>${REMARK[a.tier]}</em></span>`;
  }

  render() {
    const g = this.game, p = this.puzzle, n = g.attempts.length;
    const left = C.MAX_ATTEMPTS - n;
    const solved = g.attempts.some((a) => a.score === 100);
    $("#status").textContent = g.done
      ? (solved ? `Solved in ${n} ${n === 1 ? "try" : "tries"}.` : "Out of tries.")
      : n === 0 ? `Turn ${p.start} into ${p.target}. You have 5 tries.` : `${left} ${left === 1 ? "try" : "tries"} left.`;
    $("#go").textContent = g.done ? "Next puzzle" : n ? `Try #${n + 1}` : "Try";
    $("#form").classList.toggle("locked", g.done);
    for (const id of ["#in-minus", "#in-plus"]) {
      $(id).disabled = g.done;
      $(id).placeholder = g.done ? "" : id === "#in-minus" ? "take away" : "add";
    }

    $("#history").innerHTML = g.attempts.map((a) => `
      <li class="t${a.tier}">
        <span class="sum">${esc(p.start)} <i class="m">− ${esc(a.minus)}</i> <i class="p">+ ${esc(a.plus)}</i> = <b>${esc(a.result)}</b></span>
        <span class="mark">${a.score}</span>
      </li>`).join("");

    // margin notes
    const notes = [];
    notes.push(`<div class="note"><h2>The change</h2><p>${esc(p.label)}</p></div>`);
    const all = [...this.banned.forms, ...this.banned.close];
    notes.push(`<div class="note banned"><h2>Not allowed</h2>
      <p>${all.map((w) => `<s data-w="${esc(w)}">${esc(w)}</s>`).join(" ")}</p>
      <p class="small">Plus anything that means almost the same as ${esc(p.target)}.</p></div>`);
    let hint;
    if (g.done) {
      hint = `<h2>Our answer</h2><p>${esc(p.start)} − ${esc(p.answer.minus)} + ${esc(p.answer.plus)} = ${esc(p.target)}</p>` +
        (n ? `<button type="button" class="textbtn" id="b-result">Show my result</button>` : "");
    } else {
      const ex = p.example;
      hint = `<h2>Stuck?</h2>` + (n >= 2
        ? `<p>The same trick with other words: ${esc(ex.start)} − ${esc(ex.minus)} + ${esc(ex.plus)} = ${esc(ex.result)}</p>`
        : `<p class="small">After two tries you get an example of the trick.</p>`);
      if (g.hint) {
        const mask = (w) => w[0] + "_".repeat(w.length - 1);
        hint += `<p>First letters: − ${mask(p.answer.minus)} + ${mask(p.answer.plus)}</p>`;
      } else if (n >= 3) {
        hint += `<button type="button" class="textbtn" id="b-letters">Show the first letters (costs ${C.HINT_COST} points)</button>`;
      }
    }
    notes.push(`<div class="note hint">${hint}</div>`);
    $("#margin").innerHTML = notes.join("");
    $("#b-letters")?.addEventListener("click", () => { g.hint = true; C.writeSave(this.save); sfx.pop(); this.render(); });
    $("#b-result")?.addEventListener("click", () => this.showEnd());
  }

  flagBanned(word) {
    const s = $(`#margin s[data-w="${CSS.escape(word)}"]`);
    if (!s) return;
    s.classList.remove("flag");
    void s.offsetWidth;
    s.classList.add("flag");
  }

  wiggle(node) {
    node.classList.remove("wiggle");
    void node.offsetWidth;
    node.classList.add("wiggle");
  }

  dialog(html) {
    $("#dlg-body").innerHTML = html;
    if (!$("#dlg").open) $("#dlg").showModal();
  }

  // ---------- dialogs ----------

  showHelp() {
    this.dialog(`
      <h2>How to play</h2>
      <p class="big">king − man + woman = queen</p>
      <p>Each puzzle has a start word and a target word. Fill in one word to take away and one word to add,
        so the start word turns into the target.</p>
      <p>Each try shows the word you made and how close it is. 100 means you made the target exactly;
        0 means you got no closer than the start word.</p>
      <p>You get five tries per puzzle. After two, you get an example of the trick. After three, you can see the
        first letters of the answer for ${C.HINT_COST} points. Then it's on to the next puzzle.</p>
      <p>The start word, the target word, and words that mean almost the same as the target are not allowed.
        They're listed in the margin.</p>
      <p><button type="button" class="try" id="b-demo">Play the example</button></p>`);
    $("#b-demo").onclick = () => { $("#dlg").close(); this.demo(); };
  }

  showStats() {
    const s = this.save.stats;
    const avg = s.played ? Math.round(s.total / s.played) : 0;
    this.dialog(`
      <h2>Your stats</h2>
      <dl class="stats">
        <div><dt>Played</dt><dd>${s.played || 0}</dd></div>
        <div><dt>Solved</dt><dd>${s.solved || 0}</dd></div>
        <div><dt>Solved in a row</dt><dd>${s.run || 0}</dd></div>
        <div><dt>Best run</dt><dd>${s.bestRun || 0}</dd></div>
        <div><dt>Average points</dt><dd>${avg}</dd></div>
      </dl>`);
  }

  showEnd() {
    const p = this.puzzle, g = this.game;
    const best = g.attempts.reduce((b, a) => (a.score > b.score ? a : b), g.attempts[0]);
    const won = best.score === 100;
    const url = location.origin + location.pathname + `?p=${p.id}`;
    const text = C.shareText(p, g, url);
    const hit = g.attempts.findIndex((a) => a.score === 100) + 1;
    const run = this.save.stats.run || 0;
    this.dialog(`
      <h2>${won ? `Solved in ${hit} ${hit === 1 ? "try" : "tries"}` : "Out of tries"}</h2>
      <p class="points"><span class="grade big t${best.tier}">${C.finalScore(g)}</span> points</p>
      ${g.attempts.length > 1 ? `<ol class="marks">${g.attempts.map((a) => `<li class="grade t${a.tier}">${a.score}</li>`).join("")}</ol>` : ""}
      ${won ? "" : `<p>Your best: ${esc(p.start)} − ${esc(best.minus)} + ${esc(best.plus)} = ${esc(best.result)}</p>`}
      ${won && best.minus === p.answer.minus && best.plus === p.answer.plus ? "<p>That's the answer we had in mind, too.</p>"
        : `<p>${won ? "Another way" : "Our answer"}: ${esc(p.start)} − ${esc(p.answer.minus)} + ${esc(p.answer.plus)} = ${esc(p.target)}</p>`}
      ${won && run > 1 ? `<p class="small">${run} solved in a row.</p>` : ""}
      <p class="actions"><button type="button" class="try" id="b-next">Next puzzle</button>
        <button type="button" class="textbtn" id="b-share">Copy result</button>
        <button type="button" class="textbtn" id="b-close">Back to the map</button></p>`);
    $("#b-next").onclick = () => this.next();
    $("#b-next").focus();
    $("#b-close").onclick = () => $("#dlg").close();
    $("#b-share").onclick = async (ev) => {
      sfx.pop();
      try {
        if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); ev.target.textContent = "Copied"; }
      } catch { /* share sheet closed */ }
    };
  }
}
