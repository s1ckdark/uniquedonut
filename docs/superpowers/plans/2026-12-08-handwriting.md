# Handwriting Practice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/handwriting` — a 원고지 sheet where Gino writes with an Apple Pencil and is scored on stroke weight, levelness, straightness and placement.

**Architecture:** All scoring is one pure lib (`src/lib/handwriting.ts`, TDD with synthetic strokes) working in *cell units*. A client component (`src/components/WritingSheet.tsx`) owns two stacked canvases and turns pen/mouse pointer events into strokes in cell units. A client page (`src/app/handwriting/page.tsx`) composes the device notice, target bar, sheet, buttons, result card and `localStorage` (read as an external store).

**Tech Stack:** Next.js 16.2.2 App Router (client components), React 19 `useSyncExternalStore`, Canvas 2D, Pointer Events, `node:test` + tsx. No new dependencies.

## As-built notes (2026-12-08)

This plan is the record of what was planned. The code in the repo differs in the places listed here; every difference was found while running the plan's own verification.

**RED under tsx.** `npm test` loads through tsx, which strips types without checking them. A missing named export therefore does not stop the file from loading — the new tests fail with `TypeError … import_handwriting.<name> is not a function`. The "Expected" lines in Tasks 2 and 4 first said `does not provide an export`. Run `npx tsc --noEmit -p tsconfig.json` after every task: `npm test` passes with type errors. The single-point case in Task 2 was typed `InkPoint[]` and passed because no point was processed, until `tsc` flagged it.

**Task 3 — line-like.** `chord / arc ≥ 0.80` on its own let a shaky line escape scoring (`wavy(0.06)` has chord/arc ≈ 0.63). `TUNING` gained `lineLikeThin: 0.25`, and `shapeStroke` measures how far the points spread from the chord:

```ts
const thin = (perpMax - perpMin) / chord;
const lineLike =
  arc >= TUNING.lineLikeArc &&
  (chord / arc >= TUNING.lineLikeRatio || thin <= TUNING.lineLikeThin);
```

A ㄱ-corner assertion pins that L-shapes stay excluded.

**Task 3 — rounding.** `scoreLevelness` returned the raw value on the tilt-only and baseline-only paths, so the result card showed `53.33333333333334`. Every path rounds now, and a test asserts `53` and `56` (`cc3c829`).

**Task 4.** `npm test` ends at 252 tests (229 + 23), not 251.

**Task 5 — sheet.**
- A tap (one point) left its dot on the canvas while committing no stroke, so "지우기" stayed disabled beside ink that could not be erased. The ink redraw is now `redrawInk`, a `useCallback` the effect calls, and `finish(a)` commits a stroke of two or more points or redraws to erase a shorter one.
- `down` no longer ignores input while a stroke is active. A pen cannot go down while it is already down, so that state means the earlier `pointerup` was lost; `down` ends the old stroke and starts the new one instead of leaving the sheet frozen.
- `onStroke(stroke, pen)` — see the page.
- `useState<number>(TUNING.maxCellPx)`: `TUNING` is `as const`, so the literal `88` would type the state.

**Task 5 — page.**
- Strokes are kept as `InkMark[]` (`{ stroke, pen }`), and `grade` passes `penInk = ink.length > 0 && ink.every((mark) => mark.pen)`. The plan passed the sticky `penSeen`, which made a mouse stroke drawn after a pen stroke score on thickness, the opposite of what Step 6 expected. `penSeen` still drives the notice.
- The notice goes off once a pen has been seen, on any device: `if (!penSeen && touch !== null) notice = touch ? PENCIL_NOTICE : DESKTOP_NOTICE`. The plan applied that rule to touch devices only, so a desktop with a pen tablet showed "굵기는 채점하지 않아요" above a scored thickness.
- `parseSaved` keeps only `1 | 2 | 3` in `best`.

**Task 5 — checks.** `needsPencil` has to read the result rows, not `document.body.innerText`: the desktop notice contains the same "Apple Pencil이 필요해요", so a body check is always true on a desktop.

