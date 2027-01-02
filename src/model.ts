export const VIDEO_TYPES = ['tutorial', 'lecture', 'explainer', 'debate', 'interview', 'review', 'news', 'vlog', 'other'] as const;
export const RELATION_TYPES = ['causes', 'part_of', 'example_of', 'contrasts_with', 'leads_to', 'requires', 'related_to'] as const;
export const CLAIM_KINDS = ['fact', 'number', 'opinion', 'prediction', 'instruction'] as const;
export const CONFIDENCE = ['high', 'medium', 'low'] as const;

export type VideoType = (typeof VIDEO_TYPES)[number];
export type RelationType = (typeof RELATION_TYPES)[number];
export type ClaimKind = (typeof CLAIM_KINDS)[number];
export type Confidence = (typeof CONFIDENCE)[number];

export interface Chapter {
  start: number;
  end: number;
  title: string;
  summary: string;
  onScreen: string;
  takeaway: string;
}

export interface Concept {
  id: string;
  label: string;
  description: string;
  importance: 1 | 2 | 3;
  firstMention: number;
  quote: string;
}

export interface Relation {
  from: string;
  to: string;
  type: RelationType;
  label: string;
}

export interface Claim {
  text: string;
  time: number;
  kind: ClaimKind;
  quote: string;
  confidence: Confidence;
}

export interface Explainer {
  title: string;
  videoType: VideoType;
  tldr: string;
  keyTakeaways: string[];
  durationSeconds: number;
  chapters: Chapter[];
  concepts: Concept[];
  relations: Relation[];
  claims: Claim[];
}

export const LIMITS = { takeaways: 6, chapters: 16, concepts: 24, relations: 40, claims: 20 } as const;

type Loose = Record<string, unknown>;

/**
 * Turns whatever the model returned into a clean Explainer: strings trimmed,
 * times clamped to the video, chapters sorted with ends filled in, concept ids
 * unique, and relations that point at missing concepts dropped. Throws only
 * when there is nothing usable at all.
 */
export function normalizeExplainer(input: unknown, knownDuration = 0): Explainer {
  if (!isObject(input)) throw new Error('The model did not return an object.');

  const reportedDuration = toSeconds(input.durationSeconds);
  const duration = knownDuration > 0 ? Math.floor(knownDuration) : reportedDuration;
  const clamp = (t: number) => (duration > 0 ? Math.min(Math.max(0, t), Math.max(0, duration - 1)) : Math.max(0, t));

  const chapters = normalizeChapters(asArray(input.chapters), clamp, duration);
  const resolvedDuration = duration > 0 ? duration : Math.max(0, ...chapters.map((c) => c.end));
  const concepts = normalizeConcepts(asArray(input.concepts), clamp);
  const relations = normalizeRelations(asArray(input.relations), concepts);
  const claims = asArray(input.claims)
    .filter(isObject)
    .map((c): Claim => ({
      text: str(c.text, 300),
      time: clamp(toSeconds(c.time)),
      kind: pick(c.kind, CLAIM_KINDS, 'fact'),
      quote: str(c.quote, 300),
      confidence: pick(c.confidence, CONFIDENCE, 'medium'),
    }))
    .filter((c) => c.text)
    .sort((a, b) => a.time - b.time)
    .slice(0, LIMITS.claims);

  const keyTakeaways = asArray(input.keyTakeaways)
    .map((t) => str(t, 240))
    .filter(Boolean)
    .slice(0, LIMITS.takeaways);

  const result: Explainer = {
    title: str(input.title, 200),
    videoType: pick(input.videoType, VIDEO_TYPES, 'other'),
    tldr: str(input.tldr, 600),
    keyTakeaways,
    durationSeconds: resolvedDuration,
    chapters,
    concepts,
    relations,
    claims,
  };

  if (!result.tldr && chapters.length === 0 && concepts.length === 0) {
    throw new Error('The model returned an empty explainer.');
  }
  return result;
}

export interface ImportedMoment {
  time: number;
  note: string;
  createdAt: number;
}

export interface ImportedExplainer {
  videoId: string;
  model: string;
  createdAt: number;
  explainer: Explainer;
  moments: ImportedMoment[];
}

/**
 * Validates either an exported JSON bundle ({ videoId, explainer, moments })
 * or a plain Explainer JSON object.
 */
