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
