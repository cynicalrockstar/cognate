"""Golden etymologies: well-established facts the built data must reproduce.

Each case says: English WORD has ANCESTOR (lang, word) somewhere up its family tree,
using only what the app itself loads (app/data). Run after build.py:

    python3 -m unittest pipeline/tests/test_golden.py -v
"""
import json
import os
import sys
import unittest
from collections import defaultdict, deque

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, ".."))
from common import fold, norm_word  # noqa: E402
from build import prefix_of  # noqa: E402

DATA = os.path.join(HERE, "..", "..", "app", "data")

GOLDEN = [
    ("guest", "ine-pro", "*gʰóstis"), ("guest", "non", "gestr"),
    ("host", "la", "hospes"), ("hostile", "la", "hostis"), ("hospital", "la", "hospes"),
    ("hotel", "fr", "hôtel"), ("salary", "la", "salārium"), ("salt", "ine-pro", "*sḗh₂l"),
    ("disaster", "it", "disastro"), ("window", "non", "vindauga"),
    ("father", "ine-pro", "*ph₂tḗr"), ("paternal", "la", "pater"),
    ("mother", "ine-pro", "*méh₂tēr"), ("brother", "ine-pro", "*bʰréh₂tēr"),
    ("night", "ine-pro", "*nókʷts"), ("star", "ine-pro", "*h₂stḗr"),
    ("heart", "ine-pro", "*ḱérd"), ("cardiac", "grc", "καρδία"),
    ("water", "ine-pro", "*wódr̥"), ("two", "ine-pro", "*dwóh₁"),
    ("tooth", "ine-pro", "*h₃dónts"), ("foot", "ine-pro", "*pṓds"), ("pedal", "la", "pēs"),
    ("eat", "ine-pro", "*h₁édti"), ("king", "gem-pro", "*kuningaz"),
    ("queen", "gem-pro", "*kwēniz"), ("yard", "gem-pro", "*gardaz"),
    ("cow", "ine-pro", "*gʷṓws"), ("bovine", "la", "bōs"), ("beef", "la", "bōs"),
    ("science", "la", "scientia"), ("nice", "la", "nescius"), ("silly", "ang", "sǣliġ"),
    ("lord", "ang", "hlāford"), ("lady", "ang", "hlǣfdīġe"), ("bread", "gem-pro", "*braudą"),
    ("muscle", "la", "musculus"), ("mouse", "gem-pro", "*mūs"),
    ("tomato", "es", "tomate"), ("chocolate", "es", "chocolate"), ("robot", "cs", "robot"),
    ("kindergarten", "de", "Kindergarten"), ("sky", "non", "ský"), ("egg", "non", "egg"),
    ("they", "non", "þeir"), ("three", "ine-pro", "*tréyes"), ("name", "ine-pro", "*h₁nómn̥"),
    ("nominal", "la", "nōmen"), ("wolf", "ine-pro", "*wĺ̥kʷos"), ("sun", "gem-pro", "*sunnǭ"),
    ("moon", "ine-pro", "*mḗh₁n̥s"), ("new", "ine-pro", "*néwos"), ("novel", "la", "novus"),
]


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


class Data:
    def __init__(self):
        self.meta = load(os.path.join(DATA, "meta.json"))
        self._idx = {}
        self._fam = {}

    def lookup(self, lang, word):
        f = fold(word)
        p = prefix_of(f)
        if p not in self._idx:
            path = os.path.join(DATA, "idx", p + ".json")
            self._idx[p] = load(path) if os.path.exists(path) else []
        return [e for e in self._idx[p] if e[1] == lang and e[0] == word]

    def family(self, fid):
        if fid not in self._fam:
            if fid in self.meta["big"]:
                fam = load(os.path.join(DATA, "big", "%d.json" % fid))
            else:
                b = load(os.path.join(DATA, "fam", "%d.json" % (fid % self.meta["buckets"])))
                fam = b[str(fid)]
            self._fam[fid] = fam
        return self._fam[fid]


def has_ancestor(data, word, alang, aword):
    entries = data.lookup("en", word)
    target = (alang, norm_word(alang, aword))
    for fids in (e[2] for e in entries):
        for fid in fids:
            fam = data.family(fid)
            nodes = fam["n"]
            parents = defaultdict(list)
            for e in fam["e"]:
                parents[e[1]].append(e[0])
            start = [i for i, n in enumerate(nodes) if n[0] == "en" and n[1] == word]
            seen = set(start)
            q = deque(start)
            while q:
                x = q.popleft()
                n = nodes[x]
                if (n[0], norm_word(n[0], n[1])) == target:
                    return True
                for p in parents[x]:
                    if p not in seen:
                        seen.add(p)
                        q.append(p)
    return False


class GoldenEtymologies(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = Data()

    def test_golden(self):
        failures = [c for c in GOLDEN if not has_ancestor(self.data, *c)]
        passed = len(GOLDEN) - len(failures)
        print("\ngolden: %d/%d passed" % (passed, len(GOLDEN)))
        for f in failures:
            print("  MISSING: en:%s <- %s:%s" % f)
        # Wiktionary has gaps; require a high bar but not perfection.
        self.assertGreaterEqual(passed / len(GOLDEN), 0.9)


if __name__ == "__main__":
    unittest.main()