export function parseImportedExplainer(input: unknown, fallbackVideoId = ''): ImportedExplainer {
  if (!isObject(input)) throw new Error('That file does not contain a JSON object.');
  const envelope = isObject(input.explainer) ? input : null;
  const rawExplainer = envelope ? envelope.explainer : input;
  const explainer = normalizeExplainer(rawExplainer);
  const rawVideoId = typeof envelope?.videoId === 'string' ? envelope.videoId.trim() : '';
  const videoId = /^[A-Za-z0-9_-]{11}$/.test(rawVideoId) ? rawVideoId : fallbackVideoId;
  const model = envelope && typeof envelope.model === 'string' && envelope.model.trim()
    ? envelope.model.trim().slice(0, 120)
    : 'Imported JSON';
  const rawCreated = envelope?.createdAt ?? envelope?.exportedAt;
  const parsedTime = typeof rawCreated === 'number'
    ? rawCreated
    : typeof rawCreated === 'string'
      ? Date.parse(rawCreated)
      : NaN;
  const createdAt = Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : Date.now();
  const moments = envelope && Array.isArray(envelope.moments)
    ? envelope.moments
      .filter(isObject)
      .map((m): ImportedMoment => ({
        time: Math.max(0, toSeconds(m.time)),
        note: str(m.note, 400),
        createdAt: typeof m.createdAt === 'number' && Number.isFinite(m.createdAt) ? m.createdAt : createdAt,
      }))
      .slice(0, 50)
    : [];
  return { videoId, model, createdAt, explainer, moments };
}

function normalizeChapters(raw: unknown[], clamp: (t: number) => number, duration: number): Chapter[] {
  const sorted = raw
    .filter(isObject)
    .map((c) => ({
      start: clamp(toSeconds(c.start)),
      end: toSeconds(c.end),
      title: str(c.title, 120),
      summary: str(c.summary, 600),
      onScreen: str(c.onScreen, 600),
      takeaway: str(c.takeaway, 240),
    }))
    .filter((c) => c.title || c.summary)
    .sort((a, b) => a.start - b.start);

  const deduped = sorted.filter((c, i) => i === 0 || c.start !== sorted[i - 1].start).slice(0, LIMITS.chapters);
  return deduped.map((c, i) => {
    const next = deduped[i + 1];
    const fallbackEnd = next ? next.start : duration > 0 ? duration : c.start;
    let end = next ? Math.min(c.end || next.start, next.start) : c.end || fallbackEnd;
    if (duration > 0) end = Math.min(end, duration);
    if (end <= c.start) end = fallbackEnd > c.start ? fallbackEnd : c.start;
    return { ...c, end, title: c.title || `Part ${i + 1}` };
  });
}

function normalizeConcepts(raw: unknown[], clamp: (t: number) => number): Concept[] {
  const seen = new Set<string>();
  const out: Concept[] = [];
  for (const c of raw) {
    if (!isObject(c)) continue;
    const label = str(c.label, 60);
    if (!label) continue;
    let id = slug(str(c.id, 60)) || slug(label) || `c${out.length + 1}`;
    const base = id;
    let n = 2;
    while (seen.has(id)) id = `${base}-${n++}`;
    seen.add(id);
    const imp = Math.round(Number(c.importance));
    out.push({
      id,
      label,
      description: str(c.description, 400),
      importance: imp >= 3 ? 3 : imp <= 1 ? 1 : 2,
      firstMention: clamp(toSeconds(c.firstMention)),
      quote: str(c.quote, 300),
    });
    if (out.length >= LIMITS.concepts) break;
  }
  // Keep the original ids reachable so relations written with them still resolve.
  return out;
}

function normalizeRelations(raw: unknown[], concepts: Concept[]): Relation[] {
  const byKey = new Map<string, string>();
  for (const c of concepts) {
    byKey.set(c.id, c.id);
    byKey.set(slug(c.label), c.id);
    byKey.set(c.label.toLowerCase(), c.id);
  }
  const resolve = (v: unknown) => {
    const s = str(v, 80);
    return byKey.get(s) ?? byKey.get(slug(s)) ?? byKey.get(s.toLowerCase());
  };
  const seen = new Set<string>();
  const out: Relation[] = [];
  for (const r of raw) {
    if (!isObject(r)) continue;
    const from = resolve(r.from);
    const to = resolve(r.to);
    if (!from || !to || from === to) continue;
    const key = `${from}>${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const type = pick(r.type, RELATION_TYPES, 'related_to');
    out.push({ from, to, type, label: str(r.label, 40) || type.replace('_', ' ') });
    if (out.length >= LIMITS.relations) break;
  }
  return out;
}

export function slug(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Finds the chapter that contains a moment, or the last one before it. */
export function chapterAt(chapters: Chapter[], seconds: number): number {
  let index = -1;
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].start <= seconds) index = i;
    else break;
  }
  return index;
}

function isObject(v: unknown): v is Loose {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function str(v: unknown, max: number): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

function toSeconds(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^\d+(\.\d+)?$/.test(s)) return Math.floor(parseFloat(s));
    if (/^\d+(:\d{1,2}){1,2}$/.test(s)) return s.split(':').reduce((t, p) => t * 60 + Number(p), 0);
  }
  return 0;
}

function pick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  const s = typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
  return (allowed as readonly string[]).includes(s) ? (s as T) : fallback;
}
