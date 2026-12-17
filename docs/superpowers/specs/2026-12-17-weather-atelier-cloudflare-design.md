# Weather Atelier: Cloudflare image provider + overlay — Design

**Date:** 2026-12-17
**Status:** Approved (Dave: "이대로 진행", 2026-12-17 — chose "3번째 provider + 오버레이" over "동일 프롬프트" and "CF 단독 교체", and 576×1024 over 1008×1792).
**Route:** extends `/weather` (see `2026-07-07-weather-atelier-design.md`).

## Why now

`/weather` compares two paid image providers (Gemini, OpenAI), but production
has neither `GEMINI_API_KEY` nor `OPENAI_API_KEY` set (`npx wrangler secret
list` on 2026-12-17 shows only `EMAIL_FROM`, `RESEND_API_KEY`,
`USAGE_PUSH_SECRET`). On the live site both panels therefore show "API key not
configured" and no image is ever produced.

Cloudflare Workers AI needs no API key — the `AI` binding is already declared
in `wrangler.jsonc` and used by `/handwriting` and `/ai-lesson`. Adding it as a
provider makes the page work on production for free.

## Spike results (2026-12-17, 7 calls ≈ 1.1k neurons)

Real prompt (`서울`, mainly clear, 2.7–5.6 °C), throwaway `wrangler dev` proxy:

| Model | Size | Time | Neurons | Korean text | Landmarks |
|---|---|---|---|---|---|
| `@cf/black-forest-labs/flux-1-schnell` | 1024×1024 only | 2.2 s | 172.8 (measured) | none; digits garbled | generic (Eiffel Tower) |
| `@cf/black-forest-labs/flux-2-klein-4b` | 576×1024 and 1008×1792 both honoured | 2.7–3.9 s | not reported; ≈104 / ≈208 from the price table | renders, but "서울" came out as "예촌" once in 2; a temp digit drifted (5.6→5.8); date hallucinated ("12월 25일") unless supplied | N서울타워, 궁궐, 남대문 recognisable |

