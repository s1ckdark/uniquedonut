# Handwriting practice (`/handwriting`) — Design

**Date:** 2026-12-08
**Status:** Approved (Dave: "gino 섹션에 글씨에 대한 보정을 연습하는 섹션을 만들면
어떨까?"; picked: direct input + default list, form-only scoring, model row
+ 2 empty rows)
**Route:** `/handwriting` + a `/gino` hub card. Entirely client-side — no
API, no D1.

## Goal

Let Gino practise writing Korean neatly on an iPad with an Apple Pencil:
write a word or sentence on a 원고지-style sheet and get scored on four
form criteria — stroke weight (굵기), levelness (수평), straightness
(직선), placement in the cell (자리).

Whether the letters are *correct* is not judged: that needs handwriting
recognition. The model row stays visible so he can compare himself and
choose to redo or move on.

## Non-goals

- Handwriting / glyph recognition (needs an ML model).
- Leaderboard submission — scores depend on the device and the pencil, so
  they are not comparable.
- Finger / touch drawing (ignored, so a resting palm cannot leave marks).
- Tracing mode, per-cell eraser, a dedicated model font — later if asked.

## Page flow

Hub card `{ slug: "handwriting", name: "글씨 연습", description: "아이패드 +
펜슬으로 바르게 써보기", href: "/handwriting", emoji: "✍️" }`.

1. **Target bar** — the current text, `📋 목록` (default list + saved
   custom words) and `✏️ 직접 입력`.
2. **Sheet** — a model row (read-only) above two empty writable rows.
3. **Buttons** — `↩️ 실행취소`, `🧹 지우기`, `✅ 채점 받기`, `➡️ 다음 글씨`.
4. **Result card** — stars, the four criteria, one coaching line.

### Target text (`normalizeTarget`)

- Trim, collapse runs of whitespace to one space.
- Reject empty input and anything longer than `TARGET_MAX = 12` cells
  ("12칸까지 써요").
- One cell per character (Hangul syllable, Latin letter, digit,
  punctuation alike — a deliberate v1 simplification). Each space is one
  empty cell, as on real 원고지.
- Cells are counted as code points, not UTF-16 units.

### Default list and storage

- Default list = the 30 `DICTATION_BANK` words, `words` tier first.
- `localStorage["gino-handwriting"] = { words: string[], best: Record<string, number>, last: string | null }`
  — custom words (≤ 30, newest first), the best star count per text, and
  the text practised last. Storage is read as an external store
  (`useSyncExternalStore`), so no mount effect is needed. Any storage
  failure is ignored.
- `➡️ 다음 글씨` steps through custom words first and then the default
  list, wrapping. On load the page shows the last practised text, or the
  first default word.

## Device notice

The page cannot know a pencil exists until the pencil touches the screen,
so the notice follows what has been seen:

| Situation | Notice |
| --- | --- |
| `navigator.maxTouchPoints === 0` (desktop) | "✏️ 이 연습은 아이패드 + Apple Pencil이 필요해요 — 마우스로 돌려볼 수 있지만 굵기는 채점하지 않아요" |
| touch device, no pen seen yet | "🖊 Apple Pencil으로 써보세요 — 손가락으로는 그려지지 않아요" |
| first `pen` pointerdown seen | no notice |

The third row applies on every device, desktops included: a Mac with a
pen tablet loses the notice too, so the "굵기는 채점하지 않아요" line is
never shown above a scored thickness.

The sheet accepts `pen` and `mouse` pointers only; `touch` is ignored. The
mouse path exists for development and for Dave's desktop browser. The
server renders no notice; the client reads `navigator.maxTouchPoints`
through `useSyncExternalStore`, so hydration markup matches and an iPad
never flashes the desktop notice.

## Drawing layer (`src/components/WritingSheet.tsx`)

