// 원고지 그리기와 오프스크린 종이 PNG 생성.
// 화면 시트와 AI·앨범용 종이 이미지가 같은 칸 단위·획 굵기를 쓴다.

import {
  FRAME_COLORS,
  PRACTICE_ROWS,
  SHEET_ROWS,
  frameColor,
  type HandwritingResult,
  type HandwritingTarget,
  type InkPoint,
  type Stroke,
} from "@/lib/handwriting";
import {
  PNG_MAX_CHARS,
  type LetterSummary,
  type PracticeRow,
} from "@/lib/handwriting-ai";

export interface SheetPalette {
  background: string | null;
  grid: string;
  guide: string | null;
  model: string;
  ink: string;
}

export const SCREEN_PALETTE: SheetPalette = {
  background: null,
  grid: "rgba(255,255,255,0.28)",
  guide: "rgba(255,255,255,0.10)",
  model: "rgba(254,254,254,0.85)",
  ink: "#FEFEFE",
};

export const PAPER_PALETTE: SheetPalette = {
  background: "#FFFFFF",
  grid: "#c8c8c8",
  guide: null,
  model: "#151515",
  ink: "#151515",
};

const SHEET_FONT = '"Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const PAPER_PAD = 8;
const CHECK_CELL_PX = 96;
const ALBUM_CELL_PRIMARY = 160;
const ALBUM_CELL_FALLBACK = 112;

/** 점 하나를 찍는다. */
export function drawDot(
  ctx: CanvasRenderingContext2D,
  q: InkPoint,
  cell: number,
  color: string = SCREEN_PALETTE.ink,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(q.x * cell, q.y * cell, (q.w * cell) / 2, 0, Math.PI * 2);
  ctx.fill();
}

/** 두 점 사이를 필압 굵기로 잇는다. 실시간 pointermove에서 배열 할당 없이 바로 쓴다. */
export function drawSegment(
  ctx: CanvasRenderingContext2D,
  from: InkPoint,
  to: InkPoint,
  cell: number,
  color: string = SCREEN_PALETTE.ink,
): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.lineWidth = ((from.w + to.w) / 2) * cell;
  ctx.beginPath();
  ctx.moveTo(from.x * cell, from.y * cell);
  ctx.lineTo(to.x * cell, to.y * cell);
  ctx.stroke();
}

/** 획 하나를 긋는다. 점 하나면 동그라미, 둘 이상이면 점 사이를 잇는다 — 굵기는 필압. */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  cell: number,
  color: string = SCREEN_PALETTE.ink,
): void {
  if (s.length === 0) return;
  if (s.length === 1) {
    drawDot(ctx, s[0], cell, color);
    return;
  }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  for (let i = 1; i < s.length; i++) {
    ctx.beginPath();
    ctx.moveTo(s[i - 1].x * cell, s[i - 1].y * cell);
    ctx.lineTo(s[i].x * cell, s[i].y * cell);
    ctx.lineWidth = ((s[i - 1].w + s[i].w) / 2) * cell;
    ctx.stroke();
  }
}

