import './styles.css';
import { DEMO_EXPLAINER, DEMO_VIDEO_ID } from './demo.ts';
import { h } from './dom.ts';
import { analyzeVideo, DEFAULT_MODEL, GeminiError, listModels, type ModelOption } from './gemini.ts';
import { chapterAt, type Explainer } from './model.ts';
import { VideoPlayer } from './player.ts';
import { renderClaims, renderMap, renderOverview, renderStoryboard, renderTimeline } from './render.ts';
import { createStore } from './store.ts';
import { formatTimestamp, parseStartSeconds, parseVideoId, thumbnailUrl } from './youtube.ts';

const store = createStore(safeLocalStorage());
const app = document.getElementById('app') as HTMLElement;
const form = document.getElementById('url-form') as HTMLFormElement;
const urlInput = document.getElementById('url-input') as HTMLInputElement;
const formError = document.getElementById('form-error') as HTMLParagraphElement;
const settings = document.getElementById('settings') as HTMLDialogElement;
const keyInput = document.getElementById('key-input') as HTMLInputElement;
const modelSelect = document.getElementById('model-select') as HTMLSelectElement;
const keyStatus = document.getElementById('key-status') as HTMLParagraphElement;

const TABS = [
  { id: 'overview', label: 'Overview', hint: 'TL;DR' },
  { id: 'storyboard', label: 'Storyboard', hint: 'Chapters' },
  { id: 'map', label: 'Map', hint: 'Ideas' },
  { id: 'claims', label: 'Claims', hint: 'Details' },
] as const;
type TabId = (typeof TABS)[number]['id'];

interface Session {
  videoId: string;
  explainer: Explainer | null;
  tab: TabId;
  follow: boolean;
  player: VideoPlayer;
  setTime: (t: number) => void;
  activeChapter: number;
  abort: AbortController | null;
  pane: HTMLElement;
  tabsEl: HTMLElement;
  nowEl: HTMLElement;
  timelineHost: HTMLElement;
  isDemo: boolean;
}

let session: Session | null = null;
let ticker = 0;
let pendingVideo: { id: string; start: number } | null = null;

/* ---------------- start ---------------- */

initSettings();
const initial = parseVideoId(new URLSearchParams(location.search).get('v') ?? '');
if (initial) open(initial, 0, false);
else renderHome(false);

form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const id = parseVideoId(urlInput.value);
  if (!id) {
    showFormError('That does not look like a YouTube link. Try something like youtube.com/watch?v=…');
    return;
  }
  showFormError('');
  open(id, parseStartSeconds(urlInput.value));
});