- Two stacked `<canvas>` elements sized in CSS px with a backing store of
  CSS size × `devicePixelRatio` (capped at 3): a **guide canvas** (grid,
  model glyphs, inner guide squares, result frames) and an **ink canvas**.
  The guide is redrawn only when text, size or result changes.
- `cellSizePx(n, availableWidth) = clamp(availableWidth / n, 52, 88)`,
  floored — 12 cells fit one iPad row in both orientations.
- Input is Pointer Events on the ink canvas with `touch-action: none`:
  - `pointerdown` with `pointerType` `pen` or `mouse` starts a stroke and
    calls `setPointerCapture`; only the first pointer id is tracked.
  - `pointermove` appends every sample of
    `event.getCoalescedEvents?.() ?? [event]` (Safari has the method from
    18.2; `pointerrawupdate` is unsupported in Safari and is not used).
  - `pointerup` / `pointercancel` ends the stroke; a cancelled stroke is
    kept when it has ≥ 2 points.
  - Hover (`buttons === 0`, no active stroke) never draws.
- A point is `{ x, y, p, w }` in **cell units**: x and y are measured
  from the sheet's top-left and divided by the cell size, `p` is pressure
  (0–1; `0.5` for a mouse, which carries no pressure), `w` is the stroke
  width in cell units. Cell units keep the ink inside its cells across
  resize and rotation.
- Rendering: each segment is a line with round caps and joins and
  `lineWidth = MIN_W + (MAX_W − MIN_W) · p` (`MIN_W = 1.5`, `MAX_W = 9`
  CSS px). Segments are drawn incrementally while the pointer moves; a
  full redraw happens on undo, clear and resize.
- The sheet owns the in-progress stroke and commits it through
  `onStroke(stroke, pen)` on pointer up; the page owns the stroke list
  (undo pops, clear empties) and passes it back as a prop.
- A stroke that ends with fewer than two points is not a stroke: it is
  not committed, and the dot it left on the canvas is erased.
- A `pointerdown` from a pen or a mouse while a stroke is still active
  means the earlier `pointerup` was lost (a pen cannot go down while it
  is down). The sheet ends the old stroke and starts the new one, so the
  sheet never stops taking input.

## Scoring (`scoreHandwriting` in `src/lib/handwriting.ts`)

Pure function of `(strokes, cols, penUsed)`. All math is in cell units:
the sheet is `cols` cells wide and 3 rows tall, and cell `(col, row)`
covers `[col, col+1] × [row, row+1]`. Only rows 1 and 2 are practice rows.

Two helpers, both clamped to 20–100:

- `down(v, lo, hi)` — 100 at `v ≤ lo`, 20 at `v ≥ hi`, linear between.
- `band(v, okLo, okHi, badLo, badHi)` — 100 inside `[okLo, okHi]`,
  falling linearly to 20 at `badLo` below and `badHi` above.

Every threshold below is an entry in one `TUNING` object. The values are
educated guesses made without a real pencil and are expected to change
after Gino's first sessions — especially the pressure range.

### 1. Ink to cells

Each point belongs to the practice cell that contains it. A cell is
**written** when the arc length inside it is ≥ 0.15, summed over
consecutive point pairs of the same stroke that both lie in that cell.
Ink in the model row or outside the sheet is ignored. If no cell is
written the function returns `null` ("먼저 글씨를 써보세요!").

### 2. 자리 — placement, per written cell

The cell's bounding box is inflated by half the widest stroke in it.

| Measure | Definition | Score |
| --- | --- | --- |
| `c` centre offset | distance from bbox centre to cell centre | `down(c, 0.08, 0.25)` |
| `size` | max(bbox width, bbox height) | `band(size, 0.35, 0.85, 0.15, 1.15)` |
| `spill` | bbox extent outside the cell, summed over four sides | `max(20, 100 − 400·spill)` |

`placement = 0.45·centre + 0.35·size + 0.20·spill`. The criterion is the
mean over written cells; its sub-reason is the lowest of the three terms
(`center`, `small`, `big`, `spill`).

