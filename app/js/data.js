// Loading static data: meta, prefix-sharded search index, bucketed family files.

const cache = new Map();
async function getJSON(url) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return r.json();
    }).catch((e) => { cache.delete(url); throw e; }));
  }
  return cache.get(url);
}

export let meta = null;
export async function loadMeta() {
  meta = await getJSON('data/meta.json');
  meta.bigSet = new Set(meta.big);
  return meta;
}

/** Same folding as the pipeline: drop leading *, lowercase, strip diacritics. */
export function fold(s) {
  return s.replace(/^\*+/, '').toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
}

/** Same as build.py prefix_of. */
export function prefixOf(folded) {
  let p = '';
  for (const ch of folded) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) {
      p += ch;
      if (p.length === 2) break;
    } else break;
  }
  if (p) return p;
  return 'u' + (folded.codePointAt(0) >> 6).toString(16);
}

export function langName(code) {
  return meta.langs[code]?.[0] ?? code;
}
export function langFamily(code) {
  return meta.langs[code]?.[1] ?? 'x';
}
export const isProto = (code) => code.endsWith('-pro');

async function indexFile(prefix) {
  try {
    return await getJSON(`data/idx/${encodeURIComponent(prefix)}.json`);
  } catch {
    return [];
  }
}

/** Entries: {word, lang, fids, pop}. English first, exact matches first, then popularity. */
export async function search(q, limit = 12) {
  const fq = fold(q.trim());
  if (!fq) return [];
  const p = prefixOf(fq);
  if (p.length === 1 && /[a-z0-9]/.test(p) && fq.length < 2) return [];
  const entries = await indexFile(p);
  const out = [];
  for (const e of entries) {
    const fw = fold(e[0]);
    if (!fw.startsWith(fq)) continue;
    out.push({ word: e[0], lang: e[1], fids: e[2], pop: e[3] || 0, exact: fw === fq });
  }
  out.sort((a, b) =>
    (b.exact - a.exact) ||
    ((a.lang !== 'en') - (b.lang !== 'en')) ||
    (b.pop - a.pop) ||
    (a.word.length - b.word.length) ||
    a.word.localeCompare(b.word));
  return out.slice(0, limit);
}

/** Look a word up exactly (by language and display form, case-insensitive fallback). */
export async function lookup(lang, word) {
  const fw = fold(word);
  const entries = await indexFile(prefixOf(fw));
  let hit = entries.find((e) => e[1] === lang && e[0] === word);
  if (!hit) hit = entries.find((e) => e[1] === lang && fold(e[0]) === fw);
  return hit ? { word: hit[0], lang: hit[1], fids: hit[2], pop: hit[3] || 0 } : null;
}

export async function loadFamily(fid) {
  let raw;
  if (meta.bigSet.has(fid)) raw = await getJSON(`data/big/${fid}.json`);
  else raw = (await getJSON(`data/fam/${fid % meta.buckets}.json`))[fid];
  if (!raw) throw new Error(`family ${fid} not found`);
  if (!raw._fam) raw._fam = new Family(fid, raw);
  return raw._fam;
}

const REL = { i: 'inh', b: 'bor', l: 'lbor', s: 'slbor', c: 'cal', q: 'sl', d: 'der', m: 'cmp', r: 'root' };

export class Family {
  constructor(id, raw) {
    this.id = id;
    this.nodes = raw.n.map((n, i) => ({
      i, lang: n[0], word: n[1], gloss: n[2] || '', pop: n[3] || 0,
      fam: langFamily(n[0]), recon: isProto(n[0]) || n[1].startsWith('*'),
    }));
    this.children = this.nodes.map(() => []);
    this.parents = this.nodes.map(() => []);
    this.edges = raw.e.map(([p, c, r, u]) => {
      const e = { p, c, rel: REL[r] || 'der', unc: !!u };
      this.children[p].push(e);
      this.parents[c].push(e);
      return e;
    });
    this.root = 0;
    this.up = (raw.up || []).map(([lang, word, gloss, r]) => ({ lang, word, gloss, rel: REL[r] }));
  }
  find(lang, word) {
    let n = this.nodes.find((x) => x.lang === lang && x.word === word);
    if (!n) {
      const fw = fold(word);
      n = this.nodes.find((x) => x.lang === lang && fold(x.word) === fw);
    }
    return n || null;
  }
  get rootNode() { return this.nodes[this.root]; }
}

/** Wiktionary URL for a node. */
export function wiktionaryUrl(lang, word) {
  const name = langName(lang);
  if (isProto(lang) || word.startsWith('*')) {
    return `https://en.wiktionary.org/wiki/Reconstruction:${encodeURIComponent(name.replace(/ /g, '_'))}/${encodeURIComponent(word.replace(/^\*/, ''))}`;
  }
  // Page titles drop macrons/breves (and stress marks in Cyrillic).
  let title = word.normalize('NFD').replace(/[\u0304\u0306]/g, '');
  if (lang === 'ang') title = title.replace(/\u0307/g, '');
  if (/[\u0400-\u04FF]/.test(title)) title = title.replace(/[\u0301\u0300]/g, '');
  title = title.normalize('NFC');
  return `https://en.wiktionary.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}#${encodeURIComponent(name.replace(/ /g, '_'))}`;
}
