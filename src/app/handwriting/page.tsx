"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import AlbumPanel from "@/components/AlbumPanel";
import ScoreCard, { type AlbumSaveNotice, type LetterCheckState } from "@/components/ScoreCard";
import WritingSheet from "@/components/WritingSheet";
import { renderAlbumPng, renderCheckPng } from "@/components/handwriting-art";
import {
  CUSTOM_MAX,
  DEFAULT_WORDS,
  HANDWRITING_TIERS,
  adoptGalleryFromUrl,
  hasTouch,
  parseSaved,
  postAlbumEntry,
  readAdoptedLink,
  readGallery,
  readSavedRaw,
  recordGradeBest,
  requestLetterCheck,
  subscribeStorage,
  writeSaved,
} from "@/components/handwriting-store";
import { DICTATION_BANK } from "@/lib/dictation";
import { HANDWRITING_AI_ENABLED } from "@/lib/feature-flags";
import {
  PRACTICE_ROWS,
  normalizeTarget,
  scoreHandwriting,
  targetError,
  type HandwritingResult,
  type HandwritingTarget,
  type Stroke,
} from "@/lib/handwriting";
import { combineScore, type PracticeRow } from "@/lib/handwriting-ai";
import { ALBUM_MIN_TOTAL } from "@/lib/handwriting-album";

const ACCENT = "#F9C74F";
const NO_INK = "먼저 글씨를 써보세요!";
const FALLBACK: HandwritingTarget = { text: "꽃씨", cells: ["꽃", "씨"] };
const DESKTOP_NOTICE =
  "✏️ 이 연습은 아이패드 + Apple Pencil이 필요해요 — 마우스로 돌려볼 수 있지만 굵기는 채점하지 않아요";
const PENCIL_NOTICE = "🖊 Apple Pencil으로 써보세요 — 손가락으로는 그려지지 않아요";

interface InkMark {
  stroke: Stroke;
  pen: boolean;
}

interface GradeSnapshot {
  target: HandwritingTarget;
  rows: PracticeRow[];
  result: HandwritingResult;
  checkPng: string | null;
  canReachAlbum: boolean;
  albumPng: string | null;
}

const pill = (on: boolean): string =>
  `rounded-full border px-4 py-2 text-sm font-bold transition hover:scale-105 active:scale-95 cursor-pointer ${
    on
      ? "border-[#F9C74F] bg-[#F9C74F]/30 text-white"
      : "border-white/15 bg-white/5 text-white/80 hover:border-[#F9C74F]"
  }`;

