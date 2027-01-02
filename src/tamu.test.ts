import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeVideo,
  explainHttpError,
  handoffPrompt,
  inspectTranscript,
  listModels,
  parseAnswer,
  parseTranscript,
  pickModel,
  selectPreferredModel,
  sortModels,
  TAMU_API,
  TamuError,
  type FetchLike,
} from './tamu.ts';

const ID = 'aircAruvnKk';

const goodExplainer = {
  title: 'T',
  videoType: 'lecture',
  tldr: 'Short.',
  keyTakeaways: ['a'],
  durationSeconds: 100,
  chapters: [{ start: 0, end: 100, title: 'All', summary: 's', onScreen: '', takeaway: 't' }],
  concepts: [],
  relations: [],
  claims: [],
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('selectPreferredModel prefers Opus 5.6, then 5.5, then highest Opus version', () => {
  assert.equal(selectPreferredModel(['protected.Claude-Opus-5', 'protected.Claude-Opus-5.5', 'protected.Claude-Opus-5.6']), 'protected.Claude-Opus-5.6');
  assert.equal(selectPreferredModel(['anthropic/claude-opus-5-5', 'anthropic/claude-opus-5-6']), 'anthropic/claude-opus-5-6');
  assert.equal(selectPreferredModel(['claude-opus-5-6-20261221', 'claude-opus-5-6']), 'claude-opus-5-6');
  assert.equal(selectPreferredModel(['protected.Claude-Opus-5', 'protected.Claude Opus 5.5']), 'protected.Claude Opus 5.5');
  assert.equal(selectPreferredModel(['protected.Claude-Opus-5-20260901', 'claude-opus-5-5']), 'claude-opus-5-5');
  assert.equal(selectPreferredModel(['protected.Claude Opus 4.8', 'protected.Claude-Opus-5']), 'protected.Claude-Opus-5');
  assert.equal(selectPreferredModel(['corpus-chat', 'protected.Claude Opus 4.8']), 'protected.Claude Opus 4.8');
  assert.equal(selectPreferredModel(['other-chat-model', 'gpt-5']), 'other-chat-model');
});

test('parseTranscript handles YouTube paste, SRT, VTT, inline times, and truncation', () => {
  const yt = parseTranscript('0:00\nWelcome back\n0:14\nToday we build\n0:14\nToday we build\n1:02:03\nWrap up');
  assert.equal(yt.truncated, false);
  assert.equal(yt.text, '[0:00] Welcome back\n[0:14] Today we build\n[1:02:03] Wrap up');

  const vtt = parseTranscript('WEBVTT\nKind: captions\n\nNOTE ignore this\n\n00:00:01.000 --> 00:00:03.500 align:start\n<c>Hello &amp; welcome</c>\n\n00:00:03.500 --> 00:00:05.000\nHello &amp; welcome\nNext line');
  assert.equal(vtt.text, '[0:01] Hello & welcome\n[0:03] Next line');

  const srt = parseTranscript('1\n00:00:02,100 --> 00:00:04,000\nFirst line\n\n2\n00:01:05,000 --> 00:01:08,000\nSecond line');
  assert.equal(srt.text, '[0:02] First line\n[1:05] Second line');

  const inline = parseTranscript('[01:23] Key claim\n9:30 AM meeting starts');
  assert.equal(inline.text, '[1:23] Key claim\n[1:23] 9:30 AM meeting starts');

  assert.deepEqual(parseTranscript('WEBVTT\n\n0:00\n0:12'), { text: '', truncated: false });

  const capped = parseTranscript('First line here\nSecond line here\nThird line here', 32);
  assert.equal(capped.truncated, true);
  assert.equal(capped.text, 'First line here\nSecond line here');
});

test('parseTranscript preserves plain NOTE lines, code comparisons, numeric entities, and named VTT cue ids', () => {
  const plain = parseTranscript('NOTE to self: keep this line\nSTYLE matters too\nif x < 5 and y > 2 then return');
  assert.equal(plain.text, 'NOTE to self: keep this line\nSTYLE matters too\nif x < 5 and y > 2 then return');

  const vtt = parseTranscript('\n\nWEBVTT\n\nNOTE comment block\nignore me\n\ncue-intro\n00:00:01.000 --> 00:00:04.000\n<c>Don&#x27;t</c> skip <00:00:02.000>this &#8212; x < 5 and y > 2');
  assert.equal(vtt.text, "[0:01] Don't skip this — x < 5 and y > 2");

  const parens = parseTranscript('(01:05) Parenthesized time');
  assert.equal(parens.text, '[1:05] Parenthesized time');
});

test('inspectTranscript reports format, word count, and timestamp span', () => {
  const srt = inspectTranscript('1\n00:00:05,000 --> 00:00:08,000\nHello world\n\n2\n00:02:10,000 --> 00:02:14,000\nWrapping up');
  assert.equal(srt.format, 'srt');
  assert.equal(srt.words, 4);
  assert.equal(srt.timestamps, 2);
  assert.equal(srt.startSeconds, 5);
  assert.equal(srt.endSeconds, 130);

  const plain = inspectTranscript('Just plain text without any markers.');
  assert.equal(plain.format, 'plain');
  assert.equal(plain.timestamps, 0);
  assert.equal(plain.startSeconds, null);

  assert.equal(inspectTranscript('   ').format, 'empty');
});

test('listModels filters non-chat entries, deduplicates, and puts Opus 5.6 / 5.5 first', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  const fake: FetchLike = async (url, init) => {
    seenUrl = url;
    seenInit = init;
    return jsonResponse(200, {
      data: [
        { id: 'protected.Claude Opus 4.8' },
        { id: 'protected.text-embedding-3' },
        { id: 'protected.Claude-Opus-5.5' },
        { id: 'protected.Claude-Opus-5.6' },
        { id: 'protected.Claude-Opus-5.6' },
        { id: 'whisper-large' },
      ],
    });
  };
  const models = await listModels('  secret-key  ', fake);
  assert.deepEqual(models.map((m) => m.id), [
    'protected.Claude-Opus-5.6',
    'protected.Claude-Opus-5.5',
    'protected.Claude Opus 4.8',
  ]);
  assert.equal(seenUrl, `${TAMU_API}/models`);
  assert.deepEqual(seenInit?.headers, { Authorization: 'Bearer secret-key' });
  assert.equal(seenInit?.credentials, 'omit');
  assert.equal(seenInit?.redirect, 'error');
  assert.equal(seenInit?.referrerPolicy, 'no-referrer');
  assert.equal(seenInit?.cache, 'no-store');
});

