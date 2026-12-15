// Core engine: word vectors, scoring, ban rules, daily puzzle, saved progress.
// Mirrors tools/engine.py — keep both in sync.

export const DIM = 300;
export const N_CORE = 15000; // results only come from these common words
const ROW = (DIM * 3) / 4; // bytes per word in the files: 300 six-bit numbers, packed 4 into 3 bytes
export const FEATURE_COST = 10; // the Hint button: which feature to swap
export const HINT_COST = 20; // then the Example button: an example answer
const SUFFIXES = ["ing", "ed", "es", "s", "ly", "er", "est"];
const DAY = 86400000;

// ---------- loading ----------

// `size` is the file's real (uncompressed) size, known from the word count. Hosts that compress or
// stream the file send no usable content-length, so progress is measured against `size` instead.
async function fetchBytes(url, onProgress, size) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url}`);
  if (!res.body) return new Int8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
    onProgress?.(Math.min(1, got / size), got);
  }
  const out = new Int8Array(got);
  let at = 0;
  for (const p of parts) { out.set(new Int8Array(p.buffer, p.byteOffset, p.byteLength), at); at += p.byteLength; }
  return out;
}

// Unpack 6-bit numbers (4 in 3 bytes, same layout as pack6 in tools/engine.py) into -31..31.
export function unpack6(bytes) {
  const out = new Int8Array((bytes.length / 3) * 4);
  for (let i = 0, j = 0; i < bytes.length; i += 3, j += 4) {
    const x = (bytes[i] & 255) | ((bytes[i + 1] & 255) << 8) | ((bytes[i + 2] & 255) << 16);
    out[j] = (x & 63) - 32;
    out[j + 1] = ((x >> 6) & 63) - 32;
    out[j + 2] = ((x >> 12) & 63) - 32;
    out[j + 3] = ((x >> 18) & 63) - 32;
  }
  return out;
}

const DATA_DIR = new URL("../data/", import.meta.url);

// The small files: enough to show the front page right away.
export async function loadMeta() {
  const [wordsTxt, puzzles] = await Promise.all([
    fetch(new URL("words.txt", DATA_DIR)).then((r) => { if (!r.ok) throw new Error("words"); return r.text(); }),
    // always check for a newer puzzle file, so an old cached copy never serves stale rounds
    fetch(new URL("puzzles.json", DATA_DIR), { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error("puzzles"); return r.json(); }),
  ]);
  return { words: wordsTxt.trim().split(/\r?\n/), puzzles };
}

// The word map: needed before the first swing. It downloads while the front page is up.
export async function loadEngine(words, onProgress) {
  const qa = await fetchBytes(new URL("vectors-a.bin", DATA_DIR), onProgress, N_CORE * ROW);
  const engine = new Engine(words, unpack6(qa));
  // Extra (rarer) words players may type: load quietly in the background.
  engine.extraReady = fetchBytes(new URL("vectors-b.bin", DATA_DIR), null, (words.length - N_CORE) * ROW)
    .then((qb) => engine.addExtra(unpack6(qb)))
    .catch(() => {});
  return engine;
}

// ---------- engine ----------

export class Engine {
  constructor(words, qa) {
    this.words = words;
    this.index = new Map(words.map((w, i) => [w, i]));
    this.q = new Int8Array(words.length * DIM);
    this.q.set(qa, 0);
    this.inv = new Float32Array(words.length);
    this.loaded = N_CORE;
    this._norms(0, N_CORE);
  }

  addExtra(qb) {
    this.q.set(qb, N_CORE * DIM);
    this._norms(N_CORE, this.words.length);
    this.loaded = this.words.length;
  }

  _norms(from, to) {
    const q = this.q;
    for (let i = from; i < to; i++) {
      let s = 0;
      for (let k = i * DIM, e = k + DIM; k < e; k++) s += q[k] * q[k];
      this.inv[i] = 1 / Math.sqrt(s || 1);
    }
  }

  has(word) {
    const i = this.index.get(word);
    return i !== undefined && i < this.loaded;
  }

  vec(word) {
    const i = this.index.get(word);
    const out = new Float32Array(DIM);
    const s = this.inv[i];
    for (let k = 0, b = i * DIM; k < DIM; k++) out[k] = this.q[b + k] * s;
    return out;
  }

  cos(a, b) {
    return dot(this.vec(a), this.vec(b));
  }

  // Similarity of v to every common word; returns best word, target rank, top-5 nearby.
  evaluate(v, target, exclude) {
    const ex = new Set(exclude.map((w) => this.index.get(w)));
    const q = this.q, inv = this.inv;
    const sims = new Float32Array(N_CORE);
    for (let i = 0; i < N_CORE; i++) {
      let s = 0;
      for (let k = 0, b = i * DIM; k < DIM; k++) s += v[k] * q[b + k];
      sims[i] = ex.has(i) ? -9 : s * inv[i];
    }
    const t = this.index.get(target);
    const st = sims[t];
    let rank = 1;
    const top = []; // [sim, i], kept sorted, length <= 5
    for (let i = 0; i < N_CORE; i++) {
      const s = sims[i];
      if (s > st) rank++;
      if (top.length < 5 || s > top[top.length - 1][0]) {
        top.push([s, i]);
        top.sort((a, b) => b[0] - a[0]);
        if (top.length > 5) top.pop();
      }
    }
    return { result: this.words[top[0][1]], rank, sim: st, gap: top[0][0] - st, near: top.map(([, i]) => this.words[i]) };
  }

  combine(start, minus, plus) {
    const s = this.vec(start), m = this.vec(minus), p = this.vec(plus);
    const raw = new Float32Array(DIM);
    for (let k = 0; k < DIM; k++) raw[k] = s[k] - m[k] + p[k];
    return { s, m, p, raw, v: normalize(raw) };
  }
}

export function dot(a, b) {
  let s = 0;
  for (let k = 0; k < a.length; k++) s += a[k] * b[k];
  return s;
}

export function normalize(a) {
  const n = Math.sqrt(dot(a, a)) || 1;
  const out = new Float32Array(a.length);
  for (let k = 0; k < a.length; k++) out[k] = a[k] / n;
  return out;
}

// ---------- rules & scoring ----------

export function cleanWord(w) {
  return (w || "").toLowerCase().replace(/[^a-z]/g, "");
}

function stem(w) {
  for (const s of SUFFIXES) if (w.endsWith(s) && w.length - s.length >= 3) return w.slice(0, -s.length);
  return w;
}

const isTargetForm = (w, t) => w === t || stem(w) === t;

const ROOT_SUFFIXES = ["ress", "ess", "ist", "ian", "ese", "ish", "ers", "er", "or", "est", "ed", "ing", "es", "s", "ly", "y", "e", "o"];
function root(w) {
  for (const s of ROOT_SUFFIXES) if (w.endsWith(s) && w.length - s.length >= 3) return w.slice(0, -s.length);
  return w;
}

/** Same word family: smallest/small, pianist/piano, actress/actor, russian/russia. */
export function sameFamily(a, b) {
  let n = 0;
  while (n < Math.min(a.length, b.length) && a[n] === b[n]) n++;
  const ra = root(a);
  return n >= 5 || (n >= 4 && n >= 0.7 * Math.min(a.length, b.length)) || (ra.length >= 4 && ra === root(b));
}

/** null if allowed, else { code, word, other } */
export function banReason(engine, puzzle, minus, plus) {
  for (const w of [minus, plus]) {
    if (!w) return { code: "empty", word: w };
    if (!engine.has(w)) {
      const pending = engine.index.has(w) && engine.loaded < engine.words.length;
      return { code: pending ? "loading" : "unknown", word: w };
    }
    if (w === puzzle.start) return { code: "start", word: w };
    if (isTargetForm(w, puzzle.target)) return { code: "target", word: w };
    for (const x of [puzzle.start, puzzle.target]) if (sameFamily(w, x)) return { code: "family", word: w, other: x };
  }
  if (minus === plus || stem(minus) === stem(plus)) return { code: "same", word: plus };
  if (engine.cos(plus, puzzle.target) > puzzle.maxPlus) return { code: "too_close", word: plus };
  return null;
}

export const BAN_TEXT = {
  empty: () => "Fill in both blanks: one feature to take away, one to add.",
  loading: (w) => `"${w}" is still loading. Try again in a second.`,
  unknown: (w) => `We don't know "${w}". Try a more common word.`,
  start: (w) => `"${w}" is the start word, so it can't be used.`,
  target: (w) => `"${w}" is off limits: that's the answer itself.`,
  family: (w, o) => `"${w}" is from the same word family as "${o}". Swap a feature, not the word.`,
  same: () => "The two blanks need different words.",
  too_close: (w) => `"${w}" means nearly the same as the answer. Get there another way.`,
};

