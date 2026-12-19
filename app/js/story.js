// Plain-language explanation of a word's line of descent, built from templates.
import { langName } from './data.js';

const VERB = {
  inh: 'was inherited from', bor: 'was borrowed from', lbor: 'was borrowed by scholars from',
  slbor: 'was partly borrowed by scholars from', cal: 'was translated piece by piece from',
  sl: 'took a meaning from', der: 'comes from', cmp: 'was formed from', root: 'goes back to',
};
const WHICH = {
  inh: 'which was inherited from', bor: 'which was borrowed from', lbor: 'which was borrowed by scholars from',
  slbor: 'which was partly borrowed by scholars from', cal: 'which was itself a loan translation of',
  sl: 'which took a meaning from', der: 'which comes from', cmp: 'which was formed from', root: 'which goes back to',
};

// Languages readers are likely to recognize, in rough order of preference.
const FAMOUS = ['en', 'de', 'nl', 'sv', 'is', 'fr', 'es', 'it', 'pt', 'la', 'grc', 'el', 'ru', 'pl', 'cs',
  'ga', 'cy', 'sa', 'hi', 'fa', 'lt', 'got', 'non', 'ang', 'yi', 'da', 'no', 'ro', 'ca', 'uk', 'hy', 'sq'];

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const term = (n) => `${esc(langName(n.lang))} <span class="w">${esc(n.word)}</span>`;
const gl = (n) => (n.gloss && n.gloss.length < 60 ? ` (“${esc(n.gloss.replace(/\.$/, ''))}”)` : '');

/** Returns HTML paragraphs. path: node indices root..focus. */
export function story(fam, tree, path) {
  const nodes = path.map((i) => fam.nodes[i]);
  const focus = nodes[nodes.length - 1];
  const root = nodes[0];
  const paras = [];
  if (nodes.length === 1) {
    paras.push(`<p>${term(focus)} is the oldest form we can trace in this family.</p>`);
  } else {
    // Walk upward: focus -> ... -> root, two hops per sentence.
    const up = [...path].reverse();
    const sentences = [];
    let i = 0;
    while (i < up.length - 1) {
      const c = fam.nodes[up[i]];
      const e1 = tree.prev[up[i]];
      const p1 = fam.nodes[up[i + 1]];
      let s = `${i === 0 ? cap(term(c)) : term(c)} ${VERB[e1.rel] || 'comes from'} ${term(p1)}${gl(p1)}${e1.unc ? ', though this is uncertain' : ''}`;
      if (i + 2 < up.length) {
        const e2 = tree.prev[up[i + 1]];
        const p2 = fam.nodes[up[i + 2]];
        s += `, ${WHICH[e2.rel] || 'which comes from'} ${term(p2)}${gl(p2)}`;
        i += 2;
      } else i += 1;
      sentences.push(s + '.');
    }
    paras.push(`<p>${sentences.join(' ')}</p>`);
    const drift = meaning(nodes);
    if (drift) paras.push(`<p>${drift}</p>`);
  }
  const kin = cousins(fam, tree, path);
  if (kin.en.length) {
    paras.push(`<p>The same ${root.recon ? 'root' : 'source'} also gave English ${list(kin.en.map((n) => `<span class="w">${esc(n.word)}</span>`))}.</p>`);
  }
  if (kin.world.length) {
    paras.push(`<p>Across other languages its relatives include ${list(kin.world.map((n) => `${esc(langName(n.lang))} <span class="w">${esc(n.word)}</span>`))}.</p>`);
  }
  if (fam.up.length) {
    const u = fam.up[0];
    paras.push(`<p>Further back, ${esc(root.word)} may come from ${esc(langName(u.lang))} <span class="w">${esc(u.word)}</span>${u.gloss ? ` (“${esc(u.gloss)}”)` : ''}, but that link is speculative.</p>`);
  }
  return paras.join('');
}

function meaning(nodes) {
  const oldest = nodes.find((n) => n.gloss && n.gloss.length < 70);
  const focus = nodes[nodes.length - 1];
  if (!oldest || oldest === focus || !focus.gloss) return '';
  // Lowercase only a leading capital so "H₂O" and proper names survive.
  const tidy = (g) => g.replace(/[.…]$/, '').replace(/^[A-Z](?![A-Z₀-₉])/, (c) => c.toLowerCase());
  const a = tidy(oldest.gloss);
  const b = tidy(focus.gloss);
  const al = a.toLowerCase(), bl = b.toLowerCase();
  if (al === bl || bl.includes(al) || al.includes(bl)) {
    return `The meaning has stayed remarkably stable: ${esc(langName(oldest.lang))} ${esc(oldest.word)} already meant “${esc(a)}”.`;
  }
  return `Along the way the meaning shifted: ${esc(langName(oldest.lang))} <span class="w">${esc(oldest.word)}</span> meant “${esc(a)}”; today the ${esc(langName(focus.lang))} word means “${esc(b)}${focus.gloss.endsWith('…') ? '…' : ''}”.`;
}

function cap(html) {
  return html.charAt(0).toUpperCase() + html.slice(1);
}
function list(items) {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/** Notable relatives: common English words, and one word per well-known language. */
export function cousins(fam, tree, path, { en = 8, world = 6 } = {}) {
  const onPath = new Set(path);
  const focusWord = fam.nodes[path[path.length - 1]].word.toLowerCase();
  const enN = fam.nodes.filter((n) => n.lang === 'en' && !onPath.has(n.i) && !n.word.includes(' ')
    && n.word.toLowerCase() !== focusWord && /^[a-z][a-z-]*$/i.test(n.word) && n.word[0] === n.word[0].toLowerCase());
  enN.sort((a, b) => (b.pop - a.pop) || (a.word.length - b.word.length) || a.word.localeCompare(b.word));
  // Skip near-duplicates of words already chosen (guest / guests / guesthouse).
  const pick = [];
  for (const n of enN) {
    if (pick.length >= en) break;
    const w = n.word.toLowerCase();
    if (pick.some((p) => w.startsWith(p.word.toLowerCase()) || p.word.toLowerCase().startsWith(w))) continue;
    if (w.startsWith(focusWord) || focusWord.startsWith(w)) continue;
    pick.push(n);
  }
  const seen = new Set(['en']);
  const worldN = [];
  for (const lang of FAMOUS) {
    if (seen.has(lang)) continue;
    const cand = fam.nodes.filter((n) => n.lang === lang && !onPath.has(n.i) && !n.word.includes(' '));
    if (!cand.length) continue;
    cand.sort((a, b) => (tree.depth[a.i] - tree.depth[b.i]) || (a.word.length - b.word.length));
    worldN.push(cand[0]);
    seen.add(lang);
    if (worldN.length >= world) break;
  }
  return { en: pick, world: worldN };
}
