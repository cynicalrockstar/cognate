// Tree rendering: SVG for normal sizes, Canvas past CANVAS_AT nodes. Shared pan/zoom,
// hover tips, keyboard navigation, and the ascent + bloom animation.
import { langName } from './data.js';

const SVGNS = 'http://www.w3.org/2000/svg';
export const CANVAS_AT = 1500;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Shape per language family (second cue besides color). Path centered at 0,0. */
export function shape(fam, r = 5) {
  const s = r;
  switch (fam) {
    case 'pie': return `M${-s * 1.5},0a${s * 1.5},${s * 1.5} 0 1,0 ${s * 3},0a${s * 1.5},${s * 1.5} 0 1,0 ${-s * 3},0Z`;
    case 'gem': return `M${-s},0a${s},${s} 0 1,0 ${s * 2},0a${s},${s} 0 1,0 ${-s * 2},0Z`;
    case 'itc': { const q = s * 0.88; return `M${-q},${-q}H${q}V${q}H${-q}Z`; }
    case 'grk': return `M0,${-s * 1.25}L${s * 1.25},0L0,${s * 1.25}L${-s * 1.25},0Z`;
    case 'cel': return `M0,${-s * 1.2}L${s * 1.1},${s * 0.85}H${-s * 1.1}Z`;
    case 'bsl': return `M0,${s * 1.2}L${s * 1.1},${-s * 0.85}H${-s * 1.1}Z`;
    case 'iir': { const t = s * 0.42, u = s * 1.1; return `M${-t},${-u}H${t}V${-t}H${u}V${t}H${t}V${u}H${-t}V${t}H${-u}V${-t}H${-t}Z`; }
    case 'ine': { let d = ''; for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i; d += (i ? 'L' : 'M') + (Math.cos(a) * s * 1.1).toFixed(2) + ',' + (Math.sin(a) * s * 1.1).toFixed(2); } return d + 'Z'; }
    default: return `M${-s * 0.8},0a${s * 0.8},${s * 0.8} 0 1,0 ${s * 1.6},0a${s * 0.8},${s * 0.8} 0 1,0 ${-s * 1.6},0Z`;
  }
}
const HOLLOW = new Set(['x']);

function polar(a, r) { return [Math.cos(a) * r, Math.sin(a) * r]; }
function linkPath(p, c) {
  const rm = (p.r + c.r) / 2;
  const [x1, y1] = p.r === 0 ? [p.x, p.y] : polar(p.a, rm);
  const [x2, y2] = polar(c.a, rm);
  return `M${p.x.toFixed(1)},${p.y.toFixed(1)}C${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${c.x.toFixed(1)},${c.y.toFixed(1)}`;
}
function crossPath(p, c) {
  const mx = (p.x + c.x) / 2 * 0.55, my = (p.y + c.y) / 2 * 0.55;
  return `M${p.x.toFixed(1)},${p.y.toFixed(1)}Q${mx.toFixed(1)},${my.toFixed(1)} ${c.x.toFixed(1)},${c.y.toFixed(1)}`;
}
const BORROW = new Set(['bor', 'lbor', 'slbor', 'cal', 'sl']);

