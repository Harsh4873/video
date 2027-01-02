import './styles.css';
import type { AuthState } from './cloud.ts';
import type { CredentialStore } from './credential-store.ts';
import { DEMO_EXPLAINER, DEMO_VIDEO_ID } from './demo.ts';
import { h } from './dom.ts';
import {
  formatJsonExport,
  formatMarkdown,
  formatPlainText,
  formatYouTubeChapters,
  safeFilename,
} from './export.ts';
import { chapterAt, parseImportedExplainer, type Explainer } from './model.ts';
import { VideoPlayer, type PlayerInfo } from './player.ts';
import {
  renderClaims,
  renderMap,
  renderOverview,
  renderSearchResults,
  renderStoryboard,
  renderTimeline,
  timeButton,
} from './render.ts';
import { searchExplainer } from './search.ts';
import { createStore, type RecentEntry, type SavedMoment } from './store.ts';
import {
  analyzeVideo,
  handoffPrompt,
  inspectTranscript,
  listModels,
  MAX_NOTES_CHARS,
  parseTranscript,
  pickModel,
  selectPreferredModel,
  TAMU_CHAT_URL,
  TamuError,
  type ModelOption,
  type TranscriptFormat,
} from './tamu.ts';
import {
  fetchYouTubeTitle,
  formatTimestamp,
  parseStartSeconds,
  parseVideoId,
  thumbnailUrl,
  watchUrl,
  watchUrlAt,
} from './youtube.ts';

const LEGACY_KEY_SLOT = 'video.tamuApiKey';
const TRANSCRIPT_BOOKMARKLET = `javascript:(async()=>{const g=()=>[...document.querySelectorAll('ytd-transcript-segment-renderer')].map(e=>[(e.querySelector('.segment-timestamp')?.textContent||'').trim(),(e.querySelector('.segment-text,yt-formatted-string')?.textContent||'').trim()].filter(Boolean).join('\\n')).filter(Boolean).join('\\n');let t=g();if(!t){document.querySelector('ytd-video-description-transcript-section-renderer button,button[aria-label*="transcript" i]')?.click();for(let i=0;i<16&&!(t=g());i++)await new Promise(r=>setTimeout(r,250));}if(!t){alert('No transcript found. Expand the description and select Show transcript first.');return;}try{await navigator.clipboard.writeText(t);}catch{const a=document.createElement('textarea');a.value=t;document.body.append(a);a.select();document.execCommand('copy');a.remove();}alert('Transcript copied. Paste it into harsh.bet/video.');})()`;

const FORMAT_LABEL: Record<TranscriptFormat, string> = {
  empty: '',
  vtt: 'WebVTT',
  srt: 'SRT',
  youtube: 'YouTube timestamps',
  plain: 'Plain text',
};

const TYPE_SHORT: Record<string, string> = {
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

const store = createStore(safeLocalStorage());
const app = document.getElementById('app') as HTMLElement;
const form = document.getElementById('url-form') as HTMLFormElement;
const urlInput = document.getElementById('url-input') as HTMLInputElement;
const formError = document.getElementById('form-error') as HTMLParagraphElement;
const settings = document.getElementById('settings') as HTMLDialogElement;
const keyInput = document.getElementById('key-input') as HTMLInputElement;
const modelSelect = document.getElementById('model-select') as HTMLSelectElement;
const keyStatus = document.getElementById('key-status') as HTMLParagraphElement;
const syncStatusEl = document.getElementById('sync-status') as HTMLParagraphElement;
const syncAuthBtn = document.getElementById('sync-auth-btn') as HTMLButtonElement;
const forgetKeyBtn = document.getElementById('forget-key') as HTMLButtonElement;
const saveKeyBtn = document.getElementById('save-key') as HTMLButtonElement;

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
  model: string;
  createdAt: number;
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
  toolsEl: HTMLElement;
  searchInput: HTMLInputElement | null;
  searchQuery: string;
  exportMenu: HTMLDetailsElement | null;
  exportStatus: HTMLElement | null;
  nowEl: HTMLElement;
  momentsEl: HTMLElement;
  moments: SavedMoment[];
  editingMomentId: string | null;
  timelineHost: HTMLElement;
  isDemo: boolean;
  draftTranscript: string;
  draftNotes: string;
  keyBadge: HTMLElement | null;
  keyActionBtn: HTMLButtonElement | null;
}

let session: Session | null = null;
let ticker = 0;

/* ---------------- shared account & TAMU key state ---------------- */

let currentApiKey = readLegacyKey();
let savedInAccount = false;
let accountStore: CredentialStore | null = null;
let accountState: AuthState['state'] = 'connecting';
let accountEmail = '';
let accountError = '';
let syncBusy = false;
let authRevision = 0;
let cloudModulePromise: Promise<typeof import('./cloud.ts')> | null = null;

function loadCloud() {
  if (!cloudModulePromise) cloudModulePromise = import('./cloud.ts');
  return cloudModulePromise;
}

function readLegacyKey(): string {
  try {
    return window.localStorage.getItem(LEGACY_KEY_SLOT)?.trim() ?? '';
  } catch {
    return '';
  }
}

function clearLegacyKey(): void {
  try {
    window.localStorage.removeItem(LEGACY_KEY_SLOT);
  } catch {
    // Storage may be unavailable.
  }
}

