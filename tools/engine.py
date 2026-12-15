"""Python mirror of public/js/core.js. Keep the two in sync:
same vectors, same ban rules, same scoring."""
import math
from pathlib import Path

import numpy as np

DATA = Path(__file__).resolve().parents[1] / "public" / "data"
DIM = 300
N_CORE = 30000
SUFFIXES = ("ing", "ed", "es", "s", "ly", "er", "est")


class Engine:
    def __init__(self):
        self.words = (DATA / "words.txt").read_text(encoding="utf-8").split("\n")
        a = np.fromfile(DATA / "vectors-a.bin", dtype=np.int8)
        b = np.fromfile(DATA / "vectors-b.bin", dtype=np.int8)
        q = np.concatenate([a, b]).astype(np.float32).reshape(len(self.words), DIM)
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
