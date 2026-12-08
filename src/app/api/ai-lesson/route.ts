import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  LESSON_MODEL,
  buildLessonInput,
  readLessonResult,
  validateTopic,
  type LessonParse,
} from "@/lib/lesson";
import { AI_LESSON_ENABLED } from "@/lib/feature-flags";

// AI 학습지 생성 — Workers AI(Gemma 4)에 주제를 넘기고 설명+퀴즈 JSON을
// 받는다. 모델 출력은 lib/lesson의 규칙 검증을 통과한 것만 돌려준다.
//
// 공개 엔드포인트라 무료 할당량(하루 10,000 Neurons)을 지키는 장치가 둘 있다.
//  · IP당 단기 횟수 제한 — isolate 메모리라 완충장치일 뿐이다
//  · 계정 하루 총 생성 수 상한 — D1에 기록돼 isolate를 넘어 보존된다
//
// AI_LESSON_ENABLED가 꺼져 있으면(보류 중) 본문도 읽지 않고 404로 끝낸다.

export const dynamic = "force-dynamic";

const DAILY_CAP = 150;
const PER_IP_LIMIT = 8;
const PER_IP_WINDOW_MS = 10 * 60_000;

// Minimal local types — avoids a @cloudflare/workers-types dependency.
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
}
interface D1Database {
  prepare(query: string): D1PreparedStatement;
}
interface AiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

const BOOTSTRAP_SQL = `CREATE TABLE IF NOT EXISTS ai_lesson_days (
  day TEXT PRIMARY KEY,
  count INTEGER NOT NULL
)`;

const hits = new Map<string, number[]>();

function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown"
  );
}

/** 최근 10분 사이 호출 수가 한도를 넘으면 false. */
function withinIpLimit(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < PER_IP_WINDOW_MS);
  if (recent.length >= PER_IP_LIMIT) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  return true;
}

/** 하루(D1 기준 UTC) 총 생성 수를 하나 올리고, 상한 안이면 true. */
async function withinDailyCap(db: D1Database): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  await db.prepare(BOOTSTRAP_SQL).run();
  await db
    .prepare(
      `INSERT INTO ai_lesson_days (day, count) VALUES (?, 1)
       ON CONFLICT(day) DO UPDATE SET count = count + 1`,
    )
    .bind(day)
    .run();
  const row = await db
    .prepare("SELECT count FROM ai_lesson_days WHERE day = ?")
    .bind(day)
    .first<{ count: number }>();
  return (row?.count ?? 0) <= DAILY_CAP;
}

async function generate(
  ai: AiBinding,
  topic: string,
  think: boolean,
): Promise<LessonParse> {
  return readLessonResult(
    await ai.run(LESSON_MODEL, buildLessonInput(topic, { think })),
  );
}

export async function POST(request: Request) {
  // 보류 중 — 모델을 부르지도, 횟수를 세지도 않는다.
  if (!AI_LESSON_ENABLED) {
    return Response.json({ error: "Not Found" }, { status: 404 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const topic = validateTopic(body.topic);
  if (!topic) {
    return Response.json(
      { error: "주제는 1~30자로 적어주세요 (한글·영문·숫자)" },
      { status: 400 },
    );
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
    return Response.json(
      { error: "AI 바인딩(AI)이 이 환경에 없습니다" },
      { status: 503 },
    );
  }

  if (!withinIpLimit(clientIp(request))) {
    return Response.json(
      { error: "잠시 많이 만들었어요! 10분 뒤에 다시 만들어요 🍩" },
      { status: 429 },
    );
  }
  if (db) {
    let underCap: boolean;
    try {
      underCap = await withinDailyCap(db);
    } catch {
      underCap = true; // 기록에 실패해도 아이의 요청은 막지 않는다
    }
    if (!underCap) {
      return Response.json(
        { error: "오늘 AI 학습지가 다 쉬어가요. 내일 다시 만들어요!" },
        { status: 429 },
      );
    }
  }

  try {
    // 1차: 생각 없이 바로 쓰기(약 10~15초)
    let outcome = await generate(ai, topic, false);
    if (!outcome.ok) {
      if (outcome.reason === "invalid") {
        // 모양이 어긋났다 → 같은 빠른 모드로 한 번 더 (내용은 매번 새로 나온다)
        outcome = await generate(ai, topic, false);
      } else {
        // 본문이 비었거나 잘렸다 → 생각을 켜고 넉넉한 토큰으로 한 번 더 (약 1분)
        outcome = await generate(ai, topic, true);
      }
    }
    if (!outcome.ok) {
      return Response.json(
        { error: "이번에는 학습지가 잘 안 만들어졌어요. 한 번만 더 눌러주세요!" },
        { status: 502 },
      );
    }
    return Response.json({ topic, lesson: outcome.lesson });
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    const detail =
      typeof code === "number" ? `${code}: ${(err as Error).message}` : (err as Error).message;
    const exhausted = code === 3036; // Workers AI: 일일 무료 할당량 소진
    return Response.json(
      {
        error: exhausted
          ? "오늘 AI가 하루 몫을 다 썼어요. 내일 다시 만들어요!"
          : "AI가 잠시 쉬고 있어요. 1분 뒤에 다시 눌러주세요!",
        detail,
      },
      { status: exhausted ? 429 : 503 },
    );
  }
}