/** Words that can't be used: start, target, the target's forms, word families, near-duplicates. */
export function bannedWords(engine, puzzle) {
  const forms = [puzzle.start, puzzle.target];
  const family = [];
  for (let i = 0; i < engine.words.length; i++) {
    const w = engine.words[i];
    if (w === puzzle.start || w === puzzle.target) continue;
    if (isTargetForm(w, puzzle.target)) forms.push(w);
    else if (family.length < 8 && (sameFamily(w, puzzle.start) || sameFamily(w, puzzle.target))) family.push(w);
  }
  const t = engine.vec(puzzle.target);
  const close = [];
  for (let i = 0; i < N_CORE; i++) {
    const w = engine.words[i];
    if (forms.includes(w) || family.includes(w)) continue;
    let s = 0;
    for (let k = 0, b = i * DIM; k < DIM; k++) s += t[k] * engine.q[b + k];
    s *= engine.inv[i];
    if (s > puzzle.maxPlus) close.push([s, w]);
  }
  close.sort((a, b) => b[0] - a[0]);
  return { forms, family, close: close.slice(0, 6).map(([, w]) => w) };
}

/** 100 = you made the target; 0 = no closer than the start word. */
export function score(rank, baseRank) {
  if (rank <= 1) return 100;
  if (baseRank <= 1) return 0;
  const pct = (100 * Math.log(baseRank / rank)) / Math.log(baseRank);
  return Math.max(0, Math.min(99, Math.round(pct)));
}