function refreshConnectionUi(): void {
  if (session?.keyBadge) session.keyBadge.textContent = keyBadgeText();
  if (session?.keyActionBtn) session.keyActionBtn.textContent = currentApiKey ? 'Key & model' : 'Add TAMU key';
  forgetKeyBtn.textContent = accountStore ? 'Disconnect and remove saved key' : 'Disconnect';
  saveKeyBtn.textContent = accountStore ? 'Connect & save' : 'Save';
  if (accountState === 'connecting') {
    syncStatusEl.textContent = 'Checking Google Sync…';
    syncAuthBtn.hidden = true;
  } else if (accountState === 'signed-in') {
    syncStatusEl.textContent = savedInAccount
      ? `Synced via ${accountEmail || 'your Google account'} (shared with harsh.bet/research).`
      : `Signed in as ${accountEmail || 'your Google account'}. Paste your TAMU key to sync across devices.`;
    syncAuthBtn.hidden = false;
    syncAuthBtn.textContent = 'Sign out';
  } else if (accountState === 'error') {
    syncStatusEl.textContent = accountError || 'Google Sync is unavailable right now.';
    syncAuthBtn.hidden = false;
    syncAuthBtn.textContent = accountEmail ? 'Sign out' : 'Sign in with Google';
  } else {
    syncStatusEl.textContent = 'Signed out. Sign in with Google to sync your TAMU key across devices and with harsh.bet/research.';
    syncAuthBtn.hidden = false;
    syncAuthBtn.textContent = 'Sign in with Google';
  }
  const setupNote = document.getElementById('home-setup-note');
  if (setupNote) renderHomeSetup(setupNote);
}

async function restoreAccountKey(targetStore: CredentialStore, rev: number): Promise<void> {
  syncBusy = true;
  try {
    const remoteKey = await targetStore.read();
    if (rev !== authRevision || accountStore !== targetStore) return;
    if (remoteKey) {
      currentApiKey = remoteKey;
      savedInAccount = true;
      clearLegacyKey();
      if (settings.open && !keyInput.value.trim()) keyInput.value = remoteKey;
    } else if (currentApiKey) {
      await targetStore.save(currentApiKey);
      if (rev !== authRevision || accountStore !== targetStore) return;
      savedInAccount = true;
      clearLegacyKey();
    } else {
      currentApiKey = '';
      savedInAccount = false;
    }
    refreshConnectionUi();
  } catch (error) {
    if (rev !== authRevision || accountStore !== targetStore) return;
    accountError = error instanceof Error ? error.message : 'Could not restore the saved TAMU key.';
    keyStatus.textContent = accountError;
    refreshConnectionUi();
  } finally {
    if (rev === authRevision) syncBusy = false;
  }
}

function initAccountSync(): void {
  void loadCloud()
    .then(({ startAccountSync }) => {
      startAccountSync((next) => {
        const prevStore = accountStore;
        const rev = ++authRevision;
        accountState = next.state;
        accountEmail = next.email;
        accountError = next.error;
        accountStore = next.store;
        if (next.state === 'signed-in' && next.store) {
          refreshConnectionUi();
          void restoreAccountKey(next.store, rev);
        } else if (next.state === 'signed-out') {
          if (prevStore) {
            currentApiKey = '';
            savedInAccount = false;
            keyInput.value = '';
          }
          refreshConnectionUi();
        } else {
          refreshConnectionUi();
        }
      });
    })
    .catch(() => {
      accountState = 'error';
      accountError = 'Could not load Google Sync.';
      refreshConnectionUi();
    });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !accountStore || syncBusy) return;
    if (currentApiKey && !savedInAccount) return;
    void restoreAccountKey(accountStore, authRevision);
  });
}

/* ---------------- start ---------------- */

initSettings();
initAccountSync();
const initialParams = new URLSearchParams(location.search);
const initial = parseVideoId(initialParams.get('v') ?? '');
const initialStart = parseStartSeconds(location.href);
if (initial) open(initial, initialStart, false);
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
  if (settings.open || !session?.explainer || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const target = ev.target;
  const editing = target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || (target instanceof HTMLElement && target.isContentEditable);

  if (ev.key === 'Escape') {
    if (session.exportMenu?.open) {
      session.exportMenu.open = false;
      return;
    }
    if (session.searchQuery) {
      clearSearch(session);
      return;
    }
  }
  if (editing) return;
  if (ev.key === '/') {
    ev.preventDefault();
    session.searchInput?.focus();
    return;
  }
  if (/^[1-9]$/.test(ev.key)) {
    const n = Number(ev.key);
    if (n >= 1 && n <= TABS.length) showTab(TABS[n - 1].id);
  }
});

document.addEventListener('click', (ev) => {
  const menu = session?.exportMenu;
  if (menu?.open && ev.target instanceof Node && !menu.contains(ev.target)) {
    menu.open = false;
  }
});

window.addEventListener('popstate', () => {
  const id = parseVideoId(new URLSearchParams(location.search).get('v') ?? '');
  if (id) open(id, parseStartSeconds(location.href), false);
  else renderHome(false);
});

/* ---------------- home ---------------- */

/** The link box sits in the middle of the first screen and moves to the top bar once a video is open. */
function dockForm(): void {
  document.querySelector('.top .docs-link')?.before(form);
}

function triggerJsonImport(onStatus?: (msg: string) => void): void {
  const picker = h('input', {
    type: 'file',
    accept: '.json,application/json',
    class: 'sr-only',
  }) as HTMLInputElement;
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.remove();
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showFormError('Choose a saved JSON file under 5 MB.');
      return;
    }
    void file.text().then(
      (raw) => {
        try {
          const parsed = JSON.parse(raw) as unknown;
          const imported = parseImportedExplainer(parsed, DEMO_VIDEO_ID);
          const videoId = imported.videoId || DEMO_VIDEO_ID;
          const saved = store.saveResult({
            videoId,
            model: imported.model,
            createdAt: imported.createdAt,
            explainer: imported.explainer,
          });
          if (imported.moments.length && store.getMoments(videoId).length === 0) {
            for (const m of imported.moments) {
              store.addMoment(videoId, m.time, m.note, m.createdAt);
            }
          }
          showFormError('');
          if (!saved && onStatus) onStatus('Opened from file (browser storage was full).');
          openImported(videoId, imported.explainer, imported.model, imported.createdAt);
        } catch (err) {
          showFormError(err instanceof Error ? err.message : 'Could not read that saved JSON file.');
        }
      },
      () => showFormError('Could not read that file.'),
    );
  });
  document.body.append(picker);
  picker.click();
}

