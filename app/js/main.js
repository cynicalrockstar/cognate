import { loadMeta, meta, search, lookup, loadFamily, langName, wiktionaryUrl } from './data.js';
import { spanningTree, pathTo, disclose, radialLayout, distances } from './graph.js';
import { TreeView, shape, REL_LABEL } from './render.js';
import { story, cousins } from './story.js';
import { renderImpostor, impostorDoneToday } from './puzzle.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TRIES = ['guest', 'disaster', 'nice', 'window', 'muscle', 'salary', 'silly', 'hotel'];
// ?budget=N overrides how many words are shown at first (handy for testing big families).
const BUDGET = +new URLSearchParams(location.search).get('budget') || 130;

const views = { home: $('#home'), explore: $('#explore'), impostor: $('#impostor'), about: $('#about') };
function show(name) {
  for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
}
let loadingTimer = 0;
function loading(on) {
  clearTimeout(loadingTimer);
  if (on) loadingTimer = setTimeout(() => { $('#loading').hidden = false; }, 150);
  else $('#loading').hidden = true;
}
export function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.append(t);
  setTimeout(() => t.remove(), 2200);
}

export const wordHref = (lang, word, fid) =>
  `#/w/${encodeURIComponent(lang)}/${encodeURIComponent(word)}${fid != null ? '/' + fid : ''}`;

// ---------------------------------------------------------------- search boxes
function searchBox(input, list) {
  let items = [], sel = -1, seq = 0;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); sel = -1; };
  const paint = () => {
    list.innerHTML = '';
    if (!items.length) {
      if (input.value.trim().length >= 2) {
        const li = document.createElement('li'); li.className = 'none'; li.textContent = 'No matches in the family trees yet';
        list.append(li); list.hidden = false;
      } else close();
      return;
    }
    items.forEach((it, i) => {
      const li = document.createElement('li');
      li.id = `${list.id}-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', i === sel ? 'true' : 'false');
      li.innerHTML = `<span class="w">${esc(it.word)}</span><span class="l">${esc(langName(it.lang))}</span>`;
      li.addEventListener('mousedown', (ev) => { ev.preventDefault(); choose(i); });
      list.append(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (sel >= 0) input.setAttribute('aria-activedescendant', `${list.id}-${sel}`);
    else input.removeAttribute('aria-activedescendant');
  };
  const choose = (i) => {
    const it = items[i];
    if (!it) return;
    close();
    input.value = '';
    input.blur();
    location.hash = wordHref(it.lang, it.word);
  };
  let timer = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const my = ++seq;
      const res = await search(input.value);
      if (my !== seq) return;
      items = res; sel = res.length ? 0 : -1; paint();
    }, 110);
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); paint(); ev.preventDefault(); }
    else if (ev.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); ev.preventDefault(); }
    else if (ev.key === 'Escape') close();
  });
  input.form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!items.length && input.value.trim()) items = await search(input.value);
    if (items.length) choose(Math.max(0, sel));
    else toast(`“${input.value.trim()}” isn't in the family trees yet`);
  });
  input.addEventListener('blur', () => setTimeout(close, 120));
}

// ---------------------------------------------------------------- explore state
const S = { fam: null, tree: null, focus: null, entry: null, budget: BUDGET, expanded: new Set() };
let view;

async function openWord(lang, word, fidArg) {
  show('explore');
  loading(true);
  try {
    let entry = await lookup(lang, word);
    let fid = fidArg != null ? +fidArg : entry?.fids[0];
    if (fid == null) { notFound(word); return; }
    const fam = await loadFamily(fid);
    const node = fam.find(lang, word);
    if (!node) { notFound(word); return; }
    if (!entry) entry = { word: node.word, lang, fids: [fid] };
    const famChanged = S.fam !== fam;
    if (famChanged) {
      S.fam = fam;
      S.tree = spanningTree(fam);
      S.budget = BUDGET;
      S.expanded = new Set();
    }
    S.entry = entry;
    S.focus = node.i;
    draw({ refit: true, animate: true });
    renderPanel();
    document.title = `${node.word} — Cognate`;
  } catch (e) {
    console.error(e);
    toast('Could not load that family');
  } finally {
    loading(false);
  }
}

function notFound(word) {
  $('#panel').innerHTML = `<h2>${esc(word)}</h2><p class="gloss">This word isn't in the family trees yet. Wiktionary may not record its origin in a form Cognate can read.</p>
    <p><a href="https://en.wiktionary.org/wiki/${encodeURIComponent(word)}">Look it up on Wiktionary ↗</a></p>`;
}