document.addEventListener('keydown', (ev) => {
  if (!session?.explainer || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const n = Number(ev.key);
  if (n >= 1 && n <= TABS.length) showTab(TABS[n - 1].id);
});

window.addEventListener('popstate', () => {
  const id = parseVideoId(new URLSearchParams(location.search).get('v') ?? '');
  if (id) open(id, 0, false);
  else renderHome(false);
});

/* ---------------- home ---------------- */

function renderHome(push = true): void {
  teardown();
  if (push && location.search) history.pushState(null, '', location.pathname);
  const recent = store.recent();
  app.replaceChildren(
    h(
      'section',
      { class: 'home' },
      h('h1', {}, 'See what a video says.'),
      h('p', { class: 'lede' }, 'Paste a YouTube link. Video watches it, slides and code included, and gives it back as a storyboard, a map of the ideas and a list of claims, each one a click away from the moment it happens.'),
      h(
        'div',
        { class: 'home-actions' },
        h('button', { type: 'button', class: 'primary', onclick: () => urlInput.focus() }, 'Paste a link'),
        h('button', { type: 'button', class: 'ghost', onclick: openDemo }, 'Try a sample first'),
      ),
      h(
        'ul',
        { class: 'features' },
        h('li', {}, h('strong', {}, 'Storyboard. '), 'Each chapter with its takeaway and what was on screen.'),
        h('li', {}, h('strong', {}, 'Idea map. '), 'Concepts laid out in the order the video builds them, with how they connect.'),
        h('li', {}, h('strong', {}, 'Claims. '), 'Numbers, facts and opinions, each linked to the second it is said.'),
      ),
      store.getApiKey()
        ? null
        : h('p', { class: 'setup' }, 'You will need a free Gemini key. ', h('button', { type: 'button', class: 'link', onclick: () => openSettings() }, 'Add it now'), ' (it stays in this browser).'),
      recent.length
        ? h(
            'div',
            { class: 'recent' },
            h('h2', {}, 'Recent'),
            h(
              'ul',
              {},
              ...recent.map((r) =>
                h(
                  'li',
                  {},
                  h(
                    'button',
                    { type: 'button', class: 'recent-item', onclick: () => open(r.videoId, 0) },
                    h('img', { src: thumbnailUrl(r.videoId), alt: '', loading: 'lazy', width: 120, height: 90 }),
                    h('span', {}, r.title || r.videoId),
                  ),
                ),
              ),
            ),
          )
        : null,
    ),
  );
}

/* ---------------- a video ---------------- */

function open(videoId: string, start: number, push = true): void {
  teardown();
  const url = `${location.pathname}?v=${videoId}`;
  if (push && location.search !== `?v=${videoId}`) history.pushState(null, '', url);
  urlInput.value = `https://www.youtube.com/watch?v=${videoId}`;

  const s = mountShell(videoId, false);
  const saved = store.getResult(videoId);
  if (!saved && videoId === DEMO_VIDEO_ID && !store.getApiKey()) {
    openDemo();
    return;
  }
  const infoPromise = s.player.load(videoId, start);

  if (saved) {
    show(s, saved.explainer, `Made with ${saved.model} on ${new Date(saved.createdAt).toLocaleDateString()}.`);
    return;
  }
  if (!store.getApiKey()) {
    pendingVideo = { id: videoId, start };
    s.pane.replaceChildren(
      h(
        'div',
        { class: 'card notice' },
        h('h2', {}, 'One step before the first video'),
        h('p', {}, 'Video uses your own free Gemini key to watch videos. Add it once and it stays in this browser.'),
        h('button', { type: 'button', class: 'primary', onclick: () => openSettings() }, 'Add Gemini key'),
        h('button', { type: 'button', class: 'ghost', onclick: openDemo }, 'Try the sample instead'),
      ),
    );
    return;
  }
  void generate(s, infoPromise);
}

function openDemo(): void {
  teardown();
  if (location.search !== `?v=${DEMO_VIDEO_ID}`) history.pushState(null, '', `${location.pathname}?v=${DEMO_VIDEO_ID}`);
  urlInput.value = `https://www.youtube.com/watch?v=${DEMO_VIDEO_ID}`;
  const s = mountShell(DEMO_VIDEO_ID, true);
  void s.player.load(DEMO_VIDEO_ID, 0);
  show(s, DEMO_EXPLAINER, 'This sample was written by hand to show the layout. Times follow the video’s own chapters. Paste any link to make your own.');
}

async function generate(s: Session, infoPromise: Promise<{ duration: number; title: string }>): Promise<void> {
  const started = Date.now();
  const elapsed = h('span', { class: 'elapsed' }, '0s');
  const step = h('p', { class: 'step' }, 'Loading the video…');
  const cancel = h('button', { type: 'button', class: 'ghost', onclick: () => s.abort?.abort() }, 'Cancel');
  s.pane.replaceChildren(h('div', { class: 'card loading', 'aria-live': 'polite' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), step, h('p', { class: 'fine' }, 'Gemini watches the whole video, so this usually takes 20 to 90 seconds. ', elapsed), cancel));
  const timer = window.setInterval(() => (elapsed.textContent = `${Math.round((Date.now() - started) / 1000)}s`), 1000);

  s.abort = new AbortController();
  const model = store.getModel() || DEFAULT_MODEL;
  try {
    const info = await infoPromise;
    if (info.duration > 3 * 3600) {
      throw new GeminiError('video', `This video is ${formatTimestamp(info.duration)} long. The free tier handles up to about 3 hours per video.`);
    }
    step.textContent = info.title ? `Gemini is watching “${info.title}”…` : 'Gemini is watching the video…';
    const explainer = await analyzeVideo({ apiKey: store.getApiKey(), videoId: s.videoId, model, durationSeconds: info.duration, playerTitle: info.title, signal: s.abort.signal });
    if (!explainer.title && info.title) explainer.title = info.title;
    store.saveResult({ videoId: s.videoId, model, createdAt: Date.now(), explainer });
    if (session === s) show(s, explainer, `Made with ${model} in ${Math.round((Date.now() - started) / 1000)}s.`);
  } catch (err) {
    if (session !== s) return;
    if (err instanceof DOMException && err.name === 'AbortError') {
      s.pane.replaceChildren(h('div', { class: 'card' }, h('p', {}, 'Stopped.'), h('button', { type: 'button', class: 'primary', onclick: () => open(s.videoId, 0, false) }, 'Try again')));
      return;
    }
    const e = err instanceof GeminiError ? err : new GeminiError('other', err instanceof Error ? err.message : String(err));
    const fix =
      e.kind === 'key' || e.kind === 'model'
        ? h('button', { type: 'button', class: 'primary', onclick: () => openSettings() }, e.kind === 'key' ? 'Fix key' : 'Pick another model')
        : h('button', { type: 'button', class: 'primary', onclick: () => open(s.videoId, 0, false) }, 'Try again');
    s.pane.replaceChildren(h('div', { class: 'card error', role: 'alert' }, h('h2', {}, 'That did not work'), h('p', {}, e.message), fix, h('button', { type: 'button', class: 'ghost', onclick: openDemo }, 'See the sample')));
  } finally {
    window.clearInterval(timer);
  }
}

function mountShell(videoId: string, isDemo: boolean): Session {
  const playerHost = h('div', { class: 'player' });
  const timelineHost = h('div', { class: 'timeline-host' });
  const nowEl = h('div', { class: 'now', 'aria-live': 'off' });
  const tabsEl = h('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Views' });
  const pane = h('div', { class: 'pane', role: 'tabpanel' });
  app.replaceChildren(
    h(
      'div',
      { class: 'layout' },
      h('aside', { class: 'left' }, h('div', { class: 'sticky' }, playerHost, timelineHost, nowEl)),
      h('section', { class: 'right' }, tabsEl, pane),
    ),
  );
  session = {
    videoId,
    explainer: null,
    tab: 'overview',
    follow: true,
    player: new VideoPlayer(playerHost),
    setTime: () => {},
    activeChapter: -1,
    abort: null,
    pane,
    tabsEl,
    nowEl,
    timelineHost,
    isDemo,
  };
  return session;
}