test('sortModels preserves order among non-Opus models', () => {
  const sorted = sortModels([
    { id: 'model-b', label: 'model-b' },
    { id: 'model-a', label: 'model-a' },
    { id: 'protected.Claude-Opus-5.5', label: 'protected.Claude-Opus-5.5' },
  ]);
  assert.deepEqual(sorted.map((m) => m.id), ['protected.Claude-Opus-5.5', 'model-b', 'model-a']);
});

test('pickModel keeps a saved choice if available and otherwise selects Opus 5.6 / 5.5', async () => {
  const offer = (...ids: string[]): FetchLike => async () =>
    jsonResponse(200, { data: ids.map((id) => ({ id })) });
  assert.equal(await pickModel('k', '', offer('protected.Claude-Opus-5', 'protected.Claude-Opus-5.5', 'protected.Claude-Opus-5.6')), 'protected.Claude-Opus-5.6');
  assert.equal(await pickModel('k', 'gemini-2.5-flash', offer('protected.Claude-Opus-5', 'protected.Claude-Opus-5.5')), 'protected.Claude-Opus-5.5');
  assert.equal(await pickModel('k', 'protected.Claude Opus 4.8', offer('protected.Claude-Opus-5.6', 'protected.Claude Opus 4.8')), 'protected.Claude Opus 4.8');
  await assert.rejects(pickModel('k', '', offer()), TamuError);
});