**Commits.** `8de6819` (Task 1), `03eeec5` (Task 2), `58ce832` (Task 3), `f185aca` (Task 4), `cc3c829` (rounding fix), `8b19195` (Task 5), `954e3d7` (Task 6).

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-08-handwriting-design.md`
- Files under `src/` are created/changed only with the Write/Edit tools — the Mimosa hook blocks Bash writes into `src/` (including `git mv`).
- `npm test` = `node --test --import tsx 'src/lib/**/*.test.ts'` — tests live in `src/lib/`.
- lib 파일은 DOM/React 금지 (pure functions only, 프로젝트 관행).
- No new dependencies.
- `touch` pointers are never accepted by the sheet; `pen` and `mouse` only.
- New files must lint clean: `npx eslint <new files>` prints nothing. The whole-repo lint is red at baseline (≈836 errors) — do not touch unrelated files.
- No synchronous `setState` inside a `useEffect` body (`react-hooks/set-state-in-effect`). Storage and device detection use `useSyncExternalStore`.
- No `Math.random`, `.exec(` or `eval` in new code (Mimosa false positives / blocks).
- Canvas `width`/`height` are assigned only when the value changes — assigning clears the bitmap — and drawing follows every size change.
- Korean UI copy is copied verbatim from this plan.
- Do not push — Dave says push explicitly.

---

### Task 1: Target text rules and sizing (TDD)

**Files:**
- Create: `src/lib/handwriting.ts`
- Create: `src/lib/handwriting.test.ts`

**Interfaces:**
- Produces: `TARGET_MAX = 12`, `SHEET_ROWS = 3`, `PRACTICE_ROWS = [1, 2]`, `TUNING`, `InkPoint`, `Stroke`, `HandwritingTarget`, `targetError(raw: string): string | null`, `normalizeTarget(raw: string): HandwritingTarget | null`, `cellSizePx(cols: number, availableWidth: number): number`, `strokeWidthPx(p: number): number`.

- [ ] **Step 1: Write the failing tests** — `src/lib/handwriting.test.ts`

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|Cannot find module"`
Expected: `fail 1`, and `Error: Cannot find module './handwriting'`.

- [ ] **Step 3: Write the implementation** — `src/lib/handwriting.ts`

```ts
// 글씨 연습: 원고지 위에 쓴 획을 네 가지 형태 기준(굵기·수평·직선·자리)으로 채점한다.
// 글자 모양이 맞는지는 보지 않는다 — 인식 모델 없이는 불가능하다.
// Pure module — no DOM, no React.
//
// 좌표는 모두 '칸 단위'다. 시트는 cols칸 너비 × 3줄 높이이고 (col, row) 칸이
// [col, col+1] × [row, row+1]을 덮는다. 0번 줄은 본보기, 1·2번 줄만 쓴다.

export const TARGET_MAX = 12;
export const SHEET_ROWS = 3;
export const PRACTICE_ROWS = [1, 2] as const;

/** 채점 기준 수치. 실제 펜슬 없이 잡은 초기값이라 기기에서 써 본 뒤 조정한다. */
export const TUNING = {
  minWidth: 1.5, // 필압 0일 때 선 굵기 (CSS px)
  maxWidth: 9, // 필압 1일 때 선 굵기 (CSS px)
  minCellPx: 52,
  maxCellPx: 88,
  writtenArc: 0.15, // 칸 안에 이만큼 썼으면 글씨가 있다고 본다
  centerFree: 0.08,
  centerBad: 0.25,
  sizeOkLo: 0.35,
  sizeOkHi: 0.85,
  sizeBadLo: 0.15,
  sizeBadHi: 1.15,
  spillPenalty: 400,
  lineLikeRatio: 0.8, // chord/arc — 이 이상이면 곧은 획으로 본다
  lineLikeArc: 0.25,
  axisAngleMax: 35, // 가로·세로축에서 이 각도 안이면 기울기를 채점한다
  tiltFree: 3,
  tiltBad: 15,
  driftFree: 0.04,
  driftBad: 0.15,
  wobbleFree: 0.025,
  wobbleBad: 0.1,
  pressureOkLo: 0.12,
  pressureOkHi: 0.75,
  pressureBadLo: 0.04,
  pressureBadHi: 1,
  cvFree: 0.25,
  cvBad: 0.6,
  gapFree: 0.02,
  gapBad: 0.15,
  gapPressure: 0.03,
  stars3: 85,
  stars2: 65,
  praiseAt: 95,
} as const;

export interface InkPoint {
  x: number; // 시트 왼쪽 위에서부터의 거리 (칸 단위)
  y: number;
  p: number; // 필압 0~1 (마우스는 0.5 — 필압이 없다는 뜻)
  w: number; // 선 굵기 (칸 단위)
}

export type Stroke = InkPoint[];

export interface HandwritingTarget {
  text: string;
  cells: string[]; // 글자 1개 = 1칸, 띄어쓰기 = " "
}

/** 연습할 글씨로 쓸 수 없으면 이유를, 쓸 수 있으면 null을 돌려준다. */
export function targetError(raw: string): string | null {
  const n = Array.from(raw.trim()).length;
  if (n === 0) return "연습할 글씨를 적어주세요";
  if (n > TARGET_MAX) return `${TARGET_MAX}칸까지 써요 — 띄어쓰기도 1칸이에요`;
  return null;
}

export function normalizeTarget(raw: string): HandwritingTarget | null {
  if (targetError(raw)) return null;
  const text = raw.trim().replace(/\s+/g, " ");
  return { text, cells: Array.from(text) };
}

/** 가로 길이에 맞춰 칸 한 칸의 CSS px. 너무 작거나 크지 않게 자른다. */
export function cellSizePx(cols: number, availableWidth: number): number {
  return Math.max(
    TUNING.minCellPx,
    Math.min(TUNING.maxCellPx, Math.floor(availableWidth / cols)),
  );
}

/** 필압(0~1)으로 선 굵기(CSS px)를 정한다. */
export function strokeWidthPx(p: number): number {
  return TUNING.minWidth + (TUNING.maxWidth - TUNING.minWidth) * p;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|^✖"`
Expected: `fail 0`, the five new tests listed as passing.

- [ ] **Step 5: Commit**

```bash
git add src/lib/handwriting.ts src/lib/handwriting.test.ts
git commit -m "feat(handwriting): target text rules, cell and stroke sizing"
```

---

### Task 2: 자리 — placement (TDD)

**Files:**
- Modify: `src/lib/handwriting.test.ts` (import block, stroke helpers, new tests)
- Modify: `src/lib/handwriting.ts` (result types, score helpers, `scoreCell`, `scoreHandwriting`)

**Interfaces:**
- Consumes: `TUNING`, `InkPoint`, `Stroke`, `PRACTICE_ROWS` from Task 1.
- Produces: `PlacementReason`, `ThicknessReason`, `TipReason`, `Criteria`, `ScoredCell`, `HandwritingResult`, `scoreHandwriting(strokes: Stroke[], cols: number, penUsed: boolean): HandwritingResult | null`. In this task only `criteria.placement` and `cells` are filled; the other three criteria are `null`, and `total`/`stars`/`tip` are placeholders until Task 4.

- [ ] **Step 1: Add the failing tests**

Replace the import block of `src/lib/handwriting.test.ts` with:

```ts
import {
  cellSizePx,
  normalizeTarget,
  scoreHandwriting,
  strokeWidthPx,
  targetError,
  type Stroke,
} from "./handwriting";
```

Add below the imports — these helpers serve every later task:

```ts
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
```

Append the tests:

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|is not a function"`
Expected: `fail 1` and `TypeError … scoreHandwriting is not a function` — tsx does not check types, so a missing export surfaces at the call (see As-built notes).

- [ ] **Step 3: Write the implementation**

Append to the end of `src/lib/handwriting.ts`:

```ts
export type PlacementReason = "center" | "small" | "big" | "spill";
export type ThicknessReason = "light" | "heavy" | "uneven" | "gaps";
export type TipReason =
  | "thickness-light"
  | "thickness-heavy"
  | "thickness-uneven"
  | "thickness-gaps"
  | "levelness"
  | "straightness"
  | "placement-center"
  | "placement-small"
  | "placement-big"
  | "placement-spill";

export interface Criteria {
  thickness: number | null; // 펜슬이 아니면 null
  levelness: number | null; // 채점할 획이 없으면 null
  straightness: number | null;
  placement: number;
}

export interface ScoredCell {
  col: number;
  row: number;
  placement: number;
  reason: PlacementReason;
}

export interface HandwritingResult {
  criteria: Criteria;
  total: number;
  stars: 1 | 2 | 3;
  tip: string;
  cells: ScoredCell[]; // 글씨가 있는 칸만
}

const GOOD = 100;
const BAD = 20;
const clampScore = (v: number): number => Math.max(BAD, Math.min(GOOD, v));

/** v가 lo 이하면 100, hi 이상이면 20, 그 사이는 직선. */
function down(v: number, lo: number, hi: number): number {
  return clampScore(GOOD - ((GOOD - BAD) * (v - lo)) / (hi - lo));
}

/** [okLo, okHi] 안이면 100, 아래는 badLo까지, 위는 badHi까지 20으로 떨어진다. */
function band(v: number, okLo: number, okHi: number, badLo: number, badHi: number): number {
  if (v < okLo) return clampScore(GOOD - ((GOOD - BAD) * (okLo - v)) / (okLo - badLo));
  if (v > okHi) return clampScore(GOOD - ((GOOD - BAD) * (v - okHi)) / (badHi - okHi));
  return GOOD;
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

type InkCell = { col: number; row: number; points: InkPoint[]; arc: number };
type ScoredCellWithY = ScoredCell & { centerY: number };

/** 칸 하나의 자리: 중심에서 벗어난 정도 · 글자 크기 · 칸 밖으로 삐져나온 정도. */
function scoreCell(cell: InkCell): ScoredCellWithY {
  const { col, row, points } = cell;
  const half = Math.max(...points.map((q) => q.w)) / 2;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const q of points) {
    minX = Math.min(minX, q.x);
    maxX = Math.max(maxX, q.x);
    minY = Math.min(minY, q.y);
    maxY = Math.max(maxY, q.y);
  }
  minX -= half;
  maxX += half;
  minY -= half;
  maxY += half;
  const centerY = (minY + maxY) / 2;
  const center = Math.hypot((minX + maxX) / 2 - (col + 0.5), centerY - (row + 0.5));
  const size = Math.max(maxX - minX, maxY - minY);
  const spill =
    Math.max(0, col - minX) +
    Math.max(0, maxX - col - 1) +
    Math.max(0, row - minY) +
    Math.max(0, maxY - row - 1);
  const sCenter = down(center, TUNING.centerFree, TUNING.centerBad);
  const sSize = band(size, TUNING.sizeOkLo, TUNING.sizeOkHi, TUNING.sizeBadLo, TUNING.sizeBadHi);
  const sSpill = Math.max(BAD, GOOD - TUNING.spillPenalty * spill);
  const reason: PlacementReason =
    sCenter <= sSize && sCenter <= sSpill
      ? "center"
      : sSize <= sSpill
        ? size < TUNING.sizeOkLo
          ? "small"
          : "big"
        : "spill";
  return {
    col,
    row,
    placement: Math.round(0.45 * sCenter + 0.35 * sSize + 0.2 * sSpill),
    reason,
    centerY,
  };
}

/** 쓴 글씨를 네 기준으로 채점한다. 연습 줄에 글씨가 없으면 null. */
export function scoreHandwriting(
  strokes: Stroke[],
  cols: number,
  penUsed: boolean,
): HandwritingResult | null {
  // 점을 칸에 나눠 담는다 — 시트 밖과 본보기 줄의 점은 버린다
  const ink = new Map<string, InkCell>();
  for (const s of strokes) {
    for (let i = 0; i < s.length; i++) {
      const q = s[i];
      const col = Math.floor(q.x);
      const row = Math.floor(q.y);
      if (row < PRACTICE_ROWS[0] || row > PRACTICE_ROWS[1] || col < 0 || col >= cols) continue;
      const key = `${col},${row}`;
      const cell = ink.get(key) ?? { col, row, points: [], arc: 0 };
      cell.points.push(q);
      const prev = s[i - 1];
      if (prev && Math.floor(prev.x) === col && Math.floor(prev.y) === row) {
        cell.arc += Math.hypot(q.x - prev.x, q.y - prev.y);
      }
      ink.set(key, cell);
    }
  }
  const written = [...ink.values()]
    .filter((c) => c.arc >= TUNING.writtenArc)
    .sort((a, b) => a.row - b.row || a.col - b.col);
  if (written.length === 0) return null;

  const cells = written.map(scoreCell);
  const placement = Math.round(mean(cells.map((c) => c.placement)));
  return {
    criteria: { thickness: null, levelness: null, straightness: null, placement },
    total: placement,
    stars: 1,
    tip: "",
    cells,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|^✖"`
Expected: `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/handwriting.ts src/lib/handwriting.test.ts
git commit -m "feat(handwriting): score placement in the cell"
```

---

### Task 3: 수평·직선 — levelness and straightness (TDD)

**Files:**
- Modify: `src/lib/handwriting.test.ts`
- Modify: `src/lib/handwriting.ts`

**Interfaces:**
- Consumes: `scoreHandwriting` from Task 2.
- Produces: filled `criteria.levelness: number | null` and `criteria.straightness: number | null`.

- [ ] **Step 1: Add the failing tests**

Add these helpers directly below `box` in `src/lib/handwriting.test.ts`:

```ts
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
```

Add directly below `score`:

```ts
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
```

Append the tests:

```ts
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

test("straightness: wobbly or bowed lines score low, an arc is not judged", () => {
  assert.ok(mustScore([wavy(0.02)], "straightness") >= 95);
  assert.ok(mustScore([wavy(0.06)], "straightness") < 70);
  assert.ok(mustScore([bowed(0.15)], "straightness") < 70);
  assert.equal(must(score([arc()])).criteria.straightness, null);
  assert.equal(must(score([arc()])).criteria.levelness, null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|^✖|^  ✖"`
Expected: `fail 5` — the new tests fail with `levelness should be scored` / `straightness should be scored`; all earlier tests pass.

- [ ] **Step 3: Write the implementation**

Add to `src/lib/handwriting.ts` directly above the comment `/** 쓴 글씨를 네 기준으로 채점한다. 연습 줄에 글씨가 없으면 null. */`:

```ts
interface StrokeShape {
  axisAngle: number; // 가로·세로축에서 떨어진 각도(도)
  lineLike: boolean; // 곧은 획으로 보이는가
  axisLine: boolean; // 곧은 획이고 가로·세로축 근처인가
  wobble: number; // 시선에서 구불거린 정도
}

/** 획 하나의 모양. 시작점과 끝점이 겹치면(점·닫힌 고리) 방향이 없어 null. */
function shapeStroke(s: Stroke): StrokeShape | null {
  const a = s[0];
  const b = s[s.length - 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const chord = Math.hypot(dx, dy);
  if (chord === 0) return null;
  let arc = 0;
  for (let i = 1; i < s.length; i++) {
    arc += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
  }
  const thetaDeg = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
  const axisAngle = Math.min(thetaDeg, 90 - thetaDeg);
  const ux = dx / chord;
  const uy = dy / chord;
  let squares = 0;
  for (const q of s) {
    squares += ((q.x - a.x) * uy - (q.y - a.y) * ux) ** 2;
  }
  const lineLike = chord / arc >= TUNING.lineLikeRatio && arc >= TUNING.lineLikeArc;
  return {
    axisAngle,
    lineLike,
    axisLine: lineLike && axisAngle <= TUNING.axisAngleMax,
    wobble: Math.sqrt(squares / s.length) / chord,
  };
}

function stddev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

/** 수평: 가로·세로 획의 기울기(0.7) + 줄 전체의 상하 흔들림(0.3). 둘 다 없으면 null. */
function scoreLevelness(shapes: StrokeShape[], cells: ScoredCellWithY[]): number | null {
  const lines = shapes.filter((s) => s.axisLine);
  const tilt = lines.length
    ? mean(lines.map((s) => down(s.axisAngle, TUNING.tiltFree, TUNING.tiltBad)))
    : null;
  const drifts = PRACTICE_ROWS.map((row) => {
    const ys = cells.filter((c) => c.row === row).map((c) => c.centerY);
    return ys.length >= 2 ? down(stddev(ys), TUNING.driftFree, TUNING.driftBad) : null;
  }).filter((d): d is number => d !== null);
  const baseline = drifts.length ? mean(drifts) : null;
  if (tilt !== null && baseline !== null) return Math.round(0.7 * tilt + 0.3 * baseline);
  return tilt ?? baseline;
}

/** 직선: 곧은 획만 본다 — 곡선(ㅇ, ㅁ의 활)과 삐뚤어진 직선은 구분할 수 없다. */
function scoreStraightness(shapes: StrokeShape[]): number | null {
  const lines = shapes.filter((s) => s.lineLike);
  return lines.length
    ? Math.round(mean(lines.map((s) => down(s.wobble, TUNING.wobbleFree, TUNING.wobbleBad))))
    : null;
}
```

In `scoreHandwriting`, replace the final `return { … };` statement (the one whose `criteria` holds three `null`s) with:

```ts
  const shapes = strokes.map(shapeStroke).filter((s): s is StrokeShape => s !== null);
  const levelness = scoreLevelness(shapes, cells);
  const straightness = scoreStraightness(shapes);
  return {
    criteria: { thickness: null, levelness, straightness, placement },
    total: placement,
    stars: 1,
    tip: "",
    cells,
  };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|^✖|^  ✖"`
Expected: `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/handwriting.ts src/lib/handwriting.test.ts
git commit -m "feat(handwriting): score levelness and straightness"
```

---

### Task 4: 굵기·총점·별·조언 — thickness, total, stars, tip (TDD)

**Files:**
- Modify: `src/lib/handwriting.test.ts`
- Modify: `src/lib/handwriting.ts`

**Interfaces:**
- Consumes: `scoreHandwriting` from Task 3.
- Produces: `TIPS: Record<TipReason, string>`, `PRAISE: string`, `FRAME_COLORS: { good; check; miss }`, `frameColor(placement: number): string`, `starsFor(total: number): 1 | 2 | 3`, and the final `scoreHandwriting` result — `criteria.thickness`, the averaged `total`, `stars`, `tip`, and `cells` without the internal `centerY`.

- [ ] **Step 1: Add the failing tests**

Replace the import block of `src/lib/handwriting.test.ts` with:

```ts
import {
  FRAME_COLORS,
  PRAISE,
  TIPS,
  cellSizePx,
  frameColor,
  normalizeTarget,
  scoreHandwriting,
  starsFor,
  strokeWidthPx,
  targetError,
  type Stroke,
} from "./handwriting";
```

Add directly below `arc`:

```ts
/** 가로선 40점. 필압은 점 번호로 정한다. */
const pressures = (p: (i: number) => number): Stroke => {
  const out: Stroke = [];
  for (let i = 0; i < 40; i++) out.push({ x: 0.2 + (0.6 * i) / 39, y: 1.5, p: p(i), w: W });
  return out;
};

const tipOf = (s: Stroke): string => must(score([s])).tip;
```

Append the tests:

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|is not a function"`
Expected: `fail 7` — the seven new tests; `starsFor is not a function` and `frameColor is not a function` are among the failures (see As-built notes).

- [ ] **Step 3: Write the implementation**

Add to `src/lib/handwriting.ts` directly below the `HandwritingResult` interface:

```ts
export const TIPS: Record<TipReason, string> = {
  "thickness-light": "조금 더 힘주어 써보요 💪",
  "thickness-heavy": "살살, 보드랍게 써보세요 🪶",
  "thickness-uneven": "끝까지 같은 힘으로 써보요",
  "thickness-gaps": "선이 끊기지 않게 이어서 써보요",
  levelness: "가로획은 수평으로, 세로획은 곧게 세워서 써보요 📏",
  straightness: "선을 한 번에 쓱 곧게 그어요 ✏️",
  "placement-center": "글자가 칸 가운데에 오게 써보요 🏠",
  "placement-small": "칸에 꽉 차게 큼직하게 써보요",
  "placement-big": "칸 안에 들어오게 조금 작게 써보요",
  "placement-spill": "선이 칸 밖으로 나가지 않게 조심해요",
};

/** 모든 기준이 praiseAt 이상일 때 드리는 한 마디. */
export const PRAISE = "네 기준 모두 반짝반짝! 이대로 써보요 ✨";

export const FRAME_COLORS = { good: "#6BCB77", check: "#FFD93D", miss: "#FF6B9D" } as const;

/** 칸 테두리 색: 자리 점수가 80 이상이면 초록, 55 이상이면 노랑, 아니면 빨강. */
export function frameColor(placement: number): string {
  return placement >= 80
    ? FRAME_COLORS.good
    : placement >= 55
      ? FRAME_COLORS.check
      : FRAME_COLORS.miss;
}

export function starsFor(total: number): 1 | 2 | 3 {
  return total >= TUNING.stars3 ? 3 : total >= TUNING.stars2 ? 2 : 1;
}
```

Replace everything in `scoreHandwriting` from the line starting `const shapes = strokes.map(shapeStroke)` to the end of the file with:

```ts
  const shapes = strokes.map(shapeStroke).filter((s): s is StrokeShape => s !== null);
  const levelness = scoreLevelness(shapes, cells);
  const straightness = scoreStraightness(shapes);
  const thickness = penUsed ? scoreThickness(strokes) : null;
  const criteria: Criteria = {
    thickness: thickness?.score ?? null,
    levelness,
    straightness,
    placement,
  };
  const scored = [
    criteria.thickness,
    criteria.levelness,
    criteria.straightness,
    criteria.placement,
  ].filter((v): v is number => v !== null);
  const total = Math.round(mean(scored));
  return {
    criteria,
    total,
    stars: starsFor(total),
    tip: pickTip(criteria, thickness?.reason, cells),
    cells: cells.map((c) => ({
      col: c.col,
      row: c.row,
      placement: c.placement,
      reason: c.reason,
    })),
  };
}

/** 굵기: 필압의 수준·고른 정도·끊김. 시작·끝 3점은 뗀다 — 닿고 들어올릴 때 필압은 자연스럽게 오르내린다. */
function scoreThickness(strokes: Stroke[]): { score: number; reason: ThicknessReason } {
  const mid: number[] = [];
  for (const s of strokes) {
    const inner = s.length <= 6 ? s : s.slice(3, -3);
    for (const q of inner) mid.push(q.p);
  }
  const m = mean(mid);
  const cv = m > 0 ? stddev(mid) / m : Infinity;
  const gaps = mid.filter((p) => p < TUNING.gapPressure).length / mid.length;
  const level = band(
    m,
    TUNING.pressureOkLo,
    TUNING.pressureOkHi,
    TUNING.pressureBadLo,
    TUNING.pressureBadHi,
  );
  const consistency = down(cv, TUNING.cvFree, TUNING.cvBad);
  const broken = down(gaps, TUNING.gapFree, TUNING.gapBad);
  const score = Math.round(0.4 * level + 0.4 * consistency + 0.2 * broken);
  const reason: ThicknessReason =
    level <= consistency && level <= broken
      ? m < TUNING.pressureOkLo
        ? "light"
        : "heavy"
      : consistency <= broken
        ? "uneven"
        : "gaps";
  return { score, reason };
}

/** 가장 낮은 기준의 조언. 동점이면 굵기 → 수평 → 직선 → 자리 순. */
function pickTip(
  criteria: Criteria,
  thicknessReason: ThicknessReason | undefined,
  cells: ScoredCellWithY[],
): string {
  const ranked: Array<{ score: number; reason: TipReason }> = [
    { score: criteria.thickness ?? GOOD, reason: `thickness-${thicknessReason ?? "uneven"}` },
    { score: criteria.levelness ?? GOOD, reason: "levelness" },
    { score: criteria.straightness ?? GOOD, reason: "straightness" },
    { score: criteria.placement, reason: "placement-center" },
  ];
  const lowest = ranked.reduce((a, b) => (b.score < a.score ? b : a));
  if (lowest.score >= TUNING.praiseAt) return PRAISE;
  if (lowest.reason === "placement-center") {
    // 여러 칸이라면 가장 낮은 칸의 이유를 말한다
    const worst = cells.reduce((a, b) => (b.placement < a.placement ? b : a));
    return TIPS[`placement-${worst.reason}`];
  }
  return TIPS[lowest.reason];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|^✖|^  ✖"`
Expected: `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/handwriting.ts src/lib/handwriting.test.ts
git commit -m "feat(handwriting): score thickness, total stars and tips"
```

---

### Task 5: Writing sheet + page

**Files:**
- Create: `src/components/WritingSheet.tsx`
- Create: `src/app/handwriting/page.tsx`

**Interfaces:**
- Consumes: everything exported by `src/lib/handwriting.ts`; `DICTATION_BANK`, `DictationTier` from `src/lib/dictation`.
- Produces: default export `WritingSheet` with props `{ target: HandwritingTarget; strokes: Stroke[]; result: HandwritingResult | null; onStroke: (stroke: Stroke, pen: boolean) => void; onPenSeen: () => void }`; route `GET /handwriting`. The code below is the planned version; where it differs from the repo, the As-built notes at the top say which is right.

- [ ] **Step 1: Write the sheet component** — `src/components/WritingSheet.tsx`

```tsx
"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  PRACTICE_ROWS,
  SHEET_ROWS,
  TUNING,
  cellSizePx,
  frameColor,
  strokeWidthPx,
  type HandwritingResult,
  type HandwritingTarget,
  type InkPoint,
  type Stroke,
} from "@/lib/handwriting";

const INK = "#FEFEFE";
const GRID = "rgba(255,255,255,0.28)";
const GUIDE = "rgba(255,255,255,0.10)";
const MODEL = "rgba(254,254,254,0.85)";

interface WritingSheetProps {
  target: HandwritingTarget;
  /** 확정된 획. 실행취소·지우기는 부모가 이 목록을 바꿔서 나타낸다. */
  strokes: Stroke[];
  result: HandwritingResult | null;
  onStroke: (stroke: Stroke, pen: boolean) => void;
  onPenSeen: () => void;
}

function pixelRatio(): number {
  return Math.min(3, window.devicePixelRatio || 1);
}

/** 캔버스를 CSS 크기 × 배율로 맞춘다. 크기를 다시 넣으면 그림이 지워지므로 바뀔 때만 건드린다. */
function prepare(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
): CanvasRenderingContext2D | null {
  const ratio = pixelRatio();
  const pw = Math.round(w * ratio);
  const ph = Math.round(h * ratio);
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  const ctx = canvas.getContext("2d");
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

/** 획 하나를 긋는다. 점 하나면 동그라미, 둘 이상이면 점 사이를 잇는다 — 굵기는 필압. */
function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, cell: number): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (s.length === 1) {
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(s[0].x * cell, s[0].y * cell, (s[0].w * cell) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.strokeStyle = INK;
  for (let i = 1; i < s.length; i++) {
    ctx.beginPath();
    ctx.moveTo(s[i - 1].x * cell, s[i - 1].y * cell);
    ctx.lineTo(s[i].x * cell, s[i].y * cell);
    ctx.lineWidth = ((s[i - 1].w + s[i].w) / 2) * cell;
    ctx.stroke();
  }
}

/** 원고지: 칸 테두리, 연습 줄의 글자 가이드, 본보기 글씨, 채점 테두리. */
function drawGuide(
  ctx: CanvasRenderingContext2D,
  target: HandwritingTarget,
  cell: number,
  result: HandwritingResult | null,
): void {
  const cols = target.cells.length;
  const w = cols * cell;
  const h = SHEET_ROWS * cell;
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    ctx.moveTo(c * cell, 0);
    ctx.lineTo(c * cell, h);
  }
  for (let r = 0; r <= SHEET_ROWS; r++) {
    ctx.moveTo(0, r * cell);
    ctx.lineTo(w, r * cell);
  }
  ctx.stroke();

  // 연습 줄에는 글자가 들어갈 자리(칸의 80%)를 연하게 그린다
  ctx.strokeStyle = GUIDE;
  ctx.lineWidth = 1;
  const inset = cell * 0.1;
  ctx.beginPath();
  for (const row of PRACTICE_ROWS) {
    for (let c = 0; c < cols; c++) {
      ctx.rect(c * cell + inset, row * cell + inset, cell - 2 * inset, cell - 2 * inset);
    }
  }
  ctx.stroke();

  ctx.fillStyle = MODEL;
  ctx.font = `${Math.round(cell * 0.72)}px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  target.cells.forEach((ch, c) => {
    if (ch !== " ") ctx.fillText(ch, (c + 0.5) * cell, cell * 0.54);
  });

  // 채점 결과: 쓴 칸의 자리 점수를 테두리 색으로 보여준다
  for (const c of result?.cells ?? []) {
    ctx.strokeStyle = frameColor(c.placement);
    ctx.lineWidth = 4;
    ctx.strokeRect(c.col * cell + 2, c.row * cell + 2, cell - 4, cell - 4);
  }
}

