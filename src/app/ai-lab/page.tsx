"use client";

import Link from "next/link";
import { useState } from "react";
import { IMAGE_MODEL, TEXT_MODELS, type AiMode } from "@/lib/ai-lab";

type Cap = "text" | "image";

export default function AiLabPage() {
  const [cap, setCap] = useState<Cap>("text");
  const [model, setModel] = useState(TEXT_MODELS[0].id);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);

  const models = cap === "text" ? TEXT_MODELS : [IMAGE_MODEL];

  async function run() {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    const t0 = Date.now();
    try {
      const r = await fetch("/api/ai-lab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: cap, model, prompt }),
      });
      const d = (await r.json()) as {
        text?: string;
        image?: string;
        error?: string;
      };
      if (!r.ok || d.error) throw new Error(d.error ?? `HTTP ${r.status}`);
      if (cap === "image" && d.image) {
        setResult(d.image);
      } else if (d.text) {
        setResult(d.text);
      } else {
        throw new Error("빈 응답");
      }
      setElapsed((Date.now() - t0) / 1000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#1A0A2E] text-[#FEFEFE]">
      <main className="mx-auto max-w-3xl px-4 py-10">
        <div className="mb-10 flex items-center justify-between">
          <Link
            href="/shop"
            className="rounded-full bg-[#9775FA]/15 px-4 py-2 text-sm font-bold text-[#9775FA] transition hover:scale-105"
          >
            ← Shop
          </Link>
          <span className="rounded-full border border-neutral-800 px-3 py-1 text-[10px] font-bold text-neutral-500">
            Workers AI · 무료 플랜
          </span>
        </div>

        <header className="mb-10 text-center">
          <p className="text-5xl">🧠</p>
          <h1
            className="mt-4 text-4xl font-black leading-tight md:text-5xl"
            style={{
              fontFamily: "'Bungee Shade', cursive",
              color: "#9775FA",
              textShadow: "0 0 20px rgba(151,117,250,0.5), 3px 3px 0px #FFD93D",
            }}
          >
            AI LAB
          </h1>
          <p
            className="mt-3 text-lg font-bold"
            style={{ fontFamily: "'Fredoka', cursive", color: "#FFD93D" }}
          >
            Cloudflare Workers AI 무료 실험실
          </p>
          <p className="mt-2 text-xs text-neutral-500">
            무료 플랜: 10,000 Neurons/일 · 이 데모는 IP당 하루 30회 제한
          </p>
        </header>

        {/* capability tabs */}
        <div className="mb-6 flex gap-2">
          {([
            { key: "text", label: "✍️ 텍스트 생성" },
            { key: "image", label: "🎨 이미지 생성" },
          ] as const).map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => {
                setCap(c.key);
                setModel(c.key === "text" ? TEXT_MODELS[0].id : IMAGE_MODEL.id);
                setResult(null);
                setError(null);
              }}
              className={`flex-1 rounded-2xl border px-4 py-3 text-sm font-bold transition cursor-pointer ${
                cap === c.key
                  ? "border-[#9775FA] bg-[#9775FA]/15 text-white"
                  : "border-neutral-800 bg-white/5 text-neutral-400 hover:border-neutral-500"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* model chips */}
        <div className="mb-4 space-y-2">
          {models.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setModel(m.id)}
              className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition cursor-pointer ${
                model === m.id
                  ? "border-[#9775FA] bg-[#9775FA]/10"
                  : "border-neutral-800 bg-white/5 hover:border-neutral-500"
              }`}
            >
              <span>
                <span className="block text-sm font-bold text-white">{m.label}</span>
                <span className="block text-[11px] text-neutral-500">{m.blurb}</span>
              </span>
              <span className="font-mono text-[10px] text-neutral-600">{m.id}</span>
            </button>
          ))}
        </div>

        {/* prompt */}
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value.slice(0, 2000))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void run();
          }}
          rows={4}
          placeholder={
            cap === "text"
              ? "AI에게 시키고 싶은 것을 적어보세요 (예: 도넛 가게 슬로건 5개, 한국어로)"
              : "만들고 싶은 이미지를 묘사하세요 (예: pop-art donut tower on neon background)"
          }
          className="w-full resize-none rounded-xl border border-neutral-800 bg-black/40 px-4 py-3 text-sm text-white outline-none focus:border-[#9775FA]"
          aria-label="프롬프트"
        />
        <div className="mt-3 flex items-center justify-between">
          <span className="text-[10px] text-neutral-600">
            {prompt.length}/2000 · ⌘/Ctrl+Enter 실행
          </span>
          <button
            type="button"
            onClick={run}
            disabled={busy || !prompt.trim()}
            className="rounded-full bg-gradient-to-r from-[#9775FA] to-[#FFD93D] px-8 py-3 font-black text-black transition hover:scale-105 disabled:opacity-40 cursor-pointer"
          >
            {busy ? "생성 중…" : "🚀 실행"}
          </button>
        </div>

        {/* result */}
        {error && (
          <div className="mt-6 rounded-xl border border-red-900 bg-red-950/40 p-4 text-sm text-red-300">
            {error}
          </div>
        )}
        {result && (
          <div className="mt-6 rounded-xl border border-neutral-800 bg-[#0D0D0D] p-5">
            {cap === "image" ? (
              <img
                src={result}
                alt="생성된 이미지"
                className="w-full rounded-lg"
              />
            ) : (
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-200">
                {result}
              </p>
            )}
            {elapsed !== null && (
              <p className="mt-3 font-mono text-[10px] text-neutral-600">
                {elapsed.toFixed(1)}초 · {model}
              </p>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
