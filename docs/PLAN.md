# Cognate — a living map of word ancestry

> Type a word. Watch its family tree unfold back through time, and then fan out to every
> cousin it has across the world's languages.

## 1. The pitch

*Guest* and *hostile* are siblings. *Salary* is named after salt. *Disaster* is "bad star".
*Window* is "wind-eye". Every English word sits in a family reaching back thousands of
years. Almost nobody gets to see those families, because etymology lives in dense
dictionary entries like this one:

> From Middle English *gest*, from Old Norse *gestr*, from Proto-Germanic \*gastiz, from
> Proto-Indo-European \*gʰóstis…

Cognate turns that prose into a map you can move around in. You search for a word, its
lineage is drawn as a path back to its oldest known root, and from that root the tree
branches forward again to every descendant in every language: *guest*, *host*, *hostile*,
*hospital*, *hotel*, Russian *гость*, German *Gast*, and so on.

### Why this one

If I get a free hand, I want to build something about language, since language is the
medium I live in. Etymology is also a great fit for an app:

- **The data is real and open.** Wiktionary already holds millions of structured
  etymology links, and community extractions of it exist.
- **The payoff comes instantly.** Each search produces a small surprise.
- **It's technically interesting.** The data is a graph, not a tree. Rendering it legibly
  is a real design problem.
- **It can be static.** No backend, no accounts, cheap to host for life.

## 2. Core experience

1. **Search.** You type `guest`, with autocomplete across languages.
2. **Ascent.** An animated path climbs from the word through its ancestors:
   `guest (en) ← gest (enm) ← gestr (non) ← *gastiz (gem-pro) ← *gʰóstis (ine-pro)`.
   Each hop is labeled with how the word got there: inherited, borrowed, or derived.
3. **Bloom.** From the oldest root, a radial tree expands to show every descendant. It's
   colored by language family and fades by distance from your word.
4. **Wander.** Clicking any node makes it the new focus. Breadcrumbs keep your trail.
5. **Explain.** A side panel gives a plain-language story of the path. For example,
   "English borrowed *hostile* from French, which took it from Latin *hostis*, 'enemy' —
   the same root that gave you *guest*. The meaning split from 'stranger' into both
   'guest' and 'enemy'." It links to the source Wiktionary entries.

### Secondary feature: "Impostor" (daily puzzle)

Each day the game shows four English words. Three share a deep root and one only looks as
if it does (for example *guest*, *host*, *hostile* and *ghost*). You pick the impostor,
and then the app reveals both family trees. It's quick and shareable, and it's the main
reason anyone would come back. The puzzles are generated offline from the graph, with
look-alike decoys chosen by spelling similarity, and then curated by hand.

## 3. Scope

### MVP (v0.1)

- English as the entry language, with full ancestry and descendants for every language
  reachable from English words.
- Search, the ascent and bloom views, click-to-refocus, and the source panel.
- A plain-language explanation built from templates (no LLM).
- Static deploy.
- Mobile-friendly layout.

### v0.2

- The daily Impostor puzzle with a share card.
- Entry from any language.
- Meaning-drift annotations shown along each path ("stranger" → "enemy").

### v0.3 (optional)

- LLM-written path stories, generated offline at build time and cached. They would be
  grounded strictly in the graph data and the glosses, and labeled as AI-written.
- "Word of the day" shareable images.

### Explicit non-goals

- User accounts, social features, comments.
- Editing etymologies. Wiktionary is the place for that, so we link out to it.
- Claiming scholarly authority. Every edge shows its source, and disputed or uncertain
  etymologies are marked as such.

## 4. Data

### Source

**Wiktextract** machine-readable Wiktionary dumps (kaikki.org), in JSONL, one object per
word sense. The fields we care about:

- `etymology_templates`: the structured templates behind the prose, such as
  `inh` (inherited), `bor` (borrowed), `der` (derived), `lbor` (learned borrowing),
  `cal` (calque), `cog` (cognate) and `root`.