function openImported(videoId: string, explainer: Explainer, model: string, createdAt: number): void {
  teardown();
  const url = `${location.pathname}?v=${videoId}`;
  if (location.search !== `?v=${videoId}`) history.pushState(null, '', url);
  dockForm();
  urlInput.value = watchUrl(videoId);
  const s = mountShell(videoId, false);
  void s.player.load(videoId, 0);
  show(s, explainer, `Opened from ${model} (${new Date(createdAt).toLocaleDateString()}).`, model, createdAt);
}

function renderHomeSetup(target: HTMLElement): void {
  target.replaceChildren(
    ...(currentApiKey
      ? [savedInAccount ? 'Connected to TAMU AI (synced across devices, prefers Opus 5.6 or 5.5). ' : 'Connected to TAMU AI for this tab (prefers Opus 5.6 or 5.5). ']
      : [
          'Uses your own TAMU AI key (prefers Opus 5.6 or 5.5). ',
          h('button', { type: 'button', class: 'link', onclick: () => openSettings() }, 'Add your key'),
          ', ',
        ]),
    h('button', { type: 'button', class: 'link', onclick: () => openDemo() }, currentApiKey ? 'Open a sample' : 'open a sample'),
    ', or ',
    h('button', { type: 'button', class: 'link', onclick: () => triggerJsonImport() }, 'open a saved .json'),
    '.',
  );
}

function formatRecentMeta(r: RecentEntry): string {
  const parts = [
    r.videoType ? TYPE_SHORT[r.videoType] ?? 'Video' : '',
    typeof r.chapterCount === 'number' && r.chapterCount > 0
      ? `${r.chapterCount} ${r.chapterCount === 1 ? 'chapter' : 'chapters'}`
      : '',
    r.createdAt ? new Date(r.createdAt).toLocaleDateString() : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

function renderHome(push = true): void {
  teardown();
  if (push && location.search) history.pushState(null, '', location.pathname);
  urlInput.value = '';
  showFormError('');
  const setupNote = h('p', { class: 'setup', id: 'home-setup-note' });
  renderHomeSetup(setupNote);

  const recentHost = h('div', { class: 'recent-host' });
  let filterText = '';
  let confirmingClear = false;

  const paintRecent = () => {
    const all = store.recent();
    if (!all.length) {
      recentHost.replaceChildren();
      return;
    }
    const q = filterText.trim().toLowerCase();
    const shown = q ? all.filter((r) => `${r.title} ${r.videoId} ${r.videoType ?? ''}`.toLowerCase().includes(q)) : all;

    const clearBtn = confirmingClear
      ? h(
          'span',
          { class: 'confirm-inline' },
          h('span', { class: 'fine' }, 'Clear saved summaries?'),
          h(
            'button',
            {
              type: 'button',
              class: 'link danger-link',
              onclick: () => {
                store.clearAllResults();
                confirmingClear = false;
                paintRecent();
              },
            },
            'Yes, clear',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'link',
              onclick: () => {
                confirmingClear = false;
                paintRecent();
              },
            },
            'Cancel',
          ),
        )
      : h(
          'button',
          {
            type: 'button',
            class: 'link',
            onclick: () => {
              confirmingClear = true;
              paintRecent();
            },
          },
          'Clear all',
        );

    const filterInput = all.length >= 4
      ? (h('input', {
          type: 'search',
          class: 'recent-filter',
          placeholder: 'Filter recent…',
          'aria-label': 'Filter recent videos',
          value: filterText,
          oninput: (ev: Event) => {
            filterText = (ev.target as HTMLInputElement).value;
            const pos = (ev.target as HTMLInputElement).selectionStart;
            paintRecent();
            const ref = recentHost.querySelector<HTMLInputElement>('.recent-filter');
            if (ref) {
              ref.focus();
              if (pos !== null) ref.setSelectionRange(pos, pos);
            }
          },
        }) as HTMLInputElement)
      : null;

    recentHost.replaceChildren(
      h(
        'div',
        { class: 'recent' },
        h(
          'div',
          { class: 'recent-head' },
          h('h2', {}, `Recent (${all.length})`),
          h('div', { class: 'recent-actions' }, filterInput, clearBtn),
        ),
        shown.length
          ? h(
              'ul',
              {},
              ...shown.map((r) => {
                const meta = formatRecentMeta(r);
                return h(
                  'li',
                  { class: 'recent-card' },
                  h(
                    'button',
                    { type: 'button', class: 'recent-item', onclick: () => open(r.videoId, 0) },
                    h('img', { src: thumbnailUrl(r.videoId), alt: '', loading: 'lazy', width: 120, height: 90 }),
                    h('span', { class: 'recent-title' }, r.title || r.videoId),
                    meta ? h('span', { class: 'recent-meta' }, meta) : null,
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'recent-remove',
                      'aria-label': `Remove ${r.title || r.videoId} from recent`,
                      title: 'Remove saved summary',
                      onclick: () => {
                        store.removeVideo(r.videoId);
                        paintRecent();
                      },
                    },
                    '×',
                  ),
                );
              }),
            )
          : h('p', { class: 'fine' }, `No saved videos match “${filterText.trim()}”.`),
      ),
    );
  };

  paintRecent();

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
      setupNote,
      recentHost,
    ),
  );
}

