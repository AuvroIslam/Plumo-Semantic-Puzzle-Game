"""Generate and verify the daily rounds with the real engine -> public/data/puzzles.json

The idea of every puzzle: take a feature out of a word and put another one in.
Each table holds (feature, thing) rows, e.g. (italy, pizza), (japan, sushi).
Two rows give an "attribute swap" puzzle:
  form B  start=thing1 target=thing2  minus=feature1 plus=feature2
          PIZZA -> SUSHI   (- italy + japan)
For a few tables the other shape reads well too:
  form A  start=feature2 target=thing2  minus=feature1 plus=thing1
          BROTHER -> SISTER   (- son + daughter)

A puzzle is kept only if:
  * the intended answer really produces the target and passes the ban rules,
    including the word-family ban (no SMALLEST - SMALL + LARGE shortcuts);
  * the start word is not already next to the target;
  * random word pairs do badly, so you can't win by luck;
  * for form A, at least half of the other rows in the table also solve it.

Then 2,000 computer players try every puzzle (they guess words that sit near the start
and the target, like a person thinking of related words). Their average sets the
difficulty; each day gets 2 easier holes followed by 3 harder ones, and the players'
round totals become the score curve shown at the end.
"""
import json
import random
import sys
from itertools import permutations
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from engine import N_CORE, SOLVE_GAP, SOLVE_RANK, Engine, ban_reason, points, score  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "public" / "data" / "puzzles.json"
LAUNCH = "2026-12-10"
MIN_BASE = 4          # the start word must not already sit right next to the target
MAX_BASE = 2500       # ...but start and target must be related (target among the start's closest words)
COMMON = N_CORE       # start/target must be in the results vocabulary (loaded before the first swing)
ANSWER_MAX = N_CORE   # the intended answer words too, so they work before the rare words finish loading
MAX_NOISE = 12
MIN_NATURAL = 0.5
PER_TABLE = 16
HOLES = 5
N_BOTS = 2000
BIN = 10              # histogram bin width for round totals