A "clean plate" prompt ("render no text… leave the top third as clean empty
sky" + concrete weather language) was obeyed at both sizes. With only
"mainly clear (2.7–5.6°C)" the model painted snowy roofs; adding "mostly
sunny… dry streets. Do not show rain, falling snow or snow on the ground"
fixed it.

## Decisions

| Decision | Choice |
|---|---|
| Where Cloudflare sits | Third provider next to Gemini and OpenAI; only configured providers run and render |
| Model | `@cf/black-forest-labs/flux-2-klein-4b` (works on the free plan) |
| Size | 576×1024 (9:16) — the page shows images 384 px tall, so the larger size doubles cost for no visible gain |
| Text on the Cloudflare card | Never model-rendered. The prompt asks for no text and a clean top third; city, date and temperature are an HTML overlay |
| Weather fidelity | Cloudflare prompt carries a WMO-code scene description plus an explicit negation |
| Gemini / OpenAI prompt | Untouched, byte-identical (no keys to verify a change) |
| Cost guard | 5/IP/10 min (isolate memory) + 30/day account-wide in D1 |
| Failure isolation | A blocked or failed Cloudflare call is an error result for that panel only; other providers still run |

## Non-goals

- Changing the shared (Gemini/OpenAI) prompt, including its missing date.
- Removing Gemini/OpenAI or the comparison layout.
- Image storage, gallery, history (unchanged non-goal of the original spec).
- Adding FLUX.2 to AI Lab, or any AI Lab change.
- New dependencies.

## File structure

```
src/lib/weather.ts                 pure: scene text, clean prompt, emoji, date formatting, WeatherData.date
src/lib/weather.test.ts            unit tests for the above + byte-identity of the shared prompt
src/lib/image-providers.ts         cloudflareProvider, promptVariant, generate(prompt, ctx)
src/lib/image-providers.test.ts    new — fake AI binding
src/lib/api-guards.ts              bumpRouteDay + api_days table
src/lib/api-guards.test.ts
src/app/api/weather/generate/route.ts   configured-only dispatch, CF context, guards, prompts response
src/app/weather/page.tsx           no hard-coded provider names, new copy
src/components/WeatherCompare.tsx  dynamic panels, overlay, per-variant prompt display
src/data/donuts.ts                 shop card copy "by three AIs"
```

## `src/lib/weather.ts` (pure)

- `WeatherData` gains `date?: string` — `YYYY-MM-DD`, the city-local date
  from Open-Meteo `daily.time[0]`. `fetchWeather` fills it when present.
  Optional, so existing fixtures keep compiling.
- The template constant is split so both prompts share the scene text:
  `SCENE_BLOCK` (the three scene paragraphs), `TEXT_BLOCK` (the text-layout
  paragraph + the two lines after it). `PROMPT_TEMPLATE` is
  `SCENE_BLOCK + "\n\n" + TEXT_BLOCK + "\n\nCity name: {city}"` and must stay
  byte-identical to today's string — a test pins the full output of
  `buildPrompt("서울")`.
- `describeWeatherScene(wmoCode): string` — visual language per WMO code:

  | Codes | Scene |
  |---|---|
  | 0 | a clear sunny day, cloudless blue sky, bright sunlight |
  | 1 | mostly sunny, bright sunshine with a few small light clouds |
  | 2 | partly cloudy, sun peeking through scattered clouds |
  | 3 | overcast, grey cloudy sky, soft diffused light, no direct sun |
  | 45, 48 | foggy, thick mist and haze, low visibility, soft pale light |
  | 51, 53, 55 | light drizzle, fine rain streaks, wet shiny streets, people with umbrellas |
  | 61, 63, 65, 80, 81, 82 | rain, rain streaks, wet reflective streets, people with umbrellas |
  | 71, 73, 75, 77, 85, 86 | snowing, falling snowflakes, snow-covered roofs and streets |
  | 95, 96, 99 | a thunderstorm, dark storm clouds, lightning, heavy rain |
  | other | the weather described above |

- `weatherNegation(wmoCode): string` — rain codes (51–55, 61–65, 80–82,
  95–99): "Do not show snow, snow-covered roofs or falling snowflakes."; snow
  codes (71–77, 85–86): "Do not show rain or thunderstorms."; everything else:
  "Do not show rain, falling snow, snow on the ground, snow-covered roofs or
  frost on trees."
- `coldNoSnow(wmoCode, tempMinC): string` (internal) — for a code outside rain
  and snow with a minimum below 3 °C, one more sentence that names the look to
  paint, starting with a space: "It is a cold day without snow: bare tree
  branches, brown dormant grass, dry grey rooftops and clear pavement.";
  otherwise the empty string.
- `buildCfPrompt(city, weather?)`:
  - always: `SCENE_BLOCK`, a blank line, the Cloudflare text block ("Leave the
    top third of the image as clean, empty open sky — a title will be added
    digitally on top. Render no text, no letters, no numbers and no logos
    anywhere in the image."), a blank line, `City name: {city}`.
  - with weather: `\n\nCurrent weather to render: {describeWeather(code)} ({min}–{max}°C). Show this weather in the sky and the scene: {scene}. {negation}{coldNoSnow}`
  - without weather: `\n\nCurrent weather to render: unknown. Show pleasant mild weather: a clear sunny sky with a few light clouds. Do not show rain or snow.`
- `weatherEmoji(wmoCode): string` — 0 `☀️`, 1 `🌤️`, 2 `⛅`, 3 `☁️`, 45/48 `🌫️`,
  drizzle `🌦️`, rain `🌧️`, snow `🌨️`, thunderstorm `⛈️`, other `🌤️`.
- `formatWeatherDate(date: string, locale: string): string | null` — parses
  `YYYY-MM-DD` as UTC noon (never local midnight: KST midnight shifts the date
  back one UTC day), formats with `Intl.DateTimeFormat(locale, { month: "long",
  day: "numeric", timeZone: "UTC" })`. Returns `null` for an invalid date or an
  invalid locale tag.

## `src/lib/image-providers.ts`

```ts
export interface ImageResult {
  image: string;        // data URL
  latencyMs: number;
  overlay?: boolean;    // true = clean plate, the UI draws the title
  model?: string;       // panel subtitle, e.g. "FLUX.2 klein"
}
export interface ProviderError {
  error: string;
  reason?: "ip" | "day";
}
export interface ProviderContext {
  ai: AiBinding | null; // minimal run(model, input) interface
}
export interface ImageProvider {
  name: string;
  configured: boolean;
  promptVariant: "default" | "clean";
  generate(prompt: string, ctx: ProviderContext): Promise<ProviderResponse>;
}
```

- `geminiProvider`, `openaiProvider`: `promptVariant: "default"`, ignore `ctx`.
  Logic and prompts unchanged.
- `cloudflareProvider`:
  - `name: "Cloudflare"`, `promptVariant: "clean"`, `configured: true` (the
    binding is declared in `wrangler.jsonc`; a missing binding surfaces as a
    panel error instead).
  - Constants: `CF_IMAGE_MODEL`, `CF_IMAGE_WIDTH = 576`, `CF_IMAGE_HEIGHT =
    1024`, `CF_IMAGE_TIMEOUT_MS = 30_000`, `CF_MAX_ATTEMPTS = 2`.
  - Input is multipart only (plain JSON is rejected by FLUX.2 models):
    `FormData` with `prompt`, `width`, `height`; `const fr = new
    Response(form)`; `env.AI.run(model, { multipart: { body: fr.body,
    contentType: fr.headers.get("content-type") } })`. The body is a stream, so
    it is rebuilt for every attempt.
  - Output `{ image: string }` (base64 JPEG). A non-empty string becomes
    `{ image: "data:image/jpeg;base64,…", latencyMs, overlay: true, model:
    "FLUX.2 klein" }`; anything else is "Cloudflare returned no image data".
  - Up to 2 attempts within one 30 s deadline; only error code 3040 (out of
    capacity) is retried, and only while time remains.
- `configuredProviders(): ImageProvider[]` — `allProviders.filter(p => p.configured)`.

## `src/lib/api-guards.ts`

Handwriting's `handwriting_days` counter is column-specific. A generic
counter is added next to it; handwriting code is not touched.

```ts
export const API_DAYS_SQL = `CREATE TABLE IF NOT EXISTS api_days (
  day TEXT NOT NULL,
  route TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, route)
)`;
export async function bumpRouteDay(
  db: Pick<D1Database, "prepare">,
  route: string,
  cap: number,
  day: string = utcDay(),
): Promise<boolean> // true while count ≤ cap; day is the UTC day
```

All SQL goes through `prepare().bind().run()` / `.first()`.

## Route handler — `POST /api/weather/generate`

1. Body `{ city, lat?, lon? }`. `city` is required: a string, trimmed, 1–80
   chars, no control characters → else 400. `lat`/`lon` are used only when both
   are finite numbers in range.
2. Re-fetch weather server-side (unchanged); a failure means no weather.
3. Build both prompts: `buildPrompt(city, weather)` and
   `buildCfPrompt(city, weather)`.
4. Resolve the Cloudflare context once (`getCloudflareContext()` in a
   try/catch): `ai = env.AI ?? null`, `db = env.DB ?? null`.
5. `providers = configuredProviders()`; empty → 503
   `{ error: "설정된 이미지 provider가 없습니다" }`.
6. Cloudflare guards, checked before any Cloudflare call:
   `slidingWindow(hits, ip, 5, 10 min)` → `{ error: "잠시 많이 생성했어요!
   잠시 후 다시 시도해 주세요.", reason: "ip" }`; then, when a D1 binding
   exists, `bumpRouteDay(db, "weather", 30)` → `{ error: "오늘 Cloudflare 무료
   분량을 다 썼어요 — 내일 09:00에 채워져요.", reason: "day" }`. If the D1 write
   throws the request proceeds (a bookkeeping failure must not block the demo).
7. Dispatch all providers with `Promise.allSettled`. Each provider receives the
   prompt for its variant and `{ ai }`. A blocked Cloudflare call resolves to
   its guard error without calling the model.
8. Respond `{ prompts, weather: WeatherData | null, results }` where `prompts`
   holds one entry per variant in use (`default` and/or `clean`) and `results`
   is keyed by provider name. A provider that throws becomes
   `{ error: "provider threw: …" }` for its own key.

No HTTP-level rate-limit response: the limit applies to one provider, not to
the request.

## UI

- **`page.tsx`** — keeps `results` and adds `prompts`, `requestError`. The
  hard-coded `{ Gemini: …, OpenAI: … }` error fallback is replaced by a single
  error line. Loading copy "이미지를 굽고 있습니다...". Footer: "⚠️ 유료
  provider는 실제 API 비용, Cloudflare는 무료 할당량(neurons)을 사용합니다".
- **`WeatherCompare`** (`results`, `prompts`, `city`, `weather`):
  - Panels come from `Object.entries(results)` in response order. Grid: 1 panel
    → one centred column (`max-w-sm mx-auto`), 2 → `sm:grid-cols-2`, 3 or more
    → `sm:grid-cols-2 lg:grid-cols-3`.
  - Panel header: name, the result's `model` subtitle when present, latency
    when present. Body: image, error text, or nothing while pending.
  - When a result has `overlay`, the image sits in a relative box with a
    top-centred overlay: the city name that was sent in the request (Fredoka,
    large), `weatherEmoji`, the date via
    `formatWeatherDate(weather.date, navigator.language)`, and `min–max°C`.
    The page passes the response's `weather` when it has one (the image was
    drawn from it), otherwise its own client-side reading. Date and temperature
    appear only when that `weather` is known; the raw `date` string is shown if
    formatting returns `null`. Legibility comes from a soft top gradient
    (`#1A0A2E` → transparent) plus a text shadow.
  - Prompt section lists each entry of `prompts` with its own toggle:
    `default` → "공통 프롬프트", `clean` → "Cloudflare 프롬프트 (텍스트 없음)".
