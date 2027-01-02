import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chapterAt, normalizeExplainer, parseImportedExplainer, slug } from './model.ts';

const raw = {
  title: '  Neural nets  ',
  videoType: 'Lecture',
  tldr: 'A network is layers of numbers.',
  keyTakeaways: ['one', '', 'two'],
  durationSeconds: 600,
  chapters: [
    { start: 300, end: 0, title: 'Second', summary: 's2', onScreen: 'slide', takeaway: 't2' },
    { start: '0:00', end: 9999, title: 'First', summary: 's1', onScreen: '', takeaway: 't1' },
    { start: 300, title: 'Dup start', summary: 'x' },
    { start: 900, title: 'Past the end', summary: 'x' },
  ],
  concepts: [
    { id: 'Neuron', label: 'Neuron', description: 'holds a number', importance: 5, firstMention: 10, quote: 'q' },
    { id: 'neuron', label: 'Neuron again', importance: 0, firstMention: -5 },
    { label: 'Layer', importance: 2, firstMention: '1:00' },
    { label: '' },
  ],
  relations: [
    { from: 'neuron', to: 'layer', type: 'part of', label: '' },
    { from: 'Neuron', to: 'layer', type: 'causes' },
    { from: 'layer', to: 'missing', type: 'causes' },
    { from: 'layer', to: 'layer', type: 'causes' },
    { from: 'Layer', to: 'neuron-again', type: 'weird' },
  ],
  claims: [
    { text: 'Later claim', time: 500, kind: 'NUMBER', quote: '13,002', confidence: 'high' },
    { text: 'Early claim', time: 20, kind: 'gossip', confidence: 'nope' },
    { text: '', time: 1 },
  ],
};

test('normalizeExplainer cleans strings, enums and takeaways', () => {
  const e = normalizeExplainer(raw);
  assert.equal(e.title, 'Neural nets');
  assert.equal(e.videoType, 'lecture');
  assert.deepEqual(e.keyTakeaways, ['one', 'two']);
  assert.equal(e.durationSeconds, 600);
});

test('chapters are sorted, deduped, clamped and given ends', () => {
  const e = normalizeExplainer(raw);
  assert.deepEqual(
    e.chapters.map((c) => [c.title, c.start, c.end]),
    [
      ['First', 0, 300],
      ['Second', 300, 599],
      ['Past the end', 599, 600],
    ],
  );
  for (const c of e.chapters) assert.ok(c.end >= c.start);
});

test('known player duration wins over the model guess', () => {
  const e = normalizeExplainer(raw, 1000.7);
  assert.equal(e.durationSeconds, 1000);
  assert.equal(e.chapters.at(-1)?.start, 900);
});

test('concept ids are unique slugs and importance is 1 to 3', () => {
  const e = normalizeExplainer(raw);
  assert.deepEqual(e.concepts.map((c) => c.id), ['neuron', 'neuron-2', 'layer']);
  assert.deepEqual(e.concepts.map((c) => c.importance), [3, 1, 2]);
  assert.deepEqual(e.concepts.map((c) => c.firstMention), [10, 0, 60]);
});

test('relations resolve by id, slug or label and drop bad edges', () => {
  const e = normalizeExplainer(raw);
  assert.deepEqual(
    e.relations.map((r) => [r.from, r.to, r.type, r.label]),
    [
      ['neuron', 'layer', 'part_of', 'part of'],
      ['layer', 'neuron-2', 'related_to', 'related to'],
    ],
  );
});

test('claims are typed, sorted by time and empty ones dropped', () => {
  const e = normalizeExplainer(raw);
  assert.deepEqual(e.claims.map((c) => [c.text, c.time, c.kind, c.confidence]), [
    ['Early claim', 20, 'fact', 'medium'],
    ['Later claim', 500, 'number', 'high'],
  ]);
});

test('normalizeExplainer refuses empty or non-object output', () => {
  assert.throws(() => normalizeExplainer(null));
  assert.throws(() => normalizeExplainer([]));
  assert.throws(() => normalizeExplainer({ title: 'x' }));
});

test('chapterAt finds the containing chapter', () => {
  const { chapters } = normalizeExplainer(raw);
  assert.equal(chapterAt(chapters, 0), 0);
  assert.equal(chapterAt(chapters, 299), 0);
  assert.equal(chapterAt(chapters, 300), 1);
  assert.equal(chapterAt(chapters, 5000), 2);
  assert.equal(chapterAt([], 5), -1);
});

test('slug strips accents and symbols', () => {
  assert.equal(slug('Café au Lait!'), 'cafe-au-lait');
  assert.equal(slug('  --  '), '');
});

test('normalizeExplainer infers duration from chapters when missing', () => {
  const e = normalizeExplainer({
    title: 'No duration',
    tldr: 'Short summary',
    chapters: [{ start: 0, end: 185, title: 'Intro', summary: 'hi' }],
  });
  assert.equal(e.durationSeconds, 185);
});

test('parseImportedExplainer handles exported bundles and raw explainers', () => {
  const wrapped = parseImportedExplainer({
    videoId: 'aircAruvnKk',
    model: 'test-model',
    createdAt: 1700000000000,
    explainer: raw,
    moments: [{ time: '1:05', note: 'Important formula', createdAt: 1700000001000 }],
  });
  assert.equal(wrapped.videoId, 'aircAruvnKk');
  assert.equal(wrapped.model, 'test-model');
  assert.equal(wrapped.createdAt, 1700000000000);
  assert.deepEqual(wrapped.moments, [{ time: 65, note: 'Important formula', createdAt: 1700000001000 }]);

  const bare = parseImportedExplainer(raw, 'aircAruvnKk');
  assert.equal(bare.videoId, 'aircAruvnKk');
  assert.equal(bare.model, 'Imported JSON');
  assert.deepEqual(bare.moments, []);

  assert.throws(() => parseImportedExplainer('not-an-object'));
});
