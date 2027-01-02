import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryStorage } from './store.ts';
import { DEMO_EXPLAINER } from './demo.ts';

const id = (n: number) => `video${String(n).padStart(6, '0')}`;

test('model choice round-trips in storage', () => {
  const storage = memoryStorage();
  const store = createStore(storage);
  store.setModel('protected.Claude-Opus-5.6');
  assert.equal(store.getModel(), 'protected.Claude-Opus-5.6');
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
    assert.equal(store.getModel(), '');
    assert.deepEqual(store.recent(), []);
    store.saveResult({ videoId: id(1), model: 'm', createdAt: 1, explainer: DEMO_EXPLAINER });
    assert.equal(store.getResult(id(1)), null);
  }
});

test('corrupt saved data is ignored', () => {
  const storage = memoryStorage();
  storage.setItem('video.recent', '{not json');
  storage.setItem(`video.result.${id(1)}`, '{"videoId":"other"}');
  storage.setItem(`video.result.${id(2)}`, JSON.stringify({ videoId: id(2), explainer: { title: 'Broken' } }));
  const store = createStore(storage);
  assert.deepEqual(store.recent(), []);
  assert.equal(store.getResult(id(1)), null);
  assert.equal(store.getResult(id(2)), null);
});

test('saveResult does not add a failed write to recent', () => {
  const storage = memoryStorage();
  const flaky = {
    ...storage,
    setItem: (k: string, v: string) => {
      if (k.startsWith('video.result.')) throw new Error('quota');
      storage.setItem(k, v);
    },
  };
  const store = createStore(flaky);
  const ok = store.saveResult({ videoId: id(1), model: 'm', createdAt: 1, explainer: DEMO_EXPLAINER });
  assert.equal(ok, false);
  assert.deepEqual(store.recent(), []);
});

test('saved moments support add, edit, delete, and survive forget but clear on removeVideo', () => {
  const store = createStore(memoryStorage());
  store.saveResult({ videoId: id(1), model: 'm', createdAt: 1, explainer: DEMO_EXPLAINER });
  const added = store.addMoment(id(1), 120, '  Key formula  ', 10);
  store.addMoment(id(1), 30, 'Intro note', 20);
  const sorted = store.getMoments(id(1));
  assert.deepEqual(sorted.map((m) => [m.time, m.note]), [
    [30, 'Intro note'],
    [120, 'Key formula'],
  ]);

  store.updateMoment(id(1), added[0].id, 'Updated note');
  assert.equal(store.getMoments(id(1)).find((m) => m.id === added[0].id)?.note, 'Updated note');

  store.forget(id(1));
  assert.equal(store.getResult(id(1)), null);
  assert.equal(store.getMoments(id(1)).length, 2);

  store.removeMoment(id(1), added[0].id);
  assert.equal(store.getMoments(id(1)).length, 1);

  store.removeVideo(id(1));
  assert.deepEqual(store.getMoments(id(1)), []);
});

test('clearAllResults removes cached explainers and recent list', () => {
  const store = createStore(memoryStorage());
  store.saveResult({ videoId: id(1), model: 'm', createdAt: 1, explainer: DEMO_EXPLAINER });
  store.saveResult({ videoId: id(2), model: 'm', createdAt: 2, explainer: DEMO_EXPLAINER });
  store.clearAllResults();
  assert.deepEqual(store.recent(), []);
  assert.equal(store.getResult(id(1)), null);
  assert.equal(store.getResult(id(2)), null);
});
