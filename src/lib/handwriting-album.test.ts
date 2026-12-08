import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALBUM_DAILY_CAP,
  ALBUM_MAX_ROWS,
  ALBUM_MIN_TOTAL,
  formatAlbumDate,
  isGalleryId,
  toPngBytes,
  validateAlbumEntry,
} from "./handwriting-album";

const UUID = "550e8400-e29b-41d4-a716-446655440000";
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("album constants match design spec", () => {
  assert.equal(ALBUM_DAILY_CAP, 300);
  assert.equal(ALBUM_MAX_ROWS, 5_000);
  assert.equal(ALBUM_MIN_TOTAL, 65);
});

test("isGalleryId: accepts UUID strings and rejects anything else", () => {
  assert.equal(isGalleryId(UUID), true);
  assert.equal(isGalleryId(UUID.toUpperCase()), true);
  assert.equal(isGalleryId("not-a-uuid"), false);
  assert.equal(isGalleryId(""), false);
  assert.equal(isGalleryId(null), false);
  assert.equal(isGalleryId(`${UUID} `), false);
});

test("validateAlbumEntry: accepts valid entries and derives stars from total", () => {
  const r3 = validateAlbumEntry({
    gallery: UUID,
    text: "  꽃씨  ",
    total: 92,
    letters: "2/2",
    png: TINY_PNG,
  });
  assert.equal(r3.ok, true);
  if (r3.ok) {
    assert.equal(r3.entry.gallery, UUID);
    assert.equal(r3.entry.text, "꽃씨");
    assert.equal(r3.entry.total, 92);
    assert.equal(r3.entry.stars, 3);
    assert.equal(r3.entry.letters, "2/2");
    assert.ok(r3.entry.pngBytes.length > 8);
  }

  // total 65 → 2 stars, letters null allowed when requireLetters is false
  const r2 = validateAlbumEntry({
    gallery: UUID,
    text: "사과",
    total: 65,
    stars: 3, // client-supplied stars ignored, derived from total
    letters: null,
    png: TINY_PNG,
  });
  assert.equal(r2.ok, true);
  if (r2.ok) {
    assert.equal(r2.entry.stars, 2);
    assert.equal(r2.entry.letters, null);
  }
});

test("validateAlbumEntry: enforces ALBUM_MIN_TOTAL and requireLetters option", () => {
  const base = { gallery: UUID, text: "꽃씨", total: 80, letters: "2/2", png: TINY_PNG };
  assert.equal(validateAlbumEntry({ ...base, total: 64 }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, total: 40 }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, letters: null }, { requireLetters: true }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, letters: "0/2" }, { requireLetters: true }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, letters: "1/2" }, { requireLetters: true }).ok, true);
  assert.equal(validateAlbumEntry({ ...base, letters: null }, { requireLetters: false }).ok, true);
});

test("validateAlbumEntry: rejects invalid gallery, text, total, letters, or png", () => {
  const base = { gallery: UUID, text: "꽃씨", total: 80, letters: "2/2", png: TINY_PNG };
  assert.equal(validateAlbumEntry(null).ok, false);
  assert.equal(validateAlbumEntry({ ...base, gallery: "bad" }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, text: "" }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, text: "가".repeat(13) }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, total: -1 }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, total: 101 }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, total: 80.5 }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, letters: "3/2" }).ok, false); // n > m
  assert.equal(validateAlbumEntry({ ...base, letters: "0/0" }).ok, false); // m = 0
  assert.equal(validateAlbumEntry({ ...base, letters: "bad" }).ok, false);
  assert.equal(validateAlbumEntry({ ...base, png: "data:image/png;base64,AAAA" }).ok, false);
});

test("toPngBytes: normalizes D1 BLOB shapes (number[], Uint8Array, ArrayBuffer)", () => {
  const raw = [0x89, 0x50, 0x4e, 0x47];
  assert.deepEqual(Array.from(toPngBytes(raw) ?? []), raw);
  assert.deepEqual(Array.from(toPngBytes(new Uint8Array(raw)) ?? []), raw);
  assert.deepEqual(Array.from(toPngBytes(new Uint8Array(raw).buffer) ?? []), raw);
  assert.equal(toPngBytes(null), null);
  assert.equal(toPngBytes([]), null);
});

test("formatAlbumDate: formats UTC ISO timestamps in Asia/Seoul time", () => {
  // 2026-12-08T16:30:00Z == 2026-12-09 01:30 KST
  const formatted = formatAlbumDate("2026-12-08T16:30:00Z");
  assert.ok(formatted.includes("12") && formatted.includes("9"), `got: ${formatted}`);
  assert.equal(formatAlbumDate("not-a-date"), "");
});
