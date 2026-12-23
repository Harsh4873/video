import { CLAIM_KINDS, CONFIDENCE, RELATION_TYPES, VIDEO_TYPES, normalizeExplainer, type Explainer } from './model.ts';
import { formatTimestamp, watchUrl } from './youtube.ts';

export const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class GeminiError extends Error {
  readonly kind: 'key' | 'quota' | 'video' | 'model' | 'network' | 'output' | 'other';
  constructor(kind: GeminiError['kind'], message: string) {
    super(message);
    this.kind = kind;
    this.name = 'GeminiError';
  }
}

const S = (description: string) => ({ type: 'STRING', description });
const I = (description: string) => ({ type: 'INTEGER', description });
const E = (values: readonly string[], description: string) => ({ type: 'STRING', enum: [...values], description });

/** Structured-output schema (OpenAPI subset that the Gemini API accepts). */
export const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: S('Short title for the video in plain words.'),
    videoType: E(VIDEO_TYPES, 'What kind of video this is.'),
    tldr: S('One or two sentences: what someone gets from watching.'),
    keyTakeaways: { type: 'ARRAY', items: S('A takeaway, one short sentence.') },
    durationSeconds: I('Length of the video in seconds.'),
    chapters: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          start: I('Start, in whole seconds from the beginning.'),
          end: I('End, in whole seconds from the beginning.'),
          title: S('3 to 6 word chapter title.'),
          summary: S('Two or three sentences on what happens.'),
          onScreen: S('What is visible: slide text, code, diagrams, charts, demos. Empty if only a talking head.'),
          takeaway: S('The one thing to remember from this chapter.'),
        },
        required: ['start', 'end', 'title', 'summary', 'onScreen', 'takeaway'],
        propertyOrdering: ['start', 'end', 'title', 'summary', 'onScreen', 'takeaway'],
      },
    },
    concepts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: S('Short lowercase id, unique.'),
          label: S('1 to 4 words.'),
          description: S('One sentence in the context of this video.'),
          importance: I('3 = central, 2 = supporting, 1 = detail.'),
          firstMention: I('Second where it is first explained.'),
          quote: S('A short verbatim quote (or on-screen text) where it is explained.'),
        },
        required: ['id', 'label', 'description', 'importance', 'firstMention', 'quote'],
        propertyOrdering: ['id', 'label', 'description', 'importance', 'firstMention', 'quote'],
      },
    },
    relations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          from: S('Concept id.'),
          to: S('Concept id.'),
          type: E(RELATION_TYPES, 'How the first concept relates to the second.'),
          label: S('2 to 4 word edge label.'),
        },
        required: ['from', 'to', 'type', 'label'],
        propertyOrdering: ['from', 'to', 'type', 'label'],
      },
    },
    claims: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          text: S('The claim restated plainly.'),
          time: I('Second where it is said or shown.'),
          kind: E(CLAIM_KINDS, 'What sort of claim.'),
          quote: S('Verbatim words or on-screen text it rests on.'),
          confidence: E(CONFIDENCE, 'How sure you are the video says exactly this.'),
        },
        required: ['text', 'time', 'kind', 'quote', 'confidence'],
        propertyOrdering: ['text', 'time', 'kind', 'quote', 'confidence'],
      },
    },
  },
  required: ['title', 'videoType', 'tldr', 'keyTakeaways', 'durationSeconds', 'chapters', 'concepts', 'relations', 'claims'],
  propertyOrdering: ['title', 'videoType', 'tldr', 'keyTakeaways', 'durationSeconds', 'chapters', 'concepts', 'relations', 'claims'],
} as const;

