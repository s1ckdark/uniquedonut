// Image-generation provider wrappers. Server-only (reads process.env secrets).
// Each provider returns a result OR an error object — never throws — so the
// Route Handler can render one provider's failure alongside the other's success.

export interface AiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

export interface ImageResult {
  image: string; // base64 data URL, e.g. "data:image/png;base64,..."
  latencyMs: number;
  /** true = 글자 없이 그린 "클린 플레이트". UI가 도시명·날짜·온도를 올려 그린다. */
  overlay?: boolean;
  /** 패널 부제목으로 보여 줄 모델 이름 (예: "FLUX.2 klein"). */
  model?: string;
}

export interface ProviderError {
  error: string;
  reason?: "ip" | "day";
}

export type ProviderResponse = ImageResult | ProviderError;

/** provider마다 어떤 프롬프트를 받는지. clean = 글자 없이 비워 두는 판. */
export type PromptVariant = "default" | "clean";

export interface ProviderContext {
  ai: AiBinding | null;
}

export interface ImageProvider {
  name: string;
  /** True when the provider can run in this environment. */
  configured: boolean;
  promptVariant: PromptVariant;
  generate(prompt: string, ctx: ProviderContext): Promise<ProviderResponse>;
}

export function isError(x: ProviderResponse): x is ProviderError {
  return "error" in x;
}

const REQUEST_TIMEOUT_MS = 45_000;
const RETRY_DELAYS_MS = [1_000, 2_000];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** POST JSON with a per-attempt timeout and retry on 429/5xx (transient
 *  quota/rate-limit and server errors). Rethrows on the last attempt —
 *  callers wrap in try/catch and return ProviderError. */
async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (
        (res.status === 429 || res.status >= 500) &&
        attempt < RETRY_DELAYS_MS.length
      ) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      return res;
    } catch (err) {
      // Network error or timeout.
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      throw err;
    }
  }
}

// --- Gemini (Nano Banana 2) via the Interactions API ---
const GEMINI_MODEL = "gemini-3.1-flash-image";

export const geminiProvider: ImageProvider = {
  name: "Gemini",
  promptVariant: "default",
  get configured() {
    return Boolean(process.env.GEMINI_API_KEY);
  },
  async generate(prompt: string): Promise<ProviderResponse> {
    const key = process.env.GEMINI_API_KEY;
    if (!key) return { error: "GEMINI_API_KEY not configured" };
    const start = Date.now();
    try {
      const res = await postJson(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          "Content-Type": "application/json",
          "x-goog-api-key": key,
        },
        {
          model: GEMINI_MODEL,
          input: prompt,
          response_format: {
            type: "image",
            aspect_ratio: "9:16",
            image_size: "1K",
          },
        },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          error: `Gemini API error ${res.status}: ${text.slice(0, 200)}`,
        };
      }
      const data = (await res.json()) as { output_image?: { data?: string } };
      const b64 = data.output_image?.data;
      if (!b64) return { error: "Gemini returned no image data" };
      return {
        image: `data:image/png;base64,${b64}`,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return { error: `Gemini request failed: ${(err as Error).message}` };
    }
  },
};

// --- OpenAI gpt-image-1 via the images API ---
const OPENAI_MODEL = "gpt-image-1";

