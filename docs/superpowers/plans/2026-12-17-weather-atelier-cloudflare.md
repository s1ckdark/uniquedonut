# Weather Atelier: Cloudflare Image Provider + Overlay — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/weather` produce images on production by adding Cloudflare Workers AI (FLUX.2 klein-4b) as a third image provider that draws a text-free "clean plate", with the city, date and temperature overlaid in HTML.

**Architecture:** `src/lib/weather.ts` gains a second prompt builder (clean plate) plus pure parsing/formatting helpers. `src/lib/image-providers.ts` gains `cloudflareProvider` behind the existing `ImageProvider` interface, which now tells each provider which prompt variant to use and hands it the AI binding. The route runs only configured providers and guards the Cloudflare call with an IP window and a D1 daily cap. The UI renders whatever providers answered.

**Tech Stack:** Next.js 16.2.2 route handlers (Web `Request`/`Response`), React 19, Tailwind v4, Cloudflare Workers AI via `getCloudflareContext()` from `@opennextjs/cloudflare`, D1, `node:test` + tsx.

**Spec:** `docs/superpowers/specs/2026-12-17-weather-atelier-cloudflare-design.md`

## Global Constraints

- Model `@cf/black-forest-labs/flux-2-klein-4b`, output 576×1024, multipart input only.
- `CF_TIMEOUT_MS = 30_000`, `CF_MAX_ATTEMPTS = 2`; only error code 3040 is retried.
- The shared prompt (`buildPrompt`) stays byte-identical — Task 1 pins it with a test.
- Guards: 5 calls per IP per `10 * 60_000` ms; 30 calls per UTC day in D1 table `api_days`, route key `"weather"`.
- A blocked or failed Cloudflare call is an error object for its own panel, never an HTTP error for the request.
- Gemini/OpenAI prompt and logic untouched. No new dependencies. No push, no deploy.
- Edit files under `src/` only with the Edit/Write tools (a repo hook blocks shell writes). D1 SQL only through `prepare().bind().run()` / `.first()`.
- `npm test` does not type-check: run `npx tsc --noEmit` after every task.
- One test file: `node --test --import tsx src/lib/<file>.test.ts`. All tests: `npm test`.

---

### Task 1: Shared prompt pinned byte-identical; date and request parsing

**Files:**
- Modify: `src/lib/weather.ts`
- Test: `src/lib/weather.test.ts`

**Interfaces:**
- Produces: `WeatherData.date?: string`, `GenerateRequest { city: string; lat?: number; lon?: number }`,
  `parseGenerateBody(body: unknown): GenerateRequest | null`, `parseWeather(data: unknown): WeatherData`,
  `fetchWeather` now returns `date` when Open-Meteo provides it.

- [ ] **Step 1: Write the failing tests**

Change the import line of `src/lib/weather.test.ts` and append these tests:

```ts
import {
  buildPrompt,
  describeWeather,
  parseGenerateBody,
  parseWeather,
} from "./weather";

// The prompt every non-Cloudflare provider receives. It must not change:
// there are no provider keys to re-verify the output with.
const SHARED_PROMPT_SEOUL = `Present a clear, 45° top-down view of a vertical (9:16) isometric miniature 3D cartoon scene, highlighting iconic landmarks centered in the composition to showcase precise and delicate modeling.

The scene features soft, refined textures with realistic PBR materials and gentle, lifelike lighting and shadow effects. Weather elements are creatively integrated into the urban architecture, establishing a dynamic interaction between the city's landscape and atmospheric conditions, creating an immersive weather ambiance.

Use a clean, unified composition with minimalistic aesthetics and a soft, solid-colored background that highlights the main content. The overall visual style is fresh and soothing.

Display a prominent weather icon at the top-center, with the date (x-small text) and temperature range (medium text) beneath it. The city name (large text) is positioned directly above the weather icon. The weather information has no background and can subtly overlap with the buildings.

The text should match the input city's native language.
Please retrieve current weather conditions for the specified city before rendering.

City name: 서울`;

test("buildPrompt: shared prompt is byte-identical to the pre-change template", () => {
  assert.equal(buildPrompt("서울"), SHARED_PROMPT_SEOUL);
  assert.equal(
    buildPrompt("서울", { tempMinC: 1, tempMaxC: 2, wmoCode: 0 }),
    `${SHARED_PROMPT_SEOUL}\n\nCurrent weather to render: clear sky (1–2°C)`,
  );
});

test("buildPrompt: a dollar sign in the city name is inserted literally", () => {
  assert.ok(buildPrompt("Cusco$&").endsWith("City name: Cusco$&"));
});

test("parseWeather: reads code, temps and the city-local date", () => {
  assert.deepEqual(
    parseWeather({
      current: { weather_code: 63 },
      daily: { time: ["2026-12-17"], temperature_2m_max: [5.6], temperature_2m_min: [2.7] },
    }),
    { wmoCode: 63, tempMaxC: 5.6, tempMinC: 2.7, date: "2026-12-17" },
  );
});

test("parseWeather: omits date when missing or malformed, keeps the zero fallbacks", () => {
  const base = {
    current: { weather_code: 1 },
    daily: { temperature_2m_max: [5], temperature_2m_min: [1] },
  };
  assert.deepEqual(parseWeather(base), { wmoCode: 1, tempMaxC: 5, tempMinC: 1 });
  assert.deepEqual(
    parseWeather({ ...base, daily: { ...base.daily, time: ["17.12.2026"] } }),
    { wmoCode: 1, tempMaxC: 5, tempMinC: 1 },
  );
  assert.deepEqual(parseWeather({}), { wmoCode: 0, tempMaxC: 0, tempMinC: 0 });
  assert.deepEqual(parseWeather(null), { wmoCode: 0, tempMaxC: 0, tempMinC: 0 });
});

test("parseGenerateBody: trims the city and keeps valid coordinates", () => {
  assert.deepEqual(parseGenerateBody({ city: "  서울 ", lat: 37.57, lon: 126.98 }), {
    city: "서울",
    lat: 37.57,
    lon: 126.98,
  });
});

test("parseGenerateBody: drops out-of-range, non-numeric or half-given coordinates", () => {
  assert.deepEqual(parseGenerateBody({ city: "Paris", lat: 91, lon: 2.35 }), { city: "Paris" });
  assert.deepEqual(parseGenerateBody({ city: "Paris", lat: "48.85" }), { city: "Paris" });
  assert.deepEqual(parseGenerateBody({ city: "Paris", lat: 48.85 }), { city: "Paris" });
  assert.deepEqual(parseGenerateBody({ city: "Paris" }), { city: "Paris" });
});

test("parseGenerateBody: rejects a missing, blank, oversized or control-character city", () => {
  assert.equal(parseGenerateBody({}), null);
  assert.equal(parseGenerateBody({ city: "   " }), null);
  assert.equal(parseGenerateBody({ city: 42 }), null);
  assert.equal(parseGenerateBody({ city: "x".repeat(81) }), null);
  assert.equal(parseGenerateBody({ city: "서울\u0000" }), null);
  assert.equal(parseGenerateBody(null), null);
  assert.equal(parseGenerateBody(["서울"]), null);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --import tsx src/lib/weather.test.ts`