/* ---------------- a video ---------------- */

function open(videoId: string, start: number, push = true): void {
  teardown();
  const safeStart = Math.max(0, Math.floor(Number.isFinite(start) ? start : 0));
  const query = safeStart > 0 ? `?v=${videoId}&t=${safeStart}` : `?v=${videoId}`;
  const url = `${location.pathname}${query}`;
  if (push && location.search !== query) history.pushState(null, '', url);
  dockForm();
  urlInput.value = watchUrlAt(videoId, safeStart);

  const s = mountShell(videoId, false);
  const saved = store.getResult(videoId);
  if (!saved && videoId === DEMO_VIDEO_ID && !currentApiKey) {
    openDemo(safeStart);
    return;
  }
  const oembedPromise = fetchYouTubeTitle(videoId);
  s.infoPromise = Promise.all([s.player.load(videoId, safeStart), oembedPromise]).then(([playerInfo, oembedTitle]) => {
    const info = { duration: playerInfo.duration, title: playerInfo.title || oembedTitle };
    s.latestInfo = info;
    return info;
  });

  if (saved) {
    show(
      s,
      saved.explainer,
      `Made with ${saved.model} on ${new Date(saved.createdAt).toLocaleDateString()}.`,
      saved.model,
      saved.createdAt,
    );
    return;
  }
  renderTranscriptForm(s);
}

function openDemo(start = 0): void {
  teardown();
  const safeStart = Math.max(0, Math.floor(Number.isFinite(start) ? start : 0));
  const query = safeStart > 0 ? `?v=${DEMO_VIDEO_ID}&t=${safeStart}` : `?v=${DEMO_VIDEO_ID}`;
  if (location.search !== query) history.pushState(null, '', `${location.pathname}${query}`);
  dockForm();
  urlInput.value = watchUrlAt(DEMO_VIDEO_ID, safeStart);
  const s = mountShell(DEMO_VIDEO_ID, true);
  void s.player.load(DEMO_VIDEO_ID, safeStart);
  show(
    s,
    DEMO_EXPLAINER,
    'This is a sample, written by hand. Paste another link to do the same for any public video.',
    'Sample',
    Date.now(),
  );
}

function keyBadgeText(): string {
  if (!currentApiKey) return 'No TAMU key added yet';
  const savedModel = store.getModel();
  const scope = savedInAccount ? 'synced' : 'this tab';
  return savedModel ? `TAMU AI (${scope}) · ${savedModel}` : `TAMU AI (${scope}) · Auto Opus 5.6/5.5`;
}

function renderTranscriptStats(raw: string, statsEl: HTMLElement, warnEl: HTMLElement, clearBtn: HTMLButtonElement): void {
  clearBtn.hidden = !raw.trim();
  const info = inspectTranscript(raw);
  if (info.format === 'empty') {
    statsEl.textContent = '';
    statsEl.hidden = true;
    warnEl.textContent = '';
    warnEl.hidden = true;
    return;
  }
  const parts = [
    FORMAT_LABEL[info.format],
    `${info.words.toLocaleString()} ${info.words === 1 ? 'word' : 'words'}`,
  ];
  if (info.timestamps > 0 && info.startSeconds !== null && info.endSeconds !== null) {
    parts.push(`${info.timestamps.toLocaleString()} timestamps (${formatTimestamp(info.startSeconds)}–${formatTimestamp(info.endSeconds)})`);
  } else {
    parts.push('no timestamps detected');
  }
  statsEl.textContent = parts.join(' · ');
  statsEl.hidden = false;

  if (info.truncated) {
    warnEl.textContent = `Long transcript: only the first ${info.maxChars.toLocaleString()} characters will be sent, so the ending may be left out.`;
    warnEl.hidden = false;
  } else if (info.format === 'plain' && info.words > 40) {
    warnEl.textContent = 'No timestamps found. Summary and ideas will still work, though chapter times may be approximate.';
    warnEl.hidden = false;
  } else {
    warnEl.textContent = '';
    warnEl.hidden = true;
  }
}

