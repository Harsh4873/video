import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_EXPLAINER, DEMO_VIDEO_ID } from './demo.ts';
import {
  formatJsonExport,
  formatMarkdown,
  formatPlainText,
  formatYouTubeChapters,
  safeFilename,
} from './export.ts';
import { parseImportedExplainer } from './model.ts';

const moments = [{ id: 'm1', time: 162, note: 'Good analogy for neurons', createdAt: 1700000000000 }];

test('formatYouTubeChapters produces timestamp-prefixed lines', () => {
  const out = formatYouTubeChapters(DEMO_EXPLAINER);
  const lines = out.split('\n');
  assert.equal(lines.length, DEMO_EXPLAINER.chapters.length);
  assert.equal(lines[0], '0:00 Reading a handwritten 3');
  assert.equal(lines[2], '2:42 Neurons hold numbers');
});

test('formatMarkdown includes metadata, links, claims, and saved moments', () => {
  const md = formatMarkdown(DEMO_EXPLAINER, DEMO_VIDEO_ID, {
    model: 'test-model',
    createdAt: Date.UTC(2026, 0, 15),
    moments,
  });
  assert.match(md, /^# But what is a neural network\?/);
  assert.match(md, /Model: test-model/);
  assert.match(md, /2026-01-15/);
  assert.match(md, /\[2:42\]\(https:\/\/www\.youtube\.com\/watch\?v=aircAruvnKk&t=162s\)/);
  assert.match(md, /## Saved moments/);
  assert.match(md, /Good analogy for neurons/);
});

test('formatPlainText formats readable sections with moments', () => {
  const txt = formatPlainText(DEMO_EXPLAINER, DEMO_VIDEO_ID, { moments });
  assert.match(txt, /SUMMARY/);
  assert.match(txt, /KEY POINTS/);
  assert.match(txt, /CHAPTERS/);
  assert.match(txt, /SAVED MOMENTS/);
  assert.match(txt, /\[2:42\] Good analogy for neurons/);
});

test('formatJsonExport round-trips through parseImportedExplainer', () => {
  const json = formatJsonExport(DEMO_EXPLAINER, DEMO_VIDEO_ID, {
    model: 'test-model',
    createdAt: 1700000000000,
    moments,
  });
  const imported = parseImportedExplainer(JSON.parse(json));
  assert.equal(imported.videoId, DEMO_VIDEO_ID);
  assert.equal(imported.model, 'test-model');
  assert.deepEqual(imported.explainer, DEMO_EXPLAINER);
  assert.equal(imported.moments.length, 1);
  assert.equal(imported.moments[0].note, 'Good analogy for neurons');
});

test('safeFilename creates clean ASCII names', () => {
  assert.equal(safeFilename('But what is a neural network?', DEMO_VIDEO_ID, 'md'), 'but-what-is-a-neural-network.md');
  assert.equal(safeFilename('!!!', DEMO_VIDEO_ID, '.json'), `${DEMO_VIDEO_ID}.json`);
});
