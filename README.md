<p align="center">
  <a href="https://plumo-smoky.vercel.app"><img src="docs/banner.png" alt="Plumo: one plus, one minus. A laptop shows the game: cheese, minus mouse, plus candy, lands on chocolate." width="100%"></a>
</p>

<h3 align="center">A daily word game, played like mini golf.</h3>

<p align="center">
  <a href="https://plumo-smoky.vercel.app"><b>▶ Play it in your browser</b></a>
  &nbsp;·&nbsp;
  <a href="https://youtu.be/0-SuM9cM_54"><b>Watch the 80-second video</b></a>
</p>

## The idea

Turn one word into another by **taking one idea away** and **adding a new one**.

> **king** − man + woman = **queen**

A king is royal, and a man. Take away *man*, add *woman*, and you get a *queen*. One plus, one minus: that's **Plumo**.

## Watch it

<p align="center">
  <a href="https://youtu.be/0-SuM9cM_54"><img src="docs/video.png" alt="Watch the Plumo video on YouTube" width="720"></a>
</p>

## How to play

<table>
  <tr>
    <td width="50%"><img src="docs/laptop-type.png" alt="The game asks you to turn cheese into chocolate"></td>
    <td width="50%"><img src="docs/laptop-swing.png" alt="The ball flies from cheese, past mouse and candy, towards chocolate"></td>
  </tr>
  <tr>
    <td valign="top"><b>1. Pick two words.</b> Here you have to turn <i>cheese</i> into <i>chocolate</i>. Type one word to take away and one to add.</td>
    <td valign="top"><b>2. Swing.</b> The red shot is the word you took away. The blue shot is the word you added.</td>
  </tr>
  <tr>
    <td><img src="docs/laptop-land.png" alt="The result card says Rare, plus 125 points"></td>
    <td><img src="docs/laptop-score.png" alt="The round report shows 329 points, better than 83% of computer players"></td>
  </tr>
  <tr>
    <td valign="top"><b>3. See where you land.</b> The closer you get to the target word, the more points you score.</td>
    <td valign="top"><b>4. Finish the round.</b> Your total is compared with 2,000 computer players.</td>
  </tr>
</table>

**The rules**

- 5 holes a day, with one swing on each.
- You have 30 seconds a hole.
- You can't use the start word, the target word, or words just like them.
- Stuck? **Hint** costs 10 points. **Example** costs 20 more.

After your round you can play one 3-hole practice round a day.

## Scoring

| You get | Points | What it means |
|---|---|---|
| Way Off | 0–24 | Not this time |
| Getting Warm | 25–49 | Right direction |
| Solid | 50–74 | A good swing |
| Close Call | 75–89 | Near the hole |
| So Close | 90–99 | Just missed |
| **Nailed It** | **100** | In the hole |
| **Rare** | **125** | In the hole with uncommon words |
| **One in a Million** | **150** | In the hole with words almost nobody plays |

There is often more than one right answer. In the pictures above, *cheese − mouse + candy* works, and so does *cheese − milk + cocoa*.

## How it works

A computer can store the meaning of a word as a list of numbers, so words with similar meanings have similar numbers. Plumo does real maths on those numbers: it starts with your first word, subtracts one, adds the other, and finds the nearest real word. That's where your ball lands.

Everything runs in your browser. There's no account, no game server and no AI calls.

<details>
<summary><b>More about the game</b></summary>

- **The course is drawn from the real numbers.** Left to right is how far your swing moved from the start word towards the target. Up and down is how far it strayed off that line, halved to fit the screen.
- **Close enough counts.** A swing is in the hole if the target is among the 3 closest words and within 0.03 of the closest. *Brother − boy + girl* gives daughter 0.767, cousin 0.761 and sister 0.753, so sister counts.
- **No word-family shortcuts.** *Smallest − small + large* isn't allowed, because it only changes the spelling. Puzzles swap a real feature instead, such as *pizza − Italy + Japan*.
- **The clock.** It turns red for the last 10 seconds. At zero, a legal swing you've typed is played for you; otherwise the hole scores 0. Switching tabs doesn't stop it.
- **The round report** shows your total, the computer players' scores with yours marked, and an answer that works for every hole.

</details>

<details>
<summary><b>How the words and puzzles were made</b></summary>

**Words.** Meanings come from [GloVe 2024](https://nlp.stanford.edu/projects/glove/) (Wikipedia + Gigaword, 300 numbers per word). I kept the 60,000 most common words and packed them as 6-bit numbers, which keeps 96% of every word's nearest neighbours. The 15,000 most common words (3.4 MB) load first, and the ball only lands on these. The rest (10 MB) load in the background.

**Puzzles.** `tools/make_puzzles.py` builds them from pairs of things and their features. The word you take away is a feature of the start word, and the word you add is the matching feature of the target:

| Swap | Example |
|---|---|
| What it's made from | bread − wheat + grape = wine |
| Where they work | doctor − hospital + school = teacher |
| Where it travels | boat − water + rail = train |
| Where it lives | shark − ocean + jungle = tiger |

A puzzle is kept only if the intended answer works in the real game, the start word isn't already near the target, and random words score badly.

There are 7 rounds. After the seventh, the game loops back to the first.

**Computer players.** 2,000 simulated players try every puzzle. Some see the trick, some pick a nearly right word, and some just guess. Their averages set each hole's difficulty, and their totals make the curve on the round report.

</details>

## Run it yourself

You need Python 3. There's nothing to install or build.

```bash
git clone https://github.com/AuvroIslam/Plumo-Semantic-Puzzle-Game.git
cd Plumo-Semantic-Puzzle-Game
python tools/serve.py
```

Then open <http://127.0.0.1:8765>.

<details>
<summary><b>Put it online, or rebuild the data</b></summary>

**Vercel or Netlify:** publish the `public` folder, with no build step.

**Docker:**

```bash
docker build -f deploy/Dockerfile -t plumo .
docker run -d --name plumo --restart unless-stopped -p 8090:80 plumo
```

**Rebuild the words and puzzles:** download `config.json`, `vocab.json` and `model.safetensors` from NeuML/glove-2024-wikigiga on Hugging Face into `../data_raw/glove2024/`, then run:

```bash
python tools/prep_vectors.py     # the word list and word map
python tools/make_puzzles.py     # the daily rounds and computer players
```

`tools/engine.py` is a Python copy of the engine in `public/js/core.js`, so keep the two in sync.

**Jump to a round:** add `?practice=3` to the address to play day 3 as practice. This uses up that day's practice round.

</details>

**What's in this repo**

| Folder | What's inside |
|---|---|
| `public/` | The game itself |
| `tools/` | Scripts that make the word map and puzzles |
| `deploy/` | Docker setup |
| `docs/` | Pictures for this page |
| `extras/` | Earlier looks: a graph-paper notebook and a "Potion Lab" |

## Credits

- **Word meanings:** GloVe 2024 by the Stanford NLP Group ([report](https://arxiv.org/abs/2507.18103)), released under the PDDL. I used NeuML's upload on Hugging Face.
- **Fonts:** Barlow and Barlow Condensed by Jeremy Tribby (SIL Open Font License).
- **3D art in `extras/`:** modelled with [Sculta](https://github.com/wrong-nebula/sculta).
- **Narrator voice in the video:** Kokoro text-to-speech.
- Everything else (code, puzzles, drawings and sounds) was made for this project.

Made for [Meltdown Hacks](https://meltdown-hacks.devpost.com/) 2026.
