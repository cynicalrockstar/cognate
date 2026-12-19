# How the data is built

## Sources

- **English entries**: etymology templates (`inh`, `bor`, `der`, `lbor`, `cal`, affix
  templates, `root`), the narrative "from X, from Y" sentence, translation counts (used as a
  commonness score) and descendant lists (English words borrowed into other languages).
- **Proto-language entries** (PIE, Proto-Germanic, Proto-West-Germanic, Proto-Italic,
  Proto-Celtic, Proto-Slavic, Proto-Balto-Slavic, Proto-Indo-Iranian): descendant trees,
  derived-term lists and their own etymologies.

## Reconciliation rules

Each of these fixes a failure seen in the real data:

| Rule | Failure it prevents |
|------|---------------------|
| Affixes (`-ness`, `un-`, `*-tis`) are never nodes. `{{suffix}}`/`{{prefix}}` stems are picked by argument position, because those templates omit the hyphen. | `en:ic`, `en:ly` and `ine-pro:*-os` hubs merging 200k words into one family |
| A chain link's parent may not be younger than its child when the child is proto or ancient. | "PIE *h₃reǵ- derived from Middle English *scourgen*" |
| Links inside one proto-language need to be stated on one of the two words' own pages. Root-from-root links need the child's page. Same-language "inherited" links are dropped. | *steh₂-* "stand" swallowing *be*, *me* and *by* |
| Families cross at most one compound edge; deeper compounds join a single best family. | Compound chains (*man* → *woodman* → …) linking everything |
| An English word joins only families that contain its own page's chain (all but the topmost node). | Homographs: Middle English *yest* is both "guest" and "yeast" |
| `{{root}}` attributions are kept only when the word's chain doesn't already reach that root, and they rank last when drawing paths. | Bare root claims overriding real chains |
| Hedged proto-internal links ("possibly from *gʰes-*") are shown as a "possibly from" note, not as family structure. | Speculative roots becoming the family top |

## Numbers (this build)

About 873k words, 952k links and 139k root families. The largest family has 3.4k words.
The site's data is 97 MB raw, about 30 MB gzipped, in 2.8k files.

## Golden tests

`pipeline/tests/test_golden.py` checks 53 well-known etymologies against the built data:
50 of 53 pass. The misses are known gaps:

- *host* ← Latin *hospes*, *pedal* ← Latin *pēs*, *novel* ← Latin *novus*. Wiktionary writes
  these final hops in forms the parser doesn't read yet (mentions inside affix
  breakdowns).

## Known gaps

- **Homographic roots merge.** Wiktionary distinguishes *men- (1)* "think" from *men- (2)*
  "project", but descendant lists cite both as plain *men-*, so their families merge. The
  same happens with *h₃ed-* (tooth / hate) and *bʰer-*.
- **Some chains stop early** (e.g. *salary* stops at Latin *salārium*), so the word sits in a
  small family rather than the salt family.
- **Spelling variants of one root** (*ḱḗr* vs *ḱérd*) appear as separate nodes.
- Impostor puzzles are validated against the data at publish time (all three kin must share
  a family and the decoy must not be in it). The curated list was assembled from known
  etymologies by the AI that built this and **should get a human review** before launch.
