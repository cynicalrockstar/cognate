"""Stages 2-4: normalize + reconcile edges into a graph, group into root families,
and write the static data the app loads.

Reads data/work/{edges.jsonl,glosses.json,langs.json}
Writes app/data/{meta.json, fam/<bucket>.json, big/<id>.json, idx/<prefix>.json}

Usage: python3 pipeline/build.py [--stats]
"""
import json
import os
import shutil
import sys
import time
import unicodedata
from collections import Counter, defaultdict, deque

sys.path.insert(0, os.path.dirname(__file__))
from common import FAMILIES, LANG_NAMES, code_family, fold, is_proto, node_key  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..")
WORK = os.path.join(ROOT, "data", "work")
OUT = os.path.join(ROOT, "app", "data")

N_BUCKETS = 2048
BIG_FAMILY = 2500          # families larger than this get their own file
REL_PRIORITY = ["inh", "bor", "lbor", "slbor", "cal", "sl", "der", "cmp", "root"]
REL_CODE = {"inh": "i", "bor": "b", "lbor": "l", "slbor": "s", "cal": "c", "sl": "q",
            "der": "d", "cmp": "m", "root": "r"}
# Languages whose words get their own search entries (besides every proto-language).
INDEX_LANGS = set("""en la grc fr de nl it es pt ru pl cs sv da no nb is non ang enm got goh
                    fro sa el ga cy lt lv fa hi ar he""".split())


def load_edges():
    nodes = {}       # key -> [lang, display]
    edges = {}       # (pkey, ckey) -> [rel, unc]
    own = defaultdict(list)   # English page key -> [(pkey, ckey)] edges stated on that page
    n = 0
    with open(os.path.join(WORK, "edges.jsonl"), encoding="utf-8") as f:
        for line in f:
            plang, pword, clang, cword, rel, unc, src = json.loads(line)
            pk, ck = node_key(plang, pword), node_key(clang, cword)
            if pk == ck:
                continue
            if plang == clang and rel == "inh":
                continue   # inheritance happens between stages, never within one
            # Links inside one proto-language (root -> derived noun) are only trusted
            # when stated on one of the two words' own pages.
            if plang == clang and is_proto(plang) and src not in (pk, ck):
                continue
            # Root-from-root claims (*steh₂- -> *sed-) need the child root's own page.
            if plang == clang and is_proto(plang) and cword.endswith("-") and src != ck:
                continue
            if src.startswith("en:") and rel != "root":
                own[src].append((pk, ck))
            for k, lang, word in ((pk, plang, pword), (ck, clang, cword)):
                cur = nodes.get(k)
                # Prefer the most fully marked-up display form (macrons etc.).
                if cur is None or len(unicodedata.normalize("NFD", word)) > \
                        len(unicodedata.normalize("NFD", cur[1])):
                    nodes[k] = [lang, word]
            cur = edges.get((pk, ck))
            if cur is None:
                edges[(pk, ck)] = [rel, unc]
            else:
                if REL_PRIORITY.index(rel) < REL_PRIORITY.index(cur[0]):
                    cur[0] = rel
                cur[1] = min(cur[1], unc)
            n += 1
    print("read %d raw edges -> %d nodes, %d unique edges" % (n, len(nodes), len(edges)))
    return nodes, edges, own


def is_structural(pk, ck, rel, unc, nodes):
    """Speculative proto-internal morphology doesn't define family membership."""
    if unc and is_proto(nodes[ck][0]) and rel in ("cmp", "der", "root"):
        return False
    return True