Expected: FAIL — `parseWeather`/`parseGenerateBody` are not exported, and the `$&` test reports the city became `Cusco{city}`.

- [ ] **Step 3: Implement**

In `src/lib/weather.ts`, extend the types at the top of the file:

```ts
export interface WeatherData {
  tempMinC: number;
  tempMaxC: number;
  wmoCode: number;
  /** 도시 현지 날짜 YYYY-MM-DD (Open-Meteo daily.time[0]). 못 얻으면 없다. */
  date?: string;
}

/** POST /api/weather/generate 요청 본문. 좌표는 둘 다 유효할 때만 싣는다. */
export interface GenerateRequest {
  city: string;
  lat?: number;
  lon?: number;
}
```

Replace the `PROMPT_TEMPLATE` constant with the split blocks and helper. The three strings are the old template cut at its blank lines — not one character changes:

```ts
// 장면 세 문단 — 두 프롬프트(공통·Cloudflare)가 그대로 공유한다.
const SCENE_BLOCK = `Present a clear, 45° top-down view of a vertical (9:16) isometric miniature 3D cartoon scene, highlighting iconic landmarks centered in the composition to showcase precise and delicate modeling.

The scene features soft, refined textures with realistic PBR materials and gentle, lifelike lighting and shadow effects. Weather elements are creatively integrated into the urban architecture, establishing a dynamic interaction between the city's landscape and atmospheric conditions, creating an immersive weather ambiance.

Use a clean, unified composition with minimalistic aesthetics and a soft, solid-colored background that highlights the main content. The overall visual style is fresh and soothing.`;

// 글자를 이미지 안에 그리게 하는 문단 — 공통 프롬프트(Gemini·OpenAI)에만 들어간다.
const TEXT_BLOCK = `Display a prominent weather icon at the top-center, with the date (x-small text) and temperature range (medium text) beneath it. The city name (large text) is positioned directly above the weather icon. The weather information has no background and can subtly overlap with the buildings.

The text should match the input city's native language.
Please retrieve current weather conditions for the specified city before rendering.`;

const CITY_LINE = "City name: {city}";

const PROMPT_TEMPLATE = `${SCENE_BLOCK}\n\n${TEXT_BLOCK}\n\n${CITY_LINE}`;

/** {city}를 도시명으로 바꾼다. "$&" 같은 치환 패턴이 아니라 글자 그대로 들어가게 한다. */
function withCity(template: string, city: string): string {
  return template.replace("{city}", () => city);
}
```

In `buildPrompt`, change the first line to use the helper (everything else stays):

```ts
export function buildPrompt(city: string, weather?: WeatherData): string {
  let prompt = withCity(PROMPT_TEMPLATE, city);
```

Add the request validator right above `fetchReverseGeocode`:

```ts
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CITY_MAX = 80;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function isCoord(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/** /api/weather/generate 본문 검증. 도시명은 1-80자(제어문자 불가), 좌표는
 *  둘 다 범위 안의 숫자일 때만 유지한다. 잘못되면 null. */
export function parseGenerateBody(body: unknown): GenerateRequest | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { city, lat, lon } = body as Record<string, unknown>;
  if (typeof city !== "string") return null;
  const trimmed = city.trim();
  if (trimmed.length < 1 || trimmed.length > CITY_MAX || CONTROL_CHARS.test(trimmed)) return null;
  if (isCoord(lat, -90, 90) && isCoord(lon, -180, 180)) return { city: trimmed, lat, lon };
  return { city: trimmed };
}
```

Replace the body of `fetchWeather` from `const data = (await res.json()) as {` to the end of the function with a pure parser:

```ts
/** Open-Meteo 응답 → WeatherData. 없는 값은 0으로 떨어진다(기존 동작). */
export function parseWeather(data: unknown): WeatherData {
  const d = (data ?? {}) as {
    current?: { weather_code?: number };
    daily?: { time?: unknown; temperature_2m_max?: number[]; temperature_2m_min?: number[] };
  };
  const wmoCode = d.current?.weather_code ?? 0;
  const tempMaxC = d.daily?.temperature_2m_max?.[0] ?? 0;
  const tempMinC = d.daily?.temperature_2m_min?.[0] ?? 0;
  const time: unknown = d.daily?.time;
  const rawDate = Array.isArray(time) ? time[0] : undefined;
  const date = typeof rawDate === "string" && ISO_DATE.test(rawDate) ? rawDate : undefined;
  return date ? { wmoCode, tempMaxC, tempMinC, date } : { wmoCode, tempMaxC, tempMinC };
}
```

and make `fetchWeather` end with:

```ts
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`weather fetch failed: ${res.status}`);
  }
  return parseWeather(await res.json());
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test --import tsx src/lib/weather.test.ts`
Expected: PASS, 16 tests (9 existing + 7 new).

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add src/lib/weather.ts src/lib/weather.test.ts
git commit -m "feat(weather): pin the shared prompt and parse weather date and request body"
```

---

### Task 2: Clean-plate prompt for Cloudflare

**Files:**
- Modify: `src/lib/weather.ts`
- Test: `src/lib/weather.test.ts`

**Interfaces:**
- Consumes: `WeatherData`, `describeWeather`, `SCENE_BLOCK`, `CITY_LINE`, `withCity` from Task 1.
- Produces: `describeWeatherScene(wmoCode: number): string`,
  `weatherNegation(wmoCode: number): string`,
  `buildCfPrompt(city: string, weather?: WeatherData): string`.

- [ ] **Step 1: Write the failing tests**

Add `buildCfPrompt`, `describeWeatherScene`, `weatherNegation` to the import list and append:

```ts
test("describeWeatherScene: maps representative WMO codes to visual scenes", () => {
  assert.match(describeWeatherScene(0), /clear sunny day/);
  assert.match(describeWeatherScene(3), /overcast/);
  assert.match(describeWeatherScene(63), /rain streaks/);
  assert.match(describeWeatherScene(75), /falling snowflakes/);
  assert.match(describeWeatherScene(95), /thunderstorm/);
  assert.equal(describeWeatherScene(1234), "the weather described above");
});

test("weatherNegation: forbids only the precipitation the code does not call for", () => {
  assert.equal(weatherNegation(0), "Do not show rain, falling snow or snow on the ground.");
  assert.equal(weatherNegation(63), "Do not show snow.");
  assert.equal(weatherNegation(75), "Do not show rain or thunderstorms.");
});

test("buildCfPrompt: same scene, no-text rule, city, weather clause with scene and negation", () => {
  const prompt = buildCfPrompt("서울", { tempMinC: 2.7, tempMaxC: 5.6, wmoCode: 1 });
  assert.ok(prompt.startsWith("Present a clear, 45° top-down view"));
  assert.ok(prompt.includes("Leave the top third of the image as clean, empty open sky"));
  assert.ok(prompt.includes("Render no text, no letters, no numbers and no logos"));
  assert.ok(prompt.includes("City name: 서울"));
  assert.ok(prompt.includes("Current weather to render: mainly clear (2.7–5.6°C)."));
  assert.ok(prompt.includes("Show this weather in the sky and the scene: mostly sunny"));
  assert.ok(prompt.endsWith("Do not show rain, falling snow or snow on the ground."));
});

test("buildCfPrompt: never asks the model to draw text or look up weather", () => {
  const prompt = buildCfPrompt("서울", { tempMinC: 2.7, tempMaxC: 5.6, wmoCode: 1 });
  assert.ok(!prompt.includes("Display a prominent weather icon"));
  assert.ok(!prompt.includes("The text should match"));
  assert.ok(!prompt.includes("Please retrieve current weather"));
});

test("buildCfPrompt: without weather falls back to mild clear weather", () => {
  const prompt = buildCfPrompt("Paris");
  assert.ok(prompt.includes("City name: Paris"));
  assert.ok(prompt.includes("Current weather to render: unknown."));
  assert.ok(prompt.endsWith("Do not show rain or snow."));
});