function show(s: Session, explainer: Explainer, note: string): void {
  s.explainer = explainer;
  const seek = (t: number) => s.player.seek(t);
  const timeline = renderTimeline(explainer, seek);
  s.setTime = timeline.setTime;
  s.timelineHost.replaceChildren(timeline.el);

  const follow = h('label', { class: 'follow' }, h('input', { type: 'checkbox', checked: s.follow, onchange: (ev: Event) => (s.follow = (ev.target as HTMLInputElement).checked) }), ' Follow along');
  s.tabsEl.replaceChildren(
    ...TABS.map((t, i) =>
      h('button', { type: 'button', role: 'tab', class: 'tab', 'data-tab': t.id, title: `${t.hint} (key ${i + 1})`, onclick: () => showTab(t.id) }, h('span', {}, t.label), h('small', {}, t.hint)),
    ),
    follow,
  );

  const footer = h(
    'p',
    { class: 'result-note' },
    note,
    ' ',
    s.isDemo
      ? null
      : h(
          'button',
          {
            type: 'button',
            class: 'link',
            onclick: () => {
              store.forget(s.videoId);
              open(s.videoId, 0, false);
            },
          },
          'Make it again',
        ),
  );
  s.pane.dataset.note = note;
  s.pane.replaceChildren();
  s.pane.after(footer);
  showTab(s.tab);
  startTicker();
}

