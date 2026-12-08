import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FRAME_COLORS,
  PRAISE,
  TIPS,
  cellSizePx,
  frameColor,
  normalizeTarget,
  scoreHandwriting,
  shouldAcceptPointer,
  starsFor,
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

/** 가로선 위에 사인파 물결 — 양 끝은 (0.2,1.5)·(0.8,1.5). */
const wavy = (amp: number): Stroke => {
  const out: Stroke = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    out.push({ x: 0.2 + 0.6 * t, y: 1.5 + amp * Math.sin(t * Math.PI * 6), p: PEN, w: W });
  }
  return out;
};

/** 양 끝은 (0.2,1.5)·(0.8,1.5), 가운데가 sag만 아래로 휜 활. */
const bowed = (sag: number): Stroke => {
  const out: Stroke = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    out.push({ x: 0.2 + 0.6 * t, y: 1.5 + sag * 4 * t * (1 - t), p: PEN, w: W });
  }
  return out;
};

/** 칸 (0,1) 가운데의 위쪽 반원. */
const arc = (): Stroke => {
  const out: Stroke = [];
  for (let i = 0; i <= 40; i++) {
    const a = Math.PI - (Math.PI * i) / 40;
    out.push({ x: 0.5 + 0.3 * Math.cos(a), y: 1.5 - 0.3 * Math.sin(a), p: PEN, w: W });
  }
  return out;
};

/** 가로선 40점. 필압은 점 번호로 정한다. */
const pressures = (p: (i: number) => number): Stroke => {
  const out: Stroke = [];
  for (let i = 0; i < 40; i++) out.push({ x: 0.2 + (0.6 * i) / 39, y: 1.5, p: p(i), w: W });
  return out;
};

/** 결과가 있어야 하는 자리에서 null을 실패로 바꾼다. */
function must<T>(value: T | null): T {
  assert.ok(value, "expected a result");
  return value;
}

const score = (strokes: Stroke[], cols = 1, pen = true) =>
  scoreHandwriting(strokes, cols, pen);

const tipOf = (s: Stroke): string => must(score([s])).tip;

/** 채점 결과에서 null이 아닌 기준 점수를 꺼낸다. */
function mustScore(
  strokes: Stroke[],
  key: "levelness" | "straightness" | "thickness",
  cols = 1,
  pen = true,
): number {
  const value = must(score(strokes, cols, pen)).criteria[key];
  assert.ok(value !== null, `${key} should be scored`);
  return value;
}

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
  assert.equal(score([[{ x: 0.5, y: 1.5, p: PEN, w: W }]]), null); // 점 하나
  assert.equal(score([line(0.2, 3.5, 0.8, 3.5)]), null); // 시트 아래
  assert.equal(score([]), null);
});

test("levelness and straightness: a level line and a plumb line score 100", () => {
  assert.equal(mustScore([line(0.2, 1.5, 0.8, 1.5)], "levelness"), 100);
  assert.equal(mustScore([line(0.2, 1.5, 0.8, 1.5)], "straightness"), 100);
  assert.equal(mustScore([line(0.5, 1.2, 0.5, 1.8)], "levelness"), 100);
});

test("levelness: a 20° tilt scores at the floor, a diagonal is not judged", () => {
  assert.ok(mustScore([line(0.2, 1.3, 0.7636, 1.5054)], "levelness") <= 25);
  assert.equal(must(score([line(0.3, 1.3, 0.7, 1.7)])).criteria.levelness, null);
  assert.equal(mustScore([line(0.3, 1.3, 0.7, 1.7)], "straightness"), 100);
});

test("levelness: letters sitting at different heights lower the baseline score", () => {
  assert.ok(mustScore([box(0, 1, 0.35), box(1, 1, 0.35, 0, 0.3)], "levelness", 2) <= 25);
  assert.equal(mustScore([box(0, 1, 0.35), box(1, 1, 0.35)], "levelness", 2), 100);
});

test("levelness: tilt and baseline are mixed 0.7 / 0.3", () => {
  const mixed = mustScore([line(0.2, 1.5, 0.8, 1.5), box(1, 1, 0.3, 0, 0.2)], "levelness", 2);
  const baselineOnly = mustScore([box(0, 1, 0.3), box(1, 1, 0.3, 0, 0.2)], "levelness", 2);
  assert.ok(mixed > baselineOnly && mixed < 100);
});