function renderTranscriptForm(s: Session, errorMessage = ''): void {
  const transcriptInput = h('textarea', {
    id: 'transcript-input',
    class: 'transcript-input',
    rows: 10,
    placeholder: 'Paste the transcript or captions here, or drop a .txt, .srt, or .vtt file…',
  }) as HTMLTextAreaElement;
  transcriptInput.value = s.draftTranscript;

  const statsEl = h('p', { class: 'transcript-stats fine', role: 'status', hidden: true });
  const warnEl = h('p', { class: 'transcript-warn fine', role: 'status', hidden: true });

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
  const keyActionBtn = h(
    'button',
    { type: 'button', class: 'link', onclick: () => openSettings() },
    currentApiKey ? 'Key & model' : 'Add TAMU key',
  ) as HTMLButtonElement;
  s.keyBadge = keyBadge;
  s.keyActionBtn = keyActionBtn;

  const clearBtn = h(
    'button',
    {
      type: 'button',
      class: 'link',
      hidden: !s.draftTranscript.trim(),
      onclick: () => {
        s.draftTranscript = '';
        transcriptInput.value = '';
        copyStatus.textContent = '';
        setError('');
        updateStats();
        transcriptInput.focus();
      },
    },
    'Clear',
  ) as HTMLButtonElement;

  const setError = (msg: string) => {
    localError.textContent = msg;
    localError.hidden = !msg;
  };
  const updateStats = () => renderTranscriptStats(s.draftTranscript, statsEl, warnEl, clearBtn);

  const loadFile = (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      setError('Choose a transcript file under 5 MB.');
      return;
    }
    void file.text().then(
      (content) => {
        s.draftTranscript = content;
        transcriptInput.value = content;
        setError('');
        updateStats();
        copyStatus.textContent = `Loaded ${file.name}.`;
      },
      () => setError('Could not read that file.'),
    );
  };

  transcriptInput.addEventListener('input', () => {
    s.draftTranscript = transcriptInput.value;
    if (!localError.hidden) setError('');
    updateStats();
  });
  transcriptInput.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    transcriptInput.classList.add('is-dragging');
  });
  transcriptInput.addEventListener('dragleave', () => transcriptInput.classList.remove('is-dragging'));
  transcriptInput.addEventListener('drop', (ev) => {
    ev.preventDefault();
    transcriptInput.classList.remove('is-dragging');
    const file = ev.dataTransfer?.files?.[0];
    if (file) loadFile(file);
  });
  notesInput.addEventListener('input', () => {
    s.draftNotes = notesInput.value;
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) loadFile(file);
    fileInput.value = '';
  });

  const pasteBtn = h(
    'button',
    {
      type: 'button',
      class: 'ghost file-btn',
      onclick: () => {
        if (!navigator.clipboard?.readText) {
          transcriptInput.focus();
          copyStatus.textContent = 'Press Paste (Cmd/Ctrl+V) in the box above.';
          return;
        }
        void navigator.clipboard.readText().then(
          (text) => {
            if (!text.trim()) {
              copyStatus.textContent = 'Your clipboard is empty.';
              return;
            }
            s.draftTranscript = text;
            transcriptInput.value = text;
            setError('');
            updateStats();
            copyStatus.textContent = 'Pasted from clipboard.';
          },
          () => {
            transcriptInput.focus();
            copyStatus.textContent = 'Clipboard access was blocked. Paste directly into the box.';
          },
        );
      },
    },
    'Paste transcript',
  );

  const shortcutLink = h(
    'a',
    { class: 'ghost file-btn bookmarklet', href: TRANSCRIPT_BOOKMARKLET, title: 'Drag to your bookmarks bar' },
    'Copy YouTube Transcript',
  );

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
        if (!currentApiKey) {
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
      h('a', { href: watchUrl(s.videoId), target: '_blank', rel: 'noopener noreferrer' }, 'Open on YouTube'),
      ', expand the description, select ',
      h('strong', {}, 'Show transcript'),
      ', and copy it here. YouTube blocks direct browser fetching and server proxies cost money, so pasting or dropping a file keeps this free.',
    ),
    h('label', { for: 'transcript-input', class: 'sr-only' }, 'Video transcript'),
    transcriptInput,
    statsEl,
    warnEl,
    h(
      'div',
      { class: 'file-row' },
      pasteBtn,
      fileInput,
      h('label', { for: 'transcript-file', class: 'ghost file-btn file-label' }, 'Upload .txt / .srt / .vtt'),
      clearBtn,
      keyBadge,
      keyActionBtn,
    ),
    h(
      'details',
      { class: 'notes-details' },
      h('summary', {}, '1-click shortcut from YouTube'),
      h(
        'p',
        { class: 'fine' },
        'Drag this button to your bookmarks bar. On any YouTube video tab, click it to open and copy the timestamped transcript, then click ',
        h('strong', {}, 'Paste transcript'),
        ' here.',
      ),
      h(
        'div',
        { class: 'file-row' },
        shortcutLink,
        h(
          'button',
          {
            type: 'button',
            class: 'link',
            onclick: () => {
              void copyText(TRANSCRIPT_BOOKMARKLET).then((ok) => {
                copyStatus.textContent = ok ? 'Shortcut code copied.' : 'Drag the button to your bookmarks bar.';
              });
            },
          },
          'Copy shortcut code',
        ),
      ),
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
      h('button', { type: 'button', class: 'link', onclick: () => openDemo() }, 'Try the sample'),
    ),
    copyStatus,
    manualPrompt,
  );

  updateStats();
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
  const apiKey = currentApiKey;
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
    const createdAt = Date.now();
    store.saveResult({ videoId: s.videoId, model, createdAt, explainer });
    if (session === s) {
      show(s, explainer, `Made with ${model} in ${Math.round((Date.now() - started) / 1000)}s.`, model, createdAt);
    }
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
          h('button', { type: 'button', class: 'ghost', onclick: () => openDemo() }, 'See the sample'),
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
  const momentsEl = h('div', { class: 'moments-host' });
  const tabsEl = h('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Views' });
  const toolsEl = h('div', { class: 'result-tools', hidden: true });
  const pane = h('div', { class: 'pane', id: 'view-panel', role: 'tabpanel' });
  app.replaceChildren(
    h(
      'div',
      { class: 'layout' },
      h('aside', { class: 'left' }, h('div', { class: 'sticky' }, playerHost, timelineHost, nowEl, momentsEl)),
      h('section', { class: 'right' }, tabsEl, toolsEl, pane),
    ),
  );
  session = {
    videoId,
    explainer: null,
    model: '',
    createdAt: 0,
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
    toolsEl,
    searchInput: null,
    searchQuery: '',
    exportMenu: null,
    exportStatus: null,
    nowEl,
    momentsEl,
    moments: store.getMoments(videoId),
    editingMomentId: null,
    timelineHost,
    isDemo,
    draftTranscript: '',
    draftNotes: '',
    keyBadge: null,
    keyActionBtn: null,
  };
  return session;
}

function appShareUrl(videoId: string, seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const base = `${location.origin}${location.pathname}?v=${videoId}`;
  return safe > 0 ? `${base}&t=${safe}` : base;
}

