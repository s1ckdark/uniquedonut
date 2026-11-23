import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  IMAGE_MODEL,
  isImageModel,
  textModel,
  validatePrompt,
  type AiMode,
} from "@/lib/ai-lab";

// AI Lab backend — Workers AI 무료 플랜. 모델은 화이트리스트로 강제하고,
// AI 바인딩이 없는 환경(예: 일부 로컬 실행)에서는 우아하게 실패한다.

export const dynamic = "force-dynamic";

// AI 바인딩 최소 인터페이스 — @cloudflare/workers-types 의존성 회피
interface AiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

interface RateEntry {
  day: string; // KST YYYY-MM-DD
  count: number;
}

// isolate별 메모리 소프트 레이트리밋 (IP당 하루 30회) — 공개 데모용 완충장치
const rate = new Map<string, RateEntry>();
const RATE_LIMIT = 30;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function kstToday(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function allowed(ip: string): boolean {
  const today = kstToday();
  const entry = rate.get(ip);
  if (!entry || entry.day !== today) {
    rate.set(ip, { day: today, count: 1 });
    return true;
  }
  if (entry.count >= RATE_LIMIT) return false;
  entry.count += 1;
  return true;
}

function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown"
  );
}

async function ai(): Promise<AiBinding | null> {
  try {
    const { env } = await getCloudflareContext();
    const a = (env as Record<string, unknown>).AI as AiBinding | undefined;
    return a ?? null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  if (!allowed(clientIp(request))) {
    return Response.json(
      { error: "오늘은 이 IP에서 충분히 시도했어요 — 내일 다시 (무료 플랜 아껴요)" },
      { status: 429 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const mode: AiMode = body.mode === "image" ? "image" : "text";
  const prompt = validatePrompt(body.prompt);
  if (!prompt) {
    return Response.json(
      { error: "프롬프트는 1-2000자 (제어문자 불가)" },
      { status: 400 },
    );
  }

  const binding = await ai();
  if (!binding) {
    return Response.json(
      { error: "AI 바인딩(AI)이 이 환경에 없습니다 — wrangler.jsonc의 ai 바인딩을 확인하세요" },
      { status: 503 },
    );
  }

  try {
    if (mode === "image") {
      if (!isImageModel(body.model)) {
        return Response.json({ error: "이미지 모델은 FLUX.1 schnell만 지원" }, { status: 400 });
      }
      const out = (await binding.run(IMAGE_MODEL.id, {
        prompt,
        steps: 4,
      })) as { image?: string };
      if (!out?.image) {
        return Response.json({ error: "이미지 생성 실패" }, { status: 502 });
      }
      return Response.json({
        mode,
        model: IMAGE_MODEL.id,
        image: `data:image/png;base64,${out.image}`,
      });
    }

    const model = textModel(body.model);
    if (!model) {
      return Response.json(
        { error: "허용 목록에 없는 텍스트 모델" },
        { status: 400 },
      );
    }
    const out = (await binding.run(model.id, {
      messages: [{ role: "user", content: prompt }],
      max_tokens: model.maxTokens,
    })) as { response?: string };
    if (!out?.response) {
      return Response.json({ error: "응답 생성 실패" }, { status: 502 });
    }
    return Response.json({
      mode,
      model: model.id,
      text: out.response,
    });
  } catch (err) {
    return Response.json(
      { error: `Workers AI 오류: ${(err as Error).message}` },
      { status: 502 },
    );
  }
}