export default function WritingSheet({
  target,
  strokes,
  result,
  onStroke,
  onPenSeen,
}: WritingSheetProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const guideRef = useRef<HTMLCanvasElement | null>(null);
  const inkRef = useRef<HTMLCanvasElement | null>(null);
  const active = useRef<{ id: number; stroke: Stroke; last: InkPoint } | null>(null);
  const [cell, setCell] = useState(TUNING.maxCellPx);
  const cols = target.cells.length;
  const width = cols * cell;
  const height = SHEET_ROWS * cell;

  // 놓인 폭에 맞춰 칸 크기를 정한다. ResizeObserver는 observe 직후 한 번 꼭 불리므로
  // 첫 화면도 맞춰진다.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setCell(cellSizePx(cols, entry.contentRect.width));
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [cols]);

  // 원고지는 글씨·크기·결과가 바뀔 때만 다시 그린다
  useEffect(() => {
    const canvas = guideRef.current;
    if (!canvas) return;
    const ctx = prepare(canvas, width, height);
    if (ctx) drawGuide(ctx, target, cell, result);
  }, [target, cell, result, width, height]);

  // 글씨는 확정된 획 전체를 다시 그린다 (실행취소·지우기·크기 변경)
  useEffect(() => {
    const canvas = inkRef.current;
    if (!canvas) return;
    const ctx = prepare(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    for (const s of strokes) drawStroke(ctx, s, cell);
  }, [strokes, cell, width, height]);

  const paint = useCallback(
    (s: Stroke) => {
      const ctx = inkRef.current?.getContext("2d");
      if (ctx) drawStroke(ctx, s, cell);
    },
    [cell],
  );

  const toPoint = useCallback(
    (x: number, y: number, pen: boolean, pressure: number): InkPoint => {
      const rect = inkRef.current?.getBoundingClientRect();
      const p = pen ? Math.max(0, Math.min(1, pressure)) : 0.5;
      return {
        x: (x - (rect?.left ?? 0)) / cell,
        y: (y - (rect?.top ?? 0)) / cell,
        p,
        w: strokeWidthPx(p) / cell,
      };
    },
    [cell],
  );

  function down(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "touch" || active.current) return; // 손가락·손바닥은 받지 않는다
    const pen = e.pointerType === "pen";
    if (pen) onPenSeen();
    const q = toPoint(e.clientX, e.clientY, pen, e.pressure);
    if (q.y < PRACTICE_ROWS[0]) return; // 본보기 줄에는 쓰지 않는다
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 이미 뗀 포인터라 캡처에 실패해도 그리는 데는 지장이 없다
    }
    active.current = { id: e.pointerId, stroke: [q], last: q };
    paint([q]);
  }

  function move(e: ReactPointerEvent<HTMLCanvasElement>) {
    const a = active.current;
    if (!a || a.id !== e.pointerId) return;
    const native = e.nativeEvent;
    // 브라우저가 합쳐 둔 중간 점까지 쓴다(사파리 18.2부터). 없으면 이벤트 하나만.
    const merged =
      typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const samples = merged.length > 0 ? merged : [native];
    const pen = e.pointerType === "pen";
    for (const s of samples) {
      const q = toPoint(s.clientX, s.clientY, pen, s.pressure);
      a.stroke.push(q);
      paint([a.last, q]);
      a.last = q;
    }
  }

  function up(e: ReactPointerEvent<HTMLCanvasElement>) {
    const a = active.current;
    if (!a || a.id !== e.pointerId) return;
    active.current = null;
    // 알림·멀티태스크로 끊겨도(pointercancel) 두 점 이상이면 살려 둔다
    if (a.stroke.length >= 2) onStroke(a.stroke);
  }

  return (
    <div ref={wrapRef} className="w-full">
      <div className="relative mx-auto select-none" style={{ width, height, touchAction: "none" }}>
        <canvas ref={guideRef} aria-hidden className="absolute inset-0" style={{ width, height }} />
        <canvas
          ref={inkRef}
          aria-label="원고지 — 이 위에 글씨를 써요"
          className="absolute inset-0 cursor-crosshair"
          style={{ width, height }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Write the page** — `src/app/handwriting/page.tsx`

```tsx
"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import WritingSheet from "@/components/WritingSheet";
import { DICTATION_BANK, type DictationTier } from "@/lib/dictation";
import {
  frameColor,
  normalizeTarget,
  scoreHandwriting,
  targetError,
  type Criteria,
  type HandwritingResult,
  type HandwritingTarget,
  type Stroke,
} from "@/lib/handwriting";

const ACCENT = "#F9C74F";
const STORAGE_KEY = "gino-handwriting";
const CUSTOM_MAX = 30;
const NO_INK = "먼저 글씨를 써보세요!";

const TIERS: Array<{ tier: DictationTier; label: string }> = [
  { tier: "words", label: "🌱 낱말" },
  { tier: "sentences", label: "🔥 짧은 문장" },
  { tier: "advanced", label: "⚡ 어려운 낱말" },
];
const DEFAULT_WORDS = TIERS.flatMap(({ tier }) =>
  DICTATION_BANK[tier].map((entry) => entry.word),
);
const FALLBACK: HandwritingTarget = { text: "꽃씨", cells: ["꽃", "씨"] };

// 터치가 없는 기기(데스크톱) / 펜슬을 아직 안 쓴 터치 기기
const DESKTOP_NOTICE =
  "✏️ 이 연습은 아이패드 + Apple Pencil이 필요해요 — 마우스로 돌려볼 수 있지만 굵기는 채점하지 않아요";
const PENCIL_NOTICE = "🖊 Apple Pencil으로 써보세요 — 손가락으로는 그려지지 않아요";

const STARS: Record<1 | 2 | 3, string> = { 1: "⭐", 2: "⭐⭐", 3: "⭐⭐⭐" };
const CHEER: Record<1 | 2 | 3, string> = { 1: "다시 해볼까?", 2: "좋아요!", 3: "멋져요!" };
const CRITERIA: Array<{ key: keyof Criteria; label: string }> = [
  { key: "thickness", label: "✏️ 굵기" },
  { key: "levelness", label: "📏 수평" },
  { key: "straightness", label: "📐 직선" },
  { key: "placement", label: "🏠 자리" },
];

interface Saved {
  words: string[]; // 직접 입력한 글씨, 최신순
  best: Record<string, number>; // 글씨별 최고 별
  last: string | null; // 마지막으로 연습한 글씨
}

const EMPTY: Saved = { words: [], best: {}, last: null };

// localStorage를 React 밖의 저장소처럼 다룬다 — 마운트 효과 없이 바로 읽고, 쓰면 구독자에게 알린다.
const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
function hasTouch(): boolean {
  return navigator.maxTouchPoints > 0;
}
function parseSaved(raw: string | null): Saved {
  if (!raw) return EMPTY;
  try {
    const s = JSON.parse(raw) as Partial<Saved> | null;
    if (!s || typeof s !== "object") return EMPTY;
    return {
      words: Array.isArray(s.words)
        ? s.words
            .filter((w): w is string => typeof w === "string" && normalizeTarget(w) !== null)
            .slice(0, CUSTOM_MAX)
        : [],
      best: s.best && typeof s.best === "object" ? (s.best as Record<string, number>) : {},
      last: typeof s.last === "string" && normalizeTarget(s.last) !== null ? s.last : null,
    };
  } catch {
    return EMPTY;
  }
}
function writeSaved(next: Saved): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 저장 공간이 가득 차도 화면에는 보여준다
  }
  listeners.forEach((listener) => listener());
}

const pill = (on: boolean): string =>
  `rounded-full border px-4 py-2 text-sm font-bold transition hover:scale-105 active:scale-95 cursor-pointer ${
    on
      ? "border-[#F9C74F] bg-[#F9C74F]/30 text-white"
      : "border-white/15 bg-white/5 text-white/80 hover:border-[#F9C74F]"
  }`;

export default function HandwritingPage() {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const saved = useMemo(() => parseSaved(raw), [raw]);
  // 서버는 null(판단 보류), 클라이언트는 터치 가능 여부 — 아이패드에서 데스크톱 안내가 깜빡이지 않게 한다
  const touch = useSyncExternalStore(subscribe, hasTouch, () => null);

  const [chosen, setChosen] = useState<string | null>(null);
  const [panel, setPanel] = useState<"none" | "list" | "input">("none");
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [result, setResult] = useState<HandwritingResult | null>(null);
  const [gradeError, setGradeError] = useState<string | null>(null);
  const [penSeen, setPenSeen] = useState(false);

  const words = useMemo(
    () => [...saved.words, ...DEFAULT_WORDS.filter((w) => !saved.words.includes(w))],
    [saved.words],
  );
  const text = chosen ?? saved.last ?? DEFAULT_WORDS[0];
  const target = useMemo(() => normalizeTarget(text) ?? FALLBACK, [text]);
  const notice =
    touch === null ? null : touch ? (penSeen ? null : PENCIL_NOTICE) : DESKTOP_NOTICE;
  const best = saved.best[text] as 1 | 2 | 3 | undefined;

  /** 새 글씨를 놓고 캔버스를 비운다. nextWords에는 직접 입력 목록을 그대로, 또는 새 글씨를 더한 목록을 준다. */
  function start(nextText: string, nextWords: string[] = saved.words) {
    writeSaved({ words: nextWords, best: saved.best, last: nextText });
    setChosen(nextText);
    setPanel("none");
    setStrokes([]);
    setResult(null);
    setGradeError(null);
  }

  function practise() {
    const error = targetError(input);
    if (error) {
      setInputError(error);
      return;
    }
    const next = input.trim().replace(/\s+/g, " ");
    const kept = saved.words.includes(next)
      ? saved.words
      : [next, ...saved.words].slice(0, CUSTOM_MAX);
    start(next, kept);
    setInput("");
    setInputError(null);
  }

  function removeWord(word: string) {
    writeSaved({ ...saved, words: saved.words.filter((w) => w !== word) });
  }

  function nextWord() {
    start(words[(words.indexOf(text) + 1) % words.length]);
  }

  function grade() {
    const r = scoreHandwriting(strokes, target.cells.length, penSeen);
    if (!r) {
      setGradeError(NO_INK);
      return;
    }
    setGradeError(null);
    setResult(r);
    if (r.stars > (saved.best[text] ?? 0)) {
      writeSaved({ ...saved, best: { ...saved.best, [text]: r.stars } });
    }
  }

  function addStroke(stroke: Stroke) {
    setStrokes((prev) => [...prev, stroke]);
    setResult(null); // 글씨가 바뀌었으니 지난 점수는 지난 것
    setGradeError(null);
  }

  function clearInk() {
    setStrokes([]);
    setResult(null);
    setGradeError(null);
  }

  return (
    <div className="min-h-screen bg-[#1A0A2E] text-[#FEFEFE]">
      <main className="mx-auto max-w-5xl px-4 py-6">
        <div className="mb-4">
          <Link
            href="/gino"
            className="rounded-full bg-[#FF8C42]/15 px-4 py-2 text-sm font-bold text-[#FF8C42] transition hover:scale-105"
          >
            ← Gino
          </Link>
        </div>

        <header className="mb-4 text-center">
          <h1
            className="text-4xl font-black leading-none md:text-5xl"
            style={{
              fontFamily: "'Bungee Shade', cursive",
              color: ACCENT,
              textShadow: "0 0 20px rgba(249,199,79,0.5), 3px 3px 0px #FF8C42",
            }}
          >
            글씨 연습
          </h1>
          <p
            className="mt-2 text-lg font-bold"
            style={{ fontFamily: "'Fredoka', cursive", color: "#FFD93D" }}
          >
            아이패드 + Apple Pencil으로 바르게 써보요 ✍️
          </p>
        </header>

        {notice && (
          <p
            role="note"
            className="mb-4 rounded-2xl border px-4 py-3 text-center text-sm font-bold"
            style={{ borderColor: `${ACCENT}80`, background: `${ACCENT}15`, color: ACCENT }}
          >
            {notice}
          </p>
        )}

        {/* ---------- 연습할 글씨 ---------- */}
        <section
          className="rounded-3xl border-2 p-4 md:p-5"
          style={{ borderColor: `${ACCENT}50`, background: `${ACCENT}10` }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-white/60">연습할 글씨</p>
              <p
                className="truncate text-2xl font-black"
                style={{ fontFamily: "'Fredoka', cursive" }}
              >
                {text}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPanel(panel === "list" ? "none" : "list")}
                className={pill(panel === "list")}
              >
                📋 목록
              </button>
              <button
                type="button"
                onClick={() => setPanel(panel === "input" ? "none" : "input")}
                className={pill(panel === "input")}
              >
                ✏️ 직접 입력
              </button>
              <button type="button" onClick={nextWord} className={pill(false)}>
                ➡️ 다음 글씨
              </button>
            </div>
          </div>

          {panel === "list" && (
            <div className="mt-4 space-y-4">
              {saved.words.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold text-white/60">내가 적은 글씨</p>
                  <div className="flex flex-wrap gap-2">
                    {saved.words.map((word) => (
                      <span key={word} className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => start(word)}
                          className={pill(word === text)}
                        >
                          {word}
                        </button>
                        <button
                          type="button"
                          aria-label={`"${word}" 목록에서 지우기`}
                          onClick={() => removeWord(word)}
                          className="rounded-full bg-white/10 px-2 py-1 text-xs text-white/60 transition hover:bg-[#FF6B9D]/30 hover:text-white cursor-pointer"
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {TIERS.map(({ tier, label }) => (
                <div key={tier}>
                  <p className="mb-2 text-xs font-bold text-white/60">{label}</p>
                  <div className="flex flex-wrap gap-2">
                    {DICTATION_BANK[tier].map((entry) => (
                      <button
                        key={entry.word}
                        type="button"
                        onClick={() => start(entry.word)}
                        className={pill(entry.word === text)}
                      >
                        {entry.word}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {panel === "input" && (
            <form
              className="mt-4 flex flex-col gap-2 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                practise();
              }}
            >
              <input
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  setInputError(null);
                }}
                placeholder="예: 지노, 사과, 나는 학교에 간다"
                autoComplete="off"
                maxLength={40}
                aria-label="연습할 글씨 입력"
                className="min-w-0 flex-1 rounded-2xl border-2 border-white/15 bg-black/30 px-4 py-2 text-base font-bold text-white outline-none focus:border-[#F9C74F]"
              />
              <button type="submit" className={pill(false)}>
                연습하기 🚀
              </button>
            </form>
          )}
          {inputError && (
            <p className="mt-2 text-center text-sm font-bold text-[#FFB3C9]">😅 {inputError}</p>
          )}
        </section>

        {/* ---------- 원고지 ---------- */}
        <section className="mt-5">
          <WritingSheet
            target={target}
            strokes={strokes}
            result={result}
            onStroke={addStroke}
            onPenSeen={() => setPenSeen(true)}
          />
        </section>

        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              setStrokes((prev) => prev.slice(0, -1));
              setResult(null);
            }}
            disabled={strokes.length === 0}
            className={`${pill(false)} disabled:opacity-40 disabled:hover:scale-100`}
          >
            ↩️ 실행취소
          </button>
          <button
            type="button"
            onClick={clearInk}
            disabled={strokes.length === 0}
            className={`${pill(false)} disabled:opacity-40 disabled:hover:scale-100`}
          >
            🧹 지우기
          </button>
          <button
            type="button"
            onClick={grade}
            disabled={strokes.length === 0}
            className="rounded-full bg-gradient-to-r from-[#F9C74F] to-[#FF8C42] px-8 py-3 text-lg font-black text-black transition hover:scale-105 active:scale-95 disabled:opacity-40 disabled:hover:scale-100 cursor-pointer"
          >
            ✅ 채점 받기
          </button>
        </div>
        {gradeError && (
          <p className="mt-3 text-center text-sm font-bold text-[#FFB3C9]">😅 {gradeError}</p>
        )}

        {/* ---------- 결과 ---------- */}
        {result && (
          <section
            className="mt-6 rounded-3xl border-2 bg-white/5 p-6"
            style={{ borderColor: `${ACCENT}50` }}
          >
            <p
              className="text-center text-2xl font-black"
              style={{ fontFamily: "'Fredoka', cursive" }}
            >
              {STARS[result.stars]} {CHEER[result.stars]}
            </p>
            <p className="mt-1 text-center text-sm font-bold text-white/70">
              {result.total}점{best ? ` · 내 최고 ${STARS[best]}` : ""}
            </p>
            <ul className="mt-4 space-y-2">
              {CRITERIA.map(({ key, label }) => {
                const value = result.criteria[key];
                return (
                  <li key={key} className="flex items-center gap-3">
                    <span className="w-20 shrink-0 text-sm font-bold">{label}</span>
                    {value === null ? (
                      <span className="text-xs font-bold text-white/60">
                        🖊 Apple Pencil이 필요해요
                      </span>
                    ) : (
                      <>
                        <div className="h-3 flex-1 overflow-hidden rounded-full bg-black/40">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${value}%`, background: frameColor(value) }}
                          />
                        </div>
                        <span className="w-8 text-right font-mono text-sm">{value}</span>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            <p
              className="mt-4 rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-center text-sm font-bold"
              style={{ color: ACCENT }}
            >
              {result.tip}
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
```

- [ ] **Step 3: Confirm the route compiles and renders**

Run: `curl -s -o /dev/null -w '%{http_code}\n' -m 60 http://localhost:3000/handwriting`
Expected: `200` (dev server on port 3000; restart it with `npm run dev` from the project dir if nothing is listening).