function flashStatus(el: HTMLElement | null, message: string): void {
  if (!el) return;
  el.textContent = message;
  el.hidden = !message;
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function mountTimeline(s: Session): void {
  if (!s.explainer) return;
  const t = s.player.currentTime();
  const timeline = renderTimeline(s.explainer, (sec) => s.player.seek(sec), s.moments);
  s.setTime = timeline.setTime;
  s.setTime(t);
  s.timelineHost.replaceChildren(timeline.el);
}

function renderMomentsCard(s: Session): void {
  if (!s.explainer) {
    s.momentsEl.replaceChildren();
    return;
  }
  if (!s.moments.length) {
    s.momentsEl.replaceChildren();
    return;
  }
  const seek = (t: number) => s.player.seek(t);
  s.momentsEl.replaceChildren(
    h(
      'div',
      { class: 'moments-card' },
      h(
        'div',
        { class: 'moments-head' },
        h('span', { class: 'label' }, `Saved moments (${s.moments.length})`),
      ),
      h(
        'ul',
        { class: 'moments-list' },
        ...s.moments.map((m) => {
          if (s.editingMomentId === m.id) {
            const input = h('input', {
              type: 'text',
              class: 'moment-input',
              maxlength: 400,
              value: m.note,
              placeholder: 'Add a short note…',
              'aria-label': `Note for ${formatTimestamp(m.time)}`,
            }) as HTMLInputElement;
            const commit = () => {
              s.moments = store.updateMoment(s.videoId, m.id, input.value);
              s.editingMomentId = null;
              mountTimeline(s);
              renderMomentsCard(s);
              if (s.searchQuery) renderSearchView(s);
            };
            input.addEventListener('keydown', (ev) => {
              if (ev.key === 'Enter') {
                ev.preventDefault();
                commit();
              } else if (ev.key === 'Escape') {
                ev.preventDefault();
                s.editingMomentId = null;
                renderMomentsCard(s);
              }
            });
            window.setTimeout(() => input.focus(), 0);
            return h(
              'li',
              { class: 'moment-item editing' },
              timeButton(m.time, seek),
              input,
              h('div', { class: 'moment-actions' }, h('button', { type: 'button', class: 'link', onclick: commit }, 'Save')),
            );
          }
          return h(
            'li',
            { class: 'moment-item' },
            timeButton(m.time, seek),
            h('span', { class: 'moment-note' }, m.note || 'Saved moment'),
            h(
              'div',
              { class: 'moment-actions' },
              h(
                'button',
                {
                  type: 'button',
                  class: 'link',
                  onclick: () => {
                    s.editingMomentId = m.id;
                    renderMomentsCard(s);
                  },
                },
                'Edit',
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'link danger-link',
                  'aria-label': `Delete moment at ${formatTimestamp(m.time)}`,
                  onclick: () => {
                    s.moments = store.removeMoment(s.videoId, m.id);
                    mountTimeline(s);
                    renderMomentsCard(s);
                    if (s.searchQuery) renderSearchView(s);
                  },
                },
                'Delete',
              ),
            ),
          );
        }),
      ),
    ),
  );
}

function saveCurrentMoment(s: Session): void {
  const playerTime = Math.floor(s.player.currentTime());
  const time = playerTime > 0
    ? playerTime
    : s.activeChapter >= 0 && s.explainer?.chapters[s.activeChapter]
      ? s.explainer.chapters[s.activeChapter].start
      : 0;
  s.moments = store.addMoment(s.videoId, time, '');
  const newest = s.moments.filter((m) => m.time === time && !m.note).at(-1);
  s.editingMomentId = newest?.id ?? null;
  mountTimeline(s);
  renderMomentsCard(s);
  flashStatus(s.exportStatus, `Saved moment at ${formatTimestamp(time)}.`);
}

function renderNowBox(s: Session, index: number): void {
  const chapter = s.explainer?.chapters[index];
  const currentSec = Math.floor(s.player.currentTime());
  const linkSec = currentSec > 0 ? currentSec : chapter?.start ?? 0;

  const actions = h(
    'div',
    { class: 'now-actions' },
    h(
      'button',
      {
        type: 'button',
        class: 'link',
        onclick: () => saveCurrentMoment(s),
      },
      'Save moment',
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'link',
        onclick: () => {
          const share = appShareUrl(s.videoId, linkSec);
          void copyText(share).then((ok) => {
            flashStatus(s.exportStatus, ok ? `Copied link to ${formatTimestamp(linkSec)}.` : share);
          });
        },
      },
      'Copy time link',
    ),
  );

  s.nowEl.replaceChildren(
    h(
      'div',
      { class: 'now-inner' },
      chapter
        ? h(
            'div',
            {},
            h('span', { class: 'label' }, `Playing now, ${formatTimestamp(chapter.start)}`),
            h('strong', {}, chapter.title),
            h('p', {}, chapter.takeaway),
          )
        : h('p', { class: 'fine' }, 'Press play, or click any time stamp to jump there.'),
      actions,
    ),
  );
}

function clearSearch(s: Session): void {
  s.searchQuery = '';
  if (s.searchInput) s.searchInput.value = '';
  showTab(s.tab);
}

function renderSearchView(s: Session): void {
  if (!s.explainer) return;
  const hits = searchExplainer(s.explainer, s.searchQuery, s.moments);
  s.pane.replaceChildren(
    renderSearchResults(hits, s.searchQuery, (t) => s.player.seek(t), showTab, () => clearSearch(s)),
  );
}

