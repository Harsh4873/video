import type { Explainer } from './model.ts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SavedResult {
  videoId: string;
  model: string;
  createdAt: number;
  explainer: Explainer;
}

export interface RecentEntry {
  videoId: string;
  title: string;
  model: string;
  createdAt: number;
}

const KEY = 'video.tamuApiKey';
const MODEL = 'video.tamuModel';
const RECENT = 'video.recent';
const RESULT = (id: string) => `video.result.${id}`;
const MAX_RECENT = 8;

export function createStore(storage: StorageLike | null) {
  const get = (k: string) => {
    try {
      return storage?.getItem(k) ?? null;
    } catch {
      return null;
    }
  };
  const set = (k: string, v: string) => {
    try {
      storage?.setItem(k, v);
      return true;
    } catch {
      return false;
    }
  };
  const remove = (k: string) => {
    try {
      storage?.removeItem(k);
    } catch {
      /* storage unavailable */
    }
  };

  const readRecent = (): RecentEntry[] => {
    try {
      const parsed = JSON.parse(get(RECENT) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter((r) => r && typeof r.videoId === 'string') : [];
    } catch {
      return [];
    }
  };

  return {
    getApiKey: () => get(KEY) ?? '',
    setApiKey: (key: string) => (key.trim() ? set(KEY, key.trim()) : (remove(KEY), true)),
    getModel: () => get(MODEL) ?? '',
    setModel: (model: string) => set(MODEL, model),

    getResult(videoId: string): SavedResult | null {
      try {
        const parsed = JSON.parse(get(RESULT(videoId)) ?? 'null');
        return parsed && parsed.explainer && parsed.videoId === videoId ? (parsed as SavedResult) : null;
      } catch {
        return null;
      }
    },

    saveResult(result: SavedResult): void {
      const recent = [
        { videoId: result.videoId, title: result.explainer.title, model: result.model, createdAt: result.createdAt },
        ...readRecent().filter((r) => r.videoId !== result.videoId),
      ];
      const kept = recent.slice(0, MAX_RECENT);
      for (const dropped of recent.slice(MAX_RECENT)) remove(RESULT(dropped.videoId));
      if (!set(RESULT(result.videoId), JSON.stringify(result))) {
        // Storage full: drop the oldest saved explainer and try once more.
        const oldest = kept.at(-1);
        if (oldest && oldest.videoId !== result.videoId) {
          remove(RESULT(oldest.videoId));
          kept.pop();
        }
        set(RESULT(result.videoId), JSON.stringify(result));
      }
      set(RECENT, JSON.stringify(kept));
    },

    recent: readRecent,

    forget(videoId: string): void {
      remove(RESULT(videoId));
      set(RECENT, JSON.stringify(readRecent().filter((r) => r.videoId !== videoId)));
    },
  };
}

export type Store = ReturnType<typeof createStore>;

export function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}
