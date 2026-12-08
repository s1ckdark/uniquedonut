"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import ContentQuiz from "@/components/ContentQuiz";
import {
  TOPIC_MAX,
  lessonToQuiz,
  parseLesson,
  withJosa,
  type Lesson,
} from "@/lib/lesson";
import type { ContentTopic } from "@/lib/quiz-content";

const ACCENT = "#9775FA";
const HISTORY_KEY = "gino-lessons";
const HISTORY_MAX = 20;
const REQUEST_TIMEOUT_MS = 150_000;

const EXAMPLE_TOPICS = ["화산", "무지개", "고래", "공룡", "자석", "우주"];

/** 대기 중 단계별 메시지 — 아이가 10초 넘게 기다리는 일이 없도록. */
const WAIT_STAGES: Array<[number, string]> = [
  [30, "평소보다 오래 걸리고 있어요. AI가 열심히 만드는 중이에요 🤔"],
  [12, "거의 다 됐어요! 조금만 기다려요 🍩"],
  [7, "퀴즈를 내고 있어요 📝"],
  [3, "재미있는 설명을 쓰고 있어요 ✍️"],
  [0, "찾고 있어요 🔍"],
];

interface SavedLesson {
  topic: string;
  lesson: Lesson;
  createdAt: string;
}

/** 이 기기에 저장해 둔 학습지 — 모양이 깨진 항목은 걸러낸다. */
function loadHistory(): SavedLesson[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    const out: SavedLesson[] = [];
    for (const entry of list) {
      if (typeof entry !== "object" || entry === null) continue;
      const e = entry as Record<string, unknown>;
      const lesson = parseLesson(e.lesson);
      if (lesson && typeof e.topic === "string" && typeof e.createdAt === "string") {
        out.push({ topic: e.topic, lesson, createdAt: e.createdAt });
      }
    }
    return out.slice(0, HISTORY_MAX);
  } catch {
    return [];
  }
}

function saveHistory(entry: SavedLesson): SavedLesson[] {
  // 같은 주제가 이미 있으면 새 것으로 바꾼다 (기록을 주제별로 한 장씩)
  const next = [
    entry,
    ...loadHistory().filter((s) => s.topic !== entry.topic),
  ].slice(0, HISTORY_MAX);
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // 저장 공간이 가득 차도 화면에는 보여준다
  }
  return next;
}

