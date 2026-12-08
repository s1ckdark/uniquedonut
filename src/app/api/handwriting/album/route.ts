import type { NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  bumpDaily,
  clientIp,
  slidingWindow,
  type D1Database,
} from "@/lib/api-guards";
import { HANDWRITING_AI_ENABLED } from "@/lib/feature-flags";
import {
  ALBUM_DAILY_CAP,
  ALBUM_IP_LIMIT,
  ALBUM_IP_WINDOW_MS,
  ALBUM_LIST_LIMIT,
  ALBUM_MAX_ROWS,
  HANDWRITING_ALBUM_SQL,
  isGalleryId,
  validateAlbumEntry,
} from "@/lib/handwriting-album";

export const dynamic = "force-dynamic";

const hits = new Map<string, number[]>();

interface AlbumRow {
  text: string;
  total: number;
  stars: number;
  letters: string | null;
  updated: string;
}

async function getDb(): Promise<D1Database | null> {
  try {
    const { env } = await getCloudflareContext();
    return ((env as Record<string, unknown>).DB as D1Database | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const gallery = request.nextUrl.searchParams.get("gallery");
  if (!isGalleryId(gallery)) {
    return Response.json({ error: "invalid gallery" }, { status: 400 });
  }
  const db = await getDb();
  if (!db) {
    return Response.json({ error: "D1 바인딩(DB)이 이 환경에 없습니다" }, { status: 503 });
  }
  await db.prepare(HANDWRITING_ALBUM_SQL).run();
  const { results } = await db
    .prepare(
      `SELECT text, total, stars, letters, updated
       FROM handwriting_album
       WHERE gallery = ?
       ORDER BY updated DESC
       LIMIT ?`,
    )
    .bind(gallery, ALBUM_LIST_LIMIT)
    .all<AlbumRow>();
  return Response.json({ items: results });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const validated = validateAlbumEntry(body, { requireLetters: HANDWRITING_AI_ENABLED });
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  const db = await getDb();
  if (!db) {
    return Response.json({ error: "D1 바인딩(DB)이 이 환경에 없습니다" }, { status: 503 });
  }

  if (!slidingWindow(hits, clientIp(request), ALBUM_IP_LIMIT, ALBUM_IP_WINDOW_MS)) {
    return Response.json(
      { error: "잠시 저장을 많이 했어요. 조금 뒤에 다시 해보세요." },
      { status: 429 },
    );
  }

  let underCap: boolean;
  try {
    underCap = await bumpDaily(db, "album", ALBUM_DAILY_CAP);
  } catch {
    underCap = true; // 기록에 실패해도 저장은 막지 않는다
  }
  if (!underCap) {
    return Response.json({ error: "오늘 앨범 저장 한도를 다 썼어요." }, { status: 429 });
  }

  const { gallery, text, total, stars, letters, pngBytes } = validated.entry;
  await db.prepare(HANDWRITING_ALBUM_SQL).run();

  const cap = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM handwriting_album) AS total_rows,
         EXISTS(SELECT 1 FROM handwriting_album WHERE gallery = ? AND text = ?) AS present`,
    )
    .bind(gallery, text)
    .first<{ total_rows: number; present: number }>();

  if ((cap?.total_rows ?? 0) >= ALBUM_MAX_ROWS && !cap?.present) {
    return Response.json({ error: "앨범 저장 공간이 가득 찼어요." }, { status: 429 });
  }

  const updated = new Date().toISOString();
  const res = await db
    .prepare(
      `INSERT INTO handwriting_album (gallery, text, total, stars, letters, png, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(gallery, text) DO UPDATE SET
         total = excluded.total,
         stars = excluded.stars,
         letters = COALESCE(excluded.letters, handwriting_album.letters),
         png = excluded.png,
         updated = excluded.updated
       WHERE excluded.total >= handwriting_album.total`,
    )
    .bind(gallery, text, total, stars, letters, pngBytes, updated)
    .run();

  if ((res.meta?.changes ?? 0) > 0) {
    return Response.json({ saved: true });
  }
  return Response.json({ saved: false, reason: "not-better" });
}
