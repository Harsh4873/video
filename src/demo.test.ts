import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_EXPLAINER } from './demo.ts';
import { normalizeExplainer } from './model.ts';

test('the sample survives normalization unchanged', () => {
  const normalized = normalizeExplainer(structuredClone(DEMO_EXPLAINER), DEMO_EXPLAINER.durationSeconds);
  assert.deepEqual(normalized, DEMO_EXPLAINER);
});

test('the sample chapters cover the video without gaps', () => {
  const { chapters, durationSeconds } = DEMO_EXPLAINER;
  assert.equal(chapters[0].start, 0);
  assert.equal(chapters.at(-1)?.end, durationSeconds);
  for (let i = 1; i < chapters.length; i++) assert.equal(chapters[i].start, chapters[i - 1].end);
});
