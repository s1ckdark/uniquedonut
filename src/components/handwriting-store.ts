// 글씨 연습 브라우저 저장소(gino-handwriting, gino-handwriting-gallery)와
// 서버 요청(/api/handwriting/check, /api/handwriting/album) 클라이언트 헬퍼.

import { DICTATION_BANK, type DictationTier } from "@/lib/dictation";
import { normalizeTarget } from "@/lib/handwriting";
import {
  summarizeLetters,
  type CellVerdict,
  type LetterSummary,
  type PracticeRow,
} from "@/lib/handwriting-ai";
import { isGalleryId } from "@/lib/handwriting-album";

export const HANDWRITING_TIERS: Array<{ tier: DictationTier; label: string }> = [
  { tier: "words", label: "🌱 낱말" },
  { tier: "sentences", label: "🔥 짧은 문장" },
  { tier: "advanced", label: "⚡ 어려운 낱말" },
];
export const DEFAULT_WORDS = HANDWRITING_TIERS.flatMap(({ tier }) =>
  DICTATION_BANK[tier].map((entry) => entry.word),
);

export const STORAGE_KEY = "gino-handwriting";
export const GALLERY_KEY = "gino-handwriting-gallery";
export const CUSTOM_MAX = 30;
export const CLIENT_CHECK_TIMEOUT_MS = 30_000;

export interface Saved {
  words: string[]; // 직접 입력한 글씨, 최신순
  best: Record<string, number>; // 글씨별 최고 별
  bestTotal: Record<string, number>; // 글씨별 최고 총점
  last: string | null; // 마지막으로 연습한 글씨
}

const EMPTY: Saved = { words: [], best: {}, bestTotal: {}, last: null };

const listeners = new Set<() => void>();
export function subscribeStorage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  listeners.forEach((listener) => listener());
}

export function readSavedRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readGallery(): string | null {
  try {
    const id = window.localStorage.getItem(GALLERY_KEY);
    return isGalleryId(id) ? id : null;
  } catch {
    return null;
  }
}

let adoptedLink = false;
export function readAdoptedLink(): boolean {
  return adoptedLink;
}

export function writeGallery(id: string, fromLink = false): void {
  try {
    window.localStorage.setItem(GALLERY_KEY, id);
  } catch {
    // 저장 공간이 가득 차도 이번 세션에서는 쓴다
  }
  if (fromLink) adoptedLink = true;
  notify();
}

/** 주소창의 ?g=<uuid>를 이 기기 앨범 열쇠로 채택하고 파라미터를 지운다. */
export function adoptGalleryFromUrl(): void {
  const url = new URL(window.location.href);
  const g = url.searchParams.get("g");
  if (!isGalleryId(g)) return;
  writeGallery(g, true);
  url.searchParams.delete("g");
  const query = url.searchParams.toString();
  window.history.replaceState(null, "", url.pathname + (query ? `?${query}` : "") + url.hash);
}

export function ensureGallery(): string {
  const existing = readGallery();
  if (existing) return existing;
  const fresh = crypto.randomUUID();
  writeGallery(fresh);
  return fresh;
}

export function hasTouch(): boolean {
  return navigator.maxTouchPoints > 0;
}

export function parseSaved(raw: string | null): Saved {
  if (!raw) return EMPTY;
  try {
    const s = JSON.parse(raw) as Partial<Saved> | null;
    if (!s || typeof s !== "object") return EMPTY;
    const best: Record<string, number> = {};
    if (s.best && typeof s.best === "object") {
      for (const [text, stars] of Object.entries(s.best)) {
        if (stars === 1 || stars === 2 || stars === 3) best[text] = stars;
      }
    }
    const bestTotal: Record<string, number> = {};
    if (s.bestTotal && typeof s.bestTotal === "object") {
      for (const [text, score] of Object.entries(s.bestTotal)) {
        if (typeof score === "number" && Number.isFinite(score) && score >= 0 && score <= 100) {
          bestTotal[text] = score;
        }
      }
    }
    return {
      words: Array.isArray(s.words)
        ? s.words
            .filter((w): w is string => typeof w === "string" && normalizeTarget(w) !== null)
            .slice(0, CUSTOM_MAX)
        : [],
      best,
      bestTotal,
      last: typeof s.last === "string" && normalizeTarget(s.last) !== null ? s.last : null,
    };
  } catch {
    return EMPTY;
  }
}

export function writeSaved(next: Saved): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 저장 공간이 가득 차도 화면에는 보여준다
  }
  notify();
}

/** 새 최고 총점·별을 로컬 저장소에 반영하고, 이번 채점이 최고 총점인지 돌려준다. */
export function recordGradeBest(saved: Saved, text: string, total: number, stars: 1 | 2 | 3): boolean {
  const prevTotal = saved.bestTotal[text];
  const newBest = prevTotal === undefined || total > prevTotal;
  const nextBest = stars > (saved.best[text] ?? 0) ? { ...saved.best, [text]: stars } : saved.best;
  const nextBestTotal = newBest ? { ...saved.bestTotal, [text]: total } : saved.bestTotal;
  if (nextBest !== saved.best || nextBestTotal !== saved.bestTotal) {
    writeSaved({ ...saved, best: nextBest, bestTotal: nextBestTotal });
  }
  return newBest;
}

export type LetterCheckOutcome =
  | { status: "done"; summary: LetterSummary }
  | { status: "quota" }
  | { status: "failed" };

export async function requestLetterCheck(
  params: {
    text: string;
    rows: readonly PracticeRow[];
    png: string;
    written: ReadonlyArray<{ row: number; col: number }>;
  },
  controller: AbortController,
): Promise<LetterCheckOutcome> {
  const timer = setTimeout(() => controller.abort(), CLIENT_CHECK_TIMEOUT_MS);
  try {
    const res = await fetch("/api/handwriting/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: params.text, rows: params.rows, png: params.png }),
      signal: controller.signal,
    });
    if (res.ok) {
      const data = (await res.json()) as { cells?: CellVerdict[] };
      if (Array.isArray(data.cells)) {
        return { status: "done", summary: summarizeLetters(data.cells, params.written) };
      }
      return { status: "failed" };
    }
    if (res.status === 429) {
      const data = (await res.json().catch(() => ({}))) as { reason?: string };
      return { status: data.reason === "day" ? "quota" : "failed" };
    }
    return { status: "failed" };
  } catch {
    return { status: "failed" };
  } finally {
    clearTimeout(timer);
  }
}

export async function postAlbumEntry(payload: {
  text: string;
  total: number;
  letters: string | null;
  png: string | null;
}): Promise<"saved" | "not-better" | "too-large" | "failed"> {
  if (!payload.png) return "too-large";
  try {
    const gallery = ensureGallery();
    const res = await fetch("/api/handwriting/album", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gallery, ...payload }),
    });
    if (!res.ok) return "failed";
    const data = (await res.json()) as { saved?: boolean };
    return data.saved ? "saved" : "not-better";
  } catch {
    return "failed";
  }
}