- **Shop card** (`src/data/donuts.ts`) — "Landmarks painted in live weather, by
  three AIs".

## Error handling (Cloudflare panel)

| Situation | Result |
|---|---|
| No `AI` binding in this runtime | "AI 바인딩이 이 환경에 없습니다" |
| Per-IP window exhausted | "잠시 많이 생성했어요! 잠시 후 다시 시도해 주세요." (`reason: "ip"`) |
| Daily cap reached | "오늘 Cloudflare 무료 분량을 다 썼어요 — 내일 09:00에 채워져요." (`reason: "day"`) |
| Error code 3036 (daily free allocation exhausted account-wide) | "오늘 무료 AI 할당량을 다 썼어요 (내일 09:00에 채워져요)" (`reason: "day"`) |
| Error code 5035 (model requires the paid plan) | "이 모델은 유료 플랜 전용이에요" |
| Error code 3040 (out of capacity) | retried once, then "Workers AI 오류: …" |
| 30 s deadline passed | "이미지 생성이 너무 오래 걸려요" |
| Empty or non-string image | "Cloudflare returned no image data" |
| Anything else | "Workers AI 오류: {message}" |

Gemini and OpenAI keep their existing behaviour ("API key not configured"
result when the key is absent, retry helper for 429/5xx).

## Cost

