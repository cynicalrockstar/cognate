// Pure graph logic: best paths, spanning tree, progressive disclosure, radial layout.

// Lower = preferred when choosing how to draw a word's line of descent.
export const WEIGHT = { inh: 1, der: 1.3, bor: 1.5, lbor: 1.5, slbor: 1.5, cal: 1.7, sl: 1.9, cmp: 2.6, root: 20 };
const FAMILY_ORDER = ['pie', 'gem', 'itc', 'grk', 'cel', 'bsl', 'iir', 'ine', 'x'];

class Heap {
  constructor() { this.a = []; }
  push(k, v) {
    const a = this.a; a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]]; i = p;
    }
  }
  pop() {
    const a = this.a; const top = a[0]; const last = a.pop();
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
  get size() { return this.a.length; }
}

/**
 * Shortest-weight tree from the family root. Every node's line of descent is its
 * cheapest path, so inherited chains win over borrowings and bare root links.
 */
export function spanningTree(fam) {
  const n = fam.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Array(n).fill(null);
  dist[fam.root] = 0;
  const h = new Heap();
  h.push(0, fam.root);
  while (h.size) {
    const [d, x] = h.pop();
    if (d > dist[x]) continue;
    for (const e of fam.children[x]) {
      // Tiny tie-break toward well-attested intermediates (more links = more pages agree).
      const deg = fam.children[e.c].length + fam.parents[e.c].length;
      const nd = d + (WEIGHT[e.rel] ?? 2) + (e.unc ? 1 : 0) + 0.2 / (1 + deg);
      if (nd < dist[e.c]) { dist[e.c] = nd; prev[e.c] = e; h.push(nd, e.c); }
    }
  }
  const kids = fam.nodes.map(() => []);
  const depth = new Int32Array(n);
  const order = [fam.root];
  for (let i = 0; i < order.length; i++) {
    const x = order[i];
    for (const e of fam.children[x]) {
      if (prev[e.c] === e) { kids[x].push(e.c); depth[e.c] = depth[x] + 1; order.push(e.c); }
    }
  }
  // Group siblings by language family, then language, then popularity, then word.
  const key = (i) => {
    const nd = fam.nodes[i];
    return [FAMILY_ORDER.indexOf(nd.fam), nd.lang, -nd.pop, nd.word];
  };
  for (const k of kids) {
    k.sort((a, b) => {
      const ka = key(a), kb = key(b);
      for (let j = 0; j < ka.length; j++) {
        if (ka[j] < kb[j]) return -1;
        if (ka[j] > kb[j]) return 1;
      }
      return 0;
    });
  }
  const size = new Int32Array(n).fill(1);
  for (let i = order.length - 1; i > 0; i--) {
    const x = order[i];
    size[prev[x].p] += size[x];
  }
  const cross = fam.edges.filter((e) => prev[e.c] !== e);
  return { prev, kids, depth, size, order, cross, reached: order.length };
}

export function pathTo(tree, fam, target) {
  const path = [];
  let x = target;
  while (x != null) {
    path.push(x);
    const e = tree.prev[x];
    x = e ? e.p : null;
  }
  return path.reverse(); // root ... target
}

const MAX_KIDS = 60;

/**
 * Decide what to show. Nodes near the focus path open first, then outward by depth,
 * until the budget is used. Branches left closed show a "+N" stub.
 */
export function disclose(tree, fam, pathSet, budget, expanded) {
  const shown = new Set([fam.root]);
  const open = new Set();
  const hiddenKids = new Map(); // node -> number of children not shown while open
  const dp = new Map([[fam.root, pathSet.has(fam.root) ? 0 : 1]]);
  const h = new Heap();
  h.push(0, fam.root);
  while (h.size) {
    const [, x] = h.pop();
    const kids = tree.kids[x];
    if (!kids.length) continue;
    const forced = pathSet.has(x) || expanded.has(x);
    let ks = kids;
    if (kids.length > MAX_KIDS && !expanded.has(x)) {
      const keep = new Set(
        [...kids].sort((a, b) => (fam.nodes[b].pop - fam.nodes[a].pop) || (tree.size[b] - tree.size[a]))
          .slice(0, MAX_KIDS));
      for (const k of kids) if (pathSet.has(k)) keep.add(k);
      ks = kids.filter((k) => keep.has(k));
    }
    if (!forced && shown.size + ks.length > budget) continue;
    open.add(x);
    if (ks.length < kids.length) hiddenKids.set(x, kids.length - ks.length);
    for (const k of ks) {
      shown.add(k);
      const d = pathSet.has(k) ? 0 : dp.get(x) + 1;
      dp.set(k, d);
      h.push(d * 1000 + tree.depth[k], k);
    }
  }
  return { shown, open, hiddenKids };
}

/**
 * Radial layout: each open node shares its angular span among visible children by
 * leaf count. The whole picture is rotated so the focus word hangs straight down,
 * and the line of descent reads upward to the root at the center.
 */
export function radialLayout(tree, fam, vis, focus) {
  const { shown, open } = vis;
  const leaves = new Map();
  const visKids = (x) => (open.has(x) ? tree.kids[x].filter((k) => shown.has(k)) : []);
  let maxDepth = 0;
  const post = [];
  const stack = [fam.root];
  while (stack.length) {
    const x = stack.pop();
    post.push(x);
    for (const k of visKids(x)) stack.push(k);
    if (tree.depth[x] > maxDepth) maxDepth = tree.depth[x];
  }
  for (let i = post.length - 1; i >= 0; i--) {
    const x = post[i];
    const ks = visKids(x);
    leaves.set(x, ks.length ? ks.reduce((s, k) => s + leaves.get(k), 0) : 1);
  }
  const L = leaves.get(fam.root);
  const ring = Math.max(95, Math.min(190, (L * 15) / (2 * Math.PI) / Math.max(1, maxDepth)));
  const pos = new Map();
  const span = L <= 2 ? Math.PI * 0.9 : 2 * Math.PI;
  // Iterative, so long chains can't overflow the stack.
  const q = [[fam.root, 0, span]];
  while (q.length) {
    const [x, a0, a1] = q.pop();
    pos.set(x, { a: (a0 + a1) / 2, r: tree.depth[x] * ring });
    let cur = a0;
    for (const k of visKids(x)) {
      const w = ((a1 - a0) * leaves.get(k)) / leaves.get(x);
      q.push([k, cur, cur + w]);
      cur += w;
    }
  }
  // Rotate so the focus sits at the bottom (angle pi/2 in screen space).
  const fa = pos.has(focus) ? pos.get(focus).a : 0;
  const rot = Math.PI / 2 - fa;
  for (const p of pos.values()) {
    p.a += rot;
    p.x = Math.cos(p.a) * p.r;
    p.y = Math.sin(p.a) * p.r;
  }
  return { pos, ring, maxDepth, leaves: L };
}

/** Tree distance from the focus among shown nodes (for fading). */
export function distances(tree, vis, focus) {
  const d = new Map([[focus, 0]]);
  const q = [focus];
  for (let i = 0; i < q.length; i++) {
    const x = q[i];
    const nb = [];
    const e = tree.prev[x];
    if (e) nb.push(e.p);
    if (vis.open.has(x)) for (const k of tree.kids[x]) if (vis.shown.has(k)) nb.push(k);
    for (const y of nb) if (!d.has(y)) { d.set(y, d.get(x) + 1); q.push(y); }
  }
  return d;
}