// Every swing gets a named rank. Holed shots are ranked by how rare the words were
// (the word list is ordered by how common words are), so rarer routes earn more.
export const RANKS = [
  { name: "Way Off", min: 0, line: "Nowhere near. Plenty of course left.", emoji: "⬛" },
  { name: "Getting Warm", min: 25, line: "Headed the right way.", emoji: "🟫" },
  { name: "Solid", min: 50, line: "Right down the fairway.", emoji: "🟩" },
  { name: "Close Call", min: 75, line: "On the green. Nearly there.", emoji: "🟨" },
  { name: "So Close", min: 90, line: "Rattled the cup and spun out.", emoji: "🟧" },
  { name: "Nailed It", rare: 0, bonus: 0, line: "In the hole, with the words most people reach for.", emoji: "⛳" },
  { name: "Rare", rare: 4000, bonus: 25, line: "In the hole with an uncommon pick. Nice.", emoji: "💎" },
  { name: "One in a Million", rare: 12000, bonus: 50, line: "In the hole with words almost nobody plays.", emoji: "🌟" },
];

// A one-line verdict for the day's total.
export const VERDICTS = [
  [0, "Rough day. The course will be here tomorrow."],
  [150, "Solid round. Right there with the pack."],
  [250, "Rare form. Ahead of most of the field."],
  [350, "A deep round. Few go this well."],
  [450, "One in a million. Frame this scorecard."],
];
export const verdictFor = (total) => VERDICTS.filter(([min]) => total >= min).at(-1)[1];

