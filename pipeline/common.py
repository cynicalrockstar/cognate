"""Shared helpers: word normalization, node keys and language-family tables."""
import re
import unicodedata

# Combining marks that Wiktionary strips from page titles in many languages
# (macron, breve, dot above for Old English, Cyrillic stress accents).
_STRIP_GENERAL = {"\u0304", "\u0306"}
_STRIP_ANG = _STRIP_GENERAL | {"\u0307"}
_STRIP_CYRILLIC = {"\u0301", "\u0300"}
_CYRILLIC = re.compile(r"[\u0400-\u04FF]")
_INLINE_MODS = re.compile(r"<[^<>]*>")
_WIKILINK = re.compile(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]")


def is_proto(lang):
    return lang.endswith("-pro")


def clean_term(term):
    """Turn a template term argument into a single display form, or None."""
    if not term:
        return None
    term = _INLINE_MODS.sub("", term)
    term = _WIKILINK.sub(r"\1", term)
    # Some lang prefixes like "la-new:encyclopaedia" appear in etymon args.
    term = term.split(",")[0].split(" / ")[0].strip()
    term = unicodedata.normalize("NFC", term)
    if term in ("", "-", "?", "—", "–"):
        return None
    if len(term) > 60:
        return None
    return term


def norm_word(lang, word):
    """Normalized lookup form of a word within a language (used for node keys)."""
    w = unicodedata.normalize("NFD", word.strip().lstrip("*"))
    if is_proto(lang):
        strip = set()
    elif lang == "ang":
        strip = _STRIP_ANG
    else:
        strip = set(_STRIP_GENERAL)
        if _CYRILLIC.search(w):
            strip |= _STRIP_CYRILLIC
    if strip:
        w = "".join(c for c in w if c not in strip)
    return unicodedata.normalize("NFC", w)


def node_key(lang, word):
    return lang + ":" + norm_word(lang, word)


def display_word(lang, word):
    w = unicodedata.normalize("NFC", word.strip())
    if is_proto(lang) and not w.startswith("*"):
        w = "*" + w
    return w


