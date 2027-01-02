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

  const host = url.hostname.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
  const segments = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    return check(segments[0]);
  }

  const youtubeHosts = ['youtube.com', 'music.youtube.com', 'gaming.youtube.com', 'youtube-nocookie.com'];
  if (host === 'studio.youtube.com') {
    if (segments.length >= 2 && segments[0].toLowerCase() === 'video') {
      return check(segments[1]);
    }
    return null;
  }
  if (!youtubeHosts.includes(host)) return null;

  if (segments[0]?.toLowerCase() === 'attribution_link') {
    const inner = url.searchParams.get('u');
    if (inner) {
      try {
        const innerUrl = new URL(inner, 'https://www.youtube.com');
        const innerV = innerUrl.searchParams.get('v');
        if (innerV) return check(innerV);
      } catch {
        return null;
      }
    }
    return null;
  }

  const v = url.searchParams.get('v');
  if (v) return check(v);

  const prefixed = ['shorts', 'embed', 'live', 'v', 'e'];
  if (segments.length >= 2 && prefixed.includes(segments[0].toLowerCase())) {
    return check(segments[1]);
  }
  return null;
}

function check(candidate: string | undefined): string | null {
  return candidate && ID_PATTERN.test(candidate) ? candidate : null;
}

/** Reads a start time from a pasted link (t=90, t=1m30s, start=90, #t=1m30s). */
export function parseStartSeconds(input: string): number {
  const trimmed = input.trim();
  if (!trimmed) return 0;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return 0;
  }
  const t = url.searchParams.get('t') ?? url.searchParams.get('start');
  if (t) return parseTimestamp(t) ?? 0;
  const hash = url.hash.replace(/^#/, '');
  if (!hash) return 0;
  if (hash.includes('=')) {
    const params = new URLSearchParams(hash);
    const ht = params.get('t') ?? params.get('start');
    return ht ? parseTimestamp(ht) ?? 0 : 0;
  }
  return parseTimestamp(hash) ?? 0;
}

/** Accepts 90, "90s", "1:30", "1:30.5", "01:02:03", "1h2m3s". */
export function parseTimestamp(value: string | number): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  }
  const s = value.trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?s?$/.test(s)) return Math.floor(parseFloat(s));
  if (/^\d+(?::\d{1,2}){1,2}(?:\.\d+)?$/.test(s)) {
    const withoutFrac = s.replace(/\.\d+$/, '');
    return withoutFrac.split(':').reduce((total, part) => total * 60 + Number(part), 0);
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

/** 20 -> "20 sec", 90 -> "2 min", 0 -> "< 1 min". */
export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  if (safe === 0) return '< 1 min';
  if (safe < 45) return `${safe} sec`;
  return `${Math.max(1, Math.round(safe / 60))} min`;
}

export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function watchUrlAt(videoId: string, seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return safe > 0 ? `${watchUrl(videoId)}&t=${safe}s` : watchUrl(videoId);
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