- [ ] **Step 4: Check the first screen in the browser**

Open `http://localhost:3000/handwriting` in a **new tab** of the shared Playwright browser (`browser_tabs` → `new`), then `browser_evaluate`:

```js
() => {
  const canvases = document.querySelectorAll("canvas");
  const sheet = canvases[0]?.getBoundingClientRect();
  return {
    canvases: canvases.length,
    sheetWidth: Math.round(sheet?.width ?? 0),
    sheetHeight: Math.round(sheet?.height ?? 0),
    cell: Math.round((sheet?.height ?? 0) / 3),
    word: [...document.querySelectorAll("p")]
      .find((p) => p.textContent === "연습할 글씨")?.nextElementSibling?.textContent,
    desktopNotice: document.body.innerText.includes("아이패드 + Apple Pencil이 필요해요"),
    gradeDisabled: [...document.querySelectorAll("button")].find((b) => b.textContent.includes("채점 받기"))?.disabled,
  };
}
```

Expected on Dave's Mac: `{ canvases: 2, sheetWidth: 176, sheetHeight: 264, cell: 88, word: "꽃씨", desktopNotice: true, gradeDisabled: true }` — the first default word is "꽃씨" (2 cells at the 88 px maximum), a desktop shows the iPad notice, and nothing can be graded yet.

