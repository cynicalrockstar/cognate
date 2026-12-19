"""Stage 1: stream Wiktextract JSONL dumps and pull out raw etymology edges.

Output (data/work/):
  edges.jsonl   one edge per line: [parent_lang, parent_word, child_lang, child_word,
                                     rel, uncertain, source_page_key]
  glosses.json  {node_key: short gloss}
  langs.json    {lang_code: language name}

Usage: python3 pipeline/extract.py [--limit N]
"""
import glob
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from common import (LANG_NAMES, clean_term, display_word, is_proto, node_key,  # noqa: E402
                    plausible)

ROOT = os.path.join(os.path.dirname(__file__), "..")
RAW = os.path.join(ROOT, "data", "raw")
WORK = os.path.join(ROOT, "data", "work")

CHAIN = {
    "inh": "inh", "inh+": "inh", "uinh": "inh", "inh-lite": "inh",
    "der": "der", "der+": "der", "uder": "der", "der-lite": "der",
    "bor": "bor", "bor+": "bor", "ubor": "bor", "obor": "bor", "bor-lite": "bor",
    "psm": "bor", "translit": "bor",
    "lbor": "lbor", "lbor+": "lbor", "learned borrowing": "lbor",
    "slbor": "slbor", "slbor+": "slbor",
    "cal": "cal", "cal+": "cal", "clq": "cal", "calque": "cal",
    "sl": "sl", "sl+": "sl", "semantic loan": "sl",
}
# Templates naming one source and then ending the chain.
SINGLE = {"bf": "der", "back-formation": "der", "clipping": "der", "clip": "der",
          "abbrev": "der", "short for": "der", "ellipsis": "der"}
AFFIX = {"af", "affix", "suffix", "suf", "prefix", "pre", "confix", "con", "compound", "com",
         "blend", "surf", "univerbation", "univ", "circumfix", "infix"}
TERMINATORS = {"doublet", "dbt", "onomatopoeic", "onom", "coinage", "coin", "named-after",
               "unk", "unknown"}
UNCERTAIN_WORDS = re.compile(r"\b(possibl[ey]|perhaps|probabl[ey]|maybe|may be|might|"
                             r"uncertain|unclear|disputed|conjectur\w*|unknown|dubious)\b")



def is_affix(term, lang=""):
    """Suffixes and prefixes. A trailing hyphen on a proto-language term marks a root."""
    t = term.lstrip("*")
    if len(t) < 2 or t.startswith("-"):
        return True
    return t.endswith("-") and not is_proto(lang)


def is_root(lang, term):
    return is_proto(lang) and term.endswith("-")


TEXT_VERBS = {"inherited": "inh", "borrowed": "bor", "learned borrowing": "lbor",
              "semi-learned borrowing": "slbor", "derived": "der", "": "der",
              "calque": "cal", "partial calque": "cal", "semantic loan": "sl"}
START_RE = re.compile(r"^(Inherited |Borrowed |Learned borrowing |Semi-learned borrowing |"
                      r"Derived |Calque |Partial calque |Semantic loan )?(?:from|of) ", re.I)
TOKEN_RE = re.compile(r"\*?[^\s,;.()“”+]+")
SEP_RE = re.compile(r"^(?:\s*\([^()]*(?:\([^()]*\)[^()]*)*\))*\s*,\s*"
                    r"(?:(?:itself|ultimately|probably|perhaps|possibly|in turn|and)\s+)*from ")


def same_branch(a, b):
    from common import code_family
    fa, fb = code_family(a), code_family(b)
    return fa is not None and fa == fb


LANG_NAME_RE = re.compile(r"^([A-Z][\w'\-]*(?: [A-Z\(][\w'\-\)]*){0,4})\s")