test("buildCfPrompt: shares the three scene paragraphs with the default prompt", () => {
  const sceneOf = (text: string) => text.split("\n\n").slice(0, 3).join("\n\n");
  assert.equal(sceneOf(buildCfPrompt("서울")), sceneOf(buildPrompt("서울")));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --import tsx src/lib/weather.test.ts`
Expected: FAIL — `describeWeatherScene`/`weatherNegation`/`buildCfPrompt` are not exported.

- [ ] **Step 3: Implement**

In `src/lib/weather.ts`, add right after `describeWeather`:

```ts
// WMO 코드 → 화면 장면. Cloudflare(FLUX.2) 프롬프트 전용 — 이미지 모델은
// "mainly clear" 같은 요약어만으로 눈 덮인 지붕을 그리기도 한다(2026-12-17 스파이크).
const FOG = "foggy, thick mist and haze, low visibility, soft pale light";
const DRIZZLE = "light drizzle, fine rain streaks, wet shiny streets, people with umbrellas";
const RAIN = "rain, rain streaks, wet reflective streets, people with umbrellas";
const SNOW = "snowing, falling snowflakes, snow-covered roofs and streets";
const STORM = "a thunderstorm, dark storm clouds, lightning, heavy rain";

const SCENE: Record<number, string> = {
  0: "a clear sunny day, cloudless blue sky, bright sunlight",
  1: "mostly sunny, bright sunshine with a few small light clouds",
  2: "partly cloudy, sun peeking through scattered clouds",
  3: "overcast, grey cloudy sky, soft diffused light, no direct sun",
  45: FOG,
  48: FOG,
  51: DRIZZLE,
  53: DRIZZLE,
  55: DRIZZLE,
  61: RAIN,
  63: RAIN,
  65: RAIN,
  71: SNOW,
  73: SNOW,
  75: SNOW,
  77: SNOW,
  80: RAIN,
  81: RAIN,
  82: RAIN,
  85: SNOW,
  86: SNOW,
  95: STORM,
  96: STORM,
  99: STORM,
};
const SCENE_FALLBACK = "the weather described above";

const RAIN_CODES = new Set([51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99]);
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);

/** Convert a WMO weather code into visual language for the image model. */
export function describeWeatherScene(wmoCode: number): string {
  return SCENE[wmoCode] ?? SCENE_FALLBACK;
}

/** Tell the image model which precipitation NOT to draw for this code. */
export function weatherNegation(wmoCode: number): string {
  if (RAIN_CODES.has(wmoCode)) return "Do not show snow.";
  if (SNOW_CODES.has(wmoCode)) return "Do not show rain or thunderstorms.";
  return "Do not show rain, falling snow or snow on the ground.";
}
```

Add right after `buildPrompt`:

```ts
// 글자 없이 비워 두는 문단 — Cloudflare(FLUX.2) 전용. 도시명·날짜·온도는
// 페이지가 HTML로 올린다(한글 도시명을 모델이 잘못 그리는 일이 있었다).
const CF_TEXT_BLOCK =
  "Leave the top third of the image as clean, empty open sky — a title will be added digitally on top. " +
  "Render no text, no letters, no numbers and no logos anywhere in the image.";

const CF_NO_WEATHER =
  "Current weather to render: unknown. Show pleasant mild weather: a clear sunny sky with a few light clouds. " +
  "Do not show rain or snow.";

/** Cloudflare(FLUX.2)용 프롬프트 — 같은 장면 문단에 글자 금지 + 구체적인 날씨 묘사. */
export function buildCfPrompt(city: string, weather?: WeatherData): string {
  const base = `${SCENE_BLOCK}\n\n${CF_TEXT_BLOCK}\n\n${withCity(CITY_LINE, city)}`;
  if (!weather) return `${base}\n\n${CF_NO_WEATHER}`;
  const clause =
    `Current weather to render: ${describeWeather(weather.wmoCode)} (${weather.tempMinC}–${weather.tempMaxC}°C). ` +
    `Show this weather in the sky and the scene: ${describeWeatherScene(weather.wmoCode)}. ` +
    weatherNegation(weather.wmoCode);
  return `${base}\n\n${clause}`;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test --import tsx src/lib/weather.test.ts`
Expected: PASS, 22 tests.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add src/lib/weather.ts src/lib/weather.test.ts
git commit -m "feat(weather): add clean-plate prompt with weather scene hints for Cloudflare"
```

---

### Task 3: Overlay helpers — weather emoji and date formatting

**Files:**
- Modify: `src/lib/weather.ts`
- Test: `src/lib/weather.test.ts`

**Interfaces:**
- Consumes: `RAIN_CODES`, `SNOW_CODES`, `ISO_DATE` from Tasks 1–2.
- Produces: `weatherEmoji(wmoCode: number): string`, `formatWeatherDate(date: string, locale: string): string | null`.

- [ ] **Step 1: Write the failing tests**

Add `formatWeatherDate`, `weatherEmoji` to the import list and append:

```ts
test("weatherEmoji: one emoji per weather family, in code-point form", () => {
  assert.equal(weatherEmoji(0), "\u2600\uFE0F"); // ☀️
  assert.equal(weatherEmoji(1), "\uD83C\uDF24\uFE0F"); // 🌤️
  assert.equal(weatherEmoji(2), "\u26C5"); // ⛅
  assert.equal(weatherEmoji(3), "\u2601\uFE0F"); // ☁️
  assert.equal(weatherEmoji(45), "\uD83C\uDF2B\uFE0F"); // 🌫️
  assert.equal(weatherEmoji(53), "\uD83C\uDF26\uFE0F"); // 🌦️
  assert.equal(weatherEmoji(63), "\uD83C\uDF27\uFE0F"); // 🌧️
  assert.equal(weatherEmoji(75), "\uD83C\uDF28\uFE0F"); // 🌨️
  assert.equal(weatherEmoji(95), "\u26C8\uFE0F"); // ⛈️
  assert.equal(weatherEmoji(1234), "\uD83C\uDF24\uFE0F"); // unknown → 🌤️
});

test("formatWeatherDate: formats the calendar date in the given locale", () => {
  assert.equal(formatWeatherDate("2026-12-17", "ko-KR"), "12월 17일");
  assert.equal(formatWeatherDate("2026-12-17", "en-US"), "December 17");
  // Read as UTC noon, so an evening in KST still shows the 17th.
  assert.equal(formatWeatherDate("2026-12-17", "ja-JP"), "12月17日");
});

test("formatWeatherDate: returns null for an invalid date or locale", () => {
  assert.equal(formatWeatherDate("2026-13-45", "ko-KR"), null);
  assert.equal(formatWeatherDate("17.12.2026", "ko-KR"), null);
  assert.equal(formatWeatherDate("2026-12-17", "not-a-locale!"), null);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --import tsx src/lib/weather.test.ts`
Expected: FAIL — neither function is exported.

- [ ] **Step 3: Implement**

Add right after `weatherNegation` in `src/lib/weather.ts`:

```ts
/** 오버레이용 날씨 이모지. 코드 포인트로 쓴다(변형 선택자가 빠지지 않게). */
export function weatherEmoji(wmoCode: number): string {
  if (wmoCode === 0) return "\u2600\uFE0F"; // ☀️
  if (wmoCode === 1) return "\uD83C\uDF24\uFE0F"; // 🌤️
  if (wmoCode === 2) return "\u26C5"; // ⛅
  if (wmoCode === 3) return "\u2601\uFE0F"; // ☁️
  if (wmoCode === 45 || wmoCode === 48) return "\uD83C\uDF2B\uFE0F"; // 🌫️
  if (wmoCode >= 51 && wmoCode <= 55) return "\uD83C\uDF26\uFE0F"; // 🌦️
  if (RAIN_CODES.has(wmoCode)) return wmoCode >= 95 ? "\u26C8\uFE0F" : "\uD83C\uDF27\uFE0F"; // ⛈️ / 🌧️
  if (SNOW_CODES.has(wmoCode)) return "\uD83C\uDF28\uFE0F"; // 🌨️
  return "\uD83C\uDF24\uFE0F"; // 🌤️
}
```

Add right above `parseGenerateBody`:

```ts
/** YYYY-MM-DD을 로캘의 날짜("12월 17일")로. UTC 자정은 KST에서 하루 전으로
 *  밀리므로 UTC 정오로 읽는다. 날짜·로캘이 아니면 null. */
export function formatWeatherDate(date: string, locale: string): string | null {
  if (!ISO_DATE.test(date)) return null;
  const noon = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(noon.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", timeZone: "UTC" }).format(noon);
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test --import tsx src/lib/weather.test.ts`
Expected: PASS, 25 tests.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add src/lib/weather.ts src/lib/weather.test.ts
git commit -m "feat(weather): add weather emoji and locale date formatting for the overlay"
```

---

### Task 4: Generic daily counter `bumpRouteDay`

**Files:**
- Modify: `src/lib/api-guards.ts`
- Test: `src/lib/api-guards.test.ts`

**Interfaces:**
- Produces: `API_DAYS_SQL: string`,
  `bumpRouteDay(db: Pick<D1Database, "prepare">, route: string, cap: number, day?: string): Promise<boolean>`.

- [ ] **Step 1: Write the failing test**

Add `API_DAYS_SQL`, `bumpRouteDay` to the import list of `src/lib/api-guards.test.ts`, add this stub next to `fakeDaysDb`, and append the test:

```ts
/** 단위 테스트용 메모리 D1 스텁 — api_days의 (day, route) 카운트만 흉내 낸다. */
function fakeRoutesDb(): { db: D1Database; rows: Map<string, number> } {
  const rows = new Map<string, number>();
  const key = (bound: unknown[]) => `${bound[0]}|${bound[1]}`;
  const db: D1Database = {
    prepare(query: string): D1PreparedStatement {
      let bound: unknown[] = [];
      const stmt: D1PreparedStatement = {
        bind(...values: unknown[]) {
          bound = values;
          return stmt;
        },
        async run() {
          if (query.includes("CREATE TABLE")) return { success: true };
          const k = key(bound);
          rows.set(k, (rows.get(k) ?? 0) + 1);
          return { success: true, meta: { changes: 1 } };
        },
        async first<T>() {
          const count = rows.get(key(bound));
          return (count === undefined ? null : { count }) as T | null;
        },
        async all<T>() {
          return { results: [] as T[] };
        },
      };
      return stmt;
    },
  };
  return { db, rows };
}

test("bumpRouteDay: counts per (day, route) and reports when over cap", async () => {
  const { db, rows } = fakeRoutesDb();
  assert.equal(await bumpRouteDay(db, "weather", 2, "2026-12-17"), true);
  assert.equal(await bumpRouteDay(db, "weather", 2, "2026-12-17"), true);
  assert.equal(await bumpRouteDay(db, "weather", 2, "2026-12-17"), false);
  // another route and another day have their own budget
  assert.equal(await bumpRouteDay(db, "ai-lab", 1, "2026-12-17"), true);
  assert.equal(await bumpRouteDay(db, "weather", 2, "2026-12-18"), true);
  assert.deepEqual([...rows], [
    ["2026-12-17|weather", 3],
    ["2026-12-17|ai-lab", 1],
    ["2026-12-18|weather", 1],
  ]);
  assert.match(API_DAYS_SQL, /CREATE TABLE IF NOT EXISTS api_days/);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test --import tsx src/lib/api-guards.test.ts`
Expected: FAIL — `bumpRouteDay` is not exported.

- [ ] **Step 3: Implement**

Append to `src/lib/api-guards.ts`:

```ts
export const API_DAYS_SQL = `CREATE TABLE IF NOT EXISTS api_days (
  day TEXT NOT NULL,
  route TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, route)
)`;

const BUMP_ROUTE_SQL = `INSERT INTO api_days (day, route, count) VALUES (?, ?, 1)
       ON CONFLICT(day, route) DO UPDATE SET count = count + 1`;
const READ_ROUTE_SQL = "SELECT count FROM api_days WHERE day = ? AND route = ?";

/** api_days의 (day, route) 카운트를 1 올리고, cap 이하이면 true. */
export async function bumpRouteDay(
  db: Pick<D1Database, "prepare">,
  route: string,
  cap: number,
  day: string = utcDay(),
): Promise<boolean> {
  await db.prepare(API_DAYS_SQL).run();
  await db.prepare(BUMP_ROUTE_SQL).bind(day, route).run();
  const row = await db.prepare(READ_ROUTE_SQL).bind(day, route).first<{ count: number }>();
  return (row?.count ?? 0) <= cap;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test --import tsx src/lib/api-guards.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add src/lib/api-guards.ts src/lib/api-guards.test.ts
git commit -m "feat(api-guards): add route-keyed daily counter api_days"
```

---

### Task 5: Cloudflare image provider

**Files:**
- Modify: `src/lib/image-providers.ts`
- Create: `src/lib/image-providers.test.ts`

**Interfaces:**
- Produces:
  - `AiBinding { run(model: string, input: unknown): Promise<unknown> }`
  - `ImageResult { image; latencyMs; overlay?: boolean; model?: string }`, `ProviderError { error; reason?: "ip" | "day" }`
  - `ProviderContext { ai: AiBinding | null }`, `PromptVariant = "default" | "clean"`
  - `ImageProvider { name; configured; promptVariant; generate(prompt, ctx) }`
  - constants `CF_IMAGE_MODEL`, `CF_IMAGE_WIDTH`, `CF_IMAGE_HEIGHT`, `CF_IMAGE_TIMEOUT_MS`, `CF_MAX_ATTEMPTS`, `CF_ERRORS`
  - `cloudflareProvider: ImageProvider`, `allProviders`, `configuredProviders(): ImageProvider[]`
  - `generateCloudflareImage(prompt: string, ai: AiBinding | null, timeoutMs?: number): Promise<ProviderResponse>`

- [ ] **Step 1: Write the failing test file**

Create `src/lib/image-providers.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CF_ERRORS,
  CF_IMAGE_HEIGHT,
  CF_IMAGE_MODEL,
  CF_IMAGE_TIMEOUT_MS,
  CF_IMAGE_WIDTH,
  CF_MAX_ATTEMPTS,
  allProviders,
  cloudflareProvider,
  configuredProviders,
  generateCloudflareImage,
  isError,
  type AiBinding,
} from "./image-providers";

/** multipart 본문을 다시 FormData로 읽는다(스트림은 한 번만 읽힌다). */
async function readMultipart(input: unknown): Promise<FormData> {
  const { body, contentType } = (input as { multipart: { body: ReadableStream; contentType: string | null } })
    .multipart;
  return new Request("http://localhost/", {
    method: "POST",
    body,
    headers: { "content-type": contentType ?? "" },
  }).formData();
}

const fakeAi = (run: AiBinding["run"]): AiBinding => ({ run });
const capacityError = () => Object.assign(new Error("capacity"), { code: 3040 });

test("cloudflareProvider: clean-plate variant, always configured, klein model at 9:16", () => {
  assert.equal(cloudflareProvider.name, "Cloudflare");
  assert.equal(cloudflareProvider.promptVariant, "clean");
  assert.equal(cloudflareProvider.configured, true);
  assert.equal(CF_IMAGE_MODEL, "@cf/black-forest-labs/flux-2-klein-4b");
  assert.equal(CF_IMAGE_WIDTH, 576);
  assert.equal(CF_IMAGE_HEIGHT, 1024);
  assert.equal(CF_IMAGE_TIMEOUT_MS, 30_000);
  assert.equal(CF_MAX_ATTEMPTS, 2);
  assert.deepEqual(allProviders.map((p) => p.name), ["Gemini", "OpenAI", "Cloudflare"]);
  // Cloudflare needs no key, so it is configured even in a bare test environment.
  assert.ok(configuredProviders().includes(cloudflareProvider));
});

test("generateCloudflareImage: sends multipart prompt + 9:16 size and returns an overlay data URL", async () => {
  const calls: { model: string; prompt: FormDataEntryValue | null; width: FormDataEntryValue | null; height: FormDataEntryValue | null }[] = [];
  const ai = fakeAi(async (model, input) => {
    const form = await readMultipart(input);
    calls.push({ model, prompt: form.get("prompt"), width: form.get("width"), height: form.get("height") });
    return { image: "QUJD" };
  });
  const out = await generateCloudflareImage("a tiny Seoul", ai);
  assert.equal(isError(out), false);
  if (!isError(out)) {
    assert.equal(out.image, "data:image/jpeg;base64,QUJD");
    assert.equal(out.overlay, true);
    assert.equal(out.model, "FLUX.2 klein");
    assert.ok(out.latencyMs >= 0);
  }
  assert.deepEqual(calls, [
    { model: CF_IMAGE_MODEL, prompt: "a tiny Seoul", width: "576", height: "1024" },
  ]);
});

test("generateCloudflareImage: no binding or an unusable image is an error", async () => {
  assert.deepEqual(await generateCloudflareImage("x", null), { error: CF_ERRORS.noBinding });
  for (const image of ["", undefined, 42, [1, 2, 3]]) {
    assert.deepEqual(await generateCloudflareImage("x", fakeAi(async () => ({ image }))), {
      error: CF_ERRORS.noImage,
    });
  }
});

test("generateCloudflareImage: maps Workers AI error codes to friendly messages", async () => {
  const quota = await generateCloudflareImage("x", fakeAi(async () => { throw Object.assign(new Error("code 3036"), { code: 3036 }); }));
  assert.deepEqual(quota, { error: CF_ERRORS.quota, reason: "day" });
  const paid = await generateCloudflareImage("x", fakeAi(async () => { throw { code: 5035, message: "upgrade" }; }));
  assert.deepEqual(paid, { error: CF_ERRORS.paid });
  const other = await generateCloudflareImage("x", fakeAi(async () => { throw new Error("boom"); }));
  assert.deepEqual(other, { error: "Workers AI 오류: boom" });
  const notAnError = await generateCloudflareImage("x", fakeAi(async () => { throw "nope"; }));
  assert.deepEqual(notAnError, { error: "Workers AI 오류: nope" });
});

test("generateCloudflareImage: retries out-of-capacity once, with a fresh multipart body", async () => {
  let calls = 0;
  const ai = fakeAi(async (_model, input) => {
    await readMultipart(input); // a reused stream would fail here
    calls += 1;
    if (calls === 1) throw capacityError();
    return { image: "QUJD" };
  });
  const out = await generateCloudflareImage("x", ai);
  assert.equal(calls, 2);
  assert.equal(isError(out), false);
  if (!isError(out)) assert.equal(out.image, "data:image/jpeg;base64,QUJD");
});

test("generateCloudflareImage: gives up after the second capacity error", async () => {
  let calls = 0;
  const out = await generateCloudflareImage("x", fakeAi(async () => { calls += 1; throw capacityError(); }));
  assert.equal(calls, CF_MAX_ATTEMPTS);
  assert.deepEqual(out, { error: "Workers AI 오류: capacity" });
});

test("generateCloudflareImage: a hanging call times out and is not retried", async () => {
  let calls = 0;
  const out = await generateCloudflareImage(
    "x",
    fakeAi(() => {
      calls += 1;
      return new Promise(() => {});
    }),
    20,
  );
  assert.equal(calls, 1);
  assert.deepEqual(out, { error: CF_ERRORS.timeout });
});

test("generateCloudflareImage: other errors are not retried", async () => {
  let calls = 0;
  await generateCloudflareImage("x", fakeAi(async () => { calls += 1; throw new Error("boom"); }));
  assert.equal(calls, 1);
});

test("gemini and openai: default prompt variant; without a key they report it and never call out", async () => {
  const keyed = [
    [allProviders[0], "GEMINI_API_KEY"],
    [allProviders[1], "OPENAI_API_KEY"],
  ] as const;
  for (const [provider, key] of keyed) {
    assert.equal(provider.promptVariant, "default");
    if (!provider.configured) {
      assert.deepEqual(await provider.generate("x", { ai: null }), { error: `${key} not configured` });
    }
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test --import tsx src/lib/image-providers.test.ts`
Expected: FAIL — none of the `CF_*` exports exist.

- [ ] **Step 3: Implement**

In `src/lib/image-providers.ts` replace everything from `export interface ImageResult {` through `export function isError` with:

```ts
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
```

In `geminiProvider` add `promptVariant: "default",` after `name: "Gemini",` and change its signature line to `async generate(prompt: string): Promise<ProviderResponse> {`. Do the same for `openaiProvider` (`promptVariant: "default",` after `name: "OpenAI",`).

Replace the last line (`export const allProviders …`) with:

```ts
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
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test --import tsx src/lib/image-providers.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: errors only in `src/app/api/weather/generate/route.ts` (its `provider.generate(prompt)` call is now missing the context argument); Task 6 rewrites that file. If `src/lib/image-providers.test.ts` itself errors, fix the test before moving on.

- [ ] **Step 6: Commit**

```bash
git add src/lib/image-providers.ts src/lib/image-providers.test.ts
git commit -m "feat(weather): add Cloudflare FLUX.2 klein image provider with retries and error mapping"
```

---

### Task 6: Route handler — configured providers only, guards, prompts

**Files:**
- Modify: `src/app/api/weather/generate/route.ts`

**Interfaces:**
- Consumes: `buildPrompt`, `buildCfPrompt`, `fetchWeather`, `parseGenerateBody`, `WeatherData` (Tasks 1–2);
  `cloudflareProvider`, `configuredProviders`, `PromptVariant`, `AiBinding`, `ProviderError`, `ProviderResponse` (Task 5);
  `bumpRouteDay`, `clientIp`, `slidingWindow`, `D1Database` (Task 4).
- Produces: `POST` → `{ prompts: Partial<Record<PromptVariant, string>>; weather: WeatherData | null; results: Record<string, ProviderResponse> }`.

- [ ] **Step 1: Replace the route**

Write `src/app/api/weather/generate/route.ts`:

```ts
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
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no output. (`page.tsx` still compiles — it casts the response with its own type — but it reads a `prompt` field the route no longer sends, so it shows no prompt until Task 7.)

- [ ] **Step 3: Exercise the route under the dev server**

Check for a server first: `lsof -nP -iTCP:3000 -sTCP:LISTEN`. If none, start one in the background from the project directory with `npm run dev`, then wait until `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/weather` prints `200`.

Validation path (no AI call):

```bash
curl -s -X POST http://localhost:3000/api/weather/generate -H 'content-type: application/json' -d '{"city":""}'
```
Expected: HTTP 400 `{"error":"city is required (1-80자, 제어문자 불가)"}`.

Real path — one image (≈104 neurons):

```bash
curl -s -X POST http://localhost:3000/api/weather/generate -H 'content-type: application/json' \
  -d '{"city":"서울","lat":37.5665,"lon":126.978}' \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const r=j.results?.Cloudflare;console.log(JSON.stringify({weather:j.weather,promptKeys:Object.keys(j.prompts??{}),providers:Object.keys(j.results??{}),error:r?.error,latencyMs:r?.latencyMs,imagePrefix:r?.image?.slice(0,30),imageChars:r?.image?.length,overlay:r?.overlay,model:r?.model}))})'
```
Expected: `providers:["Cloudflare"]`, `promptKeys:["clean"]`, `overlay:true`, `model:"FLUX.2 klein"`, `imageChars` around 380,000, no `error`. This is the check that the multipart stream survives `getCloudflareContext()` in OpenNext (risk 1 of the spec).

Then exercise the scene hint on a weather family other than "mainly clear" (≈104 neurons per image). Find a city that is raining or snowing right now — codes 51–82 are rain, 71–86 snow:

```bash
for place in "London 51.5072 -0.1276" "Sapporo 43.0618 141.3545" "Singapore 1.3521 103.8198" "Vancouver 49.2827 -123.1207"; do set -- $place; curl -s "https://api.open-meteo.com/v1/forecast?latitude=$2&longitude=$3&current=weather_code&timezone=auto" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(process.argv[1],JSON.parse(s).current.weather_code))' "$1"; done
```

Call the route for one rain-code city and one snow-code city from this table (if nothing is snowing, take a second rain city and say so in the report). Save each response, then decode the Cloudflare image to a file with the `base64` CLI and look at it:

| City | lat | lon |
|---|---|---|
| London | 51.5072 | -0.1276 |
| 札幌 | 43.0618 | 141.3545 |
| Singapore | 1.3521 | 103.8198 |
| Vancouver | 49.2827 | -123.1207 |

```bash
curl -s -o /tmp/wa-scene-1.json -X POST http://localhost:3000/api/weather/generate -H 'content-type: application/json' -d '{"city":"London","lat":51.5072,"lon":-0.1276}'
node -e 'const j=JSON.parse(require("fs").readFileSync("/tmp/wa-scene-1.json","utf8"));const r=j.results.Cloudflare;console.log(JSON.stringify({weather:j.weather,error:r.error,latencyMs:r.latencyMs,imageChars:r.image?.length,overlay:r.overlay}));if(r.image)process.stdout.write(r.image.split(",")[1])' | base64 -D -o /tmp/wa-scene-1.jpg
```

Repeat with `wa-scene-2` and the second city. Expected: both print a weather object, no `error`, `overlay:true`; the rain image shows wet streets/umbrellas and no snow, the snow image shows snow and no rain. If the `base64` write is refused by the repo hook, skip the file and judge the scene from the browser check in Task 7 instead.

- [ ] **Step 4: Commit**

```bash
git add src/app/api/weather/generate/route.ts
git commit -m "feat(weather): run configured providers with Cloudflare guards and per-variant prompts"
```

---

### Task 7: UI — dynamic panels, title overlay, per-variant prompts

**Files:**
- Modify: `src/components/WeatherCompare.tsx`, `src/app/weather/page.tsx`

**Interfaces:**
- Consumes: `ProviderResponse` (type), `formatWeatherDate`, `weatherEmoji`, `WeatherData` (Tasks 1–5), the route response shape from Task 6.

- [ ] **Step 1: Rewrite `WeatherCompare.tsx`**

```tsx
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
        <div className="mt-4 space-y-2">
          {Object.entries(prompts).map(([variant, text]) => (
            <PromptBlock key={variant} label={PROMPT_LABELS[variant] ?? variant} text={text} />
          ))}
        </div>
      )}
    </section>
  );
}
```

- [ ] **Step 2: Update `page.tsx`**

In `src/app/weather/page.tsx` replace the four result states with six:

```tsx
  const [generating, setGenerating] = useState(false);
  const [results, setResults] = useState<Record<string, ProviderResponse> | null>(null);
  const [prompts, setPrompts] = useState<Record<string, string> | null>(null);
  const [generated, setGenerated] = useState<{ city: string; weather: WeatherData | null } | null>(
    null,
  );
  const [requestError, setRequestError] = useState<string | null>(null);
```

Replace `handleGenerate` with:

```tsx
  async function handleGenerate(cityName: string) {
    setGenerating(true);
    setResults(null);
    setPrompts(null);
    setGenerated(null);
    setRequestError(null);
    try {
      const res = await fetch("/api/weather/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city: cityName,
          lat: coords?.lat,
          lon: coords?.lon,
        }),
      });
      const data = (await res.json()) as {
        prompts?: Record<string, string>;
        weather?: WeatherData | null;
        results?: Record<string, ProviderResponse>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setPrompts(data.prompts ?? null);
      // 그림은 서버가 읽은 날씨로 그렸다 — 오버레이도 그 값이 맞다.
      setGenerated({ city: cityName, weather: data.weather ?? null });
      setResults(data.results ?? null);
    } catch (err) {
      setRequestError((err as Error).message);
    } finally {
      setGenerating(false);
    }
  }
