import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_EXPLAINER } from './demo.ts';
import { searchExplainer } from './search.ts';

test('searchExplainer returns empty array for blank query', () => {
  assert.deepEqual(searchExplainer(DEMO_EXPLAINER, '   '), []);
});

test('searchExplainer finds multi-term matches across sections and saved moments', () => {
  const hits = searchExplainer(
    DEMO_EXPLAINER,
    'relu modern',
    [{ id: 'm1', time: 1030, note: 'Compare ReLU with modern nets', createdAt: 1 }],
  );
  assert.ok(hits.some((h) => h.kind === 'chapter' && h.chapterIndex === 11));
  assert.ok(hits.some((h) => h.kind === 'concept' && h.title === 'ReLU'));
  assert.ok(hits.some((h) => h.kind === 'claim' && h.time === 1040));
  assert.ok(hits.some((h) => h.kind === 'moment' && h.time === 1030));
});

test('searchExplainer requires every term to match inside an entry', () => {
  const hits = searchExplainer(DEMO_EXPLAINER, 'sigmoid nonexistentword');
  assert.equal(hits.length, 0);
});
