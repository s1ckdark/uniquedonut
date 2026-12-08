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

/** 지금 긋고 있는 획. id는 포인터 id — 끼어드는 다른 포인터를 받지 않는다. */
interface ActiveStroke {
  id: number;
  stroke: Stroke;
  last: InkPoint;
  pen: boolean; // 펜슬으로 쓴 획만 굵기를 채점한다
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
  const active = useRef<ActiveStroke | null>(null);
  const [cell, setCell] = useState<number>(TUNING.maxCellPx);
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
  const redrawInk = useCallback(() => {
    const canvas = inkRef.current;
    if (!canvas) return;
    const ctx = prepare(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    for (const s of strokes) drawStroke(ctx, s, cell);
  }, [strokes, cell, width, height]);
  useEffect(() => {
    redrawInk();
  }, [redrawInk]);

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

  /** 획을 끝낸다. 알림·멀티태스킹으로 끊겨도(pointercancel) 두 점 이상이면 살려 둔다. */
  function finish(a: ActiveStroke) {
    if (a.stroke.length >= 2) onStroke(a.stroke, a.pen);
    else redrawInk(); // 가만히 찍기만 한 점은 글씨가 아니니 지운다
  }

  function down(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "touch") return; // 손가락·손바닥은 받지 않는다
    // 펜이 아직 눌려 있다면 지난 획의 끝 신호를 잃은 것이다 — 먼저 끝내고 새로 시작한다
    const lost = active.current;
    if (lost) finish(lost);
    const pen = e.pointerType === "pen";
    if (pen) onPenSeen();
    const q = toPoint(e.clientX, e.clientY, pen, e.pressure);
    if (q.y < PRACTICE_ROWS[0]) return; // 본보기 줄에는 쓰지 않는다
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 이미 뗀 포인터라 캡처에 실패해도 그리는 데는 지장이 없다
    }
    active.current = { id: e.pointerId, stroke: [q], last: q, pen };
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
    finish(a);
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