function buildResultTools(s: Session): HTMLElement {
  const searchInput = h('input', {
    type: 'search',
    class: 'search-input',
    placeholder: 'Search this video… (press /)',
    'aria-label': 'Search summary, chapters, ideas, claims, and saved moments',
    value: s.searchQuery,
    oninput: () => {
      s.searchQuery = searchInput.value;
      if (s.searchQuery.trim()) renderSearchView(s);
      else showTab(s.tab);
    },
  }) as HTMLInputElement;
  s.searchInput = searchInput;

  const exportStatus = h('span', { class: 'export-status fine', role: 'status', hidden: true });
  s.exportStatus = exportStatus;

  const getOpts = () => ({ model: s.model, createdAt: s.createdAt, moments: s.moments });

  const exportMenu = h('details', { class: 'export-menu' }) as HTMLDetailsElement;
  const menuAction = (label: string, fn: () => void) =>
    h(
      'button',
      {
        type: 'button',
        class: 'export-item',
        onclick: () => {
          exportMenu.open = false;
          fn();
        },
      },
      label,
    );

  exportMenu.append(
    h('summary', { class: 'ghost export-trigger' }, 'Export'),
    h(
      'div',
      { class: 'export-panel', role: 'menu' },
      menuAction('Copy Markdown', () => {
        if (!s.explainer) return;
        const md = formatMarkdown(s.explainer, s.videoId, getOpts());
        void copyText(md).then((ok) => flashStatus(exportStatus, ok ? 'Copied Markdown notes.' : 'Copy blocked by browser.'));
      }),
      menuAction('Copy YouTube chapters', () => {
        if (!s.explainer) return;
        const text = formatYouTubeChapters(s.explainer);
        if (!text) {
          flashStatus(exportStatus, 'No chapters to copy.');
          return;
        }
        void copyText(text).then((ok) => flashStatus(exportStatus, ok ? 'Copied chapter list.' : 'Copy blocked by browser.'));
      }),
      menuAction('Download .md', () => {
        if (!s.explainer) return;
        const md = formatMarkdown(s.explainer, s.videoId, getOpts());
        downloadText(safeFilename(s.explainer.title, s.videoId, 'md'), md, 'text/markdown;charset=utf-8');
        flashStatus(exportStatus, 'Downloaded Markdown.');
      }),
      menuAction('Download .txt', () => {
        if (!s.explainer) return;
        const txt = formatPlainText(s.explainer, s.videoId, getOpts());
        downloadText(safeFilename(s.explainer.title, s.videoId, 'txt'), txt, 'text/plain;charset=utf-8');
        flashStatus(exportStatus, 'Downloaded plain text.');
      }),
      menuAction('Download .json', () => {
        if (!s.explainer) return;
        const json = formatJsonExport(s.explainer, s.videoId, getOpts());
        downloadText(safeFilename(s.explainer.title, s.videoId, 'json'), json, 'application/json;charset=utf-8');
        flashStatus(exportStatus, 'Downloaded JSON.');
      }),
    ),
  );
  s.exportMenu = exportMenu;

  return h('div', { class: 'tools-row' }, searchInput, exportMenu, exportStatus);
}

