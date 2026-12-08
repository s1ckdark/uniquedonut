"use client";

import { useEffect, useRef, useState } from "react";
import { formatAlbumDate } from "@/lib/handwriting-album";

const ACCENT = "#F9C74F";
const STARS: Record<number, string> = { 1: "⭐", 2: "⭐⭐", 3: "⭐⭐⭐" };

export interface AlbumItem {
  text: string;
  total: number;
  stars: number;
  letters: string | null;
  updated: string;
}

interface AlbumPanelProps {
  gallery: string | null;
  refreshKey: number;
  onClose: () => void;
}

interface FetchState {
  key: string;
  items: AlbumItem[];
  error: boolean;
}

export default function AlbumPanel({ gallery, refreshKey, onClose }: AlbumPanelProps) {
  const [retryCount, setRetryCount] = useState(0);
  const fetchKey = gallery ? `${gallery}:${refreshKey}:${retryCount}` : "";
  const [state, setState] = useState<FetchState>({ key: "", items: [], error: false });
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!gallery) return;
    let cancelled = false;
    const controller = new AbortController();
    fetch(`/api/handwriting/album?gallery=${encodeURIComponent(gallery)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("failed"))))
      .then((data: { items?: AlbumItem[] }) => {
        if (!cancelled) {
          setState({
            key: fetchKey,
            items: Array.isArray(data.items) ? data.items : [],
            error: false,
          });
        }
      })
      .catch(() => {
        if (!cancelled && !controller.signal.aborted) {
          setState({ key: fetchKey, items: [], error: true });
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [gallery, fetchKey]);

  const loading = Boolean(gallery) && state.key !== fetchKey;
  const items = gallery && state.key === fetchKey ? state.items : [];
  const error = Boolean(gallery) && state.key === fetchKey && state.error;

  async function copyLink() {
    if (!gallery) return;
    const url = `${window.location.origin}/handwriting?g=${gallery}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // 클립보드 권한이 없으면 조용히 둔다
    }
  }

  return (
    <section
      aria-label="내 글씨 앨범"
      className="mt-5 rounded-3xl border-2 bg-white/5 p-5"
      style={{ borderColor: `${ACCENT}50` }}
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-lg font-black" style={{ color: ACCENT }}>
          🖼 내 글씨 앨범
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-bold text-white/70 transition hover:border-[#F9C74F] hover:text-white cursor-pointer"
        >
          닫기 ✕
        </button>
      </div>

      {!gallery ? (
        <p className="py-6 text-center text-sm font-bold text-white/70">
          아직 앨범이 없어요. ⭐⭐ 이상을 받으면 글씨가 남아요.
        </p>
      ) : loading ? (
        <p className="py-6 text-center text-sm font-bold text-white/70">
          앨범을 불러오고 있어요…
        </p>
      ) : error ? (
        <div className="py-6 text-center">
          <p className="text-sm font-bold text-[#FFB3C9]">앨범을 불러오지 못했어요.</p>
          <button
            type="button"
            onClick={() => setRetryCount((n) => n + 1)}
            className="mt-3 rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-bold text-white transition hover:border-[#F9C74F] cursor-pointer"
          >
            다시 불러오기
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="py-6 text-center text-sm font-bold text-white/70">
          아직 앨범이 없어요. ⭐⭐ 이상을 받으면 글씨가 남아요.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
          {items.map((item) => {
            const imageUrl = `/api/handwriting/album/image?gallery=${encodeURIComponent(
              gallery,
            )}&text=${encodeURIComponent(item.text)}&v=${encodeURIComponent(item.updated)}`;
            return (
              <a
                key={item.text}
                href={imageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group block overflow-hidden rounded-2xl border border-white/15 bg-black/30 p-3 transition hover:border-[#F9C74F]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageUrl}
                  alt={`${item.text} 글씨 (${item.total}점)`}
                  loading="lazy"
                  className="h-32 w-full rounded-xl bg-white object-contain"
                />
                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <p className="truncate text-base font-black text-white">{item.text}</p>
                  <span className="shrink-0 text-xs font-bold text-white/50">
                    {formatAlbumDate(item.updated)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-bold text-white/80">
                  <span>
                    {STARS[item.stars] ?? "⭐"} {item.total}점
                  </span>
                  {item.letters && (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px]">
                      🔤 {item.letters}
                    </span>
                  )}
                </div>
              </a>
            );
          })}
        </div>
      )}

      {gallery && (
        <div className="mt-4 flex justify-end border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={copyLink}
            className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-xs font-bold text-white/90 transition hover:border-[#F9C74F] cursor-pointer"
          >
            {copied ? "복사했어요" : "🔗 앨범 링크 복사"}
          </button>
        </div>
      )}
    </section>
  );
}