function draw({ refit = false, animate = false } = {}) {
  const { fam, tree, focus } = S;
  const path = pathTo(tree, fam, focus);
  const pathSet = new Set(path);
  const vis = disclose(tree, fam, pathSet, S.budget, S.expanded);
  const layout = radialLayout(tree, fam, vis, focus);
  const dist = distances(tree, vis, focus);
  S.path = path;
  S.vis = vis;
  view.render({ fam, tree, vis, layout, focus, path, dist }, { animate });
  if (refit) view.fitPath(path);
  const total = fam.nodes.length;
  $('#count').textContent = vis.shown.size < total ? `${vis.shown.size} of ${total} words` : `${total} words`;
  $('#more').hidden = vis.shown.size >= total;
  renderLegend(vis);
}

function renderLegend(vis) {
  const fams = new Map();
  for (const x of vis.shown) { const f = S.fam.nodes[x].fam; fams.set(f, (fams.get(f) || 0) + 1); }
  const order = ['pie', 'gem', 'itc', 'grk', 'cel', 'bsl', 'iir', 'ine', 'x'];
  $('#legend').innerHTML = order.filter((f) => fams.has(f)).map((f) =>
    `<span><svg viewBox="-8 -8 16 16" aria-hidden="true"><path d="${shape(f, 5)}" style="fill:${f === 'x' ? 'none' : `var(--f-${f})`};stroke:var(--f-${f});stroke-width:1.5"/></svg>${esc(meta.families[f])}</span>`).join('');
}

const mark = (n) => `<svg class="mk" viewBox="-8 -8 16 16" aria-hidden="true"><path d="${shape(n.fam, 5)}" style="${n.recon || n.fam === 'x' ? `fill:var(--surface);stroke:var(--f-${n.fam});stroke-width:1.6` : `fill:var(--f-${n.fam})`}"/></svg>`;

async function renderPanel() {
  const { fam, tree, focus, path, entry } = S;
  const n = fam.nodes[focus];
  const root = fam.rootNode;
  const steps = [...path].reverse().map((i, j, arr) => {
    const m = fam.nodes[i];
    const e = tree.prev[i];
    const rel = e && j < arr.length - 1
      ? `<div><span class="rel${e.unc ? ' unc' : ''}">${esc(REL_LABEL[e.rel] || e.rel)}${e.unc ? ' (uncertain)' : ''} ↑</span></div>` : '';
    return `<li>${mark(m)}<a class="w" href="${wordHref(m.lang, m.word, fam.id)}">${esc(m.word)}</a><span class="l">${esc(langName(m.lang))}</span>
      <a class="src" href="${wiktionaryUrl(m.lang, m.word)}" target="_blank" rel="noopener" aria-label="${esc(m.word)} on Wiktionary">source ↗</a>
      ${m.gloss ? `<div class="g">${esc(m.gloss)}</div>` : ''}${rel}</li>`;
  }).join('');
  const kin = cousins(fam, tree, path, { en: 14, world: 10 });
  const chip = (m) => `<a href="${wordHref(m.lang, m.word, fam.id)}">${esc(m.word)}${m.lang !== 'en' ? `<small>${esc(langName(m.lang))}</small>` : ''}</a>`;
  const fids = entry?.fids || [fam.id];
  $('#panel').innerHTML = `
    <h2>${esc(n.word)}</h2>
    <div class="lang">${esc(langName(n.lang))}${n.recon ? ' · reconstructed' : ''}</div>
    ${n.gloss ? `<p class="gloss">${esc(n.gloss)}</p>` : ''}
    ${fids.length > 1 ? `<h3>Traces back to</h3><div class="roots" id="roots">${fids.map((f) => `<button type="button" data-fid="${f}" aria-pressed="${f === fam.id}">…</button>`).join('')}</div>` : ''}
    <h3>The story</h3>
    <div class="story">${story(fam, tree, path)}</div>
    <h3>Line of descent</h3>
    <ol class="steps">${steps}</ol>
    ${kin.en.length ? `<h3>English cousins</h3><div class="chips">${kin.en.map(chip).join('')}</div>` : ''}
    ${kin.world.length ? `<h3>Around the world</h3><div class="chips">${kin.world.map(chip).join('')}</div>` : ''}
    ${root.recon ? `<p class="recon-note">Words marked with * are <strong>reconstructed</strong>: no written record survives. Linguists infer them by comparing the words their descendants share.</p>` : ''}
    <p class="note">Built from Wiktionary etymologies. Links can be incomplete or disputed; dashed lines mark borrowings and “uncertain” marks links Wiktionary hedges. Follow “source” to check any step.</p>`;
  if (fids.length > 1) {
    const box = $('#roots');
    await Promise.all(fids.map(async (f) => {
      const b = box.querySelector(`[data-fid="${f}"]`);
      try {
        const ff = await loadFamily(f);
        const r = ff.rootNode;
        b.innerHTML = `${esc(r.word)}<small>${esc(langName(r.lang))}${r.gloss ? ' · ' + esc(r.gloss.slice(0, 28)) : ''}</small>`;
      } catch { b.remove(); }
    }));
    box.addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (b) location.hash = wordHref(n.lang, n.word, +b.dataset.fid);
    });
  }
}

