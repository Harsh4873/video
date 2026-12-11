import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutConcepts, neighbors } from './graph.ts';
import type { Concept, Relation } from './model.ts';

function concept(id: string, firstMention: number, importance: 1 | 2 | 3 = 2): Concept {
  return { id, label: id, description: '', importance, firstMention, quote: '' };
}

const concepts = Array.from({ length: 12 }, (_, i) => concept(`c${i}`, i * 60, ((i % 3) + 1) as 1 | 2 | 3));
const relations: Relation[] = [
  { from: 'c0', to: 'c1', type: 'leads_to', label: '' },
  { from: 'c1', to: 'c2', type: 'leads_to', label: '' },
  { from: 'c2', to: 'c3', type: 'leads_to', label: '' },
  { from: 'c5', to: 'c9', type: 'causes', label: '' },
  { from: 'c4', to: 'c11', type: 'contrasts_with', label: '' },
];
const opts = { width: 1000, height: 600, duration: 720 };

test('layout is deterministic and stays inside the canvas', () => {
  const a = layoutConcepts(concepts, relations, opts);
  const b = layoutConcepts(concepts, relations, opts);
  assert.deepEqual(a, b);
  assert.equal(a.length, concepts.length);
  for (const p of a) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(p.x >= 0 && p.x <= opts.width && p.y >= 0 && p.y <= opts.height, `${p.id} out of bounds`);
  }
});

test('concepts introduced later sit further right on average', () => {
  const pos = new Map(layoutConcepts(concepts, relations, opts).map((p) => [p.id, p]));
  const firstHalf = concepts.slice(0, 6).reduce((s, c) => s + pos.get(c.id)!.x, 0) / 6;
  const secondHalf = concepts.slice(6).reduce((s, c) => s + pos.get(c.id)!.x, 0) / 6;
  assert.ok(secondHalf > firstHalf + 100, `${firstHalf} vs ${secondHalf}`);
});

test('no two nodes overlap', () => {
  const nodes = layoutConcepts(concepts, relations, opts);
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
      assert.ok(d > nodes[i].r + nodes[j].r, `${nodes[i].id} overlaps ${nodes[j].id}`);
    }
  }
});

test('important concepts get bigger nodes and empty input is fine', () => {
  const nodes = layoutConcepts([concept('a', 0, 1), concept('b', 5, 3)], [], opts);
  assert.ok(nodes[1].r > nodes[0].r);
  assert.deepEqual(layoutConcepts([], [], opts), []);
  assert.equal(layoutConcepts([concept('solo', 0)], [], { ...opts, duration: 0 }).length, 1);
});

test('neighbors returns both directions', () => {
  assert.deepEqual([...neighbors('c2', relations)].sort(), ['c1', 'c3']);
  assert.deepEqual([...neighbors('c7', relations)], []);
});
