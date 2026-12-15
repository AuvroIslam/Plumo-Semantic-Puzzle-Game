"""Python mirror of public/js/core.js. Keep the two in sync:
same vectors, same ban rules, same scoring."""
import math
from pathlib import Path

import numpy as np

DATA = Path(__file__).resolve().parents[1] / "public" / "data"
DIM = 300
N_CORE = 15000   # results vocabulary: the ball only lands on these common words
ROW = DIM * 3 // 4  # bytes per word: 300 six-bit numbers, packed 4 into 3 bytes
SUFFIXES = ("ing", "ed", "es", "s", "ly", "er", "est")


def pack6(q):
    """int8 rows in -31..31 -> packed bytes, 4 numbers in 3 bytes (same layout as unpack6 in core.js)."""
    u = (q.astype(np.int32) + 32).reshape(q.shape[0], -1, 4)
    x = u[..., 0] | (u[..., 1] << 6) | (u[..., 2] << 12) | (u[..., 3] << 18)
    out = np.stack([x & 255, (x >> 8) & 255, (x >> 16) & 255], axis=-1).astype(np.uint8)
    return out.reshape(q.shape[0], -1)


def unpack6(raw, n):
    g = np.frombuffer(raw, dtype=np.uint8).reshape(n, -1, 3).astype(np.int32)
    x = g[..., 0] | (g[..., 1] << 8) | (g[..., 2] << 16)
    vals = np.stack([x & 63, (x >> 6) & 63, (x >> 12) & 63, (x >> 18) & 63], axis=-1) - 32
    return vals.reshape(n, DIM).astype(np.float32)


class Engine:
    def __init__(self):
        self.words = (DATA / "words.txt").read_text(encoding="utf-8").split("\n")
        raw = (DATA / "vectors-a.bin").read_bytes() + (DATA / "vectors-b.bin").read_bytes()
        q = unpack6(raw, len(self.words))
        self.M = q / np.linalg.norm(q, axis=1, keepdims=True)
        self.R = self.M[:N_CORE]  # results vocabulary
        self.idx = {w: i for i, w in enumerate(self.words)}

    def vec(self, w):
        return self.M[self.idx[w]]

    def cos(self, a, b):
        return float(self.vec(a) @ self.vec(b))

    def combine(self, start, minus, plus):
        v = self.vec(start) - self.vec(minus) + self.vec(plus)
        return v / np.linalg.norm(v)

    def _sims(self, v, exclude):
        sims = self.R @ v
        for w in exclude:
            i = self.idx.get(w, N_CORE)
            if i < N_CORE:
                sims[i] = -9
        return sims

    def evaluate(self, v, target, exclude):
        """-> (result word, rank of target, cos(v, target))"""
        sims = self._sims(v, exclude)
        best = int(np.argmax(sims))
        t = self.idx[target]
        rank = int((sims > sims[t]).sum()) + 1
        return self.words[best], rank, float(sims[t])

    def base_rank(self, start, target):
        return self.evaluate(self.vec(start), target, [start])[1]

    def play(self, start, target, minus, plus):
        return self.evaluate(self.combine(start, minus, plus), target, [start, minus, plus])

    def judge(self, start, target, minus, plus, base_rank):
        """Score a try the way the game does, including the 'close enough' rule."""
        v = self.combine(start, minus, plus)
        sims = self._sims(v, [start, minus, plus])
        st = sims[self.idx[target]]
        rank = int((sims > st).sum()) + 1
        if is_solved(rank, float(sims.max() - st)):
            return 100
        return score(rank, base_rank)


# The words around a sum are often crowded (brother - boy + girl: daughter .789,
# cousin .778, sister .770). Count it as solved when the target is in the top
# SOLVE_RANK and within SOLVE_GAP of the closest word.
SOLVE_RANK = 3
SOLVE_GAP = 0.03


def is_solved(rank, gap):
    return rank <= SOLVE_RANK and gap <= SOLVE_GAP


def score(rank, base_rank):
    """100 = you made the target; 0 = no closer than the start word."""
    if rank <= 1:
        return 100
    if base_rank <= 1:
        return 0
    pct = 100 * math.log(base_rank / rank) / math.log(base_rank)
    return int(max(0, min(99, round(pct))))


def stem(w):
    for s in SUFFIXES:
        if w.endswith(s) and len(w) - len(s) >= 3:
            return w[: -len(s)]
    return w


def is_target_form(w, t):
    """The target itself or the target plus an ending (queen -> queens, queenly)."""
    return w == t or stem(w) == t


ROOT_SUFFIXES = ("ress", "ess", "ist", "ian", "ese", "ish", "ers", "er", "or", "est", "ed", "ing", "es", "s", "ly", "y", "e", "o")


def root(w):
    for s in ROOT_SUFFIXES:
        if w.endswith(s) and len(w) - len(s) >= 3:
            return w[: -len(s)]
    return w


def same_family(a, b):
    """Word-family shortcut: smallest/small, pianist/piano, actress/actor, russian/russia."""
    n = 0
    while n < min(len(a), len(b)) and a[n] == b[n]:
        n += 1
    ra = root(a)
    return n >= 5 or (n >= 4 and n >= 0.7 * min(len(a), len(b))) or (len(ra) >= 4 and ra == root(b))


def ban_reason(eng, puzzle, minus, plus):
    """None if allowed, else a reason code. puzzle needs start, target, maxPlus."""
    s, t = puzzle["start"], puzzle["target"]
    for w in (minus, plus):
        if w not in eng.idx:
            return "unknown"
        if w == s or is_target_form(w, t):
            return "shortcut"
        if same_family(w, s) or same_family(w, t):
            return "family"
    if minus == plus or stem(minus) == stem(plus):
        return "same"
    if eng.cos(plus, t) > puzzle["maxPlus"]:
        return "too_close"
    return None


# Solved answers earn a bonus for rarer words (word list is ordered by frequency).
RARE = [(12000, 50, "one in a million"), (4000, 25, "rare"), (0, 0, "nailed it")]


def points(eng, minus, plus, score_):
    if score_ < 100:
        return score_
    r = max(eng.idx[minus], eng.idx[plus])
    return 100 + next(bonus for cut, bonus, _ in RARE if r >= cut)
