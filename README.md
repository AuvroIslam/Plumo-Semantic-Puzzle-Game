# PLUMO

**One plus, one minus.** Change one word into another using one minus word and one plus word. That's where the name comes from: one plus, one minus.

`KING − MAN + WOMAN = QUEEN`

Every word carries features: a king is royal and male. Take one feature out and put another in, and you land on a new word.

Plumo is played as word golf. Each day has 5 holes. On each hole the start word is the tee and the target word is the pin, and you get **one swing**: a word to take away and a word to add.

- The first two holes are gentler and the last three are harder.
- **Shot clock: 30 seconds a hole.** In the last 10 seconds the clock turns red and ticks, and the screen edges pulse red. In the last 5 the pulse speeds up and the swing bar trembles. At zero, a legal swing you've typed is played for you; otherwise the hole scores 0 ("Out of time"). The clock runs in real time, so switching tabs doesn't stop it.
- The result card shows where you landed, your points, and a small track: the target's starting place among the closest words on the left, the hole (1st) on the right, and a ball that rolls to where your swing left it. The track uses the same log scale as the score, so the ball sits at your points.
- The day's total points are compared with a field of 2,000 computer players.

## A swing

- The word you take away is your first shot (red). The word you add is your second (blue).
- The ball then rolls to the nearest real word. If that word is the target, it drops in the hole.
- Every swing gets a named rank:

| Rank | Points |
|---|---|
| Way Off | 0–24 |
| Getting Warm | 25–49 |
| Solid | 50–74 |
| Close Call | 75–89 |
| So Close | 90–99 |
| Nailed It (in the hole) | 100 |
| Rare (in the hole, uncommon words) | 125 |
| One in a Million (in the hole, words almost nobody plays) | 150 |

The round report also gives the day a one-line verdict, from "Rough day" to "One in a million"

The course is drawn from the real numbers. Left to right is exactly how far your sum moved from the start word toward the target. Up and down is how far it strayed off that line, halved to fit.

Under the course, a column sum shows the actual numbers being subtracted and added.

After hole 5 you get the round report:
- your total;
- a score curve of the computer field, with you marked on it;
- a log of each hole, with the computer field's average for comparison;
- the pro's line (the intended answer) for every hole.

After that you can play one practice round a day: 3 holes (holes 1, 3 and 5 of a different day). It doesn't count toward your stats.

## Rules that keep it honest

- **No word-family shortcuts.** You can't use a word from the same family as the start or target word. That stops SMALLEST − SMALL + LARGE and PIANIST − PIANO + DRUM. The puzzles are attribute swaps instead: PIZZA − ITALY + JAPAN, THAMES − ENGLAND + FRANCE, FEDERER − TENNIS + GOLF.
- You can't use the start word, the target word or its forms, or a word that means almost the same as the target.
- **Close enough counts.** Word neighbourhoods are crowded: BROTHER − BOY + GIRL gives daughter 0.789, cousin 0.778, sister 0.770. A swing is in the hole if the target is in the top 3 and within 0.03 of the closest word.
- **Hints:** the Hint button on the hole card shows which feature to swap (−10 points). After that, the
  Example button shows the same trick with other words (−20 more).

## How the data is made

- **Word meanings** come from the [GloVe 2024](https://nlp.stanford.edu/projects/glove/) Wikipedia + Gigaword vectors (300 dimensions).
  - They are trimmed to the 60,000 most common words and packed as 6-bit numbers (`tools/pack_vectors.py`), which keeps 96% of every word's nearest neighbours.
  - Only the 15,000 most common words (3.4 MB) are needed before the first swing; the ball only lands on these. The rarer words players may type (10 MB) load in the background.
  - The front page appears immediately; its Play button fills up while the word map downloads.
  - Everything runs in the browser, with no server and no AI calls.
- **Puzzles** come from `tools/make_puzzles.py`, built from tables of (feature, thing) pairs. Every puzzle follows one rule: **A and B are related; the word you take away is a feature of A and the word you add is the matching feature of B.** Types: what it's made from (BREAD − WHEAT + GRAPE = WINE), workplaces (DOCTOR − HOSPITAL + SCHOOL = TEACHER), where it travels (BOAT − WATER + RAIL = TRAIN), where it lives (SHARK − OCEAN + JUNGLE = TIGER), gender (BROTHER − BOY + GIRL = SISTER), makers and their works, heads of groups, tools and their workers, and country swaps (capitals, leaders, rivers, carmakers, currencies). The target must be among the start word's 2,500 closest words, so A and B are always related. A day never has more than one country hole, and words with several everyday meanings (ring, pool, course...) are never used as start or target. A puzzle is kept only if:
  - the intended answer works with the same engine the game uses;
  - the start word isn't already near the target;
  - random word pairs score badly.
- **Difficulty and the score curve:** 2,000 computer players try every puzzle.
  - A quarter of them see the trick.
  - Some know the right kind of word but pick the wrong one.
  - The rest guess words that sit near the start and the target.

  Their average sets each hole's difficulty, and their round totals make the curve on the report.

## Run locally

```bash
python tools/serve.py           # then open http://127.0.0.1:8765 (no browser caching, so edits show on reload)
```

Deploy anywhere static (Vercel/Netlify: publish directory `public`, no build), or as its own container:

```bash
docker build -f deploy/Dockerfile -t plumo .
docker run -d --name plumo --restart unless-stopped -p 8090:80 plumo
```

The game opens on a title screen (Play today's round, How to play, Practice, Stats) with a silent practice swing
looping behind it. Add `?practice=3` to the address to skip it and play day 3 as a practice round (this uses up the day's practice round).

## Rebuild the data (optional)

```bash
# download NeuML/glove-2024-wikigiga (config.json, vocab.json, model.safetensors) into ../data_raw/glove2024/
python tools/prep_vectors.py     # writes public/data/words.txt, vectors-a.bin, vectors-b.bin
python tools/make_puzzles.py     # writes public/data/puzzles.json (daily rounds + computer field)
```

`tools/engine.py` is a Python copy of the engine in `public/js/core.js`. Keep the two in sync.

## Credits

- Word vectors: **GloVe 2024**, by the Stanford NLP Group ([report](https://arxiv.org/abs/2507.18103)). The vectors are released under the Public Domain Dedication & License (PDDL). We used the safetensors upload by NeuML on Hugging Face.
- Fonts: **Barlow** and **Barlow Condensed** by Jeremy Tribby, via Google Fonts (SIL Open Font License).
- Earlier looks are kept in `extras/`: a graph-paper notebook and a "Potion Lab". The 3D art there was modelled with **[Sculta](https://github.com/wrong-nebula/sculta)**.
- Everything else (code, puzzles, drawings, sounds synthesised with WebAudio) was made for this project.
