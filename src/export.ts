import { slug, type Explainer } from './model.ts';
import type { SavedMoment } from './store.ts';
import { formatTimestamp, watchUrl, watchUrlAt } from './youtube.ts';

export interface ExportOptions {
  model?: string;
  createdAt?: number;
  moments?: SavedMoment[];
}

const CLAIM_LABEL: Record<string, string> = {
  fact: 'Fact',
  number: 'Number',
  opinion: 'Opinion',
  prediction: 'Prediction',
  instruction: 'Step',
};

const TYPE_LABEL: Record<string, string> = {
  tutorial: 'Tutorial',
  lecture: 'Lecture',
  explainer: 'Explainer',
  debate: 'Debate',
  interview: 'Interview',
  review: 'Review',
  news: 'News',
  vlog: 'Vlog',
  other: 'Video',
};

/** Formats chapters in YouTube description format ("0:00 Intro"). */
export function formatYouTubeChapters(e: Explainer): string {
  if (!e.chapters.length) return '';
  return e.chapters.map((c) => `${formatTimestamp(c.start)} ${c.title}`).join('\n');
}

/** Formats the explainer (plus optional saved moments) as clean Markdown. */
export function formatMarkdown(e: Explainer, videoId: string, opts: ExportOptions = {}): string {
  const title = e.title || 'Untitled video';
  const meta = [
    TYPE_LABEL[e.videoType] ?? 'Video',
    e.durationSeconds ? formatTimestamp(e.durationSeconds) : '',
    opts.model ? `Model: ${opts.model}` : '',
    opts.createdAt ? new Date(opts.createdAt).toISOString().slice(0, 10) : '',
  ].filter(Boolean);

  const sections: string[] = [
    `# ${title}`,
    `Source: ${watchUrl(videoId)}${meta.length ? `  \n${meta.join(' · ')}` : ''}`,
  ];

  if (e.tldr) {
    sections.push(`## Summary\n\n${e.tldr}`);
  }
  if (e.keyTakeaways.length) {
    sections.push(`## Key points\n\n${e.keyTakeaways.map((t, i) => `${i + 1}. ${t}`).join('\n')}`);
  }
  if (e.chapters.length) {
    const lines = e.chapters.map((c) => {
      const parts = [
        `### [${formatTimestamp(c.start)}](${watchUrlAt(videoId, c.start)}) ${c.title}`,
        c.takeaway ? `**Takeaway:** ${c.takeaway}` : '',
        c.onScreen ? `**On screen:** ${c.onScreen}` : '',
        c.summary || '',
      ].filter(Boolean);
      return parts.join('\n\n');
    });
    sections.push(`## Chapters\n\n${lines.join('\n\n')}`);
  }
  if (e.concepts.length) {
    const lines = e.concepts.map((c) => {
      const time = `[${formatTimestamp(c.firstMention)}](${watchUrlAt(videoId, c.firstMention)})`;
      const desc = c.description ? ` — ${c.description}` : '';
      return `- **${c.label}** (${time})${desc}`;
    });
    sections.push(`## Key ideas\n\n${lines.join('\n')}`);
  }
  if (e.claims.length) {
    const lines = e.claims.map((c) => {
      const time = `[${formatTimestamp(c.time)}](${watchUrlAt(videoId, c.time)})`;
      const kind = CLAIM_LABEL[c.kind] ?? 'Claim';
      const conf = c.confidence === 'low' ? ' *(low confidence)*' : '';
      const quote = c.quote ? ` — “${c.quote}”` : '';
      return `- ${time} **${kind}:** ${c.text}${conf}${quote}`;
    });
    sections.push(`## Claims\n\n${lines.join('\n')}`);
  }
  if (opts.moments?.length) {
    const lines = opts.moments.map((m) => {
      const time = `[${formatTimestamp(m.time)}](${watchUrlAt(videoId, m.time)})`;
      return m.note ? `- ${time} ${m.note}` : `- ${time} Saved moment`;
    });
    sections.push(`## Saved moments\n\n${lines.join('\n')}`);
  }
  return sections.join('\n\n') + '\n';
}

/** Formats the explainer (plus optional saved moments) as readable plain text. */
export function formatPlainText(e: Explainer, videoId: string, opts: ExportOptions = {}): string {
  const title = e.title || 'Untitled video';
  const meta = [TYPE_LABEL[e.videoType] ?? 'Video', e.durationSeconds ? formatTimestamp(e.durationSeconds) : ''].filter(Boolean);
  const sections: string[] = [
    [title, watchUrl(videoId), meta.join(', ')].filter(Boolean).join('\n'),
  ];
  if (e.tldr) {
    sections.push(`SUMMARY\n${e.tldr}`);
  }
  if (e.keyTakeaways.length) {
    sections.push(`KEY POINTS\n${e.keyTakeaways.map((t, i) => `${i + 1}. ${t}`).join('\n')}`);
  }
  if (e.chapters.length) {
    const lines = e.chapters.map((c) => [
      `${formatTimestamp(c.start)} ${c.title}`,
      c.takeaway ? `  Takeaway: ${c.takeaway}` : '',
      c.onScreen ? `  On screen: ${c.onScreen}` : '',
      c.summary ? `  ${c.summary}` : '',
    ].filter(Boolean).join('\n'));
    sections.push(`CHAPTERS\n${lines.join('\n\n')}`);
  }
  if (e.concepts.length) {
    const lines = e.concepts.map((c) => `- ${c.label} (${formatTimestamp(c.firstMention)})${c.description ? `: ${c.description}` : ''}`);
    sections.push(`KEY IDEAS\n${lines.join('\n')}`);
  }
  if (e.claims.length) {
    const lines = e.claims.map((c) => {
      const kind = CLAIM_LABEL[c.kind] ?? 'Claim';
      const conf = c.confidence === 'low' ? ' [low confidence]' : '';
      return `- [${formatTimestamp(c.time)}] ${kind}: ${c.text}${conf}${c.quote ? ` — "${c.quote}"` : ''}`;
    });
    sections.push(`CLAIMS\n${lines.join('\n')}`);
  }
  if (opts.moments?.length) {
    const lines = opts.moments.map((m) => `- [${formatTimestamp(m.time)}] ${m.note || 'Saved moment'}`);
    sections.push(`SAVED MOMENTS\n${lines.join('\n')}`);
  }
  return sections.join('\n\n') + '\n';
}

/** Formats a portable JSON bundle that can be re-opened in Video anytime. */
export function formatJsonExport(e: Explainer, videoId: string, opts: ExportOptions = {}): string {
  return JSON.stringify(
    {
      version: 1,
      videoId,
      url: watchUrl(videoId),
      model: opts.model ?? '',
      createdAt: opts.createdAt ?? Date.now(),
      exportedAt: new Date().toISOString(),
      explainer: e,
      moments: (opts.moments ?? []).map((m) => ({
        time: m.time,
        note: m.note,
        createdAt: m.createdAt,
      })),
    },
    null,
    2,
  ) + '\n';
}

/** Builds a short ASCII download filename. */
export function safeFilename(title: string, videoId: string, ext: string): string {
  const base = slug(title).slice(0, 48) || videoId || 'video-notes';
  const cleanExt = ext.replace(/^\.+/, '').toLowerCase() || 'txt';
  return `${base}.${cleanExt}`;
}