# key: (label, rows as "feature thing")
TABLES = {
    "capital": ("Swap the country", """france paris, japan tokyo, italy rome, germany berlin, spain madrid,
        russia moscow, china beijing, egypt cairo, greece athens, england london, canada ottawa,
        australia canberra, korea seoul, thailand bangkok, kenya nairobi, peru lima, cuba havana,
        ireland dublin, portugal lisbon, austria vienna, turkey ankara, iran tehran, iraq baghdad,
        poland warsaw, sweden stockholm, norway oslo, vietnam hanoi, philippines manila, indonesia jakarta"""),
    "food": ("Swap the country", """italy pizza, japan sushi, mexico taco, india curry, germany sausage,
        spain paella, belgium waffle, russia vodka, scotland whisky, korea kimchi, greece feta,
        france croissant, switzerland fondue, vietnam pho, turkey kebab"""),
    "carmaker": ("Swap the country", """japan toyota, italy ferrari, germany bmw, america ford,
        france renault, sweden volvo, korea hyundai, india tata, britain jaguar"""),
    "leader": ("Swap the country", """america obama, russia putin, germany merkel, france macron,
        india modi, canada trudeau, cuba castro, venezuela chavez, britain thatcher, china mao,
        israel netanyahu, turkey erdogan"""),
    "composer": ("Swap the country", """austria mozart, germany beethoven, russia tchaikovsky, poland chopin,
        italy verdi, france debussy, hungary liszt, norway grieg, finland sibelius, czech dvorak"""),
    "painter": ("Swap the country", """spain picasso, netherlands rembrandt, france monet, norway munch,
        mexico kahlo, austria klimt, italy caravaggio, england turner, america warhol"""),
    "writer": ("Swap the country", """england shakespeare, russia tolstoy, spain cervantes, germany goethe,
        italy dante, ireland joyce, america hemingway, colombia marquez, japan murakami, france hugo"""),
    "river": ("Swap the country", """egypt nile, england thames, france seine, india ganges, china yangtze,
        germany rhine, russia volga, iraq euphrates, austria danube"""),
    "money": ("Swap the country", """japan yen, europe euro, india rupee, china yuan, russia ruble,
        mexico peso, america dollar, britain pound, switzerland franc, korea won"""),
    "athlete": ("Swap the sport", """tennis federer, golf woods, basketball jordan, boxing ali,
        football messi, chess kasparov, swimming phelps, cycling armstrong, sprinting bolt, baseball ruth"""),
    "founder": ("Swap the company", """microsoft gates, apple jobs, amazon bezos, facebook zuckerberg,
        tesla musk, disney walt, oracle ellison"""),
    "gender": ("Swap boy for girl", """man woman, male female, king queen, boy girl, brother sister, father mother,
        son daughter, uncle aunt, husband wife, prince princess, nephew niece, grandfather grandmother,
        emperor empress, god goddess, lord lady, monk nun, groom bride, boyfriend girlfriend"""),
    "work": ("Swap the job", """doctor hospital, teacher school, chef kitchen, pilot cockpit, judge court,
        priest church, farmer farm, librarian library, scientist laboratory, banker bank, waiter restaurant,
        professor university, monk monastery, soldier army, actor theater, nurse clinic"""),
    "maker": ("Swap the maker", """author book, director film, composer symphony, poet poem, painter painting,
        sculptor statue, architect building, singer song, playwright play, chef meal, photographer photo"""),
    "venue": ("Swap the sport", """tennis court, golf course, football stadium, boxing ring, swimming pool,
        skating rink, racing track, bowling alley, skiing slope"""),
    "gear": ("Swap the sport", """tennis racket, golf club, baseball bat, hockey stick, boxing gloves,
        swimming goggles, skiing skis, archery bow, fencing sword"""),
    "tool": ("Swap the worker", """painter brush, writer pen, carpenter hammer, surgeon scalpel,
        photographer camera, knight sword, archer bow, gardener shovel, barber scissors, fisherman net"""),
    "baby": ("Swap the animal", """dog puppy, cat kitten, cow calf, horse foal, sheep lamb, bear cub,
        frog tadpole, pig piglet, duck duckling, deer fawn, kangaroo joey, goose gosling"""),
    "home": ("Swap the animal", """bird nest, bee hive, dog kennel, horse stable, lion den, spider web,
        rabbit burrow, bear cave, pig sty, ant hill"""),
    "sound": ("Swap the animal", """dog bark, cat meow, lion roar, snake hiss, wolf howl, horse neigh,
        bee buzz, duck quack, owl hoot, cow moo, crow caw, frog croak"""),
    "group": ("Swap the animal", """wolf pack, bird flock, bee swarm, lion pride, cow herd, whale pod,
        fish school, ant colony, crow murder"""),
    # what it's made from: BREAD - wheat + grape = WINE
    "source": ("Swap what it's made from", """wheat bread, grape wine, bee honey, cow milk, barley beer,
        cocoa chocolate, apple cider, olive oil, sheep wool, silkworm silk, rice sake, sugarcane rum,
        corn popcorn, tomato ketchup, milk cheese, cream butter, potato chips, juniper gin, agave tequila,
        coffee espresso, tea chai, pig bacon, calf veal, deer venison"""),
    # where they work: DOCTOR - hospital + school = TEACHER
    "workplace": ("Swap the workplace", """hospital doctor, school teacher, kitchen chef, cockpit pilot,
        court judge, church priest, farm farmer, library librarian, laboratory scientist, bank banker,
        restaurant waiter, university professor, monastery monk, army soldier, theater actor, clinic nurse,
        prison guard, newspaper journalist, garage mechanic, bakery baker, salon hairdresser, studio artist,
        ship sailor, mine miner, office clerk, pharmacy pharmacist, gym trainer, embassy diplomat"""),
    # where it lives: SHARK - ocean + jungle = TIGER
    "habitat": ("Swap where it lives", """ocean shark, jungle tiger, desert camel, savanna lion,
        forest bear, river crocodile, farm cow, sky eagle, pond frog, swamp alligator,
        mountain goat, prairie bison, outback kangaroo, antarctica penguin, sea dolphin, meadow rabbit, barn owl"""),
    # where it travels: CAR - road + rail = TRAIN
    "vehicle": ("Swap where it travels", """road car, rail train, water boat, sky plane, ocean ship, snow sled,
        space rocket, underwater submarine, river canoe, highway truck, runway jet, ice skates"""),
    # when you eat it: BREAKFAST - morning + evening = DINNER
    "meal": ("Swap the time of day", """morning breakfast, noon lunch, evening dinner, afternoon tea,
        midnight snack, morning coffee, night supper"""),
    # how warm it is: SUMMER - hot + cold = WINTER
    "temperature": ("Swap the temperature", """hot summer, cold winter, hot desert, cold arctic, hot sun, cold moon,
        hot fire, cold ice, warm spring, cool autumn, hot coffee, cold beer, hot soup, cold salad"""),
    # how loud it is: WHISPER - quiet + loud = SHOUT
    "volume": ("Swap how loud it is", """quiet whisper, loud shout, quiet library, loud concert, quiet mouse,
        loud thunder, quiet hum, loud roar, quiet murmur, loud scream"""),
    "holiday": ("Swap the holiday", """christmas december, halloween october, valentine february,
        thanksgiving november, easter april"""),
    "wear": ("Swap the body part", """hand glove, foot shoe, head hat, neck scarf, finger ring, wrist watch,
        face mask, waist belt, eye patch"""),
    "route": ("Swap the ride", """car road, boat river, ship sea, plane sky, train track, submarine ocean,
        bike path, sled snow"""),
    "sense": ("Swap the body part", """eye see, ear hear, nose smell, tongue taste"""),
    "leaderof": ("Swap the group", """kingdom king, empire emperor, team captain, school principal,
        army general, orchestra conductor, tribe chief, church priest, company boss, band frontman"""),
}
# Only form B: the word you take away is always a feature of the start word, and the word you add is
# the matching feature of the target (KING - man + woman = QUEEN). Form A (WOMAN - man + king = QUEEN)
# takes away a word that isn't a feature of the start, which reads as nonsense.
# The gender table is written (male, female), so there form A is the natural one: BROTHER - man + woman = SISTER.
FORMS = {"gender": "A"}
# ...and the gender swap itself must be a plain gender word (man/woman, boy/girl, male/female), never another
# person: FATHER - king + queen = MOTHER takes away "king", which isn't a feature of a father.
GENERIC_GENDER = {("man", "woman"), ("boy", "girl"), ("male", "female")}
# Types that are all "swap the country": at most one of them per day.
COUNTRY = {k for k, (label, _) in TABLES.items() if label == "Swap the country"}
# Start/target words with more than one everyday meaning feel unfair (ring, pool...).
AMBIGUOUS = set("""ring course alley pool armstrong ruth jordan bolt jobs ali won pound franc play club bat
    bow net web stable den track pride murder slope rink glove chips drill key watch rod polar subject
    troops crew lima turkey china jaguar""".split())


