import { h, s } from './dom.ts';
import { layoutConcepts, neighbors } from './graph.ts';
import type { Claim, ClaimKind, Explainer, RelationType } from './model.ts';
import type { SearchHit } from './search.ts';
import type { SavedMoment } from './store.ts';
import { formatDurationShort, formatTimestamp } from './youtube.ts';

export type Seek = (seconds: number) => void;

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

const RELATION_LABEL: Record<RelationType, string> = {
  causes: 'causes',
  part_of: 'part of',
  example_of: 'example of',
  contrasts_with: 'contrasts with',
  leads_to: 'leads to',
  requires: 'requires',
  related_to: 'related to',
};

const KIND_LABEL: Record<ClaimKind, string> = {
  fact: 'Fact',
  number: 'Number',
  opinion: 'Opinion',
  prediction: 'Prediction',
  instruction: 'Step',
};

export function timeButton(seconds: number, seek: Seek, extraClass = ''): HTMLButtonElement {
  return h(
    'button',
    { class: `time ${extraClass}`.trim(), type: 'button', title: `Play from ${formatTimestamp(seconds)}`, onclick: () => seek(seconds) },
    formatTimestamp(seconds),
  );
}

/* ---------- Overview (zoom level 1) ---------- */

export function renderOverview(e: Explainer, seek: Seek, goTo: (tab: string) => void): HTMLElement {
  const meta = [TYPE_LABEL[e.videoType] ?? 'Video', e.durationSeconds ? formatTimestamp(e.durationSeconds) : ''].filter(Boolean);
  return h(
    'section',
    { class: 'view overview' },
    h('p', { class: 'eyebrow' }, meta.join(', ')),
    h('h2', { class: 'title' }, e.title || 'Untitled video'),
    h('div', { class: 'tldr' }, h('span', { class: 'label' }, 'Summary'), h('p', {}, e.tldr)),
    e.keyTakeaways.length
      ? h('div', { class: 'takeaways' }, h('span', { class: 'label' }, 'Key points'), h('ol', {}, ...e.keyTakeaways.map((t) => h('li', {}, t))))
      : null,
    h(
      'div',
      { class: 'glance' },
      h('span', { class: 'label' }, 'Chapters'),
      h(
        'ol',
        { class: 'glance-list' },
        ...e.chapters.map((c, i) =>
          h(
            'li',
            { 'data-chapter': i },
            timeButton(c.start, seek),
            h('button', { type: 'button', class: 'glance-title', onclick: () => goTo(`storyboard:${i}`) }, c.title),
            h('span', { class: 'glance-take' }, c.takeaway),
          ),
        ),
      ),
    ),
  );
}

/* ---------- Storyboard (zoom level 2) ---------- */

const CODE_HINT = /[{};=<>]|\(\)|=>|\bdef\b|\bfunction\b|\bconst\b|\breturn\b|\bimport\b/;

export function renderStoryboard(
  e: Explainer,
  seek: Seek,
  onCopyChapterLink?: (seconds: number, button: HTMLButtonElement) => void,
): HTMLElement {
  return h(
    'section',
    { class: 'view storyboard' },
    ...e.chapters.map((c, i) =>
      h(
        'article',
        { class: 'board-card', 'data-chapter': i, id: `chapter-${i}` },
        h(
          'div',
          { class: 'board-rail' },
          timeButton(c.start, seek, 'big'),
          h('span', { class: 'board-len' }, formatDurationShort(c.end - c.start)),
          onCopyChapterLink
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'link chapter-copy',
                  title: `Copy link to ${formatTimestamp(c.start)}`,
                  onclick: (ev: Event) => onCopyChapterLink(c.start, ev.currentTarget as HTMLButtonElement),
                },
                'Copy link',
              )
            : null,
        ),
        h(
          'div',
          { class: 'board-body' },
          h('h3', {}, c.title),
          c.takeaway ? h('p', { class: 'board-take' }, c.takeaway) : null,
          c.onScreen
            ? h('div', { class: `on-screen${CODE_HINT.test(c.onScreen) ? ' code' : ''}` }, h('span', { class: 'label' }, 'On screen'), h('p', {}, c.onScreen))
            : null,
          h('p', { class: 'board-summary' }, c.summary),
        ),
      ),
    ),
  );
}