### 3. Stroke classes

For each stroke over all of its points: `arc` is its path length, `chord`
the start-to-end distance, `θ = atan2(|dy|, |dx|)` in degrees and
`axisAngle = min(θ, 90 − θ)`.

- **line-like** — `arc ≥ 0.25` and either `chord / arc ≥ 0.80` or
  `perpendicular extent / chord ≤ 0.25`. The second clause keeps a shaky
  line a line: its path wanders, so `chord / arc` drops, but it stays
  thin. An L-shape (ㄱ) or a loop (ㅇ) is wide from its chord and is
  excluded.
- **axis line** — line-like with `axisAngle ≤ 35°`; horizontal when
  `θ ≤ 45°`, otherwise vertical. Diagonals are never judged for levelness,
  so strokes of ㅅ are not penalised.
- `wobble` — RMS perpendicular distance of the points from the chord,
  divided by the chord.

### 4. 수평 — levelness

- Line tilt: `down(axisAngle, 3, 15)` per axis line, averaged.
- Baseline drift: per practice row with ≥ 2 written cells, the standard
  deviation of the written cells' bbox-centre y, scored
  `down(drift, 0.04, 0.15)`, averaged over such rows.

`levelness = 0.7·tilt + 0.3·baseline` when both exist, whichever exists
otherwise, `null` when neither does.

### 5. 직선 — straightness

`down(wobble, 0.025, 0.10)` averaged over line-like strokes; `null` when
there is none. Curves (ㅇ, the arc of ㅁ) are not judged — without knowing
the glyph, a curve and a crooked line cannot be told apart.

### 6. 굵기 — thickness (pen only, otherwise `null`)

Judged only when every committed stroke of the attempt came from a pen.
One mouse or trackpad stroke makes the criterion `null` for that
attempt, because its pressure is a constant and says nothing.

Mid points are all points except the first and last 3 of each stroke, so
the natural pressure ramp at touch-down and lift-off is not counted; a
stroke with ≤ 6 points contributes all of its points.
`m` = mean pressure, `cv` = standard deviation / mean (infinite when
`m = 0`), `g` = share of mid points with `p < 0.03`.

| Measure | Score |
| --- | --- |
| pressure level `m` | `band(m, 0.12, 0.75, 0.04, 1.0)` |
| consistency `cv` | `down(cv, 0.25, 0.60)` |
| gaps `g` | `down(g, 0.02, 0.15)` |

`thickness = 0.4·level + 0.4·consistency + 0.2·gaps`. Sub-reason is the
lowest term: `light` (`m < 0.12`), `heavy`, `uneven`, `gaps`.

### 7. Total, stars, tip

- `total` = mean of the non-null criteria.
- Stars: `≥ 85` → 3, `≥ 65` → 2, else 1.
- `tip` is the message of the lowest non-null criterion (tie order:
  thickness, levelness, straightness, placement), using its sub-reason
  where it has one:

| Reason | Message |
| --- | --- |
| thickness `light` / `heavy` | "조금 더 힘주어 써보요 💪" / "살살, 보드랍게 써보세요 🪶" |
| thickness `uneven` / `gaps` | "끝까지 같은 힘으로 써보요" / "선이 끊기지 않게 이어서 써보요" |
| levelness | "가로획은 수평으로, 세로획은 곧게 세워서 써보요 📏" |
| straightness | "선을 한 번에 쓱 곧게 그어요 ✏️" |
| placement `center` / `small` | "글자가 칸 가운데에 오게 써보요 🏠" / "칸에 꽉 차게 큼직하게 써보요" |
| placement `big` / `spill` | "칸 안에 들어오게 조금 작게 써보요" / "선이 칸 밖으로 나가지 않게 조심해요" |

### 8. Result

