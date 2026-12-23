import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVideo, buildRequestBody, explainHttpError, GeminiError, listModels, parseCandidate, pickModel, sortModels, type FetchLike } from './gemini.ts';

const ID = 'aircAruvnKk';

const goodExplainer = {
  title: 'T',
  videoType: 'lecture',
  tldr: 'Short.',
  keyTakeaways: ['a'],
  durationSeconds: 100,
  chapters: [{ start: 0, end: 100, title: 'All', summary: 's', onScreen: 'o', takeaway: 't' }],
  concepts: [],
  relations: [],
  claims: [],
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('request body sends the YouTube URL as video input with JSON output', () => {
  const body = buildRequestBody(ID, 1000, 'My title');
  assert.deepEqual(body.contents[0].parts[0], { fileData: { fileUri: `https://www.youtube.com/watch?v=${ID}` } });
  const prompt = (body.contents[0].parts[1] as { text: string }).text;
  assert.match(prompt, /16:40 long \(1000 seconds\)/);
  assert.match(prompt, /"My title"/);
  assert.match(prompt, /about 7 chapters/);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.generationConfig.responseSchema.type, 'OBJECT');
});

test('analyzeVideo posts with the key in a header, never the URL', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  const fake: FetchLike = async (url, init) => {
    seenUrl = url;
    seenInit = init;
    return jsonResponse(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(goodExplainer) }] } }] });
  };
  const result = await analyzeVideo({ apiKey: ' secret-key ', videoId: ID, model: 'models/gemini-x-flash', durationSeconds: 100, fetchImpl: fake });
  assert.equal(result.chapters.length, 1);
  assert.equal(seenUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-x-flash:generateContent');
  assert.ok(!seenUrl.includes('secret'));
  assert.equal((seenInit?.headers as Record<string, string>)['x-goog-api-key'], 'secret-key');
});

test('analyzeVideo maps HTTP failures to friendly errors', async () => {
  const fail = (status: number, message: string): FetchLike => async () => jsonResponse(status, { error: { message } });
  await assert.rejects(analyzeVideo({ apiKey: 'k', videoId: ID, model: 'gemini-x-flash', fetchImpl: fail(400, 'API key not valid. Please pass a valid API key.') }), (e: GeminiError) => e.kind === 'key');
  await assert.rejects(analyzeVideo({ apiKey: 'k', videoId: ID, model: 'gemini-x-flash', fetchImpl: fail(429, 'Resource has been exhausted') }), (e: GeminiError) => e.kind === 'quota');
  await assert.rejects(analyzeVideo({ apiKey: 'k', videoId: ID, model: 'gemini-x-flash', fetchImpl: fail(404, 'models/x is not found') }), (e: GeminiError) => e.kind === 'model');
  await assert.rejects(analyzeVideo({ apiKey: 'k', videoId: ID, model: 'gemini-x-flash', fetchImpl: fail(400, 'Cannot fetch content from the provided file URI') }), (e: GeminiError) => e.kind === 'video');
  await assert.rejects(
    analyzeVideo({ apiKey: 'k', videoId: ID, model: 'gemini-x-flash', fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }),
    (e: GeminiError) => e.kind === 'network',
  );
});

test('parseCandidate skips thought parts, strips fences and reports cut-offs', () => {
  const parsed = parseCandidate({
    candidates: [{ content: { parts: [{ text: 'thinking...', thought: true }, { text: '```json\n{"a":1}\n```' }] } }],
  });
  assert.deepEqual(parsed, { a: 1 });
  assert.throws(() => parseCandidate({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"a":' }] } }] }), /cut off/);
  assert.throws(() => parseCandidate({ candidates: [{ finishReason: 'SAFETY' }] }), /SAFETY/);
  assert.throws(() => parseCandidate({ promptFeedback: { blockReason: 'OTHER' } }), /declined/);
  assert.throws(() => parseCandidate(null), /no answer/);
});

test('explainHttpError keeps unknown messages', () => {
  const e = explainHttpError(500, { error: { message: 'Internal' } });
  assert.equal(e.kind, 'other');
  assert.match(e.message, /500: Internal/);
});

test('listModels keeps Gemini flash/pro text models and sorts newest flash first', async () => {
  const fake: FetchLike = async () =>
    jsonResponse(200, {
      models: [
        { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.1-flash-lite', displayName: 'Gemini 3.1 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.5-flash', displayName: 'Gemini 3.5 Flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemma-3-27b-it', supportedGenerationMethods: ['generateContent'] },
      ],
    });
  const models = await listModels('k', fake);
  assert.deepEqual(models.map((m) => m.id), ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-pro']);
});

test('sortModels puts stable builds before previews of the same version', () => {
  const sorted = sortModels([
    { id: 'gemini-2.5-flash-preview-05-20', label: '' },
    { id: 'gemini-2.5-flash', label: '' },
  ]);
  assert.equal(sorted[0].id, 'gemini-2.5-flash');
});

test('pickModel keeps a choice Google still offers and otherwise takes the newest Flash', async () => {
  const offer = (...ids: string[]): FetchLike => async () =>
    new Response(JSON.stringify({ models: ids.map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] })) }));
  assert.equal(await pickModel('k', '', offer('gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.1-pro')), 'gemini-3.8-flash');
  assert.equal(await pickModel('k', 'gemini-3.1-pro', offer('gemini-3.8-flash', 'gemini-3.1-pro')), 'gemini-3.1-pro');
  assert.equal(await pickModel('k', 'gemini-2.0-flash', offer('gemini-3.8-flash')), 'gemini-3.8-flash');
  assert.equal(await pickModel('k', 'gemini-2.5-flash', offer('gemini-2.5-flash', 'gemini-3.8-flash')), 'gemini-3.8-flash');
  await assert.rejects(pickModel('k', '', offer()), GeminiError);
});