```

Replace the block from `{generating && (` down to `{results && <WeatherCompare … />}` with:

```tsx
        {generating && (
          <p className="py-12 text-center text-white/50">이미지를 굽고 있습니다...</p>
        )}

        {requestError && (
          <p className="py-8 text-center text-[#FF6B9D]">{requestError}</p>
        )}

        {results && generated && (
          <WeatherCompare
            results={results}
            prompts={prompts}
            city={generated.city}
            weather={generated.weather ?? weather}
          />
        )}
```

Replace the footer text with:

```tsx
          ⚠️ 유료 provider는 실제 API 비용, Cloudflare는 무료 할당량(neurons)을 사용합니다
```

- [ ] **Step 3: Type-check and lint the touched files**

Run: `npx tsc --noEmit`
Expected: no output.

Run (the repo's lint is red at baseline, so only the touched files):

```bash
npx eslint -f json src/lib/weather.ts src/lib/weather.test.ts src/lib/image-providers.ts src/lib/image-providers.test.ts src/lib/api-guards.ts src/lib/api-guards.test.ts src/app/api/weather/generate/route.ts src/app/weather/page.tsx src/components/WeatherCompare.tsx \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const f of JSON.parse(s)){console.log(f.filePath.split("/").pop(),f.errorCount,"errors",f.warningCount,"warnings");for(const m of f.messages)console.log("  L"+m.line,m.ruleId+"",m.message)}})'
```
Expected: no errors in the files this plan created or rewrote. `page.tsx` keeps the mount effect that requests geolocation, so its pre-existing `react-hooks/set-state-in-effect` hits are baseline — report them, don't fix them.

- [ ] **Step 4: See it in the browser**

In an isolated tab of the shared browser (the user tests live in that browser): open `http://localhost:3000/weather`, allow or deny geolocation, click `🎨 이미지 생성`, and take a screenshot. Expected: one centred card titled `Cloudflare FLUX.2 klein · …ms`, the generated miniature with `도시명`, an emoji, `12월 17일` and `2.7–5.6°C` overlaid at the top, and two prompt toggles under it — only `Cloudflare 프롬프트 (텍스트 없음) 보기` when no paid key is set. Click the toggle: the clean prompt appears without the "Display a prominent weather icon" paragraph.

