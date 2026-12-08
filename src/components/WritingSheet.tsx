"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { drawDot, drawGuide, drawSegment, drawStroke } from "@/components/handwriting-art";
import {
  PRACTICE_ROWS,
  SHEET_ROWS,
  TUNING,
  cellSizePx,
  shouldAcceptPointer,
  strokeWidthPx,
  type HandwritingResult,
  type HandwritingTarget,
  type InkPoint,
  type Stroke,
} from "@/lib/handwriting";
import type { LetterSummary } from "@/lib/handwriting-ai";

interface WritingSheetProps {
  target: HandwritingTarget;
  /** 확정된 획. 실행취소·지우기는 부모가 이 목록을 바꿔서 나타낸다. */
  strokes: Stroke[];
  result: HandwritingResult | null;
  check?: LetterSummary | null;
  onStroke: (stroke: Stroke, pen: boolean) => void;
  onPenSeen: () => void;
}

/** 지금 긋고 있는 획. 좌표 기준(left/top)과 ctx를 pointerdown 때 한 번만 캐시해 move 중 레이아웃 재계산을 없앤다. */
interface ActiveStroke {
  id: number;
  stroke: Stroke;
  last: InkPoint;
  pen: boolean;
  left: number;
  top: number;
  ctx: CanvasRenderingContext2D | null;
}

interface RenderedInk {
  width: number;
  height: number;
  cell: number;
  strokes: Stroke[];
}

// touch-action은 CSS 상속이 되지 않으므로 손바닥 받침 영역과 캔버스 자체에 모두 건다.
const NO_TOUCH_STYLE: CSSProperties = {
  touchAction: "none",
  userSelect: "none",
  WebkitUserSelect: "none",
  WebkitTouchCallout: "none",
};

function pixelRatio(): number {
  return Math.min(3, window.devicePixelRatio || 1);
}

function getInkContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  return (
    canvas.getContext("2d", { desynchronized: true } as CanvasRenderingContext2DSettings) ??
    canvas.getContext("2d")
  );
}

/** 캔버스를 CSS 크기 × 배율로 맞춘다. 크기를 다시 넣으면 그림이 지워지므로 바뀔 때만 건드린다. */
function prepare(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  lowLatency = false,
): { ctx: CanvasRenderingContext2D | null; resized: boolean } {
  const ratio = pixelRatio();
  const pw = Math.round(w * ratio);
  const ph = Math.round(h * ratio);
  const resized = canvas.width !== pw || canvas.height !== ph;
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  const ctx = lowLatency ? getInkContext(canvas) : canvas.getContext("2d");
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, resized };
}

function makePoint(
  clientX: number,
  clientY: number,
  left: number,
  top: number,
  cell: number,
  pen: boolean,
  pressure: number,
): InkPoint {
  const p = pen ? Math.max(0, Math.min(1, pressure)) : 0.5;
  return {
    x: (clientX - left) / cell,
    y: (clientY - top) / cell,
    p,
    w: strokeWidthPx(p) / cell,
  };
}