test("levelness: tilt-only and baseline-only scores are whole numbers", () => {
  const tilted = line(0.2, 1.6, 0.8, 1.6 - 0.6 * Math.tan((10 * Math.PI) / 180));
  assert.equal(mustScore([tilted], "levelness"), 53);
  assert.equal(mustScore([box(0, 1, 0.35), box(1, 1, 0.35, 0, 0.2)], "levelness", 2), 56);
});

test("straightness: wobbly or bowed lines score low, an arc is not judged", () => {
  assert.ok(mustScore([wavy(0.02)], "straightness") >= 95);
  assert.ok(mustScore([wavy(0.06)], "straightness") < 70);
  assert.ok(mustScore([bowed(0.15)], "straightness") < 70);
  assert.equal(must(score([arc()])).criteria.straightness, null);
  assert.equal(must(score([arc()])).criteria.levelness, null);

  // ㄱ자 획 한 획(세로→가로)은 시선에서 벌어져 있어 곧은 획이 아니다
  const corner = must(score([along([[0.2, 1.2], [0.2, 1.5], [0.8, 1.5]])]));
  assert.equal(corner.criteria.straightness, null);
  assert.equal(corner.criteria.levelness, null);
});

test("thickness: even pen pressure scores 100, a mouse gets null", () => {
  assert.equal(mustScore([line(0.2, 1.5, 0.8, 1.5)], "thickness"), 100);
  assert.equal(must(score([line(0.2, 1.5, 0.8, 1.5)], 1, false)).criteria.thickness, null);
});

test("thickness: faint, heavy, uneven and broken pressure each name their reason", () => {
  assert.equal(tipOf(line(0.2, 1.5, 0.8, 1.5, 0.02)), TIPS["thickness-light"]);
  assert.equal(tipOf(line(0.2, 1.5, 0.8, 1.5, 0.9)), TIPS["thickness-heavy"]);
  assert.equal(tipOf(pressures((i) => (i % 2 === 0 ? 0.1 : 0.8))), TIPS["thickness-uneven"]);
  assert.equal(tipOf(pressures((i) => (i >= 18 && i <= 20 ? 0 : 0.4))), TIPS["thickness-gaps"]);
});

test("total, stars and tip: clean pen writing is a perfect score with praise", () => {
  const r = must(score([line(0.2, 1.5, 0.8, 1.5)]));
  assert.equal(r.total, 100);
  assert.equal(r.stars, 3);
  assert.equal(r.tip, PRAISE);
});

test("tip and total: weakest criterion speaks, the total averages what was scored", () => {
  const wide = must(score([line(0.05, 1.5, 0.95, 1.5)]));
  assert.equal(wide.tip, TIPS["placement-big"]);
  assert.equal(wide.total, 98);
  assert.equal(wide.stars, 3);

  // 마우스로 쓰면 굵기를 빼고 평균한다
  const mouse = must(score([line(0.2, 1.5, 0.8, 1.5)], 1, false));
  assert.equal(mouse.total, 100);
  assert.equal(mouse.stars, 3);
});

test("starsFor: 85 and up is three stars, 65 and up is two", () => {
  assert.equal(starsFor(100), 3);
  assert.equal(starsFor(85), 3);
  assert.equal(starsFor(84), 2);
  assert.equal(starsFor(65), 2);
  assert.equal(starsFor(64), 1);
});

test("frameColor: green from 80, yellow from 55, red below", () => {
  assert.equal(frameColor(100), FRAME_COLORS.good);
  assert.equal(frameColor(80), FRAME_COLORS.good);
  assert.equal(frameColor(79), FRAME_COLORS.check);
  assert.equal(frameColor(55), FRAME_COLORS.check);
  assert.equal(frameColor(54), FRAME_COLORS.miss);
});

test("scoreHandwriting: cells carry no internal fields", () => {
  assert.deepEqual(Object.keys(must(score([box(0, 1)])).cells[0]).sort(), [
    "col",
    "placement",
    "reason",
    "row",
  ]);
});

test("shouldAcceptPointer: rejects touch and locks touch devices or post-pen sessions to pen only", () => {
  assert.equal(shouldAcceptPointer("pen", true, false), true);
  assert.equal(shouldAcceptPointer("pen", true, true), true);
  assert.equal(shouldAcceptPointer("pen", false, false), true);

  assert.equal(shouldAcceptPointer("touch", true, false), false);
  assert.equal(shouldAcceptPointer("touch", true, true), false);
  assert.equal(shouldAcceptPointer("touch", false, false), false);

  assert.equal(shouldAcceptPointer("mouse", false, false), true);
  assert.equal(shouldAcceptPointer("mouse", true, false), false);
  assert.equal(shouldAcceptPointer("mouse", false, true), false);
});
