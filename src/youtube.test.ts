import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchYouTubeTitle,
  formatDurationShort,
  formatTimestamp,
  parseStartSeconds,
  parseTimestamp,
  parseVideoId,
  watchUrlAt,
} from './youtube.ts';

const ID = 'aircAruvnKk';

test('parseVideoId handles the common link shapes', () => {
  const inputs = [
    ID,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42s&list=PLx`,
    `youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=abc&t=10`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/SHORTS/${ID}`,
    `https://www.youtube.com/embed/${ID}?start=4`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `https://mobile.youtube.com/watch?v=${ID}`,
    `https://studio.youtube.com/video/${ID}/edit`,
    `https://www.youtube.com/attribution_link?u=%2Fwatch%3Fv%3D${ID}%26feature%3Dshare`,
    `  https://www.youtube.com/watch?v=${ID}  `,
  ];
  for (const input of inputs) {
    assert.equal(parseVideoId(input), ID, input);
  }
});

test('parseVideoId rejects things that are not YouTube videos', () => {
  for (const input of ['', 'hello', 'https://vimeo.com/123', 'https://www.youtube.com/', 'https://youtu.be/short', 'https://evil.com/watch?v=aircAruvnKk', 'https://www.youtube.com/watch?v=bad']) {
    assert.equal(parseVideoId(input), null, input);
  }
});

test('parseTimestamp reads seconds, clocks and h/m/s forms', () => {
  assert.equal(parseTimestamp('90'), 90);
  assert.equal(parseTimestamp('90s'), 90);
  assert.equal(parseTimestamp('1:30'), 90);
  assert.equal(parseTimestamp('01:02:03'), 3723);
  assert.equal(parseTimestamp('1h2m3s'), 3723);
  assert.equal(parseTimestamp('2m'), 120);
  assert.equal(parseTimestamp('1:02.500'), 62);
  assert.equal(parseTimestamp(12.9), 12);
  assert.equal(parseTimestamp('abc'), null);
  assert.equal(parseTimestamp(-4), null);
});

test('parseStartSeconds reads t, start, and hash params', () => {
  assert.equal(parseStartSeconds(`https://youtu.be/${ID}?t=75`), 75);
  assert.equal(parseStartSeconds(`https://www.youtube.com/watch?v=${ID}&t=1m5s`), 65);
  assert.equal(parseStartSeconds(`https://www.youtube.com/embed/${ID}?start=4`), 4);
  assert.equal(parseStartSeconds(`https://www.youtube.com/watch?v=${ID}#t=1m30s`), 90);
  assert.equal(parseStartSeconds(`https://www.youtube.com/watch?v=${ID}#90`), 90);
  assert.equal(parseStartSeconds(`https://www.youtube.com/watch?v=${ID}`), 0);
});

test('formatTimestamp, formatDurationShort, and watchUrlAt format cleanly', () => {
  assert.equal(formatTimestamp(0), '0:00');
  assert.equal(formatTimestamp(75), '1:15');
  assert.equal(formatTimestamp(3725), '1:02:05');
  assert.equal(formatTimestamp(Number.NaN), '0:00');
  assert.equal(formatDurationShort(0), '< 1 min');
  assert.equal(formatDurationShort(25), '25 sec');
  assert.equal(formatDurationShort(60), '1 min');
  assert.equal(formatDurationShort(130), '2 min');
  assert.equal(watchUrlAt(ID, 0), `https://www.youtube.com/watch?v=${ID}`);
  assert.equal(watchUrlAt(ID, 65.9), `https://www.youtube.com/watch?v=${ID}&t=65s`);
});

test('fetchYouTubeTitle reads oEmbed title and degrades cleanly on error', async () => {
  assert.equal(
    await fetchYouTubeTitle(ID, async () => new Response(JSON.stringify({ title: '  Neural networks  ' }), { status: 200 })),
    'Neural networks',
  );
  assert.equal(await fetchYouTubeTitle(ID, async () => new Response('', { status: 404 })), '');
  assert.equal(await fetchYouTubeTitle(ID, async () => { throw new TypeError('offline'); }), '');
});