function show(s: Session, explainer: Explainer, note: string, model = '', createdAt = Date.now()): void {
  s.explainer = explainer;
  s.model = model;
  s.createdAt = createdAt;
  s.keyBadge = null;
  s.keyActionBtn = null;
  mountTimeline(s);
  renderMomentsCard(s);
  renderNowBox(s, -1);

  const follow = h(
    'label',
    { class: 'follow' },
    h('input', {
      type: 'checkbox',
      checked: s.follow,
      onchange: (ev: Event) => (s.follow = (ev.target as HTMLInputElement).checked),
    }),
    ' Follow along',
  );
  const tabButtons = TABS.map((t, i) =>
    h(
      'button',
      {
        type: 'button',
        role: 'tab',
        id: `tab-${t.id}`,
        'aria-controls': 'view-panel',
        class: 'tab',
        'data-tab': t.id,
        title: `Press ${i + 1}`,
        onclick: () => {
          if (s.searchQuery) {
            s.searchQuery = '';
            if (s.searchInput) s.searchInput.value = '';
          }
          showTab(t.id);
        },
        onkeydown: (ev: Event) => {
          const ke = ev as KeyboardEvent;
          if (ke.key !== 'ArrowRight' && ke.key !== 'ArrowLeft') return;
          ke.preventDefault();
          const nextIndex = (i + (ke.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
          showTab(TABS[nextIndex].id);
          s.tabsEl.querySelector<HTMLButtonElement>(`#tab-${TABS[nextIndex].id}`)?.focus();
        },
      },
      t.label,
    ),
  );
  s.tabsEl.replaceChildren(...tabButtons, follow);
  s.toolsEl.hidden = false;
  s.toolsEl.replaceChildren(buildResultTools(s));

  s.pane.parentElement?.querySelectorAll('.result-note').forEach((n) => n.remove());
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
  s.pane.replaceChildren();
  s.pane.after(footer);
  showTab(s.tab);
  startTicker();
}

function syncActiveChapter(s: Session, index: number): void {
  s.activeChapter = index;
  renderNowBox(s, index);
  document.querySelectorAll('[data-chapter]').forEach((el) => el.classList.toggle('active', Number((el as HTMLElement).dataset.chapter) === index));
  document.querySelectorAll('.timeline .seg').forEach((el, i) => el.classList.toggle('active', i === index));
}

function showTab(tab: TabId | string): void {
  const s = session;
  if (!s?.explainer) return;
  const [id, arg] = String(tab).split(':');
  const tabId = (TABS.find((t) => t.id === id)?.id ?? 'overview') as TabId;
  s.tab = tabId;
  s.pane.setAttribute('aria-labelledby', `tab-${tabId}`);
  s.tabsEl.querySelectorAll<HTMLButtonElement>('.tab').forEach((b) => {
    const selected = b.dataset.tab === tabId;
    b.setAttribute('aria-selected', String(selected));
    b.tabIndex = selected ? 0 : -1;
  });
  const seek = (t: number) => s.player.seek(t);
  const e = s.explainer;
  let view: HTMLElement;
  if (tabId === 'storyboard') {
    view = renderStoryboard(e, seek, (sec, button) => {
      const share = appShareUrl(s.videoId, sec);
      void copyText(share).then((ok) => {
        if (!ok) {
          flashStatus(s.exportStatus, share);
          return;
        }
        button.textContent = 'Copied';
        flashStatus(s.exportStatus, `Copied link to ${formatTimestamp(sec)}.`);
        window.setTimeout(() => {
          button.textContent = 'Copy link';
        }, 1500);
      });
    });
  } else if (tabId === 'map') {
    view = renderMap(e, seek, (s.pane.clientWidth || 800) - 2);
  } else if (tabId === 'claims') {
    view = renderClaims(e, seek);
  } else {
    view = renderOverview(e, seek, showTab);
  }
  s.pane.replaceChildren(view);
  syncActiveChapter(s, chapterAt(e.chapters, s.player.currentTime()));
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
    syncActiveChapter(s, index);
    if (s.follow && s.tab === 'storyboard' && !s.searchQuery && t > 0) {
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
  refreshConnectionUi();

  settings.addEventListener('click', (ev) => {
    if (ev.target === settings) settings.close('cancel');
  });

  syncAuthBtn.addEventListener('click', () => {
    void (async () => {
      syncAuthBtn.disabled = true;
      try {
        const cloud = await loadCloud();
        if (accountState === 'signed-in' || (accountState === 'error' && accountEmail)) {
          await cloud.signOutAccount();
          keyStatus.textContent = 'Signed out.';
        } else {
          const message = await cloud.signInWithGoogle();
          if (message) keyStatus.textContent = message;
        }
      } catch (err) {
        keyStatus.textContent = err instanceof Error ? err.message : 'Google Sign-In failed.';
      } finally {
        syncAuthBtn.disabled = false;
      }
    })();
  });

  document.getElementById('check-key')?.addEventListener('click', () => void checkKey());
  forgetKeyBtn.addEventListener('click', () => {
    void (async () => {
      try {
        if (accountStore) await accountStore.remove();
        currentApiKey = '';
        savedInAccount = false;
        clearLegacyKey();
        store.setModel('');
        keyInput.value = '';
        fillModels([], '');
        keyStatus.textContent = accountStore ? 'Key removed from your Google account.' : 'Key cleared from this tab.';
        refreshConnectionUi();
      } catch (err) {
        keyStatus.textContent = err instanceof Error ? err.message : 'Could not remove the saved key.';
      }
    })();
  });

  settings.addEventListener('submit', (ev) => {
    const submitter = (ev as SubmitEvent).submitter;
    if (submitter?.id !== 'save-key') return;
    ev.preventDefault();
    void saveSettings();
  });
  settings.addEventListener('cancel', () => {
    settings.returnValue = 'cancel';
  });
}

async function saveSettings(): Promise<void> {
  const trimmed = keyInput.value.trim();
  if (trimmed && /\s/.test(trimmed)) {
    keyStatus.textContent = 'Enter your TAMU API key without spaces.';
    return;
  }
  if (trimmed) {
    if (accountStore) {
      saveKeyBtn.disabled = true;
      keyStatus.textContent = 'Saving to your Google account…';
      try {
        await accountStore.save(trimmed);
        currentApiKey = trimmed;
        savedInAccount = true;
        clearLegacyKey();
      } catch (err) {
        keyStatus.textContent = err instanceof Error ? err.message : 'Could not save the key to your Google account.';
        saveKeyBtn.disabled = false;
        return;
      } finally {
        saveKeyBtn.disabled = false;
      }
    } else {
      currentApiKey = trimmed;
      savedInAccount = false;
    }
  }
  store.setModel(modelSelect.value);
  refreshConnectionUi();
  settings.close();
}

function openSettings(): void {
  keyInput.value = currentApiKey;
  keyStatus.textContent = '';
  fillModels(
    [...modelSelect.options]
      .filter((o) => o.value && !o.dataset.fallback)
      .map((o) => ({ id: o.value, label: o.textContent ?? o.value })),
    store.getModel(),
  );
  refreshConnectionUi();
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
  const previousChoice = modelSelect.value || store.getModel();
  if (!quiet) keyStatus.textContent = 'Checking…';
  try {
    const models = await listModels(key);
    fillModels(models, previousChoice);
    const active = previousChoice && models.some((m) => m.id === previousChoice)
      ? previousChoice
      : selectPreferredModel(models.map((m) => m.id));
    keyStatus.textContent = models.length ? `Key works. Using ${active}.` : 'TAMU returned no chat models for this account.';
  } catch (err) {
    keyStatus.textContent = err instanceof Error ? err.message : 'Could not check the key.';
  }
}

function fillModels(models: ModelOption[], preferred = store.getModel()): void {
  const hasPreferred = Boolean(preferred) && models.some((m) => m.id === preferred);
  const options: HTMLOptionElement[] = [
    h('option', { value: '', selected: !preferred }, 'Auto (Opus 5.6 or 5.5)'),
  ];
  if (preferred && !hasPreferred) {
    options.push(h('option', { value: preferred, selected: true, 'data-fallback': '1' }, `${preferred} (saved)`));
  }
  for (const m of models) {
    options.push(h('option', { value: m.id, selected: m.id === preferred }, m.label));
  }
  modelSelect.replaceChildren(...options);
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