function rankOf(engine, minus, plus, sc) {
  if (sc < 100) return [4, 3, 2, 1, 0].find((i) => sc >= RANKS[i].min);
  const r = Math.max(engine.index.get(minus), engine.index.get(plus));
  return [7, 6, 5].find((i) => r >= RANKS[i].rare);
}

// The words around a sum are often crowded (brother - boy + girl: daughter .789,
// cousin .778, sister .770). Count it as solved when the target is in the top
// SOLVE_RANK and within SOLVE_GAP of the closest word.
export const SOLVE_RANK = 3;
export const SOLVE_GAP = 0.03;

export function playAttempt(engine, puzzle, minus, plus) {
  const c = engine.combine(puzzle.start, minus, plus);
  const ev = engine.evaluate(c.v, puzzle.target, [puzzle.start, minus, plus]);
  let out;
  if (ev.rank <= SOLVE_RANK && ev.gap <= SOLVE_GAP) {
    // Close enough: land on the target, but remember the words that tied with it.
    out = { minus, plus, ...ev, result: puzzle.target, rivals: ev.near.slice(0, ev.rank - 1), score: 100 };
  } else {
    out = { minus, plus, ...ev, score: score(ev.rank, puzzle.baseRank) };
  }
  out.tier = rankOf(engine, minus, plus, out.score);
  out.points = out.score + (RANKS[out.tier].bonus || 0);
  out.vectors = c;
  return out;
}

// ---------- the daily round ----------

export function todayId(launch) {
  const [y, m, d] = launch.split("-").map(Number);
  const start = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(1, Math.round((today - start) / DAY) + 1);
}

/** Day n's five holes (the generated days repeat in a cycle). */
export function roundFor(data, n) {
  const d = data.days[(n - 1) % data.days.length];
  return { n, field: d.field, holes: d.holes.map((h, i) => ({ ...h, hole: i + 1 })) };
}

export function msToMidnight() {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1) - n;
}

/** Share of the computer field whose round total is below yours (0..1). */
export function beatShare(field, total) {
  const { bin, counts, n } = field;
  const k = Math.min(counts.length - 1, Math.floor(total / bin));
  let below = 0;
  for (let i = 0; i < k; i++) below += counts[i];
  below += counts[k] * ((total % bin) / bin);
  return below / n;
}

// ---------- saved progress ----------

const KEY = "wordshift.v3"; // v3: five holes a day, one swing each

export function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.days) return s;
  } catch { /* fall through */ }
  return { days: {}, stats: {} };
}

export function writeSave(save) {
  localStorage.setItem(KEY, JSON.stringify(save));
}

export function holePoints(h) {
  // hintCost is what this hole's hints cost; older saves only have hint: true for the example
  return h ? Math.max(0, h.points - (h.hintCost ?? (h.hint ? HINT_COST : 0))) : 0;
}

export function roundTotal(holes) {
  return holes.reduce((t, h) => t + holePoints(h), 0);
}

export function recordRound(save, n, total) {
  const st = save.stats;
  if (st.lastDay === n) return;
  st.played = (st.played || 0) + 1;
  st.total = (st.total || 0) + total;
  st.best = Math.max(st.best || 0, total);
  st.streak = st.lastDay === n - 1 ? (st.streak || 0) + 1 : 1;
  st.bestStreak = Math.max(st.bestStreak || 0, st.streak);
  st.lastDay = n;
}

export function shareText(n, holes, total, beat, url, practice = false) {
  const marks = holes.map((h) => (h ? RANKS[h.tier].emoji : "▫️")).join("");
  if (practice || beat == null) return `Plumo practice ⛳ ${total} points\n${marks}\n${url}`;
  return `Plumo #${n} ⛳ ${total} points\n${marks}  better than ${Math.round(beat * 100)}% of the computer field\n${url}`;
}

// Stable pseudo-random number in [0,1) for a word (colours, angles).
export function hash01(word) {
  let h = 2166136261;
  for (const ch of word) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}