- [ ] **Step 5: Commit**

```bash
git add src/app/weather/page.tsx src/components/WeatherCompare.tsx
git commit -m "feat(weather): render configured providers and overlay the title on clean plates"
```

---

### Task 8: Shop copy, full test run, as-built notes

**Files:**
- Modify: `src/data/donuts.ts`, `docs/superpowers/specs/2026-12-17-weather-atelier-cloudflare-design.md`

- [ ] **Step 1: Update the shop card**

In `src/data/donuts.ts` change the Weather Atelier entry's description:

```ts
    description: "Landmarks painted in live weather, by three AIs",
```

- [ ] **Step 2: Confirm the per-IP window end to end**

Run right after the browser check of Task 7, while its calls are still inside the 10-minute window (each `ok` line is one more image, ≈104 neurons):

```bash
for i in 1 2 3 4 5 6; do curl -s -X POST http://localhost:3000/api/weather/generate -H 'content-type: application/json' -d '{"city":"부산"}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s).results?.Cloudflare;console.log(r?.error??("ok "+r?.latencyMs+"ms"))})'; done
```

Expected: `ok` lines only until five calls sit inside the window (at most one more if the earlier four have not expired), then `잠시 많이 생성했어요! 잠시 후 다시 시도해 주세요.` on every later line. The daily cap (30) is not exercised live — it would cost ≈3.1k neurons; it is covered by the `bumpRouteDay` unit test and code reading.

