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
  videoType?: string;
  chapterCount?: number;
}

export interface SavedMoment {
  id: string;
  time: number;
  note: string;
  createdAt: number;
}

const MODEL = 'video.tamuModel';
const RECENT = 'video.recent';
const RESULT = (id: string) => `video.result.${id}`;
const MOMENTS = (id: string) => `video.moments.${id}`;
const MAX_RECENT = 8;
const MAX_MOMENTS = 50;
const MAX_NOTE_CHARS = 400;

function isValidExplainer(value: unknown): value is Explainer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const e = value as Partial<Explainer>;
  return (
    Array.isArray(e.chapters)
    && Array.isArray(e.concepts)
    && Array.isArray(e.relations)
    && Array.isArray(e.claims)
    && Array.isArray(e.keyTakeaways)
  );
}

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

  const readMoments = (videoId: string): SavedMoment[] => {
    try {
      const parsed = JSON.parse(get(MOMENTS(videoId)) ?? '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((m): m is SavedMoment => (
          Boolean(m)
          && typeof m.id === 'string'
          && typeof m.time === 'number'
          && Number.isFinite(m.time)
          && m.time >= 0
          && typeof m.note === 'string'
        ))
        .map((m) => ({
          id: m.id,
          time: Math.floor(m.time),
          note: m.note.slice(0, MAX_NOTE_CHARS),
          createdAt: typeof m.createdAt === 'number' && Number.isFinite(m.createdAt) ? m.createdAt : 0,
        }))
        .sort((a, b) => a.time - b.time || a.createdAt - b.createdAt)
        .slice(0, MAX_MOMENTS);
    } catch {
      return [];
    }
  };

  const writeMoments = (videoId: string, moments: SavedMoment[]): SavedMoment[] => {
    const sorted = [...moments]
      .sort((a, b) => a.time - b.time || a.createdAt - b.createdAt)
      .slice(0, MAX_MOMENTS);
    if (!sorted.length) remove(MOMENTS(videoId));
    else set(MOMENTS(videoId), JSON.stringify(sorted));
    return sorted;
  };

  return {
    getModel: () => get(MODEL) ?? '',
    setModel: (model: string) => set(MODEL, model),

    getResult(videoId: string): SavedResult | null {
      try {
        const parsed = JSON.parse(get(RESULT(videoId)) ?? 'null');
        return parsed && parsed.videoId === videoId && isValidExplainer(parsed.explainer)
          ? (parsed as SavedResult)
          : null;
      } catch {
        return null;
      }
    },

    saveResult(result: SavedResult): boolean {
      const existing = readRecent();
      const entry: RecentEntry = {
        videoId: result.videoId,
        title: result.explainer.title,
        model: result.model,
        createdAt: result.createdAt,
        videoType: result.explainer.videoType,
        chapterCount: result.explainer.chapters.length,
      };
      const recent = [entry, ...existing.filter((r) => r.videoId !== result.videoId)];
      const kept = recent.slice(0, MAX_RECENT);
      for (const dropped of recent.slice(MAX_RECENT)) remove(RESULT(dropped.videoId));
      const payload = JSON.stringify(result);
      let saved = set(RESULT(result.videoId), payload);
      if (!saved) {
        // Storage full: drop the oldest saved explainer and try once more.
        const oldest = kept.at(-1);
        if (oldest && oldest.videoId !== result.videoId) {
          remove(RESULT(oldest.videoId));
          kept.pop();
        }
        saved = set(RESULT(result.videoId), payload);
      }
      if (!saved) {
        const withoutFailed = kept.filter((r) => r.videoId !== result.videoId);
        set(RECENT, JSON.stringify(withoutFailed));
        return false;
      }
      set(RECENT, JSON.stringify(kept));
      return true;
    },

    recent: readRecent,

    /** Removes the cached explainer while keeping the viewer's saved moments. */
    forget(videoId: string): void {
      remove(RESULT(videoId));
      set(RECENT, JSON.stringify(readRecent().filter((r) => r.videoId !== videoId)));
    },

    /** Removes both the cached explainer and saved moments for a video. */
    removeVideo(videoId: string): void {
      remove(RESULT(videoId));
      remove(MOMENTS(videoId));
      set(RECENT, JSON.stringify(readRecent().filter((r) => r.videoId !== videoId)));
    },

    clearAllResults(): void {
      for (const entry of readRecent()) {
        remove(RESULT(entry.videoId));
      }
      remove(RECENT);
    },

    getMoments: readMoments,

    addMoment(videoId: string, time: number, note = '', createdAt = Date.now()): SavedMoment[] {
      const safeTime = Math.max(0, Math.floor(Number.isFinite(time) ? time : 0));
      const cleanNote = note.trim().slice(0, MAX_NOTE_CHARS);
      const existing = readMoments(videoId);
      const id = `m-${createdAt.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      return writeMoments(videoId, [...existing, { id, time: safeTime, note: cleanNote, createdAt }]);
    },

    updateMoment(videoId: string, id: string, note: string): SavedMoment[] {
      const cleanNote = note.trim().slice(0, MAX_NOTE_CHARS);
      return writeMoments(
        videoId,
        readMoments(videoId).map((m) => (m.id === id ? { ...m, note: cleanNote } : m)),
      );
    },

    removeMoment(videoId: string, id: string): SavedMoment[] {
      return writeMoments(
        videoId,
        readMoments(videoId).filter((m) => m.id !== id),
      );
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