- [ ] **Step 5: Draw with a synthetic pen and grade (RED → GREEN is the button state)**

`browser_evaluate` — dispatch real `PointerEvent`s of type `pen` with pressure on the ink canvas, one level line across the first practice cell:

```js
() => {
  const canvas = document.querySelector('canvas[aria-label^="원고지"]');
  if (!canvas) return { error: "ink canvas not found" };
  const r = canvas.getBoundingClientRect();
  const cell = r.height / 3;
  const fire = (type, x, y, pressure, buttons) =>
    canvas.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 7,
        pointerType: "pen",
        isPrimary: true,
        pressure,
        buttons,
        clientX: r.left + x * cell,
        clientY: r.top + y * cell,
        bubbles: true,
      }),
    );
  fire("pointerdown", 0.2, 1.5, 0.4, 1);
  for (let i = 1; i <= 20; i++) fire("pointermove", 0.2 + 0.03 * i, 1.5, 0.4, 1);
  fire("pointerup", 0.8, 1.5, 0.4, 0);
  return { done: true };
}
```

Then `browser_evaluate` — ink must be on the canvas and the grade button enabled:

```js
() => {
  const canvas = document.querySelectorAll("canvas")[1];
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let ink = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) ink++;
  const grade = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("채점 받기"));
  const undo = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("실행취소"));
  return { ink, gradeDisabled: grade.disabled, undoDisabled: undo.disabled };
}
```