class Extractor:
    def __init__(self, out_edges):
        self.out = out_edges
        self.glosses = {}
        self.langs = {}
        self.n_edges = 0
        self._names, self._names_n = {}, -1
        self.pop = {}
        self.seen = {}

    # -- helpers ------------------------------------------------------------
    def emit(self, plang, pword, clang, cword, rel, unc, src):
        if not plang or not pword or not clang or not cword:
            return
        if plang == clang and node_key(plang, pword) == node_key(clang, cword):
            return
        self.out.write(json.dumps([plang, display_word(plang, pword), clang,
                                   display_word(clang, cword), rel, 1 if unc else 0, src],
                                  ensure_ascii=False))
        self.out.write("\n")
        self.n_edges += 1

    def gloss(self, lang, word, g, rank=5):
        """Keep the best gloss per word: entry senses by part of speech (noun first),
        then template glosses."""
        if not g or not word:
            return
        g = g.strip().split("; ")[0]
        if len(g) > 90:
            cut = g.rfind(" ", 0, 86)
            g = g[:cut if cut > 30 else 86].rstrip(",:") + "…"
        if not g:
            return
        k = node_key(lang, word)
        cur = self.glosses.get(k)
        if cur is None or rank < cur[0]:
            self.glosses[k] = (rank, g)

    def lang_name(self, code, name):
        if code and name and code not in self.langs:
            self.langs[code] = name

    def lang_from_expansion(self, code, term, expansion):
        if not expansion or not term or code in self.langs:
            return
        idx = expansion.find(term.lstrip("*"))
        if idx <= 1:
            return
        m = LANG_NAME_RE.match(expansion[:idx])
        if m and not m.group(1).startswith(("From", "Borrowed", "Learned", "Inherited",
                                            "Calque", "Semantic", "Derived")):
            self.langs[code] = m.group(1).rstrip("* ")

    # -- etymology chains ---------------------------------------------------
    def chain(self, page_lang, page_word, templates, ety_text):
        src = node_key(page_lang, page_word)
        child = (page_lang, page_word)
        text = (ety_text or "").lower()
        pos = 0
        pending_unc = False

        def is_unc(expansion):
            nonlocal pos
            if pending_unc:
                return True
            if not expansion or not text:
                return False
            i = text.find(expansion.lower()[:30], pos)
            if i < 0:
                return False
            before = text[max(pos, i - 45):i]
            pos = i + 1
            return bool(UNCERTAIN_WORDS.search(before))

        roots = []
        for t in templates:
            name = t.get("name", "")
            a = t.get("args", {})
            exp = t.get("expansion", "")
            if name in ("cog", "cognate", "ncog", "noncog", "m", "mention", "l", "link"):
                lang = a.get("1")
                term = clean_term(a.get("2"))
                if name in ("cog", "cognate"):
                    self.lang_from_expansion(lang, term, exp)
                continue
            if name == "unc":
                pending_unc = True
                continue
            if name == "root":
                lang = a.get("2")
                for k in ("3", "4", "5", "6"):
                    term = clean_term(a.get(k))
                    if lang and term:
                        roots.append((lang, term))
                continue
            if child is None:
                continue
            if name in CHAIN:
                lang = a.get("2")
                term = clean_term(a.get("3"))
                if not lang or term is None or ":" in term or is_affix(term, lang) \
                        or not plausible(lang, child[0]) \
                        or (lang == child[0] and is_root(child[0], child[1])
                            and not is_root(lang, term)):
                    child = None
                    continue
                self.lang_from_expansion(lang, term, exp)
                self.gloss(lang, term, a.get("t") or a.get("gloss") or a.get("5"))
                self.emit(lang, term, child[0], child[1], CHAIN[name], is_unc(exp), src)
                pending_unc = False
                child = (lang, term)
            elif name in SINGLE:
                lang = a.get("1")
                term = clean_term(a.get("2"))
                if lang and term and not is_affix(term, lang) and plausible(lang, child[0]):
                    self.emit(lang, term, child[0], child[1], SINGLE[name], is_unc(exp), src)
                child = None
            elif name in AFFIX:
                lang = a.get("1")
                unc = is_unc(exp)
                parts = [k for k in range(2, 10) if clean_term(a.get(str(k)))]
                # {{suffix}}/{{prefix}}/{{confix}} write their affixes without hyphens,
                # so pick the stems by position.
                if name in ("suffix", "suf"):
                    parts = parts[:1]
                elif name in ("prefix", "pre"):
                    parts = parts[-1:]
                elif name in ("confix", "con"):
                    parts = parts[1:-1]
                elif name in ("circumfix", "infix"):
                    parts = []
                suffixed = any(clean_term(a.get(str(k))).lstrip("*").startswith("-")
                               for k in parts)
                for j, k in enumerate(parts):
                    term = clean_term(a.get(str(k)))
                    clang = a.get("lang%d" % (k - 1)) or lang
                    # Affixes (-ness, dis-) would create giant hubs: keep stems only.
                    if is_affix(term, clang) or not plausible(clang, child[0]):
                        continue
                    # A proto "*ga-" leading an unsuffixed compound is a prefix, not a root.
                    if is_root(clang, term) and j == 0 and len(parts) > 1 and not suffixed \
                            and name not in ("suffix", "suf"):
                        continue
                    self.gloss(clang, term, a.get("t%d" % (k - 1)))
                    self.emit(clang, term, child[0], child[1], "cmp", unc, src)
                child = None
            elif name in TERMINATORS:
                child = None
        for lang, term in roots:
            self.emit(lang, term, page_lang, page_word, "root", False, src)
        self.text_chain(page_lang, page_word, ety_text, src)

    # -- narrative chains: "Inherited from Middle English mous, from Old English mūs, ..."
    def name_map(self):
        if self._names_n != len(self.langs):
            m = {}
            for code, name in sorted(self.langs.items(), key=lambda kv: len(kv[0])):
                m.setdefault(name, code)
            for code, name in LANG_NAMES.items():
                m.setdefault(name, code)
            self._names, self._names_n = m, len(self.langs)
        return self._names

    def text_chain(self, page_lang, page_word, text, src):
        if not text:
            return
        names = self.name_map()
        for line in text.split("\n"):
            m = START_RE.match(line)
            if m:
                break
        else:
            return
        verb = (m.group(1) or "").strip().lower()
        rel0 = TEXT_VERBS.get(verb, "der")
        child = (page_lang, page_word)
        pos = m.end()
        first = True
        unc = False
        while True:
            rest = line[pos:]
            words = rest.split(" ")
            lang = None
            used = 0
            for n in (4, 3, 2, 1):
                cand = " ".join(words[:n])
                if cand in names:
                    lang, used = names[cand], n
                    break
            if lang is None:
                if first or not words or not words[0] or not (words[0][0].islower()
                                                              or words[0][0] == "*"):
                    return
                lang = child[0]
            tok_text = " ".join(words[used:])
            tm = TOKEN_RE.match(tok_text)
            if not tm:
                return
            term = clean_term(tm.group(0))
            after = tok_text[tm.end():]
            # A following lowercase word means a multi-word term we can't delimit safely.
            if term is None or re.match(r" [^\s(“,.;:]", after) or after.startswith(" +"):
                return
            if is_affix(term, lang) or not plausible(lang, child[0]):
                return
            rel = rel0 if first else ("inh" if rel0 == "inh" and same_branch(lang, child[0])
                                     else "der")
            self.emit(lang, term, child[0], child[1], rel, unc, src)
            sep = SEP_RE.match(after)
            if not sep:
                return
            unc = bool(UNCERTAIN_WORDS.search(sep.group(0).lower()))
            child = (lang, term)
            first = False
            pos = len(line) - len(after) + sep.end()

    # -- proto-language descendant trees --------------------------------------
    def descendants(self, plang, pword, items, src):
        for d in items:
            lang = d.get("lang_code")
            word = clean_term(d.get("word"))
            self.lang_name(lang, d.get("lang"))
            if not lang or lang == "unknown" or word is None:
                # No usable node: attach its children to the current parent.
                self.descendants(plang, pword, d.get("descendants", []), src)
                continue
            tags = set(d.get("raw_tags", [])) | set(d.get("tags", []))
            rel = "inh"
            if "borrowed" in tags:
                rel = "bor"
            if "learned borrowing" in tags or "learned" in tags:
                rel = "lbor"
            if "semi-learned borrowing" in tags or "semi-learned" in tags:
                rel = "slbor"
            if "calque" in tags or "partial calque" in tags:
                rel = "cal"
            if "semantic loan" in tags:
                rel = "sl"
            self.emit(plang, pword, lang, word, rel, "uncertain" in tags, src)
            self.descendants(lang, word, d.get("descendants", []), src)

    # -- entries ------------------------------------------------------------
    def entry(self, d):
        lang = d.get("lang_code")
        word = d.get("word")
        if not lang or not word:
            return
        self.lang_name(lang, d.get("lang"))
        word = display_word(lang, word)
        senses = d.get("senses") or []
        for s in senses:
            gl = s.get("glosses")
            if gl and not s.get("form_of") and not s.get("alt_of"):
                # Wiktionary lists a word's main part of speech first.
                k = node_key(lang, word)
                self.seen[k] = self.seen.get(k, -1) + 1
                self.gloss(lang, word, gl[-1] if len(gl) > 1 else gl[0], self.seen[k] * 0.01)
                break
        src = node_key(lang, word)
        if lang == "en":
            # Number of translations is a good proxy for how common a word is.
            n = len(d.get("translations") or []) + sum(len(s.get("translations") or [])
                                                       for s in senses)
            if n > self.pop.get(word, 0):
                self.pop[word] = n
        self.chain(lang, word, d.get("etymology_templates") or [], d.get("etymology_text"))
        self.descendants(lang, word, d.get("descendants") or [], src)
        if is_proto(lang):
            for der in d.get("derived") or []:
                term = clean_term(der.get("word"))
                if term and not is_affix(term, lang) and not is_root(lang, term):
                    self.emit(lang, word, lang, term, "der", False, src)