def build_graph(nodes, edges):
    keys = list(nodes)
    idx = {k: i for i, k in enumerate(keys)}
    parents = defaultdict(list)    # i -> [(p, rel, unc)]
    children = defaultdict(list)
    hints = defaultdict(list)      # i -> [(p, rel)] non-structural possible origins
    root_edges = []
    for (pk, ck), (rel, unc) in edges.items():
        p, c = idx[pk], idx[ck]
        if rel == "root":
            root_edges.append((p, c))
            continue
        if not is_structural(pk, ck, rel, unc, nodes):
            hints[c].append((p, rel))
            continue
        parents[c].append((p, rel, unc))
        children[p].append((c, rel, unc))

    # Root-template edges only matter when the chain didn't reach that root already.
    kept = 0
    for p, c in root_edges:
        seen = {c}
        q = deque([c])
        found = False
        while q and len(seen) < 400:
            x = q.popleft()
            for y, _r, _u in parents[x]:
                if y == p:
                    found = True
                    break
                if y not in seen:
                    seen.add(y)
                    q.append(y)
            if found:
                break
        if not found:
            parents[c].append((p, "root", 0))
            children[p].append((c, "root", 0))
            kept += 1
    print("root-template edges: %d, kept %d (chain didn't already reach the root)"
          % (len(root_edges), kept))
    return keys, parents, children, hints


def language_families(nodes, keys, parents):
    fam = {}
    votes = defaultdict(Counter)
    for i, k in enumerate(keys):
        lang = nodes[k][0]
        f = code_family(lang)
        if f:
            fam[lang] = f
    for _ in range(3):
        votes.clear()
        for i, k in enumerate(keys):
            lang = nodes[k][0]
            if lang in fam and code_family(lang):
                continue
            for p, rel, _u in parents[i]:
                if rel == "inh":
                    pf = fam.get(nodes[keys[p]][0])
                    if pf:
                        votes[lang][pf] += 1
        for lang, c in votes.items():
            fam[lang] = c.most_common(1)[0][0]
    return fam


MAX_CMP_HOPS = 1   # compounds of compounds would chain every family into one


def own_paths(x, own_parents, limit=24):
    """Maximal upward paths from x using only edges stated on x's own page."""
    out = []
    stack = [(x, ())]
    while stack and len(out) < limit:
        node, path = stack.pop()
        ps = [p for p in own_parents.get(node, ()) if p not in path and p != x]
        if not ps or len(path) > 14:
            if path:
                out.append(path)
            continue
        for p in ps:
            stack.append((p, path + (p,)))
    return out


def homograph_bans(keys, own, fams):
    """An English word belongs only to families that contain one of its own page's
    chains in full. Spelling-identical intermediates (Middle English 'yest' = guest
    and yeast) would otherwise pull it into unrelated families."""
    idx = {k: i for i, k in enumerate(keys)}
    en_nodes = {idx[k]: k for k in own if k in idx}
    fam_of = defaultdict(list)
    for fid, (_t, s) in enumerate(fams):
        for x in s:
            if x in en_nodes:
                fam_of[x].append(fid)
    bans = defaultdict(set)
    n_banned = 0
    for x, fids in fam_of.items():
        if len(fids) < 2:
            continue
        op = defaultdict(set)
        for pk, ck in own[en_nodes[x]]:
            if pk in idx and ck in idx:
                op[idx[ck]].add(idx[pk])
        # The topmost node may be spelled differently between pages (*ḱḗr vs *ḱérd);
        # homographs bite in the middle of the chain, so check everything below it.
        paths = {p[:-1] if len(p) > 1 else p for p in own_paths(x, op)}
        if not paths:
            continue
        valid = [f for f in fids if any(all(p in fams[f][1] for p in path) for path in paths)]
        if not valid:
            continue
        for f in fids:
            if f not in valid:
                bans[f].add(x)
                n_banned += 1
    print("homograph check: removed %d word/family memberships" % n_banned)
    return bans