- [ ] **Step 3: Run everything**

Run: `npm test`
Expected: all files pass (30 → 31 test files; `weather` 25, `image-providers` 9, `api-guards` 6).

Run: `npx tsc --noEmit`
Expected: no output.

- [ ] **Step 4: Record as-built facts in the spec**

Append to the spec a short "As built (2026-12-17)" section stating what differed or was confirmed: the multipart call through `getCloudflareContext()` under `next dev` (worked / failed), the observed latency, and that the neuron cost is still a price-table estimate until checked in the dashboard after deploy.

- [ ] **Step 5: Commit**

```bash
git add src/data/donuts.ts docs/superpowers/specs/2026-12-17-weather-atelier-cloudflare-design.md
git commit -m "feat(weather): shop card names three providers; record as-built notes"
```

- [ ] **Step 6: Report**

Tell Dave: what was built, test/tsc/lint results, what was verified live (and what was not — production deploy, dashboard neuron check), the Mimosa hook's `scanner_no_output` notice, and ask "push할까요?" — never push unprompted.

---

## As built (2026-12-17)

Where execution differed from the steps above:

- **Task 5** — `readMultipart` needs `duplex: "half"` to re-read the stream on Node 26, typed as `RequestInit & { duplex?: "half" }` because the project's `RequestInit` has no `duplex`. Without it `formData()` throws and the provider under test reports an error instead of an image.
- **Task 6, scene check** — none of the four candidate cities was raining or snowing; Moscow (code 77) and Sapporo (code 51) were used instead. Sapporo kept snow patches on roofs, so the rain negation was tightened to "Do not show snow, snow-covered roofs or falling snowflakes." in a separate commit (`e9fbdf2`, test first). The decode command must send the summary line to stderr (`console.error`) or `base64` rejects it.
- **Task 7** — with one panel the prompt block takes the card's width (`mx-auto max-w-sm`) so it does not sit at the far left.
- **Task 8, Step 2** — the loop printed four `ok` lines before blocking, because the earlier calls had already left the ten-minute window. Stop such a loop at the first blocked line: every `ok` is a paid image.