// ---------------------------------------------------------------- about
function renderAbout() {
  const s = meta.stats;
  views.about.innerHTML = `<div>
    <h1>How Cognate works</h1>
    <p>Cognate draws word families from <a href="https://en.wiktionary.org/">Wiktionary</a>, the free dictionary,
      using the machine-readable extraction published by <a href="https://kaikki.org/">Wiktextract</a>.
      This build holds <strong>${s.nodes.toLocaleString()}</strong> words linked by <strong>${s.edges.toLocaleString()}</strong>
      etymological steps in <strong>${s.families.toLocaleString()}</strong> families (data built ${esc(meta.built)}).</p>
    <h2>Reading the tree</h2>
    <p>The oldest recoverable ancestor sits at the center. Your word hangs below it, and its line of descent is drawn
      in orange. Everything else is its family: words that grew from the same root. Color and shape show the
      language family; solid lines are inheritance and derivation, dashed lines are borrowings, and faint dotted
      arcs mark a second route by which one word reached another.</p>
    <h2>Where the links come from</h2>
    <ul>
      <li>English entries' etymology templates (<code>inh</code>, <code>bor</code>, <code>der</code> …) and their
        “from X, from Y” sentences give each word's ancestry.</li>
      <li>Reconstructed proto-language pages (Proto-Indo-European, Proto-Germanic, Proto-Italic, Proto-Celtic,
        Proto-Slavic and others) list their descendants, which gives the branching tree.</li>
      <li>Words are matched by spelling within a language. Where two unrelated words share a spelling (Middle English
        <em>yest</em> was both “guest” and “yeast”), an English word only joins a family that contains its own stated
        chain.</li>
    </ul>
    <h2>Known limits</h2>
    <ul>
      <li>Wiktionary is written by volunteers. Some chains stop early, some roots are disputed, and some links are
        missing. Every step links to its source so you can check it.</li>
      <li>Compound words join the families of their parts only one level deep, so families stay readable.</li>
      <li>Speculative deeper origins of a root are shown as a “possibly from” note rather than as a family link.</li>
    </ul>
    <h2>License</h2>
    <p>Etymological data © Wiktionary contributors, available under
      <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. The processed dataset this site
      serves (<code>data/</code>) is shared under the same license.</p>
    <h2>Keyboard</h2>
    <p>In the tree: arrow keys move between words (up = parent, down = child, left/right = siblings),
      <code>Enter</code> focuses a word, <code>+</code> opens a collapsed branch, <code>f</code> fits the view.</p>
  </div>`;
}

// ---------------------------------------------------------------- theme
function themeButton() {
  const b = document.createElement('button');
  b.className = 'theme';
  b.type = 'button';
  const modes = ['auto', 'light', 'dark'];
  const icon = { auto: '◐', light: '☀', dark: '☾' };
  let m = localStorage.getItem('cognate-theme') || 'auto';
  const apply = () => {
    if (m === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = m;
    b.textContent = icon[m];
    b.setAttribute('aria-label', `Theme: ${m}`);
    b.title = `Theme: ${m}`;
    view?.refreshColors();
  };
  b.addEventListener('click', () => { m = modes[(modes.indexOf(m) + 1) % 3]; localStorage.setItem('cognate-theme', m); apply(); });
  apply();
  $('.nav').append(b);
}

// ---------------------------------------------------------------- router
async function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (parts[0] === 'w' && parts[1] && parts[2]) return openWord(parts[1], parts[2], parts[3]);
  if (parts[0] === 'impostor') { show('impostor'); document.title = 'Impostor — Cognate'; return renderImpostor(views.impostor, parts[1]); }
  if (parts[0] === 'about') { show('about'); document.title = 'About — Cognate'; return renderAbout(); }
  show('home');
  document.title = 'Cognate — a living map of word ancestry';
}

async function init() {
  view = new TreeView($('#stage'), {
    onSelect: (x) => {
      const n = S.fam.nodes[x];
      if (x === S.focus) return;
      location.hash = wordHref(n.lang, n.word, S.fam.id);
    },
    onExpand: (x) => { S.expanded.add(x); draw(); },
  });
  themeButton();
  $('#fit').addEventListener('click', () => view.fit());
  $('#more').addEventListener('click', () => { S.budget = Math.min(S.budget * 2.5, 8000); draw({ refit: true }); });
  $('#tries').innerHTML = TRIES.map((w) => `<a href="${wordHref('en', w)}">${w}</a>`).join(' ');
  searchBox($('#q'), $('#suggest'));
  searchBox($('#q2'), $('#suggest2'));
  await loadMeta();
  if (impostorDoneToday()) document.querySelector('.nav .dot')?.classList.add('done');
  addEventListener('hashchange', route);
  route();
}
init();
