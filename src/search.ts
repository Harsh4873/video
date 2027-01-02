import type { Explainer } from './model.ts';
import type { SavedMoment } from './store.ts';

export type SearchHitKind = 'takeaway' | 'chapter' | 'concept' | 'claim' | 'moment';

export interface SearchHit {
  kind: SearchHitKind;
  title: string;
  snippet: string;
  time: number | null;
  chapterIndex?: number;
  badge: string;
}

const CLAIM_BADGE: Record<string, string> = {
  fact: 'Fact',
  number: 'Number',
  opinion: 'Opinion',
  prediction: 'Prediction',
  instruction: 'Step',
};

function matchesAll(haystack: string, terms: string[]): boolean {
  const lower = haystack.toLowerCase();
  return terms.every((term) => lower.includes(term));
}

/**
 * Finds matching key points, chapters, ideas, claims, and saved moments using
 * case-insensitive multi-word matching.
 */
export function searchExplainer(e: Explainer, query: string, moments: SavedMoment[] = []): SearchHit[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];

  const hits: SearchHit[] = [];

  if (e.tldr && matchesAll(`${e.title} ${e.tldr}`, terms)) {
    hits.push({
      kind: 'takeaway',
      title: 'Summary',
      snippet: e.tldr,
      time: null,
      badge: 'Summary',
    });
  }

  for (const point of e.keyTakeaways) {
    if (matchesAll(point, terms)) {
      hits.push({
        kind: 'takeaway',
        title: 'Key point',
        snippet: point,
        time: null,
        badge: 'Key point',
      });
    }
  }

  e.chapters.forEach((chapter, index) => {
    const combined = `${chapter.title} ${chapter.takeaway} ${chapter.summary} ${chapter.onScreen}`;
    if (!matchesAll(combined, terms)) return;
    const snippet = [chapter.takeaway, chapter.summary, chapter.onScreen].find((s) => s && matchesAll(s, terms))
      || chapter.takeaway
      || chapter.summary;
    hits.push({
      kind: 'chapter',
      title: chapter.title,
      snippet,
      time: chapter.start,
      chapterIndex: index,
      badge: 'Chapter',
    });
  });

  for (const concept of e.concepts) {
    const combined = `${concept.label} ${concept.description} ${concept.quote}`;
    if (!matchesAll(combined, terms)) continue;
    hits.push({
      kind: 'concept',
      title: concept.label,
      snippet: concept.description || concept.quote,
      time: concept.firstMention,
      badge: 'Idea',
    });
  }

  for (const claim of e.claims) {
    const label = CLAIM_BADGE[claim.kind] ?? 'Claim';
    const combined = `${label} ${claim.text} ${claim.quote}`;
    if (!matchesAll(combined, terms)) continue;
    hits.push({
      kind: 'claim',
      title: claim.text,
      snippet: claim.quote ? `“${claim.quote}”` : '',
      time: claim.time,
      badge: label,
    });
  }

  for (const moment of moments) {
    const text = moment.note || 'Saved moment';
    if (!matchesAll(text, terms)) continue;
    hits.push({
      kind: 'moment',
      title: text,
      snippet: '',
      time: moment.time,
      badge: 'Moment',
    });
  }

  return hits;
}
