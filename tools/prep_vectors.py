"""Trim GloVe 2024 WikiGiga 300d to the most common clean English words and
pack them for the browser.

Output (game/public/data/):
  words.txt      one word per line, in frequency order (N_TOTAL words)
  vectors-a.bin  int8 rows for the first N_CORE words (results vocabulary, loaded first)
  vectors-b.bin  int8 rows for the rest (extra words players may type, loaded in background)
  Each row is 300 int8 values; normalise each row at load time.

Per-row scaling is dropped on purpose: the game only ever uses unit vectors,
and normalise(q * s) == normalise(q), so int8 rows are all we need.
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
from safetensors import safe_open

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data_raw" / "glove2024"
OUT = ROOT / "game" / "public" / "data"
N_CORE = 30000   # results come only from these common words
N_WORDS = 60000  # words a player may type

WORD_RE = re.compile(r"^[a-z]{2,15}$")

# Words that must never be typed or shown as a result (public daily game).
BLOCK = set("""
fuck fucking fucked fucker fuckers motherfucker shit shitty bullshit cunt cunts
bitch bitches bastard bastards whore whores slut sluts dick dicks cock cocks
pussy pussies penis vagina anal anus rape raped rapes rapist raping porn porno
pornography nude nudes naked orgasm sex sexy sexual blowjob dildo masturbation
nigger niggers nigga niggas faggot faggots fag fags dyke dykes tranny retard
retarded retards spic spics chink chinks kike kikes wetback gook gooks paki
coon coons negro negroes jap japs nazi nazis hitler isis jihad terrorist
terrorists suicide genocide pedophile pedophiles paedophile molest molested
molestation incest bestiality prostitute prostitutes hooker hookers ass asses
asshole assholes damn goddamn piss pissed crap tits boobs boob testicles semen
""".split())


def main():
    vocab = json.loads((RAW / "vocab.json").read_text(encoding="utf-8"))["tokens"]
    by_idx = sorted(vocab.items(), key=lambda kv: kv[1])

    picked = []  # (word, row index in safetensors)
    for word, idx in by_idx:
        if WORD_RE.match(word) and word not in BLOCK:
            picked.append((word, idx))
            if len(picked) == N_WORDS:
                break

    max_row = max(i for _, i in picked)
    with safe_open(str(RAW / "model.safetensors"), framework="numpy") as f:
        key = list(f.keys())[0]
        mat = f.get_slice(key)[: max_row + 1]
    rows = np.asarray(mat[[i for _, i in picked]], dtype=np.float32)

    norms = np.linalg.norm(rows, axis=1, keepdims=True)
    unit = rows / np.maximum(norms, 1e-9)
    scale = np.abs(unit).max(axis=1, keepdims=True) / 127.0
    q = np.clip(np.round(unit / scale), -127, 127).astype(np.int8)

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "words.txt").write_text("\n".join(w for w, _ in picked), encoding="utf-8", newline="\n")
    q[:N_CORE].tofile(OUT / "vectors-a.bin")
    q[N_CORE:].tofile(OUT / "vectors-b.bin")
    old = OUT / "vectors.bin"
    if old.exists():
        old.unlink()

    # Quantisation sanity check: cosine between original and int8 rows.
    qf = q.astype(np.float32)
    qf /= np.linalg.norm(qf, axis=1, keepdims=True)
    agree = (qf * unit).sum(axis=1)
    print(f"words={len(picked)} last='{picked[-1][0]}' (row {max_row})")
    print(f"int8 fidelity: min cos={agree.min():.4f} mean={agree.mean():.5f}")
    print(f"vectors-a.bin = {q[:N_CORE].nbytes / 1e6:.1f} MB, vectors-b.bin = {q[N_CORE:].nbytes / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
