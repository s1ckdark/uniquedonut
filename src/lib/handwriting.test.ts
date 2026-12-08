import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cellSizePx,
  normalizeTarget,
  scoreHandwriting,
  strokeWidthPx,
  targetError,
  type Stroke,
} from "./handwriting";

// ---- 합성 획 만들기: 모두 칸 단위 좌표다 ----

const PEN = 0.4; // 무난한 필압
const W = 0.05; // 선 굵기 (칸 단위)

/** 꺾은선의 구간마다 per 등분한 점을 찍는다. 끝점도 포함한다. */
function along(pts: Array<[number, number]>, p = PEN, per = 12): Stroke {
  const out: Stroke = [];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    for (let k = 0; k < per; k++) {
      const t = k / per;
      out.push({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, p, w: W });
    }
  }
  const [x, y] = pts[pts.length - 1];
  out.push({ x, y, p, w: W });
  return out;
}

const line = (x0: number, y0: number, x1: number, y1: number, p = PEN, n = 20): Stroke =>
  along([[x0, y0], [x1, y1]], p, n);

/** 칸 (col,row) 안에 네모를 한 획으로 그린다 — 닫힌 고리라 방향이 없는 획이다. */
const box = (col: number, row: number, inset = 0.2, dx = 0, dy = 0): Stroke =>
  along([
    [col + inset + dx, row + inset + dy],
    [col + 1 - inset + dx, row + inset + dy],
    [col + 1 - inset + dx, row + 1 - inset + dy],
    [col + inset + dx, row + 1 - inset + dy],
    [col + inset + dx, row + inset + dy],
  ]);

/** 결과가 있어야 하는 자리에서 null을 실패로 바꾼다. */
function must<T>(value: T | null): T {
  assert.ok(value, "expected a result");
  return value;
}

const score = (strokes: Stroke[], cols = 1, pen = true) =>
  scoreHandwriting(strokes, cols, pen);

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

test("placement: a centred glyph that fills the cell scores 100", () => {
  const r = must(score([box(0, 1)]));
  assert.equal(r.criteria.placement, 100);
  assert.deepEqual(
    r.cells.map((c) => [c.col, c.row]),
    [[0, 1]],
  );
});

test("placement: ink off centre scores lower and says center", () => {
  const r = must(score([box(0, 1, 0.25, 0.2, 0)]));
  assert.ok(r.criteria.placement < 80, String(r.criteria.placement));
  assert.equal(r.cells[0].reason, "center");
});

test("placement: tiny ink says small, a full-width line says big", () => {
  const small = must(score([box(0, 1, 0.4)]));
  assert.equal(small.cells[0].reason, "small");
  assert.ok(small.criteria.placement < 95);

  const big = must(score([line(0.05, 1.5, 0.95, 1.5)]));
  assert.equal(big.cells[0].reason, "big");
  assert.ok(big.criteria.placement < 95);
});

test("placement: every written cell is scored, in row-then-column order", () => {
  const r = must(score([line(0.5, 1.5, 1.5, 1.5)], 2));
  assert.deepEqual(
    r.cells.map((c) => c.col),
    [0, 1],
  );
  assert.ok(r.cells.every((c) => c.placement < 75));

  const rows = must(score([box(0, 2), box(0, 1)]));
  assert.deepEqual(
    rows.cells.map((c) => c.row),
    [1, 2],
  );
});

test("scoreHandwriting: null when nothing is written in the practice rows", () => {
  assert.equal(score([line(0.2, 0.5, 0.8, 0.5)]), null); // 본보기 줄
  assert.equal(score([{ x: 0.5, y: 1.5, p: PEN, w: W }]), null); // 점 하나
  assert.equal(score([line(0.2, 3.5, 0.8, 3.5)]), null); // 시트 아래
  assert.equal(score([]), null);
});