def fold(s):
    """ASCII-ish search folding: lowercase, strip all diacritics and the asterisk."""
    s = unicodedata.normalize("NFD", s.lstrip("*").lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


# --- Language families -------------------------------------------------------
# Keys used by the front end for color. Inherited descent propagates the family;
# this table is the fallback for languages only reached by borrowing.
FAMILIES = {
    "pie": "Proto-Indo-European",
    "gem": "Germanic",
    "itc": "Italic & Romance",
    "grk": "Hellenic",
    "cel": "Celtic",
    "bsl": "Balto-Slavic",
    "iir": "Indo-Iranian",
    "ine": "Other Indo-European",
    "x": "Non-Indo-European",
}

_FAMILY_CODES = {
    "gem": """gem gmw gmq gme gmh goh gml ang enm en sco non osx odt dum nl de af fy ofs stq
             yi lb bar is fo da sv no nb nn got frk pdt nds gsw vmf ksh wym cim swg pfl sli
             ovd gmq-oda gmq-osw odt frr nrn yol zea vls li gos""",
    "itc": """itc la la-lat la-vul la-med la-new la-ecc la-ren la-cla osc xum fro frm fr it es pt
             ro ca oc pro gl sc rm lld fur co nap scn vec lmo pms lij egl rgn roa-opt osp
             roa-oit dlm frp wa nrf an ast mxi lad ruo rup ist fr-CA es-MX""",
    "grk": "grk grc grc-koi grc-dor grc-att grc-ion grc-aeo gmy el gkm pnt tsd",
    "cel": "cel sga mga ga gd gv cy owl wlm br xbm obt kw cnx oco xcg xlp xtg xce cel-gau",
    "bsl": """ine-bsl sla zle zlw zls bat cu orv ru uk be pl cs sk sl hr sr sh bg mk dsb hsb
             lt olt lv prg rue szl csb zlw-ocs zlw-opl""",
    "iir": "iir inc ira sa pi hi ur bn pa ae peo pal xpr fa ku ps os sog xbc pra mr gu ne si",
    "ine": "hit xlu ine-ana txb xto hy xcl sq ine-toc",
}
_CODE_TO_FAMILY = {}
for fam, codes in _FAMILY_CODES.items():
    for c in codes.split():
        _CODE_TO_FAMILY[c] = fam

_PREFIX_FAMILY = [
    ("ine-pro", "pie"), ("ine-bsl", "bsl"), ("gem", "gem"), ("gmw", "gem"), ("gmq", "gem"),
    ("gme", "gem"), ("itc", "itc"), ("roa", "itc"), ("la-", "itc"), ("grk", "grk"),
    ("grc", "grk"), ("cel", "cel"), ("sla", "bsl"), ("zle", "bsl"), ("zlw", "bsl"),
    ("zls", "bsl"), ("bat", "bsl"), ("iir", "iir"), ("inc", "iir"), ("ira", "iir"),
    ("ine", "ine"),
]


def code_family(lang):
    if lang in _CODE_TO_FAMILY:
        return _CODE_TO_FAMILY[lang]
    for prefix, fam in _PREFIX_FAMILY:
        if lang.startswith(prefix):
            return fam
    return None


# --- Language age ranks (for sanity-checking extracted chains) ---------------
# A parent must not be younger than its child. Unknown languages are unconstrained.
_RANK_CODES = {
    2: """la la-lat la-vul la-cla grc grc-koi grc-dor grc-att grc-ion grc-aeo sa got ang non goh osx
          odt ofs sga owl cu ae peo hit xcl gmy pal frk osc xum xlp xtg xce gaul pi""",
    3: """enm fro frm xno gmh gml dum mga wlm orv la-med la-ecc la-new la-ren pro osp roa-opt gkm
          sco-osc olt ota""",
    4: """en fr de nl it es pt ru pl cs sk sl hr sr sh bg mk uk be lt lv ga gd cy br kw gv da sv no nb
          nn is fo af fy yi lb ro ca oc gl el hi ur bn pa fa ps ku hy sq sco""",
}
_RANK = {}
for r, codes in _RANK_CODES.items():
    for c in codes.split():
        _RANK[c] = r


def lang_rank(lang):
    if lang == "ine-pro":
        return 0
    if is_proto(lang):
        return 1
    return _RANK.get(lang)


def plausible(plang, clang):
    """Could a word in plang be the source of a word in clang?"""
    rp, rc = lang_rank(plang), lang_rank(clang)
    if rp is None or rc is None:
        return True
    # Modern language codes also cover their older stages (Italian disastro -> Middle
    # French), so only proto and ancient children are held to strict ordering.
    return rc >= 3 or rp <= rc


# Some lang codes appear without a name in the dumps; fill the common ones.
LANG_NAMES = {
    "en": "English", "enm": "Middle English", "ang": "Old English", "la": "Latin",
    "grc": "Ancient Greek", "fr": "French", "fro": "Old French", "frm": "Middle French",
    "xno": "Anglo-Norman", "de": "German", "non": "Old Norse", "it": "Italian",
    "es": "Spanish", "la-lat": "Late Latin", "la-med": "Medieval Latin", "la-new": "New Latin",
    "la-vul": "Vulgar Latin", "la-ecc": "Ecclesiastical Latin", "grc-koi": "Koine Greek",
    "ine-pro": "Proto-Indo-European", "gem-pro": "Proto-Germanic",
    "gmw-pro": "Proto-West Germanic", "itc-pro": "Proto-Italic", "cel-pro": "Proto-Celtic",
    "sla-pro": "Proto-Slavic", "ine-bsl-pro": "Proto-Balto-Slavic",
    "iir-pro": "Proto-Indo-Iranian", "frk": "Frankish", "ar": "Arabic", "fa": "Persian",
}
