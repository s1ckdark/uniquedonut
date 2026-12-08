// 글씨 앨범: 갤러리 열쇠·저장 항목 검증, D1 BLOB 정규화, 서울 시각 표기.
// Pure module — no DOM, no React.

import { PRACTICE_ROWS, TARGET_MAX, normalizeTarget, starsFor } from "./handwriting";
import { PNG_MAX_CHARS, pngDataUrlToBytes } from "./handwriting-ai";

export const ALBUM_DAILY_CAP = 300;
export const ALBUM_MAX_ROWS = 5_000;
export const ALBUM_MIN_TOTAL = 65;
export const ALBUM_IP_LIMIT = 30;
export const ALBUM_IP_WINDOW_MS = 60 * 60_000;
export const ALBUM_LIST_LIMIT = 200;

export const HANDWRITING_ALBUM_SQL = `CREATE TABLE IF NOT EXISTS handwriting_album (
  gallery TEXT NOT NULL,
  text TEXT NOT NULL,
  total INTEGER NOT NULL,
  stars INTEGER NOT NULL,
  letters TEXT,
  png BLOB NOT NULL,
  updated TEXT NOT NULL,
  PRIMARY KEY (gallery, text)
)`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LETTERS_RE = /^(\d+)\/(\d+)$/;
const MAX_CELLS = TARGET_MAX * PRACTICE_ROWS.length;

export interface ValidatedAlbumEntry {
  gallery: string;
  text: string;
  total: number;
  stars: 1 | 2 | 3;
  letters: string | null;
  pngBytes: Uint8Array;
}

export type AlbumValidation =
  | { ok: true; entry: ValidatedAlbumEntry }
  | { ok: false; error: string };

export function isGalleryId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function parseLetters(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const match = value.match(LETTERS_RE);
  if (!match) return { ok: false };
  const n = Number(match[1]);
  const m = Number(match[2]);
  if (String(n) !== match[1] || String(m) !== match[2]) return { ok: false };
  if (m < 1 || m > MAX_CELLS || n < 0 || n > m) return { ok: false };
  return { ok: true, value: `${n}/${m}` };
}

export function validateAlbumEntry(
  body: unknown,
  opts: { requireLetters?: boolean } = {},
): AlbumValidation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "invalid body" };
  }
  const b = body as Record<string, unknown>;
  if (!isGalleryId(b.gallery)) {
    return { ok: false, error: "invalid gallery" };
  }
  const target = typeof b.text === "string" ? normalizeTarget(b.text) : null;
  if (!target) {
    return { ok: false, error: "invalid text" };
  }
  if (
    typeof b.total !== "number" ||
    !Number.isInteger(b.total) ||
    b.total < ALBUM_MIN_TOTAL ||
    b.total > 100
  ) {
    return { ok: false, error: "invalid total" };
  }
  const letters = parseLetters(b.letters);
  if (!letters.ok) {
    return { ok: false, error: "invalid letters" };
  }
  // AI 글자 확인이 켜져 있으면 검증되지 않았거나 전부 틀린 글씨는 앨범에 들어오지 못한다
  if (opts.requireLetters && (letters.value === null || letters.value.startsWith("0/"))) {
    return { ok: false, error: "letters required" };
  }
  const pngBytes = pngDataUrlToBytes(b.png, PNG_MAX_CHARS);
  if (!pngBytes) {
    return { ok: false, error: "invalid png" };
  }
  return {
    ok: true,
    entry: {
      gallery: b.gallery,
      text: target.text,
      total: b.total,
      stars: starsFor(b.total),
      letters: letters.value,
      pngBytes,
    },
  };
}

/** D1에서 꺼낸 BLOB은 런타임에 따라 number[] / Uint8Array / ArrayBuffer로 온다. */
export function toPngBytes(blob: unknown): Uint8Array | null {
  if (blob instanceof Uint8Array) return blob.length > 0 ? new Uint8Array(blob) : null;
  if (blob instanceof ArrayBuffer) {
    return blob.byteLength > 0 ? new Uint8Array(blob.slice(0)) : null;
  }
  if (Array.isArray(blob) && blob.length > 0) {
    return new Uint8Array(blob as number[]);
  }
  return null;
}

const SEOUL_DATE = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

export function formatAlbumDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return SEOUL_DATE.format(date);
}