export default function HandwritingPage() {
  const raw = useSyncExternalStore(subscribeStorage, readSavedRaw, () => null);
  const saved = useMemo(() => parseSaved(raw), [raw]);
  const gallery = useSyncExternalStore(subscribeStorage, readGallery, () => null);
  const openedByLink = useSyncExternalStore(subscribeStorage, readAdoptedLink, () => false);
  const touch = useSyncExternalStore(subscribeStorage, hasTouch, () => null);

  const [chosen, setChosen] = useState<string | null>(null);
  const [panel, setPanel] = useState<"none" | "list" | "input">("none");
  const [albumToggle, setAlbumToggle] = useState<boolean | null>(null);
  const [albumRefresh, setAlbumRefresh] = useState(0);
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [ink, setInk] = useState<InkMark[]>([]);
  const [result, setResult] = useState<HandwritingResult | null>(null);
  const [isNewBest, setIsNewBest] = useState(false);
  const [letterCheck, setLetterCheck] = useState<LetterCheckState>({ status: "idle" });
  const [albumNotice, setAlbumNotice] = useState<AlbumSaveNotice>({ status: "idle" });
  const [gradeError, setGradeError] = useState<string | null>(null);
  const [penSeen, setPenSeen] = useState(false);

  const checkSeqRef = useRef(0);
  const checkAbortRef = useRef<{ controller: AbortController; keepForAlbum: boolean } | null>(null);
  const gradeSnapRef = useRef<GradeSnapshot | null>(null);

  useEffect(() => {
    adoptGalleryFromUrl();
    return () => {
      if (checkAbortRef.current && !checkAbortRef.current.keepForAlbum) {
        checkAbortRef.current.controller.abort();
      }
    };
  }, []);

  const words = useMemo(
    () => [...saved.words, ...DEFAULT_WORDS.filter((w) => !saved.words.includes(w))],
    [saved.words],
  );
  const strokes = useMemo(() => ink.map((mark) => mark.stroke), [ink]);
  const penInk = ink.length > 0 && ink.every((mark) => mark.pen);
  const text = chosen ?? saved.last ?? DEFAULT_WORDS[0];
  const target = useMemo(() => normalizeTarget(text) ?? FALLBACK, [text]);
  const showAlbum = albumToggle ?? openedByLink;
  const notice = !penSeen && touch !== null ? (touch ? PENCIL_NOTICE : DESKTOP_NOTICE) : null;
  const best = saved.best[text] as 1 | 2 | 3 | undefined;

  function discardGrade() {
    checkSeqRef.current += 1;
    if (checkAbortRef.current && !checkAbortRef.current.keepForAlbum) {
      checkAbortRef.current.controller.abort();
      checkAbortRef.current = null;
    }
    gradeSnapRef.current = null;
    setResult(null);
    setIsNewBest(false);
    setLetterCheck({ status: "idle" });
    setAlbumNotice({ status: "idle" });
    setGradeError(null);
  }

  function start(nextText: string, nextWords: string[] = saved.words) {
    writeSaved({ ...saved, words: nextWords, last: nextText });
    setChosen(nextText);
    setPanel("none");
    setInk([]);
    discardGrade();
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

  async function saveAlbum(word: string, total: number, letters: string | null, png: string | null, seq: number) {
    const status = await postAlbumEntry({ text: word, total, letters, png });
    if (status === "saved") setAlbumRefresh((n) => n + 1);
    if (status !== "not-better" && checkSeqRef.current === seq) setAlbumNotice({ status });
  }

  async function runCheckAndSave(snap: GradeSnapshot, seq: number) {
    if (!snap.checkPng) {
      if (checkSeqRef.current === seq) setLetterCheck({ status: "failed" });
      return;
    }
    if (checkSeqRef.current === seq) setLetterCheck({ status: "checking" });
    const controller = new AbortController();
    checkAbortRef.current = { controller, keepForAlbum: snap.canReachAlbum };
    const outcome = await requestLetterCheck(
      { text: snap.target.text, rows: snap.rows, png: snap.checkPng, written: snap.result.cells },
      controller,
    );
    if (checkAbortRef.current?.controller === controller) checkAbortRef.current = null;
    if (outcome.status !== "done") {
      if (checkSeqRef.current === seq) setLetterCheck(outcome);
      return;
    }
    const final = combineScore(snap.result.total, outcome.summary);
    const newBest = recordGradeBest(parseSaved(readSavedRaw()), snap.target.text, final.total, final.stars);
    if (checkSeqRef.current === seq) {
      setIsNewBest(newBest);
      setLetterCheck(outcome);
    }
    if (newBest && final.total >= ALBUM_MIN_TOTAL) {
      await saveAlbum(snap.target.text, final.total, `${outcome.summary.ok}/${outcome.summary.total}`, snap.albumPng, seq);
    }
  }

  function retryCheck() {
    const snap = gradeSnapRef.current;
    if (!snap || !HANDWRITING_AI_ENABLED) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setLetterCheck({ status: "offline" });
      return;
    }
    checkSeqRef.current += 1;
    void runCheckAndSave(snap, checkSeqRef.current);
  }

  function grade() {
    if (result) {
      const retryable = letterCheck.status === "failed" || letterCheck.status === "offline" || letterCheck.status === "quota";
      if (HANDWRITING_AI_ENABLED && retryable) retryCheck();
      return;
    }
    const r = scoreHandwriting(strokes, target.cells.length, penInk);
    if (!r) {
      setGradeError(NO_INK);
      return;
    }
    setGradeError(null);
    setResult(r);
    setAlbumNotice({ status: "idle" });

    const rows = PRACTICE_ROWS.filter((row) => r.cells.some((c) => c.row === row)) as PracticeRow[];
    const online = typeof navigator === "undefined" || navigator.onLine;
    const canReachAlbum = r.total >= ALBUM_MIN_TOTAL;
    const albumPng = canReachAlbum ? renderAlbumPng(target, strokes, rows) : null;

    if (!HANDWRITING_AI_ENABLED) {
      const newBest = recordGradeBest(saved, text, r.total, r.stars);
      setIsNewBest(newBest);
      if (online && newBest && canReachAlbum) {
        checkSeqRef.current += 1;
        void saveAlbum(target.text, r.total, null, albumPng, checkSeqRef.current);
      }
      return;
    }

    setIsNewBest(false);
    const snap: GradeSnapshot = { target, rows, result: r, checkPng: renderCheckPng(target, strokes, rows), canReachAlbum, albumPng };
    gradeSnapRef.current = snap;
    if (!online) {
      setLetterCheck({ status: "offline" });
      return;
    }
    checkSeqRef.current += 1;
    void runCheckAndSave(snap, checkSeqRef.current);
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
          <p className="mt-2 text-lg font-bold" style={{ fontFamily: "'Fredoka', cursive", color: "#FFD93D" }}>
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
              <p className="truncate text-2xl font-black" style={{ fontFamily: "'Fredoka', cursive" }}>
                {text}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setPanel(panel === "list" ? "none" : "list")} className={pill(panel === "list")}>
                📋 목록
              </button>
              <button type="button" onClick={() => setPanel(panel === "input" ? "none" : "input")} className={pill(panel === "input")}>
                ✏️ 직접 입력
              </button>
              <button
                type="button"
                onClick={() => start(words[(words.indexOf(text) + 1) % words.length])}
                className={pill(false)}
              >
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
                        <button type="button" onClick={() => start(word)} className={pill(word === text)}>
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
              {HANDWRITING_TIERS.map(({ tier, label }) => (
                <div key={tier}>
                  <p className="mb-2 text-xs font-bold text-white/60">{label}</p>
                  <div className="flex flex-wrap gap-2">
                    {DICTATION_BANK[tier].map((entry) => (
                      <button key={entry.word} type="button" onClick={() => start(entry.word)} className={pill(entry.word === text)}>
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
            check={letterCheck.status === "done" ? letterCheck.summary : null}
            onStroke={(stroke, pen) => {
              setInk((prev) => [...prev, { stroke, pen }]);
              discardGrade();
            }}
            onPenSeen={() => setPenSeen(true)}
          />
        </section>

        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              setInk((prev) => prev.slice(0, -1));
              discardGrade();
            }}
            disabled={ink.length === 0}
            className={`${pill(false)} disabled:opacity-40 disabled:hover:scale-100`}
          >
            ↩️ 실행취소
          </button>
          <button
            type="button"
            onClick={() => {
              setInk([]);
              discardGrade();
            }}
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
          <button type="button" onClick={() => setAlbumToggle(!showAlbum)} className={pill(showAlbum)}>
            🖼 내 글씨 앨범
          </button>
        </div>
        {gradeError && (
          <p className="mt-3 text-center text-sm font-bold text-[#FFB3C9]">😅 {gradeError}</p>
        )}

        {showAlbum && (
          <AlbumPanel
            gallery={gallery}
            refreshKey={albumRefresh}
            onClose={() => setAlbumToggle(false)}
          />
        )}

        {result && (
          <ScoreCard
            result={result}
            bestStars={best}
            isNewBest={isNewBest}
            aiEnabled={HANDWRITING_AI_ENABLED}
            letterCheck={letterCheck}
            onRetryCheck={retryCheck}
            albumNotice={albumNotice}
          />
        )}
      </main>
    </div>
  );
}
