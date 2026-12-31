import './styles.css';
import { DEMO_EXPLAINER, DEMO_VIDEO_ID } from './demo.ts';
import { h } from './dom.ts';
import { chapterAt, type Explainer } from './model.ts';
import { VideoPlayer, type PlayerInfo } from './player.ts';
import { renderClaims, renderMap, renderOverview, renderStoryboard, renderTimeline } from './render.ts';
import { createStore } from './store.ts';
import {
  analyzeVideo,
  handoffPrompt,
  listModels,
  MAX_NOTES_CHARS,
  parseTranscript,
  pickModel,
  selectPreferredModel,
  TAMU_CHAT_URL,
  TamuError,
  type ModelOption,
} from './tamu.ts';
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
  { id: 'overview', label: 'Summary' },
  { id: 'storyboard', label: 'Chapters' },
  { id: 'map', label: 'Idea map' },
  { id: 'claims', label: 'Claims' },
] as const;
type TabId = (typeof TABS)[number]['id'];

interface Session {
  videoId: string;
  explainer: Explainer | null;
  tab: TabId;
  follow: boolean;
  player: VideoPlayer;
  infoPromise: Promise<PlayerInfo> | null;
  latestInfo: PlayerInfo;
  setTime: (t: number) => void;
  activeChapter: number;
  abort: AbortController | null;
  pane: HTMLElement;
  tabsEl: HTMLElement;
  nowEl: HTMLElement;
  timelineHost: HTMLElement;
  isDemo: boolean;
  draftTranscript: string;
  draftNotes: string;
  keyBadge: HTMLElement | null;
}

let session: Session | null = null;
let ticker = 0;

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
  if (
    !session?.explainer ||
    ev.target instanceof HTMLInputElement ||
    ev.target instanceof HTMLTextAreaElement ||
    ev.target instanceof HTMLSelectElement ||
    ev.metaKey ||
    ev.ctrlKey ||
    ev.altKey
  ) {
    return;
  }
  const n = Number(ev.key);
  if (n >= 1 && n <= TABS.length) showTab(TABS[n - 1].id);
});

window.addEventListener('popstate', () => {
  const id = parseVideoId(new URLSearchParams(location.search).get('v') ?? '');
  if (id) open(id, 0, false);
  else renderHome(false);
});

/* ---------------- home ---------------- */

/** The link box sits in the middle of the first screen and moves to the top bar once a video is open. */
function dockForm(): void {
  document.querySelector('.top .docs-link')?.before(form);
}

