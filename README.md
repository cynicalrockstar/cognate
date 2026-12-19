# Cognate

A living map of word ancestry. Type a word and watch its line of descent climb back to its
oldest known root, then bloom out to every relative it has across the world's languages.
Includes **Impostor**, a daily puzzle: three words share an ancient root, one only looks like it.

The site is entirely static: plain HTML/CSS/JS with no build step, plus precomputed JSON.

![Cognate showing "disaster": its line of descent climbs through Middle French desastre, Italian disastro, Latin astrum and Ancient Greek ἄστρον to the Proto-Indo-European root for "star", with the story panel on the right](docs/img/disaster.png)

*"Disaster" is literally a "bad star": the orange line traces it back through Italian and
Latin to the Proto-Indo-European word for star, surrounded by the rest of that family.*

## Run it

The built word data (`app/data/`, about 97 MB) is checked in, so you can run the site
straight from a clone. All you need is Python 3, which macOS and most Linux systems include.

1. Clone the repository:

   ```bash
   git clone https://github.com/cynicalrockstar/cognate.git
   ```

2. Serve the `app/` folder:

   ```bash
   cd cognate/app && python3 -m http.server 8765
   ```

3. Open http://127.0.0.1:8765 in a browser. Try searching for *guest*, *disaster* or *water*,
   or open **Impostor** for the daily puzzle.

Stop the server with `Ctrl+C`.

Notes:

- Opening `app/index.html` directly from disk (`file://`) won't work, because browsers block
  JavaScript modules and data loading from local files. Serve it over HTTP as shown above.
  Any static file server works; with Node installed, `npx serve app` also does.
- To host it, upload the contents of `app/` to any static host (GitHub Pages, Cloudflare
  Pages, Netlify, S3). There's no server code and no build step. Hosts that serve gzip or
  brotli cut the data transfer to about 30 MB in total, and a page only loads the few files
  it needs.
- The theme button in the top bar switches between automatic, light and dark.

## Rebuild the data

Requires Python 3.9+ and nothing else. Download the Wiktextract JSONL dumps from
[kaikki.org](https://kaikki.org/) into `data/raw/`:

| File | Size |
|------|------|
| `kaikki.org-dictionary-English.jsonl` | 3.4 GB |
| `kaikki.org-dictionary-ProtoIndoEuropean.jsonl` | 13 MB |
| `kaikki.org-dictionary-ProtoGermanic.jsonl` | 68 MB |
| `kaikki.org-dictionary-ProtoWestGermanic.jsonl` | 51 MB |
| `kaikki.org-dictionary-ProtoSlavic.jsonl` | 52 MB |
| `kaikki.org-dictionary-ProtoCeltic.jsonl` | 12 MB |
| `kaikki.org-dictionary-ProtoItalic.jsonl` | 6 MB |
| `kaikki.org-dictionary-ProtoIndoIranian.jsonl` | 4 MB |
| `kaikki.org-dictionary-ProtoBaltoSlavic.jsonl` | 2 MB |

Then:

```bash
python3 pipeline/extract.py                        # ~2 min: raw edges -> data/work/
python3 pipeline/build.py                          # ~30 s: graph, families -> app/data/
python3 puzzles/generate.py --publish              # curated puzzles -> app/data/puzzles.json
python3 -m unittest pipeline/tests/test_golden.py  # 53 known etymologies, must be >= 90%
```

`python3 puzzles/generate.py` (without `--publish`) writes machine-suggested puzzles to
`puzzles/candidates.json` for a human to review before adding them to `puzzles/curated.json`.

## Layout

```
pipeline/   extract.py  stream dumps -> edges (templates, prose chains, descendant trees)
            build.py    reconcile -> graph -> root families -> sharded JSON + search index
            common.py   normalization, language families and age ranks
            tests/      golden etymology suite
puzzles/    generate.py, curated.json (source of truth), candidates.json (machine output)
app/        index.html, css/, js/ (data, graph, render, story, puzzle, main), data/ (built)
docs/       data.md: how the data is built, and its known gaps; PLAN.md: the original plan
```

## Data and license

Etymologies are © Wiktionary contributors, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
The built dataset in `app/data/` is a derivative and is shared under the same license
(`app/data/LICENSE.txt`). Every page shows attribution, and every step links to its Wiktionary source.
