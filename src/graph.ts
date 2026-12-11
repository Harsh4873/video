import type { Concept, Relation } from './model.ts';

export interface PositionedNode {
  id: string;
  x: number;
  y: number;
  r: number;
}

export interface LayoutOptions {
  width: number;
  height: number;
  duration: number;
  iterations?: number;
  /** How strongly a concept is pulled toward its moment in the video along x (0 = ignore time). */
  timePull?: number;
}

/**
 * Deterministic force layout for the concept map. Concepts drift left to right
 * in the order the video introduces them, connected ideas pull together and
 * every node repels every other so labels stay readable. Same input, same picture.
 */
export function layoutConcepts(concepts: Concept[], relations: Relation[], opts: LayoutOptions): PositionedNode[] {
  const { width, height } = opts;
  const iterations = opts.iterations ?? 300;
  const timePull = opts.timePull ?? 0.04;
  const n = concepts.length;
  if (n === 0) return [];

  const pad = 70;
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const duration = opts.duration > 0 ? opts.duration : Math.max(1, ...concepts.map((c) => c.firstMention + 1));
  const order = concepts.map((c, i) => ({ c, i })).sort((a, b) => a.c.firstMention - b.c.firstMention || a.i - b.i);
  const rank = new Map(order.map((o, k) => [o.c.id, k]));

  const targetX = concepts.map((c) => {
    const byTime = c.firstMention / duration;
    const byRank = n > 1 ? (rank.get(c.id) ?? 0) / (n - 1) : 0.5;
    return pad + innerW * (0.5 * byTime + 0.5 * byRank);
  });

  const nodes = concepts.map((c, i) => ({
    id: c.id,
    x: targetX[i],
    // Deterministic zig-zag start so nodes are not stacked on one line.
    y: pad + innerH * (0.5 + 0.35 * Math.sin((rank.get(c.id) ?? i) * 2.399)),
    vx: 0,
    vy: 0,
    r: 14 + c.importance * 7,
  }));
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const edges = relations
    .map((r) => [index.get(r.from), index.get(r.to)] as const)
    .filter((e): e is readonly [number, number] => e[0] !== undefined && e[1] !== undefined);

  const ideal = Math.min(180, Math.max(90, Math.sqrt((innerW * innerH) / n) * 0.8));
  const repulse = ideal * ideal;

  for (let step = 0; step < iterations; step++) {
    const cooling = 1 - step / iterations;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) {
          dx = (i - j) * 0.1;
          dy = 0.1;
          d2 = dx * dx + dy * dy;
        }
        const minGap = a.r + b.r + 40;
        const force = repulse / d2 + (d2 < minGap * minGap ? 2 : 0);
        const d = Math.sqrt(d2);
        const fx = (dx / d) * force;
        const fy = (dy / d) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
    }
    for (const [i, j] of edges) {
      const a = nodes[i];
      const b = nodes[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const force = (d - ideal) * 0.05;
      a.vx += (dx / d) * force;
      a.vy += (dy / d) * force;
      b.vx -= (dx / d) * force;
      b.vy -= (dy / d) * force;
    }
    for (let i = 0; i < n; i++) {
      const node = nodes[i];
      node.vx += (targetX[i] - node.x) * timePull;
      node.vy += (pad + innerH / 2 - node.y) * 0.01;
      const max = 12 * cooling + 0.5;
      const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy);
      if (speed > max) {
        node.vx = (node.vx / speed) * max;
        node.vy = (node.vy / speed) * max;
      }
      node.x = clamp(node.x + node.vx, pad, width - pad);
      node.y = clamp(node.y + node.vy, pad, height - pad);
      node.vx *= 0.6;
      node.vy *= 0.6;
    }
  }

  return nodes.map(({ id, x, y, r }) => ({ id, x: round(x), y: round(y), r }));
}

/** Concepts directly linked to the given one. */
export function neighbors(id: string, relations: Relation[]): Set<string> {
  const out = new Set<string>();
  for (const r of relations) {
    if (r.from === id) out.add(r.to);
    if (r.to === id) out.add(r.from);
  }
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function round(v: number): number {
  return Math.round(v * 10) / 10;
}