function renderHome(push = true): void {
  teardown();
  if (push && location.search) history.pushState(null, '', location.pathname);
  const recent = store.recent();
  app.replaceChildren(
    h(
      'section',
      { class: 'home' },
      h('h1', {}, 'Get the key points of a YouTube video'),
      h(
        'p',
        { class: 'lede' },
        'Paste a link and its transcript to get a summary, chapters, a map of the ideas, and the claims it makes, each linked to the moment in the video.',
      ),
      form,
      h(
        'p',
        { class: 'setup' },
        ...(store.getApiKey()
          ? ['Connected to TAMU AI (prefers Opus 5.6 or 5.5). ']
          : [
              'Uses your own TAMU AI key (prefers Opus 5.6 or 5.5). ',
              h('button', { type: 'button', class: 'link', onclick: () => openSettings() }, 'Add your key'),
              ' or ',
            ]),
        h('button', { type: 'button', class: 'link', onclick: openDemo }, store.getApiKey() ? 'Open a sample' : 'open a sample first'),
        '.',
      ),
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
  dockForm();
  urlInput.value = `https://www.youtube.com/watch?v=${videoId}`;

  const s = mountShell(videoId, false);
  const saved = store.getResult(videoId);
  if (!saved && videoId === DEMO_VIDEO_ID && !store.getApiKey()) {
    openDemo();
    return;
  }
  s.infoPromise = s.player.load(videoId, start).then((info) => {
    s.latestInfo = info;
    return info;
  });

  if (saved) {
    show(s, saved.explainer, `Made with ${saved.model} on ${new Date(saved.createdAt).toLocaleDateString()}.`);
    return;
  }
  renderTranscriptForm(s);
}

function openDemo(): void {
  teardown();
  if (location.search !== `?v=${DEMO_VIDEO_ID}`) history.pushState(null, '', `${location.pathname}?v=${DEMO_VIDEO_ID}`);
  dockForm();
  urlInput.value = `https://www.youtube.com/watch?v=${DEMO_VIDEO_ID}`;
  const s = mountShell(DEMO_VIDEO_ID, true);
  void s.player.load(DEMO_VIDEO_ID, 0);
  show(s, DEMO_EXPLAINER, 'This is a sample, written by hand. Paste another link to do the same for any public video.');
}

function keyBadgeText(): string {
  if (!store.getApiKey()) return 'No TAMU key added yet';
  const savedModel = store.getModel();
  return savedModel ? `TAMU AI · ${savedModel}` : 'TAMU AI · Auto (Opus 5.6 or 5.5)';
}

function renderTranscriptForm(s: Session, errorMessage = ''): void {
  const transcriptInput = h('textarea', {
    id: 'transcript-input',
    class: 'transcript-input',
    rows: 10,
    placeholder: 'Paste the transcript or captions here (YouTube timestamps, .srt, .vtt, or plain text)…',
  }) as HTMLTextAreaElement;
  transcriptInput.value = s.draftTranscript;

  const notesInput = h('textarea', {
    id: 'notes-input',
    class: 'notes-input',
    rows: 3,
    maxlength: MAX_NOTES_CHARS,
    placeholder: 'Optional: describe slides, code, diagrams, or charts shown on screen.',
  }) as HTMLTextAreaElement;
  notesInput.value = s.draftNotes;

  const fileInput = h('input', {
    id: 'transcript-file',
    type: 'file',
    accept: '.txt,.srt,.vtt,text/plain,text/vtt',
    class: 'sr-only',
  }) as HTMLInputElement;

  const localError = h('p', { class: 'form-error transcript-error', role: 'alert', hidden: !errorMessage }, errorMessage);
  const copyStatus = h('p', { class: 'copy-status fine', role: 'status' });
  const manualPrompt = h('textarea', {
    class: 'manual-prompt',
    rows: 5,
    readonly: true,
    'aria-label': 'TAMU Chat prompt',
    hidden: true,
  }) as HTMLTextAreaElement;

  const keyBadge = h('span', { class: 'model-pill' }, keyBadgeText());
  s.keyBadge = keyBadge;

  const setError = (msg: string) => {
    localError.textContent = msg;
    localError.hidden = !msg;
  };

  transcriptInput.addEventListener('input', () => {
    s.draftTranscript = transcriptInput.value;
    if (!localError.hidden) setError('');
  });
  notesInput.addEventListener('input', () => {
    s.draftNotes = notesInput.value;
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('Choose a transcript file under 5 MB.');
      fileInput.value = '';
      return;
    }
    void file.text().then(
      (content) => {
        s.draftTranscript = content;
        transcriptInput.value = content;
        setError('');
        copyStatus.textContent = `Loaded ${file.name}.`;
      },
      () => setError('Could not read that file.'),
    );
    fileInput.value = '';
  });

  const submitForm = h(
    'form',
    {
      class: 'transcript-form',
      onsubmit: (ev: Event) => {
        ev.preventDefault();
        s.draftTranscript = transcriptInput.value;
        s.draftNotes = notesInput.value;
        if (!parseTranscript(s.draftTranscript).text) {
          setError('Paste a transcript or upload a .txt, .srt, or .vtt file first.');
          transcriptInput.focus();
          return;
        }
        if (!store.getApiKey()) {
          setError('Add your TAMU AI key to run it here, or use Copy prompt below.');
          openSettings();
          return;
        }
        setError('');
        void generate(s);
      },
    },
    h('h2', {}, 'Add the video transcript'),
    h(
      'p',
      { class: 'fine' },
      'On YouTube, expand the description, select ',
      h('strong', {}, 'Show transcript'),
      ', and copy it here. You can also upload a ',
      h('code', {}, '.txt'),
      ', ',
      h('code', {}, '.srt'),
      ', or ',
      h('code', {}, '.vtt'),
      ' file.',
    ),
    h('label', { for: 'transcript-input', class: 'sr-only' }, 'Video transcript'),
    transcriptInput,
    h(
      'div',
      { class: 'file-row' },
      h('label', { for: 'transcript-file', class: 'ghost file-btn' }, 'Upload .txt / .srt / .vtt'),
      fileInput,
      keyBadge,
      h('button', { type: 'button', class: 'link', onclick: () => openSettings() }, store.getApiKey() ? 'Key & model' : 'Add TAMU key'),
    ),
    h(
      'details',
      { class: 'notes-details', open: Boolean(s.draftNotes) },
      h('summary', {}, 'Optional: notes about what is on screen'),
      h('label', { for: 'notes-input', class: 'sr-only' }, 'Notes about what is on screen'),
      notesInput,
    ),
    localError,
    h(
      'div',
      { class: 'actions-row' },
      h('button', { type: 'submit', class: 'primary' }, 'Explain with TAMU AI'),
      h(
        'button',
        {
          type: 'button',
          class: 'ghost',
          onclick: () => {
            s.draftTranscript = transcriptInput.value;
            s.draftNotes = notesInput.value;
            const prompt = handoffPrompt({
              videoId: s.videoId,
              playerTitle: s.latestInfo.title,
              durationSeconds: s.latestInfo.duration,
              transcript: s.draftTranscript,
              notes: s.draftNotes,
            });
            void copyText(prompt).then((ok) => {
              if (ok) {
                copyStatus.textContent = 'Copied. Paste the prompt into TAMU Chat.';
                manualPrompt.hidden = true;
              } else {
                manualPrompt.value = prompt;
                manualPrompt.hidden = false;
                manualPrompt.select();
                copyStatus.textContent = 'Select and copy the prompt below.';
              }
            });
          },
        },
        'Copy prompt',
      ),
      h(
        'a',
        { class: 'link handoff-link', href: TAMU_CHAT_URL, target: '_blank', rel: 'noopener noreferrer' },
        'Open TAMU Chat',
      ),
      h('button', { type: 'button', class: 'link', onclick: openDemo }, 'Try the sample'),
    ),
    copyStatus,
    manualPrompt,
  );

  s.pane.replaceChildren(h('div', { class: 'card transcript-card' }, submitForm));
}

async function generate(s: Session): Promise<void> {
  const started = Date.now();
  const elapsed = h('span', { class: 'elapsed' }, '0s');
  const step = h('p', { class: 'step' }, 'Connecting to TAMU AI…');
  const cancel = h('button', { type: 'button', class: 'ghost', onclick: () => s.abort?.abort() }, 'Cancel');
  s.pane.replaceChildren(
    h(
      'div',
      { class: 'card loading', 'aria-live': 'polite' },
      h('div', { class: 'spinner', 'aria-hidden': 'true' }),
      step,
      h('p', { class: 'fine' }, 'TAMU AI is reading the transcript and building the explainer. ', elapsed),
      cancel,
    ),
  );
  const timer = window.setInterval(() => (elapsed.textContent = `${Math.round((Date.now() - started) / 1000)}s`), 1000);

  s.abort = new AbortController();
  const apiKey = store.getApiKey();
  try {
    const [info, model] = await Promise.all([
      s.infoPromise ?? Promise.resolve(s.latestInfo),
      pickModel(apiKey, store.getModel(), undefined, s.abort.signal),
    ]);
    s.latestInfo = info;
    step.textContent = info.title ? `${model} is reading “${info.title}”…` : `${model} is reading the transcript…`;
    const explainer = await analyzeVideo({
      apiKey,
      videoId: s.videoId,
      model,
      durationSeconds: info.duration,
      playerTitle: info.title,
      transcript: s.draftTranscript,
      notes: s.draftNotes,
      signal: s.abort.signal,
    });
    if (!explainer.title && info.title) explainer.title = info.title;
    store.saveResult({ videoId: s.videoId, model, createdAt: Date.now(), explainer });
    if (session === s) show(s, explainer, `Made with ${model} in ${Math.round((Date.now() - started) / 1000)}s.`);
  } catch (err) {
    if (session !== s) return;
    if (err instanceof DOMException && err.name === 'AbortError') {
      renderTranscriptForm(s, 'Stopped. Your transcript is still here.');
      return;
    }
    const e = err instanceof TamuError ? err : new TamuError('other', err instanceof Error ? err.message : String(err));
    const fix =
      e.kind === 'key' || e.kind === 'model'
        ? h('button', { type: 'button', class: 'primary', onclick: () => openSettings() }, e.kind === 'key' ? 'Fix key' : 'Pick another model')
        : h('button', { type: 'button', class: 'primary', onclick: () => void generate(s) }, 'Try again');
    s.pane.replaceChildren(
      h(
        'div',
        { class: 'card error', role: 'alert' },
        h('h2', {}, 'That did not work'),
        h('p', {}, e.message),
        h(
          'div',
          { class: 'actions-row' },
          fix,
          h('button', { type: 'button', class: 'ghost', onclick: () => renderTranscriptForm(s) }, 'Edit transcript'),
          h('button', { type: 'button', class: 'ghost', onclick: openDemo }, 'See the sample'),
        ),
      ),
    );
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
    infoPromise: null,
    latestInfo: { duration: 0, title: '' },
    setTime: () => {},
    activeChapter: -1,
    abort: null,
    pane,
    tabsEl,
    nowEl,
    timelineHost,
    isDemo,
    draftTranscript: '',
    draftNotes: '',
    keyBadge: null,
  };
  return session;
}

function show(s: Session, explainer: Explainer, note: string): void {
  s.explainer = explainer;
  s.keyBadge = null;
  const seek = (t: number) => s.player.seek(t);
  const timeline = renderTimeline(explainer, seek);
  s.setTime = timeline.setTime;
  s.timelineHost.replaceChildren(timeline.el);

  const follow = h('label', { class: 'follow' }, h('input', { type: 'checkbox', checked: s.follow, onchange: (ev: Event) => (s.follow = (ev.target as HTMLInputElement).checked) }), ' Follow along');
  s.tabsEl.replaceChildren(
    ...TABS.map((t, i) =>
      h('button', { type: 'button', role: 'tab', class: 'tab', 'data-tab': t.id, title: `Press ${i + 1}`, onclick: () => showTab(t.id) }, t.label),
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
        ? h('div', {}, h('span', { class: 'label' }, `Playing now, ${formatTimestamp(chapter.start)}`), h('strong', {}, chapter.title), h('p', {}, chapter.takeaway))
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
    store.setModel('');
    keyInput.value = '';
    fillModels([]);
    keyStatus.textContent = 'Key removed from this browser.';
    if (session?.keyBadge) session.keyBadge.textContent = keyBadgeText();
  });
  settings.addEventListener('close', () => {
    if (settings.returnValue === 'cancel') return;
    store.setApiKey(keyInput.value);
    store.setModel(modelSelect.value);
    if (session?.keyBadge) session.keyBadge.textContent = keyBadgeText();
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
    const chosen = store.getModel();
    const active = chosen && models.some((m) => m.id === chosen) ? chosen : selectPreferredModel(models.map((m) => m.id));
    keyStatus.textContent = models.length ? `Key works. Using ${active}.` : 'TAMU returned no chat models for this account.';
  } catch (err) {
    keyStatus.textContent = err instanceof Error ? err.message : 'Could not check the key.';
  }
}

function fillModels(models: ModelOption[]): void {
  const current = store.getModel();
  modelSelect.replaceChildren(
    h('option', { value: '', selected: !models.some((m) => m.id === current) }, 'Auto (Opus 5.6 or 5.5)'),
    ...models.map((m) => h('option', { value: m.id, selected: m.id === current }, m.label)),
  );
}

/* ---------------- helpers ---------------- */

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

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