def families(keys, parents, children, top_score, own):
    """A family is everything a top-level root reaches going down, crossing at most
    MAX_CMP_HOPS compound edges. Words only reachable through more compounding join
    the single best family of the word they were formed from."""
    n = len(keys)
    tops = [i for i in range(n) if not parents[i] and children[i]]
    reached = bytearray(n)
    fams = []

    def grow(top, banned=()):
        best = {top: 0}
        q = deque([top])
        while q:
            x = q.popleft()
            d = best[x]
            for y, r, _u in children[x]:
                nd = d + (r == "cmp")
                if nd > MAX_CMP_HOPS or y in banned:
                    continue
                if y not in best or best[y] > nd:
                    best[y] = nd
                    q.append(y)
        return set(best)

    for t in tops:
        s = grow(t)
        for x in s:
            reached[x] = 1
        fams.append((t, s))
    # Nodes only reachable through cycles: promote one member to a top.
    for i in range(n):
        if not reached[i] and children[i] and not parents[i]:
            s = grow(i)
            for x in s:
                reached[x] = 1
            fams.append((i, s))
    fams = [(t, s) for t, s in fams if len(s) >= 2]
    for fid, banned in homograph_bans(keys, own, fams).items():
        fams[fid] = (fams[fid][0], grow(fams[fid][0], banned))
    fams = [(t, s) for t, s in fams if len(s) >= 2]
    member_of = defaultdict(list)
    for fid, (t, s) in enumerate(fams):
        for x in s:
            member_of[x].append(fid)

    # Leftovers (deep compounds, cycles): attach to one family of a parent, breadth-first.
    q = deque(i for i in range(n) if member_of.get(i))
    attached = 0
    while q:
        x = q.popleft()
        fx = max(member_of[x], key=lambda f: top_score(fams[f][0], len(fams[f][1])))
        for y, _r, _u in children[x]:
            if y not in member_of:
                member_of[y] = [fx]
                fams[fx][1].add(y)
                attached += 1
                q.append(y)
    print("attached %d deep-compound/cycle nodes to a single family" % attached)
    return fams, member_of


