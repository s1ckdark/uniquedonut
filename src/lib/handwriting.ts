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
  lineLikeThin: 0.25, // 시선에서 수직으로 퍼진 폭/chord — 이 이하여도 곧은 획 (물결치는 선)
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

/**
 * 글씨 입력으로 받을 포인터인지 판정한다.
 * - 터치(손가락·손바닥)는 항상 거절한다.
 * - 아이패드 같은 터치 기기이거나 펜슬을 한 번이라도 쓴 세션에서는
 *   사파리가 터치 옆에서 합성하는 "mouse" 이벤트까지 막기 위해 "pen"만 받는다.
 */
export function shouldAcceptPointer(
  pointerType: string,
  touchDevice: boolean,
  penSeen: boolean,
): boolean {
  if (pointerType === "pen") return true;
  if (pointerType === "touch") return false;
  return !touchDevice && !penSeen && pointerType === "mouse";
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
  let perpMin = Infinity;
  let perpMax = -Infinity;
  for (const q of s) {
    const perp = (q.x - a.x) * uy - (q.y - a.y) * ux;
    squares += perp * perp;
    perpMin = Math.min(perpMin, perp);
    perpMax = Math.max(perpMax, perp);
  }
  // 경로가 거의 곧거나, 물결치더라도 시선에서 얇게 붙어 있으면 곧은 획이다.
  // L자(ㄱ)·원(ㅇ)은 시선에서 멀리 벌어져 있어 제외된다.
  const thin = (perpMax - perpMin) / chord;
  const lineLike =
    arc >= TUNING.lineLikeArc &&
    (chord / arc >= TUNING.lineLikeRatio || thin <= TUNING.lineLikeThin);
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
  const only = tilt ?? baseline;
  return only === null ? null : Math.round(only);
}

/** 직선: 곧은 획만 본다 — 곡선(ㅇ, ㅁ의 활)과 삐뚤어진 직선은 구분할 수 없다. */
function scoreStraightness(shapes: StrokeShape[]): number | null {
  const lines = shapes.filter((s) => s.lineLike);
  return lines.length
    ? Math.round(mean(lines.map((s) => down(s.wobble, TUNING.wobbleFree, TUNING.wobbleBad))))
    : null;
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
