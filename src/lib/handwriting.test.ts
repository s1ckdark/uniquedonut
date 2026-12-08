import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cellSizePx,
  normalizeTarget,
  strokeWidthPx,
  targetError,
} from "./handwriting";

test("normalizeTarget: trims, collapses whitespace and gives every space its own cell", () => {
  const t = normalizeTarget("  나는   학교에 간다 ");
  assert.deepEqual(t?.cells, ["나", "는", " ", "학", "교", "에", " ", "간", "다"]);
  assert.equal(t?.text, "나는 학교에 간다");
});

test("normalizeTarget: rejects empty and past-12 input, counts an emoji as one cell", () => {
  assert.equal(normalizeTarget("   "), null);
  assert.equal(normalizeTarget("가나다라마바사아자차카타파"), null);
  assert.equal(normalizeTarget("가나다라마바사아자차카타")?.cells.length, 12);
  assert.equal(normalizeTarget("😀하")?.cells.length, 2);
});

test("targetError: says why a text cannot be practised", () => {
  assert.equal(targetError("꽃씨"), null);
  assert.match(targetError("  ") ?? "", /적어주세요/);
  assert.match(targetError("가나다라마바사아자차카타파") ?? "", /12칸까지/);
});

test("cellSizePx: fits the width and clamps at both ends", () => {
  assert.equal(cellSizePx(2, 800), 88);
  assert.equal(cellSizePx(12, 768), 64);
  assert.equal(cellSizePx(12, 400), 52);
});

test("strokeWidthPx: pressure 0 → 1.5 px, pressure 1 → 9 px", () => {
  assert.equal(strokeWidthPx(0), 1.5);
  assert.equal(strokeWidthPx(0.5), 5.25);
  assert.equal(strokeWidthPx(1), 9);
});
