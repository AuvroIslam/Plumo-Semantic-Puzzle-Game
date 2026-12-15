"""Shrink the word map for fast loading: 6-bit numbers, packed 4 to 3 bytes.

Reads the int8 rows made by prep_vectors.py (vectors-a.bin + vectors-b.bin, 300 numbers a word),
rescales each row to whole numbers -31..31, and packs them:
  vectors-a.bin  the first N_CORE words (the results vocabulary, needed before the first swing)
  vectors-b.bin  the rest (rarer words players may type, loaded in the background)
Each row is 225 bytes. Only the direction of a row matters (the game normalises every row), so the
per-row scale is dropped. 6-bit keeps 96% of each word's 10 nearest neighbours the same as int8.

    python tools/prep_vectors.py      # once, from the raw GloVe download (int8, 300 per word)
    python tools/pack_vectors.py      # then pack; run make_puzzles.py afterwards
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from engine import DATA, DIM, N_CORE, pack6  # noqa: E402


def main():
    words = (DATA / "words.txt").read_text(encoding="utf-8").split("\n")
    a = np.fromfile(DATA / "vectors-a.bin", dtype=np.int8)
    b = np.fromfile(DATA / "vectors-b.bin", dtype=np.int8)
    q = np.concatenate([a, b]).astype(np.float32)
    if q.size != len(words) * DIM:
        sys.exit("vectors-a/b.bin are not the int8 files from prep_vectors.py (already packed?)")
    q = q.reshape(len(words), DIM)
    q6 = np.round(q / np.abs(q).max(axis=1, keepdims=True) * 31).astype(np.int8)
    packed = pack6(q6)
    (DATA / "vectors-a.bin").write_bytes(packed[:N_CORE].tobytes())
    (DATA / "vectors-b.bin").write_bytes(packed[N_CORE:].tobytes())
    print(f"vectors-a.bin {N_CORE} words, {N_CORE * packed.shape[1] / 1e6:.2f} MB")
    print(f"vectors-b.bin {len(words) - N_CORE} words, {(len(words) - N_CORE) * packed.shape[1] / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