export const openaiProvider: ImageProvider = {
  name: "OpenAI",
  promptVariant: "default",
  get configured() {
    return Boolean(process.env.OPENAI_API_KEY);
  },
  async generate(prompt: string): Promise<ProviderResponse> {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return { error: "OPENAI_API_KEY not configured" };
    const start = Date.now();
    try {
      const res = await postJson(
        "https://api.openai.com/v1/images/generations",
        {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        {
          model: OPENAI_MODEL,
          prompt,
          size: "1024x1536", // gpt-image-1's portrait size (1024x1792 was DALL·E 3)
          n: 1,
        },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          error: `OpenAI API error ${res.status}: ${text.slice(0, 200)}`,
        };
      }
      const data = (await res.json()) as { data?: { b64_json?: string }[] };
      const b64 = data.data?.[0]?.b64_json;
      if (!b64) return { error: "OpenAI returned no image data" };
      return {
        image: `data:image/png;base64,${b64}`,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return { error: `OpenAI request failed: ${(err as Error).message}` };
    }
  },
};

// --- Cloudflare Workers AI · FLUX.2 [klein] 4B — 무료 플랜, API 키 불필요 ---
export const CF_IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export const CF_IMAGE_LABEL = "FLUX.2 klein";
export const CF_IMAGE_WIDTH = 576; // 9:16 — 패널 높이가 384px라 이면 충분하고 큰 판의 절반 비용
export const CF_IMAGE_HEIGHT = 1024;
export const CF_IMAGE_TIMEOUT_MS = 30_000;
export const CF_MAX_ATTEMPTS = 2;

export const CF_ERRORS = {
  noBinding: "AI 바인딩이 이 환경에 없습니다",
  noImage: "Cloudflare returned no image data",
  quota: "오늘 무료 AI 할당량을 다 썼어요 (내일 09:00에 채워져요)",
  paid: "이 모델은 유료 플랜 전용이에요",
  timeout: "이미지 생성이 너무 오래 걸려요",
} as const;

class CfTimeoutError extends Error {
  constructor() {
    super("Cloudflare image timed out");
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new CfTimeoutError()), ms);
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

/** FLUX.2 모델은 multipart만 받는다. 본문이 스트림이라 시도마다 새로 만든다. */
function cfInput(prompt: string): unknown {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", String(CF_IMAGE_WIDTH));
  form.append("height", String(CF_IMAGE_HEIGHT));
  const fr = new Response(form);
  return { multipart: { body: fr.body, contentType: fr.headers.get("content-type") } };
}

/** 한 판을 그린다. 절대 throw하지 않는다 — 결과든 에러 객체든 돌려준다. */
export async function generateCloudflareImage(
  prompt: string,
  ai: AiBinding | null,
  timeoutMs: number = CF_IMAGE_TIMEOUT_MS,
): Promise<ProviderResponse> {
  if (!ai) return { error: CF_ERRORS.noBinding };
  const start = Date.now();
  const deadline = start + timeoutMs;
  let attempt = 0;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { error: CF_ERRORS.timeout };
    try {
      const out = (await withTimeout(ai.run(CF_IMAGE_MODEL, cfInput(prompt)), remaining)) as {
        image?: unknown;
      } | null;
      if (out && typeof out.image === "string" && out.image.length > 0) {
        return {
          image: `data:image/jpeg;base64,${out.image}`,
          latencyMs: Date.now() - start,
          overlay: true,
          model: CF_IMAGE_LABEL,
        };
      }
      return { error: CF_ERRORS.noImage };
    } catch (err) {
      if (err instanceof CfTimeoutError) return { error: CF_ERRORS.timeout };
      const code = (err as { code?: unknown } | null)?.code;
      if (code === 3036) return { error: CF_ERRORS.quota, reason: "day" };
      if (code === 5035) return { error: CF_ERRORS.paid };
      // 3040 = out of capacity: one more try while the deadline allows.
      if (code === 3040 && attempt + 1 < CF_MAX_ATTEMPTS) {
        attempt += 1;
        continue;
      }
      return { error: `Workers AI 오류: ${(err as Error | null)?.message ?? String(err)}` };
    }
  }
}

export const cloudflareProvider: ImageProvider = {
  name: "Cloudflare",
  configured: true, // wrangler.jsonc에 바인딩이 있다. 없는 환경이면 패널에 에러로 보인다.
  promptVariant: "clean",
  generate: (prompt, ctx) => generateCloudflareImage(prompt, ctx.ai),
};

export const allProviders: ImageProvider[] = [geminiProvider, openaiProvider, cloudflareProvider];

/** 이 환경에서 돌릴 수 있는 provider만 — 나머지 패널은 아예 그리지 않는다. */
export function configuredProviders(): ImageProvider[] {
  return allProviders.filter((provider) => provider.configured);
}