export class TreeView {
  constructor(stage, { onSelect, onExpand, onCursor }) {
    this.stage = stage;
    this.onSelect = onSelect;
    this.onExpand = onExpand;
    this.onCursor = onCursor;
    this.t = { k: 1, x: 0, y: 0 };
    this.tip = stage.querySelector('#tip');
    this.mode = null;
    this.el = null;
    this.cursor = null;
    this.colors = {};
    this.live = document.createElement('div');
    this.live.className = 'sr';
    this.live.setAttribute('aria-live', 'polite');
    stage.appendChild(this.live);
    stage.tabIndex = 0;
    this.bindPanZoom();
    this.bindKeys();
    new ResizeObserver(() => { if (this.mode === 'canvas') this.sizeCanvas(); }).observe(stage);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.refreshColors());
  }

  refreshColors() {
    const cs = getComputedStyle(document.documentElement);
    for (const f of ['pie', 'gem', 'itc', 'grk', 'cel', 'bsl', 'iir', 'ine', 'x']) this.colors[f] = cs.getPropertyValue(`--f-${f}`).trim();
    for (const v of ['ink', 'ink-2', 'ink-3', 'path', 'halo', 'accent']) this.colors[v] = cs.getPropertyValue(`--${v}`).trim();
    if (this.mode === 'canvas') this.draw();
  }

  /** d = {fam, tree, vis, layout, focus, path, dist} */
  render(d, { animate = true } = {}) {
    this.d = d;
    this.pathSet = new Set(d.path);
    this.pathEdges = new Set();
    for (let i = 1; i < d.path.length; i++) this.pathEdges.add(d.path[i]);
    this.refreshColors();
    const want = d.vis.shown.size > CANVAS_AT ? 'canvas' : 'svg';
    if (this.el) this.el.remove();
    this.mode = want;
    if (want === 'svg') this.buildSVG(animate && !reduceMotion());
    else this.buildCanvas();
    if (this.cursor == null || !d.vis.shown.has(this.cursor)) this.cursor = d.focus;
  }

  // ---------------- SVG ----------------
  buildSVG(animate) {
    const { fam, tree, vis, layout, focus, dist } = this.d;
    const { pos } = layout;
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Family tree of ${fam.rootNode.word}`);
    const g = document.createElementNS(SVGNS, 'g');
    svg.appendChild(g);
    this.world = g;

    let dTree = '', dBor = '', dCross = '';
    for (const x of vis.shown) {
      const e = tree.prev[x];
      if (!e || !vis.shown.has(e.p)) continue;
      if (this.pathEdges.has(x)) continue;
      const s = linkPath(pos.get(e.p), pos.get(x));
      if (BORROW.has(e.rel)) dBor += s; else dTree += s;
    }
    let crossCount = 0;
    for (const e of tree.cross) {
      if (crossCount > 400) break;
      if (vis.shown.has(e.p) && vis.shown.has(e.c) && e.rel !== 'root') {
        dCross += crossPath(pos.get(e.p), pos.get(e.c));
        crossCount++;
      }
    }
    const mk = (cls, dd) => {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('class', cls);
      p.setAttribute('d', dd || 'M0,0');
      g.appendChild(p);
      return p;
    };
    const edgesG = [mk('tree-edge cross', dCross), mk('tree-edge', dTree), mk('tree-edge bor', dBor)];
    // line of descent, drawn from the word up to the root
    let dPath = '';
    const path = this.d.path;
    for (let i = path.length - 1; i > 0; i--) {
      const p = pos.get(path[i - 1]), c = pos.get(path[i]);
      const seg = linkPath(p, c); // p -> c; reverse for upward drawing
      dPath += reverseCubic(seg);
    }
    const pathEl = mk('tree-path', dPath);

    // up-hints: possible deeper origins of the root
    if (fam.up.length) {
      const t = document.createElementNS(SVGNS, 'text');
      t.setAttribute('class', 'root-hint');
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('y', -26);
      t.textContent = 'possibly from ' + fam.up.map((u) => u.word + (u.gloss ? ` “${u.gloss}”` : '')).join(', ');
      g.appendChild(t);
    }

    const nodesG = document.createElementNS(SVGNS, 'g');
    g.appendChild(nodesG);
    const frag = document.createDocumentFragment();
    this.nodeEls = new Map();
    for (const x of vis.shown) {
      const n = fam.nodes[x];
      const p = pos.get(x);
      const ng = document.createElementNS(SVGNS, 'g');
      const onPath = this.pathSet.has(x);
      let cls = 'node';
      if (n.recon) cls += ' recon';
      if (onPath) cls += ' onpath';
      if (x === focus) cls += ' focus';
      if (x === fam.root) cls += ' root';
      ng.setAttribute('class', cls);
      ng.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
      ng.dataset.i = x;
      const sh = document.createElementNS(SVGNS, 'path');
      sh.setAttribute('class', 'shape');
      const r = x === focus ? 7 : onPath ? 6 : 4.2;
      sh.setAttribute('d', shape(n.fam, r));
      const col = `var(--f-${n.fam})`;
      if (HOLLOW.has(n.fam) || n.recon) sh.setAttribute('style', `fill:var(--bg);stroke:${col};stroke-width:1.6`);
      else sh.setAttribute('style', `fill:${col}`);
      ng.appendChild(sh);
      if (x === focus) {
        const ring = document.createElementNS(SVGNS, 'circle');
        ring.setAttribute('class', 'focus-ring');
        ring.setAttribute('r', 13);
        ng.insertBefore(ring, sh);
      }
      const t = document.createElementNS(SVGNS, 'text');
      t.textContent = n.word;
      const collapsed = tree.kids[x].length && !vis.open.has(x);
      const more = collapsed ? tree.size[x] - 1 : (vis.hiddenKids.get(x) || 0);
      if (x === fam.root) {
        t.setAttribute('text-anchor', 'middle');
        t.setAttribute('y', 26);
      } else if (onPath) {
        t.setAttribute('x', 11);
        t.setAttribute('dy', '.35em');
      } else {
        const deg = (p.a * 180) / Math.PI;
        const right = Math.cos(p.a) >= 0;
        t.setAttribute('transform', `rotate(${(right ? deg : deg + 180).toFixed(1)})`);
        t.setAttribute('text-anchor', right ? 'start' : 'end');
        t.setAttribute('x', right ? 8 : -8);
        t.setAttribute('dy', '.35em');
      }
      if (more) {
        const ts = document.createElementNS(SVGNS, 'tspan');
        ts.setAttribute('class', 'stub');
        ts.dataset.act = 'expand';
        ts.textContent = `  +${more}`;
        t.appendChild(ts);
      }
      ng.appendChild(t);
      const dd = dist.get(x) ?? 6;
      const op = onPath || x === fam.root ? 1 : Math.max(0.38, 1 - dd * 0.11);
      ng.dataset.op = op;
      ng.style.opacity = animate ? 0 : op;
      frag.appendChild(ng);
      this.nodeEls.set(x, ng);
    }
    nodesG.appendChild(frag);
    this.el = svg;
    this.stage.prepend(svg);
    this.applyTransform();

    svg.addEventListener('click', (ev) => {
      const ng = ev.target.closest('.node');
      if (!ng) return;
      const x = +ng.dataset.i;
      if (ev.target.closest('[data-act="expand"]')) this.onExpand(x);
      else this.onSelect(x);
    });
    svg.addEventListener('pointerover', (ev) => {
      const ng = ev.target.closest('.node');
      if (ng) this.showTip(+ng.dataset.i, ev);
    });
    svg.addEventListener('pointerout', (ev) => {
      if (ev.target.closest('.node')) this.hideTip();
    });

    if (animate) {
      const len = pathEl.getTotalLength();
      const dur = Math.min(1600, 350 + path.length * 160);
      pathEl.style.strokeDasharray = `${len} ${len}`;
      pathEl.style.strokeDashoffset = len;
      for (const eg of edgesG) eg.style.opacity = 0;
      // nodes along the path light up as the line reaches them
      for (let i = path.length - 1; i >= 0; i--) {
        const ng = this.nodeEls.get(path[i]);
        if (ng) ng.style.transition = `opacity .35s ${((path.length - 1 - i) / Math.max(1, path.length - 1)) * dur}ms`;
      }
      requestAnimationFrame(() => requestAnimationFrame(() => {
        pathEl.style.transition = `stroke-dashoffset ${dur}ms cubic-bezier(.45,.05,.3,1)`;
        pathEl.style.strokeDashoffset = 0;
        for (const x of path) { const ng = this.nodeEls.get(x); if (ng) ng.style.opacity = 1; }
        for (const eg of edgesG) { eg.style.transition = `opacity .6s ${dur}ms`; eg.style.opacity = ''; }
        for (const [x, ng] of this.nodeEls) {
          if (this.pathSet.has(x)) continue;
          ng.style.transition = `opacity .5s ${dur + Math.min(900, tree.depth[x] * 110)}ms`;
          ng.style.opacity = ng.dataset.op;
        }
      }));
    }
  }

  // ---------------- Canvas ----------------
  buildCanvas() {
    const c = document.createElement('canvas');
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', `Family tree of ${this.d.fam.rootNode.word}, ${this.d.vis.shown.size} words`);
    this.el = c;
    this.ctx = c.getContext('2d');
    this.stage.prepend(c);
    this.shapeCache = new Map();
    this.sizeCanvas();
    c.addEventListener('click', (ev) => {
      if (this.moved) return;
      const x = this.hit(ev);
      if (x == null) return;
      const { tree, vis } = this.d;
      const collapsed = tree.kids[x].length && !vis.open.has(x);
      if (collapsed && ev.shiftKey) this.onExpand(x); else this.onSelect(x);
    });
    c.addEventListener('dblclick', (ev) => { const x = this.hit(ev); if (x != null) this.onExpand(x); });
    c.addEventListener('pointermove', (ev) => {
      if (this.drag) return;
      const x = this.hit(ev);
      if (x == null) this.hideTip(); else this.showTip(x, ev);
      c.style.cursor = x == null ? '' : 'pointer';
    });
  }
  sizeCanvas() {
    const r = this.stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.el.width = Math.round(r.width * dpr);
    this.el.height = Math.round(r.height * dpr);
    this.dpr = dpr;
    this.draw();
  }
  hit(ev) {
    const r = this.stage.getBoundingClientRect();
    const wx = (ev.clientX - r.left - this.t.x) / this.t.k;
    const wy = (ev.clientY - r.top - this.t.y) / this.t.k;
    const lim = 12 / this.t.k;
    let best = null, bd = lim * lim;
    for (const [x, p] of this.d.layout.pos) {
      const dx = p.x - wx, dy = p.y - wy, dd = dx * dx + dy * dy;
      if (dd < bd) { bd = dd; best = x; }
    }
    return best;
  }
  draw() {
    if (this.mode !== 'canvas' || !this.d) return;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const { fam, tree, vis, layout, focus } = this.d;
      const { pos } = layout;
      const ctx = this.ctx, k = this.t.k, C = this.colors;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.el.width, this.el.height);
      ctx.setTransform(this.dpr * k, 0, 0, this.dpr * k, this.dpr * this.t.x, this.dpr * this.t.y);
      ctx.lineWidth = 1 / k;
      ctx.strokeStyle = C['ink-3'];
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      for (const x of vis.shown) {
        const e = tree.prev[x];
        if (!e || !vis.shown.has(e.p)) continue;
        const p = pos.get(e.p), c = pos.get(x);
        ctx.moveTo(p.x, p.y);
        const rm = (p.r + c.r) / 2;
        const [x1, y1] = p.r === 0 ? [p.x, p.y] : polar(p.a, rm);
        const [x2, y2] = polar(c.a, rm);
        ctx.bezierCurveTo(x1, y1, x2, y2, c.x, c.y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = C.path;
      ctx.lineWidth = 3 / k;
      ctx.beginPath();
      const path = this.d.path;
      for (let i = 1; i < path.length; i++) {
        const p = pos.get(path[i - 1]), c = pos.get(path[i]);
        const rm = (p.r + c.r) / 2;
        const [x1, y1] = p.r === 0 ? [p.x, p.y] : polar(p.a, rm);
        const [x2, y2] = polar(c.a, rm);
        ctx.moveTo(p.x, p.y);
        ctx.bezierCurveTo(x1, y1, x2, y2, c.x, c.y);
      }
      ctx.stroke();
      // nodes
      const r = 4.2 / Math.max(0.6, Math.min(k, 1.5)) ;
      for (const x of vis.shown) {
        const n = fam.nodes[x], p = pos.get(x);
        const onPath = this.pathSet.has(x);
        const key = n.fam + (onPath ? 'p' : '');
        if (!this.shapeCache.has(key)) this.shapeCache.set(key, new Path2D(shape(n.fam, onPath ? 6 : 4.2)));
        ctx.save();
        ctx.translate(p.x, p.y);
        const s = onPath ? 1 / Math.min(k, 1.5) : r / 4.2;
        ctx.scale(s, s);
        const col = C[n.fam];
        if (n.recon || HOLLOW.has(n.fam)) { ctx.fillStyle = C.halo; ctx.fill(this.shapeCache.get(key)); ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke(this.shapeCache.get(key)); }
        else { ctx.fillStyle = col; ctx.fill(this.shapeCache.get(key)); }
        ctx.restore();
      }
      // labels when legible
      const showAll = k >= 0.75;
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      for (const x of vis.shown) {
        const onPath = this.pathSet.has(x);
        if (!showAll && !onPath && x !== fam.root) continue;
        const n = fam.nodes[x], p = pos.get(x);
        const fs = (x === focus ? 19 : onPath ? 14 : 12) / Math.min(k, 1.5);
        ctx.font = `${n.recon ? 'italic ' : ''}${onPath ? '700 ' : ''}${fs}px ${getComputedStyle(document.body).getPropertyValue('--serif') || 'serif'}`;
        ctx.save();
        ctx.translate(p.x, p.y);
        let tx = 8 / Math.min(k, 1.5), align = 'left';
        if (!onPath && x !== fam.root) {
          const right = Math.cos(p.a) >= 0;
          ctx.rotate(right ? p.a : p.a + Math.PI);
          if (!right) { tx = -tx; align = 'right'; }
        } else if (x === fam.root) { align = 'center'; tx = 0; ctx.translate(0, 24 / Math.min(k, 1.5)); }
        ctx.textAlign = align;
        const collapsed = this.d.tree.kids[x].length && !vis.open.has(x);
        const label = n.word + (collapsed ? `  +${this.d.tree.size[x] - 1}` : '');
        ctx.strokeStyle = C.halo; ctx.lineWidth = 3.5 / Math.min(k, 1.5);
        ctx.strokeText(label, tx, 0);
        ctx.fillStyle = x === focus ? C.path : C.ink;
        ctx.fillText(label, tx, 0);
        ctx.restore();
      }
      if (this.cursor != null && pos.has(this.cursor)) {
        const p = pos.get(this.cursor);
        ctx.strokeStyle = C.accent; ctx.lineWidth = 2 / k;
        ctx.beginPath(); ctx.arc(p.x, p.y, 11 / Math.min(k, 1.5), 0, Math.PI * 2); ctx.stroke();
      }
    });
  }

  // ---------------- transform ----------------
  applyTransform() {
    if (this.mode === 'svg' && this.world) this.world.setAttribute('transform', `translate(${this.t.x},${this.t.y}) scale(${this.t.k})`);
    else this.draw();
  }
  fit(pad = 70) {
    if (!this.d) return;
    const r = this.stage.getBoundingClientRect();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of this.d.layout.pos.values()) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    const lab = this.d.vis.shown.size > 3 ? 90 : 140;
    x0 -= lab; x1 += lab; y0 -= lab * 0.6; y1 += lab * 0.6;
    const k = Math.min((r.width - pad) / (x1 - x0), (r.height - pad) / (y1 - y0), 1.4);
    this.t = { k, x: r.width / 2 - ((x0 + x1) / 2) * k, y: r.height / 2 - ((y0 + y1) / 2) * k };
    this.applyTransform();
  }
  /** Fit everything; if that makes labels too small, frame the line of descent instead. */
  fitPath(path) {
    this.fit();
    if (this.t.k >= 0.8) return;
    const r = this.stage.getBoundingClientRect();
    const pos = this.d.layout.pos;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const x of path) {
      const p = pos.get(x);
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    const k = Math.max(this.t.k, Math.min(0.95, (r.height - 160) / Math.max(1, y1 - y0 + 160)));
    this.t = { k, x: r.width / 2 - ((x0 + x1) / 2) * k, y: r.height / 2 - ((y0 + y1) / 2) * k };
    this.applyTransform();
  }
  zoomAt(sx, sy, f) {
    const k = Math.max(0.08, Math.min(6, this.t.k * f));
    const ff = k / this.t.k;
    this.t = { k, x: sx - (sx - this.t.x) * ff, y: sy - (sy - this.t.y) * ff };
    this.applyTransform();
  }
  bindPanZoom() {
    const st = this.stage;
    const pts = new Map();
    let last = null, pinch = null;
    st.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const r = st.getBoundingClientRect();
      this.zoomAt(ev.clientX - r.left, ev.clientY - r.top, Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0022)));
    }, { passive: false });
    st.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('button, .legend')) return;
      pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
      this.moved = false;
      if (pts.size === 1) { last = [ev.clientX, ev.clientY]; this.drag = true; }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) };
      }
    });
    st.addEventListener('pointermove', (ev) => {
      if (!pts.has(ev.pointerId)) return;
      pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const r = st.getBoundingClientRect();
        this.zoomAt((a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top, d / pinch.d);
        pinch.d = d;
        this.moved = true;
        return;
      }
      if (last) {
        const dx = ev.clientX - last[0], dy = ev.clientY - last[1];
        if (Math.abs(dx) + Math.abs(dy) > 3 || this.moved) {
          if (!this.moved) { st.setPointerCapture(ev.pointerId); st.classList.add('dragging'); this.hideTip(); }
          this.moved = true;
          this.t.x += dx; this.t.y += dy;
          last = [ev.clientX, ev.clientY];
          this.applyTransform();
        }
      }
    });
    const end = (ev) => {
      pts.delete(ev.pointerId);
      if (pts.size < 2) pinch = null;
      if (!pts.size) { last = null; this.drag = false; st.classList.remove('dragging'); }
    };
    st.addEventListener('pointerup', end);
    st.addEventListener('pointercancel', end);
    // Swallow the click that ends a drag.
    st.addEventListener('click', (ev) => { if (this.moved) { ev.stopPropagation(); this.moved = false; } }, true);
  }

  // ---------------- keyboard ----------------
  bindKeys() {
    this.stage.addEventListener('keydown', (ev) => {
      if (!this.d) return;
      const { tree, vis, fam } = this.d;
      const x = this.cursor ?? this.d.focus;
      const parent = tree.prev[x]?.p;
      const kids = vis.open.has(x) ? tree.kids[x].filter((k) => vis.shown.has(k)) : [];
      const sibs = parent != null ? tree.kids[parent].filter((k) => vis.shown.has(k)) : [x];
      const si = sibs.indexOf(x);
      let nx = null;
      switch (ev.key) {
        case 'ArrowUp': nx = parent; break;
        case 'ArrowDown': nx = kids.find((k) => this.pathSet.has(k)) ?? kids[0]; break;
        case 'ArrowLeft': nx = sibs[(si - 1 + sibs.length) % sibs.length]; break;
        case 'ArrowRight': nx = sibs[(si + 1) % sibs.length]; break;
        case 'Enter': case ' ': this.onSelect(x); ev.preventDefault(); return;
        case '+': case '=': if (tree.kids[x].length) this.onExpand(x); return;
        case 'f': this.fit(); return;
        default: return;
      }
      ev.preventDefault();
      if (nx == null) return;
      this.setCursor(nx);
      const n = fam.nodes[nx];
      this.live.textContent = `${n.word}, ${langName(n.lang)}${n.gloss ? ', ' + n.gloss : ''}`;
      this.onCursor?.(nx);
    });
  }
  setCursor(x) {
    if (this.mode === 'svg' && this.nodeEls) {
      this.nodeEls.get(this.cursor)?.classList.remove('cursor');
      this.nodeEls.get(x)?.classList.add('cursor');
    }
    this.cursor = x;
    const p = this.d.layout.pos.get(x);
    if (p) {
      const r = this.stage.getBoundingClientRect();
      const sx = p.x * this.t.k + this.t.x, sy = p.y * this.t.k + this.t.y;
      if (sx < 40 || sy < 40 || sx > r.width - 40 || sy > r.height - 40) {
        this.t.x += r.width / 2 - sx; this.t.y += r.height / 2 - sy;
        this.applyTransform();
      }
      this.showTipAt(x, p.x * this.t.k + this.t.x, p.y * this.t.k + this.t.y);
    }
    this.draw();
  }

  // ---------------- tips ----------------
  showTip(x, ev) {
    const r = this.stage.getBoundingClientRect();
    this.showTipAt(x, ev.clientX - r.left, ev.clientY - r.top);
  }
  showTipAt(x, sx, sy) {
    const n = this.d.fam.nodes[x];
    const tip = this.tip;
    tip.innerHTML = '';
    const w = document.createElement('div'); w.className = 'w'; w.textContent = n.word;
    const l = document.createElement('div'); l.className = 'l'; l.textContent = langName(n.lang) + (n.recon ? ' · reconstructed' : '');
    tip.append(w, l);
    if (n.gloss) { const g = document.createElement('div'); g.className = 'g'; g.textContent = n.gloss; tip.append(g); }
    const e = this.d.tree.prev[x];
    if (e) {
      const rl = document.createElement('div'); rl.className = 'l';
      rl.textContent = `${REL_LABEL[e.rel] || e.rel} ${this.d.fam.nodes[e.p].word}${e.unc ? ' (uncertain)' : ''}`;
      tip.append(rl);
    }
    tip.hidden = false;
    const r = this.stage.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(r.width - tw - 8, sx + 14) + 'px';
    tip.style.top = Math.min(r.height - th - 8, sy + 14) + 'px';
  }
  hideTip() { this.tip.hidden = true; }
}

export const REL_LABEL = {
  inh: 'inherited from', bor: 'borrowed from', lbor: 'learned borrowing from',
  slbor: 'semi-learned borrowing from', cal: 'calque of', sl: 'semantic loan from',
  der: 'derived from', cmp: 'formed from', root: 'from the root',
};

/** Reverse a single "M..C.. .. .." cubic segment so it draws from its end to its start. */
function reverseCubic(seg) {
  const m = seg.match(/^M([^C]+)C(\S+) (\S+) (\S+)$/);
  if (!m) return seg;
  const [, a, c1, c2, b] = m;
  return `M${b}C${c2} ${c1} ${a}`;
}