- Free plan: 10,000 neurons/day, shared with `/handwriting` and `/ai-lab`,
  reset 00:00 UTC (09:00 KST).
- `flux-2-klein-4b` returns no `usage`, so its cost is a price-table estimate:
  26.05 neurons per output 512×512 tile × 4 tiles (576×1024) ≈ 104 per image.
- 30 images/day ≈ 3.1k neurons ≈ 31 % of the daily allocation.

## Testing

`node:test` + tsx via `npm test`; `npx tsc --noEmit` after each change
(`npm test` does not type-check).

- `weather.test.ts`:
  - `buildPrompt("서울")` equals the exact pre-change string (shared prompt is
    byte-identical); the three existing `buildPrompt` tests stay as they are.
  - `describeWeatherScene` for 0, 3, 63, 75, 95 and an unknown code.
  - `weatherNegation` for a clear, a rain and a snow code.
  - `buildCfPrompt`: contains the city, the scene and the negation, and the
    no-text instruction; does not contain the text-layout paragraph or the
    "retrieve current weather" line; without weather it uses the mild default.
  - `weatherEmoji`, `formatWeatherDate` (ko-KR → "12월 17일", en-US →
    "December 17", invalid date → null, invalid locale → null).
- `image-providers.test.ts` (new) — a fake binding records `(model, input)`,
  parses `input.multipart` back with `new Request(...).formData()`:
  - model id and multipart fields (`prompt`, `576`, `1024`).
  - string image → data URL with `overlay: true`.
  - null binding, non-string image, 3036, 5035, generic error → mapped errors.
  - 3040 then success → one retry, image returned.
  - a binding that never resolves → timeout error (deadline overridable).