- `descendants`: the downward trees on reconstruction pages
  (`Reconstruction:Proto-Indo-European/gʰóstis`).
- `senses[].glosses`: short meanings for each node.

**License:** CC BY-SA 4.0 (plus GFDL). That means attribution on every page and a
share-alike license for the derived dataset we publish. That's fine: the processed graph
is released openly too.

### Pipeline (offline, Python + DuckDB)

```
kaikki JSONL dumps
   │  1. stream + filter (DuckDB read_json, only entries with etymology/descendants)
   ▼
raw edges  (child_lang, child_word, rel, parent_lang, parent_word, source_page)
   │  2. normalize: language codes, strip diacritics for keys, dedupe, resolve redirects
   ▼
graph  (nodes + typed directed edges; cognate edges kept separate, undirected)
   │  3. reconcile: merge top-down (descendants) with bottom-up (etymology) edges,
   │     flag conflicts, drop cycles, mark uncertain ("?" / "possibly") edges
   ▼
families  (connected components grouped under their oldest root(s))
   │  4. shard: one compact JSON per root family, plus a search index
   ▼
static/ data/families/<hash>.json, data/index/<prefix>.json, data/meta.json
```

### Data model

```ts
type Node = {
  id: string;          // "en:guest", "ine-pro:*gʰóstis"
  lang: string;        // Wiktionary language code
  word: string;
  gloss?: string;      // short meaning
  reconstructed: boolean;
};

type Edge = {
  from: string;        // ancestor id
  to: string;          // descendant id
  rel: "inh" | "bor" | "lbor" | "der" | "cal" | "sl" | "root";
  uncertain: boolean;
  source: string;      // Wiktionary page title, for linking
};

type Family = { roots: string[]; nodes: Node[]; edges: Edge[] };
```

**Search index:** the first two letters of the normalized word map to a list of
`[display, nodeId, familyHash]`. That keeps each fetch small while you type.

**Size budget:** the full multilingual graph is large, from several million nodes. For
the MVP, keep only families that are reachable from an English word. My guess is that
gives a few hundred thousand nodes and tens of MB of gzipped shards, which works for
static hosting. Measure this in milestone 1 before committing to it.

## 5. Architecture

```
┌──────────────── build time ────────────────┐      ┌────────── runtime (browser) ──────────┐
│ pipeline/ (Python, DuckDB)                 │      │ app/ (TypeScript, Svelte, Vite)        │
│  extract → normalize → reconcile → shard   │ ───▶ │  search → fetch family shard → layout  │
│  puzzles/ generate + curate Impostor sets  │      │  → render (SVG/Canvas) → side panel    │
└────────────────────────────────────────────┘      └────────────────────────────────────────┘
                     static files on any CDN (Cloudflare Pages / GitHub Pages)
```

- **Frontend:** Svelte + Vite + TypeScript. The app is small, interactive and
  animation-heavy, and Svelte keeps it light.
- **Layout:** `d3-hierarchy` for the radial descendant tree, built from a *spanning tree*
  of the family (inherited edges first, then derived, then borrowed). Edges left out of the
  spanning tree are drawn as dashed cross-links (curved arcs) so the DAG shape stays
  visible without wrecking the layout.
- **Rendering:** SVG up to about 1,500 nodes, then Canvas with progressive disclosure
  (collapse branches more than N hops away from the focus word). Some PIE roots have
  thousands of descendants, so this matters.
- **Color:** a hue per language family (Germanic, Romance/Italic, Hellenic, Slavic,
  Indo-Iranian, Celtic, …) and lightness by distance in time. Must stay readable in both
  light and dark mode and pass color-blind simulation, with shape or pattern as a
  secondary cue.
- **State in the URL:** `/w/en/guest` and `/r/ine-pro/gʰóstis`, so every view can be
  linked and shared.