export default function WritingSheet({
  target,
  strokes,
  result,
  check = null,
  onStroke,
  onPenSeen,
}: WritingSheetProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const guideRef = useRef<HTMLCanvasElement | null>(null);
  const inkRef = useRef<HTMLCanvasElement | null>(null);
  const active = useRef<ActiveStroke | null>(null);
  const penSeenRef = useRef(false);
  const penNotifiedRef = useRef(false);
  const renderedRef = useRef<RenderedInk>({ width: 0, height: 0, cell: 0, strokes: [] });

  const [cell, setCell] = useState<number>(TUNING.maxCellPx);
  const cols = target.cells.length;
  const width = cols * cell;
  const height = SHEET_ROWS * cell;

  // 네이티브 리스너를 한 번만 붙여 획 사이 재바인딩을 막기 위해 최신 값을 ref에 보관한다.
  const latestRef = useRef({ cell, width, height, strokes, onStroke, onPenSeen });
  useEffect(() => {
    latestRef.current = { cell, width, height, strokes, onStroke, onPenSeen };
  });

  // 놓인 폭에 맞춰 칸 크기를 정한다. ResizeObserver는 observe 직후 한 번 꼭 불리므로 첫 화면도 맞춰진다.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setCell(cellSizePx(cols, Math.max(0, entry.contentRect.width - 16)));
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [cols]);

  // 원고지는 글씨·크기·결과·글자 배지가 바뀔 때만 다시 그린다.
  useEffect(() => {
    const canvas = guideRef.current;
    if (!canvas) return;
    const { ctx } = prepare(canvas, width, height);
    if (ctx) drawGuide(ctx, target, cell, result, check);
  }, [target, cell, result, check, width, height]);

  // 글씨 동기화: 실시간으로 방금 그린 획이 그대로 추가된 경우엔 clearRect·전체 재드로잉을 건너뛴다.
  useEffect(() => {
    const canvas = inkRef.current;
    if (!canvas) return;
    const prev = renderedRef.current;
    const sameSurface = prev.width === width && prev.height === height && prev.cell === cell;
    const alreadyMatches =
      sameSurface &&
      prev.strokes.length === strokes.length &&
      strokes.every((s, i) => s === prev.strokes[i]);
    if (alreadyMatches) return;

    const { ctx, resized } = prepare(canvas, width, height, true);
    if (!ctx) return;

    const isPureAppend =
      sameSurface &&
      !resized &&
      strokes.length > prev.strokes.length &&
      prev.strokes.every((s, i) => s === strokes[i]);

    if (isPureAppend) {
      for (let i = prev.strokes.length; i < strokes.length; i++) {
        drawStroke(ctx, strokes[i], cell);
      }
    } else {
      ctx.clearRect(0, 0, width, height);
      for (const s of strokes) drawStroke(ctx, s, cell);
      // 재드로잉 도중 다음 획을 긋고 있다면 진행 중인 획이 지워지지 않게 다시 그린다.
      if (active.current) drawStroke(ctx, active.current.stroke, cell);
    }
    renderedRef.current = { width, height, cell, strokes: [...strokes] };
  }, [strokes, cell, width, height]);

  // 네이티브 포인터·터치 리스너: 손바닥 제스처(스크롤·줌·콜아웃·합성 마우스)를 차단하고 지연을 최소화한다.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = inkRef.current;
    if (!wrap || !canvas) return;

    const redrawCurrent = () => {
      const { width: w, height: h, cell: c, strokes: ss } = latestRef.current;
      const { ctx } = prepare(canvas, w, h, true);
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      for (const s of ss) drawStroke(ctx, s, c);
      renderedRef.current = { width: w, height: h, cell: c, strokes: [...ss] };
    };

    const finish = (a: ActiveStroke) => {
      if (a.pen && !penNotifiedRef.current) {
        penNotifiedRef.current = true;
        latestRef.current.onPenSeen();
      }
      if (a.stroke.length >= 2) {
        // 이미 캔버스에 실시간으로 그려져 있으므로, 다음 effect에서 전체 재드로잉을 건너뛰게 표시한다.
        renderedRef.current = {
          ...renderedRef.current,
          strokes: [...renderedRef.current.strokes, a.stroke],
        };
        latestRef.current.onStroke(a.stroke, a.pen);
      } else {
        redrawCurrent(); // 가만히 찍기만 한 점은 글씨가 아니니 지운다
      }
    };

    const blockTouch = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };

    const onDown = (e: PointerEvent) => {
      if (e.cancelable) e.preventDefault();
      const touchDevice = navigator.maxTouchPoints > 0;
      if (!shouldAcceptPointer(e.pointerType, touchDevice, penSeenRef.current)) return;

      const pen = e.pointerType === "pen";
      // 첫 펜슬 입력 즉시 손바닥·합성 마우스 차단을 잠근다. 안내 배지 제거(onPenSeen)는 획이 끝난 뒤 호출해 획 도중 캔버스가 위로 밀리지 않게 한다.
      if (pen) penSeenRef.current = true;

      const lost = active.current;
      if (lost) {
        active.current = null;
        finish(lost);
      }

      const { cell: c, width: w, height: h, strokes: ss } = latestRef.current;
      const rect = canvas.getBoundingClientRect();
      const q = makePoint(e.clientX, e.clientY, rect.left, rect.top, c, pen, e.pressure);
      if (q.y < PRACTICE_ROWS[0]) return; // 본보기 줄에는 쓰지 않는다

      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // 이미 뗀 포인터라 캡처에 실패해도 그리는 데는 지장이 없다
      }

      const { ctx, resized } = prepare(canvas, w, h, true);
      if (resized && ctx) {
        for (const s of ss) drawStroke(ctx, s, c);
      }
      active.current = { id: e.pointerId, stroke: [q], last: q, pen, left: rect.left, top: rect.top, ctx };
      if (ctx) drawDot(ctx, q, c);
    };

    const onMove = (e: PointerEvent) => {
      const a = active.current;
      if (!a || a.id !== e.pointerId) return;
      if (e.cancelable) e.preventDefault();
      const c = latestRef.current.cell;
      const merged = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      const samples = merged.length > 0 ? merged : [e];
      const ctx = a.ctx;
      for (const s of samples) {
        const q = makePoint(s.clientX, s.clientY, a.left, a.top, c, a.pen, s.pressure);
        a.stroke.push(q);
        if (ctx) drawSegment(ctx, a.last, q, c);
        a.last = q;
      }
    };

    const onUp = (e: PointerEvent) => {
      const a = active.current;
      if (!a || a.id !== e.pointerId) return;
      active.current = null;
      finish(a);
    };

    wrap.addEventListener("touchstart", blockTouch, { passive: false });
    wrap.addEventListener("touchmove", blockTouch, { passive: false });
    wrap.addEventListener("gesturestart", blockTouch, { passive: false });
    wrap.addEventListener("gesturechange", blockTouch, { passive: false });
    wrap.addEventListener("selectstart", blockTouch);
    wrap.addEventListener("contextmenu", blockTouch);
    canvas.addEventListener("pointerdown", onDown, { passive: false });
    canvas.addEventListener("pointermove", onMove, { passive: false });
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);

    return () => {
      wrap.removeEventListener("touchstart", blockTouch);
      wrap.removeEventListener("touchmove", blockTouch);
      wrap.removeEventListener("gesturestart", blockTouch);
      wrap.removeEventListener("gesturechange", blockTouch);
      wrap.removeEventListener("selectstart", blockTouch);
      wrap.removeEventListener("contextmenu", blockTouch);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      className="w-full rounded-3xl px-2 py-5"
      style={NO_TOUCH_STYLE}
    >
      <div className="relative mx-auto" style={{ ...NO_TOUCH_STYLE, width, height }}>
        <canvas
          ref={guideRef}
          aria-hidden
          className="absolute inset-0"
          style={{ ...NO_TOUCH_STYLE, width, height }}
        />
        <canvas
          ref={inkRef}
          aria-label="원고지 — 이 위에 글씨를 써요"
          className="absolute inset-0 cursor-crosshair"
          style={{ ...NO_TOUCH_STYLE, width, height }}
        />
      </div>
    </div>
  );
}