/* ---------- Concept map ---------- */

export function renderMap(e: Explainer, seek: Seek, width: number): HTMLElement {
  if (e.concepts.length === 0) return h('section', { class: 'view map' }, h('p', { class: 'empty-note' }, 'No concepts came back for this video.'));

  const w = Math.max(640, Math.floor(width));
  const hgt = Math.round(Math.min(680, Math.max(460, w * 0.62)));
  const positions = layoutConcepts(e.concepts, e.relations, { width: w, height: hgt, duration: e.durationSeconds });
  const pos = new Map(positions.map((p) => [p.id, p]));
  const byId = new Map(e.concepts.map((c) => [c.id, c]));

  const defs = s(
    'defs',
    {},
    ...Object.keys(RELATION_LABEL).map((type) =>
      s('marker', { id: `arrow-${type}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, s('path', { d: 'M0,0 L10,5 L0,10 z', class: `rel-fill rel-${type}` })),
    ),
  );

  const edgeLayer = s('g', { class: 'edges' });
  for (const r of e.relations) {
    const a = pos.get(r.from);
    const b = pos.get(r.to);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1;
    const x1 = a.x + (dx / d) * a.r;
    const y1 = a.y + (dy / d) * a.r;
    const x2 = b.x - (dx / d) * (b.r + 3);
    const y2 = b.y - (dy / d) * (b.r + 3);
    const g = s(
      'g',
      { class: `edge rel-${r.type}`, 'data-from': r.from, 'data-to': r.to },
      s('line', { x1, y1, x2, y2, 'marker-end': `url(#arrow-${r.type})` }),
      s('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 4, 'text-anchor': 'middle', class: 'edge-label' }, r.label),
    );
    edgeLayer.append(g);
  }

  const detail = h('aside', { class: 'map-detail' }, h('p', { class: 'hint' }, 'Tap an idea to see where it comes from and what it connects to.'));
  const svg = s('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'map-svg', role: 'img', 'aria-label': 'Concept map of the video' }, defs);

  const axis = s(
    'g',
    { class: 'axis' },
    s('line', { x1: 40, y1: hgt - 18, x2: w - 40, y2: hgt - 18, 'marker-end': 'url(#arrow-related_to)' }),
    s('text', { x: 40, y: hgt - 26 }, 'earlier in the video'),
    s('text', { x: w - 40, y: hgt - 26, 'text-anchor': 'end' }, 'later'),
  );

  const nodeLayer = s('g', { class: 'nodes' });
  const select = (id: string | null) => {
    const near = id ? neighbors(id, e.relations) : new Set<string>();
    svg.classList.toggle('focused', Boolean(id));
    nodeLayer.querySelectorAll<SVGGElement>('.node').forEach((n) => {
      const nid = n.dataset.id ?? '';
      n.classList.toggle('selected', nid === id);
      n.classList.toggle('near', near.has(nid));
    });
    edgeLayer.querySelectorAll<SVGGElement>('.edge').forEach((edge) => {
      edge.classList.toggle('lit', Boolean(id) && (edge.dataset.from === id || edge.dataset.to === id));
    });
    if (!id) return;
    const c = byId.get(id);
    if (!c) return;
    const links = e.relations.filter((r) => r.from === id || r.to === id);
    detail.replaceChildren(
      h(
        'div',
        {},
      h('h3', {}, c.label),
      h('p', {}, c.description),
      h('p', { class: 'detail-time' }, 'First explained at ', timeButton(c.firstMention, seek)),
      c.quote ? h('blockquote', {}, `“${c.quote}”`) : null,
      links.length
        ? h(
            'ul',
            { class: 'detail-links' },
            ...links.map((r) => {
              const other = byId.get(r.from === id ? r.to : r.from);
              if (!other) return null;
              const phrase = r.from === id ? `${r.label} →` : `← ${r.label}`;
              return h('li', {}, h('span', { class: `chip rel-${r.type}` }, phrase), h('button', { type: 'button', class: 'link', onclick: () => select(other.id) }, other.label));
            }),
          )
        : null,
      ),
    );
  };

  for (const c of e.concepts) {
    const p = pos.get(c.id);
    if (!p) continue;
    const words = wrapLabel(c.label, 14);
    const node = s(
      'g',
      {
        class: `node imp-${c.importance}`,
        'data-id': c.id,
        tabindex: 0,
        role: 'button',
        'aria-label': `${c.label}, first mentioned at ${formatTimestamp(c.firstMention)}`,
        transform: `translate(${p.x} ${p.y})`,
      },
      s('circle', { r: p.r }),
      s('text', { 'text-anchor': 'middle', y: p.r + 16 }, ...words.map((wd, i) => s('tspan', { x: 0, dy: i === 0 ? 0 : 15 }, wd))),
    );
    node.addEventListener('click', (ev) => {
      ev.stopPropagation();
      select(c.id);
    });
    node.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        select(c.id);
      } else if (ev.key === 'Escape') {
        select(null);
      }
    });
    node.addEventListener('dblclick', () => seek(c.firstMention));
    nodeLayer.append(node);
  }
  svg.append(axis, edgeLayer, nodeLayer);
  svg.addEventListener('click', () => select(null));

  const usedTypes = [...new Set(e.relations.map((r) => r.type))];
  const legend = h('div', { class: 'legend' }, ...usedTypes.map((t) => h('span', { class: `chip rel-${t}` }, RELATION_LABEL[t])), h('span', { class: 'legend-note' }, 'Bigger circles are more central ideas'));

  return h('section', { class: 'view map' }, legend, h('div', { class: 'map-wrap' }, h('div', { class: 'map-canvas' }, svg), detail));
}

function wrapLabel(label: string, max: number): string[] {
  const words = label.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && (line + ' ' + word).length > max) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

/* ---------- Claims (zoom level 3) ---------- */

export function renderClaims(e: Explainer, seek: Seek): HTMLElement {
  if (e.claims.length === 0) return h('section', { class: 'view claims' }, h('p', { class: 'empty-note' }, 'No checkable claims came back for this video.'));
  const kinds = [...new Set(e.claims.map((c) => c.kind))];
  const list = h('ol', { class: 'claim-list' }, ...e.claims.map((c) => claimRow(c, seek)));
  const filters = h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter claims' });
  const setFilter = (kind: string) => {
    filters.querySelectorAll('button').forEach((b) => {
      const on = b.dataset.kind === kind;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    list.querySelectorAll<HTMLLIElement>('li').forEach((li) => {
      li.hidden = kind !== 'all' && li.dataset.kind !== kind;
    });
  };
  filters.append(
    h('button', { type: 'button', class: 'chip on', 'data-kind': 'all', 'aria-pressed': 'true', onclick: () => setFilter('all') }, `All ${e.claims.length}`),
    ...kinds.map((k) =>
      h(
        'button',
        { type: 'button', class: 'chip', 'data-kind': k, 'aria-pressed': 'false', onclick: () => setFilter(k) },
        `${KIND_LABEL[k]} ${e.claims.filter((c) => c.kind === k).length}`,
      ),
    ),
  );
  return h('section', { class: 'view claims' }, h('p', { class: 'view-intro' }, 'Every claim links to the moment it is made, so you can check it yourself.'), filters, list);
}

function claimRow(c: Claim, seek: Seek): HTMLLIElement {
  return h(
    'li',
    { class: `claim conf-${c.confidence}`, 'data-kind': c.kind },
    timeButton(c.time, seek),
    h(
      'div',
      { class: 'claim-body' },
      h('p', {}, h('span', { class: `kind kind-${c.kind}` }, KIND_LABEL[c.kind]), ' ', c.text),
      c.quote ? h('blockquote', {}, `“${c.quote}”`) : null,
      c.confidence === 'low' ? h('p', { class: 'warn' }, 'Not sure this is exactly what the video says. Worth checking.') : null,
    ),
  );
}

/* ---------- Search results ---------- */

export function renderSearchResults(
  hits: SearchHit[],
  query: string,
  seek: Seek,
  goTo: (tab: string) => void,
  onClear: () => void,
): HTMLElement {
  const header = h(
    'div',
    { class: 'search-head' },
    h('p', { class: 'fine' }, `${hits.length} ${hits.length === 1 ? 'match' : 'matches'} for “${query.trim()}”`),
    h('button', { type: 'button', class: 'link', onclick: onClear }, 'Clear search'),
  );
  if (!hits.length) {
    return h(
      'section',
      { class: 'view search-view' },
      header,
      h('p', { class: 'empty-note' }, 'Nothing matched that search. Try a shorter word or check another phrase.'),
    );
  }
  return h(
    'section',
    { class: 'view search-view' },
    header,
    h(
      'ol',
      { class: 'search-list' },
      ...hits.map((hit) =>
        h(
          'li',
          { class: 'search-hit' },
          h(
            'div',
            { class: 'search-meta' },
            hit.time !== null ? timeButton(hit.time, seek) : null,
            h('span', { class: `kind kind-hit-${hit.kind}` }, hit.badge),
          ),
          h(
            'div',
            { class: 'search-body' },
            hit.kind === 'chapter' && hit.chapterIndex !== undefined
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'glance-title',
                    onclick: () => {
                      onClear();
                      goTo(`storyboard:${hit.chapterIndex}`);
                    },
                  },
                  hit.title,
                )
              : h('strong', {}, hit.title),
            hit.snippet ? h('p', {}, hit.snippet) : null,
          ),
        ),
      ),
    ),
  );
}

/* ---------- Timeline strip under the player ---------- */

export function renderTimeline(e: Explainer, seek: Seek, moments: SavedMoment[] = []): { el: HTMLElement; setTime: (t: number) => void } {
  const duration = e.durationSeconds || Math.max(1, ...e.chapters.map((c) => c.end), ...moments.map((m) => m.time));
  const pct = (t: number) => `${Math.min(100, Math.max(0, (t / duration) * 100))}%`;
  const head = h('div', { class: 'playhead' });
  const segments = e.chapters.map((c, i) =>
    h(
      'button',
      {
        type: 'button',
        class: `seg seg-${i % 6}`,
        style: `left:${pct(c.start)};width:${pct(Math.max(0, c.end - c.start))}`,
        title: `${formatTimestamp(c.start)} ${c.title}`,
        'aria-label': `${formatTimestamp(c.start)} ${c.title}`,
        onclick: () => seek(c.start),
      },
    ),
  );
  const ticks = e.claims.map((c) =>
    h('button', {
      type: 'button',
      class: `tick kind-${c.kind}`,
      style: `left:${pct(c.time)}`,
      title: `${formatTimestamp(c.time)} ${c.text}`,
      'aria-label': `Claim at ${formatTimestamp(c.time)}`,
      onclick: () => seek(c.time),
    }),
  );
  const pins = moments.map((m) =>
    h('button', {
      type: 'button',
      class: 'tick tick-moment',
      style: `left:${pct(m.time)}`,
      title: `${formatTimestamp(m.time)} ${m.note || 'Saved moment'}`,
      'aria-label': `Saved moment at ${formatTimestamp(m.time)}`,
      onclick: () => seek(m.time),
    }),
  );
  const el = h('div', { class: 'timeline' }, h('div', { class: 'ticks' }, ...ticks, ...pins), h('div', { class: 'track' }, ...segments, head));
  return { el, setTime: (t: number) => void (head.style.left = pct(t)) };
}
