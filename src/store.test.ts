import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryStorage } from './store.ts';
import { DEMO_EXPLAINER } from './demo.ts';

const id = (n: number) => `video${String(n).padStart(6, '0')}`;

test('api key and model round-trip, and a blank key clears it', () => {
  const storage = memoryStorage();
  const store = createStore(storage);
  store.setApiKey('  abc  ');
  store.setModel('protected.Claude-Opus-5.6');
  assert.equal(store.getApiKey(), 'abc');
  assert.equal(store.getModel(), 'protected.Claude-Opus-5.6');
  store.setApiKey('');
  assert.equal(store.getApiKey(), '');
  assert.ok(!storage.data.has('video.tamuApiKey'));
});

test('results are saved, listed newest first and capped at 8', () => {
  const storage = memoryStorage();
  const store = createStore(storage);
  for (let i = 0; i < 10; i++) {
    store.saveResult({ videoId: id(i), model: 'm', createdAt: i, explainer: { ...DEMO_EXPLAINER, title: `T${i}` } });
  }
  assert.deepEqual(store.recent().map((r) => r.title), ['T9', 'T8', 'T7', 'T6', 'T5', 'T4', 'T3', 'T2']);
  assert.equal(store.getResult(id(0)), null);
  assert.equal(store.getResult(id(9))?.explainer.title, 'T9');
  assert.equal([...storage.data.keys()].filter((k) => k.startsWith('video.result.')).length, 8);
});

test('re-saving a video moves it to the top without duplicating it', () => {
  const store = createStore(memoryStorage());
  store.saveResult({ videoId: id(1), model: 'm', createdAt: 1, explainer: DEMO_EXPLAINER });
  store.saveResult({ videoId: id(2), model: 'm', createdAt: 2, explainer: DEMO_EXPLAINER });
  store.saveResult({ videoId: id(1), model: 'm', createdAt: 3, explainer: DEMO_EXPLAINER });
  assert.deepEqual(store.recent().map((r) => r.videoId), [id(1), id(2)]);
  store.forget(id(1));
  assert.deepEqual(store.recent().map((r) => r.videoId), [id(2)]);
  assert.equal(store.getResult(id(1)), null);
});

test('broken or missing storage never throws', () => {
  const broken = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('full'); },
    removeItem: () => { throw new Error('denied'); },
  };
  for (const store of [createStore(broken), createStore(null)]) {
    assert.equal(store.getApiKey(), '');
    assert.deepEqual(store.recent(), []);
    store.saveResult({ videoId: id(1), model: 'm', createdAt: 1, explainer: DEMO_EXPLAINER });
    assert.equal(store.getResult(id(1)), null);
  }
});

test('corrupt saved data is ignored', () => {
  const storage = memoryStorage();
  storage.setItem('video.recent', '{not json');
  storage.setItem(`video.result.${id(1)}`, '{"videoId":"other"}');
  const store = createStore(storage);
  assert.deepEqual(store.recent(), []);
  assert.equal(store.getResult(id(1)), null);
});