function drawGridAndModel(
  ctx: CanvasRenderingContext2D,
  target: HandwritingTarget,
  cell: number,
  totalRows: number,
  palette: SheetPalette,
): void {
  const cols = target.cells.length;
  const w = cols * cell;
  const h = totalRows * cell;

  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    ctx.moveTo(c * cell, 0);
    ctx.lineTo(c * cell, h);
  }
  for (let r = 0; r <= totalRows; r++) {
    ctx.moveTo(0, r * cell);
    ctx.lineTo(w, r * cell);
  }
  ctx.stroke();

  if (palette.guide) {
    ctx.strokeStyle = palette.guide;
    ctx.lineWidth = 1;
    const inset = cell * 0.1;
    ctx.beginPath();
    for (const row of PRACTICE_ROWS) {
      if (row >= totalRows) continue;
      for (let c = 0; c < cols; c++) {
        ctx.rect(c * cell + inset, row * cell + inset, cell - 2 * inset, cell - 2 * inset);
      }
    }
    ctx.stroke();
  }

  ctx.fillStyle = palette.model;
  ctx.font = `${Math.round(cell * 0.72)}px ${SHEET_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  target.cells.forEach((ch, c) => {
    if (ch !== " ") ctx.fillText(ch, (c + 0.5) * cell, cell * 0.54);
  });
}

/** 원고지: 칸 테두리, 연습 줄 가이드, 본보기 글씨, 자리 점수 테두리, AI 글자 배지. */
export function drawGuide(
  ctx: CanvasRenderingContext2D,
  target: HandwritingTarget,
  cell: number,
  result: HandwritingResult | null,
  check: LetterSummary | null = null,
  palette: SheetPalette = SCREEN_PALETTE,
): void {
  const cols = target.cells.length;
  const w = cols * cell;
  const h = SHEET_ROWS * cell;
  ctx.clearRect(0, 0, w, h);
  if (palette.background) {
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, w, h);
  }

  drawGridAndModel(ctx, target, cell, SHEET_ROWS, palette);

  for (const c of result?.cells ?? []) {
    ctx.strokeStyle = frameColor(c.placement);
    ctx.lineWidth = 4;
    ctx.strokeRect(c.col * cell + 2, c.row * cell + 2, cell - 4, cell - 4);
  }

  // AI 글자 확인 배지: 쓴 칸 오른쪽 위에 ✓(초록) 또는 ✗(분홍)
  if (check) {
    const r = Math.max(8, Math.round(cell * 0.14));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 ${Math.round(r * 1.45)}px sans-serif`;
    for (const c of check.cells) {
      const cx = (c.col + 1) * cell - r - 5;
      const cy = c.row * cell + r + 5;
      ctx.fillStyle = c.ok ? FRAME_COLORS.good : FRAME_COLORS.miss;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1A0A2E";
      ctx.fillText(c.ok ? "✓" : "✗", cx, cy + 0.5);
    }
  }
}

/** 본보기 1줄 + 쓴 연습 줄(1~2줄)을 흰 종이 PNG로 뽑는다. */
export function renderPaper(
  target: HandwritingTarget,
  strokes: readonly Stroke[],
  rows: readonly PracticeRow[],
  cell: number,
): string | null {
  const cols = target.cells.length;
  const totalRows = 1 + rows.length;
  const width = cols * cell + PAPER_PAD * 2;
  const height = totalRows * cell + PAPER_PAD * 2;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = PAPER_PALETTE.background ?? "#FFFFFF";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(PAPER_PAD, PAPER_PAD);
  drawGridAndModel(ctx, target, cell, totalRows, PAPER_PALETTE);

  // 연습 줄 영역에만 획을 그린다 — 2번 줄만 보낼 때 1번 줄의 작은 점이 본보기를 덮지 않는다
  ctx.beginPath();
  ctx.rect(-PAPER_PAD, cell, width, rows.length * cell + PAPER_PAD);
  ctx.clip();
  if (rows.length === 1 && rows[0] === 2) {
    ctx.translate(0, -cell);
  }
  for (const s of strokes) {
    drawStroke(ctx, s, cell, PAPER_PALETTE.ink);
  }
  ctx.restore();

  return canvas.toDataURL("image/png");
}

/** AI 글자 확인용 96px 종이 PNG. */
export function renderCheckPng(
  target: HandwritingTarget,
  strokes: readonly Stroke[],
  rows: readonly PracticeRow[],
): string | null {
  const png = renderPaper(target, strokes, rows, CHECK_CELL_PX);
  return png && png.length <= PNG_MAX_CHARS ? png : null;
}

/** 앨범 저장용 160px 종이 PNG. 용량이 크면 112px로 한 번 줄여 보고, 그래도 넘치면 null. */
export function renderAlbumPng(
  target: HandwritingTarget,
  strokes: readonly Stroke[],
  rows: readonly PracticeRow[],
): string | null {
  const primary = renderPaper(target, strokes, rows, ALBUM_CELL_PRIMARY);
  if (primary && primary.length <= PNG_MAX_CHARS) return primary;
  const fallback = renderPaper(target, strokes, rows, ALBUM_CELL_FALLBACK);
  if (fallback && fallback.length <= PNG_MAX_CHARS) return fallback;
  return null;
}
