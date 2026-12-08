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

/** 쓴 획 하나. 펜슬인지 따로 둔다 — 마우스에는 필압이 없어 굵기를 채점할 수 없다. */
interface InkMark {
  stroke: Stroke;
  pen: boolean;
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
    // 별은 1~3만 믿는다 — 저장소에 다른 값이 섞여 있으면 표시와 기록이 어긋난다
    const best: Record<string, number> = {};
    if (s.best && typeof s.best === "object") {
      for (const [text, stars] of Object.entries(s.best)) {
        if (stars === 1 || stars === 2 || stars === 3) best[text] = stars;
      }
    }
    return {
      words: Array.isArray(s.words)
        ? s.words
            .filter((w): w is string => typeof w === "string" && normalizeTarget(w) !== null)
            .slice(0, CUSTOM_MAX)
        : [],
      best,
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
  const [ink, setInk] = useState<InkMark[]>([]);
  const [result, setResult] = useState<HandwritingResult | null>(null);
  const [gradeError, setGradeError] = useState<string | null>(null);
  const [penSeen, setPenSeen] = useState(false);

  const words = useMemo(
    () => [...saved.words, ...DEFAULT_WORDS.filter((w) => !saved.words.includes(w))],
    [saved.words],
  );
  const strokes = useMemo(() => ink.map((mark) => mark.stroke), [ink]);
  // 굵기는 모든 글씨를 펜슬로 썼을 때만 채점한다
  const penInk = ink.length > 0 && ink.every((mark) => mark.pen);
  const text = chosen ?? saved.last ?? DEFAULT_WORDS[0];
  const target = useMemo(() => normalizeTarget(text) ?? FALLBACK, [text]);
  // 펜슬을 한 번이라도 봤으면 안내는 끈다. 서버는 null(판단 보류) — 아이패드에서 데스크톱 안내가 깜빡이지 않게 한다.
  let notice: string | null = null;
  if (!penSeen && touch !== null) notice = touch ? PENCIL_NOTICE : DESKTOP_NOTICE;
  const best = saved.best[text] as 1 | 2 | 3 | undefined;

  /** 새 글씨를 놓고 캔버스를 비운다. nextWords에는 직접 입력 목록을 그대로, 또는 새 글씨를 더한 목록을 준다. */
  function start(nextText: string, nextWords: string[] = saved.words) {
    writeSaved({ words: nextWords, best: saved.best, last: nextText });
    setChosen(nextText);
    setPanel("none");
    setInk([]);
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
    const r = scoreHandwriting(strokes, target.cells.length, penInk);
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

  function addStroke(stroke: Stroke, pen: boolean) {
    setInk((prev) => [...prev, { stroke, pen }]);
    setResult(null); // 글씨가 바뀌었으니 지난 점수는 지난 것
    setGradeError(null);
  }

  function clearInk() {
    setInk([]);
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
              setInk((prev) => prev.slice(0, -1));
              setResult(null);
            }}
            disabled={ink.length === 0}
            className={`${pill(false)} disabled:opacity-40 disabled:hover:scale-100`}
          >
            ↩️ 실행취소
          </button>
          <button
            type="button"
            onClick={clearInk}
            disabled={ink.length === 0}
            className={`${pill(false)} disabled:opacity-40 disabled:hover:scale-100`}
          >
            🧹 지우기
          </button>
          <button
            type="button"
            onClick={grade}
            disabled={ink.length === 0}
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