```ts
interface HandwritingResult {
  criteria: {
    thickness: number | null;   // null when not written with a pen
    levelness: number | null;   // null when nothing evaluable
    straightness: number | null;
    placement: number;
  };
  total: number;
  stars: 1 | 2 | 3;
  tip: string;
  cells: Array<{                     // written cells only
    col: number; row: number;        // where the cell is
    placement: number;               // its 자리 score, 20–100
    reason: "center" | "small" | "big" | "spill";
  }>;
}
```

Each written cell gets a frame on the guide canvas: green at `≥ 80`,
yellow at `≥ 55`, red below.

## Result card

`⭐⭐⭐ 멋져요!` / `⭐⭐ 좋아요!` / `⭐ 다시 해볼까?`, the total, one row per
criterion (label + score bar; thickness shows "🖊 Apple Pencil이 필요해요"
when null), the tip, then `🔄 지우고 다시` and `➡️ 다음 글씨`. The best star
count for the text is saved when it improves.

## Files

| File | Responsibility |
| --- | --- |
| `src/lib/handwriting.ts` | Pure: types, `normalizeTarget`, `targetError`, `cellSizePx`, `strokeWidthPx`, `scoreHandwriting`, stars, tips, frame colour, `TUNING` |
| `src/lib/handwriting.test.ts` | `node:test` unit tests for everything above |
| `src/components/WritingSheet.tsx` | Client: the two canvases, pointer input, drawing, result frames |
| `src/app/handwriting/page.tsx` | Client: notice, target bar, sheet, buttons, result card, storage |
| `src/data/gino.ts` | Hub card |

## Error handling

- Invalid target text → inline message, current text unchanged.
- `pointercancel` → the stroke is kept when it has ≥ 2 points.
- Resize or rotation → the sheet re-lays out and the ink stays in its
  cells because points are in cell units.
- Storage unavailable → ignored.
- Nothing written → "먼저 글씨를 써보세요!" and no result.

## Testing

- **Unit (TDD, `node:test`)** — `normalizeTarget` (trim, collapse, empty,
  12-cell limit, space cells, emoji counted once); `cellSizePx` (fits
  width, clamps both ways); scoring with synthetic strokes:
  - placement: centred glyph scores high; shifted ink, tiny ink, oversized
    ink and ink spilling into a neighbour each lower it, and the
    sub-reason follows the worst term;
  - levelness: a level line and a plumb line score 100, a 20° tilt scores
    low, a 45° diagonal is not judged, drifting rows lower the baseline;
  - straightness: a clean line scores 100, a wobbly line and a bowed line
    score low, an arc is not judged;
  - thickness: even pen pressure scores high; faint, heavy, fading and
    broken pressure score low with matching sub-reasons; mouse → `null`;
  - total, stars, tip (lowest criterion wins, tie order), `null` when
    nothing is written.
- **Page** — synthetic `pen` pointer events (with pressure) and a real
  mouse in the browser: ink appears on the canvas, buttons work, the
  result card shows, storage round-trips.
- **On-device acceptance (Dave / Gino, iPad + Apple Pencil)** — pressure
  feel, palm rejection, pencil latency and cell size. None of this can be
  verified locally.

## As-built notes (2026-12-08)

The sections above describe what was built. These points changed while it
was being built, each one found by the plan's own verification:

- Line-like gained the `perpendicular extent / chord ≤ 0.25` clause.
  With `chord / arc` alone, a shaky line (chord/arc ≈ 0.63) counted as a
  curve and was never scored for straightness.
- `scoreLevelness` rounds on every path. The tilt-only and baseline-only
  paths returned raw values, and the result card showed
  `수평 53.33333333333334`.
- Thickness follows the strokes' pointer types, not a page-wide "a pen
  was seen" flag. With the flag, a mouse stroke drawn after a pen stroke
  was scored on thickness.
- The notice rule of the table applies to desktops as well as touch
  devices.
- Criteria are whole numbers; `cells` carry a `reason` per cell.
- `npm test` runs through tsx, which does not type-check. A test in the
  plan passed for the wrong reason until `npx tsc --noEmit` flagged it.
