"use client";

import { useState, type ReactNode } from "react";
import { formatWeatherDate, weatherEmoji, type WeatherData } from "@/lib/weather";
import type { ProviderResponse } from "@/lib/image-providers";

interface WeatherCompareProps {
  results: Record<string, ProviderResponse> | null;
  prompts: Record<string, string> | null;
  city: string;
  weather: WeatherData | null;
}

const PROMPT_LABELS: Record<string, string> = {
  default: "공통 프롬프트",
  clean: "Cloudflare 프롬프트 (텍스트 없음)",
};

const TEXT_SHADOW = "0 2px 10px rgba(26,10,46,0.6)";

/** 패널 수에 맞는 격자. 완전한 클래스 이름만 쓴다(Tailwind는 소스를 훑어 찾는다). */
function gridClass(count: number): string {
  if (count <= 1) return "mx-auto grid max-w-sm grid-cols-1";
  if (count === 2) return "grid-cols-1 sm:grid-cols-2";
  return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";
}

/** 클린 플레이트 위에 올리는 제목 — 도시명·날씨·날짜·온도는 모델이 그리지 않는다. */
function WeatherTitle({ city, weather }: { city: string; weather: WeatherData | null }) {
  const locale = typeof navigator === "undefined" ? "en-US" : navigator.language;
  const dateLabel = weather?.date
    ? (formatWeatherDate(weather.date, locale) ?? weather.date)
    : null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center bg-gradient-to-b from-[#1A0A2E]/35 to-transparent px-3 pb-12 pt-[7%] text-center text-white">
      <p
        className="text-2xl font-black leading-tight md:text-3xl"
        style={{ fontFamily: "'Fredoka', cursive", textShadow: TEXT_SHADOW }}
      >
        {city}
      </p>
      {weather && (
        <span className="mt-1 text-4xl leading-none" style={{ textShadow: TEXT_SHADOW }}>
          {weatherEmoji(weather.wmoCode)}
        </span>
      )}
      {dateLabel && (
        <p className="mt-1 text-xs text-white/90" style={{ textShadow: TEXT_SHADOW }}>
          {dateLabel}
        </p>
      )}
      {weather && (
        <p className="text-sm font-bold" style={{ textShadow: TEXT_SHADOW }}>
          {weather.tempMinC}–{weather.tempMaxC}°C
        </p>
      )}
    </div>
  );
}

function Panel({
  name,
  response,
  city,
  weather,
}: {
  name: string;
  response?: ProviderResponse;
  city: string;
  weather: WeatherData | null;
}) {
  const result = response && !("error" in response) ? response : null;

  let body: ReactNode;
  if (!response) {
    body = (
      <div className="flex aspect-[9/16] max-h-96 items-center justify-center text-white/30">
        대기 중
      </div>
    );
  } else if ("error" in response) {
    body = (
      <div className="flex aspect-[9/16] max-h-96 items-center justify-center p-4 text-center text-sm text-[#FF6B9D]">
        {response.error}
      </div>
    );
  } else if (response.overlay) {
    body = (
      <div className="relative mx-auto w-fit">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={response.image} alt={`${name} result`} className="max-h-96 rounded" />
        <WeatherTitle city={city} weather={weather} />
      </div>
    );
  } else {
    body = (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={response.image} alt={`${name} result`} className="mx-auto max-h-96 rounded" />
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-white/10 bg-black/40">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
        <span className="font-bold text-[#6BCB77]">
          {name}
          {result?.model && (
            <span className="ml-2 text-xs font-normal text-white/50">{result.model}</span>
          )}
        </span>
        {result && <span className="text-xs text-white/50">{result.latencyMs}ms</span>}
      </div>
      <div className="p-2">{body}</div>
    </div>
  );
}

function PromptBlock({ label, text }: { label: string; text: string }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="text-xs text-white/50 underline transition hover:text-white/70 cursor-pointer"
      >
        {show ? `${label} 숨기기` : `${label} 보기`}
      </button>
      {show && (
        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/40 p-3 text-xs text-white/60">
          {text}
        </pre>
      )}
    </div>
  );
}

export default function WeatherCompare({ results, prompts, city, weather }: WeatherCompareProps) {
  const entries = Object.entries(results ?? {});
  return (
    <section className="mt-6">
      <div className={`grid gap-4 ${gridClass(entries.length)}`}>
        {entries.map(([name, response]) => (
          <Panel key={name} name={name} response={response} city={city} weather={weather} />
        ))}
      </div>

      {prompts && Object.keys(prompts).length > 0 && (
        <div className={`mt-4 space-y-2 ${entries.length <= 1 ? "mx-auto max-w-sm" : ""}`}>
          {Object.entries(prompts).map(([variant, text]) => (
            <PromptBlock key={variant} label={PROMPT_LABELS[variant] ?? variant} text={text} />
          ))}
        </div>
      )}
    </section>
  );
}