export function buildPrompt(durationSeconds: number, playerTitle: string): string {
  const known = durationSeconds > 0 ? `The video is ${formatTimestamp(durationSeconds)} long (${Math.floor(durationSeconds)} seconds).` : '';
  const named = playerTitle ? `Its YouTube title is "${playerTitle}".` : '';
  const chapterCount = durationSeconds > 0 ? Math.max(3, Math.min(14, Math.round(durationSeconds / 150))) : 6;
  return [
    'Watch this whole video, both the audio and what is shown on screen, and turn it into a visual explainer.',
    known,
    named,
    `Split it into about ${chapterCount} chapters that follow the real structure of the video, covering it from start to end with no gaps.`,
    'For each chapter, describe what is actually visible on screen (slide text, code, diagrams, charts, demos) in onScreen; this is what transcript-only tools miss, so be specific.',
    'Extract 8 to 18 concepts and connect them with typed relations so the map explains how the ideas fit together, not just what they are.',
    'List 5 to 15 checkable claims. Copy numbers exactly as stated. Mark opinions and predictions as such.',
    'All times are whole seconds from the start of the video. Quotes must be verbatim and short.',
    'Only use what the video says or shows. Do not add outside facts. If something is unclear, lower the confidence instead of guessing.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildRequestBody(videoId: string, durationSeconds: number, playerTitle: string) {
  return {
    contents: [
      {
        role: 'user',
        parts: [{ fileData: { fileUri: watchUrl(videoId) } }, { text: buildPrompt(durationSeconds, playerTitle) }],
      },
    ],
    generationConfig: {
      temperature: 0.3,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
      mediaResolution: 'MEDIA_RESOLUTION_LOW',
    },
  };
}

export interface AnalyzeOptions {
  apiKey: string;
  videoId: string;
  model: string;
  durationSeconds?: number;
  playerTitle?: string;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
}

export async function analyzeVideo(opts: AnalyzeOptions): Promise<Explainer> {
  const model = cleanModel(opts.model);
  const doFetch = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  let res: Response;
  try {
    res = await doFetch(`${API_BASE}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey.trim() },
      body: JSON.stringify(buildRequestBody(opts.videoId, opts.durationSeconds ?? 0, opts.playerTitle ?? '')),
      signal: opts.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new GeminiError('network', 'Could not reach Gemini. Check your connection and try again.');
  }

  const payload = await res.json().catch(() => null);
  if (!res.ok) throw explainHttpError(res.status, payload);
  return normalizeExplainer(parseCandidate(payload), opts.durationSeconds ?? 0);
}

export function parseCandidate(payload: unknown): unknown {
  const p = payload as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
  } | null;
  if (p?.promptFeedback?.blockReason) {
    throw new GeminiError('video', `Gemini declined this video (${p.promptFeedback.blockReason}).`);
  }
  const candidate = p?.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
  if (!text) {
    const reason = candidate?.finishReason;
    throw new GeminiError('output', reason ? `Gemini stopped without an answer (${reason}).` : 'Gemini returned no answer.');
  }
  try {
    return JSON.parse(stripFences(text));
  } catch {
    if (candidate?.finishReason === 'MAX_TOKENS') {
      throw new GeminiError('output', 'The answer was cut off because the video is long. Try a shorter video or a model with a bigger output limit.');
    }
    throw new GeminiError('output', 'Gemini returned something that was not valid JSON.');
  }
}

function stripFences(text: string): string {
  const t = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  return fenced ? fenced[1] : t;
}

export function explainHttpError(status: number, payload: unknown): GeminiError {
  const message = String((payload as { error?: { message?: string } } | null)?.error?.message ?? '');
  const lower = message.toLowerCase();
  if (lower.includes('api key') || lower.includes('api_key') || status === 401) {
    return new GeminiError('key', 'That Gemini API key was not accepted. Paste a key from Google AI Studio.');
  }
  if (status === 429 || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource exhausted')) {
    return new GeminiError('quota', 'Your free Gemini quota is used up for now. Wait a minute, or pick a lighter model like Flash-Lite.');
  }
  if (status === 404 || lower.includes('model') && lower.includes('not found')) {
    return new GeminiError('model', 'That model is not available to this key. Pick another model in settings.');
  }
  if (status === 403) {
    return new GeminiError('key', 'This key is not allowed to call the Gemini API. Check the key restrictions in AI Studio.');
  }
  if (status === 400 && (lower.includes('video') || lower.includes('file') || lower.includes('uri') || lower.includes('private'))) {
    return new GeminiError('video', 'Gemini could not open this video. It has to be public (not private or unlisted).');
  }
  return new GeminiError('other', message ? `Gemini error ${status}: ${message}` : `Gemini error ${status}.`);
}

export interface ModelOption {
  id: string;
  label: string;
}

/** Lists the Flash-family models this key can call for generateContent. */
export async function listModels(apiKey: string, fetchImpl?: FetchLike): Promise<ModelOption[]> {
  const doFetch = fetchImpl ?? ((input, init) => fetch(input, init));
  const res = await doFetch(`${API_BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': apiKey.trim() } });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw explainHttpError(res.status, payload);
  const models = ((payload as { models?: Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }> })?.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => ({ id: cleanModel(m.name ?? ''), label: m.displayName || cleanModel(m.name ?? '') }))
    .filter((m) => /^gemini-[\d.]+-(flash|pro)/.test(m.id) && !/(tts|image|audio|embedding|live|thinking-exp)/.test(m.id));
  return sortModels(models);
}

/** Saved by older versions of the app without anyone choosing it. Google is retiring it. */
const OLD_DEFAULT = 'gemini-2.5-flash';

/** The model someone chose, as long as Google still offers it. Otherwise the newest Flash model. */
export async function pickModel(apiKey: string, chosen: string, fetchImpl?: FetchLike): Promise<string> {
  const models = await listModels(apiKey, fetchImpl);
  if (chosen && chosen !== OLD_DEFAULT && models.some((model) => model.id === chosen)) return chosen;
  if (!models.length) throw new GeminiError('model', 'This key has no Gemini model that can watch videos.');
  return models[0].id;
}

export function sortModels(models: ModelOption[]): ModelOption[] {
  const version = (id: string) => parseFloat(/^gemini-([\d.]+)/.exec(id)?.[1] ?? '0');
  const tier = (id: string) => (id.includes('flash-lite') ? 1 : id.includes('flash') ? 0 : 2);
  const preview = (id: string) => (/(preview|exp|latest)/.test(id) ? 1 : 0);
  return [...models].sort((a, b) => tier(a.id) - tier(b.id) || version(b.id) - version(a.id) || preview(a.id) - preview(b.id) || a.id.localeCompare(b.id));
}

function cleanModel(name: string): string {
  return name.replace(/^models\//, '').trim();
}
