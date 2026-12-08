import type { NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@/lib/api-guards";
import { normalizeTarget } from "@/lib/handwriting";
import {
  HANDWRITING_ALBUM_SQL,
  isGalleryId,
  toPngBytes,
} from "@/lib/handwriting-album";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const gallery = request.nextUrl.searchParams.get("gallery");
  const rawText = request.nextUrl.searchParams.get("text");
  const target = typeof rawText === "string" ? normalizeTarget(rawText) : null;
  if (!isGalleryId(gallery) || !target) {
    return Response.json({ error: "invalid parameters" }, { status: 400 });
  }

  let db: D1Database | null = null;
  try {
    const { env } = await getCloudflareContext();
    db = ((env as Record<string, unknown>).DB as D1Database | undefined) ?? null;
  } catch {
    db = null;
  }
  if (!db) {
    return Response.json({ error: "D1 바인딩(DB)이 이 환경에 없습니다" }, { status: 503 });
  }

  await db.prepare(HANDWRITING_ALBUM_SQL).run();
  const row = await db
    .prepare("SELECT png FROM handwriting_album WHERE gallery = ? AND text = ? LIMIT 1")
    .bind(gallery, target.text)
    .first<{ png: unknown }>();

  const bytes = toPngBytes(row?.png);
  if (!bytes) {
    return new Response("Not Found", { status: 404 });
  }
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
