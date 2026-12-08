import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  bumpDaily,
  clientIp,
  slidingWindow,
  type D1Database,
} from "@/lib/api-guards";
import { HANDWRITING_AI_ENABLED } from "@/lib/feature-flags";
import { normalizeTarget } from "@/lib/handwriting";
import {
  CHECK_DAILY_CAP,
  CHECK_IP_LIMIT,
  CHECK_IP_WINDOW_MS,
  CHECK_MODEL,
  CHECK_TIMEOUT_MS,
  PNG_MAX_CHARS,
  buildCheckInput,
  isPngDataUrl,
  readCheckResult,
  validatePracticeRows,
} from "@/lib/handwriting-ai";

// 글씨 연습 AI 글자 확인 — 종이 PNG를 Workers AI(Gemma 4)에 보내고
// 칸별 글자 일치 여부(ok/wrong/empty)만 돌려준다. 점수·별은 건드리지 않는다.

export const dynamic = "force-dynamic";

interface AiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

class TimeoutError extends Error {
  constructor() {
    super("AI check timed out");
  }
}

const hits = new Map<string, number[]>();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return Promise.reject(new TimeoutError());
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export async function POST(request: Request) {
  if (!HANDWRITING_AI_ENABLED) {
    return Response.json({ error: "Not Found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.json();
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return Response.json({ error: "invalid JSON body" }, { status: 400 });
    }
    body = raw as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const target = typeof body.text === "string" ? normalizeTarget(body.text) : null;
  const rows = validatePracticeRows(body.rows);
  const png = isPngDataUrl(body.png, PNG_MAX_CHARS) ? body.png : null;
  if (!target || !rows || !png) {
    return Response.json({ error: "invalid text, rows, or png" }, { status: 400 });
  }

  let ai: AiBinding | null = null;
  let db: D1Database | null = null;
  try {
    const { env } = await getCloudflareContext();
    const e = env as Record<string, unknown>;
    ai = (e.AI as AiBinding | undefined) ?? null;
    db = (e.DB as D1Database | undefined) ?? null;
  } catch {
    // no Cloudflare context — handled below
  }
  if (!ai) {
    return Response.json({ error: "AI 바인딩(AI)이 이 환경에 없습니다" }, { status: 503 });
  }

  if (!slidingWindow(hits, clientIp(request), CHECK_IP_LIMIT, CHECK_IP_WINDOW_MS)) {
    return Response.json(
      { error: "잠시 많이 확인했어요! 조금 뒤에 다시 해보세요.", reason: "ip" },
      { status: 429 },
    );
  }

  if (db) {
    let underCap: boolean;
    try {
      underCap = await bumpDaily(db, "ai", CHECK_DAILY_CAP);
    } catch {
      underCap = true; // 기록에 실패해도 아이의 요청은 막지 않는다
    }
    if (!underCap) {
      return Response.json(
        { error: "오늘 AI 확인을 다 썼어요. 내일 다시 확인할 수 있어요.", reason: "day" },
        { status: 429 },
      );
    }
  }

  const input = buildCheckInput(target.text, rows, png);
  const deadline = Date.now() + CHECK_TIMEOUT_MS;
  let unusable = 0;

  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return Response.json({ error: "AI 응답이 늦어지고 있어요" }, { status: 503 });
    }
    try {
      const raw = await withTimeout(ai.run(CHECK_MODEL, input), remaining);
      const cells = readCheckResult(raw, target.cells.length, rows);
      if (cells) return Response.json({ cells });
      unusable += 1;
      if (attempt === 1) {
        return Response.json({ error: "AI 응답을 읽지 못했어요" }, { status: 502 });
      }
    } catch (err) {
      if (err instanceof TimeoutError) {
        return Response.json({ error: "AI 응답이 늦어지고 있어요" }, { status: 503 });
      }
      const code = (err as { code?: unknown }).code;
      if (code === 3036) {
        return Response.json(
          { error: "오늘 AI 할당량을 다 썼어요. 내일 다시 확인할 수 있어요.", reason: "day" },
          { status: 429 },
        );
      }
      if (code === 3040 && attempt === 0 && deadline - Date.now() > 0) {
        continue;
      }
      return Response.json({ error: "AI 선생님이 지금 쉬고 있어요" }, { status: 503 });
    }
  }

  return Response.json(
    { error: unusable > 0 ? "AI 응답을 읽지 못했어요" : "AI 선생님이 지금 쉬고 있어요" },
    { status: unusable > 0 ? 502 : 503 },
  );
}
