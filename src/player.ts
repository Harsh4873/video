/* Thin wrapper over the official YouTube IFrame Player API. */

interface YTPlayer {
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoData?(): { title?: string };
  destroy(): void;
}

interface YTNamespace {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId: string;
      host?: string;
      playerVars?: Record<string, number | string>;
      events?: { onReady?: () => void; onError?: (e: { data: number }) => void };
    },
  ) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YTNamespace> | null = null;

function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      apiPromise = null;
      reject(new Error('The YouTube player took too long to load.'));
    }, 15000);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer);
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      apiPromise = null;
      reject(new Error('The YouTube player could not load.'));
    };
    document.head.append(script);
  });
  return apiPromise;
}

export interface PlayerInfo {
  duration: number;
  title: string;
}

export class VideoPlayer {
  private player: YTPlayer | null = null;
  private fallbackFrame: HTMLIFrameElement | null = null;
  private videoId = '';
  private loadSeq = 0;

  constructor(private readonly host: HTMLElement) {}

  /** Mounts the player and resolves with what the player knows (duration, title). */
  async load(videoId: string, start = 0): Promise<PlayerInfo> {
    this.destroy();
    const seq = this.loadSeq;
    const safeStart = Math.max(0, Math.floor(Number.isFinite(start) ? start : 0));
    this.videoId = videoId;
    const mount = document.createElement('div');
    this.host.replaceChildren(mount);
    try {
      const YT = await loadApi();
      if (seq !== this.loadSeq) return { duration: 0, title: '' };
      return await new Promise<PlayerInfo>((resolve) => {
        const timer = window.setTimeout(() => resolve({ duration: 0, title: '' }), 10000);
        this.player = new YT.Player(mount, {
          videoId,
          playerVars: { rel: 0, modestbranding: 1, playsinline: 1, start: safeStart },
          events: {
            onReady: () => {
              window.clearTimeout(timer);
              resolve({ duration: Math.floor(this.player?.getDuration() ?? 0), title: this.player?.getVideoData?.().title ?? '' });
            },
            onError: () => {
              window.clearTimeout(timer);
              resolve({ duration: 0, title: '' });
            },
          },
        });
      });
    } catch {
      if (seq === this.loadSeq) this.mountFallback(safeStart);
      return { duration: 0, title: '' };
    }
  }

  seek(seconds: number): void {
    const safeSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
    if (this.player) {
      this.player.seekTo(safeSeconds, true);
      this.player.playVideo();
    } else if (this.fallbackFrame) {
      this.mountFallback(safeSeconds, true);
    }
  }

  currentTime(): number {
    try {
      return this.player?.getCurrentTime() ?? 0;
    } catch {
      return 0;
    }
  }

  destroy(): void {
    this.loadSeq += 1;
    try {
      this.player?.destroy();
    } catch {
      /* already gone */
    }
    this.player = null;
    this.fallbackFrame = null;
  }

  private mountFallback(start: number, autoplay = false): void {
    const safeStart = Math.max(0, Math.floor(Number.isFinite(start) ? start : 0));
    const frame = document.createElement('iframe');
    frame.src = `https://www.youtube.com/embed/${encodeURIComponent(this.videoId)}?start=${safeStart}&rel=0${autoplay ? '&autoplay=1' : ''}`;
    frame.title = 'YouTube video';
    frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
    frame.allowFullscreen = true;
    this.host.replaceChildren(frame);
    this.fallbackFrame = frame;
  }
}
