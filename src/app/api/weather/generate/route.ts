import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  buildCfPrompt,
  buildPrompt,
  fetchWeather,
  parseGenerateBody,
  type WeatherData,
} from "@/lib/weather";
import {
  cloudflareProvider,
  configuredProviders,
  type AiBinding,
  type PromptVariant,
  type ProviderError,
  type ProviderResponse,
} from "@/lib/image-providers";
import { bumpRouteDay, clientIp, slidingWindow, type D1Database } from "@/lib/api-guards";

// Always dynamic: reads request body + process.env secrets.
export const dynamic = "force-dynamic";

// 무료 하루 10,000 neurons를 글씨 연습·AI Lab과 나눠 쓴다 — Cloudflare 판에만 건다.
const IP_LIMIT = 5;
const IP_WINDOW_MS = 10 * 60_000;
const DAILY_CAP = 30;
const ROUTE = "weather";

const hits = new Map<string, number[]>();

/** Cloudflare 호출 앞의 방어. 통과하면 null, 막히면 그 패널에 보일 에러. */
async function cloudflareGuard(request: Request, db: D1Database | null): Promise<ProviderError | null> {
  if (!slidingWindow(hits, clientIp(request), IP_LIMIT, IP_WINDOW_MS)) {
    return { error: "잠시 많이 생성했어요! 잠시 후 다시 시도해 주세요.", reason: "ip" };
  }
  if (db) {
    let underCap: boolean;
    try {
      underCap = await bumpRouteDay(db, ROUTE, DAILY_CAP);
    } catch {
      underCap = true; // 기록에 실패해도 데모를 막지 않는다
    }
    if (!underCap) {
      return { error: "오늘 Cloudflare 무료 분량을 다 썼어요 — 내일 09:00에 채워져요.", reason: "day" };
    }
  }
  return null;
}

export async function POST(request: Request) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = parseGenerateBody(raw);
  if (!body) {
    return Response.json({ error: "city is required (1-80자, 제어문자 불가)" }, { status: 400 });
  }

  // Re-fetch weather server-side for authority (falls back to city-only if it fails).
  let weather: WeatherData | null = null;
  if (body.lat !== undefined && body.lon !== undefined) {
    try {
      weather = await fetchWeather(body.lat, body.lon);
    } catch {
      weather = null;
    }
  }
  const prompt = buildPrompt(body.city, weather ?? undefined);
  const cfPrompt = buildCfPrompt(body.city, weather ?? undefined);

  const providers = configuredProviders();
  if (providers.length === 0) {
    return Response.json({ error: "설정된 이미지 provider가 없습니다" }, { status: 503 });
  }

  let ai: AiBinding | null = null;
  let db: D1Database | null = null;
  try {
    const { env } = await getCloudflareContext();
    const e = env as Record<string, unknown>;
    ai = (e.AI as AiBinding | undefined) ?? null;
    db = (e.DB as D1Database | undefined) ?? null;
  } catch {
    // Cloudflare 컨텍스트가 없는 환경 — Cloudflare 패널만 에러로 보인다.
  }

  const cfBlocked = providers.includes(cloudflareProvider)
    ? await cloudflareGuard(request, db)
    : null;

  // Call every configured provider in parallel; one failure does not block the rest.
  const settled = await Promise.allSettled(
    providers.map((provider) =>
      provider === cloudflareProvider && cfBlocked
        ? Promise.resolve<ProviderResponse>(cfBlocked)
        : provider.generate(provider.promptVariant === "clean" ? cfPrompt : prompt, { ai }),
    ),
  );

  const results: Record<string, ProviderResponse> = {};
  for (const [i, provider] of providers.entries()) {
    const outcome = settled[i];
    results[provider.name] =
      outcome.status === "fulfilled"
        ? outcome.value
        : { error: `provider threw: ${String(outcome.reason)}` };
  }

  const prompts: Partial<Record<PromptVariant, string>> = {};
  if (providers.some((p) => p.promptVariant === "default")) prompts.default = prompt;
  if (providers.some((p) => p.promptVariant === "clean")) prompts.clean = cfPrompt;

  return Response.json({ prompts, weather, results });
}