def main():
    t0 = time.time()
    nodes, edges, own = load_edges()
    glosses = json.load(open(os.path.join(WORK, "glosses.json"), encoding="utf-8"))
    langs = json.load(open(os.path.join(WORK, "langs.json"), encoding="utf-8"))
    pop_raw = json.load(open(os.path.join(WORK, "pop.json"), encoding="utf-8"))

    def pop(k):
        """Popularity bucket 0-12 (log2 of translation count) for English words."""
        if not k.startswith("en:"):
            return 0
        n = pop_raw.get(nodes[k][1], 0)
        return n.bit_length() if n else 0

    for k, v in LANG_NAMES.items():
        langs.setdefault(k, v)
    keys, parents, children, hints = build_graph(nodes, edges)
    lang_fam = language_families(nodes, keys, parents)
    def top_score(t, size):
        lang = nodes[keys[t]][0]
        return (lang == "ine-pro", is_proto(lang), size)

    def root_score(fid):
        return top_score(fams[fid][0], len(fams[fid][1]))

    fams, member_of = families(keys, parents, children, top_score, own)

    sizes = sorted((len(s) for _t, s in fams), reverse=True)
    total = sum(sizes)
    print("families: %d, total memberships %d, largest %s" % (len(fams), total, sizes[:10]))
    biggest = sorted(range(len(fams)), key=lambda f: -len(fams[f][1]))[:15]
    for f in biggest:
        t = fams[f][0]
        print("   %6d  %s" % (len(fams[f][1]), keys[t]))
    print("total memberships %d" % sum(len(s) for _t, s in fams))
    if "--stats" in sys.argv:
        return

    # --- write family files ---
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    for d in ("fam", "big", "idx"):
        os.makedirs(os.path.join(OUT, d))
    buckets = defaultdict(dict)
    big = []
    for fid, (t, s) in enumerate(fams):
        order = [t] + sorted(x for x in s if x != t)
        local = {x: j for j, x in enumerate(order)}
        ns = []
        for x in order:
            lang, word = nodes[keys[x]]
            g = glosses.get(keys[x])
            p = pop(keys[x])
            ns.append([lang, word, g or 0, p] if p else ([lang, word, g] if g else [lang, word]))
        es = []
        for x in order:
            for c, rel, unc in children[x]:
                if c in local:
                    e = [local[x], local[c], REL_CODE[rel]]
                    if unc:
                        e.append(1)
                    es.append(e)
        fam = {"n": ns, "e": es}
        up = []
        for p, rel in hints.get(t, []):
            lang, word = nodes[keys[p]]
            g = glosses.get(keys[p])
            up.append([lang, word, g or "", REL_CODE[rel]])
        if up:
            fam["up"] = up[:4]
        if len(s) > BIG_FAMILY:
            big.append(fid)
            with open(os.path.join(OUT, "big", "%d.json" % fid), "w", encoding="utf-8") as f:
                json.dump(fam, f, ensure_ascii=False, separators=(",", ":"))
        else:
            buckets[fid % N_BUCKETS][fid] = fam
    for b, fs in buckets.items():
        with open(os.path.join(OUT, "fam", "%d.json" % b), "w", encoding="utf-8") as f:
            json.dump(fs, f, ensure_ascii=False, separators=(",", ":"))

    # --- search index ---
    kidx = {k: i for i, k in enumerate(keys)}

    def own_chain(x):
        k = keys[x]
        if k not in own:
            return []
        op = defaultdict(set)
        for pk, ck in own[k]:
            if pk in kidx and ck in kidx:
                op[kidx[ck]].add(kidx[pk])
        return own_paths(x, op, limit=8)

    index = defaultdict(list)
    for x, fids in member_of.items():
        lang, word = nodes[keys[x]]
        if lang not in INDEX_LANGS and not is_proto(lang):
            continue
        if " " in word and lang != "en":
            continue
        # Prefer the family covering most of the word's own stated chain, then ones
        # reached through a real chain rather than a bare {{root}}, then older roots.
        par = [(p, rel) for p, rel, _u in parents[x]]
        paths = own_chain(x)
        fids = sorted(fids, key=lambda f: (max([sum(p in fams[f][1] for p in path)
                                                for path in paths] or [0]),
                                           any(rel != "root" and p in fams[f][1]
                                               for p, rel in par)) + root_score(f),
                      reverse=True)[:8]
        fw = fold(word)
        if not fw:
            continue
        p = pop(keys[x])
        index[prefix_of(fw)].append([word, lang, fids, p] if p else [word, lang, fids])
    for p, entries in index.items():
        entries.sort(key=lambda e: (e[1] != "en", fold(e[0]), e[1]))
        with open(os.path.join(OUT, "idx", p + ".json"), "w", encoding="utf-8") as f:
            json.dump(entries, f, ensure_ascii=False, separators=(",", ":"))

    used_langs = {nodes[k][0] for k in keys}
    meta = {
        "built": time.strftime("%Y-%m-%d"),
        "buckets": N_BUCKETS,
        "big": big,
        "families": FAMILIES,
        "langs": {c: [langs.get(c, c), lang_fam.get(c, "x")] for c in sorted(used_langs)},
        "stats": {"nodes": len(keys), "edges": sum(len(v) for v in children.values()),
                  "families": len(fams)},
    }
    with open(os.path.join(OUT, "LICENSE.txt"), "w", encoding="utf-8") as f:
        f.write("This directory is derived from Wiktionary (https://en.wiktionary.org/) via\n"
                "Wiktextract (https://kaikki.org/). Wiktionary content is (c) Wiktionary\n"
                "contributors and licensed CC BY-SA 4.0; this derived dataset is shared under\n"
                "the same license: https://creativecommons.org/licenses/by-sa/4.0/\n")
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote %d bucket files, %d big families, %d index files in %.0fs"
          % (len(buckets), len(big), len(index), time.time() - t0))


def prefix_of(folded):
    """Index file name for a folded word: first two [a-z0-9] chars, else a script bucket."""
    p = ""
    for ch in folded:
        if "a" <= ch <= "z" or "0" <= ch <= "9":
            p += ch
            if len(p) == 2:
                break
        else:
            break
    if p:
        return p
    return "u%x" % (ord(folded[0]) >> 6)


if __name__ == "__main__":
    main()
