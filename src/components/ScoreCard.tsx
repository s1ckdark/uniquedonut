"use client";

import {
  FRAME_COLORS,
  PRAISE,
  frameColor,
  type Criteria,
  type HandwritingResult,
} from "@/lib/handwriting";
import {
  combineScore,
  effectiveTip,
  type LetterSummary,
} from "@/lib/handwriting-ai";

const ACCENT = "#F9C74F";
const STARS: Record<1 | 2 | 3, string> = { 1: "⭐", 2: "⭐⭐", 3: "⭐⭐⭐" };
const CHEER: Record<1 | 2 | 3, string> = { 1: "다시 해볼까?", 2: "좋아요!", 3: "멋져요!" };
const CRITERIA: Array<{ key: keyof Criteria; label: string }> = [
  { key: "thickness", label: "✏️ 굵기" },
  { key: "levelness", label: "📏 수평" },
  { key: "straightness", label: "📐 직선" },
  { key: "placement", label: "🏠 자리" },
];

export type LetterCheckState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "done"; summary: LetterSummary }
  | { status: "failed" }
  | { status: "offline" }
  | { status: "quota" };

export type AlbumSaveNotice =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "too-large" }
  | { status: "failed" };

interface ScoreCardProps {
  result: HandwritingResult;
  bestStars?: 1 | 2 | 3;
  isNewBest: boolean;
  aiEnabled: boolean;
  letterCheck: LetterCheckState;
  onRetryCheck: () => void;
  albumNotice: AlbumSaveNotice;
}

export default function ScoreCard({
  result,
  bestStars,
  isNewBest,
  aiEnabled,
  letterCheck,
  onRetryCheck,
  albumNotice,
}: ScoreCardProps) {
  const showLetters = aiEnabled && letterCheck.status !== "idle";
  const isChecking = aiEnabled && letterCheck.status === "checking";
  const isProvisional =
    aiEnabled &&
    (letterCheck.status === "failed" ||
      letterCheck.status === "offline" ||
      letterCheck.status === "quota");
  const verified =
    aiEnabled && letterCheck.status === "done"
      ? combineScore(result.total, letterCheck.summary)
      : null;

  const displayStars = verified ? verified.stars : result.stars;
  const tipText = isChecking
    ? result.tip === PRAISE
      ? "잠깐만요, 글자 모양도 같이 보고 있어요 ✏️"
      : result.tip
    : effectiveTip(result.tip, letterCheck.status === "done" ? letterCheck.summary : null);

  return (
    <section
      className="mt-6 rounded-3xl border-2 bg-white/5 p-6"
      style={{ borderColor: `${ACCENT}50` }}
    >
      <p
        className="text-center text-2xl font-black"
        style={{ fontFamily: "'Fredoka', cursive" }}
      >
        {isChecking
          ? "🔍 글자를 확인하고 있어요…"
          : `${STARS[displayStars]} ${CHEER[displayStars]}`}
      </p>

      <p className="mt-1 flex flex-wrap items-center justify-center gap-2 text-center text-sm font-bold text-white/70">
        <span>
          {isChecking
            ? `형태 ${result.total}점`
            : verified
              ? letterCheck.status === "done" &&
                letterCheck.summary.ok < letterCheck.summary.total
                ? `${verified.total}점 (형태 ${result.total} × 글자 ${letterCheck.summary.ok}/${letterCheck.summary.total})`
                : `${verified.total}점`
              : isProvisional
                ? `형태 ${result.total}점 (임시)`
                : `${result.total}점`}
          {bestStars ? ` · 내 최고 ${STARS[bestStars]}` : ""}
        </span>
        {!isChecking && !isProvisional && isNewBest && (
          <span
            className="rounded-full border px-2.5 py-0.5 text-xs font-black"
            style={{ borderColor: ACCENT, background: `${ACCENT}20`, color: ACCENT }}
          >
            🏆 최고 점수!
          </span>
        )}
      </p>

      {isProvisional && (
        <p className="mt-1 text-center text-xs font-bold text-white/60">
          글자 확인이 끝나야 최고 기록과 앨범에 남아요
        </p>
      )}

      <ul className="mt-4 space-y-2">
        {CRITERIA.map(({ key, label }) => {
          const value = result.criteria[key];
          return (
            <li key={key} className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-sm font-bold">{label}</span>
              {value === null ? (
                <span className="text-xs font-bold text-white/60">
                  {key === "thickness"
                    ? "🖊 Apple Pencil이 필요해요"
                    : "곧은 획이 없어 채점하지 않았어요"}
                </span>
              ) : (
                <>
                  <div className="h-3 flex-1 overflow-hidden rounded-full bg-black/40">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${value}%`, background: frameColor(value) }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-sm">{value}</span>
                </>
              )}
            </li>
          );
        })}

        {showLetters && (
          <li className="border-t border-white/10 pt-2">
            <div className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-sm font-bold">🔤 글자</span>
              {letterCheck.status === "checking" && (
                <span className="text-xs font-bold text-white/70">
                  AI 선생님이 글자를 살펴보고 있어요…
                </span>
              )}
              {letterCheck.status === "done" && (
                <>
                  <div className="h-3 flex-1 overflow-hidden rounded-full bg-black/40">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${
                          letterCheck.summary.total > 0
                            ? Math.round(
                                (letterCheck.summary.ok / letterCheck.summary.total) * 100,
                              )
                            : 0
                        }%`,
                        background:
                          letterCheck.summary.ok === letterCheck.summary.total
                            ? FRAME_COLORS.good
                            : letterCheck.summary.ok > 0
                              ? FRAME_COLORS.check
                              : FRAME_COLORS.miss,
                      }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-sm">
                    {letterCheck.summary.ok}/{letterCheck.summary.total}
                  </span>
                </>
              )}
              {letterCheck.status === "offline" && (
                <span className="text-xs font-bold text-white/70">
                  오프라인이라 글자를 확인할 수 없어요
                </span>
              )}
              {letterCheck.status === "quota" && (
                <span className="text-xs font-bold text-white/70">
                  내일 다시 확인할 수 있어요.
                </span>
              )}
              {letterCheck.status === "failed" && (
                <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white/70">
                    AI 선생님이 지금 쉬고 있어요. 형태 점수만 임시로 보여드려요.
                  </span>
                  <button
                    type="button"
                    onClick={onRetryCheck}
                    className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white transition hover:border-[#F9C74F] cursor-pointer"
                  >
                    다시 확인
                  </button>
                </div>
              )}
            </div>
            {letterCheck.status === "done" && (
              <p className="mt-1.5 pl-23 text-xs font-bold text-white/80">
                {letterCheck.summary.ok === letterCheck.summary.total
                  ? "글자도 모두 바르게 써졌어요! 🔤"
                  : "✗ 칸은 본보기와 달라요. 다시 써보세요."}
              </p>
            )}
          </li>
        )}
      </ul>

      <p
        className="mt-4 rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-center text-sm font-bold"
        style={{ color: ACCENT }}
      >
        {tipText}
      </p>

      {albumNotice.status === "saved" && (
        <p className="mt-3 text-center text-xs font-bold text-[#6BCB77]">
          🖼 앨범에 남겼어요
        </p>
      )}
      {albumNotice.status === "too-large" && (
        <p className="mt-3 text-center text-xs font-bold text-[#FFB3C9]">
          그림이 너무 커서 앨범에 남기지 못했어요
        </p>
      )}
      {albumNotice.status === "failed" && (
        <p className="mt-3 text-center text-xs font-bold text-[#FFB3C9]">
          앨범에 저장하지 못했어요
        </p>
      )}
    </section>
  );
}