- `api-guards.test.ts`: `bumpRouteDay` counts per `(day, route)` and returns
  false above the cap.
- Manual: `curl` the route under `next dev` (remote AI binding) for two or
  three weather codes, then an isolated browser tab for the overlay.

## Risks to verify during implementation

1. The multipart stream has only been exercised in a plain worker through
   `wrangler dev --experimental_remote`. The same call must be confirmed inside
   the OpenNext route (`getCloudflareContext()`), locally and after deploy.
2. klein-4b neuron cost is unmeasured. One dashboard check after the first
   production image confirms the ≈104 estimate and the 30/day budget.

## As built (2026-12-17)

Nine code commits `4a26f9b`…`577b600`, plus the spec and plan — eleven in all. Pushed on Dave's
"푸시하자" (`250186b..577b600`, 2026-12-17 ≈07:20 UTC); the Workers Builds
check-run succeeded in about two minutes and version
`0a7e179d-55c6-4af1-9546-8e41bcb21a53` was created at 07:22:43 UTC.

- **Risk 1 resolved locally.** The multipart call works unchanged through
  `getCloudflareContext()` in the OpenNext route under `next dev` (remote AI
  binding): first request returned a 576×1024 JPEG in 4.2 s. Latency over nine
  images: 2.3–4.2 s. The response is `{ image: string }` as in the spike.
- **Scenes checked, one image each.** Seoul (code 2, partly cloudy): clean
  plate, N서울타워. Moscow (code 77, snow grains): St Basil's, snow-covered
  roofs, falling snow, no rain. Sapporo (code 51, drizzle, min −15.8 °C): the
  first image kept patches of snow on the roofs despite "Do not show snow.", so
  the rain negation was tightened to "Do not show snow, snow-covered roofs or
  falling snowflakes." (`e9fbdf2`); the second image had none. One sample per
  condition — a tendency, not proof.
- **Guards.** The per-IP window was exercised live: after five calls inside
  ten minutes the Cloudflare result became the "잠시 많이 생성했어요…" error
  while the route still answered 200. The 30/day cap was not exercised (it
  would cost ≈3.1k neurons); it rests on the `bumpRouteDay` unit test and code
  reading. The local dev D1 holds the verification counts; production D1 is
  untouched until deploy.
- **Tests.** `npm test` 301 pass (new file `image-providers.test.ts`, 9 tests;
  `weather` 25, `api-guards` 6), `npx tsc --noEmit` clean, `eslint` on the nine
  touched files reports 0 errors / 0 warnings. Reading a multipart stream back
  in a test needs `duplex: "half"` on Node 26, which the project's
  `RequestInit` type does not know — the helper types it locally.