function showTab(tab: TabId | string): void {
  const s = session;
  if (!s?.explainer) return;
  const [id, arg] = String(tab).split(':');
  const tabId = (TABS.find((t) => t.id === id)?.id ?? 'overview') as TabId;
  s.tab = tabId;
  s.tabsEl.querySelectorAll<HTMLButtonElement>('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tabId)));
  const seek = (t: number) => s.player.seek(t);
  const e = s.explainer;
  let view: HTMLElement;
  if (tabId === 'storyboard') view = renderStoryboard(e, seek);
  else if (tabId === 'map') view = renderMap(e, seek, (s.pane.clientWidth || 800) - 2);
  else if (tabId === 'claims') view = renderClaims(e, seek);
  else view = renderOverview(e, seek, showTab);
  s.pane.replaceChildren(view);
  s.activeChapter = -1;
  if (arg !== undefined) {
    s.pane.querySelector(`#chapter-${Number(arg)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/* ---------------- follow along ---------------- */

function startTicker(): void {
  window.clearInterval(ticker);
  ticker = window.setInterval(() => {
    const s = session;
    if (!s?.explainer) return;
    const t = s.player.currentTime();
    s.setTime(t);
    const index = chapterAt(s.explainer.chapters, t);
    if (index === s.activeChapter) return;
    s.activeChapter = index;
    const chapter = s.explainer.chapters[index];
    s.nowEl.replaceChildren(
      chapter
        ? h('div', {}, h('span', { class: 'label' }, `Now · ${formatTimestamp(chapter.start)}`), h('strong', {}, chapter.title), h('p', {}, chapter.takeaway))
        : h('p', { class: 'fine' }, 'Press play, or click any time stamp to jump there.'),
    );
    document.querySelectorAll('[data-chapter]').forEach((el) => el.classList.toggle('active', Number((el as HTMLElement).dataset.chapter) === index));
    document.querySelectorAll('.timeline .seg').forEach((el, i) => el.classList.toggle('active', i === index));
    if (s.follow && s.tab === 'storyboard' && t > 0) {
      s.pane.querySelector(`#chapter-${index}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, 500);
}

function teardown(): void {
  window.clearInterval(ticker);
  if (session) {
    session.abort?.abort();
    session.player.destroy();
  }
  session = null;
  document.querySelectorAll('.result-note').forEach((n) => n.remove());
}

/* ---------------- settings ---------------- */

function initSettings(): void {
  document.getElementById('settings-btn')?.addEventListener('click', () => openSettings());
  fillModels([]);
  document.getElementById('check-key')?.addEventListener('click', () => void checkKey());
  document.getElementById('forget-key')?.addEventListener('click', () => {
    store.setApiKey('');
    keyInput.value = '';
    keyStatus.textContent = 'Key removed from this browser.';
  });
  settings.addEventListener('close', () => {
    if (settings.returnValue === 'cancel') return;
    store.setApiKey(keyInput.value);
    if (modelSelect.value) store.setModel(modelSelect.value);
    if (pendingVideo && store.getApiKey()) {
      const next = pendingVideo;
      pendingVideo = null;
      open(next.id, next.start, false);
    }
  });
  settings.addEventListener('cancel', () => (settings.returnValue = 'cancel'));
}

function openSettings(): void {
  keyInput.value = store.getApiKey();
  keyStatus.textContent = '';
  settings.returnValue = '';
  settings.showModal();
  if (keyInput.value) void checkKey(true);
  else keyInput.focus();
}

async function checkKey(quiet = false): Promise<void> {
  const key = keyInput.value.trim();
  if (!key) {
    keyStatus.textContent = 'Paste a key first.';
    return;
  }
  if (!quiet) keyStatus.textContent = 'Checking…';
  try {
    const models = await listModels(key);
    fillModels(models);
    keyStatus.textContent = models.length ? `Key works. ${models.length} models available.` : 'Key works.';
  } catch (err) {
    keyStatus.textContent = err instanceof Error ? err.message : 'Could not check the key.';
  }
}

function fillModels(models: ModelOption[]): void {
  const current = store.getModel() || DEFAULT_MODEL;
  const list = models.length ? models : [{ id: DEFAULT_MODEL, label: 'Gemini 2.5 Flash' }];
  if (!list.some((m) => m.id === current)) list.unshift({ id: current, label: current });
  modelSelect.replaceChildren(...list.map((m) => h('option', { value: m.id, selected: m.id === current }, m.label === m.id ? m.id : `${m.label} (${m.id})`)));
}

/* ---------------- helpers ---------------- */

function showFormError(message: string): void {
  formError.textContent = message;
  formError.hidden = !message;
}

function safeLocalStorage(): Storage | null {
  try {
    const probe = '__video_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}