Expected: `{ ink: <more than 0>, gradeDisabled: false, undoDisabled: false }`. A `touch` variant of the same stroke (change `pointerType` to `"touch"`) must leave `ink` unchanged — check it once by re-running both snippets with that one edit.

Then click the button and read the result — `browser_evaluate` (edit `LABEL` per button):

```js
() => {
  const LABEL = "채점 받기";
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent.includes(LABEL));
  if (!button) return { error: `${LABEL} not found` };
  const wasDisabled = button.disabled;
  button.click();
  return { wasDisabled };
}
```

`browser_evaluate` after a short pause:

```js
() => ({
  scoreLine: document.body.innerText.split("\n").filter((l) => /점$|점 ·/.test(l.trim())).join(" | "),
  needsPencil: [...document.querySelectorAll("li")].some((li) =>
    li.textContent.includes("Apple Pencil이 필요해요"),
  ),
  saved: JSON.parse(localStorage.getItem("gino-handwriting") ?? "null"),
})
```

Expected: `scoreLine` matches `/^100점 · 내 최고 ⭐⭐⭐$/`, `needsPencil: false` (the stroke was a pen — the check reads the result rows, because the desktop notice contains the same words), and `saved` is `{ words: [], best: { 꽃씨: 3 }, last: null }` — `last` is still `null` because no word was chosen yet; the page opened on the default word.