test('analyzeVideo requires a transcript and sends a bearer chat completion request', async () => {
  await assert.rejects(
    analyzeVideo({ apiKey: 'k', model: 'protected.Claude-Opus-5.6', videoId: ID, transcript: '   ' }),
    (e: TamuError) => e.kind === 'input',
  );

  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  const fake: FetchLike = async (url, init) => {
    seenUrl = url;
    seenInit = init;
    return jsonResponse(200, {
      choices: [{ message: { content: '```json\n' + JSON.stringify(goodExplainer) + '\n```' } }],
    });
  };
  const result = await analyzeVideo({
    apiKey: ' secret-key ',
    model: 'protected.Claude-Opus-5.6',
    videoId: ID,
    durationSeconds: 100,
    playerTitle: 'My video',
    transcript: '0:00\nHello world',
    notes: 'Slide shows formula y = mx + b',
    fetchImpl: fake,
  });
  assert.equal(result.chapters.length, 1);
  assert.equal(seenUrl, `${TAMU_API}/chat/completions`);
  assert.deepEqual(seenInit?.headers, { Authorization: 'Bearer secret-key', 'Content-Type': 'application/json' });
  const body = JSON.parse(String(seenInit?.body));
  assert.equal(body.model, 'protected.Claude-Opus-5.6');
  assert.equal(body.stream, false);
  assert.ok(!String(seenInit?.body).includes('secret-key'));
  const userPayload = JSON.parse(body.messages[1].content);
  assert.equal(userPayload.transcript, '[0:00] Hello world');
  assert.equal(userPayload.viewerNotesOnScreen, 'Slide shows formula y = mx + b');
  assert.equal(userPayload.title, 'My video');
});

test('parseAnswer handles fences, wrapper prose, content arrays, truncation, and empty replies', () => {
  assert.deepEqual(parseAnswer({ choices: [{ message: { content: 'Here is the JSON:\n{"a":1}\nDone.' } }] }), { a: 1 });
  assert.deepEqual(parseAnswer({ choices: [{ message: { content: [{ type: 'text', text: '{"b":2}' }] } }] }), { b: 2 });
  assert.throws(() => parseAnswer({ choices: [{ finish_reason: 'length', message: { content: '{"a":' } }] }), /cut off/);
  assert.throws(() => parseAnswer({ choices: [{ message: { content: '' } }] }), /empty answer/);
  assert.throws(() => parseAnswer({ choices: [{ message: { content: 'not json' } }] }), /not valid JSON/);
});

test('explainHttpError maps statuses without exposing upstream details', async () => {
  assert.equal(explainHttpError(401).kind, 'key');
  assert.equal(explainHttpError(403).kind, 'key');
  assert.equal(explainHttpError(429).kind, 'quota');
  assert.equal(explainHttpError(404).kind, 'model');
  assert.equal(explainHttpError(500).kind, 'other');

  const fail: FetchLike = async () => new Response('private upstream detail', { status: 401 });
  await assert.rejects(listModels('k', fail), /didn’t accept that key/);
  await assert.rejects(listModels('bad key', fail), /without spaces/);
  await assert.rejects(
    listModels('k', async () => { throw new TypeError('Failed to fetch'); }),
    /Couldn’t reach TAMU AI/,
  );
  await assert.rejects(listModels('k', fail, AbortSignal.abort()), { name: 'AbortError' });
});

test('handoffPrompt includes transcript, metadata, notes, and instructions', () => {
  const prompt = handoffPrompt({
    videoId: ID,
    playerTitle: 'Demo talk',
    durationSeconds: 600,
    transcript: '0:10\nMain point',
    notes: 'Diagram on screen',
  });
  assert.match(prompt, /youtube\.com\/watch\?v=aircAruvnKk/);
  assert.match(prompt, /Demo talk/);
  assert.match(prompt, /10:00 \(600 seconds\)/);
  assert.match(prompt, /\[0:10\] Main point/);
  assert.match(prompt, /Diagram on screen/);
  assert.match(prompt, /Leave onScreen empty/);
});

test('selectPreferredModel handles empty arrays safely', () => {
  assert.equal(selectPreferredModel([]), '');
});
