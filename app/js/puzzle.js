// Impostor: three words share an ancient root, one only looks like it does.
import { langName } from './data.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KEY = 'cognate-impostor';
let data = null;

async function load() {
  if (!data) {
    const r = await fetch('data/puzzles.json');
    if (!r.ok) throw new Error('no puzzles');
    data = await r.json();
  }
  return data;
}
function store() {
  try { return JSON.parse(localStorage.getItem(KEY)) || { games: {} }; } catch { return { games: {} }; }
}
function save(s) { localStorage.setItem(KEY, JSON.stringify(s)); }

function dayNumber(epoch) {
  const [y, m, d] = epoch.split('-').map(Number);
  const start = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today - start) / 86400000) + 1;
}
export function impostorDoneToday() {
  try {
    const s = store();
    return !!s.today && s.today === new Date().toDateString();
  } catch { return false; }
}

// Small seeded shuffle so a puzzle's tile order is the same for everyone.
function shuffled(arr, seed) {
  const a = arr.map((v, i) => [v, i]);
  let x = seed * 2654435761 % 4294967296;
  for (let i = a.length - 1; i > 0; i--) {
    x = (x * 1664525 + 1013904223) % 4294967296;
    const j = x % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function renderImpostor(el, which) {
  let d;
  try { d = await load(); } catch {
    el.innerHTML = '<div class="imp"><h1>Impostor</h1><p class="sub">Puzzles aren\'t built yet.</p></div>';
    return;
  }
  const today = dayNumber(d.epoch);
  let n = which ? Math.max(1, Math.min(today, +which || today)) : today;
  const puz = d.puzzles[(n - 1) % d.puzzles.length];
  const st = store();
  const g = st.games[n] || { guesses: [] };
  const tiles = shuffled(puz.w, n);
  const done = g.guesses.includes(puz.imp) || g.guesses.length >= 2;
  const won = g.guesses.includes(puz.imp);

  const tileHtml = tiles.map(([w, i]) => {
    let cls = 'tile';
    let small = '';
    if (g.guesses.includes(i)) cls += i === puz.imp ? ' right' : ' wrong';
    if (done) {
      if (i === puz.imp) { cls += ' right'; small = esc(puz.iroot[1]); }
      else { cls += ' kin'; small = esc(puz.root[1]); }
    }
    return `<button type="button" class="${cls}" data-i="${i}" ${done || g.guesses.includes(i) ? 'disabled' : ''}>${esc(w)}<small>${small}</small></button>`;
  }).join('');

  const kin = puz.w.filter((_, i) => i !== puz.imp);
  const imp = puz.w[puz.imp];
  const href = (w, fid) => `#/w/en/${encodeURIComponent(w)}/${fid}`;
  const result = done ? `
    <div class="result" role="status">
      <h2>${won ? (g.guesses.length === 1 ? 'Spotted it first try.' : 'Got it on the second guess.') : 'This one was sneaky.'}</h2>
      <p><em>${esc(kin.join(', ').replace(/, ([^,]*)$/, ' and $1'))}</em> all descend from ${esc(langName(puz.root[0]))}
        <em>${esc(puz.root[1])}</em>${puz.root[2] ? ` (“${esc(puz.root[2])}”)` : ''}.</p>
      <p><em>${esc(imp)}</em> only looks related: it comes from ${esc(langName(puz.iroot[0]))}
        <em>${esc(puz.iroot[1])}</em>${puz.iroot[2] ? ` (“${esc(puz.iroot[2])}”)` : ''}.</p>
      <div class="actions">
        <a class="btn primary" href="${href(kin[0], puz.fid)}">Explore the ${esc(puz.root[1])} family</a>
        <a class="btn" href="${href(imp, puz.ifid)}">Where “${esc(imp)}” really comes from</a>
        <button type="button" class="btn" id="share">Share result</button>
      </div>
    </div>` : `<p class="tries-left">${2 - g.guesses.length} guess${g.guesses.length ? '' : 'es'} left</p>`;

  const stats = st.stats || { played: 0, won: 0, streak: 0 };
  el.innerHTML = `<div class="imp">
    <p class="eyebrow">Impostor #${n}</p>
    <h1>Spot the impostor</h1>
    <p class="sub">Three of these words grew from the same ancient root. One only looks like it did. Which one is the impostor?</p>
    <div class="tiles" role="group" aria-label="Four words">${tileHtml}</div>
    ${result}
    <p class="hist">${n > 1 ? `<a href="#/impostor/${n - 1}">← Previous puzzle</a>` : ''}
      ${n < today ? ` · <a href="#/impostor/${n + 1}">Next →</a> · <a href="#/impostor">Today</a>` : ''}
      ${stats.played ? ` · Played ${stats.played} · Won ${stats.won} · Streak ${stats.streak}` : ''}</p>
  </div>`;

  el.querySelectorAll('.tile').forEach((b) => b.addEventListener('click', () => {
    const i = +b.dataset.i;
    const s = store();
    const gg = s.games[n] || { guesses: [] };
    if (gg.guesses.includes(i) || gg.guesses.includes(puz.imp) || gg.guesses.length >= 2) return;
    gg.guesses.push(i);
    s.games[n] = gg;
    const finished = i === puz.imp || gg.guesses.length >= 2;
    if (finished && n === today) {
      const stt = s.stats || { played: 0, won: 0, streak: 0 };
      stt.played++;
      if (i === puz.imp) { stt.won++; stt.streak = (s.lastWon === n - 1 ? stt.streak : 0) + 1; s.lastWon = n; } else stt.streak = 0;
      s.stats = stt;
      s.today = new Date().toDateString();
      document.querySelector('.nav .dot')?.classList.add('done');
    }
    save(s);
    renderImpostor(el, which);
  }));
  el.querySelector('#share')?.addEventListener('click', async () => {
    const squares = g.guesses.map((i) => (i === puz.imp ? '🟩' : '🟥')).join('');
    const text = `Cognate Impostor #${n} ${squares}\n${location.origin}${location.pathname}#/impostor/${n}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); flash(el, 'Copied to clipboard'); }
    } catch { /* user cancelled */ }
  });
}

function flash(el, msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.append(t);
  setTimeout(() => t.remove(), 2000);
}