- [ ] **Step 6: Undo, clear and the mouse path**

`browser_evaluate` with `LABEL = "실행취소"` (the snippet from Step 5), then re-run the ink counter → Expected `{ ink: 0, gradeDisabled: true, undoDisabled: true }`.

Draw the same line with `pointerType: "mouse"` (edit the snippet), grade again → Expected `needsPencil: true` and the score line still `100점` (the sheet reports each stroke's pointer type — see As-built notes).

Click `🧹 지우기` → ink `0`.

- [ ] **Step 7: Commit**

```bash
git add src/components/WritingSheet.tsx src/app/handwriting/page.tsx
git commit -m "feat(handwriting): writing sheet with pen input and practice page"
```

---

### Task 6: Hub card + target bar verification

**Files:**
- Modify: `src/data/gino.ts` (one new entry)

**Interfaces:**
- Consumes: the page from Task 5; `visibleGinoContents` already passes every entry except `ai-lesson`.

- [ ] **Step 1: Add the hub card**

In `src/data/gino.ts`, insert this entry directly above the `ai-lesson` entry (the one whose first line is `slug: "ai-lesson",` preceded by the `// 보류 중` comment):

```ts
  {
    slug: "handwriting",
    name: "글씨 연습",
    description: "아이패드 + 펜슬으로 바르게 써보기",
    href: "/handwriting",
    emoji: "✍️",
    color: "#F9C74F",
  },
```

- [ ] **Step 2: See the card on the hub**

Run: `curl -s -m 60 http://localhost:3000/gino | grep -o 'class="group rounded-2xl border-2' | wc -l; curl -s -m 60 http://localhost:3000/gino | grep -c "글씨 연습"`
Expected: `15` and a number ≥ 1 (14 cards + the new one).

- [ ] **Step 3: The list switches the word**

In the handwriting tab, `browser_evaluate`:

```js
() => {
  const byLabel = (label) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === label);
  byLabel("📋 목록").click();
  return true;
}
```

then:

```js
() => ({
  defaultWords: ["꽃씨", "호랑이", "안 된다", "어머니께서"].filter((w) =>
    document.body.innerText.includes(w),
  ).length,
  hasMyWords: document.body.innerText.includes("내가 적은 글씨"),
})
```

Expected: `{ defaultWords: 4, hasMyWords: false }` (no custom word yet).

```js
() => {
  const chip = [...document.querySelectorAll("button")].find(
    (b) => b.textContent.trim() === "호랑이",
  );
  chip.click();
  return true;
}
```

then:

```js
() => {
  const r = document.querySelectorAll("canvas")[0].getBoundingClientRect();
  const cell = r.height / 3;
  return {
    cols: Math.round(r.width / cell),
    cell: Math.round(cell),
    listClosed: ![...document.querySelectorAll("button")].some(
      (b) => b.textContent.trim() === "까마귀",
    ),
  };
}
```

Expected: `{ cols: 3, cell: 88, listClosed: true }` — "호랑이" is 3 cells and choosing closes the panel.

- [ ] **Step 4: Direct input validates, saves and survives a reload**

```js
() => {
  const byLabel = (label) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === label);
  byLabel("✏️ 직접 입력").click();
  const input = document.querySelector('input[aria-label="연습할 글씨 입력"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
    input,
    "가나다라마바사아자차카타파",
  );
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.form.requestSubmit();
  return {
    tooLong: document.body.innerText.includes("12칸까지 써요 — 띄어쓰기도 1칸이에요"),
  };
}
```

Expected: `{ tooLong: true }` and the current word is still "호랑이".

```js
() => {
  const input = document.querySelector('input[aria-label="연습할 글씨 입력"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "지노");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.form.requestSubmit();
  return true;
}
```

then:

```js
() => {
  const r = document.querySelectorAll("canvas")[0].getBoundingClientRect();
  const cell = r.height / 3;
  return {
    text: [...document.querySelectorAll("p")]
      .find((p) => p.textContent === "연습할 글씨")?.nextElementSibling?.textContent,
    cols: Math.round(r.width / cell),
    saved: JSON.parse(localStorage.getItem("gino-handwriting") ?? "null"),
  };
}
```

Expected: `{ text: "지노", cols: 2, saved: { words: ["지노"], best: { 꽃씨: 3 }, last: "지노" } }` — `best` holds what Task 5 graded on this same browser profile (`{}` if that did not run there).

Reload with `browser_navigate` to `http://localhost:3000/handwriting`, then:

```js
() => ({
  textAfterReload: [...document.querySelectorAll("p")]
    .find((p) => p.textContent === "연습할 글씨")?.nextElementSibling?.textContent,
})
```

Expected: `{ textAfterReload: "지노" }`.

- [ ] **Step 5: Next word steps through custom words first**

```js
() => {
  const next = [...document.querySelectorAll("button")].find((b) =>
    b.textContent.includes("다음 글씨"),
  );
  next.click();
  return true;
}
```

then re-run the reader from Step 4 → Expected `text: "꽃씨"` (the word after "지노" in custom-first order).

- [ ] **Step 6: Commit**

```bash
git add src/data/gino.ts
git commit -m "feat(handwriting): gino hub entry"
```

---

### Task 7: Final checks

**Files:** none (verification only)

- [ ] **Step 1: Lint only the new and touched files**

Run:

```bash
npx eslint -f json src/lib/handwriting.ts src/lib/handwriting.test.ts src/components/WritingSheet.tsx src/app/handwriting/page.tsx src/data/gino.ts 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log("errors",r.reduce((a,f)=>a+f.errorCount,0),"warnings",r.reduce((a,f)=>a+f.warningCount,0));for(const f of r)for(const m of f.messages)console.log(f.filePath.replace(process.cwd()+"/",""),m.line+":"+m.column,m.ruleId,m.message.slice(0,80))})'
```

Expected: `errors 0 warnings 0`. If a rule fires, fix the code (not the rule) and re-run `npm test`.

- [ ] **Step 2: Tests and production build**

Run: `npm test 2>&1 | grep -E "^ℹ (tests|pass|fail)|^✖"`
Expected: `fail 0` — 229 existing + 23 new = 252 tests.

Run (background): `npm run build 2>&1 | grep -E "Compiled|Finished TypeScript|Generating static pages using .* \(|Failed|rror|/handwriting|/gino" | tail -12`
Expected: `✓ Compiled successfully`, `Finished TypeScript`, one `Generating static pages … (N/N)` line with equal numbers, and `○ /handwriting` in the route table.

- [ ] **Step 3: Screenshot for Dave**

In the handwriting tab draw the pen line and grade once more (Task 5 Step 5 snippets), then `browser_take_screenshot` (`scale: "css"`). The picture must show the 원고지 with the model row "꽃씨", the written line, a green frame on the written cell and the result card. Close the tab afterwards with `browser_tabs` → `close`.

- [ ] **Step 4: Wrap up**

`git status --short` shows only the untracked `.mimosa/` and `.video_agent/`; `git log --oneline -11` shows two docs commits, seven code commits and one docs-correction commit on top of `3e78596`.

End with a summary that separates what was verified locally (unit tests, synthetic pen/mouse events in Chromium, production build) from what still needs the real iPad + Apple Pencil: pressure feel, palm rejection, pencil latency, cell size, and the pressure thresholds in `TUNING` — then ask "push할까요?" and do not push.