- **UI as seen in an isolated browser tab** (context locale en-US, Seoul
  coordinates granted): one centred card, header "Cloudflare · FLUX.2 klein ·
  2273 ms", overlay "Seoul ⛅ December 17 2.5–5.9°C" legible on the pale sky,
  image 576×1024 shown at 216×384. A Korean-locale browser shows "12월 17일"
  (covered by the `ko-KR` unit test). With one panel the prompt block takes the
  card's width so it does not float at the far left.
- **Production, after the deploy:** `GET /weather` answers 200 with the new
  copy only; the validation path answers 400; the first image on the deployed
  worker came back in 3.9 s (2.0 s inside the worker) as a clean 576×1024
  plate with `providers: ["Cloudflare"]` and `overlay: true` — risk 1 holds on
  the deployed worker too. That image (Seoul, code 2, 2.5–5.9 °C) again showed
  light snow patches on roofs: the default negation says "snow on the ground"
  and never mentions roofs — the same gap that was closed for rain codes. Left
  as is at the time; fixed later the same day, see below.
- **Not verified:** the Gemini/OpenAI panels (no keys). The neuron cost could
  not be read from the dashboard — neither the Aside browser nor the shared
  browser is logged in to Cloudflare — but was measured later the same day
  through the API, see below.
- Verification used nine images through the route (≈940 neurons by the price
  table) on top of the spike's ≈1.1k.
- **Same day, dependency upgrade** (`e7b3dd8`: Next 16.5.3, OpenNext adapter
  1.21.1, wrangler 4.175.0 — the adapter has to move with Next 16.5, see the
  commit — live as version `2d7ed061-a1c5-4425-b809-8e8e7b2c34d6` from 08:03
  UTC). The route was re-verified on the deployed worker with two images:
  city only (`weather: null` and the no-weather prompt — by design, the route
  looks weather up only when `lat`/`lon` are sent) and with Seoul's coordinates
  (code 2, 2.5–5.9 °C, 3.6 s inside the worker). Both clean 576×1024 plates;
  the second again had snow-covered roofs. ≈208 neurons by the price table.
- **Same day, roof snow fixed.** The default negation now names roofs and
  trees, and below 3 °C the prompt adds one sentence that paints the snow-free
  winter look. Evidence — Toronto at code 0 and −0.9–2.6 °C unless noted, one
  seed per pair: negation alone left snow on 2 of 3 images; the abstract "It is
  cold, but it has not snowed: the rooftops, the trees and the ground are
  bare." on 3 of 7; dropping the temperature removed the snow but painted
  spring (green grass and leafy trees in December, 2 of 2); the concrete look
  was clean in 4 of 4, with the winter look intact (the two seeds where the
  abstract sentence had failed, plus two unseeded images through the built
  worker). Seoul (code 2, 2.5–5.9 °C) and Beijing were clean in 5 of 5 with the
  wider negation alone. Small samples — a tendency, not proof. Also seen and
  not addressed: klein still lettered a building with the city name in 2 of 5
  Seoul images (once "서울", once a logo-like string) despite "Render no text".
- **Same day, neurons measured** without the dashboard: the GraphQL Analytics
  API (`viewer.accounts[].aiInferenceAdaptiveGroups`, `dimensions { modelId
  neurons }`, `sum { totalNeurons }`, read with `wrangler auth token --json`)
  reported, for 2026-12-17 UTC up to 09:00, 104.20 neurons per 576×1024
  klein-4b image (24 images), 179.50 per 1008×1792 image (3) and 172.80 per
  flux-1-schnell image (2): 29 requests, 3,384.9 neurons, 34 % of the free
  10,000, experiments included. The ≈104 estimate holds; 30 images a day cost
  ≈3,126.
- **Same day, compatibility date** moved from 2024-12-30 to 2026-11-10 — the
  adapter's own default (`MIN_WRANGLER_COMPATIBILITY_DATE`), one week before
  two new runtime defaults (2026-11-17: `request.signal` on by default, new
  module registry). Verified on the local worker (workerd 1.20261210.1): 16
  pages, the API set and a D1 write; the endpoints answering 401/400/404
  answer the same on the old date in production.