def parse(text):
    return [tuple(p.split()) for p in text.replace("\n", " ").split(",") if p.strip()]


def shape(form, r1, r2):
    (x1, y1), (x2, y2) = r1, r2
    if form == "A":
        return {"start": x2, "target": y2, "minus": x1, "plus": y1}
    return {"start": y1, "target": y2, "minus": x1, "plus": x2}


class Field:
    """Computer players: they guess words that sit near the start word and the target."""

    def __init__(self, eng, rng):
        self.eng, self.rng = eng, rng
        self.common = list(range(3000))

    def near(self, w, k=60):
        sims = eng_sims = self.eng.R @ self.eng.vec(w)
        del eng_sims
        return [int(i) for i in np.argsort(-sims)[: k + 1] if self.eng.words[i] != w][:k]

    def play(self, p):
        # A mix of player types: 25% see the trick, 15% know the kind of word but pick
        # the wrong one, the rest guess from words that sit near the start and the target.
        eng, rng = self.eng, self.rng
        ns, nt = self.near(p["start"]), self.near(p["target"])
        am, ap = eng.idx[p["answer"]["minus"]], eng.idx[p["answer"]["plus"]]
        feats = [eng.idx[w] for w in p["_feats"] if w in eng.idx and w != p["answer"]["plus"]] or [ap]
        pairs = []
        while len(pairs) < N_BOTS:
            kind = rng.random()
            if kind < 0.25:
                m, pl = am, ap
            elif kind < 0.40:
                m, pl = am, rng.choice(feats)
            else:
                m = rng.choice(ns) if rng.random() < 0.75 else rng.choice(self.common)
                pl = rng.choice(nt) if rng.random() < 0.75 else rng.choice(self.common)
            mw, pw = eng.words[m], eng.words[pl]
            if ban_reason(eng, p, mw, pw):
                continue
            pairs.append((m, pl))
        s, t, ti = eng.vec(p["start"]), p["target"], eng.idx[p["target"]]
        out = np.zeros(N_BOTS, dtype=np.int32)
        for a in range(0, N_BOTS, 250):
            chunk = pairs[a:a + 250]
            M = np.array([m for m, _ in chunk]); PL = np.array([q for _, q in chunk])
            V = s[None, :] - eng.M[M] + eng.M[PL]
            V /= np.linalg.norm(V, axis=1, keepdims=True)
            sims = V @ eng.R.T
            rows = np.arange(len(chunk))
            sims[rows, eng.idx[p["start"]]] = -9
            sims[rows, np.minimum(M, N_CORE - 1)] = np.where(M < N_CORE, -9, sims[rows, np.minimum(M, N_CORE - 1)])
            sims[rows, np.minimum(PL, N_CORE - 1)] = np.where(PL < N_CORE, -9, sims[rows, np.minimum(PL, N_CORE - 1)])
            st = sims[rows, ti]
            rank = (sims > st[:, None]).sum(axis=1) + 1
            gap = sims.max(axis=1) - st
            for j, (m, q) in enumerate(chunk):
                sc = 100 if (rank[j] <= SOLVE_RANK and gap[j] <= SOLVE_GAP) else score(int(rank[j]), p["baseRank"])
                out[a + j] = points(eng, eng.words[m], eng.words[q], sc)
        return out