def main():
    limit = None
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])
    os.makedirs(WORK, exist_ok=True)
    files = sorted(glob.glob(os.path.join(RAW, "*Proto*.jsonl")))
    files.append(os.path.join(RAW, "kaikki.org-dictionary-English.jsonl"))
    with open(os.path.join(WORK, "edges.jsonl"), "w") as out:
        ex = Extractor(out)
        for fn in files:
            t0 = time.time()
            n = 0
            with open(fn, encoding="utf-8") as f:
                for line in f:
                    if '"etymology_templates"' not in line and '"descendants"' not in line \
                            and '"glosses"' not in line:
                        continue
                    ex.entry(json.loads(line))
                    n += 1
                    if limit and n >= limit:
                        break
                    if n % 200000 == 0:
                        print("  %s: %d entries, %d edges" % (os.path.basename(fn), n,
                                                              ex.n_edges), flush=True)
            print("%s: %d entries, %.0fs, %d edges total" % (os.path.basename(fn), n,
                                                            time.time() - t0, ex.n_edges),
                  flush=True)
    with open(os.path.join(WORK, "glosses.json"), "w") as f:
        json.dump({k: v[1] for k, v in ex.glosses.items()}, f, ensure_ascii=False)
    with open(os.path.join(WORK, "pop.json"), "w") as f:
        json.dump(ex.pop, f, ensure_ascii=False)
    with open(os.path.join(WORK, "langs.json"), "w") as f:
        json.dump(ex.langs, f, ensure_ascii=False, indent=0, sort_keys=True)
    print("done: %d edges, %d glosses, %d langs" % (ex.n_edges, len(ex.glosses), len(ex.langs)))


if __name__ == "__main__":
    main()
