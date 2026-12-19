"""Impostor puzzle generator.

  python3 puzzles/generate.py            -> puzzles/candidates.json (for human review)
  python3 puzzles/generate.py --publish  -> app/data/puzzles.json from puzzles/curated.json

A puzzle is three common English words from one proto-language family plus one decoy:
a common English word that looks like one of them but has no link to that family.
Run after pipeline/build.py (it reads app/data).
"""
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "pipeline"))
sys.path.insert(0, os.path.join(HERE, "..", "pipeline", "tests"))
from test_golden import DATA, Data  # noqa: E402

MIN_POP = 6          # log2 bucket of translation count (>= 32 translations)
EPOCH = "2026-12-18"


def lev(a, b):
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def looks_like(a, b):
    """How much b visually resembles a (higher = more tempting decoy)."""
    if a == b:
        return 0
    d = lev(a, b)
    pre = len(os.path.commonprefix([a, b]))
    suf = len(os.path.commonprefix([a[::-1], b[::-1]]))
    score = 0
    if d <= 2:
        score += 3 - d + 1
    if a in b or b in a:
        score += 2
    score += max(pre, suf) * 0.6
    return score if (d <= 2 or max(pre, suf) >= 4) else 0


def common_words(d):
    out = {}
    for fn in glob.glob(os.path.join(DATA, "idx", "*.json")):
        with open(fn, encoding="utf-8") as f:
            for e in json.load(f):
                if e[1] != "en" or len(e) < 4 or e[3] < MIN_POP:
                    continue
                w = e[0]
                if not w.isalpha() or not w.islower() or not 3 <= len(w) <= 10:
                    continue
                out[w] = (e[2], e[3])
    return out


def node_set(fam):
    return {n[1] for n in fam["n"] if n[0] == "en"}


def generate():
    d = Data()
    words = common_words(d)
    print("common words:", len(words))
    by_fam = {}
    for w, (fids, pop) in words.items():
        by_fam.setdefault(fids[0], []).append((pop, w))
    cands = []
    for fid, ws in by_fam.items():
        if len(ws) < 3:
            continue
        fam = d.family(fid)
        root = fam["n"][0]
        if not root[0].endswith("-pro"):
            continue
        ws.sort(reverse=True)
        kin = []
        for _pop, w in ws:
            if all(lev(w, k) >= 3 and not (w.startswith(k) or k.startswith(w)) for k in kin):
                kin.append(w)
            if len(kin) == 3:
                break
        if len(kin) < 3:
            continue
        members = node_set(fam)
        best = None
        for w, (fids, pop) in words.items():
            if w in members or fid in fids:
                continue
            s = max(looks_like(k, w) for k in kin)
            if s <= 0:
                continue
            s += pop * 0.15
            if best is None or s > best[0]:
                best = (s, w, fids[0])
        if not best:
            continue
        _s, decoy, dfid = best
        dfam = d.family(dfid)
        droot = dfam["n"][0]
        if droot[:2] == root[:2]:
            continue
        cands.append({
            "kin": kin, "decoy": decoy, "score": round(best[0], 2),
            "root": [root[0], root[1], root[2] if len(root) > 2 and root[2] else ""],
            "iroot": [droot[0], droot[1], droot[2] if len(droot) > 2 and droot[2] else ""],
        })
    cands.sort(key=lambda c: -c["score"])
    out = os.path.join(HERE, "candidates.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(cands, f, ensure_ascii=False, indent=1)
    print("wrote %d candidates to %s" % (len(cands), out))


def publish():
    """Resolve the curated list against the current build (family ids change per build)."""
    d = Data()
    with open(os.path.join(HERE, "curated.json"), encoding="utf-8") as f:
        curated = json.load(f)
    puzzles = []
    for c in curated:
        kin_e = d.lookup("en", c["kin"][0])
        imp_e = d.lookup("en", c["decoy"])
        if not kin_e or not imp_e:
            print("skip (missing):", c["kin"], c["decoy"])
            continue
        # Use the first of the word's families that holds all three kin and not the decoy.
        fid = None
        for f in kin_e[0][2]:
            members = node_set(d.family(f))
            if all(k in members for k in c["kin"]) and c["decoy"] not in members:
                fid = f
                break
        imp_fams = set(imp_e[0][2])
        if fid is None or fid in imp_fams:
            print("skip (not supported by the data):", c["kin"], c["decoy"])
            continue
        fam = d.family(fid)
        ifid = imp_e[0][2][0]
        iroot = d.family(ifid)["n"][0]
        root = fam["n"][0]
        words = c["kin"] + [c["decoy"]]
        puzzles.append({
            "w": words, "imp": 3, "fid": fid, "ifid": ifid,
            "root": [root[0], root[1], (root[2] if len(root) > 2 and root[2] else "")],
            "iroot": [iroot[0], iroot[1], (iroot[2] if len(iroot) > 2 and iroot[2] else "")],
        })
    with open(os.path.join(DATA, "puzzles.json"), "w", encoding="utf-8") as f:
        json.dump({"epoch": EPOCH, "puzzles": puzzles}, f, ensure_ascii=False, separators=(",", ":"))
    print("published %d puzzles" % len(puzzles))


if __name__ == "__main__":
    publish() if "--publish" in sys.argv else generate()