def main():
    eng = Engine()
    rng = random.Random(7)
    common = eng.words[:3000]
    pool = []
    for key, (label, text) in TABLES.items():
        rows = [r for r in parse(text) if all(w in eng.idx for w in r)]
        found, examples = [], []
        for form in FORMS.get(key, "B"):
            for r1, r2 in permutations(rows, 2):
                c = shape(form, r1, r2)
                if len(set(c.values())) < 4 or {c["start"], c["target"]} & AMBIGUOUS:
                    continue
                if key == "gender" and ((c["minus"], c["plus"]) not in GENERIC_GENDER
                                        or {c["start"], c["target"]} & {w for g in GENERIC_GENDER for w in g}):
                    continue
                if eng.idx[c["start"]] >= COMMON or eng.idx[c["target"]] >= COMMON:
                    continue
                if max(eng.idx[c["minus"]], eng.idx[c["plus"]]) >= ANSWER_MAX:
                    continue
                p = {"start": c["start"], "target": c["target"]}
                p["maxPlus"] = round(max(0.80, eng.cos(c["plus"], c["target"]) + 0.06), 3)
                if ban_reason(eng, p, c["minus"], c["plus"]):
                    continue
                base = eng.base_rank(c["start"], c["target"])
                # the intended answer must solve it under the same rule players get
                if eng.judge(c["start"], c["target"], c["minus"], c["plus"], max(base, 2)) != 100:
                    continue
                if eng.play(c["start"], c["target"], c["minus"], c["plus"])[1] == 1:
                    examples.append((form, c))  # hints only use exact sums
                if base < MIN_BASE or base > MAX_BASE:
                    continue
                found.append((form, c, p, base))
        by_common = sorted(examples, key=lambda e: max(eng.idx[w] for w in e[1].values()))
        kept = 0
        for form, c, p, base in sorted(found, key=lambda f: max(eng.idx[w] for w in f[1].values())):
            words = set(c.values())
            ex = next((ec for f2, ec in by_common if f2 == form and not (set(ec.values()) & words)), None)
            if not ex:
                continue
            noise = sum(eng.judge(c["start"], c["target"], *rng.sample(common, 2), base) for _ in range(30)) / 30
            if noise > MAX_NOISE:
                continue
            if form == "A":
                tries = [(x, y) for x, y in rows if len({c["start"], c["target"], x, y}) == 4 and not ban_reason(eng, p, x, y)]
                nat = sum(eng.judge(c["start"], c["target"], x, y, base) == 100 for x, y in tries) / max(1, len(tries))
                if nat < MIN_NATURAL:
                    continue
            pool.append({
                "type": key, "label": label, "start": c["start"], "target": c["target"],
                "maxPlus": p["maxPlus"], "baseRank": base,
                "answer": {"minus": c["minus"], "plus": c["plus"]},
                "example": {"start": ex["start"], "minus": ex["minus"], "plus": ex["plus"], "result": ex["target"]},
                "_feats": [x for x, _ in rows] if form == "B" else [y for _, y in rows],
            })
            kept += 1
            if kept >= PER_TABLE:
                break
        print(f"{key:9s} rows={len(rows):2d} verified={len(found):4d} kept={kept}")

    # a word may be a start or target at most twice in the whole set, and never the same pair twice
    seen, uniq, pairs = {}, [], set()
    rng.shuffle(pool)
    pool.sort(key=lambda p: p["type"] in COUNTRY)  # non-country puzzles claim their words first
    for p in pool:
        key = frozenset((p["start"], p["target"]))
        if key in pairs or seen.get(p["start"], 0) >= 2 or seen.get(p["target"], 0) >= 2:
            continue
        pairs.add(key)
        for w in (p["start"], p["target"]):
            seen[w] = seen.get(w, 0) + 1
        uniq.append(p)
    print(f"\n{len(uniq)} distinct puzzles; running {N_BOTS} computer players on each...")

    field = Field(eng, random.Random(11))
    for p in uniq:
        p["_bots"] = field.play(p)
        p["avg"] = round(float(p["_bots"].mean()), 1)
        p["solveRate"] = round(float((p["_bots"] >= 100).mean()), 3)

    # Easy half / hard half by the players' average; a day = 2 easy + 3 hard, no repeated type.
    uniq.sort(key=lambda p: -p["avg"])
    half = len(uniq) // 2

    def build(seed):
        r = random.Random(seed)
        easy, hard = uniq[:half], uniq[half:]
        r.shuffle(easy); r.shuffle(hard)
        days = []
        while True:
            day, types, words = [], set(), set()
            for src, n in ((easy, 2), (hard, 3)):
                got = 0
                for p in list(src):
                    if p["type"] in types or {p["start"], p["target"]} & words:
                        continue
                    if p["type"] in COUNTRY and types & COUNTRY:
                        continue
                    words |= {p["start"], p["target"]}
                    day.append(p); types.add(p["type"]); src.remove(p); got += 1
                    if got == n:
                        break
                if got < n:
                    return days
            day[:2] = sorted(day[:2], key=lambda p: -p["avg"])
            day[2:] = sorted(day[2:], key=lambda p: -p["avg"])
            days.append(day)

    # The greedy fill depends on order; try many orders and keep the one that makes the most days.
    days = max((build(s) for s in range(3000)), key=len)

    out_days = []
    for d, day in enumerate(days, 1):
        totals = sum(p["_bots"] for p in day)
        hist = np.bincount(np.minimum(totals // BIN, 75), minlength=76)
        out_days.append({
            "day": d,
            "holes": [{k: v for k, v in p.items() if not k.startswith("_")} for p in day],
            "field": {"bin": BIN, "counts": hist.tolist(), "n": N_BOTS, "avg": round(float(totals.mean()), 1)},
        })
        print(f"day {d:2d}: " + "  ".join(f"{p['start']}>{p['target']}({p['avg']:.0f})" for p in day)
              + f"   field avg {totals.mean():.0f}")
    OUT.write_text(json.dumps({"launch": LAUNCH, "holes": HOLES, "days": out_days}, ensure_ascii=False), encoding="utf-8")
    print(f"\n{len(out_days)} days -> {OUT}")


if __name__ == "__main__":
    main()