export default function AiLessonClient() {
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [waited, setWaited] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<SavedLesson | null>(null);
  const [history, setHistory] = useState<SavedLesson[]>([]);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setHistory(loadHistory());
    return () => requestRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!busy) return;
    setWaited(0);
    const started = Date.now();
    const tick = setInterval(() => setWaited(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(tick);
  }, [busy]);

  const waitMessage = useMemo(() => {
    const template = WAIT_STAGES.find(([from]) => waited >= from)?.[1] ?? WAIT_STAGES[3][1];
    return `${withJosa(topic.trim(), "이/가")} ${template}`;
  }, [waited, topic]);

  async function make(rawTopic: string) {
    const wanted = rawTopic.trim();
    if (!wanted || busy) return;
    setBusy(true);
    setError(null);
    setTopic(wanted);
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const r = await fetch("/api/ai-lesson", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: wanted.slice(0, TOPIC_MAX) }),
        signal: controller.signal,
      });
      const d = (await r.json().catch(() => ({}))) as {
        topic?: string;
        lesson?: Lesson;
        error?: string;
      };
      if (!r.ok || !d.lesson) throw new Error(d.error ?? `HTTP ${r.status}`);
      const lesson = parseLesson(d.lesson);
      if (!lesson) throw new Error("이번에는 학습지가 잘 안 만들어졌어요. 한 번만 더 눌러주세요!");
      const entry: SavedLesson = { topic: d.topic ?? wanted, lesson, createdAt: new Date().toISOString() };
      setHistory(saveHistory(entry));
      setCurrent(entry);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      if (controller.signal.aborted && e instanceof DOMException && e.name === "AbortError") {
        setError("너무 오래 걸려서 멈췄어요. 한 번만 더 눌러주세요!");
      } else {
        setError((e as Error).message);
      }
    } finally {
      clearTimeout(timer);
      if (requestRef.current === controller) requestRef.current = null;
      setBusy(false);
    }
  }

  const quizTopic = useMemo<ContentTopic | null>(
    () =>
      current
        ? {
            slug: "ai-lesson",
            name: current.lesson.title,
            emoji: "🪄",
            color: ACCENT,
            baseDifficulty: 30,
            questions: lessonToQuiz(current.lesson),
          }
        : null,
    [current],
  );

  const inputCls =
    "w-full rounded-2xl border-2 bg-black/30 px-5 py-4 text-lg font-bold text-white outline-none transition focus:border-[#9775FA]";
  const chipCls =
    "rounded-full border px-4 py-2 text-sm font-bold transition hover:scale-105 active:scale-95 cursor-pointer";

  return (
    <div className="min-h-screen bg-[#1A0A2E] text-[#FEFEFE]">
      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-6">
          <Link
            href="/gino"
            className="rounded-full bg-[#FF8C42]/15 px-4 py-2 text-sm font-bold text-[#FF8C42] transition hover:scale-105"
          >
            ← Gino
          </Link>
        </div>

        <header className="mb-8 text-center">
          <h1
            className="text-4xl font-black leading-none md:text-6xl"
            style={{
              fontFamily: "'Bungee Shade', cursive",
              color: ACCENT,
              textShadow: "0 0 20px rgba(151,117,250,0.5), 3px 3px 0px #FFD93D",
            }}
          >
            AI 학습지
          </h1>
          <p
            className="mt-3 text-lg font-bold"
            style={{ fontFamily: "'Fredoka', cursive", color: "#FFD93D" }}
          >
            궁금한 주제를 적으면 설명과 퀴즈가 쫙! 🪄
          </p>
        </header>

        {/* ---------- 주제 입력 ---------- */}
        <section
          className="rounded-3xl border-2 p-6"
          style={{ borderColor: `${ACCENT}50`, background: `${ACCENT}10` }}
        >
          <label htmlFor="lesson-topic" className="mb-2 block text-sm font-bold text-white/80">
            무엇이 궁금해요?
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id="lesson-topic"
              value={topic}
              onChange={(e) => setTopic(e.target.value.slice(0, TOPIC_MAX))}
              onKeyDown={(e) => e.key === "Enter" && void make(topic)}
              placeholder="예: 화산, 공룡, 자석"
              autoComplete="off"
              maxLength={TOPIC_MAX}
              className={`${inputCls} ${
                error ? "border-[#FF6B9D]" : "border-white/15"
              }`}
            />
            <button
              type="button"
              onClick={() => void make(topic)}
              disabled={busy || !topic.trim()}
              className="rounded-full bg-gradient-to-r from-[#9775FA] to-[#FFD93D] px-8 py-4 text-lg font-black text-black transition hover:scale-105 active:scale-95 disabled:opacity-40 cursor-pointer"
            >
              {busy ? "만드는 중…" : "만들기! 🚀"}
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {EXAMPLE_TOPICS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => void make(t)}
                disabled={busy}
                className={`${chipCls} ${
                  topic === t
                    ? "border-[#9775FA] bg-[#9775FA]/30 text-white"
                    : "border-white/15 bg-white/5 text-white/70 hover:border-[#9775FA]"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {/* ---------- 대기 ---------- */}
          {busy && (
            <div className="mt-6 rounded-2xl border border-white/10 bg-black/30 p-6 text-center" role="status">
              <div
                className="mx-auto text-6xl"
                style={{ animation: "spin-slow 2.5s linear infinite" }}
              >
                🍩
              </div>
              <p
                className="mt-4 text-lg font-bold"
                style={{ fontFamily: "'Fredoka', cursive", color: "#FFD93D" }}
              >
                {waitMessage}
              </p>
              <p className="mt-1 font-mono text-sm text-white/50">⏱ {waited}초 · 보통 10~20초 걸려요</p>
            </div>
          )}

          {/* ---------- 실패 ---------- */}
          {error && !busy && (
            <p className="mt-4 rounded-2xl border border-[#FF6B9D]/50 bg-[#FF6B9D]/15 px-4 py-3 text-center text-sm font-bold text-[#FFB3C9]">
              😅 {error}
            </p>
          )}
        </section>

        {/* ---------- 학습지 ---------- */}
        {current && (
          <article className="mt-8 rounded-3xl border-2 bg-white/5 p-6 md:p-8" style={{ borderColor: `${ACCENT}50` }}>
            <p className="mb-4 rounded-full border border-[#FFD93D]/50 bg-[#FFD93D]/10 px-3 py-1.5 text-center text-xs font-bold text-[#FFD93D]">
              🪄 AI가 만든 학습지예요. 이상한 내용은 엄마·아빠에게 물어봐요!
            </p>
            <h2
              className="text-center text-3xl font-black md:text-4xl"
              style={{ fontFamily: "'Fredoka', cursive", color: ACCENT }}
            >
              {current.lesson.title}
            </h2>
            <p className="mt-5 text-lg leading-relaxed text-white/90">{current.lesson.intro}</p>
            {current.lesson.sections.map((s) => (
              <section key={s.heading} className="mt-6">
                <h3
                  className="text-xl font-black"
                  style={{ fontFamily: "'Fredoka', cursive", color: "#FFD93D" }}
                >
                  {s.heading}
                </h3>
                <p className="mt-2 text-lg leading-relaxed text-white/90">{s.body}</p>
              </section>
            ))}
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => void make(current.topic)}
                disabled={busy}
                className="rounded-full border border-white/20 px-5 py-2 text-sm font-bold text-white/80 transition hover:border-white/60 hover:text-white disabled:opacity-40 cursor-pointer"
              >
                🔄 다시 만들기
              </button>
              <button
                type="button"
                onClick={() => {
                  setCurrent(null);
                  setTopic("");
                  setError(null);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="rounded-full border border-white/20 px-5 py-2 text-sm font-bold text-white/80 transition hover:border-white/60 hover:text-white cursor-pointer"
              >
                ✏️ 다른 주제
              </button>
            </div>

            <div className="mt-4">
              {quizTopic && <ContentQuiz key={current.createdAt + current.topic} topicSlug="ai-lesson" injected={quizTopic} />}
            </div>
          </article>
        )}

        {/* ---------- 내 기록 ---------- */}
        {history.length > 0 && (
          <section className="mt-10 rounded-3xl border border-white/10 bg-white/5 p-5">
            <h3
              className="text-lg font-black"
              style={{ fontFamily: "'Fredoka', cursive", color: "#6BCB77" }}
            >
              📚 내가 만든 학습지
            </h3>
            <p className="mt-1 text-xs text-white/50">이 기기에 {HISTORY_MAX}장까지 저장돼요 — 다시 누르면 새로 만들지 않아요</p>
            <ul className="mt-3 space-y-2">
              {history.map((s) => (
                <li key={s.topic} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCurrent(s);
                      setTopic(s.topic);
                      setError(null);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    disabled={busy}
                    className={`min-w-0 flex-1 rounded-2xl border px-4 py-3 text-left transition hover:border-[#9775FA] disabled:opacity-40 cursor-pointer ${
                      current?.topic === s.topic && current?.createdAt === s.createdAt
                        ? "border-[#9775FA] bg-[#9775FA]/20"
                        : "border-white/10 bg-black/30"
                    }`}
                  >
                    <span className="block truncate text-sm font-bold text-white">{s.lesson.title}</span>
                    <span className="block text-[11px] text-white/50">
                      {s.topic} · 퀴즈 {s.lesson.quiz.length}문제
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`"${s.lesson.title}" 기록 지우기`}
                    onClick={() => {
                      const next = history.filter((x) => x.topic !== s.topic);
                      setHistory(next);
                      try {
                        window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
                      } catch {
                        // 기록 삭제는 화면상으로라도 반영한다
                      }
                      if (current?.topic === s.topic) setCurrent(null);
                    }}
                    disabled={busy}
                    className="rounded-full bg-white/10 px-3 py-2 text-xs text-white/60 transition hover:bg-[#FF6B9D]/30 hover:text-white disabled:opacity-40 cursor-pointer"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className="mt-10 text-center text-xs text-white/30">
          🪄 AI 학습지 — Cloudflare Workers AI(Gemma 4)가 만들어요
        </footer>
      </main>
    </div>
  );
}