### Repo layout

```
cognate/
  pipeline/          # Python: extract.py, normalize.py, reconcile.py, shard.py, tests/
  puzzles/           # generator + curated puzzle list (YAML)
  app/               # Svelte app
    src/lib/graph/   # spanning tree, layout, collapse logic (pure, unit-tested)
    src/lib/render/  # SVG + Canvas renderers
    src/routes/      # search, word view, root view, puzzle
  data/              # build output (gitignored; published as release artifact)
  docs/              # data notes, attribution, known gaps
```

## 6. Milestones

| # | Milestone | Done when |
|---|-----------|-----------|
| 1 | **Data spike** | We can stream the English dump, extract edges for 20 hand-picked words, and check them against Wiktionary by eye. Real size numbers are known. |
| 2 | **Full pipeline** | All English-reachable families are sharded. A test suite of about 50 "golden" etymologies passes (guest/host, salary, disaster, window, …). |
| 3 | **Static viewer** | Search → ascent → bloom works for the golden set, as plain SVG without polish. |
| 4 | **Big families** | Canvas fallback and branch collapsing keep the largest PIE roots at 60fps on a mid-range phone. |
| 5 | **Polish** | Animations, explanation panel, attribution, light/dark mode, accessibility pass (keyboard navigation of the tree, screen-reader path summary). |
| 6 | **Ship v0.1** | Deployed, with the share-alike dataset published and a docs page on how it was built. |
| 7 | **Impostor** | Puzzle generator, about 60 curated days queued, share card. |

## 7. Risks and how to handle them

| Risk | Mitigation |
|------|------------|
| Wiktionary data is inconsistent (missing links, conflicting chains, joke or folk etymologies) | Reconcile both directions, show uncertainty, always link the source, keep a known-gaps doc, and use the golden test set as the quality gate. |
| Huge families make an unreadable hairball | Spanning-tree layout, collapse by distance, Canvas rendering, and a "zoom to branch" mode. |
| Shards that are too big for mobile | Split large families into sub-shards per branch and load them on demand. |
| Reconstructed forms (\*gʰóstis) puzzle casual users | Visually distinct "reconstructed" nodes plus a one-line explainer tooltip. |
| License compliance | Attribution footer on every view, a published dataset with a CC BY-SA license, and a link on every node to its Wiktionary page. |
| Puzzle decoys that are actually related | Decoys must have *no* path within N hops in the graph, and every puzzle gets a human check. |

## 8. Open questions

1. **Upstream reconstructions.** Do we stop at PIE, or include higher-level proposals
   (e.g. Nostratic)? Current lean: stop at whatever Wiktionary marks as mainstream, and
   leave the rest out.
2. **Meaning drift.** Show glosses on every node, or only along the focused path?
   Prototype both.
3. **Build-time LLM stories (v0.3).** Are they worth it? They'd only be acceptable if
   strictly grounded and clearly labeled. Decide after v0.1 feedback.
4. **Name.** "Cognate" is the working name. Check whether the domain is free.

---

## Build status (2026-12-18)

Built in `cognate/`. See `cognate/README.md` and `cognate/docs/data.md`.

- **Milestones 1–5 and 7 done**, run locally: data pipeline, golden tests (50/53), static viewer,
  big-family handling (progressive disclosure, Canvas past 1,500 nodes), polish (story panel,
  attribution, light/dark mode, keyboard navigation), and Impostor (43 curated puzzles).
- **Milestone 6 (ship) not done.** Nothing has been deployed or published.
- **Changes from the plan:** the front end is plain JavaScript modules instead of Svelte, and
  the pipeline uses the Python standard library instead of DuckDB. Neither Node nor DuckDB
  was installed, and no build step was needed.
- **Not verified:** frame rate on a real mid-range phone, or a screen-reader pass.
  Checks so far were headless Chrome screenshots and DOM inspection.
