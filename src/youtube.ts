const ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/**
 * Pulls the 11-character video id out of anything a person is likely to paste:
 * watch links, youtu.be short links, shorts, live, embed, mobile and music
 * hosts, or a bare id. Returns null when nothing usable is found.
 */
export function parseVideoId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (ID_PATTERN.test(raw)) return raw;

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const segments = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    return check(segments[0]);
  }

  const youtubeHosts = ['youtube.com', 'music.youtube.com', 'youtube-nocookie.com'];
  if (!youtubeHosts.includes(host)) return null;

  const v = url.searchParams.get('v');
  if (v) return check(v);

  const prefixed = ['shorts', 'embed', 'live', 'v', 'e'];
  if (segments.length >= 2 && prefixed.includes(segments[0])) {
    return check(segments[1]);
  }
  return null;
}

function check(candidate: string | undefined): string | null {
  return candidate && ID_PATTERN.test(candidate) ? candidate : null;
}

/** Reads a start time from a pasted link (t=90, t=1m30s, start=90). */
export function parseStartSeconds(input: string): number {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`);
  } catch {
    return 0;
  }
  const t = url.searchParams.get('t') ?? url.searchParams.get('start');
  return t ? parseTimestamp(t) ?? 0 : 0;
}

/** Accepts 90, "90s", "1:30", "01:02:03", "1h2m3s". */
export function parseTimestamp(value: string | number): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  }
  const s = value.trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(\.\d+)?s?$/.test(s)) return Math.floor(parseFloat(s));
  if (/^\d+(:\d{1,2}){1,2}$/.test(s)) {
    return s.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  }
  const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    return Number(hms[1] ?? 0) * 3600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0);
  }
  return null;
}

/** 75 -> "1:15", 3725 -> "1:02:05". */
export function formatTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const sec = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function thumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

/** Fetches the public video title via YouTube's CORS-friendly oEmbed endpoint as a fallback. */
export async function fetchYouTubeTitle(videoId: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  try {
    const res = await fetchImpl(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl(videoId))}&format=json`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!res.ok) return '';
    const data = (await res.json()) as { title?: unknown } | null;
    return typeof data?.title === 'string' ? data.title.trim() : '';
  } catch {
    return '';
  }
}
